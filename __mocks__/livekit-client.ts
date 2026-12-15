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
	LogLevel,
	MediaDeviceFailure,
	RoomEvent,
	ScreenSharePresets,
	Track,
	VideoPreset,
	VideoPresets
} = actual;

export const setLogExtension = vi.fn();

type Listener = (...args: unknown[]) => void;

type CaptureOptions = Record<string, unknown> & { deviceId?: unknown; processor?: MockProcessor };

type MockProcessor = {
	init: (options: unknown) => Promise<void>;
	destroy: () => Promise<void>;
};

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

export const PUBLISH_TIMEOUT_MS = 15_000;

export const PENDING_PUBLICATION_TIMEOUT_MS = 10_000;

const PENDING_PUBLICATION_POLL_MS = 20;

export const mockCaptures: MediaStreamTrack[] = [];

let captures = 0;

const createCapture = (kind: string): MediaStreamTrack => {
	captures += 1;
	const capture = {
		id: `${kind}-capture-${captures}`,
		kind,
		enabled: true,
		readyState: 'live',
		stop: vi.fn(function stop(this: { readyState: string }) {
			this.readyState = 'ended';
		}),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn()
	} as unknown as MediaStreamTrack;
	mockCaptures.push(capture);
	return capture;
};

const unwrapDevice = (deviceId: unknown): string | undefined => {
	if (typeof deviceId === 'string') return deviceId;
	const constraint = deviceId as { exact?: string; ideal?: string } | undefined;
	return constraint?.exact ?? constraint?.ideal;
};

class MockLocalTrack extends MockEmitter {
	readonly kind: string;

	source: string = actual.Track.Source.Unknown;

	mediaStreamTrack: MediaStreamTrack;

	isMuted = false;

	readonly isUserProvided: boolean;

	published = false;

	captureOptions: CaptureOptions;

	publishOptions: unknown;

	pendingDeviceChange = false;

	processor: MockProcessor | undefined;

	attachedElements: HTMLMediaElement[] = [];

	constructor(
		kind: string,
		mediaStreamTrack: MediaStreamTrack,
		captureOptions: CaptureOptions = {},
		userProvided = true
	) {
		super();
		this.kind = kind;
		this.mediaStreamTrack = mediaStreamTrack;
		this.captureOptions = captureOptions;
		this.isUserProvided = userProvided;
	}

	get deviceId(): string | undefined {
		return unwrapDevice(this.captureOptions.deviceId);
	}

	private get isCamera(): boolean {
		return this.source === actual.Track.Source.Camera && !this.isUserProvided;
	}

	private get isMicrophone(): boolean {
		return this.source === actual.Track.Source.Microphone && !this.isUserProvided;
	}

	mute = vi.fn(async () => {
		if (this.isMuted) return this;
		if (this.isCamera) this.mediaStreamTrack.stop();
		this.isMuted = true;
		this.emit('muted', this);
		return this;
	});

	unmute = vi.fn(async () => {
		if (!this.isMuted) return this;
		const ended = this.mediaStreamTrack.readyState === 'ended';
		if (this.isCamera || (this.isMicrophone && (ended || this.pendingDeviceChange))) {
			await this.restartTrack();
		}
		this.isMuted = false;
		this.emit('unmuted', this);
		return this;
	});

	restartTrack = vi.fn(async () => {
		this.pendingDeviceChange = false;
		this.mediaStreamTrack.stop();
		this.mediaStreamTrack = createCapture(this.kind);
		this.emit('restarted', this);
	});

	setDeviceId = vi.fn(async (deviceId: unknown) => {
		this.captureOptions = { ...this.captureOptions, deviceId };
		if (this.isMuted) {
			this.pendingDeviceChange = true;
			return true;
		}
		await this.restartTrack();
		return true;
	});

	setProcessor = vi.fn(async (processor: MockProcessor) => {
		await processor.init({ track: this.mediaStreamTrack, kind: this.kind });
		if (this.processor) await this.stopProcessor();
		this.processor = processor;
	});

	stopProcessor = vi.fn(async () => {
		const { processor } = this;
		this.processor = undefined;
		await processor?.destroy();
	});

	getProcessor = vi.fn(() => this.processor);

	replaceTrack = vi.fn(async (mediaStreamTrack: MediaStreamTrack) => {
		if (!this.published) throw new Error('unable to replace an unpublished track');
		this.mediaStreamTrack = mediaStreamTrack;
		return this;
	});

	stop = vi.fn(() => {
		this.mediaStreamTrack.stop();
		this.processor?.destroy();
		this.processor = undefined;
	});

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
	constructor(
		mediaStreamTrack: MediaStreamTrack,
		constraints?: CaptureOptions,
		userProvided = true
	) {
		super(actual.Track.Kind.Audio, mediaStreamTrack, constraints, userProvided);
	}
}

export class LocalVideoTrack extends MockLocalTrack {
	constructor(
		mediaStreamTrack: MediaStreamTrack,
		constraints?: CaptureOptions,
		userProvided = true
	) {
		super(actual.Track.Kind.Video, mediaStreamTrack, constraints, userProvided);
	}
}

type MockPublication = {
	track: MockLocalTrack;
	source: string;
	readonly isMuted: boolean;
	readonly videoTrack: MockLocalTrack | undefined;
	readonly audioTrack: MockLocalTrack | undefined;
};

const createPublication = (track: MockLocalTrack): MockPublication => ({
	track,
	source: track.source,
	get isMuted(): boolean {
		return track.isMuted;
	},
	get videoTrack(): MockLocalTrack | undefined {
		return track.kind === actual.Track.Kind.Video ? track : undefined;
	},
	get audioTrack(): MockLocalTrack | undefined {
		return track.kind === actual.Track.Kind.Audio ? track : undefined;
	}
});

const kindOfSource = (source: string): MediaDeviceKind | undefined => {
	if (source === actual.Track.Source.Microphone) return 'audioinput';
	if (source === actual.Track.Source.Camera) return 'videoinput';
	return undefined;
};

type MockRoomOptions = {
	stopLocalTrackOnUnpublish?: boolean;
	audioCaptureDefaults?: CaptureOptions;
	videoCaptureDefaults?: CaptureOptions;
};

class MockLocalParticipant extends MockEmitter {
	identity = '';

	sid = 'PA_local';

	readonly isLocal = true;

	attributes: Record<string, string> = {};

	readonly trackPublications = new Map<string, MockPublication>();

	readonly activeDeviceMap = new Map<MediaDeviceKind, string>();

	private readonly room: Room;

	private readonly trackListeners = new Map<MockLocalTrack, Record<string, Listener>>();

	private readonly connectionWaiters = new Set<() => void>();

	private readonly pendingPublishing = new Set<string>();

	private readonly pendingPublishPromises = new Map<MockLocalTrack, Promise<MockPublication>>();

	constructor(room: Room) {
		super();
		this.room = room;
	}

	private get roomOptions(): MockRoomOptions {
		return (this.room.options ?? {}) as MockRoomOptions;
	}

	getTrackPublication = vi.fn((source: string) => this.trackPublications.get(source));

	createTracks = vi.fn(
		async (options: { audio?: boolean | CaptureOptions; video?: boolean | CaptureOptions }) => {
			const audio = options.audio && {
				...this.roomOptions.audioCaptureDefaults,
				...(options.audio === true ? {} : options.audio)
			};
			const video = options.video && {
				...this.roomOptions.videoCaptureDefaults,
				...(options.video === true ? {} : options.video)
			};
			try {
				return await this.createLocalTracks(audio, video);
			} catch (reason) {
				const exact = [audio, video].some(
					(capture) => !!capture && typeof capture.deviceId === 'string'
				);
				if (!exact) throw reason;
				const ideal = (capture: CaptureOptions | false | undefined): CaptureOptions | false =>
					!!capture && {
						...capture,
						...(typeof capture.deviceId === 'string' && { deviceId: { ideal: capture.deviceId } })
					};
				return this.createLocalTracks(ideal(audio), ideal(video));
			}
		}
	);

	private async createLocalTracks(
		audio: CaptureOptions | false | undefined,
		video: CaptureOptions | false | undefined
	): Promise<MockLocalTrack[]> {
		const tracks: MockLocalTrack[] = [];
		if (audio) {
			const track = new LocalAudioTrack(createCapture('audio'), audio, false);
			track.source = actual.Track.Source.Microphone;
			tracks.push(track);
		}
		if (video) {
			const { processor, ...capture } = video;
			const track = new LocalVideoTrack(createCapture('video'), capture, false);
			track.source = actual.Track.Source.Camera;
			if (processor) await track.setProcessor(processor as MockProcessor);
			tracks.push(track);
		}
		return tracks;
	}

	createScreenTracks = vi.fn(async (options?: CaptureOptions) => {
		const track = new LocalVideoTrack(createCapture('video'), options, false);
		track.source = actual.Track.Source.ScreenShare;
		return [track];
	});

	notifyConnectionState(state: string): void {
		if (state !== actual.ConnectionState.Connected) return;
		this.connectionWaiters.forEach((connected) => connected());
		this.connectionWaiters.clear();
	}

	private waitUntilConnected(track: MockLocalTrack): Promise<void> {
		if (this.room.state === actual.ConnectionState.Connected) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const connected = (): void => {
				clearTimeout(timeout);
				resolve();
			};
			const timeout = setTimeout(() => {
				this.connectionWaiters.delete(connected);
				track.stop();
				reject(new Error('Controlled error: publishing rejected as engine not connected'));
			}, PUBLISH_TIMEOUT_MS);
			this.connectionWaiters.add(connected);
		});
	}

	publishTrack = vi.fn(async (track: MockLocalTrack, options?: { source?: string }) => {
		const source = options?.source ?? track.source;
		track.source = source;
		const existing = this.trackPublications.get(source);
		if (existing?.track === track) return existing;
		const publishing = this.publish(track, source, options);
		this.pendingPublishPromises.set(track, publishing);
		try {
			return await publishing;
		} finally {
			this.pendingPublishPromises.delete(track);
		}
	});

	private async publish(
		track: MockLocalTrack,
		source: string,
		options?: { source?: string }
	): Promise<MockPublication> {
		await this.waitUntilConnected(track);
		track.published = true;
		track.publishOptions = options;
		const publication = createPublication(track);
		this.trackPublications.set(source, publication);
		const listeners: Record<string, Listener> = {
			muted: () => this.room.emit(actual.RoomEvent.TrackMuted, publication, this),
			unmuted: () => this.room.emit(actual.RoomEvent.TrackUnmuted, publication, this),
			restarted: () => this.setActiveDevice(source, track.deviceId),
			ended: () => {
				this.handleTrackEnded(track).catch(() => undefined);
			}
		};
		Object.entries(listeners).forEach(([event, listener]) => track.on(event, listener));
		this.trackListeners.set(track, listeners);
		this.room.emit(actual.RoomEvent.LocalTrackPublished, publication, this);
		this.setActiveDevice(source, track.deviceId);
		return publication;
	}

	unpublishTrack = vi.fn(async (track: MockLocalTrack, stopOnUnpublish?: boolean) => {
		const publication = this.trackPublications.get(track.source);
		if (publication?.track !== track) return undefined;
		this.trackPublications.delete(track.source);
		track.published = false;
		Object.entries(this.trackListeners.get(track) ?? {}).forEach(([event, listener]) =>
			track.off(event, listener)
		);
		this.trackListeners.delete(track);
		if (stopOnUnpublish ?? this.roomOptions.stopLocalTrackOnUnpublish ?? true) track.stop();
		this.room.emit(actual.RoomEvent.LocalTrackUnpublished, publication, this);
		return publication;
	});

	private setActiveDevice(source: string, deviceId: string | undefined): void {
		const kind = kindOfSource(source);
		if (!kind || !deviceId || this.activeDeviceMap.get(kind) === deviceId) return;
		this.activeDeviceMap.set(kind, deviceId);
		this.room.emit(actual.RoomEvent.ActiveDeviceChanged, kind, deviceId);
	}

	private async handleTrackEnded(track: MockLocalTrack): Promise<void> {
		if (track.source === actual.Track.Source.ScreenShare) {
			await this.unpublishTrack(track);
		} else if (track.isUserProvided) {
			await track.mute();
		} else if (!track.isMuted) {
			try {
				if (track.kind === actual.Track.Kind.Audio) await track.setDeviceId({ exact: 'default' });
				else await track.restartTrack();
			} catch {
				await track.mute();
			}
		}
	}

	private async waitForPendingPublicationOfSource(
		source: string,
		deadline = Date.now() + PENDING_PUBLICATION_TIMEOUT_MS
	): Promise<MockPublication | undefined> {
		const pending = [...this.pendingPublishPromises.entries()].find(
			([track]) => track.source === source
		);
		if (pending) return pending[1];
		if (Date.now() >= deadline) return undefined;
		await new Promise((resolve) => {
			setTimeout(resolve, PENDING_PUBLICATION_POLL_MS);
		});
		return this.waitForPendingPublicationOfSource(source, deadline);
	}

	private async setTrackEnabled(
		source: string,
		enabled: boolean,
		options?: CaptureOptions,
		publishOptions?: Record<string, unknown>
	): Promise<MockPublication | undefined> {
		let publication = this.trackPublications.get(source);
		if (enabled) {
			if (publication) {
				await publication.track.unmute();
				return publication;
			}
			if (this.pendingPublishing.has(source)) {
				const pending = await this.waitForPendingPublicationOfSource(source);
				await pending?.track.unmute();
				return pending;
			}
			this.pendingPublishing.add(source);
			try {
				return await this.createAndPublish(source, options, publishOptions);
			} finally {
				this.pendingPublishing.delete(source);
			}
		}
		if (!publication && this.pendingPublishing.has(source)) {
			publication = await this.waitForPendingPublicationOfSource(source);
		}
		if (publication && source === actual.Track.Source.ScreenShare) {
			await this.unpublishTrack(publication.track);
		} else {
			await publication?.track.mute();
		}
		return publication;
	}

	private async createAndPublish(
		source: string,
		options?: CaptureOptions,
		publishOptions?: Record<string, unknown>
	): Promise<MockPublication | undefined> {
		let tracks: MockLocalTrack[];
		if (source === actual.Track.Source.ScreenShare) tracks = await this.createScreenTracks(options);
		else if (source === actual.Track.Source.Microphone)
			tracks = await this.createTracks({ audio: options ?? true });
		else tracks = await this.createTracks({ video: options ?? true });
		try {
			const [published] = await Promise.all(
				tracks.map((track) => this.publishTrack(track, publishOptions))
			);
			return published;
		} catch (reason) {
			tracks.forEach((track) => track.stop());
			throw reason;
		}
	}

	setMicrophoneEnabled = vi.fn(
		(enabled: boolean, options?: CaptureOptions, publishOptions?: Record<string, unknown>) =>
			this.setTrackEnabled(actual.Track.Source.Microphone, enabled, options, publishOptions)
	);

	setCameraEnabled = vi.fn(
		(enabled: boolean, options?: CaptureOptions, publishOptions?: Record<string, unknown>) =>
			this.setTrackEnabled(actual.Track.Source.Camera, enabled, options, publishOptions)
	);

	setScreenShareEnabled = vi.fn(
		(enabled: boolean, options?: CaptureOptions, publishOptions?: Record<string, unknown>) =>
			this.setTrackEnabled(actual.Track.Source.ScreenShare, enabled, options, publishOptions)
	);

	unpublishAll(stopTracks: boolean): void {
		[...this.trackPublications.values()].forEach(({ track }) => {
			this.unpublishTrack(track, stopTracks);
			if (stopTracks) track.stop();
		});
	}
}

export class Room extends MockEmitter {
	readonly options: unknown;

	state: string = actual.ConnectionState.Disconnected;

	canPlaybackAudio = true;

	readonly localParticipant: MockLocalParticipant;

	readonly remoteParticipants = new Map<string, unknown>();

	constructor(options?: unknown) {
		super();
		this.options = options;
		this.localParticipant = new MockLocalParticipant(this);
	}

	private get roomOptions(): MockRoomOptions {
		return (this.options ?? {}) as MockRoomOptions;
	}

	setConnectionState(state: string): void {
		this.state = state;
		this.localParticipant.notifyConnectionState(state);
		this.emit(actual.RoomEvent.ConnectionStateChanged, state);
	}

	loseConnection(reason: number = actual.DisconnectReason.SIGNAL_CLOSE): void {
		this.localParticipant.unpublishAll(this.roomOptions.stopLocalTrackOnUnpublish ?? true);
		this.setConnectionState(actual.ConnectionState.Disconnected);
		this.emit(actual.RoomEvent.Disconnected, reason);
	}

	connect = vi.fn(async () => {
		this.setConnectionState(actual.ConnectionState.Connecting);
		this.setConnectionState(actual.ConnectionState.Connected);
		this.emit(actual.RoomEvent.Connected);
	});

	disconnect = vi.fn(async (stopTracks = true) => {
		if (this.state === actual.ConnectionState.Disconnected) return;
		this.localParticipant.unpublishAll(stopTracks);
		this.setConnectionState(actual.ConnectionState.Disconnected);
		this.emit(actual.RoomEvent.Disconnected, actual.DisconnectReason.CLIENT_INITIATED);
	});

	getSid = vi.fn(async () => 'RM_room');

	switchActiveDevice = vi.fn(async (kind: MediaDeviceKind, deviceId: string, exact = true) => {
		const constraint = exact ? { exact: deviceId } : deviceId;
		const source =
			kind === 'audioinput' ? actual.Track.Source.Microphone : actual.Track.Source.Camera;
		const defaults =
			kind === 'audioinput'
				? this.roomOptions.audioCaptureDefaults
				: this.roomOptions.videoCaptureDefaults;
		if (defaults) defaults.deviceId = constraint;
		const track = this.localParticipant.trackPublications.get(source)?.track;
		await track?.setDeviceId(constraint);
		if (!track || track.isMuted) {
			this.localParticipant.activeDeviceMap.set(kind, deviceId);
			this.emit(actual.RoomEvent.ActiveDeviceChanged, kind, deviceId);
		}
		return true;
	});

	startAudio = vi.fn(async () => {
		if (this.canPlaybackAudio) return;
		this.canPlaybackAudio = true;
		this.emit(actual.RoomEvent.AudioPlaybackStatusChanged, true);
	});
}
