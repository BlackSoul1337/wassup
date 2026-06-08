import { beforeEach, expect, it } from "vitest";

import { loadChatHistory, saveChatHistory } from "./chatHistory";

beforeEach(() => localStorage.clear());

it("keeps histories isolated by the signed-in user ID", () => {
  saveChatHistory("alice", {
    bob: [{ id: "1", author: "alice", content: "Hello", own: true }],
  });

  expect(loadChatHistory("alice").bob[0].content).toBe("Hello");
  expect(loadChatHistory("bob")).toEqual({});
});

it("returns an empty history for corrupt storage", () => {
  localStorage.setItem("wassup:chat-history:alice", "{");
  expect(loadChatHistory("alice")).toEqual({});
});

