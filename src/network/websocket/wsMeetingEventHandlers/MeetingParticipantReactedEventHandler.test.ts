/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { EventName } from '../../../hooks/useEventListener';
import { WsEventType } from '../../../types/network/websocket/wsEvents';
import { MeetingParticipantReactedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { wsEventsHandler } from '../wsEventsHandler';

const event: MeetingParticipantReactedEvent = {
	type: WsEventType.MEETING_PARTICIPANT_REACTED,
	meetingId: 'meetingId',
	userId: 'userId',
	reaction: 'THUMBS_UP'
};

describe('MeetingParticipantReacted event handler', () => {
	test('a MeetingParticipantReacted websocket event reaches the reactions custom event', () => {
		const listener = vi.fn();
		window.addEventListener(EventName.MEETING_PARTICIPANT_REACTED, listener);

		wsEventsHandler(event);

		window.removeEventListener(EventName.MEETING_PARTICIPANT_REACTED, listener);
		expect(listener).toHaveBeenCalledTimes(1);
		expect((listener.mock.calls[0][0] as CustomEvent).detail).toStrictEqual(event);
	});
});
