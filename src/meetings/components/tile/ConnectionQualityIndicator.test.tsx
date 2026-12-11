/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act } from '@testing-library/react';
import { ConnectionQuality } from 'livekit-client';

import ConnectionQualityIndicator from './ConnectionQualityIndicator';
import useStore from '../../../store/Store';
import { createMockMeeting } from '../../../tests/createMock';
import { screen, setup } from '../../../tests/test-utils';
import { MeetingBe } from '../../../types/network/models/meetingBeTypes';
import { MediaConnectionState } from '../../../types/store/MeetingMediaTypes';

const mockMeeting: MeetingBe = createMockMeeting();
const USER_ID = 'other-user';
const ME_ID = 'me-user';
const WIFI_OFF_ICON = 'icon: WifiOff';
const INDICATOR = 'connection_quality_indicator';
const LEVEL_ATTRIBUTE = 'data-level';

const setQuality = (userId: string, quality: ConnectionQuality): void =>
	useStore.getState().setMediaConnectionQuality(mockMeeting.id, userId, quality);

beforeEach(() => {
	const store = useStore.getState();
	store.setLoginInfo({ id: ME_ID });
	store.addMeetings([mockMeeting]);
	store.meetingConnection(mockMeeting.id);
	store.setMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTED);
});

describe('ConnectionQualityIndicator', () => {
	it('renders nothing when there is no quality for the participant', () => {
		const { container } = setup(
			<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={USER_ID} />
		);
		expect(container).toBeEmptyDOMElement();
	});

	it('renders nothing while the media connection is being established', () => {
		useStore.getState().setMediaConnectionState(mockMeeting.id, MediaConnectionState.CONNECTING);
		setQuality(ME_ID, ConnectionQuality.Excellent);
		const { container } = setup(
			<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={ME_ID} />
		);
		expect(container).toBeEmptyDOMElement();
	});

	it.each([ConnectionQuality.Excellent, ConnectionQuality.Good, ConnectionQuality.Unknown])(
		'renders nothing for a remote participant with a %s connection',
		(quality) => {
			setQuality(USER_ID, quality);
			const { container } = setup(
				<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={USER_ID} />
			);
			expect(container).toBeEmptyDOMElement();
		}
	);

	it('shows the remote badge with its tooltip when the participant connection is unstable', async () => {
		setQuality(USER_ID, ConnectionQuality.Poor);
		const { user } = setup(
			<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={USER_ID} />
		);
		expect(screen.getByTestId(INDICATOR)).toHaveAttribute(LEVEL_ATTRIBUTE, 'poor');
		await user.hover(screen.getByTestId('connection_quality_poor'));
		expect(await screen.findByText(/connection is unstable/)).toBeInTheDocument();
	});

	it('shows the WifiOff icon when a remote participant connection is lost', () => {
		setQuality(USER_ID, ConnectionQuality.Lost);
		setup(<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={USER_ID} />);
		expect(screen.getByTestId(WIFI_OFF_ICON)).toBeInTheDocument();
	});

	it.each([
		[ConnectionQuality.Excellent, 'good', 'Your connection is stable'],
		[ConnectionQuality.Good, 'fair', 'Your connection is a bit unstable'],
		[ConnectionQuality.Poor, 'poor', 'Your connection is unstable']
	])('shows the own indicator for LiveKit %s with its tooltip', async (quality, level, label) => {
		setQuality(ME_ID, quality);
		const { user } = setup(
			<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={ME_ID} />
		);
		expect(screen.getByTestId(INDICATOR)).toHaveAttribute(LEVEL_ATTRIBUTE, level);
		await user.hover(screen.getByTestId(`connection_quality_${level}`));
		expect(await screen.findByText(label)).toBeInTheDocument();
	});

	it('shows the own lost state', async () => {
		setQuality(ME_ID, ConnectionQuality.Lost);
		const { user } = setup(
			<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={ME_ID} />
		);
		await user.hover(screen.getByTestId(WIFI_OFF_ICON));
		expect(await screen.findByText('Connection lost')).toBeInTheDocument();
	});

	it('shows the own lost state while LiveKit reconnects and hides remote badges', () => {
		setQuality(ME_ID, ConnectionQuality.Excellent);
		setQuality(USER_ID, ConnectionQuality.Poor);
		useStore.getState().setMediaConnectionState(mockMeeting.id, MediaConnectionState.RECONNECTING);
		setup(
			<>
				<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={ME_ID} />
				<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={USER_ID} />
			</>
		);
		const indicators = screen.getAllByTestId(INDICATOR);
		expect(indicators).toHaveLength(1);
		expect(indicators[0]).toHaveAttribute(LEVEL_ATTRIBUTE, 'lost');
		expect(indicators[0]).toHaveAttribute('data-user-id', ME_ID);
	});

	it('follows LiveKit quality changes', () => {
		setQuality(ME_ID, ConnectionQuality.Excellent);
		setup(<ConnectionQualityIndicator meetingId={mockMeeting.id} userId={ME_ID} />);
		expect(screen.getByTestId('connection_quality_good')).toBeInTheDocument();
		act(() => setQuality(ME_ID, ConnectionQuality.Poor));
		expect(screen.getByTestId('connection_quality_poor')).toBeInTheDocument();
	});
});
