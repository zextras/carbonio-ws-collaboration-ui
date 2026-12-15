/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Track } from 'livekit-client';

import {
	clearLiveObjectRegistry,
	clearRegisteredTracks,
	getRegisteredMediaSession,
	getRegisteredTrack,
	removeRegisteredMediaSession,
	removeRegisteredTrack,
	retainRegisteredTracks,
	setRegisteredMediaSession,
	setRegisteredTrack
} from './LiveObjectRegistry';
import { getMediaSession } from './selectors/ActiveMeetingSelectors';
import useStore from './Store';
import MeetingMediaSession from '../network/media/MeetingMediaSession';
import { createMockRemoteTrack } from '../tests/createLiveKitMock';
import { STREAM_TYPE } from '../types/store/ActiveMeetingTypes';

const meetingId = 'meetingId';
const KEY = 'user-video';

describe('Live object registry', () => {
	test('sets and gets a track by meeting and key', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		setRegisteredTrack(meetingId, KEY, track);
		expect(getRegisteredTrack(meetingId, KEY)).toBe(track);
		expect(getRegisteredTrack('other', KEY)).toBeUndefined();
		expect(getRegisteredTrack(undefined, KEY)).toBeUndefined();
	});

	test('replaces the track stored under the same key', () => {
		const first = createMockRemoteTrack(Track.Source.Camera);
		const second = createMockRemoteTrack(Track.Source.Camera);
		setRegisteredTrack(meetingId, KEY, first);
		setRegisteredTrack(meetingId, KEY, second);
		expect(getRegisteredTrack(meetingId, KEY)).toBe(second);
	});

	test('removes one track, retains a subset, clears a meeting or everything', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		['a', 'b', 'c'].forEach((key) => setRegisteredTrack(meetingId, key, track));
		setRegisteredTrack('other', 'a', track);
		removeRegisteredTrack(meetingId, 'a');
		expect(getRegisteredTrack(meetingId, 'a')).toBeUndefined();
		retainRegisteredTracks(meetingId, ['b']);
		expect(getRegisteredTrack(meetingId, 'b')).toBe(track);
		expect(getRegisteredTrack(meetingId, 'c')).toBeUndefined();
		clearRegisteredTracks(meetingId);
		expect(getRegisteredTrack(meetingId, 'b')).toBeUndefined();
		expect(getRegisteredTrack('other', 'a')).toBe(track);
		clearRegisteredTracks();
		expect(getRegisteredTrack('other', 'a')).toBeUndefined();
	});

	test('sets, gets and removes a media session', () => {
		const session = {} as MeetingMediaSession;
		setRegisteredMediaSession('id', session);
		expect(getRegisteredMediaSession('id')).toBe(session);
		removeRegisteredMediaSession('id');
		expect(getRegisteredMediaSession('id')).toBeUndefined();
		expect(getRegisteredMediaSession(undefined)).toBeUndefined();
	});

	test('clearLiveObjectRegistry empties tracks and sessions', () => {
		setRegisteredTrack(meetingId, 'a', createMockRemoteTrack(Track.Source.Camera));
		setRegisteredMediaSession('id', {} as MeetingMediaSession);
		clearLiveObjectRegistry();
		expect(getRegisteredTrack(meetingId, 'a')).toBeUndefined();
		expect(getRegisteredMediaSession('id')).toBeUndefined();
	});

	describe('lifecycle through the store', () => {
		const key = (userId: string, type: STREAM_TYPE): string => `${userId}-${type}`;

		beforeEach(() => {
			useStore.getState().initMeetingMedia(meetingId);
		});

		test('removeMediaTrack, removeMediaParticipant and clearRemoteMedia release the tracks', () => {
			const track = createMockRemoteTrack(Track.Source.Camera);
			const set = (userId: string, type: STREAM_TYPE): void =>
				useStore.getState().setMediaTrack(meetingId, userId, type, track, false);
			set('local', STREAM_TYPE.VIDEO);
			set('remote', STREAM_TYPE.VIDEO);
			set('remote', STREAM_TYPE.AUDIO);
			set('gone', STREAM_TYPE.SCREEN);
			useStore.getState().removeMediaTrack(meetingId, 'remote', STREAM_TYPE.AUDIO);
			expect(getRegisteredTrack(meetingId, key('remote', STREAM_TYPE.AUDIO))).toBeUndefined();
			useStore.getState().removeMediaParticipant(meetingId, 'gone');
			expect(getRegisteredTrack(meetingId, key('gone', STREAM_TYPE.SCREEN))).toBeUndefined();
			useStore.getState().clearRemoteMedia(meetingId, 'local');
			expect(getRegisteredTrack(meetingId, key('remote', STREAM_TYPE.VIDEO))).toBeUndefined();
			expect(getRegisteredTrack(meetingId, key('local', STREAM_TYPE.VIDEO))).toBe(track);
		});

		test('clearMeetingMedia releases the tracks of the meeting', () => {
			useStore
				.getState()
				.setMediaTrack(
					meetingId,
					'user',
					STREAM_TYPE.VIDEO,
					createMockRemoteTrack(Track.Source.Camera),
					false
				);
			useStore.getState().clearMeetingMedia(meetingId);
			expect(getRegisteredTrack(meetingId, key('user', STREAM_TYPE.VIDEO))).toBeUndefined();
		});

		test('a track for a meeting that is not the current one is not registered', () => {
			useStore
				.getState()
				.setMediaTrack(
					'other',
					'user',
					STREAM_TYPE.VIDEO,
					createMockRemoteTrack(Track.Source.Camera),
					false
				);
			expect(getRegisteredTrack('other', key('user', STREAM_TYPE.VIDEO))).toBeUndefined();
		});

		test('the media session is released when the meeting ends', () => {
			useStore.getState().meetingConnection(meetingId);
			const id = useStore.getState().activeMeeting!.mediaSessionId;
			expect(getRegisteredMediaSession(id)).toBe(getMediaSession(useStore.getState()));
			useStore.getState().meetingDisconnection(meetingId);
			expect(getRegisteredMediaSession(id)).toBeUndefined();
		});
	});
});
