from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

UserId = Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,32}$")]
OpaqueId = Annotated[str, Field(min_length=1, max_length=64)]


class Packet(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MessagePacket(Packet):
    action: Literal["message"]
    to_user_id: UserId
    content: Annotated[str, Field(min_length=1, max_length=2000)]


class SdpPacket(Packet):
    action: Literal["video-offer", "video-answer"]
    to_user_id: UserId
    call_id: OpaqueId
    negotiation_id: OpaqueId
    sdp: Annotated[str, Field(min_length=1, max_length=100_000)]


class IceCandidatePacket(Packet):
    action: Literal["ice-candidate"]
    to_user_id: UserId
    call_id: OpaqueId
    negotiation_id: OpaqueId
    candidate: dict[str, Any] | None


class CallStatePacket(Packet):
    action: Literal["video-declined", "video-busy", "call-ended"]
    to_user_id: UserId
    call_id: OpaqueId
    negotiation_id: OpaqueId


class PongPacket(Packet):
    action: Literal["pong"]


ClientPacket = Annotated[
    MessagePacket | SdpPacket | IceCandidatePacket | CallStatePacket | PongPacket,
    Field(discriminator="action"),
]
client_packet_adapter = TypeAdapter(ClientPacket)
user_id_adapter = TypeAdapter(UserId)


def relay_payload(packet: MessagePacket | SdpPacket | IceCandidatePacket | CallStatePacket, sender_id: str) -> dict[str, Any]:
    payload = packet.model_dump(exclude={"to_user_id"})
    payload["from_user_id"] = sender_id
    return payload
