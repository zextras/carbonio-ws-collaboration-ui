/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { meetingSessionGuard } from './meetingSessionGuard';
import { wsGeneralEventsHandler } from './wsGeneralEventsHandler';
import useStore from '../../store/Store';
import { WsEventType } from '../../types/network/websocket/wsEvents';

describe('wsGeneralEventsHandler', () => {
	test('WebsocketConnected stores the queue id and lets the meeting session guard rebind', () => {
		const onWebsocketConnected = vi
			.spyOn(meetingSessionGuard, 'onWebsocketConnected')
			.mockImplementation(() => undefined);

		wsGeneralEventsHandler({ type: WsEventType.INITIALIZATION, queueId: 'queueId' });

		expect(useStore.getState().session.queueId).toBe('queueId');
		expect(onWebsocketConnected).toHaveBeenCalledExactlyOnceWith('queueId');
	});
});
