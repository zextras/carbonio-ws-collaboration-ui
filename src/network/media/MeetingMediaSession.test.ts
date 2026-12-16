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
import { noop, sum } from 'lodash';

import MeetingMediaSession, {
	HAND_RAISED_AT_ATTRIBUTE,
	InitialMediaSettings,
	MODERATION_TOPIC,
	RETRY_DELAYS_MS,
	STABLE_CONNECTION_MS,
	SUBSCRIPTION_RELEASE_DELAY_MS,
	TURN_ATTEMPTS
} from './MeetingMediaSession';
import { REMOTE_AUDIO_CONTAINER_ID } from './RemoteAudioPlayer';
import * as TurnCredentials from './TurnCredentials';
import { EventName } from '../../hooks/useEventListener';
import { getRegisteredTrack } from '../../store/LiveObjectRegistry';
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
import { mockPlayAudio } from '../../tests/setupTests';
import { STREAM_TYPE, Subscription } from '../../types/store/ActiveMeetingTypes';
import {
	MediaConnectionState,
	MediaEndReason,
	ParticipantCallState
} from '../../types/store/MeetingMediaTypes';
import { AttributesList } from '../../types/store/SessionTypes';
import { ResponseError } from '../../utils/FetchUtils';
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
	getRegisteredTrack(meetingId, `${myUserId}-${type}`) as MockLocalTrack | undefined;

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

const ownCallState = (): ParticipantCallState | undefined => media()?.participants[myUserId];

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
				{ rtcConfig: { iceServers }, autoSubscribe: false }
			);
		});

		test('connects with an empty ICE server list when there is no TURN', async () => {
			vi.spyOn(TurnCredentials, 'fetchTurnIceServers').mockResolvedValue([]);
			await connectedSession();
			expect(room.connect).toHaveBeenCalledWith(expect.any(String), mediaConnection.token, {
				rtcConfig: { iceServers: [] },
				autoSubscribe: false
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
				{ rtcConfig: { iceServers }, autoSubscribe: false }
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
				{ rtcConfig: { iceServers: [] }, autoSubscribe: false }
			);
		});

		test('connect is idempotent', async () => {
			const created = await connectedSession();
			created.connect();
			expect(getMediaConnection).toHaveBeenCalledTimes(1);
		});
	});

	describe('Initial media', () => {
		test('publishes the microphone muted and shows the own microphone off when audio is disabled', async () => {
			await connectedSession();
			await vi.waitFor(() =>
				expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
					localTrack(STREAM_TYPE.AUDIO),
					{ source: Track.Source.Microphone }
				)
			);
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('publishes the microphone unmuted and shows the own microphone on when audio is enabled', async () => {
			const getAudioStream = vi.spyOn(UserMediaManager, 'getAudioStream');
			await connectedSession({ enabled: true, deviceId: 'mic1' });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			expect(getAudioStream).toHaveBeenCalledWith('mic1');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(false);
		});

		test('publishes the camera and shows the own camera on when video is enabled', async () => {
			await connectedSession({ enabled: false }, { enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			await vi.waitFor(() =>
				expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
					localTrack(STREAM_TYPE.VIDEO),
					{ source: Track.Source.Camera }
				)
			);
		});
	});

	describe('Initial media failures', () => {
		test('keeps the next microphone muted when the microphone cannot be acquired', async () => {
			vi.spyOn(UserMediaManager, 'getAudioStream').mockRejectedValueOnce(
				new Error(controlledError)
			);
			const created = await connectedSession({ enabled: true });
			await created.switchMicrophone('mic2');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
			expect(publishedTrack(Track.Source.Microphone)).toBe(localTrack(STREAM_TYPE.AUDIO));
			expect(ownCallState()?.audio).toBe(false);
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

		test('a leave during the microphone prompt does not publish the microphone', async () => {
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
			expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
		});

		test('a leave during the camera prompt does not publish the camera', async () => {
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
			expect(room.localParticipant.publishTrack).not.toHaveBeenCalledWith(expect.anything(), {
				source: Track.Source.Camera
			});
		});

		test('startVideo completed after close does not publish the camera', async () => {
			const created = await connectedSession();
			const prompt = deferredStream();
			const starting = created.startVideo(undefined, prompt.acquire);
			await created.close();
			prompt.grant(createMockMediaStream([createMockMediaStreamTrack('video')]));
			await starting;
			expect(room.localParticipant.publishTrack).not.toHaveBeenCalledWith(expect.anything(), {
				source: Track.Source.Camera
			});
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
			await created.startVideo();
			let unpublished: () => void = noop;
			room.localParticipant.unpublishTrack.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						unpublished = resolve;
					})
			);
			const stopping = created.stopVideo();
			await vi.waitFor(() => expect(room.localParticipant.unpublishTrack).toHaveBeenCalled());
			created.dispose();
			startNextMeeting();
			const nextCamera = createMockMediaStream([createMockMediaStreamTrack('video')]);
			useStore.getState().setLocalStreams(STREAM_TYPE.VIDEO, nextCamera);
			unpublished();
			await stopping;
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

	describe('Remote subscriptions', () => {
		const subscribed = (publication: ReturnType<typeof createMockPublication>): boolean =>
			(publication as unknown as { isDesired: boolean }).isDesired;

		const setMuted = (
			publication: ReturnType<typeof createMockPublication>,
			muted: boolean
		): void => {
			Object.assign(publication, { isMuted: muted });
			room.emit(
				muted ? RoomEvent.TrackMuted : RoomEvent.TrackUnmuted,
				publication,
				createMockParticipant(remoteUserId)
			);
		};

		test('the publications present at connect follow the microphone mute state and the visible tiles', async () => {
			createSession();
			const unmuted = createMockPublication(Track.Source.Microphone);
			const muted = createMockPublication(Track.Source.Microphone, true);
			const camera = createMockPublication(Track.Source.Camera, true);
			const screen = createMockPublication(Track.Source.ScreenShare);
			const screenAudio = createMockPublication(Track.Source.ScreenShareAudio, true);
			room.remoteParticipants.set(
				'unmutedUserId',
				createMockParticipant('unmutedUserId', false, { publications: [unmuted, camera] })
			);
			room.remoteParticipants.set(
				remoteUserId,
				createMockParticipant(remoteUserId, false, {
					publications: [muted, screen, screenAudio]
				})
			);
			session!.connect();
			await vi.waitFor(() => expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED));
			expect([unmuted, muted, camera, screen, screenAudio].map(subscribed)).toEqual([
				true,
				false,
				false,
				false,
				true
			]);
		});

		test('a muted microphone is unsubscribed and an unmuted one is subscribed again', async () => {
			await connectedSession();
			const microphone = createMockPublication(Track.Source.Microphone);
			room.remoteParticipants.set(
				remoteUserId,
				createMockParticipant(remoteUserId, false, { publications: [microphone] })
			);
			setMuted(microphone, false);
			expect(subscribed(microphone)).toBe(true);
			setMuted(microphone, true);
			expect(subscribed(microphone)).toBe(false);
			setMuted(microphone, false);
			expect(subscribed(microphone)).toBe(true);
			expect(microphone.setSubscribed).toHaveBeenCalledTimes(3);
		});

		test('a camera or a screen share stays subscribed when it is muted', async () => {
			await connectedSession();
			const participant = createMockParticipant(remoteUserId);
			session!.setDesiredSubscriptions([
				{ userId: remoteUserId, type: STREAM_TYPE.VIDEO },
				{ userId: remoteUserId, type: STREAM_TYPE.SCREEN }
			]);
			[Track.Source.Camera, Track.Source.ScreenShare, Track.Source.ScreenShareAudio].forEach(
				(source) => {
					const publication = createMockPublication(source);
					room.emit(RoomEvent.TrackPublished, publication, participant);
					expect(subscribed(publication)).toBe(true);
					Object.assign(publication, { isMuted: true });
					room.emit(RoomEvent.TrackMuted, publication, participant);
					expect(subscribed(publication)).toBe(true);
				}
			);
		});

		test('a published microphone is subscribed only while it is unmuted', async () => {
			await connectedSession();
			const participant = createMockParticipant(remoteUserId);
			const unmuted = createMockPublication(Track.Source.Microphone);
			const muted = createMockPublication(Track.Source.Microphone, true);
			room.emit(RoomEvent.TrackPublished, unmuted, participant);
			room.emit(RoomEvent.TrackPublished, muted, participant);
			expect(subscribed(unmuted)).toBe(true);
			expect(subscribed(muted)).toBe(false);
		});

		test('the publications of a participant that connects follow the same rule', async () => {
			await connectedSession();
			const microphone = createMockPublication(Track.Source.Microphone, true);
			const camera = createMockPublication(Track.Source.Camera);
			room.emit(
				RoomEvent.ParticipantConnected,
				createMockParticipant(remoteUserId, false, { publications: [microphone, camera] })
			);
			expect(subscribed(microphone)).toBe(false);
			expect(subscribed(camera)).toBe(false);
		});

		test('the policy is applied again after a reconnection', async () => {
			await connectedSession();
			const microphone = createMockPublication(Track.Source.Microphone);
			const camera = createMockPublication(Track.Source.Camera);
			room.remoteParticipants.set(
				remoteUserId,
				createMockParticipant(remoteUserId, false, { publications: [microphone, camera] })
			);
			session!.setDesiredSubscriptions([{ userId: remoteUserId, type: STREAM_TYPE.VIDEO }]);
			room.emit(RoomEvent.Reconnected);
			expect([microphone, camera].map(subscribed)).toEqual([true, true]);
			Object.assign(microphone, { isMuted: true, isDesired: true });
			Object.assign(camera, { isDesired: false });
			room.emit(RoomEvent.Reconnected);
			expect([microphone, camera].map(subscribed)).toEqual([false, true]);
		});

		test('a settled publication is not subscribed again', async () => {
			await connectedSession();
			const microphone = createMockPublication(Track.Source.Microphone);
			room.remoteParticipants.set(
				remoteUserId,
				createMockParticipant(remoteUserId, false, { publications: [microphone] })
			);
			room.emit(RoomEvent.Reconnected);
			room.emit(RoomEvent.Reconnected);
			expect(microphone.setSubscribed).toHaveBeenCalledTimes(1);
		});

		describe('Visible tiles', () => {
			const otherUserId = 'otherUserId';
			const video = (userId: string): Subscription => ({ userId, type: STREAM_TYPE.VIDEO });
			const screen = (userId: string): Subscription => ({ userId, type: STREAM_TYPE.SCREEN });

			const addRemote = (
				userId: string,
				sources: Track.Source[]
			): ReturnType<typeof createMockPublication>[] => {
				const publications = sources.map((source) => createMockPublication(source));
				room.remoteParticipants.set(userId, createMockParticipant(userId, false, { publications }));
				return publications;
			};

			test('a camera is not subscribed until its tile is visible', async () => {
				await connectedSession();
				const [camera] = addRemote(remoteUserId, [Track.Source.Camera]);
				room.emit(RoomEvent.TrackPublished, camera, createMockParticipant(remoteUserId));
				expect(subscribed(camera)).toBe(false);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				expect(subscribed(camera)).toBe(true);
			});

			test('a hidden camera is unsubscribed only after the release delay', async () => {
				await connectedSession();
				const [camera, otherCamera] = [
					...addRemote(remoteUserId, [Track.Source.Camera]),
					...addRemote(otherUserId, [Track.Source.Camera])
				];
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				session!.setDesiredSubscriptions([video(otherUserId)]);
				expect(subscribed(otherCamera)).toBe(true);
				expect(subscribed(camera)).toBe(true);
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS - 1);
				expect(subscribed(camera)).toBe(true);
				await vi.advanceTimersByTimeAsync(1);
				expect(subscribed(camera)).toBe(false);
				expect(subscribed(otherCamera)).toBe(true);
			});

			test('a tile that is visible again before the delay keeps its subscription', async () => {
				await connectedSession();
				const [camera] = addRemote(remoteUserId, [Track.Source.Camera]);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				session!.setDesiredSubscriptions([video(otherUserId)]);
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS - 1000);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS * 2);
				expect(subscribed(camera)).toBe(true);
				expect(camera.setSubscribed).toHaveBeenCalledTimes(1);
			});

			test('screen share and camera of the same user are independent', async () => {
				await connectedSession();
				const [camera, screenShare] = addRemote(remoteUserId, [
					Track.Source.Camera,
					Track.Source.ScreenShare
				]);
				session!.setDesiredSubscriptions([screen(remoteUserId)]);
				expect([camera, screenShare].map(subscribed)).toEqual([false, true]);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS);
				expect([camera, screenShare].map(subscribed)).toEqual([true, false]);
			});

			test('own tracks and audio entries are ignored', async () => {
				await connectedSession();
				const [microphone] = addRemote(remoteUserId, [Track.Source.Microphone]);
				session!.setDesiredSubscriptions([
					video(myUserId),
					screen(myUserId),
					{ userId: remoteUserId, type: STREAM_TYPE.AUDIO }
				]);
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS);
				expect(subscribed(microphone)).toBe(true);
				const [ownCamera] = addRemote(myUserId, [Track.Source.Camera]);
				session!.setDesiredSubscriptions([video(myUserId)]);
				expect(subscribed(ownCamera)).toBe(false);
			});

			test('a camera published after the tile is visible is subscribed, then off and on again', async () => {
				await connectedSession();
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				const participant = createMockParticipant(remoteUserId);
				const first = createMockPublication(Track.Source.Camera);
				room.emit(RoomEvent.TrackPublished, first, participant);
				expect(subscribed(first)).toBe(true);
				room.emit(RoomEvent.TrackUnpublished, first, participant);
				const second = createMockPublication(Track.Source.Camera);
				room.emit(RoomEvent.TrackPublished, second, participant);
				expect(subscribed(second)).toBe(true);
			});

			test('a participant that joins with a camera follows the visible tiles', async () => {
				await connectedSession();
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				const visible = createMockPublication(Track.Source.Camera);
				const hidden = createMockPublication(Track.Source.Camera);
				room.emit(
					RoomEvent.ParticipantConnected,
					createMockParticipant(remoteUserId, false, { publications: [visible] })
				);
				room.emit(
					RoomEvent.ParticipantConnected,
					createMockParticipant(otherUserId, false, { publications: [hidden] })
				);
				expect([visible, hidden].map(subscribed)).toEqual([true, false]);
			});

			test('the visible tiles are applied again after a reconnection', async () => {
				await connectedSession();
				const [camera] = addRemote(remoteUserId, [Track.Source.Camera]);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				Object.assign(camera, { isDesired: false });
				room.emit(RoomEvent.Reconnected);
				expect(subscribed(camera)).toBe(true);
			});

			test('tiles requested before the connection are applied once connected', async () => {
				createSession();
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				const [camera] = addRemote(remoteUserId, [Track.Source.Camera]);
				session!.connect();
				await vi.waitFor(() =>
					expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED)
				);
				expect(subscribed(camera)).toBe(true);
			});

			test('the pending release is cancelled on dispose', async () => {
				await connectedSession();
				const [camera] = addRemote(remoteUserId, [Track.Source.Camera]);
				session!.setDesiredSubscriptions([video(remoteUserId)]);
				session!.setDesiredSubscriptions([video(otherUserId)]);
				session!.dispose();
				await vi.advanceTimersByTimeAsync(SUBSCRIPTION_RELEASE_DELAY_MS);
				expect(camera.setSubscribed).toHaveBeenCalledTimes(1);
			});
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
				kind: camera.kind,
				source: camera.source,
				sid: camera.sid,
				muted: true
			});
			expect(getRegisteredTrack(meetingId, `${remoteUserId}-${STREAM_TYPE.VIDEO}`)).toBe(camera);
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
		test('startVideo publishes the camera and shows the own camera on', async () => {
			const created = await connectedSession();
			await created.startVideo('cam1');
			const camera = localTrack(STREAM_TYPE.VIDEO);
			expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(camera, {
				source: Track.Source.Camera
			});
			expect(ownCallState()?.video).toBe(true);
		});

		test('stopVideo unpublishes and stops the camera and shows the own camera off', async () => {
			const created = await connectedSession();
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await created.stopVideo();
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(camera, false);
			expect(camera?.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(ownCallState()?.video).toBe(false);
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
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			expect(ownCallState()?.video).toBe(false);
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

		test('startScreenShare publishes the screen without simulcast and shows the own screen on', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(
				localTrack(STREAM_TYPE.SCREEN),
				{ source: Track.Source.ScreenShare, simulcast: false }
			);
			expect(ownCallState()?.screen).toBe(true);
		});

		test('stopScreenShare unpublishes the screen and shows the own screen off', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const screen = localTrack(STREAM_TYPE.SCREEN);
			await created.stopScreenShare();
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledWith(screen, false);
			expect(screen?.stop).toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
		});

		test('startScreenShare can be retried after the screen cannot be published while connected', async () => {
			const created = await connectedSession();
			room.localParticipant.publishTrack.mockRejectedValueOnce(new Error(controlledError));
			await expect(created.startScreenShare()).rejects.toThrow(controlledError);
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(publishedTrack(Track.Source.ScreenShare)).toBeUndefined();
			expect(ownCallState()?.screen).toBe(false);
			await created.startScreenShare();
			expect(publishedTrack(Track.Source.ScreenShare)).toBe(localTrack(STREAM_TYPE.SCREEN));
			expect(ownCallState()?.screen).toBe(true);
		});

		test('the browser stop button ends the screen share', async () => {
			const created = await connectedSession();
			await created.startScreenShare();
			const addEventListener = screenTrack.addEventListener as ReturnType<typeof vi.fn>;
			const onEnded = addEventListener.mock.calls.find(([event]) => event === 'ended')?.[1];
			onEnded();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined());
			expect(ownCallState()?.screen).toBe(false);
		});
	});

	describe('Device unplug', () => {
		test('an unplugged microphone is muted and shows the own microphone off', async () => {
			await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(true));
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			endTrack(microphone!.mediaStreamTrack);
			expect(microphone?.mute).toHaveBeenCalled();
			expect(microphone?.isMuted).toBe(true);
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(false));
			expect(publishedTrack(Track.Source.Microphone)).toBe(microphone);
		});

		test('an unplugged muted microphone stays muted and off', async () => {
			await connectedSession();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			endTrack(microphone!.mediaStreamTrack);
			await vi.advanceTimersByTimeAsync(0);
			expect(microphone?.isMuted).toBe(true);
			expect(ownCallState()?.audio).toBe(false);
		});

		test('after a switch only the new microphone is watched', async () => {
			const created = await connectedSession({ enabled: true });
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Microphone)).toBeDefined());
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			const previousMediaStreamTrack = microphone!.mediaStreamTrack;
			await created.switchMicrophone('mic2');
			microphone?.mute.mockClear();
			endTrack(previousMediaStreamTrack);
			expect(microphone?.mute).not.toHaveBeenCalled();
			expect(microphone?.isMuted).toBe(false);
			endTrack(microphone!.mediaStreamTrack);
			expect(microphone?.mute).toHaveBeenCalledOnce();
			await vi.waitFor(() => expect(ownCallState()?.audio).toBe(false));
		});

		test('an unplugged camera stops the video and shows the own camera off', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await created.setVideoProcessorOutput(createMockMediaStreamTrack('video', { id: 'canvas' }));
			endTrack(capture.getVideoTracks()[0]);
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			expect(ownCallState()?.video).toBe(false);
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
			const camera = localTrack(STREAM_TYPE.VIDEO);
			endTrack(firstCapture.getVideoTracks()[0]);
			await vi.advanceTimersByTimeAsync(0);
			expect(room.localParticipant.unpublishTrack).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBe(camera);
			expect(ownCallState()?.video).toBe(true);
			endTrack(secondCapture.getVideoTracks()[0]);
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			expect(room.localParticipant.unpublishTrack).toHaveBeenCalledExactlyOnceWith(camera, false);
			expect(ownCallState()?.video).toBe(false);
		});

		test('an unplugged camera that was already stopped does not stop the next camera', async () => {
			const created = await connectedSession();
			const capture = createMockMediaStream([createMockMediaStreamTrack('video')]);
			vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValueOnce(capture);
			await created.startVideo();
			await created.stopVideo();
			await created.startVideo();
			const nextCamera = localTrack(STREAM_TYPE.VIDEO);
			room.localParticipant.unpublishTrack.mockClear();
			endTrack(capture.getVideoTracks()[0]);
			await vi.advanceTimersByTimeAsync(0);
			expect(room.localParticipant.unpublishTrack).not.toHaveBeenCalled();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBe(nextCamera);
			expect(ownCallState()?.video).toBe(true);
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
			expect(ownCallState()?.video).toBe(false);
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
			expect(ownCallState()?.screen).toBe(false);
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
			expect(ownCallState()?.audio).toBe(true);
		});

		test('tracks that cannot be republished while connected are released and shown off', async () => {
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
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined());
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined());
			expect(ownCallState()).toEqual({ audio: false, video: false, screen: false });
			expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined();
			expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined();
			expect(localTrack(STREAM_TYPE.SCREEN)).toBeUndefined();
			expect(microphone?.stop).toHaveBeenCalled();
			expect(camera?.stop).toHaveBeenCalled();
			expect(screen?.stop).toHaveBeenCalled();
			expect(media()?.connectionState).toBe(MediaConnectionState.CONNECTED);
		});

		test('a muted microphone that cannot be republished is released and stays muted', async () => {
			await connectedWithMicrophone();
			const microphone = localTrack(STREAM_TYPE.AUDIO);
			await room.localParticipant.unpublishTrack(microphone!, false);
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await loseConnectionAndRetry();
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.AUDIO)).toBeUndefined());
			expect(microphone?.stop).toHaveBeenCalled();
			expect(ownCallState()?.audio).toBe(false);
			await session!.switchMicrophone('mic2');
			expect(localTrack(STREAM_TYPE.AUDIO)?.isMuted).toBe(true);
		});

		test('a camera switch whose publish fails while connected turns the video off', async () => {
			const created = await connectedWithMicrophone();
			await created.startVideo();
			const camera = localTrack(STREAM_TYPE.VIDEO);
			await room.localParticipant.unpublishTrack(camera!, false);
			room.localParticipant.publishTrack.mockRejectedValueOnce(publishError());
			await expect(created.switchCamera('cam2')).rejects.toThrow(publishRejected);
			await vi.waitFor(() => expect(localTrack(STREAM_TYPE.VIDEO)).toBeUndefined());
			expect(ownCallState()?.video).toBe(false);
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
			expect(ownCallState()?.video).toBe(false);
			room.setConnectionState(ConnectionState.Connected);
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBe(camera));
			expect(ownCallState()?.video).toBe(true);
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
			await vi.waitFor(() => expect(publishedTrack(Track.Source.Camera)).toBe(camera));
			expect(camera?.stop).not.toHaveBeenCalled();
			expect(ownCallState()?.video).toBe(true);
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
			vi.spyOn(UserMediaManager, 'getScreenStream').mockResolvedValueOnce(
				createMockMediaStream([createMockMediaStreamTrack('video')])
			);
			const fetchSpy = vi.spyOn(global, 'fetch');
			const created = await connectedSession({ enabled: true }, { enabled: true });
			await vi.waitFor(() => expect(ownCallState()?.video).toBe(true));
			created.muteMicrophone();
			await created.unmuteMicrophone();
			await created.stopVideo();
			await created.startVideo();
			await created.startScreenShare();
			await created.stopScreenShare();
			endTrack(localTrack(STREAM_TYPE.AUDIO)!.mediaStreamTrack);
			await vi.advanceTimersByTimeAsync(0);
			expect(fetchSpy).not.toHaveBeenCalled();
		});
	});
});
