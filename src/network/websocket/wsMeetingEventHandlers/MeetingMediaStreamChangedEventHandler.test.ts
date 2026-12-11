/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { meetingMediaStreamChangedEventHandler } from './MeetingMediaStreamChangedEventHandler';
import { getActiveMeeting } from '../../../store/selectors/ActiveMeetingSelectors';
import useStore from '../../../store/Store';
import {
	createMockMeeting,
	createMockParticipants,
	createMockRoom
} from '../../../tests/createMock';
import { mockPlayAudio } from '../../../tests/setupTests';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import { MeetingMediaStreamChangedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';

const room = createMockRoom();
const meeting = createMockMeeting({ roomId: room.id });

const event: MeetingMediaStreamChangedEvent = {
	type: WsEventType.MEETING_MEDIA_STREAM_CHANGED,
	sentDate: '2022-01-01T00:00:00.000Z',
	meetingId: meeting.id,
	userId: 'userId',
	mediaType: STREAM_TYPE.VIDEO,
	active: true
};

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'myUserId', name: 'User' });
	store.addRooms([room]);
	store.addMeetings([meeting]);
	store.meetingConnection(meeting.id);
	store.addParticipant(meeting.id, createMockParticipants({ userId: event.userId }));
});
describe('meetingMediaStreamChangedEventHandler tests', () => {
	test('New stream status information are saved into store', () => {
		meetingMediaStreamChangedEventHandler(event);
		const meet = useStore.getState().meetings[meeting.id];
		expect(meet.participants[event.userId].videoStreamOn).toBe(event.active);
	});

	test('Screen share is pinned when active', () => {
		event.mediaType = STREAM_TYPE.SCREEN;
		meetingMediaStreamChangedEventHandler(event);
		const activeMeeting = getActiveMeeting(useStore.getState(), meeting.id);
		expect(activeMeeting?.pinnedTile).toHaveProperty('userId', event.userId);
		expect(activeMeeting?.pinnedTile).toHaveProperty('type', event.mediaType);
	});

	test('Audio feedback is sent when screen sharing started', () => {
		event.mediaType = STREAM_TYPE.SCREEN;
		meetingMediaStreamChangedEventHandler(event);
		expect(mockPlayAudio).toHaveBeenCalled();
	});

	test('Audio feedback is not sent when screen sharing stopped', () => {
		event.mediaType = STREAM_TYPE.SCREEN;
		event.active = false;
		meetingMediaStreamChangedEventHandler(event);
		expect(mockPlayAudio).not.toHaveBeenCalled();
	});

	test('Audio feedback is not sent for new screen sharing outside active meeting', () => {
		event.mediaType = STREAM_TYPE.SCREEN;
		useStore.getState().meetingDisconnection(meeting.id);
		expect(useStore.getState().activeMeeting).toBeUndefined();
		meetingMediaStreamChangedEventHandler(event);
		expect(mockPlayAudio).not.toHaveBeenCalled();
	});

	test('Audio feedback is not sent for new video', () => {
		event.mediaType = STREAM_TYPE.VIDEO;
		meetingMediaStreamChangedEventHandler(event);
		expect(mockPlayAudio).not.toHaveBeenCalled();
	});

	test('LiveKit-derived track state is not changed by the WSC flag', () => {
		event.mediaType = STREAM_TYPE.VIDEO;
		event.active = false;
		const tracksBefore = useStore.getState().meetingMedia?.tracks;
		meetingMediaStreamChangedEventHandler(event);
		expect(useStore.getState().meetingMedia?.tracks).toBe(tracksBefore);
		expect(useStore.getState().meetings[meeting.id].participants[event.userId].videoStreamOn).toBe(
			false
		);
	});
});
