/*
 * SPDX-FileCopyrightText: 2024 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import useStore from '../../store/Store';
import { WsEventType } from '../../types/network/websocket/wsEvents';
// eslint-disable-next-line import/order
import { WebSocketClient } from './WebSocketClient';

describe('WebSocketClient', () => {
	test('Connect WebSocketClient generate a WebSocket', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		expect(wsClient._webSocket?.url).toEqual(
			`wss://${window.location.hostname}/services/chats/events`
		);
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

	test('onopen event is handled setting ping and setting ws status into store', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._onOpen();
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

	test('WebsocketConnected resets the reconnection backoff', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._reconnectionTime = 40000;
		const message = { type: WsEventType.INITIALIZATION, queueId: 'queueId' };
		wsClient._onMessage({ data: JSON.stringify(message) } as MessageEvent);
		expect(wsClient._reconnectionTime).toBe(0);
	});

	test('A socket closed by the server right after opening keeps the reconnection backoff', () => {
		const wsClient = new WebSocketClient();
		wsClient.connect();
		wsClient._reconnectionTime = 40000;
		wsClient._onOpen();
		wsClient._onClose();
		// Resetting on open would reconnect at once, in a loop, while the server keeps closing
		expect(wsClient._reconnectionTime).toBeGreaterThanOrEqual(80000);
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
