/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';

import { CreateSnackbarFn, useSnackbar } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

/** The snackbar shown wherever a text, reply, edit or quick message could not be sent. */
const useMessageNotSentSnackbar = (): (() => void) => {
	const [t] = useTranslation();
	const createSnackbar: CreateSnackbarFn = useSnackbar();
	const messageNotSentLabel = t('feedback.messageNotSent', 'Message not sent. Please try again');

	return useCallback(
		() =>
			createSnackbar({
				key: new Date().toLocaleString(),
				severity: 'error',
				label: messageNotSentLabel,
				hideButton: true
			}),
		[createSnackbar, messageNotSentLabel]
	);
};

export default useMessageNotSentSnackbar;
