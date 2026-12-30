/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventName, sendCustomEvent } from '../../../hooks/useEventListener';
import { MeetingParticipantReactedEvent } from '../../../types/network/websocket/wsMeetingEvents';

export const meetingParticipantReactedEventHandler = (
	event: MeetingParticipantReactedEvent
): void => {
	sendCustomEvent({ name: EventName.MEETING_PARTICIPANT_REACTED, data: event });
};
