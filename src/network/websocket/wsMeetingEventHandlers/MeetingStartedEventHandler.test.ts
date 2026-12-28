/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { meetingStartedEventHandler } from './MeetingStartedEventHandler';
import { EventName } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import { MeetingStartedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { MessageType, OperationType } from '../../../types/store/ChatsRegistryTypes';
import { RoomType } from '../../../types/store/RoomTypes';

const SENT_DATE = '2023-01-01T00:00:00.000Z';
const oneToOneRoom = createMockRoom({ id: 'oneToOneRoomId', type: RoomType.ONE_TO_ONE });
const oneToOneMeeting = createMockMeeting({ id: 'oneToOneMeetingId', roomId: oneToOneRoom.id });

const groupRoom = createMockRoom({ id: 'groupRoomId', type: RoomType.GROUP });
const groupMeeting = createMockMeeting({ id: 'groupMeetingId', roomId: groupRoom.id });

const event: MeetingStartedEvent = {
	type: WsEventType.MEETING_STARTED,
	sentDate: SENT_DATE,
	meetingId: oneToOneMeeting.id,
	starterUser: 'starterId',
	startedAt: SENT_DATE
};

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'myUserId', name: 'User' });
	store.addRooms([oneToOneRoom, groupRoom]);
	store.addMeetings([oneToOneMeeting, groupMeeting]);
});
describe('MeetingStartedEventHandler tests', () => {
	test('Meeting starting information are saved into store', () => {
		meetingStartedEventHandler(event);
		const store = useStore.getState();
		expect(store.meetings[oneToOneMeeting.id].active).toBeTruthy();
		expect(store.meetings[oneToOneMeeting.id].startedAt).toBe(event.startedAt);
	});

	test('Incoming meeting notification is sent if the meeting is from one-to-one room and started by the other user', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingStartedEventHandler(event);
		expect(dispatchEvent).toHaveBeenCalledWith(
			new CustomEvent(EventName.INCOMING_MEETING, { detail: event })
		);
	});

	test('Incoming meeting notification is not sent if the meeting is started by me', () => {
		useStore.getState().setLoginInfo({ id: event.starterUser, name: 'myusername' });
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingStartedEventHandler(event);
		expect(dispatchEvent).not.toHaveBeenCalled();
	});

	test('Incoming meeting notification is not sent if the room is not one-to-one', () => {
		event.meetingId = groupMeeting.id;
		meetingStartedEventHandler(event);
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		expect(dispatchEvent).not.toHaveBeenCalled();
	});
});

describe('MeetingStartedEventHandler system line on a v2 backend', () => {
	beforeEach(() => {
		useStore.getState().setApiVersion('2.0.0');
	});

	test("the other user's call lands the meetingStarted line as the room's last message and counts it", () => {
		meetingStartedEventHandler({
			...event,
			meetingId: oneToOneMeeting.id,
			systemEventId: 'c8fc3e85-cf40-5574-b5bb-626513705757',
			systemEventCreatedAt: SENT_DATE
		});

		const registry = useStore.getState().chatsRegistry[oneToOneRoom.id];
		expect(registry?.lastMessage).toMatchObject({
			id: 'c8fc3e85-cf40-5574-b5bb-626513705757',
			type: MessageType.CONFIGURATION_MSG,
			operation: OperationType.MEETING_STARTED,
			from: event.starterUser
		});
		expect(registry?.unread).toBe(1);
	});

	test('a group meeting lands no line', () => {
		meetingStartedEventHandler({ ...event, meetingId: groupMeeting.id });

		expect(useStore.getState().chatsRegistry[groupRoom.id]).toBeUndefined();
	});
});
