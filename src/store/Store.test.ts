/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

type FakeDevtools = {
	connect: ReturnType<typeof vi.fn>;
	connection: { init: ReturnType<typeof vi.fn>; send: ReturnType<typeof vi.fn> };
};

const installFakeDevtools = (): FakeDevtools => {
	const connection = { init: vi.fn(), send: vi.fn(), subscribe: vi.fn(), unsubscribe: vi.fn() };
	const fake = { connect: vi.fn(() => connection), connection };
	(window as unknown as Record<string, unknown>).__REDUX_DEVTOOLS_EXTENSION__ = fake;
	return fake;
};

describe('Store devtools middleware', () => {
	beforeEach(() => {
		vi.resetModules();
	});

	afterEach(() => {
		delete (window as unknown as Record<string, unknown>).__REDUX_DEVTOOLS_EXTENSION__;
		vi.unstubAllEnvs();
	});

	test('does not reach the Redux DevTools extension outside development', async () => {
		vi.stubEnv('NODE_ENV', 'production');
		const fake = installFakeDevtools();

		const { default: useStore } = await import('./Store');
		useStore.getState().setWebsocketStatus(true);

		expect(fake.connect).not.toHaveBeenCalled();
		expect(fake.connection.send).not.toHaveBeenCalled();
	});

	test('connects to the Redux DevTools extension in development', async () => {
		vi.stubEnv('NODE_ENV', 'development');
		const fake = installFakeDevtools();

		await import('./Store');

		expect(fake.connect).toHaveBeenCalled();
	});
});
