import pytest
from pydantic import ValidationError

from messenger.protocol import SdpPacket, client_packet_adapter, relay_payload


def test_offer_is_validated_and_relayed_without_recipient() -> None:
    packet = client_packet_adapter.validate_python(
        {
            "action": "video-offer",
            "to_user_id": "bob",
            "call_id": "call-1",
            "negotiation_id": "neg-1",
            "sdp": "v=0",
        }
    )

    assert isinstance(packet, SdpPacket)
    assert relay_payload(packet, "alice") == {
        "action": "video-offer",
        "call_id": "call-1",
        "negotiation_id": "neg-1",
        "sdp": "v=0",
        "from_user_id": "alice",
    }


def test_call_packet_requires_negotiation_id() -> None:
    with pytest.raises(ValidationError):
        client_packet_adapter.validate_python(
            {
                "action": "video-offer",
                "to_user_id": "bob",
                "call_id": "call-1",
                "sdp": "v=0",
            }
        )

