/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { vi } from 'vitest';

const actual = await vi.importActual<typeof import('livekit-client')>('livekit-client');

export const {
	ConnectionQuality,
	ConnectionState,
	DisconnectReason,
	RoomEvent,
	ScreenSharePresets,
	Track,
	VideoPreset,
	VideoPresets
} = actual;

type Listener = (...args: unknown[]) => void;

class MockEmitter {
	private readonly listeners = new Map<string, Listener[]>();

	on(event: string, listener: Listener): this {
		this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
		return this;
	}

	off(event: string, listener: Listener): this {
		this.listeners.set(
			event,
			(this.listeners.get(event) ?? []).filter((registered) => registered !== listener)
		);
		return this;
	}

	emit(event: string, ...args: unknown[]): boolean {
		const registered = this.listeners.get(event) ?? [];
		registered.forEach((listener) => listener(...args));
		return registered.length > 0;
	}

	listenerCount(event: string): number {
		return this.listeners.get(event)?.length ?? 0;
	}

	removeAllListeners(): this {
		this.listeners.clear();
		return this;
	}
}

class MockLocalTrack extends MockEmitter {
	readonly kind: string;

	source: string = actual.Track.Source.Unknown;

	mediaStreamTrack: MediaStreamTrack;

	isMuted = false;

	readonly isUserProvided: boolean;

	published = false;

	attachedElements: HTMLMediaElement[] = [];

	constructor(kind: string, mediaStreamTrack: MediaStreamTrack, userProvided = true) {
		super();
		this.kind = kind;
		this.mediaStreamTrack = mediaStreamTrack;
		this.isUserProvided = userProvided;
	}

	mute = vi.fn(async () => {
		this.isMuted = true;
		return this;
	});

	unmute = vi.fn(async () => {
		this.isMuted = false;
		return this;
	});

	replaceTrack = vi.fn(async (mediaStreamTrack: MediaStreamTrack) => {
		if (!this.published) throw new Error('unable to replace an unpublished track');
		this.mediaStreamTrack = mediaStreamTrack;
		return this;
	});

	stop = vi.fn();

	attach = vi.fn((element?: HTMLMediaElement) => {
		const target = element ?? document.createElement(this.kind === 'audio' ? 'audio' : 'video');
		this.attachedElements.push(target);
		return target;
	});

	detach = vi.fn((element?: HTMLMediaElement) => {
		const detached = element ? [element] : this.attachedElements;
		this.attachedElements = this.attachedElements.filter((el) => !detached.includes(el));
		return element ?? detached;
	});
}

export class LocalAudioTrack extends MockLocalTrack {
	constructor(mediaStreamTrack: MediaStreamTrack, _constraints?: unknown, userProvided = true) {
		super(actual.Track.Kind.Audio, mediaStreamTrack, userProvided);
	}
}

export class LocalVideoTrack extends MockLocalTrack {
	constructor(mediaStreamTrack: MediaStreamTrack, _constraints?: unknown, userProvided = true) {
		super(actual.Track.Kind.Video, mediaStreamTrack, userProvided);
	}
}

type MockPublication = { track: MockLocalTrack; source: string; readonly isMuted: boolean };

class MockLocalParticipant extends MockEmitter {
	identity = '';

	readonly isLocal = true;

	attributes: Record<string, string> = {};

	readonly trackPublications = new Map<string, MockPublication>();

	getTrackPublication = vi.fn((source: string) => this.trackPublications.get(source));

	publishTrack = vi.fn(async (track: MockLocalTrack, options?: { source?: string }) => {
		const source = options?.source ?? track.source;
		track.source = source;
		track.published = true;
		const publication = {
			track,
			source,
			get isMuted(): boolean {
				return track.isMuted;
			}
		};
		this.trackPublications.set(source, publication);
		return publication;
	});

	unpublishTrack = vi.fn(async (track: MockLocalTrack, stopOnUnpublish?: boolean) => {
		this.trackPublications.delete(track.source);
		track.published = false;
		if (stopOnUnpublish) track.stop();
		return undefined;
	});
}

export class Room extends MockEmitter {
	readonly options: unknown;

	state: string = actual.ConnectionState.Disconnected;

	canPlaybackAudio = true;

	readonly localParticipant = new MockLocalParticipant();

	readonly remoteParticipants = new Map<string, unknown>();

	constructor(options?: unknown) {
		super();
		this.options = options;
	}

	setConnectionState(state: string): void {
		this.state = state;
		this.emit(actual.RoomEvent.ConnectionStateChanged, state);
	}

	connect = vi.fn(async () => {
		this.setConnectionState(actual.ConnectionState.Connecting);
		this.setConnectionState(actual.ConnectionState.Connected);
		this.emit(actual.RoomEvent.Connected);
	});

	disconnect = vi.fn(async () => {
		if (this.state === actual.ConnectionState.Disconnected) return;
		this.setConnectionState(actual.ConnectionState.Disconnected);
		this.emit(actual.RoomEvent.Disconnected, actual.DisconnectReason.CLIENT_INITIATED);
	});

	startAudio = vi.fn(async () => {
		if (this.canPlaybackAudio) return;
		this.canPlaybackAudio = true;
		this.emit(actual.RoomEvent.AudioPlaybackStatusChanged, true);
	});
}
