/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, renderHook } from '@testing-library/react';
import { Track } from 'livekit-client';

import { useMediaTrack } from './useMediaTrack';
import useStore from '../store/Store';
import { createMockRemoteTrack } from '../tests/createLiveKitMock';
import { STREAM_TYPE } from '../types/store/ActiveMeetingTypes';

const meetingId = 'meetingId';
const userId = 'userId';

describe('useMediaTrack', () => {
	beforeEach(() => {
		useStore.getState().initMeetingMedia(meetingId);
	});

	test('returns nothing when there is no entry', () => {
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO));
		expect(result.current).toBeUndefined();
	});

	test('returns the live track and the muted flag of the store entry', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO));
		act(() => {
			useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, track, true);
		});
		expect(result.current).toStrictEqual({ track, muted: true });
	});

	test('re-reads when the muted flag changes and keeps the same track', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, track, true);
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO));
		act(() => {
			useStore.getState().setMediaTrackMuted(meetingId, userId, STREAM_TYPE.VIDEO, false);
		});
		expect(result.current).toStrictEqual({ track, muted: false });
	});

	test('returns the new track when the entry is replaced', () => {
		const first = createMockRemoteTrack(Track.Source.Camera);
		const second = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, first, false);
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO));
		expect(result.current?.track).toBe(first);
		act(() => {
			useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, second, false);
		});
		expect(result.current?.track).toBe(second);
	});

	test('returns nothing after the entry is removed', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, track, false);
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO));
		expect(result.current?.track).toBe(track);
		act(() => {
			useStore.getState().removeMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO);
		});
		expect(result.current).toBeUndefined();
	});

	test('returns nothing for another stream type', () => {
		const track = createMockRemoteTrack(Track.Source.Camera);
		useStore.getState().setMediaTrack(meetingId, userId, STREAM_TYPE.VIDEO, track, false);
		const { result } = renderHook(() => useMediaTrack(meetingId, userId, STREAM_TYPE.SCREEN));
		expect(result.current).toBeUndefined();
	});
});
