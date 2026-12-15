/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionQuality, Track } from 'livekit-client';

import { createMockRemoteTrack } from '../../tests/createLiveKitMock';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../types/store/MeetingMediaTypes';
import { getRegisteredTrack } from '../LiveObjectRegistry';
import useStore from '../Store';

const meetingId = 'meetingId';
const otherMeetingId = 'otherMeetingId';
const localUserId = 'localUserId';
const remoteUserId = 'remoteUserId';

const media = (): ReturnType<typeof useStore.getState>['meetingMedia'] =>
	useStore.getState().meetingMedia;

describe('Meeting media slice', () => {
	beforeEach(() => {
		useStore.getState().initMeetingMedia(meetingId);
	});

	test('initMeetingMedia starts connecting with empty media state', () => {
		expect(media()).toStrictEqual({
			meetingId,
			connectionState: MediaConnectionState.CONNECTING,
			tracks: {},
			participants: {},
			raisedHands: [],
			connectionQuality: {},
			talkingUsers: [],
			audioPlaybackBlocked: false
		});
	});

	test('clearMeetingMedia removes the state of the same meeting only', () => {
		useStore.getState().clearMeetingMedia(otherMeetingId);
		expect(media()?.meetingId).toBe(meetingId);
		useStore.getState().clearMeetingMedia(meetingId);
		expect(media()).toBeUndefined();
	});

	test('updates are ignored for another meeting', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaConnectionState(otherMeetingId, MediaConnectionState.CONNECTED);
		useStore
			.getState()
			.setMediaTrack(otherMeetingId, remoteUserId, STREAM_TYPE.VIDEO, track, false);
		useStore
			.getState()
			.setMediaConnectionQuality(otherMeetingId, remoteUserId, ConnectionQuality.Poor);
		useStore.getState().setMediaTalkingUsers(otherMeetingId, [remoteUserId]);
		useStore.getState().setAudioPlaybackBlocked(otherMeetingId, true);
		expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTING);
		expect(media()?.tracks).toStrictEqual({});
		expect(media()?.connectionQuality).toStrictEqual({});
		expect(media()?.talkingUsers).toStrictEqual([]);
		expect(media()?.audioPlaybackBlocked).toBe(false);
	});

	test('setMediaConnectionState stores the room connection state', () => {
		useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.RECONNECTING);
		expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING);
	});

	describe('Tracks', () => {
		test('setMediaTrack stores the track by user and stream type', () => {
			const track = createMockRemoteTrack(Track.Source.Camera);
			useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, track, true);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`]).toStrictEqual({
				kind: track.kind,
				source: track.source,
				sid: track.sid,
				muted: true
			});
		});

		test('the stored track is the LiveKit instance itself', () => {
			const track = createMockRemoteTrack(Track.Source.Camera);
			useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, track, false);
			expect(getRegisteredTrack(meetingId, `${remoteUserId}-${STREAM_TYPE.VIDEO}`)).toBe(track);
		});

		test('setMediaTrackMuted updates an existing track only', () => {
			const track = createMockRemoteTrack(Track.Source.Camera);
			useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, track, false);
			useStore.getState().setMediaTrackMuted(meetingId, remoteUserId, STREAM_TYPE.VIDEO, true);
			useStore.getState().setMediaTrackMuted(meetingId, remoteUserId, STREAM_TYPE.SCREEN, true);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`].muted).toBe(true);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.SCREEN}`]).toBeUndefined();
		});

		test('removeMediaTrack deletes the track', () => {
			const track = createMockRemoteTrack(Track.Source.ScreenShare);
			useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.SCREEN, track, false);
			useStore.getState().removeMediaTrack(meetingId, remoteUserId, STREAM_TYPE.SCREEN);
			expect(media()?.tracks).toStrictEqual({});
		});
	});

	test('setMediaConnectionQuality stores the quality per user', () => {
		useStore.getState().setMediaConnectionQuality(meetingId, remoteUserId, ConnectionQuality.Poor);
		useStore
			.getState()
			.setMediaConnectionQuality(meetingId, localUserId, ConnectionQuality.Excellent);
		expect(media()?.connectionQuality).toStrictEqual({
			[remoteUserId]: ConnectionQuality.Poor,
			[localUserId]: ConnectionQuality.Excellent
		});
	});

	describe('Talking users', () => {
		test('keeps the order in which users started talking', () => {
			useStore.getState().setMediaTalkingUsers(meetingId, ['user1']);
			useStore.getState().setMediaTalkingUsers(meetingId, ['user2', 'user1']);
			expect(media()?.talkingUsers).toStrictEqual(['user1', 'user2']);
		});

		test('removes users that stopped talking', () => {
			useStore.getState().setMediaTalkingUsers(meetingId, ['user1', 'user2']);
			useStore.getState().setMediaTalkingUsers(meetingId, ['user2']);
			expect(media()?.talkingUsers).toStrictEqual(['user2']);
			useStore.getState().setMediaTalkingUsers(meetingId, []);
			expect(media()?.talkingUsers).toStrictEqual([]);
		});

		test('keeps the same list when only the loudness order changes', () => {
			useStore.getState().setMediaTalkingUsers(meetingId, ['user1', 'user2']);
			const before = media()?.talkingUsers;
			useStore.getState().setMediaTalkingUsers(meetingId, ['user2', 'user1']);
			expect(media()?.talkingUsers).toBe(before);
		});
	});

	test('removeMediaParticipant drops tracks, quality and talking state of the user', () => {
		const camera = createMockRemoteTrack(Track.Source.Camera);
		const microphone = createMockRemoteTrack(Track.Source.Microphone);
		useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, camera, false);
		useStore
			.getState()
			.setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.AUDIO, microphone, false);
		useStore.getState().setMediaConnectionQuality(meetingId, remoteUserId, ConnectionQuality.Good);
		useStore.getState().setMediaTalkingUsers(meetingId, [remoteUserId, 'user2']);
		useStore.getState().removeMediaParticipant(meetingId, remoteUserId);
		expect(media()?.tracks).toStrictEqual({});
		expect(media()?.connectionQuality).toStrictEqual({});
		expect(media()?.talkingUsers).toStrictEqual(['user2']);
	});

	test('clearRemoteMedia keeps only the local tracks and quality', () => {
		const localCamera = createMockRemoteTrack(Track.Source.Camera);
		const remoteCamera = createMockRemoteTrack(Track.Source.Camera);
		useStore
			.getState()
			.setMediaTrack(meetingId, localUserId, STREAM_TYPE.VIDEO, localCamera, false);
		useStore
			.getState()
			.setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, remoteCamera, false);
		useStore.getState().setMediaConnectionQuality(meetingId, localUserId, ConnectionQuality.Good);
		useStore.getState().setMediaConnectionQuality(meetingId, remoteUserId, ConnectionQuality.Good);
		useStore.getState().setMediaTalkingUsers(meetingId, [localUserId, remoteUserId]);
		useStore.getState().clearRemoteMedia(meetingId, localUserId);
		expect(Object.keys(media()?.tracks ?? {})).toStrictEqual([
			`${localUserId}-${STREAM_TYPE.VIDEO}`
		]);
		expect(media()?.connectionQuality).toStrictEqual({ [localUserId]: ConnectionQuality.Good });
		expect(media()?.talkingUsers).toStrictEqual([]);
	});

	test('setAudioPlaybackBlocked stores the autoplay state', () => {
		useStore.getState().setAudioPlaybackBlocked(meetingId, true);
		expect(media()?.audioPlaybackBlocked).toBe(true);
	});

	describe('Call state', () => {
		const off = { audio: false, video: false, screen: false };

		test('setMediaParticipantState stores the state and keeps the screen start time', () => {
			useStore.getState().setMediaParticipantState(meetingId, remoteUserId, off);
			expect(media()?.participants[remoteUserId]).toStrictEqual({ ...off, screenSince: undefined });
			useStore
				.getState()
				.setMediaParticipantState(meetingId, remoteUserId, { ...off, screen: true });
			const screenSince = media()?.participants[remoteUserId]?.screenSince;
			expect(screenSince).toBeDefined();
			vi.advanceTimersByTime(1000);
			useStore
				.getState()
				.setMediaParticipantState(meetingId, remoteUserId, { ...off, screen: true, audio: true });
			expect(media()?.participants[remoteUserId]?.screenSince).toBe(screenSince);
			useStore.getState().setMediaParticipantState(meetingId, remoteUserId, off);
			expect(media()?.participants[remoteUserId]?.screenSince).toBeUndefined();
		});

		test('setMediaParticipantState keeps the same object when nothing changed', () => {
			useStore.getState().setMediaParticipantState(meetingId, remoteUserId, off);
			const participants = media()?.participants;
			useStore.getState().setMediaParticipantState(meetingId, remoteUserId, off);
			expect(media()?.participants).toBe(participants);
		});

		test('raised hands are ordered by the time they were raised', () => {
			const store = useStore.getState();
			store.setMediaParticipantState(meetingId, 'late', {
				...off,
				handRaisedAt: '2026-12-14T10:00:05.000Z'
			});
			store.setMediaParticipantState(meetingId, 'early', {
				...off,
				handRaisedAt: '2026-12-14T10:00:00.000Z'
			});
			store.setMediaParticipantState(meetingId, remoteUserId, off);
			expect(media()?.raisedHands).toStrictEqual(['early', 'late']);
			store.setMediaParticipantState(meetingId, 'early', off);
			expect(media()?.raisedHands).toStrictEqual(['late']);
		});

		test('removeMediaParticipant and clearRemoteMedia drop the call state of remote users', () => {
			const store = useStore.getState();
			const raised = { ...off, handRaisedAt: '2026-12-14T10:00:00.000Z' };
			store.setMediaParticipantState(meetingId, localUserId, raised);
			store.setMediaParticipantState(meetingId, remoteUserId, raised);
			store.setMediaParticipantState(meetingId, 'user2', raised);
			store.removeMediaParticipant(meetingId, 'user2');
			expect(Object.keys(media()?.participants ?? {})).toStrictEqual([localUserId, remoteUserId]);
			store.clearRemoteMedia(meetingId, localUserId);
			expect(Object.keys(media()?.participants ?? {})).toStrictEqual([localUserId]);
			expect(media()?.raisedHands).toStrictEqual([localUserId]);
		});

		test('setMediaParticipantState is ignored for another meeting', () => {
			useStore.getState().setMediaParticipantState(otherMeetingId, remoteUserId, off);
			expect(media()?.participants).toStrictEqual({});
		});
	});
});
