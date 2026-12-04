import json
from datetime import datetime, timezone
from pathlib import Path


def state():
    path = Path(__file__).resolve().parents[1] / "pilot-window.json"
    if not path.exists():
        return "absent"
    deadline = datetime.fromisoformat(json.loads(path.read_text())["until"])
    if deadline.tzinfo is None:
        raise ValueError("Trial deadline must include a timezone")
    return "active" if datetime.now(timezone.utc) < deadline else "expired"


if __name__ == "__main__":
    print("true" if state() == "active" else "false")
