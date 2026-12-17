import json
import shutil
import subprocess
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server


class BrowserHandler(server.AnnotateHandler):
    def log_message(self, *args):
        pass

    def _log_saved(self, note):
        pass

    def do_GET(self):
        # Some Firefox builds re-request the startup page with no-cache.
        # Run only one workflow against this mutable fixture.
        if self.path == "/":
            if self.server.started:
                self.send_response(204)
                return self.end_headers()
            self.server.started = True
        super().do_GET()

    def do_POST(self):
        if self.path != "/result":
            return super().do_POST()
        self.server.result = self._read_json()
        self._send_json({})
        self.server.done.set()


@unittest.skipUnless(shutil.which("firefox"), "Firefox not installed")
class OverlayTests(unittest.TestCase):
    def test_workflow(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        root = Path(temp.name)
        site = root / "site"
        site.mkdir()
        profile = root / "profile"
        profile.mkdir()
        (profile / "user.js").write_text('user_pref("ui.prefersReducedMotion", 1);\n')
        (site / "index.html").write_text(
            '<!doctype html><body style="margin:0"><div id="target" style="width:180px;height:80px">'
            'Target</div><script defer src="/test.js"></script></body>'
        )
        shutil.copyfile(Path(__file__).with_name("overlay_browser.js"), site / "test.js")
        notes = root / "notes.json"
        notes.write_text(json.dumps([{
            "id": "legacy #1", "tool": "box", "note": "Original", "metadata": [1, 2],
            "rect": {"x": 220, "y": 100, "w": 54, "h": 30},
        }]))
        config = patch.multiple(server, SITE_ROOT=site, NOTES_PATH=notes, FEEDBACK_DIR=root)
        config.start()
        self.addCleanup(config.stop)
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), BrowserHandler)
        httpd.started = False
        self.addCleanup(httpd.server_close)
        httpd.done = threading.Event()
        thread = threading.Thread(target=httpd.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(httpd.shutdown)
        browser = subprocess.Popen([
            "firefox", "--headless", "--no-remote", "--profile", str(profile),
            f"http://127.0.0.1:{httpd.server_port}/",
        ], cwd=root, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            self.assertTrue(httpd.done.wait(30), "Firefox did not report a result")
            self.assertEqual(httpd.result, {"ok": True})
        finally:
            browser.terminate()
            try:
                browser.wait(timeout=5)
            except subprocess.TimeoutExpired:
                browser.kill()
                browser.wait()
