/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, {
	Dispatch,
	ReactElement,
	SetStateAction,
	useCallback,
	useContext,
	useEffect,
	useRef
} from 'react';

import styled from '@emotion/styled';
import { Button, Container, getColor, Tooltip } from '@zextras/carbonio-design-system';
import { map, noop } from 'lodash';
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
	background-color: ${({ theme }): string => theme.palette.gray5.regular};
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
	&&:hover,
	&&:focus {
		background: ${({ theme }): string => getColor('gray5.hover', theme)};
	}
	&&:active {
		background: ${({ theme }): string => getColor('gray5.active', theme)};
	}
`;

type ReactionButtonProps = {
	isReactionsOpen: boolean;
	setIsReactionsOpen: Dispatch<SetStateAction<boolean>>;
};

const CLOSE_DELAY_MS = 250;

const ReactionButton = ({
	isReactionsOpen,
	setIsReactionsOpen
}: ReactionButtonProps): ReactElement => {
	const [t] = useTranslation();
	const sendReactionTooltip = t('meeting.interactions.sendReaction', 'Send a reaction');

	const { meetingId } = useContext(RouterContext);
	const websocketNetworkStatus = useStore(({ connections }) => connections.status.websocket);

	const closeTimer = useRef<ReturnType<typeof setTimeout>>();

	const clearCloseTimer = useCallback(() => {
		if (closeTimer.current) {
			clearTimeout(closeTimer.current);
			closeTimer.current = undefined;
		}
	}, []);

	const handleMouseEnter = useCallback(() => {
		clearCloseTimer();
		if (websocketNetworkStatus) setIsReactionsOpen(true);
	}, [clearCloseTimer, setIsReactionsOpen, websocketNetworkStatus]);

	const handleMouseLeave = useCallback(() => {
		clearCloseTimer();
		closeTimer.current = setTimeout(() => {
			closeTimer.current = undefined;
			setIsReactionsOpen(false);
		}, CLOSE_DELAY_MS);
	}, [clearCloseTimer, setIsReactionsOpen]);

	useEffect(() => clearCloseTimer, [clearCloseTimer]);

	const sendReaction = useCallback(
		(reaction: MeetingReactionKey) => {
			wsClient.sendMeetingReaction(meetingId!, reaction);
			clearCloseTimer();
			setIsReactionsOpen(false);
		},
		[clearCloseTimer, meetingId, setIsReactionsOpen]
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
		<ButtonWrapper onMouseEnter={handleMouseEnter} onMouseLeave={handleMouseLeave}>
			<Tooltip placement="top" label={sendReactionTooltip}>
				<Button
					size="large"
					backgroundColor="primary"
					labelColor="gray6"
					icon="SmileOutline"
					onClick={noop}
					disabled={!websocketNetworkStatus}
				/>
			</Tooltip>
			{isReactionsOpen && (
				<OverlayAnchor data-testid="reactions-overlay">
					<OverlayPill orientation="horizontal" width="fit" height="fit">
						{map(MEETING_REACTIONS, (emoji, key) => (
							<EmojiButton
								key={key}
								data-testid={`reaction-${key}`}
								label={emoji}
								backgroundColor="gray5"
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
