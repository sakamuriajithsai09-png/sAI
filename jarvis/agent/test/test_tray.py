# Unit tests for the JARVIS tray background voice helpers (Python 3, Windows).
# Run: py -3 jarvis/agent/test/test_tray.py
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import tray  # noqa: E402


class TrayVoiceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)
        self.saved = {name: getattr(tray, name) for name in (
            "DATA_DIR", "CONFIG_FILE", "LOG_FILE", "VOICE_PAUSE_FILE", "VOICE_READY_FILE", "VOICE_SPEAK_FILE", "VOICE_STOP_FILE",
            "wake_word_lists", "wake_armed_until", "wake_sound_enabled",
            "bg_on", "bg_busy", "bg_phase", "bg_pause_deadline", "bg_speaking")}
        self.saved_queue = list(tray.bg_queue)
        self.saved_env = {k: os.environ.get(k) for k in ("JARVIS_WAKE_WORD", "JARVIS_VOICE_LANGUAGE", "JARVIS_VOICE_PREWARM")}
        for k in self.saved_env:
            os.environ.pop(k, None)
        tray.DATA_DIR = self.dir
        tray.CONFIG_FILE = self.dir / "tray.config.json"
        tray.LOG_FILE = self.dir / "tray.log"
        tray.VOICE_PAUSE_FILE = self.dir / "voice.pause"
        tray.VOICE_READY_FILE = self.dir / "voice.ready"
        tray.VOICE_SPEAK_FILE = self.dir / "voice.speak"
        tray.VOICE_STOP_FILE = self.dir / "voice.stop"
        tray.wake_sound_enabled = False
        tray.wake_armed_until = 0.0
        tray.wake_word_lists = [["jarvis"], ["jervis"]]
        tray.bg_queue.clear()

    def tearDown(self):
        tray.bg_queue[:] = self.saved_queue
        tray.bg_wake.clear()
        for k, v in self.saved.items():
            setattr(tray, k, v)
        for k, v in self.saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def write_config(self, data):
        tray.CONFIG_FILE.write_text(json.dumps(data), encoding="utf-8")

    def test_wake_words_from_config(self):
        self.write_config({"hotkey": "ctrl+alt+j"})
        self.assertEqual(tray.load_wake_words(), [["jarvis"], ["jervis"]])
        self.write_config({"wakeWords": ["jarvis", "hey jarvis"]})
        self.assertEqual(tray.load_wake_words(), [["jarvis"], ["hey", "jarvis"]])
        self.write_config({"wakeWord": "jarvis"})
        self.assertEqual(tray.load_wake_words(), [["jarvis"]])
        self.write_config({"wakeWords": ""})
        self.assertEqual(tray.load_wake_words(), [])
        self.write_config({"wakeWords": "jarvis, jervis"})
        self.assertEqual(tray.load_wake_words(), [["jarvis"], ["jervis"]])

    def test_wake_filter_accepts_and_rejects(self):
        self.assertEqual(tray.split_wake_phrase("Jarvis what time is it"), (True, "what time is it", True))
        self.assertEqual(tray.split_wake_phrase("hey jarvis check system status"), (True, "check system status", True))
        self.assertEqual(tray.split_wake_phrase("Jervis, open chrome"), (True, "open chrome", True))
        self.assertEqual(tray.split_wake_phrase("Jervis's open chrome"), (True, "open chrome", True))
        self.assertEqual(tray.split_wake_phrase("what time is it"), (False, "", False))
        self.assertEqual(tray.split_wake_phrase("Jackson open chrome"), (False, "", False))
        self.assertEqual(tray.split_wake_phrase("Travis what time is it"), (False, "", False))

    def test_wake_only_arms_follow_up(self):
        self.assertEqual(tray.split_wake_phrase("Jarvis"), (True, "", True))
        self.assertTrue(tray.wake_armed_until > time.time())
        self.assertEqual(tray.split_wake_phrase("open chrome"), (True, "open chrome", False))
        self.assertEqual(tray.split_wake_phrase("open chrome"), (False, "", False))

    def test_wake_follow_up_expires(self):
        tray.split_wake_phrase("Jarvis")
        tray.wake_armed_until = time.time() - 1
        self.assertEqual(tray.split_wake_phrase("open chrome"), (False, "", False))

    def test_wake_off_when_list_empty(self):
        tray.wake_word_lists = []
        self.assertEqual(tray.split_wake_phrase("what time is it"), (True, "what time is it", False))

    def test_voice_language_and_prewarm_config(self):
        self.write_config({})
        self.assertEqual(tray.load_voice_language(), "")
        self.assertTrue(tray.load_prewarm())
        self.write_config({"voiceLanguage": "hi-IN", "prewarm": False})
        self.assertEqual(tray.load_voice_language(), "hi-IN")
        self.assertFalse(tray.load_prewarm())
        os.environ["JARVIS_VOICE_LANGUAGE"] = "te-IN"
        os.environ["JARVIS_VOICE_PREWARM"] = "1"
        self.assertEqual(tray.load_voice_language(), "te-IN")
        self.assertTrue(tray.load_prewarm())

    def test_clear_voice_ipc_removes_all_voice_files(self):
        for name in ("voice.pause", "voice.ready", "voice.speak", "voice.stop", "voice.heard.1-abc.txt", "voice.heard.2-def.tmp", "voice.heard"):
            (self.dir / name).write_text("x", encoding="utf-8")
        (self.dir / "keep.txt").write_text("x", encoding="utf-8")
        tray.clear_voice_ipc()
        left = sorted(p.name for p in self.dir.iterdir())
        self.assertEqual(left, ["keep.txt"])

    def test_read_heard_phrases_reads_and_deletes(self):
        (self.dir / "voice.heard.100-aaaa.txt").write_text("first phrase", encoding="utf-8")
        (self.dir / "voice.heard.200-bbbb.txt").write_text("second phrase", encoding="utf-8")
        (self.dir / "voice.heard.300-cccc.tmp").write_text("half written", encoding="utf-8")
        self.assertEqual(tray.read_heard_phrases(), ["first phrase", "second phrase"])
        self.assertFalse((self.dir / "voice.heard.100-aaaa.txt").exists())
        self.assertFalse((self.dir / "voice.heard.200-bbbb.txt").exists())
        self.assertTrue((self.dir / "voice.heard.300-cccc.tmp").exists(), "a half-written temp file is left alone")
        self.assertEqual(tray.read_heard_phrases(), [])

    def test_commands_queue_while_busy(self):
        tray.bg_on = True
        tray.bg_busy = True
        tray.bg_speaking = False
        for i in range(tray.MAX_BG_QUEUE + 2):
            tray.bg_handle_phrase(f"jarvis task {i}")
        self.assertEqual(len(tray.bg_queue), tray.MAX_BG_QUEUE)
        self.assertEqual(tray.bg_queue[0], "task 0")
        self.assertEqual(tray.bg_queue[-1], f"task {tray.MAX_BG_QUEUE - 1}")
        tray.bg_handle_phrase("room chatter")
        self.assertEqual(len(tray.bg_queue), tray.MAX_BG_QUEUE, "a phrase without the wake word is ignored")

    def test_new_instruction_interrupts_speech(self):
        tray.bg_on = True
        tray.bg_speaking = True
        tray.VOICE_PAUSE_FILE.write_text("1", encoding="utf-8")
        tray.bg_handle_phrase("jarvis check system status")
        self.assertFalse(tray.bg_speaking)
        self.assertFalse(tray.VOICE_PAUSE_FILE.exists(), "the microphone pause is cleared at once")
        self.assertTrue(tray.VOICE_STOP_FILE.exists(), "the speaker is told to stop")
        self.assertEqual(tray.bg_queue, ["check system status"])

    def test_wake_word_alone_does_not_queue(self):
        tray.bg_on = True
        tray.bg_handle_phrase("Jarvis")
        self.assertEqual(tray.bg_queue, [])
        self.assertTrue(tray.wake_armed_until > time.time())


if __name__ == "__main__":
    unittest.main(verbosity=2)
