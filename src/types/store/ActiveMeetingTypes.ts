/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type ActiveMeetingSlice = {
	activeMeeting: ActiveMeeting | undefined;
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
	) => void;
	meetingDisconnection: (meetingId: string) => void;
	setLocalStreams: (streamType: STREAM_TYPE, stream: MediaStream) => void;
	removeLocalStreams: (streamType: STREAM_TYPE) => void;
	setSelectedDeviceId: (streamType: STREAM_TYPE, deviceId: string) => void;
	setMeetingSidebarStatus: (sidebarType: MeetingAccordionType, status: boolean) => void;
	setMeetingChatVisibility: (visibilityStatus: MeetingChatVisibility) => void;
	setMeetingViewSelected: (viewType: MeetingViewType) => void;
	setUpdateSubscription: (meetingId: string, subscriptions: Subscription[]) => void;
	setIsCarouseVisible: (status: boolean) => void;
	setPinnedTile: (tile: TileData | undefined) => void;
	setBackgroundStream: (stream: MediaStream) => void;
	removeBackgroundStream: () => void;
	setBackgroundImage: (image: VirtualBackgroundType) => void;
};

export type ActiveMeeting = {
	meetingId: string;
	mediaSessionId: string;
	localStreams: LocalStreams;
	sidebarStatus: SidebarStatus;
	chatVisibility: MeetingChatVisibility;
	meetingViewSelected: MeetingViewType;
	isCarouselVisible: boolean;
	virtualBackground: VirtualBackground;
	pinnedTile?: PinnedTile;
};

export enum MeetingAccordionType {
	GENERAL = 'general',
	PARTICIPANTS = 'participants',
	WAITING_LIST = 'waitingList',
	RECORDING = 'recording',
	VISUAL_EFFECTS = 'visualEffects',
	RAISE_HAND = 'raiseHand'
}

export type SidebarStatus = {
	[MeetingAccordionType.GENERAL]: boolean;
	[MeetingAccordionType.PARTICIPANTS]: boolean;
	[MeetingAccordionType.WAITING_LIST]: boolean;
	[MeetingAccordionType.RECORDING]: boolean;
	[MeetingAccordionType.VISUAL_EFFECTS]: boolean;
	[MeetingAccordionType.RAISE_HAND]: boolean;
};

export enum MeetingViewType {
	CINEMA = 'cinema',
	GRID = 'grid'
}

export enum MeetingChatVisibility {
	CLOSED = 'closed',
	OPEN = 'open',
	EXPANDED = 'expanded'
}

export type LocalStreams = {
	audio?: MediaStream;
	video?: MediaStream;
	screen?: MediaStream;
	selectedAudioDeviceId?: string;
	selectedVideoDeviceId?: string;
};

export enum STREAM_TYPE {
	SCREEN = 'screen',
	VIDEO = 'video',
	AUDIO = 'audio'
}

export type TileData = {
	userId: string;
	type: STREAM_TYPE;
	creationDate?: string;
};

export type Subscription = Pick<TileData, 'userId' | 'type'>;

export type PinnedTile = TileData & { previousViewType?: MeetingViewType };

export type VirtualBackground = {
	backgroundImage: VirtualBackgroundType;
	updatedStream?: MediaStream;
};

export enum VirtualBackgroundType {
	NONE = 'None',
	BLUR = 'Blur',
	HOME = 'Home',
	JAL_MAHAL = 'JalMahal',
	LIVING_ROOM = 'LivingRoom',
	MOUNTAINS = 'Mountains',
	OFFICE = 'Office',
	COWORKING = 'Coworking',
	IVY = 'Ivy'
}

export type MediaIntent = {
	audioStreamEnabled: boolean;
	videoStreamEnabled: boolean;
};
