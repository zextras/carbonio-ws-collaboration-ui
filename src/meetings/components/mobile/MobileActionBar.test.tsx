/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen, waitFor } from '@testing-library/react';
import { Track } from 'livekit-client';

import MobileActionBar from './MobileActionBar';
import * as api from '../../../network/apis/MeetingsApi';
import * as TurnCredentials from '../../../network/media/TurnCredentials';
import useStore from '../../../store/Store';
import { getMockRoom, MockLiveKitRoom, setMockCallState } from '../../../tests/createLiveKitMock';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { routerContextSetup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../types/network/models/roomBeTypes';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../../types/store/MeetingMediaTypes';
import { RoomType } from '../../../types/store/RoomTypes';
import { MobileMeetingView } from '../../views/mobile/MeetingSkeletonMobile';

const mockMeeting: MeetingBe = createMockMeeting();
const mockRoom: RoomBe = createMockRoom({
	id: mockMeeting.roomId,
	type: RoomType.GROUP,
	members: [{ userId: 'userId', owner: true }]
});

const connectMediaSession = async (): Promise<MockLiveKitRoom> => {
	vi.spyOn(api, 'getMediaConnection').mockResolvedValue({
		path: '/services/videoserver',
		token: 'media-token'
	});
	vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
	const mediaSession = useStore.getState().activeMeeting?.mediaSession;
	mediaSession?.connect();
	const room = getMockRoom(mediaSession);
	await waitFor(() =>
		expect(useStore.getState().meetingMedia?.connectionState).toBe(MediaConnectionState.CONNECTED)
	);
	return room;
};

describe('MobileActionBar test', () => {
	test('Set participants view', async () => {
		const setView = vi.fn();
		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={setView}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const participantsButton = screen.getByTestId('icon: People');
		expect(participantsButton).toBeInTheDocument();

		await user.click(participantsButton);
		expect(setView).toHaveBeenCalledWith(MobileMeetingView.PARTICIPANTS);
	});

	test('Set conversation view', async () => {
		const setView = vi.fn();
		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={setView}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const conversationButton = screen.getByTestId('icon: MessageCircle');
		expect(conversationButton).toBeInTheDocument();

		await user.click(conversationButton);
		expect(setView).toHaveBeenCalledWith(MobileMeetingView.CHAT);
	});

	test('Leave meeting button', async () => {
		const spyOnLeaveMeeting = vi.spyOn(api, 'leaveMeeting');
		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={vi.fn()}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const leaveButton = screen.getByTestId('icon: LogOutOutline');
		expect(leaveButton).toBeInTheDocument();

		await user.click(leaveButton);
		expect(spyOnLeaveMeeting).toHaveBeenCalled();
	});

	test('Toggle audio stream', async () => {
		const store = useStore.getState();
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addRooms([mockRoom]);
		store.addMeetings([mockMeeting]);
		store.addParticipant(mockMeeting.id, {
			userId: 'userId',
			joinedAt: ''
		});
		store.meetingConnection(mockMeeting.id);
		setMockCallState(mockMeeting.id, 'userId', { audio: false });
		const { mediaSession } = useStore.getState().activeMeeting!;
		const unmuteMicrophone = vi.spyOn(mediaSession, 'unmuteMicrophone').mockResolvedValue();
		const muteMicrophone = vi.spyOn(mediaSession, 'muteMicrophone').mockImplementation(() => {});

		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={vi.fn()}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const audioButtonOff = screen.getByTestId('icon: MicOff');
		expect(audioButtonOff).toBeInTheDocument();

		await user.click(audioButtonOff);
		expect(unmuteMicrophone).toHaveBeenCalled();
		act(() => {
			setMockCallState(mockMeeting.id, 'userId', { audio: true });
		});
		const audioButtonOn = screen.getByTestId('icon: Mic');
		expect(audioButtonOn).toBeInTheDocument();

		await user.click(audioButtonOn);
		expect(muteMicrophone).toHaveBeenCalled();
	});

	test('Toggle audio stream: the button is re-enabled when unmuteMicrophone is rejected', async () => {
		const store = useStore.getState();
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addRooms([mockRoom]);
		store.addMeetings([mockMeeting]);
		store.meetingConnection(mockMeeting.id);
		setMockCallState(mockMeeting.id, 'userId', { audio: false });
		const unmuteMicrophone = vi
			.spyOn(useStore.getState().activeMeeting!.mediaSession, 'unmuteMicrophone')
			.mockRejectedValue(new Error('Controlled error'));

		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={vi.fn()}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const audioButtonOff = screen.getByTestId('icon: MicOff');
		await user.click(audioButtonOff);

		expect(unmuteMicrophone).toHaveBeenCalled();
		await waitFor(() => expect(audioButtonOff.closest('button')).toBeEnabled());
	});

	test('Toggle video stream: publishes the front camera and re-enables the button', async () => {
		const store = useStore.getState();
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addRooms([mockRoom]);
		store.addMeetings([mockMeeting]);
		store.meetingConnection(mockMeeting.id);
		const room = await connectMediaSession();

		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={vi.fn()}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const videoButtonOff = screen.getByTestId('icon: VideoOff');
		await user.click(videoButtonOff);
		const videoButtonOn = await screen.findByTestId('icon: Video');
		await waitFor(() => expect(videoButtonOn.closest('button')).toBeEnabled());

		expect(room.localParticipant.setCameraEnabled).toHaveBeenCalledExactlyOnceWith(true, {
			facingMode: 'user'
		});
		const camera = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
		expect(camera).toBeDefined();
		expect(useStore.getState().meetingMedia?.tracks[`userId-${STREAM_TYPE.VIDEO}`]?.track).toBe(
			camera
		);
	});

	test('Toggle video stream: stops the video when video is already on', async () => {
		const store = useStore.getState();
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addRooms([mockRoom]);
		store.addMeetings([mockMeeting]);
		store.addParticipant(mockMeeting.id, {
			userId: 'userId',
			joinedAt: ''
		});
		store.meetingConnection(mockMeeting.id);
		setMockCallState(mockMeeting.id, 'userId', { video: true });

		const mediaSession = useStore.getState().activeMeeting?.mediaSession;
		const stopVideoSpy = vi.spyOn(mediaSession!, 'stopVideo').mockResolvedValue();

		const { user } = routerContextSetup(
			<MobileActionBar
				meetingId={mockMeeting.id}
				view={MobileMeetingView.TILES}
				setView={vi.fn()}
			/>,
			{ meetingId: mockMeeting.id }
		);
		const videoButtonOn = screen.getByTestId('icon: Video');
		await user.click(videoButtonOn);
		expect(stopVideoSpy).toHaveBeenCalled();
	});
});
