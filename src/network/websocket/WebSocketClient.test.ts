/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import { handleChatReconnection } from './wsReconnectionHandler';
import useStore from '../../store/Store';
import { WsEventType } from '../../types/network/websocket/wsEvents';
import { chatClient } from '../chatClient/ChatClient';
import { xmppClient } from '../xmpp/XMPPClient';
// eslint-disable-next-line import/order
import { WebSocketClient } from './WebSocketClient';

// The catch-up/flip logic is unit-tested in wsReconnectionHandler.test.ts
vi.mock('./wsReconnectionHandler');

describe('WebSocketClient', () => {
	// _tryReconnection schedules a setTimeout(connect, ...) that is never cancelled; under real timers a
	// pending reconnect can fire after this file's jsdom env is torn down ("window is not defined"),
	// polluting a later test file. Fake timers here so those pending timers are discarded on teardown.
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.clearAllTimers();
		vi.useRealTimers();
	});

	test('Connect WebSocketClient generate a WebSocket', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		expect(wsClient._webSocket?.url).toEqual(`wss://${window.location.host}/services/chats/events`);
		expect(wsClient._webSocket).toBeDefined();
		expect(wsClient._webSocket?.onopen).toBeDefined();
		expect(wsClient._webSocket?.onclose).toBeDefined();
		expect(wsClient._webSocket?.onmessage).toBeDefined();
	});

	test('Disconnect WebSocketClient close the WebSocket', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient.disconnect();
		expect(wsClient._webSocket).toBeUndefined();
	});

	test('onopen event is handled resetting reconnectionTine, setting ping and setting ws status into store', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._onOpen();
		expect(wsClient._reconnectionTime).toBe(0);
		expect(wsClient._pingInterval).toBeDefined();
		expect(useStore.getState().connections.status.websocket).toBeTruthy();
	});

	test('onclose event is handled setting ws status into store', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._onClose();
		expect(useStore.getState().connections.status.websocket).toBeFalsy();
	});

	test('onmessage event is handled with PONG', () => {
		const wsClient = new WebSocketClient();
		const cancelDebounce = vi.spyOn(wsClient._disconnectionCheckFunction, 'cancel');
		wsClient.connect();
		const message = { type: WsEventType.PONG };
		wsClient._onMessage({ data: JSON.stringify(message) } as MessageEvent);
		expect(cancelDebounce).toHaveBeenCalled();
	});

	test('onmessage event is handled with a text message', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		const message = { type: WsEventType.INITIALIZATION, queueId: 'queueId' };
		wsClient._onMessage({ data: JSON.stringify(message) } as MessageEvent);
		expect(useStore.getState().session.queueId).toBe('queueId');
	});

	test('retryReconnection is called with exponential backoff', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		expect(wsClient._reconnectionTime).toBe(0);

		wsClient._tryReconnection();
		const firstReconnectionTime = wsClient._reconnectionTime;
		expect(firstReconnectionTime).toBeGreaterThanOrEqual(0);
		expect(firstReconnectionTime).toBeLessThanOrEqual(10000);

		wsClient._tryReconnection();
		const secondReconnectionTime = wsClient._reconnectionTime;
		expect(secondReconnectionTime).toBeGreaterThanOrEqual(firstReconnectionTime);
		expect(secondReconnectionTime).toBeLessThanOrEqual(firstReconnectionTime * 2 + 10000);

		wsClient._tryReconnection();
		const thirdReconnectionTime = wsClient._reconnectionTime;
		expect(thirdReconnectionTime).toBeGreaterThanOrEqual(secondReconnectionTime);
		expect(thirdReconnectionTime).toBeLessThanOrEqual(secondReconnectionTime * 2 + 10000);
	});

	test('Reconnection timer limit is 5 minutes', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._reconnectionTime = 1000 * 60 * 2;
		wsClient._tryReconnection();
		wsClient._tryReconnection();
		wsClient._tryReconnection();

		expect(wsClient._reconnectionTime).toBeLessThanOrEqual(1000 * 60 * 5 + 10000);
	});

	test('A re-connection triggers the chat catch-up, the first connection does not', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();

		wsClient._onOpen();
		expect(handleChatReconnection).not.toHaveBeenCalled();

		// A drop armed the exponential backoff: the next open is a RE-connection
		wsClient._reconnectionTime = 4000;
		wsClient._onOpen();
		// The gate value predates the sub-protocol realignment (no version here)
		expect(handleChatReconnection).toHaveBeenCalledWith(false);
	});

	test('A re-connection whose random backoff is 0 still triggers the chat catch-up', () => {
		vi.spyOn(Math, 'random').mockReturnValue(0);
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._onOpen();

		wsClient._onClose();
		wsClient._onOpen();

		expect(handleChatReconnection).toHaveBeenCalledTimes(1);
	});

	test('The first connection after a failed attempt is not a re-connection', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();

		wsClient._onClose();
		wsClient._onOpen();

		expect(handleChatReconnection).not.toHaveBeenCalled();
	});

	test('A re-connection reports the stack the chat booted on when a REST call has already renegotiated the version', () => {
		useStore.getState().setApiVersion('1.6.16');
		vi.spyOn(xmppClient, 'connect').mockImplementation(() => undefined);
		chatClient.connect('token');
		const wsClient = new WebSocketClient();
		wsClient.connect();
		// The backend moved to 2.0.0: a REST call got a 422 and realigned the version before the socket reopened
		useStore.getState().setApiVersion('2.0.0');
		wsClient._webSocket = { ...wsClient._webSocket, protocol: '2.0.0' } as WebSocket;

		wsClient._hasConnected = true;
		wsClient._onOpen();

		expect(handleChatReconnection).toHaveBeenLastCalledWith(false);
	});

	test('Set apiVersion on store when selected protocol is different from session apiVersion', () => {
		const wsClient = new WebSocketClient();
		useStore.getState().setApiVersion('1.6.0');
		wsClient.connect();
		wsClient._webSocket = {
			...wsClient._webSocket,
			protocol: '1.6.1'
		} as WebSocket;
		wsClient._onOpen();
		expect(useStore.getState().session.apiVersion).toBe('1.6.1');
	});
});
