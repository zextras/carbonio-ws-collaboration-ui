/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionQuality,
	ConnectionState,
	DisconnectReason,
	LocalParticipant,
	LocalTrack,
	LocalTrackPublication,
	LocalVideoTrack,
	Participant,
	RemoteParticipant,
	RemoteTrack,
	RemoteTrackPublication,
	Room,
	RoomEvent,
	Track,
	ScreenShareCaptureOptions,
	TrackPublication,
	TrackPublishOptions,
	VideoCaptureOptions
} from 'livekit-client';

import {
	backgroundMode,
	createBackgroundProcessor,
	isBackgroundProcessor
} from './backgroundProcessor';
import MediaDiagnostics from './MediaDiagnostics';
import RemoteAudioPlayer from './RemoteAudioPlayer';
import { buildRoomOptions } from './roomOptions';
import { fetchTurnIceServers } from './TurnCredentials';
import { SOUND_NOTIFICATION_PARTICIPANT_THRESHOLD } from '../../constants/appConstants';
import { EventName, sendCustomEvent } from '../../hooks/useEventListener';
import useStore from '../../store/Store';
import { STREAM_TYPE, VirtualBackgroundType } from '../../types/store/ActiveMeetingTypes';
import {
	MediaConnectionState,
	MediaEndReason,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { RootStore } from '../../types/store/StoreTypes';
import { responseStatus } from '../../utils/FetchUtils';
import { MeetingSoundFeedback, sendAudioFeedback } from '../../utils/MeetingsUtils';
import { getMediaConnection } from '../apis/MeetingsApi';

export type InitialMediaSettings = {
	enabled: boolean;
	deviceId?: string;
};

export const RETRY_DELAYS_MS = [2_000, 5_000, 10_000, 20_000, 30_000];

export const STABLE_CONNECTION_MS = 30_000;

export const TURN_ATTEMPTS = 3;

export const HAND_RAISED_AT_ATTRIBUTE = 'hand_raised_at';

export const MODERATION_TOPIC = 'carbonio.moderation';

const FINAL_DISCONNECT_REASONS: ReadonlyMap<DisconnectReason, MediaEndReason> = new Map([
	[DisconnectReason.DUPLICATE_IDENTITY, MediaEndReason.CLASHED],
	[DisconnectReason.PARTICIPANT_REMOVED, MediaEndReason.KICKED],
	[DisconnectReason.ROOM_DELETED, MediaEndReason.STOPPED]
]);

const SCREEN_SHARE_CAPTURE: ScreenShareCaptureOptions = { audio: false };

const SCREEN_SHARE_PUBLISH: TrackPublishOptions = { simulcast: false };

export type CameraCaptureOptions = Pick<VideoCaptureOptions, 'facingMode'>;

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

const DEVICE_STREAM_TYPES: Partial<Record<MediaDeviceKind, STREAM_TYPE>> = {
	audioinput: STREAM_TYPE.AUDIO,
	videoinput: STREAM_TYPE.VIDEO
};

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

	private readonly audioPlayer = new RemoteAudioPlayer();

	private readonly diagnostics: MediaDiagnostics;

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

	private microphoneEnabled: boolean;

	private cameraEnabled: boolean;

	private cameraCapture: CameraCaptureOptions = {};

	private background = VirtualBackgroundType.NONE;

	constructor(
		meetingId: string,
		initialAudio: InitialMediaSettings = { enabled: false },
		initialVideo: InitialMediaSettings = { enabled: false }
	) {
		this.meetingId = meetingId;
		this.microphoneEnabled = initialAudio.enabled;
		this.cameraEnabled = initialVideo.enabled;
		this.room = new Room(
			buildRoomOptions(useStore.getState().session.attributes?.videoSimulcastTiers, {
				audioDeviceId: initialAudio.deviceId,
				videoDeviceId: initialVideo.deviceId
			})
		);
		this.room
			.on(RoomEvent.ConnectionStateChanged, this.onConnectionStateChanged)
			.on(RoomEvent.Disconnected, this.onDisconnected)
			.on(RoomEvent.TrackSubscribed, this.onTrackSubscribed)
			.on(RoomEvent.TrackUnsubscribed, this.onTrackUnsubscribed)
			.on(RoomEvent.TrackMuted, this.onTrackMuted)
			.on(RoomEvent.TrackUnmuted, this.onTrackUnmuted)
			.on(RoomEvent.TrackPublished, this.onPublicationChanged)
			.on(RoomEvent.TrackUnpublished, this.onPublicationChanged)
			.on(RoomEvent.LocalTrackPublished, this.onLocalTrackPublished)
			.on(RoomEvent.LocalTrackUnpublished, this.onLocalTrackUnpublished)
			.on(RoomEvent.ParticipantConnected, this.onParticipantConnected)
			.on(RoomEvent.ParticipantAttributesChanged, this.onParticipantAttributesChanged)
			.on(RoomEvent.DataReceived, this.onDataReceived)
			.on(RoomEvent.ParticipantDisconnected, this.onParticipantDisconnected)
			.on(RoomEvent.ActiveSpeakersChanged, this.onActiveSpeakersChanged)
			.on(RoomEvent.ConnectionQualityChanged, this.onConnectionQualityChanged)
			.on(RoomEvent.AudioPlaybackStatusChanged, this.onAudioPlaybackStatusChanged)
			.on(RoomEvent.ActiveDeviceChanged, this.onActiveDeviceChanged);
		this.diagnostics = new MediaDiagnostics(meetingId);
		this.diagnostics.watch(this.room);
		useStore.getState().initMeetingMedia(meetingId);
	}

	private get myUserId(): string {
		return useStore.getState().session.id ?? '';
	}

	get closed(): boolean {
		return this.closing !== undefined;
	}

	private get participant(): LocalParticipant {
		return this.room.localParticipant;
	}

	private get connected(): boolean {
		return this.room.state === ConnectionState.Connected;
	}

	private enqueue<T>(operation: () => Promise<T>): Promise<T> {
		const run = this.operations.then(operation, operation);
		this.operations = run.catch(() => undefined);
		return run;
	}

	private failsOnThisConnection(epoch: number): boolean {
		return !this.closed && this.connected && epoch === this.connectionEpoch;
	}

	connect(): void {
		if (this.started || this.closed) return;
		this.started = true;
		this.establish();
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
				rtcConfig: { iceServers }
			});
		} catch (reason) {
			this.diagnostics.record('connectFailed', { error: reason, status: responseStatus(reason) });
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
		this.diagnostics.record('retryScheduled', { attempt: this.retryAttempt, delay });
		this.retryTimer = setTimeout(() => {
			this.retryTimer = undefined;
			this.establish();
		}, delay);
	}

	private async publishIntendedMedia(): Promise<void> {
		if (this.closed) return;
		const epoch = this.connectionEpoch;
		const failed =
			(source: Track.Source, turnOff: () => void) =>
			(reason: unknown): void => {
				if (this.closed) return;
				console.warn(reason);
				const onThisConnection = this.failsOnThisConnection(epoch);
				this.recordPublishFailure(source, reason, onThisConnection);
				if (onThisConnection) turnOff();
			};
		await Promise.all([
			this.publishMicrophone().catch(
				failed(Track.Source.Microphone, () => {
					this.microphoneEnabled = false;
				})
			),
			this.cameraEnabled
				? this.enableCamera().catch(
						failed(Track.Source.Camera, () => {
							this.cameraEnabled = false;
						})
					)
				: undefined
		]);
	}

	private recordPublishFailure(
		source: Track.Source,
		reason: unknown,
		onThisConnection: boolean
	): void {
		this.diagnostics.record('publishFailed', {
			source,
			onThisConnection,
			connectionState: this.room.state,
			error: reason
		});
	}

	// setXEnabled cannot drop a capture that resolves after a leave, so new captures are published here
	private async publishCapture(
		capturing: Promise<LocalTrack[]>,
		prepare: (track: LocalTrack) => Promise<void>,
		options?: TrackPublishOptions
	): Promise<void> {
		const [track] = await capturing;
		if (this.closed) {
			track.stop();
			return;
		}
		try {
			await prepare(track);
			if (this.closed) {
				track.stop();
				return;
			}
			await this.participant.publishTrack(track, options);
		} catch (reason) {
			track.stop();
			throw reason;
		}
		if (this.closed) track.stop();
	}

	private async publishMicrophone(): Promise<void> {
		const publication = this.participant.getTrackPublication(Track.Source.Microphone);
		if (!publication) {
			await this.publishCapture(this.participant.createTracks({ audio: true }), async (track) => {
				// Captured while muted, as main does, to keep a Bluetooth headset in HFP and unmute without a gap
				if (!this.microphoneEnabled) await track.mute();
			});
		} else if (this.microphoneEnabled && publication.isMuted) {
			await this.participant.setMicrophoneEnabled(true);
		}
		if (
			!this.closed &&
			!this.microphoneEnabled &&
			this.isPublishedUnmuted(Track.Source.Microphone)
		) {
			await this.participant.setMicrophoneEnabled(false);
		}
	}

	private isPublishedUnmuted(source: Track.Source): boolean {
		const publication = this.participant.getTrackPublication(source);
		return !!publication && !publication.isMuted;
	}

	muteMicrophone(): void {
		this.microphoneEnabled = false;
		this.participant.setMicrophoneEnabled(false).catch((reason) => console.warn(reason));
	}

	unmuteMicrophone(): Promise<void> {
		this.microphoneEnabled = true;
		return this.enqueue(async () => {
			if (!this.microphoneEnabled || this.closed || !this.connected) return;
			const epoch = this.connectionEpoch;
			try {
				await this.publishMicrophone();
			} catch (reason) {
				const onThisConnection = this.failsOnThisConnection(epoch);
				this.recordPublishFailure(Track.Source.Microphone, reason, onThisConnection);
				if (!onThisConnection) return;
				this.microphoneEnabled = false;
				throw reason;
			}
		});
	}

	switchMicrophone(deviceId: string): Promise<void> {
		return this.enqueue(async () => {
			await this.room.switchActiveDevice('audioinput', deviceId);
		});
	}

	private async enableCamera(): Promise<void> {
		const publication = this.participant.getTrackPublication(Track.Source.Camera);
		if (!publication) {
			await this.publishCapture(
				this.participant.createTracks({ video: { ...this.cameraCapture } }),
				(track) => this.startBackground(track as LocalVideoTrack)
			);
		} else if (publication.isMuted) {
			await this.participant.setCameraEnabled(true);
			await this.applyBackground();
		}
		if (!this.closed && !this.cameraEnabled && this.isPublishedUnmuted(Track.Source.Camera)) {
			await this.participant.setCameraEnabled(false);
		}
	}

	startVideo(capture: CameraCaptureOptions = {}): Promise<void> {
		this.cameraEnabled = true;
		this.cameraCapture = capture;
		return this.enqueue(async () => {
			if (!this.cameraEnabled || this.closed || !this.connected) return;
			const epoch = this.connectionEpoch;
			try {
				await this.enableCamera();
			} catch (reason) {
				const onThisConnection = this.failsOnThisConnection(epoch);
				this.recordPublishFailure(Track.Source.Camera, reason, onThisConnection);
				if (!onThisConnection) return;
				this.cameraEnabled = false;
				throw reason;
			}
		});
	}

	stopVideo(): Promise<void> {
		this.cameraEnabled = false;
		return this.enqueue(async () => {
			if (this.cameraEnabled) return;
			await this.participant.setCameraEnabled(false);
		});
	}

	switchCamera(deviceId: string): Promise<void> {
		return this.enqueue(async () => {
			await this.room.switchActiveDevice('videoinput', deviceId);
		});
	}

	setBackground(background: VirtualBackgroundType): Promise<void> {
		this.background = background;
		return this.enqueue(() => this.applyBackground());
	}

	private async changeBackground(change: () => Promise<void>): Promise<void> {
		try {
			await change();
		} catch (reason) {
			console.warn(reason);
			this.diagnostics.record('backgroundFailed', { background: this.background, error: reason });
		}
	}

	private startBackground(track: LocalVideoTrack): Promise<void> {
		return this.changeBackground(async () => {
			if (this.background === VirtualBackgroundType.NONE) return;
			const processor = await createBackgroundProcessor(this.background);
			if (!processor) return;
			try {
				await track.setProcessor(processor);
			} catch (reason) {
				await processor.destroy().catch(() => undefined);
				throw reason;
			}
		});
	}

	private applyBackground(): Promise<void> {
		const publication = this.participant.getTrackPublication(Track.Source.Camera);
		const track = publication?.videoTrack;
		if (!track) return Promise.resolve();
		const processor = track.getProcessor();
		if (this.background === VirtualBackgroundType.NONE) {
			return processor ? this.changeBackground(() => track.stopProcessor()) : Promise.resolve();
		}
		if (isBackgroundProcessor(processor)) {
			return this.changeBackground(() => processor.switchTo(backgroundMode(this.background)));
		}
		if (publication.isMuted) return Promise.resolve();
		return this.startBackground(track);
	}

	startScreenShare(): Promise<void> {
		return this.enqueue(async () => {
			if (this.closed || this.participant.getTrackPublication(Track.Source.ScreenShare)) return;
			await this.publishCapture(
				this.participant.createScreenTracks(SCREEN_SHARE_CAPTURE),
				async () => undefined,
				SCREEN_SHARE_PUBLISH
			).catch((reason) => {
				this.recordPublishFailure(Track.Source.ScreenShare, reason, !this.closed);
				throw reason;
			});
		});
	}

	stopScreenShare(): Promise<void> {
		return this.enqueue(async () => {
			await this.participant.setScreenShareEnabled(false);
		});
	}

	private updateStore(update: (store: RootStore) => void): void {
		if (!this.disposed) update(useStore.getState());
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
		this.diagnostics.stop();
		await this.room.disconnect(true).catch(() => undefined);
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		this.close();
		this.audioPlayer.dispose();
		useStore.getState().clearMeetingMedia(this.meetingId);
	}

	private readonly onConnectionStateChanged = (state: ConnectionState): void => {
		if (state !== ConnectionState.Connected) this.connectionEpoch += 1;
		this.watchStability(state === ConnectionState.Connected);
		const store = useStore.getState();
		switch (state) {
			case ConnectionState.Connected:
				this.syncAllParticipants();
				store.setMediaConnectionState(this.meetingId, MediaConnectionState.CONNECTED);
				this.enqueue(() => this.publishIntendedMedia());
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
		this.diagnostics.record('mediaEnded', { reason });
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
			this.microphoneEnabled = !muted;
			sendAudioFeedback(
				muted ? MeetingSoundFeedback.MEETING_AUDIO_OFF : MeetingSoundFeedback.MEETING_AUDIO_ON
			);
		}
		if (participant.isLocal && publication.source === Track.Source.Camera) {
			this.cameraEnabled = !muted;
		}
		const type = streamTypeOf(publication.source);
		if (type) {
			const userId = participant.isLocal ? this.myUserId : participant.identity;
			useStore.getState().setMediaTrackMuted(this.meetingId, userId, type, muted);
		}
		this.syncParticipant(participant);
	}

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

	private syncAllParticipants(): void {
		this.syncParticipant(this.room.localParticipant, false);
		this.room.remoteParticipants.forEach((participant) => this.syncParticipant(participant, false));
	}

	private readonly onPublicationChanged = (
		_publication: TrackPublication,
		participant: Participant
	): void => this.syncParticipant(participant);

	private readonly onLocalTrackPublished = (
		publication: LocalTrackPublication,
		participant: LocalParticipant
	): void => {
		const type = streamTypeOf(publication.source);
		if (type && publication.track) {
			useStore
				.getState()
				.setMediaTrack(this.meetingId, this.myUserId, type, publication.track, publication.isMuted);
		}
		this.syncParticipant(participant);
	};

	private readonly onLocalTrackUnpublished = (
		publication: LocalTrackPublication,
		participant: LocalParticipant
	): void => {
		const type = streamTypeOf(publication.source);
		if (type) useStore.getState().removeMediaTrack(this.meetingId, this.myUserId, type);
		this.syncParticipant(participant);
	};

	private readonly onParticipantConnected = (participant: RemoteParticipant): void =>
		this.syncParticipant(participant, false);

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

	private readonly onActiveDeviceChanged = (kind: MediaDeviceKind, deviceId: string): void => {
		const type = DEVICE_STREAM_TYPES[kind];
		if (type) this.updateStore((store) => store.setSelectedDeviceId(type, deviceId));
	};

	private readonly onAudioPlaybackStatusChanged = (): void => {
		const blocked = !this.room.canPlaybackAudio;
		useStore.getState().setAudioPlaybackBlocked(this.meetingId, blocked);
		this.setAudioUnlock(blocked);
	};
}
