/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import VideoOutConnection from './VideoOutConnection';
import useStore from '../../store/Store';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { RootStore } from '../../types/store/StoreTypes';
import * as UserMediaManager from '../../utils/UserMediaManager';
import * as MeetingsApi from '../apis/MeetingsApi';

const meetingId = 'meetingId';

const flushPromises = async (): Promise<void> => {
	for (let i = 0; i < 15; i += 1) {
		// eslint-disable-next-line no-await-in-loop
		await Promise.resolve();
	}
};

const createPeerConnMock = (
	overrides: Partial<Record<string, unknown>> = {}
): Record<string, unknown> => ({
	addTrack: vi.fn(() => ({
		track: { stop: vi.fn() },
		replaceTrack: vi.fn(() => Promise.resolve())
	})),
	addTransceiver: vi.fn(() => ({
		sender: { track: null },
		setCodecPreferences: vi.fn()
	})),
	createOffer: vi.fn(() => Promise.resolve({ sdp: 'sdp', type: 'offer' })),
	setLocalDescription: vi.fn(() => Promise.resolve()),
	setRemoteDescription: vi.fn(() => Promise.resolve()),
	close: vi.fn(),
	signalingState: 'stable',
	connectionState: 'connected',
	localDescription: { sdp: 'sdp' },
	...overrides
});

const mockVideoStream = {
	getVideoTracks: (): { stop: () => void }[] => [{ stop: vi.fn() }]
} as unknown as MediaStream;

let peerConnMock: Record<string, unknown>;

beforeEach(() => {
	peerConnMock = createPeerConnMock();
	Object.defineProperty(window, 'RTCPeerConnection', {
		configurable: true,
		writable: true,
		value: vi.fn(function RTCPeerConnectionMock() {
			return peerConnMock;
		})
	});
});

describe('VideoOutConnection', () => {
	test('Does not start video when video stream is disabled', () => {
		const getVideoStreamSpy = vi.spyOn(UserMediaManager, 'getVideoStream');
		const conn = new VideoOutConnection(meetingId, false);
		expect(conn.peerConn).toBeNull();
		expect(getVideoStreamSpy).not.toHaveBeenCalled();
	});

	test('Starts video on construction when enabled and negotiates the offer', async () => {
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(mockVideoStream);
		const updateMediaOfferSpy = vi
			.spyOn(MeetingsApi, 'updateMediaOffer')
			.mockResolvedValue({} as Response);

		const conn = new VideoOutConnection(meetingId, true, 'deviceId');
		await flushPromises();

		expect(conn.peerConn).not.toBeNull();
		expect(peerConnMock.createOffer).toHaveBeenCalled();
		expect(peerConnMock.setLocalDescription).toHaveBeenCalled();
		expect(updateMediaOfferSpy).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, true, 'sdp');
	});

	test('startVideo rejects and closes the peer connection when getVideoStream fails', async () => {
		vi.spyOn(UserMediaManager, 'getVideoStream').mockRejectedValue(new Error('Controlled error'));

		const conn = new VideoOutConnection(meetingId, false);
		await expect(conn.startVideo('deviceId')).rejects.toThrow('Error while starting video');
		expect(conn.peerConn).toBeNull();
	});

	test('stopVideo closes the connection and notifies the server', async () => {
		const updateMediaOfferSpy = vi
			.spyOn(MeetingsApi, 'updateMediaOffer')
			.mockResolvedValue({} as Response);

		const conn = new VideoOutConnection(meetingId, false);
		await conn.stopVideo();

		expect(conn.peerConn).toBeNull();
		expect(updateMediaOfferSpy).toHaveBeenCalledWith(meetingId, STREAM_TYPE.VIDEO, false);
	});

	test('handleRemoteAnswer sets the remote description', async () => {
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(mockVideoStream);
		vi.spyOn(MeetingsApi, 'updateMediaOffer').mockResolvedValue({} as Response);

		const conn = new VideoOutConnection(meetingId, true);
		await flushPromises();

		conn.handleRemoteAnswer({ sdp: 'sdp', type: 'answer' });
		expect(peerConnMock.setRemoteDescription).toHaveBeenCalled();
	});
});

describe('VideoOutConnection — simulcast layers after a track change', () => {
	type FakeSender = {
		track: MediaStreamTrack | null;
		encodings: RTCRtpEncodingParameters[];
		replaceTrack: ReturnType<typeof vi.fn>;
		getParameters: ReturnType<typeof vi.fn>;
		setParameters: ReturnType<typeof vi.fn>;
	};

	const cameraStream = (height: number): MediaStream => {
		const track = { getSettings: (): MediaTrackSettings => ({ height }), stop: vi.fn() };
		return { getVideoTracks: () => [track] } as unknown as MediaStream;
	};

	const layers = (sender: FakeSender): Record<string, { scale?: number; active?: boolean }> =>
		Object.fromEntries(
			sender.encodings.map((e) => [
				e.rid,
				{ scale: e.scaleResolutionDownBy, active: e.active ?? true }
			])
		);

	const startCamera = async (
		height: number
	): Promise<{ conn: VideoOutConnection; sender: FakeSender }> => {
		const sender: FakeSender = {
			track: null,
			encodings: [],
			replaceTrack: vi.fn(async (track: MediaStreamTrack) => {
				sender.track = track;
			}),
			getParameters: vi.fn(() => ({ encodings: sender.encodings.map((e) => ({ ...e })) })),
			setParameters: vi.fn(async (params: RTCRtpSendParameters) => {
				sender.encodings = params.encodings;
			})
		};
		peerConnMock = createPeerConnMock({
			addTransceiver: vi.fn((track: MediaStreamTrack, init: RTCRtpTransceiverInit) => {
				sender.track = track;
				sender.encodings = (init.sendEncodings ?? []).map((e) => ({ ...e }));
				return { sender, setCodecPreferences: vi.fn() };
			})
		});
		vi.spyOn(UserMediaManager, 'getVideoStream').mockResolvedValue(cameraStream(height));
		vi.spyOn(MeetingsApi, 'updateMediaOffer').mockResolvedValue({} as Response);
		const conn = new VideoOutConnection(meetingId, false);
		await conn.startVideo();
		return { conn, sender };
	};

	beforeEach(() => {
		useStore.setState({
			session: {
				id: 'me',
				attributes: {
					videoSimulcastTiers: [
						{ name: 'low', height: 144 },
						{ name: 'medium', height: 360 },
						{ name: 'high', height: 720 }
					]
				}
			}
		} as unknown as RootStore);
	});

	test('a lower-resolution camera keeps the layers at their tier height and switches off the top one', async () => {
		const { conn, sender } = await startCamera(720);
		expect(layers(sender)).toEqual({
			l: { scale: 5, active: true },
			m: { scale: 2, active: true },
			h: { scale: 1, active: true }
		});

		await conn.updateLocalStreamTrack(cameraStream(360));
		await flushPromises();

		expect(layers(sender)).toEqual({
			l: { scale: 2.5, active: true },
			m: { scale: 1, active: true },
			h: { scale: 1, active: false }
		});
	});

	test('a higher-resolution camera keeps the negotiated layers at their tier height', async () => {
		const { conn, sender } = await startCamera(360);

		await conn.updateLocalStreamTrack(cameraStream(720));
		await flushPromises();

		expect(layers(sender)).toEqual({
			l: { scale: 5, active: true },
			m: { scale: 2, active: true }
		});
	});

	test('a camera shorter than every layer keeps the lowest one active at its own size', async () => {
		const { conn, sender } = await startCamera(720);

		await conn.updateLocalStreamTrack(cameraStream(120));
		await flushPromises();

		expect(layers(sender)).toEqual({
			l: { scale: 1, active: true },
			m: { scale: 1, active: false },
			h: { scale: 1, active: false }
		});
	});

	test('the virtual background track does not rescale the layers', async () => {
		const { conn, sender } = await startCamera(720);

		await conn.updateLocalStreamTrack(cameraStream(150), true);
		await flushPromises();

		expect(sender.setParameters).not.toHaveBeenCalled();
	});

	describe('hybrid dynacast', () => {
		beforeEach(() => {
			vi.useFakeTimers({ toFake: ['Date'] });
		});

		afterEach(() => {
			vi.useRealTimers();
		});

		const startOld = async (height: number): Promise<Awaited<ReturnType<typeof startCamera>>> => {
			const started = await startCamera(height);
			vi.setSystemTime(Date.now() + 3000);
			return started;
		};

		test('events are applied in changedAt order: normal order lowers then restores', async () => {
			const { conn, sender } = await startOld(720);

			conn.setVideoWatched(false, 100);
			await flushPromises();
			expect(conn.dynacastCeiling).toBe(0);
			conn.setVideoWatched(true, 200);
			await flushPromises();

			expect(conn.dynacastCeiling).toBeUndefined();
			expect(sender.setParameters).toHaveBeenCalledTimes(2);
		});

		test('an inverted pair (watched t2 then unwatched t1) never lowers the camera', async () => {
			const { conn, sender } = await startOld(720);

			conn.setVideoWatched(true, 200);
			conn.setVideoWatched(false, 100);
			await flushPromises();

			expect(conn.dynacastCeiling).toBeUndefined();
			expect(sender.setParameters).not.toHaveBeenCalled();
		});

		test('an equal or older changedAt after a newer one is ignored', async () => {
			const { conn, sender } = await startOld(720);
			conn.setVideoWatched(false, 200);
			await flushPromises();

			conn.setVideoWatched(true, 200);
			conn.setVideoWatched(true, 150);
			await flushPromises();

			expect(conn.dynacastCeiling).toBe(0);
			expect(sender.setParameters).toHaveBeenCalledTimes(1);
		});

		test('camera off then on resets the changedAt baseline', async () => {
			const { conn } = await startOld(720);
			conn.setVideoWatched(false, 500);
			conn.closePeerConnection();
			const newSender = {
				track: null,
				getParameters: vi.fn(() => ({ encodings: [{ rid: 'l' }, { rid: 'm' }, { rid: 'h' }] })),
				setParameters: vi.fn(async () => undefined)
			};
			peerConnMock = createPeerConnMock({
				addTransceiver: vi.fn(() => ({ sender: newSender, setCodecPreferences: vi.fn() }))
			});
			await conn.startVideo();
			vi.setSystemTime(Date.now() + 3000);

			conn.setVideoWatched(false, 100);

			expect(conn.dynacastCeiling).toBe(0);
		});

		test('an unwatched within 3 s of a camera restart is ignored, a later one lowers', async () => {
			const { conn } = await startCamera(720);
			conn.closePeerConnection();
			const newSender = {
				track: null,
				getParameters: vi.fn(() => ({ encodings: [{ rid: 'l' }, { rid: 'm' }, { rid: 'h' }] })),
				setParameters: vi.fn(async () => undefined)
			};
			peerConnMock = createPeerConnMock({
				addTransceiver: vi.fn(() => ({ sender: newSender, setCodecPreferences: vi.fn() }))
			});
			await conn.startVideo();

			vi.setSystemTime(Date.now() + 2900);
			conn.setVideoWatched(false);
			await flushPromises();
			expect(conn.dynacastCeiling).toBeUndefined();
			expect(newSender.setParameters).not.toHaveBeenCalled();

			vi.setSystemTime(Date.now() + 200);
			conn.setVideoWatched(false);
			await flushPromises();
			expect(conn.dynacastCeiling).toBe(0);
			expect(newSender.setParameters).toHaveBeenCalledTimes(1);
		});

		test('unwatched leaves only the lowest encoding active', async () => {
			const { conn, sender } = await startOld(720);

			conn.setVideoWatched(false);
			await flushPromises();

			expect(layers(sender)).toEqual({
				l: { scale: 5, active: true },
				m: { scale: 2, active: false },
				h: { scale: 1, active: false }
			});
			expect(conn.dynacastCeiling).toBe(0);
		});

		test('watched restores every encoding honouring the camera height cap', async () => {
			const { conn, sender } = await startOld(360);

			conn.setVideoWatched(false);
			await flushPromises();
			conn.setVideoWatched(true);
			await flushPromises();

			expect(layers(sender)).toEqual({
				l: { scale: 2.5, active: true },
				m: { scale: 1, active: true }
			});
			expect(conn.dynacastCeiling).toBeUndefined();
			expect(conn.restoredAt).toBeDefined();
		});

		test('a watched event without a previous unwatched changes nothing', async () => {
			const { conn, sender } = await startOld(720);

			conn.setVideoWatched(true);
			await flushPromises();

			expect(sender.setParameters).not.toHaveBeenCalled();
			expect(conn.restoredAt).toBeUndefined();
		});

		test('a camera published as a single encoding ignores the event', async () => {
			useStore.setState({
				session: {
					id: 'me',
					attributes: { videoSimulcastTiers: [{ name: 'low', height: 144 }] }
				}
			} as unknown as RootStore);
			const { conn, sender } = await startOld(720);

			conn.setVideoWatched(false);
			await flushPromises();

			expect(sender.setParameters).not.toHaveBeenCalled();
			expect(conn.dynacastCeiling).toBeUndefined();
		});

		test('a plain track without tiers ignores the event', async () => {
			useStore.setState({
				session: { id: 'me', attributes: { videoSimulcastTiers: undefined } }
			} as unknown as RootStore);
			const { conn } = await startOld(720);

			conn.setVideoWatched(false);

			expect(conn.dynacastCeiling).toBeUndefined();
		});

		test('camera off then on resets the state and publishes all tiers', async () => {
			const { conn } = await startOld(720);
			conn.setVideoWatched(false);
			await flushPromises();

			conn.closePeerConnection();
			expect(conn.dynacastCeiling).toBeUndefined();
			expect(conn.restoredAt).toBeUndefined();

			const sender: { encodings: RTCRtpEncodingParameters[] } = { encodings: [] };
			peerConnMock = createPeerConnMock({
				addTransceiver: vi.fn((_: MediaStreamTrack, init: RTCRtpTransceiverInit) => {
					sender.encodings = init.sendEncodings ?? [];
					return { sender: { track: null }, setCodecPreferences: vi.fn() };
				})
			});
			await conn.startVideo();

			expect(sender.encodings.map((e) => [e.rid, e.active])).toEqual([
				['l', undefined],
				['m', undefined],
				['h', undefined]
			]);
			expect(conn.dynacastCeiling).toBeUndefined();
		});

		test('a device change while unwatched keeps only the lowest encoding active', async () => {
			const { conn, sender } = await startOld(720);
			conn.setVideoWatched(false);
			await flushPromises();

			await conn.updateLocalStreamTrack(cameraStream(360));
			await flushPromises();

			expect(layers(sender)).toEqual({
				l: { scale: 2.5, active: true },
				m: { scale: 1, active: false },
				h: { scale: 1, active: false }
			});
		});

		test('rapid unwatched/watched ends restored and never overlaps setParameters', async () => {
			const { conn, sender } = await startOld(720);
			let running = 0;
			let maxRunning = 0;
			sender.setParameters.mockImplementation(async (params: RTCRtpSendParameters) => {
				running += 1;
				maxRunning = Math.max(maxRunning, running);
				await flushPromises();
				sender.encodings = params.encodings;
				running -= 1;
			});

			conn.setVideoWatched(false);
			conn.setVideoWatched(true);
			conn.setVideoWatched(false);
			conn.setVideoWatched(true);
			for (let i = 0; i < 6; i += 1) {
				// eslint-disable-next-line no-await-in-loop
				await flushPromises();
			}

			expect(maxRunning).toBe(1);
			expect(sender.setParameters).toHaveBeenCalledTimes(4);
			expect(layers(sender)).toEqual({
				l: { scale: 5, active: true },
				m: { scale: 2, active: true },
				h: { scale: 1, active: true }
			});
		});

		test('a rejected setParameters is logged and does not break the chain', async () => {
			const { conn, sender } = await startOld(720);
			const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
			sender.setParameters.mockRejectedValueOnce(new Error('boom'));

			conn.setVideoWatched(false);
			conn.setVideoWatched(true);
			await flushPromises();

			expect(warn).toHaveBeenCalled();
			expect(sender.setParameters).toHaveBeenCalledTimes(2);
			warn.mockRestore();
		});
	});

	test('publishes the simulcast layers through a transceiver when tiers are configured', async () => {
		await startCamera(720);

		expect(peerConnMock.addTransceiver).toHaveBeenCalled();
		expect(peerConnMock.addTrack).not.toHaveBeenCalled();
	});

	test.each([
		['no tiers are configured', undefined, 720],
		['the tier list is empty', [], 720],
		['the camera is shorter than every tier', [{ name: 'low', height: 144 }], 120]
	])('publishes a plain track without rid when %s', async (_, tiers, height) => {
		useStore.setState({
			session: { id: 'me', attributes: { videoSimulcastTiers: tiers } }
		} as unknown as RootStore);
		const { conn } = await startCamera(height);

		expect(peerConnMock.addTrack).toHaveBeenCalledTimes(1);
		expect(peerConnMock.addTransceiver).not.toHaveBeenCalled();
		expect(conn.sendTiers).toBeUndefined();
		expect(conn.rtpSender).not.toBeNull();
	});
});
