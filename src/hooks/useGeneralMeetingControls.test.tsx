/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { act, renderHook, waitFor, screen } from '@testing-library/react';

import { EventName, sendCustomEvent } from './useEventListener';
import useGeneralMeetingControls from './useGeneralMeetingControls';
import { PAGE_INFO_TYPE } from '../meetings/contexts/routerContext';
import * as MeetingsApi from '../network/apis/MeetingsApi';
import useStore from '../store/Store';
import { createMockMeeting, createMockParticipants, createMockRoom } from '../tests/createMock';
import { ProvidersWrapper } from '../tests/test-utils';
import { mockGoToInfoPage } from './__mocks__/useRouting';
import { WsEventType } from '../types/network/websocket/wsEvents';
import { MeetingLeftReason } from '../types/network/websocket/wsMeetingEvents';
import { RoomType } from '../types/store/RoomTypes';

const meeting = createMockMeeting({ participants: [createMockParticipants({ userId: 'userId' })] });

vi.mock('../hooks/useRouting');

const flushPromises = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'userId', name: 'User' });
	store.setChatsBeStatus(true);
	store.setWebsocketStatus(true);
	store.meetingConnection(meeting.id);
	store.addMeetings([meeting]);
});
describe('useGeneralMeetingControl hook', () => {
	test('Show a snackbar when the meeting session survives a WebSocket reconnection', async () => {
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			sendCustomEvent({
				name: EventName.MEETING_SESSION_RESTORED,
				data: { meetingId: meeting.id }
			});
		});
		await waitFor(() => {
			expect(
				screen.getByText('Connection re-established, meeting can continue without interruption.')
			).toBeInTheDocument();
		});
	});

	test('Close the meeting when the server no longer has the user in it', async () => {
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			sendCustomEvent({ name: EventName.MEETING_SESSION_LOST, data: { meetingId: meeting.id } });
		});
		await waitFor(() => {
			expect(mockGoToInfoPage).toHaveBeenCalledWith(PAGE_INFO_TYPE.GENERAL_ERROR);
		});
		expect(useStore.getState().activeMeeting).toBeUndefined();
	});

	test('A WebSocket status change alone does not show the reconnection snackbar', async () => {
		const getMeeting = vi.spyOn(MeetingsApi, 'getMeetingByMeetingId').mockResolvedValue(meeting);
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			useStore.getState().setWebsocketStatus(false);
		});
		act(() => {
			useStore.getState().setWebsocketStatus(true);
		});
		await act(async () => {
			await flushPromises();
		});
		expect(getMeeting).not.toHaveBeenCalled();
		expect(
			screen.queryByText('Connection re-established, meeting can continue without interruption.')
		).not.toBeInTheDocument();
	});

	test('Show the meeting ended page when a check finds the meeting stopped during a disconnection', async () => {
		renderHook(() => useGeneralMeetingControls(meeting.id), {
			wrapper: ProvidersWrapper
		});
		act(() => {
			useStore.getState().addMeetings([{ ...meeting, active: false }]);
		});
		await waitFor(() => {
			expect(mockGoToInfoPage).toHaveBeenCalledWith(PAGE_INFO_TYPE.MEETING_ENDED);
		});
		expect(useStore.getState().activeMeeting).toBeUndefined();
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
});
