/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { size } from 'lodash';

import {
	acceptWaitingUser,
	audioIceRestart,
	createAudioOffer,
	createMediaAnswer,
	createMeeting,
	declineMeeting,
	deleteMeeting,
	enterMeeting,
	getMeeting,
	getMeetingByMeetingId,
	getScheduledMeetingName,
	getWaitingList,
	joinMeeting,
	leaveMeeting,
	leaveWaitingRoom,
	listMeetings,
	kickParticipant,
	startMeeting,
	startRecording,
	stopMeeting,
	screenIceRestart,
	stopRecording,
	updateAudioStreamStatus,
	updateMediaOffer,
	videoIceRestart
} from './MeetingsApi';
import useStore from '../../store/Store';
import {
	createMockMeeting,
	createMockMember,
	createMockParticipants,
	createMockRoom,
	createMockUser
} from '../../tests/createMock';
import { MeetingType } from '../../types/network/models/meetingBeTypes';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { RoomType } from '../../types/store/RoomTypes';
import { RootStore } from '../../types/store/StoreTypes';
import { User, UserType } from '../../types/store/UserTypes';
import { mockFetchAPI } from '../../utils/__mocks__/FetchUtils';
import { dateToISODate } from '../../utils/dateUtils';
import { RequestType } from '../../utils/FetchUtils';
import { meetingSessionGuard } from '../websocket/meetingSessionGuard';
import { wsClient } from '../websocket/WebSocketClient';

const meetingMock = createMockMeeting();
const meetingNotActiveMock = createMockMeeting({ active: false });
const scheduledMeetingMock = createMockMeeting({ meetingType: MeetingType.SCHEDULED });
const meetingMock1 = createMockMeeting({ id: 'meetingId1', roomId: 'roomId1' });
const roomMock = createMockRoom({ meetingId: meetingMock.id });
const roomWithoutMeetingMock = createMockRoom();
const guestUser: User = createMockUser({ type: UserType.GUEST });

const userId = 'userId';

const ongoingMeetingSetup = (): void => {
	const store = useStore.getState();
	store.addMeetings([meetingMock]);
	store.addParticipant(meetingMock.id, {
		userId: 'userId',
		audioStreamOn: false,
		videoStreamOn: false,
		joinedAt: '2021-01-01T00:00:00.000Z'
	});
};

const sdpOffer = 'spdOfferMock';

vi.mock('../../utils/FetchUtils');

beforeEach(() => {
	mockFetchAPI.mockReset().mockImplementation(() => Promise.resolve({}));
	const store: RootStore = useStore.getState();
	store.setApiVersion('1.6.4');
	store.setLoginInfo({ id: userId, name: 'User' });
	store.setQueueId('queueId');
	store.addRooms([roomMock]);
});

describe('Meetings API', () => {
	test('listMeetings is called correctly', async () => {
		mockFetchAPI.mockResolvedValueOnce([meetingMock, meetingMock1]);
		await listMeetings();

		expect(mockFetchAPI).toHaveBeenCalledWith('meetings', RequestType.GET);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(size(store.meetings)).toEqual(2);
		expect(store.meetings[meetingMock.id]).toBeDefined();
		expect(size(store.meetings[meetingMock.id].participants)).toEqual(
			size(meetingMock.participants)
		);
	});

	test('createMeeting is called correctly', async () => {
		await createMeeting('roomId', MeetingType.PERMANENT, '');

		expect(mockFetchAPI).toHaveBeenCalledWith('meetings', RequestType.POST, {
			expiration: undefined,
			meetingType: 'permanent',
			name: '',
			roomId: 'roomId'
		});
	});

	test('getMeeting is called correctly', async () => {
		await getMeeting(meetingMock.roomId);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`rooms/${meetingMock.roomId}/meeting`,
			RequestType.GET
		);
	});

	test('getMeetingById is called correctly', async () => {
		mockFetchAPI.mockResolvedValueOnce(meetingMock);
		await getMeetingByMeetingId(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}`, RequestType.GET);
	});

	test('start is called correctly', async () => {
		await startMeeting('meetingId');

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/start`, RequestType.POST);
	});

	test('joinMeeting is called correctly for a permanent meeting', async () => {
		mockFetchAPI.mockResolvedValueOnce({ status: 'ACCEPTED' });
		mockFetchAPI.mockResolvedValueOnce(null); // fetchTurnIceServers → TURN not configured → []
		mockFetchAPI.mockResolvedValueOnce(meetingMock);
		await joinMeeting(
			meetingMock.id,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			},
			{}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/join`, RequestType.POST, {
			audioStreamEnabled: false,
			videoStreamEnabled: false
		});

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}`, RequestType.GET);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).toBeDefined();
	});

	test('joinMeeting is called correctly for a scheduled meeting', async () => {
		mockFetchAPI.mockResolvedValueOnce({ status: 'ACCEPTED' });
		mockFetchAPI.mockResolvedValueOnce(null); // fetchTurnIceServers → TURN not configured → []
		mockFetchAPI.mockResolvedValueOnce(scheduledMeetingMock);
		await joinMeeting(
			meetingMock.id,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			},
			{}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${scheduledMeetingMock.id}/join`,
			RequestType.POST,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${scheduledMeetingMock.id}`,
			RequestType.GET
		);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).toBeDefined();
	});

	test('enterMeeting is called correctly when a meeting is already present and active', async () => {
		useStore.getState().addMeetings([meetingMock]);
		await enterMeeting(
			meetingMock.roomId,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			},
			{}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/join`, RequestType.POST, {
			audioStreamEnabled: false,
			videoStreamEnabled: false
		});
	});

	test('enterMeeting is called correctly when a meeting is already present but not active', async () => {
		useStore.getState().addMeetings([meetingNotActiveMock]);
		await enterMeeting(
			meetingNotActiveMock.roomId,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			},
			{}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingNotActiveMock.id}/start`,
			RequestType.POST
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingNotActiveMock.id}/join`,
			RequestType.POST,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			}
		);
	});

	test('enterMeeting is called correctly when the meeting instance is not yet created', async () => {
		useStore.getState().addRooms([roomWithoutMeetingMock]);
		mockFetchAPI.mockResolvedValueOnce(scheduledMeetingMock);

		await enterMeeting(
			roomWithoutMeetingMock.id,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			},
			{}
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings`, RequestType.POST, {
			roomId: roomWithoutMeetingMock.id,
			meetingType: MeetingType.PERMANENT,
			name: roomWithoutMeetingMock.name
		});

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${scheduledMeetingMock.id}/start`,
			RequestType.POST
		);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${scheduledMeetingMock.id}/join`,
			RequestType.POST,
			{
				audioStreamEnabled: false,
				videoStreamEnabled: false
			}
		);
	});

	test('leaveMeeting for external user is called correctly', async () => {
		document.cookie = `ZM_AUTH_TOKEN=123456789; path=/`;
		document.cookie = `ZX_AUTH_TOKEN=123456789; path=/`;
		useStore.getState().setLoginInfo({ id: guestUser.id, userType: guestUser.type });
		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/leave`, RequestType.POST);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).not.toBeDefined();
		expect(document.cookie).toBe('');
	});

	test('leaveMeeting for internal user is called correctly', async () => {
		document.cookie = `ZM_AUTH_TOKEN=123456789; path=/`;
		document.cookie = `ZX_AUTH_TOKEN=123456789; path=/`;
		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/leave`, RequestType.POST);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).not.toBeDefined();
		expect(document.cookie).toBe('ZM_AUTH_TOKEN=123456789; ZX_AUTH_TOKEN=123456789');
	});

	test('leaveMeeting for internal user is rejected', async () => {
		document.cookie = `ZM_AUTH_TOKEN=123456789; path=/`;
		document.cookie = `ZX_AUTH_TOKEN=123456789; path=/`;
		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/leave`, RequestType.POST);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).not.toBeDefined();
		expect(document.cookie).toBe('ZM_AUTH_TOKEN=123456789; ZX_AUTH_TOKEN=123456789');
	});

	test('leaveMeeting for external user is rejected', async () => {
		document.cookie = `ZM_AUTH_TOKEN=123456789; path=/`;
		document.cookie = `ZX_AUTH_TOKEN=123456789; path=/`;
		useStore.getState().setLoginInfo({ id: guestUser.id, userType: guestUser.type });

		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/leave`, RequestType.POST);
		// Check if store is correctly updated
		const store = useStore.getState();
		expect(store.activeMeeting).not.toBeDefined();
		expect(document.cookie).toBe('');
	});

	test('When a member leaves a scheduled meeting, he is also removed from temporary room in version < 1.6.3', async () => {
		const temporaryRoom = createMockRoom({
			meetingId: meetingMock.id,
			type: RoomType.TEMPORARY,
			members: [createMockMember({ userId })]
		});
		const store = useStore.getState();
		store.setSupportedVersions(['1.6.2']);
		store.addRooms([temporaryRoom]);

		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toBeCalledTimes(2);
		// Check if store is correctly updated
		const updatedStore = useStore.getState();
		expect(updatedStore.rooms[meetingMock.roomId]).not.toBeDefined();
	});

	test("When an owner leaves a scheduled meeting, he isn't removed from temporary room", async () => {
		const temporaryRoom = createMockRoom({
			meetingId: meetingMock.id,
			type: RoomType.TEMPORARY,
			members: [createMockMember({ userId, owner: true })]
		});
		const store = useStore.getState();
		store.addRooms([temporaryRoom]);

		await leaveMeeting(meetingMock.id);

		expect(mockFetchAPI).toBeCalledTimes(1);
		// Check if store is correctly updated
		const updatedStore = useStore.getState();
		expect(updatedStore.rooms[temporaryRoom.id]).toBeDefined();
	});

	test('stopMeeting is called correctly', async () => {
		await stopMeeting('meetingId');

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/stop`, RequestType.POST);
	});

	test('declineMeeting is called correctly', async () => {
		await declineMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/decline`,
			RequestType.POST
		);
	});

	test('deleteMeeting is called correctly', async () => {
		await deleteMeeting(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}`, RequestType.DELETE);
	});

	test('updateAudioStreamStatus is called to set audio enabled', async () => {
		ongoingMeetingSetup();
		await updateAudioStreamStatus(meetingMock.id, true);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/audio`, RequestType.PUT, {
			enabled: true
		});
	});

	test('updateAudioStreamStatus is called to set audio disabled', async () => {
		ongoingMeetingSetup();
		await updateAudioStreamStatus(meetingMock.id, false);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/audio`, RequestType.PUT, {
			enabled: false
		});
	});

	test('updateVideoStreamStatus is called to set video enabled', async () => {
		ongoingMeetingSetup();
		await updateMediaOffer(meetingMock.id, STREAM_TYPE.VIDEO, true, sdpOffer);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/media`, RequestType.PUT, {
			type: STREAM_TYPE.VIDEO,
			enabled: true,
			sdp: sdpOffer
		});
	});

	test('updateVideoStreamStatus is called to set video disabled', async () => {
		ongoingMeetingSetup();
		await updateMediaOffer(meetingMock.id, STREAM_TYPE.VIDEO, false);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/media`, RequestType.PUT, {
			type: STREAM_TYPE.VIDEO,
			enabled: false
		});
	});

	test('updateScreenStreamStatus is called to set screen share enabled', async () => {
		ongoingMeetingSetup();
		await updateMediaOffer(meetingMock.id, STREAM_TYPE.SCREEN, true, sdpOffer);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/media`, RequestType.PUT, {
			type: STREAM_TYPE.SCREEN,
			enabled: true,
			sdp: sdpOffer
		});
	});

	test('updateScreenStreamStatus is called to set screen share disabled', async () => {
		ongoingMeetingSetup();
		await updateMediaOffer(meetingMock.id, STREAM_TYPE.SCREEN, false);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/media`, RequestType.PUT, {
			type: STREAM_TYPE.SCREEN,
			enabled: false
		});
	});

	test('leaveWaitingRoom is called correctly for internal user', async () => {
		const cookie = `ZM_AUTH_TOKEN=123456789`;
		document.cookie = cookie;
		await leaveWaitingRoom(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/queue/${userId}`,
			RequestType.POST,
			{
				status: 'REJECTED'
			}
		);
		expect(document.cookie).toBe(cookie);
	});

	test('leaveWaitingRoom is called correctly for guest user', async () => {
		document.cookie = `ZM_AUTH_TOKEN=123456789`;
		useStore.getState().setLoginInfo({
			id: userId,
			name: guestUser.email,
			displayName: guestUser.name,
			userType: guestUser.type
		});
		useStore.getState().setQueueId('queueId');
		await leaveWaitingRoom(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/queue/${userId}`,
			RequestType.POST,
			{
				status: 'REJECTED'
			}
		);
		expect(document.cookie).toBe('');
	});

	test('getWaitingList is called correctly', async () => {
		await getWaitingList(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/queue`, RequestType.GET);
	});

	test('acceptWaitingUser is called correctly', async () => {
		await acceptWaitingUser(meetingMock.id, userId, true);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/queue/${userId}`,
			RequestType.POST,
			{
				status: 'ACCEPTED'
			}
		);
	});

	test('kickParticipant is called correctly', async () => {
		await kickParticipant(meetingMock.id, 'userId');

		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/kick`, RequestType.POST, {
			userToModerate: 'userId'
		});
	});

	test('startRecording is called correctly', async () => {
		await startRecording(meetingMock.id, 'folderId');

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/startRecording`,
			RequestType.POST,
			{
				folderId: 'folderId'
			}
		);
	});

	test('stopRecording is called correctly', async () => {
		await stopRecording(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/stopRecording`,
			RequestType.POST,
			undefined
		);
	});

	test('createMediaAnswer is called correctly', async () => {
		await createMediaAnswer(meetingMock.id, 'sdpAnswer');

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/media/answer`,
			RequestType.PUT,
			{
				sdp: 'sdpAnswer'
			}
		);
	});

	test('createAudioOffer is called correctly', async () => {
		await createAudioOffer(meetingMock.id, 'sdpOffer');

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/audio/offer`,
			RequestType.PUT,
			{
				sdp: 'sdpOffer'
			}
		);
	});

	test('getScheduledMeetingName is called correctly', async () => {
		await getScheduledMeetingName(meetingMock.id);

		expect(mockFetchAPI).toHaveBeenCalledWith(`public/meetings/${meetingMock.id}`, RequestType.GET);
	});

	test('User joins a meeting where some participants have raised their hands', async () => {
		mockFetchAPI.mockResolvedValueOnce({ status: 'ACCEPTED' });
		mockFetchAPI.mockResolvedValueOnce(null); // fetchTurnIceServers → TURN not configured → []
		const meeting = createMockMeeting({
			participants: [
				createMockParticipants({ userId: 'user1' }),
				createMockParticipants({
					userId: 'user2',
					handRaisedAt: dateToISODate('2023-01-01T00:10:02.000Z')
				}),
				createMockParticipants({
					userId: 'user3',
					handRaisedAt: dateToISODate('2023-01-01T00:10:03.000Z')
				}),
				createMockParticipants({
					userId: 'user4',
					handRaisedAt: dateToISODate('2023-01-01T00:10:01.000Z')
				})
			]
		});
		mockFetchAPI.mockResolvedValueOnce(meeting);
		await joinMeeting(meetingMock.id, { audioStreamEnabled: false, videoStreamEnabled: false }, {});
		expect(mockFetchAPI).toHaveBeenCalledWith(`meetings/${meetingMock.id}/join`, RequestType.POST, {
			audioStreamEnabled: false,
			videoStreamEnabled: false
		});
		const store = useStore.getState();
		expect(store.activeMeeting?.usersWithHandRaised[0]).toBe('user4');
		expect(store.activeMeeting?.usersWithHandRaised[1]).toBe('user2');
		expect(store.activeMeeting?.usersWithHandRaised[2]).toBe('user3');
	});

	test('joinMeeting rebinds the meeting when the websocket reconnected during the join', async () => {
		const send = vi.spyOn(wsClient, 'send').mockReturnValue(true);
		const meetingWithMeOnJoinQueue = {
			...meetingMock,
			participants: [createMockParticipants({ userId, queueId: 'queueId' })]
		};
		meetingSessionGuard.onWebsocketConnected('queueId');
		mockFetchAPI.mockImplementationOnce(() => {
			useStore.getState().setQueueId('queueAfterReconnection');
			meetingSessionGuard.onWebsocketConnected('queueAfterReconnection');
			return Promise.resolve({ status: 'ACCEPTED' });
		});
		mockFetchAPI.mockResolvedValueOnce(null);
		mockFetchAPI.mockResolvedValueOnce(meetingWithMeOnJoinQueue);
		mockFetchAPI.mockResolvedValueOnce(meetingWithMeOnJoinQueue);

		await joinMeeting(meetingMock.id, { audioStreamEnabled: false, videoStreamEnabled: false }, {});

		await vi.waitFor(() =>
			expect(send).toHaveBeenCalledExactlyOnceWith({
				type: 'IceRestart',
				meetingId: meetingMock.id
			})
		);
	});

	test('joinMeeting does not check the membership when the websocket did not reconnect', async () => {
		const verify = vi.spyOn(meetingSessionGuard, 'verifyMembership');
		mockFetchAPI.mockResolvedValueOnce({ status: 'ACCEPTED' });
		mockFetchAPI.mockResolvedValueOnce(null);
		mockFetchAPI.mockResolvedValueOnce(meetingMock);

		await joinMeeting(meetingMock.id, { audioStreamEnabled: false, videoStreamEnabled: false }, {});

		expect(useStore.getState().activeMeeting).toBeDefined();
		expect(verify).not.toHaveBeenCalled();
	});

	test('leaveMeeting suspends the membership checks of the meeting while the request is pending', async () => {
		let leavingDuringRequest: string | undefined;
		mockFetchAPI.mockImplementationOnce(() => {
			leavingDuringRequest = meetingSessionGuard.leavingMeetingId;
			return Promise.resolve({});
		});
		await leaveMeeting(meetingMock.id);

		expect(leavingDuringRequest).toBe(meetingMock.id);
		expect(meetingSessionGuard.leavingMeetingId).toBeUndefined();
	});

	test.each([
		['audio', (): Promise<Response> => audioIceRestart(meetingMock.id, sdpOffer)],
		['video', (): Promise<Response> => videoIceRestart(meetingMock.id)],
		['screen', (): Promise<Response> => screenIceRestart(meetingMock.id, sdpOffer)]
	])('A failed %s ICE restart verifies the meeting membership', async (_type, iceRestart) => {
		const verify = vi
			.spyOn(meetingSessionGuard, 'verifyMembership')
			.mockImplementation(() => undefined);
		const error = new Error('status ko');
		mockFetchAPI.mockRejectedValueOnce(error);

		await expect(iceRestart()).rejects.toBe(error);
		expect(verify).toHaveBeenCalledExactlyOnceWith(meetingMock.id);
	});

	test('A successful ICE restart does not verify the meeting membership', async () => {
		const verify = vi.spyOn(meetingSessionGuard, 'verifyMembership');
		await audioIceRestart(meetingMock.id, sdpOffer);

		expect(mockFetchAPI).toHaveBeenCalledWith(
			`meetings/${meetingMock.id}/audio/iceRestart`,
			RequestType.PUT,
			{ sdp: sdpOffer }
		);
		expect(verify).not.toHaveBeenCalled();
	});
});
