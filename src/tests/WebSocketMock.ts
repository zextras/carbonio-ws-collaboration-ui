/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * jsdom's WebSocket opens a real connection (wsClient, the XMPP transport): its
 * failure fires onclose at an I/O-driven time, possibly after the environment
 * teardown, and the reconnection it schedules then runs without a window. The
 * fake never connects, so only the fake timers remain, cleared after each test.
 */
export class WebSocketMock {
	static readonly CONNECTING = 0;

	static readonly OPEN = 1;

	static readonly CLOSING = 2;

	static readonly CLOSED = 3;

	url: string;

	protocol = '';

	readyState = WebSocketMock.CONNECTING;

	onopen: ((e: Event) => void) | null = null;

	onclose: ((e: CloseEvent) => void) | null = null;

	onerror: ((e: Event) => void) | null = null;

	onmessage: ((e: MessageEvent) => void) | null = null;

	send = vi.fn();

	close = vi.fn();

	addEventListener = vi.fn();

	removeEventListener = vi.fn();

	constructor(url: string | URL) {
		this.url = String(url);
	}
}
