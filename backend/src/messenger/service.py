import asyncio
from collections.abc import Awaitable, Callable
from typing import Any

from messenger.config import Settings
from messenger.connection_manager import ConnectionManager, DeliveryOutcome


class SignalingService:
    def __init__(self, manager: ConnectionManager, settings: Settings) -> None:
        self.manager = manager
        self.settings = settings

    async def send_or_report(
        self,
        sender_id: str,
        recipient_id: str,
        payload: dict[str, Any],
    ) -> None:
        outcome = await self.manager.send(recipient_id, payload)
        if outcome is DeliveryOutcome.SENT:
            return

        code = "user_offline" if outcome is DeliveryOutcome.OFFLINE else "delivery_failed"
        message = "User offline" if outcome is DeliveryOutcome.OFFLINE else "Message delivery failed"
        await self.manager.send(
            sender_id,
            {"action": "error", "code": code, "message": message},
        )
        if outcome is not DeliveryOutcome.OFFLINE:
            await self.broadcast_presence()

    async def broadcast_presence(self) -> None:
        users = await self.manager.online_user_ids()
        payload = {"action": "presence", "users": users}
        changed = False
        for user_id in users:
            outcome = await self.manager.send(user_id, payload)
            changed = changed or outcome not in (DeliveryOutcome.SENT, DeliveryOutcome.OFFLINE)

        if changed:
            final_users = await self.manager.online_user_ids()
            final_payload = {"action": "presence", "users": final_users}
            for user_id in final_users:
                await self.manager.send(user_id, final_payload)

    async def heartbeat_loop(self, stop: asyncio.Event) -> None:
        while not stop.is_set():
            try:
                await asyncio.wait_for(
                    stop.wait(),
                    timeout=self.settings.heartbeat_interval_seconds,
                )
                return
            except TimeoutError:
                pass

            presence_changed = False
            for user_id, connection in await self.manager.stale_connections(
                self.settings.heartbeat_timeout_seconds
            ):
                presence_changed = (
                    await self.manager.invalidate(
                        user_id,
                        connection,
                        code=4000,
                        reason="Heartbeat timeout",
                    )
                    or presence_changed
                )

            for user_id in await self.manager.online_user_ids():
                outcome = await self.manager.send(user_id, {"action": "ping"})
                presence_changed = presence_changed or outcome not in (
                    DeliveryOutcome.SENT,
                    DeliveryOutcome.OFFLINE,
                )

            if presence_changed:
                await self.broadcast_presence()

