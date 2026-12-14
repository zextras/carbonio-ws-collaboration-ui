/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fetchTurnIceServers } from './TurnCredentials';
import { mockFetchAPI } from '../../utils/__mocks__/FetchUtils';
import { RequestType } from '../../utils/FetchUtils';

vi.mock('../../utils/FetchUtils');

describe('fetchTurnIceServers', () => {
	test('maps the TURN credentials to an ICE server', async () => {
		mockFetchAPI.mockResolvedValueOnce({
			url: 'turn:turn.example.test:3478',
			username: 'user',
			credential: 'pwd',
			ttl: 3600
		});
		const iceServers = await fetchTurnIceServers('meetingId');
		expect(mockFetchAPI).toHaveBeenCalledWith(
			'meetings/meetingId/turnCredentials',
			RequestType.GET
		);
		expect(iceServers).toStrictEqual([
			{ urls: 'turn:turn.example.test:3478', username: 'user', credential: 'pwd' }
		]);
	});

	test('returns no ICE server when TURN is not configured', async () => {
		mockFetchAPI.mockResolvedValueOnce(new Response(null, { status: 204 }));
		expect(await fetchTurnIceServers('meetingId')).toStrictEqual([]);
	});

	test('rejects when the request fails', async () => {
		mockFetchAPI.mockRejectedValueOnce(new Error('Controlled error'));
		await expect(fetchTurnIceServers('meetingId')).rejects.toThrow('Controlled error');
	});
});
