/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { RoomOptions, ScreenSharePresets, VideoPreset } from 'livekit-client';
import { map, sortBy, uniq } from 'lodash';

import { SimulcastTier } from '../../types/store/SessionTypes';

// Chrome's default VP8 simulcast bitrate caps per layer height (webrtc simulcast.cc)
const SIMULCAST_BITRATE_CAPS: ReadonlyArray<{ height: number; maxBitrate: number }> = [
	{ height: 180, maxBitrate: 200_000 },
	{ height: 270, maxBitrate: 450_000 },
	{ height: 360, maxBitrate: 700_000 },
	{ height: 540, maxBitrate: 1_200_000 },
	{ height: 720, maxBitrate: 2_500_000 },
	{ height: 1080, maxBitrate: 5_000_000 }
];

const DEFAULT_TIER_HEIGHTS = [180, 360, 720];

export const presetForHeight = (height: number): VideoPreset => {
	const nearest = SIMULCAST_BITRATE_CAPS.reduce((best, cap) =>
		Math.abs(cap.height - height) < Math.abs(best.height - height) ? cap : best
	);
	return new VideoPreset(Math.round((height * 16) / 9), height, nearest.maxBitrate, 30);
};

const tierHeights = (tiers: SimulcastTier[] | undefined): number[] => {
	const heights = sortBy(uniq(map(tiers, (tier) => tier.height)));
	return heights.length > 0 ? heights : DEFAULT_TIER_HEIGHTS;
};

export type CaptureDevices = { audioDeviceId?: string; videoDeviceId?: string };

export const buildRoomOptions = (
	tiers: SimulcastTier[] | undefined,
	devices: CaptureDevices = {}
): RoomOptions => {
	const heights = tierHeights(tiers);
	const top = presetForHeight(heights[heights.length - 1]);
	const lowerLayers = heights.slice(0, -1).map(presetForHeight);
	return {
		adaptiveStream: { pixelDensity: 'screen' },
		dynacast: true,
		stopLocalTrackOnUnpublish: true,
		disconnectOnPageLeave: true,
		singlePeerConnection: false,
		audioCaptureDefaults: {
			echoCancellation: true,
			noiseSuppression: true,
			autoGainControl: true,
			...(devices.audioDeviceId && { deviceId: devices.audioDeviceId })
		},
		videoCaptureDefaults: {
			resolution: top.resolution,
			...(devices.videoDeviceId && { deviceId: devices.videoDeviceId })
		},
		publishDefaults: {
			videoCodec: 'vp8',
			backupCodec: false,
			simulcast: true,
			videoEncoding: top.encoding,
			videoSimulcastLayers: lowerLayers,
			screenShareEncoding: ScreenSharePresets.h1080fps15.encoding,
			dtx: false,
			red: false
		}
	};
};
