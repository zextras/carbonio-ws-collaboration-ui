/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useMemo } from 'react';

import { getRegisteredTrack } from '../store/LiveObjectRegistry';
import { getMediaTrack } from '../store/selectors/MeetingMediaSelectors';
import { mediaTrackKey } from '../store/slices/MeetingMediaSlice';
import useStore from '../store/Store';
import { STREAM_TYPE } from '../types/store/ActiveMeetingTypes';
import { MediaTrack } from '../types/store/MeetingMediaTypes';

export const useMediaTrack = (
	meetingId: string | undefined,
	userId: string | undefined,
	type: STREAM_TYPE
): MediaTrack | undefined => {
	const state = useStore((store) => getMediaTrack(store, meetingId, userId, type));

	return useMemo(() => {
		const track =
			state && userId ? getRegisteredTrack(meetingId, mediaTrackKey(userId, type)) : undefined;
		return state && track ? { track, muted: state.muted } : undefined;
	}, [state, meetingId, userId, type]);
};
