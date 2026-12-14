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
import { WsEventType } from '../types/network/websocket/wsEvents';
import { MeetingLeftReason } from '../types/network/websocket/wsMeetingEvents';
import { MediaConnectionState, MediaEndReason } from '../types/store/MeetingMediaTypes';
import { RoomType } from '../types/store/RoomTypes';

const meeting = createMockMeeting({ participants: [createMockParticipants({ userId: 'userId' })] });
const sentDate = '2022-01-01T00:00:00.000Z';

const connectMediaSession = async (): Promise<MockLiveKitRoom> => {
	vi.spyOn(api, 'getMediaConnection').mockResolvedValue({
		path: '/services/videoserver',
		token: 'media-token'
	});
	vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
	const mediaSession = useStore.getState().activeMeeting?.mediaSession;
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
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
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
		expect(useStore.getState().activeMeeting?.mediaSession).toBe(mediaSession);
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
		const room = getMockRoom(useStore.getState().activeMeeting?.mediaSession);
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
});
