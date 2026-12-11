/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionState,
	LocalVideoTrack,
	Participant,
	RemoteParticipant,
	RemoteTrack,
	RemoteTrackPublication,
	Room,
	Track,
	TrackPublication
} from 'livekit-client';

import MeetingMediaSession from '../network/media/MeetingMediaSession';

export type MockLiveKitRoom = Room & {
	connect: ReturnType<typeof vi.fn>;
	disconnect: ReturnType<typeof vi.fn>;
	startAudio: ReturnType<typeof vi.fn>;
	setConnectionState: (state: ConnectionState) => void;
	localParticipant: Room['localParticipant'] & {
		publishTrack: ReturnType<typeof vi.fn>;
		unpublishTrack: ReturnType<typeof vi.fn>;
	};
};

export type MockLocalTrack = LocalVideoTrack & {
	published: boolean;
	mute: ReturnType<typeof vi.fn>;
	unmute: ReturnType<typeof vi.fn>;
	replaceTrack: ReturnType<typeof vi.fn>;
	stop: ReturnType<typeof vi.fn>;
	attach: ReturnType<typeof vi.fn>;
	detach: ReturnType<typeof vi.fn>;
};

export const getMockRoom = (session: MeetingMediaSession | undefined): MockLiveKitRoom =>
	session?.room as MockLiveKitRoom;

export const createMockMediaStreamTrack = (
	kind: 'audio' | 'video',
	fields?: Partial<MediaStreamTrack>
): MediaStreamTrack =>
	({
		id: `${kind}-track`,
		kind,
		enabled: true,
		readyState: 'live',
		stop: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
		...fields
	}) as unknown as MediaStreamTrack;

export const createMockMediaStream = (tracks: MediaStreamTrack[] = []): MediaStream =>
	({
		id: 'stream',
		active: true,
		getTracks: vi.fn(() => tracks),
		getAudioTracks: vi.fn(() => tracks.filter((track) => track.kind === 'audio')),
		getVideoTracks: vi.fn(() => tracks.filter((track) => track.kind === 'video')),
		addTrack: vi.fn()
	}) as unknown as MediaStream;

export const createMockRemoteTrack = (
	source: Track.Source,
	fields?: Partial<RemoteTrack>
): RemoteTrack => {
	const kind =
		source === Track.Source.Microphone || source === Track.Source.ScreenShareAudio
			? Track.Kind.Audio
			: Track.Kind.Video;
	return {
		kind,
		source,
		sid: `${source}-sid`,
		mediaStreamTrack: createMockMediaStreamTrack(kind === Track.Kind.Audio ? 'audio' : 'video'),
		attach: vi.fn((element?: HTMLMediaElement) => element ?? document.createElement(kind)),
		detach: vi.fn((element?: HTMLMediaElement) => element ?? []),
		...fields
	} as unknown as RemoteTrack;
};

export const createMockParticipant = (identity: string, isLocal = false): RemoteParticipant =>
	({ identity, isLocal }) as unknown as RemoteParticipant;

export const createMockLocalParticipant = (identity: string): Participant =>
	({ identity, isLocal: true }) as unknown as Participant;

export const createMockPublication = (
	source: Track.Source,
	isMuted = false
): RemoteTrackPublication & TrackPublication =>
	({ source, isMuted }) as unknown as RemoteTrackPublication;
