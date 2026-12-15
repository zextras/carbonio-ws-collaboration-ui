/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionQuality, Track } from 'livekit-client';

import { STREAM_TYPE } from './ActiveMeetingTypes';

export enum MediaConnectionState {
	CONNECTING = 'connecting',
	CONNECTED = 'connected',
	RECONNECTING = 'reconnecting',
	DISCONNECTED = 'disconnected'
}

export enum MediaEndReason {
	KICKED = 'kicked',
	STOPPED = 'stopped',
	CLASHED = 'clashed',
	REMOVED = 'removed'
}

export type ConnectionQualityLevel = 'good' | 'fair' | 'poor' | 'lost';

export type MediaTrackState = {
	kind: Track.Kind;
	source: Track.Source;
	sid?: string;
	muted: boolean;
};

export type MediaTrack = {
	track: Track;
	muted: boolean;
};

export type ParticipantCallState = {
	audio: boolean;
	video: boolean;
	screen: boolean;
	screenSince?: string;
	handRaisedAt?: string;
};

export type MeetingMedia = {
	meetingId: string;
	connectionState: MediaConnectionState;
	tracks: Record<string, MediaTrackState>;
	participants: Record<string, ParticipantCallState>;
	raisedHands: string[];
	connectionQuality: Record<string, ConnectionQuality>;
	talkingUsers: string[];
	audioPlaybackBlocked: boolean;
};

export type MeetingMediaSlice = {
	meetingMedia: MeetingMedia | undefined;
	initMeetingMedia: (meetingId: string) => void;
	clearMeetingMedia: (meetingId: string) => void;
	setMediaConnectionState: (meetingId: string, state: MediaConnectionState) => void;
	setMediaTrack: (
		meetingId: string,
		userId: string,
		type: STREAM_TYPE,
		track: Track,
		muted: boolean
	) => void;
	removeMediaTrack: (meetingId: string, userId: string, type: STREAM_TYPE) => void;
	setMediaParticipantState: (
		meetingId: string,
		userId: string,
		state: Omit<ParticipantCallState, 'screenSince'>
	) => void;
	setMediaTrackMuted: (
		meetingId: string,
		userId: string,
		type: STREAM_TYPE,
		muted: boolean
	) => void;
	setMediaConnectionQuality: (
		meetingId: string,
		userId: string,
		quality: ConnectionQuality
	) => void;
	setMediaTalkingUsers: (meetingId: string, userIds: string[]) => void;
	removeMediaParticipant: (meetingId: string, userId: string) => void;
	clearRemoteMedia: (meetingId: string, localUserId: string | undefined) => void;
	setAudioPlaybackBlocked: (meetingId: string, blocked: boolean) => void;
};
