/* Live annotation overlay for the redesign preview.
 *
 * Injected at request time by tools/annotate/server.py. Vanilla JS, no
 * dependencies. Everything lives in a shadow root so page styles never leak
 * into the overlay and the overlay never leaks into the page.
 */
(function () {
  "use strict";

  try {
    if (window.top !== window.self) return;
    if (document.getElementById("memo-annotate-host")) return;
  } catch (error) {
    return;
  }

  var STATE = {
    active: false,
    tool: "select",
    notes: [],
    failed: [],
    draft: null,
    original: null,
    capture: null,
    busy: false,
    menu: null,
    drawing: null,
    formOpen: false,
    hoverEl: null,
    hiddenMarks: Object.create(null)
  };

  var host = null;
  var shadow = null;
  var refs = {};

  var CSS_TEXT = [
    ".ma-root, .ma-root * { box-sizing: border-box; }",
    ".ma-root {",
    '  font-family: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;',
    "  font-size: 13px; line-height: 1.35; color: #0c2b2f;",
    "  -webkit-font-smoothing: antialiased; color-scheme: light;",
    "}",
    "[hidden] { display: none !important; }",
    "button, select { font: inherit; color: inherit; }",
    ".ma-root :focus-visible { outline: 2px solid #0c3b42; outline-offset: 1px; }",
    ".ma-root :disabled { opacity: .6; cursor: default; }",
    ".ma-toggle {",
    "  position: fixed; right: 16px; bottom: 16px; z-index: 5;",
    "  display: inline-flex; align-items: center; gap: 7px;",
    "  padding: 9px 15px; border-radius: 999px;",
    "  border: 1px solid rgba(255,255,255,.16);",
    "  background: #0c3b42; color: #f4fbfa; font-weight: 600;",
    "  letter-spacing: .01em; cursor: pointer; pointer-events: auto;",
    "  box-shadow: 0 8px 24px rgba(4,30,34,.28);",
    "}",
    ".ma-toggle:hover { background: #0f4a53; }",
    ".ma-toggle:focus-visible { outline: 2px solid #8fe3d6; outline-offset: 2px; }",
    ".ma-toggle::before {",
    "  content: ''; width: 8px; height: 8px; border-radius: 50%;",
    "  background: #8fe3d6; box-shadow: 0 0 0 3px rgba(143,227,214,.22);",
    "}",
    ".ma-panel {",
    "  position: fixed; right: 16px; bottom: 62px; z-index: 5;",
    "  width: 336px; max-width: calc(100vw - 24px);",
    "  max-height: min(calc(100vh - 74px), 560px); display: flex; flex-direction: column;",
    "  background: #fff; color: #0c2b2f;",
    "  border: 1px solid #d6e4e2; border-radius: 14px;",
    "  box-shadow: 0 18px 48px rgba(4,30,34,.22);",
    "  overflow: hidden; pointer-events: auto;",
    "}",
    ".ma-panel__head {",
    "  display: flex; align-items: center; justify-content: space-between;",
    "  padding: 4px 8px; gap: 6px; border-bottom: 1px solid #e4eeec; background: #f6fbfa;",
    "  touch-action: none; user-select: none; cursor: grab;",
    "}",
    ".ma-handle { flex: 1; display: flex; align-items: center; gap: 8px; min-height: 36px; border-radius: 6px; }",
    ".ma-panel__head:active { cursor: grabbing; }",
    ".ma-panel__head strong { font-size: 14px; }",
    ".ma-panel.is-minimized { width: 224px; }",
    ".ma-panel.is-minimized > :not(.ma-panel__head), .ma-panel:not(.is-minimized) .ma-restore { display: none; }",
    ".ma-icon { display: grid; place-items: center; width: 34px; height: 34px; border: 0; border-radius: 7px; padding: 0; background: transparent; cursor: pointer; }",
    ".ma-icon:hover, .ma-icon[aria-expanded=true].ma-menu-btn, .ma-menu button:hover { background: #e1f0ee; }",
    ".ma-count {",
    "  min-width: 20px; padding: 1px 7px; border-radius: 999px;",
    "  background: #0c3b42; color: #fff; font-size: 11px; text-align: center;",
    "}",
    ".ma-tools { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; padding: 10px 12px 4px; }",
    ".ma-tool {",
    "  padding: 7px 6px; border-radius: 8px; border: 1px solid #d6e4e2;",
    "  background: #fff; color: #0c2b2f; font-weight: 500; cursor: pointer;",
    "  pointer-events: auto;",
    "}",
    ".ma-tool:hover { background: #f0f7f6; }",
    ".ma-tool.is-on { background: #0c3b42; border-color: #0c3b42; color: #fff; }",
    ".ma-tool:focus-visible, .ma-actions button:focus-visible, .ma-form button:focus-visible {",
    "  outline: 2px solid #0c3b42; outline-offset: 2px;",
    "}",
    ".ma-hint { margin: 2px 14px 8px; color: #4d6d70; font-size: 12px; }",
    ".ma-list {",
    "  flex: 1 1 auto; overflow-y: auto; padding: 4px 8px 8px;",
    "  display: flex; flex-direction: column; gap: 6px; min-height: 44px;",
    "}",
    ".ma-empty { padding: 12px; color: #4d6d70; font-size: 12px; text-align: center; }",
    ".ma-item {",
    "  border: 1px solid #e4eeec; border-radius: 9px; padding: 7px 9px; background: #fbfdfd;",
    "}",
    ".ma-item { cursor: pointer; }",
    ".ma-item:hover { background: #f4f9f8; }",
    ".ma-item:focus-visible { outline: 2px solid #0c3b42; outline-offset: 1px; }",
    ".ma-item.is-mark-hidden { border: 1px dashed #749395; }",
    ".is-mark-hidden .ma-item__num { background: #fff; color: #0c3b42; border: 1px solid; }",
    ".ma-menu-btn { margin: -4px -4px -4px 0; flex-shrink: 0; }",
    ".ma-menu { display: grid; margin: 6px 0; padding: 4px; background: #fff; border: 1px solid #cfe1df; border-radius: 8px; cursor: default; }",
    ".ma-menu button { text-align: left; cursor: pointer; padding: 8px; border: 0; border-radius: 5px; background: transparent; }",
    ".ma-menu .ma-danger { color: #a3221a; }",
    ".ma-item__top { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }",
    ".ma-item__num {",
    "  width: 18px; height: 18px; border-radius: 50%; background: #0c3b42; color: #fff;",
    "  font-size: 10px; font-weight: 600; display: inline-flex; align-items: center;",
    "  justify-content: center; flex: 0 0 auto;",
    "}",
    ".ma-item__tool { font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }",
    ".ma-item__id { margin-left: auto; color: #4d6d70; font: 11px ui-monospace, monospace; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".ma-item__sel {",
    "  color: #356063; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;",
    "  font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;",
    "}",
    ".ma-item__note { margin-top: 4px; overflow-wrap: anywhere; }",
    ".ma-item__meta { display: flex; flex-wrap: wrap; gap: 4px 10px; margin-top: 6px; color: #356063; font-size: 12px; }",
    ".ma-item__time { margin-left: auto; font-variant-numeric: tabular-nums; }",
    ".ma-actions { display: flex; gap: 6px; padding: 9px 12px 12px; border-top: 1px solid #e4eeec; }",
    ".ma-actions button {",
    "  flex: 1 1 auto; padding: 7px 6px; border-radius: 8px; border: 1px solid #d6e4e2;",
    "  background: #fff; color: #0c2b2f; font-size: 12px; cursor: pointer; pointer-events: auto;",
    "}",
    ".ma-actions button:hover { background: #f0f7f6; }",
    ".ma-actions .ma-danger { color: #a3221a; border-color: #f0c9c5; }",
    ".ma-actions .ma-danger:hover { background: #fdf2f1; }",
    ".ma-warn { margin: 0 12px 10px; padding: 9px 10px; border-radius: 9px; background: #fff6e8; border: 1px solid #f1d9ad; }",
    ".ma-warn p { margin: 0 0 7px; font-size: 12px; color: #6b4a12; }",
    ".ma-warn button { padding: 5px 9px; border-radius: 7px; border: 1px solid #d9b970; background: #fff; cursor: pointer; pointer-events: auto; }",
    ".ma-pins { position: absolute; top: 0; left: 0; width: 0; height: 0; }",
    ".ma-marks { position: absolute; top: 0; left: 0; width: 0; height: 0; pointer-events: none; }",
    ".ma-mark:not(.ma-arrow) {",
    "  position: absolute; z-index: 1; border-radius: 4px;",
    "  background: rgba(217,130,43,.06); pointer-events: none;",
    "}",
    ".ma-ants {",
    "  position: absolute; inset: 0; display: block; width: 100%; height: 100%;",
    "  overflow: visible; pointer-events: none;",
    "}",
    ".ma-ants-rect { fill: none; stroke-width: 2; }",
    ".ma-mark .ma-ants-rect {",
    "  stroke: #d9822b; stroke-dasharray: 7 7;",
    "  animation: ma-ants 1.1s linear infinite;",
    "}",
    ".ma-highlight .ma-ants-rect { stroke: #0c8f83; }",
    ".ma-highlight.is-selected .ma-ants-rect {",
    "  stroke-width: 3; stroke-dasharray: 11 3;",
    "  animation: ma-ants 1.1s linear infinite;",
    "}",
    "@keyframes ma-ants {",
    "  to { stroke-dashoffset: -14; }",
    "}",
    ".ma-pin {",
    "  position: absolute; transform: translate(-50%, -50%);",
    "  width: 24px; height: 24px; border-radius: 50%; border: 2px solid #fff;",
    "  background: #a3510e; color: #fff; font-size: 11px; font-weight: 700;",
    "  display: inline-flex; align-items: center; justify-content: center;",
    "  cursor: pointer; pointer-events: auto; z-index: 4;",
    "  box-shadow: 0 3px 10px rgba(4,30,34,.32);",
    "}",
    ".ma-pin:hover { background: #873f08; }",
    ".ma-pin.is-mark-hidden { background: #fff; border-color: #a3510e; color: #873f08; }",
    ".ma-pin:focus-visible { outline: 2px solid #0c3b42; outline-offset: 2px; }",
    ".ma-draw { position: fixed; inset: 0; z-index: 3; pointer-events: none; display: none; }",
    ".ma-draw.is-on { display: block; }",
    ".ma-draw svg { width: 100%; height: 100%; }",
    ".ma-draw .ma-box { fill: rgba(12,59,66,.08); stroke: #0c3b42; stroke-width: 1.5; stroke-dasharray: 5 4; }",
    ".ma-draw .ma-line { stroke: #0c3b42; stroke-width: 2; }",
    ".ma-draw .ma-head { fill: #0c3b42; }",
    ".ma-arrow { position: absolute; z-index: 3; pointer-events: none; color: #0c8f83; }",
    ".ma-arrow.ma-mark { z-index: 1; color: #d9822b; }",
    ".ma-arrow .ma-line { stroke: currentColor; stroke-width: 2; }",
    ".ma-arrow .ma-head { fill: currentColor; }",
    ".ma-arrow .ma-dashed { stroke-dasharray: 11 3; animation: ma-ants 1.1s linear infinite; }",
    ".ma-highlight {",
    "  position: fixed; z-index: 3; display: none; pointer-events: none;",
    "  background: rgba(12,143,131,.08);",
    "  border-radius: 3px; box-shadow: 0 0 0 1px rgba(255,255,255,.7) inset;",
    "}",
    "@media (prefers-reduced-motion: reduce) {",
    "  .ma-highlight.is-selected .ma-ants-rect, .ma-mark .ma-ants-rect, .ma-arrow .ma-dashed { animation: none; }",
    "}",
    ".ma-highlight__label {",
    "  position: absolute; top: -21px; left: -2px; padding: 2px 6px; border-radius: 5px;",
    "  background: #0c3b42; color: #fff; font-size: 10px; font-family: ui-monospace, monospace;",
    "  white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis;",
    "}",
    ".ma-form {",
    "  position: fixed; z-index: 6; width: 320px; max-width: calc(100vw - 24px);",
    "  max-height: calc(100vh - 74px); overflow-y: auto; overscroll-behavior: contain;",
    "  background: #fff; color: #0c2b2f; border: 1px solid #cfe1df; border-radius: 12px;",
    "  box-shadow: 0 18px 50px rgba(4,30,34,.3); padding: 10px 12px 12px; pointer-events: auto;",
    "}",
    ".ma-form__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }",
    ".ma-form__tool { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }",
    ".ma-form__close {",
    "  width: 34px; height: 34px; border-radius: 6px; border: 1px solid transparent;",
    "  background: transparent; color: #4d6d70; font-size: 16px; line-height: 1; cursor: pointer;",
    "  pointer-events: auto;",
    "}",
    ".ma-form__close:hover { background: #f0f7f6; }",
    ".ma-form__target {",
    "  margin-bottom: 7px; padding: 4px 7px; border-radius: 6px; background: #f4f9f8;",
    "  color: #356063; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;",
    "  font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;",
    "}",
    ".ma-form__text {",
    "  width: 100%; resize: vertical; min-height: 64px; padding: 8px 9px;",
    "  border: 1px solid #cfe1df; border-radius: 8px; font: inherit; font-size: 13px;",
    "  color: #0c2b2f; background: #fff; pointer-events: auto;",
    "}",
    ".ma-form__text:focus { outline: 2px solid #0c3b42; outline-offset: 1px; border-color: #0c3b42; }",
    ".ma-form__text.is-invalid { border-color: #c0392b; }",
    ".ma-form__foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }",
    ".ma-form__text::placeholder { color: #4d6d70; opacity: 1; }",
    ".ma-fields { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; margin: 8px 0 12px; }",
    ".ma-fields label { font-weight: 600; }",
    ".ma-fields select { display: block; width: 100%; margin-top: 4px; padding: 7px; border: 1px solid #8aa6a5; border-radius: 7px; background: #fff; font-weight: 400; }",
    ".ma-inspector summary { padding: 8px 0; color: #24595a; font-weight: 600; cursor: pointer; }",
    ".ma-inspector summary:hover { text-decoration: underline; text-underline-offset: 3px; }",
    ".ma-inspector pre { margin: 0; padding: 9px; border-radius: 6px; background: #f4f9f8; font: 12px/1.55 ui-monospace, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }",
    ".ma-capture { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 6px 0 12px; }",
    ".ma-capture img { width: 100%; max-height: min(28vh, 180px); object-fit: contain; background: #f4f9f8; border-radius: 6px; }",
    ".ma-capture .ma-btn, .ma-form.is-reviewing .ma-form__foot .ma-btn { padding-inline: 9px; }",
    ".ma-form .ma-btn:not(.ma-btn--primary):hover { background: #f0f7f6; }",
    ".ma-capture [role=status] { flex: 1 1 112px; }",
    ".ma-form:not(.is-reviewing) .ma-capture img { order: -1; }",
    ".ma-form.is-reviewing .ma-capture [role=status] { color: #0c2b2f; font-weight: 600; font-size: 13px; }",
    ".ma-form.is-reviewing .ma-form__foot { justify-content: flex-end; flex-wrap: wrap; }",
    ".ma-form.is-reviewing .ma-form__foot .ma-btn--primary { flex-grow: 1; }",
    ".ma-error { color: #a3221a; margin: 8px 0; }",
    ".ma-form__hint { color: #4d6d70; font-size: 12px; }",
    ".ma-btn { padding: 7px 13px; border-radius: 8px; border: 1px solid #cfe1df; background: #fff; cursor: pointer; pointer-events: auto; }",
    ".ma-btn--primary { background: #0c3b42; border-color: #0c3b42; color: #fff; font-weight: 600; }",
    ".ma-btn--primary:hover { background: #0f4a53; }",
    "@media (pointer: coarse) {",
    "  .ma-root button:not(.ma-pin), .ma-root select, .ma-handle, .ma-inspector summary { min-height: 44px; min-width: 44px; }",
    "  .ma-root textarea, .ma-root select { font-size: 16px; }",
    "}",
    "@media (max-height: 460px) {",
    "  .ma-panel { display: block; overflow-y: auto; overscroll-behavior: contain; }",
    "  .ma-panel__head { position: sticky; top: 0; z-index: 1; }",
    "  .ma-panel * { scroll-margin-top: 58px; }",
    "}",
    ".ma-toast {",
    "  position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 7;",
    "  width: max-content; max-width: min(420px, calc(100vw - 32px)); padding: 8px 14px; border-radius: 10px;",
    "  background: #0c3b42; color: #f4fbfa; font-size: 12px; pointer-events: none;",
    "  box-shadow: 0 8px 24px rgba(4,30,34,.28);",
    "}",
    ".ma-toast.is-warn { background: #7a4a12; }"
  ].join("\n");

  var MARKUP = [
    '<div class="ma-root" lang="es">',
    '  <template id="ma-row-actions">',
    '    <button type="button" class="ma-icon ma-menu-btn" data-action="menu" aria-haspopup="menu" aria-expanded="false" title="Acciones">',
    '      <svg aria-hidden="true" width="18" height="18" viewBox="0 0 18 18" fill="currentColor"><circle cx="3" cy="9" r="1.6"/><circle cx="9" cy="9" r="1.6"/><circle cx="15" cy="9" r="1.6"/></svg>',
    '    </button>',
    '    <div class="ma-menu" role="menu" aria-label="Acciones" hidden>',
    '      <button type="button" role="menuitem" data-action="edit">Editar</button>',
    '      <button type="button" role="menuitem" data-action="instructions">Copiar instrucciones</button>',
    '      <button type="button" role="menuitem" class="ma-danger" data-action="delete">Eliminar</button>',
    '    </div>',
    '  </template>',
    '  <div class="ma-pins" aria-live="polite" hidden></div>',
    '  <div class="ma-marks" aria-hidden="true" hidden></div>',
    '  <div class="ma-draw" aria-hidden="true">',
    '    <svg xmlns="http://www.w3.org/2000/svg">',
    '      <rect class="ma-box" x="0" y="0" width="0" height="0" rx="2"></rect>',
    '      <line class="ma-line" x1="0" y1="0" x2="0" y2="0"></line>',
    '      <polygon class="ma-head" points="0,0 0,0 0,0"></polygon>',
    "    </svg>",
    "  </div>",
    '  <div class="ma-highlight" aria-hidden="true"><svg class="ma-ants" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect class="ma-ants-rect" x="1" y="1" rx="3" ry="3"></rect></svg><span class="ma-highlight__label"></span></div>',
    '  <button type="button" class="ma-toggle" aria-label="Activar el modo de anotación" title="Activar el modo de anotación (Alt+A)">Editar</button>',
    '  <div class="ma-panel" hidden>',
    '    <div class="ma-panel__head">',
    '      <div class="ma-handle" role="group" tabindex="0" aria-label="Mover panel con las flechas" title="Arrastre el panel o use las flechas">',
    '        <svg aria-hidden="true" width="16" height="18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M5 4h0m6 0h0M5 9h0m6 0h0M5 14h0m6 0h0"/></svg>',
    '        <strong>Anotaciones</strong><span class="ma-count">0</span>',
    '      </div>',
    '      <button type="button" class="ma-icon" data-action="minimize" aria-expanded="true" aria-label="Minimizar panel" title="Minimizar panel">',
    '        <svg aria-hidden="true" width="18" height="18" stroke="currentColor" stroke-width="2"><path d="M3 9h12"/><path class="ma-restore" d="M9 3v12"/></svg>',
    '      </button>',
    '    </div>',
    '    <div class="ma-tools" role="group" aria-label="Herramientas de anotación">',
    '      <button type="button" class="ma-tool" data-tool="select" aria-label="Herramienta elemento" title="Seleccionar un elemento" aria-pressed="true">Elemento</button>',
    '      <button type="button" class="ma-tool" data-tool="box" aria-label="Herramienta caja" title="Dibujar un rectángulo" aria-pressed="false">Caja</button>',
    '      <button type="button" class="ma-tool" data-tool="arrow" aria-label="Herramienta flecha" title="Dibujar una flecha" aria-pressed="false">Flecha</button>',
    "    </div>",
    '    <p class="ma-hint">Seleccione un elemento.</p>',
    '    <div class="ma-list" role="list"></div>',
    '    <div class="ma-actions">',
    '      <button type="button" data-action="copy" aria-label="Copiar JSON de las anotaciones" title="Copiar todas las anotaciones como JSON">Copiar JSON</button>',
    '      <button type="button" data-action="reload" aria-label="Recargar anotaciones" title="Recargar las anotaciones desde el servidor">Recargar</button>',
    '      <button type="button" data-action="clear" class="ma-danger" aria-label="Eliminar todas las anotaciones" title="Eliminar todas las anotaciones">Eliminar todas</button>',
    "    </div>",
    '    <div class="ma-warn" hidden>',
    "      <p>Hay anotaciones sin guardar. Descargue el JSON para conservarlas.</p>",
    '      <button type="button" data-action="download" aria-label="Descargar anotaciones como JSON" title="Descargar las anotaciones como JSON">Descargar JSON</button>',
    "    </div>",
    "  </div>",
    '  <div class="ma-form" hidden role="dialog" aria-label="Nueva anotación">',
    '    <div class="ma-form__head"><span class="ma-form__tool">Elemento</span><button type="button" class="ma-form__close" data-action="cancel" aria-label="Cancelar la anotación" title="Cancelar (Esc)">&times;</button></div>',
    '    <div class="ma-form__target"></div>',
    '    <textarea class="ma-form__text" rows="3" placeholder="Escriba una instrucción…" aria-label="Instrucción de la anotación"></textarea>',
    '    <div class="ma-fields">',
    '      <label>Estado<select name="status"><option value="pending">Pendiente</option><option value="in_progress">En proceso</option><option value="resolved">Resuelta</option></select></label>',
    '      <label>Prioridad<select name="priority"><option value="high">Alta</option><option value="medium">Media</option><option value="low">Baja</option></select></label>',
    '    </div>',
    '    <details class="ma-inspector" hidden><summary>Estilos CSS del elemento</summary><pre></pre></details>',
    '    <div class="ma-capture">',
    '      <button type="button" class="ma-btn" data-action="capture">Adjuntar captura</button>',
    '      <span class="ma-form__hint" role="status"></span>',
    '      <button type="button" class="ma-btn" data-action="discard" hidden>Quitar</button>',
    '      <img alt="Vista previa de la captura" hidden>',
    '      <span id="ma-replacement" class="ma-form__hint" hidden>Al guardar, se reemplazará la imagen anterior.</span>',
    '    </div>',
    '    <p class="ma-error" role="alert" hidden></p>',
    '    <div class="ma-form__foot">',
    '      <span class="ma-form__hint">Enter: guardar · Esc: cancelar</span>',
    '      <button type="button" class="ma-btn" data-action="cancel" hidden>Cancelar</button>',
    '      <button type="button" class="ma-btn ma-btn--primary" data-action="save" title="Guardar (Enter)">Guardar</button>',
    '    </div>',
    "  </div>",
    '  <div class="ma-toast" role="status" aria-live="polite" hidden></div>',
    "</div>"
  ].join("\n");

  // ---------------------------------------------------------------------
  // Small helpers
  // ---------------------------------------------------------------------

  function q(selector) {
    return shadow.querySelector(selector);
  }

  function qa(selector) {
    return Array.prototype.slice.call(shadow.querySelectorAll(selector));
  }

  function truncate(value, max) {
    var text = String(value == null ? "" : value).trim();
    if (text.length > max) text = text.slice(0, max);
    return text;
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === "function") {
      return window.CSS.escape(value);
    }
    return String(value).replace(/[^a-zA-Z0-9_-]/g, function (ch) {
      return "\\" + ch;
    });
  }

  function scrollLeft() {
    return window.scrollX || window.pageXOffset || 0;
  }

  function scrollTop() {
    return window.scrollY || window.pageYOffset || 0;
  }

  function viewportInfo() {
    return {
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
      scrollY: scrollTop()
    };
  }

  function pageRectFromClient(left, top, width, height) {
    return {
      x: left + scrollLeft(),
      y: top + scrollTop(),
      w: width,
      h: height
    };
  }

  function elementPageRect(el) {
    var rect = el.getBoundingClientRect();
    return pageRectFromClient(rect.left, rect.top, rect.width, rect.height);
  }

  function segment(el) {
    var tag = (el.tagName || "").toLowerCase();
    var classes = "";
    if (el.classList && el.classList.length) {
      classes = "." + Array.prototype.slice
        .call(el.classList, 0, 2)
        .map(cssEscape)
        .join(".");
    }
    var index = 1;
    var sibling = el;
    while ((sibling = sibling.previousElementSibling)) {
      if (sibling.tagName === el.tagName) index += 1;
    }
    return tag + classes + ":nth-of-type(" + index + ")";
  }

  function cssPath(el) {
    if (!el || el.nodeType !== 1) return null;
    if (el.id) return "#" + cssEscape(el.id);

    var ancestor = el.parentElement;
    while (ancestor && ancestor !== document.documentElement) {
      if (ancestor.id) break;
      ancestor = ancestor.parentElement;
    }
    if (ancestor && ancestor.id) {
      var parts = [];
      var node = el;
      while (node && node !== ancestor) {
        parts.unshift(segment(node));
        node = node.parentElement;
      }
      parts.unshift("#" + cssEscape(ancestor.id));
      return parts.join(" > ");
    }

    var tail = [];
    var current = el;
    var depth = 0;
    while (
      current &&
      current.nodeType === 1 &&
      current !== document.documentElement &&
      depth < 8
    ) {
      tail.unshift(segment(current));
      depth += 1;
      current = current.parentElement;
    }
    return tail.join(" > ");
  }

  function sectionOf(el) {
    try {
      var section = el.closest && el.closest("section[id]");
      return section ? section.id : null;
    } catch (error) {
      return null;
    }
  }

  function describe(el) {
    if (!el) return "";
    var tag = (el.tagName || "").toLowerCase();
    var id = el.id ? "#" + el.id : "";
    var cls = "";
    if (el.classList && el.classList.length) {
      cls = "." + Array.prototype.slice.call(el.classList, 0, 2).join(".");
    }
    return tag + id + cls;
  }

  function toolLabel(tool) {
    if (tool === "box") return "Caja";
    if (tool === "arrow") return "Flecha";
    return "Elemento";
  }

  function targetLabel(note) {
    if (!note) return "";
    if (note.selector) return note.selector;
    if (note.arrow) return "Flecha";
    if (note.rect) {
      return (
        "Caja " +
        Math.round(note.rect.w || 0) +
        "×" +
        Math.round(note.rect.h || 0)
      );
    }
    return "Sin elemento de destino";
  }

  function noteTime(note) {
    if (!note || !note.createdAt) return "";
    try {
      return new Date(note.createdAt).toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit"
      });
    } catch (error) {
      return "";
    }
  }

  // ---------------------------------------------------------------------
  // Overlay awareness
  // ---------------------------------------------------------------------

  function isOverlayEvent(event) {
    try {
      if (!event) return false;
      var path =
        typeof event.composedPath === "function" ? event.composedPath() : [];
      if (path.indexOf(host) !== -1) return true;
      if (event.target === host) return true;
      var target = event.target;
      if (target && target.getRootNode && target.getRootNode() === shadow) {
        return true;
      }
    } catch (error) {
      /* ignore */
    }
    return false;
  }

  function pageElementAt(x, y) {
    var elements;
    try {
      elements = document.elementsFromPoint(x, y);
    } catch (error) {
      return null;
    }
    for (var i = 0; i < elements.length; i += 1) {
      var el = elements[i];
      if (!el) continue;
      if (el === host) continue;
      if (host.contains && host.contains(el)) continue;
      var root = el.getRootNode && el.getRootNode();
      if (root && root.host) continue;
      return el;
    }
    return null;
  }

  // ---------------------------------------------------------------------
  // Highlighting
  // ---------------------------------------------------------------------

  function findTarget(note) {
    if (note.tool !== "select" || !note.selector || !note.url) return null;
    try {
      if (new URL(note.url, location.href).href !== location.href) return null;
      var matches = document.querySelectorAll(note.selector);
      if (matches.length !== 1 || matches[0] === host) return null;
      var el = matches[0];
      return !note.tag || el.localName === note.tag ? el : null;
    } catch (error) {
      return null;
    }
  }

  function computedCss(note) {
    if (note.tool !== "select") return "";
    var el = findTarget(note);
    if (!el) return "CSS no disponible: no se pudo identificar el elemento en esta página.";
    var style = getComputedStyle(el);
    var fields = [
      "width", "height", "color", "background-color", "font-family", "font-size",
      "font-weight", "line-height", "letter-spacing", "margin", "padding", "gap",
      "border-radius"
    ];
    // A shorthand border can be empty when the sides differ.
    fields = fields.concat(style.border ? ["border"] :
      ["border-top", "border-right", "border-bottom", "border-left"]);
    return fields.map(function (name) {
      return name + ": " + style.getPropertyValue(name) + ";";
    }).join("\n");
  }

  function updateInspector() {
    if (!STATE.draft) return;
    refs.inspector.hidden = STATE.draft.tool !== "select";
    refs.inspector.querySelector("pre").textContent = computedCss(STATE.draft);
  }

  function showHighlightRect(rect, selected) {
    if (!refs.highlight) return;
    if (refs.arrowHighlight) clearHighlight();
    refs.highlight.style.display = "block";
    refs.highlight.style.left = rect.left + "px";
    refs.highlight.style.top = rect.top + "px";
    refs.highlight.style.width = Math.max(0, rect.width) + "px";
    refs.highlight.style.height = Math.max(0, rect.height) + "px";
    refs.highlight.classList.toggle("is-selected", !!selected);
    if (refs.highlightAntsRect) {
      refs.highlightAntsRect.setAttribute(
        "width",
        String(Math.max(0, rect.width - 2))
      );
      refs.highlightAntsRect.setAttribute(
        "height",
        String(Math.max(0, rect.height - 2))
      );
    }
  }

  function showHighlightForElement(el, selected) {
    var rect = el.getBoundingClientRect();
    showHighlightRect(
      {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height
      },
      selected
    );
    if (refs.highlightLabel) {
      refs.highlightLabel.textContent = describe(el);
      refs.highlightLabel.style.display = "block";
    }
  }

  function clearHighlight() {
    STATE.hoverEl = null;
    if (refs.arrowHighlight) {
      refs.arrowHighlight.remove();
      refs.arrowHighlight = null;
      var saved = q(".ma-mark.ma-arrow[hidden]");
      if (saved) saved.removeAttribute("hidden");
    }
    if (refs.highlight) {
      refs.highlight.style.display = "none";
      refs.highlight.classList.remove("is-selected");
    }
    if (refs.highlightLabel) refs.highlightLabel.style.display = "none";
  }

  function displayBounds(note) {
    var rect = note.rect;
    if (!rect || (note.tool !== "arrow" && note.tool !== "box") ||
        !(rect.w > 0 || rect.h > 0) || (rect.w >= 8 && rect.h >= 8)) return rect;
    // Leave room for the inset stroke without changing the drawing or its pin.
    var w = Math.max(8, rect.w);
    var h = Math.max(8, rect.h);
    return { x: rect.x - (w - rect.w) / 2, y: rect.y - (h - rect.h) / 2, w: w, h: h };
  }

  function highlightNote(note, selected) {
    if (!note || STATE.formOpen) return;
    if (hasArrow(note)) {
      clearHighlight();
      refs.arrowHighlight = arrowSvg(note.arrow);
      refs.arrowHighlight.dataset.index = String(STATE.notes.indexOf(note));
      refs.arrowHighlight.classList.toggle("is-selected", !!selected);
      refs.marks.after(refs.arrowHighlight);
      // Use the pin's index: legacy notes may not have a unique ID.
      var saved = q('.ma-mark.ma-arrow[data-index="' + refs.arrowHighlight.dataset.index + '"]');
      if (saved) saved.setAttribute("hidden", "");
      return;
    }
    var el = findTarget(note);
    if (el) {
      showHighlightForElement(el, selected);
      return;
    }
    var rect = displayBounds(note);
    if (rect) {
      showHighlightRect({
        left: rect.x - scrollLeft(),
        top: rect.y - scrollTop(),
        width: rect.w,
        height: rect.h
      }, selected);
    }
  }

  // ---------------------------------------------------------------------
  // Drawing layer
  // ---------------------------------------------------------------------

  function showDraw() {
    if (refs.draw) refs.draw.classList.add("is-on");
  }

  function hideDraw() {
    if (refs.draw) refs.draw.classList.remove("is-on");
  }

  function hasArrow(note) {
    var a = note.arrow;
    return (!note.tool || note.tool === "arrow") && a &&
      [a.x1, a.y1, a.x2, a.y2].every(Number.isFinite) && (a.x1 !== a.x2 || a.y1 !== a.y2);
  }

  function setArrowShape(line, head, x1, y1, x2, y2) {
    line.setAttribute("x1", x1);
    line.setAttribute("y1", y1);
    line.setAttribute("x2", x2);
    line.setAttribute("y2", y2);
    var angle = Math.atan2(y2 - y1, x2 - x1);
    var size = Math.min(12, Math.hypot(x2 - x1, y2 - y1) * 0.7);
    var spread = 0.45;
    var p1x = x2 - size * Math.cos(angle - spread);
    var p1y = y2 - size * Math.sin(angle - spread);
    var p2x = x2 - size * Math.cos(angle + spread);
    var p2y = y2 - size * Math.sin(angle + spread);
    head.setAttribute("points", x2 + "," + y2 + " " + p1x + "," + p1y + " " + p2x + "," + p2y);
  }

  function sizeArrow(svg, a, bounds) {
    // Pad for the wings, but don't extend the page at the right or bottom edge.
    var left = Math.min(a.x1, a.x2) - 6;
    var top = Math.min(a.y1, a.y2) - 6;
    svg.style.left = left + "px";
    svg.style.top = top + "px";
    svg.style.display = left >= bounds.scrollWidth || top >= bounds.scrollHeight ? "none" : "";
    var width = Math.max(1, Math.min(bounds.scrollWidth - left, Math.abs(a.x2 - a.x1) + 12));
    var height = Math.max(1, Math.min(bounds.scrollHeight - top, Math.abs(a.y2 - a.y1) + 12));
    if (svg.getAttribute("width") !== String(width)) svg.setAttribute("width", width);
    if (svg.getAttribute("height") !== String(height)) svg.setAttribute("height", height);
    return { left: left, top: top };
  }

  function arrowSvg(a) {
    var ns = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "ma-arrow");
    svg.setAttribute("aria-hidden", "true");
    var origin = sizeArrow(svg, a, document.documentElement);
    var line = document.createElementNS(ns, "line");
    var head = document.createElementNS(ns, "polygon");
    line.setAttribute("class", Math.hypot(a.x2 - a.x1, a.y2 - a.y1) > 24 ? "ma-line ma-dashed" : "ma-line");
    head.setAttribute("class", "ma-head");
    setArrowShape(line, head, a.x1 - origin.left, a.y1 - origin.top, a.x2 - origin.left, a.y2 - origin.top);
    svg.append(line, head);
    return svg;
  }

  function renderDraw(drag) {
    if (!refs.drawRect) return;
    var x1 = drag.startX;
    var y1 = drag.startY;
    var x2 = drag.lastX;
    var y2 = drag.lastY;
    if (drag.tool === "box") {
      refs.drawRect.setAttribute("x", String(Math.min(x1, x2)));
      refs.drawRect.setAttribute("y", String(Math.min(y1, y2)));
      refs.drawRect.setAttribute("width", String(Math.abs(x2 - x1)));
      refs.drawRect.setAttribute("height", String(Math.abs(y2 - y1)));
      refs.drawRect.style.display = "block";
      refs.drawLine.style.display = "none";
      refs.drawHead.style.display = "none";
      return;
    }
    refs.drawRect.style.display = "none";
    refs.drawLine.style.display = "block";
    refs.drawHead.style.display = "block";
    setArrowShape(refs.drawLine, refs.drawHead, x1, y1, x2, y2);
  }

  function cancelDrawing() {
    STATE.drawing = null;
    hideDraw();
  }

  function startDrawing(event) {
    STATE.drawing = {
      tool: STATE.tool,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY
    };
    clearHighlight();
    showDraw();
    renderDraw(STATE.drawing);
  }

  function finishDrawing(event) {
    var drag = STATE.drawing;
    STATE.drawing = null;
    hideDraw();
    if (!drag) return;

    var endX = typeof event.clientX === "number" ? event.clientX : drag.lastX;
    var endY = typeof event.clientY === "number" ? event.clientY : drag.lastY;
    if (Math.abs(endX - drag.startX) < 6 && Math.abs(endY - drag.startY) < 6) {
      return;
    }

    var startX = drag.startX + scrollLeft();
    var startY = drag.startY + scrollTop();
    var finishX = endX + scrollLeft();
    var finishY = endY + scrollTop();
    var startEl = pageElementAt(drag.startX, drag.startY);
    var section = startEl ? sectionOf(startEl) : null;
    var rect = {
      x: Math.min(startX, finishX),
      y: Math.min(startY, finishY),
      w: Math.abs(finishX - startX),
      h: Math.abs(finishY - startY)
    };

    if (drag.tool === "box") {
      STATE.draft = {
        tool: "box",
        selector: null,
        tag: null,
        text: "",
        section: section,
        rect: rect,
        viewport: viewportInfo(),
        url: location.href
      };
    } else {
      STATE.draft = {
        tool: "arrow",
        selector: null,
        tag: null,
        text: "",
        section: section,
        rect: rect,
        arrow: { x1: startX, y1: startY, x2: finishX, y2: finishY },
        viewport: viewportInfo(),
        url: location.href
      };
    }
    highlightNote(STATE.draft, true);
    openForm(endX, endY);
  }

  // ---------------------------------------------------------------------
  // Form
  // ---------------------------------------------------------------------

  function openFormForElement(el, clientX, clientY) {
    STATE.draft = {
      tool: "select",
      selector: cssPath(el),
      tag: el.tagName ? el.tagName.toLowerCase() : null,
      text: truncate(el.textContent, 120),
      section: sectionOf(el),
      rect: elementPageRect(el),
      viewport: viewportInfo(),
      url: location.href
    };
    showHighlightForElement(el, true);
    openForm(clientX, clientY);
  }

  function positionForm() {
    if (!STATE.formOpen) return;
    var pad = 12;
    var width = refs.form.offsetWidth;
    var height = refs.form.offsetHeight;
    var left = Math.min(STATE.formX, window.innerWidth - width - pad);
    var top = Math.min(STATE.formY, window.innerHeight - height - 62);
    var panel = refs.panel.getBoundingClientRect();
    if (left < panel.right && left + width > panel.left && top < panel.bottom && top + height > panel.top) {
      if (panel.left >= width + 2 * pad) left = panel.left - width - pad;
      else if (panel.right + width + 2 * pad <= window.innerWidth) left = panel.right + pad;
      else if (panel.top >= height + 2 * pad) top = panel.top - height - pad;
      else if (panel.top + 60 + height <= window.innerHeight - 62) top = panel.top + 60;
    }
    refs.form.style.left = Math.max(pad, left) + "px";
    refs.form.style.top = Math.max(pad, top) + "px";
  }

  function editNote(note) {
    STATE.original = note;
    STATE.draft = Object.assign({}, note);
    clearHighlight();
    highlightNote(note, true);
    var panel = refs.panel.getBoundingClientRect();
    openForm(panel.left, panel.top);
  }

  function openForm(x, y) {
    if (!STATE.draft || !refs.form) return;
    closeMenu(false);
    STATE.formOpen = true;
    STATE.formX = x + 14;
    STATE.formY = y + 14;
    refs.form.hidden = false;
    refs.form.scrollTop = 0;
    refs.form.setAttribute("aria-label", STATE.original ? "Editar anotación" : "Nueva anotación");
    refs.formTool.textContent = (STATE.original ? "Editar · " : "") + toolLabel(STATE.draft.tool);
    refs.formTarget.textContent = targetLabel(STATE.draft);
    refs.formTarget.title = targetLabel(STATE.draft);
    refs.formText.value = STATE.draft.note || "";
    refs.status.value = STATE.draft.status || "pending";
    refs.priority.value = STATE.draft.priority || "medium";
    refs.inspector.open = false;
    updateInspector();
    resetCapture();
    refs.error.hidden = true;
    refs.formText.classList.remove("is-invalid");
    positionForm();
    refs.formText.focus();
  }

  function closeForm(saved) {
    var index = STATE.notes.indexOf(saved || STATE.original);
    STATE.formOpen = false;
    STATE.draft = null;
    STATE.original = null;
    resetCapture();
    if (refs.form) refs.form.hidden = true;
    if (refs.formText) {
      refs.formText.value = "";
      refs.formText.classList.remove("is-invalid");
    }
    clearHighlight();
    if (STATE.active) focusRow(index);
  }

  // ---------------------------------------------------------------------
  // One preview per form. Keep media, object URLs and bytes out of the note.
  // ---------------------------------------------------------------------

  function stopCapture(job) {
    if (!job.stream) return;
    job.stream.getTracks().forEach(function (track) { track.stop(); });
    job.stream = null;
    if (job.video) job.video.srcObject = null;
    window.clearTimeout(job.timer);
  }

  function reviewCapture() {
    var job = STATE.capture;
    var ready = !!(job && job.blob);
    var existing = !!(STATE.original && STATE.original.image);
    refs.form.classList.toggle("is-reviewing", !!job);
    refs.preview.hidden = job ? !ready : !existing;
    refs.capture.hidden = !!job;
    refs.capture.textContent = existing ? "Cambiar captura" : "Adjuntar captura";
    refs.captureHint.textContent = !job ? "O pegue una imagen." : ready ? "Captura" : "Preparando la captura…";
    refs.discard.hidden = !job;
    refs.discard.textContent = existing ? "Deshacer cambio" : "Quitar";
    refs.replacement.hidden = !ready || !existing;
    if (refs.replacement.hidden) refs.save.removeAttribute("aria-describedby");
    else refs.save.setAttribute("aria-describedby", refs.replacement.id);
    refs.saveHint.hidden = !!job;
    refs.cancelDraft.hidden = !job;
    refs.save.textContent = ready ? "Guardar con imagen" : "Guardar";
    if (job) refs.save.removeAttribute("title");
    else refs.save.title = "Guardar (Enter)";
    syncControls();
  }

  function resetCapture() {
    var job = STATE.capture;
    STATE.capture = null;
    if (job) {
      stopCapture(job);
      if (job.url) URL.revokeObjectURL(job.url);
    }
    var original = STATE.original;
    if (!original || !original.image) refs.preview.removeAttribute("src");
    else refs.preview.src = location.origin + "/_annotate/notes/" + encodeURIComponent(original.id) + "/image";
    reviewCapture();
  }

  async function captureFrame(job, file) {
    var source;
    var canvas = document.createElement("canvas");
    try {
      if (file) {
        if (file.size > 5 * 1024 * 1024) throw new RangeError();
        source = await createImageBitmap(file);
      } else {
        job.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        if (STATE.capture !== job) return;
        source = job.video = document.createElement("video");
        source.muted = true;
        source.playsInline = true;
        source.srcObject = job.stream;
        await Promise.race([source.play(), new Promise(function (_, reject) {
          job.timer = window.setTimeout(reject, 10000);
          source.onerror = source.onended = reject;
          job.stream.getTracks().forEach(function (track) { track.onended = reject; });
        })]);
      }
      if (STATE.capture !== job) return;
      var width = file ? source.width : source.videoWidth;
      var height = file ? source.height : source.videoHeight;
      if (!width || !height || width > 4096 || height > 4096 || width * height > 10000000) {
        throw new RangeError();
      }
      canvas.width = width;
      canvas.height = height;
      canvas.getContext("2d").drawImage(source, 0, 0);
    } finally {
      stopCapture(job);
      if (file && source) source.close();
    }
    var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, "image/png"); });
    if (!blob || blob.size > 5 * 1024 * 1024) throw new RangeError();
    return blob;
  }

  async function previewCapture(file) {
    if (!STATE.formOpen || STATE.busy || STATE.capture) return;
    var job = STATE.capture = {};
    reviewCapture();
    try {
      var blob = await captureFrame(job, file);
      if (STATE.capture !== job) return;
      job.url = URL.createObjectURL(blob);
      refs.preview.src = job.url;
      await refs.preview.decode();
      if (STATE.capture !== job) return;
      // Only a decoded preview is eligible for the explicit save action.
      job.blob = blob;
      reviewCapture();
      refs.form.scrollTop = refs.form.scrollHeight;
    } catch (error) {
      if (STATE.capture !== job) return;
      resetCapture();
      refs.capture.focus();
      toast(error instanceof RangeError ? "Pegue una imagen de hasta 5 MiB, 4096 px por lado y 10 megapíxeles." :
        file ? "No se pudo leer la imagen. Pegue otra o guarde la anotación." :
        "No se obtuvo la captura. Puede pegar una imagen o guardar la anotación.", true);
    }
  }

  function wireCapture() {
    refs.capture.addEventListener("click", function () {
      previewCapture();
      refs.formText.focus({ preventScroll: true });
    });
    refs.preview.addEventListener("error", function () {
      if (!STATE.capture && STATE.original && STATE.original.image) {
        refs.preview.hidden = true;
        refs.captureHint.textContent = "Imagen no disponible. Puede pegar otra.";
      }
    });
    refs.form.addEventListener("paste", function (event) {
      var data = event.clipboardData;
      if (!data) return;
      var file = Array.from(data.files || []).find(function (item) {
        return item.type.startsWith("image/");
      });
      if (!file) {
        var item = Array.from(data.items || []).find(function (entry) {
          return entry.kind === "file" && entry.type.startsWith("image/");
        });
        if (item) file = item.getAsFile();
      }
      if (!file) return;
      event.preventDefault();
      event.stopPropagation();
      if (STATE.capture) return toast(STATE.original && STATE.original.image ?
        "Deshaga el cambio antes de pegar otra imagen." : "Quite la captura antes de pegar otra.", true);
      previewCapture(file);
    });
    refs.discard.addEventListener("click", function () {
      if (!STATE.capture || STATE.busy) return;
      resetCapture();
      refs.error.hidden = true;
      refs.capture.focus();
    });
    window.addEventListener("pagehide", resetCapture);
  }

  // ---------------------------------------------------------------------
  // Notes
  // ---------------------------------------------------------------------

  function toast(message, warning) {
    if (!refs.toast) return;
    refs.toast.textContent = message;
    refs.toast.classList.toggle("is-warn", !!warning);
    refs.toast.hidden = false;
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(function () {
      if (refs.toast) refs.toast.hidden = true;
    }, 3200);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (error) {
      /* fall through */
    }
    var previous = shadow.activeElement;
    var area = document.createElement("textarea");
    try {
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      shadow.appendChild(area);
      area.select();
      return document.execCommand("copy");
    } catch (error) {
      return false;
    } finally {
      area.remove();
      if (previous) previous.focus();
    }
  }

  function copyInstructions(note) {
    var target = note.tool === "select" && note.selector;
    var arrow = note.arrow;
    var rect = note.rect;
    if (note.tool === "arrow" && arrow) {
      target = "(" + arrow.x1 + ", " + arrow.y1 + ") a (" + arrow.x2 + ", " + arrow.y2 + ")";
    } else if (!target && rect) {
      target = "x: " + rect.x + ", y: " + rect.y + ", ancho: " + rect.w + ", alto: " + rect.h;
    }
    var lines = [
      "Página: " + (note.url || location.href),
      toolLabel(note.tool) + ": " + (target || targetLabel(note)),
      "Instrucción: " + note.note,
      "Prioridad: " + fieldLabel(refs.priority, note.priority),
      "Estado: " + fieldLabel(refs.status, note.status)
    ];
    if (typeof note.image === "string" && note.image && !/^\/|[:\\\r\n]|(^|\/)\.\.(\/|$)/.test(note.image)) {
      lines.push("Imagen: " + note.image);
    }
    var css = computedCss(note);
    if (css) lines.push("", "Estilos CSS:", css);
    copyText(lines.join("\n")).then(function (ok) {
      toast(ok ? "Instrucciones copiadas." : "No se pudieron copiar las instrucciones.", !ok);
    });
  }

  function downloadJson(notes) {
    try {
      var blob = new Blob([JSON.stringify(notes, null, 2)], {
        type: "application/json"
      });
      var url = URL.createObjectURL(blob);
      var link = document.createElement("a");
      link.href = url;
      link.download = "anotaciones-" + Date.now() + ".json";
      shadow.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1500);
      return true;
    } catch (error) {
      return false;
    }
  }

  function handleSaveFailure(note) {
    var local = Object.assign({}, note, {
      id: "local_" + Date.now()
    });
    STATE.notes.push(local);
    STATE.failed.push(local);
    renderNotes();
    copyText(JSON.stringify(note, null, 2)).then(function (ok) {
      if (STATE.failed.indexOf(local) < 0) return;
      toast(
        ok
          ? "No fue posible guardar la anotación. Se copió al portapapeles."
          : "No fue posible guardar la anotación. Descargue el JSON para conservarla.",
        true
      );
    });
  }

  // Only one request may replace list entries. An open form owns its original
  // record until the user saves or cancels, even after a failed PATCH.
  function syncControls() {
    var locked = STATE.busy || STATE.formOpen;
    qa('.ma-menu-btn, [data-action="reload"], [data-action="clear"], .ma-tool').forEach(function (button) {
      button.disabled = locked;
    });
    qa(".ma-form button, .ma-form textarea, .ma-form select").forEach(function (field) {
      field.disabled = STATE.busy;
    });
    refs.save.disabled = STATE.busy || !!(STATE.capture && !STATE.capture.blob);
    refs.toggle.disabled = STATE.formOpen && STATE.busy;
  }

  function setBusy(busy) {
    STATE.busy = busy;
    syncControls();
  }

  function mutationError(error, editing) {
    if (error.status === 409 || error.status === 404) {
      return "La anotación cambió, falta o tiene un ID duplicado. " +
        (editing ? "Copie su texto y cancele la edición. " : "") + "Recargue las anotaciones.";
    }
    return (editing ? "No se guardaron los cambios." : "No se eliminó la anotación.") + " Vuelva a intentarlo.";
  }

  function mutationToast(message, response) {
    var failed = response.headers.get("X-Annotate-Cleanup") === "failed";
    toast(message + (failed ? " No se pudieron borrar todas las imágenes anteriores." : ""), failed);
  }

  async function sendNote(method, original, body, image) {
    var path = location.origin + "/_annotate/notes" + (original ? "/" + encodeURIComponent(original.id) : "");
    var json = JSON.stringify(body);
    var response = await fetch(path, {
      method: method,
      headers: { "content-type": image ? "application/vnd.live-annotate.capture" : "application/json" },
      body: image ? new Blob([json, "\n", image]) : json,
      redirect: "error",
      cache: "no-store"
    });
    if (!response.ok) throw response;
    return response;
  }

  async function saveForm() {
    if (STATE.busy || !STATE.formOpen || !STATE.draft) return;
    var image = STATE.capture && STATE.capture.blob;
    if (STATE.capture && !image) return;
    var text = refs.formText.value.trim();
    if (!text) {
      refs.formText.classList.add("is-invalid");
      refs.formText.focus();
      toast("Escriba una instrucción antes de guardar.", true);
      return;
    }
    var original = STATE.original;
    var changes = { note: text, status: refs.status.value, priority: refs.priority.value };
    var note = Object.assign(STATE.draft, changes);
    refs.formText.classList.remove("is-invalid");
    refs.error.hidden = true;
    setBusy(true);
    var saved;
    try {
      var response = original
        ? await sendNote("PATCH", original, { original: original, changes: changes }, image)
        : await sendNote("POST", null, note, image);
      saved = await response.json();
      if (!original && saved && Array.isArray(saved.notes)) saved = saved.notes[0];
      if (!saved || !saved.id || (original && saved.id !== original.id)) throw new Error("Invalid response");
    } catch (error) {
      if (original || image) {
        refs.error.textContent = image && error.status !== 409 && error.status !== 404 ?
          "No se guardó la anotación. Vuelva a intentarlo." : mutationError(error, true);
        refs.error.hidden = false;
        toast(refs.error.textContent, true);
      } else {
        handleSaveFailure(note);
        closeForm();
      }
      return;
    } finally {
      setBusy(false);
      if (!refs.error.hidden) refs.formText.focus();
    }
    var index = original ? STATE.notes.indexOf(original) : STATE.notes.length;
    STATE.notes[index] = saved;
    renderNotes();
    closeForm(saved);
    mutationToast("Anotación guardada.", response);
  }

  async function deleteNote(note) {
    var index = STATE.notes.indexOf(note);
    if (STATE.busy || STATE.formOpen || index < 0) return;
    if (!window.confirm("¿Desea eliminar la anotación " + (index + 1) +
      (note.image ? " y su imagen adjunta" : "") + "?")) return;
    setBusy(true);
    try {
      var response = await sendNote("DELETE", note, { original: note });
      var result = await response.json();
      if (!result.deleted) throw new Error("Invalid response");
      STATE.notes.splice(index, 1);
      delete STATE.hiddenMarks[note.id];
      renderNotes();
      mutationToast("Anotación eliminada.", response);
    } catch (error) {
      toast(mutationError(error, false), true);
    } finally {
      setBusy(false);
      focusRow(Math.min(index, STATE.notes.length - 1));
    }
  }

  function beginPanelAction(button) {
    var restore = button && shadow.activeElement === button;
    function focusMoved() { restore = false; }
    if (restore) window.addEventListener("focusin", focusMoved, true);
    setBusy(true);
    return function () {
      window.removeEventListener("focusin", focusMoved, true);
      setBusy(false);
      if (restore && STATE.active && document.activeElement === document.body) button.focus();
    };
  }

  async function loadNotes(button) {
    if (STATE.busy || STATE.formOpen) return;
    var finish = beginPanelAction(button);
    try {
      var response = await fetch("/_annotate/notes", { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      var data = await response.json();
      if (!Array.isArray(data.notes)) throw new Error("Invalid response");
      STATE.notes = data.notes.concat(STATE.failed);
      renderNotes();
      if (button) toast("Anotaciones recargadas.");
    } catch (error) {
      toast("No se pudieron cargar las anotaciones. Vuelva a intentarlo.", true);
    } finally {
      finish();
    }
  }

  async function clearNotes(button) {
    if (STATE.busy || STATE.formOpen) return;
    if (!window.confirm("¿Desea eliminar todas las anotaciones y sus imágenes adjuntas? También perderá las anotaciones sin guardar.")) return;
    var finish = beginPanelAction(button);
    try {
      var response = await fetch("/_annotate/notes/clear", {
        method: "POST",
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      STATE.notes = [];
      STATE.failed = [];
      STATE.hiddenMarks = Object.create(null);
      renderNotes();
      mutationToast("Anotaciones eliminadas.", response);
    } catch (error) {
      toast("No fue posible eliminar las anotaciones.", true);
    } finally {
      finish();
    }
  }

  function renderNotes() {
    if (!refs.list) return;
    closeMenu(false);
    refs.count.textContent = String(STATE.notes.length);
    refs.list.innerHTML = "";

    if (!STATE.notes.length) {
      var empty = document.createElement("div");
      empty.className = "ma-empty";
      empty.textContent = "No hay anotaciones registradas.";
      refs.list.appendChild(empty);
    } else {
      STATE.notes.forEach(function (note, index) {
        refs.list.appendChild(buildListItem(note, index));
      });
    }
    if (refs.warn) refs.warn.hidden = STATE.failed.length === 0;
    renderPins();
    refreshMarkUi();
    clampPanel();
  }

  function fieldLabel(field, value) {
    var option = Array.from(field.options).find(function (item) { return item.value === value; });
    return option ? option.textContent : "Sin especificar";
  }

  function buildListItem(note, index) {
    var item = document.createElement("div");
    item.className = "ma-item";
    item.setAttribute("role", "listitem");
    item.dataset.index = String(index);
    item.tabIndex = 0;

    var top = document.createElement("div");
    top.className = "ma-item__top";

    var num = document.createElement("span");
    num.className = "ma-item__num";
    num.textContent = String(index + 1);

    var tool = document.createElement("span");
    tool.className = "ma-item__tool";
    tool.textContent = toolLabel(note.tool);

    var id = document.createElement("span");
    id.className = "ma-item__id";
    id.textContent = note.id || "";

    top.appendChild(num);
    top.appendChild(tool);
    top.appendChild(id);
    item.appendChild(top);
    if (STATE.failed.indexOf(note) === -1) {
      var actions = q("#ma-row-actions").content.cloneNode(true);
      var trigger = actions.querySelector("button");
      trigger.setAttribute("aria-label", "Acciones de la anotación " + (index + 1));
      top.appendChild(trigger);
      item.appendChild(actions);
    } else {
      id.textContent = "Sin guardar";
    }

    var selector = document.createElement("div");
    selector.className = "ma-item__sel";
    selector.textContent = targetLabel(note);
    selector.title = targetLabel(note);

    var body = document.createElement("div");
    body.className = "ma-item__note";
    body.textContent = note.note || "";

    var meta = document.createElement("div");
    meta.className = "ma-item__meta";
    meta.textContent = fieldLabel(refs.status, note.status) + " · Prioridad: " +
      fieldLabel(refs.priority, note.priority);
    var time = document.createElement("span");
    time.className = "ma-item__time";
    time.textContent = noteTime(note);

    meta.appendChild(time);
    item.appendChild(selector);
    item.appendChild(body);
    item.appendChild(meta);
    return item;
  }

  function arrowBounds() {
    var doc = document.documentElement;
    var left = scrollLeft(), top = scrollTop();
    return {
      scrollWidth: doc.scrollWidth, scrollHeight: doc.scrollHeight,
      left: left, top: top, right: left + doc.clientWidth, bottom: top + doc.clientHeight
    };
  }

  function arrowPin(a, bounds) {
    var length = Math.hypot(a.x2 - a.x1, a.y2 - a.y1);
    var dx = (a.x2 - a.x1) / length;
    var dy = (a.y2 - a.y1) / length;
    var left = bounds.left, top = bounds.top, right = bounds.right, bottom = bounds.bottom;
    if (a.x1 < left || a.x1 > right) { left = 0; right = bounds.scrollWidth; }
    if (a.y1 < top || a.y1 > bottom) { top = 0; bottom = bounds.scrollHeight; }
    // Try behind the tail, then either side, then along an edge for corner starts.
    var offsets = [
      [-20 * dx, -20 * dy], [-22 * dy, 22 * dx], [22 * dy, -22 * dx],
      [36, 0], [-36, 0], [0, 36], [0, -36]
    ];
    var pos;
    for (var i = 0; i < offsets.length; i++) {
      pos = {
        x: Math.max(left + 12, Math.min(right - 12, a.x1 + offsets[i][0])),
        y: Math.max(top + 12, Math.min(bottom - 12, a.y1 + offsets[i][1]))
      };
      // Leave space between the 12px pin radius and the nearest point on the arrow.
      var x = pos.x - a.x1, y = pos.y - a.y1;
      var along = Math.max(0, Math.min(length, x * dx + y * dy));
      if (Math.hypot(x - along * dx, y - along * dy) >= 16) return pos;
    }
    return pos;
  }

  function pinPosition(note) {
    if (hasArrow(note)) return arrowPin(note.arrow, arrowBounds());
    if (note.rect && (note.rect.w || note.rect.h)) {
      return { x: note.rect.x + note.rect.w / 2, y: note.rect.y };
    }
    return null;
  }

  function resizeArrows() {
    if (!refs.arrowHighlight && !STATE.notes.some(hasArrow)) return;
    // Exclude old arrows and pins from scroll extents when the page shrinks.
    host.style.overflow = "clip";
    var bounds = arrowBounds();
    host.style.overflow = "";
    qa(".ma-arrow, .ma-pin").forEach(function (el) {
      var note = el.dataset.index === "-1" ? STATE.draft : STATE.notes[el.dataset.index];
      if (!note || !hasArrow(note)) return;
      if (el.classList.contains("ma-arrow")) {
        sizeArrow(el, note.arrow, bounds);
      } else {
        var pos = arrowPin(note.arrow, bounds);
        el.style.left = pos.x + "px";
        el.style.top = pos.y + "px";
      }
    });
  }

  function renderPins() {
    if (!refs.pins) return;
    refs.pins.innerHTML = "";
    STATE.notes.forEach(function (note, index) {
      var pos = pinPosition(note);
      if (!pos) return;
      var pin = document.createElement("button");
      pin.type = "button";
      pin.className = "ma-pin";
      pin.textContent = String(index + 1);
      pin.style.left = pos.x + "px";
      pin.style.top = pos.y + "px";
      pin.dataset.index = String(index);
      pin.setAttribute(
        "aria-label",
        "Anotación " + (index + 1) + ": " + (note.note || "")
      );
      pin.title = (note.note || "") + (note.selector ? "\n" + note.selector : "");
      refs.pins.appendChild(pin);
    });
  }

  function markVisible(note) {
    if (!note || !note.id) return true;
    return !STATE.hiddenMarks[note.id];
  }

  function renderMarks() {
    if (!refs.marks) return;
    if (refs.arrowHighlight && !STATE.formOpen) clearHighlight();
    refs.marks.innerHTML = "";
    STATE.notes.forEach(function (note, index) {
      if (!markVisible(note)) return;
      if (hasArrow(note)) {
        var arrow = arrowSvg(note.arrow);
        arrow.classList.add("ma-mark");
        arrow.dataset.noteId = note.id || "";
        arrow.dataset.index = String(index);
        if (note === STATE.original) arrow.setAttribute("hidden", "");
        refs.marks.appendChild(arrow);
        return;
      }
      var rect = displayBounds(note);
      if (!rect || !(rect.w > 0) || !(rect.h > 0)) return;
      var mark = document.createElement("div");
      mark.className = "ma-mark";
      mark.style.left = rect.x + "px";
      mark.style.top = rect.y + "px";
      mark.style.width = rect.w + "px";
      mark.style.height = rect.h + "px";
      mark.dataset.noteId = note.id || "";

      var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "ma-ants");
      svg.setAttribute("aria-hidden", "true");
      var outline = document.createElementNS("http://www.w3.org/2000/svg", "rect");
      outline.setAttribute("class", "ma-ants-rect");
      outline.setAttribute("x", "1");
      outline.setAttribute("y", "1");
      outline.setAttribute("rx", "4");
      outline.setAttribute("ry", "4");
      outline.setAttribute("width", String(Math.max(0, rect.w - 2)));
      outline.setAttribute("height", String(Math.max(0, rect.h - 2)));
      svg.appendChild(outline);
      mark.appendChild(svg);
      refs.marks.appendChild(mark);
    });
  }

  function toggleMark(note) {
    if (!note || !note.id) return;
    if (STATE.hiddenMarks[note.id]) {
      delete STATE.hiddenMarks[note.id];
    } else {
      STATE.hiddenMarks[note.id] = true;
    }
    refreshMarkUi();
  }

  function refreshMarkUi() {
    qa(".ma-item").forEach(function (item) {
      var note = STATE.notes[Number(item.dataset.index)];
      if (!note) return;
      var visible = markVisible(note);
      item.classList.toggle("is-mark-hidden", !visible);
      item.title = visible ? "Ocultar marca" : "Mostrar marca";
    });
    qa(".ma-pin").forEach(function (pin) {
      var index = Number(pin.dataset.index);
      var note = STATE.notes[index];
      if (!note) return;
      var visible = markVisible(note);
      pin.classList.toggle("is-mark-hidden", !visible);
      pin.setAttribute(
        "aria-label",
        "Anotación " +
          (index + 1) +
          ": " +
          (note.note || "") +
          (visible ? " · Marca visible" : " · Marca oculta")
      );
      pin.title =
        (note.note || "") +
        (note.selector ? "\n" + note.selector : "") +
        "\n" +
        (visible ? "Marca visible" : "Marca oculta");
    });
    renderMarks();
  }

  // ---------------------------------------------------------------------
  // Panel and row actions
  // ---------------------------------------------------------------------

  function focusRow(index) {
    var trigger = q('.ma-item[data-index="' + index + '"] .ma-menu-btn');
    if (refs.panel.classList.contains("is-minimized")) refs.minimize.focus();
    else (trigger || refs.handle).focus();
  }

  function closeMenu(restore) {
    if (!STATE.menu) return;
    var trigger = STATE.menu.trigger;
    STATE.menu.list.hidden = true;
    STATE.menu = null;
    trigger.setAttribute("aria-expanded", "false");
    if (restore) trigger.focus();
  }

  function toggleMenu(trigger, last) {
    var open = STATE.menu && STATE.menu.trigger === trigger;
    closeMenu(false);
    if (open || trigger.disabled) return;
    var row = trigger.closest(".ma-item");
    var list = row.querySelector(".ma-menu");
    STATE.menu = { trigger: trigger, list: list, note: STATE.notes[Number(row.dataset.index)] };
    trigger.setAttribute("aria-expanded", "true");
    list.hidden = false;
    clampPanel();
    (last ? list.lastElementChild : list.firstElementChild).focus();
  }

  function closeOutside(event) {
    if (!STATE.menu) return;
    var path = event.composedPath();
    if (!path.includes(STATE.menu.trigger) && !path.includes(STATE.menu.list)) closeMenu(false);
  }

  function menuKey(event) {
    var key = event.key;
    if (event.target.matches(".ma-menu-btn") && (key === "ArrowUp" || key === "ArrowDown")) {
      event.preventDefault();
      toggleMenu(event.target, key === "ArrowUp");
    } else if (STATE.menu && STATE.menu.list.contains(event.target)) {
      var list = STATE.menu.list;
      var target;
      if (key === "ArrowDown") target = event.target.nextElementSibling || list.firstElementChild;
      if (key === "ArrowUp") target = event.target.previousElementSibling || list.lastElementChild;
      if (key === "Home") target = list.firstElementChild;
      if (key === "End") target = list.lastElementChild;
      if (!target) return;
      event.preventDefault();
      target.focus();
    }
  }

  function clampPanel(left, top) {
    var panel = refs.panel;
    if (panel.hidden || (left == null && !panel.style.left)) return;
    var rect = panel.getBoundingClientRect();
    panel.style.right = panel.style.bottom = "auto";
    panel.style.left = Math.max(0, Math.min(left == null ? rect.left : left, innerWidth - rect.width)) + "px";
    panel.style.top = Math.max(0, Math.min(top == null ? rect.top : top, innerHeight - rect.height - 62)) + "px";
  }

  function minimizePanel() {
    closeMenu(false);
    var minimized = refs.panel.classList.toggle("is-minimized");
    refs.minimize.title = minimized ? "Restaurar panel" : "Minimizar panel";
    refs.minimize.setAttribute("aria-label", refs.minimize.title);
    refs.minimize.setAttribute("aria-expanded", String(!minimized));
    clampPanel();
    positionForm();
    refs.minimize.focus();
  }

  function wirePanel() {
    var head = q(".ma-panel__head");
    var drag = null;
    head.addEventListener("pointerdown", function (event) {
      if (event.button !== 0 || event.target.closest("button") || drag) return;
      var rect = refs.panel.getBoundingClientRect();
      drag = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top };
      refs.handle.focus();
      if (event.isTrusted) head.setPointerCapture(event.pointerId);
    });
    head.addEventListener("pointermove", function (event) {
      if (drag && drag.id === event.pointerId) clampPanel(event.clientX - drag.x, event.clientY - drag.y);
    });
    function stop(event) {
      if (drag && drag.id === event.pointerId) drag = null;
    }
    head.addEventListener("pointerup", stop);
    head.addEventListener("pointercancel", stop);
    head.addEventListener("lostpointercapture", stop);
    refs.handle.addEventListener("keydown", function (event) {
      var dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
      var dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
      if (!dx && !dy) return;
      event.preventDefault();
      event.stopPropagation();
      var rect = refs.panel.getBoundingClientRect();
      clampPanel(rect.left + dx * 16, rect.top + dy * 16);
    });
    window.addEventListener("resize", function () {
      clampPanel();
      positionForm();
      resizeArrows();
    });
    var pageResize = new ResizeObserver(resizeArrows);
    pageResize.observe(document.documentElement);
    pageResize.observe(document.body);
    new ResizeObserver(function () { clampPanel(); }).observe(refs.panel);
    new ResizeObserver(positionForm).observe(refs.form);
  }

  // ---------------------------------------------------------------------
  // Mode / tools
  // ---------------------------------------------------------------------

  function setTool(tool) {
    STATE.tool = tool;
    qa(".ma-tool").forEach(function (button) {
      var on = button.dataset.tool === tool;
      button.classList.toggle("is-on", on);
      button.setAttribute("aria-pressed", on ? "true" : "false");
    });
    if (refs.hint) {
      refs.hint.textContent =
        tool === "select"
          ? "Seleccione un elemento."
          : tool === "box"
            ? "Arrastre para dibujar un rectángulo."
            : "Arrastre para dibujar una flecha.";
    }
    cancelDrawing();
    if (tool !== "select" || refs.arrowHighlight) clearHighlight();
  }

  function setActive(active) {
    if (STATE.formOpen && STATE.busy) return;
    STATE.active = !!active;
    if (refs.toggle) {
      refs.toggle.textContent = STATE.active ? "Cerrar" : "Editar";
      refs.toggle.setAttribute(
        "aria-label",
        STATE.active ? "Desactivar el modo de anotación" : "Activar el modo de anotación"
      );
      refs.toggle.setAttribute("aria-pressed", STATE.active ? "true" : "false");
      refs.toggle.title = refs.toggle.getAttribute("aria-label") + " (Alt+A)";
    }
    if (refs.panel) refs.panel.hidden = !STATE.active;
    if (refs.pins) refs.pins.hidden = !STATE.active;
    if (refs.marks) refs.marks.hidden = !STATE.active;
    if (!STATE.active) {
      closeMenu(false);
      closeForm();
      cancelDrawing();
      clearHighlight();
      setTool("select");
    } else {
      clampPanel();
    }
  }

  // ---------------------------------------------------------------------
  // Events
  // ---------------------------------------------------------------------

  function onKeyDown(event) {
    try {
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        (event.key === "a" || event.key === "A" || event.code === "KeyA")
      ) {
        event.preventDefault();
        event.stopPropagation();
        setActive(!STATE.active);
        return;
      }
      if (event.key === "Escape") {
        if (STATE.menu || STATE.formOpen) {
          event.preventDefault();
          event.stopPropagation();
          if (STATE.menu) closeMenu(true);
          else if (!STATE.busy) closeForm();
          return;
        }
        if (STATE.drawing) {
          event.preventDefault();
          event.stopPropagation();
          cancelDrawing();
        }
      }
    } catch (error) {
      /* never throw from a listener */
    }
  }

  function onMouseMove(event) {
    try {
      if (!STATE.active || STATE.formOpen) return;
      if (isOverlayEvent(event)) return;
      if (STATE.drawing) {
        STATE.drawing.lastX = event.clientX;
        STATE.drawing.lastY = event.clientY;
        renderDraw(STATE.drawing);
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (STATE.tool !== "select") return;
      var el = pageElementAt(event.clientX, event.clientY);
      if (el === STATE.hoverEl) return;
      STATE.hoverEl = el;
      if (el) showHighlightForElement(el);
      else clearHighlight();
    } catch (error) {
      /* ignore */
    }
  }

  function onMouseDown(event) {
    try {
      if (!STATE.active || STATE.formOpen || STATE.busy) return;
      if (isOverlayEvent(event)) return;
      if (event.button !== 0) return;
      if (STATE.tool !== "box" && STATE.tool !== "arrow") return;
      event.preventDefault();
      event.stopPropagation();
      startDrawing(event);
    } catch (error) {
      /* ignore */
    }
  }

  function onMouseUp(event) {
    try {
      if (!STATE.drawing) return;
      event.preventDefault();
      event.stopPropagation();
      finishDrawing(event);
    } catch (error) {
      cancelDrawing();
    }
  }

  function onClick(event) {
    try {
      if (!STATE.active || STATE.formOpen || STATE.busy) return;
      if (isOverlayEvent(event)) return;
      if (STATE.tool !== "select") return;
      var el =
        pageElementAt(event.clientX, event.clientY) ||
        (event.target instanceof Element ? event.target : null);
      if (!el || el === document.documentElement) return;
      event.preventDefault();
      event.stopPropagation();
      if (typeof event.stopImmediatePropagation === "function") {
        event.stopImmediatePropagation();
      }
      openFormForElement(el, event.clientX, event.clientY);
    } catch (error) {
      /* ignore */
    }
  }

  function wire() {
    wirePanel();
    wireCapture();
    refs.inspector.addEventListener("toggle", function () {
      if (refs.inspector.open) updateInspector();
    });
    window.addEventListener("pointerdown", closeOutside, true);
    window.addEventListener("focusin", closeOutside, true);
    window.addEventListener("click", closeOutside, true);
    refs.toggle.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      setActive(!STATE.active);
    });

    refs.panel.addEventListener("click", function (event) {
      var toolButton = event.target.closest
        ? event.target.closest("[data-tool]")
        : null;
      if (toolButton) {
        setTool(toolButton.dataset.tool);
        return;
      }
      var actionButton = event.target.closest
        ? event.target.closest("[data-action]")
        : null;
      if (!actionButton) return;
      var action = actionButton.dataset.action;
      if (action === "minimize") {
        minimizePanel();
      } else if (action === "copy") {
        copyText(JSON.stringify(STATE.notes, null, 2)).then(function (ok) {
          toast(ok ? "JSON copiado al portapapeles." : "No fue posible copiar el JSON.", !ok);
        });
      } else if (action === "reload") {
        loadNotes(actionButton);
      } else if (action === "clear") {
        clearNotes(actionButton);
      } else if (action === "download") {
        downloadJson(STATE.failed.length ? STATE.failed : STATE.notes);
      }
    });

    refs.form.addEventListener("click", function (event) {
      var button = event.target.closest
        ? event.target.closest("[data-action]")
        : null;
      if (!button) return;
      if (button.dataset.action === "save") saveForm();
      else if (button.dataset.action === "cancel" && !STATE.busy) closeForm();
    });

    refs.save.addEventListener("keydown", function (event) {
      if (STATE.capture && event.key === "Enter" && event.repeat) event.preventDefault();
    });
    refs.formText.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        if (!STATE.capture) saveForm();
        else if (STATE.capture.blob) refs.save.focus();
      }
    });

    refs.pins.addEventListener("mouseover", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      highlightNote(STATE.notes[Number(pin.dataset.index)]);
    });
    refs.pins.addEventListener("mouseout", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      if (STATE.formOpen) return;
      clearHighlight();
    });
    refs.pins.addEventListener("focusin", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      highlightNote(STATE.notes[Number(pin.dataset.index)]);
    });
    refs.pins.addEventListener("focusout", function () {
      if (STATE.formOpen) return;
      clearHighlight();
    });
    refs.pins.addEventListener("click", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      var note = STATE.notes[Number(pin.dataset.index)];
      if (!note) return;
      var wasHidden = !markVisible(note);
      toggleMark(note);
      if (!wasHidden || !note.selector) return;
      var el = findTarget(note);
      if (el && el.scrollIntoView) {
        var reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: "center", behavior: reduce ? "instant" : "smooth" });
      }
    });

    refs.list.addEventListener("click", function (event) {
      var item = event.target.closest ? event.target.closest(".ma-item") : null;
      if (!item) return;
      var button = event.target.closest("button");
      if (button) {
        var action = button.dataset.action;
        if (action === "menu") toggleMenu(button);
        else if (STATE.menu && STATE.menu.list.contains(button)) {
          var note = STATE.menu.note;
          closeMenu(true);
          if (action === "edit") editNote(note);
          if (action === "instructions") copyInstructions(note);
          if (action === "delete") deleteNote(note);
        }
        return;
      }
      if (event.target.closest(".ma-menu")) return;
      toggleMark(STATE.notes[Number(item.dataset.index)]);
    });
    refs.list.addEventListener("keydown", function (event) {
      if (!event.target.matches(".ma-item")) return menuKey(event);
      if (event.key !== "Enter" && event.key !== " ") return;
      var item = event.target.closest ? event.target.closest(".ma-item") : null;
      if (!item) return;
      event.preventDefault();
      toggleMark(STATE.notes[Number(item.dataset.index)]);
    });

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("mousemove", onMouseMove, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("mouseup", onMouseUp, true);
    window.addEventListener("click", onClick, true);
  }

  // ---------------------------------------------------------------------
  // Boot
  // ---------------------------------------------------------------------

  function init() {
    if (!document.body) return;
    host = document.createElement("div");
    host.id = "memo-annotate-host";
    host.setAttribute("data-memo-annotate", "");
    host.style.position = "absolute";
    host.style.top = "0";
    host.style.left = "0";
    host.style.width = "0";
    host.style.height = "0";
    host.style.margin = "0";
    host.style.padding = "0";
    host.style.border = "0";
    host.style.zIndex = "2147483000";
    host.style.pointerEvents = "none";

    shadow = host.attachShadow({ mode: "open" });
    shadow.innerHTML = "<style>" + CSS_TEXT + "</style>" + MARKUP;

    refs.toggle = q(".ma-toggle");
    refs.panel = q(".ma-panel");
    refs.handle = q(".ma-handle");
    refs.minimize = q('[data-action="minimize"]');
    refs.count = q(".ma-count");
    refs.hint = q(".ma-hint");
    refs.list = q(".ma-list");
    refs.warn = q(".ma-warn");
    refs.pins = q(".ma-pins");
    refs.marks = q(".ma-marks");
    refs.draw = q(".ma-draw");
    refs.drawRect = q(".ma-box");
    refs.drawLine = q(".ma-line");
    refs.drawHead = q(".ma-head");
    refs.highlight = q(".ma-highlight");
    refs.highlightAntsRect = q(".ma-highlight .ma-ants-rect");
    refs.highlightLabel = q(".ma-highlight__label");
    refs.form = q(".ma-form");
    refs.formTool = q(".ma-form__tool");
    refs.formTarget = q(".ma-form__target");
    refs.formText = q(".ma-form__text");
    refs.status = q('[name="status"]');
    refs.priority = q('[name="priority"]');
    refs.inspector = q(".ma-inspector");
    refs.capture = q('[data-action="capture"]');
    refs.captureHint = q(".ma-capture [role=status]");
    refs.preview = q(".ma-capture img");
    refs.replacement = q("#ma-replacement");
    refs.discard = q('[data-action="discard"]');
    refs.saveHint = q(".ma-form__foot .ma-form__hint");
    refs.cancelDraft = q('.ma-form__foot [data-action="cancel"]');
    refs.save = q('[data-action="save"]');
    refs.error = q(".ma-error");
    refs.toast = q(".ma-toast");

    document.body.appendChild(host);
    wire();
    setActive(false);
    loadNotes();
  }

  try {
    init();
  } catch (error) {
    if (window.console && console.warn) {
      console.warn("[memo-annotate] overlay failed to initialise", error);
    }
  }
})();
