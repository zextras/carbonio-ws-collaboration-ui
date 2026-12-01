/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { RefObject, useCallback, useEffect, useRef } from 'react';

import { chatClient } from '../../../network/chatClient/ChatClient';
import { getInputHasFocus } from '../../../store/selectors/ActiveConversationsSelectors';
import { getMessagesSelector } from '../../../store/selectors/ChatsRegistrySelectors';
import { getIsWscPure } from '../../../store/selectors/SessionSelectors';
import useStore from '../../../store/Store';
import { pickReadTarget, shouldRequestRead } from '../../../utils/readTargetUtils';

const BOTTOM_TOLERANCE_PX = 100;

const isScrolledToBottom = (element: HTMLElement | null): boolean =>
	!element ||
	element.scrollHeight - element.scrollTop - element.clientHeight <= BOTTOM_TOLERANCE_PX;

const useReadMarker = (roomId: string, scrollerRef: RefObject<HTMLElement>): (() => void) => {
	const messages = useStore((store) => getMessagesSelector(store, roomId));
	const inputHasFocus = useStore((store) => getInputHasFocus(store, roomId));
	const requestedDates = useRef<Partial<Record<string, number>>>({});

	const markRead = useCallback(() => {
		const state = useStore.getState();
		// Same gate as v1: the room counts as seen while its composer has the focus
		if (!getIsWscPure(state) || !getInputHasFocus(state, roomId)) return;
		const bottomVisibleId = isScrolledToBottom(scrollerRef.current)
			? undefined
			: state.activeConversations[roomId]?.scrollPositionMessageId;
		const target = pickReadTarget(state.chatsRegistry[roomId]?.messages ?? [], bottomVisibleId);
		const markerDate = state.session.id
			? state.chatsRegistry[roomId]?.markers?.[state.session.id]?.markerDate
			: undefined;
		if (!target || !shouldRequestRead(target.date, markerDate, requestedDates.current[roomId])) {
			return;
		}
		const previouslyRequested = requestedDates.current[roomId];
		requestedDates.current[roomId] = target.date;
		Promise.resolve<boolean | void>(chatClient.readMessage(roomId, target.id))
			.then((done) => {
				if (done === false && requestedDates.current[roomId] === target.date) {
					if (previouslyRequested === undefined) delete requestedDates.current[roomId];
					else requestedDates.current[roomId] = previouslyRequested;
				}
			})
			.catch(() => null);
	}, [roomId, scrollerRef]);

	useEffect(() => {
		markRead();
	}, [messages, inputHasFocus, markRead]);

	return markRead;
};

export default useReadMarker;
