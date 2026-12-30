/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, {
	Dispatch,
	ReactElement,
	RefObject,
	SetStateAction,
	useCallback,
	useContext,
	useEffect
} from 'react';

import styled from '@emotion/styled';
import { Button, Container, Tooltip } from '@zextras/carbonio-design-system';
import { map } from 'lodash';
import { useTranslation } from 'react-i18next';

import { MEETING_REACTIONS, MeetingReactionKey } from '../../../constants/meetingReactions';
import { wsClient } from '../../../network/websocket/WebSocketClient';
import useStore from '../../../store/Store';
import { RouterContext } from '../../contexts/routerContext';

const ButtonWrapper = styled.div`
	position: relative;
	display: flex;
`;

const OverlayAnchor = styled.div`
	position: absolute;
	bottom: 100%;
	left: 50%;
	transform: translateX(-50%);
	padding-bottom: 1.5rem;
`;

const OverlayPill = styled(Container)`
	padding: 0.25rem;
	gap: 0.25rem;
	border-radius: 0.5rem;
	box-shadow: 0 0 10px rgba(0, 0, 0, 0.3);
`;

const EmojiButton = styled(Button)`
	width: 2.5rem;
	height: 2.5rem;
	padding: 0;
	font-size: 1.5rem;
	&:hover {
		background-color: ${({ theme }): string => theme.palette.text.hover};
	}
`;

type ReactionButtonProps = {
	isReactionsOpen: boolean;
	setIsReactionsOpen: Dispatch<SetStateAction<boolean>>;
	reactionsRef: RefObject<HTMLDivElement>;
};

const ReactionButton = ({
	isReactionsOpen,
	setIsReactionsOpen,
	reactionsRef
}: ReactionButtonProps): ReactElement => {
	const [t] = useTranslation();
	const sendReactionTooltip = t('meeting.interactions.sendReaction', 'Send a reaction');

	const { meetingId } = useContext(RouterContext);
	const websocketNetworkStatus = useStore(({ connections }) => connections.status.websocket);

	const toggleReactions = useCallback(
		() => setIsReactionsOpen((prevState) => !prevState),
		[setIsReactionsOpen]
	);

	const sendReaction = useCallback(
		(reaction: MeetingReactionKey) => {
			wsClient.sendMeetingReaction(meetingId!, reaction);
		},
		[meetingId]
	);

	useEffect(() => {
		if (!websocketNetworkStatus) setIsReactionsOpen(false);
	}, [websocketNetworkStatus, setIsReactionsOpen]);

	useEffect(() => {
		if (!isReactionsOpen) return undefined;
		const handleKeyDown = (e: KeyboardEvent): void => {
			if (e.key === 'Escape') setIsReactionsOpen(false);
		};
		document.addEventListener('keydown', handleKeyDown);
		return (): void => document.removeEventListener('keydown', handleKeyDown);
	}, [isReactionsOpen, setIsReactionsOpen]);

	return (
		<ButtonWrapper ref={reactionsRef}>
			<Tooltip placement="top" label={sendReactionTooltip}>
				<Button
					size="large"
					backgroundColor="primary"
					labelColor="gray6"
					icon="SmileOutline"
					onClick={toggleReactions}
					disabled={!websocketNetworkStatus}
				/>
			</Tooltip>
			{isReactionsOpen && (
				<OverlayAnchor data-testid="reactions-overlay">
					<OverlayPill background="text" orientation="horizontal" width="fit" height="fit">
						{map(MEETING_REACTIONS, (emoji, key) => (
							<EmojiButton
								key={key}
								data-testid={`reaction-${key}`}
								label={emoji}
								backgroundColor="text"
								disabled={!websocketNetworkStatus}
								onClick={(): void => sendReaction(key as MeetingReactionKey)}
							/>
						))}
					</OverlayPill>
				</OverlayAnchor>
			)}
		</ButtonWrapper>
	);
};

export default ReactionButton;
