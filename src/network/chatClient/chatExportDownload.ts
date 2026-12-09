/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { t } from '@zextras/carbonio-shell-ui';

import { resolveChatExportName } from '../../utils/resolveChatExportName';

export function getChatExportUrl(roomId: string): string {
	const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
	const deletedPlaceholder = t('message.deletedMessage', 'Deleted message');
	const params = new URLSearchParams({ tz, deletedPlaceholder });
	return `${globalThis.document.location.origin}/services/chats/rooms/${roomId}/messages/export?${params.toString()}`;
}

export async function downloadChatExport(roomId: string): Promise<void> {
	// The room name can still be unresolved at click time (store.users hydrates
	// lazily): resolveChatExportName makes one last direct attempt before
	// falling back to the roomId, so naming isn't left to a stale snapshot.
	const [fileName, response] = await Promise.all([
		resolveChatExportName(roomId),
		fetch(getChatExportUrl(roomId))
	]);
	if (!response.ok) {
		throw new Error(`downloadChatExport: export failed with status ${response.status}`);
	}
	// The server names the file in its Content-Disposition, which wins over the `download`
	// attribute of a link to the export URL: saving from a blob keeps the naming on the FE.
	const blobUrl = URL.createObjectURL(await response.blob());
	const link = document.createElement('a');
	link.href = blobUrl;
	link.download = `${fileName}.txt`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	URL.revokeObjectURL(blobUrl);
}
