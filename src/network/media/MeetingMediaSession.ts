/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionQuality,
	ConnectionState,
	DisconnectReason,
	LocalAudioTrack,
	LocalTrack,
	LocalVideoTrack,
	Participant,
	RemoteParticipant,
	RemoteTrack,
	RemoteTrackPublication,
	Room,
	RoomEvent,
	Track,
	TrackPublication,
	TrackPublishOptions
} from 'livekit-client';
import { first } from 'lodash';

import RemoteAudioPlayer from './RemoteAudioPlayer';
import { buildRoomOptions } from './roomOptions';
import { fetchTurnIceServers } from './TurnCredentials';
import { SOUND_NOTIFICATION_PARTICIPANT_THRESHOLD } from '../../constants/appConstants';
import { EventName, sendCustomEvent } from '../../hooks/useEventListener';
import useStore from '../../store/Store';
import { STREAM_TYPE, Subscription } from '../../types/store/ActiveMeetingTypes';
import {
	MediaConnectionState,
	MediaEndReason,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { RootStore } from '../../types/store/StoreTypes';
import { responseStatus } from '../../utils/FetchUtils';
import { MeetingSoundFeedback, sendAudioFeedback } from '../../utils/MeetingsUtils';
import { getAudioStream, getScreenStream, getVideoStream } from '../../utils/UserMediaManager';
import { getMediaConnection } from '../apis/MeetingsApi';

export type InitialMediaSettings = {
	enabled: boolean;
	deviceId?: string;
};

export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 30_000];

export const STABLE_CONNECTION_MS = 30_000;

export const TURN_ATTEMPTS = 3;

export const SUBSCRIPTION_RELEASE_DELAY_MS = 3_000;

export const HAND_RAISED_AT_ATTRIBUTE = 'hand_raised_at';

export const MODERATION_TOPIC = 'carbonio.moderation';

const FINAL_DISCONNECT_REASONS: ReadonlyMap<DisconnectReason, MediaEndReason> = new Map([
	[DisconnectReason.DUPLICATE_IDENTITY, MediaEndReason.CLASHED],
	[DisconnectReason.PARTICIPANT_REMOVED, MediaEndReason.KICKED],
	[DisconnectReason.ROOM_DELETED, MediaEndReason.STOPPED]
]);

const MICROPHONE_OPTIONS: TrackPublishOptions = { source: Track.Source.Microphone };

const CAMERA_OPTIONS: TrackPublishOptions = { source: Track.Source.Camera };

const SCREEN_SHARE_OPTIONS: TrackPublishOptions = {
	source: Track.Source.ScreenShare,
	simulcast: false
};

const subscriptionKey = ({ userId, type }: Subscription): string => `${userId}-${type}`;

const streamTypeOf = (source: Track.Source): STREAM_TYPE | undefined => {
	switch (source) {
		case Track.Source.Camera:
			return STREAM_TYPE.VIDEO;
		case Track.Source.ScreenShare:
			return STREAM_TYPE.SCREEN;
		case Track.Source.Microphone:
			return STREAM_TYPE.AUDIO;
		default:
			return undefined;
	}
};

const firstTrack = (stream: MediaStream, kind: 'audio' | 'video'): MediaStreamTrack => {
	const track = first(kind === 'audio' ? stream.getAudioTracks() : stream.getVideoTracks());
	if (!track) throw new Error(`Missing ${kind} track`);
	return track;
};

const stopStream = (stream: MediaStream | undefined): void =>
	stream?.getTracks().forEach((track) => track.stop());

const isOn = (participant: Participant, source: Track.Source): boolean => {
	const publication = participant.getTrackPublication(source);
	return !!publication && !publication.isMuted;
};

const parseModeration = (payload: Uint8Array): { type?: string; moderatorId?: string } => {
	try {
		return JSON.parse(new TextDecoder().decode(payload));
	} catch {
		return {};
	}
};

export default class MeetingMediaSession {
	readonly meetingId: string;

	readonly room: Room;

	private readonly initialAudio: InitialMediaSettings;

	private readonly initialVideo: InitialMediaSettings;

	private readonly audioPlayer = new RemoteAudioPlayer();

	private operations: Promise<unknown> = Promise.resolve();

	private started = false;

	private closing: Promise<void> | undefined;

	private disposed = false;

	private establishing = false;

	private hasFailed = false;

	private retryAttempt = 0;

	private retryTimer: ReturnType<typeof setTimeout> | undefined;

	private stableTimer: ReturnType<typeof setTimeout> | undefined;

	private connectionEpoch = 0;

	private turnFailures = 0;

	private audioUnlockArmed = false;

	private micTrack: LocalAudioTrack | undefined;

	private micMuted: boolean;

	private cameraTrack: LocalVideoTrack | undefined;

	private cameraStream: MediaStream | undefined;

	private processedVideoTrack: MediaStreamTrack | undefined;

	private screenTrack: LocalVideoTrack | undefined;

	private screenStream: MediaStream | undefined;

	private readonly keptSubscriptions = new Set<string>();

	private readonly releaseTimers = new Map<string, ReturnType<typeof setTimeout>>();

	constructor(
		meetingId: string,
		initialAudio: InitialMediaSettings = { enabled: false },
		initialVideo: InitialMediaSettings = { enabled: false }
	) {
		this.meetingId = meetingId;
		this.initialAudio = initialAudio;
		this.initialVideo = initialVideo;
		this.micMuted = !initialAudio.enabled;
		this.room = new Room(
			buildRoomOptions(useStore.getState().session.attributes?.videoSimulcastTiers)
		);
		this.room
			.on(RoomEvent.ConnectionStateChanged, this.onConnectionStateChanged)
			.on(RoomEvent.Reconnected, this.applyAllSubscriptions)
			.on(RoomEvent.Disconnected, this.onDisconnected)
			.on(RoomEvent.TrackSubscribed, this.onTrackSubscribed)
			.on(RoomEvent.TrackUnsubscribed, this.onTrackUnsubscribed)
			.on(RoomEvent.TrackMuted, this.onTrackMuted)
			.on(RoomEvent.TrackUnmuted, this.onTrackUnmuted)
			.on(RoomEvent.TrackPublished, this.onTrackPublished)
			.on(RoomEvent.TrackUnpublished, this.onPublicationChanged)
			.on(RoomEvent.LocalTrackPublished, this.onPublicationChanged)
			.on(RoomEvent.LocalTrackUnpublished, this.onPublicationChanged)
			.on(RoomEvent.ParticipantConnected, this.onParticipantConnected)
			.on(RoomEvent.ParticipantAttributesChanged, this.onParticipantAttributesChanged)
			.on(RoomEvent.DataReceived, this.onDataReceived)
			.on(RoomEvent.ParticipantDisconnected, this.onParticipantDisconnected)
			.on(RoomEvent.ActiveSpeakersChanged, this.onActiveSpeakersChanged)
			.on(RoomEvent.ConnectionQualityChanged, this.onConnectionQualityChanged)
			.on(RoomEvent.AudioPlaybackStatusChanged, this.onAudioPlaybackStatusChanged);
		useStore.getState().initMeetingMedia(meetingId);
	}

	private get myUserId(): string {
		return useStore.getState().session.id ?? '';
	}

	get closed(): boolean {
		return this.closing !== undefined;
	}

	private enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const run = this.operations.then(operation, operation);
		this.operations = run.catch(() => undefined);
		return run;
	}

	private isPublished(track: LocalTrack | undefined): boolean {
		return !!track && this.room.localParticipant.getTrackPublication(track.source)?.track === track;
	}

	private updateStore(update: (store: RootStore) => void): void {
		if (!this.disposed) update(useStore.getState());
	}

	private storeLocalTrack(type: STREAM_TYPE, track: LocalTrack | undefined): void {
		if (this.disposed) return;
		const store = useStore.getState();
		if (track) store.setMediaTrack(this.meetingId, this.myUserId, type, track, track.isMuted);
		else store.removeMediaTrack(this.meetingId, this.myUserId, type);
	}

	connect(): void {
		if (this.started || this.closed) return;
		this.started = true;
		this.enqueue(() => this.acquireInitialMedia());
		this.establish();
	}

	private async acquireInitialMedia(): Promise<void> {
		await Promise.all([
			this.createMicrophoneTrack(this.initialAudio.deviceId).catch((reason) => {
				console.warn(reason);
				this.muteMicrophone();
			}),
			this.initialVideo.enabled
				? this.createCameraTrack(this.initialVideo.deviceId, getVideoStream).catch((reason) =>
						console.warn(reason)
					)
				: undefined
		]);
	}

	private async establish(): Promise<void> {
		if (this.closed || this.establishing || this.room.state !== ConnectionState.Disconnected) {
			return;
		}
		this.establishing = true;
		try {
			const [iceServers, connection] = await Promise.all([
				this.fetchIceServers(),
				getMediaConnection(this.meetingId).catch((reason) => {
					if (responseStatus(reason) === 404) return undefined;
					throw reason;
				})
			]);
			if (this.closed) return;
			if (!connection) {
				this.end(MediaEndReason.REMOVED);
				return;
			}
			await this.room.connect(`wss://${window.location.host}${connection.path}`, connection.token, {
				rtcConfig: { iceServers },
				autoSubscribe: false
			});
		} catch {
			this.scheduleRetry();
		} finally {
			this.establishing = false;
		}
	}

	private async fetchIceServers(): Promise<RTCIceServer[]> {
		try {
			const iceServers = await fetchTurnIceServers(this.meetingId);
			this.turnFailures = 0;
			return iceServers;
		} catch (reason) {
			this.turnFailures += 1;
			if (this.turnFailures < TURN_ATTEMPTS) throw reason;
			console.warn(reason);
			return [];
		}
	}

	private watchStability(connected: boolean): void {
		clearTimeout(this.stableTimer);
		this.stableTimer = connected
			? setTimeout(() => {
					this.stableTimer = undefined;
					this.retryAttempt = 0;
				}, STABLE_CONNECTION_MS)
			: undefined;
	}

	private scheduleRetry(): void {
		if (this.closed || this.retryTimer) return;
		this.hasFailed = true;
		useStore.getState().setMediaConnectionState(this.meetingId, MediaConnectionState.RECONNECTING);
		const delay = RETRY_DELAYS_MS[Math.min(this.retryAttempt, RETRY_DELAYS_MS.length - 1)];
		this.retryAttempt += 1;
		this.retryTimer = setTimeout(() => {
			this.retryTimer = undefined;
			this.establish();
		}, delay);
	}

	private async publishLocalTracks(): Promise<void> {
		await Promise.all([
			this.republish(this.micTrack, MICROPHONE_OPTIONS, () => {
				this.releaseMicrophone();
				this.muteMicrophone();
				return Promise.resolve();
			}),
			this.republish(this.cameraTrack, CAMERA_OPTIONS, () => this.stopVideo()),
			this.republish(this.screenTrack, SCREEN_SHARE_OPTIONS, () => this.stopScreenShare())
		]);
	}

	private async republish(
		track: LocalTrack | undefined,
		options: TrackPublishOptions,
		giveUp: () => Promise<unknown>
	): Promise<void> {
		if (!track || this.isPublished(track)) return;
		await this.publishWhenConnected(track, options).catch((reason) => {
			console.warn(reason);
			giveUp().catch((error) => console.warn(error));
		});
	}

	private async publishWhenConnected(
		track: LocalTrack,
		options: TrackPublishOptions
	): Promise<void> {
		if (this.closed || this.room.state !== ConnectionState.Connected) return;
		const epoch = this.connectionEpoch;
		try {
			await this.room.localParticipant.publishTrack(track, options);
			this.syncLocalParticipant();
		} catch (reason) {
			if (
				!this.closed &&
				this.room.state === ConnectionState.Connected &&
				epoch === this.connectionEpoch
			) {
				throw reason;
			}
			console.warn(reason);
		}
	}

	private async unpublish(track: LocalTrack | undefined): Promise<void> {
		try {
			if (track && this.isPublished(track)) {
				await this.room.localParticipant.unpublishTrack(track, false);
			}
		} finally {
			this.syncLocalParticipant();
		}
	}

	private async createMicrophoneTrack(deviceId?: string): Promise<void> {
		const stream = await getAudioStream(deviceId);
		if (this.closed) {
			stopStream(stream);
			return;
		}
		await this.setMicrophoneSource(firstTrack(stream, 'audio'));
		if (this.disposed) stopStream(stream);
		this.updateStore((store) => store.setLocalStreams(STREAM_TYPE.AUDIO, stream));
	}

	private async setMicrophoneSource(mediaStreamTrack: MediaStreamTrack): Promise<void> {
		mediaStreamTrack.addEventListener('ended', () => this.onMicrophoneEnded(mediaStreamTrack));
		const previous = this.micTrack;
		if (previous && this.isPublished(previous)) {
			const previousMediaStreamTrack = previous.mediaStreamTrack;
			try {
				await previous.replaceTrack(mediaStreamTrack, true);
			} catch (reason) {
				mediaStreamTrack.stop();
				throw reason;
			}
			previousMediaStreamTrack.stop();
			if (previous.isMuted !== this.micMuted) {
				await (this.micMuted ? previous.mute() : previous.unmute());
			}
			return;
		}
		previous?.stop();
		const track = new LocalAudioTrack(mediaStreamTrack, undefined, true);
		if (this.micMuted) await track.mute();
		this.micTrack = track;
		this.storeLocalTrack(STREAM_TYPE.AUDIO, track);
		await this.publishWhenConnected(track, MICROPHONE_OPTIONS).catch((reason) => {
			this.releaseMicrophone();
			throw reason;
		});
	}

	private releaseMicrophone(): void {
		const track = this.micTrack;
		this.micTrack = undefined;
		track?.stop();
		this.updateStore((store) => store.removeLocalStreams(STREAM_TYPE.AUDIO));
		this.storeLocalTrack(STREAM_TYPE.AUDIO, undefined);
	}

	private onMicrophoneEnded(mediaStreamTrack: MediaStreamTrack): void {
		if (this.closed || this.micTrack?.mediaStreamTrack !== mediaStreamTrack) return;
		this.muteMicrophone();
	}

	muteMicrophone(): void {
		this.micMuted = true;
		this.micTrack
			?.mute()
			.then(() => this.syncLocalParticipant())
			.catch((reason) => console.warn(reason));
	}

	unmuteMicrophone(deviceId?: string): Promise<void> {
		this.micMuted = false;
		const track = this.micTrack;
		if (track && track.mediaStreamTrack.readyState === 'live') {
			return track.unmute().then(() => this.syncLocalParticipant());
		}
		return this.enqueue(() => this.createMicrophoneTrack(deviceId)).catch((reason) => {
			this.micMuted = true;
			throw reason;
		});
	}

	switchMicrophone(deviceId: string): Promise<void> {
		return this.enqueue(async () => {
			await this.createMicrophoneTrack(deviceId);
			this.updateStore((store) => store.setSelectedDeviceId(STREAM_TYPE.AUDIO, deviceId));
		});
	}

	private async createCameraTrack(
		deviceId: string | undefined,
		acquire: (deviceId?: string) => Promise<MediaStream>
	): Promise<void> {
		const stream = await acquire(deviceId);
		if (this.closed) {
			stopStream(stream);
			return;
		}
		const track = new LocalVideoTrack(firstTrack(stream, 'video'), undefined, true);
		this.cameraStream = stream;
		this.cameraTrack = track;
		this.watchCamera(stream);
		this.updateStore((store) => store.setLocalStreams(STREAM_TYPE.VIDEO, stream));
		this.storeLocalTrack(STREAM_TYPE.VIDEO, track);
		await this.publishWhenConnected(track, CAMERA_OPTIONS).catch(async (reason) => {
			await this.releaseCamera();
			throw reason;
		});
	}

	private watchCamera(stream: MediaStream): void {
		first(stream.getVideoTracks())?.addEventListener('ended', () => {
			if (!this.closed && this.cameraStream === stream) {
				this.stopVideo().catch((reason) => console.warn(reason));
			}
		});
	}

	private async releaseCamera(): Promise<void> {
		const track = this.cameraTrack;
		const stream = this.cameraStream;
		this.cameraTrack = undefined;
		this.cameraStream = undefined;
		this.processedVideoTrack = undefined;
		await this.unpublish(track).catch((reason) => console.warn(reason));
		track?.stop();
		stopStream(stream);
		this.updateStore((store) => {
			store.removeLocalStreams(STREAM_TYPE.VIDEO);
			store.removeBackgroundStream();
		});
		this.storeLocalTrack(STREAM_TYPE.VIDEO, undefined);
	}

	startVideo(
		deviceId?: string,
		acquire: (deviceId?: string) => Promise<MediaStream> = getVideoStream
	): Promise<void> {
		return this.enqueue(async () => {
			if (!this.cameraTrack) {
				await this.createCameraTrack(deviceId, acquire);
				if (deviceId) {
					this.updateStore((store) => store.setSelectedDeviceId(STREAM_TYPE.VIDEO, deviceId));
				}
			}
		});
	}

	stopVideo(): Promise<void> {
		return this.enqueue(async () => {
			await this.releaseCamera();
		});
	}

	private async setCameraOutput(mediaStreamTrack: MediaStreamTrack): Promise<void> {
		const track = this.cameraTrack;
		if (!track || track.mediaStreamTrack === mediaStreamTrack) return;
		if (this.isPublished(track)) {
			await track.replaceTrack(mediaStreamTrack, true);
			return;
		}
		const replacement = new LocalVideoTrack(mediaStreamTrack, undefined, true);
		this.cameraTrack = replacement;
		this.storeLocalTrack(STREAM_TYPE.VIDEO, replacement);
		await this.publishWhenConnected(replacement, CAMERA_OPTIONS).catch((reason) => {
			this.stopVideo().catch((error) => console.warn(error));
			throw reason;
		});
	}

	switchCamera(deviceId: string): Promise<void> {
		return this.enqueue(async () => {
			if (!this.cameraTrack) {
				this.updateStore((store) => store.setSelectedDeviceId(STREAM_TYPE.VIDEO, deviceId));
				return;
			}
			const stream = await getVideoStream(deviceId);
			if (this.closed || !this.cameraTrack) {
				stopStream(stream);
				return;
			}
			if (!this.processedVideoTrack) {
				await this.setCameraOutput(firstTrack(stream, 'video')).catch((reason) => {
					stopStream(stream);
					throw reason;
				});
			}
			if (this.closed) {
				stopStream(stream);
				return;
			}
			const previousStream = this.cameraStream;
			this.cameraStream = stream;
			this.watchCamera(stream);
			stopStream(previousStream);
			this.updateStore((store) => {
				store.setLocalStreams(STREAM_TYPE.VIDEO, stream);
				store.setSelectedDeviceId(STREAM_TYPE.VIDEO, deviceId);
			});
		});
	}

	setVideoProcessorOutput(processedTrack: MediaStreamTrack | undefined): Promise<void> {
		return this.enqueue(async () => {
			const previous = this.processedVideoTrack;
			this.processedVideoTrack = processedTrack;
			const rawTrack = this.cameraStream ? first(this.cameraStream.getVideoTracks()) : undefined;
			const output = processedTrack ?? rawTrack;
			if (output) await this.setCameraOutput(output);
			if (previous && previous !== processedTrack) previous.stop();
		});
	}

	startScreenShare(): Promise<void> {
		return this.enqueue(async () => {
			if (this.screenTrack) return;
			const stream = await getScreenStream();
			if (this.closed) {
				stopStream(stream);
				return;
			}
			const mediaStreamTrack = firstTrack(stream, 'video');
			const track = new LocalVideoTrack(mediaStreamTrack, undefined, true);
			mediaStreamTrack.addEventListener('ended', () => {
				if (this.screenTrack === track) this.stopScreenShare().catch(() => undefined);
			});
			this.screenTrack = track;
			this.screenStream = stream;
			this.updateStore((store) => store.setLocalStreams(STREAM_TYPE.SCREEN, stream));
			this.storeLocalTrack(STREAM_TYPE.SCREEN, track);
			await this.publishWhenConnected(track, SCREEN_SHARE_OPTIONS).catch(async (reason) => {
				await this.releaseScreenShare();
				throw reason;
			});
		});
	}

	private async releaseScreenShare(): Promise<void> {
		const track = this.screenTrack;
		this.screenTrack = undefined;
		this.screenStream = undefined;
		await this.unpublish(track).catch((reason) => console.warn(reason));
		track?.stop();
		this.updateStore((store) => store.removeLocalStreams(STREAM_TYPE.SCREEN));
		this.storeLocalTrack(STREAM_TYPE.SCREEN, undefined);
	}

	stopScreenShare(): Promise<void> {
		return this.enqueue(async () => {
			await this.releaseScreenShare();
		});
	}

	startAudioPlayback(): Promise<void> {
		return this.room.startAudio();
	}

	private readonly unlockAudio = (): void => {
		this.room.startAudio().catch(() => undefined);
	};

	private setAudioUnlock(armed: boolean): void {
		if (armed === this.audioUnlockArmed) return;
		this.audioUnlockArmed = armed;
		if (armed) {
			document.addEventListener('pointerdown', this.unlockAudio, true);
			document.addEventListener('keydown', this.unlockAudio, true);
		} else {
			document.removeEventListener('pointerdown', this.unlockAudio, true);
			document.removeEventListener('keydown', this.unlockAudio, true);
		}
	}

	close(): Promise<void> {
		this.closing ??= this.disconnectRoom();
		return this.closing;
	}

	private async disconnectRoom(): Promise<void> {
		clearTimeout(this.retryTimer);
		this.retryTimer = undefined;
		this.watchStability(false);
		this.setAudioUnlock(false);
		this.room.removeAllListeners();
		await this.room.disconnect(true).catch(() => undefined);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.clearSubscriptionTimers();
		this.close();
		this.audioPlayer.dispose();
		this.micTrack?.stop();
		this.cameraTrack?.stop();
		this.screenTrack?.stop();
		stopStream(this.cameraStream);
		stopStream(this.screenStream);
		this.micTrack = undefined;
		this.cameraTrack = undefined;
		this.screenTrack = undefined;
		this.cameraStream = undefined;
		this.screenStream = undefined;
		useStore.getState().clearMeetingMedia(this.meetingId);
	}

	private readonly onConnectionStateChanged = (state: ConnectionState): void => {
		if (state !== ConnectionState.Connected) this.connectionEpoch += 1;
		this.watchStability(state === ConnectionState.Connected);
		const store = useStore.getState();
		switch (state) {
			case ConnectionState.Connected:
				this.applyAllSubscriptions();
				this.syncAllParticipants();
				store.setMediaConnectionState(this.meetingId, MediaConnectionState.CONNECTED);
				this.enqueue(() => this.publishLocalTracks());
				break;
			case ConnectionState.Reconnecting:
			case ConnectionState.SignalReconnecting:
				store.setMediaConnectionState(this.meetingId, MediaConnectionState.RECONNECTING);
				break;
			case ConnectionState.Connecting:
				store.setMediaConnectionState(
					this.meetingId,
					this.hasFailed ? MediaConnectionState.RECONNECTING : MediaConnectionState.CONNECTING
				);
				break;
			default:
				break;
		}
	};

	private readonly onDisconnected = (reason?: DisconnectReason): void => {
		this.watchStability(false);
		this.audioPlayer.detachAll();
		const store = useStore.getState();
		store.clearRemoteMedia(this.meetingId, this.myUserId);
		this.syncParticipant(this.room.localParticipant, false);
		const endReason = reason === undefined ? undefined : FINAL_DISCONNECT_REASONS.get(reason);
		if (endReason) {
			this.end(endReason);
			return;
		}
		this.scheduleRetry();
	};

	private end(reason: MediaEndReason): void {
		useStore.getState().setMediaConnectionState(this.meetingId, MediaConnectionState.DISCONNECTED);
		sendCustomEvent({
			name: EventName.MEETING_MEDIA_ENDED,
			data: { meetingId: this.meetingId, reason }
		});
	}

	private readonly onTrackSubscribed = (
		track: RemoteTrack,
		publication: RemoteTrackPublication,
		participant: RemoteParticipant
	): void => {
		if (track.kind === Track.Kind.Audio) this.audioPlayer.attach(participant.identity, track);
		const type = streamTypeOf(track.source);
		if (type) {
			useStore
				.getState()
				.setMediaTrack(this.meetingId, participant.identity, type, track, publication.isMuted);
		}
	};

	private readonly onTrackUnsubscribed = (
		track: RemoteTrack,
		_publication: RemoteTrackPublication,
		participant: RemoteParticipant
	): void => {
		this.audioPlayer.detach(track);
		const type = streamTypeOf(track.source);
		if (type) useStore.getState().removeMediaTrack(this.meetingId, participant.identity, type);
	};

	private setPublicationMuted(
		publication: TrackPublication,
		participant: Participant,
		muted: boolean
	): void {
		if (participant.isLocal && publication.source === Track.Source.Microphone) {
			this.micMuted = muted;
			sendAudioFeedback(
				muted ? MeetingSoundFeedback.MEETING_AUDIO_OFF : MeetingSoundFeedback.MEETING_AUDIO_ON
			);
		}
		const type = streamTypeOf(publication.source);
		if (type) {
			useStore.getState().setMediaTrackMuted(this.meetingId, participant.identity, type, muted);
		}
		if (!participant.isLocal) {
			this.applySubscription(publication as RemoteTrackPublication, participant.identity);
		}
		this.syncParticipant(participant);
	}

	setDesiredSubscriptions(subscriptions: Subscription[]): void {
		if (this.disposed) return;
		const desired = new Set(
			subscriptions
				.filter(
					({ userId, type }) =>
						userId !== this.myUserId && (type === STREAM_TYPE.VIDEO || type === STREAM_TYPE.SCREEN)
				)
				.map(subscriptionKey)
		);
		desired.forEach((key) => {
			clearTimeout(this.releaseTimers.get(key));
			this.releaseTimers.delete(key);
			this.keptSubscriptions.add(key);
		});
		this.keptSubscriptions.forEach((key) => {
			if (!desired.has(key) && !this.releaseTimers.has(key)) this.scheduleRelease(key);
		});
		this.applyAllSubscriptions();
	}

	private scheduleRelease(key: string): void {
		this.releaseTimers.set(
			key,
			setTimeout(() => {
				this.releaseTimers.delete(key);
				this.keptSubscriptions.delete(key);
				this.applyAllSubscriptions();
			}, SUBSCRIPTION_RELEASE_DELAY_MS)
		);
	}

	private clearSubscriptionTimers(): void {
		this.releaseTimers.forEach((timer) => clearTimeout(timer));
		this.releaseTimers.clear();
	}

	private isWanted(publication: RemoteTrackPublication, userId: string): boolean {
		const type = streamTypeOf(publication.source);
		if (publication.source === Track.Source.Microphone) return !publication.isMuted;
		if (type === STREAM_TYPE.VIDEO || type === STREAM_TYPE.SCREEN) {
			return this.keptSubscriptions.has(subscriptionKey({ userId, type }));
		}
		return true;
	}

	private applySubscription(publication: RemoteTrackPublication, userId: string): void {
		const wanted = this.isWanted(publication, userId);
		if (publication.isDesired !== wanted) publication.setSubscribed(wanted);
	}

	private applyParticipantSubscriptions(participant: RemoteParticipant): void {
		participant.trackPublications.forEach((publication) =>
			this.applySubscription(publication as RemoteTrackPublication, participant.identity)
		);
	}

	private readonly applyAllSubscriptions = (): void =>
		this.room.remoteParticipants.forEach((participant) =>
			this.applyParticipantSubscriptions(participant)
		);

	private readonly onTrackMuted = (publication: TrackPublication, participant: Participant): void =>
		this.setPublicationMuted(publication, participant, true);

	private readonly onTrackUnmuted = (
		publication: TrackPublication,
		participant: Participant
	): void => this.setPublicationMuted(publication, participant, false);

	private syncParticipant(participant: Participant, notify = true): void {
		if (this.disposed) return;
		const source = participant.isLocal ? this.room.localParticipant : participant;
		const userId = participant.isLocal ? this.myUserId : participant.identity;
		const store = useStore.getState();
		const media = store.meetingMedia?.meetingId === this.meetingId ? store.meetingMedia : undefined;
		const previous = media?.participants[userId];
		const raisedBefore = media?.raisedHands.length ?? 0;
		const next = {
			audio: isOn(source, Track.Source.Microphone),
			video: isOn(source, Track.Source.Camera),
			screen: isOn(source, Track.Source.ScreenShare),
			handRaisedAt: source.attributes[HAND_RAISED_AT_ATTRIBUTE] || undefined
		};
		store.setMediaParticipantState(this.meetingId, userId, next);
		if (notify) this.notifyCallState(userId, participant.isLocal, previous, next, raisedBefore);
	}

	private notifyCallState(
		userId: string,
		isLocal: boolean,
		previous: ParticipantCallState | undefined,
		next: Omit<ParticipantCallState, 'screenSince'>,
		raisedBefore: number
	): void {
		if (next.screen && !previous?.screen) {
			sendAudioFeedback(MeetingSoundFeedback.MEETING_SCREENSHARE_NOTIFICATION);
			useStore.getState().setPinnedTile({ userId, type: STREAM_TYPE.SCREEN });
		}
		if (next.handRaisedAt && !previous?.handRaisedAt) {
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId, raised: true }
			});
			if (raisedBefore < SOUND_NOTIFICATION_PARTICIPANT_THRESHOLD) {
				sendAudioFeedback(MeetingSoundFeedback.NEW_HAND_RAISED);
			}
		} else if (!next.handRaisedAt && previous?.handRaisedAt) {
			sendCustomEvent({
				name: EventName.MEETING_PARTICIPANT_RAISE_HAND,
				data: { userId, raised: false }
			});
		}
	}

	private syncLocalParticipant(): void {
		this.syncParticipant(this.room.localParticipant);
	}

	private syncAllParticipants(): void {
		this.syncParticipant(this.room.localParticipant, false);
		this.room.remoteParticipants.forEach((participant) => this.syncParticipant(participant, false));
	}

	private readonly onPublicationChanged = (
		_publication: TrackPublication,
		participant: Participant
	): void => this.syncParticipant(participant);

	private readonly onTrackPublished = (
		publication: RemoteTrackPublication,
		participant: RemoteParticipant
	): void => {
		this.applySubscription(publication, participant.identity);
		this.syncParticipant(participant);
	};

	private readonly onParticipantConnected = (participant: RemoteParticipant): void => {
		this.applyParticipantSubscriptions(participant);
		this.syncParticipant(participant, false);
	};

	private readonly onParticipantAttributesChanged = (
		_changed: Record<string, string>,
		participant: Participant
	): void => this.syncParticipant(participant);

	private readonly onDataReceived = (
		payload: Uint8Array,
		participant?: RemoteParticipant,
		_kind?: unknown,
		topic?: string
	): void => {
		if (topic !== MODERATION_TOPIC || participant) return;
		const message = parseModeration(payload);
		if (message.type === 'microphoneMuted') {
			this.muteMicrophone();
			sendCustomEvent({ name: EventName.MEMBER_MUTED, data: { moderatorId: message.moderatorId } });
		} else if (message.type === 'handLowered') {
			sendCustomEvent({
				name: EventName.MEMBER_HAND_LOWERED,
				data: { moderatorId: message.moderatorId }
			});
		}
	};

	private readonly onParticipantDisconnected = (participant: RemoteParticipant): void => {
		useStore.getState().removeMediaParticipant(this.meetingId, participant.identity);
	};

	private readonly onActiveSpeakersChanged = (speakers: Participant[]): void => {
		useStore.getState().setMediaTalkingUsers(
			this.meetingId,
			speakers.map((speaker) => speaker.identity)
		);
	};

	private readonly onConnectionQualityChanged = (
		quality: ConnectionQuality,
		participant: Participant
	): void => {
		useStore.getState().setMediaConnectionQuality(this.meetingId, participant.identity, quality);
	};

	private readonly onAudioPlaybackStatusChanged = (): void => {
		const blocked = !this.room.canPlaybackAudio;
		useStore.getState().setAudioPlaybackBlocked(this.meetingId, blocked);
		this.setAudioUnlock(blocked);
	};
}
