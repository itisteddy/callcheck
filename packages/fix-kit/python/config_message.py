"""ConversationRelay config-message helpers for Python agents."""

from __future__ import annotations

from typing import Any


def build_config_message(settings: dict[str, Any]) -> dict[str, Any]:
    session = {key: value for key, value in settings.items() if value is not None}
    return {"type": "config", "session": session}


def build_patient_switch_message() -> dict[str, Any]:
    return build_config_message(
        {
            "turnDetection": True,
            "turnMinSilence": 1200,
            "eotThreshold": 0.85,
            "speechTimeout": 5000,
            "interruptible": "any",
            "interruptSensitivity": "low",
            "ignoreBackchannel": True,
            "partialPrompts": True,
            "includeInPrompt": "turn-state",
        }
    )
