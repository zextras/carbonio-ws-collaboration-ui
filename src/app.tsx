/*
 * SPDX-FileCopyrightText: 2025 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import React, { useEffect, useState } from 'react';

import { IS_FOCUS_MODE, useAuthenticated, useIsCarbonioCE } from '@zextras/carbonio-shell-ui';

import { MEETINGS_PATH } from './constants/appConstants';
import MainApp from './MainApp';
import { getLicense } from './network';

const isMeetingPage = (): boolean =>
	IS_FOCUS_MODE && window.location.pathname.includes(MEETINGS_PATH);

export default function App(): React.JSX.Element | null {
	const [isLicensed, setIsLicensed] = useState<boolean | null>(null);

	const isCarbonioCE = useIsCarbonioCE();
	const authenticated = useAuthenticated();
	const checkLicense = !isCarbonioCE && authenticated && !isMeetingPage();

	useEffect(() => {
		if (checkLicense) {
			getLicense()
				.then((response) => {
					setIsLicensed(response.licensed);
				})
				.catch(() => {
					setIsLicensed(true);
				});
		}
	}, [checkLicense]);

	if (!checkLicense) {
		return <MainApp />;
	}

	return isLicensed ? <MainApp /> : null;
}
