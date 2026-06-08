export type SessionReadyPacket = {
  action: "session-ready";
  user_id: string;
  users: string[];
};

export type PresencePacket = {
  action: "presence";
  users: string[];
};

export type MessagePacket = {
  action: "message";
  from_user_id: string;
  content: string;
};

export type CallPacketBase = {
  from_user_id: string;
  call_id: string;
  negotiation_id: string;
};

export type SdpPacket = CallPacketBase & {
  action: "video-offer" | "video-answer";
  sdp: string;
};

export type IcePacket = CallPacketBase & {
  action: "ice-candidate";
  candidate: RTCIceCandidateInit | null;
};

export type CallStatePacket = CallPacketBase & {
  action: "video-declined" | "video-busy" | "call-ended";
};

export type ServerPacket =
  | SessionReadyPacket
  | PresencePacket
  | MessagePacket
  | SdpPacket
  | IcePacket
  | CallStatePacket
  | { action: "ping" }
  | { action: "error"; code: string; message: string };

export type ClientPacket =
  | { action: "message"; to_user_id: string; content: string }
  | {
      action: "video-offer" | "video-answer";
      to_user_id: string;
      call_id: string;
      negotiation_id: string;
      sdp: string;
    }
  | {
      action: "ice-candidate";
      to_user_id: string;
      call_id: string;
      negotiation_id: string;
      candidate: RTCIceCandidateInit | null;
    }
  | {
      action: "video-declined" | "video-busy" | "call-ended";
      to_user_id: string;
      call_id: string;
      negotiation_id: string;
    }
  | { action: "pong" };

