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
	createMockMediaStream,
	createMockMediaStreamTrack,
	getMockRoom,
	MockLiveKitRoom
} from '../../../tests/createLiveKitMock';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { routerContextSetup, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../types/network/models/roomBeTypes';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../../types/store/MeetingMediaTypes';
import { RoomType } from '../../../types/store/RoomTypes';
import * as UserMediaManager from '../../../utils/UserMediaManager';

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
		videoStreamOn,
		joinedAt: ''
	});
	store.meetingConnection(mockMeeting.id);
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
		useStore.getState().setWebsocketStatus(true);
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

	test('Camera button is disabled when websocket is down', async () => {
		useStore.getState().setWebsocketStatus(false);
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		const cameraButton = await screen.findByTestId('cameraButton');
		expect(cameraButton).toBeDisabled();
	});

	test('Camera button is disabled when message broker is down', async () => {
		useStore.getState().setMessageBrokerStatus(false);
		setup(
			<CameraButton
				videoDropdownRef={React.createRef<HTMLDivElement>()}
				isVideoListOpen={false}
				setIsVideoListOpen={vi.fn()}
			/>
		);
		const cameraButton = await screen.findByTestId('cameraButton');
		expect(cameraButton).toBeDisabled();
	});

	test('Camera button is disabled while enabling video and re-enabled when stream status updates', async () => {
		activeMeetingSetup(false);
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(
			createMockMediaStream([createMockMediaStreamTrack('video')])
		);
		const updateMediaOffer = vi.spyOn(api, 'updateMediaOffer').mockResolvedValue({} as Response);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		expect(cameraButton).toBeDisabled();
		await waitFor(() =>
			expect(updateMediaOffer).toHaveBeenCalledWith(mockMeeting.id, STREAM_TYPE.VIDEO, true)
		);

		act(() => {
			useStore.getState().changeStreamStatus(mockMeeting.id, 'userId', STREAM_TYPE.VIDEO, true);
		});
		expect(cameraButton).toBeEnabled();
	});

	test('Camera button starts the selected camera', async () => {
		activeMeetingSetup(false);
		useStore.getState().setSelectedDeviceId(STREAM_TYPE.VIDEO, 'cameraId');
		const startVideo = vi
			.spyOn(useStore.getState().activeMeeting!.mediaSession, 'startVideo')
			.mockResolvedValue();

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		expect(startVideo).toHaveBeenCalledWith('cameraId');
	});

	test('Camera button is re-enabled when updateMediaOffer fails', async () => {
		activeMeetingSetup(false);
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(
			createMockMediaStream([createMockMediaStreamTrack('video')])
		);
		vi.spyOn(api, 'updateMediaOffer').mockRejectedValue(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(useStore.getState().meetingMedia?.tracks).toStrictEqual({});
	});

	test('Camera button is re-enabled when the camera cannot be acquired', async () => {
		activeMeetingSetup(false);
		vi.spyOn(UserMediaManager, 'getVideoStream').mockRejectedValue(controlledError);
		const updateMediaOffer = vi.spyOn(api, 'updateMediaOffer');

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(updateMediaOffer).not.toHaveBeenCalled();
	});

	test('Camera button is re-enabled and the video flag stays off when the camera cannot be published', async () => {
		activeMeetingSetup(false);
		const room = await connectMediaSession();
		await waitFor(() =>
			expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)).toBeDefined()
		);
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(
			createMockMediaStream([createMockMediaStreamTrack('video')])
		);
		const updateMediaOffer = vi.spyOn(api, 'updateMediaOffer');
		room.localParticipant.publishTrack.mockRejectedValueOnce(controlledError);

		const { user } = routerContextSetup(cameraButtonComponent, { meetingId: mockMeeting.id });
		const cameraButton = await screen.findByTestId('cameraButton');
		await waitFor(() => expect(cameraButton).toBeEnabled());

		await user.click(cameraButton);
		await waitFor(() => expect(cameraButton).toBeEnabled());
		expect(room.localParticipant.getTrackPublication(Track.Source.Camera)).toBeUndefined();
		expect(updateMediaOffer).not.toHaveBeenCalled();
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
