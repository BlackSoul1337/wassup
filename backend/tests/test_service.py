from time import monotonic

import pytest

from messenger.config import Settings
from messenger.connection_manager import ConnectionManager
from messenger.service import SignalingService
from tests.test_connection_manager import FakeSocket


@pytest.mark.asyncio
async def test_stale_connection_is_invalidated() -> None:
    manager = ConnectionManager()
    settings = Settings(
        send_timeout_seconds=5,
        heartbeat_interval_seconds=15,
        heartbeat_timeout_seconds=35,
    )
    service = SignalingService(manager, settings)
    socket = FakeSocket()
    connection = await manager.connect("alice", socket)
    connection.last_pong = monotonic() - 36

    stale = await manager.stale_connections(settings.heartbeat_timeout_seconds)
    assert stale == [("alice", connection)]
    assert await manager.invalidate("alice", connection, code=4000, reason="Heartbeat timeout")
    assert await manager.online_user_ids() == []

