import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  loadChatHistory,
  saveChatHistory,
  type ChatHistory,
  type StoredChatMessage,
} from "../../../entities/chat-history";
import { RtcPeer, type NegotiationRef } from "../../../entities/rtc-peer";
import { MessengerSocket, type SocketStatus } from "../../../shared/api/messengerSocket";
import type { ClientPacket, SdpPacket, ServerPacket } from "../../../shared/api/protocol";

type ChatMessage = StoredChatMessage;

type IncomingCall = {
  fromUserId: string;
  ref: NegotiationRef;
  sdp: string;
};

type ActiveCall = IncomingCall & { direction: "incoming" | "outgoing" };

const validUserId = /^[A-Za-z0-9_-]{1,32}$/;
const newId = () => crypto.randomUUID();

export function MessengerPage() {
  const [draftUserId, setDraftUserId] = useState("");
  const [userId, setUserId] = useState("");
  const [status, setStatus] = useState<SocketStatus>("offline");
  const [users, setUsers] = useState<string[]>([]);
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatHistory>({});
  const [messageDraft, setMessageDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [incomingCall, setIncomingCall] = useState<IncomingCall | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCall | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [mainVideo, setMainVideo] = useState<"remote" | "local">("remote");

  const socketRef = useRef<MessengerSocket | null>(null);
  const rtcRef = useRef<RtcPeer | null>(null);
  const activeCallRef = useRef<ActiveCall | null>(null);
  const incomingCallRef = useRef<IncomingCall | null>(null);
  const localIceQueueRef = useRef(new Map<string, (RTCIceCandidateInit | null)[]>());
  const signaledNegotiationsRef = useRef(new Set<string>());
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);
  useEffect(() => {
    if (userId) saveChatHistory(userId, messages);
  }, [messages, userId]);

  const send = useCallback((packet: ClientPacket) => {
    if (!socketRef.current?.send(packet)) {
      setNotice("Соединение с сервером недоступно");
      return false;
    }
    return true;
  }, []);

  const markNegotiationSignaled = useCallback(
    (ref: NegotiationRef, recipientId: string) => {
      const key = `${ref.callId}:${ref.negotiationId}`;
      signaledNegotiationsRef.current.add(key);
      for (const candidate of localIceQueueRef.current.get(key) ?? []) {
        send({
          action: "ice-candidate",
          to_user_id: recipientId,
          call_id: ref.callId,
          negotiation_id: ref.negotiationId,
          candidate,
        });
      }
      localIceQueueRef.current.delete(key);
    },
    [send],
  );

  const endCallLocally = useCallback(() => {
    rtcRef.current?.close();
    localIceQueueRef.current.clear();
    signaledNegotiationsRef.current.clear();
    setIncomingCall(null);
    setActiveCall(null);
    setLocalStream(null);
    setRemoteStream(null);
    setMainVideo("remote");
  }, []);

  const rtc = useMemo(
    () =>
      new RtcPeer({
        iceServers: [{ urls: import.meta.env.VITE_STUN_URL || "stun:stun.l.google.com:19302" }],
        onIceCandidate: (ref, candidate) => {
          const call = activeCallRef.current;
          if (!call) return;
          const key = `${ref.callId}:${ref.negotiationId}`;
          if (!signaledNegotiationsRef.current.has(key)) {
            const queue = localIceQueueRef.current.get(key) ?? [];
            queue.push(candidate);
            localIceQueueRef.current.set(key, queue);
            return;
          }
          send({
            action: "ice-candidate",
            to_user_id: call.fromUserId,
            call_id: ref.callId,
            negotiation_id: ref.negotiationId,
            candidate,
          });
        },
        onLocalStream: setLocalStream,
        onRemoteStream: setRemoteStream,
        onConnectionState: (connectionState) => {
          if (connectionState === "failed" || connectionState === "closed") {
            setNotice("Видеосоединение завершено");
            endCallLocally();
          }
        },
      }),
    [endCallLocally, send],
  );

  useEffect(() => {
    rtcRef.current = rtc;
    return () => rtc.close();
  }, [rtc]);

  useEffect(() => {
    if (localVideoRef.current) localVideoRef.current.srcObject = localStream;
  }, [localStream]);
  useEffect(() => {
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remoteStream;
  }, [remoteStream]);

  const appendMessage = useCallback((peerId: string, message: ChatMessage) => {
    setMessages((current) => ({
      ...current,
      [peerId]: [...(current[peerId] ?? []), message],
    }));
  }, []);

  const handlePacket = useCallback(
    async (packet: ServerPacket) => {
      switch (packet.action) {
        case "session-ready":
        case "presence":
          setUsers(packet.users.filter((id) => id !== userId));
          return;
        case "message":
          appendMessage(packet.from_user_id, {
            id: newId(),
            author: packet.from_user_id,
            content: packet.content,
            own: false,
          });
          return;
        case "video-offer": {
          const ref = { callId: packet.call_id, negotiationId: packet.negotiation_id };
          const currentCall = activeCallRef.current;
          if (
            currentCall &&
            currentCall.fromUserId === packet.from_user_id &&
            currentCall.ref.callId === packet.call_id
          ) {
            rtc.prepareNegotiation(ref);
            try {
              const answer = await rtc.acceptOffer(ref, { type: "offer", sdp: packet.sdp });
              const restartedCall = { ...currentCall, ref, sdp: packet.sdp };
              activeCallRef.current = restartedCall;
              setActiveCall(restartedCall);
              send({
                action: "video-answer",
                to_user_id: packet.from_user_id,
                call_id: packet.call_id,
                negotiation_id: packet.negotiation_id,
                sdp: answer.sdp ?? "",
              });
              markNegotiationSignaled(ref, packet.from_user_id);
            } catch {
              setNotice("Не удалось применить новое SDP-поколение");
              endCallLocally();
            }
            return;
          }
          if (currentCall) {
            send({
              action: "video-busy",
              to_user_id: packet.from_user_id,
              call_id: packet.call_id,
              negotiation_id: packet.negotiation_id,
            });
            return;
          }
          if (
            incomingCallRef.current &&
            (incomingCallRef.current.fromUserId !== packet.from_user_id ||
              incomingCallRef.current.ref.callId !== packet.call_id)
          ) {
            send({
              action: "video-busy",
              to_user_id: packet.from_user_id,
              call_id: packet.call_id,
              negotiation_id: packet.negotiation_id,
            });
            return;
          }
          rtc.prepareNegotiation(ref);
          setSelectedUser(packet.from_user_id);
          setIncomingCall({
            fromUserId: packet.from_user_id,
            ref,
            sdp: packet.sdp,
          });
          return;
        }
        case "video-answer":
          try {
            await rtc.acceptAnswer(
              { callId: packet.call_id, negotiationId: packet.negotiation_id },
              { type: "answer", sdp: packet.sdp },
            );
          } catch {
            setNotice("Ответ звонка устарел или повреждён");
            endCallLocally();
          }
          return;
        case "ice-candidate":
          await rtc.addRemoteCandidate(
            { callId: packet.call_id, negotiationId: packet.negotiation_id },
            packet.candidate,
          );
          return;
        case "video-declined":
          setNotice("Собеседник отклонил звонок");
          endCallLocally();
          return;
        case "video-busy":
          setNotice("Собеседник уже разговаривает");
          endCallLocally();
          return;
        case "call-ended":
          setNotice("Собеседник завершил звонок");
          endCallLocally();
          return;
        case "error":
          setNotice(packet.message);
          return;
      }
    },
    [appendMessage, endCallLocally, markNegotiationSignaled, rtc, send, userId],
  );

  useEffect(() => {
    if (!userId) return;
    const socket = new MessengerSocket(userId, (packet) => void handlePacket(packet), setStatus);
    socketRef.current = socket;
    socket.connect();
    return () => {
      socket.close();
      socketRef.current = null;
    };
  }, [handlePacket, userId]);

  const login = (event: FormEvent) => {
    event.preventDefault();
    const normalized = draftUserId.trim();
    if (!validUserId.test(normalized)) {
      setNotice("ID: 1–32 символа, латиница, цифры, _ или -");
      return;
    }
    setNotice("");
    setMessages(loadChatHistory(normalized));
    setUserId(normalized);
  };

  const submitMessage = (event: FormEvent) => {
    event.preventDefault();
    const content = messageDraft.trim();
    if (!selectedUser || !content) return;
    if (send({ action: "message", to_user_id: selectedUser, content })) {
      appendMessage(selectedUser, {
        id: newId(),
        author: userId,
        content,
        own: true,
      });
      setMessageDraft("");
    }
  };

  const startCall = async () => {
    if (!selectedUser || activeCall || incomingCall) return;
    const ref = { callId: newId(), negotiationId: newId() };
    const call = { fromUserId: selectedUser, ref, sdp: "", direction: "outgoing" as const };
    setActiveCall(call);
    activeCallRef.current = call;
    try {
      const offer = await rtc.createOffer(ref);
      send({
        action: "video-offer",
        to_user_id: selectedUser,
        call_id: ref.callId,
        negotiation_id: ref.negotiationId,
        sdp: offer.sdp ?? "",
      });
      markNegotiationSignaled(ref, selectedUser);
    } catch {
      setNotice("Не удалось получить доступ к камере или создать звонок");
      endCallLocally();
    }
  };

  const acceptIncomingCall = async () => {
    if (!incomingCall) return;
    const call = { ...incomingCall, direction: "incoming" as const };
    setActiveCall(call);
    activeCallRef.current = call;
    setIncomingCall(null);
    try {
      const answer = await rtc.acceptOffer(incomingCall.ref, {
        type: "offer",
        sdp: incomingCall.sdp,
      });
      send({
        action: "video-answer",
        to_user_id: incomingCall.fromUserId,
        call_id: incomingCall.ref.callId,
        negotiation_id: incomingCall.ref.negotiationId,
        sdp: answer.sdp ?? "",
      });
      markNegotiationSignaled(incomingCall.ref, incomingCall.fromUserId);
    } catch {
      setNotice("Не удалось принять звонок");
      endCallLocally();
    }
  };

  const declineIncomingCall = () => {
    if (!incomingCall) return;
    send({
      action: "video-declined",
      to_user_id: incomingCall.fromUserId,
      call_id: incomingCall.ref.callId,
      negotiation_id: incomingCall.ref.negotiationId,
    });
    endCallLocally();
  };

  const hangUp = () => {
    const call = activeCallRef.current;
    if (call) {
      send({
        action: "call-ended",
        to_user_id: call.fromUserId,
        call_id: call.ref.callId,
        negotiation_id: call.ref.negotiationId,
      });
    }
    endCallLocally();
  };

  if (!userId) {
    return (
      <main className="login-shell">
        <section className="login-card">
          <div className="brand-mark">W</div>
          <p className="eyebrow">Учебный P2P-мессенджер</p>
          <h1>Войдите по своему ID</h1>
          <p className="muted">Без регистрации. Откройте вторую вкладку с другим ID для проверки.</p>
          <form onSubmit={login}>
            <label htmlFor="user-id">Ваш ID</label>
            <input
              id="user-id"
              value={draftUserId}
              onChange={(event) => setDraftUserId(event.target.value)}
              placeholder="например, alice"
              autoFocus
            />
            <button type="submit">Открыть Wassup</button>
          </form>
          {notice && <p className="notice error">{notice}</p>}
        </section>
      </main>
    );
  }

  const currentMessages = selectedUser ? messages[selectedUser] ?? [] : [];

  return (
    <main className="messenger-shell">
      <aside className="sidebar">
        <header className="sidebar-header">
          <div className="brand-mark small">W</div>
          <div>
            <strong>{userId}</strong>
            <span className={`status ${status}`}>{status}</span>
          </div>
        </header>
        <div className="sidebar-title">
          <span>Пользователи онлайн</span>
          <span className="count">{users.length}</span>
        </div>
        <div className="user-list">
          {users.length === 0 && <p className="empty">Пока никого нет</p>}
          {users.map((onlineUser) => (
            <button
              className={`user-row ${selectedUser === onlineUser ? "selected" : ""}`}
              key={onlineUser}
              onClick={() => setSelectedUser(onlineUser)}
            >
              <span className="avatar">{onlineUser.slice(0, 2).toUpperCase()}</span>
              <span>{onlineUser}</span>
              <span className="online-dot" />
            </button>
          ))}
        </div>
      </aside>

      <section className="conversation">
        {selectedUser ? (
          <>
            <header className="conversation-header">
              <div className="conversation-person">
                <span className="avatar header-avatar">
                  {selectedUser.slice(0, 2).toUpperCase()}
                </span>
                <div>
                  <strong>{selectedUser}</strong>
                  <span>в сети</span>
                </div>
              </div>
              <button className="icon-button" onClick={startCall} disabled={Boolean(activeCall)}>
                Начать видеозвонок
              </button>
            </header>

            {(activeCall || incomingCall) && (
              <section className="video-panel">
                <div className="video-grid">
                  <button
                    type="button"
                    className={`video-frame ${mainVideo === "remote" ? "main" : "thumbnail"}`}
                    onClick={() => setMainVideo("remote")}
                    aria-label="Показать камеру собеседника крупно"
                  >
                    <video ref={remoteVideoRef} autoPlay playsInline />
                    <span>Собеседник</span>
                  </button>
                  <button
                    type="button"
                    className={`video-frame local ${mainVideo === "local" ? "main" : "thumbnail"}`}
                    onClick={() => setMainVideo("local")}
                    aria-label="Показать свою камеру крупно"
                  >
                    <video ref={localVideoRef} autoPlay muted playsInline />
                    <span>Вы</span>
                  </button>
                </div>
                {incomingCall && !activeCall ? (
                  <div className="call-actions">
                    <strong>Входящий звонок от {incomingCall.fromUserId}</strong>
                    <button onClick={acceptIncomingCall}>Принять</button>
                    <button className="danger" onClick={declineIncomingCall}>Отклонить</button>
                  </div>
                ) : (
                  <button className="danger hangup" onClick={hangUp}>Завершить звонок</button>
                )}
              </section>
            )}

            <div className="messages">
              {currentMessages.length === 0 && (
                <div className="welcome">
                  <span className="avatar large">{selectedUser.slice(0, 2).toUpperCase()}</span>
                  <h2>Начните диалог с {selectedUser}</h2>
                  <p>История сохраняется в этом браузере для ID {userId}.</p>
                </div>
              )}
              {currentMessages.map((message) => (
                <div className={`message-row ${message.own ? "own" : ""}`} key={message.id}>
                  {!message.own && (
                    <span className="avatar message-avatar">
                      {selectedUser.slice(0, 2).toUpperCase()}
                    </span>
                  )}
                  <div className={`bubble ${message.own ? "own" : ""}`}>
                    {message.content}
                  </div>
                </div>
              ))}
            </div>

            <form className="composer" onSubmit={submitMessage}>
              <input
                value={messageDraft}
                onChange={(event) => setMessageDraft(event.target.value)}
                placeholder="Сообщение"
                maxLength={2000}
              />
              <button type="submit">Отправить</button>
            </form>
          </>
        ) : (
          <div className="no-chat">
            <div className="brand-mark">W</div>
            <h1>Wassup Web</h1>
            <p>Выберите пользователя слева, чтобы начать общение.</p>
            <small>Видео передаётся напрямую между браузерами.</small>
          </div>
        )}
      </section>
      {notice && (
        <button className="toast" onClick={() => setNotice("")}>
          {notice}
        </button>
      )}
    </main>
  );
}
