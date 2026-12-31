/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback, useEffect, useState } from 'react';

import { useSnackbar } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';
import { gte } from 'semver';

import { MEETINGS_PATH, SUPPORTED_API_VERSIONS } from '../../../../constants/appConstants';
import useRouting from '../../../../hooks/useRouting';
import {
	createGuestAccount,
	fetchCapabilities,
	getScheduledMeetingName
} from '../../../../network';
import { chatClient } from '../../../../network/chatClient/ChatClient';
import { wsClient } from '../../../../network/websocket/WebSocketClient';
import useStore from '../../../../store/Store';
import { UserType } from '../../../../types/store/UserTypes';
import { setDateDefault } from '../../../../utils/dateUtils';
import { PAGE_INFO_TYPE } from '../../../contexts/routerContext';

const useExternalAccess = (): {
	meetingName: string;
	createGuestAccount: (guestName: string) => void;
} => {
	const { t, i18n } = useTranslation();
	const generalErrorSnackbar = t(
		'settings.profile.errorGenericResponse',
		'Something went Wrong. Please Retry'
	);

	const [meetingName, setMeetingName] = useState<string>('');

	const { goToInfoPage } = useRouting();
	const createSnackbar = useSnackbar();

	// The guest session boots outside MainApp, so it must arm the version
	// negotiation itself before its first REST call: the 422-dance then runs on
	// getScheduledMeetingName/createGuestAccount, and by the time
	// chatClient.connect branches, the negotiated version is the real one.
	useEffect(() => {
		useStore.getState().setSupportedVersions(SUPPORTED_API_VERSIONS);
	}, []);

	useEffect(() => {
		const browserLanguage = navigator.languages?.[0] || navigator.language;
		const selectedLanguage = ['zh', 'zh-CN', 'zh-HK', 'zh-TW'].includes(browserLanguage)
			? 'zh_CN'
			: browserLanguage.split('-')[0];
		i18n.changeLanguage(selectedLanguage);
		setDateDefault(selectedLanguage);
	}, [i18n]);

	useEffect(() => {
		const meetingId = window.location.pathname.split(MEETINGS_PATH)[1];
		getScheduledMeetingName(meetingId)
			.then((resp) => {
				setMeetingName(resp.name);
			})
			.catch(() => {
				goToInfoPage(PAGE_INFO_TYPE.MEETING_NOT_FOUND);
			});
	}, [goToInfoPage]);

	const createGuestAccountAction = useCallback(
		(guestName: string) => {
			const { setLoginInfo, setChatsBeStatus, setAttributes } = useStore.getState();
			createGuestAccount(guestName)
				.then((res) => {
					document.cookie = `ZM_AUTH_TOKEN=${res.zmToken}; path=/`;
					document.cookie = `ZX_AUTH_TOKEN=${res.zxToken}; path=/`;
					setLoginInfo({ id: res.id, name: guestName, userType: UserType.GUEST });

					setChatsBeStatus(true);
					chatClient.connect(res.zmToken);
					wsClient.connect();

					setAttributes({
						carbonioWscShowMessageReads: 'TRUE',
						carbonioWscMessageDeleteTimeLimit: '10m',
						carbonioWscMessageEditTimeLimit: '10m'
					});

					const version = useStore.getState().session.apiVersion;
					if (version && gte(version, '1.6.8')) {
						fetchCapabilities()
							.then((capabilities) =>
								useStore.getState().setVideoSimulcastTiers(capabilities.videoSimulcastTiers)
							)
							.catch(() => undefined);
					}
				})
				.catch(() => {
					setChatsBeStatus(false);
					createSnackbar({
						key: new Date().toLocaleString(),
						severity: 'error',
						label: generalErrorSnackbar,
						hideButton: true,
						autoHideTimeout: 5000
					});
				});
		},
		[createSnackbar, generalErrorSnackbar]
	);

	return { meetingName, createGuestAccount: createGuestAccountAction };
};
export default useExternalAccess;
