/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ScreenSharePresets } from 'livekit-client';

import { buildRoomOptions, presetForHeight } from './roomOptions';

describe('LiveKit room options', () => {
	test('publishes VP8 simulcast without backup codec, RED and microphone DTX', () => {
		const { publishDefaults, adaptiveStream, dynacast } = buildRoomOptions(undefined);
		expect(adaptiveStream).toStrictEqual({ pixelDensity: 'screen' });
		expect(dynacast).toBe(true);
		expect(publishDefaults).toEqual(
			expect.objectContaining({
				videoCodec: 'vp8',
				backupCodec: false,
				simulcast: true,
				red: false,
				dtx: false,
				screenShareEncoding: ScreenSharePresets.h1080fps15.encoding
			})
		);
	});

	test('lets LiveKit stop the local tracks it unpublishes and leave with the page', () => {
		const options = buildRoomOptions(undefined);
		expect(options.stopLocalTrackOnUnpublish).toBe(true);
		expect(options.disconnectOnPageLeave).toBe(true);
	});

	test('uses one peer connection per direction so the server offers the subscriber connection', () => {
		expect(buildRoomOptions(undefined).singlePeerConnection).toBe(false);
	});

	test('captures the microphone with the browser audio processing on', () => {
		expect(buildRoomOptions(undefined).audioCaptureDefaults).toStrictEqual({
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true
		});
	});

	test('captures on the devices chosen before joining', () => {
		const { audioCaptureDefaults, videoCaptureDefaults } = buildRoomOptions(undefined, {
			audioDeviceId: 'mic1',
			videoDeviceId: 'cam1'
		});
		expect(audioCaptureDefaults?.deviceId).toBe('mic1');
		expect(videoCaptureDefaults?.deviceId).toBe('cam1');
	});

	test('captures the camera at the resolution of the top tier', () => {
		expect(buildRoomOptions(undefined).videoCaptureDefaults?.resolution).toStrictEqual(
			presetForHeight(720).resolution
		);
		expect(
			buildRoomOptions([
				{ name: 'low', height: 180 },
				{ name: 'high', height: 540 }
			]).videoCaptureDefaults?.resolution
		).toEqual(expect.objectContaining({ width: 960, height: 540 }));
	});

	test('uses 180p, 360p and 720p when the session has no tiers', () => {
		const { publishDefaults } = buildRoomOptions(undefined);
		expect(publishDefaults?.videoEncoding?.maxBitrate).toBe(2_500_000);
		expect(
			publishDefaults?.videoSimulcastLayers?.map(({ width, height }) => [width, height])
		).toStrictEqual([
			[320, 180],
			[640, 360]
		]);
	});

	test('takes the layers from the session tiers, lowest first', () => {
		const { publishDefaults } = buildRoomOptions([
			{ name: 'high', height: 540 },
			{ name: 'low', height: 270 },
			{ name: 'medium', height: 360 }
		]);
		expect(publishDefaults?.videoEncoding?.maxBitrate).toBe(1_200_000);
		expect(publishDefaults?.videoSimulcastLayers?.map(({ height }) => height)).toStrictEqual([
			270, 360
		]);
	});

	test('presetForHeight uses a 16:9 frame and the nearest bitrate cap', () => {
		const preset = presetForHeight(540);
		expect(preset.width).toBe(960);
		expect(preset.height).toBe(540);
		expect(preset.encoding.maxBitrate).toBe(1_200_000);
		expect(preset.encoding.maxFramerate).toBe(30);
	});
});
