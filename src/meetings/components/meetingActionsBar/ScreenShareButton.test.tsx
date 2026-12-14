/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { screen } from '@testing-library/react';

import ScreenShareButton from './ScreenShareButton';
import { useParams } from '../../../../__mocks__/react-router-dom';
import useStore from '../../../store/Store';
import { setMockCallState, setMockMediaConnectionState } from '../../../tests/createLiveKitMock';
import {
	createMockMeeting,
	createMockParticipants,
	createMockRoom
} from '../../../tests/createMock';
import { routerContextSetup, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { MediaConnectionState } from '../../../types/store/MeetingMediaTypes';
import { MEETINGS_ROUTES } from '../../contexts/routerContext';

const meeting: MeetingBe = createMockMeeting({ roomId: createMockRoom().id });

describe('ScreenShare button', () => {
	test('Should render the component', async () => {
		useParams.mockReturnValue({ meetingId: meeting.id });
		setup(<ScreenShareButton />);
		expect(await screen.findByRole('button')).toBeVisible();
	});

	test('ScreenShare button stays enabled when the events socket is down', async () => {
		setMockMediaConnectionState(meeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setWebsocketStatus(false);
		useParams.mockReturnValue({ meetingId: meeting.id });
		setup(<ScreenShareButton />);
		expect(await screen.findByRole('button')).toBeEnabled();
	});

	test('ScreenShare button stays enabled when the message broker is down', async () => {
		setMockMediaConnectionState(meeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setMessageBrokerStatus(false);
		useParams.mockReturnValue({ meetingId: meeting.id });
		setup(<ScreenShareButton />);
		expect(await screen.findByRole('button')).toBeEnabled();
	});

	test.each([
		MediaConnectionState.CONNECTING,
		MediaConnectionState.RECONNECTING,
		MediaConnectionState.DISCONNECTED
	])('ScreenShare button is disabled while the LiveKit room is %s', async (state) => {
		setMockMediaConnectionState(meeting.id, state);
		useParams.mockReturnValue({ meetingId: meeting.id });
		setup(<ScreenShareButton />);
		expect(await screen.findByRole('button')).toBeDisabled();
	});

	test('ScreenSharingOff icon when screenshare is disabled', async () => {
		useParams.mockReturnValue({ meetingId: meeting.id });
		const store = useStore.getState();
		store.setWebsocketStatus(true);
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addMeetings([
			createMockMeeting({
				id: meeting.id,
				participants: [createMockParticipants({ userId: 'userId' })]
			})
		]);
		setMockCallState(meeting.id, 'userId', { screen: false });
		setup(<ScreenShareButton />);
		const disabledScreenShareIcon = await screen.findByRole('button');
		expect(disabledScreenShareIcon).toBeVisible();
		expect(screen.getByTestId('icon: ScreenSharingOff')).toBeInTheDocument();
	});

	test('ScreenSharingOn icon when screenshare is enabled', async () => {
		const store = useStore.getState();
		store.setWebsocketStatus(true);
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addMeetings([
			createMockMeeting({
				id: meeting.id,
				participants: [createMockParticipants({ userId: 'userId' })]
			})
		]);
		setMockCallState(meeting.id, 'userId', { screen: true });
		routerContextSetup(<ScreenShareButton />, {
			meetingId: meeting.id,
			route: MEETINGS_ROUTES.MEETING
		});
		const enabledScreenShareIcon = await screen.findByRole('button');
		expect(enabledScreenShareIcon).toBeVisible();
		expect(screen.getByTestId('icon: ScreenSharingOn')).toBeInTheDocument();
	});
});
