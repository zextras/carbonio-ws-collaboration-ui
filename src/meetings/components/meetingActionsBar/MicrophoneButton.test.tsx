/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen, waitFor } from '@testing-library/react';

import MicrophoneButton from './MicrophoneButton';
import * as api from '../../../network/apis/MeetingsApi';
import useStore from '../../../store/Store';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { routerContextSetup, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../types/network/models/roomBeTypes';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { RoomType } from '../../../types/store/RoomTypes';

const buttonDataTestId = 'microphone-button';

const mockMeeting: MeetingBe = createMockMeeting();
const mockRoom: RoomBe = createMockRoom({
	id: mockMeeting.roomId,
	type: RoomType.GROUP,
	members: [{ userId: 'userId', owner: true }]
});

const activeMeetingSetup = (audioStreamOn: boolean): void => {
	const store = useStore.getState();
	store.setLoginInfo({ id: 'userId', name: 'User' });
	store.setWebsocketStatus(true);
	store.addRooms([mockRoom]);
	store.addMeetings([mockMeeting]);
	store.addParticipant(mockMeeting.id, {
		userId: 'userId',
		audioStreamOn,
		joinedAt: ''
	});
	store.meetingConnection(mockMeeting.id);
};

const microphoneButtonComponent = (
	<MicrophoneButton
		audioDropdownRef={React.createRef<HTMLDivElement>()}
		isAudioListOpen={false}
		setIsAudioListOpen={vi.fn()}
	/>
);

describe('Microphone button', () => {
	test('Should render the component', async () => {
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeVisible();
	});

	test('Toggle list of audio inputs', async () => {
		const mockSetIsAudioListOpen = vi.fn();
		useStore.getState().setWebsocketStatus(true);
		const { user } = setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={mockSetIsAudioListOpen}
			/>
		);
		const multiButtonToggleList = await screen.findByTestId('icon: ChevronUp');
		await user.click(multiButtonToggleList);
		expect(mockSetIsAudioListOpen).toHaveBeenCalled();
	});

	test('Microphone button is disabled when websocket is down', async () => {
		useStore.getState().setWebsocketStatus(false);
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeDisabled();
	});

	test('Microphone button is disabled when message broker is down', async () => {
		useStore.getState().setMessageBrokerStatus(false);
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeDisabled();
	});

	test('Microphone button is disabled while enabling audio and re-enabled when stream status updates', async () => {
		activeMeetingSetup(false);
		vi.spyOn(api, 'updateAudioStreamStatus').mockResolvedValue({} as Response);

		const bidirectionalAudioConn = useStore.getState().activeMeeting?.bidirectionalAudioConn;
		vi.spyOn(bidirectionalAudioConn!, 'unmuteAudioTrack').mockResolvedValue();

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		expect(microphoneButton).toBeDisabled();

		act(() => {
			useStore.getState().changeStreamStatus(mockMeeting.id, 'userId', STREAM_TYPE.AUDIO, true);
		});
		expect(microphoneButton).toBeEnabled();
	});

	test('Microphone button is re-enabled when updateAudioStreamStatus fails on enabling', async () => {
		activeMeetingSetup(false);
		vi.spyOn(api, 'updateAudioStreamStatus').mockRejectedValue(new Error('Controlled error'));

		const bidirectionalAudioConn = useStore.getState().activeMeeting?.bidirectionalAudioConn;
		vi.spyOn(bidirectionalAudioConn!, 'unmuteAudioTrack').mockResolvedValue();
		const muteAudioTrack = vi
			.spyOn(bidirectionalAudioConn!, 'muteAudioTrack')
			.mockImplementation(() => {});

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		await waitFor(() => expect(microphoneButton).toBeEnabled());
		// The local track state is rolled back to muted
		expect(muteAudioTrack).toHaveBeenCalled();
	});

	test('Microphone button is re-enabled when updateAudioStreamStatus fails on disabling', async () => {
		activeMeetingSetup(true);
		vi.spyOn(api, 'updateAudioStreamStatus').mockRejectedValue(new Error('Controlled error'));

		const bidirectionalAudioConn = useStore.getState().activeMeeting?.bidirectionalAudioConn;
		vi.spyOn(bidirectionalAudioConn!, 'muteAudioTrack').mockImplementation(() => {});
		const unmuteAudioTrack = vi
			.spyOn(bidirectionalAudioConn!, 'unmuteAudioTrack')
			.mockResolvedValue();

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		await waitFor(() => expect(microphoneButton).toBeEnabled());
		// The local track state is rolled back to unmuted
		expect(unmuteAudioTrack).toHaveBeenCalled();
	});

	test('PUT audio is sent only after unmuteAudioTrack has resolved', async () => {
		activeMeetingSetup(false);
		const updateAudioStreamStatus = vi
			.spyOn(api, 'updateAudioStreamStatus')
			.mockResolvedValue({} as Response);

		let resolveUnmute: (() => void) | undefined;
		const bidirectionalAudioConn = useStore.getState().activeMeeting?.bidirectionalAudioConn;
		vi.spyOn(bidirectionalAudioConn!, 'unmuteAudioTrack').mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					resolveUnmute = resolve;
				})
		);

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		expect(updateAudioStreamStatus).not.toHaveBeenCalled();

		resolveUnmute?.();
		await waitFor(() => expect(updateAudioStreamStatus).toHaveBeenCalledWith(mockMeeting.id, true));
	});
});
