# Live Annotate: annotation workflow

The user approved the revised spec and chose continuous execution of the plan below.
The goal is to revise an annotation and share enough local context to act on it without leaving the preview.

## User request and decisions

> adelante

> 1.
>
> recuerda para todo lo visual utilizar mis skills. y en el caso del texto utilizar humanizer

The user chose “Adjuntarla localmente (recomendado)” for capture and “Sí, con archivos separados” for storage.

User feedback on the draft:

```text
Conservar la identidad visual y las animaciones actuales.


esto no es del todo necsario
```

Use Impeccable and Design Taste for visual work within the overlay. No new dependencies or production site changes.
Use the current design as a reference. The overlay’s visual identity and motion may change where this improves usability.
The standalone Humanizer skill is unavailable. Apply `humanizer-zh` principles of clear, direct wording to Spanish copy.
Keep formal `usted` and use `anotación`, not `nota`. Keep the **Editar**/**Cerrar** mode toggle and **Alt+A** unchanged.

## Baseline before implementation

- `overlay.js`: `openForm` clears the text. `saveForm` posts a new record, and `handleSaveFailure` adds a local row.
  Reusing that failure path for edits would duplicate the annotation. A local save failure is not a workflow status.
- `wire` delegates row clicks and Enter/Space to `toggleMark`; pins use it too. `STATE.hiddenMarks` is keyed by ID.
  `setActive(false)` closes the form and hides pins and marks, so minimizing must be independent of mode.
- `server.py`: `normalize_note` generates a short ID and sets `pending`. `_post_notes` accepts single or bulk JSON up to 1,000,000 bytes.
  `read_notes` accepts a list or a `notes` wrapper. `write_notes` replaces the file atomically.
- `_is_protected_file` protects only the notes file when its parent is at or above the site root.
  A custom `--notes` path therefore needs an explicit guard for image storage.

## Acceptance criteria

1. **Manage one annotation.** Each saved row has a keyboard-accessible menu with **Editar** and **Eliminar**.
   Edit opens the existing draft form prefilled. Saving preserves ID, target, geometry, `createdAt`, list order and mark visibility.
   Confirm deletion of the annotation and its attached image, if any. Cancel leaves both intact.
   Menu actions never toggle marks. Row clicks, Enter/Space and pin activation still do.
2. **Move or minimize the panel.** Drag the header or use arrow keys on a labelled, focusable handle.
   Keep the panel within the viewport on movement, resize and restore. Header buttons do not start a drag.
   Minimize to a counter bar with a restore control. Keep annotation mode, tool, draft, pins and marks active.
   Keep the active selection clearly distinguishable from saved marks even without motion.
   Animations are optional. Respect `prefers-reduced-motion` and avoid pulse effects.
3. **Set status and priority.** Show both in the form and list. Save changes and show them after reload.
   Status: **Pendiente** (`pending`), **En proceso** (`in_progress`), **Resuelta** (`resolved`).
   Priority: **Alta** (`high`), **Media** (`medium`), **Baja** (`low`).
   Default missing fields to `pending` and `medium` on creation and legacy reads. Do not migrate files on read.
4. **Inspect an element.** For **Elemento**, a read-only disclosure shows computed dimensions, colors, typography, spacing and borders.
   Read the actual target on the current page. If it cannot be identified, report that CSS is unavailable.
   Never infer styles from a saved rectangle, show them for **Caja** or **Flecha**, or edit the page.
5. **Attach and share local context.** Only an explicit capture action requests browser screen-sharing permission.
   Offer image paste as a fallback. Preview either source before the user decides to attach it and save.
   Denial, cancellation or lack of browser support never blocks saving without an image.
   **Copiar instrucciones** copies readable text with page, target (selector or geometry), instruction, priority, status,
   available computed CSS and any relative image reference. Report clipboard failure. **Copiar JSON** still copies the notes array.
   Neither action sends data to an AI provider or other remote service.

## Data flow and failure handling

Keep `STATE.notes` as the displayed list and edit a separate copy in `STATE.draft`. Use `renderNotes` after server confirmation.
Replace the edited row in place or remove only the deleted row and its hidden-mark entry. Restore focus to a relevant control.
On edit failure keep the form and draft open for retry. On delete failure leave the row intact. Explain conflicts before retry.

Keep GET and single/bulk POST at `/_annotate/notes` and POST at `/_annotate/notes/clear` with their existing response shapes.
Add PATCH and DELETE at `/_annotate/notes/{id}`. Accept only editable fields and validate nonblank text and enum values.
Reject invalid input (400), missing records (404) and ambiguous or stale mutations (409) without changing storage.
Match the entire ID, never a prefix or list index. Under `_notes_lock`, check for collisions on creation, including within a batch,
and compare the original record with the current one before applying changes. Commit through atomic `write_notes`.

### Image privacy and lifetime

- Capture a single frame. Stop all media tracks immediately after capture or on any exit, including errors and late permission grants.
  Discard unused previews. Only send an approved image to the local preview server when saving.
- Bound upload bytes and pixel dimensions and validate PNG content on the server. Keep the existing JSON request limit.
  Store PNGs in a private managed directory beside the notes file (by default under `.feedback/`).
  Generate filenames on the server. Reject client paths. Store only a relative reference, never pixels in notes, exports or failure copies.
- Serve only the image linked to an exact, unique annotation ID via `GET /_annotate/notes/{id}/image` with `no-store`.
  Reject unsafe references and symlinks. Deny static GET and HEAD access to managed files, including temporary files and aliases,
  for default and custom `--notes` locations without hiding unrelated site files.
- Under `_notes_lock`, place the new image before committing its reference. If either write fails, preserve the previous record
  and image and remove only newly staged files. After replacement, deletion or clear, remove only owned files no longer referenced.
  Never sweep the directory. Report cleanup failures separately from a failed save.

## Verification scope

Use isolated temporary site and notes directories for every check. Never read, modify or clear real annotations.

- Server: exercise legacy list/wrapper reads, single and bulk creation, reload, updates, deletion and clear.
  Check invalid input, near-matching and duplicate IDs, concurrent changes, failed writes, malformed or oversized images,
  linked previews, path protection with custom roots and notes paths, and survival of unrelated files.
- Browser: check all three tools, menu focus and cancellation, draft recovery, row and pin toggles, shortcuts and both copy actions.
  Review narrow and wide viewports, keyboard movement, resizing, restore, reduced motion and missing CSS targets.
  Exercise permission denial, cancellation, paste, preview, save and track shutdown on success and error.

## Tracker

Work through the stages in order without pausing for approval or making commits. Record results after checking each stage.

| Task | Status | Evidence |
| --- | --- | --- |
| Agree on scope and design | Approved in conversation | User messages and storage choices above |
| Review revised spec | Approved | User: `si` |
| Review implementation plan | Approved | User: `Ejecución continua (recomendada)` |
| 1. Validate status and priority in Python and support edits and deletions by ID | Verified | 15 isolated HTTP tests passed, including concurrent edits and failed writes |
| 2. Update the form and row menu, then add panel movement and minimization | Verified | 16 isolated tests passed, including the headless Firefox workflow. Reviewed the form and menu at 940×600 and 320×360. |
| 3. Add the CSS inspector and **Copiar instrucciones** | Verified | 16 isolated tests passed, including all three tools, CSS availability, clipboard success and failure, JSON download and a relative image reference. |
| 4. Preview PNGs for user review and store approved attachments privately on the local machine | Verified | 25 isolated tests passed. Firefox covered capture, paste, approval, discard, retry and replacement. HTTP checks covered validation, private paths, rollback and cleanup. |
| 5. Update the README, run regression and browser checks, and request an independent review | Verified by regression tests | README updated. All 28 isolated tests passed, including Firefox, after fixes for both independent review blockers and the keyboard focus advisory. |

## Log

- 2026-12-16: Recorded the design agreed in conversation and the current code constraints. Written spec submitted for review.
- 2026-12-16: Clarified that the overlay’s visual identity and motion may change. Written spec still awaits approval.
- 2026-12-16: The user approved the revised spec and the five-stage plan. Recorded both decisions before implementation.
- 2026-12-16: Stage 1. `PYTHONDONTWRITEBYTECODE=1 python3 -m unittest discover -s tests` first ran 12 tests and reported 19 failures including subtests. All 15 tests passed after adding checks for legacy edits, JSON validation and the request size limit. Tests used temporary directories and loopback ports. `git diff --check` and separate whitespace checks for this spec and `tests/test_server.py` passed.
- 2026-12-16: Stage 2. Firefox first reported `Missing row menu` against the baseline. All 16 tests then passed in a temporary working directory, including menu focus and cancellation, row and pin toggles, pointer and keyboard movement, draft preservation, edits, conflicts, local recovery and deletion. `node --check` passed for both scripts and `git diff --check` passed.
- 2026-12-16: Stage 3. Firefox first reported `Missing CSS disclosure`. It also caught the selection tool intercepting a JSON download on a page with no body margin. After both fixes all 16 tests passed, including missing, ambiguous and wrong-page targets. Checked Firefox screenshots at 1000×800, 390×844 and 320×400. `node --check` passed for both scripts and `git diff --check` passed.
- 2026-12-16: Stage 4. The first run reported 9 failures and 1 error across 23 tests, including `Missing explicit capture control`. All 25 tests passed after implementation and two more checks for aliases and the JSON limit. Firefox used a temporary profile, simulated permission decisions and a canvas video stream. Checked track shutdown on success, playback failure, Escape and late permission. Reviewed the form at 940×650, 390×844 and 320×400. `node --check` passed for both scripts and `git diff --check` passed.
- 2026-12-16: Stage 5. Before the compatibility fix, the parent session ran all 25 tests from a disposable working directory. They passed, as did `node --check` for both scripts and `git diff --check`. `impeccable detect --json --changed` returned `[]`. Reviewed synthetic Firefox sessions at 960×650, 390×600 and 320×400. No physical touchscreen or native screen picker was tested.
- 2026-12-16: Comparing against HEAD showed that `--notes private-reviews/notes.json` no longer protected the sibling `archive.json` inside the site. The new HTTP test reproduced 12 unexpected `200` responses across GET and HEAD. Restored the directory guard and checked resolved directories before opening their index. All 25 isolated server tests then passed, including linked paths and public files. Updated the README and checked its schema example, field values and capture media type against the server. `git diff --check` passed and `git status --short -uall` showed no new paths. Final independent review is pending.
- 2026-12-16: Stage 5. Independent review found two blockers. The server now blocks static access through hard links to managed PNGs even after capture metadata is removed and warns when it skips cleanup. A centered 8 px minimum for thin drawing highlights keeps horizontal and vertical arrows visible without changing stored geometry. Reload and clear now restore keyboard focus unless the user moved it elsewhere. The parent session inspected the fixes and reran all 28 tests in a fresh temporary directory. All passed, including Firefox. `node --check` passed for both scripts and `git diff --check` passed.
