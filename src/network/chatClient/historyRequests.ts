/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

let controller = new AbortController();

// The signal of the history pages asked from now on
export const historySignal = (): AbortSignal => controller.signal;

// The pages still in flight were asked for a store that is about to be emptied
export const dropHistoryInFlight = (): void => {
	controller.abort();
	controller = new AbortController();
};

export const isAbortError = (error: unknown): boolean =>
	error instanceof Error && error.name === 'AbortError';
