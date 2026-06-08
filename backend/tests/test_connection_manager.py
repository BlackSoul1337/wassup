import asyncio
from typing import Any

import pytest

from messenger.connection_manager import ConnectionManager, DeliveryOutcome


class FakeSocket:
    def __init__(self, *, delay: float = 0, error: Exception | None = None) -> None:
        self.delay = delay
        self.error = error
        self.sent: list[dict[str, Any]] = []
        self.closed: list[tuple[int, str | None]] = []

    async def send_json(self, data: Any) -> None:
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.error:
            raise self.error
        self.sent.append(data)

    async def close(self, code: int = 1000, reason: str | None = None) -> None:
        self.closed.append((code, reason))


@pytest.mark.asyncio
async def test_duplicate_session_closes_old_and_old_disconnect_is_safe() -> None:
    manager = ConnectionManager()
    old_socket = FakeSocket()
    new_socket = FakeSocket()
    old_connection = await manager.connect("alice", old_socket)
    new_connection = await manager.connect("alice", new_socket)

    assert old_socket.closed == [(4001, "Session replaced")]
    assert await manager.disconnect("alice", old_connection) is False
    assert await manager.send("alice", {"action": "ping"}) is DeliveryOutcome.SENT
    assert new_socket.sent == [{"action": "ping"}]
    assert await manager.disconnect("alice", new_connection) is True


@pytest.mark.asyncio
async def test_send_timeout_permanently_invalidates_socket_without_retry() -> None:
    manager = ConnectionManager(send_timeout_seconds=0.01)
    socket = FakeSocket(delay=0.1)
    await manager.connect("alice", socket)

    assert await manager.send("alice", {"value": 1}) is DeliveryOutcome.TIMEOUT
    assert await manager.send("alice", {"value": 2}) is DeliveryOutcome.OFFLINE
    assert socket.sent == []
    assert socket.closed == [(1011, "Send timeout")]


@pytest.mark.asyncio
async def test_send_failure_invalidates_socket() -> None:
    manager = ConnectionManager()
    socket = FakeSocket(error=RuntimeError("broken"))
    await manager.connect("alice", socket)

    assert await manager.send("alice", {"value": 1}) is DeliveryOutcome.FAILED
    assert await manager.send("alice", {"value": 2}) is DeliveryOutcome.OFFLINE

