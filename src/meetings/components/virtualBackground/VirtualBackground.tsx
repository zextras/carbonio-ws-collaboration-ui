/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { FC, useEffect } from 'react';

import { getBackgroundImage } from '../../../store/selectors/ActiveMeetingSelectors';
import useStore from '../../../store/Store';

const VirtualBackground: FC = () => {
	const mediaSession = useStore((store) => store.activeMeeting?.mediaSession);
	const backgroundImageSelected = useStore(getBackgroundImage);

	useEffect(() => {
		mediaSession?.setBackground(backgroundImageSelected).catch((reason) => console.warn(reason));
	}, [mediaSession, backgroundImageSelected]);

	return null;
};

export default VirtualBackground;
