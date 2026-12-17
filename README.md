# live-annotate

Preview a static site locally, mark a target and save an instruction for a
person or agent to act on later. The server injects the overlay into HTML
responses without editing the site's source files.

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

Open the printed `http://localhost:8788/` URL in a browser. Opening `index.html`
with `file://` bypasses the server and the overlay.

**Keep the default loopback binding and preview only trusted sites.** The server
blocks static requests for annotation files, but that is not access control.
Anyone who can reach the preview, including scripts running in the page, can
use the API to read annotations and images, change records or clear the queue.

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

Click **Editar** in the bottom-right corner to start and **Cerrar** to exit,
or press **Alt+A** to toggle annotation mode. Choose a tool:

- **Elemento** (default): hover to highlight an element, then click to select it.
- **Caja**: drag a rectangle over an area.
- **Flecha**: drag from the tail to the tip. The arrow keeps its direction
  while you write, after you save, and when you edit or highlight it.
  The numbered pin sits beside the tail.

The target stays highlighted while you write an instruction. Choose **Estado**
and **Prioridad**. If you're not adding or replacing an image, click **Guardar**
or press **Enter** or **Ctrl+Enter** in the text field. **Shift+Enter** adds a
line. **Esc** cancels a drawing or form.

| Field | Default | Other choices |
| --- | --- | --- |
| Estado (`status`) | Pendiente (`pending`) | En proceso (`in_progress`), Resuelta (`resolved`) |
| Prioridad (`priority`) | Media (`medium`) | Alta (`high`), Baja (`low`) |

For **Elemento**, expand **Estilos CSS del elemento** to read the current
dimensions, colors, typography, spacing and borders. The inspector reports
unavailable CSS if it can't identify a unique target on this page. It never
infers styles from a rectangle or saves CSS in the annotation.

### Review and share

Drag the panel header or focus its handle and use the arrow keys.
**Minimizar panel** leaves a counter and keeps the tool, draft, pins and marks active.
Use **Restaurar panel** to reopen the list. **Cerrar** cancels an open draft.

Hover or focus a numbered pin to highlight its target. Click the pin or its
row, or press **Enter** or **Space** on either, to toggle the dashed mark.
Outlines stop moving when you enable reduced motion in your system settings.

Each saved row lists the ID, tool, target, time, status and priority. Open its
**Acciones** menu with a click or the up/down arrows. Use those arrows to
navigate and **Esc** to close. Menu actions don't toggle marks.

- **Editar** opens the saved instruction and fields. Saving keeps the target,
  ID, creation time, list position and mark visibility.
- **Copiar instrucciones** copies one readable instruction with the page URL,
  selector or coordinates, priority, status, available CSS and any image path.
- **Eliminar** asks before deleting that annotation and its attachment.

**Copiar JSON** copies the whole displayed array, including unsaved rows.
Neither copy action includes image bytes or sends data to an AI provider or
other external service. The overlay reports clipboard failures.
**Recargar** refreshes the saved rows. **Eliminar todas** asks before clearing
the entire queue, its attachments and any unsaved rows.

### Attach a screenshot

1. Click **Adjuntar captura** (or **Cambiar captura**) and choose what to share
   in the browser's permission prompt. The overlay takes one frame without
   audio and stops sharing. Alternatively, paste an image into the form.
2. Wait for the preview and check it for sensitive information. Choose
   **Guardar con imagen** to confirm the image and save the annotation to the
   local preview server in one step. **Enter** or **Ctrl+Enter** in the text
   field only focuses this button. Activate it to send the image.

**Quitar** removes the preview but keeps your draft. If you're replacing a
saved image, **Deshacer cambio** restores it. You can then use **Guardar** as
usual. **Cancelar** or **Esc** discards the entire draft.

Screen capture requires browser support and a secure context such as localhost.
If you cancel, deny permission or can't capture, paste an image or save without
one. Both the pasted file and the resulting PNG must fit within 5 MiB.
Images can be at most 4096 px per side and 10,000,000 pixels total.

## Notes storage

The default is `.feedback/pending.json` under the working directory, not
`--root`. A missing file means an empty queue. The server creates the parent
on first save and replaces the JSON file atomically. It accepts an array of
objects or a `{"notes":[...]}` wrapper. Unreadable or malformed storage causes
an error, not an empty result. The server won't overwrite it, even on clear.

Static GET and HEAD requests to `/.feedback/` return `404`. If you set
`--notes` to a file in a subdirectory of the site, reserve that entire directory
for reviews: the server hides it and its contents. At or above the site root,
only the notes file, its temporary files and `.annotate-images/` are protected
by the storage path checks, so unrelated site files stay visible.

After a replacement, deletion or clear, the server removes only managed images
no longer referenced by any annotation. A cleanup warning means the change
succeeded but an old file may remain. Check the notes and image directory
before removing anything manually. Don't repeat the mutation.

## Note schema

All coordinates are in **document space** (client coordinates plus the current
scroll offset), so notes survive scrolling.

```json
{
  "id": "n_1a2b3c",
  "tool": "select",
  "status": "pending",
  "priority": "medium",
  "note": "Increase the contrast of this heading.",
  "image": ".annotate-images/1234567890abcdef1234567890abcdef.png",
  "selector": "#hero-h",
  "tag": "h1",
  "text": "Streaming for local providers",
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
- The server assigns `id` and fills in `createdAt` if missing. It supplies
  `pending` and `medium` only for missing fields on creation or when reading
  older records. Reading never rewrites the file.
- `image` is optional. The server generates the filename. Resolve the path
  relative to the **notes file's directory**, not the site root.

## Agent workflow

1. Read the configured notes file or fetch the queue via the API. Agree on the
   pending items to tackle and check their priorities.
2. Use the page URL, selector or geometry and optional screenshot to find the
   target. Mark the item `in_progress` while you work.
3. Verify the change in the preview, then mark that item `resolved`. Leave
   unrelated annotations intact. Clearing also deletes attached images.

## HTTP API

Send UTF-8 `application/json` with `Content-Length` for requests with a body
unless attaching an image. The JSON limit is 1,000,000 bytes. Successful
requests return `200`.

| Method | Path | Request and result |
| --- | --- | --- |
| GET | `/_annotate/overlay.js` | Overlay script (`no-store`). |
| GET | `/_annotate/notes` | `{"notes":[...],"serverTime":"ISO timestamp"}` |
| POST | `/_annotate/notes` | One object, e.g. `{"note":"Increase contrast"}`, or `{"notes":[...]}` for a nonempty batch. Returns the saved object or `{"notes":[...]}` for the batch. |
| PATCH | `/_annotate/notes/{id}` | Send `original` and `changes`. Returns the updated object. |
| DELETE | `/_annotate/notes/{id}` | Send only `original`. Returns `{"deleted":true}`. |
| GET | `/_annotate/notes/{id}/image` | Linked PNG for one exact, unique ID (`image/png`, `no-store`). |
| POST | `/_annotate/notes/clear` | No body. Clears every record and returns `{"cleared":true}`. |

For PATCH and DELETE, send a JSON object whose `original` value is the **full
unchanged record** from GET, including defaults, any `image` and extra fields.
URL-encode its exact ID. PATCH also requires a nonempty `changes` object
containing only `note`, `status` or `priority`, e.g. `{"status":"resolved"}`.
Instructions must contain nonblank text. Use the field values listed under
[Use](#use).

For a single POST or PATCH with an attachment, set
`Content-Type: application/vnd.live-annotate.capture`. The body is **one line
of UTF-8 JSON** (the same request object, up to 1,000,000 bytes), **one LF byte**
(`0x0A`), then **raw PNG bytes** up to 5 MiB. Set `Content-Length` to the total.
Use a non-interlaced, 8-bit RGB or RGBA canvas PNG within the limits above.
No base64, multipart encoding or client-supplied image paths. A PNG on PATCH
replaces the attachment; JSON alone keeps it.

Errors return `{"error":"..."}`: `400` for invalid requests or oversized data,
`404` for missing records or unavailable images, `409` for stale snapshots or
duplicate IDs on PATCH or DELETE, and `500` for notes storage failures.
`X-Annotate-Cleanup: failed` on a `200` response signals the cleanup warning
described above.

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

## Tests

From this repository, run the suite against temporary sites and notes files:

```bash
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests
```

Add `-p test_server.py` for HTTP tests only. The browser workflow uses a
temporary headless Firefox profile and simulated screen sharing. It skips if
`firefox` isn't on `PATH`. With Node.js, check syntax using
`node --check overlay.js` and `node --check tests/overlay_browser.js`.

## Troubleshooting

- **Port already in use** — another preview is running; stop it or start with
  `--port 8789`.
- **Blank page or missing styles** — make sure you opened the `http://localhost`
  URL, not the `file://` path.
- **Overlay does not appear** — confirm the response contains
  `/_annotate/overlay.js` (`curl -s http://localhost:8788/ | grep _annotate`).
- **Can't load annotations** — check the notes path in the startup log, file
  permissions and JSON format. Fix the problem, then click **Recargar**.
- **New annotation failed without an attachment** — the overlay adds a local
  **Sin guardar** row and tries to copy the JSON. Use **Descargar JSON** to
  keep unsaved rows before leaving the page. **Recargar** keeps these rows
  in memory but doesn't save them.
- **Edit or image upload failed** — the draft stays open. If the preview is
  still there, retry with **Guardar con imagen**. The previous image stays in
  place until the replacement succeeds. A failed deletion leaves the row in place.
- **Conflict or missing record** — copy your draft text, cancel the edit and
  use **Recargar**. Compare the latest record before reapplying changes.
