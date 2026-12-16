/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ConnectionState } from 'livekit-client';

import MeetingMediaSession from '../../network/media/MeetingMediaSession';
import { getMockRoom, setMockCallState } from '../../tests/createLiveKitMock';
import {
	MeetingAccordionType,
	MeetingChatVisibility,
	MeetingViewType,
	STREAM_TYPE,
	VirtualBackgroundType
} from '../../types/store/ActiveMeetingTypes';
import { getMediaSession } from '../selectors/ActiveMeetingSelectors';
import {
	getHandRaisedList,
	getUserHandRank,
	getUserHasHandRaised
} from '../selectors/MeetingMediaSelectors';
import useStore from '../Store';

const meetingId = 'meetingId';

describe('Active Meeting Slice', () => {
	test('Add and remove active meeting', () => {
		useStore.getState().meetingConnection(meetingId);

		// Check store data
		const store = useStore.getState();
		expect(store.activeMeeting).toBeDefined();
		expect(store.activeMeeting?.meetingId).toBe(meetingId);
		expect(store.activeMeeting?.chatVisibility).toBe(MeetingChatVisibility.OPEN);

		useStore.getState().meetingDisconnection(meetingId);
		expect(useStore.getState().activeMeeting).toBeUndefined();
	});

	describe('Media session', () => {
		test('meetingConnection creates the media session and its media state', () => {
			useStore.getState().meetingConnection(meetingId);
			const session = getMediaSession(useStore.getState());
			expect(session).toBeInstanceOf(MeetingMediaSession);
			expect(session?.meetingId).toBe(meetingId);
			expect(useStore.getState().meetingMedia?.meetingId).toBe(meetingId);
			expect(getMockRoom(session).connect).not.toHaveBeenCalled();
		});

		test('meetingDisconnection disposes the media session and clears its media state', () => {
			useStore.getState().meetingConnection(meetingId);
			const room = getMockRoom(getMediaSession(useStore.getState()));
			room.state = ConnectionState.Connected;
			useStore.getState().meetingDisconnection(meetingId);
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(useStore.getState().meetingMedia).toBeUndefined();
		});

		test('setUpdateSubscription forwards the visible tiles to the session of the current meeting', () => {
			useStore.getState().meetingConnection(meetingId);
			const session = getMediaSession(useStore.getState());
			const spy = vi.spyOn(session!, 'setDesiredSubscriptions');
			const tiles = [{ userId: 'userId', type: STREAM_TYPE.VIDEO }];
			useStore.getState().setUpdateSubscription('otherMeetingId', tiles);
			expect(spy).not.toHaveBeenCalled();
			useStore.getState().setUpdateSubscription(meetingId, tiles);
			expect(spy).toHaveBeenCalledWith(tiles);
		});

		test('meetingDisconnection of another meeting keeps the active session', () => {
			useStore.getState().meetingConnection(meetingId);
			const room = getMockRoom(getMediaSession(useStore.getState()));
			useStore.getState().meetingDisconnection('otherMeetingId');
			expect(room.disconnect).not.toHaveBeenCalled();
			expect(useStore.getState().activeMeeting?.meetingId).toBe(meetingId);
			expect(useStore.getState().meetingMedia?.meetingId).toBe(meetingId);
		});

		test('meetingDisconnection without an active meeting is a no-op', () => {
			useStore.getState().meetingDisconnection(meetingId);
			expect(() =>
				useStore.getState().meetingDisconnection(undefined as unknown as string)
			).not.toThrow();
			expect(useStore.getState().activeMeeting).toBeUndefined();
		});

		test('meetingConnection replaces and disposes a previous session', () => {
			useStore.getState().meetingConnection('otherMeetingId');
			const previous = getMediaSession(useStore.getState());
			const disposeSpy = vi.spyOn(previous!, 'dispose');
			useStore.getState().meetingConnection(meetingId);
			expect(disposeSpy).toHaveBeenCalled();
			expect(getMediaSession(useStore.getState())).not.toBe(previous);
			expect(useStore.getState().meetingMedia?.meetingId).toBe(meetingId);
		});
	});

	describe('Local streams', () => {
		test('Set local audio stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setLocalStreams(STREAM_TYPE.AUDIO, streamMedia);
			expect(useStore.getState().activeMeeting?.localStreams.audio).toBe(streamMedia);
		});

		test('Set local video stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setLocalStreams(STREAM_TYPE.VIDEO, streamMedia);
			expect(useStore.getState().activeMeeting?.localStreams.video).toBe(streamMedia);
		});

		test('Set local screen stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setLocalStreams(STREAM_TYPE.SCREEN, streamMedia);
			expect(useStore.getState().activeMeeting?.localStreams.screen).toBe(streamMedia);
		});

		test('Remove local audio stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setLocalStreams(STREAM_TYPE.AUDIO, streamMedia);
			expect(useStore.getState().activeMeeting?.localStreams.audio).toBe(streamMedia);
			useStore.getState().removeLocalStreams(STREAM_TYPE.AUDIO);
			expect(useStore.getState().activeMeeting?.localStreams.audio).toBeUndefined();
		});

		test('Set audio device', () => {
			const deviceId = 'deviceId';
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setSelectedDeviceId(STREAM_TYPE.AUDIO, deviceId);
			expect(useStore.getState().activeMeeting?.localStreams.selectedAudioDeviceId).toBe(deviceId);
		});

		test('Set video device', () => {
			const deviceId = 'deviceId';
			useStore.getState().meetingConnection(meetingId);
			useStore.getState().setSelectedDeviceId(STREAM_TYPE.VIDEO, deviceId);
			expect(useStore.getState().activeMeeting?.localStreams.selectedVideoDeviceId).toBe(deviceId);
		});
	});

	beforeEach(() => {
		useStore.getState().meetingConnection(meetingId);
	});
	describe('Sidebar accordions status', () => {
		test('Default sidebar accordions status', () => {
			expect(useStore.getState().activeMeeting?.sidebarStatus).toStrictEqual({
				[MeetingAccordionType.GENERAL]: true,
				[MeetingAccordionType.PARTICIPANTS]: false,
				[MeetingAccordionType.WAITING_LIST]: true,
				[MeetingAccordionType.VISUAL_EFFECTS]: false,
				[MeetingAccordionType.RECORDING]: false,
				[MeetingAccordionType.RAISE_HAND]: true
			});
		});

		test('Set sidebar accordions status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.GENERAL, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.GENERAL]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.GENERAL, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.GENERAL]
			).toBeTruthy();
		});

		test('Set participant accordion status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.PARTICIPANTS, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.PARTICIPANTS]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.PARTICIPANTS, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.PARTICIPANTS]
			).toBeTruthy();
		});

		test('Set waiting list accordion status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.WAITING_LIST, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.WAITING_LIST]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.WAITING_LIST, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.WAITING_LIST]
			).toBeTruthy();
		});

		test('Set recording accordion status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.RECORDING, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.RECORDING]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.RECORDING, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.RECORDING]
			).toBeTruthy();
		});

		test('Set visual effects accordion status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.VISUAL_EFFECTS, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.VISUAL_EFFECTS]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.VISUAL_EFFECTS, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.VISUAL_EFFECTS]
			).toBeTruthy();
		});

		test('Set raise hand accordion status', () => {
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.RAISE_HAND, false);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.RAISE_HAND]
			).toBeFalsy();
			useStore.getState().setMeetingSidebarStatus(MeetingAccordionType.RAISE_HAND, true);
			expect(
				useStore.getState().activeMeeting?.sidebarStatus[MeetingAccordionType.RAISE_HAND]
			).toBeTruthy();
		});
	});

	describe('Chat visibility', () => {
		test('Default chat visibility', () => {
			expect(useStore.getState().activeMeeting?.chatVisibility).toBe(MeetingChatVisibility.OPEN);
		});

		test('Set chat visibility to OPEN', () => {
			useStore.getState().setMeetingChatVisibility(MeetingChatVisibility.OPEN);
			expect(useStore.getState().activeMeeting?.chatVisibility).toBe(MeetingChatVisibility.OPEN);
		});

		test('Set chat visibility to CLOSED', () => {
			useStore.getState().setMeetingChatVisibility(MeetingChatVisibility.CLOSED);
			expect(useStore.getState().activeMeeting?.chatVisibility).toBe(MeetingChatVisibility.CLOSED);
		});

		test('Set chat visibility to EXPANDED', () => {
			useStore.getState().setMeetingChatVisibility(MeetingChatVisibility.EXPANDED);
			expect(useStore.getState().activeMeeting?.chatVisibility).toBe(
				MeetingChatVisibility.EXPANDED
			);
		});
	});

	describe('Meeting view', () => {
		test('Set GRID view', () => {
			useStore.getState().setMeetingViewSelected(MeetingViewType.GRID);
			expect(useStore.getState().activeMeeting?.meetingViewSelected).toBe(MeetingViewType.GRID);
		});

		test('Set CINEMA view', () => {
			useStore.getState().setMeetingViewSelected(MeetingViewType.CINEMA);
			expect(useStore.getState().activeMeeting?.meetingViewSelected).toBe(MeetingViewType.CINEMA);
		});
	});

	describe('Carousel visibility', () => {
		test('Default carousel visibility', () => {
			expect(useStore.getState().activeMeeting?.isCarouselVisible).toBe(true);
		});

		test('Set carousel visibility to false', () => {
			useStore.getState().setIsCarouseVisible(false);
			expect(useStore.getState().activeMeeting?.isCarouselVisible).toBe(false);
		});

		test('Set carousel visibility to true', () => {
			useStore.getState().setIsCarouseVisible(true);
			expect(useStore.getState().activeMeeting?.isCarouselVisible).toBe(true);
		});
	});

	describe('Virtual background', () => {
		test('Default virtual background', () => {
			expect(useStore.getState().activeMeeting?.virtualBackground).toStrictEqual({
				backgroundImage: VirtualBackgroundType.NONE
			});
		});

		test('Set background stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().setBackgroundStream(streamMedia);
			expect(useStore.getState().activeMeeting?.virtualBackground.updatedStream).toBe(streamMedia);
		});

		test('Remove background stream', () => {
			const streamMedia = new MediaStream();
			useStore.getState().setBackgroundStream(streamMedia);
			expect(useStore.getState().activeMeeting?.virtualBackground.updatedStream).toBe(streamMedia);

			useStore.getState().removeBackgroundStream();
			expect(useStore.getState().activeMeeting?.virtualBackground.updatedStream).toBeUndefined();
		});

		test('Set virtual background', () => {
			useStore.getState().setBackgroundImage(VirtualBackgroundType.COWORKING);
			expect(useStore.getState().activeMeeting?.virtualBackground.backgroundImage).toBe(
				VirtualBackgroundType.COWORKING
			);

			useStore.getState().setBackgroundImage(VirtualBackgroundType.BLUR);
			expect(useStore.getState().activeMeeting?.virtualBackground.backgroundImage).toBe(
				VirtualBackgroundType.BLUR
			);
		});
	});

	describe('Users with raised hands', () => {
		test('Default raised hands', () => {
			useStore.getState().initMeetingMedia(meetingId);
			expect(getHandRaisedList(useStore.getState())).toStrictEqual([]);
		});

		test('Raised hands follow handRaisedAt', () => {
			setMockCallState(meetingId, 'userId2', { handRaisedAt: '2026-01-01T00:00:02.000Z' });
			setMockCallState(meetingId, 'userId1', { handRaisedAt: '2026-01-01T00:00:01.000Z' });
			expect(getHandRaisedList(useStore.getState())).toStrictEqual(['userId1', 'userId2']);
			expect(getUserHandRank(useStore.getState(), 'userId1')).toBe(1);
			expect(getUserHandRank(useStore.getState(), 'userId2')).toBe(2);
		});

		test('Remove raised hand', () => {
			const userId = 'userId';
			setMockCallState(meetingId, userId, { handRaisedAt: '2026-01-01T00:00:01.000Z' });
			expect(getHandRaisedList(useStore.getState())).toStrictEqual([userId]);
			expect(getUserHasHandRaised(useStore.getState(), userId)).toBe(true);

			setMockCallState(meetingId, userId, { handRaisedAt: undefined });
			expect(getHandRaisedList(useStore.getState())).toStrictEqual([]);
			expect(getUserHasHandRaised(useStore.getState(), userId)).toBe(false);
			expect(getUserHandRank(useStore.getState(), userId)).toBe(0);
		});
	});
});
