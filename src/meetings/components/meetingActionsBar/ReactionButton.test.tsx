/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React, { useState } from 'react';

import { act, screen } from '@testing-library/react';

import ReactionButton from './ReactionButton';
import { wsClient } from '../../../network/websocket/WebSocketClient';
import useStore from '../../../store/Store';
import { createMockMeeting, createMockRoom, createMockUser } from '../../../tests/createMock';
import { routerContextSetup } from '../../../tests/test-utils';

const SMILE_ICON = 'icon: SmileOutline';
const OVERLAY_TEST_ID = 'reactions-overlay';
const user1 = createMockUser({ id: 'user1Id', name: 'user 1' });
const room = createMockRoom({ members: [{ userId: user1.id, owner: true }] });
const meeting = createMockMeeting({ roomId: room.id });

const Harness = (): React.JSX.Element => {
	const [isOpen, setIsOpen] = useState(false);
	return <ReactionButton isReactionsOpen={isOpen} setIsReactionsOpen={setIsOpen} />;
};

const setupButton = (): ReturnType<typeof routerContextSetup> => {
	const store = useStore.getState();
	store.setUserInfo([user1]);
	store.setLoginInfo({ id: user1.id, name: user1.name });
	store.addRooms([room]);
	store.addMeetings([meeting]);
	store.setWebsocketStatus(true);
	return routerContextSetup(<Harness />, { meetingId: meeting.id });
};

describe('Reaction button', () => {
	test('hovering the button opens the overlay and leaving closes it after the grace delay', async () => {
		const { user } = setupButton();
		expect(screen.queryByTestId(OVERLAY_TEST_ID)).not.toBeInTheDocument();

		await user.hover(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();
		expect(screen.getAllByTestId(/^reaction-/)).toHaveLength(6);

		await user.unhover(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();
		act(() => {
			vi.advanceTimersByTime(300);
		});
		expect(screen.queryByTestId(OVERLAY_TEST_ID)).not.toBeInTheDocument();
	});

	test('moving from the button to the overlay within the delay keeps it open', async () => {
		const { user } = setupButton();
		await user.hover(screen.getByTestId(SMILE_ICON));
		await user.unhover(screen.getByTestId(SMILE_ICON));
		act(() => {
			vi.advanceTimersByTime(100);
		});
		await user.hover(screen.getByTestId('reaction-HEART'));
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();
	});

	test('clicking the smiley button does not toggle the overlay', async () => {
		const { user } = setupButton();
		await user.click(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();
		await user.click(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();
	});

	test('clicking an emoji sends the reaction and closes the overlay', async () => {
		const sendSpy = vi.spyOn(wsClient, 'send').mockImplementation(() => undefined);
		const { user } = setupButton();

		await user.hover(screen.getByTestId(SMILE_ICON));
		await user.click(screen.getByTestId('reaction-HEART'));

		expect(sendSpy).toHaveBeenCalledWith({
			type: 'MeetingReaction',
			meetingId: meeting.id,
			reaction: 'HEART'
		});
		expect(screen.queryByTestId(OVERLAY_TEST_ID)).not.toBeInTheDocument();
	});

	test('Escape closes the overlay', async () => {
		const { user } = setupButton();

		await user.hover(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();

		await user.keyboard('{Escape}');
		expect(screen.queryByTestId(OVERLAY_TEST_ID)).not.toBeInTheDocument();
	});

	test('the overlay closes when the websocket drops', async () => {
		const { user } = setupButton();
		await user.hover(screen.getByTestId(SMILE_ICON));
		expect(screen.getByTestId(OVERLAY_TEST_ID)).toBeInTheDocument();

		act(() => useStore.getState().setWebsocketStatus(false));
		expect(screen.queryByTestId(OVERLAY_TEST_ID)).not.toBeInTheDocument();
	});

	test('the button is disabled when the websocket is down', async () => {
		useStore.getState().setWebsocketStatus(false);
		routerContextSetup(<Harness />, { meetingId: meeting.id });
		expect(await screen.findByRole('button')).toBeDisabled();
	});
});
