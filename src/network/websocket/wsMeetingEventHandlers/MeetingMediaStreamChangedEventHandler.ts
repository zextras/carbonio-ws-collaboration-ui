/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import useStore from '../../../store/Store';
import { MeetingMediaStreamChangedEvent } from '../../../types/network/websocket/wsMeetingEvents';
import { STREAM_TYPE } from '../../../types/store/ActiveMeetingTypes';
import { MeetingSoundFeedback, sendAudioFeedback } from '../../../utils/MeetingsUtils';
import { isMeetingActive } from '../eventHandlersUtilities';

export const meetingMediaStreamChangedEventHandler = (
	event: MeetingMediaStreamChangedEvent
): void => {
	const state = useStore.getState();
	const mediaType = event.mediaType?.toLowerCase() as STREAM_TYPE;

	state.changeStreamStatus(event.meetingId, event.userId, mediaType, event.active);

	// Send audio feedback when a new screen share started
	if (isMeetingActive(event.meetingId) && mediaType === STREAM_TYPE.SCREEN && event.active) {
		sendAudioFeedback(MeetingSoundFeedback.MEETING_SCREENSHARE_NOTIFICATION);
	}
};
