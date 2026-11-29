"""What each account has watched: when it last played a video, when it last
finished one, and how many times it has watched it. The page decides what
counts as a watch (half a minute or a tenth of the video, once per opening)
and what counts as finishing it (reaching the last ten seconds); this only
keeps the record.

Unlike a resume position, which is a preference that goes once a video is
finished, an entry stays until the viewer removes it. With accounts it lives
in their own rows of accounts.sqlite3; without them (--no-auth) there is one
viewer, whose history is a JSON file in the config folder.
"""

import json
import threading
import time
from pathlib import Path

HISTORY_FILE = "watch-history.json"


def _updated(entry: dict | None, event: str, now_ms: int) -> dict:
    entry = dict(entry or {})
    if event == "watched":
        entry["count"] = int(entry.get("count") or 0) + 1
        entry["lastPlayedAt"] = now_ms
    else:
        # Finishing a video plays it too, even one whose watch was never
        # counted because it was opened near the end.
        entry["lastCompletedAt"] = now_ms
        entry["lastPlayedAt"] = max(int(entry.get("lastPlayedAt") or 0), now_ms)
        entry["count"] = max(int(entry.get("count") or 0), 1)
    return entry


class WatchHistory:
    """One interface over both stores. `user_id` is ignored without accounts."""

    def __init__(self, auth=None, config_dir: Path | None = None) -> None:
        self.auth = auth
        self.path = None if auth else Path(config_dir) / HISTORY_FILE
        self._lock = threading.Lock()
        self._cache: dict | None = None

    def _read_file(self) -> dict:
        if self._cache is None:
            try:
                loaded = json.loads(self.path.read_text(encoding="utf-8"))
                self._cache = loaded.get("entries", {}) if isinstance(loaded, dict) else {}
            except (OSError, ValueError):
                self._cache = {}
        return self._cache

    def _write_file(self, entries: dict) -> None:
        self._cache = entries
        self.path.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.path.with_suffix(".tmp")
        temporary.write_text(json.dumps({"version": 1, "entries": entries}) + "\n", encoding="utf-8")
        temporary.replace(self.path)

    def entries(self, user_id: int | None) -> dict:
        if self.auth:
            return self.auth.personal(user_id, "watch")
        with self._lock:
            return dict(self._read_file())

    def record(self, user_id: int | None, key: str, event: str) -> dict:
        """Counts a watch ('watched') or a finish ('completed') and returns the
        entry as it now stands."""
        now_ms = int(time.time() * 1000)
        with self._lock:
            if self.auth:
                entry = _updated(self.auth.personal(user_id, "watch").get(key), event, now_ms)
                self.auth.set_personal(user_id, "watch", key, entry)
            else:
                entries = dict(self._read_file())
                entry = entries[key] = _updated(entries.get(key), event, now_ms)
                self._write_file(entries)
        return entry

    def forget(self, user_id: int | None, key: str | None = None) -> None:
        """Removes one video's entry, or with no key the whole history."""
        with self._lock:
            if self.auth:
                if key is None:
                    self.auth.clear_personal(user_id, "watch")
                else:
                    self.auth.set_personal(user_id, "watch", key, None)
            else:
                entries = {} if key is None else {
                    name: entry for name, entry in self._read_file().items() if name != key}
                self._write_file(entries)
