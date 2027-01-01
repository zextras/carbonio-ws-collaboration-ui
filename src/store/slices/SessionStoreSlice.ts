/* eslint-disable no-param-reassign */
/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { AccountSettings } from '@zextras/carbonio-shell-ui';
import { produce } from 'immer';
import { maxSatisfying } from 'semver';
import { StateCreator } from 'zustand';

import { chatClient, isWscPure } from '../../network/chatClient/ChatClient';
import ChatExporter from '../../settings/components/chatExporter/ChatExporter';
import {
	AttributesList,
	ExportStatus,
	Session,
	SessionStoreSlice,
	SimulcastTier,
	Version
} from '../../types/store/SessionTypes';
import { RootStore } from '../../types/store/StoreTypes';
import { UserType } from '../../types/store/UserTypes';

export const useSessionStoreSlice: StateCreator<
	RootStore,
	[['zustand/devtools', never]],
	[],
	SessionStoreSlice
> = (set) => ({
	session: {
		_persistedAt: Date.now()
	},
	setLoginInfo: ({
		id,
		name,
		displayName,
		userType,
		zmAuthToken,
		zxAuthToken,
		server
	}: Session): void => {
		set(
			produce((draft: RootStore) => {
				draft.session = {
					...draft.session,
					id,
					name,
					displayName,
					zmAuthToken,
					zxAuthToken,
					server,
					userType: userType ?? UserType.INTERNAL
				};
			}),
			false,
			'SESSION/LOGIN_INFO'
		);
	},
	setAttributes: (attrs: AccountSettings['attrs']): void => {
		set(
			produce((draft: RootStore) => {
				const minutesToNumber = (time: string): number => Number(time.split('m')[0]);
				draft.session.attributes = {
					privateChatCreationEnabled: attrs.carbonioWscPrivateChatCreation === 'TRUE',
					groupChatCreationEnabled:
						attrs.carbonioWscGroupChatCreation === 'TRUE' &&
						Number(attrs.carbonioWscMaxGroupMembers || 0) > 2,
					maxGroupMembers: Number(attrs.carbonioWscMaxGroupMembers || 0),
					messageDeleteTimeLimit: minutesToNumber(
						(attrs.carbonioWscMessageDeleteTimeLimit as string) || '0m'
					),
					messageEditTimeLimit: minutesToNumber(
						(attrs.carbonioWscMessageEditTimeLimit as string) || '0m'
					),
					maxRoomPictureSize: Number(attrs.carbonioWscMaxRoomPictureSize || 0),
					attachmentUploadEnabled: attrs.carbonioWscAttachmentUpload === 'TRUE',
					maxAttachmentSize: Number(attrs.carbonioWscMaxAttachmentSize || 0),
					showMessageReads: attrs.carbonioWscShowMessageReads === 'TRUE',
					showUsersPresence: attrs.carbonioWscShowUsersPresence === 'TRUE',
					videoCallEnabled: attrs.carbonioWscVideoCallEnabled === 'TRUE',
					recordingEnabled: attrs.carbonioWscRecordingEnabled === 'TRUE',
					virtualBackgroundEnabled: attrs.carbonioWscVirtualBackgroundEnabled === 'TRUE'
				} as AttributesList;
			}),
			false,
			'SESSION/SET_ATTRS'
		);
	},
	setCapabilities: (capabilities: AttributesList): void => {
		set(
			produce((draft: RootStore) => {
				draft.session.attributes = capabilities;
			}),
			false,
			'SESSION/SET_CAPABILITIES'
		);
	},
	setVideoSimulcastTiers: (tiers: SimulcastTier[] | undefined): void => {
		set(
			produce((draft: RootStore) => {
				if (draft.session.attributes) draft.session.attributes.videoSimulcastTiers = tiers;
			}),
			false,
			'SESSION/SET_VIDEO_SIMULCAST_TIERS'
		);
	},
	setQueueId: (queueId: string): void => {
		set(
			produce((draft: RootStore) => {
				draft.session.queueId = queueId;
			}),
			false,
			'SESSION/QUEUE_ID'
		);
	},
	setSelectedRoom: (roomId?: string): void => {
		set(
			produce((draft: RootStore) => {
				if (draft.session.selectedRoom !== roomId) {
					draft.session.selectedRoom = roomId;
				}
			}),
			false,
			'SESSION/SET_SELECTED_ROOM'
		);
	},
	setCustomLogo: (logo: string): void => {
		set(
			produce((draft: RootStore) => {
				draft.session.customLogo = logo;
			}),
			false,
			'SESSION/SET_CUSTOM_LOGO'
		);
	},
	setChatExporting: (roomId?: string): Promise<boolean> | void => {
		// WSC-pure: the export is one file downloaded from the server — there is
		// no client-side history accumulation. The chatExporting state stays
		// untouched and the ChatExporter MAM loop is never constructed; the
		// outcome of the download goes back to the caller.
		if (roomId && isWscPure()) {
			return chatClient.exportChat(roomId);
		}
		set(
			produce((draft: RootStore) => {
				if (roomId) {
					draft.session.chatExporting = {
						roomId,
						exporter: new ChatExporter(roomId),
						status: ExportStatus.EXPORTING
					};
				} else {
					delete draft.session.chatExporting;
				}
			}),
			false,
			'SESSION/SET_CHAT_EXPORTING'
		);
		return undefined;
	},
	setChatExportStatus: (status: ExportStatus): void => {
		set(
			produce((draft: RootStore) => {
				if (draft.session.chatExporting) {
					draft.session.chatExporting.status = status;
				}
			}),
			false,
			'SESSION/SET_CHAT_EXPORTING_STATUS'
		);
	},
	setApiVersion: (apiVersion: Version): void => {
		set(
			produce((draft: RootStore) => {
				draft.session.apiVersion = apiVersion;
			}),
			false,
			'SESSION/SET_API_VERSION'
		);
	},
	setSupportedVersions: (versions: Version[]): void => {
		set(
			produce((draft: RootStore) => {
				draft.session.supportedVersions = versions;
				const maxVersion = maxSatisfying(versions, '>=0.0.0');
				if (maxVersion) {
					draft.session.apiVersion = maxVersion;
				}
			}),
			false,
			'SESSION/SET_SUPPORTED_VERSIONS'
		);
	},
	reset: (): void => {
		set(
			produce((draft: RootStore) => {
				draft.session = {
					supportedVersions: draft.session.supportedVersions
				};
				draft.users = {};
				draft.rooms = {};
				draft.activeConversations = {};
				draft.chatsRegistry = {};
				draft.connections = {
					status: {}
				};
				draft.meetings = {};
				draft.activeMeeting = undefined;
			}),
			false,
			'SESSION/RESET'
		);
	}
});
