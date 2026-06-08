import type { ClientPacket, ServerPacket } from "./protocol";

type PacketHandler = (packet: ServerPacket) => void;
type StatusHandler = (status: SocketStatus) => void;

export type SocketStatus = "connecting" | "online" | "reconnecting" | "replaced" | "offline";

export class MessengerSocket {
  private socket: WebSocket | null = null;
  private reconnectAttempt = 0;
  private reconnectTimer: number | null = null;
  private intentionallyClosed = false;

  constructor(
    private readonly userId: string,
    private readonly onPacket: PacketHandler,
    private readonly onStatus: StatusHandler,
  ) {}

  connect(): void {
    this.intentionallyClosed = false;
    this.open("connecting");
  }

  send(packet: ClientPacket): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.socket.send(JSON.stringify(packet));
    return true;
  }

  close(): void {
    this.intentionallyClosed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
    }
    this.socket?.close(1000, "Client closed");
    this.socket = null;
    this.onStatus("offline");
  }

  private open(status: SocketStatus): void {
    this.onStatus(status);
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(
      `${protocol}//${window.location.host}/ws/${encodeURIComponent(this.userId)}`,
    );
    this.socket = socket;

    socket.onopen = () => {
      this.reconnectAttempt = 0;
      this.onStatus("online");
    };

    socket.onmessage = (event) => {
      let packet: ServerPacket;
      try {
        packet = JSON.parse(String(event.data)) as ServerPacket;
      } catch {
        return;
      }
      if (packet.action === "ping") {
        this.send({ action: "pong" });
        return;
      }
      this.onPacket(packet);
    };

    socket.onclose = (event) => {
      if (this.socket === socket) {
        this.socket = null;
      }
      if (event.code === 4001) {
        this.intentionallyClosed = true;
        this.onStatus("replaced");
        return;
      }
      if (this.intentionallyClosed) {
        return;
      }
      this.scheduleReconnect();
    };
  }

  private scheduleReconnect(): void {
    this.onStatus("reconnecting");
    const delay = Math.min(500 * 2 ** this.reconnectAttempt, 10_000);
    this.reconnectAttempt += 1;
    this.reconnectTimer = window.setTimeout(() => this.open("reconnecting"), delay);
  }
}

