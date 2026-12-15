/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionQuality, Room, Track } from 'livekit-client';

import useStore from './Store';
import { createMockRemoteTrack } from '../tests/createLiveKitMock';
import { createMockRoom, createMockUser } from '../tests/createMock';
import { STREAM_TYPE } from '../types/store/ActiveMeetingTypes';

const meetingId = 'meetingId';
const localUserId = 'localUserId';
const PARTICIPANTS = 10;
const MAX_SERIALIZED_BYTES = 20 * 1024;
const MAX_WALKED_NODES = 200;

const isLiveKitObject = (value: object): boolean =>
	[Room, Track].some(
		(LiveKitClass) => typeof LiveKitClass === 'function' && value instanceof LiveKitClass
	) ||
	('attach' in value && 'detach' in value) ||
	('emit' in value && 'on' in value && 'off' in value);

const isDomNode = (value: object): boolean => typeof Node !== 'undefined' && value instanceof Node;

// MediaStreams are allowed in the state and are not walked into
const isMediaStream = (value: object): boolean =>
	typeof MediaStream !== 'undefined' && value instanceof MediaStream;

const walkState = (state: unknown): { forbidden: string[]; nodes: number } => {
	const forbidden: string[] = [];
	const seen = new Set<object>();
	const visit = (value: unknown, path: string): void => {
		if (typeof value !== 'object' || value === null || seen.has(value)) return;
		seen.add(value);
		if (isLiveKitObject(value)) forbidden.push(`${path}: livekit-client object`);
		else if (isDomNode(value)) forbidden.push(`${path}: DOM node`);
		if (isMediaStream(value)) return;
		Object.entries(value).forEach(([key, item]) => visit(item, `${path}.${key}`));
	};
	visit(state, 'state');
	return { forbidden, nodes: seen.size };
};

const populateMeeting = (): void => {
	const users = Array.from({ length: PARTICIPANTS }, (_, index) =>
		index === 0 ? localUserId : `remoteUser${index}`
	);
	const store = useStore.getState();
	store.setUserInfo(
		users.map((id) => createMockUser({ id, name: id, email: `${id}@example.com` }))
	);
	store.addRooms([createMockRoom({ id: 'roomId', meetingId })]);
	store.meetingConnection(meetingId, { enabled: true }, { enabled: true });
	users.forEach((userId, index) => {
		const isLocal = userId === localUserId;
		useStore.getState().setMediaParticipantState(meetingId, userId, {
			audio: true,
			video: true,
			screen: isLocal || index === 1
		});
		useStore
			.getState()
			.setMediaTrack(
				meetingId,
				userId,
				STREAM_TYPE.VIDEO,
				createMockRemoteTrack(Track.Source.Camera),
				false
			);
		useStore
			.getState()
			.setMediaTrack(
				meetingId,
				userId,
				STREAM_TYPE.AUDIO,
				createMockRemoteTrack(Track.Source.Microphone),
				false
			);
		if (isLocal || index === 1) {
			useStore
				.getState()
				.setMediaTrack(
					meetingId,
					userId,
					STREAM_TYPE.SCREEN,
					createMockRemoteTrack(Track.Source.ScreenShare),
					false
				);
		}
		useStore.getState().setMediaConnectionQuality(meetingId, userId, ConnectionQuality.Good);
	});
	useStore.getState().setMediaTalkingUsers(meetingId, users.slice(0, 3));
};

describe('Store state during a meeting', () => {
	test('holds no livekit-client object and no DOM node', () => {
		populateMeeting();

		expect(walkState(useStore.getState()).forbidden).toStrictEqual([]);
	});

	test('a structural walk of the state stays small', () => {
		populateMeeting();

		expect(walkState(useStore.getState()).nodes).toBeLessThan(MAX_WALKED_NODES);
	});

	test('serializes to JSON and stays small', () => {
		populateMeeting();

		const serialized = JSON.stringify(useStore.getState());

		expect(serialized.length).toBeLessThan(MAX_SERIALIZED_BYTES);
		const parsed = JSON.parse(serialized);
		expect(Object.keys(parsed.meetingMedia.tracks)).toHaveLength(PARTICIPANTS * 2 + 2);
		expect(parsed.meetingMedia.tracks[`${localUserId}-${STREAM_TYPE.VIDEO}`].muted).toBe(false);
	});
});
