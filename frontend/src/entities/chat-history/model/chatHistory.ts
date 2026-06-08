export type StoredChatMessage = {
  id: string;
  author: string;
  content: string;
  own: boolean;
};

export type ChatHistory = Record<string, StoredChatMessage[]>;

const STORAGE_PREFIX = "wassup:chat-history:";
const MAX_MESSAGES_PER_PEER = 500;

const storageKey = (userId: string) => `${STORAGE_PREFIX}${userId}`;

export function loadChatHistory(userId: string): ChatHistory {
  try {
    const value = localStorage.getItem(storageKey(userId));
    if (!value) return {};
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as ChatHistory;
  } catch {
    return {};
  }
}

export function saveChatHistory(userId: string, history: ChatHistory): void {
  const boundedHistory = Object.fromEntries(
    Object.entries(history).map(([peerId, messages]) => [
      peerId,
      messages.slice(-MAX_MESSAGES_PER_PEER),
    ]),
  );
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(boundedHistory));
  } catch {
    // The messenger remains usable when storage is unavailable or full.
  }
}

