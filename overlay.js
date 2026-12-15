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
    drawing: null,
    formOpen: false,
    hoverEl: null
  };

  var host = null;
  var shadow = null;
  var refs = {};

  var CSS_TEXT = [
    ".ma-root, .ma-root * { box-sizing: border-box; }",
    ".ma-root {",
    '  font-family: "IBM Plex Sans", system-ui, -apple-system, "Segoe UI", sans-serif;',
    "  font-size: 13px; line-height: 1.35; color: #0c2b2f;",
    "  -webkit-font-smoothing: antialiased;",
    "}",
    "[hidden] { display: none !important; }",
    ".ma-root button { font: inherit; }",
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
    "  width: 328px; max-width: calc(100vw - 32px);",
    "  max-height: min(64vh, 560px); display: flex; flex-direction: column;",
    "  background: #fff; color: #0c2b2f;",
    "  border: 1px solid #d6e4e2; border-radius: 14px;",
    "  box-shadow: 0 18px 48px rgba(4,30,34,.22);",
    "  overflow: hidden; pointer-events: auto;",
    "}",
    ".ma-panel__head {",
    "  display: flex; align-items: center; justify-content: space-between;",
    "  padding: 11px 14px; border-bottom: 1px solid #e4eeec; background: #f6fbfa;",
    "}",
    ".ma-panel__head strong { font-size: 13px; letter-spacing: .02em; }",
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
    ".ma-empty { padding: 12px; color: #6b8487; font-size: 12px; text-align: center; }",
    ".ma-item {",
    "  border: 1px solid #e4eeec; border-radius: 9px; padding: 7px 9px; background: #fbfdfd;",
    "}",
    ".ma-item__top { display: flex; align-items: center; gap: 6px; margin-bottom: 3px; }",
    ".ma-item__num {",
    "  width: 18px; height: 18px; border-radius: 50%; background: #0c3b42; color: #fff;",
    "  font-size: 10px; font-weight: 600; display: inline-flex; align-items: center;",
    "  justify-content: center; flex: 0 0 auto;",
    "}",
    ".ma-item__tool { font-weight: 600; font-size: 11px; text-transform: uppercase; letter-spacing: .04em; }",
    ".ma-item__id { margin-left: auto; color: #6b8487; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; }",
    ".ma-item__sel {",
    "  color: #356063; font-family: ui-monospace, SFMono-Regular, Menlo, monospace;",
    "  font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;",
    "}",
    ".ma-item__note { margin-top: 3px; font-size: 12px; overflow-wrap: anywhere; }",
    ".ma-item__time { color: #6b8487; font-size: 10px; }",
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
    ".ma-pin {",
    "  position: absolute; transform: translate(-50%, -50%);",
    "  width: 24px; height: 24px; border-radius: 50%; border: 2px solid #fff;",
    "  background: #d9822b; color: #fff; font-size: 11px; font-weight: 700;",
    "  display: inline-flex; align-items: center; justify-content: center;",
    "  cursor: pointer; pointer-events: auto; z-index: 2;",
    "  box-shadow: 0 3px 10px rgba(4,30,34,.32);",
    "}",
    ".ma-pin:hover { background: #b96a1c; }",
    ".ma-pin:focus-visible { outline: 2px solid #0c3b42; outline-offset: 2px; }",
    ".ma-draw { position: fixed; inset: 0; z-index: 3; pointer-events: none; display: none; }",
    ".ma-draw.is-on { display: block; }",
    ".ma-draw svg { width: 100%; height: 100%; }",
    ".ma-draw .ma-box { fill: rgba(12,59,66,.08); stroke: #0c3b42; stroke-width: 1.5; stroke-dasharray: 5 4; }",
    ".ma-draw .ma-line { stroke: #0c3b42; stroke-width: 2; }",
    ".ma-draw .ma-head { fill: #0c3b42; }",
    ".ma-highlight {",
    "  position: fixed; z-index: 4; display: none; pointer-events: none;",
    "  border: 2px solid #0c8f83; background: rgba(12,143,131,.08);",
    "  border-radius: 3px; box-shadow: 0 0 0 1px rgba(255,255,255,.7) inset;",
    "}",
    ".ma-highlight__label {",
    "  position: absolute; top: -21px; left: -2px; padding: 2px 6px; border-radius: 5px;",
    "  background: #0c3b42; color: #fff; font-size: 10px; font-family: ui-monospace, monospace;",
    "  white-space: nowrap; max-width: 260px; overflow: hidden; text-overflow: ellipsis;",
    "}",
    ".ma-form {",
    "  position: fixed; z-index: 6; width: 300px; max-width: calc(100vw - 24px);",
    "  background: #fff; color: #0c2b2f; border: 1px solid #cfe1df; border-radius: 12px;",
    "  box-shadow: 0 18px 50px rgba(4,30,34,.3); padding: 10px 12px 12px; pointer-events: auto;",
    "}",
    ".ma-form__head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 6px; }",
    ".ma-form__tool { font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; }",
    ".ma-form__close {",
    "  width: 24px; height: 24px; border-radius: 6px; border: 1px solid transparent;",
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
    ".ma-form__hint { color: #6b8487; font-size: 11px; }",
    ".ma-btn { padding: 7px 13px; border-radius: 8px; border: 1px solid #cfe1df; background: #fff; cursor: pointer; pointer-events: auto; }",
    ".ma-btn--primary { background: #0c3b42; border-color: #0c3b42; color: #fff; font-weight: 600; }",
    ".ma-btn--primary:hover { background: #0f4a53; }",
    ".ma-btn:disabled { opacity: .6; cursor: default; }",
    ".ma-toast {",
    "  position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 7;",
    "  max-width: min(420px, calc(100vw - 32px)); padding: 8px 14px; border-radius: 999px;",
    "  background: #0c3b42; color: #f4fbfa; font-size: 12px; pointer-events: none;",
    "  box-shadow: 0 8px 24px rgba(4,30,34,.28);",
    "}",
    ".ma-toast.is-warn { background: #7a4a12; }"
  ].join("\n");

  var MARKUP = [
    '<div class="ma-root">',
    '  <div class="ma-pins" aria-live="polite" hidden></div>',
    '  <div class="ma-draw" aria-hidden="true">',
    '    <svg xmlns="http://www.w3.org/2000/svg">',
    '      <rect class="ma-box" x="0" y="0" width="0" height="0" rx="2"></rect>',
    '      <line class="ma-line" x1="0" y1="0" x2="0" y2="0"></line>',
    '      <polygon class="ma-head" points="0,0 0,0 0,0"></polygon>',
    "    </svg>",
    "  </div>",
    '  <div class="ma-highlight" aria-hidden="true"><span class="ma-highlight__label"></span></div>',
    '  <button type="button" class="ma-toggle" aria-label="Activar el modo de anotación" title="Activar el modo de anotación (Alt+A)">Anotar</button>',
    '  <div class="ma-panel" hidden>',
    '    <div class="ma-panel__head"><strong>Anotaciones</strong><span class="ma-count">0</span></div>',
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
    "      <p>No fue posible guardar la anotación en el servidor. Se copió al portapapeles.</p>",
    '      <button type="button" data-action="download" aria-label="Descargar anotaciones como JSON" title="Descargar las anotaciones como JSON">Descargar JSON</button>',
    "    </div>",
    "  </div>",
    '  <div class="ma-form" hidden role="dialog" aria-label="Nueva anotación">',
    '    <div class="ma-form__head"><span class="ma-form__tool">Elemento</span><button type="button" class="ma-form__close" data-action="cancel" aria-label="Cancelar la anotación" title="Cancelar (Esc)">&times;</button></div>',
    '    <div class="ma-form__target"></div>',
    '    <textarea class="ma-form__text" rows="3" placeholder="Escriba una instrucción…" aria-label="Instrucción de la anotación"></textarea>',
    '    <div class="ma-form__foot"><span class="ma-form__hint">Enter: guardar · Esc: cancelar</span><button type="button" class="ma-btn ma-btn--primary" data-action="save" aria-label="Guardar la anotación" title="Guardar (Enter)">Guardar</button></div>',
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

  function showHighlightRect(rect) {
    if (!refs.highlight) return;
    refs.highlight.style.display = "block";
    refs.highlight.style.left = rect.left + "px";
    refs.highlight.style.top = rect.top + "px";
    refs.highlight.style.width = Math.max(0, rect.width) + "px";
    refs.highlight.style.height = Math.max(0, rect.height) + "px";
  }

  function showHighlightForElement(el) {
    var rect = el.getBoundingClientRect();
    showHighlightRect({
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height
    });
    if (refs.highlightLabel) {
      refs.highlightLabel.textContent = describe(el);
      refs.highlightLabel.style.display = "block";
    }
  }

  function clearHighlight() {
    STATE.hoverEl = null;
    if (refs.highlight) refs.highlight.style.display = "none";
    if (refs.highlightLabel) refs.highlightLabel.style.display = "none";
  }

  function highlightNote(note) {
    if (!note) return;
    if (note.selector) {
      var el = null;
      try {
        el = document.querySelector(note.selector);
      } catch (error) {
        el = null;
      }
      if (el) {
        showHighlightForElement(el);
        return;
      }
    }
    if (note.rect) {
      showHighlightRect({
        left: note.rect.x - scrollLeft(),
        top: note.rect.y - scrollTop(),
        width: note.rect.w,
        height: note.rect.h
      });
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
    refs.drawLine.setAttribute("x1", String(x1));
    refs.drawLine.setAttribute("y1", String(y1));
    refs.drawLine.setAttribute("x2", String(x2));
    refs.drawLine.setAttribute("y2", String(y2));
    var angle = Math.atan2(y2 - y1, x2 - x1);
    var size = 12;
    var spread = 0.45;
    var p1x = x2 - size * Math.cos(angle - spread);
    var p1y = y2 - size * Math.sin(angle - spread);
    var p2x = x2 - size * Math.cos(angle + spread);
    var p2y = y2 - size * Math.sin(angle + spread);
    refs.drawHead.setAttribute(
      "points",
      x2 + "," + y2 + " " + p1x + "," + p1y + " " + p2x + "," + p2y
    );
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
    openForm(clientX, clientY);
  }

  function positionForm(x, y) {
    if (!refs.form) return;
    var pad = 12;
    var width = refs.form.offsetWidth || 300;
    var height = refs.form.offsetHeight || 190;
    var left = Math.min(Math.max(pad, x + 14), window.innerWidth - width - pad);
    var top = Math.min(Math.max(pad, y + 14), window.innerHeight - height - pad);
    refs.form.style.left = Math.max(pad, left) + "px";
    refs.form.style.top = Math.max(pad, top) + "px";
  }

  function openForm(x, y) {
    if (!STATE.draft || !refs.form) return;
    STATE.formOpen = true;
    refs.form.hidden = false;
    refs.formTool.textContent = toolLabel(STATE.draft.tool);
    refs.formTarget.textContent = targetLabel(STATE.draft);
    refs.formTarget.title = targetLabel(STATE.draft);
    refs.formText.value = "";
    refs.formText.classList.remove("is-invalid");
    positionForm(x, y);
    requestAnimationFrame(function () {
      try {
        positionForm(x, y);
        refs.formText.focus();
      } catch (error) {
        /* ignore */
      }
    });
  }

  function closeForm() {
    STATE.formOpen = false;
    STATE.draft = null;
    if (refs.form) refs.form.hidden = true;
    if (refs.formText) {
      refs.formText.value = "";
      refs.formText.classList.remove("is-invalid");
    }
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
    try {
      var area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (error) {
      return false;
    }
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
      document.body.appendChild(link);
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
      id: note.id || "local_" + Date.now(),
      status: "local"
    });
    STATE.notes.push(local);
    STATE.failed.push(note);
    renderNotes();
    copyText(JSON.stringify(note, null, 2)).then(function (ok) {
      if (refs.warn) refs.warn.hidden = false;
      toast(
        ok
          ? "No fue posible guardar la anotación. Se copió al portapapeles."
          : "No fue posible guardar la anotación. Descargue el JSON para conservarla.",
        true
      );
    });
  }

  async function saveForm() {
    if (!STATE.formOpen || !STATE.draft) return;
    var text = refs.formText.value.trim();
    if (!text) {
      refs.formText.classList.add("is-invalid");
      refs.formText.focus();
      toast("Escriba una instrucción antes de guardar.", true);
      return;
    }
    var note = Object.assign({}, STATE.draft, {
      note: text,
      status: "pending"
    });
    var button = refs.saveBtn;
    if (button) button.disabled = true;
    try {
      var response = await fetch("/_annotate/notes", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(note),
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      var saved = await response.json();
      if (saved && Array.isArray(saved.notes)) saved = saved.notes[0];
      STATE.notes.push(saved);
      closeForm();
      renderNotes();
      toast("Anotación guardada.");
    } catch (error) {
      handleSaveFailure(note);
      closeForm();
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadNotes() {
    try {
      var response = await fetch("/_annotate/notes", { cache: "no-store" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      var data = await response.json();
      STATE.notes = Array.isArray(data.notes) ? data.notes : [];
    } catch (error) {
      STATE.notes = [];
    }
    renderNotes();
  }

  async function clearNotes() {
    if (!window.confirm("¿Desea eliminar todas las anotaciones guardadas?")) return;
    try {
      var response = await fetch("/_annotate/notes/clear", {
        method: "POST",
        cache: "no-store"
      });
      if (!response.ok) throw new Error("HTTP " + response.status);
      STATE.notes = [];
      STATE.failed = [];
      renderNotes();
      toast("Anotaciones eliminadas.");
    } catch (error) {
      toast("No fue posible eliminar las anotaciones.", true);
    }
  }

  function renderNotes() {
    if (!refs.list) return;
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
  }

  function buildListItem(note, index) {
    var item = document.createElement("div");
    item.className = "ma-item";
    item.setAttribute("role", "listitem");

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

    var selector = document.createElement("div");
    selector.className = "ma-item__sel";
    selector.textContent = targetLabel(note);
    selector.title = targetLabel(note);

    var body = document.createElement("div");
    body.className = "ma-item__note";
    body.textContent = note.note || "";

    var time = document.createElement("span");
    time.className = "ma-item__time";
    time.textContent = noteTime(note);

    item.appendChild(top);
    item.appendChild(selector);
    item.appendChild(body);
    item.appendChild(time);
    return item;
  }

  function pinPosition(note) {
    if (note.rect && (note.rect.w || note.rect.h)) {
      return { x: note.rect.x + note.rect.w / 2, y: note.rect.y };
    }
    if (note.arrow) {
      return {
        x: (note.arrow.x1 + note.arrow.x2) / 2,
        y: (note.arrow.y1 + note.arrow.y2) / 2
      };
    }
    return null;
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
    if (tool !== "select") clearHighlight();
  }

  function setActive(active) {
    STATE.active = !!active;
    if (refs.toggle) {
      refs.toggle.textContent = STATE.active ? "Cerrar" : "Anotar";
      refs.toggle.setAttribute(
        "aria-label",
        STATE.active ? "Desactivar el modo de anotación" : "Activar el modo de anotación"
      );
      refs.toggle.setAttribute("aria-pressed", STATE.active ? "true" : "false");
    }
    if (refs.panel) refs.panel.hidden = !STATE.active;
    if (refs.pins) refs.pins.hidden = !STATE.active;
    if (!STATE.active) {
      closeForm();
      cancelDrawing();
      clearHighlight();
      setTool("select");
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
        if (STATE.formOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeForm();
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
      if (!STATE.active || STATE.formOpen) return;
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
      if (!STATE.active || STATE.formOpen) return;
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
      if (action === "copy") {
        copyText(JSON.stringify(STATE.notes, null, 2)).then(function (ok) {
          toast(ok ? "JSON copiado al portapapeles." : "No fue posible copiar el JSON.", !ok);
        });
      } else if (action === "reload") {
        loadNotes().then(function () {
          toast("Anotaciones recargadas.");
        });
      } else if (action === "clear") {
        clearNotes();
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
      else if (button.dataset.action === "cancel") closeForm();
    });

    refs.formText.addEventListener("keydown", function (event) {
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        saveForm();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeForm();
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
      clearHighlight();
    });
    refs.pins.addEventListener("focusin", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      highlightNote(STATE.notes[Number(pin.dataset.index)]);
    });
    refs.pins.addEventListener("focusout", function () {
      clearHighlight();
    });
    refs.pins.addEventListener("click", function (event) {
      var pin = event.target.closest ? event.target.closest(".ma-pin") : null;
      if (!pin) return;
      var note = STATE.notes[Number(pin.dataset.index)];
      if (!note || !note.selector) return;
      var el = null;
      try {
        el = document.querySelector(note.selector);
      } catch (error) {
        el = null;
      }
      if (el && el.scrollIntoView) {
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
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
    refs.count = q(".ma-count");
    refs.hint = q(".ma-hint");
    refs.list = q(".ma-list");
    refs.warn = q(".ma-warn");
    refs.pins = q(".ma-pins");
    refs.draw = q(".ma-draw");
    refs.drawRect = q(".ma-box");
    refs.drawLine = q(".ma-line");
    refs.drawHead = q(".ma-head");
    refs.highlight = q(".ma-highlight");
    refs.highlightLabel = q(".ma-highlight__label");
    refs.form = q(".ma-form");
    refs.formTool = q(".ma-form__tool");
    refs.formTarget = q(".ma-form__target");
    refs.formText = q(".ma-form__text");
    refs.saveBtn = q('[data-action="save"]');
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
