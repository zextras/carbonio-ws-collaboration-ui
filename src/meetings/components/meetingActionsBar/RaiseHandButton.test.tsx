/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen } from '@testing-library/react';
import { UserEvent } from '@testing-library/user-event';
import * as ReactRouter from 'react-router-dom';

import RaiseHandButton from './RaiseHandButton';
import * as api from '../../../network/apis/MeetingsApi';
import { getHandRaisedList } from '../../../store/selectors/MeetingMediaSelectors';
import useStore from '../../../store/Store';
import { setMockCallState } from '../../../tests/createLiveKitMock';
import {
	createMockMeeting,
	createMockParticipants,
	createMockRoom,
	createMockUser
} from '../../../tests/createMock';
import { routerContextSetup, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { MemberBe, RoomBe } from '../../../types/network/models/roomBeTypes';
import { UserBe } from '../../../types/network/models/userBeTypes';
import { MeetingParticipant } from '../../../types/store/MeetingTypes';
import { RoomType } from '../../../types/store/RoomTypes';
import { RootStore } from '../../../types/store/StoreTypes';

const user1: UserBe = createMockUser({ id: 'user1Id', name: 'user 1' });
const user2: UserBe = createMockUser({ id: 'user2Id', name: 'user 2' });
const user3: UserBe = createMockUser({
	id: 'user3Id',
	name: 'user 3'
});

const member1: MemberBe = { userId: user1.id, owner: true };
const member2: MemberBe = { userId: user2.id, owner: false };
const member3: MemberBe = { userId: user3.id, owner: true };

const room: RoomBe = createMockRoom({
	name: '',
	description: '',
	type: RoomType.GROUP,
	members: [member1, member2, member3]
});

const user1Participant: MeetingParticipant = createMockParticipants({ userId: user1.id });

const user3Participant: MeetingParticipant = createMockParticipants({ userId: user3.id });

const user2Participant: MeetingParticipant = createMockParticipants({ userId: user2.id });

const meeting: MeetingBe = createMockMeeting({
	roomId: room.id,
	participants: [user1Participant, user2Participant, user3Participant]
});

const storeSetupGroupMeeting = (): { user: UserEvent; store: RootStore } => {
	const store = useStore.getState();
	store.setUserInfo([user1, user2, user3]);
	store.setLoginInfo({ id: user1.id, name: user1.name });
	store.addRooms([room]);
	store.addMeetings([meeting]);
	store.meetingConnection(meeting.id);
	store.setWebsocketStatus(true);
	const spyUseParams = vi.spyOn(ReactRouter, 'useParams');
	spyUseParams.mockReturnValue({ meetingId: meeting.id });
	const { user } = routerContextSetup(<RaiseHandButton />, { meetingId: meeting.id });

	return { user, store };
};

describe('Raise hand button', () => {
	test('User Raise Hand', async () => {
		const spyOnRaiseHand = vi.spyOn(api, 'raiseHand');

		const { user } = storeSetupGroupMeeting();

		expect(getHandRaisedList(useStore.getState())).toStrictEqual([]);

		const handButton = await screen.findByTestId('icon: HandOutline');
		await user.click(handButton);

		expect(spyOnRaiseHand).toHaveBeenCalledWith(meeting.id, true);
	});

	test('User lowers the hand', async () => {
		const spyOnRaiseHand = vi.spyOn(api, 'raiseHand').mockResolvedValue({} as Response);

		const { user } = storeSetupGroupMeeting();
		act(() => {
			setMockCallState(meeting.id, user1.id, { handRaisedAt: new Date().toISOString() });
		});

		await user.click(await screen.findByTestId('icon: Hand'));

		expect(spyOnRaiseHand).toHaveBeenCalledWith(meeting.id, false);
	});

	test('Icon button changes', async () => {
		storeSetupGroupMeeting();

		expect(screen.getByTestId('icon: HandOutline')).toBeInTheDocument();
		expect(getHandRaisedList(useStore.getState())).toStrictEqual([]);

		act(() => {
			setMockCallState(meeting.id, user1.id, { handRaisedAt: new Date().toISOString() });
		});

		expect(getHandRaisedList(useStore.getState())).toStrictEqual([user1.id]);

		expect(screen.getByTestId('icon: Hand')).toBeInTheDocument();
	});

	test('RaiseHand button is disabled when websocket is down', async () => {
		useStore.getState().setWebsocketStatus(false);
		setup(<RaiseHandButton />);
		expect(await screen.findByRole('button')).toBeDisabled();
	});

	test('RaiseHand button is disabled when message broker is down', async () => {
		useStore.getState().setMessageBrokerStatus(false);
		setup(<RaiseHandButton />);
		expect(await screen.findByRole('button')).toBeDisabled();
	});
});
