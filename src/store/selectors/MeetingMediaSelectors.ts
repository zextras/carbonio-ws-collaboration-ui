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
	MediaTrack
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
): MediaTrack | undefined => {
	if (!meetingId || !userId || store.meetingMedia?.meetingId !== meetingId) return undefined;
	return store.meetingMedia.tracks[mediaTrackKey(userId, type)];
};

export const getMediaConnectionState = (store: RootStore): MediaConnectionState | undefined =>
	store.meetingMedia?.connectionState;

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
