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
import { mockFetchAPI } from '../../../utils/__mocks__/FetchUtils';
import { RequestType } from '../../../utils/FetchUtils';
import SubscriptionsManager from '../../webRTC/SubscriptionsManager';

vi.mock('../../../utils/FetchUtils');

const room = createMockRoom();
const meeting = createMockMeeting({ roomId: room.id });
const subscribeUrl = `meetings/${meeting.id}/media/subscribe`;

const sub = { userId: 'userId', type: STREAM_TYPE.VIDEO };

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

	test('RemoveSubscription is been called when new stream is inactive', () => {
		event.active = false;
		const activeMeeting = getActiveMeeting(useStore.getState(), meeting.id);
		const subscriptionManager = activeMeeting?.videoScreenIn?.subscriptionManager;
		const removeSub = vi.spyOn(subscriptionManager as SubscriptionsManager, 'removeSubscription');
		meetingMediaStreamChangedEventHandler(event);
		expect(removeSub).toHaveBeenCalled();
	});

	test('Camera of an on-page participant is subscribed when it turns on', () => {
		event.mediaType = STREAM_TYPE.VIDEO;
		event.active = true;
		const manager = getActiveMeeting(useStore.getState(), meeting.id)?.videoScreenIn
			?.subscriptionManager as SubscriptionsManager;
		useStore.getState().setUpdateSubscription(meeting.id, [sub]);
		mockFetchAPI.mockClear();
		const addSub = vi.spyOn(manager, 'addSubscription');
		meetingMediaStreamChangedEventHandler(event);
		expect(addSub).toHaveBeenCalledWith(sub);
		expect(mockFetchAPI).toHaveBeenCalledWith(subscribeUrl, RequestType.PUT, {
			subscribe: [sub],
			unsubscribe: []
		});
	});

	test('Camera of an off-page participant is not subscribed when it turns on', () => {
		event.mediaType = STREAM_TYPE.VIDEO;
		event.active = true;
		const manager = getActiveMeeting(useStore.getState(), meeting.id)?.videoScreenIn
			?.subscriptionManager as SubscriptionsManager;
		useStore
			.getState()
			.setUpdateSubscription(meeting.id, [{ userId: 'otherUser', type: STREAM_TYPE.VIDEO }]);
		mockFetchAPI.mockClear();
		const addSub = vi.spyOn(manager, 'addSubscription');
		meetingMediaStreamChangedEventHandler(event);
		expect(addSub).not.toHaveBeenCalled();
		expect(mockFetchAPI).not.toHaveBeenCalled();
	});

	test('Off-page participant is subscribed when the view pages to its tile', () => {
		event.mediaType = STREAM_TYPE.VIDEO;
		event.active = true;
		useStore
			.getState()
			.setUpdateSubscription(meeting.id, [{ userId: 'otherUser', type: STREAM_TYPE.VIDEO }]);
		meetingMediaStreamChangedEventHandler(event);
		mockFetchAPI.mockClear();
		useStore.getState().setUpdateSubscription(meeting.id, [sub]);
		expect(mockFetchAPI).toHaveBeenCalledWith(subscribeUrl, RequestType.PUT, {
			subscribe: [sub],
			unsubscribe: []
		});
	});

	test('Screen share is subscribed even if the view has not requested it yet', () => {
		event.mediaType = STREAM_TYPE.SCREEN;
		event.active = true;
		const manager = getActiveMeeting(useStore.getState(), meeting.id)?.videoScreenIn
			?.subscriptionManager as SubscriptionsManager;
		const addSub = vi.spyOn(manager, 'addSubscription');
		meetingMediaStreamChangedEventHandler(event);
		expect(addSub).toHaveBeenCalledWith({ userId: event.userId, type: STREAM_TYPE.SCREEN });
	});
});
