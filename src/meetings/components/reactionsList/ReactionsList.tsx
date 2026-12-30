/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, { ReactElement, useCallback, useContext, useEffect, useRef, useState } from 'react';

import styled from '@emotion/styled';
import { Container, Text } from '@zextras/carbonio-design-system';
import { map } from 'lodash';
import { useTranslation } from 'react-i18next';

import { isMeetingReactionKey, MEETING_REACTIONS } from '../../../constants/meetingReactions';
import useEventListener, {
	EventName,
	MeetingParticipantReactedUseEvent
} from '../../../hooks/useEventListener';
import { getUserName } from '../../../store/selectors/UsersSelectors';
import useStore from '../../../store/Store';
import { RouterContext } from '../../contexts/routerContext';

const REACTION_LIFETIME_MS = 5000;
const FADE_DURATION_MS = 400;
const MAX_VISIBLE_REACTIONS = 5;
const ACTION_BAR_Z_INDEX = 40;

const ListContainer = styled(Container)`
	position: absolute;
	bottom: 1rem;
	left: 1rem;
	z-index: ${ACTION_BAR_Z_INDEX};
	pointer-events: none;
	gap: 0.5rem;
`;

const EntryPill = styled(Container)<{ $fading: boolean }>`
	opacity: ${({ $fading }): number => ($fading ? 0 : 1)};
	transition: opacity ${FADE_DURATION_MS}ms linear;
	padding: 0.5rem 1rem;
	border-radius: 0.5rem;
	box-shadow: 0 0 10px rgba(0, 0, 0, 0.3);
`;

type ReactionEntryData = {
	id: number;
	userId: string;
	emoji: string;
	fading: boolean;
};

const ReactionEntry = ({ userId, emoji, fading }: Omit<ReactionEntryData, 'id'>): ReactElement => {
	const [t] = useTranslation();
	const storedName = useStore((store) => getUserName(store, userId));
	const userName = storedName || t('status.Anonymous', 'Anonymous user');
	return (
		<EntryPill
			background="text"
			width="fit"
			height="fit"
			data-testid="reaction-entry"
			$fading={fading}
		>
			<Text color="gray6">{`${userName}: ${emoji}`}</Text>
		</EntryPill>
	);
};

const ReactionsList = (): ReactElement => {
	const { meetingId } = useContext(RouterContext);
	const [entries, setEntries] = useState<ReactionEntryData[]>([]);
	const nextId = useRef(0);
	const timers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

	const handleReaction = useCallback(
		(event: CustomEvent<MeetingParticipantReactedUseEvent['data']> | undefined) => {
			const data = event?.detail;
			if (!data || data.meetingId !== meetingId || !isMeetingReactionKey(data.reaction)) return;
			const id = nextId.current;
			nextId.current += 1;
			setEntries((prev) =>
				[
					...prev,
					{
						id,
						userId: data.userId,
						emoji: MEETING_REACTIONS[data.reaction as keyof typeof MEETING_REACTIONS],
						fading: false
					}
				].slice(-MAX_VISIBLE_REACTIONS)
			);
			const fadeTimer = setTimeout(() => {
				timers.current.delete(fadeTimer);
				setEntries((prev) =>
					prev.map((entry) => (entry.id === id ? { ...entry, fading: true } : entry))
				);
			}, REACTION_LIFETIME_MS - FADE_DURATION_MS);
			const removeTimer = setTimeout(() => {
				timers.current.delete(removeTimer);
				setEntries((prev) => prev.filter((entry) => entry.id !== id));
			}, REACTION_LIFETIME_MS);
			timers.current.add(fadeTimer);
			timers.current.add(removeTimer);
		},
		[meetingId]
	);

	useEventListener(EventName.MEETING_PARTICIPANT_REACTED, handleReaction);

	useEffect(() => {
		const pending = timers.current;
		return (): void => {
			pending.forEach(clearTimeout);
			pending.clear();
		};
	}, []);

	return (
		<ListContainer
			width="fit"
			height="fit"
			crossAlignment="flex-start"
			data-testid="reactions-list"
		>
			{map(entries, (entry) => (
				<ReactionEntry
					key={entry.id}
					userId={entry.userId}
					emoji={entry.emoji}
					fading={entry.fading}
				/>
			))}
		</ListContainer>
	);
};

export default ReactionsList;
