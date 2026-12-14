/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MockInstance } from 'vitest';

import { meetingLeftEventHandler } from './MeetingLeftEventHandler';
import { EventName } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import { setMockCallState } from '../../../tests/createLiveKitMock';
import {
	createMockMeeting,
	createMockParticipants,
	createMockRoom
} from '../../../tests/createMock';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import {
	MeetingLeftEvent,
	MeetingLeftReason
} from '../../../types/network/websocket/wsMeetingEvents';
import { RoomType } from '../../../types/store/RoomTypes';

const room = createMockRoom();
const meeting = createMockMeeting({ roomId: room.id });

const room2 = createMockRoom({ id: 'groupWith10Participants', type: RoomType.GROUP });
const meetingWith12Participants = createMockMeeting({
	id: 'meetingWith12Participants',
	roomId: room2.id,
	participants: [
		createMockParticipants({ userId: 'user1' }),
		createMockParticipants({ userId: 'user2' }),
		createMockParticipants({ userId: 'user3' }),
		createMockParticipants({ userId: 'user4' }),
		createMockParticipants({ userId: 'user5' }),
		createMockParticipants({ userId: 'user6' }),
		createMockParticipants({ userId: 'user7' }),
		createMockParticipants({ userId: 'user8' }),
		createMockParticipants({ userId: 'user9' }),
		createMockParticipants({ userId: 'user10' }),
		createMockParticipants({ userId: 'user11' }),
		createMockParticipants({ userId: 'user12' })
	]
});
const event: MeetingLeftEvent = {
	type: WsEventType.MEETING_PARTICIPANT_LEFT,
	sentDate: '2022-01-01T00:00:00.000Z',
	meetingId: meeting.id,
	userId: 'userId',
	reason: MeetingLeftReason.LEFT
};

const dispatched = (spy: MockInstance<typeof window.dispatchEvent>): unknown[] =>
	spy.mock.calls.map(([sent]) => ({ type: sent.type, detail: (sent as CustomEvent).detail }));

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'myUserId', name: 'User' });
	store.addRooms([room, room2]);
	store.addMeetings([meeting, meetingWith12Participants]);
	store.meetingConnection(meeting.id);
	store.addParticipant(meeting.id, createMockParticipants({ userId: event.userId }));
});
describe('meetingLeftEventHandler tests', () => {
	test('Left participant information are removed from store', () => {
		meetingLeftEventHandler(event);
		const meet = useStore.getState().meetings[meeting.id];
		expect(meet.participants[event.userId]).toBeUndefined();
	});

	test('Raised hand of the left participant is left to LiveKit events', () => {
		setMockCallState(meeting.id, event.userId, { handRaisedAt: '2022-01-01T00:00:00.000Z' });
		meetingLeftEventHandler(event);
		expect(useStore.getState().meetingMedia?.raisedHands).toStrictEqual([event.userId]);
	});

	test('LiveKit-derived state of the left participant is left to LiveKit events', () => {
		useStore.getState().setMediaTalkingUsers(meeting.id, [event.userId]);
		meetingLeftEventHandler(event);
		expect(useStore.getState().meetingMedia?.talkingUsers).toStrictEqual([event.userId]);
	});
});

describe('meetingLeftEventHandler kick tests', () => {
	const kickedEvent: MeetingLeftEvent = {
		...event,
		userId: 'myUserId',
		reason: MeetingLeftReason.KICKED
	};

	test('A custom event is sent if I am removed from the active meeting', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler(kickedEvent);
		expect(dispatchEvent).toHaveBeenCalledWith(
			new CustomEvent(EventName.MEETING_PARTICIPANT_KICKED, { detail: kickedEvent })
		);
	});

	test('A custom event is not sent if I am not inside the meeting', () => {
		useStore.getState().meetingDisconnection(meeting.id);
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler(kickedEvent);
		expect(dispatchEvent).not.toHaveBeenCalled();
	});

	test('A custom event is not sent if another participant is removed', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler({ ...kickedEvent, userId: 'otherUserId' });
		expect(dispatchEvent).not.toHaveBeenCalled();
	});

	test('The kicked event is not sent if I leave on my own', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler({ ...kickedEvent, reason: MeetingLeftReason.LEFT });
		expect(dispatched(dispatchEvent)).toEqual([
			{
				type: EventName.MEETING_OWN_LEFT,
				detail: { ...kickedEvent, reason: MeetingLeftReason.LEFT }
			}
		]);
	});
});

describe('meetingLeftEventHandler own left tests', () => {
	const ownLeftEvent: MeetingLeftEvent = { ...event, userId: 'myUserId' };

	test.each([MeetingLeftReason.LEFT, undefined])(
		'The own left event is sent when WSC reports me as left with reason %s from the active meeting',
		(reason) => {
			const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
			meetingLeftEventHandler({ ...ownLeftEvent, reason });
			expect(dispatched(dispatchEvent)).toEqual([
				{ type: EventName.MEETING_OWN_LEFT, detail: { ...ownLeftEvent, reason } }
			]);
		}
	);

	test('The own left event is not sent if I am not inside the meeting', () => {
		useStore.getState().meetingDisconnection(meeting.id);
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler(ownLeftEvent);
		expect(dispatchEvent).not.toHaveBeenCalled();
	});

	test('The own left event is not sent when another participant leaves', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler(event);
		expect(dispatchEvent).not.toHaveBeenCalled();
	});

	test('The own left event is not sent when I am kicked', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingLeftEventHandler({ ...ownLeftEvent, reason: MeetingLeftReason.KICKED });
		expect(dispatched(dispatchEvent)).toEqual([
			{
				type: EventName.MEETING_PARTICIPANT_KICKED,
				detail: { ...ownLeftEvent, reason: MeetingLeftReason.KICKED }
			}
		]);
	});
});
