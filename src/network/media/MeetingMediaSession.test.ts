/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	BackgroundProcessor,
	BackgroundProcessorWrapper,
	supportsBackgroundProcessors
} from '@livekit/track-processors';
import {
	ConnectionQuality,
	ConnectionState,
	DisconnectReason,
	LocalAudioTrack,
	LocalVideoTrack,
	RoomEvent,
	RoomOptions,
	Track
} from 'livekit-client';
import * as LiveKit from 'livekit-client';
import { noop, sum } from 'lodash';
import { MockInstance } from 'vitest';

import { backgroundAssetPaths } from './backgroundAssets';
import { BLUR_RADIUS } from './backgroundProcessor';
import MeetingMediaSession, {
	HAND_RAISED_AT_ATTRIBUTE,
	InitialMediaSettings,
	MODERATION_TOPIC,
	RETRY_DELAYS_MS,
	STABLE_CONNECTION_MS,
	TURN_ATTEMPTS
} from './MeetingMediaSession';
import { REMOTE_AUDIO_CONTAINER_ID } from './RemoteAudioPlayer';
import * as TurnCredentials from './TurnCredentials';
import { EventName } from '../../hooks/useEventListener';
import { virtualBackgroundImages } from '../../meetings/components/virtualBackground/virtualBackgroundImages';
import useStore from '../../store/Store';
import {
	createMockLocalParticipant,
	createMockMediaStreamTrack,
	createMockParticipant,
	createMockPublication,
	createMockRemoteTrack,
	getMockRoom,
	MockLiveKitRoom,
	MockLocalTrack
} from '../../tests/createLiveKitMock';
import { mockPlayAudio } from '../../tests/setupTests';
import { STREAM_TYPE, VirtualBackgroundType } from '../../types/store/ActiveMeetingTypes';
import {
	MediaConnectionState,
	MediaEndReason,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { AttributesList } from '../../types/store/SessionTypes';
import { ResponseError } from '../../utils/FetchUtils';
import * as MeetingsApi from '../apis/MeetingsApi';
import { MediaDiagnosticEvent } from '../apis/MeetingsApi';

const meetingId = 'meetingId';
const myUserId = 'myUserId';
const remoteUserId = 'remoteUserId';
const host = 'carbonio.example.test';
const mediaConnection = { path: '/services/videoserver', token: 'media-token' };
const iceServers = [{ urls: 'turn:turn.example.test:3478', username: 'user', credential: 'pwd' }];
const controlledError = 'Controlled error';
const noMicrophone = 'Controlled error: no microphone';
const LIVEKIT_PENDING_PUBLICATION_WAIT_MS = 10_000;

const blurMode = 'background-blur';

const imageMode = 'virtual-background';

const noWebGl = 'no WebGL context';

const media = (): ReturnType<typeof useStore.getState>['meetingMedia'] =>
	useStore.getState().meetingMedia;

const localTrack = (type: STREAM_TYPE): MockLocalTrack | undefined =>
	media()?.tracks[`${myUserId}-${type}`]?.track as MockLocalTrack | undefined;

let session: MeetingMediaSession | undefined;
let room: MockLiveKitRoom;

const createSession = (
	audio: InitialMediaSettings = { enabled: false },
	video: InitialMediaSettings = { enabled: false }
): MeetingMediaSession => {
	session = new MeetingMediaSession(meetingId, audio, video);
	room = getMockRoom(session);
	return session;
};

const connectedSession = async (
	audio: InitialMediaSettings = { enabled: false },
	video: InitialMediaSettings = { enabled: false }
): Promise<MeetingMediaSession> => {
	const created = createSession(audio, video);
	created.connect();
	await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
	return created;
};

const activeSession = async (
	audio: InitialMediaSettings = { enabled: false },
	video: InitialMediaSettings = { enabled: false }
): Promise<MeetingMediaSession> => {
	useStore.getState().meetingConnection(meetingId, audio, video);
	onTestFinished(() => useStore.getState().meetingDisconnection(meetingId));
	session = useStore.getState().activeMeeting!.mediaSession;
	room = getMockRoom(session);
	session.connect();
	await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
	return session;
};

const selectedDevices = (): { audio?: string; video?: string } => {
	const localStreams = useStore.getState().activeMeeting?.localStreams;
	return { audio: localStreams?.selectedAudioDeviceId, video: localStreams?.selectedVideoDeviceId };
};

const deferred = <T>(): { promise: Promise<T>; resolve: (value: T) => void } => {
	let resolve: (value: T) => void = noop;
	const promise = new Promise<T>((done) => {
		resolve = done;
	});
	return { promise, resolve };
};

const publishedTrack = (source: Track.Source): MockLocalTrack | undefined =>
	room.localParticipant.getTrackPublication(source)?.track as MockLocalTrack | undefined;

const endLocalTrack = (track: MockLocalTrack): void => {
	Object.assign(track.mediaStreamTrack, { readyState: 'ended' });
	track.emit('ended', track);
};

const loseConnectionAndRetry = async (): Promise<void> => {
	room.loseConnection(DisconnectReason.SIGNAL_CLOSE);
	await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
	await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
};

const ownCallState = (): ParticipantCallState | undefined => media()?.participants[myUserId];

const captureRequests = (kind: 'audio' | 'video'): unknown[] =>
	room.localParticipant.createTracks.mock.calls
		.map(([options]) => options as Record<string, unknown>)
		.filter((options) => options[kind] !== undefined);

const failNextCapture = (kind: 'audio' | 'video', reason: Error): void => {
	const capture = room.localParticipant.createTracks.getMockImplementation() as (
		options: unknown
	) => Promise<MockLocalTrack[]>;
	let failed = false;
	room.localParticipant.createTracks.mockImplementation(async (options) => {
		if (!failed && (options as Record<string, unknown>)[kind]) {
			failed = true;
			throw reason;
		}
		return capture(options);
	});
};

const allCaptures = (): MediaStreamTrack[] =>
	(LiveKit as unknown as { mockCaptures: MediaStreamTrack[] }).mockCaptures;

const liveCapturesSince = (count: number, kind: string): MediaStreamTrack[] =>
	allCaptures()
		.slice(count)
		.filter((capture) => capture.kind === kind && capture.readyState === 'live');

let getMediaConnection: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	Object.assign(window.location, { host });
	useStore.getState().setLoginInfo({ id: myUserId, name: 'Me' });
	getMediaConnection = vi
		.spyOn(MeetingsApi, 'getMediaConnection')
		.mockResolvedValue(mediaConnection);
	vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue(iceServers);
});

afterEach(() => {
	session?.dispose();
	session = undefined;
});

describe('MeetingMediaSession', () => {
	describe('Room setup', () => {
		test('creates the room with the simulcast tiers of the session and no connection', () => {
			useStore.getState().setCapabilities({
				videoSimulcastTiers: [
					{ name: 'high', height: 720 },
					{ name: 'low', height: 180 },
					{ name: 'medium', height: 360 }
				]
			} as AttributesList);
			createSession();
			const options = room.options as RoomOptions;
			expect(options.adaptiveStream).toBeTruthy();
			expect(options.dynacast).toBe(true);
			expect(options.publishDefaults?.videoCodec).toBe('vp8');
			expect(options.publishDefaults?.simulcast).toBe(true);
			expect(options.publishDefaults?.videoSimulcastLayers?.map((layer) => layer.height)).toEqual([
				180, 360
			]);
			expect(room.connect).not.toHaveBeenCalled();
			expect(media()).toEqual(
				expect.objectContaining({ meetingId, connectionState: MediaConnectionState.CONNECTING })
			);
		});

		test('connects to the media path of the current host with the TURN servers', async () => {
			await connectedSession();
			expect(getMediaConnection).toHaveBeenCalledWith(meetingId);
			expect(room.connect).toHaveBeenCalledWith(
				`wss://${host}${mediaConnection.path}`,
				mediaConnection.token,
				{ rtcConfig: { iceServers } }
			);
		});

		test('connects with an empty ICE server list when there is no TURN', async () => {
			vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
			await connectedSession();
			expect(room.connect).toHaveBeenCalledWith(expect.any(String), mediaConnection.token, {
				rtcConfig: { iceServers: [] }
			});
		});

		test('retries the connection when the TURN credentials cannot be fetched', async () => {
			const fetchTurnIceServers = vi
				.spyOn(TurnCredentials, 'fetchTurnIceServers')
				.mockRejectedValueOnce(new Error('Controlled error: TURN unavailable'));
			createSession();
			session?.connect();
			await vi.waitFor(() =>
				expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING)
			);
			expect(room.connect).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(fetchTurnIceServers).toHaveBeenCalledTimes(2);
			expect(room.connect).toHaveBeenCalledExactlyOnceWith(
				expect.any(String),
				mediaConnection.token,
				{ rtcConfig: { iceServers } }
			);
		});

		test('connects without TURN after a bounded number of failed TURN fetches', async () => {
			const fetchTurnIceServers = vi
				.spyOn(TurnCredentials, 'fetchTurnIceServers')
				.mockRejectedValue(new Error('Controlled error: TURN unavailable'));
			createSession();
			session?.connect();
			await vi.waitFor(() =>
				expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING)
			);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(room.connect).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1]);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(fetchTurnIceServers).toHaveBeenCalledTimes(TURN_ATTEMPTS);
			expect(room.connect).toHaveBeenCalledExactlyOnceWith(
				expect.any(String),
				mediaConnection.token,
				{ rtcConfig: { iceServers: [] } }
			);
		});

		test('connect is idempotent', async () => {
			const created = await connectedSession();
			created.connect();
			expect(getMediaConnection).toHaveBeenCalledTimes(1);
		});

		test('captures on the devices chosen before joining and stops the tracks LiveKit unpublishes', () => {
			createSession({ enabled: true, deviceId: 'mic1' }, { enabled: false, deviceId: 'cam1' });
			const options = room.options as RoomOptions;
			expect(options.audioCaptureDefaults).toEqual({
				echoCancellation: true,
				noiseSuppression: true,
				autoGainControl: true,
				deviceId: 'mic1'
			});
			expect(options.videoCaptureDefaults?.deviceId).toBe('cam1');
			expect(options.stopLocalTrackOnUnpublish).toBe(true);
		});
	});

	describe('Initial media', () => {
		test('captures the microphone at join and publishes it muted when audio is disabled', async () => {
			await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = publishedTrack(Track.Source.Microphone)!;
			expect(room.localParticipant.createTracks).toHaveBeenCalledExactlyOnceWith({ audio: true });
			expect(microphone.mute.mock.invocationCallOrder[0]).toBeLessThan(
				room.localParticipant.publishTrack.mock.invocationCallOrder[0]
			);
			expect(microphone.isMuted).toBe(true);
			expect(microphone.mediaStreamTrack.stop).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.AUDIO)).toBe(microphone);
			expect(media()?.tracks[`${myUserId}-${STREAM_TYPE.AUDIO}`]?.muted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
		});

		test('captures the microphone on the chosen device and publishes it unmuted when audio is enabled', async () => {
			await connectedSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			expect(captureRequests('audio')).toStrictEqual([{ audio: true }]);
			expect(publishedTrack(Track.Source.Microphone)?.captureOptions.deviceId).toBe('mic1');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(false);
		});

		test('captures the camera on the chosen device and publishes it when video is enabled', async () => {
			await connectedSession({ enabled: false }, { enabled: true, deviceId: 'cam1' });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(captureRequests('video')).toStrictEqual([{ video: {} }]);
			expect(publishedTrack(Track.Source.Camera)?.captureOptions.deviceId).toBe('cam1');
			expect(localTrack(STREAM_TYPE.VIDEO)).toBe(publishedTrack(Track.Source.Camera));
		});

		test('captures and publishes nothing before the room is connected', async () => {
			const created = createSession({ enabled: true }, { enabled: true });
			room.connect.mockImplementationOnce(() => new Promise<void>(noop));
			created.connect();
			await vi.waitFor(() => expect(room.connect).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			expect(room.localParticipant.createTracks).not.toHaveBeenCalled();
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
			expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
		});
	});

	describe('Initial media failures', () => {
		test('a microphone that cannot be captured at join is captured on the next unmute', async () => {
			createSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(noMicrophone));
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			expect(publishedTrack(Track.Source.Microphone)).toBeUndefined();
			expect(ownCallState()?.audio).toBe(false);
			await session!.unmuteMicrophone();
			expect(captureRequests('audio')).toHaveLength(2);
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(false);
			expect(localTrack(STREAM_TYPE.AUDIO)).toBe(publishedTrack(Track.Source.Microphone));
			expect(ownCallState()?.audio).toBe(true);
		});

		test('a microphone enabled at join that LiveKit cannot publish stays off on the next connection', async () => {
			createSession({ enabled: true });
			room.localParticipant.publishTrack.mockRejectedValueOnce(
				new Error('Controlled error: publish rejected')
			);
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			expect(ownCallState()?.audio).toBe(false);
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(true);
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
		});

		test('a camera enabled at join that cannot be captured stays off on the next connection', async () => {
			createSession({ enabled: false }, { enabled: true });
			failNextCapture('video', new Error('Controlled error: no camera'));
			session!.connect();
			await vi.waitFor(() => expect(captureRequests('video')).toHaveLength(1));
			await vi.advanceTimersByTimeAsync(0);
			expect(ownCallState()?.video).toBe(false);
			await loseConnectionAndRetry();
			await vi.advanceTimersByTimeAsync(0);
			expect(captureRequests('video')).toHaveLength(1);
			expect(ownCallState()?.video).toBe(false);
		});
	});

	describe('After close', () => {
		const startNextMeeting = (): void => {
			useStore.getState().meetingConnection(meetingId);
			onTestFinished(() => useStore.getState().meetingDisconnection(meetingId));
		};

		test('a leave during the microphone capture stops the capture without publishing it', async () => {
			const capture = deferred<MockLocalTrack[]>();
			createSession();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await session!.close();
			const microphone = new LocalAudioTrack(
				createMockMediaStreamTrack('audio'),
				{},
				false
			) as unknown as MockLocalTrack;
			capture.resolve([microphone]);
			await vi.advanceTimersByTimeAsync(0);
			expect(microphone.stop).toHaveBeenCalled();
			expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
		});

		test('a leave during the camera prompt stops the camera at once without publishing it', async () => {
			const created = await connectedSession();
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			const starting = created.startVideo();
			await vi.waitFor(() =>
				expect(room.localParticipant.createTracks).toHaveBeenCalledWith({ video: {} })
			);
			await created.close();
			const camera = new LocalVideoTrack(
				createMockMediaStreamTrack('video'),
				{},
				false
			) as unknown as MockLocalTrack;
			camera.source = Track.Source.Camera;
			capture.resolve([camera]);
			await vi.advanceTimersByTimeAsync(0);
			expect(camera.stop).toHaveBeenCalled();
			expect(camera.published).toBe(false);
			await starting;
		});

		test('a leave during the prompt of a microphone enabled at join stops it at once without publishing it', async () => {
			const capture = deferred<MockLocalTrack[]>();
			createSession({ enabled: true });
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await session!.close();
			const microphone = new LocalAudioTrack(
				createMockMediaStreamTrack('audio'),
				{},
				false
			) as unknown as MockLocalTrack;
			microphone.source = Track.Source.Microphone;
			capture.resolve([microphone]);
			await vi.advanceTimersByTimeAsync(0);
			expect(microphone.stop).toHaveBeenCalled();
			expect(microphone.published).toBe(false);
		});

		test('a leave during the screen picker stops the screen at once without publishing it', async () => {
			const created = await connectedSession();
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createScreenTracks.mockImplementationOnce(() => capture.promise);
			const sharing = created.startScreenShare();
			await vi.waitFor(() => expect(room.localParticipant.createScreenTracks).toHaveBeenCalled());
			await created.close();
			const screen = new LocalVideoTrack(
				createMockMediaStreamTrack('video'),
				{},
				false
			) as unknown as MockLocalTrack;
			screen.source = Track.Source.ScreenShare;
			capture.resolve([screen]);
			await vi.advanceTimersByTimeAsync(0);
			expect(screen.stop).toHaveBeenCalled();
			expect(screen.published).toBe(false);
			await sharing.catch(noop);
		});

		test('media actions after close do nothing', async () => {
			const created = await connectedSession();
			await created.close();
			await created.startVideo();
			await created.unmuteMicrophone();
			await created.startScreenShare();
			expect(room.localParticipant.createTracks).toHaveBeenCalledOnce();
			expect(captureRequests('video')).toHaveLength(0);
			expect(room.localParticipant.createScreenTracks).not.toHaveBeenCalled();
			expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
			expect(room.localParticipant.setScreenShareEnabled).not.toHaveBeenCalled();
		});

		test('a device switch completed after dispose does not touch the next meeting', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const switched = deferred<void>();
			room.switchActiveDevice.mockImplementationOnce(
				async (kind: MediaDeviceKind, deviceId: string) => {
					await switched.promise;
					room.emit(RoomEvent.ActiveDeviceChanged, kind, deviceId);
					return true;
				}
			);
			const switching = created.switchMicrophone('mic2');
			await vi.waitFor(() => expect(room.switchActiveDevice).toHaveBeenCalled());
			created.dispose();
			startNextMeeting();
			switched.resolve();
			await switching;
			expect(selectedDevices().audio).toBeUndefined();
		});
	});

	describe('Connection lifecycle', () => {
		test('reports reconnecting while LiveKit resumes the session', async () => {
			await connectedSession();
			room.setConnectionState(ConnectionState.Reconnecting);
			expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING);
			room.setConnectionState(ConnectionState.Connected);
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
		});

		test('retries with a fresh token when LiveKit gives up', async () => {
			await connectedSession();
			const remoteTrack = createMockRemoteTrack(Track.Source.Camera);
			room.emit(
				RoomEvent.TrackSubscribed,
				remoteTrack,
				createMockPublication(Track.Source.Camera),
				createMockParticipant(remoteUserId)
			);
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`]).toBeUndefined();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(room.connect).toHaveBeenCalledTimes(2));
			expect(getMediaConnection).toHaveBeenCalledTimes(2);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
		});

		test('retries when the first connection fails', async () => {
			createSession();
			room.connect.mockRejectedValueOnce(new Error('could not establish signal connection'));
			session?.connect();
			await vi.waitFor(() =>
				expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING)
			);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(room.connect).toHaveBeenCalledTimes(2);
		});

		test('retries when the media connection cannot be fetched', async () => {
			getMediaConnection.mockRejectedValueOnce(new Error('424'));
			createSession();
			session?.connect();
			await vi.waitFor(() =>
				expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING)
			);
			expect(room.connect).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(room.connect).toHaveBeenCalledTimes(1));
		});

		test.each([DisconnectReason.SERVER_SHUTDOWN, DisconnectReason.CLIENT_INITIATED])(
			'retries with a fresh token after a disconnect with reason %s that the session did not request',
			async (reason) => {
				await connectedSession();
				const ended = vi.fn();
				window.addEventListener(EventName.MEETING_MEDIA_ENDED, ended);
				onTestFinished(() => window.removeEventListener(EventName.MEETING_MEDIA_ENDED, ended));
				room.state = ConnectionState.Disconnected;
				room.emit(RoomEvent.Disconnected, reason);
				expect(ended).not.toHaveBeenCalled();
				expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING);
				await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
				await vi.waitFor(() => expect(room.connect).toHaveBeenCalledTimes(2));
				expect(getMediaConnection).toHaveBeenCalledTimes(2);
				await vi.waitFor(() =>
					expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED)
				);
			}
		);

		test('keeps retrying on the backoff schedule while a restarted videoserver is down', async () => {
			vi.useFakeTimers({ shouldAdvanceTime: false });
			onTestFinished(() => {
				vi.useFakeTimers({ shouldAdvanceTime: true });
			});
			await connectedSession();
			getMediaConnection
				.mockRejectedValueOnce(new Error('424'))
				.mockRejectedValueOnce(new Error('424'));
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SERVER_SHUTDOWN);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(getMediaConnection).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1] - 1);
			expect(getMediaConnection).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(getMediaConnection).toHaveBeenCalledTimes(3);
			expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[2]);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(room.connect).toHaveBeenCalledTimes(2);
		});

		test('keeps the backoff until a new connection has stayed up long enough', async () => {
			vi.useFakeTimers({ shouldAdvanceTime: false });
			onTestFinished(() => {
				vi.useFakeTimers({ shouldAdvanceTime: true });
			});
			await connectedSession();
			const drop = (): void => {
				room.state = ConnectionState.Disconnected;
				room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			};
			drop();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(room.connect).toHaveBeenCalledTimes(2);
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);

			drop();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1] - 1);
			expect(room.connect).toHaveBeenCalledTimes(2);
			await vi.advanceTimersByTimeAsync(1);
			expect(room.connect).toHaveBeenCalledTimes(3);

			await vi.advanceTimersByTimeAsync(STABLE_CONNECTION_MS);
			drop();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(room.connect).toHaveBeenCalledTimes(4);
		});

		test.each([
			[DisconnectReason.PARTICIPANT_REMOVED, MediaEndReason.KICKED],
			[DisconnectReason.ROOM_DELETED, MediaEndReason.STOPPED],
			[DisconnectReason.DUPLICATE_IDENTITY, MediaEndReason.CLASHED]
		])(
			'does not retry after the final disconnect reason %s and reports the end as %s',
			async (reason, endReason) => {
				await connectedSession();
				const ended: unknown[] = [];
				const listener = (event: Event): void => {
					ended.push((event as CustomEvent).detail);
				};
				window.addEventListener(EventName.MEETING_MEDIA_ENDED, listener);
				onTestFinished(() => window.removeEventListener(EventName.MEETING_MEDIA_ENDED, listener));
				room.state = ConnectionState.Disconnected;
				room.emit(RoomEvent.Disconnected, reason);
				expect(media()?.connectionState).toBe(MediaConnectionState.DISCONNECTED);
				expect(ended).toEqual([{ meetingId, reason: endReason }]);
				await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
				expect(room.connect).toHaveBeenCalledTimes(1);
			}
		);

		test('stops retrying and reports the removal when WSC no longer lists the participant', async () => {
			await connectedSession();
			const ended: unknown[] = [];
			const listener = (event: Event): void => {
				ended.push((event as CustomEvent).detail);
			};
			window.addEventListener(EventName.MEETING_MEDIA_ENDED, listener);
			onTestFinished(() => window.removeEventListener(EventName.MEETING_MEDIA_ENDED, listener));
			getMediaConnection
				.mockResolvedValueOnce(mediaConnection)
				.mockRejectedValueOnce(new ResponseError(404));
			room.connect.mockRejectedValueOnce(new Error('could not establish signal connection'));
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(ended).toEqual([]);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[1]);
			await vi.waitFor(() =>
				expect(ended).toEqual([{ meetingId, reason: MediaEndReason.REMOVED }])
			);
			expect(media()?.connectionState).toBe(MediaConnectionState.DISCONNECTED);
			await vi.advanceTimersByTimeAsync(sum(RETRY_DELAYS_MS));
			expect(getMediaConnection).toHaveBeenCalledTimes(3);
			expect(room.connect).toHaveBeenCalledTimes(2);
		});

		test.each([403, 500, 502])(
			'keeps retrying when the media connection answers %s',
			async (status) => {
				const ended = vi.fn();
				window.addEventListener(EventName.MEETING_MEDIA_ENDED, ended);
				onTestFinished(() => window.removeEventListener(EventName.MEETING_MEDIA_ENDED, ended));
				getMediaConnection.mockRejectedValueOnce(new ResponseError(status));
				createSession();
				session?.connect();
				await vi.waitFor(() =>
					expect(media()?.connectionState).toBe(MediaConnectionState.RECONNECTING)
				);
				await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
				await vi.waitFor(() =>
					expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED)
				);
				expect(ended).not.toHaveBeenCalled();
			}
		);

		test('a 404 from the TURN credentials is not read as a removal', async () => {
			const ended = vi.fn();
			window.addEventListener(EventName.MEETING_MEDIA_ENDED, ended);
			onTestFinished(() => window.removeEventListener(EventName.MEETING_MEDIA_ENDED, ended));
			vi.mocked(TurnCredentials.fetchTurnIceServers).mockRejectedValueOnce(new ResponseError(404));
			createSession();
			session?.connect();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(ended).not.toHaveBeenCalled();
		});

		test('publishes the intended media again on a new connection after LiveKit gives up', async () => {
			await connectedSession({ enabled: true }, { enabled: true });
			await vi.waitFor(() => expect(ownCallState()).toMatchObject({ audio: true, video: true }));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			const camera = publishedTrack(Track.Source.Camera)!;
			await loseConnectionAndRetry();
			expect(microphone.stop).toHaveBeenCalled();
			expect(camera.stop).toHaveBeenCalled();
			await vi.waitFor(() => expect(ownCallState()).toMatchObject({ audio: true, video: true }));
			expect(publishedTrack(Track.Source.Microphone)).not.toBe(microphone);
			expect(publishedTrack(Track.Source.Camera)).not.toBe(camera);
			expect(captureRequests('audio')).toHaveLength(2);
			expect(captureRequests('video')).toHaveLength(2);
		});

		test('a muted microphone is published muted again on a new connection', async () => {
			await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2));
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
		});

		test('a connection resumed by LiveKit keeps the published media without publishing again', async () => {
			await connectedSession({ enabled: true }, { enabled: true });
			await vi.waitFor(() => expect(ownCallState()).toMatchObject({ audio: true, video: true }));
			room.setConnectionState(ConnectionState.Reconnecting);
			room.setConnectionState(ConnectionState.Connected);
			await vi.advanceTimersByTimeAsync(0);
			expect(captureRequests('audio')).toHaveLength(1);
			expect(captureRequests('video')).toHaveLength(1);
			expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2);
			expect(ownCallState()).toMatchObject({ audio: true, video: true });
		});

		test('an unmute while LiveKit resumes is applied to the muted microphone once connected', async () => {
			const created = await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = publishedTrack(Track.Source.Microphone)!;
			room.setConnectionState(ConnectionState.Reconnecting);
			await created.unmuteMicrophone();
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
			expect(ownCallState()?.audio).toBe(false);
			room.setConnectionState(ConnectionState.Connected);
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledExactlyOnceWith(true);
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
		});

		test('a camera started before the room is connected is published once it connects, without waiting in LiveKit', async () => {
			const created = createSession();
			await created.startVideo();
			expect(room.localParticipant.createTracks).not.toHaveBeenCalled();
			created.connect();
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(captureRequests('video')).toHaveLength(1);
			expect(localTrack(STREAM_TYPE.VIDEO)).toBe(publishedTrack(Track.Source.Camera));
		});

		test('a camera started while the connection is lost is published after the retry connects', async () => {
			const created = await connectedSession();
			room.loseConnection(DisconnectReason.SIGNAL_CLOSE);
			await created.startVideo();
			expect(captureRequests('video')).toHaveLength(0);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(captureRequests('video')).toHaveLength(1);
		});

		test('a screen share ends when LiveKit gives up the connection', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const screen = publishedTrack(Track.Source.ScreenShare)!;
			await loseConnectionAndRetry();
			expect(screen.stop).toHaveBeenCalled();
			expect(publishedTrack(Track.Source.ScreenShare)).toBeUndefined();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
		});

		test('dispose disconnects, stops the local tracks and clears the media state', async () => {
			const created = await connectedSession({ enabled: false }, { enabled: true });
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeDefined());
			const camera = localTrack(STREAM_TYPE.VIDEO);
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			created.dispose();
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(camera?.stop).toHaveBeenCalled();
			expect(microphone?.stop).toHaveBeenCalled();
			expect(media()).toBeUndefined();
			expect(room.listenerCount(RoomEvent.TrackSubscribed)).toBe(0);
		});

		test('close disconnects the room once and ignores the events of its own disconnection', async () => {
			const created = await connectedSession();
			await Promise.all([created.close(), created.close()]);
			expect(room.disconnect).toHaveBeenCalledTimes(1);
			expect(room.disconnect).toHaveBeenCalledWith(true);
			expect(room.listenerCount(RoomEvent.Disconnected)).toBe(0);
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
			expect(room.connect).toHaveBeenCalledTimes(1);
		});

		test('close resolves once the room is disconnected', async () => {
			const created = await connectedSession();
			let disconnected = noop;
			room.disconnect.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						disconnected = resolve;
					})
			);
			const closed = vi.fn();
			created.close().then(closed);
			await vi.advanceTimersByTimeAsync(0);
			expect(closed).not.toHaveBeenCalled();
			disconnected();
			await vi.waitFor(() => expect(closed).toHaveBeenCalled());
		});

		test('close during the first connection prevents any retry', async () => {
			const created = createSession();
			let rejectConnect: (reason: Error) => void = noop;
			room.connect.mockImplementationOnce(
				() =>
					new Promise<void>((_resolve, reject) => {
						rejectConnect = reject;
					})
			);
			created.connect();
			await vi.waitFor(() => expect(room.connect).toHaveBeenCalled());
			await created.close();
			rejectConnect(new Error('Client initiated disconnect'));
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
			expect(room.connect).toHaveBeenCalledTimes(1);
			expect(getMediaConnection).toHaveBeenCalledTimes(1);
		});

		test('dispose cancels a pending retry', async () => {
			await connectedSession();
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			session?.dispose();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			expect(room.connect).toHaveBeenCalledTimes(1);
		});
	});

	describe('Remote media', () => {
		test('stores subscribed video tracks with their mute state', async () => {
			await connectedSession();
			const camera = createMockRemoteTrack(Track.Source.Camera);
			const participant = createMockParticipant(remoteUserId);
			room.emit(
				RoomEvent.TrackSubscribed,
				camera,
				createMockPublication(Track.Source.Camera, true),
				participant
			);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`]).toStrictEqual({
				track: camera,
				muted: true
			});
			room.emit(RoomEvent.TrackUnmuted, createMockPublication(Track.Source.Camera), participant);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`].muted).toBe(false);
			room.emit(
				RoomEvent.TrackUnsubscribed,
				camera,
				createMockPublication(Track.Source.Camera),
				participant
			);
			expect(media()?.tracks[`${remoteUserId}-${STREAM_TYPE.VIDEO}`]).toBeUndefined();
		});

		test('plays each remote audio track in its own element', async () => {
			await connectedSession();
			const microphone = createMockRemoteTrack(Track.Source.Microphone);
			const participant = createMockParticipant(remoteUserId);
			room.emit(
				RoomEvent.TrackSubscribed,
				microphone,
				createMockPublication(Track.Source.Microphone),
				participant
			);
			const element = document.querySelector(
				`#${REMOTE_AUDIO_CONTAINER_ID} [data-testid="remote_audio"]`
			) as HTMLElement;
			expect(element).not.toBeNull();
			expect(element.dataset.userId).toBe(remoteUserId);
			room.emit(
				RoomEvent.TrackUnsubscribed,
				microphone,
				createMockPublication(Track.Source.Microphone),
				participant
			);
			expect(microphone.detach).toHaveBeenCalled();
		});

		test('removes the media of a participant that left', async () => {
			await connectedSession();
			const participant = createMockParticipant(remoteUserId);
			room.emit(
				RoomEvent.TrackSubscribed,
				createMockRemoteTrack(Track.Source.ScreenShare),
				createMockPublication(Track.Source.ScreenShare),
				participant
			);
			room.emit(RoomEvent.ConnectionQualityChanged, ConnectionQuality.Poor, participant);
			room.emit(RoomEvent.ParticipantDisconnected, participant);
			expect(media()?.tracks).not.toHaveProperty(`${remoteUserId}-${STREAM_TYPE.SCREEN}`);
			expect(media()?.connectionQuality).toStrictEqual({});
		});

		test('stores active speakers and connection quality by identity', async () => {
			await connectedSession();
			const me = createMockLocalParticipant(myUserId);
			const remote = createMockParticipant(remoteUserId);
			room.emit(RoomEvent.ActiveSpeakersChanged, [remote, me]);
			expect(media()?.talkingUsers).toStrictEqual([remoteUserId, myUserId]);
			room.emit(RoomEvent.ConnectionQualityChanged, ConnectionQuality.Excellent, me);
			room.emit(RoomEvent.ConnectionQualityChanged, ConnectionQuality.Lost, remote);
			expect(media()?.connectionQuality).toStrictEqual({
				[myUserId]: ConnectionQuality.Excellent,
				[remoteUserId]: ConnectionQuality.Lost
			});
		});

		test('unlocks blocked audio playback on the next user gesture', async () => {
			await connectedSession();
			Object.assign(room, { canPlaybackAudio: false });
			room.emit(RoomEvent.AudioPlaybackStatusChanged, false);
			expect(media()?.audioPlaybackBlocked).toBe(true);
			document.dispatchEvent(new Event('pointerdown'));
			await vi.waitFor(() => expect(media()?.audioPlaybackBlocked).toBe(false));
			expect(room.startAudio).toHaveBeenCalledTimes(1);
			document.dispatchEvent(new Event('keydown'));
			expect(room.startAudio).toHaveBeenCalledTimes(1);
		});
	});

	describe('Microphone', () => {
		test('mute and unmute go through LiveKit and keep the capture while muted', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			created.muteMicrophone();
			expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(false);
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(false));
			expect(microphone.mediaStreamTrack.stop).not.toHaveBeenCalled();
			await created.unmuteMicrophone();
			expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
			expect(ownCallState()?.audio).toBe(true);
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
		});

		test('unmuting a microphone published muted unmutes the same publication', async () => {
			const created = await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = publishedTrack(Track.Source.Microphone)!;
			await created.unmuteMicrophone();
			expect(microphone.unmute).toHaveBeenCalled();
			expect(room.localParticipant.publishTrack).toHaveBeenCalledOnce();
			expect(ownCallState()?.audio).toBe(true);
		});

		test('a moderator mute during a microphone prompt longer than the LiveKit wait keeps the microphone muted', async () => {
			createSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(noMicrophone));
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			const unmuting = session!.unmuteMicrophone();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalledTimes(2));
			room.emit(
				RoomEvent.DataReceived,
				new TextEncoder().encode(
					JSON.stringify({ type: 'microphoneMuted', moderatorId: 'moderatorId' })
				),
				undefined,
				undefined,
				MODERATION_TOPIC
			);
			await vi.advanceTimersByTimeAsync(LIVEKIT_PENDING_PUBLICATION_WAIT_MS + 1_000);
			const microphone = new LocalAudioTrack(
				createMockMediaStreamTrack('audio'),
				{},
				false
			) as unknown as MockLocalTrack;
			microphone.source = Track.Source.Microphone;
			capture.resolve([microphone]);
			await unmuting;
			await vi.advanceTimersByTimeAsync(0);
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
			expect(microphone.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('a mute while the microphone is being published leaves it muted', async () => {
			createSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(noMicrophone));
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			const publish = room.localParticipant.publishTrack.getMockImplementation() as (
				track: MockLocalTrack
			) => Promise<unknown>;
			const publishing = deferred<void>();
			room.localParticipant.publishTrack.mockImplementationOnce(async (track: MockLocalTrack) => {
				await publishing.promise;
				return publish(track);
			});
			const unmuting = session!.unmuteMicrophone();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalled());
			session!.muteMicrophone();
			publishing.resolve();
			await unmuting;
			const microphone = publishedTrack(Track.Source.Microphone)!;
			expect(microphone.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('a mute while LiveKit is still enabling the microphone leaves it muted', async () => {
			createSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(noMicrophone));
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			const unmuting = session!.unmuteMicrophone();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalledTimes(2));
			session!.muteMicrophone();
			const microphone = new LocalAudioTrack(
				createMockMediaStreamTrack('audio'),
				{},
				false
			) as unknown as MockLocalTrack;
			microphone.source = Track.Source.Microphone;
			capture.resolve([microphone]);
			await unmuting;
			await vi.waitFor(() => expect(microphone.isMuted).toBe(true));
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('a microphone switch goes through LiveKit and the selected device follows LiveKit', async () => {
			const created = await activeSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			const previousCapture = microphone.mediaStreamTrack;
			await created.switchMicrophone('mic2');
			expect(room.switchActiveDevice).toHaveBeenCalledWith('audioinput', 'mic2');
			expect(microphone.setDeviceId).toHaveBeenCalledWith({ exact: 'mic2' });
			expect(previousCapture.stop).toHaveBeenCalled();
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
			expect(selectedDevices().audio).toBe('mic2');
		});

		test('a microphone switch while muted is captured on the next unmute', async () => {
			const created = await activeSession({ enabled: false, deviceId: 'mic1' });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = publishedTrack(Track.Source.Microphone)!;
			const previousCapture = microphone.mediaStreamTrack;
			await created.switchMicrophone('mic2');
			expect(selectedDevices().audio).toBe('mic2');
			expect(previousCapture.stop).not.toHaveBeenCalled();
			await created.unmuteMicrophone();
			expect(microphone.restartTrack).toHaveBeenCalledOnce();
			expect(previousCapture.stop).toHaveBeenCalled();
			expect(microphone.captureOptions.deviceId).toEqual({ exact: 'mic2' });
			expect(ownCallState()?.audio).toBe(true);
		});

		test('a failed microphone switch keeps the microphone and the selected device', async () => {
			const created = await activeSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			room.switchActiveDevice.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.switchMicrophone('mic2')).rejects.toThrow(controlledError);
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
			expect(selectedDevices().audio).toBe('mic1');
			expect(ownCallState()?.audio).toBe(true);
		});

		test('a server mute of the own microphone keeps it muted on the next connection', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			await publishedTrack(Track.Source.Microphone)!.mute();
			expect(ownCallState()?.audio).toBe(false);
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2));
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(true);
			expect(captureRequests('audio')).toHaveLength(2);
			expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
		});
	});

	describe('Camera', () => {
		test('startVideo captures and publishes the camera and shows the own camera on', async () => {
			const created = await connectedSession();
			await created.startVideo();
			expect(captureRequests('video')).toStrictEqual([{ video: {} }]);
			expect(room.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBe(publishedTrack(Track.Source.Camera));
			expect(ownCallState()?.video).toBe(true);
		});

		test('stopVideo mutes the camera through LiveKit, stops the capture and shows the own camera off', async () => {
			const created = await connectedSession();
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			const capture = camera.mediaStreamTrack;
			await created.stopVideo();
			expect(room.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(false);
			expect(capture.stop).toHaveBeenCalled();
			expect(publishedTrack(Track.Source.Camera)).toBe(camera);
			expect(media()?.tracks[`${myUserId}-${STREAM_TYPE.VIDEO}`]?.muted).toBe(true);
			expect(ownCallState()?.video).toBe(false);
			await created.startVideo();
			expect(camera.unmute).toHaveBeenCalled();
			expect(camera.mediaStreamTrack).not.toBe(capture);
			expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2);
			expect(ownCallState()?.video).toBe(true);
		});

		test('a stop during a camera prompt longer than the LiveKit wait leaves the camera off', async () => {
			const created = await connectedSession();
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			const starting = created.startVideo();
			await vi.waitFor(() =>
				expect(room.localParticipant.createTracks).toHaveBeenCalledWith({ video: {} })
			);
			const stopping = created.stopVideo();
			await vi.advanceTimersByTimeAsync(LIVEKIT_PENDING_PUBLICATION_WAIT_MS + 1_000);
			const camera = new LocalVideoTrack(
				createMockMediaStreamTrack('video'),
				{},
				false
			) as unknown as MockLocalTrack;
			camera.source = Track.Source.Camera;
			capture.resolve([camera]);
			await starting;
			await stopping;
			expect(camera.isMuted).toBe(true);
			expect(camera.mediaStreamTrack.stop).toHaveBeenCalled();
			expect(ownCallState()?.video).toBe(false);
		});

		test('startVideo passes the capture options of the caller to LiveKit', async () => {
			const created = await connectedSession();
			await created.startVideo({ facingMode: 'user' });
			expect(captureRequests('video')).toStrictEqual([{ video: { facingMode: 'user' } }]);
			expect(publishedTrack(Track.Source.Camera)?.captureOptions.facingMode).toBe('user');
		});

		test('a camera switch goes through LiveKit and the selected device follows LiveKit', async () => {
			const created = await activeSession({ enabled: false }, { enabled: true, deviceId: 'cam1' });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			const camera = publishedTrack(Track.Source.Camera)!;
			const previousCapture = camera.mediaStreamTrack;
			await created.switchCamera('cam2');
			expect(room.switchActiveDevice).toHaveBeenCalledWith('videoinput', 'cam2');
			expect(camera.setDeviceId).toHaveBeenCalledWith({ exact: 'cam2' });
			expect(previousCapture.stop).toHaveBeenCalled();
			expect(publishedTrack(Track.Source.Camera)).toBe(camera);
			expect(selectedDevices().video).toBe('cam2');
		});

		test('a camera switch without a camera only selects the device LiveKit captures next', async () => {
			const created = await activeSession({ enabled: false }, { enabled: false, deviceId: 'cam1' });
			await created.switchCamera('cam2');
			expect(selectedDevices().video).toBe('cam2');
			expect(publishedTrack(Track.Source.Camera)).toBeUndefined();
			await created.startVideo();
			expect(publishedTrack(Track.Source.Camera)?.captureOptions.deviceId).toEqual({
				exact: 'cam2'
			});
		});

		test('a failed camera switch keeps the camera and the selected device', async () => {
			const created = await activeSession({ enabled: false }, { enabled: true, deviceId: 'cam1' });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			const camera = publishedTrack(Track.Source.Camera)!;
			room.switchActiveDevice.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.switchCamera('cam2')).rejects.toThrow(controlledError);
			expect(publishedTrack(Track.Source.Camera)).toBe(camera);
			expect(selectedDevices().video).toBe('cam1');
		});
	});

	describe('Virtual background', () => {
		type MockBackgroundProcessor = BackgroundProcessorWrapper & {
			options: Record<string, unknown>;
		};

		const processorOf = (track: MockLocalTrack | undefined): MockBackgroundProcessor =>
			track?.getProcessor() as unknown as MockBackgroundProcessor;

		test('a background chosen before the camera starts is set on the camera before it is published', async () => {
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.BLUR);
			expect(BackgroundProcessor).not.toHaveBeenCalled();
			await created.startVideo();
			expect(BackgroundProcessor).toHaveBeenCalledExactlyOnceWith({
				mode: blurMode,
				blurRadius: BLUR_RADIUS,
				assetPaths: backgroundAssetPaths()
			});
			const processor = vi.mocked(BackgroundProcessor).mock.results[0].value;
			expect(captureRequests('video')).toStrictEqual([{ video: {} }]);
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera.setProcessor).toHaveBeenCalledWith(processor);
			expect(camera.setProcessor.mock.invocationCallOrder[0]).toBeLessThan(
				room.localParticipant.publishTrack.mock.invocationCallOrder.at(-1)!
			);
		});

		test('a background chosen while the camera is on starts a processor on the camera', async () => {
			const created = await connectedSession();
			await created.startVideo();
			await created.setBackground(VirtualBackgroundType.MOUNTAINS);
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera.setProcessor).toHaveBeenCalledOnce();
			expect(processorOf(camera).options).toEqual({
				mode: imageMode,
				imagePath: virtualBackgroundImages[VirtualBackgroundType.MOUNTAINS],
				assetPaths: backgroundAssetPaths()
			});
		});

		test('changing the background switches the running processor', async () => {
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.HOME);
			await created.startVideo();
			const processor = processorOf(publishedTrack(Track.Source.Camera));
			await created.setBackground(VirtualBackgroundType.BLUR);
			expect(processor.switchTo).toHaveBeenCalledWith({
				mode: blurMode,
				blurRadius: BLUR_RADIUS
			});
			expect(BackgroundProcessor).toHaveBeenCalledOnce();
			expect(processorOf(publishedTrack(Track.Source.Camera))).toBe(processor);
		});

		test('removing the background stops the processor', async () => {
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.BLUR);
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			const processor = processorOf(camera);
			await created.setBackground(VirtualBackgroundType.NONE);
			expect(camera.stopProcessor).toHaveBeenCalledOnce();
			expect(processor.destroy).toHaveBeenCalled();
			expect(camera.getProcessor()).toBeUndefined();
		});

		test('stopVideo keeps the processor of the muted camera for the next start', async () => {
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.BLUR);
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			const processor = processorOf(camera);
			const capture = camera.mediaStreamTrack;
			await created.stopVideo();
			expect(capture.stop).toHaveBeenCalled();
			expect(processor.destroy).not.toHaveBeenCalled();
			await created.startVideo();
			expect(processorOf(camera)).toBe(processor);
			expect(BackgroundProcessor).toHaveBeenCalledOnce();
		});

		test('a background chosen while the camera is off is set when the camera starts again', async () => {
			const created = await connectedSession();
			await created.startVideo();
			await created.stopVideo();
			await created.setBackground(VirtualBackgroundType.IVY);
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera.setProcessor).not.toHaveBeenCalled();
			await created.startVideo();
			expect(camera.setProcessor).toHaveBeenCalledOnce();
			expect(camera.unmute.mock.invocationCallOrder[0]).toBeLessThan(
				camera.setProcessor.mock.invocationCallOrder[0]
			);
			expect(processorOf(camera).options).toMatchObject({
				mode: imageMode,
				imagePath: virtualBackgroundImages[VirtualBackgroundType.IVY]
			});
		});

		const failingProcessor = (): void => {
			vi.mocked(BackgroundProcessor).mockImplementationOnce((options) => {
				const MockWrapper = BackgroundProcessorWrapper as unknown as new (
					processorOptions: typeof options
				) => BackgroundProcessorWrapper;
				const processor = new MockWrapper(options);
				vi.mocked(processor.init).mockRejectedValue(
					new Error(`${controlledError}: no WebGL context`)
				);
				return processor;
			});
		};

		test('a background that cannot start leaves the camera on without it and no capture behind', async () => {
			const created = await activeSession({ enabled: false }, { enabled: false, deviceId: 'cam1' });
			await created.setBackground(VirtualBackgroundType.BLUR);
			failingProcessor();
			const captures = allCaptures().length;
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera).toBeDefined();
			expect(camera.getProcessor()).toBeUndefined();
			expect(vi.mocked(BackgroundProcessor).mock.results[0].value.destroy).toHaveBeenCalled();
			expect(liveCapturesSince(captures, 'video')).toStrictEqual([camera.mediaStreamTrack]);
			expect(ownCallState()?.video).toBe(true);
		});

		test('a background that cannot start when the camera is turned on again keeps the camera and its intent', async () => {
			const created = await connectedSession();
			await created.startVideo();
			await created.stopVideo();
			await created.setBackground(VirtualBackgroundType.BLUR);
			failingProcessor();
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera.isMuted).toBe(false);
			expect(camera.getProcessor()).toBeUndefined();
			expect(ownCallState()?.video).toBe(true);
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBeDefined());
			expect(publishedTrack(Track.Source.Camera)).not.toBe(camera);
			expect(ownCallState()?.video).toBe(true);
		});

		test('a background change that fails keeps the camera and its running background', async () => {
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.HOME);
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			const processor = processorOf(camera);
			vi.mocked(processor.switchTo).mockRejectedValueOnce(new Error(controlledError));
			await expect(created.setBackground(VirtualBackgroundType.BLUR)).resolves.toBeUndefined();
			expect(processorOf(camera)).toBe(processor);
			expect(camera.isMuted).toBe(false);
		});

		test('a background chosen while the camera is being captured is set before it is published', async () => {
			const created = await connectedSession();
			const capture = deferred<MockLocalTrack[]>();
			room.localParticipant.createTracks.mockImplementationOnce(() => capture.promise);
			const starting = created.startVideo();
			await vi.waitFor(() =>
				expect(room.localParticipant.createTracks).toHaveBeenCalledWith({ video: {} })
			);
			const choosing = created.setBackground(VirtualBackgroundType.BLUR);
			const camera = new LocalVideoTrack(
				createMockMediaStreamTrack('video'),
				{},
				false
			) as unknown as MockLocalTrack;
			camera.source = Track.Source.Camera;
			capture.resolve([camera]);
			await starting;
			await choosing;
			expect(camera.setProcessor).toHaveBeenCalledOnce();
			expect(camera.setProcessor.mock.invocationCallOrder[0]).toBeLessThan(
				room.localParticipant.publishTrack.mock.invocationCallOrder.at(-1)!
			);
			expect(processorOf(camera).options).toMatchObject({ mode: blurMode });
		});

		test('a background chosen after a media action failed is still set', async () => {
			const created = await connectedSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startVideo()).rejects.toThrow(controlledError);
			await created.startVideo();
			await created.setBackground(VirtualBackgroundType.OFFICE);
			const camera = publishedTrack(Track.Source.Camera)!;
			expect(camera.setProcessor).toHaveBeenCalledOnce();
			expect(processorOf(camera).options).toMatchObject({
				mode: imageMode,
				imagePath: virtualBackgroundImages[VirtualBackgroundType.OFFICE]
			});
		});

		test('without browser support the camera is published without a background', async () => {
			vi.mocked(supportsBackgroundProcessors).mockReturnValueOnce(false);
			const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.BLUR);
			await created.startVideo();
			expect(BackgroundProcessor).not.toHaveBeenCalled();
			expect(captureRequests('video')).toStrictEqual([{ video: {} }]);
			expect(publishedTrack(Track.Source.Camera)?.getProcessor()).toBeUndefined();
			expect(warn).toHaveBeenCalledWith('Virtual backgrounds are not supported by this browser');
			expect(ownCallState()?.video).toBe(true);
		});
	});

	describe('Screen share', () => {
		test('startScreenShare captures the screen without audio, publishes it without simulcast and shows it on', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			expect(room.localParticipant.createScreenTracks).toHaveBeenCalledExactlyOnceWith({
				audio: false
			});
			expect(publishedTrack(Track.Source.ScreenShare)?.publishOptions).toEqual({
				simulcast: false
			});
			expect(localTrack(STREAM_TYPE.SCREEN)).toBe(publishedTrack(Track.Source.ScreenShare));
			expect(ownCallState()?.screen).toBe(true);
		});

		test('stopScreenShare unpublishes and stops the screen through LiveKit and shows it off', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const screen = publishedTrack(Track.Source.ScreenShare)!;
			await created.stopScreenShare();
			expect(room.localParticipant.setScreenShareEnabled).toHaveBeenLastCalledWith(false);
			expect(screen.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
		});

		test('startScreenShare can be retried after the screen cannot be published while connected', async () => {
			const created = await connectedSession();
			room.localParticipant.publishTrack.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startScreenShare()).rejects.toThrow(controlledError);
			const [attempted] = (await room.localParticipant.createScreenTracks.mock.results[0]
				.value) as MockLocalTrack[];
			expect(attempted.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
			await created.startScreenShare();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBe(publishedTrack(Track.Source.ScreenShare));
			expect(ownCallState()?.screen).toBe(true);
		});

		test('the browser stop button ends the screen share through LiveKit', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const screen = publishedTrack(Track.Source.ScreenShare)!;
			endLocalTrack(screen);
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined());
			expect(screen.stop).toHaveBeenCalled();
			expect(ownCallState()?.screen).toBe(false);
		});
	});

	describe('Device unplug', () => {
		test('an unplugged microphone continues on the default device and the selection follows', async () => {
			await activeSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			endLocalTrack(microphone);
			await vi.waitFor(() => expect(selectedDevices().audio).toBe('default'));
			expect(microphone.setDeviceId).toHaveBeenCalledWith({ exact: 'default' });
			expect(microphone.isMuted).toBe(false);
			expect(ownCallState()?.audio).toBe(true);
		});

		test('an unplugged microphone that cannot be captured again is muted and stays off', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = publishedTrack(Track.Source.Microphone)!;
			microphone.restartTrack.mockRejectedValueOnce(new Error(controlledError));
			endLocalTrack(microphone);
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(false));
			expect(microphone.isMuted).toBe(true);
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalledTimes(2));
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(true);
		});

		test('an unplugged muted microphone stays muted until the next unmute captures it again', async () => {
			const created = await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = publishedTrack(Track.Source.Microphone)!;
			endLocalTrack(microphone);
			await vi.advanceTimersByTimeAsync(0);
			expect(microphone.setDeviceId).not.toHaveBeenCalled();
			expect(microphone.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
			await created.unmuteMicrophone();
			expect(microphone.restartTrack).toHaveBeenCalledOnce();
			expect(ownCallState()?.audio).toBe(true);
		});

		test('an unplugged camera that can be captured again stays on', async () => {
			const created = await connectedSession();
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			endLocalTrack(camera);
			await vi.waitFor(() => expect(camera.restartTrack).toHaveBeenCalled());
			expect(camera.isMuted).toBe(false);
			expect(ownCallState()?.video).toBe(true);
		});

		test('an unplugged camera that cannot be captured again is muted and stays off', async () => {
			const created = await connectedSession();
			await created.startVideo();
			const camera = publishedTrack(Track.Source.Camera)!;
			camera.restartTrack.mockRejectedValueOnce(new Error(controlledError));
			endLocalTrack(camera);
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(false));
			expect(camera.isMuted).toBe(true);
			await loseConnectionAndRetry();
			await vi.advanceTimersByTimeAsync(0);
			expect(captureRequests('video')).toHaveLength(1);
			expect(ownCallState()?.video).toBe(false);
		});
	});

	describe('Failed publish', () => {
		const publishRejected = 'Controlled error: publish rejected';
		const publishError = (): Error => new Error(publishRejected);

		const connectedWithMicrophone = async (
			audio: InitialMediaSettings = { enabled: false }
		): Promise<MeetingMediaSession> => {
			const created = await connectedSession(audio);
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			return created;
		};

		const lastCapture = async (): Promise<MockLocalTrack> => {
			const [track] = (await room.localParticipant.createTracks.mock.results.at(-1)!
				.value) as MockLocalTrack[];
			return track;
		};

		test('startVideo fails, stops the capture and stays off when the camera cannot be published while connected', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.startVideo()).rejects.toThrow(publishRejected);
			expect((await lastCapture()).stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(ownCallState()?.video).toBe(false);
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
			await loseConnectionAndRetry();
			await vi.advanceTimersByTimeAsync(0);
			expect(captureRequests('video')).toHaveLength(1);
		});

		test('startScreenShare fails and stops the screen when it cannot be published while connected', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.startScreenShare()).rejects.toThrow(publishRejected);
			const [attempted] = (await room.localParticipant.createScreenTracks.mock.results[0]
				.value) as MockLocalTrack[];
			expect(attempted.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
		});

		test('unmute fails and the microphone stays off when it cannot be published while connected', async () => {
			createSession();
			room.localParticipant.createTracks.mockRejectedValueOnce(new Error(noMicrophone));
			session!.connect();
			await vi.waitFor(() => expect(room.localParticipant.createTracks).toHaveBeenCalled());
			await vi.advanceTimersByTimeAsync(0);
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(session!.unmuteMicrophone()).rejects.toThrow(publishRejected);
			expect((await lastCapture()).stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined();
			expect(ownCallState()?.audio).toBe(false);
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			expect(publishedTrack(Track.Source.Microphone)?.isMuted).toBe(true);
		});

		test('a publish that fails because the connection dropped keeps the camera for the next connection', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockImplementationOnce(async () => {
				room.setConnectionState(ConnectionState.Reconnecting);
				throw publishError();
			});
			await created.startVideo();
			expect(publishedTrack(Track.Source.Camera)).toBeUndefined();
			expect(ownCallState()?.video).toBe(false);
			room.setConnectionState(ConnectionState.Connected);
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(captureRequests('video')).toHaveLength(2);
		});

		test('a publish that fails across a resumed connection publishes the camera again', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockImplementationOnce(async () => {
				room.setConnectionState(ConnectionState.Reconnecting);
				room.setConnectionState(ConnectionState.Connected);
				throw publishError();
			});
			await created.startVideo();
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(publishedTrack(Track.Source.Camera)).toBe(localTrack(STREAM_TYPE.VIDEO));
		});

		test('a camera started while the connection is down is published once it is back', async () => {
			const created = await connectedWithMicrophone();
			room.loseConnection(DisconnectReason.SIGNAL_CLOSE);
			const starting = created.startVideo();
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await starting;
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			expect(captureRequests('video')).toHaveLength(1);
		});
	});

	describe('Diagnostics', () => {
		type DiagnosticsSpy = MockInstance<typeof MeetingsApi.sendMediaDiagnostics>;

		const spyDiagnostics = (): DiagnosticsSpy =>
			vi.spyOn(MeetingsApi, 'sendMediaDiagnostics').mockResolvedValue();

		const recordedEvents = (send: DiagnosticsSpy): MediaDiagnosticEvent[] =>
			send.mock.calls.flatMap(([, events]) => events);

		const recordedEvent = (send: DiagnosticsSpy, kind: string): MediaDiagnosticEvent | undefined =>
			recordedEvents(send).find((event) => event.kind === kind);

		const closeSession = async (): Promise<void> => {
			session!.dispose();
			session = undefined;
			await vi.advanceTimersByTimeAsync(0);
		};

		test('a background that cannot start is logged and recorded with its error', async () => {
			const send = spyDiagnostics();
			const warn = vi.spyOn(console, 'warn').mockImplementation(noop);
			const created = await connectedSession();
			await created.setBackground(VirtualBackgroundType.BLUR);
			vi.mocked(BackgroundProcessor).mockImplementationOnce((options) => {
				const MockWrapper = BackgroundProcessorWrapper as unknown as new (
					processorOptions: typeof options
				) => BackgroundProcessorWrapper;
				const processor = new MockWrapper(options);
				vi.mocked(processor.init).mockRejectedValue(new Error(noWebGl));
				return processor;
			});
			await created.startVideo();
			expect(warn).toHaveBeenCalledWith(new Error(noWebGl));
			await closeSession();
			expect(recordedEvent(send, 'backgroundFailed')?.data).toEqual({
				background: VirtualBackgroundType.BLUR,
				error: { name: 'Error', message: noWebGl }
			});
		});

		test('the session sends its connection and publications when it closes', async () => {
			const send = spyDiagnostics();
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			await closeSession();
			expect(send).toHaveBeenCalledWith(meetingId, expect.any(Array));
			expect(recordedEvents(send).map(({ kind }) => kind)).toEqual(
				expect.arrayContaining([
					'session',
					'connectionState',
					'connected',
					'localTrackPublished',
					'stopped'
				])
			);
			expect(recordedEvent(send, 'localTrackPublished')?.data).toEqual(
				expect.objectContaining({ source: Track.Source.Microphone, muted: false })
			);
		});

		test('a publish that fails while connected is recorded as a failure of this connection', async () => {
			const send = spyDiagnostics();
			const created = await connectedSession();
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			room.localParticipant.publishTrack.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startVideo()).rejects.toThrow(controlledError);
			await closeSession();
			expect(recordedEvent(send, 'publishFailed')?.data).toStrictEqual({
				source: Track.Source.Camera,
				onThisConnection: true,
				connectionState: ConnectionState.Connected,
				error: { name: 'Error', message: controlledError }
			});
		});

		test('a failed connection attempt and its retry are recorded without the media token', async () => {
			const send = spyDiagnostics();
			getMediaConnection.mockRejectedValueOnce(new Error(`${controlledError}: 503`));
			createSession().connect();
			await vi.advanceTimersByTimeAsync(0);
			await closeSession();
			expect(recordedEvent(send, 'connectFailed')?.data).toStrictEqual({
				error: { name: 'Error', message: `${controlledError}: 503` },
				status: undefined
			});
			expect(recordedEvent(send, 'retryScheduled')?.data).toStrictEqual({
				attempt: 1,
				delay: RETRY_DELAYS_MS[0]
			});
			expect(JSON.stringify(recordedEvents(send))).not.toContain(mediaConnection.token);
		});

		test('the end of the media is recorded with its reason', async () => {
			const send = spyDiagnostics();
			await connectedSession();
			room.loseConnection(DisconnectReason.PARTICIPANT_REMOVED);
			await vi.advanceTimersByTimeAsync(0);
			await closeSession();
			expect(recordedEvent(send, 'disconnected')?.data).toStrictEqual({
				reason: 'PARTICIPANT_REMOVED'
			});
			expect(recordedEvent(send, 'mediaEnded')?.data).toStrictEqual({
				reason: MediaEndReason.KICKED
			});
		});

		test('a closed session sends nothing more', async () => {
			const send = spyDiagnostics();
			await connectedSession();
			await closeSession();
			const sent = send.mock.calls.length;
			await vi.advanceTimersByTimeAsync(60_000);
			window.dispatchEvent(new Event('pagehide'));
			expect(send).toHaveBeenCalledTimes(sent);
		});
	});

	describe('Call state', () => {
		const firstRaise = '2026-12-14T10:00:00.000Z';
		const secondRaise = '2026-12-14T10:00:05.000Z';

		const collectEvents = <T>(name: EventName): T[] => {
			const events: T[] = [];
			const listener = (event: Event): void => {
				events.push((event as CustomEvent<T>).detail);
			};
			window.addEventListener(name, listener);
			onTestFinished(() => window.removeEventListener(name, listener));
			return events;
		};

		const raiseHandEvents = (): Array<{ userId: string; raised: boolean }> =>
			collectEvents(EventName.MEETING_PARTICIPANT_RAISE_HAND);

		const setAttributes = (
			participant: Parameters<typeof createMockParticipant>[0] | 'local',
			attributes: Record<string, string>,
			remote?: ReturnType<typeof createMockParticipant>
		): void => {
			const target = participant === 'local' ? room.localParticipant : remote!;
			Object.assign(target, { attributes });
			room.emit(RoomEvent.ParticipantAttributesChanged, attributes, target);
		};

		const moderation = (message: unknown): Uint8Array<ArrayBuffer> =>
			new TextEncoder().encode(typeof message === 'string' ? message : JSON.stringify(message));

		test('stores the published and unmuted tracks of a remote participant', async () => {
			await connectedSession();
			const microphone = createMockPublication(Track.Source.Microphone, true);
			const participant = createMockParticipant(remoteUserId, false, {
				publications: [createMockPublication(Track.Source.Camera), microphone]
			});
			room.emit(RoomEvent.TrackPublished, microphone, participant);
			expect(media()?.participants[remoteUserId]).toEqual({
				audio: false,
				video: true,
				screen: false
			});
			Object.assign(microphone, { isMuted: false });
			room.emit(RoomEvent.TrackUnmuted, microphone, participant);
			expect(media()?.participants[remoteUserId]?.audio).toBe(true);
		});

		test('a remote screen share stores when it started and plays the screen share sound', async () => {
			await connectedSession();
			mockPlayAudio.mockClear();
			const camera = createMockPublication(Track.Source.Camera);
			const participant = createMockParticipant(remoteUserId, false, {
				publications: [createMockPublication(Track.Source.ScreenShare), camera]
			});
			room.emit(RoomEvent.TrackPublished, camera, participant);
			const screenSince = media()?.participants[remoteUserId]?.screenSince;
			expect(media()?.participants[remoteUserId]?.screen).toBe(true);
			expect(screenSince).toBeDefined();
			expect(mockPlayAudio).toHaveBeenCalledOnce();
			Object.assign(camera, { isMuted: true });
			room.emit(RoomEvent.TrackMuted, camera, participant);
			expect(media()?.participants[remoteUserId]?.screenSince).toBe(screenSince);
			expect(mockPlayAudio).toHaveBeenCalledOnce();
		});

		test('a screen share that starts during the meeting is pinned', async () => {
			useStore.getState().meetingConnection(meetingId);
			onTestFinished(() => useStore.getState().meetingDisconnection(meetingId));
			await connectedSession();
			const participant = createMockParticipant(remoteUserId, false, {
				publications: [createMockPublication(Track.Source.ScreenShare)]
			});
			room.emit(
				RoomEvent.TrackPublished,
				createMockPublication(Track.Source.ScreenShare),
				participant
			);
			expect(useStore.getState().activeMeeting?.pinnedTile).toMatchObject({
				userId: remoteUserId,
				type: STREAM_TYPE.SCREEN
			});
		});

		test('the participants present at connect are stored without notifications', async () => {
			const events = raiseHandEvents();
			createSession();
			room.remoteParticipants.set(
				remoteUserId,
				createMockParticipant(remoteUserId, false, {
					publications: [createMockPublication(Track.Source.ScreenShare)],
					attributes: { [HAND_RAISED_AT_ATTRIBUTE]: firstRaise }
				})
			);
			mockPlayAudio.mockClear();
			session!.connect();
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect(media()?.participants[remoteUserId]).toMatchObject({
				screen: true,
				handRaisedAt: firstRaise
			});
			expect(media()?.raisedHands).toEqual([remoteUserId]);
			expect(events).toEqual([]);
			expect(mockPlayAudio).not.toHaveBeenCalled();
		});

		test('raised hands are ordered by the hand raised attribute and notified', async () => {
			await connectedSession();
			const events = raiseHandEvents();
			mockPlayAudio.mockClear();
			const late = createMockParticipant('lateUserId');
			const early = createMockParticipant(remoteUserId);
			setAttributes('lateUserId', { [HAND_RAISED_AT_ATTRIBUTE]: secondRaise }, late);
			setAttributes(remoteUserId, { [HAND_RAISED_AT_ATTRIBUTE]: firstRaise }, early);
			expect(media()?.raisedHands).toEqual([remoteUserId, 'lateUserId']);
			expect(events).toEqual([
				{ userId: 'lateUserId', raised: true },
				{ userId: remoteUserId, raised: true }
			]);
			expect(mockPlayAudio).toHaveBeenCalledTimes(2);
			setAttributes(remoteUserId, {}, early);
			expect(media()?.raisedHands).toEqual(['lateUserId']);
			expect(events.at(-1)).toEqual({ userId: remoteUserId, raised: false });
		});

		test('the hand raised sound stops once enough hands are raised', async () => {
			await connectedSession();
			mockPlayAudio.mockClear();
			['a', 'b', 'c', 'd'].forEach((userId, index) =>
				setAttributes(
					userId,
					{ [HAND_RAISED_AT_ATTRIBUTE]: `2026-12-14T10:00:0${index}.000Z` },
					createMockParticipant(userId)
				)
			);
			expect(media()?.raisedHands).toEqual(['a', 'b', 'c', 'd']);
			expect(mockPlayAudio).toHaveBeenCalledTimes(3);
		});

		test('the own hand follows the attribute without a moderator notice', async () => {
			await connectedSession();
			const events = raiseHandEvents();
			const loweredByModerator = collectEvents(EventName.MEMBER_HAND_LOWERED);
			setAttributes('local', { [HAND_RAISED_AT_ATTRIBUTE]: firstRaise });
			expect(media()?.raisedHands).toEqual([myUserId]);
			setAttributes('local', {});
			expect(media()?.raisedHands).toEqual([]);
			expect(events).toEqual([
				{ userId: myUserId, raised: true },
				{ userId: myUserId, raised: false }
			]);
			expect(loweredByModerator).toEqual([]);
		});

		test('the hand lowered packet from the server notifies the moderator lowering', async () => {
			await connectedSession();
			setAttributes('local', { [HAND_RAISED_AT_ATTRIBUTE]: firstRaise });
			const loweredByModerator = collectEvents<{ moderatorId?: string }>(
				EventName.MEMBER_HAND_LOWERED
			);
			const muted = collectEvents(EventName.MEMBER_MUTED);
			room.emit(
				RoomEvent.DataReceived,
				moderation({ type: 'handLowered', moderatorId: 'moderatorId' }),
				undefined,
				undefined,
				MODERATION_TOPIC
			);
			expect(loweredByModerator).toEqual([{ moderatorId: 'moderatorId' }]);
			expect(muted).toEqual([]);
			expect(media()?.raisedHands).toEqual([myUserId]);
		});

		test('a participant that leaves is removed from the call state and the raised hands', async () => {
			await connectedSession();
			const participant = createMockParticipant(remoteUserId, false, {
				publications: [createMockPublication(Track.Source.Camera)]
			});
			setAttributes(remoteUserId, { [HAND_RAISED_AT_ATTRIBUTE]: firstRaise }, participant);
			room.emit(RoomEvent.ParticipantDisconnected, participant);
			expect(media()?.participants[remoteUserId]).toBeUndefined();
			expect(media()?.raisedHands).toEqual([]);
		});

		test('a lost connection keeps only the own call state', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			setAttributes(
				remoteUserId,
				{ [HAND_RAISED_AT_ATTRIBUTE]: firstRaise },
				createMockParticipant(remoteUserId)
			);
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			expect(Object.keys(media()?.participants ?? {})).toEqual([myUserId]);
			expect(media()?.raisedHands).toEqual([]);
		});

		test('a server mute of the own microphone shows it off', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = localTrack(STREAM_TYPE.AUDIO)!;
			Object.assign(microphone, { isMuted: true });
			room.emit(
				RoomEvent.TrackMuted,
				room.localParticipant.getTrackPublication(Track.Source.Microphone)!,
				room.localParticipant
			);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('the moderation packet from the server mutes the microphone and notifies', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const events = collectEvents<{ moderatorId?: string }>(EventName.MEMBER_MUTED);
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			room.emit(
				RoomEvent.DataReceived,
				moderation({ type: 'microphoneMuted', moderatorId: 'moderatorId' }),
				undefined,
				undefined,
				MODERATION_TOPIC
			);
			expect(microphone?.mute).toHaveBeenCalled();
			expect(events).toEqual([{ moderatorId: 'moderatorId' }]);
			expect(collectEvents(EventName.MEMBER_HAND_LOWERED)).toEqual([]);
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(false));
		});

		test.each([
			['sent by a participant', MODERATION_TOPIC, true, { type: 'microphoneMuted' }],
			['on another topic', 'chat', false, { type: 'microphoneMuted' }],
			['of another type', MODERATION_TOPIC, false, { type: 'cameraStopped' }],
			['that is not JSON', MODERATION_TOPIC, false, 'microphoneMuted'],
			['lowering a hand sent by a participant', MODERATION_TOPIC, true, { type: 'handLowered' }],
			['lowering a hand on another topic', 'chat', false, { type: 'handLowered' }]
		])('a moderation packet %s is ignored', async (_case, topic, fromParticipant, message) => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const events = collectEvents(EventName.MEMBER_MUTED);
			const handEvents = collectEvents(EventName.MEMBER_HAND_LOWERED);
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			microphone?.mute.mockClear();
			room.emit(
				RoomEvent.DataReceived,
				moderation(message),
				fromParticipant ? createMockParticipant('moderatorId') : undefined,
				undefined,
				topic
			);
			expect(microphone?.mute).not.toHaveBeenCalled();
			expect(events).toEqual([]);
			expect(handEvents).toEqual([]);
			expect(ownCallState()?.audio).toBe(true);
		});

		test('media actions call no WSC endpoint', async () => {
			const fetchSpy = vi.spyOn(global, 'fetch');
			const created = await connectedSession({ enabled: true }, { enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			created.muteMicrophone();
			await created.unmuteMicrophone();
			await created.stopVideo();
			await created.startVideo();
			await created.setBackground(VirtualBackgroundType.BLUR);
			await created.switchCamera('cam2');
			await created.startScreenShare();
			await created.stopScreenShare();
			endLocalTrack(publishedTrack(Track.Source.Microphone)!);
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchSpy).not.toHaveBeenCalled();
		});
	});
});
