/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { find } from 'lodash';

import { EventName, sendCustomEvent } from '../../../hooks/useEventListener';
import useStore from '../../../store/Store';
import { MeetingDeclinedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { RoomType } from '../../../types/store/RoomTypes';
import { isWscPure } from '../../chatClient/ChatClient';
import { wscSdk } from '../../sdk/wscSdk';
import { isLineInStore, notifyConfigRow } from '../configRowEffects';
import { isMeetingActive, isMyId } from '../eventHandlersUtilities';

export const meetingDeclinedEventHandler = (event: MeetingDeclinedEvent): void => {
	if (isMeetingActive(event.meetingId)) {
		sendCustomEvent({ name: EventName.MEETING_DECLINED, data: event });
	}

	// Send custom event to delete an incoming meeting notification if I declined the meeting from another session
	const meeting = find(useStore.getState().meetings, (meeting) => meeting.id === event.meetingId);
	if (meeting && isWscPure()) {
		const alreadyInStore = isLineInStore(meeting.roomId, event.systemEventId);
		const row = wscSdk.handleMeetingDeclined(event, meeting.roomId);
		if (row) {
			notifyConfigRow(row, alreadyInStore);
		}
	}
	if (
		meeting &&
		useStore.getState().rooms[meeting.roomId]?.type === RoomType.ONE_TO_ONE &&
		isMyId(event.userId)
	) {
		sendCustomEvent({ name: EventName.REMOVED_MEETING_NOTIFICATION, data: event });
	}
};
