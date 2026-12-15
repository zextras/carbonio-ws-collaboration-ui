/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen, waitFor } from '@testing-library/react';

import MobileActionBar from './MobileActionBar';
import * as api from '../../../network/apis/MeetingsApi';
import { getRegisteredTrack } from '../../../store/LiveObjectRegistry';
import { getMediaSession } from '../../../store/selectors/ActiveMeetingSelectors';
import useStore from '../../../store/Store';
import {
	createMockMediaStream,
	createMockMediaStreamTrack,
	setMockCallState
} from '../../../tests/createLiveKitMock';
import { createMockMeeting, createMockRoom } from '../../../tests/createMock';
import { routerContextSetup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../types/network/models/roomBeTypes';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { RoomType } from '../../../types/store/RoomTypes';
import * as UserMediaManager from '../../../utils/UserMediaManager';
import { MobileMeetingView } from '../../views/mobile/MeetingSkeletonMobile';

const mockMeeting: MeetingBe = createMockMeeting();
const mockRoom: RoomBe = createMockRoom({
	id: mockMeeting.roomId,
	type: RoomType.GROUP,
	members: [{ userId: 'userId', owner: true }]
});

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
		const mediaSession = getMediaSession(useStore.getState())!;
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
			.spyOn(getMediaSession(useStore.getState())!, 'unmuteMicrophone')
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
		const frontCamera = createMockMediaStream([createMockMediaStreamTrack('video')]);
		const spyOnGetFrontCameraStream = vi
			.spyOn(UserMediaManager, 'getFrontCameraStream')
			.mockResolvedValue(frontCamera);

		const store = useStore.getState();
		store.setLoginInfo({ id: 'userId', name: 'User' });
		store.addRooms([mockRoom]);
		store.addMeetings([mockMeeting]);
		store.meetingConnection(mockMeeting.id);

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
		await waitFor(() => expect(videoButtonOff.closest('button')).toBeEnabled());

		expect(spyOnGetFrontCameraStream).toHaveBeenCalled();
		expect(
			getRegisteredTrack(mockMeeting.id, `userId-${STREAM_TYPE.VIDEO}`)?.mediaStreamTrack
		).toBe(frontCamera.getVideoTracks()[0]);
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

		const mediaSession = getMediaSession(useStore.getState());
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
