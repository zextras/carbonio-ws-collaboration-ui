/*
 * SPDX-FileCopyrightText: 2022 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, { ReactElement, useCallback, useEffect, useMemo, useState } from 'react';

import styled from '@emotion/styled';
import { Avatar, Button, Container, Input, Text, Tooltip } from '@zextras/carbonio-design-system';
import { size } from 'lodash';
import { Trans, useTranslation } from 'react-i18next';
import { gte } from 'semver';

import useAvatarUtilities from '../../hooks/useAvatarUtilities';
import useMessageNotSentSnackbar from '../../hooks/useMessageNotSentSnackbar';
import useRoomMeeting from '../../hooks/useRoomMeeting';
import { declineMeeting } from '../../network';
import { chatClient } from '../../network/chatClient/ChatClient';
import { getMeeting } from '../../store/selectors/MeetingSelectors';
import { getUserName } from '../../store/selectors/UsersSelectors';
import useStore from '../../store/Store';

const NotificationContainer = styled(Container)`
	box-shadow: 0 0 0.25rem rgba(166, 166, 166, 0.5);
	border-radius: 4px;
	min-width: 20rem;
	max-width: 25rem;
`;

const CustomText = styled(Text)`
	text-align: center;
`;

const CustomTooltip = styled(Tooltip)`
	z-index: 99999;
`;

type MeetingNotificationProps = {
	id: string;
	from: string;
	meetingId: string;
	removeNotification: (notificationId: string) => void;
	stopMeetingSound: () => void;
};
const MeetingNotification = ({
	id,
	from,
	meetingId,
	removeNotification,
	stopMeetingSound
}: MeetingNotificationProps): ReactElement => {
	const userName: string = useStore((store) => getUserName(store, from));
	const meeting = useStore((store) => getMeeting(store, meetingId));

	const [t] = useTranslation();
	const userIsInvitingYouLabel = (
		<Trans
			i18nKey="meeting.newMeetingNotification.userIsInvitingYou"
			defaults="<strong>{{name}}</strong> is inviting you"
			values={{ name: userName }}
		/>
	);
	const sendAQuickMessageLabel = t(
		'meeting.newMeetingNotification.sendAQuickMessage',
		'Send a quick message'
	);
	const declineLabel = t('action.decline', 'Decline');
	const joinMeetingLabel = t('action.joinMeeting', 'Join meeting');
	const disableSendTooltip = t(
		'meeting.newMeetingNotification.writeAMessageToSendIt',
		'Write a message to send it'
	);
	const activeSendTooltip = t('meeting.newMeetingNotification.sendMessage', 'Send message');

	const [message, setMessage] = useState('');

	// Remove notification if meeting is deleted from store
	useEffect(() => {
		if (!meeting) {
			removeNotification(id);
		}
	}, [id, meeting, removeNotification]);

	const onTextChange = useCallback(
		(e: { currentTarget: { value: React.SetStateAction<string> } }) =>
			setMessage(e.currentTarget.value),
		[]
	);

	const disableSendMessage = useMemo(() => size(message.trim()) === 0, [message]);

	const notifyMessageNotSent = useMessageNotSentSnackbar();

	const sendMessage = useCallback(() => {
		if (meeting && !disableSendMessage) {
			// An unsent quick message goes back to the input, unless something else was written
			const restoreIfUnsent = (sent: boolean): void => {
				if (sent) return;
				setMessage((current) => current || message);
				notifyMessageNotSent();
			};
			chatClient.sendChatMessage(meeting.roomId, message).then(restoreIfUnsent, (err) => {
				console.error('MeetingNotification: quick reply failed', err);
				restoreIfUnsent(false);
			});
			setMessage('');
			stopMeetingSound();
		}
	}, [disableSendMessage, meeting, message, notifyMessageNotSent, stopMeetingSound]);

	const handleDeclineMeeting = useCallback(() => {
		const version = useStore.getState().session.apiVersion;
		if (meeting && version && gte(version, '1.6.10')) declineMeeting(meeting.id);
		removeNotification(id);
	}, [id, meeting, removeNotification]);

	const { openMeeting } = useRoomMeeting(meeting?.roomId ?? '');

	const joinMeeting = useCallback(() => {
		openMeeting();
		removeNotification(id);
	}, [openMeeting, removeNotification, id]);

	const { avatarPicture } = useAvatarUtilities(from);

	return (
		<NotificationContainer
			data-testid="incoming_call_notification"
			width="fill"
			height="fill"
			background={'gray6'}
			padding="1rem"
			gap="1rem"
		>
			<Container gap="0.5rem">
				<Avatar size="large" label={userName} title={userName} picture={avatarPicture} />
				<CustomText overflow="break-word">{userIsInvitingYouLabel}</CustomText>
			</Container>
			<Container orientation="horizontal" gap="0.5rem">
				<Input
					value={message}
					label={sendAQuickMessageLabel}
					onEnter={sendMessage}
					onChange={onTextChange}
				/>
				<CustomTooltip label={disableSendMessage ? disableSendTooltip : activeSendTooltip}>
					<Button
						icon="Navigation2"
						size="extralarge"
						color="primary"
						type="outlined"
						disabled={disableSendMessage}
						onClick={sendMessage}
					/>
				</CustomTooltip>
			</Container>
			<Container orientation="horizontal" gap="0.5rem">
				<Button
					width="fill"
					label={declineLabel}
					color="secondary"
					onClick={handleDeclineMeeting}
				/>
				<Button width="fill" label={joinMeetingLabel} onClick={joinMeeting} />
			</Container>
		</NotificationContainer>
	);
};

export default MeetingNotification;
