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
import math
import os
import posixpath
import re
import secrets
import struct
import sys
import tempfile
import threading
import webbrowser
import zlib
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
NOTE_DEFAULTS = {"status": "pending", "priority": "medium"}
VALID_STATUSES = ("pending", "in_progress", "resolved")
VALID_PRIORITIES = ("high", "medium", "low")
CAPTURE_TYPE = "application/vnd.live-annotate.capture"
MAX_JSON = 1_000_000
MAX_PNG = 5 * 1024 * 1024
IMAGE_DIR = ".annotate-images"
IMAGE_REF = re.compile(r"\.annotate-images/[0-9a-f]{32}\.png")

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


def _parse_json(text: str):
    """Reject data that would lose fields or fail to round-trip as UTF-8 JSON."""
    def unique_fields(pairs):
        obj = dict(pairs)
        if len(obj) != len(pairs):
            raise ValueError("duplicate JSON field")
        return obj

    value = json.loads(text, object_pairs_hook=unique_fields)
    # Python accepts non-finite numbers and lone escaped surrogates on input.
    json.dumps(value, allow_nan=False, ensure_ascii=False).encode("utf-8")
    return value


def _load_notes() -> tuple[list[dict], dict | None]:
    """Keep the raw records and optional wrapper intact for the next write."""
    try:
        with open(NOTES_PATH, "r", encoding="utf-8") as handle:
            data = _parse_json(handle.read())
    except FileNotFoundError:
        return [], None
    wrapper = data if isinstance(data, dict) else None
    notes = wrapper.get("notes") if wrapper is not None else data
    if not isinstance(notes, list) or not all(isinstance(item, dict) for item in notes):
        raise ValueError("invalid notes file")
    return notes, wrapper


def read_notes() -> list[dict]:
    """Apply defaults for clients without migrating the stored records."""
    notes, _ = _load_notes()
    return [NOTE_DEFAULTS | note for note in notes]


def write_notes(notes: list[dict], wrapper: dict | None = None) -> None:
    """Atomically replace the notes file (temp file + os.replace)."""
    FEEDBACK_DIR.mkdir(parents=True, exist_ok=True)
    data = notes if wrapper is None else {**wrapper, "notes": notes}
    tmp = tempfile.NamedTemporaryFile(
        "w", encoding="utf-8", dir=FEEDBACK_DIR, prefix=".pending.", suffix=".tmp", delete=False
    )
    try:
        with tmp as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
            handle.write("\n")
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp.name, NOTES_PATH)
    except (OSError, ValueError, RecursionError):
        Path(tmp.name).unlink(missing_ok=True)
        raise


def _image_path(ref) -> Path | None:
    """Only generated names in the real, private directory belong to us."""
    if not isinstance(ref, str) or not IMAGE_REF.fullmatch(ref):
        return None
    path = FEEDBACK_DIR / ref
    if path.parent.resolve() != path.parent or path.is_symlink() or not path.is_file():
        return None
    if path.stat().st_nlink != 1:
        # Deny previews and report skipped cleanup rather than unlinking it.
        raise OSError("image has multiple links")
    return path


def _is_private_link(candidate: os.stat_result) -> bool:
    """Check managed files on disk, including images retained after cleanup."""
    if NOTES_PATH.exists() and os.path.samestat(candidate, NOTES_PATH.stat()):
        return True
    directory = FEEDBACK_DIR / IMAGE_DIR
    if directory.resolve() != directory or not directory.is_dir():
        return False
    with os.scandir(directory) as entries:
        for entry in entries:
            if (IMAGE_REF.fullmatch(IMAGE_DIR + "/" + entry.name)
                    and os.path.samestat(candidate, entry.stat(follow_symlinks=False))):
                return True
    return False


def _commit(notes, wrapper, target, image):
    """Called under _notes_lock. Publish only after the exclusive write succeeds."""
    if image is None:
        return write_notes(notes, wrapper)
    directory = FEEDBACK_DIR / IMAGE_DIR
    if directory.resolve() != directory:
        raise OSError("unsafe image directory")
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    path = directory / (secrets.token_hex(16) + ".png")
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
    try:
        with os.fdopen(fd, "wb") as handle:
            handle.write(image)
            handle.flush()
            os.fsync(fd)
        target["image"] = IMAGE_DIR + "/" + path.name
        write_notes(notes, wrapper)
    except (OSError, ValueError, RecursionError):
        path.unlink(missing_ok=True)
        raise


def _cleanup_images(removed, remaining) -> bool:
    """After commit, report cleanup failures without turning success into a retry."""
    def refs(rows):
        return {n["image"] for n in rows if isinstance(n.get("image"), str)}

    failed = False
    for ref in refs(removed) - refs(remaining):
        try:
            path = _image_path(ref)
            if path:
                path.unlink()
        except (OSError, RuntimeError):
            failed = True
    return failed


# ---------------------------------------------------------------------------
# Validation helpers
# ---------------------------------------------------------------------------

def _validate_png(data: bytes) -> None:
    """Accept the non-interlaced, 8-bit truecolor subset emitted by canvas."""
    if len(data) > MAX_PNG or not data.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError("invalid or oversized PNG")
    offset = 8
    seen = set()
    ancillary = {b"pHYs": 9, b"sRGB": 1, b"gAMA": 4, b"cHRM": 32}
    compressed = bytearray()
    while offset + 12 <= len(data):
        length, kind = struct.unpack_from(">I4s", data, offset)
        end = offset + 8 + length
        if end + 4 > len(data) or zlib.crc32(data[offset + 4:end]) != struct.unpack_from(">I", data, end)[0]:
            raise ValueError("invalid PNG chunk")
        chunk = data[offset + 8:end]
        offset = end + 4
        if not seen:
            if kind != b"IHDR" or length != 13:
                raise ValueError("missing PNG header")
            width, height, depth, color, comp, filt, interlace = struct.unpack(">IIBBBBB", chunk)
            if not (0 < width <= 4096 and 0 < height <= 4096 and width * height <= 10_000_000):
                raise ValueError("invalid PNG dimensions")
            if depth != 8 or color not in (2, 6) or comp or filt or interlace:
                raise ValueError("unsupported PNG format")
            stride = 1 + width * (3 if color == 2 else 4)
        elif kind == b"IDAT" and b"deBG" not in seen:
            compressed.extend(chunk)
        elif kind == b"deBG" and compressed and kind not in seen and re.fullmatch(b"[A-F0-9]{16}", chunk):
            pass  # Firefox adds this private checksum after IDAT.
        elif kind == b"IEND" and not length and offset == len(data) and compressed:
            decoder = zlib.decompressobj()
            expected = stride * height
            try:
                rows = decoder.decompress(compressed, expected + 1)
            except zlib.error:
                raise ValueError("invalid PNG stream") from None
            if (not decoder.eof or decoder.unused_data or len(rows) != expected
                    or max(rows[::stride]) > 4):
                raise ValueError("invalid PNG scanlines")
            return
        elif kind in seen or b"IDAT" in seen or ancillary.get(kind) != length:
            raise ValueError("unexpected PNG chunk")
        seen.add(kind)
    raise ValueError("incomplete PNG")


def _number(value, default=0.0) -> float:
    if isinstance(value, bool):
        return default
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return default
    if not math.isfinite(number):
        raise ValueError("invalid number")
    return number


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


def _validate_fields(fields: dict) -> None:
    if "note" in fields:
        text = fields["note"]
        if not isinstance(text, str) or not text.strip():
            raise ValueError("missing note")
        fields["note"] = text.strip()
    if "status" in fields and fields["status"] not in VALID_STATUSES:
        raise ValueError("invalid status")
    if "priority" in fields and fields["priority"] not in VALID_PRIORITIES:
        raise ValueError("invalid priority")


def _new_id(taken=()) -> str:
    for _ in range(10):
        note_id = "n_" + secrets.token_hex(3)
        if note_id not in taken:
            return note_id
    raise OSError("cannot allocate a unique note ID")


def normalize_note(raw) -> dict:
    """Validate one incoming note and fill server-owned fields."""
    if not isinstance(raw, dict):
        raise ValueError("note must be an object")
    if "image" in raw:
        raise ValueError("image reference is server-owned")
    fields = {
        "note": raw.get("note"),
        "status": raw.get("status", NOTE_DEFAULTS["status"]),
        "priority": raw.get("priority", NOTE_DEFAULTS["priority"]),
    }
    _validate_fields(fields)

    tool = raw.get("tool", "select")
    if not isinstance(tool, str) or tool not in VALID_TOOLS:
        raise ValueError("invalid tool")

    note = {
        "id": _new_id(),
        "tool": tool,
        **fields,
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


def _mutate_note(original: dict, changes: dict | None, image=None) -> tuple[int, dict, bool]:
    """Compare and commit one edit or deletion in the same critical section."""
    with _notes_lock:
        notes, wrapper = _load_notes()
        matches = [i for i, note in enumerate(notes) if note.get("id") == original["id"]]
        if not matches:
            return 404, {"error": "note not found"}, False
        if len(matches) != 1:
            return 409, {"error": "duplicate note ID"}, False
        index = matches[0]
        current = NOTE_DEFAULTS | notes[index]
        if current != original:
            return 409, {"error": "note has changed"}, False
        if changes is None:
            del notes[index]
            write_notes(notes, wrapper)
            result = {"deleted": True}
        else:
            notes[index].update(changes)
            _commit(notes, wrapper, notes[index], image)
            result = NOTE_DEFAULTS | notes[index]
        return 200, result, _cleanup_images([current], notes)


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

class AnnotateHandler(SimpleHTTPRequestHandler):
    server_version = "MemoAnnotate/1.0"

    def __init__(self, *args, **kwargs):
        self._head_only = False
        super().__init__(*args, directory=str(SITE_ROOT), **kwargs)

    # -- response helpers ---------------------------------------------------

    def _send_json(self, payload, status: int = 200, cleanup_failed=False) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if cleanup_failed:
            self.send_header("X-Annotate-Cleanup", "failed")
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
            try:
                with _notes_lock:
                    notes = read_notes()
            except (OSError, ValueError, RecursionError):
                return self._send_json_error(500, "cannot read notes")
            return self._send_json({"notes": notes, "serverTime": now_iso()})
        image = re.fullmatch(r"/_annotate/notes/([^/]+)/image", path)
        if image:
            return self._serve_image(image[1])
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

    def _serve_image(self, note_id: str) -> None:
        try:
            with _notes_lock:
                matches = [n for n in read_notes() if n.get("id") == note_id]
                path = _image_path(matches[0].get("image")) if len(matches) == 1 else None
                if not path:
                    return self._send_json_error(404, "image not found")
                with path.open("rb") as handle:
                    data = handle.read(MAX_PNG + 1)
                _validate_png(data)
        except (OSError, ValueError, RuntimeError):
            return self._send_json_error(404, "image not found")
        self._send_bytes(data, "image/png", no_store=True)

    @staticmethod
    def _is_feedback_url(path: str) -> bool:
        """True for URL paths whose first segment is ``.feedback``."""
        first = posixpath.normpath(path).lstrip("/").split("/", 1)[0]
        return first == ".feedback"

    @staticmethod
    def _is_protected_file(fs_path: Path) -> bool:
        """Protect managed files even when --notes sits beside public files."""
        if fs_path in (NOTES_PATH, NOTES_PATH.resolve()):
            return True
        feedback = FEEDBACK_DIR.resolve()
        images = feedback / IMAGE_DIR
        if images == fs_path or images in fs_path.parents:
            return True
        if fs_path.parent == feedback and fs_path.match(".pending.*.tmp"):
            return True
        # Only a notes directory strictly inside the site can be hidden in full.
        return SITE_ROOT in feedback.parents and (fs_path == feedback or feedback in fs_path.parents)

    def _serve_static(self, path: str) -> None:
        try:
            requested = Path(self.translate_path(path))
            if self._is_protected_file(requested):
                raise ValueError
            fs_path = requested.resolve()
            if fs_path.is_dir():
                if self._is_protected_file(fs_path):
                    raise ValueError
                fs_path = (fs_path / "index.html").resolve()
            fs_path.relative_to(SITE_ROOT.resolve())
            if self._is_protected_file(fs_path):
                raise ValueError
            # A hard link need not have a private-looking name or parent.
            candidate = fs_path.stat()
            if candidate.st_nlink > 1:
                with _notes_lock:
                    if _is_private_link(candidate):
                        raise ValueError
        except (ValueError, OSError, RuntimeError):
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")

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

    # -- JSON mutations -----------------------------------------------------

    def do_POST(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/_annotate/notes/clear":
            if self.headers.get_content_type() == CAPTURE_TYPE:
                return self._send_json_error(400, "unexpected image")
            try:
                with _notes_lock:
                    notes, wrapper = _load_notes()
                    write_notes([], wrapper)
                    failed = _cleanup_images(notes, [])
            except (OSError, ValueError, RecursionError):
                return self._send_json_error(500, "cannot clear notes")
            return self._send_json({"cleared": True}, cleanup_failed=failed)
        if path == "/_annotate/notes":
            return self._post_notes()
        return self._send_json_error(404, "not found")

    def do_PATCH(self):
        self._change_note(delete=False)

    def do_DELETE(self):
        self._change_note(delete=True)

    def _read_body(self, limit):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0 or length > limit:
            raise ValueError("empty or oversized body")
        raw = self.rfile.read(length)
        if len(raw) != length:
            raise ValueError("incomplete body")
        return raw

    def _read_json(self, raw=None):
        if raw is None:
            raw = self._read_body(MAX_JSON)
        try:
            return _parse_json(raw.decode("utf-8"))
        except (ValueError, RecursionError):
            raise ValueError("invalid JSON") from None

    def _read_note(self, allow_image=True):
        if self.headers.get_content_type() != CAPTURE_TYPE:
            return self._read_json(), None
        if not allow_image:
            raise ValueError("unexpected image")
        raw, separator, image = self._read_body(MAX_JSON + 1 + MAX_PNG).partition(b"\n")
        if not separator or len(raw) > MAX_JSON:
            raise ValueError("missing or oversized metadata")
        payload = self._read_json(raw)
        _validate_png(image)
        return payload, image

    def _change_note(self, delete: bool) -> None:
        path = unquote(urlsplit(self.path).path)
        prefix = "/_annotate/notes/"
        note_id = path.removeprefix(prefix)
        if not path.startswith(prefix) or not note_id or "/" in note_id:
            return self._send_json_error(404, "not found")

        try:
            payload, image = self._read_note(allow_image=not delete)
            keys = {"original"} if delete else {"original", "changes"}
            if not isinstance(payload, dict) or payload.keys() != keys:
                raise ValueError("invalid request fields")
            original = payload["original"]
            if not isinstance(original, dict) or original.get("id") != note_id:
                raise ValueError("invalid original note")
            changes = None
            if not delete:
                changes = payload["changes"]
                if not isinstance(changes, dict) or not changes:
                    raise ValueError("missing changes")
                if changes.keys() - {"note", "status", "priority"}:
                    raise ValueError("invalid changes")
                _validate_fields(changes)
        except ValueError as exc:
            return self._send_json_error(400, str(exc))

        try:
            status, result, failed = _mutate_note(original, changes, image)
        except (OSError, ValueError, RuntimeError):
            return self._send_json_error(500, "cannot update notes")
        self._send_json(result, status, failed)

    def _post_notes(self) -> None:
        try:
            payload, image = self._read_note()
        except ValueError as exc:
            return self._send_json_error(400, str(exc))

        bulk = False
        if isinstance(payload, dict) and "notes" in payload:
            if image is not None or "image" in payload:
                return self._send_json_error(400, "unexpected bulk image")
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

        try:
            with _notes_lock:
                notes, wrapper = _load_notes()
                taken = {note["id"] for note in notes if isinstance(note.get("id"), str)}
                for note in normalized:
                    if note["id"] in taken:
                        note["id"] = _new_id(taken)
                    taken.add(note["id"])
                notes.extend(normalized)
                _commit(notes, wrapper, normalized[0], image)
        except (OSError, ValueError, RuntimeError):
            return self._send_json_error(500, "cannot save notes")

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
