/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { EventName, sendCustomEvent } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import {
	MeetingLeftEvent,
	MeetingLeftReason
} from '../../../types/network/websocket/wsMeetingEvents';
import { isMeetingActive, isMyId } from '../eventHandlersUtilities';

export const meetingLeftEventHandler = (event: MeetingLeftEvent): void => {
	const state = useStore.getState();

	if (!isMyId(event.userId) || !isMeetingActive(event.meetingId)) {
		state.removeParticipant(event.meetingId, event.userId);
	}

	if (isMeetingActive(event.meetingId) && isMyId(event.userId)) {
		sendCustomEvent(
			event.reason === MeetingLeftReason.KICKED
				? { name: EventName.MEETING_PARTICIPANT_KICKED, data: event }
				: { name: EventName.MEETING_OWN_LEFT, data: event }
		);
	}
};
