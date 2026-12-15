/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionQuality } from 'livekit-client';

import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import {
	ConnectionQualityLevel,
	MediaConnectionState,
	MediaTrackState,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { RootStore } from '../../types/store/StoreTypes';
import { mediaTrackKey } from '../slices/MeetingMediaSlice';

const FALLBACK_ARRAY: string[] = [];

const QUALITY_LEVEL: Record<ConnectionQuality, ConnectionQualityLevel | undefined> = {
	[ConnectionQuality.Excellent]: 'good',
	[ConnectionQuality.Good]: 'fair',
	[ConnectionQuality.Poor]: 'poor',
	[ConnectionQuality.Lost]: 'lost',
	[ConnectionQuality.Unknown]: undefined
};

export const isUnstableLevel = (level: ConnectionQualityLevel): boolean =>
	level === 'poor' || level === 'lost';

export const getMediaTrack = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined,
	type: STREAM_TYPE
): MediaTrackState | undefined => {
	if (!meetingId || !userId || store.meetingMedia?.meetingId !== meetingId) return undefined;
	return store.meetingMedia.tracks[mediaTrackKey(userId, type)];
};

export const getMediaConnectionState = (store: RootStore): MediaConnectionState | undefined =>
	store.meetingMedia?.connectionState;

export const getIsMediaConnected = (store: RootStore): boolean =>
	store.meetingMedia?.connectionState === MediaConnectionState.CONNECTED;

export const getConnectionQualityLevel = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): ConnectionQualityLevel | undefined => {
	const media = store.meetingMedia;
	if (!meetingId || !userId || media?.meetingId !== meetingId) return undefined;
	const isOwn = userId === store.session.id;
	switch (media.connectionState) {
		case MediaConnectionState.RECONNECTING:
		case MediaConnectionState.DISCONNECTED:
			return isOwn ? 'lost' : undefined;
		case MediaConnectionState.CONNECTED: {
			const quality = media.connectionQuality[userId];
			return quality ? QUALITY_LEVEL[quality] : undefined;
		}
		default:
			return undefined;
	}
};

export const getTalkingList = (store: RootStore): string[] =>
	store.meetingMedia?.talkingUsers ?? FALLBACK_ARRAY;

export const getNameOfFirstTalkingUser = (store: RootStore): string | undefined => {
	const id = store.meetingMedia?.talkingUsers[0];
	if (id) {
		return store.users[id]?.name || store.users[id]?.email || '';
	}
	return undefined;
};

export const getUserIsTalking = (store: RootStore, userId: string): boolean =>
	!!store.meetingMedia?.talkingUsers.includes(userId);

export const getAudioPlaybackBlocked = (store: RootStore): boolean =>
	!!store.meetingMedia?.audioPlaybackBlocked;

const getCallState = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): ParticipantCallState | undefined =>
	meetingId && userId && store.meetingMedia?.meetingId === meetingId
		? store.meetingMedia.participants[userId]
		: undefined;

export const getMediaParticipants = (
	store: RootStore,
	meetingId: string | undefined
): Record<string, ParticipantCallState> | undefined =>
	meetingId && store.meetingMedia?.meetingId === meetingId
		? store.meetingMedia.participants
		: undefined;

export const getParticipantAudioStatus = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): boolean => getCallState(store, meetingId, userId)?.audio ?? false;

export const getParticipantVideoStatus = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): boolean => getCallState(store, meetingId, userId)?.video ?? false;

export const getParticipantScreenStatus = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): boolean => getCallState(store, meetingId, userId)?.screen ?? false;

export const getParticipantScreenSince = (
	store: RootStore,
	meetingId: string | undefined,
	userId: string | undefined
): string | undefined => getCallState(store, meetingId, userId)?.screenSince;

export const getUserHasHandRaised = (store: RootStore, userId: string): boolean =>
	!!store.meetingMedia?.participants[userId]?.handRaisedAt;

// 0 means that the user is not found in the array
export const getUserHandRank = (store: RootStore, userId: string): number => {
	const index = store.meetingMedia?.raisedHands.indexOf(userId) ?? -1;
	return index >= 0 ? index + 1 : 0;
};

export const getHandRaisedList = (store: RootStore): string[] | undefined =>
	store.meetingMedia?.raisedHands;
