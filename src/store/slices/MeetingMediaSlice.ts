/* eslint-disable no-param-reassign */
/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { produce } from 'immer';
import { ConnectionQuality, Track } from 'livekit-client';
import { forEach, isEqual, keys, omit, pick, sortBy } from 'lodash';
import { StateCreator } from 'zustand';

import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import {
	MediaConnectionState,
	MeetingMedia,
	MeetingMediaSlice,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { RootStore } from '../../types/store/StoreTypes';
import {
	clearRegisteredTracks,
	removeRegisteredTrack,
	retainRegisteredTracks,
	setRegisteredTrack
} from '../LiveObjectRegistry';

export const mediaTrackKey = (userId: string, type: STREAM_TYPE): string => `${userId}-${type}`;

const currentMedia = (draft: RootStore, meetingId: string): MeetingMedia | undefined =>
	draft.meetingMedia?.meetingId === meetingId ? draft.meetingMedia : undefined;

const isCurrentMeeting = (store: RootStore, meetingId: string): boolean =>
	store.meetingMedia?.meetingId === meetingId;

const updateRaisedHands = (media: MeetingMedia): void => {
	const raised = keys(media.participants).filter((id) => media.participants[id].handRaisedAt);
	const raisedHands = sortBy(raised, (id) => media.participants[id].handRaisedAt);
	if (!isEqual(raisedHands, media.raisedHands)) media.raisedHands = raisedHands;
};

export const useMeetingMediaSlice: StateCreator<
	RootStore,
	[['zustand/devtools', never]],
	[],
	MeetingMediaSlice
> = (set, get) => ({
	meetingMedia: undefined,
	initMeetingMedia: (meetingId: string): void => {
		clearRegisteredTracks();
		set(
			produce((draft: RootStore) => {
				draft.meetingMedia = {
					meetingId,
					connectionState: MediaConnectionState.CONNECTING,
					tracks: {},
					participants: {},
					raisedHands: [],
					connectionQuality: {},
					talkingUsers: [],
					audioPlaybackBlocked: false
				};
			}),
			false,
			'MEDIA/INIT'
		);
	},
	clearMeetingMedia: (meetingId: string): void => {
		if (isCurrentMeeting(get(), meetingId)) clearRegisteredTracks(meetingId);
		set(
			produce((draft: RootStore) => {
				if (currentMedia(draft, meetingId)) draft.meetingMedia = undefined;
			}),
			false,
			'MEDIA/CLEAR'
		);
	},
	setMediaConnectionState: (meetingId: string, state: MediaConnectionState): void => {
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (media) media.connectionState = state;
			}),
			false,
			'MEDIA/SET_CONNECTION_STATE'
		);
	},
	setMediaTrack: (
		meetingId: string,
		userId: string,
		type: STREAM_TYPE,
		track: Track,
		muted: boolean
	): void => {
		if (isCurrentMeeting(get(), meetingId)) {
			setRegisteredTrack(meetingId, mediaTrackKey(userId, type), track);
		}
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (media) {
					media.tracks[mediaTrackKey(userId, type)] = {
						kind: track.kind,
						source: track.source,
						sid: track.sid,
						muted
					};
				}
			}),
			false,
			'MEDIA/SET_TRACK'
		);
	},
	removeMediaTrack: (meetingId: string, userId: string, type: STREAM_TYPE): void => {
		if (isCurrentMeeting(get(), meetingId)) {
			removeRegisteredTrack(meetingId, mediaTrackKey(userId, type));
		}
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (media) delete media.tracks[mediaTrackKey(userId, type)];
			}),
			false,
			'MEDIA/REMOVE_TRACK'
		);
	},
	setMediaParticipantState: (
		meetingId: string,
		userId: string,
		state: Omit<ParticipantCallState, 'screenSince'>
	): void => {
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (!media) return;
				const previous = media.participants[userId];
				const screenSince = state.screen
					? (previous?.screenSince ?? new Date().toISOString())
					: undefined;
				const next: ParticipantCallState = { ...state, screenSince };
				if (isEqual(previous, next)) return;
				media.participants[userId] = next;
				updateRaisedHands(media);
			}),
			false,
			'MEDIA/SET_PARTICIPANT_STATE'
		);
	},
	setMediaTrackMuted: (
		meetingId: string,
		userId: string,
		type: STREAM_TYPE,
		muted: boolean
	): void => {
		set(
			produce((draft: RootStore) => {
				const entry = currentMedia(draft, meetingId)?.tracks[mediaTrackKey(userId, type)];
				if (entry) entry.muted = muted;
			}),
			false,
			'MEDIA/SET_TRACK_MUTED'
		);
	},
	setMediaConnectionQuality: (
		meetingId: string,
		userId: string,
		quality: ConnectionQuality
	): void => {
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (media) media.connectionQuality[userId] = quality;
			}),
			false,
			'MEDIA/SET_CONNECTION_QUALITY'
		);
	},
	setMediaTalkingUsers: (meetingId: string, userIds: string[]): void => {
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (!media) return;
				const stillTalking = media.talkingUsers.filter((id) => userIds.includes(id));
				const startedTalking = userIds.filter((id) => !media.talkingUsers.includes(id));
				const talkingUsers = [...stillTalking, ...startedTalking];
				if (!isEqual(talkingUsers, media.talkingUsers)) media.talkingUsers = talkingUsers;
			}),
			false,
			'MEDIA/SET_TALKING_USERS'
		);
	},
	removeMediaParticipant: (meetingId: string, userId: string): void => {
		if (isCurrentMeeting(get(), meetingId)) {
			forEach(Object.values(STREAM_TYPE), (type) =>
				removeRegisteredTrack(meetingId, mediaTrackKey(userId, type))
			);
		}
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (!media) return;
				forEach(Object.values(STREAM_TYPE), (type) => {
					delete media.tracks[mediaTrackKey(userId, type)];
				});
				delete media.connectionQuality[userId];
				media.talkingUsers = media.talkingUsers.filter((id) => id !== userId);
				media.participants = omit(media.participants, userId);
				updateRaisedHands(media);
			}),
			false,
			'MEDIA/REMOVE_PARTICIPANT'
		);
	},
	clearRemoteMedia: (meetingId: string, localUserId: string | undefined): void => {
		if (isCurrentMeeting(get(), meetingId)) {
			retainRegisteredTracks(
				meetingId,
				Object.values(STREAM_TYPE).map((type) => mediaTrackKey(localUserId ?? '', type))
			);
		}
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (!media) return;
				const localKeys = Object.values(STREAM_TYPE).map((type) =>
					mediaTrackKey(localUserId ?? '', type)
				);
				media.tracks = pick(media.tracks, localKeys);
				media.connectionQuality = pick(media.connectionQuality, [localUserId ?? '']);
				media.participants = pick(media.participants, [localUserId ?? '']);
				updateRaisedHands(media);
				media.talkingUsers = [];
			}),
			false,
			'MEDIA/CLEAR_REMOTE'
		);
	},
	setAudioPlaybackBlocked: (meetingId: string, blocked: boolean): void => {
		set(
			produce((draft: RootStore) => {
				const media = currentMedia(draft, meetingId);
				if (media) media.audioPlaybackBlocked = blocked;
			}),
			false,
			'MEDIA/SET_AUDIO_PLAYBACK_BLOCKED'
		);
	}
});
