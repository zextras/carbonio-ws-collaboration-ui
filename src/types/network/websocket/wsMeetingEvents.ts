/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { WsEventType } from './wsEvents';

export type WsMeetingEvent =
	| MeetingCreatedEvent
	| MeetingStartedEvent
	| MeetingDeclinedEvent
	| MeetingJoinedEvent
	| MeetingLeftEvent
	| MeetingStoppedEvent
	| MeetingDeletedEvent
	| MeetingParticipantClashedEvent
	| MeetingWaitingParticipantJoinedEvent
	| MeetingUserAcceptedEvent
	| MeetingUserRejectedEvent
	| MeetingWaitingParticipantClashed
	| MeetingRecordingStartedEvent
	| MeetingRecordingStoppedEvent;

type BasicMeetingEvent = {
	sentDate: string;
	meetingId: string;
};

export type MeetingCreatedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_CREATED;
	roomId: string;
};

export type MeetingStartedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_STARTED;
	starterUser: string;
	startedAt: string;
};

export type MeetingJoinedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_PARTICIPANT_JOINED;
	userId: string;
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
};

export type MeetingDeletedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_DELETED;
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
};

export type MeetingRecordingStoppedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_RECORDING_STOPPED;
	userId: string;
};

export type MeetingDeclinedEvent = BasicMeetingEvent & {
	type: WsEventType.MEETING_DECLINED;
	userId: string;
};
