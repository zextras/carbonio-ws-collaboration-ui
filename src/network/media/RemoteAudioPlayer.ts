/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { RemoteTrack } from 'livekit-client';

export const REMOTE_AUDIO_CONTAINER_ID = 'meeting-remote-audio';

export default class RemoteAudioPlayer {
	private container: HTMLDivElement | undefined;

	private readonly tracks = new Set<RemoteTrack>();

	private getContainer(): HTMLDivElement {
		if (!this.container) {
			this.container = document.createElement('div');
			this.container.id = REMOTE_AUDIO_CONTAINER_ID;
			this.container.hidden = true;
			document.body.appendChild(this.container);
		}
		return this.container;
	}

	attach(userId: string, track: RemoteTrack): void {
		if (this.tracks.has(track)) return;
		this.tracks.add(track);
		const element = track.attach();
		element.dataset.testid = 'remote_audio';
		element.dataset.userId = userId;
		element.dataset.source = track.source;
		this.getContainer().appendChild(element);
	}

	detach(track: RemoteTrack): void {
		if (!this.tracks.delete(track)) return;
		track.detach().forEach((element) => element.remove());
	}

	detachAll(): void {
		this.tracks.forEach((track) => this.detach(track));
	}

	dispose(): void {
		this.detachAll();
		this.container?.remove();
		this.container = undefined;
	}
}
