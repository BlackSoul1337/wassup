import asyncio
from contextlib import asynccontextmanager
from typing import Any

from litestar import Litestar, WebSocket, get, websocket
from litestar.exceptions import SerializationException, WebSocketDisconnect
from litestar.params import FromPath
from pydantic import ValidationError

from messenger.config import load_settings
from messenger.connection_manager import ConnectionManager
from messenger.protocol import PongPacket, client_packet_adapter, relay_payload, user_id_adapter
from messenger.service import SignalingService

settings = load_settings()
manager = ConnectionManager(send_timeout_seconds=settings.send_timeout_seconds)
service = SignalingService(manager, settings)


@get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@websocket("/ws/{user_id:str}")
async def websocket_handler(socket: WebSocket[Any, Any, Any], user_id: FromPath[str]) -> None:
    await socket.accept()
    try:
        user_id_adapter.validate_python(user_id)
    except ValidationError:
        await socket.close(code=1008, reason="Invalid user ID")
        return
    connection = await manager.connect(user_id, socket)
    await manager.send(
        user_id,
        {
            "action": "session-ready",
            "user_id": user_id,
            "users": await manager.online_user_ids(),
        },
    )
    await service.broadcast_presence()

    try:
        while True:
            try:
                raw_packet = await socket.receive_json()
            except SerializationException:
                await manager.send(
                    user_id,
                    {
                        "action": "error",
                        "code": "invalid_packet",
                        "message": "Invalid JSON",
                    },
                )
                continue
            try:
                packet = client_packet_adapter.validate_python(raw_packet)
            except ValidationError as exc:
                await manager.send(
                    user_id,
                    {
                        "action": "error",
                        "code": "invalid_packet",
                        "message": "Invalid message format",
                        "details": exc.errors(include_url=False),
                    },
                )
                continue

            if isinstance(packet, PongPacket):
                await manager.mark_pong(user_id, connection)
                continue

            await service.send_or_report(
                user_id,
                packet.to_user_id,
                relay_payload(packet, user_id),
            )
    except WebSocketDisconnect:
        pass
    finally:
        if await manager.disconnect(user_id, connection):
            await service.broadcast_presence()


@asynccontextmanager
async def lifespan(_: Litestar):
    stop = asyncio.Event()
    heartbeat = asyncio.create_task(service.heartbeat_loop(stop))
    try:
        yield
    finally:
        stop.set()
        await heartbeat


app = Litestar(
    route_handlers=[health, websocket_handler],
    lifespan=[lifespan],
)
