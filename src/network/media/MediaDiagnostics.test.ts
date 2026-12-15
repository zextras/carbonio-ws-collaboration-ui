/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionState,
	DisconnectReason,
	LogLevel,
	Room,
	RoomEvent,
	setLogExtension,
	Track
} from 'livekit-client';

import MediaDiagnostics, {
	FLUSH_INTERVAL_MS,
	HEARTBEAT_MS,
	KEEPALIVE_BUDGET_BYTES,
	MAX_BATCH_BYTES,
	MAX_BUFFERED_EVENTS,
	MAX_RETRY_DELAY_MS,
	MAX_TEXT_LENGTH,
	redact,
	redactText
} from './MediaDiagnostics';
import { mockSendKeepaliveAPI } from '../../utils/__mocks__/FetchUtils';
import { ResponseError } from '../../utils/FetchUtils';
import { MediaDiagnosticEvent } from '../apis/MeetingsApi';

vi.mock('../../utils/FetchUtils');

const meetingId = 'meetingId';
const endpoint = `meetings/${meetingId}/media/diagnostics`;
const jwt =
	'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1c2VyIiwidmlkZW8iOnsicm9vbSI6Im0ifX0.c2lnbmF0dXJl';
const signallingUrl = `wss://mail.example.com/rtc/v1?access_token=${jwt}&auto_subscribe=1&sdk=js`;

const recorders: MediaDiagnostics[] = [];

const startRecorder = (): MediaDiagnostics => {
	const recorder = new MediaDiagnostics(meetingId);
	recorders.push(recorder);
	return recorder;
};

const sentBatches = (): MediaDiagnosticEvent[][] =>
	mockSendKeepaliveAPI.mock.calls.map(
		([, body]) => (body as { events: MediaDiagnosticEvent[] }).events
	);

const sentEvents = (): MediaDiagnosticEvent[] => sentBatches().flat();

const sentKinds = (): string[] => sentEvents().map(({ kind }) => kind);

const sentEvent = (kind: string): MediaDiagnosticEvent | undefined =>
	sentEvents().find((event) => event.kind === kind);

const flushNow = async (): Promise<void> => {
	await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS);
};

const inSequence = (times: number, step: (index: number) => Promise<void>): Promise<void> =>
	Array.from({ length: times }).reduce<Promise<void>>(
		(previous, _, index) => previous.then(() => step(index)),
		Promise.resolve()
	);

const flushRepeatedly = (times: number): Promise<void> => inSequence(times, flushNow);

const useManualClock = (): void => {
	vi.useFakeTimers({ shouldAdvanceTime: false });
	onTestFinished(() => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
	});
};

const redacted = '<redacted>';

const redactedUrl = `wss://mail.example.com/rtc/v1?${redacted}`;

const trackNotFound = 2;

const bytesOf = (value: unknown): number =>
	new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).length;

const sdp = [
	'v=0',
	'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
	's=-',
	't=0 0',
	'a=group:BUNDLE 0',
	'm=audio 9 UDP/TLS/RTP/SAVPF 111',
	'c=IN IP4 0.0.0.0',
	'a=ice-ufrag:8hhY',
	'a=ice-pwd:asd88fgpdd777uzjYhagZg',
	'a=fingerprint:sha-256 49:66:12:17:0D:1C:91:AE:57:4C:C6:36:DD:D5:97:D2:7D:62:C9:9A:7F:B9:A3:F4:70:03:E7:43:91:73:23:5A',
	'a=candidate:842163049 1 udp 1677729535 93.184.216.34 59142 typ srflx raddr 192.168.1.10 rport 59142 generation 0',
	''
].join('\r\n');

const candidate =
	'candidate:842163049 1 udp 1677729535 93.184.216.34 59142 typ srflx raddr 192.168.1.10 rport 59142';

const turnCredential = 'KZ0k8m6Q1u3+V3h3o0Hc9yq2b1E=';

const turnServer = {
	urls: ['turn:93.184.216.34:3478?transport=udp'],
	username: '1734300000:guest',
	credential: turnCredential
};

let logExtension: Parameters<typeof setLogExtension>[0] | undefined;

beforeAll(() => {
	new MediaDiagnostics('installing').stop();
	logExtension = vi.mocked(setLogExtension).mock.calls[0]?.[0];
});

afterEach(() => {
	recorders.splice(0).forEach((recorder) => recorder.stop());
	vi.mocked(mockSendKeepaliveAPI).mockImplementation(() => Promise.resolve());
});

describe('Diagnostics redaction', () => {
	test('drops the query of a URL, where the signalling URL carries the access token', () => {
		const redacted = redactText(`could not connect to ${signallingUrl} after 3 attempts`);
		expect(redacted).toBe(`could not connect to ${redactedUrl} after 3 attempts`);
		expect(redacted).not.toContain(jwt);
		expect(redacted).not.toContain('access_token');
	});

	test('drops a token parameter that is not part of a full URL', () => {
		expect(redactText(`/rtc/v1?access_token=${jwt}`)).not.toContain(jwt);
		expect(redactText('validate?token=abc&x=1')).toBe('validate?token=<redacted>&x=1');
	});

	test('drops a bare JWT and long opaque strings', () => {
		expect(redactText(`token ${jwt} rejected`)).toBe('token <redacted> rejected');
		expect(redactText(`key ${'A'.repeat(48)} used`)).toBe('key <redacted> used');
	});

	test('keeps ordinary text, identifiers and LiveKit sids', () => {
		const text = 'track TR_AMkVzXq2b3 of PA_x7Yd9 not bound after timeout (meeting 0f6c1d2e-8a4b)';
		expect(redactText(text)).toBe(text);
	});

	test('drops values whose key names a credential, at any depth', () => {
		expect(
			redact({
				token: 'short',
				nested: { accessToken: 'abc', Authorization: 'Bearer x', state: 'connected' },
				list: [{ password: 'p' }]
			})
		).toStrictEqual({
			token: redacted,
			nested: { accessToken: redacted, Authorization: redacted, state: 'connected' },
			list: [{ password: redacted }]
		});
	});

	test('keeps the name and a redacted message of an error', () => {
		expect(redact({ error: new TypeError(`failed ${signallingUrl}`) })).toStrictEqual({
			error: { name: 'TypeError', message: `failed ${redactedUrl}` }
		});
	});

	test('caps long text and deep objects', () => {
		expect(redactText('a '.repeat(MAX_TEXT_LENGTH))).toHaveLength(MAX_TEXT_LENGTH);
		expect(redact({ a: { b: { c: { d: 1 } } } })).toStrictEqual({ a: { b: { c: '<nested>' } } });
		expect(redact({ list: Array.from({ length: 30 }, (_, i) => i) })).toStrictEqual({
			list: Array.from({ length: 20 }, (_, i) => i)
		});
	});

	test('leaves out functions, which own fields of LiveKit objects often are', () => {
		expect(redact({ state: 'connected', handler: () => 'source' })).toStrictEqual({
			state: 'connected',
			handler: undefined
		});
	});

	test('replaces any text that carries an SDP with its size, raw or JSON-encoded', () => {
		expect(redactText(sdp)).toBe(`[sdp redacted, ${bytesOf(sdp)} bytes]`);
		const logged = `unable to set offer ${JSON.stringify({ sdp })}`;
		expect(redactText(logged)).toBe(`[sdp redacted, ${bytesOf(logged)} bytes]`);
	});

	test('drops SDP, ICE and TURN values by key, and keeps keys that only contain those letters', () => {
		expect(
			redact({
				fields: { error: 'failed', sdp, mungedSdp: sdp, remoteSdp: { type: 'offer', sdp } },
				iceServers: [turnServer],
				candidate,
				usernameFragment: '8hhY',
				url: signallingUrl,
				deviceId: 'mic1',
				service: 'videoserver',
				choice: 'ok'
			})
		).toStrictEqual({
			fields: { error: 'failed', sdp: redacted, mungedSdp: redacted, remoteSdp: redacted },
			iceServers: redacted,
			candidate: redacted,
			usernameFragment: redacted,
			url: redacted,
			deviceId: 'mic1',
			service: 'videoserver',
			choice: 'ok'
		});
	});

	test('drops ICE credentials, fingerprints and candidate addresses from text, keeping the candidate type', () => {
		expect(redactText('Failed to parse: a=ice-ufrag:8hhY a=ice-pwd:asd88fgpdd777uzjYhagZg')).toBe(
			'Failed to parse: a=ice-ufrag:<redacted> a=ice-pwd:<redacted>'
		);
		expect(redactText(`bad a=fingerprint:sha-256 49:66:12:17:0D:1C:91:AE:57:4C`)).toBe(
			'bad a=fingerprint:<redacted>'
		);
		expect(redactText(`ICE ${candidate}`)).toBe('ICE candidate:<redacted> typ srflx');
		expect(redactText(`a=${candidate}\r\na=end-of-candidates`)).toBe(
			'a=candidate:<redacted> typ srflx\r\na=end-of-candidates'
		);
	});

	test('drops a TURN credential written as text and IP addresses, keeping times and versions', () => {
		const redactedTurn = redactText(JSON.stringify(turnServer));
		expect(redactedTurn).toBe(
			'{"urls":["turn:<ip>:3478?transport=udp"],"username":"<redacted>","credential":"<redacted>"}'
		);
		expect(redactText(`credential ${turnCredential} refused`)).toBe(
			'credential <redacted> refused'
		);
		expect(redactText('relay 93.184.216.34:3478 from 192.168.1.10')).toBe(
			'relay <ip>:3478 from <ip>'
		);
		expect(redactText('host 2001:db8::1 and fe80::1ff:fe23:4567:890a')).toBe('host <ip> and <ip>');
		const kept = 'at 10:20:30 on Chrome/131.0.0.0 Safari/537.36';
		expect(redactText(kept)).toBe(kept);
	});

	test('keeps the status and reason LiveKit errors carry', () => {
		const timeout = Object.assign(new Error('publishing rejected as engine not connected'), {
			name: 'PublishTrackError',
			status: 408
		});
		const refused = Object.assign(new Error('could not establish signal connection'), {
			name: 'ConnectionError',
			reasonName: 'ServerUnreachable'
		});
		expect(redact({ timeout, refused })).toStrictEqual({
			timeout: {
				name: 'PublishTrackError',
				message: 'publishing rejected as engine not connected',
				status: 408
			},
			refused: {
				name: 'ConnectionError',
				message: 'could not establish signal connection',
				reason: 'ServerUnreachable'
			}
		});
	});
});

describe('Diagnostics batching', () => {
	test('posts the events of a period in one batch to the meeting diagnostics endpoint', async () => {
		const recorder = startRecorder();
		recorder.record('first', { n: 1 });
		recorder.record('second', { n: 2 });
		expect(mockSendKeepaliveAPI).not.toHaveBeenCalled();

		await flushNow();

		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(1);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledWith(endpoint, { events: expect.any(Array) });
		expect(sentKinds()).toStrictEqual(['session', 'first', 'second']);
		expect(sentEvent('session')?.data).toStrictEqual({ userAgent: navigator.userAgent });
		expect(sentEvent('first')).toStrictEqual({
			ts: expect.any(Number),
			kind: 'first',
			data: { n: 1 }
		});
	});

	test('records what it is given redacted', async () => {
		startRecorder().record('connectFailed', { url: signallingUrl, token: jwt });
		await flushNow();
		expect(JSON.stringify(sentEvents())).not.toContain(jwt);
		expect(sentEvent('connectFailed')?.data).toStrictEqual({
			url: redacted,
			token: redacted
		});
	});

	test('keeps every batch under the size cap and sends one batch at a time', async () => {
		const recorder = startRecorder();
		let release: () => void = () => undefined;
		vi.mocked(mockSendKeepaliveAPI).mockImplementationOnce(
			() =>
				new Promise<void>((resolve) => {
					release = resolve;
				})
		);
		for (let i = 0; i < 100; i += 1) recorder.record('log', { message: 'x '.repeat(200), i });

		await flushNow();
		recorder.record('whileSending');
		await flushNow();
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(1);

		release();
		await flushRepeatedly(10);

		const batches = sentBatches();
		expect(batches.length).toBeGreaterThan(1);
		batches.forEach((events) =>
			expect(new TextEncoder().encode(JSON.stringify({ events })).length).toBeLessThanOrEqual(
				MAX_BATCH_BYTES
			)
		);
		expect(sentEvents().filter(({ kind }) => kind === 'log')).toHaveLength(100);
		expect(sentKinds()).toContain('whileSending');
	});

	test('sends an event larger than a batch as a truncated marker', async () => {
		const rows = Array.from({ length: 20 }, () =>
			Array.from({ length: 20 }, () => 'y '.repeat(250))
		);
		startRecorder().record('huge', { rows });
		await flushRepeatedly(2);
		expect(sentEvent('huge')).toStrictEqual({
			ts: expect.any(Number),
			kind: 'huge',
			data: { truncated: true }
		});
	});

	test('drops the oldest events beyond the buffer cap and says how many', async () => {
		const recorder = startRecorder();
		for (let i = 0; i < MAX_BUFFERED_EVENTS + 5; i += 1) recorder.record('event', { i });
		await flushRepeatedly(20);
		expect(sentEvents()[0]).toStrictEqual({
			ts: expect.any(Number),
			kind: 'dropped',
			data: { count: 6 }
		});
		expect(sentKinds()).not.toContain('session');
		expect(sentEvent('event')?.data).toStrictEqual({ i: 5 });
	});

	test.each([400, 401, 403, 404, 413])(
		'a batch refused with %i stops the recorder for the session',
		async (status) => {
			vi.mocked(mockSendKeepaliveAPI).mockRejectedValue(new ResponseError(status));
			const recorder = startRecorder();
			recorder.record('event');
			await flushNow();
			recorder.record('later');
			window.dispatchEvent(new Event('pagehide'));
			await vi.advanceTimersByTimeAsync(MAX_RETRY_DELAY_MS * 2);
			recorder.stop();
			expect(mockSendKeepaliveAPI).toHaveBeenCalledOnce();
		}
	);

	test.each([
		['a network error', new TypeError('Failed to fetch')],
		['429', new ResponseError(429)],
		['500', new ResponseError(500)],
		['503', new ResponseError(503)]
	])('a batch that fails with %s is sent again ahead of the events after it', async (_, reason) => {
		useManualClock();
		vi.mocked(mockSendKeepaliveAPI).mockRejectedValueOnce(reason);
		const recorder = startRecorder();
		recorder.record('first');
		await flushNow();
		recorder.record('second');
		await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 2);
		expect(sentBatches()).toHaveLength(2);
		expect(sentBatches()[1].map(({ kind }) => kind)).toStrictEqual([
			'session',
			'first',
			'second',
			'heartbeat'
		]);
	});

	test('backs off exponentially, up to a minute, while the endpoint keeps failing', async () => {
		useManualClock();
		vi.mocked(mockSendKeepaliveAPI).mockRejectedValue(new ResponseError(503));
		startRecorder();
		const attempts: number[] = [];
		const after = async (ms: number): Promise<void> => {
			await vi.advanceTimersByTimeAsync(ms - 1);
			attempts.push(mockSendKeepaliveAPI.mock.calls.length);
			await vi.advanceTimersByTimeAsync(1);
			attempts.push(mockSendKeepaliveAPI.mock.calls.length);
		};
		await after(FLUSH_INTERVAL_MS);
		await after(FLUSH_INTERVAL_MS * 2);
		await after(FLUSH_INTERVAL_MS * 4);
		await after(MAX_RETRY_DELAY_MS);
		await after(MAX_RETRY_DELAY_MS);
		expect(attempts).toStrictEqual([0, 1, 1, 2, 2, 3, 3, 4, 4, 5]);
	});

	test('waits as long as Retry-After asks before sending again', async () => {
		useManualClock();
		vi.mocked(mockSendKeepaliveAPI).mockRejectedValueOnce(new ResponseError(429, 45_000));
		startRecorder();
		await flushNow();
		await vi.advanceTimersByTimeAsync(45_000 - 1);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledOnce();
		await vi.advanceTimersByTimeAsync(1);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(2);
	});

	test('a success after failures goes back to the regular period', async () => {
		useManualClock();
		vi.mocked(mockSendKeepaliveAPI)
			.mockRejectedValueOnce(new ResponseError(503))
			.mockRejectedValueOnce(new ResponseError(503));
		const recorder = startRecorder();
		await vi.advanceTimersByTimeAsync(
			FLUSH_INTERVAL_MS + FLUSH_INTERVAL_MS * 2 + FLUSH_INTERVAL_MS * 4
		);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(3);
		recorder.record('next');
		await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS - 1);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(3);
		await vi.advanceTimersByTimeAsync(1);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(4);
	});

	test('keeps the latest events within the buffer cap while the endpoint is down', async () => {
		useManualClock();
		vi.mocked(mockSendKeepaliveAPI).mockRejectedValueOnce(new ResponseError(503));
		const recorder = startRecorder();
		const extra = 50;
		for (let i = 0; i < MAX_BUFFERED_EVENTS + extra; i += 1) recorder.record('event', { i });
		await flushNow();
		await vi.advanceTimersByTimeAsync(FLUSH_INTERVAL_MS * 2);
		const heartbeats = 1;
		const recorded = 1 + MAX_BUFFERED_EVENTS + extra + heartbeats;
		expect(sentBatches()[1][0]).toStrictEqual({
			ts: expect.any(Number),
			kind: 'dropped',
			data: { count: recorded - MAX_BUFFERED_EVENTS }
		});
		expect(sentBatches()[1][1]).toMatchObject({ kind: 'event', data: { i: extra + heartbeats } });
		await flushRepeatedly(5);
		expect(sentKinds()).toContain('heartbeat');
		expect(sentEvents().findLast(({ kind }) => kind === 'event')?.data).toStrictEqual({
			i: MAX_BUFFERED_EVENTS + extra - 1
		});
	});

	test('a page leave keeps the keepalive requests in flight within the browser budget', async () => {
		const pending: Array<() => void> = [];
		vi.mocked(mockSendKeepaliveAPI).mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					pending.push(resolve);
				})
		);
		const recorder = startRecorder();
		for (let i = 0; i < 400; i += 1) recorder.record('log', { message: 'x '.repeat(250), i });
		await flushNow();
		window.dispatchEvent(new Event('pagehide'));
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		document.dispatchEvent(new Event('freeze'));
		const inFlight = (): number =>
			mockSendKeepaliveAPI.mock.calls.reduce((total, [, body]) => total + bytesOf(body), 0);
		expect(KEEPALIVE_BUDGET_BYTES).toBeLessThan(64 * 1024);
		expect(mockSendKeepaliveAPI.mock.calls.length).toBeGreaterThan(1);
		expect(inFlight()).toBeLessThanOrEqual(KEEPALIVE_BUDGET_BYTES);

		const sent = mockSendKeepaliveAPI.mock.calls.length;
		pending.splice(0).forEach((resolve) => resolve());
		await vi.advanceTimersByTimeAsync(0);
		document.dispatchEvent(new Event('freeze'));
		expect(mockSendKeepaliveAPI.mock.calls.length).toBeGreaterThan(sent);
		const later = mockSendKeepaliveAPI.mock.calls
			.slice(sent)
			.reduce((total, [, body]) => total + bytesOf(body), 0);
		expect(later).toBeLessThanOrEqual(KEEPALIVE_BUDGET_BYTES);
	});

	test('stop sends what is left at once, removes its listeners and records nothing more', async () => {
		const recorder = startRecorder();
		recorder.record('last');
		recorder.stop();
		expect(sentKinds()).toStrictEqual(['session', 'last', 'stopped']);

		recorder.record('late');
		window.dispatchEvent(new Event('pagehide'));
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(1);
	});
});

describe('Diagnostics page lifecycle', () => {
	test('a heartbeat marks the session alive, so a crash shows up as a missing tail', async () => {
		startRecorder();
		await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 2);
		await flushNow();
		expect(sentKinds().filter((kind) => kind === 'heartbeat')).toHaveLength(2);
		expect(sentEvent('heartbeat')?.data).toStrictEqual({ visibility: 'visible' });
	});

	test('pagehide is recorded and sent without waiting for the period', () => {
		startRecorder();
		window.dispatchEvent(new Event('pagehide'));
		expect(sentKinds()).toStrictEqual(['session', 'pagehide']);
	});

	test('a hidden page sends at once, a visible one waits for the period', () => {
		startRecorder();
		document.dispatchEvent(new Event('visibilitychange'));
		expect(mockSendKeepaliveAPI).not.toHaveBeenCalled();

		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		expect(sentKinds()).toStrictEqual(['session', 'visibility', 'visibility']);
		expect(sentEvents()[2].data).toStrictEqual({ state: 'hidden' });
	});

	test('a frozen page sends at once and records the resume', async () => {
		startRecorder();
		document.dispatchEvent(new Event('freeze'));
		expect(sentKinds()).toStrictEqual(['session', 'freeze']);
		document.dispatchEvent(new Event('resume'));
		await flushNow();
		expect(sentKinds()).toStrictEqual(['session', 'freeze', 'resume']);
	});
});

describe('Diagnostics of the room', () => {
	type EmittingRoom = Room & { emit: (event: RoomEvent, ...args: unknown[]) => boolean };

	const watchedRoom = (): EmittingRoom => {
		const room = new Room();
		startRecorder().watch(room);
		return room as EmittingRoom;
	};

	test('records connection changes with the room and participant ids', async () => {
		const room = watchedRoom();
		room.localParticipant.identity = 'userId';
		room.emit(RoomEvent.ConnectionStateChanged, ConnectionState.Connecting);
		room.emit(RoomEvent.Connected);
		room.emit(RoomEvent.SignalReconnecting);
		room.emit(RoomEvent.Reconnecting);
		room.emit(RoomEvent.Reconnected);
		room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
		await flushNow();
		expect(sentKinds()).toStrictEqual([
			'session',
			'connectionState',
			'signalReconnecting',
			'reconnecting',
			'reconnected',
			'disconnected',
			'connected'
		]);
		expect(sentEvent('connectionState')?.data).toStrictEqual({ state: 'connecting' });
		expect(sentEvent('disconnected')?.data).toStrictEqual({ reason: 'SIGNAL_CLOSE' });
		expect(sentEvent('connected')?.data).toStrictEqual({
			roomSid: 'RM_room',
			participantSid: 'PA_local',
			identity: 'userId'
		});
	});

	test('records subscription and device failures', async () => {
		const room = watchedRoom();
		room.emit(RoomEvent.TrackSubscriptionFailed, 'TR_remote', { identity: 'other' }, trackNotFound);
		const denied = new Error('Permission denied');
		denied.name = 'NotAllowedError';
		room.emit(RoomEvent.MediaDevicesError, denied, 'videoinput');
		await flushNow();
		expect(sentEvent('trackSubscriptionFailed')?.data).toStrictEqual({
			trackSid: 'TR_remote',
			participant: 'other',
			reason: trackNotFound
		});
		expect(sentEvent('mediaDevicesError')?.data).toStrictEqual({
			kind: 'videoinput',
			failure: 'PermissionDenied',
			error: { name: 'NotAllowedError', message: 'Permission denied' }
		});
	});

	test('records local publications and remote subscriptions', async () => {
		const room = watchedRoom();
		room.emit(RoomEvent.LocalTrackPublished, {
			source: Track.Source.Camera,
			trackSid: 'TR_cam',
			isMuted: false
		});
		room.emit(RoomEvent.LocalTrackUnpublished, { source: Track.Source.Camera, trackSid: 'TR_cam' });
		room.emit(RoomEvent.ParticipantConnected, { identity: 'other' });
		room.emit(
			RoomEvent.TrackSubscribed,
			{ source: Track.Source.Microphone, sid: 'TR_mic' },
			{},
			{ identity: 'other' }
		);
		room.emit(
			RoomEvent.TrackUnsubscribed,
			{ source: Track.Source.Microphone, sid: 'TR_mic' },
			{},
			{ identity: 'other' }
		);
		room.emit(RoomEvent.ParticipantDisconnected, { identity: 'other' });
		await flushNow();
		expect(sentEvents().slice(1)).toStrictEqual([
			{
				ts: expect.any(Number),
				kind: 'localTrackPublished',
				data: { source: 'camera', trackSid: 'TR_cam', muted: false }
			},
			{
				ts: expect.any(Number),
				kind: 'localTrackUnpublished',
				data: { source: 'camera', trackSid: 'TR_cam' }
			},
			{ ts: expect.any(Number), kind: 'participantConnected', data: { participant: 'other' } },
			{
				ts: expect.any(Number),
				kind: 'trackSubscribed',
				data: { participant: 'other', source: 'microphone', trackSid: 'TR_mic' }
			},
			{
				ts: expect.any(Number),
				kind: 'trackUnsubscribed',
				data: { participant: 'other', source: 'microphone', trackSid: 'TR_mic' }
			},
			{ ts: expect.any(Number), kind: 'participantDisconnected', data: { participant: 'other' } }
		]);
	});
});

describe('Diagnostics of the LiveKit log', () => {
	test('the LiveKit log extension is installed once for every recorder', () => {
		startRecorder();
		startRecorder();
		expect(logExtension).toEqual(expect.any(Function));
		expect(setLogExtension).not.toHaveBeenCalled();
	});

	test('records LiveKit warnings and errors redacted, and ignores the rest', async () => {
		startRecorder();
		logExtension?.(LogLevel.info, 'connecting', { url: signallingUrl });
		logExtension?.(LogLevel.warn, 'track not bound after timeout', { trackSid: 'TR_x' });
		logExtension?.(LogLevel.error, `websocket error ${signallingUrl}`, { token: jwt });
		await flushNow();
		expect(sentKinds()).toStrictEqual(['session', 'livekitWarn', 'livekitError']);
		expect(sentEvent('livekitWarn')?.data).toStrictEqual({
			message: 'track not bound after timeout',
			context: { trackSid: 'TR_x' }
		});
		expect(sentEvent('livekitError')?.data).toStrictEqual({
			message: `websocket error ${redactedUrl}`,
			context: { token: redacted }
		});
	});

	test('a stopped recorder no longer receives the LiveKit log', async () => {
		const stopped = startRecorder();
		stopped.stop();
		const active = startRecorder();
		logExtension?.(LogLevel.warn, 'late warning');
		active.stop();
		expect(sentBatches()).toHaveLength(2);
		expect(sentBatches()[0].map(({ kind }) => kind)).toStrictEqual(['session', 'stopped']);
		expect(sentBatches()[1].map(({ kind }) => kind)).toStrictEqual([
			'session',
			'livekitWarn',
			'stopped'
		]);
	});
});
