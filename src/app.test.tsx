/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React from 'react';

import { act, waitFor } from '@testing-library/react';
import * as shell from '@zextras/carbonio-shell-ui';

import App from './app';
import { MEETINGS_PATH } from './constants/appConstants';
import * as api from './network/apis/InfoApi';
import { setup } from './tests/test-utils';

const CHATS_PATH = 'https://localhost/carbonio/chats';
const MEETING_PAGE_PATH = `https://localhost/carbonio/${MEETINGS_PATH}meetingId`;

describe('App tests', () => {
	beforeEach(() => {
		Object.defineProperty(shell, 'IS_FOCUS_MODE', { value: true });
		window.location.pathname = CHATS_PATH;
	});

	test('App is rendered when the user is licensed', async () => {
		vi.spyOn(api, 'getLicense').mockResolvedValueOnce({ licensed: true });
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(addRoute).toBeCalled();
		});
	});

	test('App is not rendered when the user is not licensed', async () => {
		const getLicenseApi = vi.spyOn(api, 'getLicense').mockResolvedValueOnce({ licensed: false });
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(getLicenseApi).toHaveBeenCalled();
		});
		await act(async () => {
			await getLicenseApi.mock.results[0].value;
		});
		expect(addRoute).not.toHaveBeenCalled();
	});

	test('App is rendered when the license check fails', async () => {
		vi.spyOn(api, 'getLicense').mockRejectedValueOnce(new Error('network'));
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(addRoute).toBeCalled();
		});
	});

	test('Meeting page is rendered without license check', async () => {
		window.location.pathname = MEETING_PAGE_PATH;
		const getLicenseApi = vi.spyOn(api, 'getLicense');
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(addRoute).toBeCalled();
		});
		expect(getLicenseApi).not.toHaveBeenCalled();
	});

	test('App is rendered without license check for anonymous and guest users', async () => {
		vi.spyOn(shell, 'useAuthenticated').mockReturnValue(false);
		const getLicenseApi = vi.spyOn(api, 'getLicense');
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(addRoute).toBeCalled();
		});
		expect(getLicenseApi).not.toHaveBeenCalled();
	});

	test('App is rendered without license check on Carbonio CE', async () => {
		vi.spyOn(shell, 'useIsCarbonioCE').mockReturnValue(true);
		const getLicenseApi = vi.spyOn(api, 'getLicense');
		const addRoute = vi.spyOn(shell, 'addRoute');
		setup(<App />);
		await waitFor(() => {
			expect(addRoute).toBeCalled();
		});
		expect(getLicenseApi).not.toHaveBeenCalled();
	});
});
