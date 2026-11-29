"""The watch history keeps what the page reports, per account with accounts
and in one file without, until the viewer removes it."""
import tempfile
import unittest
from pathlib import Path

from reruns.auth import AuthStore
from reruns.history import WatchHistory


class WatchHistoryTests(unittest.TestCase):
    def check(self, history, user, other=None):
        first = history.record(user, "a", "watched")
        self.assertEqual(first["count"], 1)
        self.assertNotIn("lastCompletedAt", first)
        again = history.record(user, "a", "watched")
        self.assertEqual(again["count"], 2)
        done = history.record(user, "a", "completed")
        self.assertEqual(done["count"], 2)
        self.assertGreaterEqual(done["lastCompletedAt"], again["lastPlayedAt"])
        # Finishing a video opened near its end still counts as playing it.
        self.assertEqual(history.record(user, "b", "completed")["count"], 1)
        self.assertEqual(set(history.entries(user)), {"a", "b"})
        if other is not None:
            self.assertEqual(history.entries(other), {})
        history.forget(user, "a")
        self.assertEqual(set(history.entries(user)), {"b"})
        history.forget(user)
        self.assertEqual(history.entries(user), {})

    def test_without_accounts_one_file_holds_it(self):
        with tempfile.TemporaryDirectory() as directory:
            history = WatchHistory(None, Path(directory))
            history.record(None, "kept", "watched")
            # A server started again reads what the last one wrote.
            self.assertEqual(WatchHistory(None, Path(directory)).entries(None)["kept"]["count"], 1)
            history.forget(None)
            self.check(history, None)

    def test_with_accounts_each_has_their_own(self):
        with tempfile.TemporaryDirectory() as directory:
            auth = AuthStore(Path(directory))
            history = WatchHistory(auth, Path(directory))
            self.check(history, 1, other=2)
            self.assertFalse((Path(directory) / "watch-history.json").exists())


if __name__ == "__main__":
    unittest.main()
