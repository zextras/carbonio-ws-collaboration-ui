/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */
import type {
	BackgroundProcessorWrapper,
	SwitchBackgroundProcessorOptions
} from '@livekit/track-processors';
import type { Track, TrackProcessor } from 'livekit-client';

import { backgroundAssetPaths } from './backgroundAssets';
import { virtualBackgroundImages } from '../../meetings/components/virtualBackground/virtualBackgroundImages';
import { VirtualBackgroundType } from '../../types/store/ActiveMeetingTypes';

export const BLUR_RADIUS = 10;

export const backgroundMode = (
	background: VirtualBackgroundType
): SwitchBackgroundProcessorOptions => {
	switch (background) {
		case VirtualBackgroundType.NONE:
			return { mode: 'disabled' };
		case VirtualBackgroundType.BLUR:
			return { mode: 'background-blur', blurRadius: BLUR_RADIUS };
		default:
			return { mode: 'virtual-background', imagePath: virtualBackgroundImages[background] };
	}
};

export const isBackgroundProcessor = (
	processor: TrackProcessor<Track.Kind> | undefined
): processor is BackgroundProcessorWrapper =>
	!!processor && typeof (processor as Partial<BackgroundProcessorWrapper>).switchTo === 'function';

export const createBackgroundProcessor = async (
	background: VirtualBackgroundType
): Promise<BackgroundProcessorWrapper | undefined> => {
	const { BackgroundProcessor, supportsBackgroundProcessors } =
		await import('@livekit/track-processors');
	if (!supportsBackgroundProcessors()) {
		console.warn('Virtual backgrounds are not supported by this browser');
		return undefined;
	}
	return BackgroundProcessor({ ...backgroundMode(background), assetPaths: backgroundAssetPaths() });
};
