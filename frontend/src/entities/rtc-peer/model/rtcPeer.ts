export type NegotiationRef = {
  callId: string;
  negotiationId: string;
};

type RtcPeerOptions = {
  iceServers: RTCIceServer[];
  onIceCandidate: (ref: NegotiationRef, candidate: RTCIceCandidateInit | null) => void;
  onLocalStream: (stream: MediaStream | null) => void;
  onRemoteStream: (stream: MediaStream | null) => void;
  onConnectionState: (state: RTCPeerConnectionState) => void;
};

type NegotiationState = NegotiationRef & {
  status: "pending" | "active" | "failed";
};

const negotiationKey = ({ callId, negotiationId }: NegotiationRef) =>
  `${callId}:${negotiationId}`;

export class RtcPeer {
  private peer: RTCPeerConnection | null = null;
  private localStream: MediaStream | null = null;
  private activeNegotiation: NegotiationState | null = null;
  private readonly pendingCandidates = new Map<string, RTCIceCandidateInit[]>();

  constructor(private readonly options: RtcPeerOptions) {}

  prepareNegotiation(ref: NegotiationRef): void {
    if (this.matchesActive(ref)) {
      return;
    }
    this.pendingCandidates.clear();
    this.activeNegotiation = { ...ref, status: "pending" };
    this.pendingCandidates.set(negotiationKey(ref), []);
  }

  async createOffer(ref: NegotiationRef): Promise<RTCSessionDescriptionInit> {
    this.prepareNegotiation(ref);
    const peer = await this.ensurePeer();
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    return offer;
  }

  async acceptOffer(
    ref: NegotiationRef,
    offer: RTCSessionDescriptionInit,
  ): Promise<RTCSessionDescriptionInit> {
    this.prepareNegotiation(ref);
    const peer = await this.ensurePeer();
    await this.setRemoteDescriptionAndFlush(ref, offer);
    const answer = await peer.createAnswer();
    await peer.setLocalDescription(answer);
    return answer;
  }

  async acceptAnswer(ref: NegotiationRef, answer: RTCSessionDescriptionInit): Promise<void> {
    this.assertActive(ref);
    await this.setRemoteDescriptionAndFlush(ref, answer);
  }

  async addRemoteCandidate(
    ref: NegotiationRef,
    candidate: RTCIceCandidateInit | null,
  ): Promise<boolean> {
    if (!candidate || !this.matchesActive(ref) || this.activeNegotiation?.status === "failed") {
      return false;
    }
    const peer = this.peer;
    if (!peer?.remoteDescription) {
      this.pendingCandidates.get(negotiationKey(ref))?.push(candidate);
      return true;
    }
    try {
      await peer.addIceCandidate(candidate);
    } catch (error) {
      console.error("Failed to add ICE candidate", error);
    }
    return true;
  }

  async setRemoteDescriptionAndFlush(
    ref: NegotiationRef,
    description: RTCSessionDescriptionInit,
  ): Promise<void> {
    this.assertActive(ref);
    const peer = await this.ensurePeer();
    try {
      await peer.setRemoteDescription(description);
      this.assertActive(ref);
      this.activeNegotiation!.status = "active";
      await this.flushPendingIceCandidates(ref);
    } catch (error) {
      if (this.matchesActive(ref)) {
        this.activeNegotiation!.status = "failed";
        this.pendingCandidates.delete(negotiationKey(ref));
      }
      throw error;
    }
  }

  async flushPendingIceCandidates(ref: NegotiationRef): Promise<void> {
    this.assertActive(ref);
    if (!this.peer?.remoteDescription) {
      return;
    }
    const key = negotiationKey(ref);
    const queue = this.pendingCandidates.get(key) ?? [];
    while (queue.length > 0) {
      this.assertActive(ref);
      const candidate = queue.shift()!;
      try {
        await this.peer.addIceCandidate(candidate);
      } catch (error) {
        console.error("Failed to add queued ICE candidate", error);
      }
    }
    this.pendingCandidates.delete(key);
  }

  currentNegotiation(): NegotiationRef | null {
    if (!this.activeNegotiation) {
      return null;
    }
    const { callId, negotiationId } = this.activeNegotiation;
    return { callId, negotiationId };
  }

  close(): void {
    this.pendingCandidates.clear();
    this.activeNegotiation = null;
    this.peer?.close();
    this.peer = null;
    for (const track of this.localStream?.getTracks() ?? []) {
      track.stop();
    }
    this.localStream = null;
    this.options.onLocalStream(null);
    this.options.onRemoteStream(null);
  }

  private async ensurePeer(): Promise<RTCPeerConnection> {
    if (this.peer) {
      return this.peer;
    }
    this.localStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    this.options.onLocalStream(this.localStream);

    const peer = new RTCPeerConnection({ iceServers: this.options.iceServers });
    this.peer = peer;
    for (const track of this.localStream.getTracks()) {
      peer.addTrack(track, this.localStream);
    }
    peer.ontrack = (event) => this.options.onRemoteStream(event.streams[0] ?? null);
    peer.onconnectionstatechange = () => this.options.onConnectionState(peer.connectionState);
    peer.onicecandidate = (event) => {
      const ref = this.currentNegotiation();
      if (ref) {
        this.options.onIceCandidate(ref, event.candidate?.toJSON() ?? null);
      }
    };
    return peer;
  }

  private matchesActive(ref: NegotiationRef): boolean {
    return (
      this.activeNegotiation?.callId === ref.callId &&
      this.activeNegotiation.negotiationId === ref.negotiationId
    );
  }

  private assertActive(ref: NegotiationRef): void {
    if (!this.matchesActive(ref)) {
      throw new Error("Stale or unknown WebRTC negotiation");
    }
  }
}

