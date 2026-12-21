/* eslint-disable no-param-reassign */
/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { produce } from 'immer';
import { forEach, mapValues, pick } from 'lodash';
import { StateCreator } from 'zustand';

import { ActiveConversation } from '../../types/store/ActiveConversationTypes';
import { ConnectionsStoreSlice } from '../../types/store/ConnectionsTypes';
import { RootStore } from '../../types/store/StoreTypes';

// What the user is writing or has open in a conversation: the rest reloads from the server
const KEPT_ON_CATCH_UP: Array<keyof ActiveConversation> = [
	'draftMessage',
	'referenceMessage',
	'filesToAttach',
	'forwardMessageList',
	'inputHasFocus',
	'infoPanelStatus'
];

function resetPresence(draft: RootStore): void {
	forEach(draft.users, (user) => {
		draft.users[user.id] = {
			...draft.users[user.id],
			online: undefined,
			lastActivity: undefined
		};
	});
}

export const useConnectionsStoreSlice: StateCreator<
	RootStore,
	[['zustand/devtools', never]],
	[],
	ConnectionsStoreSlice
> = (set) => ({
	connections: {
		status: {}
	},
	setChatsBeStatus: (status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				draft.connections.status.chats_be = status;
			}),
			false,
			'CONNECTIONS/SET_CHATS_BE_STATUS'
		);
	},
	setXmppStatus: (status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				draft.connections.status.xmpp = status;
			}),
			false,
			'CONNECTIONS/SET_XMPP_STATUS'
		);
	},
	setWebsocketStatus: (status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				draft.connections.status.websocket = status;
				draft.connections.status.messageBroker = status;
			}),
			false,
			'CONNECTIONS/SET_WEBSOCKET_STATUS'
		);
	},
	setMessageBrokerStatus: (status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				draft.connections.status.messageBroker = status;
			}),
			false,
			'CONNECTIONS/SET_MESSAGE_BROKER_STATUS'
		);
	},
	resetXmppData: (): void => {
		set(
			produce((draft: RootStore) => {
				resetPresence(draft);
				draft.chatsRegistry = {};
				draft.activeConversations = {};
			}),
			false,
			'CONNECTIONS/RESET_XMPP_DATA'
		);
	},
	resetChatData: (): void => {
		set(
			produce((draft: RootStore) => {
				resetPresence(draft);
				draft.chatsRegistry = {};
				draft.activeConversations = mapValues(
					draft.activeConversations,
					(conversation, roomId) =>
						({
							...pick(conversation, KEPT_ON_CATCH_UP),
							// A placeholder room does not exist on the server: it has no history to reload
							...(draft.rooms[roomId]?.placeholder ? { isHistoryFullyLoaded: true } : {})
						}) as ActiveConversation
				);
			}),
			false,
			'CONNECTIONS/RESET_CHAT_DATA'
		);
	}
});
