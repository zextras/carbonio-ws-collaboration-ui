/*
 * SPDX-FileCopyrightText: 2026 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import {
	ConnectionState,
	DisconnectReason,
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
import useStore from '../store/Store';
import { MediaConnectionState, ParticipantCallState } from '../types/store/MeetingMediaTypes';

export type MockLiveKitRoom = Room & {
	connect: ReturnType<typeof vi.fn>;
	disconnect: ReturnType<typeof vi.fn>;
	startAudio: ReturnType<typeof vi.fn>;
	switchActiveDevice: ReturnType<typeof vi.fn>;
	setConnectionState: (state: ConnectionState) => void;
	loseConnection: (reason?: DisconnectReason) => void;
	localParticipant: Room['localParticipant'] & {
		publishTrack: ReturnType<typeof vi.fn>;
		unpublishTrack: ReturnType<typeof vi.fn>;
		createTracks: ReturnType<typeof vi.fn>;
		createScreenTracks: ReturnType<typeof vi.fn>;
		setMicrophoneEnabled: ReturnType<typeof vi.fn>;
		setCameraEnabled: ReturnType<typeof vi.fn>;
		setScreenShareEnabled: ReturnType<typeof vi.fn>;
	};
};

export type MockLocalTrack = LocalVideoTrack & {
	published: boolean;
	captureOptions: Record<string, unknown>;
	publishOptions: unknown;
	pendingDeviceChange: boolean;
	mute: ReturnType<typeof vi.fn>;
	unmute: ReturnType<typeof vi.fn>;
	restartTrack: ReturnType<typeof vi.fn>;
	setDeviceId: ReturnType<typeof vi.fn>;
	setProcessor: ReturnType<typeof vi.fn>;
	stopProcessor: ReturnType<typeof vi.fn>;
	replaceTrack: ReturnType<typeof vi.fn>;
	stop: ReturnType<typeof vi.fn>;
	attach: ReturnType<typeof vi.fn>;
	detach: ReturnType<typeof vi.fn>;
	emit: (event: string, ...args: unknown[]) => boolean;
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

export const createMockParticipant = (
	identity: string,
	isLocal = false,
	fields: { publications?: TrackPublication[]; attributes?: Record<string, string> } = {}
): RemoteParticipant => {
	const publications = new Map(
		(fields.publications ?? []).map((publication) => [publication.source, publication])
	);
	return {
		identity,
		isLocal,
		attributes: fields.attributes ?? {},
		trackPublications: publications,
		getTrackPublication: (source: Track.Source) => publications.get(source)
	} as unknown as RemoteParticipant;
};

export const setMockCallState = (
	meetingId: string,
	userId: string,
	state: Partial<Omit<ParticipantCallState, 'screenSince'>>
): void => {
	const store = useStore.getState();
	if (store.meetingMedia?.meetingId !== meetingId) store.initMeetingMedia(meetingId);
	const previous = useStore.getState().meetingMedia?.participants[userId];
	useStore.getState().setMediaParticipantState(meetingId, userId, {
		audio: previous?.audio ?? false,
		video: previous?.video ?? false,
		screen: previous?.screen ?? false,
		handRaisedAt: previous?.handRaisedAt,
		...state
	});
};

export const createMockLocalParticipant = (identity: string): Participant =>
	({ identity, isLocal: true }) as unknown as Participant;

export const createMockPublication = (
	source: Track.Source,
	isMuted = false
): RemoteTrackPublication & TrackPublication =>
	({ source, isMuted }) as unknown as RemoteTrackPublication;

export const setMockMediaConnectionState = (
	meetingId: string,
	state: MediaConnectionState
): void => {
	const store = useStore.getState();
	if (store.meetingMedia?.meetingId !== meetingId) store.initMeetingMedia(meetingId);
	useStore.getState().setMediaConnectionState(meetingId, state);
};
