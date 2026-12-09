/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { meetingStoppedEventHandler } from './MeetingStoppedEventHandler';
import { EventName } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import { MeetingStoppedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { MessageType, OperationType } from '../../../types/store/ChatsRegistryTypes';
import { RoomType } from '../../../types/store/RoomTypes';

// Server ids of the system events: the read marker only takes server ids
const SYS_END_ID = 'd53a90da-37b3-51f5-9c5a-a4a26b3bf036';

const SENT_DATE = '2023-01-01T00:00:00.000Z';
const oneToOneRoom = createMockRoom({
	id: 'oneToOneRoomId',
	type: RoomType.ONE_TO_ONE,
	meetingId: 'oneToOneMeetingId'
});
const oneToOneMeeting = createMockMeeting({ id: oneToOneRoom.meetingId, roomId: oneToOneRoom.id });
const groupRoom = createMockRoom({
	id: 'groupRoomId',
	type: RoomType.GROUP,
	meetingId: 'groupMeetingId'
});
const groupMeeting = createMockMeeting({ id: groupRoom.meetingId, roomId: groupRoom.id });

const oneToOneEvent: MeetingStoppedEvent = {
	type: WsEventType.MEETING_STOPPED,
	sentDate: SENT_DATE,
	meetingId: oneToOneMeeting.id
};

const groupEvent: MeetingStoppedEvent = {
	type: WsEventType.MEETING_STOPPED,
	sentDate: '2024-01-01T00:00:00.000Z',
	meetingId: groupMeeting.id
};

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'myUserId', name: 'User' });
	store.addRooms([oneToOneRoom, groupRoom]);
	store.addMeetings([oneToOneMeeting, groupMeeting]);
});

describe('MeetingStoppedEventHandler tests', () => {
	test('Meeting stopped information are saved into store', () => {
		meetingStoppedEventHandler(oneToOneEvent);
		const store = useStore.getState();
		expect(store.meetings[oneToOneMeeting.id].active).toBeFalsy();
		expect(store.meetings[oneToOneMeeting.id].startedAt).toBeUndefined();
	});

	test('Removed meeting notification is sent if the meeting is from one-to-one room', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingStoppedEventHandler(oneToOneEvent);
		const call = dispatchEvent.mock.calls[0][0] as CustomEvent;
		expect(call.type).toBe(EventName.REMOVED_MEETING_NOTIFICATION);
	});

	test('Removed meeting notification is not sent if the room is not one-to-one', () => {
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingStoppedEventHandler(groupEvent);
		const call = dispatchEvent.mock.calls[0][0] as CustomEvent;
		expect(call.type).not.toBe(EventName.REMOVED_MEETING_NOTIFICATION);
	});

	test('Meeting stopped notification is sent if the meeting is active', () => {
		useStore.getState().meetingConnection(groupMeeting.id);
		const dispatchEvent = vi.spyOn(window, 'dispatchEvent');
		meetingStoppedEventHandler(groupEvent);
		const call = dispatchEvent.mock.calls[0][0] as CustomEvent;
		expect(call.type).toBe(EventName.MEETING_STOPPED);
	});
});

describe('MeetingStoppedEventHandler system line on a v2 backend', () => {
	beforeEach(() => {
		useStore.getState().setApiVersion('2.0.0');
		useStore.getState().startMeeting(oneToOneMeeting.id, '2022-12-31T23:55:00.000Z');
	});

	test('the meetingEnded line carries the call duration of the event', () => {
		meetingStoppedEventHandler({
			...oneToOneEvent,
			endedBy: 'otherUserId',
			systemEventId: SYS_END_ID,
			systemEventCreatedAt: SENT_DATE,
			durationSec: 300
		});

		expect(useStore.getState().chatsRegistry[oneToOneRoom.id]?.lastMessage).toMatchObject({
			id: SYS_END_ID,
			type: MessageType.CONFIGURATION_MSG,
			operation: OperationType.MEETING_ENDED,
			value: '300',
			from: 'otherUserId'
		});
	});

	test('the own stop lands the line without counting it', () => {
		meetingStoppedEventHandler({
			...oneToOneEvent,
			endedBy: 'myUserId',
			systemEventId: SYS_END_ID,
			systemEventCreatedAt: SENT_DATE,
			durationSec: 300
		});

		const registry = useStore.getState().chatsRegistry[oneToOneRoom.id];
		expect(registry?.lastMessage?.id).toBe(SYS_END_ID);
		expect(registry?.unread ?? 0).toBe(0);
	});
});
