/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { find } from 'lodash';

import { isMeetingActive } from './eventHandlersUtilities';
import { wsClient } from './WebSocketClient';
import { EventName, sendCustomEvent } from '../../hooks/useEventListener';
import { getUserId } from '../../store/selectors/SessionSelectors';
import useStore from '../../store/Store';
import { MeetingBe } from '../../types/network/models/meetingBeTypes';
import { WsEventType } from '../../types/network/websocket/wsEvents';
import { wsDebug } from '../../utils/debug';
import { getHttpStatus } from '../../utils/FetchUtils';
import { getMeetingByMeetingId } from '../apis/MeetingsApi';

type Membership =
	{ status: 'present'; queueId?: string } | { status: 'absent' | 'clashed' | 'ended' | 'unknown' };

type MembershipCheck = {
	meetingId: string;
	afterReconnect: boolean;
	superseded: boolean;
};

const rebind = (meetingId: string): boolean => {
	wsDebug(`Rebinding meeting ${meetingId} to the current websocket`);
	return wsClient.send({ type: 'IceRestart', meetingId });
};

const membershipOnFailure = (error: unknown): Membership => {
	const status = getHttpStatus(error);
	return status === 403 || status === 404 ? { status: 'absent' } : { status: 'unknown' };
};

export class MeetingSessionGuard {
	ownQueueIds = new Set<string>();

	pendingCheck: MembershipCheck | undefined;

	unverifiedRebindAllowed = true;

	leavingMeetingId: string | undefined;

	onWebsocketConnected(queueId: string): void {
		this.ownQueueIds.add(queueId);
		const meetingId = useStore.getState().activeMeeting?.meetingId;
		if (meetingId) this.verifyMembership(meetingId, true);
	}

	verifyMembership(meetingId: string, afterReconnect = false): void {
		if (!this.isGuarded(meetingId)) return;
		const pending = this.pendingCheck;
		if (pending?.meetingId === meetingId) {
			pending.superseded = true;
			pending.afterReconnect ||= afterReconnect;
			return;
		}
		const check: MembershipCheck = { meetingId, afterReconnect, superseded: false };
		this.pendingCheck = check;
		getMeetingByMeetingId(meetingId)
			.then((meeting) => this.classify(meeting))
			.catch(membershipOnFailure)
			.then((membership) => {
				if (this.pendingCheck === check) this.pendingCheck = undefined;
				// The response may predate the triggers received meanwhile: check once more instead
				if (check.superseded) this.verifyMembership(meetingId, check.afterReconnect);
				else this.apply(check, membership);
			});
	}

	setLeaving(meetingId: string, leaving: boolean): void {
		if (leaving) this.leavingMeetingId = meetingId;
		else if (this.leavingMeetingId === meetingId) this.leavingMeetingId = undefined;
	}

	private isGuarded(meetingId: string): boolean {
		return isMeetingActive(meetingId) && this.leavingMeetingId !== meetingId;
	}

	private classify(meeting: MeetingBe): Membership {
		if (!meeting.active) return { status: 'ended' };
		const myId = getUserId(useStore.getState());
		const me = find(meeting.participants, (participant) => participant.userId === myId);
		if (!me) return { status: 'absent' };
		if (me.queueId && !this.ownQueueIds.has(me.queueId)) return { status: 'clashed' };
		return { status: 'present', queueId: me.queueId };
	}

	private apply({ meetingId, afterReconnect }: MembershipCheck, membership: Membership): void {
		if (!this.isGuarded(meetingId)) return;
		wsDebug(`Meeting ${meetingId} membership after check: ${membership.status}`);
		switch (membership.status) {
			case 'present': {
				const bound =
					membership.queueId === useStore.getState().session.queueId || rebind(meetingId);
				if (afterReconnect && bound) {
					sendCustomEvent({ name: EventName.MEETING_SESSION_RESTORED, data: { meetingId } });
				}
				break;
			}
			case 'absent': {
				sendCustomEvent({ name: EventName.MEETING_SESSION_LOST, data: { meetingId } });
				break;
			}
			case 'clashed': {
				sendCustomEvent({
					name: EventName.MEETING_PARTICIPANT_CLASHED,
					data: {
						type: WsEventType.MEETING_PARTICIPANT_CLASHED,
						meetingId,
						sentDate: new Date().toISOString()
					}
				});
				break;
			}
			case 'unknown': {
				// The backend closes the socket on an IceRestart for a removed participant: send blind only once
				if (afterReconnect && this.unverifiedRebindAllowed) {
					this.unverifiedRebindAllowed = !rebind(meetingId);
				}
				return;
			}
			default:
				break;
		}
		this.unverifiedRebindAllowed = true;
	}
}

export const meetingSessionGuard = new MeetingSessionGuard();
