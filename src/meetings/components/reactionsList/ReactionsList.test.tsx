/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, screen } from '@testing-library/react';

import ReactionsList from './ReactionsList';
import { EventName, sendCustomEvent } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import { createMockUser } from '../../../tests/createMock';
import { routerContextSetup } from '../../../tests/test-utils';
import { WsEventType } from '../../../types/network/websocket/wsEvents';

const user1 = createMockUser({ id: 'user1Id', name: 'user 1' });
const user2 = createMockUser({ id: 'user2Id', name: 'user 2' });
const meetingId = 'meetingId';
const ENTRY_TEST_ID = 'reaction-entry';

const react = (reaction: string, userId = user1.id, id = meetingId): void => {
	act(() => {
		sendCustomEvent({
			name: EventName.MEETING_PARTICIPANT_REACTED,
			data: { type: WsEventType.MEETING_PARTICIPANT_REACTED, meetingId: id, userId, reaction }
		});
	});
};

beforeEach(() => {
	useStore.getState().setUserInfo([user1, user2]);
	useStore.getState().setLoginInfo({ id: user1.id, name: user1.name });
	routerContextSetup(<ReactionsList />, { meetingId });
});

describe('Reactions list', () => {
	test('shows "<name>: <emoji>" for this meeting, including my own reaction', () => {
		react('THUMBS_UP', user2.id);
		react('HEART', user1.id);

		expect(screen.getByText('user 2: \u{1F44D}')).toBeVisible();
		expect(screen.getByText('user 1: \u2764\uFE0F')).toBeVisible();
	});

	test('falls back to the anonymous label when the user name is not known yet', () => {
		react('THUMBS_UP', 'unknownUserId');
		expect(screen.getByText('Anonymous user: \u{1F44D}')).toBeVisible();
	});

	test('keeps newest at the bottom', () => {
		react('CLAP');
		react('LAUGH');
		const entries = screen.getAllByTestId(ENTRY_TEST_ID);
		expect(entries[0]).toHaveTextContent('\u{1F44F}');
		expect(entries[1]).toHaveTextContent('\u{1F602}');
	});

	test('ignores other meetings and unknown reaction keys', () => {
		react('THUMBS_UP', user1.id, 'otherMeeting');
		react('NOT_A_REACTION');
		react('toString');
		expect(screen.queryAllByTestId(ENTRY_TEST_ID)).toHaveLength(0);
	});

	test('shows at most 5 entries and drops the oldest', () => {
		react('THUMBS_UP');
		react('HEART');
		react('CLAP');
		react('LAUGH');
		react('SURPRISE');
		react('CELEBRATE');

		const entries = screen.getAllByTestId(ENTRY_TEST_ID);
		expect(entries).toHaveLength(5);
		expect(entries[0]).toHaveTextContent('\u2764\uFE0F');
		expect(entries[4]).toHaveTextContent('\u{1F389}');
	});

	test('each entry expires after 5 seconds', () => {
		react('THUMBS_UP');
		act(() => {
			vi.advanceTimersByTime(3000);
		});
		react('HEART');
		expect(screen.getAllByTestId(ENTRY_TEST_ID)).toHaveLength(2);

		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(screen.getAllByTestId(ENTRY_TEST_ID)).toHaveLength(1);
		expect(screen.getByTestId(ENTRY_TEST_ID)).toHaveTextContent('\u2764\uFE0F');

		act(() => {
			vi.advanceTimersByTime(3000);
		});
		expect(screen.queryAllByTestId(ENTRY_TEST_ID)).toHaveLength(0);
	});

	test('an entry fades out before it is removed', () => {
		react('THUMBS_UP');
		const entry = screen.getByTestId(ENTRY_TEST_ID);
		expect(entry).toHaveStyle('opacity: 1');

		act(() => {
			vi.advanceTimersByTime(4500);
		});
		expect(screen.getByTestId(ENTRY_TEST_ID)).toHaveStyle('opacity: 1');

		act(() => {
			vi.advanceTimersByTime(200);
		});
		expect(screen.getByTestId(ENTRY_TEST_ID)).toHaveStyle('opacity: 0');

		act(() => {
			vi.advanceTimersByTime(300);
		});
		expect(screen.queryAllByTestId(ENTRY_TEST_ID)).toHaveLength(0);
	});
});
