/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { screen, waitFor } from '@testing-library/react';

import MeetingExternalAccessPage from './MeetingExternalAccessPage';
import { SUPPORTED_API_VERSIONS } from '../../../../constants/appConstants';
import * as infoApi from '../../../../network/apis/InfoApi';
import * as api from '../../../../network/apis/MeetingsApi';
import { chatClient } from '../../../../network/chatClient/ChatClient';
import { wsClient } from '../../../../network/websocket/WebSocketClient';
import useStore from '../../../../store/Store';
import { setup } from '../../../../tests/test-utils';

const MEETING_NAME = 'Test Meeting';

describe('MeetingExternalAccessPage tests', () => {
	test('Meeting name is displayed correctly', async () => {
		vi.spyOn(api, 'getScheduledMeetingName').mockResolvedValue({
			name: MEETING_NAME
		});
		setup(<MeetingExternalAccessPage />);

		expect(
			await screen.findByText(`Welcome to "${MEETING_NAME}" virtual room`)
		).toBeInTheDocument();
	});

	test('Create new guest', async () => {
		const spyCreateGuest = vi.spyOn(api, 'createGuestAccount');

		const { user } = setup(<MeetingExternalAccessPage />);
		const nameInput = await screen.findByPlaceholderText('Enter your name');
		await user.type(nameInput, 'Guest User');
		const readyButton = await screen.findByText('Ready to participate');
		await user.click(readyButton);
		expect(spyCreateGuest).toHaveBeenCalled();
	});

	test('The guest flow arms the version negotiation before its first REST call', async () => {
		vi.spyOn(api, 'getScheduledMeetingName').mockResolvedValue({
			name: MEETING_NAME
		});
		setup(<MeetingExternalAccessPage />);
		await screen.findByText(`Welcome to "${MEETING_NAME}" virtual room`);

		const { supportedVersions, apiVersion } = useStore.getState().session;
		expect(supportedVersions).toEqual(SUPPORTED_API_VERSIONS);
		// Optimistic default (the highest supported): the guest REST calls now
		// send the version header, and the 422-dance corrects it against an
		// older backend before chatClient.connect ever branches
		expect(apiVersion).toBe('2.0.0');

		// The zustand store survives across tests: leave the version un-negotiated
		useStore.setState({
			session: {
				...useStore.getState().session,
				apiVersion: undefined,
				supportedVersions: undefined
			}
		});
	});

	test('Redirect to login page', async () => {
		window.location.pathname = 'https://localhost/carbonio/meetings/meeting-id';
		const { user } = setup(<MeetingExternalAccessPage />);
		const loginButton = await screen.findByText('Go to your login page');
		await user.click(loginButton);
		expect(window.location.replace).toHaveBeenCalled();
	});

	describe('Guest simulcast tiers', () => {
		const tiers = [
			{ name: 'low', height: 180, maxBitrate: 150000, maxFramerate: 15 },
			{ name: 'mid', height: 360, maxBitrate: 500000, maxFramerate: 30 },
			{ name: 'high', height: 720, maxBitrate: 1500000, maxFramerate: 30 }
		];

		const joinAsGuest = async (apiVersion: string): Promise<void> => {
			vi.spyOn(api, 'getScheduledMeetingName').mockResolvedValue({ name: MEETING_NAME });
			vi.spyOn(api, 'createGuestAccount').mockResolvedValue({
				id: 'guest-id',
				zmToken: 'zm',
				zxToken: 'zx'
			} as never);
			vi.spyOn(chatClient, 'connect').mockImplementation(() => undefined);
			vi.spyOn(wsClient, 'connect').mockImplementation(() => undefined);
			const { user } = setup(<MeetingExternalAccessPage />);
			await user.type(await screen.findByPlaceholderText('Enter your name'), 'Guest User');
			useStore.getState().setApiVersion(apiVersion as never);
			await user.click(await screen.findByText('Ready to participate'));
		};

		const expectFixedGuestAttributes = (): void => {
			const { attributes } = useStore.getState().session;
			expect(attributes?.showMessageReads).toBe(true);
			expect(attributes?.messageEditTimeLimit).toBe(10);
			expect(attributes?.messageDeleteTimeLimit).toBe(10);
			expect(attributes?.attachmentUploadEnabled).toBe(false);
			expect(attributes?.privateChatCreationEnabled).toBe(false);
			expect(attributes?.videoCallEnabled).toBe(false);
		};

		test('Capabilities are fetched and only the tiers are merged into the guest attributes', async () => {
			const spy = vi.spyOn(infoApi, 'fetchCapabilities').mockResolvedValue({
				videoCallEnabled: true,
				showMessageReads: false,
				messageEditTimeLimit: 0,
				videoSimulcastTiers: tiers
			} as never);
			await joinAsGuest('1.6.8');

			await waitFor(() =>
				expect(useStore.getState().session.attributes?.videoSimulcastTiers).toEqual(tiers)
			);
			expect(spy).toHaveBeenCalledTimes(1);
			expectFixedGuestAttributes();
		});

		test('A capabilities failure leaves the guest attributes untouched and does not throw', async () => {
			const spy = vi.spyOn(infoApi, 'fetchCapabilities').mockRejectedValue(new Error('boom'));
			await joinAsGuest('1.6.8');

			await waitFor(() => expect(spy).toHaveBeenCalledTimes(1));
			await waitFor(() => expect(wsClient.connect).toHaveBeenCalled());
			expect(useStore.getState().session.attributes?.videoSimulcastTiers).toBeUndefined();
			expectFixedGuestAttributes();
		});

		test('Capabilities are not fetched below API version 1.6.8', async () => {
			const spy = vi.spyOn(infoApi, 'fetchCapabilities').mockResolvedValue({
				videoSimulcastTiers: tiers
			} as never);
			await joinAsGuest('1.6.7');

			await waitFor(() => expect(wsClient.connect).toHaveBeenCalled());
			expect(spy).not.toHaveBeenCalled();
			expect(useStore.getState().session.attributes?.videoSimulcastTiers).toBeUndefined();
		});
	});
});
