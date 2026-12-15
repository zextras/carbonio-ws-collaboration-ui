/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { vi } from 'vitest';

type ProcessorOptions = Record<string, unknown> & { mode: string };

export class BackgroundProcessorWrapper {
	readonly name = 'background-processor';

	options: ProcessorOptions;

	constructor(options: ProcessorOptions) {
		this.options = options;
	}

	init = vi.fn(async () => undefined);

	restart = vi.fn(async () => undefined);

	destroy = vi.fn(async () => undefined);

	switchTo = vi.fn(async (options: ProcessorOptions) => {
		this.options = { ...this.options, ...options };
	});
}

export const supportsBackgroundProcessors = vi.fn(() => true);

export const BackgroundProcessor = vi.fn(
	(options: ProcessorOptions) => new BackgroundProcessorWrapper(options)
);
