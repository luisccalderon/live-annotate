#!/usr/bin/env python3
"""Dev-only live-annotation preview server for any static site.

Serves the current working directory over HTTP (override with ``--root``) and
injects the annotation overlay into every ``text/html`` response at request
time. Production files are never modified.

Usage::

    cd path/to/site && python3 /path/to/live-annotate/server.py
    python3 server.py --port 9000 --open
    python3 server.py --root ../other-site \
        --notes ../other-site/.feedback/pending.json
"""

from __future__ import annotations

import argparse
import json
import os
import posixpath
import secrets
import sys
import threading
import webbrowser
from datetime import datetime, timezone
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

CWD = Path.cwd().resolve()
DEFAULT_SITE_ROOT = CWD
DEFAULT_NOTES_PATH = CWD / ".feedback" / "pending.json"
OVERLAY_PATH = Path(__file__).resolve().parent / "overlay.js"

# Runtime configuration, replaced in main() from the --root/--notes flags.
SITE_ROOT = DEFAULT_SITE_ROOT
NOTES_PATH = DEFAULT_NOTES_PATH
FEEDBACK_DIR = NOTES_PATH.parent

SCRIPT_TAG = b'<script src="/_annotate/overlay.js" defer></script>'
BODY_CLOSE = b"</body>"
VALID_TOOLS = {"select", "box", "arrow"}

_notes_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Storage helpers
# ---------------------------------------------------------------------------

def now_iso() -> str:
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def read_notes() -> list[dict]:
    """Return the stored notes, tolerating a missing or corrupt file."""
    try:
        with open(NOTES_PATH, "r", encoding="utf-8") as handle:
            data = json.load(handle)
    except (FileNotFoundError, ValueError, OSError):
        return []
    if isinstance(data, dict):
        data = data.get("notes")
    if not isinstance(data, list):
        return []
    return [item for item in data if isinstance(item, dict)]


def write_notes(notes: list[dict]) -> None:
    """Atomically replace the notes file (temp file + os.replace)."""
    FEEDBACK_DIR.mkdir(parents=True, exist_ok=True)
    tmp = NOTES_PATH.with_name(
        f".pending.{os.getpid()}.{threading.get_ident()}.tmp"
    )
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(notes, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
        handle.flush()
        os.fsync(handle.fileno())
    os.replace(tmp, NOTES_PATH)


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def _number(value, default=0.0) -> float:
    if isinstance(value, bool):
        return default
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _text_or_none(value):
    if value is None:
        return None
    if isinstance(value, str):
        return value
    return str(value)


def _rect(value) -> dict:
    if not isinstance(value, dict):
        return {"x": 0.0, "y": 0.0, "w": 0.0, "h": 0.0}
    return {key: _number(value.get(key)) for key in ("x", "y", "w", "h")}


def _arrow(value):
    if not isinstance(value, dict):
        return None
    return {key: _number(value.get(key)) for key in ("x1", "y1", "x2", "y2")}


def _viewport(value) -> dict:
    if not isinstance(value, dict):
        return {"width": 0.0, "height": 0.0, "dpr": 1.0, "scrollY": 0.0}
    return {
        "width": _number(value.get("width")),
        "height": _number(value.get("height")),
        "dpr": _number(value.get("dpr"), 1.0),
        "scrollY": _number(value.get("scrollY")),
    }


def normalize_note(raw) -> dict:
    """Validate one incoming note and fill server-owned fields."""
    if not isinstance(raw, dict):
        raise ValueError("note must be an object")

    note_text = raw.get("note")
    if not isinstance(note_text, str) or not note_text.strip():
        raise ValueError("missing note")

    tool = raw.get("tool", "select")
    if tool not in VALID_TOOLS:
        raise ValueError("invalid tool")

    note = {
        "id": "n_" + secrets.token_hex(3),
        "tool": tool,
        "status": "pending",
        "note": note_text.strip(),
        "selector": _text_or_none(raw.get("selector")),
        "tag": _text_or_none(raw.get("tag")),
        "text": _text_or_none(raw.get("text")) or "",
        "section": _text_or_none(raw.get("section")),
        "rect": _rect(raw.get("rect")),
        "viewport": _viewport(raw.get("viewport")),
        "url": _text_or_none(raw.get("url")) or "",
        "createdAt": _text_or_none(raw.get("createdAt")) or now_iso(),
    }
    arrow = _arrow(raw.get("arrow"))
    if arrow is not None:
        note["arrow"] = arrow
    return note


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class AnnotateHandler(SimpleHTTPRequestHandler):
    server_version = "MemoAnnotate/1.0"

    def __init__(self, *args, **kwargs):
        self._head_only = False
        super().__init__(*args, directory=str(SITE_ROOT), **kwargs)

    # -- response helpers ---------------------------------------------------

    def _send_json(self, payload, status: int = 200) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not self._head_only:
            self.wfile.write(body)

    def _send_json_error(self, status: int, message: str) -> None:
        self._send_json({"error": message}, status)

    def _send_bytes(self, data: bytes, content_type: str, no_store: bool) -> None:
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        if no_store:
            self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if not self._head_only:
            self.wfile.write(data)

    def log_message(self, fmt, *args):  # keep default request logging on stderr
        sys.stderr.write(
            "[annotate] %s - %s\n" % (self.address_string(), fmt % args)
        )

    # -- GET ----------------------------------------------------------------

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/_annotate/overlay.js":
            return self._serve_overlay()
        if path == "/_annotate/notes":
            with _notes_lock:
                notes = read_notes()
            return self._send_json({"notes": notes, "serverTime": now_iso()})
        if self._is_feedback_url(path):
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")
        return self._serve_static(path)

    def do_HEAD(self):
        self._head_only = True
        try:
            self.do_GET()
        finally:
            self._head_only = False

    def _serve_overlay(self) -> None:
        try:
            data = OVERLAY_PATH.read_bytes()
        except OSError:
            return self._send_json_error(404, "overlay not found")
        self._send_bytes(data, "text/javascript; charset=utf-8", no_store=True)

    @staticmethod
    def _is_feedback_url(path: str) -> bool:
        """True for URL paths whose first segment is ``.feedback``."""
        first = posixpath.normpath(path).lstrip("/").split("/", 1)[0]
        return first == ".feedback"

    @staticmethod
    def _is_protected_file(fs_path: Path) -> bool:
        """True when a resolved path is the notes file or its feedback dir."""
        if fs_path == NOTES_PATH.resolve():
            return True
        feedback = FEEDBACK_DIR.resolve()
        root = SITE_ROOT.resolve()
        if feedback == root or feedback in root.parents:
            # The notes live at or above the served root; protecting the whole
            # directory would hide the entire site, so only the file is denied.
            return False
        return fs_path == feedback or feedback in fs_path.parents

    def _serve_static(self, path: str) -> None:
        try:
            fs_path = Path(self.translate_path(path)).resolve()
            fs_path.relative_to(SITE_ROOT.resolve())
        except (ValueError, OSError):
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")

        if self._is_protected_file(fs_path):
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")

        if fs_path.is_dir():
            index = fs_path / "index.html"
            if not index.is_file():
                return self.send_error(HTTPStatus.NOT_FOUND, "File not found")
            fs_path = index

        if not fs_path.is_file():
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")

        content_type = self.guess_type(str(fs_path))
        try:
            data = fs_path.read_bytes()
        except OSError:
            return self.send_error(HTTPStatus.INTERNAL_SERVER_ERROR)

        if content_type == "text/html":
            return self._send_bytes(
                self._inject_overlay(data), "text/html; charset=utf-8", True
            )
        return self._send_bytes(
            data, content_type or "application/octet-stream", False
        )

    @staticmethod
    def _inject_overlay(data: bytes) -> bytes:
        index = data.lower().rfind(BODY_CLOSE)
        if index == -1:
            return data + SCRIPT_TAG
        return data[:index] + SCRIPT_TAG + data[index:]

    # -- POST ---------------------------------------------------------------

    def do_POST(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/_annotate/notes/clear":
            with _notes_lock:
                write_notes([])
            return self._send_json({"cleared": True})
        if path == "/_annotate/notes":
            return self._post_notes()
        return self._send_json_error(404, "not found")

    def _post_notes(self) -> None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > 1_000_000:
            return self._send_json_error(400, "empty or oversized body")

        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            return self._send_json_error(400, "invalid JSON")

        bulk = False
        if isinstance(payload, dict) and "notes" in payload:
            items = payload.get("notes")
            if not isinstance(items, list):
                return self._send_json_error(400, "notes must be an array")
            bulk = True
        else:
            items = [payload]

        if not items:
            return self._send_json_error(400, "missing note")

        try:
            normalized = [normalize_note(item) for item in items]
        except ValueError as exc:
            return self._send_json_error(400, str(exc))

        with _notes_lock:
            notes = read_notes()
            notes.extend(normalized)
            write_notes(notes)

        for note in normalized:
            self._log_saved(note)

        if bulk:
            return self._send_json({"notes": normalized})
        return self._send_json(normalized[0])

    def _log_saved(self, note: dict) -> None:
        target = note.get("selector")
        if not target:
            rect = note.get("rect") or {}
            target = "rect({}, {}, {}, {})".format(
                rect.get("x"), rect.get("y"), rect.get("w"), rect.get("h")
            )
        text = (note.get("note") or "").replace("\n", " ")
        if len(text) > 80:
            text = text[:77] + "..."
        print(
            "[annotate] saved {} tool={} target={} note={!r}".format(
                note["id"], note["tool"], target, text
            ),
            flush=True,
        )


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------

def resolve_cli_path(value: str) -> Path:
    """Resolve a CLI path against the current working directory."""
    return (Path.cwd() / Path(value).expanduser()).resolve()


def main() -> int:
    parser = argparse.ArgumentParser(
        description=(
            "Serve any static site with the live annotation overlay injected."
        )
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8788)
    parser.add_argument(
        "--root",
        metavar="PATH",
        default=str(DEFAULT_SITE_ROOT),
        help="directory to serve (default: current working directory)",
    )
    parser.add_argument(
        "--notes",
        metavar="PATH",
        default=str(DEFAULT_NOTES_PATH),
        help=(
            "notes JSON file "
            "(default: .feedback/pending.json under the current "
            "working directory)"
        ),
    )
    parser.add_argument(
        "--open", action="store_true", help="open the preview in a browser"
    )
    args = parser.parse_args()

    global SITE_ROOT, NOTES_PATH, FEEDBACK_DIR
    SITE_ROOT = resolve_cli_path(args.root)
    NOTES_PATH = resolve_cli_path(args.notes)
    FEEDBACK_DIR = NOTES_PATH.parent

    if not SITE_ROOT.is_dir():
        print(
            f"[annotate] root directory not found: {SITE_ROOT}",
            file=sys.stderr,
        )
        return 1
    if not OVERLAY_PATH.is_file():
        print(f"[annotate] overlay not found: {OVERLAY_PATH}", file=sys.stderr)
        return 1

    try:
        httpd = ThreadingHTTPServer((args.host, args.port), AnnotateHandler)
    except OSError as exc:
        print(
            f"[annotate] cannot bind {args.host}:{args.port}: {exc}",
            file=sys.stderr,
        )
        print(
            "[annotate] the port may be busy; retry with --port 8789",
            file=sys.stderr,
        )
        return 1

    url = f"http://localhost:{args.port}/"
    print(f"[annotate] serving {SITE_ROOT}")
    print(f"[annotate] preview: {url}")
    print(f"[annotate] notes:   {NOTES_PATH}")
    print("[annotate] press Ctrl+C to stop", flush=True)

    if args.open:
        try:
            webbrowser.open(url)
        except Exception:
            pass

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\n[annotate] stopping")
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
