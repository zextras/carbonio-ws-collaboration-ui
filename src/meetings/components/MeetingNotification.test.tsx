/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React from 'react';

import { screen } from '@testing-library/react';

import MeetingNotification from './MeetingNotification';
import * as MeetingsApi from '../../network/apis/MeetingsApi';
import { chatClient } from '../../network/chatClient/ChatClient';
import { xmppClient } from '../../network/xmpp/XMPPClient';
import useStore from '../../store/Store';
import { createMockMeeting, createMockRoom, createMockUser } from '../../tests/createMock';
import { setup } from '../../tests/test-utils';
import { RoomType } from '../../types/store/RoomTypes';

const sendAQuickMessage = 'Send a quick message';
const joinMeeting = 'Join meeting';
const iconSend = 'icon: Navigation2';

const user = createMockUser({ id: 'userId', name: 'User' });
const room = createMockRoom({ id: 'roomId', type: RoomType.ONE_TO_ONE });
const meeting = createMockMeeting({ id: 'meetingId', roomId: room.id });
const mockRemoveNotification = vi.fn();

beforeEach(() => {
	const store = useStore.getState();
	store.setUserInfo([user]);
	store.addRooms([room]);
	store.addMeetings([meeting]);
});

describe('MeetingNotification', () => {
	test('Everything is rendered correctly', () => {
		setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);

		expect(screen.getByTitle(user.name)).toBeInTheDocument();
		expect(screen.getByText(sendAQuickMessage)).toBeInTheDocument();
		expect(screen.getByTestId(iconSend)).toBeInTheDocument();
		expect(screen.getByText('Decline')).toBeInTheDocument();
		expect(screen.getByText('Decline')).not.toBeDisabled();
		expect(screen.getByText(joinMeeting)).toBeInTheDocument();
		expect(screen.getByText(joinMeeting)).not.toBeDisabled();
	});

	test('User can send a message clicking to the button Send message', async () => {
		const spyOnSendChatMessage = vi.spyOn(xmppClient, 'sendChatMessage');
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.type(screen.getByPlaceholderText(sendAQuickMessage), 'Hello');
		await userEvent.click(screen.getByTestId(iconSend));
		expect(spyOnSendChatMessage).toHaveBeenCalled();
	});

	test('A quick message that cannot be sent goes back to the input and a snackbar says so', async () => {
		vi.spyOn(chatClient, 'sendChatMessage').mockResolvedValue(false);
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.type(screen.getByPlaceholderText(sendAQuickMessage), 'Hello');
		await userEvent.click(screen.getByTestId(iconSend));

		expect(await screen.findByText('Message not sent. Please try again')).toBeVisible();
		expect(screen.getByPlaceholderText(sendAQuickMessage)).toHaveValue('Hello');
	});

	test('User can send a message clicking Enter', async () => {
		const spyOnSendChatMessage = vi.spyOn(xmppClient, 'sendChatMessage');
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.type(screen.getByPlaceholderText(sendAQuickMessage), 'Hello{enter}');
		expect(spyOnSendChatMessage).toHaveBeenCalled();
	});

	test('Declining a meeting removes the notification', async () => {
		vi.spyOn(MeetingsApi, 'declineMeeting').mockResolvedValue(new Response());
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.click(screen.getByText('Decline'));
		expect(mockRemoveNotification).toHaveBeenCalled();
	});

	test('Declining a meeting calls the decline API', async () => {
		useStore.getState().setApiVersion('1.6.10');
		const spyDeclineMeeting = vi
			.spyOn(MeetingsApi, 'declineMeeting')
			.mockResolvedValue(new Response());
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={meeting.id}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.click(screen.getByText('Decline'));
		expect(spyDeclineMeeting).toHaveBeenCalledWith(meeting.id);
	});

	test('Joining a meeting removes the notification', async () => {
		vi.spyOn(window, 'open').mockImplementation(() => null);
		const { user: userEvent } = setup(
			<MeetingNotification
				id={'notificationId'}
				from={user.id}
				meetingId={'meetingId'}
				removeNotification={mockRemoveNotification}
				stopMeetingSound={vi.fn()}
			/>
		);
		await userEvent.click(screen.getByText(joinMeeting));
		expect(mockRemoveNotification).toHaveBeenCalled();
	});
});
