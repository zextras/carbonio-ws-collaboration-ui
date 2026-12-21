/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	cancelBootInbox,
	INBOX_RETRY_DELAYS_MS,
	MAX_CHAIN_WAIT_MS,
	refreshInboxSerialized
} from './inboxRefresh';
import { wscSdk } from '../sdk/wscSdk';

describe('refreshInboxSerialized', () => {
	test('a refresh requested while another is in flight starts only after it ends', async () => {
		const resolvers: Array<() => void> = [];
		const spy = vi.spyOn(wscSdk, 'fetchInbox').mockImplementation(
			() =>
				new Promise<void>((resolve) => {
					resolvers.push(resolve);
				})
		);

		const first = refreshInboxSerialized('err');
		const second = refreshInboxSerialized('err');
		expect(spy).toHaveBeenCalledTimes(1);

		resolvers[0]();
		await first;
		await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(2));

		resolvers[1]();
		await second;
	});

	test('a failing refresh is logged and does not block the next one', async () => {
		const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const spy = vi
			.spyOn(wscSdk, 'fetchInbox')
			.mockRejectedValueOnce(new Error('down'))
			.mockResolvedValueOnce(undefined);

		await refreshInboxSerialized('failed');
		await refreshInboxSerialized('failed');

		expect(errorSpy).toHaveBeenCalledWith('failed', expect.any(Error));
		expect(spy).toHaveBeenCalledTimes(2);
	});

	test('a hung refresh blocks the next one for at most MAX_CHAIN_WAIT_MS', async () => {
		vi.useFakeTimers();
		const spy = vi
			.spyOn(wscSdk, 'fetchInbox')
			.mockImplementationOnce(() => new Promise<void>(() => {}))
			.mockResolvedValue(undefined);

		refreshInboxSerialized('err');
		const second = refreshInboxSerialized('err');
		await vi.advanceTimersByTimeAsync(MAX_CHAIN_WAIT_MS - 1);
		expect(spy).toHaveBeenCalledTimes(1);

		await vi.advanceTimersByTimeAsync(1);
		await second;
		expect(spy).toHaveBeenCalledTimes(2);
		vi.useRealTimers();
	});

	test('a superseded refresh that lands after the newer one is followed by another refresh', async () => {
		vi.useFakeTimers();
		let resolveSlow: (() => void) | undefined;
		const spy = vi
			.spyOn(wscSdk, 'fetchInbox')
			.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						resolveSlow = resolve;
					})
			)
			.mockResolvedValue(undefined);

		refreshInboxSerialized('err');
		const newer = refreshInboxSerialized('err');
		await vi.advanceTimersByTimeAsync(MAX_CHAIN_WAIT_MS);
		await newer;
		expect(spy).toHaveBeenCalledTimes(2);

		// The old answer overwrites the newer counts: they are asked again
		resolveSlow?.();
		await vi.waitFor(() => expect(spy).toHaveBeenCalledTimes(3));
		vi.useRealTimers();
	});

	describe('a refresh that fails', () => {
		const totalDelay = INBOX_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0);

		beforeEach(() => {
			vi.useFakeTimers();
			vi.spyOn(console, 'error').mockImplementation(() => undefined);
		});

		afterEach(() => {
			cancelBootInbox();
			vi.useRealTimers();
		});

		test('is asked again after the first delay', async () => {
			const spy = vi
				.spyOn(wscSdk, 'fetchInbox')
				.mockRejectedValueOnce(new Error('down'))
				.mockResolvedValue(undefined);

			await refreshInboxSerialized('failed');
			expect(spy).toHaveBeenCalledTimes(1);

			await vi.advanceTimersByTimeAsync(INBOX_RETRY_DELAYS_MS[0]);
			expect(spy).toHaveBeenCalledTimes(2);
		});

		test('is not asked again once it has succeeded', async () => {
			const spy = vi
				.spyOn(wscSdk, 'fetchInbox')
				.mockRejectedValueOnce(new Error('down'))
				.mockResolvedValue(undefined);

			await refreshInboxSerialized('failed');
			await vi.advanceTimersByTimeAsync(totalDelay * 2);

			expect(spy).toHaveBeenCalledTimes(2);
		});

		test('is given up after the last delay', async () => {
			const spy = vi.spyOn(wscSdk, 'fetchInbox').mockRejectedValue(new Error('down'));

			await refreshInboxSerialized('failed');
			await vi.advanceTimersByTimeAsync(totalDelay * 2);

			expect(spy).toHaveBeenCalledTimes(1 + INBOX_RETRY_DELAYS_MS.length);
		});

		test('is not asked again after the session has ended', async () => {
			const spy = vi.spyOn(wscSdk, 'fetchInbox').mockRejectedValue(new Error('down'));

			await refreshInboxSerialized('failed');
			cancelBootInbox();
			await vi.advanceTimersByTimeAsync(totalDelay * 2);

			expect(spy).toHaveBeenCalledTimes(1);
		});

		test('is not asked again when a newer refresh has taken its place', async () => {
			const spy = vi
				.spyOn(wscSdk, 'fetchInbox')
				.mockRejectedValueOnce(new Error('down'))
				.mockResolvedValue(undefined);

			await refreshInboxSerialized('failed');
			await refreshInboxSerialized('failed');
			await vi.advanceTimersByTimeAsync(totalDelay * 2);

			expect(spy).toHaveBeenCalledTimes(2);
		});
	});
});
