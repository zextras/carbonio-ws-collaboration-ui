/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React, { ReactElement, useCallback, useContext, useMemo } from 'react';

import { Button, Tooltip } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

import { getParticipantScreenStatus } from '../../../store/selectors/MeetingMediaSelectors';
import { getUserId } from '../../../store/selectors/SessionSelectors';
import useStore from '../../../store/Store';
import { RouterContext } from '../../contexts/routerContext';

const ScreenShareButton = (): ReactElement => {
	const [t] = useTranslation();

	const disableScreenLabel = t('meeting.interactions.disableScreen', 'Disable screen share');
	const enableScreenLabel = t('meeting.interactions.enableScreen', 'Enable screen share');
	const disableButtonLabel = t(
		'meeting.interactions.disabled',
		'There are connection problems, please try again later.'
	);

	const { meetingId } = useContext(RouterContext);

	const myUserId = useStore(getUserId);
	const screenStatus = useStore((store) => getParticipantScreenStatus(store, meetingId, myUserId));
	const mediaSession = useStore((store) => store.activeMeeting?.mediaSession);
	const websocketNetworkStatus = useStore(({ connections }) => connections.status.websocket);
	const messageBrokerStatus = useStore(({ connections }) => connections.status.messageBroker);

	const toggleScreenStream = useCallback(() => {
		const toggle = screenStatus
			? mediaSession?.stopScreenShare()
			: mediaSession?.startScreenShare();
		toggle?.catch((reason) => console.error(reason));
	}, [mediaSession, screenStatus]);

	const tooltipLabel = useMemo(() => {
		if (!websocketNetworkStatus || !messageBrokerStatus) return disableButtonLabel;
		return screenStatus ? disableScreenLabel : enableScreenLabel;
	}, [
		websocketNetworkStatus,
		messageBrokerStatus,
		disableButtonLabel,
		screenStatus,
		disableScreenLabel,
		enableScreenLabel
	]);

	return (
		<Tooltip placement="top" label={tooltipLabel}>
			<Button
				labelColor="gray6"
				backgroundColor="primary"
				icon={screenStatus ? 'ScreenSharingOn' : 'ScreenSharingOff'}
				onClick={toggleScreenStream}
				size="large"
				disabled={!websocketNetworkStatus || !messageBrokerStatus}
			/>
		</Tooltip>
	);
};

export default ScreenShareButton;
