/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { MeetingSessionGuard } from './meetingSessionGuard';
import { wsClient } from './WebSocketClient';
import { EventName } from '../../hooks/useEventListener';
import useStore from '../../store/Store';
import { createMockMeeting, createMockParticipants } from '../../tests/createMock';
import { MeetingBe } from '../../types/network/models/meetingBeTypes';
import { mockFetchAPI } from '../../utils/__mocks__/FetchUtils';
import { RequestType } from '../../utils/FetchUtils';

vi.mock('../../utils/FetchUtils');

const myId = 'myUserId';
const oldQueueId = 'oldQueueId';
const newQueueId = 'newQueueId';
const meeting = createMockMeeting({ id: 'meetingId' });

const meetingWithMe = (queueId?: string): MeetingBe => ({
	...meeting,
	participants: [
		createMockParticipants({ userId: 'otherUserId', queueId: 'otherQueueId' }),
		createMockParticipants({ userId: myId, queueId })
	]
});

const meetingWithoutMe: MeetingBe = { ...meeting, participants: [] };

const httpError = (status: number): Error => Object.assign(new Error('status ko'), { status });

const flushPromises = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
	let resolve: (value: T) => void = () => undefined;
	const promise = new Promise<T>((res) => {
		resolve = res;
	});
	return { promise, resolve };
};

const listen = (eventName: EventName): ReturnType<typeof vi.fn> => {
	const listener = vi.fn();
	window.addEventListener(eventName, listener);
	onTestFinished(() => window.removeEventListener(eventName, listener));
	return listener;
};

const mockGetMeeting = (response: MeetingBe | Error): void => {
	mockFetchAPI.mockImplementation(() =>
		response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
	);
};

const meetingRequests = (): number => mockFetchAPI.mock.calls.length;

let guard: MeetingSessionGuard;
let send: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	mockFetchAPI.mockReset().mockImplementation(() => Promise.resolve({}));
	const store = useStore.getState();
	store.setLoginInfo({ id: myId, name: 'User' });
	store.addMeetings([meeting]);
	guard = new MeetingSessionGuard();
	guard.onWebsocketConnected(oldQueueId);
	store.meetingConnection(meeting.id);
	store.setQueueId(newQueueId);
	send = vi.spyOn(wsClient, 'send').mockReturnValue(true);
});

describe('MeetingSessionGuard after a WebSocket reconnection', () => {
	test('Rebinds the meeting to the new socket when the server still has the user on an own queue', async () => {
		mockGetMeeting(meetingWithMe(oldQueueId));
		const restored = listen(EventName.MEETING_SESSION_RESTORED);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(mockFetchAPI).toHaveBeenCalledExactlyOnceWith(`meetings/${meeting.id}`, RequestType.GET);
		expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'IceRestart', meetingId: meeting.id });
		expect(restored).toHaveBeenCalledTimes(1);
	});

	test('Does not rebind and reports the session lost when the server already removed the user', async () => {
		mockGetMeeting(meetingWithoutMe);
		const lost = listen(EventName.MEETING_SESSION_LOST);
		const restored = listen(EventName.MEETING_SESSION_RESTORED);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(send).not.toHaveBeenCalled();
		expect(lost).toHaveBeenCalledTimes(1);
		expect(lost.mock.calls[0][0].detail).toEqual({ meetingId: meeting.id });
		expect(restored).not.toHaveBeenCalled();
	});

	test.each([403, 404])(
		'Treats a %s on the meeting as a lost session without rebinding',
		async (status) => {
			mockGetMeeting(httpError(status));
			const lost = listen(EventName.MEETING_SESSION_LOST);

			guard.onWebsocketConnected(newQueueId);
			await flushPromises();

			expect(send).not.toHaveBeenCalled();
			expect(lost).toHaveBeenCalledTimes(1);
		}
	);

	test('Follows the clash flow when another session owns the participant', async () => {
		mockGetMeeting(meetingWithMe('queueOfAnotherSession'));
		const clashed = listen(EventName.MEETING_PARTICIPANT_CLASHED);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(send).not.toHaveBeenCalled();
		expect(clashed).toHaveBeenCalledTimes(1);
		expect(clashed.mock.calls[0][0].detail.meetingId).toBe(meeting.id);
		expect(lost).not.toHaveBeenCalled();
	});

	test.each([
		['a server error', httpError(500)],
		['a network error', new TypeError('Failed to fetch')]
	])('Rebinds anyway when the membership check fails with %s', async (_, error) => {
		mockGetMeeting(error);
		const restored = listen(EventName.MEETING_SESSION_RESTORED);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'IceRestart', meetingId: meeting.id });
		expect(restored).not.toHaveBeenCalled();
		expect(lost).not.toHaveBeenCalled();
	});

	test('Rebinds blindly only once until a check succeeds again', async () => {
		mockGetMeeting(httpError(500));

		guard.onWebsocketConnected('queue2');
		await flushPromises();
		guard.onWebsocketConnected('queue3');
		await flushPromises();
		expect(send).toHaveBeenCalledTimes(1);

		mockGetMeeting(meetingWithMe('queue3'));
		useStore.getState().setQueueId('queue4');
		guard.onWebsocketConnected('queue4');
		await flushPromises();
		expect(send).toHaveBeenCalledTimes(2);

		mockGetMeeting(httpError(500));
		guard.onWebsocketConnected('queue5');
		await flushPromises();
		expect(send).toHaveBeenCalledTimes(3);
	});

	test('Keeps the blind rebind available when it could not be sent', async () => {
		mockGetMeeting(httpError(500));
		send.mockReturnValueOnce(false);

		guard.onWebsocketConnected('queue2');
		await flushPromises();
		guard.onWebsocketConnected('queue3');
		await flushPromises();
		guard.onWebsocketConnected('queue4');
		await flushPromises();

		expect(send).toHaveBeenCalledTimes(2);
	});

	test('Waits for the next connection when the rebind cannot be sent', async () => {
		mockGetMeeting(meetingWithMe(oldQueueId));
		const restored = listen(EventName.MEETING_SESSION_RESTORED);
		send.mockReturnValueOnce(false);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();
		expect(send).toHaveBeenCalledTimes(1);
		expect(restored).not.toHaveBeenCalled();

		useStore.getState().setQueueId('queue3');
		guard.onWebsocketConnected('queue3');
		await flushPromises();
		expect(send).toHaveBeenCalledTimes(2);
		expect(restored).toHaveBeenCalledTimes(1);
	});

	test('Leaves an ended meeting to the meeting view', async () => {
		mockGetMeeting({ ...meeting, active: false, participants: [] });
		const lost = listen(EventName.MEETING_SESSION_LOST);
		const restored = listen(EventName.MEETING_SESSION_RESTORED);

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(useStore.getState().meetings[meeting.id].active).toBe(false);
		expect(send).not.toHaveBeenCalled();
		expect(lost).not.toHaveBeenCalled();
		expect(restored).not.toHaveBeenCalled();
	});

	test('Does nothing in a tab without an active meeting', async () => {
		useStore.getState().meetingDisconnection(meeting.id);
		mockGetMeeting(meetingWithMe(oldQueueId));

		guard.onWebsocketConnected(newQueueId);
		await flushPromises();

		expect(meetingRequests()).toBe(0);
		expect(send).not.toHaveBeenCalled();
	});

	test('Ignores the result when the meeting was closed while checking', async () => {
		mockGetMeeting(meetingWithoutMe);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.onWebsocketConnected(newQueueId);
		useStore.getState().meetingDisconnection(meeting.id);
		await flushPromises();

		expect(lost).not.toHaveBeenCalled();
	});
});

describe('MeetingSessionGuard membership verification', () => {
	test('Coalesces the triggers received during a check into one more check', async () => {
		mockGetMeeting(meetingWithoutMe);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.verifyMembership(meeting.id);
		guard.verifyMembership(meeting.id);
		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(meetingRequests()).toBe(2);
		expect(lost).toHaveBeenCalledTimes(1);
	});

	test('Starts a new check once the previous one is applied', async () => {
		mockGetMeeting(meetingWithMe(newQueueId));

		guard.verifyMembership(meeting.id);
		await flushPromises();
		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(meetingRequests()).toBe(2);
	});

	test('Does not rebind or notify when the participant is bound to the current socket', async () => {
		mockGetMeeting(meetingWithMe(newQueueId));
		const restored = listen(EventName.MEETING_SESSION_RESTORED);

		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(send).not.toHaveBeenCalled();
		expect(restored).not.toHaveBeenCalled();
	});

	test('Rebinds a participant still bound to an older socket of this tab', async () => {
		mockGetMeeting(meetingWithMe(oldQueueId));

		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'IceRestart', meetingId: meeting.id });
	});

	test('Does not rebind blindly when the check fails outside a reconnection', async () => {
		mockGetMeeting(httpError(500));

		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(send).not.toHaveBeenCalled();
	});

	test.each([
		['the user is no longer a participant', meetingWithoutMe],
		['the meeting is no longer accessible', httpError(404)]
	])('Reports the session lost when %s', async (_, response) => {
		mockGetMeeting(response);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.verifyMembership(meeting.id);
		await flushPromises();

		expect(send).not.toHaveBeenCalled();
		expect(lost).toHaveBeenCalledTimes(1);
	});

	test('A departure reported during a reconnection check discards the stale result', async () => {
		const staleResponse = deferred<MeetingBe>();
		mockFetchAPI
			.mockImplementationOnce(() => staleResponse.promise)
			.mockImplementationOnce(() => Promise.resolve(meetingWithoutMe));
		const restored = listen(EventName.MEETING_SESSION_RESTORED);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.onWebsocketConnected(newQueueId);
		guard.verifyMembership(meeting.id);
		staleResponse.resolve(meetingWithMe(oldQueueId));
		await flushPromises();

		expect(meetingRequests()).toBe(2);
		expect(send).not.toHaveBeenCalled();
		expect(restored).not.toHaveBeenCalled();
		expect(lost).toHaveBeenCalledTimes(1);
	});

	test('A reconnection during a pending check is checked again and rebinds', async () => {
		const pendingResponse = deferred<MeetingBe>();
		mockFetchAPI
			.mockImplementationOnce(() => pendingResponse.promise)
			.mockImplementationOnce(() => Promise.resolve(meetingWithMe(oldQueueId)));
		const restored = listen(EventName.MEETING_SESSION_RESTORED);

		guard.verifyMembership(meeting.id);
		guard.onWebsocketConnected(newQueueId);
		pendingResponse.resolve(meetingWithMe(oldQueueId));
		await flushPromises();

		expect(meetingRequests()).toBe(2);
		expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'IceRestart', meetingId: meeting.id });
		expect(restored).toHaveBeenCalledTimes(1);
	});

	test('Skips the check while the user is leaving the meeting', async () => {
		mockGetMeeting(meetingWithoutMe);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.setLeaving(meeting.id, true);
		guard.verifyMembership(meeting.id);
		await flushPromises();
		expect(meetingRequests()).toBe(0);

		guard.setLeaving(meeting.id, false);
		guard.verifyMembership(meeting.id);
		await flushPromises();
		expect(lost).toHaveBeenCalledTimes(1);
	});

	test('Ignores the result when the user started leaving while checking', async () => {
		mockGetMeeting(meetingWithoutMe);
		const lost = listen(EventName.MEETING_SESSION_LOST);

		guard.verifyMembership(meeting.id);
		guard.setLeaving(meeting.id, true);
		await flushPromises();

		expect(lost).not.toHaveBeenCalled();
	});
});
