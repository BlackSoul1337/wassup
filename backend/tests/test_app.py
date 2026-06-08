from typing import Any

from litestar.testing import TestClient

from messenger.app import app


def receive_action(socket: Any, action: str) -> dict[str, Any]:
    for _ in range(10):
        packet = socket.receive_json(timeout=1)
        if packet.get("action") == action:
            return packet
    raise AssertionError(f"Did not receive action {action}")


def receive_presence(socket: Any, users: list[str]) -> dict[str, Any]:
    for _ in range(10):
        packet = socket.receive_json(timeout=1)
        if packet.get("action") == "presence" and packet.get("users") == users:
            return packet
    raise AssertionError(f"Did not receive presence {users}")


def test_health_endpoint() -> None:
    with TestClient(app=app) as client:
        response = client.get("/health")
        assert response.status_code == 200
        assert response.json() == {"status": "ok"}


def test_two_users_exchange_message_and_signaling() -> None:
    with TestClient(app=app) as client:
        with client.websocket_connect("/ws/alice") as alice:
            assert receive_action(alice, "session-ready")["user_id"] == "alice"
            with client.websocket_connect("/ws/bob") as bob:
                assert receive_action(bob, "session-ready")["user_id"] == "bob"
                receive_presence(alice, ["alice", "bob"])

                alice.send_json(
                    {"action": "message", "to_user_id": "bob", "content": "Hello"}
                )
                assert receive_action(bob, "message") == {
                    "action": "message",
                    "from_user_id": "alice",
                    "content": "Hello",
                }

                alice.send_json(
                    {
                        "action": "video-offer",
                        "to_user_id": "bob",
                        "call_id": "call-1",
                        "negotiation_id": "neg-1",
                        "sdp": "v=0",
                    }
                )
                offer = receive_action(bob, "video-offer")
                assert offer["from_user_id"] == "alice"
                assert offer["call_id"] == "call-1"
                assert offer["negotiation_id"] == "neg-1"

                alice.send_json(
                    {
                        "action": "video-offer",
                        "to_user_id": "bob",
                        "call_id": "call-1",
                        "sdp": "v=0",
                    }
                )
                error = receive_action(alice, "error")
                assert error["code"] == "invalid_packet"

                alice.send_text("{")
                invalid_json = receive_action(alice, "error")
                assert invalid_json == {
                    "action": "error",
                    "code": "invalid_packet",
                    "message": "Invalid JSON",
                }
