/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen, waitFor } from '@testing-library/react';
import { Track } from 'livekit-client';

import MicrophoneButton from './MicrophoneButton';
import * as api from '../../../network/apis/MeetingsApi';
import * as TurnCredentials from '../../../network/media/TurnCredentials';
import useStore from '../../../store/Store';
import {
	getMockRoom,
	MockLiveKitRoom,
	setMockCallState,
	setMockMediaConnectionState
} from '../../../tests/createLiveKitMock';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { routerContextSetup, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../types/network/models/roomBeTypes';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../../types/store/MeetingMediaTypes';
import { RoomType } from '../../../types/store/RoomTypes';

const buttonDataTestId = 'microphone-button';
const controlledError = new Error('Controlled error');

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
		joinedAt: ''
	});
	store.meetingConnection(mockMeeting.id);
	setMockCallState(mockMeeting.id, 'userId', { audio: audioStreamOn });
	setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
};

const connectMediaSession = async (): Promise<MockLiveKitRoom> => {
	vi.spyOn(api, 'getMediaConnection').mockResolvedValue({
		path: '/services/videoserver',
		token: 'media-token'
	});
	vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
	const mediaSession = useStore.getState().activeMeeting?.mediaSession;
	mediaSession?.connect();
	const room = getMockRoom(mediaSession);
	await waitFor(() => expect(room.connect).toHaveBeenCalled());
	await waitFor(() =>
		expect(useStore.getState().meetingMedia?.connectionState).toBe(MediaConnectionState.CONNECTED)
	);
	return room;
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
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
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

	test('Microphone button stays enabled when the events socket is down', async () => {
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setWebsocketStatus(false);
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeEnabled();
	});

	test('Microphone button stays enabled when the message broker is down', async () => {
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setMessageBrokerStatus(false);
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeEnabled();
	});

	test.each([
		MediaConnectionState.CONNECTING,
		MediaConnectionState.RECONNECTING,
		MediaConnectionState.DISCONNECTED
	])('Microphone button is disabled while the LiveKit room is %s', async (state) => {
		setMockMediaConnectionState(mockMeeting.id, state);
		setup(
			<MicrophoneButton
				audioDropdownRef={React.createRef<HTMLDivElement>()}
				isAudioListOpen={false}
				setIsAudioListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId(buttonDataTestId)).toBeDisabled();
	});

	test('Microphone button is disabled while enabling audio and re-enabled when the session call completes', async () => {
		activeMeetingSetup(false);
		let resolveUnmute: () => void = () => undefined;
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		const unmuteMicrophone = vi.spyOn(mediaSession!, 'unmuteMicrophone').mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					resolveUnmute = resolve;
				})
		);

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		expect(microphoneButton).toBeDisabled();
		await waitFor(() => expect(unmuteMicrophone).toHaveBeenCalled());
		expect(microphoneButton).toBeDisabled();

		await act(async () => {
			resolveUnmute();
		});
		expect(microphoneButton).toBeEnabled();
	});

	test('Microphone button unmutes the microphone, leaves the device to LiveKit and does not call the REST API', async () => {
		activeMeetingSetup(false);
		useStore.getState().setSelectedDeviceId(STREAM_TYPE.AUDIO, 'micId');
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		const unmuteMicrophone = vi.spyOn(mediaSession!, 'unmuteMicrophone').mockResolvedValue();
		const fetchSpy = vi.spyOn(global, 'fetch');

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		expect(unmuteMicrophone).toHaveBeenCalledExactlyOnceWith();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	test('Microphone button mutes the microphone through the session when audio is on', async () => {
		activeMeetingSetup(true);
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		const muteMicrophone = vi.spyOn(mediaSession!, 'muteMicrophone').mockImplementation(() => {});

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		expect(muteMicrophone).toHaveBeenCalledTimes(1);
		await waitFor(() => expect(microphoneButton).toBeEnabled());
	});

	test('Microphone button is re-enabled when unmuteMicrophone is rejected', async () => {
		activeMeetingSetup(false);
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		const unmuteMicrophone = vi
			.spyOn(mediaSession!, 'unmuteMicrophone')
			.mockRejectedValue(controlledError);

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		await waitFor(() => expect(unmuteMicrophone).toHaveBeenCalled());
		await waitFor(() => expect(microphoneButton).toBeEnabled());
	});

	test('Microphone button is re-enabled and the audio flag stays off when the microphone cannot be published', async () => {
		activeMeetingSetup(false);
		const room = getMockRoom(useStore.getState().activeMeeting?.mediaSession);
		room.localParticipant.publishTrack.mockRejectedValue(controlledError);
		await connectMediaSession();
		await waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(1));
		await waitFor(() =>
			expect(useStore.getState().meetingMedia?.tracks).not.toHaveProperty(
				`userId-${STREAM_TYPE.AUDIO}`
			)
		);

		const { user } = routerContextSetup(microphoneButtonComponent, { meetingId: mockMeeting.id });
		const microphoneButton = await screen.findByTestId(buttonDataTestId);
		await waitFor(() => expect(microphoneButton).toBeEnabled());

		await user.click(microphoneButton);
		await waitFor(() => expect(microphoneButton).toBeEnabled());
		expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2);
		expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)).toBeUndefined();
		expect(useStore.getState().meetingMedia?.participants.userId.audio).toBe(false);
	});
});
