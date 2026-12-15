/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export type MeetingBe = {
	id: string;
	name: string;
	roomId: string;
	active: boolean;
	participants: MeetingParticipantBe[];
	createdAt: string;
	meetingType: MeetingType;
	startedAt?: string;
	recStartedAt?: string;
	recUserId?: string;
};

export type MeetingParticipantBe = {
	userId: string;
	joinedAt: string;
};

export enum MeetingUserType {
	MODERATOR = 'moderator',
	REGISTERED = 'registered'
}

export enum MeetingType {
	PERMANENT = 'permanent',
	SCHEDULED = 'scheduled'
}

export type CreateMeetingData = {
	name: string;
	roomId: string;
	meetingType: MeetingType;
	expiration?: string;
};

export type MeetingUser = {
	userId: string;
	userType: MeetingUserType;
};

export type MediaConnection = {
	path: string;
	token: string;
};
