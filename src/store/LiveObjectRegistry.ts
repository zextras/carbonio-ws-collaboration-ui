/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Track } from 'livekit-client';

import type MeetingMediaSession from '../network/media/MeetingMediaSession';

const tracks = new Map<string, Map<string, Track>>();
const mediaSessions = new Map<string, MeetingMediaSession>();

export const setRegisteredTrack = (meetingId: string, key: string, track: Track): void => {
	const meetingTracks = tracks.get(meetingId) ?? new Map<string, Track>();
	meetingTracks.set(key, track);
	tracks.set(meetingId, meetingTracks);
};

export const getRegisteredTrack = (
	meetingId: string | undefined,
	key: string | undefined
): Track | undefined => (meetingId && key ? tracks.get(meetingId)?.get(key) : undefined);

export const removeRegisteredTrack = (meetingId: string, key: string): void => {
	tracks.get(meetingId)?.delete(key);
};

export const retainRegisteredTracks = (meetingId: string, keysToKeep: string[]): void => {
	const meetingTracks = tracks.get(meetingId);
	meetingTracks?.forEach((_track, key) => {
		if (!keysToKeep.includes(key)) meetingTracks.delete(key);
	});
};

export const clearRegisteredTracks = (meetingId?: string): void => {
	if (meetingId === undefined) tracks.clear();
	else tracks.delete(meetingId);
};

export const setRegisteredMediaSession = (id: string, session: MeetingMediaSession): void => {
	mediaSessions.set(id, session);
};

export const getRegisteredMediaSession = (
	id: string | undefined
): MeetingMediaSession | undefined => (id ? mediaSessions.get(id) : undefined);

export const removeRegisteredMediaSession = (id: string): void => {
	mediaSessions.delete(id);
};

export const clearLiveObjectRegistry = (): void => {
	tracks.clear();
	mediaSessions.clear();
};
