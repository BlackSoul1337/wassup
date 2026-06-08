import { beforeEach, expect, it, vi } from "vitest";

import { MessengerSocket } from "./messengerSocket";

class MockWebSocket {
  static OPEN = 1;
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  sent: string[] = [];
  close = vi.fn();

  constructor(public readonly url: string) {}
  send(data: string) {
    this.sent.push(data);
  }
}

let socket: MockWebSocket;

beforeEach(() => {
  vi.useFakeTimers();
  class WebSocketConstructor {
    constructor(url: string) {
      socket = new MockWebSocket(url);
      return socket;
    }
  }
  Object.assign(WebSocketConstructor, { OPEN: MockWebSocket.OPEN });
  vi.stubGlobal("WebSocket", WebSocketConstructor);
});

it("answers heartbeat pings without forwarding them", () => {
  const onPacket = vi.fn();
  const client = new MessengerSocket("alice", onPacket, vi.fn());
  client.connect();
  socket.onmessage?.(new MessageEvent("message", { data: '{"action":"ping"}' }));

  expect(socket.sent).toEqual(['{"action":"pong"}']);
  expect(onPacket).not.toHaveBeenCalled();
});

it("does not reconnect after session replacement", () => {
  const onStatus = vi.fn();
  const client = new MessengerSocket("alice", vi.fn(), onStatus);
  client.connect();
  socket.onclose?.(new CloseEvent("close", { code: 4001 }));
  vi.runAllTimers();

  expect(onStatus).toHaveBeenLastCalledWith("replaced");
  expect(onStatus.mock.calls.filter(([value]) => value === "connecting")).toHaveLength(1);
});
