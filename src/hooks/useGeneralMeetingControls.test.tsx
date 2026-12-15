/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, renderHook, waitFor, screen } from '@testing-library/react';
import { ConnectionState, DisconnectReason, RoomEvent } from 'livekit-client';
import { noop, sum } from 'lodash';

import { EventName, sendCustomEvent } from './useEventListener';
import useGeneralMeetingControls from './useGeneralMeetingControls';
import { PAGE_INFO_TYPE } from '../meetings/contexts/routerContext';
import { getMediaSession } from '../store/selectors/ActiveMeetingSelectors';
import useStore from '../store/Store';
import { createMockMeeting, createMockParticipants, createMockRoom } from '../tests/createMock';
import { ProvidersWrapper } from '../tests/test-utils';
import { mockGoToInfoPage } from './__mocks__/useRouting';
import * as api from '../network/apis/MeetingsApi';
import { RETRY_DELAYS_MS } from '../network/media/MeetingMediaSession';
import * as TurnCredentials from '../network/media/TurnCredentials';
import { meetingLeftEventHandler } from '../network/websocket/wsMeetingEventHandlers/MeetingLeftEventHandler';
import { meetingParticipantClashedEventHandler } from '../network/websocket/wsMeetingEventHandlers/MeetingParticipantClashedEventHandler';
import { meetingStoppedEventHandler } from '../network/websocket/wsMeetingEventHandlers/MeetingStoppedEventHandler';
import { getMockRoom, MockLiveKitRoom } from '../tests/createLiveKitMock';
import { MeetingBe } from '../types/network/models/meetingBeTypes';
import { WsEventType } from '../types/network/websocket/wsEvents';
import { MeetingLeftReason } from '../types/network/websocket/wsMeetingEvents';
import { MediaConnectionState, MediaEndReason } from '../types/store/MeetingMediaTypes';
import { RoomType } from '../types/store/RoomTypes';
import { ResponseError } from '../utils/FetchUtils';

const meeting = createMockMeeting({ participants: [createMockParticipants({ userId: 'userId' })] });
const sentDate = '2022-01-01T00:00:00.000Z';

const connectMediaSession = async (): Promise<MockLiveKitRoom> => {
	vi.spyOn(api, 'getMediaConnection').mockResolvedValue({
		path: '/services/videoserver',
		token: 'media-token'
	});
	vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
	const mediaSession = getMediaSession(useStore.getState());
	mediaSession?.connect();
	await vi.waitFor(() =>
		expect(useStore.getState().meetingMedia?.connectionState).toBe(MediaConnectionState.CONNECTED)
	);
	return getMockRoom(mediaSession);
};

const isLeaveRequest = (input: unknown): boolean =>
	String(input).endsWith(`meetings/${meeting.id}/leave`);

vi.mock('../hooks/useRouting');

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'userId', name: 'User' });
	store.setChatsBeStatus(true);
	store.setWebsocketStatus(true);
	store.meetingConnection(meeting.id);
	store.addMeetings([meeting]);
});
describe('useGeneralMeetingControl hook', () => {
	test('Show a snackbar and refresh the meeting when the WebSocket connection is restored', async () => {
		const spyOnGetMeetingByMeetingId = vi.spyOn(api, 'getMeetingByMeetingId');
		spyOnGetMeetingByMeetingId.mockImplementation(() => Promise.resolve(meeting));
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			useStore.getState().setWebsocketStatus(false);
		});
		act(() => {
			useStore.getState().setWebsocketStatus(true);
		});
		await waitFor(() => {
			expect(
				screen.getByText('Connection re-established, meeting can continue without interruption.')
			).toBeInTheDocument();
		});
		expect(spyOnGetMeetingByMeetingId).toHaveBeenCalledWith(meeting.id);
	});

	test.each([
		{
			name: 'the refreshed meeting no longer lists the user',
			refresh: (): Promise<typeof meeting> => Promise.resolve({ ...meeting, participants: [] })
		},
		{
			name: 'the meeting refresh fails',
			refresh: (): Promise<typeof meeting> => Promise.reject(new Error('Controlled error'))
		}
	])('A WebSocket reconnection does not close the meeting when $name', async ({ refresh }) => {
		const spyOnGetMeetingByMeetingId = vi
			.spyOn(api, 'getMeetingByMeetingId')
			.mockImplementation(refresh);
		const mediaSession = getMediaSession(useStore.getState());
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			useStore.getState().setWebsocketStatus(false);
		});
		act(() => {
			useStore.getState().setWebsocketStatus(true);
		});
		await waitFor(() => expect(spyOnGetMeetingByMeetingId).toHaveBeenCalledWith(meeting.id));
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(
			screen.getByText('Connection re-established, meeting can continue without interruption.')
		).toBeInTheDocument();
		expect(mockGoToInfoPage).not.toHaveBeenCalled();
		expect(getMediaSession(useStore.getState())).toBe(mediaSession);
	});

	test.each([
		[RoomType.GROUP, PAGE_INFO_TYPE.KICKED],
		[RoomType.TEMPORARY, PAGE_INFO_TYPE.KICKED_FROM_VIRTUAL_ROOM]
	])(
		'Redirect to the removed info page when the user is removed from a %s meeting',
		async (roomType, infoType) => {
			useStore.getState().addRooms([createMockRoom({ id: meeting.roomId, type: roomType })]);
			renderHook(() => useGeneralMeetingControls(meeting.id), {
				wrapper: ProvidersWrapper
			});
			act(() => {
				sendCustomEvent({
					name: EventName.MEETING_PARTICIPANT_KICKED,
					data: {
						type: WsEventType.MEETING_PARTICIPANT_LEFT,
						sentDate: '2022-01-01T00:00:00.000Z',
						meetingId: meeting.id,
						userId: 'userId',
						reason: MeetingLeftReason.KICKED
					}
				});
			});
			await waitFor(() => {
				expect(mockGoToInfoPage).toHaveBeenCalledWith(infoType);
			});
		}
	);

	test('Closing the page closes the LiveKit room first and posts the leave without waiting for it', async () => {
		const room = getMockRoom(getMediaSession(useStore.getState()));
		room.disconnect.mockImplementationOnce(() => new Promise<void>(noop));
		const fetchMock = vi.mocked(fetch);
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});

		await act(async () => {
			window.parent.dispatchEvent(new Event('beforeunload'));
		});

		const leaveCall = fetchMock.mock.calls.findIndex(([input]) => isLeaveRequest(input));
		expect(room.disconnect).toHaveBeenCalledWith(true);
		expect(leaveCall).toBeGreaterThanOrEqual(0);
		expect(room.disconnect.mock.invocationCallOrder[0]).toBeLessThan(
			fetchMock.mock.invocationCallOrder[leaveCall]
		);
	});

	const endings = [
		{
			name: 'kicked',
			reason: DisconnectReason.PARTICIPANT_REMOVED,
			infoPage: PAGE_INFO_TYPE.KICKED,
			sendWscEvent: (): void =>
				meetingLeftEventHandler({
					type: WsEventType.MEETING_PARTICIPANT_LEFT,
					sentDate,
					meetingId: meeting.id,
					userId: 'userId',
					reason: MeetingLeftReason.KICKED
				})
		},
		{
			name: 'clashed',
			reason: DisconnectReason.DUPLICATE_IDENTITY,
			infoPage: PAGE_INFO_TYPE.ALREADY_ACTIVE_MEETING_SESSION,
			sendWscEvent: (): void =>
				meetingParticipantClashedEventHandler({
					type: WsEventType.MEETING_PARTICIPANT_CLASHED,
					sentDate,
					meetingId: meeting.id
				})
		},
		{
			name: 'stopped',
			reason: DisconnectReason.ROOM_DELETED,
			infoPage: PAGE_INFO_TYPE.MEETING_ENDED,
			sendWscEvent: (): void =>
				meetingStoppedEventHandler({
					type: WsEventType.MEETING_STOPPED,
					sentDate,
					meetingId: meeting.id
				})
		}
	];

	const disconnectFromLiveKit = (room: MockLiveKitRoom, reason: DisconnectReason): void => {
		Object.assign(room, { state: ConnectionState.Disconnected });
		room.emit(RoomEvent.Disconnected, reason);
	};

	test.each(endings)(
		'When the meeting is $name and LiveKit reports it first, the page is shown once without a retry',
		async ({ reason, infoPage, sendWscEvent }) => {
			useStore.getState().addRooms([createMockRoom({ id: meeting.roomId, type: RoomType.GROUP })]);
			const room = await connectMediaSession();
			renderHook(() => useGeneralMeetingControls(meeting.id), {
				wrapper: ProvidersWrapper
			});

			act(() => disconnectFromLiveKit(room, reason));
			await waitFor(() => expect(mockGoToInfoPage).toHaveBeenCalledWith(infoPage));
			expect(useStore.getState().activeMeeting).toBeUndefined();
			expect(useStore.getState().meetingMedia).toBeUndefined();
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(room.listenerCount(RoomEvent.Disconnected)).toBe(0);

			act(() => sendWscEvent());
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(mockGoToInfoPage).toHaveBeenCalledOnce();
			expect(room.connect).toHaveBeenCalledTimes(1);
		}
	);

	test.each(endings)(
		'When the meeting is $name and the WSC event comes first, the page is shown once without a retry',
		async ({ reason, infoPage, sendWscEvent }) => {
			useStore.getState().addRooms([createMockRoom({ id: meeting.roomId, type: RoomType.GROUP })]);
			const room = await connectMediaSession();
			renderHook(() => useGeneralMeetingControls(meeting.id), {
				wrapper: ProvidersWrapper
			});

			act(() => sendWscEvent());
			await waitFor(() => expect(mockGoToInfoPage).toHaveBeenCalledWith(infoPage));
			expect(useStore.getState().activeMeeting).toBeUndefined();
			expect(useStore.getState().meetingMedia).toBeUndefined();
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(room.listenerCount(RoomEvent.Disconnected)).toBe(0);

			act(() => disconnectFromLiveKit(room, reason));
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(mockGoToInfoPage).toHaveBeenCalledOnce();
			expect(room.connect).toHaveBeenCalledTimes(1);
		}
	);

	test('A removal reported by LiveKit from a virtual room shows the virtual room page', async () => {
		useStore
			.getState()
			.addRooms([createMockRoom({ id: meeting.roomId, type: RoomType.TEMPORARY })]);
		const room = await connectMediaSession();
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => disconnectFromLiveKit(room, DisconnectReason.PARTICIPANT_REMOVED));
		await waitFor(() =>
			expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(
				PAGE_INFO_TYPE.KICKED_FROM_VIRTUAL_ROOM
			)
		);
	});

	test('A declined call stays on the declined page when the room is then deleted', async () => {
		const room = await connectMediaSession();
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			sendCustomEvent({
				name: EventName.MEETING_DECLINED,
				data: {
					type: WsEventType.MEETING_DECLINED,
					sentDate,
					meetingId: meeting.id,
					userId: 'otherUserId'
				}
			});
		});
		act(() => disconnectFromLiveKit(room, DisconnectReason.ROOM_DELETED));
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(
			PAGE_INFO_TYPE.MEETING_DECLINED,
			meeting.id
		);
	});

	test('A media end reported for another meeting is ignored', async () => {
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			sendCustomEvent({
				name: EventName.MEETING_MEDIA_ENDED,
				data: { meetingId: 'otherMeetingId', reason: MediaEndReason.STOPPED }
			});
		});
		await act(() => vi.advanceTimersByTimeAsync(0));
		expect(mockGoToInfoPage).not.toHaveBeenCalled();
		expect(useStore.getState().activeMeeting?.meetingId).toBe(meeting.id);
	});

	describe('Removal by WSC', () => {
		const meetingWithoutMe: MeetingBe = { ...meeting, participants: [] };

		const sendOwnLeft = (): void =>
			meetingLeftEventHandler({
				type: WsEventType.MEETING_PARTICIPANT_LEFT,
				sentDate,
				meetingId: meeting.id,
				userId: 'userId',
				reason: MeetingLeftReason.LEFT
			});

		const sendClashed = (): void =>
			meetingParticipantClashedEventHandler({
				type: WsEventType.MEETING_PARTICIPANT_CLASHED,
				sentDate,
				meetingId: meeting.id
			});

		const loseLiveKit = (room: MockLiveKitRoom): void => {
			Object.assign(room, { state: ConnectionState.Disconnected });
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
		};

		const mountControls = (): void => {
			renderHook(() => useGeneralMeetingControls(meeting.id), { wrapper: ProvidersWrapper });
		};

		const expectDisposed = (room: MockLiveKitRoom): void => {
			expect(useStore.getState().activeMeeting).toBeUndefined();
			expect(useStore.getState().meetingMedia).toBeUndefined();
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(room.listenerCount(RoomEvent.Disconnected)).toBe(0);
		};

		test('With the events socket up, the left event of a removed user shows the general error page once', async () => {
			const room = await connectMediaSession();
			const getMeeting = vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meetingWithoutMe);
			mountControls();
			room.connect.mockRejectedValue(new Error('could not establish signal connection'));
			act(() => loseLiveKit(room));
			await act(() => vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]));
			expect(room.connect).toHaveBeenCalledTimes(2);

			act(() => sendOwnLeft());
			await waitFor(() =>
				expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(PAGE_INFO_TYPE.GENERAL_ERROR)
			);
			expect(getMeeting).toHaveBeenCalledWith(meeting.id);
			expectDisposed(room);

			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(room.connect).toHaveBeenCalledTimes(2);
			expect(mockGoToInfoPage).toHaveBeenCalledOnce();
		});

		test('With the events socket down, a 404 from the media connection shows the general error page once', async () => {
			const room = await connectMediaSession();
			const getMeeting = vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meetingWithoutMe);
			mountControls();
			act(() => useStore.getState().setWebsocketStatus(false));
			vi.mocked(api.getMediaConnection).mockRejectedValue(new ResponseError(404));
			act(() => loseLiveKit(room));
			await act(() => vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]));

			await waitFor(() =>
				expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(PAGE_INFO_TYPE.GENERAL_ERROR)
			);
			expectDisposed(room);

			act(() => useStore.getState().setWebsocketStatus(true));
			act(() => sendOwnLeft());
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(mockGoToInfoPage).toHaveBeenCalledOnce();
			expect(api.getMediaConnection).toHaveBeenCalledTimes(2);
			expect(room.connect).toHaveBeenCalledTimes(1);
			expect(getMeeting).toHaveBeenCalledOnce();
		});

		test('A removed user of a virtual room, who can no longer read the meeting, sees the general error page', async () => {
			useStore
				.getState()
				.addRooms([createMockRoom({ id: meeting.roomId, type: RoomType.TEMPORARY })]);
			const room = await connectMediaSession();
			vi.spyOn(api, 'getMeetingByMeetingId').mockRejectedValue(new ResponseError(403));
			mountControls();
			act(() => sendOwnLeft());
			await waitFor(() =>
				expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(PAGE_INFO_TYPE.GENERAL_ERROR)
			);
			expectDisposed(room);
		});

		test.each([
			{ name: 'cannot be reached', failure: new Error('network down') },
			{ name: 'answers 500', failure: new ResponseError(500) }
		])(
			'The meeting continues when the left event comes and the meeting check $name',
			async ({ failure }) => {
				const room = await connectMediaSession();
				vi.spyOn(api, 'getMeetingByMeetingId').mockRejectedValue(failure);
				mountControls();
				act(() => sendOwnLeft());
				await act(() => vi.advanceTimersByTimeAsync(0));
				expect(mockGoToInfoPage).not.toHaveBeenCalled();
				expect(useStore.getState().activeMeeting?.meetingId).toBe(meeting.id);
				expect(room.disconnect).not.toHaveBeenCalled();
			}
		);

		test('A left event is not read as a removal when WSC reports the meeting as stopped', async () => {
			await connectMediaSession();
			vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue({
				...meetingWithoutMe,
				active: false
			});
			mountControls();
			act(() => sendOwnLeft());
			await act(() => vi.advanceTimersByTimeAsync(0));
			expect(mockGoToInfoPage).not.toHaveBeenCalledWith(PAGE_INFO_TYPE.GENERAL_ERROR);
		});

		test.each([
			{ name: 'the clash event comes before the left event', events: [sendClashed, sendOwnLeft] },
			{ name: 'the left event comes before the clash event', events: [sendOwnLeft, sendClashed] }
		])('The old tab of a clash shows the clash page once when $name', async ({ events }) => {
			const room = await connectMediaSession();
			vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meeting);
			mountControls();
			events.forEach((send) => act(() => send()));
			await waitFor(() =>
				expect(mockGoToInfoPage).toHaveBeenCalledWith(PAGE_INFO_TYPE.ALREADY_ACTIVE_MEETING_SESSION)
			);
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(mockGoToInfoPage).toHaveBeenCalledOnce();
			expectDisposed(room);
		});

		test('The old tab of a clash shows the clash page once when the left event comes before LiveKit', async () => {
			const room = await connectMediaSession();
			vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meeting);
			mountControls();
			act(() => sendOwnLeft());
			await act(() => vi.advanceTimersByTimeAsync(0));
			act(() => disconnectFromLiveKit(room, DisconnectReason.DUPLICATE_IDENTITY));
			await waitFor(() =>
				expect(mockGoToInfoPage).toHaveBeenCalledExactlyOnceWith(
					PAGE_INFO_TYPE.ALREADY_ACTIVE_MEETING_SESSION
				)
			);
			expectDisposed(room);
		});

		test('The new tab of a clash stays in the meeting when the old session is reported as left', async () => {
			const room = await connectMediaSession();
			const getMeeting = vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meeting);
			mountControls();
			act(() => sendOwnLeft());
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(getMeeting).toHaveBeenCalledWith(meeting.id);
			expect(mockGoToInfoPage).not.toHaveBeenCalled();
			expect(useStore.getState().activeMeeting?.meetingId).toBe(meeting.id);
			expect(useStore.getState().meetingMedia?.connectionState).toBe(
				MediaConnectionState.CONNECTED
			);
			expect(room.disconnect).not.toHaveBeenCalled();
		});

		test('A left event that comes while the user is leaving does not show the general error page', async () => {
			await connectMediaSession();
			const getMeeting = vi.spyOn(api, 'getMeetingByMeetingId').mockResolvedValue(meetingWithoutMe);
			let answerLeave: (response: Response) => void = noop;
			vi.mocked(fetch).mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						answerLeave = resolve;
					})
			);
			mountControls();
			const leaving = api.leaveMeeting(meeting.id);
			await act(() => vi.advanceTimersByTimeAsync(0));
			act(() => sendOwnLeft());
			await act(() => vi.advanceTimersByTimeAsync(0));
			answerLeave({ ok: true, headers: new Headers() } as Response);
			await act(() => leaving);
			expect(getMeeting).not.toHaveBeenCalled();
			expect(mockGoToInfoPage).not.toHaveBeenCalled();
			expect(useStore.getState().activeMeeting).toBeUndefined();
		});

		test('A meeting check still running when the user starts leaving does not show the general error page', async () => {
			await connectMediaSession();
			let answerCheck: (checked: MeetingBe) => void = noop;
			vi.spyOn(api, 'getMeetingByMeetingId').mockImplementation(
				() =>
					new Promise((resolve) => {
						answerCheck = resolve;
					})
			);
			mountControls();
			act(() => sendOwnLeft());
			const leaving = api.leaveMeeting(meeting.id);
			await act(() => vi.advanceTimersByTimeAsync(0));
			answerCheck(meetingWithoutMe);
			await act(() => leaving);
			await act(() => vi.advanceTimersByTimeAsync(0));
			expect(mockGoToInfoPage).not.toHaveBeenCalled();
		});

		test('A LiveKit rejoin that succeeds before WSC removes the user keeps the meeting', async () => {
			const room = await connectMediaSession();
			const getMeeting = vi.spyOn(api, 'getMeetingByMeetingId');
			mountControls();
			room.connect.mockRejectedValueOnce(new Error('could not establish signal connection'));
			act(() => loseLiveKit(room));
			await act(() => vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]));
			expect(useStore.getState().meetingMedia?.connectionState).toBe(
				MediaConnectionState.RECONNECTING
			);
			await act(() => vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1]));
			await waitFor(() =>
				expect(useStore.getState().meetingMedia?.connectionState).toBe(
					MediaConnectionState.CONNECTED
				)
			);
			await act(() => vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS)));
			expect(room.connect).toHaveBeenCalledTimes(3);
			expect(mockGoToInfoPage).not.toHaveBeenCalled();
			expect(getMeeting).not.toHaveBeenCalled();
			expect(useStore.getState().activeMeeting?.meetingId).toBe(meeting.id);
		});
	});
});
