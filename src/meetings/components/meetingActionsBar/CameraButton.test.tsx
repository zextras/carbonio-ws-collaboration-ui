/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen, waitFor } from '@testing-library/react';
import { Track } from 'livekit-client';

import CameraButton from './CameraButton';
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

const mockMeeting: MeetingBe = createMockMeeting();
const mockRoom: RoomBe = createMockRoom({
	id: mockMeeting.roomId,
	type: RoomType.GROUP,
	members: [{ userId: 'userId', owner: true }]
});

const activeMeetingSetup = (videoStreamOn: boolean): void => {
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
	setMockCallState(mockMeeting.id, 'userId', { video: videoStreamOn });
	setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
};

const controlledError = new Error('Controlled error');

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

const cameraButtonComponent = (
	<CameraButton
		videoDropdownRef={React.createRef<HTMLDivElement>()}
		isVideoListOpen={false}
		setIsVideoListOpen={vi.fn()}
	/>
);

describe('Camera button', () => {
	test('Should render the component', async () => {
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId('cameraButton')).toBeVisible();
	});

	test('Toggle list of video inputs', async () => {
		const mockSetIsVideoListOpen = vi.fn();
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
		const { user } = setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={mockSetIsVideoListOpen}
			/>
		);
		const multiButtonToggleList = await screen.findByTestId('icon: ChevronUp');
		await user.click(multiButtonToggleList);
		expect(mockSetIsVideoListOpen).toHaveBeenCalled();
	});

	test('Camera button stays enabled when the events socket is down', async () => {
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setWebsocketStatus(false);
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		const cameraButton = await screen.findByTestId('cameraButton');
		expect(cameraButton).toBeEnabled();
	});

	test('Camera button stays enabled when the message broker is down', async () => {
		setMockMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
		useStore.getState().setMessageBrokerStatus(false);
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		const cameraButton = await screen.findByTestId('cameraButton');
		expect(cameraButton).toBeEnabled();
	});

	test.each([
		MediaConnectionState.CONNECTING,
		MediaConnectionState.RECONNECTING,
		MediaConnectionState.DISCONNECTED
	])('Camera button is disabled while the LiveKit room is %s', async (state) => {
		setMockMediaConnectionState(mockMeeting.id, state);
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		expect(await screen.findByTestId('cameraButton')).toBeDisabled();
	});

	test('Camera button is disabled while enabling video and re-enabled when the session call completes', async () => {
		activeMeetingSetup(false);
		let resolveStartVideo: () => void = () => undefined;
		const startVideo = vi
			.spyOn(useStore.getState().activeMeeting!.mediaSession, 'startVideo')
			.mockImplementation(
				() =>
					new Promise<void>((resolve) => {
						resolveStartVideo = resolve;
					})
			);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		expect(cameraButton).toBeDisabled();
		await waitFor(() => expect(startVideo).toHaveBeenCalled());
		expect(cameraButton).toBeDisabled();

		await act(async () => {
			resolveStartVideo();
		});
		expect(cameraButton).toBeEnabled();
	});

	test('Camera button starts the camera and leaves the device to LiveKit', async () => {
		activeMeetingSetup(false);
		useStore.getState().setSelectedDeviceId(STREAM_TYPE.VIDEO, 'cameraId');
		const startVideo = vi
			.spyOn(useStore.getState().activeMeeting!.mediaSession, 'startVideo')
			.mockResolvedValue();

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		expect(startVideo).toHaveBeenCalledExactlyOnceWith();
	});

	test('Camera button is re-enabled when startVideo is rejected', async () => {
		activeMeetingSetup(false);
		const startVideo = vi
			.spyOn(useStore.getState().activeMeeting!.mediaSession, 'startVideo')
			.mockRejectedValue(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(startVideo).toHaveBeenCalled());
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(useStore.getState().meetingMedia?.tracks).toStrictEqual({});
	});

	test('Camera button is re-enabled when the camera cannot be acquired', async () => {
		activeMeetingSetup(false);
		const room = await connectMediaSession();
		await waitFor(() =>
			expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)).toBeDefined()
		);
		room.localParticipant.createTracks.mockRejectedValueOnce(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() =>
			expect(room.localParticipant.createTracks).toHaveBeenCalledWith({ video: {} })
		);
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(room.localParticipant.getTrackPublication(Track.Source.Camera)).toBeUndefined();
		expect(useStore.getState().meetingMedia?.participants.userId.video).toBe(false);
	});

	test('Camera button is re-enabled and the video flag stays off when the camera cannot be published', async () => {
		activeMeetingSetup(false);
		const room = await connectMediaSession();
		await waitFor(() =>
			expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)).toBeDefined()
		);
		room.localParticipant.publishTrack.mockRejectedValueOnce(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(room.localParticipant.getTrackPublication(Track.Source.Camera)).toBeUndefined();
		expect(useStore.getState().meetingMedia?.participants.userId.video).toBe(false);
	});

	test('Camera button is re-enabled when stopVideo fails', async () => {
		activeMeetingSetup(true);
		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		vi.spyOn(mediaSession!, 'stopVideo').mockRejectedValue(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(cameraButton).toBeEnabled());
	});
});
