/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import useStore from '../../../store/Store';
import { MeetingVideoWatchedChangedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { isMeetingActive, isMyId } from '../eventHandlersUtilities';

export const meetingVideoWatchedChangedEventHandler = (
	event: MeetingVideoWatchedChangedEvent
): void => {
	if (isMeetingActive(event.meetingId) && isMyId(event.userId)) {
		useStore
			.getState()
			.activeMeeting?.videoOutConn?.setVideoWatched(event.watched, event.changedAt);
	}
};
