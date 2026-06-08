import { beforeEach, describe, expect, it, vi } from "vitest";

import { RtcPeer, type NegotiationRef } from "./rtcPeer";

const ref: NegotiationRef = { callId: "call-1", negotiationId: "neg-1" };

class MockPeerConnection {
  remoteDescription: RTCSessionDescriptionInit | null = null;
  connectionState: RTCPeerConnectionState = "new";
  ontrack: RTCPeerConnection["ontrack"] = null;
  onconnectionstatechange: RTCPeerConnection["onconnectionstatechange"] = null;
  onicecandidate: RTCPeerConnection["onicecandidate"] = null;
  added: RTCIceCandidateInit[] = [];
  setRemote = vi.fn(async (description: RTCSessionDescriptionInit) => {
    this.remoteDescription = description;
  });

  createOffer = vi.fn(async () => ({ type: "offer" as const, sdp: "offer" }));
  createAnswer = vi.fn(async () => ({ type: "answer" as const, sdp: "answer" }));
  setLocalDescription = vi.fn(async () => undefined);
  setRemoteDescription = (description: RTCSessionDescriptionInit) => this.setRemote(description);
  addIceCandidate = vi.fn(async (candidate: RTCIceCandidateInit) => {
    this.added.push(candidate);
  });
  addTrack = vi.fn();
  close = vi.fn();
}

let peer: MockPeerConnection;

beforeEach(() => {
  peer = new MockPeerConnection();
  class PeerConstructor {
    constructor() {
      return peer;
    }
  }
  vi.stubGlobal("RTCPeerConnection", PeerConstructor);
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: vi.fn() }],
      })),
    },
  });
});

const createRtc = () =>
  new RtcPeer({
    iceServers: [],
    onIceCandidate: vi.fn(),
    onLocalStream: vi.fn(),
    onRemoteStream: vi.fn(),
    onConnectionState: vi.fn(),
  });

describe("RtcPeer ICE generations", () => {
  it("flushes early candidates only after setRemoteDescription resolves", async () => {
    const rtc = createRtc();
    rtc.prepareNegotiation(ref);
    await rtc.addRemoteCandidate(ref, { candidate: "candidate-1" });

    let resolveRemote!: () => void;
    peer.setRemote.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveRemote = () => {
            peer.remoteDescription = { type: "answer", sdp: "answer" };
            resolve();
          };
        }),
    );
    const applying = rtc.setRemoteDescriptionAndFlush(ref, {
      type: "answer",
      sdp: "answer",
    });

    await vi.waitFor(() => expect(peer.setRemote).toHaveBeenCalled());
    expect(peer.addIceCandidate).not.toHaveBeenCalled();
    resolveRemote();
    await applying;
    expect(peer.addIceCandidate).toHaveBeenCalledWith({ candidate: "candidate-1" });
  });

  it("clears failed negotiation candidates", async () => {
    const rtc = createRtc();
    rtc.prepareNegotiation(ref);
    await rtc.addRemoteCandidate(ref, { candidate: "old" });
    peer.setRemote.mockRejectedValueOnce(new Error("bad SDP"));

    await expect(
      rtc.setRemoteDescriptionAndFlush(ref, { type: "answer", sdp: "bad" }),
    ).rejects.toThrow("bad SDP");

    const next = { callId: "call-1", negotiationId: "neg-2" };
    rtc.prepareNegotiation(next);
    await rtc.setRemoteDescriptionAndFlush(next, { type: "answer", sdp: "good" });
    expect(peer.addIceCandidate).not.toHaveBeenCalled();
  });

  it("drops stale candidates after a new offer generation starts", async () => {
    const rtc = createRtc();
    rtc.prepareNegotiation(ref);
    await rtc.addRemoteCandidate(ref, { candidate: "old" });

    const next = { callId: "call-1", negotiationId: "neg-2" };
    rtc.prepareNegotiation(next);
    expect(await rtc.addRemoteCandidate(ref, { candidate: "late-old" })).toBe(false);
    await rtc.addRemoteCandidate(next, { candidate: "new" });
    await rtc.setRemoteDescriptionAndFlush(next, { type: "offer", sdp: "new" });

    expect(peer.added).toEqual([{ candidate: "new" }]);
  });

  it("continues flushing after one candidate fails", async () => {
    const rtc = createRtc();
    rtc.prepareNegotiation(ref);
    await rtc.addRemoteCandidate(ref, { candidate: "bad" });
    await rtc.addRemoteCandidate(ref, { candidate: "good" });
    peer.addIceCandidate
      .mockRejectedValueOnce(new Error("bad candidate"))
      .mockImplementationOnce(async (candidate) => {
        peer.added.push(candidate);
      });

    await rtc.setRemoteDescriptionAndFlush(ref, { type: "answer", sdp: "answer" });
    expect(peer.addIceCandidate).toHaveBeenCalledTimes(2);
  });
});
