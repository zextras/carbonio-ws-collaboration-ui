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

export const MAX_FAILED_FLUSHES = 3;

export const PAGE_LEAVE_BATCHES = 3;

const REDACTED = '<redacted>';

const MAX_DEPTH = 3;

const MAX_ITEMS = 20;

const SECRET_KEY = /token|secret|password|credential|authorization|cookie|signature/i;

const URL_WITH_QUERY = /([a-z][\w+.-]*:\/\/[^\s?#"'<>]*)\?[^\s#"'<>]*/gi;

const SECRET_PARAM = /([?&;](?:access_token|token|auth|key|sig|signature)=)[^&\s#"'<>]*/gi;

const JWT = /eyJ[\w-]+\.[\w-]+\.[\w-]*/g;

const OPAQUE = /[\w+/=-]{40,}/g;

export const redactText = (text: string): string =>
	text
		.replace(URL_WITH_QUERY, `$1?${REDACTED}`)
		.replace(SECRET_PARAM, `$1${REDACTED}`)
		.replace(JWT, REDACTED)
		.replace(OPAQUE, REDACTED)
		.slice(0, MAX_TEXT_LENGTH);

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
			.map(([key, item]) => [key, SECRET_KEY.test(key) ? REDACTED : redact(item, depth + 1)])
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

	private failures = 0;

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
		if (this.buffer.length > MAX_BUFFERED_EVENTS) {
			this.buffer.shift();
			this.dropped += 1;
		}
		this.scheduleFlush();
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
		this.stopped = true;
		clearTimeout(this.flushTimer);
		this.flushTimer = undefined;
		clearInterval(this.heartbeatTimer);
		window.removeEventListener('pagehide', this.onPageHide);
		document.removeEventListener('visibilitychange', this.onVisibilityChange);
		document.removeEventListener('freeze', this.onFreeze);
		document.removeEventListener('resume', this.onResume);
		recorders.delete(this);
		this.drain();
	}

	private scheduleFlush(): void {
		if (this.flushTimer || this.stopped) return;
		this.flushTimer = setTimeout(() => {
			this.flushTimer = undefined;
			this.flush();
		}, FLUSH_INTERVAL_MS);
	}

	private takeBatch(): MediaDiagnosticEvent[] {
		if (this.dropped > 0) {
			this.buffer.unshift({ ts: Date.now(), kind: 'dropped', data: { count: this.dropped } });
			this.dropped = 0;
		}
		const batch: MediaDiagnosticEvent[] = [];
		let bytes = ENVELOPE_BYTES;
		while (this.buffer.length > 0) {
			const event = this.buffer[0];
			const size = byteLength(event) + (batch.length > 0 ? 1 : 0);
			if (batch.length > 0 && bytes + size > MAX_BATCH_BYTES) break;
			this.buffer.shift();
			if (ENVELOPE_BYTES + size > MAX_BATCH_BYTES) {
				const marker = { ts: event.ts, kind: event.kind, data: { truncated: true } };
				batch.push(marker);
				bytes += byteLength(marker) + 1;
			} else {
				batch.push(event);
				bytes += size;
			}
		}
		return batch;
	}

	private send(batch: MediaDiagnosticEvent[]): Promise<void> {
		return sendMediaDiagnostics(this.meetingId, batch).then(
			() => {
				this.failures = 0;
			},
			() => {
				this.failures += 1;
			}
		);
	}

	private flush(): void {
		if (this.sending || this.buffer.length === 0 || this.failures >= MAX_FAILED_FLUSHES) return;
		this.sending = true;
		this.send(this.takeBatch()).finally(() => {
			this.sending = false;
			if (this.buffer.length > 0) this.scheduleFlush();
		});
	}

	private drain(): void {
		if (this.failures >= MAX_FAILED_FLUSHES) return;
		for (let sent = 0; sent < PAGE_LEAVE_BATCHES && this.buffer.length > 0; sent += 1) {
			this.send(this.takeBatch());
		}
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
