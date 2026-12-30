/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const MEETING_REACTIONS = {
	THUMBS_UP: '\u{1F44D}',
	HEART: '\u2764\uFE0F',
	CLAP: '\u{1F44F}',
	LAUGH: '\u{1F602}',
	SURPRISE: '\u{1F62E}',
	CELEBRATE: '\u{1F389}'
} as const;

export type MeetingReactionKey = keyof typeof MEETING_REACTIONS;

export const isMeetingReactionKey = (key: string): key is MeetingReactionKey =>
	Object.prototype.hasOwnProperty.call(MEETING_REACTIONS, key);
