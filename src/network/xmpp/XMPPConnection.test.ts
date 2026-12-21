/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { $msg, Strophe } from 'strophe.js';

import { xmppClient } from './XMPPClient';
import { XMPPRequestType } from './XMPPConnection';

describe('XMPPConnection', () => {
	test('A request queued while offline is not sent after a deliberate disconnection', () => {
		// The connection is established as soon as it is asked for
		vi.spyOn(Strophe.Connection.prototype, 'connect').mockImplementation((jid, pass, callback) => {
			if (typeof callback === 'function') callback(Strophe.Status.CONNECTED);
		});
		const stropheSend = vi
			.spyOn(Strophe.Connection.prototype, 'send')
			.mockImplementation(() => undefined);
		vi.spyOn(Strophe.Connection.prototype, 'disconnect').mockImplementation(() => undefined);
		const { xmppConnection } = xmppClient;

		const message = $msg({ to: 'room@muclight.carbonio' }).tree();
		xmppConnection.send({ type: XMPPRequestType.MESSAGE, elem: message });
		xmppConnection.disconnect();
		xmppConnection.connect('token');

		expect(stropheSend).not.toHaveBeenCalledWith(message);
	});
});
