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
	MAX_BATCH_BYTES,
	MAX_BUFFERED_EVENTS,
	MAX_FAILED_FLUSHES,
	MAX_TEXT_LENGTH,
	redact,
	redactText
} from './MediaDiagnostics';
import { mockSendKeepaliveAPI } from '../../utils/__mocks__/FetchUtils';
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

const redacted = '<redacted>';

const redactedUrl = `wss://mail.example.com/rtc/v1?${redacted}`;

const trackNotFound = 2;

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
			url: redactedUrl,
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

	test('gives up after repeated failures without surfacing an error', async () => {
		vi.mocked(mockSendKeepaliveAPI).mockImplementation(() =>
			Promise.reject(new Error('Controlled error: 404'))
		);
		const recorder = startRecorder();
		await inSequence(MAX_FAILED_FLUSHES + 2, (i) => {
			recorder.record('event', { i });
			return flushNow();
		});
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(MAX_FAILED_FLUSHES);
		recorder.stop();
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(MAX_FAILED_FLUSHES);
	});

	test('a success resets the failure count', async () => {
		vi.mocked(mockSendKeepaliveAPI)
			.mockImplementationOnce(() => Promise.reject(new Error('Controlled error')))
			.mockImplementationOnce(() => Promise.reject(new Error('Controlled error')));
		const recorder = startRecorder();
		await inSequence(MAX_FAILED_FLUSHES + 2, (i) => {
			recorder.record('event', { i });
			return flushNow();
		});
		expect(mockSendKeepaliveAPI).toHaveBeenCalledTimes(MAX_FAILED_FLUSHES + 2);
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
