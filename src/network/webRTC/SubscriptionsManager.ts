/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { concat, differenceWith, filter, find, forEach, isEqual, remove, size, some } from 'lodash';

import PendingSubscriptionManager from './PendingSubscriptionManager';
import useStore from '../../store/Store';
import { STREAM_TYPE, Subscription } from '../../types/store/ActiveMeetingTypes';
import { subscribeToMedia } from '../apis/MeetingsApi';

class SubscriptionsManager {
	meetingId: string;

	myUserId: string | undefined;

	subscriptions: Subscription[] = [];

	pendingSubscription: PendingSubscriptionManager;

	viewRequested: Subscription[] = [];

	constructor(meetingId: string) {
		this.meetingId = meetingId;
		this.myUserId = useStore.getState().session.id;
		this.pendingSubscription = new PendingSubscriptionManager(this.updateSubscription.bind(this));
	}

	private filterSubscription(desiderata: Subscription[]): Subscription[] {
		const participants = find(
			useStore.getState().meetings,
			(meeting) => meeting.id === this.meetingId
		)?.participants;
		return filter(desiderata, (sub) => {
			const meetingParticipant = participants?.[sub.userId];
			const isMyStream = meetingParticipant?.userId === this.myUserId;
			const isVideoSubOn = sub.type === STREAM_TYPE.VIDEO && !!meetingParticipant?.videoStreamOn;
			const isScreenSubOn = sub.type === STREAM_TYPE.SCREEN && !!meetingParticipant?.screenStreamOn;
			return !isMyStream && (isVideoSubOn || isScreenSubOn);
		});
	}

	private subscribe(subscriptionToAdd: Subscription[], subscriptionToRemove: Subscription[]): void {
		this.pendingSubscription.subscriptionRequesting();
		subscribeToMedia(this.meetingId, subscriptionToAdd, subscriptionToRemove)
			.then(() => {
				this.subscriptions = concat(this.subscriptions, subscriptionToAdd);
				this.subscriptions = differenceWith(this.subscriptions, subscriptionToRemove, isEqual);

				this.pendingSubscription.subscriptionRequestDone();
			})
			.catch(() => {
				this.pendingSubscription.subscriptionRequestDone();
			});
	}

	// Delete the subscription when user leaves the meeting
	public deleteSubscription(
		subIdToDelete: string,
		streamType: STREAM_TYPE[] = [STREAM_TYPE.VIDEO, STREAM_TYPE.SCREEN]
	): void {
		forEach(streamType, (type) => {
			remove(this.subscriptions, (sub) => sub.userId === subIdToDelete && sub.type === type);
		});
	}

	public removeSubscription(subToRemove: Subscription): void {
		if (
			find(
				this.subscriptions,
				(sub) => sub.userId === subToRemove.userId && sub.type === subToRemove.type
			)
		) {
			const subsToRem = filter(
				this.subscriptions,
				(sub) => sub.userId !== subToRemove.userId || sub.type !== subToRemove.type
			);
			this.updateSubscription(subsToRem);
		}
	}

	public addSubscription(subToAdd: Subscription): void {
		if (
			!find(
				this.subscriptions,
				(sub) => sub.userId === subToAdd.userId && sub.type === subToAdd.type
			)
		) {
			this.updateSubscription([...this.subscriptions, subToAdd]);
		}
	}

	// Ask subscriptions that are not already asked and unset subscriptions that are not needed anymore
	public updateSubscription(subsToRequest: Subscription[]): void {
		if (this.pendingSubscription.checkRequestStatus(subsToRequest)) {
			return;
		}

		if (!isEqual(subsToRequest, this.subscriptions)) {
			const subToAdd = this.filterSubscription(
				differenceWith(subsToRequest, this.subscriptions, isEqual)
			);
			const subToRemove = this.filterSubscription(
				differenceWith(this.subscriptions, subsToRequest, isEqual)
			);
			if (size(subToAdd) > 0 || size(subToRemove) > 0) {
				this.subscribe(subToAdd, subToRemove);
			}
		}
	}

	public updateViewSubscription(subsToRequest: Subscription[]): void {
		this.viewRequested = subsToRequest;
		this.updateSubscription(subsToRequest);
	}

	public isRequestedByView(sub: Subscription): boolean {
		return some(this.viewRequested, (s) => s.userId === sub.userId && s.type === sub.type);
	}

	public clean(): void {
		this.subscriptions = [];
		this.viewRequested = [];
	}
}

export default SubscriptionsManager;
