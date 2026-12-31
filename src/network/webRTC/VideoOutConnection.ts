/*
 * SPDX-FileCopyrightText: 2023 Zextras <https://www.zextras.com>
 *
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { gte } from 'semver';

import { producibleTiers, TIER_RID, TIER_RUNG } from './connectionQualityScore';
import { PeerConnConfig } from './PeerConnConfig';
import useStore from '../../store/Store';
import { IVideoOutConnection } from '../../types/network/webRTC/webRTC';
import { STREAM_TYPE } from '../../types/store/ActiveMeetingTypes';
import { SimulcastTier } from '../../types/store/SessionTypes';
import { getVideoStream } from '../../utils/UserMediaManager';
import { videoIceRestart, updateMediaOffer } from '../apis/MeetingsApi';

const JANUS_UNWATCHED_DEBOUNCE_MS = 3000;

export default class VideoOutConnection implements IVideoOutConnection {
	peerConn: RTCPeerConnection | null;

	meetingId: string;

	rtpSender: RTCRtpSender | null;

	selectedVideoDeviceId: string | undefined;

	// Simulcast layers negotiated with the transceiver: a later track can only rescale or pause them
	sendTiers: SimulcastTier[] | undefined;

	dynacastCeiling: number | undefined;

	restoredAt: number | undefined;

	private captureHeight = 0;

	private startedAt = 0;

	private lastWatchedChangedAt = 0;

	private paramsChain: Promise<void> = Promise.resolve();

	private readonly videoStreamEnabled: boolean;

	constructor(meetingId: string, videoStreamEnabled: boolean, selectedVideoDeviceId?: string) {
		this.peerConn = null;
		this.meetingId = meetingId;
		this.rtpSender = null;
		this.selectedVideoDeviceId = selectedVideoDeviceId;
		this.videoStreamEnabled = videoStreamEnabled;
		this.init();
	}

	private init(): void {
		if (this.videoStreamEnabled) {
			this.startVideo(this.selectedVideoDeviceId).catch((reason) => console.warn(reason));
		}
	}

	public startVideo(selectedVideoDeviceId?: string): Promise<void> {
		this.peerConn = new RTCPeerConnection(new PeerConnConfig().getConfig());
		this.peerConn.onconnectionstatechange = this.onConnectionStateChange;

		if (selectedVideoDeviceId) this.selectedVideoDeviceId = selectedVideoDeviceId;

		return getVideoStream(selectedVideoDeviceId)
			.then((stream) => {
				this.updateLocalStreamTrack(stream);
				useStore.getState().setLocalStreams(STREAM_TYPE.VIDEO, stream);
				return this.negotiate();
			})
			.catch((err) => {
				this.closePeerConnection();
				throw new Error(`Error while starting video, reason: ${err}`);
			});
	}

	public stopVideo(): Promise<Response> {
		this.closePeerConnection();
		return updateMediaOffer(this.meetingId, STREAM_TYPE.VIDEO, false);
	}

	// Create the SDP offer, set it as local description and send it to the remote peer
	private readonly negotiate = async (): Promise<void> => {
		if (!this.peerConn) throw new Error('Missing peer connection');
		const offer = await this.peerConn.createOffer();
		await this.peerConn.setLocalDescription(offer);
		await updateMediaOffer(this.meetingId, STREAM_TYPE.VIDEO, true, offer.sdp);
	};

	private readonly onConnectionStateChange = (): void => {
		const state = this.peerConn?.connectionState;
		if (state === 'failed') {
			this.peerConn
				?.createOffer({ iceRestart: true })
				.then((rtcSessionDesc) => {
					this.peerConn
						?.setLocalDescription(rtcSessionDesc)
						.then(() => {
							const localDesc = this.peerConn?.localDescription;
							const version = useStore.getState().session.apiVersion;
							if (localDesc?.sdp && version && gte(version, '1.6.6')) {
								videoIceRestart(this.meetingId, localDesc.sdp);
							}
						})
						.catch((reason) => console.warn('setLocalDescription failed', reason));
				})
				.catch((reason) => console.warn('createOffer with iceRestart failed', reason));
		}
	};

	private addVideoSender(
		videoTrack: MediaStreamTrack,
		stream: MediaStream,
		peerConn: RTCPeerConnection
	): void {
		const tiers = useStore.getState().session.attributes?.videoSimulcastTiers;
		const captureHeight =
			(typeof videoTrack?.getSettings === 'function'
				? videoTrack.getSettings().height
				: undefined) ?? 0;
		// A camera that can't produce a tier drops to the lower ones: a 480p camera has no 720 'high'
		const producible = producibleTiers(tiers, captureHeight);
		this.captureHeight = captureHeight;
		this.startedAt = Date.now();
		// Nothing to simulcast: publish a plain track, so the offer carries no rid/simulcast lines (as
		// before simulcast, which is what a backend without videoSimulcastTiers expects)
		if (producible.length === 0) {
			this.sendTiers = undefined;
			this.rtpSender = peerConn.addTrack(videoTrack, stream);
			return;
		}
		this.sendTiers = producible;
		const sendEncodings: RTCRtpEncodingParameters[] = producible.map((t) => ({
			rid: TIER_RID[t.name],
			scaleResolutionDownBy: captureHeight / t.height
		}));
		// No scalabilityMode on purpose: VP8 simulcast already emits temporal layers by default, and setting it is unshipped on Firefox / ignored on Safari.
		const transceiver = peerConn.addTransceiver(videoTrack, {
			direction: 'sendonly',
			streams: [stream],
			sendEncodings
		});
		this.rtpSender = transceiver.sender;
		try {
			const caps = RTCRtpSender.getCapabilities('video');
			const vp8 = caps?.codecs.filter((c) => c.mimeType.toLowerCase() === 'video/vp8') ?? [];
			if (vp8.length && 'setCodecPreferences' in transceiver) {
				transceiver.setCodecPreferences([
					...vp8,
					...(caps ? caps.codecs.filter((c) => c.mimeType.toLowerCase() !== 'video/vp8') : [])
				]);
			}
		} catch {
			// setCodecPreferences unsupported: VP8 still negotiates by default
		}
	}

	// Stop the old track and add the new one without a new renegotiation
	public updateLocalStreamTrack(
		mediaStreamTrack: MediaStream,
		isVirtualBackground?: boolean
	): Promise<MediaStreamTrack> {
		return new Promise((resolve) => {
			const videoTrack: MediaStreamTrack = mediaStreamTrack.getVideoTracks()[0];
			if (this.peerConn) {
				if (this.rtpSender == null) {
					this.addVideoSender(videoTrack, mediaStreamTrack ?? new MediaStream(), this.peerConn);
				} else if (this.rtpSender?.track) {
					if (isVirtualBackground) {
						this.rtpSender.replaceTrack(videoTrack).catch((reason) => console.warn(reason));
					} else {
						this.rtpSender.track.stop();
						this.rtpSender.replaceTrack(videoTrack).catch((reason) => console.warn(reason));
						this.fitLayersTo(videoTrack);
					}
				}
			}
			resolve(videoTrack);
		});
	}

	// Another camera can deliver another height: keep every layer at its tier height and pause the ones it
	// can't produce (we only downscale; a layer missing from the negotiation needs a new one). A camera
	// shorter than every layer keeps the lowest one active at its own size, so video is never switched off.
	private fitLayersTo(videoTrack: MediaStreamTrack): void {
		const height =
			typeof videoTrack?.getSettings === 'function' ? videoTrack.getSettings().height : undefined;
		if (!height) return;
		this.captureHeight = height;
		this.enqueueEncodingsUpdate();
	}

	public setVideoWatched(watched: boolean, changedAt?: number): void {
		if (!this.rtpSender || !this.sendTiers || this.sendTiers.length < 2) return;
		if (typeof changedAt === 'number') {
			if (changedAt <= this.lastWatchedChangedAt) return;
			this.lastWatchedChangedAt = changedAt;
		}
		if (watched !== (this.dynacastCeiling !== undefined)) return;
		// A late unwatched of the previous publisher must not lower a camera that just restarted
		if (!watched && Date.now() - this.startedAt < JANUS_UNWATCHED_DEBOUNCE_MS) return;
		if (watched) {
			this.dynacastCeiling = undefined;
			this.restoredAt = Date.now();
		} else {
			this.dynacastCeiling = TIER_RUNG[this.lowestTier(this.sendTiers).name];
		}
		this.enqueueEncodingsUpdate();
	}

	private lowestTier(tiers: SimulcastTier[]): SimulcastTier {
		return tiers.reduce((low, t) => (t.height < low.height ? t : low), tiers[0]);
	}

	// One chain for every setParameters: each run reads fresh parameters, so none works on a stale transactionId
	private enqueueEncodingsUpdate(): void {
		this.paramsChain = this.paramsChain
			.then(() => this.applyEncodings())
			.catch((reason) => console.warn(reason));
	}

	private async applyEncodings(): Promise<void> {
		const { rtpSender, sendTiers, captureHeight } = this;
		if (!rtpSender || !sendTiers?.length) return;
		const lowest = this.lowestTier(sendTiers);
		const lowered = this.dynacastCeiling !== undefined;
		const params = rtpSender.getParameters();
		params.encodings = params.encodings.map((encoding) => {
			const tier = sendTiers.find((t) => TIER_RID[t.name] === encoding.rid);
			if (!tier) return encoding;
			const fits = !captureHeight || captureHeight >= tier.height || tier === lowest;
			return {
				...encoding,
				active: fits && (!lowered || tier === lowest),
				...(captureHeight && {
					scaleResolutionDownBy: Math.max(1, captureHeight / tier.height)
				})
			};
		});
		await rtpSender.setParameters(params);
	}

	// Handle remote answer to the SDP offer arrived from the signaling channel
	public handleRemoteAnswer(remoteAnswer: RTCSessionDescriptionInit): void {
		const remoteDescription: RTCSessionDescription = new RTCSessionDescription(remoteAnswer);
		this.peerConn?.setRemoteDescription(remoteDescription);
	}

	public closePeerConnection(): void {
		useStore.getState().removeLocalStreams(STREAM_TYPE.VIDEO);
		useStore.getState().removeBackgroundStream();
		this.rtpSender?.track?.stop();
		this.peerConn?.close();
		this.rtpSender = null;
		this.sendTiers = undefined;
		this.dynacastCeiling = undefined;
		this.restoredAt = undefined;
		this.startedAt = 0;
		this.lastWatchedChangedAt = 0;
		this.peerConn = null;
	}
}
