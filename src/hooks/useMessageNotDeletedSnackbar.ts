/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';

import { CreateSnackbarFn, useSnackbar } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

/** The snackbar shown when the server refuses the deletion of a message. */
const useMessageNotDeletedSnackbar = (): (() => void) => {
	const [t] = useTranslation();
	const createSnackbar: CreateSnackbarFn = useSnackbar();
	const messageNotDeletedLabel = t('feedback.messageNotDeleted', 'Message not deleted');

	return useCallback(
		() =>
			createSnackbar({
				key: new Date().toLocaleString(),
				severity: 'error',
				label: messageNotDeletedLabel,
				hideButton: true
			}),
		[createSnackbar, messageNotDeletedLabel]
	);
};

export default useMessageNotDeletedSnackbar;
