# live-annotate

A tiny local preview server plus an in-page overlay that lets you annotate a
real, rendered static site. Click an element, drag a box or an arrow, type an
instruction, and the note is saved to `.feedback/pending.json` so an agent (or a
person) can apply it later.

Production files are **never modified**. The overlay script is injected into
HTML responses at request time only.

## Requirements

- Python 3.9 or newer.
- No third-party packages: everything uses the standard library.

## Run

Start it from the directory you want to serve:

```bash
cd path/to/site
python3 /path/to/live-annotate/server.py
# → http://localhost:8788/
```

Or point it at a directory from anywhere:

```bash
python3 /path/to/live-annotate/server.py --root path/to/site
```

Open the printed `http://localhost:8788/` URL in a browser. Always use HTTP:
opening an `index.html` through `file://` breaks ES modules and stylesheet
loading because of CORS.

### Flags

| Flag      | Default                                    | Meaning                              |
| --------- | ------------------------------------------ | ------------------------------------ |
| `--host`  | `127.0.0.1`                                | Interface to bind.                   |
| `--port`  | `8788`                                     | TCP port.                            |
| `--root`  | current working directory                  | Directory to serve.                  |
| `--notes` | `<cwd>/.feedback/pending.json`             | Notes queue file.                    |
| `--open`  | off                                        | Open the preview in a browser.       |

Relative paths are resolved against the current working directory. The startup
log prints both resolved paths so you can confirm the wiring:

```text
[annotate] serving /home/luis/Projects/TDSys/redesign
[annotate] preview: http://localhost:8788/
[annotate] notes:   /home/luis/Projects/TDSys/.feedback/pending.json
```

Stop with `Ctrl+C`.

## Use

- **Alt+A** toggles annotation mode (or click the small **Anotar** button in the
  bottom-right corner).
- In annotation mode the panel offers three tools:
  - **Elemento** (default): hover to highlight, click to select an element.
  - **Caja**: drag a rectangle over any area.
  - **Flecha**: drag a line with an arrowhead.
- A form opens where you clicked. Type the instruction and press **Enter** (or
  **Ctrl+Enter**) to save. **Esc** cancels the form, or the current drag.
- The panel lists the queued notes with their id, tool, selector and time.
  Numbered pins mark each note on the page; hover a pin to highlight its target.
- **Copiar JSON** copies every note. **Recargar** re-reads them from the server.
  **Eliminar todas** empties the list after a confirmation.
- If saving to the server fails, the note is copied to the clipboard and a
  **Descargar JSON** button is offered so nothing is lost.

## Notes storage

Notes go to `.feedback/pending.json` under the current working directory by
default; use `--notes` to point elsewhere. The server creates the parent
directory on the first save. A missing or corrupt file is treated as an empty
list. Writes are atomic (temp file plus `os.replace`).

The notes file and its `.feedback/` directory are **never served over HTTP**,
even when they live inside the served root: any request under `/.feedback/`
returns `404`, and the resolved notes path itself is denied too. URL-encoded and
traversal variants are rejected as well. Normal static files are unaffected.

## Note schema

All coordinates are in **document space** (client coordinates plus the current
scroll offset), so notes survive scrolling.

```json
{
  "id": "n_1a2b3c",
  "tool": "select",
  "status": "pending",
  "note": "Sube el contraste de este titular.",
  "selector": "#hero-h",
  "tag": "h1",
  "text": "TV por IP para ISPs y revendedores de cable",
  "section": null,
  "rect": { "x": 96, "y": 420, "w": 540, "h": 120 },
  "viewport": { "width": 1440, "height": 900, "dpr": 1, "scrollY": 0 },
  "url": "http://localhost:8788/",
  "createdAt": "2026-12-15T14:03:11.482Z"
}
```

- `tool` is `select`, `box` or `arrow`.
- `selector` is a CSS path: `#id` when the element or an ancestor has an id,
  otherwise `tag.class:nth-of-type(n)` segments (about 8 deep).
- `text` is the trimmed `textContent`, capped at 120 characters.
- `section` is the nearest `section[id]` id, or `null`.
- `box` notes use `rect` only; `arrow` notes add
  `"arrow": { "x1": 0, "y1": 0, "x2": 0, "y2": 0 }`.
- The server assigns `id`, forces `status: "pending"` and fills `createdAt` when
  missing.

## Agent workflow

1. Read `.feedback/pending.json`.
2. For each pending note, use `selector` (or `rect`/`arrow`) to locate the target
   in the site's source files.
3. Edit the production files as requested by `note`.
4. When the batch is done, clear the queue:

   ```bash
   curl -s -X POST http://localhost:8788/_annotate/notes/clear
   # → {"cleared": true}
   ```

   Or press **Eliminar todas** in the overlay.

## HTTP API

| Method | Path                     | Purpose                                      |
| ------ | ------------------------ | -------------------------------------------- |
| GET    | `/_annotate/overlay.js`  | Serves the overlay script (no-store).        |
| GET    | `/_annotate/notes`       | `{ "notes": [...], "serverTime": "ISO" }`    |
| POST   | `/_annotate/notes`       | Save one note or `{ "notes": [...] }`.       |
| POST   | `/_annotate/notes/clear` | Empty the queue, returns `{"cleared": true}`. |

Invalid JSON, an oversized body or a note without a `note` field returns `400`
with a JSON error.

## Limitations

- **Static HTML only.** The server injects the overlay into files it serves
  itself. A framework dev server (Vite, Next.js, Astro, Django, Rails, ...)
  renders responses on its own, so the overlay never appears. Use a production
  build and serve its output directory with this server, or add a proxy/plugin
  to the framework that injects `/_annotate/overlay.js`.
- The overlay only runs in the top window and bails out if it is already
  loaded.
- Non-HTML responses (JS, CSS, images) are served byte-for-byte unchanged.

## Example: annotating a `redesign/` folder

```bash
cd /home/luis/Projects/TDSys
python3 /home/luis/Projects/live-annotate/server.py --root redesign
# → http://localhost:8788/ , notes in /home/luis/Projects/TDSys/.feedback/pending.json
```

`--root redesign` serves the subfolder; the notes default stays tied to the
current working directory, not to `--root`.

## Publishing to GitHub

The repository is ready for a first push; no build step is involved.

```bash
cd /home/luis/Projects/live-annotate
git init
git add .
git commit -m "Initial commit: live-annotate"
git remote add origin git@github.com:<your-user>/live-annotate.git
git push -u origin main
```

No `LICENSE` file is included yet: pick a license yourself before publishing if
you want others to reuse the code.

## Troubleshooting

- **Port already in use** — another preview is running; stop it or start with
  `--port 8789`.
- **Blank page or missing styles** — make sure you opened the `http://localhost`
  URL, not the `file://` path.
- **Overlay does not appear** — confirm the response contains
  `/_annotate/overlay.js` (`curl -s http://localhost:8788/ | grep _annotate`).
- **Notes disappeared** — check `.feedback/pending.json`. If the server was not
  running, the overlay copies the note to the clipboard and offers a download.
