/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React from 'react';

import { act, screen } from '@testing-library/react';

import RaiseHandAccordion from './RaiseHandAccordion';
import { EventName, sendCustomEvent } from '../../../../hooks/useEventListener';
import useStore from '../../../../store/Store';
import { setMockCallState } from '../../../../tests/createLiveKitMock';
import {
	createMockMeeting,
	createMockMember,
	createMockRoom,
	createMockUser
} from '../../../../tests/createMock';
import { setup } from '../../../../tests/test-utils';
import { MeetingBe, MeetingType } from '../../../../types/network/models/meetingBeTypes';
import { RoomBe } from '../../../../types/network/models/roomBeTypes';
import { MeetingAccordionType } from '../../../../types/store/ActiveMeetingTypes';
import { RoomType } from '../../../../types/store/RoomTypes';

const user1 = createMockUser({ id: 'user1', name: 'user1' });
const user2 = createMockUser({ id: 'user2', name: 'user2' });

const raisedAt = (seconds: number): string =>
	new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();

const room: RoomBe = createMockRoom({
	type: RoomType.TEMPORARY,
	members: [
		createMockMember({ userId: user1.id, owner: true }),
		createMockMember({ userId: user2.id, owner: false })
	]
});

const meeting: MeetingBe = createMockMeeting({
	roomId: room.id,
	meetingType: MeetingType.SCHEDULED
});

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: user1.id, name: 'user1' });
	store.setUserInfo([user1, user2]);
	store.addRooms([room]);
	store.addMeetings([meeting]);
	store.meetingConnection(meeting.id);
	store.setMeetingSidebarStatus(MeetingAccordionType.RAISE_HAND, true); // default open
});

describe('RaiseHandAccordion', () => {
	test('is visible if users raised their hands', () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
		});
		expect(screen.getByText(/1 raised hands/i)).toBeInTheDocument();
	});

	test("isn't visible if no users raised hand", () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		expect(screen.queryByText(/raised hands/i)).not.toBeInTheDocument();
	});

	test('toggles open and closed state', async () => {
		const { user } = setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
		});
		const iconUp = 'icon: ChevronUp';
		const iconDown = 'icon: ChevronDown';

		expect(screen.getByTestId(iconUp)).toBeVisible();
		await user.click(screen.getByTestId(iconUp));
		expect(screen.getByTestId(iconDown)).toBeVisible();
		await user.click(screen.getByTestId(iconDown));
		expect(screen.getByTestId(iconUp)).toBeVisible();
	});

	test('are rendered in the list', () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
		});
		expect(screen.getByTestId('icon: Hand')).toBeInTheDocument();
	});

	test('the order of the list follows handRaisedAt', () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(20) });
			setMockCallState(meeting.id, user1.id, { handRaisedAt: raisedAt(10) });
		});
		expect(screen.getByText(/2 raised hands/i)).toBeInTheDocument();
		const names = screen.getAllByText(/^user[12]$/).map((element) => element.textContent);
		expect(names).toStrictEqual(['user1', 'user2']);
	});
});

describe('Snackbar notifications', () => {
	test('shows snackbar when another user raises hand', () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId: user2.id, raised: true }
			});
		});
		expect(screen.getByText(/Someone raised his hand/i)).toBeInTheDocument();
	});

	test('shows snackbar when moderator lowers your hand', () => {
		const store = useStore.getState();
		act(() => {
			store.setLoginInfo({ id: user2.id, name: 'user2' });
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
		});
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: undefined });
			sendCustomEvent({
				name: EventName.MEMBER_HAND_LOWERED,
				data: { moderatorId: user1.id }
			});
		});
		expect(screen.getByText(/A moderator lowered your hand/i)).toBeInTheDocument();
	});

	test("doesn't show the moderator snackbar when you lower your own hand", () => {
		const store = useStore.getState();
		act(() => {
			store.setLoginInfo({ id: user2.id, name: 'user2' });
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
		});
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: undefined });
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId: user2.id, raised: false }
			});
		});
		expect(screen.queryByText(/A moderator lowered your hand/i)).not.toBeInTheDocument();
	});

	test("doesn't show the moderator snackbar when someone else's hand is lowered", () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
			setMockCallState(meeting.id, user2.id, { handRaisedAt: undefined });
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId: user2.id, raised: false }
			});
		});
		expect(screen.queryByText(/A moderator lowered your hand/i)).not.toBeInTheDocument();
	});

	test('closes snackbar when hand is lowered', () => {
		setup(<RaiseHandAccordion meetingId={meeting.id} />);
		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: raisedAt(1) });
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId: user2.id, raised: true }
			});
		});

		expect(screen.getByText(/Someone raised his hand/i)).toBeInTheDocument();

		act(() => {
			setMockCallState(meeting.id, user2.id, { handRaisedAt: undefined });
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId: user2.id, raised: false }
			});
		});
		expect(screen.queryByText(/Someone raised his hand/i)).not.toBeInTheDocument();
	});
});
