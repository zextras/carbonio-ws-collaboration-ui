/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import React, { ReactElement, useCallback, useContext, useMemo } from 'react';

import { Button, Tooltip } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

import { getMediaSession } from '../../../store/selectors/ActiveMeetingSelectors';
import {
	getIsMediaConnected,
	getParticipantScreenStatus
} from '../../../store/selectors/MeetingMediaSelectors';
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
	const mediaSession = useStore(getMediaSession);
	const isMediaConnected = useStore(getIsMediaConnected);

	const toggleScreenStream = useCallback(() => {
		const toggle = screenStatus
			? mediaSession?.stopScreenShare()
			: mediaSession?.startScreenShare();
		toggle?.catch((reason) => console.error(reason));
	}, [mediaSession, screenStatus]);

	const tooltipLabel = useMemo(() => {
		if (!isMediaConnected) return disableButtonLabel;
		return screenStatus ? disableScreenLabel : enableScreenLabel;
	}, [isMediaConnected, disableButtonLabel, screenStatus, disableScreenLabel, enableScreenLabel]);

	return (
		<Tooltip placement="top" label={tooltipLabel}>
			<Button
				labelColor="gray6"
				backgroundColor="primary"
				icon={screenStatus ? 'ScreenSharingOn' : 'ScreenSharingOff'}
				onClick={toggleScreenStream}
				size="large"
				disabled={!isMediaConnected}
			/>
		</Tooltip>
	);
};

export default ScreenShareButton;
