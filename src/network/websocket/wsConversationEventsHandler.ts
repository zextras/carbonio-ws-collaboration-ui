/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import type {
	WireRoomDescriptionChangedEvent,
	WireRoomMemberAddedEvent,
	WireRoomNameChangedEvent,
	WireRoomPictureChangedEvent,
	WireRoomPictureDeletedEvent
} from '@zextras/carbonio-ws-collaboration-ui-sdk';

import { isLineInStore, notifyConfigRow } from './configRowEffects';
import { refreshPresence } from './presenceRefresh';
import { EventName, sendCustomEvent } from '../../hooks/useEventListener';
import { getMeetingIdFromRoom } from '../../store/selectors/RoomsSelectors';
import useStore from '../../store/Store';
import type {
	RoomCreatedEvent,
	RoomDescriptionChangedEvent,
	RoomHistoryClearedEvent,
	RoomMemberAddedEvent,
	RoomMemberRemovedEvent,
	RoomNameChangedEvent,
	RoomPictureChangedEvent,
	RoomPictureDeletedEvent
} from '../../types/network/websocket/wsConversationEvents';
import { WsEvent, WsEventType } from '../../types/network/websocket/wsEvents';
import { RoomType } from '../../types/store/RoomTypes';
import { chatClient, isWscPure } from '../chatClient/ChatClient';
import { addRoomSnapshots, getMeeting, getRoom } from '../index';
import { wscSdk } from '../sdk/wscSdk';

/**
 * WSC 2.0.0 lands the member lines from the push events, which carry the
 * line's author (`addedBy`); v1 lands them from XMPP.
 */
function landMemberAddedLine(event: RoomMemberAddedEvent): void {
	if (!isWscPure()) {
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const row = wscSdk.handleRoomMemberAdded(event as WireRoomMemberAddedEvent);
	if (row) {
		notifyConfigRow(row, alreadyInStore);
	}
}

function landMemberRemovedLine(event: RoomMemberRemovedEvent): void {
	if (!isWscPure()) {
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const row = wscSdk.handleRoomMemberRemoved(event);
	if (row) {
		notifyConfigRow(row, alreadyInStore);
	}
}

/**
 * WSC 2.0.0 lands the room change lines from the push events, which carry the
 * line's author (`updatedBy`, `deletedBy`, `clearedBy`); v1 lands them from XMPP.
 */
function onRoomNameChanged(event: RoomNameChangedEvent): void {
	if (!isWscPure()) {
		useStore.getState().editRoom(event.roomId, { name: event.name });
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const { row, applied } = wscSdk.handleRoomNameChanged(event as WireRoomNameChangedEvent);
	if (applied) {
		useStore.getState().editRoom(event.roomId, { name: event.name });
	}
	notifyConfigRow(row, alreadyInStore);
}

function onRoomDescriptionChanged(event: RoomDescriptionChangedEvent): void {
	if (!isWscPure()) {
		useStore.getState().editRoom(event.roomId, { description: event.description });
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const { row, applied } = wscSdk.handleRoomDescriptionChanged(
		event as WireRoomDescriptionChangedEvent
	);
	if (applied) {
		useStore.getState().editRoom(event.roomId, { description: event.description });
	}
	notifyConfigRow(row, alreadyInStore);
}

function landRoomPictureChangedLine(event: RoomPictureChangedEvent): void {
	if (!isWscPure()) {
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const row = wscSdk.handleRoomPictureChanged(event as WireRoomPictureChangedEvent);
	if (row) {
		notifyConfigRow(row, alreadyInStore);
	}
}

function landRoomPictureDeletedLine(event: RoomPictureDeletedEvent): void {
	if (!isWscPure()) {
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const row = wscSdk.handleRoomPictureDeleted(event as WireRoomPictureDeletedEvent);
	if (row) {
		notifyConfigRow(row, alreadyInStore);
	}
}

/** Landed after the clear, which zeroes the temporary room's unread, so another member's line counts. */
function landHistoryClearedLine(event: RoomHistoryClearedEvent): void {
	if (!isWscPure()) {
		return;
	}
	const alreadyInStore = isLineInStore(event.roomId, event.systemEventId);
	const row = wscSdk.handleRoomHistoryCleared(event);
	if (row) {
		notifyConfigRow(row, alreadyInStore);
	}
}

/**
 * WSC 2.0.0 reads the new room's last message over REST, as the event does not
 * announce the creation lines; v1 receives them from XMPP.
 */
function landRoomCreatedLastItem(event: RoomCreatedEvent): void {
	if (!isWscPure()) {
		return;
	}
	wscSdk.handleRoomCreated(event).catch((err) => {
		console.error('RoomCreated: last item hydration failed', err);
	});
}

/** WSC 2.0.0 reloads the presence of new members over REST; v1 receives it from XMPP. */
function refreshMembersPresence(userIds: Array<string>): void {
	if (!isWscPure()) {
		return;
	}
	refreshPresence(userIds);
}

function onRoomMemberAdded(event: RoomMemberAddedEvent): void {
	const state = useStore.getState();
	landMemberAddedLine(event);
	if (event.userId === state.session.id) {
		getRoom(event.roomId)
			.then((response) => {
				addRoomSnapshots([response]);
				refreshMembersPresence((response.members ?? []).map((member) => member.userId));
				return response.meetingId ? getMeeting(response.id) : undefined;
			})
			.then((meetingResponse) => {
				if (meetingResponse) state.addMeetings([meetingResponse]);
			})
			.catch((err) => {
				console.error('RoomMemberAdded: room reload failed', err);
			});
	} else {
		state.addRoomMember(event.roomId, {
			userId: event.userId,
			owner: event.isOwner
		});
		refreshMembersPresence([event.userId]);
	}
}

function onRoomHistoryCleared(event: RoomHistoryClearedEvent): void {
	const state = useStore.getState();
	state.clearConversation(event.roomId, event.clearedAt);
	if (state.rooms[event.roomId]?.type === RoomType.TEMPORARY) {
		if (isWscPure()) {
			wscSdk.clearPinnedBanner(event.roomId, event.clearedAt);
		} else {
			state.removePinnedMessage(event.roomId);
		}
	}
	landHistoryClearedLine(event);
}

export const wsConversationEventsHandler = (event: WsEvent): void => {
	const state = useStore.getState();
	const isMyId = (userId: string): boolean => userId === state.session.id;

	switch (event.type) {
		case WsEventType.ROOM_CREATED: {
			getRoom(event.roomId)
				.then((response) => {
					addRoomSnapshots([response]);
					refreshMembersPresence((response.members ?? []).map((member) => member.userId));
				})
				.catch((err) => {
					console.error('RoomCreated: room reload failed', err);
				});
			landRoomCreatedLastItem(event);
			chatClient.setOnline();
			break;
		}
		case WsEventType.ROOM_UPDATED: {
			state.editRoom(event.roomId, { name: event.name, description: event.description });
			break;
		}
		case WsEventType.ROOM_NAME_CHANGED: {
			onRoomNameChanged(event);
			break;
		}
		case WsEventType.ROOM_DESCRIPTION_CHANGED: {
			onRoomDescriptionChanged(event);
			break;
		}
		case WsEventType.ROOM_DELETED: {
			state.removeRoom(event.roomId);
			break;
		}
		case WsEventType.ROOM_OWNER_PROMOTED: {
			state.setMemberModeratorStatus(event.roomId, event.userId, true);
			if (isMyId(event.userId)) {
				sendCustomEvent({
					name: EventName.MEMBER_PROMOTED,
					data: event
				});
			}
			break;
		}
		case WsEventType.ROOM_OWNER_DEMOTED: {
			state.setMemberModeratorStatus(event.roomId, event.userId, false);
			if (isMyId(event.userId)) {
				sendCustomEvent({
					name: EventName.MEMBER_DEMOTED,
					data: event
				});
			}
			break;
		}
		case WsEventType.ROOM_PICTURE_CHANGED: {
			state.editRoom(event.roomId, { pictureUpdatedAt: event.updatedAt });
			landRoomPictureChangedLine(event);
			break;
		}
		case WsEventType.ROOM_PICTURE_DELETED: {
			state.editRoom(event.roomId, { pictureUpdatedAt: undefined });
			landRoomPictureDeletedLine(event);
			break;
		}
		case WsEventType.ROOM_MEMBER_ADDED: {
			onRoomMemberAdded(event);
			break;
		}
		case WsEventType.ROOM_MEMBER_REMOVED: {
			landMemberRemovedLine(event);
			if (isMyId(event.userId)) {
				const meetingId = getMeetingIdFromRoom(useStore.getState(), event.roomId);
				if (meetingId) {
					state.deleteMeeting(meetingId);
				}
				state.removeRoom(event.roomId);
			} else {
				state.removeRoomMember(event.roomId, event.userId);
			}
			break;
		}
		case WsEventType.ROOM_MUTED: {
			state.setRoomMuteStatus(event.roomId, true);
			break;
		}
		case WsEventType.ROOM_UNMUTED: {
			state.setRoomMuteStatus(event.roomId, false);
			break;
		}
		case WsEventType.ROOM_HISTORY_CLEARED: {
			onRoomHistoryCleared(event);
			break;
		}
		default: {
			console.error(`Unhandled conversation event type: ${event.type}`);
		}
	}
};
