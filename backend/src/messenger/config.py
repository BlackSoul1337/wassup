from dataclasses import dataclass
from os import getenv


@dataclass(frozen=True, slots=True)
class Settings:
    send_timeout_seconds: float = 5.0
    heartbeat_interval_seconds: float = 15.0
    heartbeat_timeout_seconds: float = 35.0


def load_settings() -> Settings:
    return Settings(
        send_timeout_seconds=float(getenv("SEND_TIMEOUT_SECONDS", "5")),
        heartbeat_interval_seconds=float(getenv("HEARTBEAT_INTERVAL_SECONDS", "15")),
        heartbeat_timeout_seconds=float(getenv("HEARTBEAT_TIMEOUT_SECONDS", "35")),
    )

