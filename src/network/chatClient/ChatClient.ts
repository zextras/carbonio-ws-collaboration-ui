/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoreTextMessage } from '@zextras/carbonio-ws-collaboration-ui-sdk';
import { v4 as uuidGenerator, validate as isServerId } from 'uuid';

import { downloadChatExport } from './chatExportDownload';
import { markChatStack } from './chatStack';
import { findPinnedMessageContent } from './findPinnedMessageContent';
import { findRepliedMessage } from './findRepliedMessage';
import { historySignal, isAbortError } from './historyRequests';
import { scheduleBootInbox } from './inboxRefresh';
import { getMyLastReaction } from '../../store/selectors/ChatsRegistrySelectors';
import { getIsWscPure } from '../../store/selectors/SessionSelectors';
import useStore from '../../store/Store';
import { MessageType } from '../../types/store/ChatsRegistryTypes';
import { dateToTimestamp } from '../../utils/dateUtils';
import { wsDebug } from '../../utils/debug';
import { getOldestConfirmedMessage, isPendingMessage } from '../../utils/historyAnchorUtils';
import { replacePlaceholderRoom } from '../apis/RoomsApi';
import { wscSdk } from '../sdk/wscSdk';
import { wsClient } from '../websocket/WebSocketClient';
import { getLastUnreadMessage } from '../xmpp/utility/getLastUnreadMessage';
import { sanitizeXmppMessage } from '../xmpp/utility/sanitizeXmppMessage';
import { xmppClient } from '../xmpp/XMPPClient';

/**
 * Public chat surface consumed outside the XMPP stack (UI components, WS
 * routers, boot). Mirrors the xmppClient members used at those call sites so
 * they can migrate to the SDK one API at a time without further churn.
 */
export type ChatClient = Pick<
	typeof xmppClient,
	| 'connect'
	| 'setOnline'
	| 'features'
	| 'sendChatMessageReaction'
	| 'requestHistory'
	| 'requestFullHistory'
	| 'fullTextSearch'
	| 'requestMessageResultHistoryToId'
	| 'requestMessageToForward'
	| 'readMessage'
	| 'sendIsWriting'
	| 'sendPaused'
	| 'pinMessage'
	| 'unpinMessage'
	| 'getMessagePin'
> & {
	/**
	 * Resolves false when the message could not be sent, so the composer can
	 * give the text back; v1 resolves true, the XMPP connection queues it.
	 */
	sendChatMessage: (...args: Parameters<typeof xmppClient.sendChatMessage>) => Promise<boolean>;
	/** The 2.0.0 export of a chat: resolves false when it could not be downloaded. */
	exportChat: (roomId: string) => Promise<boolean>;
	/** v2 resolves false when no marker request was made or it failed; v1 returns nothing. */
	readMessage: (...args: Parameters<typeof xmppClient.readMessage>) => Promise<boolean> | void;
	sendChatMessageReply: (
		...args: Parameters<typeof xmppClient.sendChatMessageReply>
	) => Promise<boolean>;
	sendChatMessageEdit: (
		...args: Parameters<typeof xmppClient.sendChatMessageEdit>
	) => Promise<boolean>;
	/**
	 * Resolves false when the server refused the deletion (for example past the
	 * delete time limit), so the caller can tell the user; v1 resolves true.
	 */
	sendChatMessageDeletion: (
		...args: Parameters<typeof xmppClient.sendChatMessageDeletion>
	) => Promise<boolean>;
};

/** After a failed history page the loader asks again only after this pause, not in a loop. */
export const HISTORY_RETRY_DELAY_MS = 5000;

/** {@link getIsWscPure} on the current session, for the call sites outside the store. */
export function isWscPure(): boolean {
	return getIsWscPure(useStore.getState());
}

function sdkNotWiredYet(method: string): void {
	wsDebug(`chatClient.${method}: WSC-pure backend, but the SDK path for this API is not wired yet`);
}

/**
 * v2 read-marker path, shared by `readMessage` and the read-before-send of
 * the outgoing-text flows. v1 parity: the XMPP sender also bails out when the
 * message is not in store. Nothing is written locally: the store update comes
 * back through the own ReadUpdated echo, like the v1 MUC displayed echo.
 *
 * F3 guard: the marker only lands on rows the backend knows. Text messages
 * qualify unless they are still optimistic placeholders. Config rows (`MessageType.CONFIGURATION_MSG`) qualify when
 * they map a timeline system event, whose server UUID `PUT /read` accepts
 * since common-socket 20656f0a (up to 514b238 it 404ed, §9). The live
 * pin/unpin rows carry the system event id when the event brings it; only the
 * ones synthesized client-side (`pin_…`, `unpin_…`) and the room-creation row
 * (`creationMessage-…`) have no server id, a 404. Skipping one leaves the
 * marker on the previous row until the next message.
 */
function readMessageViaSdk(roomId: string, messageId: string): Promise<boolean> {
	const message = useStore
		.getState()
		.chatsRegistry[roomId]?.messages.find((msg) => msg.id === messageId);
	const isServerRow =
		(message?.type === MessageType.TEXT_MSG && !isPendingMessage(message)) ||
		(message?.type === MessageType.CONFIGURATION_MSG && isServerId(message.id));
	if (!isServerRow) {
		return Promise.resolve(false);
	}
	return wscSdk
		.markAsRead(roomId, messageId)
		.then(() => true)
		.catch((err) => {
			console.error('chatClient.readMessage: read marker update failed', err);
			return false;
		});
}

/**
 * Shared v2 outgoing-text path (plain sends and replies). Optimistic flow:
 * the placeholder id doubles as the self-echo tempId; the SDK promotes it
 * from whichever confirmation lands first. Like v1, the placeholder keeps the
 * raw text and only the wire text is stripped of control characters (the
 * util is XMPP-named but XML-agnostic). On a reply the quoted message
 * resolved from the store travels with the params, so the REST confirmation
 * keeps the reply section the hydrated placeholder was already rendering.
 */
function sendTextViaSdk(
	caller: 'sendChatMessage' | 'sendChatMessageReply',
	roomId: string,
	message: string,
	replyToId?: string
): Promise<boolean> {
	// The placeholder is authored by the session user (the confirmation takes
	// the sender from the server response)
	if (!useStore.getState().session.id) {
		return Promise.resolve(false);
	}
	// Read messages before sending a new one (v1 parity)
	const lastMessageId = getLastUnreadMessage(roomId);
	if (lastMessageId) {
		readMessageViaSdk(roomId, lastMessageId).catch(() => null);
	}
	const tempId = uuidGenerator();
	useStore
		.getState()
		.setPlaceholderMessage({ roomId, id: tempId, text: message, replyTo: replyToId });
	return wscSdk
		.sendMessage({
			roomId,
			text: sanitizeXmppMessage(message),
			tempId,
			...(replyToId
				? {
						replyToId,
						repliedMessage: findRepliedMessage(roomId, replyToId) as StoreTextMessage | undefined
					}
				: {})
		})
		.then(() => true)
		.catch((err) => {
			console.error(`chatClient.${caller}: message send failed`, err);
			return false;
		});
}

/**
 * v2 replacement of the MAM `to-id` form behind the search-result jump:
 * backward timeline pages from the oldest loaded message until the target
 * enters the store. Like the v1 backfill the history stays CONTIGUOUS —
 * the timeline `around` cursor would open a gap the backward pagination
 * could never heal (plan §5.17). Bounded: fully-loaded ends the walk (target
 * missing or behind the cleared bound), and a defensive stall guard breaks
 * it if a page moves nothing.
 */
async function loadHistoryToMessageViaSdk(roomId: string, stanzaId: string): Promise<void> {
	// v2 invariant id === stanzaId: the same by-id lookup the reply hydration
	// uses matches the panel's "already stored" selector on confirmed messages
	const isTargetLoaded = (): boolean => !!findRepliedMessage(roomId, stanzaId);
	const room = useStore.getState().rooms[roomId];
	if (!room) {
		return;
	}
	const lowerBound = room.userSettings?.clearedAt ?? room.createdAt;
	const notBefore = lowerBound ? dateToTimestamp(lowerBound) : undefined;
	// One page per call: each one starts from the oldest message the previous one loaded
	const loadPage = async (previousPage?: { oldestId: string | undefined }): Promise<void> => {
		if (isTargetLoaded() || useStore.getState().activeConversations[roomId]?.isHistoryFullyLoaded) {
			return;
		}
		const oldest = getOldestConfirmedMessage(
			useStore.getState().chatsRegistry[roomId]?.messages ?? []
		);
		// Also stalled when no confirmed message was in store and the page added none
		if (previousPage && oldest?.id === previousPage.oldestId) {
			console.warn('chatClient.requestMessageResultHistoryToId: pagination stalled', roomId);
			return;
		}
		await wscSdk.fetchTimeline(roomId, {
			...(oldest ? { before: oldest.date, beforeId: oldest.id } : {}),
			...(notBefore ? { notBefore } : {}),
			signal: historySignal()
		});
		await loadPage({ oldestId: oldest?.id });
	};
	await loadPage();
}

function onHistoryPageFailed(roomId: string, err: unknown): void {
	// Dropped by a catch-up, which has already enabled the loader again
	if (isAbortError(err)) return;
	console.error('chatClient.requestHistory: timeline hydration failed', err);
	// Otherwise older history could never be loaded again in this room
	setTimeout(
		() => useStore.getState().setHistoryLoadDisabled(roomId, false),
		HISTORY_RETRY_DELAY_MS
	);
}

export const chatClient: ChatClient = {
	get features(): Array<string> {
		if (isWscPure()) {
			// The pin endpoints are part of the v2 REST contract, so the disco
			// feature that gated the v1 pin UI is always on (the only consumer,
			// usePinMessage, checks this namespace)
			return ['zextras:iq:pin'];
		}
		return xmppClient.features;
	},
	connect: (token) => {
		markChatStack(isWscPure());
		if (isWscPure()) {
			wsDebug('chatClient.connect: WSC-pure backend, chat boots through the SDK');
			// REST has no persistent chat connection: the legacy xmpp status flag
			// feeds the connection-health banners, so mark it healthy.
			useStore.getState().setXmppStatus(true);
			scheduleBootInbox();
			return;
		}
		xmppClient.connect(token);
	},
	setOnline: () => {
		if (isWscPure()) {
			// No outbound presence action exists on 2.0.0: the events-socket
			// lifecycle announces presence. Nothing to send by design.
			return;
		}
		xmppClient.setOnline();
	},
	sendChatMessage: (roomId, message) => {
		if (isWscPure()) {
			// v1 parity: a placeholder room becomes a real 1:1 on the first message
			const placeholderRoom = roomId.split('placeholder-');
			if (placeholderRoom[1]) {
				return replacePlaceholderRoom(placeholderRoom[1], message)
					.then((response) => chatClient.sendChatMessage(response.id, message))
					.catch((err) => {
						console.error('chatClient.sendChatMessage: room creation failed', err);
						return false;
					});
			}
			return sendTextViaSdk('sendChatMessage', roomId, message);
		}
		xmppClient.sendChatMessage(roomId, message);
		return Promise.resolve(true);
	},
	sendChatMessageReply: (roomId, message, replyTo, replyMessageId) => {
		if (isWscPure()) {
			// The 3rd v1 arg (the quoted author, only needed for the XMPP `to`
			// address) has no v2 counterpart: the server resolves the quoted
			// message from replyToId.
			return sendTextViaSdk('sendChatMessageReply', roomId, message, replyMessageId);
		}
		xmppClient.sendChatMessageReply(roomId, message, replyTo, replyMessageId);
		return Promise.resolve(true);
	},
	sendChatMessageEdit: (roomId, message, messageStanzaId, parentStanzaId) => {
		if (isWscPure()) {
			// The 4th v1 arg (the previous correction's stanza id, the XEP-0422
			// parent-id) has no v2 counterpart: the edit is keyed on the stable
			// message id, unchanged across corrections. No optimistic write, like
			// v1: the bubble updates on whichever confirmation lands first (REST
			// response or MessageEdited echo).
			return wscSdk
				.editMessage({
					roomId,
					messageId: messageStanzaId,
					text: sanitizeXmppMessage(message)
				})
				.then(
					() => true,
					(err) => {
						console.error('chatClient.sendChatMessageEdit: message edit failed', err);
						return false;
					}
				);
		}
		xmppClient.sendChatMessageEdit(roomId, message, messageStanzaId, parentStanzaId);
		return Promise.resolve(true);
	},
	sendChatMessageDeletion: (roomId, messageStanzaId) => {
		if (isWscPure()) {
			// No optimistic write, v1 parity: the bubble updates on the
			// MessageDeleted echo — the only confirmation path, since the 204
			// carries no server timestamp to synthesize the fastening from.
			return wscSdk.deleteMessage(roomId, messageStanzaId).then(
				() => true,
				(err) => {
					console.error('chatClient.sendChatMessageDeletion: message deletion failed', err);
					return false;
				}
			);
		}
		xmppClient.sendChatMessageDeletion(roomId, messageStanzaId);
		return Promise.resolve(true);
	},
	sendChatMessageReaction: (roomId, messageStanzaId, reaction) => {
		if (isWscPure()) {
			// No optimistic write, v1 parity: the bubble updates on the
			// ReactionChanged echo (both endpoints answer a bodyless 204).
			if (reaction === '') {
				// The v1 removal was an empty-valued stanza; v2 DELETEs the single
				// reaction of the user. Nothing active in the store, nothing to
				// remove: the empty v1 stanza was a no-op there too.
				const myReaction = getMyLastReaction(useStore.getState(), roomId, messageStanzaId);
				if (!myReaction) {
					return;
				}
				wscSdk.removeReaction(roomId, messageStanzaId).catch((err) => {
					console.error('chatClient.sendChatMessageReaction: reaction removal failed', err);
				});
				return;
			}
			wscSdk.sendReaction(roomId, messageStanzaId, reaction).catch((err) => {
				console.error('chatClient.sendChatMessageReaction: reaction send failed', err);
			});
			return;
		}
		xmppClient.sendChatMessageReaction(roomId, messageStanzaId, reaction);
	},
	// Rest args on the methods with optional/default parameters: the façade must
	// forward the exact call arity so spies and default values behave unchanged.
	requestHistory: (...args) => {
		if (isWscPure()) {
			// The 4th v1 arg (unread) is deliberately unused: only the XMPP inbox
			// handler ever passes it, and the v2 boot reads unread counts from
			// GET /inbox without preloading history pages.
			const [roomId, endHistory, quantity] = args;
			const store = useStore.getState();
			const room = store.rooms[roomId];
			// v1 parity: the XMPP request bails out on unknown rooms too
			if (!room) {
				return;
			}
			const oldest = getOldestConfirmedMessage(store.chatsRegistry[roomId]?.messages ?? []);
			const lowerBound = room.userSettings?.clearedAt ?? room.createdAt;
			wscSdk
				.fetchTimeline(roomId, {
					// With history in store the bound anchors the page backwards from
					// the known head (live events may have landed before the first
					// load). On an empty store the v1 call-site bound is a synthetic
					// client-clock now(): omitted, so "the latest N" is decided by the
					// SERVER clock — a client running behind would otherwise cut off
					// the most recent messages on the first load.
					...(oldest ? { before: endHistory } : {}),
					// Composite cursor only when the anchor is a message already in store
					...(oldest?.date === endHistory ? { beforeId: oldest.id } : {}),
					...(quantity === undefined ? {} : { limit: quantity }),
					...(lowerBound ? { notBefore: dateToTimestamp(lowerBound) } : {}),
					signal: historySignal()
				})
				.then(() => useStore.getState().setHistoryLoadDisabled(roomId, false))
				.catch((err) => onHistoryPageFailed(roomId, err));
			return;
		}
		xmppClient.requestHistory(...args);
	},
	// The export is one server-side file (GET …/messages/export, clearedAt
	// honored server-side), fetched whole and then saved
	exportChat: (roomId) =>
		downloadChatExport(roomId).then(
			() => true,
			(err) => {
				console.error('chatClient.exportChat: chat export download failed', err);
				return false;
			}
		),
	requestFullHistory: (...args) => {
		if (isWscPure()) {
			// The ChatExporter MAM loop dies and the `from` pagination cursor has
			// no v2 meaning: same download, for a caller that does not wait for it
			chatClient.exportChat(args[0]).catch(() => undefined);
			return;
		}
		xmppClient.requestFullHistory(...args);
	},
	fullTextSearch: (roomId, text) => {
		if (isWscPure()) {
			// One shot like v1 (the panel has no load-more: hasMore is dropped,
			// results beyond the page stay unreachable — plan §5.17). The v1 MAM
			// `start` bound (clearedAt ?? createdAt) travels as notBefore: the
			// spec has no server-side lower bound, the SDK filters client-side.
			// Optional chaining is an improvement: v1 threw on unknown rooms.
			const room = useStore.getState().rooms[roomId];
			const lowerBound = room?.userSettings?.clearedAt ?? room?.createdAt;
			return wscSdk
				.searchMessages(roomId, text, {
					...(lowerBound ? { notBefore: dateToTimestamp(lowerBound) } : {})
				})
				.then(() => undefined);
		}
		return xmppClient.fullTextSearch(roomId, text);
	},
	requestMessageResultHistoryToId: (roomId, stanzaId) => {
		if (isWscPure()) {
			return loadHistoryToMessageViaSdk(roomId, stanzaId);
		}
		return xmppClient.requestMessageResultHistoryToId(roomId, stanzaId);
	},
	requestMessageToForward: (roomId, messageToForwardStanzaId, queryId) => {
		if (isWscPure()) {
			sdkNotWiredYet('requestMessageToForward');
			return Promise.resolve();
		}
		return xmppClient.requestMessageToForward(roomId, messageToForwardStanzaId, queryId);
	},
	readMessage: (roomId, messageId) => {
		if (isWscPure()) {
			return readMessageViaSdk(roomId, messageId);
		}
		return xmppClient.readMessage(roomId, messageId);
	},
	sendIsWriting: (roomId) => {
		if (isWscPure()) {
			// The only chat traffic sent on the /events socket. Placeholder rooms
			// are skipped like the v1 stanza path did; the 3s throttle stays in
			// the composer, unchanged.
			if (useStore.getState().rooms[roomId]?.placeholder) {
				return;
			}
			wsClient.send({ action: 'Typing', roomId, status: 'started' });
			return;
		}
		xmppClient.sendIsWriting(roomId);
	},
	sendPaused: (roomId) => {
		if (isWscPure()) {
			if (useStore.getState().rooms[roomId]?.placeholder) {
				return;
			}
			wsClient.send({ action: 'Typing', roomId, status: 'stopped' });
			return;
		}
		xmppClient.sendPaused(roomId);
	},
	pinMessage: (roomId, stanzaId) => {
		if (isWscPure()) {
			// No optimistic write (v1 parity): the banner and the config row land
			// with the MessagePinned echo — the only confirmation, the PUT is a 204
			wscSdk.pinMessage(roomId, stanzaId).catch((err) => {
				console.error('chatClient.pinMessage: pin failed', err);
			});
			return;
		}
		xmppClient.pinMessage(roomId, stanzaId);
	},
	unpinMessage: (roomId, stanzaId) => {
		if (isWscPure()) {
			// The optimistic banner removal stays in usePinMessage, like in v1
			wscSdk.unpinMessage(roomId, stanzaId).catch((err) => {
				console.error('chatClient.unpinMessage: unpin failed', err);
			});
			return;
		}
		xmppClient.unpinMessage(roomId, stanzaId);
	},
	getMessagePin: (roomId) => {
		if (isWscPure()) {
			// F1 guard: a placeholder room (`placeholder-<userId>`, not yet
			// promoted to a real room by a first sent message) has no backing
			// room on the backend, so GET /pin 404s on every mount of Chat.tsx.
			// Same skip as sendIsWriting/sendPaused above.
			if (useStore.getState().rooms[roomId]?.placeholder) {
				return;
			}
			// Store-first with the latest live edit applied (the banner renders
			// the copy as-is), else the message GET /pin carries
			wscSdk
				.fetchPinnedMessage(
					roomId,
					(messageId) => findPinnedMessageContent(roomId, messageId) as StoreTextMessage | undefined
				)
				.catch((err) => {
					console.error('chatClient.getMessagePin: pinned message hydration failed', err);
				});
			return;
		}
		xmppClient.getMessagePin(roomId);
	}
};
