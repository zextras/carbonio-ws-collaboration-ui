/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionQuality,
	ConnectionState,
	DisconnectReason,
	RoomEvent,
	RoomOptions,
	Track
} from 'livekit-client';
import { noop } from 'lodash';

import MeetingMediaSession, {
	InitialMediaSettings,
	RETRY_DELAYS_MS,
	STABLE_CONNECTION_MS,
	TURN_ATTEMPTS
} from './MeetingMediaSession';
import { REMOTE_AUDIO_CONTAINER_ID } from './RemoteAudioPlayer';
import * as TurnCredentials from './TurnCredentials';
import useStore from '../../store/Store';
import {
	createMockLocalParticipant,
	createMockMediaStream,
	createMockMediaStreamTrack,
	createMockParticipant,
	createMockPublication,
	createMockRemoteTrack,
	getMockRoom,
	MockLiveKitRoom,
	MockLocalTrack
} from '../../tests/createLiveKitMock';
import { createMockMeeting, createMockParticipants } from '../../tests/createMock';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { MediaConnectionState } from '../../types/store/MeetingMediaTypes';
import { AttributesList } from '../../types/store/SessionTypes';
import * as UserMediaManager from '../../utils/UserMediaManager';
import * as MeetingsApi from '../apis/MeetingsApi';

const meetingId = 'meetingId';
const myUserId = 'myUserId';
const remoteUserId = 'remoteUserId';
const host = 'carbonio.example.test';
const mediaConnection = { path: '/services/videoserver', token: 'media-token' };
const iceServers = [{ urls: 'turn:turn.example.test:3478', username: 'user', credential: 'pwd' }];
const controlledError = 'Controlled error';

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

const endTrack = (mediaStreamTrack: MediaStreamTrack): void => {
	Object.assign(mediaStreamTrack, { readyState: 'ended' });
	const addEventListener = mediaStreamTrack.addEventListener as ReturnType<typeof vi.fn>;
	addEventListener.mock.calls
		.filter(([event]) => event === 'ended')
		.forEach(([, listener]) => listener());
};

const publishedTrack = (source: Track.Source): MockLocalTrack | undefined =>
	room.localParticipant.getTrackPublication(source)?.track as MockLocalTrack | undefined;

const loseConnectionAndRetry = async (): Promise<void> => {
	room.state = ConnectionState.Disconnected;
	room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
	await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
	await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
};

let getMediaConnection: ReturnType<typeof vi.spyOn>;
let updateMediaOffer: ReturnType<typeof vi.spyOn>;
let updateAudioStreamStatus: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	Object.assign(window.location, { host });
	useStore.getState().setLoginInfo({ id: myUserId, name: 'Me' });
	getMediaConnection = vi
		.spyOn(MeetingsApi, 'getMediaConnection')
		.mockResolvedValue(mediaConnection);
	updateMediaOffer = vi.spyOn(MeetingsApi, 'updateMediaOffer').mockResolvedValue({} as Response);
	updateAudioStreamStatus = vi
		.spyOn(MeetingsApi, 'updateAudioStreamStatus')
		.mockResolvedValue({} as Response);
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
	});

	describe('Initial media', () => {
		test('publishes the microphone muted and leaves the audio flag off when audio is disabled', async () => {
			await connectedSession();
			await vi.waitFor(() =>
				expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
					localTrack(STREAM_TYPE.AUDIO),
					{ source: Track.Source.Microphone }
				)
			);
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('publishes the microphone unmuted and enables the audio flag when audio is enabled', async () => {
			const getAudioStream = vi.spyOn(UserMediaManager, 'getAudioStream');
			await connectedSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(updateAudioStreamStatus).toHaveBeenCalledWith(meetingId, true));
			expect(getAudioStream).toHaveBeenCalledWith('mic1');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(false);
		});

		test('publishes the camera and enables the video flag when video is enabled', async () => {
			await connectedSession({ enabled: false }, { enabled: true });
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true)
			);
			await vi.waitFor(() =>
				expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
					localTrack(STREAM_TYPE.VIDEO),
					{ source: Track.Source.Camera }
				)
			);
		});
	});

	describe('Initial media failures', () => {
		test('mutes the microphone when the audio flag cannot be enabled', async () => {
			updateAudioStreamStatus.mockRejectedValueOnce(new Error(controlledError));
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(updateAudioStreamStatus).toHaveBeenCalledWith(meetingId, true));
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true));
			expect(updateAudioStreamStatus).toHaveBeenCalledTimes(1);
		});

		test('keeps the next microphone muted when the microphone cannot be acquired', async () => {
			vi.spyOn(UserMediaManager, 'getAudioStream').mockRejectedValueOnce(
				new Error(controlledError)
			);
			const created = await connectedSession({ enabled: true });
			await created.switchMicrophone('mic2');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
			expect(publishedTrack(Track.Source.Microphone)).toBe(localTrack(STREAM_TYPE.AUDIO));
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('releases the camera when the video flag cannot be enabled', async () => {
			updateMediaOffer.mockRejectedValueOnce(new Error(controlledError));
			await connectedSession({ enabled: false }, { enabled: true });
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true)
			);
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			expect(publishedTrack(Track.Source.Camera)).toBeUndefined();
			expect(updateMediaOffer).toHaveBeenCalledTimes(1);
		});
	});

	describe('After close', () => {
		const deferredStream = (): {
			acquire: () => Promise<MediaStream>;
			grant: (stream: MediaStream) => void;
		} => {
			let grant: (stream: MediaStream) => void = noop;
			const pending = new Promise<MediaStream>((resolve) => {
				grant = resolve;
			});
			return { acquire: () => pending, grant: (stream) => grant(stream) };
		};

		const startNextMeeting = (): void => {
			useStore.getState().meetingConnection(meetingId);
			onTestFinished(() => useStore.getState().meetingDisconnection(meetingId));
		};

		test('a leave during the microphone prompt does not turn the audio flag on', async () => {
			const prompt = deferredStream();
			const getAudioStream = vi
				.spyOn(UserMediaManager, 'getAudioStream')
				.mockImplementationOnce(prompt.acquire);
			const created = createSession({ enabled: true });
			created.connect();
			await vi.waitFor(() => expect(getAudioStream).toHaveBeenCalled());
			await created.close();
			const capture = createMockMediaStream([createMockMediaStreamTrack('audio')]);
			prompt.grant(capture);
			await created.switchCamera('cam2');
			expect(capture.getAudioTracks()[0].stop).toHaveBeenCalled();
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('a leave during the camera prompt does not turn the video flag on', async () => {
			const prompt = deferredStream();
			const getVideoStream = vi
				.spyOn(UserMediaManager, 'getVideoStream')
				.mockImplementationOnce(prompt.acquire);
			const created = createSession({ enabled: false }, { enabled: true });
			created.connect();
			await vi.waitFor(() => expect(getVideoStream).toHaveBeenCalled());
			await created.close();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			prompt.grant(capture);
			await created.switchCamera('cam2');
			expect(capture.getVideoTracks()[0].stop).toHaveBeenCalled();
			expect(updateMediaOffer).not.toHaveBeenCalled();
		});

		test('startVideo completed after close does not turn the video flag on', async () => {
			const created = await connectedSession();
			const prompt = deferredStream();
			const starting = created.startVideo(undefined, prompt.acquire);
			await created.close();
			prompt.grant(createMockMediaStream([createMockMediaStreamTrack('video')]));
			await starting;
			expect(updateMediaOffer).not.toHaveBeenCalled();
		});

		test('a microphone switch completed after dispose does not touch the next meeting', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO)!;
			let replaced: () => void = noop;
			microphone.replaceTrack.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						replaced = (): void => resolve(microphone);
					})
			);
			const newCapture = createMockMediaStream([createMockMediaStreamTrack('audio')]);
			vi.spyOn(UserMediaManager, 'getAudioStream').mockResolvedValueOnce(newCapture);
			const switching = created.switchMicrophone('mic2');
			await vi.waitFor(() => expect(microphone.replaceTrack).toHaveBeenCalled());
			created.dispose();
			startNextMeeting();
			replaced();
			await switching;
			const localStreams = useStore.getState().activeMeeting?.localStreams;
			expect(localStreams?.[STREAM_TYPE.AUDIO]).toBeUndefined();
			expect(localStreams?.selectedAudioDeviceId).toBeUndefined();
			expect(newCapture.getAudioTracks()[0].stop).toHaveBeenCalled();
		});

		test('a camera released after dispose does not remove the camera of the next meeting', async () => {
			const created = await connectedSession();
			let rejectOffer: (reason: Error) => void = noop;
			updateMediaOffer.mockImplementationOnce(
				() =>
					new Promise((_resolve, reject) => {
						rejectOffer = reject;
					})
			);
			const starting = created.startVideo();
			await vi.waitFor(() => expect(updateMediaOffer).toHaveBeenCalled());
			created.dispose();
			startNextMeeting();
			const nextCamera = createMockMediaStream([createMockMediaStreamTrack('video')]);
			useStore.getState().setLocalStreams(STREAM_TYPE.VIDEO, nextCamera);
			rejectOffer(new Error(controlledError));
			await expect(starting).rejects.toThrow(controlledError);
			expect(useStore.getState().activeMeeting?.localStreams[STREAM_TYPE.VIDEO]).toBe(nextCamera);
			expect(nextCamera.getVideoTracks()[0].stop).not.toHaveBeenCalled();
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
				room.state = ConnectionState.Disconnected;
				room.emit(RoomEvent.Disconnected, reason);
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
			DisconnectReason.PARTICIPANT_REMOVED,
			DisconnectReason.ROOM_DELETED,
			DisconnectReason.DUPLICATE_IDENTITY
		])('does not retry after the final disconnect reason %s', async (reason) => {
			await connectedSession();
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, reason);
			expect(media()?.connectionState).toBe(MediaConnectionState.DISCONNECTED);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1]);
			expect(room.connect).toHaveBeenCalledTimes(1);
		});

		test('republishes the local tracks after a new connection', async () => {
			await connectedSession();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			await room.localParticipant.unpublishTrack(microphone!, false);
			room.state = ConnectionState.Disconnected;
			room.emit(RoomEvent.Disconnected, DisconnectReason.SIGNAL_CLOSE);
			await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
			await vi.waitFor(() =>
				expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)?.track).toBe(
					microphone
				)
			);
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
		test('mute and unmute toggle the published track', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			created.muteMicrophone();
			expect(microphone?.mute).toHaveBeenCalled();
			await created.unmuteMicrophone();
			expect(microphone?.unmute).toHaveBeenCalled();
		});

		test('unmute acquires a new microphone when the track ended', async () => {
			const created = await connectedSession();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			await vi.waitFor(() => expect(microphone?.published).toBe(true));
			Object.assign(microphone!.mediaStreamTrack, { readyState: 'ended' });
			const getAudioStream = vi.spyOn(UserMediaManager, 'getAudioStream');
			await created.unmuteMicrophone('mic2');
			expect(getAudioStream).toHaveBeenCalledWith('mic2');
			expect(microphone?.replaceTrack).toHaveBeenCalled();
			expect(microphone?.isMuted).toBe(false);
		});

		test('a remote mute of the own microphone keeps a new microphone muted', async () => {
			const created = createSession({ enabled: true });
			room.connect.mockImplementationOnce(() => new Promise<void>(noop));
			created.connect();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(false));
			room.emit(
				RoomEvent.TrackMuted,
				createMockPublication(Track.Source.Microphone),
				createMockLocalParticipant(myUserId)
			);
			expect(media()?.tracks[`${myUserId}-${STREAM_TYPE.AUDIO}`].muted).toBe(true);
			await created.switchMicrophone('mic2');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
		});

		test('a microphone switch that cannot replace the published track stops the new capture', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			const previousMediaStreamTrack = microphone!.mediaStreamTrack;
			const newCapture = createMockMediaStream([createMockMediaStreamTrack('audio')]);
			vi.spyOn(UserMediaManager, 'getAudioStream').mockResolvedValueOnce(newCapture);
			microphone?.replaceTrack.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.switchMicrophone('mic2')).rejects.toThrow(controlledError);
			expect(newCapture.getAudioTracks()[0].stop).toHaveBeenCalled();
			expect(previousMediaStreamTrack.stop).not.toHaveBeenCalled();
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
		});

		test('switchMicrophone replaces the published track', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() =>
				expect(room.localParticipant.getTrackPublication(Track.Source.Microphone)).toBeDefined()
			);
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			const previousMediaStreamTrack = microphone!.mediaStreamTrack;
			await created.switchMicrophone('mic2');
			expect(microphone?.replaceTrack).toHaveBeenCalledWith(expect.anything(), true);
			expect(previousMediaStreamTrack.stop).toHaveBeenCalled();
		});
	});

	describe('Camera', () => {
		test('startVideo publishes the camera and then enables the video flag', async () => {
			const created = await connectedSession();
			await created.startVideo('cam1');
			const camera = localTrack(STREAM_TYPE.VIDEO);
			expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(camera, {
				source: Track.Source.Camera
			});
			expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true);
		});

		test('startVideo releases the camera when the video flag cannot be enabled', async () => {
			const created = await connectedSession();
			updateMediaOffer.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startVideo()).rejects.toThrow(controlledError);
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(room.localParticipant.getTrackPublication(Track.Source.Camera)).toBeUndefined();
		});

		test('stopVideo unpublishes and stops the camera and disables the video flag', async () => {
			const created = await connectedSession();
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await created.stopVideo();
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(camera, false);
			expect(camera?.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.VIDEO, false);
		});

		test('startVideo uses the given acquisition function', async () => {
			const created = await connectedSession();
			const frontCamera = createMockMediaStream([createMockMediaStreamTrack('video')]);
			const acquire = vi.fn(() => Promise.resolve(frontCamera));
			await created.startVideo(undefined, acquire);
			expect(acquire).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)?.mediaStreamTrack).toBe(frontCamera.getVideoTracks()[0]);
		});

		test('switchCamera replaces the published camera and stops the previous capture', async () => {
			const created = await connectedSession();
			const firstCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			const secondCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream')
				.mockResolvedValueOnce(firstCapture)
				.mockResolvedValueOnce(secondCapture);
			await created.startVideo();
			await created.switchCamera('cam2');
			const camera = localTrack(STREAM_TYPE.VIDEO);
			expect(camera?.replaceTrack).toHaveBeenCalledWith(secondCapture.getVideoTracks()[0], true);
			expect(firstCapture.getVideoTracks()[0].stop).toHaveBeenCalled();
		});

		test('a camera switch that cannot replace the published track stops the new capture and keeps the previous one', async () => {
			const created = await connectedSession();
			const firstCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			const secondCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream')
				.mockResolvedValueOnce(firstCapture)
				.mockResolvedValueOnce(secondCapture);
			await created.startVideo();
			localTrack(STREAM_TYPE.VIDEO)?.replaceTrack.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.switchCamera('cam2')).rejects.toThrow(controlledError);
			expect(secondCapture.getVideoTracks()[0].stop).toHaveBeenCalled();
			expect(firstCapture.getVideoTracks()[0].stop).not.toHaveBeenCalled();
			endTrack(firstCapture.getVideoTracks()[0]);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.VIDEO, false)
			);
		});

		test('a camera switch that completes after dispose stops the new capture', async () => {
			const created = await connectedSession();
			const secondCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream')
				.mockResolvedValueOnce(createMockMediaStream([createMockMediaStreamTrack('video')]))
				.mockResolvedValueOnce(secondCapture);
			await created.startVideo();
			let replaced: () => void = noop;
			localTrack(STREAM_TYPE.VIDEO)?.replaceTrack.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						replaced = (): void => resolve(localTrack(STREAM_TYPE.VIDEO)!);
					})
			);
			const switching = created.switchCamera('cam2');
			await vi.waitFor(() =>
				expect(localTrack(STREAM_TYPE.VIDEO)?.replaceTrack).toHaveBeenCalled()
			);
			created.dispose();
			replaced();
			await switching;
			expect(secondCapture.getVideoTracks()[0].stop).toHaveBeenCalled();
		});

		test('stopVideo stops the camera capture behind the virtual background', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			await created.setVideoProcessorOutput(createMockMediaStreamTrack('video', { id: 'canvas' }));
			await created.stopVideo();
			expect(capture.getVideoTracks()[0].stop).toHaveBeenCalled();
		});

		test('switchCamera without an active camera only selects the device', async () => {
			const created = await connectedSession();
			const getVideoStream = vi.spyOn(UserMediaManager, 'getVideoStream');
			await created.switchCamera('cam2');
			expect(getVideoStream).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
		});

		test('the virtual background output replaces the camera track and is reverted on stop', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			const processed = createMockMediaStreamTrack('video', { id: 'canvas' });
			await created.setVideoProcessorOutput(processed);
			expect(camera?.replaceTrack).toHaveBeenLastCalledWith(processed, true);
			await created.setVideoProcessorOutput(undefined);
			expect(camera?.replaceTrack).toHaveBeenLastCalledWith(capture.getVideoTracks()[0], true);
			expect(processed.stop).toHaveBeenCalled();
		});
	});

	describe('Screen share', () => {
		const screenTrack = createMockMediaStreamTrack('video', { id: 'screen' });
		const screenCapture = createMockMediaStream([screenTrack]);

		beforeEach(() => {
			vi.spyOn(UserMediaManager, 'getScreenStream').mockResolvedValue(screenCapture);
		});

		test('startScreenShare publishes the screen without simulcast and enables the flag', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
				localTrack(STREAM_TYPE.SCREEN),
				{ source: Track.Source.ScreenShare, simulcast: false }
			);
			expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.SCREEN, true);
		});

		test('stopScreenShare unpublishes the screen and disables the flag', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const screen = localTrack(STREAM_TYPE.SCREEN);
			await created.stopScreenShare();
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(screen, false);
			expect(screen?.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.SCREEN, false);
		});

		test('startScreenShare releases the screen when the screen flag cannot be enabled', async () => {
			const created = await connectedSession();
			updateMediaOffer.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startScreenShare()).rejects.toThrow(controlledError);
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(publishedTrack(Track.Source.ScreenShare)).toBeUndefined();
			await created.startScreenShare();
			expect(publishedTrack(Track.Source.ScreenShare)).toBe(localTrack(STREAM_TYPE.SCREEN));
			expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.SCREEN, true);
		});

		test('stopScreenShare can be retried when the screen flag cannot be disabled', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			updateMediaOffer.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.stopScreenShare()).rejects.toThrow(controlledError);
			expect(publishedTrack(Track.Source.ScreenShare)).toBeUndefined();
			await created.stopScreenShare();
			expect(updateMediaOffer).toHaveBeenCalledTimes(3);
			expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.SCREEN, false);
		});

		test('the browser stop button ends the screen share', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const addEventListener = screenTrack.addEventListener as ReturnType<typeof vi.fn>;
			const onEnded = addEventListener.mock.calls.find(([event]) => event === 'ended')?.[1];
			onEnded();
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.SCREEN, false)
			);
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
		});
	});

	describe('Device unplug', () => {
		test('an unplugged microphone is muted and turns the audio flag off when it was on', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(updateAudioStreamStatus).toHaveBeenCalledWith(meetingId, true));
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			endTrack(microphone!.mediaStreamTrack);
			expect(microphone?.mute).toHaveBeenCalled();
			expect(microphone?.isMuted).toBe(true);
			await vi.waitFor(() =>
				expect(updateAudioStreamStatus).toHaveBeenLastCalledWith(meetingId, false)
			);
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
		});

		test('an unplugged microphone turns the audio flag off when only the flag was on', async () => {
			useStore.getState().addMeetings([
				createMockMeeting({
					id: meetingId,
					participants: [createMockParticipants({ userId: myUserId, audioStreamEnabled: true })]
				})
			]);
			await connectedSession();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			endTrack(localTrack(STREAM_TYPE.AUDIO)!.mediaStreamTrack);
			expect(updateAudioStreamStatus).toHaveBeenCalledExactlyOnceWith(meetingId, false);
		});

		test('an unplugged microphone does not call the audio API when the flag is already off', async () => {
			await connectedSession();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			endTrack(microphone!.mediaStreamTrack);
			await vi.advanceTimersByTimeAsync(0);
			expect(microphone?.isMuted).toBe(true);
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('after a switch only the new microphone is watched', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			const previousMediaStreamTrack = microphone!.mediaStreamTrack;
			await created.switchMicrophone('mic2');
			updateAudioStreamStatus.mockClear();
			endTrack(previousMediaStreamTrack);
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
			endTrack(microphone!.mediaStreamTrack);
			expect(updateAudioStreamStatus).toHaveBeenCalledExactlyOnceWith(meetingId, false);
		});

		test('an unplugged camera stops the video and turns the video flag off', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await created.setVideoProcessorOutput(createMockMediaStreamTrack('video', { id: 'canvas' }));
			endTrack(capture.getVideoTracks()[0]);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.VIDEO, false)
			);
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(camera, false);
			expect(camera?.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
		});

		test('after a camera switch only the new camera is watched', async () => {
			const created = await connectedSession();
			const firstCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			const secondCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream')
				.mockResolvedValueOnce(firstCapture)
				.mockResolvedValueOnce(secondCapture);
			await created.startVideo();
			await created.switchCamera('cam2');
			updateMediaOffer.mockClear();
			endTrack(firstCapture.getVideoTracks()[0]);
			await vi.advanceTimersByTimeAsync(0);
			expect(updateMediaOffer).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeDefined();
			endTrack(secondCapture.getVideoTracks()[0]);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenCalledExactlyOnceWith(
					meetingId,
					STREAM_TYPE.VIDEO,
					false
				)
			);
		});

		test('an unplugged camera does not call the video API when the video is already off', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			await created.stopVideo();
			updateMediaOffer.mockClear();
			endTrack(capture.getVideoTracks()[0]);
			await vi.advanceTimersByTimeAsync(0);
			expect(updateMediaOffer).not.toHaveBeenCalled();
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

		test('startVideo fails and releases the camera when the camera cannot be published while connected', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.startVideo('cam1')).rejects.toThrow(publishRejected);
			const attempted = room.localParticipant.publishTrack.mock.lastCall?.[0] as MockLocalTrack;
			expect(attempted.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(updateMediaOffer).not.toHaveBeenCalled();
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
		});

		test('startScreenShare fails and releases the screen when it cannot be published while connected', async () => {
			const screenCapture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getScreenStream').mockResolvedValueOnce(screenCapture);
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.startScreenShare()).rejects.toThrow(publishRejected);
			const attempted = room.localParticipant.publishTrack.mock.lastCall?.[0] as MockLocalTrack;
			expect(attempted.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(updateMediaOffer).not.toHaveBeenCalled();
		});

		test('a microphone that cannot be published while connected is released and unmute fails until it can', async () => {
			createSession();
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			session?.connect();
			await vi.waitFor(() => expect(room.localParticipant.publishTrack).toHaveBeenCalled());
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined());
			const firstAttempt = room.localParticipant.publishTrack.mock.lastCall?.[0] as MockLocalTrack;
			expect(firstAttempt.stop).toHaveBeenCalled();

			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(session!.unmuteMicrophone()).rejects.toThrow(publishRejected);
			expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined();

			await session!.unmuteMicrophone();
			expect(publishedTrack(Track.Source.Microphone)).toBe(localTrack(STREAM_TYPE.AUDIO));
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(false);
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('tracks that cannot be republished while connected are released and their flags turned off', async () => {
			vi.spyOn(UserMediaManager, 'getScreenStream').mockResolvedValueOnce(
				createMockMediaStream([createMockMediaStreamTrack('video')])
			);
			const created = await connectedSession({ enabled: true }, { enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBeDefined());
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			await created.startScreenShare();
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			const camera = localTrack(STREAM_TYPE.VIDEO);
			const screen = localTrack(STREAM_TYPE.SCREEN);
			await room.localParticipant.unpublishTrack(microphone!, false);
			await room.localParticipant.unpublishTrack(camera!, false);
			await room.localParticipant.unpublishTrack(screen!, false);
			room.localParticipant.publishTrack.mockRejectedValue(publishError());
			await loseConnectionAndRetry();
			await vi.waitFor(() =>
				expect(updateAudioStreamStatus).toHaveBeenLastCalledWith(meetingId, false)
			);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, false)
			);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.SCREEN, false)
			);
			expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(microphone?.stop).toHaveBeenCalled();
			expect(camera?.stop).toHaveBeenCalled();
			expect(screen?.stop).toHaveBeenCalled();
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
		});

		test('a muted microphone that cannot be republished is released without calling the audio API', async () => {
			await connectedWithMicrophone();
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			await room.localParticipant.unpublishTrack(microphone!, false);
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined());
			expect(microphone?.stop).toHaveBeenCalled();
			expect(updateAudioStreamStatus).not.toHaveBeenCalled();
		});

		test('a camera switch whose publish fails while connected turns the video off', async () => {
			const created = await connectedWithMicrophone();
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await room.localParticipant.unpublishTrack(camera!, false);
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.switchCamera('cam2')).rejects.toThrow(publishRejected);
			await vi.waitFor(() =>
				expect(updateMediaOffer).toHaveBeenLastCalledWith(meetingId, STREAM_TYPE.VIDEO, false)
			);
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
		});

		test('a publish that fails because the connection dropped keeps the camera for the next connection', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockImplementationOnce(async () => {
				room.setConnectionState(ConnectionState.Reconnecting);
				throw publishError();
			});
			await created.startVideo('cam1');
			const camera = localTrack(STREAM_TYPE.VIDEO);
			expect(camera).toBeDefined();
			expect(camera?.stop).not.toHaveBeenCalled();
			expect(publishedTrack(Track.Source.Camera)).toBeUndefined();
			expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true);
			room.setConnectionState(ConnectionState.Connected);
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBe(camera));
		});

		test('a publish that fails across a resumed connection keeps the camera and publishes it again', async () => {
			const created = await connectedWithMicrophone();
			room.localParticipant.publishTrack.mockImplementationOnce(async () => {
				room.setConnectionState(ConnectionState.Reconnecting);
				room.setConnectionState(ConnectionState.Connected);
				throw publishError();
			});
			await created.startVideo('cam1');
			const camera = localTrack(STREAM_TYPE.VIDEO);
			expect(updateMediaOffer).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true);
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBe(camera));
			expect(camera?.stop).not.toHaveBeenCalled();
		});
	});
});
