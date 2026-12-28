/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { downloadChatExport, getChatExportUrl } from './chatExportDownload';
import { resolveChatExportName } from '../../utils/resolveChatExportName';

vi.mock('../../utils/resolveChatExportName');

describe('chatExportDownload', () => {
	beforeEach(() => {
		vi.mocked(resolveChatExportName).mockReset();
	});

	test('getChatExportUrl builds the same-origin URL with tz and deletedPlaceholder', () => {
		// Pin the zone so the URL does not depend on the host running the tests (CI is in UTC).
		// The fake timers replace Intl.DateTimeFormat, so spying on its prototype has no effect
		const formatter = Intl.DateTimeFormat();
		const options = formatter.resolvedOptions();
		vi.spyOn(formatter, 'resolvedOptions').mockReturnValue({ ...options, timeZone: 'Europe/Rome' });
		vi.spyOn(Intl, 'DateTimeFormat').mockReturnValue(formatter);
		// The label rides the same i18n key the v1 client-side formatter used
		// (message.deletedMessage)
		const url = getChatExportUrl('room-1');
		expect(url).toBe(
			`${window.document.location.origin}/services/chats/rooms/room-1/messages/export?tz=Europe%2FRome&deletedPlaceholder=Deleted+message`
		);
	});

	const stubLink = (): HTMLAnchorElement => {
		const link = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
		vi.spyOn(document, 'createElement').mockReturnValue(link as unknown as HTMLAnchorElement);
		vi.spyOn(document.body, 'appendChild').mockImplementation((node) => node);
		return link as unknown as HTMLAnchorElement;
	};

	test('downloadChatExport saves the export with the resolved filename', async () => {
		vi.mocked(resolveChatExportName).mockResolvedValue('My Chat');
		const fetchMock = vi
			.spyOn(globalThis, 'fetch')
			.mockResolvedValue(new Response('exported chat', { status: 200 }));
		const blobUrl = 'blob:export';
		const createObjectURL = vi.fn().mockReturnValue(blobUrl);
		const revokeObjectURL = vi.fn();
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL }));
		const link = stubLink();

		await downloadChatExport('room-1');

		expect(resolveChatExportName).toHaveBeenCalledWith('room-1');
		expect(fetchMock).toHaveBeenCalledWith(getChatExportUrl('room-1'));
		// The link points to the downloaded content, not to the export URL: the server
		// Content-Disposition would otherwise rename the file
		expect(link.href).toBe(blobUrl);
		expect(link.download).toBe('My Chat.txt');
		expect(link.click).toHaveBeenCalledTimes(1);
		expect(link.remove).toHaveBeenCalledTimes(1);
		expect(revokeObjectURL).toHaveBeenCalledWith(blobUrl);
	});

	test('downloadChatExport rejects and saves nothing when the export fails', async () => {
		vi.mocked(resolveChatExportName).mockResolvedValue('My Chat');
		vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('error page', { status: 500 }));
		const link = stubLink();

		await expect(downloadChatExport('room-1')).rejects.toThrow('status 500');

		expect(link.click).not.toHaveBeenCalled();
	});
});
