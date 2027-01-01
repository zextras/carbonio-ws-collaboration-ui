/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { meetingVideoWatchedChangedEventHandler } from './MeetingVideoWatchedChangedEventHandler';
import useStore from '../../../store/Store';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import { MeetingVideoWatchedChangedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { RootStore } from '../../../types/store/StoreTypes';
import { normalizeEventType } from '../normalizedEventType';

const room = createMockRoom();
const meeting = createMockMeeting({ roomId: room.id });
const setVideoWatched = vi.fn();

const event = (
	overrides: Partial<MeetingVideoWatchedChangedEvent> = {}
): MeetingVideoWatchedChangedEvent => ({
	type: WsEventType.MEETING_VIDEO_WATCHED_CHANGED,
	sentDate: '2022-01-01T00:00:00.000Z',
	meetingId: meeting.id,
	userId: 'myUserId',
	watched: false,
	changedAt: 1000,
	...overrides
});

beforeEach(() => {
	setVideoWatched.mockClear();
	const store = useStore.getState();
	store.setLoginInfo({ id: 'myUserId', name: 'User' });
	store.addRooms([room]);
	store.addMeetings([meeting]);
	store.meetingConnection(meeting.id);
	useStore.setState({
		activeMeeting: { ...useStore.getState().activeMeeting, videoOutConn: { setVideoWatched } }
	} as unknown as RootStore);
});

describe('MeetingVideoWatchedChangedEventHandler', () => {
	test.each([false, true])('my own event of the active meeting forwards watched=%s', (watched) => {
		meetingVideoWatchedChangedEventHandler(event({ watched }));
		expect(setVideoWatched).toHaveBeenCalledWith(watched, 1000);
	});

	test('an event for another user is ignored', () => {
		meetingVideoWatchedChangedEventHandler(event({ userId: 'someoneElse' }));
		expect(setVideoWatched).not.toHaveBeenCalled();
	});

	test('an event for another meeting is ignored', () => {
		meetingVideoWatchedChangedEventHandler(event({ meetingId: 'otherMeeting' }));
		expect(setVideoWatched).not.toHaveBeenCalled();
	});

	test('the backend name is normalized', () => {
		const normalized = normalizeEventType({ type: 'MEETING_VIDEO_WATCHED_CHANGED', watched: true });
		expect(normalized.type).toBe(WsEventType.MEETING_VIDEO_WATCHED_CHANGED);
	});
});
