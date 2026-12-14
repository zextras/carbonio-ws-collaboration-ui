/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fetchAPI, RequestType } from '../../utils/FetchUtils';

interface TurnCredentialsResponse {
	url: string;
	username: string;
	credential: string;
	ttl: number;
}

export function fetchTurnIceServers(meetingId: string): Promise<RTCIceServer[]> {
	return fetchAPI<TurnCredentialsResponse>(
		`meetings/${meetingId}/turnCredentials`,
		RequestType.GET
	).then((data) => {
		// a 204 (TURN not configured) resolves with the raw Response instead of parsed JSON
		if (!data || data instanceof Response) {
			return [];
		}
		return [
			{
				urls: data.url,
				username: data.username,
				credential: data.credential
			}
		];
	});
}
