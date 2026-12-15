/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionQuality, Track } from 'livekit-client';

import {
	getAudioPlaybackBlocked,
	getConnectionQualityLevel,
	getHandRaisedList,
	getIsMediaConnected,
	getMediaParticipants,
	getMediaTrack,
	getNameOfFirstTalkingUser,
	getParticipantAudioStatus,
	getParticipantScreenStatus,
	getParticipantVideoStatus,
	getTalkingList,
	getUserHandRank,
	getUserHasHandRaised,
	getUserIsTalking,
	isUnstableLevel
} from './MeetingMediaSelectors';
import { createMockRemoteTrack } from '../../tests/createLiveKitMock';
import { createMockUser } from '../../tests/createMock';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../types/store/MeetingMediaTypes';
import useStore from '../Store';

const meetingId = 'meetingId';
const myUserId = 'myUserId';
const remoteUserId = 'remoteUserId';

const qualityOf = (userId: string): ReturnType<typeof getConnectionQualityLevel> =>
	getConnectionQualityLevel(useStore.getState(), meetingId, userId);

describe('Meeting media selectors', () => {
	beforeEach(() => {
		useStore.getState().setLoginInfo({ id: myUserId, name: 'Me' });
		useStore.getState().initMeetingMedia(meetingId);
	});

	test('getMediaTrack returns the track of the requested meeting only', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaTrack(meetingId, remoteUserId, STREAM_TYPE.VIDEO, track, false);
		expect(
			getMediaTrack(useStore.getState(), meetingId, remoteUserId, STREAM_TYPE.VIDEO)
		).toStrictEqual({
			kind: track.kind,
			source: track.source,
			sid: track.sid,
			muted: false
		});
		expect(
			getMediaTrack(useStore.getState(), 'otherMeeting', remoteUserId, STREAM_TYPE.VIDEO)
		).toBeUndefined();
		expect(
			getMediaTrack(useStore.getState(), meetingId, remoteUserId, STREAM_TYPE.SCREEN)
		).toBeUndefined();
	});

	describe('getConnectionQualityLevel', () => {
		test.each([
			[ConnectionQuality.Excellent, 'good'],
			[ConnectionQuality.Good, 'fair'],
			[ConnectionQuality.Poor, 'poor'],
			[ConnectionQuality.Lost, 'lost'],
			[ConnectionQuality.Unknown, undefined]
		])('maps LiveKit %s to %s while connected', (quality, level) => {
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.CONNECTED);
			useStore.getState().setMediaConnectionQuality(meetingId, remoteUserId, quality);
			expect(qualityOf(remoteUserId)).toBe(level);
		});

		test('is hidden until LiveKit reports a quality', () => {
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.CONNECTED);
			expect(qualityOf(myUserId)).toBeUndefined();
		});

		test('is hidden while the first connection is in progress', () => {
			useStore.getState().setMediaConnectionQuality(meetingId, myUserId, ConnectionQuality.Poor);
			expect(qualityOf(myUserId)).toBeUndefined();
		});

		test('own level is lost and remote levels are hidden while reconnecting', () => {
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.CONNECTED);
			useStore
				.getState()
				.setMediaConnectionQuality(meetingId, myUserId, ConnectionQuality.Excellent);
			useStore
				.getState()
				.setMediaConnectionQuality(meetingId, remoteUserId, ConnectionQuality.Poor);
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.RECONNECTING);
			expect(qualityOf(myUserId)).toBe('lost');
			expect(qualityOf(remoteUserId)).toBeUndefined();
		});

		test('own level is lost and remote levels are hidden after a final disconnection', () => {
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.CONNECTED);
			useStore
				.getState()
				.setMediaConnectionQuality(meetingId, myUserId, ConnectionQuality.Excellent);
			useStore
				.getState()
				.setMediaConnectionQuality(meetingId, remoteUserId, ConnectionQuality.Poor);
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.DISCONNECTED);
			expect(qualityOf(myUserId)).toBe('lost');
			expect(qualityOf(remoteUserId)).toBeUndefined();
		});

		test('is undefined for another meeting', () => {
			useStore.getState().setMediaConnectionState(meetingId, MediaConnectionState.CONNECTED);
			useStore.getState().setMediaConnectionQuality(meetingId, myUserId, ConnectionQuality.Poor);
			expect(getConnectionQualityLevel(useStore.getState(), 'other', myUserId)).toBeUndefined();
		});
	});

	test('isUnstableLevel is true for poor and lost only', () => {
		expect(isUnstableLevel('good')).toBe(false);
		expect(isUnstableLevel('fair')).toBe(false);
		expect(isUnstableLevel('poor')).toBe(true);
		expect(isUnstableLevel('lost')).toBe(true);
	});

	describe('Talking', () => {
		test('getTalkingList and getUserIsTalking read the LiveKit speakers', () => {
			useStore.getState().setMediaTalkingUsers(meetingId, [remoteUserId]);
			expect(getTalkingList(useStore.getState())).toStrictEqual([remoteUserId]);
			expect(getUserIsTalking(useStore.getState(), remoteUserId)).toBe(true);
			expect(getUserIsTalking(useStore.getState(), myUserId)).toBe(false);
		});

		test('getTalkingList is empty without a meeting', () => {
			useStore.getState().clearMeetingMedia(meetingId);
			expect(getTalkingList(useStore.getState())).toStrictEqual([]);
		});

		test('getNameOfFirstTalkingUser returns the first user that started talking', () => {
			useStore.getState().setUserInfo([createMockUser({ id: remoteUserId, name: 'Remote' })]);
			useStore.getState().setMediaTalkingUsers(meetingId, [remoteUserId]);
			useStore.getState().setMediaTalkingUsers(meetingId, [myUserId, remoteUserId]);
			expect(getNameOfFirstTalkingUser(useStore.getState())).toBe('Remote');
		});

		test('getNameOfFirstTalkingUser is undefined when nobody talks', () => {
			expect(getNameOfFirstTalkingUser(useStore.getState())).toBeUndefined();
		});
	});

	test('getAudioPlaybackBlocked reflects the autoplay state', () => {
		expect(getAudioPlaybackBlocked(useStore.getState())).toBe(false);
		useStore.getState().setAudioPlaybackBlocked(meetingId, true);
		expect(getAudioPlaybackBlocked(useStore.getState())).toBe(true);
	});

	describe('Call state', () => {
		const setState = (
			userId: string,
			state: Partial<Record<'audio' | 'video' | 'screen', boolean>> & { handRaisedAt?: string }
		): void =>
			useStore.getState().setMediaParticipantState(meetingId, userId, {
				audio: false,
				video: false,
				screen: false,
				...state
			});

		test('stream statuses come from the LiveKit call state of the same meeting', () => {
			setState(remoteUserId, { audio: true, screen: true });
			const store = useStore.getState();
			expect(getParticipantAudioStatus(store, meetingId, remoteUserId)).toBe(true);
			expect(getParticipantVideoStatus(store, meetingId, remoteUserId)).toBe(false);
			expect(getParticipantScreenStatus(store, meetingId, remoteUserId)).toBe(true);
			expect(getParticipantAudioStatus(store, 'otherMeetingId', remoteUserId)).toBe(false);
			expect(getParticipantAudioStatus(store, meetingId, myUserId)).toBe(false);
			expect(getMediaParticipants(store, meetingId)).toBe(store.meetingMedia?.participants);
			expect(getMediaParticipants(store, 'otherMeetingId')).toBeUndefined();
		});

		test('hand selectors follow the raised hands order', () => {
			setState(remoteUserId, { handRaisedAt: '2026-12-14T10:00:05.000Z' });
			setState(myUserId, { handRaisedAt: '2026-12-14T10:00:00.000Z' });
			const store = useStore.getState();
			expect(getHandRaisedList(store)).toStrictEqual([myUserId, remoteUserId]);
			expect(getUserHasHandRaised(store, remoteUserId)).toBe(true);
			expect(getUserHandRank(store, myUserId)).toBe(1);
			expect(getUserHandRank(store, remoteUserId)).toBe(2);
			expect(getUserHandRank(store, 'nobody')).toBe(0);
			expect(getUserHasHandRaised(store, 'nobody')).toBe(false);
		});

		test('hand selectors are empty without meeting media', () => {
			useStore.getState().clearMeetingMedia(meetingId);
			const store = useStore.getState();
			expect(store.meetingMedia).toBeUndefined();
			expect(getHandRaisedList(store)).toBeUndefined();
			expect(getUserHasHandRaised(store, myUserId)).toBe(false);
		});
	});

	test.each([
		[MediaConnectionState.CONNECTED, true],
		[MediaConnectionState.CONNECTING, false],
		[MediaConnectionState.RECONNECTING, false],
		[MediaConnectionState.DISCONNECTED, false]
	])('getIsMediaConnected is %s → %s', (state, connected) => {
		useStore.getState().setMediaConnectionState(meetingId, state);
		expect(getIsMediaConnected(useStore.getState())).toBe(connected);
	});

	test('getIsMediaConnected is false without meeting media', () => {
		useStore.getState().clearMeetingMedia(meetingId);
		expect(getIsMediaConnected(useStore.getState())).toBe(false);
	});
});
