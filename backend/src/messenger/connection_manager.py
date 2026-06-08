import asyncio
from dataclasses import dataclass, field
from enum import StrEnum
from time import monotonic
from typing import Any, Protocol


class SocketLike(Protocol):
    async def send_json(self, data: Any) -> None: ...

    async def close(self, code: int = 1000, reason: str | None = None) -> None: ...


@dataclass(slots=True)
class Connection:
    socket: SocketLike
    send_lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    last_pong: float = field(default_factory=monotonic)


class DeliveryOutcome(StrEnum):
    SENT = "sent"
    OFFLINE = "offline"
    TIMEOUT = "timeout"
    FAILED = "failed"


class ConnectionManager:
    def __init__(self, send_timeout_seconds: float = 5.0) -> None:
        self._connections: dict[str, Connection] = {}
        self._registry_lock = asyncio.Lock()
        self._send_timeout_seconds = send_timeout_seconds

    async def connect(self, user_id: str, socket: SocketLike) -> Connection:
        connection = Connection(socket=socket)
        async with self._registry_lock:
            previous = self._connections.get(user_id)
            self._connections[user_id] = connection

        if previous is not None:
            await self._close_quietly(previous.socket, code=4001, reason="Session replaced")
        return connection

    async def disconnect(self, user_id: str, connection: Connection) -> bool:
        async with self._registry_lock:
            if self._connections.get(user_id) is not connection:
                return False
            del self._connections[user_id]
            return True

    async def mark_pong(self, user_id: str, connection: Connection) -> None:
        async with self._registry_lock:
            if self._connections.get(user_id) is connection:
                connection.last_pong = monotonic()

    async def online_user_ids(self) -> list[str]:
        async with self._registry_lock:
            return sorted(self._connections)

    async def stale_connections(self, timeout_seconds: float) -> list[tuple[str, Connection]]:
        stale_before = monotonic() - timeout_seconds
        async with self._registry_lock:
            return [
                (user_id, connection)
                for user_id, connection in self._connections.items()
                if connection.last_pong < stale_before
            ]

    async def invalidate(
        self,
        user_id: str,
        connection: Connection,
        *,
        code: int = 1011,
        reason: str = "Connection unavailable",
    ) -> bool:
        removed = await self.disconnect(user_id, connection)
        if removed:
            await self._close_quietly(connection.socket, code=code, reason=reason)
        return removed

    async def send(self, user_id: str, payload: dict[str, Any]) -> DeliveryOutcome:
        async with self._registry_lock:
            connection = self._connections.get(user_id)
        if connection is None:
            return DeliveryOutcome.OFFLINE

        async with connection.send_lock:
            async with self._registry_lock:
                if self._connections.get(user_id) is not connection:
                    return DeliveryOutcome.OFFLINE
            try:
                await asyncio.wait_for(
                    connection.socket.send_json(payload),
                    timeout=self._send_timeout_seconds,
                )
            except TimeoutError:
                await self.invalidate(user_id, connection, reason="Send timeout")
                return DeliveryOutcome.TIMEOUT
            except Exception:
                await self.invalidate(user_id, connection, reason="Send failed")
                return DeliveryOutcome.FAILED
        return DeliveryOutcome.SENT

    @staticmethod
    async def _close_quietly(socket: SocketLike, *, code: int, reason: str) -> None:
        try:
            await socket.close(code=code, reason=reason)
        except Exception:
            pass

