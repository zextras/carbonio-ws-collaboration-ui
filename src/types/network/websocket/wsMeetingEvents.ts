/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { WsEventType } from './wsEvents';
import { STREAM_TYPE } from '../../store/ActiveMeetingTypes';

export type WsMeetingEvent =
	| MeetingCreatedEvent
	| MeetingStartedEvent
	| MeetingDeclinedEvent
	| MeetingJoinedEvent
	| MeetingLeftEvent
	| MeetingStoppedEvent
	| MeetingDeletedEvent
	| MeetingAudioStreamChangedEvent
	| MeetingMediaStreamChangedEvent
	| MeetingVideoWatchedChangedEvent
	| MeetingAudioAnsweredEvent
	| MeetingSDPOfferedEvent
	| MeetingSDPAnsweredEvent
	| MeetingParticipantSubscribedEvent
	| MeetingParticipantTalkingEvent
	| MeetingParticipantClashedEvent
	| MeetingWaitingParticipantJoinedEvent
	| MeetingUserAcceptedEvent
	| MeetingUserRejectedEvent
	| MeetingWaitingParticipantClashed
	| MeetingRecordingStartedEvent
	| MeetingRecordingStoppedEvent
	| MeetingParticipantHandRaisedEvent
	| MeetingParticipantHandRaisedListEvent
	| MeetingParticipantUplinkStatusChangedEvent;

type BasicMeetingEvent = {
	// 1.6.x backends only: 2.0 events carry the stored time in their own field
	sentDate?: string;
	meetingId: string;
};

export type MeetingCreatedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_CREATED;
	roomId: string;
	createdAt?: string;
};

export type MeetingStartedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_STARTED;
	starterUser: string;
	startedAt: string;
	// WSC 2.0.0: id of the system line, one-to-one rooms only
	systemEventId?: string;
	systemEventCreatedAt?: string;
};

export type MeetingJoinedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_JOINED;
	userId: string;
	joinedAt?: string;
};

export enum MeetingLeftReason {
	LEFT = 'LEFT',
	KICKED = 'KICKED'
}

export type MeetingLeftEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_LEFT;
	userId: string;
	reason?: MeetingLeftReason;
};

export type MeetingStoppedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_STOPPED;
	// WSC 2.0.0: author and id of the system line, one-to-one rooms only
	endedBy?: string;
	systemEventId?: string;
	systemEventCreatedAt?: string;
	durationSec?: number;
};

export type MeetingDeletedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_DELETED;
};

export type MeetingAudioStreamChangedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_AUDIO_STREAM_CHANGED;
	active: boolean;
	userId: string;
	moderatorId?: string;
};

export type MeetingMediaStreamChangedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_MEDIA_STREAM_CHANGED;
	userId: string;
	mediaType: STREAM_TYPE.VIDEO | STREAM_TYPE.SCREEN;
	active: boolean;
};

export type MeetingVideoWatchedChangedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_VIDEO_WATCHED_CHANGED;
	userId: string;
	watched: boolean;
	changedAt: number;
};

export type MeetingAudioAnsweredEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_AUDIO_ANSWERED;
	userId: string;
	sdp: string;
};

export type MeetingSDPOfferedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_SDP_OFFERED;
	userId: string;
	sdp: string;
	mediaType: STREAM_TYPE.VIDEO | STREAM_TYPE.SCREEN;
};

export type MeetingSDPAnsweredEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_SDP_ANSWERED;
	userId: string;
	sdp: string;
	mediaType: STREAM_TYPE.VIDEO | STREAM_TYPE.SCREEN;
};

export type MeetingParticipantSubscribedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_SUBSCRIBED;
	userId: string;
	streams: { userId: string; type: STREAM_TYPE; mid: string }[];
};

export type MeetingParticipantTalkingEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_TALKING;
	userId: string;
	isTalking: boolean;
};

export type MeetingParticipantClashedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_CLASHED;
};

export type MeetingWaitingParticipantJoinedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_WAITING_PARTICIPANT_JOINED;
	userId: string;
};

export type MeetingUserAcceptedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_WAITING_PARTICIPANT_ACCEPTED;
	userId: string;
};

export type MeetingUserRejectedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_WAITING_PARTICIPANT_REJECTED;
	userId: string;
};

export type MeetingWaitingParticipantClashed = BasicMeetingEvent & {
	type: WsEventType.MEETING_WAITING_PARTICIPANT_CLASHED;
};

export type MeetingRecordingStartedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_RECORDING_STARTED;
	userId: string;
	startedAt?: string;
};

export type MeetingRecordingStoppedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_RECORDING_STOPPED;
	userId: string;
};

export type MeetingParticipantHandRaisedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_HAND_RAISED;
	userId: string;
	raised: boolean;
	moderatorId?: string;
	handRaisedAt?: string;
};

export type MeetingParticipantHandRaisedListEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_HAND_RAISED_LIST;
	participants: string[];
};

export type MeetingDeclinedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_DECLINED;
	userId: string;
	// WSC 2.0.0: id of the system line, one-to-one rooms only
	systemEventId?: string;
	systemEventCreatedAt?: string;
};

export type MeetingParticipantUplinkStatusChangedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_UPLINK_STATUS_CHANGED;
	userId: string;
	networkScore: number | null;
	changedAt: number;
	maxUplinkTier?: number | null;
	maxHardwareTier?: number | null;
};
