/* eslint-disable no-param-reassign */
/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { produce } from 'immer';
import { StateCreator } from 'zustand';

import MeetingMediaSession from '../../network/media/MeetingMediaSession';
import {
	ActiveMeetingSlice,
	MeetingChatVisibility,
	MeetingAccordionType,
	MeetingViewType,
	STREAM_TYPE,
	Subscription,
	TileData,
	VirtualBackgroundType
} from '../../types/store/ActiveMeetingTypes';
import { RootStore } from '../../types/store/StoreTypes';
import {
	getRegisteredMediaSession,
	removeRegisteredMediaSession,
	setRegisteredMediaSession
} from '../LiveObjectRegistry';

let mediaSessionCounter = 0;

const disposeMediaSession = (id: string | undefined): void => {
	if (!id) return;
	getRegisteredMediaSession(id)?.dispose();
	removeRegisteredMediaSession(id);
};

export const useActiveMeetingSlice: StateCreator<
	RootStore,
	[['zustand/devtools', never]],
	[],
	ActiveMeetingSlice
> = (set, get) => ({
	activeMeeting: undefined,
	meetingConnection: (
		meetingId: string,
		audioStream?: {
			enabled: boolean;
			deviceId?: string;
		},
		videoStream?: {
			enabled: boolean;
			deviceId?: string;
		}
	): void => {
		disposeMediaSession(get().activeMeeting?.mediaSessionId);
		mediaSessionCounter += 1;
		const mediaSessionId = `${meetingId}-${mediaSessionCounter}`;
		setRegisteredMediaSession(
			mediaSessionId,
			new MeetingMediaSession(meetingId, audioStream, videoStream)
		);
		set(
			produce((draft: RootStore) => {
				draft.activeMeeting = {
					meetingId,
					mediaSessionId,
					localStreams: {
						selectedAudioDeviceId: audioStream?.deviceId,
						selectedVideoDeviceId: videoStream?.deviceId
					},
					// Default graphic values
					sidebarStatus: {
						[MeetingAccordionType.GENERAL]: true,
						[MeetingAccordionType.PARTICIPANTS]: false,
						[MeetingAccordionType.WAITING_LIST]: true,
						[MeetingAccordionType.RECORDING]: false,
						[MeetingAccordionType.VISUAL_EFFECTS]: false,
						[MeetingAccordionType.RAISE_HAND]: true
					},
					chatVisibility: MeetingChatVisibility.OPEN,
					meetingViewSelected: MeetingViewType.GRID,
					isCarouselVisible: true,
					virtualBackground: {
						backgroundImage: VirtualBackgroundType.NONE
					}
				};
			}),
			false,
			'AM/MEETING_CONNECTION'
		);
	},
	meetingDisconnection: (meetingId: string): void => {
		const { activeMeeting } = get();
		if (!activeMeeting || activeMeeting.meetingId !== meetingId) return;
		disposeMediaSession(activeMeeting.mediaSessionId);
		set(
			produce((draft: RootStore) => {
				draft.activeMeeting = undefined;
			}),
			false,
			'AM/MEETING_DISCONNECTION'
		);
	},
	setLocalStreams: (streamType: STREAM_TYPE, stream: MediaStream): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.localStreams[streamType] = stream;
			}),
			false,
			'AM/SET_LOCAL_STREAM'
		);
	},
	removeLocalStreams: (streamType: STREAM_TYPE): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;

				if (streamType === STREAM_TYPE.VIDEO || streamType === STREAM_TYPE.SCREEN) {
					const stream = draft.activeMeeting.localStreams[streamType];
					stream?.getTracks().forEach((track) => track.stop());
				}
				delete draft.activeMeeting.localStreams[streamType];
			}),
			false,
			'AM/SET_LOCAL_STREAM'
		);
	},
	setSelectedDeviceId: (streamType: STREAM_TYPE, deviceId: string): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;

				const key =
					streamType === STREAM_TYPE.AUDIO ? 'selectedAudioDeviceId' : 'selectedVideoDeviceId';
				draft.activeMeeting.localStreams[key] = deviceId;
			}),
			false,
			'AM/SET_SELECTED_DEVICE_ID'
		);
	},
	setMeetingSidebarStatus: (accordionType: MeetingAccordionType, status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.sidebarStatus[accordionType] = status;
			}),
			false,
			'AM/SET_MEETING_SIDEBAR_STATUS'
		);
	},
	setMeetingChatVisibility: (visibilityStatus: MeetingChatVisibility): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.chatVisibility = visibilityStatus;
			}),
			false,
			'AM/SET_CHAT_VIEW'
		);
	},
	setMeetingViewSelected: (viewType: MeetingViewType): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.meetingViewSelected = viewType;

				// Unset pin when switching to grid view
				if (viewType === MeetingViewType.GRID) {
					draft.activeMeeting.pinnedTile = undefined;
				}
			}),
			false,
			'AM/SET_VIEW_TYPE'
		);
	},
	setUpdateSubscription: (meetingId: string, subscriptions: Subscription[]): void => {
		const { activeMeeting } = get();
		if (activeMeeting?.meetingId !== meetingId) return;
		getRegisteredMediaSession(activeMeeting.mediaSessionId)?.setDesiredSubscriptions(subscriptions);
	},
	setIsCarouseVisible: (status: boolean): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.isCarouselVisible = status;
			}),
			false,
			'AM/SET_MEETING_CAROUSEL_VISIBILITY'
		);
	},
	setPinnedTile: (tile: TileData | undefined): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				// Switch back to the previous view
				const previousViewType = draft.activeMeeting.pinnedTile?.previousViewType;
				if (previousViewType) {
					draft.activeMeeting.meetingViewSelected = previousViewType;
				}

				draft.activeMeeting.pinnedTile = tile;

				// Pin a tile from GRID view the view to switch to CINEMA and set previousViewType to GRID
				if (tile && draft.activeMeeting.meetingViewSelected === MeetingViewType.GRID) {
					// Set the view to switch to CINEMA
					draft.activeMeeting.meetingViewSelected = MeetingViewType.CINEMA;
					// Set the previous view to GRID to switch back to it when unpinning
					draft.activeMeeting.pinnedTile = {
						...tile,
						previousViewType: MeetingViewType.GRID
					};
				}
			}),
			false,
			'AM/SET_PINNED_TILE'
		);
	},
	setBackgroundStream: (stream: MediaStream): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.virtualBackground.updatedStream = stream;
			}),
			false,
			'AM/SET_BACKGROUND_STREAM'
		);
	},
	removeBackgroundStream: (): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				delete draft.activeMeeting.virtualBackground.updatedStream;
			}),
			false,
			'AM/REMOVE_BACKGROUND_STREAM'
		);
	},
	setBackgroundImage: (image: VirtualBackgroundType): void => {
		set(
			produce((draft: RootStore) => {
				if (!draft.activeMeeting) return;
				draft.activeMeeting.virtualBackground.backgroundImage = image;
			}),
			false,
			'AM/SET_BACKGROUND_IMAGE'
		);
	}
});
