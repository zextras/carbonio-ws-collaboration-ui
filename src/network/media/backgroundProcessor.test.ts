/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { BackgroundProcessor, supportsBackgroundProcessors } from '@livekit/track-processors';
import type { Track, TrackProcessor } from 'livekit-client';

import { backgroundAssetPaths } from './backgroundAssets';
import {
	backgroundMode,
	BLUR_RADIUS,
	createBackgroundProcessor,
	isBackgroundProcessor
} from './backgroundProcessor';
import { virtualBackgroundImages } from '../../meetings/components/virtualBackground/virtualBackgroundImages';
import { VirtualBackgroundType } from '../../types/store/ActiveMeetingTypes';

const images = Object.values(VirtualBackgroundType).filter(
	(background) =>
		background !== VirtualBackgroundType.NONE && background !== VirtualBackgroundType.BLUR
);

describe('Background processor', () => {
	test('no background disables the processor', () => {
		expect(backgroundMode(VirtualBackgroundType.NONE)).toStrictEqual({ mode: 'disabled' });
	});

	test('blur keeps the radius of the previous canvas blur', () => {
		expect(backgroundMode(VirtualBackgroundType.BLUR)).toStrictEqual({
			mode: 'background-blur',
			blurRadius: BLUR_RADIUS
		});
		expect(BLUR_RADIUS).toBe(10);
	});

	test.each(images)(
		'the %s image is a virtual background with the image the list shows',
		(image) => {
			expect(virtualBackgroundImages[image]).toBeTruthy();
			expect(backgroundMode(image)).toStrictEqual({
				mode: 'virtual-background',
				imagePath: virtualBackgroundImages[image]
			});
		}
	);

	test('creates the processor with the self-hosted model and runtime', async () => {
		const processor = await createBackgroundProcessor(VirtualBackgroundType.BLUR);
		expect(BackgroundProcessor).toHaveBeenCalledWith({
			mode: 'background-blur',
			blurRadius: BLUR_RADIUS,
			assetPaths: backgroundAssetPaths()
		});
		expect(isBackgroundProcessor(processor)).toBe(true);
	});

	test('creates no processor and warns when the browser cannot run it', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		vi.mocked(supportsBackgroundProcessors).mockReturnValueOnce(false);
		await expect(createBackgroundProcessor(VirtualBackgroundType.BLUR)).resolves.toBeUndefined();
		expect(BackgroundProcessor).not.toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith('Virtual backgrounds are not supported by this browser');
	});

	test('only a LiveKit background processor can switch background', () => {
		const other = { name: 'other' } as unknown as TrackProcessor<Track.Kind>;
		expect(isBackgroundProcessor(undefined)).toBe(false);
		expect(isBackgroundProcessor(other)).toBe(false);
	});
});
