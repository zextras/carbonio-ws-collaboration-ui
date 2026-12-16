/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { RemoteTrack, Track } from 'livekit-client';

import RemoteAudioPlayer, { REMOTE_AUDIO_CONTAINER_ID } from './RemoteAudioPlayer';

const createTrack = (): RemoteTrack => {
	const element = document.createElement('audio');
	return {
		source: Track.Source.Microphone,
		attach: vi.fn(() => element),
		detach: vi.fn(() => [])
	} as unknown as RemoteTrack;
};

const audioElements = (): number =>
	document.getElementById(REMOTE_AUDIO_CONTAINER_ID)?.querySelectorAll('audio').length ?? 0;

describe('RemoteAudioPlayer', () => {
	let player: RemoteAudioPlayer;

	beforeEach(() => {
		player = new RemoteAudioPlayer();
	});

	afterEach(() => player.dispose());

	test('removes the element even when the track was already detached', () => {
		const track = createTrack();
		player.attach('user', track);
		expect(audioElements()).toBe(1);

		player.detach(track);

		expect(audioElements()).toBe(0);
	});

	test('does not pile up elements over repeated subscribe and unsubscribe', () => {
		for (let i = 0; i < 3; i += 1) {
			const track = createTrack();
			player.attach('user', track);
			player.detach(track);
		}

		expect(audioElements()).toBe(0);
	});

	test('attaches a track only once', () => {
		const track = createTrack();
		player.attach('user', track);
		player.attach('user', track);

		expect(track.attach).toHaveBeenCalledTimes(1);
		expect(audioElements()).toBe(1);
	});
});
