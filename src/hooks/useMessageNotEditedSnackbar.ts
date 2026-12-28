/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { useCallback } from 'react';

import { CreateSnackbarFn, useSnackbar } from '@zextras/carbonio-design-system';
import { useTranslation } from 'react-i18next';

/** The snackbar shown when the edit of a message could not be sent or the server refuses it. */
const useMessageNotEditedSnackbar = (): (() => void) => {
	const [t] = useTranslation();
	const createSnackbar: CreateSnackbarFn = useSnackbar();
	const messageNotEditedLabel = t('feedback.messageNotEdited', 'Message not edited');

	return useCallback(
		() =>
			createSnackbar({
				key: new Date().toLocaleString(),
				severity: 'error',
				label: messageNotEditedLabel,
				hideButton: true
			}),
		[createSnackbar, messageNotEditedLabel]
	);
};

export default useMessageNotEditedSnackbar;
