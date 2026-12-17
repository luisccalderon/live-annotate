import json
import os
import struct
import tempfile
import threading
import unittest
import zlib
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

import server


NOTES = "/_annotate/notes"
DEFAULTS = {"status": "pending", "priority": "medium"}
CAPTURE = "application/vnd.live-annotate.capture"


def png(width=1, height=1, row=bytes(5)):
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(row)) + chunk(b"IEND", b""))


class QuietHandler(server.AnnotateHandler):
    def log_message(self, *args):
        pass

    def _log_saved(self, note):
        pass


class ServerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.path = self.root / ".feedback" / "pending.json"
        self.path.parent.mkdir()
        config = patch.multiple(
            server, SITE_ROOT=self.root, NOTES_PATH=self.path, FEEDBACK_DIR=self.path.parent
        )
        config.start()
        self.addCleanup(config.stop)

        httpd = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
        self.address = httpd.server_address
        self.addCleanup(httpd.server_close)
        thread = threading.Thread(target=httpd.serve_forever, args=(0.01,))
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(httpd.shutdown)

    def request(self, method, path, body=None, mime="application/json", headers=None):
        conn = HTTPConnection(*self.address, timeout=5)
        try:
            if body is not None and not isinstance(body, bytes):
                body = json.dumps(body).encode()
            conn.request(method, path, body, {"Content-Type": mime})
            response = conn.getresponse()
            if headers is not None:
                headers.update(response.headers)
            return response.status, response.read()
        finally:
            conn.close()

    def api(self, method, path=NOTES, body=None, expected=200):
        status, data = self.request(method, path, body)
        self.assertEqual(status, expected, data[:200])
        payload = json.loads(data)
        if status >= 400:
            self.assertIn("error", payload)
        return payload

    def seed(self, data):
        self.path.write_text(json.dumps(data), encoding="utf-8")

    def stored(self):
        return json.loads(self.path.read_text(encoding="utf-8"))

    def capture(self, metadata, image=png(), path=NOTES, method="POST", expected=200):
        body = json.dumps(metadata).encode() + b"\n" + image
        status, data = self.request(method, path, body, CAPTURE)
        self.assertEqual(status, expected, data[:200])
        return json.loads(data)

    def test_capture_create_view_replace_and_remove(self):
        first = self.capture({"note": "One"})
        self.assertRegex(first["image"], r"^\.annotate-images/[a-f0-9]{32}\.png$")
        self.assertEqual(self.stored(), [first])
        old = self.path.parent / first["image"]
        path = NOTES + "/" + first["id"]
        headers = {}
        self.assertEqual(self.request("GET", path + "/image", headers=headers), (200, png()))
        self.assertEqual(headers["Cache-Control"], "no-store")
        self.assertEqual(headers["Content-Type"], "image/png")
        for url in ("/.feedback/" + first["image"], path[:-1] + "/image"):
            for method in ("GET", "HEAD"):
                self.assertEqual(self.request(method, url)[0], 404)
        updated = self.api("PATCH", path, {"original": first, "changes": {"note": "Two"}})
        self.assertEqual(updated["image"], first["image"])
        replacement = {"original": updated, "changes": {"priority": "high"}}
        new = self.capture(replacement, png(2, 1, bytes(9)), path, "PATCH")
        self.assertFalse(old.exists())
        self.assertNotEqual(new["image"], first["image"])
        self.capture(replacement, path=path, method="PATCH", expected=409)
        self.api("DELETE", path, {"original": {**new, "image": first["image"]}}, 409)
        self.assertEqual(list(old.parent.iterdir()), [self.path.parent / new["image"]])
        self.api("DELETE", path, {"original": new})
        self.assertEqual(list(old.parent.iterdir()), [])

    def test_reject_corrupt_and_oversized_captures(self):
        for image in (b"", b"unrelated", png()[:-1], png() + b"x", png(0), png(4097),
                      png(4000, 3000), png(row=b"\x05abcd"), png(row=b"x"),
                      png(row=bytes(2**20)), png()[:30] + b"!" + png()[31:],
                      bytes(5 * 1024 * 1024 + 1)):
            with self.subTest(size=len(image)):
                self.capture({"note": "Bad"}, image, expected=400)
        self.capture({"note": "a" * 1_000_000}, expected=400)
        for raw in (b"", b"\n" + png(), b'{"note":"One"}', b'{"note":"A","note":"B"}\n' + png()):
            self.assertEqual(self.request("POST", NOTES, raw, CAPTURE)[0], 400)
        self.assertFalse(self.path.exists())

    def test_image_does_not_reduce_json_limit(self):
        metadata = json.dumps({"note": "One"}).encode().ljust(1_000_000)
        status, data = self.request("POST", NOTES, metadata + b"\n" + png(), CAPTURE)
        self.assertEqual(status, 200)
        self.assertEqual(self.api("GET")["notes"], [json.loads(data)])

    def test_static_aliases_cannot_bypass_default_directory(self):
        note = self.capture({"note": "One"})
        image = self.path.parent / note["image"]
        os.link(image, self.root / "hard-link")
        os.link(self.path, self.root / "notes-link")
        (self.root / "linked").symlink_to(image)
        (self.root / "index.html").symlink_to(image)
        for method in ("GET", "HEAD"):
            for url in ("/", "/linked", "/hard-link", "/notes-link"):
                self.assertEqual(self.request(method, url)[0], 404)

    def test_hard_linked_capture_stays_private_after_cleanup(self):
        public = self.root / "public"
        public.write_bytes(b"public")
        os.link(public, self.root / "copy")
        for operation in ("delete", "replace", "clear"):
            note = self.capture({"note": operation})
            image = self.path.parent / note["image"]
            alias = self.root / operation
            os.link(image, alias)
            path = NOTES + "/" + note["id"]
            for method in ("GET", "HEAD"):
                self.assertEqual(self.request(method, "/" + operation)[0], 404)
                self.assertEqual(self.request(method, path + "/image")[0], 404)

            headers = {}
            if operation == "delete":
                status, _ = self.request("DELETE", path, {"original": note}, headers=headers)
            elif operation == "replace":
                metadata = {"original": note, "changes": {"priority": "high"}}
                body = json.dumps(metadata).encode() + b"\n" + png()
                status, _ = self.request("PATCH", path, body, CAPTURE, headers)
            else:
                status, _ = self.request("POST", NOTES + "/clear", headers=headers)
            self.assertEqual(status, 200)
            self.assertNotIn(note["image"], [row["image"] for row in self.stored()])
            self.assertTrue(image.samefile(alias))
            with self.subTest(operation=operation, check="cleanup warning"):
                self.assertEqual(headers.get("X-Annotate-Cleanup"), "failed")
            for method in ("GET", "HEAD"):
                with self.subTest(operation=operation, method=method):
                    self.assertEqual(self.request(method, "/" + operation)[0], 404)
                self.assertEqual(self.request(method, "/copy")[0], 200)

    def test_static_hard_link_check_ignores_symlinks_and_unmanaged_names(self):
        public = self.root / "public"
        public.write_bytes(b"public")
        with patch.object(server.os, "scandir", side_effect=AssertionError("unexpected scan")):
            self.assertEqual(self.request("GET", "/public"), (200, b"public"))
        directory = self.path.parent / server.IMAGE_DIR
        directory.mkdir()
        os.link(public, directory / "unmanaged.png")
        (directory / ("a" * 32 + ".png")).symlink_to(public)
        self.assertEqual(self.request("GET", "/public"), (200, b"public"))
        directory.rename(self.root / "other")
        os.link(public, self.root / "other" / ("b" * 32 + ".png"))
        directory.symlink_to(self.root / "other")
        self.assertEqual(self.request("GET", "/public"), (200, b"public"))

    def test_reject_client_image_fields_and_wrong_routes(self):
        first = self.api("POST", body={"note": "One"})
        path = NOTES + "/" + first["id"]
        bad = {"note": "Two", "image": ".annotate-images/" + "a" * 32 + ".png"}
        self.api("POST", body=bad, expected=400)
        self.api("POST", body={"notes": [bad]}, expected=400)
        self.api("PATCH", path, {"original": first, "changes": bad}, 400)
        self.capture(bad, expected=400)
        self.capture({"notes": [{"note": "One"}]}, expected=400)
        self.capture({"original": first}, path=path, method="DELETE", expected=400)
        self.capture({}, path=NOTES + "/clear", expected=400)
        self.assertEqual(self.stored(), [first])

    def test_cleanup_only_unreferenced_owned_images(self):
        first = self.capture({"note": "One"})
        image = self.path.parent / first["image"]
        unrelated = image.with_name("e" * 32 + ".png")
        unrelated.write_bytes(png())
        self.seed([first, {**first, "id": "two"}, {"image": "../index.html"}, {"image": []}])
        self.api("DELETE", NOTES + "/" + first["id"], {"original": first})
        self.assertTrue(image.exists())
        self.api("POST", NOTES + "/clear")
        self.assertFalse(image.exists())
        self.assertEqual(unrelated.read_bytes(), png())

    def test_capture_write_rollback_and_cleanup_warning(self):
        first = self.capture({"note": "One"})
        image = self.path.parent / first["image"]
        path = NOTES + "/" + first["id"]
        for failure in ("fsync", "replace"):
            with patch.object(server.os, failure, side_effect=OSError):
                self.capture({"original": first, "changes": {"note": "Two"}},
                             path=path, method="PATCH", expected=500)
            self.assertEqual(self.stored(), [first])
            self.assertEqual(list(image.parent.iterdir()), [image])
            self.assertEqual(image.read_bytes(), png())
        headers = {}
        with patch.object(Path, "unlink", side_effect=PermissionError):
            status, data = self.request("DELETE", path, {"original": first}, headers=headers)
        self.assertEqual((status, json.loads(data)), (200, {"deleted": True}))
        self.assertEqual(headers.get("X-Annotate-Cleanup"), "failed")
        self.assertTrue(image.exists())
        self.assertEqual(self.stored(), [])

    def test_unsafe_or_ambiguous_links_cannot_be_viewed_or_deleted(self):
        victim = self.root / "private.png"
        victim.write_bytes(png())
        directory = self.path.parent / ".annotate-images"
        directory.mkdir()
        link = directory / ("f" * 32 + ".png")
        link.symlink_to(victim)
        row = {"id": "a", "note": "One", "image": str(link.relative_to(self.path.parent))}
        for ref in (row["image"], str(victim), "../private.png", [], None):
            self.seed([{**row, "image": ref}])
            self.assertEqual(self.request("GET", NOTES + "/a/image")[0], 404)
            self.api("POST", NOTES + "/clear")
            self.assertTrue(link.is_symlink())
            self.assertEqual(victim.read_bytes(), png())
        link.unlink()
        link.write_bytes(png())
        self.seed([row, row])
        self.assertNotEqual(self.request("GET", NOTES + "/a/image")[0], 200)
        directory.rename(self.root / "external")
        directory.symlink_to(self.root / "external")
        self.seed([row])
        self.assertEqual(self.request("GET", NOTES + "/a/image")[0], 404)
        self.capture({"note": "Two"}, expected=500)
        self.api("POST", NOTES + "/clear")
        self.assertEqual(link.read_bytes(), png())

    def test_nested_custom_notes_directory_is_private(self):
        private = self.root / "private-reviews"
        (private / "old").mkdir(parents=True)
        archive = private / "archive.json"
        archive.write_bytes(b"private")
        (private / "old" / "copy.json").write_bytes(b"private")
        public = self.root / "public.txt"
        public.write_bytes(b"public")
        (private / "index.html").symlink_to(public)
        (self.root / "alias").symlink_to(private)
        (self.root / "index.html").symlink_to(archive)
        with patch.multiple(server, NOTES_PATH=private / "notes.json", FEEDBACK_DIR=private):
            self.api("POST", body={"note": "One"})
            for method in ("GET", "HEAD"):
                for url in ("/private-reviews/", "/private-reviews/archive.json",
                            "/private-reviews/old/copy.json", "/alias/", "/alias/archive.json", "/"):
                    with self.subTest(method=method, url=url):
                        self.assertEqual(self.request(method, url)[0], 404)
                self.assertEqual(self.request(method, "/public.txt")[0], 200)

    def test_custom_storage_aliases_and_directory_index_are_private(self):
        site = self.root / "site"
        site.mkdir()
        (site / "public.txt").write_bytes(b"public")
        for parent in (site, self.root):
            with patch.multiple(server, SITE_ROOT=site, NOTES_PATH=parent / "notes.json",
                                FEEDBACK_DIR=parent):
                first = self.capture({"note": "One"})
                image = parent / first["image"]
                tmp = parent / ".pending.123.456.tmp"
                tmp.write_bytes(b"private")
                for alias, target in (("index.html", image), ("alias", image.parent),
                                      ("temp", tmp), ("notes", server.NOTES_PATH)):
                    (site / alias).symlink_to(target)
                for method in ("GET", "HEAD"):
                    for url in ("/", "/alias/" + image.name, "/temp", "/notes",
                                "/" + first["image"], "/" + tmp.name):
                        self.assertEqual(self.request(method, url)[0], 404, url)
                self.assertEqual(self.request("GET", "/public.txt"), (200, b"public"))
                for alias in ("index.html", "alias", "temp", "notes"):
                    (site / alias).unlink()
                tmp.unlink()

    def test_single_bulk_reload_and_clear(self):
        empty = self.api("GET")
        self.assertEqual(set(empty), {"notes", "serverTime"})
        self.assertEqual(empty["notes"], [])
        self.assertFalse(self.path.exists())
        first = self.api("POST", body={"note": "  One  ", "id": "client"})
        self.assertEqual(first["note"], "One")
        self.assertEqual(first["tool"], "select")
        self.assertRegex(first["id"], r"^n_[a-f0-9]{6}$")
        self.assertEqual(first, {**first, **DEFAULTS})
        items = [
            {"note": "Two", "tool": "box", "status": "resolved", "priority": "low"},
            {"note": "Three", "tool": "arrow", "status": "in_progress", "priority": "high"},
        ]
        result = self.api("POST", body={"notes": items})
        self.assertEqual(set(result), {"notes"})
        for note, item in zip(result["notes"], items):
            self.assertEqual(note, {**note, **item})
        self.assertEqual(len(result["notes"]), 2)
        saved = [first] + result["notes"]
        self.assertEqual(self.stored(), saved)
        self.assertEqual(self.api("GET")["notes"], saved)
        self.assertEqual(self.api("POST", NOTES + "/clear"), {"cleared": True})
        self.assertEqual(self.stored(), [])
        self.assertEqual(self.api("GET")["notes"], [])

    def test_legacy_reads_do_not_migrate_or_override_fields(self):
        rows = [
            {"id": "a", "note": "A"},
            {"id": "b", "note": "B", "status": "resolved"},
            {"id": "c", "note": "C", "priority": "high", "future": {"x": 1}},
        ]
        for document in (rows, {"notes": rows}):
            self.seed(document)
            before = self.path.read_bytes()
            self.assertEqual(self.api("GET")["notes"], [{**DEFAULTS, **row} for row in rows])
            self.assertEqual(self.path.read_bytes(), before)

    def test_patch_and_delete_only_the_exact_id(self):
        row = {
            "id": "n_1", "note": "One", "tool": "arrow", "selector": "#here",
            "tag": "div", "text": "Title", "section": "Intro", "url": "/",
            "rect": {"x": 1, "y": 2, "w": 3, "h": 4}, "viewport": {"width": 123},
            "arrow": {"x1": 3, "x2": 4, "y1": 2, "y2": 6}, "createdAt": "yesterday",
            "custom": {"nested": ["keep"]},
        }
        before = {"id": "n_11", "note": "Before"}
        after = {"id": "N_1", "note": "After", "status": "resolved"}
        self.seed({"notes": [before, row, after], "version": 3})
        original = self.api("GET")["notes"][1]
        path = NOTES + "/n_1"
        changes = {"note": "  New  ", "status": "in_progress", "priority": "high"}
        updated = self.api("PATCH", path, {"original": original, "changes": changes})
        self.assertEqual(updated, {**row, **changes, "note": "New"})
        self.assertEqual(self.stored(), {"notes": [before, updated, after], "version": 3})
        self.assertEqual(self.api("GET")["notes"][1], updated)
        self.assertEqual(self.api("DELETE", path, {"original": updated}), {"deleted": True})
        self.assertEqual(self.stored(), {"notes": [before, after], "version": 3})
        self.api("DELETE", path, {"original": updated}, 404)
        self.api("PATCH", path, {"original": updated, "changes": changes}, 404)
        self.assertEqual(self.stored()["notes"], [before, after])

    def test_partial_changes_and_stale_snapshots(self):
        original = self.api("POST", body={"note": "One", "priority": "low"})
        path = NOTES + "/" + original["id"]
        updated = self.api("PATCH", path, {"original": original, "changes": {"status": "resolved"}})
        self.assertEqual(updated, {**original, "status": "resolved"})
        for stale in (original, {**updated, "url": "/elsewhere"}):
            self.api("PATCH", path, {"original": stale, "changes": {"note": "New"}}, 409)
            self.api("DELETE", path, {"original": stale}, 409)
        self.assertEqual(self.stored(), [updated])

    def test_legacy_partial_edit_keeps_stored_fields_and_returns_defaults(self):
        row = {"id": "a", "note": "Old", "custom": {"x": True}}
        self.seed([row])
        original = self.api("GET")["notes"][0]
        updated = self.api("PATCH", NOTES + "/a", {"original": original, "changes": {"note": "New"}})
        self.assertEqual(updated, {**DEFAULTS, **row, "note": "New"})
        self.assertEqual(self.stored(), [{**row, "note": "New"}])
        self.assertEqual(self.api("GET")["notes"], [updated])

    def test_concurrent_edits_use_one_snapshot_once(self):
        original = self.api("POST", body={"note": "Original"})
        path = NOTES + "/" + original["id"]
        start = threading.Barrier(2, timeout=5)

        def edit(text):
            start.wait()
            return self.request("PATCH", path, {"original": original, "changes": {"note": text}})

        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(edit, ["First", "Second"]))
        self.assertCountEqual([status for status, _ in results], [200, 409])
        winner = next(json.loads(body) for status, body in results if status == 200)
        self.assertEqual(self.stored(), [winner])

    def test_duplicate_id_is_ambiguous_even_if_one_snapshot_matches(self):
        rows = [{"id": "same", "note": text} for text in ("One", "Two")]
        self.seed(rows)
        original = self.api("GET")["notes"][0]
        self.api("PATCH", NOTES + "/same", {"original": original, "changes": {"note": "New"}}, 409)
        self.api("DELETE", NOTES + "/same", {"original": original}, 409)
        self.assertEqual(self.stored(), rows)

    def test_creation_retries_existing_and_batch_id_collisions(self):
        old = {"id": "n_111111", "note": "Old"}
        self.seed([old])
        tokens = ["111111", "222222", "222222", "333333"]
        with patch.object(server.secrets, "token_hex", side_effect=tokens):
            result = self.api("POST", body={"notes": [{"note": "One"}, {"note": "Two"}]})
        self.assertEqual({row["id"] for row in result["notes"]}, {"n_222222", "n_333333"})
        self.assertEqual(self.stored(), [old] + result["notes"])

    def test_invalid_fields_reject_whole_batch_and_patch(self):
        original = self.api("POST", body={"note": "Original"})
        path = NOTES + "/" + original["id"]
        for fields in (
            {"note": " \n"}, {"note": 2}, {"priority": None}, {"priority": []},
            {"priority": "urgent"}, {"status": "done"}, {"status": {}}, {"status": False},
        ):
            with self.subTest(fields=fields):
                bad = {"note": "New", **fields}
                self.api("POST", body=bad, expected=400)
                self.api("POST", body={"notes": [{"note": "OK"}, bad]}, expected=400)
                self.api("PATCH", path, {"original": original, "changes": fields}, 400)
        self.assertEqual(self.stored(), [original])

    def test_malformed_requests_cannot_mutate_storage(self):
        original = self.api("POST", body={"note": "Original"})
        path = NOTES + "/" + original["id"]
        for body in ({"notes": []}, {"notes": {}}, {"note": "New", "tool": "other"}):
            self.api("POST", body=body, expected=400)
        for method, url in (("POST", NOTES), ("PATCH", path), ("DELETE", path)):
            for body in (b"", b"{", b"\xff", [], {}):
                self.api(method, url, body, 400)
        for changes in ({}, None, [], {"id": "other"}, {"note": "New", "rect": {}}, {"url": "/"}):
            self.api("PATCH", path, {"original": original, "changes": changes}, 400)
        for invalid in (None, [], {}, {**original, "id": "other"}):
            self.api("PATCH", path, {"original": invalid, "changes": {"note": "New"}}, 400)
            self.api("DELETE", path, {"original": invalid}, 400)
        self.api("PATCH", path, {"original": original}, 400)
        self.api("DELETE", path, {"original": original, "changes": {}}, 400)
        self.api("DELETE", path + "/extra", {"original": original}, 404)
        self.assertEqual(self.stored(), [original])

    def test_ambiguous_and_non_json_values_are_rejected(self):
        for body in (
            b'{"note":"One","note":"Two"}', b'{"note":"One","rect":{"x":NaN}}',
            b'{"note":"One","rect":{"x":1e500}}', b'{"note":"\\ud800"}',
            b'{"note":"One","rect":{"x":"Infinity"}}',
        ):
            with self.subTest(body=body):
                self.api("POST", body=body, expected=400)
        self.assertFalse(self.path.exists())

    def test_request_size_limit_applies_to_all_mutations(self):
        for method, path in (("POST", NOTES), ("PATCH", NOTES + "/a"), ("DELETE", NOTES + "/a")):
            conn = HTTPConnection(*self.address, timeout=5)
            try:
                conn.request(method, path, headers={"Content-Length": "1000001"})
                response = conn.getresponse()
                self.assertEqual(response.status, 400)
                self.assertIn("oversized", json.loads(response.read())["error"])
            finally:
                conn.close()

    def test_corrupt_or_unreadable_storage_is_never_replaced(self):
        for content in (
            b"{", b'{"notes":null}', b'[{}, "bad"]', b"\xff",
            b'{"notes":[{"id":"lost"}],"notes":[]}', b'[{"x": NaN}]',
        ):
            self.path.write_bytes(content)
            self.api("GET", expected=500)
            self.api("POST", body={"note": "New"}, expected=500)
            self.api("POST", NOTES + "/clear", expected=500)
            self.assertEqual(self.path.read_bytes(), content)
        self.seed([{"id": "one", "note": "Old"}])
        with patch("server.open", side_effect=PermissionError, create=True):
            self.api("GET", expected=500)
            self.api("DELETE", NOTES + "/one", {"original": {"id": "one"}}, 500)
        self.assertEqual(self.stored(), [{"id": "one", "note": "Old"}])

    def test_failed_replacement_keeps_previous_file(self):
        original = self.api("POST", body={"note": "Original"})
        path = NOTES + "/" + original["id"]
        before = self.path.read_bytes()
        with patch.object(server.os, "replace", side_effect=OSError):
            self.api("PATCH", path, {"original": original, "changes": {"note": "New"}}, 500)
            self.api("DELETE", path, {"original": original}, 500)
            self.api("POST", body={"note": "New"}, expected=500)
            self.api("POST", NOTES + "/clear", expected=500)
        self.assertEqual(self.path.read_bytes(), before)
        self.assertEqual(list(self.path.parent.iterdir()), [self.path])

    def test_static_injection_and_private_paths(self):
        html = b"<body>Page</body>"
        page = self.root / "index.html"
        page.write_bytes(html)
        self.seed([])
        self.assertEqual(self.request("GET", "/"), (200, b"<body>Page" + server.SCRIPT_TAG + b"</body>"))
        self.assertEqual(page.read_bytes(), html)
        for method in ("GET", "HEAD"):
            self.assertEqual(self.request(method, "/.feedback/pending.json")[0], 404)
            self.assertEqual(self.request(method, "/%2efeedback/pending.json")[0], 404)
