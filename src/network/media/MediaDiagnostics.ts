/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionState,
	DisconnectReason,
	LocalTrackPublication,
	LogLevel,
	MediaDeviceFailure,
	Participant,
	RemoteParticipant,
	RemoteTrack,
	Room,
	RoomEvent,
	setLogExtension
} from 'livekit-client';

import { MediaDiagnosticEvent, sendMediaDiagnostics } from '../apis/MeetingsApi';

export const FLUSH_INTERVAL_MS = 10_000;

export const HEARTBEAT_MS = 20_000;

export const MAX_BATCH_BYTES = 16 * 1024;

export const MAX_BUFFERED_EVENTS = 500;

export const MAX_TEXT_LENGTH = 512;

export const MAX_RETRY_DELAY_MS = 60_000;

// Browsers refuse keepalive requests beyond 64 KiB of bodies in flight
export const KEEPALIVE_BUDGET_BYTES = 60 * 1024;

const GIVE_UP_STATUSES = new Set([400, 401, 403, 404, 413]);

const REDACTED = '<redacted>';

const MAX_DEPTH = 3;

const MAX_ITEMS = 20;

const SECRET_KEY =
	/token|secret|passw|credential|authorization|cookie|signature|sdp|candidate|fingerprint|ufrag|username/i;

const SECRET_KEY_WORDS = new Set(['ice', 'pwd', 'url', 'urls']);

const SDP = /(?:^|[\n"']|\\n)v=0(?:\r?\n|\\r\\n|\\n)/;

const URL_WITH_QUERY = /([a-z][\w+.-]*:\/\/[^\s?#"'<>]*)\?[^\s#"'<>]*/gi;

const SECRET_PARAM = /([?&;](?:access_token|token|auth|key|sig|signature)=)[^&\s#"'<>]*/gi;

const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;

const ICE_CREDENTIAL = /(a=ice-(?:pwd|ufrag):)[^\s"\\]+/g;

const FINGERPRINT = /(a=fingerprint:)[^\r\n"\\]+/g;

const CANDIDATE = /candidate:[^\r\n"\\]+/g;

const SECRET_JSON_FIELD =
	/("[\w-]*(?:credential|username|password|passwd|pwd|ufrag|token|secret)[\w-]*"\s*:\s*)"[^"]*"/gi;

const BASE64_PADDED = /[A-Za-z\d+/]{20,}={1,2}/g;

const IPV4 =
	/(?<![A-Za-z]\w*\/)(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\w.])/g;

const IPV6 = /(?<![\w:])[\da-f]{0,4}(?::[\da-f]{0,4}){2,7}(?![\w:])/gi;

const OPAQUE = /[\w+/=-]{40,}/g;

const isIpv6 = (text: string): boolean =>
	text.includes('::') || text.split(':').length > 4 || /[a-f]/i.test(text);

const redactCandidate = (text: string): string => {
	const type = /\btyp (\w+)/.exec(text)?.[1];
	return type ? `candidate:${REDACTED} typ ${type}` : `candidate:${REDACTED}`;
};

export const redactText = (text: string): string => {
	if (SDP.test(text)) return `[sdp redacted, ${new TextEncoder().encode(text).length} bytes]`;
	return text
		.replace(URL_WITH_QUERY, `$1?${REDACTED}`)
		.replace(SECRET_PARAM, `$1${REDACTED}`)
		.replace(JWT, REDACTED)
		.replace(ICE_CREDENTIAL, `$1${REDACTED}`)
		.replace(FINGERPRINT, `$1${REDACTED}`)
		.replace(CANDIDATE, redactCandidate)
		.replace(SECRET_JSON_FIELD, `$1"${REDACTED}"`)
		.replace(BASE64_PADDED, REDACTED)
		.replace(IPV4, '<ip>')
		.replace(IPV6, (match) => (isIpv6(match) ? '<ip>' : match))
		.replace(OPAQUE, REDACTED)
		.slice(0, MAX_TEXT_LENGTH);
};

const isSecretKey = (key: string): boolean =>
	SECRET_KEY.test(key) ||
	key
		.replace(/([a-z\d])([A-Z])/g, '$1 $2')
		.toLowerCase()
		.split(/[^a-z\d]+/)
		.some((word) => SECRET_KEY_WORDS.has(word));

const redactError = (error: Error): Record<string, unknown> => {
	const { status, reasonName } = error as Error & { status?: unknown; reasonName?: unknown };
	return {
		name: error.name,
		message: redactText(error.message),
		...(typeof status === 'number' && { status }),
		...(typeof reasonName === 'string' && { reason: reasonName })
	};
};

export const redact = (value: unknown, depth = 0): unknown => {
	if (typeof value === 'string') return redactText(value);
	if (value === null || value === undefined) return value;
	if (typeof value === 'number' || typeof value === 'boolean') return value;
	if (typeof value === 'function') return undefined;
	if (value instanceof Error) return redactError(value);
	if (typeof value !== 'object') return redactText(String(value));
	if (depth >= MAX_DEPTH) return '<nested>';
	if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map((item) => redact(item, depth + 1));
	return Object.fromEntries(
		Object.entries(value)
			.slice(0, MAX_ITEMS)
			.map(([key, item]) => [key, isSecretKey(key) ? REDACTED : redact(item, depth + 1)])
	);
};

const byteLength = (value: unknown): number =>
	new TextEncoder().encode(JSON.stringify(value)).length;

const ENVELOPE_BYTES = byteLength({ events: [] });

const recorders = new Set<MediaDiagnostics>();

let logExtensionInstalled = false;

const installLogExtension = (): void => {
	if (logExtensionInstalled) return;
	logExtensionInstalled = true;
	setLogExtension((level, message, context) => {
		if (level < LogLevel.warn) return;
		const kind = level >= LogLevel.error ? 'livekitError' : 'livekitWarn';
		recorders.forEach((recorder) => recorder.record(kind, { message, context }));
	});
};

export default class MediaDiagnostics {
	private readonly meetingId: string;

	private buffer: MediaDiagnosticEvent[] = [];

	private dropped = 0;

	private sending = false;

	private inFlightBytes = 0;

	private failures = 0;

	private retryAfterMs: number | undefined;

	private stopped = false;

	private flushTimer: ReturnType<typeof setTimeout> | undefined;

	private readonly heartbeatTimer: ReturnType<typeof setInterval>;

	constructor(meetingId: string) {
		this.meetingId = meetingId;
		installLogExtension();
		recorders.add(this);
		this.record('session', { userAgent: navigator.userAgent });
		window.addEventListener('pagehide', this.onPageHide);
		document.addEventListener('visibilitychange', this.onVisibilityChange);
		document.addEventListener('freeze', this.onFreeze);
		document.addEventListener('resume', this.onResume);
		this.heartbeatTimer = setInterval(
			() => this.record('heartbeat', { visibility: document.visibilityState }),
			HEARTBEAT_MS
		);
	}

	record(kind: string, data?: Record<string, unknown>): void {
		if (this.stopped) return;
		const event: MediaDiagnosticEvent = { ts: Date.now(), kind };
		if (data) event.data = redact(data) as Record<string, unknown>;
		this.buffer.push(event);
		this.trimBuffer();
		this.scheduleFlush();
	}

	private trimBuffer(): void {
		while (this.buffer.length > MAX_BUFFERED_EVENTS) {
			this.buffer.shift();
			this.dropped += 1;
		}
	}

	watch(room: Room): void {
		room
			.on(RoomEvent.ConnectionStateChanged, (state: ConnectionState) =>
				this.record('connectionState', { state })
			)
			.on(RoomEvent.Connected, () => {
				room
					.getSid()
					.then((roomSid) =>
						this.record('connected', {
							roomSid,
							participantSid: room.localParticipant.sid,
							identity: room.localParticipant.identity
						})
					)
					.catch(() => undefined);
			})
			.on(RoomEvent.Reconnecting, () => this.record('reconnecting'))
			.on(RoomEvent.SignalReconnecting, () => this.record('signalReconnecting'))
			.on(RoomEvent.Reconnected, () => this.record('reconnected'))
			.on(RoomEvent.Disconnected, (reason?: DisconnectReason) =>
				this.record('disconnected', {
					reason: reason === undefined ? undefined : DisconnectReason[reason]
				})
			)
			.on(RoomEvent.MediaDevicesError, (error: Error, kind?: MediaDeviceKind) =>
				this.record('mediaDevicesError', {
					kind,
					failure: MediaDeviceFailure.getFailure(error),
					error
				})
			)
			.on(
				RoomEvent.TrackSubscriptionFailed,
				(trackSid: string, participant: RemoteParticipant, reason?: unknown) =>
					this.record('trackSubscriptionFailed', {
						trackSid,
						participant: participant?.identity,
						reason
					})
			)
			.on(
				RoomEvent.TrackSubscribed,
				(track: RemoteTrack, _publication: unknown, participant: RemoteParticipant) =>
					this.record('trackSubscribed', {
						participant: participant.identity,
						source: track.source,
						trackSid: track.sid
					})
			)
			.on(
				RoomEvent.TrackUnsubscribed,
				(track: RemoteTrack, _publication: unknown, participant: RemoteParticipant) =>
					this.record('trackUnsubscribed', {
						participant: participant.identity,
						source: track.source,
						trackSid: track.sid
					})
			)
			.on(RoomEvent.LocalTrackPublished, (publication: LocalTrackPublication) =>
				this.record('localTrackPublished', {
					source: publication.source,
					trackSid: publication.trackSid,
					muted: publication.isMuted
				})
			)
			.on(RoomEvent.LocalTrackUnpublished, (publication: LocalTrackPublication) =>
				this.record('localTrackUnpublished', {
					source: publication.source,
					trackSid: publication.trackSid
				})
			)
			.on(RoomEvent.ParticipantConnected, (participant: Participant) =>
				this.record('participantConnected', { participant: participant.identity })
			)
			.on(RoomEvent.ParticipantDisconnected, (participant: Participant) =>
				this.record('participantDisconnected', { participant: participant.identity })
			);
	}

	stop(): void {
		if (this.stopped) return;
		this.record('stopped');
		this.halt();
		this.drain();
	}

	private halt(): void {
		this.stopped = true;
		clearTimeout(this.flushTimer);
		this.flushTimer = undefined;
		clearInterval(this.heartbeatTimer);
		window.removeEventListener('pagehide', this.onPageHide);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		document.removeEventListener('freeze', this.onFreeze);
		document.removeEventListener('resume', this.onResume);
		recorders.delete(this);
	}

	private scheduleFlush(delay = FLUSH_INTERVAL_MS): void {
		if (this.flushTimer || this.stopped) return;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = undefined;
			this.flush();
		}, delay);
	}

	private retryDelay(): number {
		if (this.failures === 0) return FLUSH_INTERVAL_MS;
		const backoff = FLUSH_INTERVAL_MS * 2 ** this.failures;
		return Math.min(MAX_RETRY_DELAY_MS, Math.max(backoff, this.retryAfterMs ?? 0));
	}

	private fitted(event: MediaDiagnosticEvent): MediaDiagnosticEvent {
		if (ENVELOPE_BYTES + byteLength(event) <= MAX_BATCH_BYTES) return event;
		return { ts: event.ts, kind: event.kind, data: { truncated: true } };
	}

	private takeBatch(
		maxBytes: number
	): { events: MediaDiagnosticEvent[]; bytes: number } | undefined {
		if (this.dropped > 0) {
			this.buffer.unshift({ ts: Date.now(), kind: 'dropped', data: { count: this.dropped } });
			this.dropped = 0;
		}
		const events: MediaDiagnosticEvent[] = [];
		let bytes = ENVELOPE_BYTES;
		while (this.buffer.length > 0) {
			const event = this.fitted(this.buffer[0]);
			const size = byteLength(event) + (events.length > 0 ? 1 : 0);
			if (bytes + size > maxBytes) break;
			this.buffer.shift();
			events.push(event);
			bytes += size;
		}
		return events.length > 0 ? { events, bytes } : undefined;
	}

	private requeue(events: MediaDiagnosticEvent[]): void {
		const [first, ...rest] = events;
		if (first.kind === 'dropped') {
			this.dropped += Number(first.data?.count ?? 0);
			this.buffer.unshift(...rest);
		} else {
			this.buffer.unshift(...events);
		}
		this.trimBuffer();
	}

	private send(): Promise<void> | undefined {
		const room = Math.min(MAX_BATCH_BYTES, KEEPALIVE_BUDGET_BYTES - this.inFlightBytes);
		const batch = this.takeBatch(room);
		if (!batch) return undefined;
		this.inFlightBytes += batch.bytes;
		return sendMediaDiagnostics(this.meetingId, batch.events)
			.then(
				() => {
					this.failures = 0;
					this.retryAfterMs = undefined;
				},
				(reason) => {
					const { status, retryAfterMs } = (reason ?? {}) as {
						status?: unknown;
						retryAfterMs?: number;
					};
					if (typeof status === 'number' && GIVE_UP_STATUSES.has(status)) {
						this.buffer = [];
						this.dropped = 0;
						this.halt();
						return;
					}
					this.requeue(batch.events);
					this.failures += 1;
					this.retryAfterMs = retryAfterMs;
				}
			)
			.finally(() => {
				this.inFlightBytes -= batch.bytes;
			});
	}

	private flush(): void {
		if (this.sending) return;
		const sending = this.send();
		if (!sending) {
			if (this.buffer.length > 0 || this.dropped > 0) this.scheduleFlush();
			return;
		}
		this.sending = true;
		sending.finally(() => {
			this.sending = false;
			if (this.buffer.length === 0 && this.dropped === 0) return;
			clearTimeout(this.flushTimer);
			this.flushTimer = undefined;
			this.scheduleFlush(this.retryDelay());
		});
	}

	private drain(): void {
		if (this.send()) this.drain();
	}

	private readonly onPageHide = (event: PageTransitionEvent): void => {
		this.record('pagehide', { persisted: event.persisted });
		this.drain();
	};

	private readonly onVisibilityChange = (): void => {
		this.record('visibility', { state: document.visibilityState });
		if (document.visibilityState === 'hidden') this.drain();
	};

	private readonly onFreeze = (): void => {
		this.record('freeze');
		this.drain();
	};

	private readonly onResume = (): void => this.record('resume');
}
