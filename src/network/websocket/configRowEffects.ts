/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { StoreConfigurationMessage } from '@zextras/carbonio-ws-collaboration-ui-sdk';
import { validate as isServerId } from 'uuid';

import { isMyId } from './eventHandlersUtilities';
import { EventName, sendCustomEvent } from '../../hooks/useEventListener';
import { getMyLastMarkerOfRoom } from '../../store/selectors/ChatsRegistrySelectors';
import useStore from '../../store/Store';
import type { Message } from '../../types/store/ChatsRegistryTypes';
import { wscSdk } from '../sdk/wscSdk';

export function isMessageInStore(roomId: string, messageId: string): boolean {
	return !!useStore.getState().chatsRegistry[roomId]?.messages.some((row) => row.id === messageId);
}

/**
 * Read before the SDK writes the line of an event: a line that a timeline page,
 * or an earlier delivery of the same event, already landed.
 */
export function isLineInStore(
	roomId: string | undefined,
	systemEventId: string | undefined
): boolean {
	return !!roomId && !!systemEventId && isMessageInStore(roomId, systemEventId);
}

/**
 * The v1 effects of a configuration row landed from a push event: custom
 * event for every author, unread bump only for the others'. The WSC backend
 * counts the system lines whose author is not the user, so the badge stays
 * aligned with it; a line delivered late, older than the own read marker, is
 * already read and bumps nothing. No browser notification (the v1 config
 * handler never fired one). Like a message, a line already in store is part of
 * the count the inbox and the markers established, and fires nothing again.
 */
export function notifyConfigRow(row: StoreConfigurationMessage, alreadyInStore = false): void {
	if (alreadyInStore) {
		return;
	}
	sendCustomEvent({ name: EventName.NEW_MESSAGE, data: row as Message });
	// A line without a server id (a pin event without systemEventId) can never take the read
	// marker (see readMessageViaSdk): counting it would leave the badge stuck
	if (isMyId(row.from) || !isServerId(row.id)) {
		return;
	}
	const ownMarker = getMyLastMarkerOfRoom(useStore.getState(), row.roomId);
	if (!wscSdk.isCountedByInbox(row) && (!ownMarker || row.date > ownMarker.markerDate)) {
		useStore.getState().incrementUnreadCount(row.roomId, 1);
	}
}
