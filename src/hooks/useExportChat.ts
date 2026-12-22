/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';

import { CreateSnackbarFn, useSnackbar } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

import useStore from '../store/Store';

/** Starts the export of a chat and tells the user when the download fails. */
const useExportChat = (): ((roomId: string) => void) => {
	const [t] = useTranslation();
	const createSnackbar: CreateSnackbarFn = useSnackbar();
	const errorLabel = t(
		'settings.profile.errorGenericResponse',
		'Something went wrong. Please retry'
	);
	const setChatExporting = useStore((store) => store.setChatExporting);

	return useCallback(
		(roomId: string): void => {
			const notifyExportFailed = (): void => {
				createSnackbar({
					key: new Date().toLocaleString(),
					severity: 'error',
					label: errorLabel,
					hideButton: true
				});
			};
			// An export that rejects has failed too
			Promise.resolve(setChatExporting(roomId)).then((exported) => {
				if (exported === false) notifyExportFailed();
			}, notifyExportFailed);
		},
		[createSnackbar, errorLabel, setChatExporting]
	);
};

export default useExportChat;
