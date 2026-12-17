"use strict";

window.addEventListener("DOMContentLoaded", async () => {
  const request = window.fetch.bind(window);
  const root = document.querySelector("#memo-annotate-host")?.shadowRoot;
  const q = selector => root.querySelector(selector);
  const rows = () => [...root.querySelectorAll(".ma-item")];
  const action = name => `[data-action="${name}"]`;
  const click = name => q(action(name)).click();
  const key = (el, key, altKey = false) =>
    el.dispatchEvent(new KeyboardEvent("keydown", { key, altKey, bubbles: true, composed: true }));
  const assert = (condition, message) => { if (!condition) throw Error(message); };
  const records = async () => (await (await request("/_annotate/notes")).json()).notes;
  const wait = (check, label) => new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (check()) {
        observer.disconnect();
        clearTimeout(timeout);
        resolve();
      }
    });
    if (check()) return resolve();
    const timeout = setTimeout(() => {
      observer.disconnect();
      reject(Error(`Timeout: ${label} (${q(".ma-toast").textContent})`));
    }, 4000);
    observer.observe(root, { subtree: true, childList: true, attributes: true });
  });
  const message = text => wait(() => q(".ma-toast").textContent.includes(text), text);
  const menu = (index, name) => {
    const row = rows()[index];
    const trigger = row.querySelector(action("menu"));
    assert(trigger, "Missing row menu");
    trigger.click();
    assert(trigger.getAttribute("aria-expanded") === "true", "Menu did not expand");
    if (name) row.querySelector(action(name)).click();
    return trigger;
  };
  const select = () => document.querySelector("#target").dispatchEvent(
    new MouseEvent("click", { bubbles: true, clientX: 50, clientY: 40 })
  );
  const draw = (tool, x, y, startX = 80, startY = 60) => {
    q(`[data-tool="${tool}"]`).click();
    for (const [type, clientX, clientY] of [["mousedown", startX, startY], ["mousemove", x, y], ["mouseup", x, y]]) {
      document.body.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX, clientY }));
      if (tool === "arrow" && type === "mousemove") {
        checkArrow({ x1: startX + scrollX, y1: startY + scrollY, x2: x + scrollX, y2: y + scrollY }, "drawing");
      }
    }
  };
  const visible = el => el.getClientRects().length && getComputedStyle(el).visibility === "visible";
  const visibleLines = () => [...root.querySelectorAll("svg line")].filter(visible);
  const checkArrow = ({ x1, y1, x2, y2 }, state, savedMark) => {
    const lines = visibleLines();
    assert(lines.length === 1 && !visible(q(".ma-highlight")), `${state}: expected one arrow, no rectangle`);
    const line = lines[0], svg = line.ownerSVGElement, head = svg.querySelector("polygon");
    const style = getComputedStyle(svg), stroke = getComputedStyle(line);
    const color = savedMark ? "rgb(217, 130, 43)" : "rgb(12, 143, 131)";
    assert(head && visible(head) && head.points.length === 3 && stroke.stroke !== "none" &&
      stroke.stroke === getComputedStyle(head).fill && stroke.animationName === "none", `${state}: line and solid head`);
    if (state !== "drawing") {
      assert(stroke.stroke === color && style.pointerEvents === "none" && style.position === "absolute" &&
        style.backgroundColor === "rgba(0, 0, 0, 0)" && style.borderStyle === "none" && style.boxShadow === "none" &&
        !svg.querySelector("rect") && svg.getBoundingClientRect().width && svg.getBoundingClientRect().height &&
        (savedMark ? line.closest(savedMark) : !line.closest(".ma-mark")), `${state}: arrow styling`);
    }
    const at = (node, x, y, expectedX, expectedY) => {
      const p = new DOMPoint(x, y).matrixTransform(node.getScreenCTM());
      return Math.hypot(p.x + scrollX - expectedX, p.y + scrollY - expectedY) < 0.1;
    };
    const [tip, a, b] = head.points;
    assert(at(line, line.x1.baseVal.value, line.y1.baseVal.value, x1, y1) &&
      at(line, line.x2.baseVal.value, line.y2.baseVal.value, x2, y2) && at(head, tip.x, tip.y, x2, y2),
      `${state}: arrow endpoints ${x1},${y1} to ${x2},${y2}`);
    const dx = x2 - x1, dy = y2 - y1;
    const side = p => (p.x - tip.x) * dy - (p.y - tip.y) * dx;
    const behind = p => (tip.x - p.x) * dx + (tip.y - p.y) * dy;
    assert(side(a) * side(b) < 0 && [a, b].every(p => behind(p) > 0 && behind(p) < dx * dx + dy * dy),
      `${state}: head must point forward and leave a visible shaft`);
  };
  const checkPin = (pin, { x1, y1, x2, y2 }) => {
    const bounds = pin.getBoundingClientRect();
    const x = bounds.x + bounds.width / 2 + scrollX, y = bounds.y + bounds.height / 2 + scrollY;
    const tail = Math.hypot(x - x1, y - y1);
    const clear = t => Math.hypot(x - x1 - t * (x2 - x1), y - y1 - t * (y2 - y1)) > bounds.width / 2;
    assert(tail <= 40 && [0, 0.25, 0.5, 0.75, 1].every(clear) &&
      bounds.left >= 0 && bounds.top >= 0 && bounds.right <= innerWidth && bounds.bottom <= innerHeight,
      `Pin must sit next to ${x1},${y1} without hiding the arrow`);
  };
  const visibleOutline = (selector, rect) => {
    const outline = q(`${selector} rect`);
    if (!outline) return false;
    const stroke = outline.getBBox();
    const bounds = q(selector).getBoundingClientRect();
    return stroke.width > 0 && stroke.height > 0 && getComputedStyle(outline).stroke !== "none" &&
      bounds.x + bounds.width / 2 === rect.x + rect.w / 2 &&
      bounds.y + bounds.height / 2 === rect.y + rect.h / 2 &&
      bounds.width === Math.max(8, rect.w) && bounds.height === Math.max(8, rect.h);
  };
  let copied;
  let media, calls = 0, constraints;
  Object.defineProperty(navigator, "mediaDevices", { value: {
    getDisplayMedia(options) { calls++; constraints = options; return media(); }
  } });
  Object.defineProperty(navigator, "clipboard", { value: { writeText: text => { copied = text; } } });
  document.execCommand = () => false;
  const instructions = async index => {
    copied = null;
    menu(index, "instructions");
    await message("Instrucciones copiadas");
    return copied;
  };

  try {
    await wait(() => rows().length === 1, "initial load");
    const toggle = q(".ma-toggle"), form = q(".ma-form"), text = q("textarea");
    const panel = q(".ma-panel"), pin = q(".ma-pin");
    const reload = q(action("reload")), clear = q(action("clear"));
    assert(!root.activeElement, "Initial load should not move focus");
    assert(toggle.textContent === "Editar", "Initial mode");
    key(window, "a", true);
    assert(toggle.textContent === "Cerrar" && !panel.hidden, "Alt+A");
    assert(getComputedStyle(q(".ma-mark rect")).animationName === "none", "Reduced motion");
    rows()[0].click();
    assert(!q(".ma-mark"), "Row click");
    pin.click();
    assert(q(".ma-mark"), "Pin click");
    key(rows()[0], "Enter");
    assert(!q(".ma-mark"), "Row Enter");
    key(rows()[0], " ");
    assert(q(".ma-mark"), "Row Space");
    const trigger = menu(0);
    assert(root.activeElement === q(action("edit")), "Menu keyboard focus");
    key(root.activeElement, "End");
    assert(root.activeElement === q(action("delete")), "Keyboard navigation");
    key(root.activeElement, " ");
    key(root.activeElement, "Escape");
    assert(root.activeElement === trigger && trigger.ariaExpanded === "false", "Menu Escape");
    assert(q(".ma-mark") && rows()[0].textContent.includes("Pendiente") &&
      rows()[0].textContent.includes("Media"), "Legacy defaults, menu does not toggle");

    const handle = q(".ma-handle");
    const left = () => panel.getBoundingClientRect().left;
    const start = left();
    handle.focus();
    key(handle, "ArrowLeft");
    assert(left() < start, "Keyboard panel movement");
    for (let i = 0; i < 200; i++) key(handle, "ArrowLeft");
    assert(left() >= 0 && left() < 32, "Clamped movement");
    const pointer = (el, type, clientX) =>
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, clientX }));
    pointer(q(action("minimize")), "pointerdown", 0);
    pointer(handle, "pointermove", 100);
    assert(left() < 32, "No drag from header controls");
    pointer(handle, "pointerdown", 0);
    pointer(handle, "pointermove", 100);
    pointer(handle, "pointerup", 100);
    assert(left() === 100, "Pointer drag");
    select();
    const status = q('[name="status"]'), priority = q('[name="priority"]');
    assert(!form.hidden && status.value === "pending" && priority.value === "medium", "New defaults");
    click("save");
    assert(!form.hidden && text.classList.contains("is-invalid"), "Blank rejected");
    text.value = "Cambiar <b>texto</b>";
    status.value = "in_progress";
    priority.value = "high";
    click("minimize");
    assert(!q(".ma-list").getClientRects().length && q(".ma-count").getClientRects().length &&
      !q(".ma-pins").hidden && q(".ma-highlight.is-selected"), "Independent minimization");
    click("minimize");
    assert(text.value.includes("Cambiar") && status.value === "in_progress", "Restore preserves draft");
    key(text, "Enter");
    await wait(() => rows().length === 2, "create");
    assert(!q(".ma-item b") && rows()[1].textContent.includes("En proceso") &&
      rows()[1].textContent.includes("Alta"), "Safe rendering and new fields");
    const [before, other] = await records();
    assert(other.selector === "#target" && other.priority === "high", "Saved selection");

    rows()[0].click();
    menu(0, "edit");
    assert(text.value === before.note && priority.value === "medium", "Prefill");
    text.value = "Discard";
    key(text, "Escape");
    assert(form.hidden && root.activeElement === q(action("menu")), "Cancel and restore focus");
    menu(0, "edit");
    assert(text.value === before.note, "Cancel did not mutate original");
    text.value = "Revisada";
    status.value = "resolved";
    priority.value = "low";
    let attempts = 0;
    window.fetch = () => { attempts++; return Promise.resolve(new Response("", { status: 500 })); };
    click("save");
    key(text, "Enter");
    click("reload");
    await wait(() => !q(action("save")).disabled, "edit failure");
    assert(attempts === 1 && !form.hidden && text.value === "Revisada" && rows().length === 2 &&
      q(".ma-warn").hidden && q(".ma-toast.is-warn"), "Draft retry, no duplicate request or local row");
    window.fetch = request;
    click("save");
    await wait(() => form.hidden, "edit retry");
    const [edited, unchanged] = await records();
    assert(edited.id === before.id && edited.metadata[1] === 2 && edited.note === "Revisada" &&
      unchanged.id === other.id && rows()[0].classList.contains("is-mark-hidden"), "Edit preserves identity");
    reload.focus();
    click("reload");
    await message("recargadas");
    assert(root.activeElement === reload, "Reload focus");
    assert(rows()[0].textContent.includes("Resuelta") && rows()[0].textContent.includes("Baja"), "Persisted");
    window.fetch = () => Promise.resolve(new Response("", { status: 500 }));
    click("reload");
    reload.blur(); // Some browsers blur disabled controls, even for fast requests.
    await wait(() => q(".ma-toast.is-warn"), "reload failure");
    assert(root.activeElement === reload, "Failed reload focus");
    assert(rows().length === 2 && !q(".ma-toast").textContent.includes("recargadas"), "Keep list on error");
    window.fetch = request;
    click("reload");
    handle.focus();
    await wait(() => !reload.disabled, "reload after moving focus");
    assert(root.activeElement === handle, "Reload stole focus from handle");

    let confirmations = 0;
    window.confirm = () => ++confirmations > 1;
    menu(0, "delete");
    assert(confirmations === 1 && rows().length === 2, "Cancel delete");
    await request("/_annotate/notes/" + encodeURIComponent(edited.id), {
      method: "PATCH", body: JSON.stringify({ original: edited, changes: { note: "Otra sesión" } })
    });
    menu(0, "edit");
    text.value = "Borrador";
    click("save");
    await wait(() => !q(".ma-error").hidden, "stale edit");
    assert(text.value === "Borrador" && q(".ma-error").textContent.includes("Recargue"), "Conflict recovery");
    click("cancel");
    menu(0, "delete");
    await wait(() => !q(action("menu")).disabled, "stale delete");
    assert(rows().length === 2 && q(".ma-toast.is-warn"), "Stale delete");
    click("reload");
    await message("recargadas");
    menu(0, "delete");
    await wait(() => rows().length === 1, "delete");
    assert((await records())[0].id === other.id && q(".ma-mark"), "Removed only requested note");

    const target = document.querySelector("#target");
    target.style.cssText += ";width:156px;color:rgb(17,34,51);font-size:19px;padding:7px;border:2px solid";
    menu(0, "edit");
    const inspector = q(".ma-form details");
    assert(inspector && !inspector.hidden, "Missing CSS disclosure");
    inspector.querySelector("summary").click();
    const css = inspector.querySelector("pre").textContent;
    for (const value of ["width: 156px", "height: 80px", "color: rgb(17, 34, 51)",
      "font-size: 19px", "padding: 7px", "border", "2px solid"]) {
      assert(css.includes(value), `Missing computed ${value}: ${css}`);
    }
    click("cancel");
    const content = await instructions(0);
    for (const value of [location.href, "#target", other.note, "Alta", "En proceso", css]) {
      assert(content.includes(value), `Instructions missing ${value}`);
    }
    assert(q(".ma-mark"), "Copy does not toggle mark");
    click("copy");
    await message("JSON copiado");
    assert(JSON.parse(copied)[0].id === other.id && !copied.includes("font-size:"), "Copy JSON");
    window.fetch = async () => Response.json({ notes: [{ ...other, image: "images/example.png" }] });
    click("reload");
    await message("recargadas");
    assert((await instructions(0)).includes("images/example.png"), "Relative image reference");
    window.fetch = request;
    click("reload");
    await message("recargadas");

    const duplicate = target.cloneNode();
    history.replaceState(null, "", "/other");
    for (const reason of ["other page", "duplicate", "missing"]) {
      if (reason === "duplicate") { history.replaceState(null, "", "/"); target.after(duplicate); }
      if (reason === "missing") { duplicate.remove(); target.remove(); }
      menu(0, "edit");
      assert(inspector.textContent.includes("no disponible"), `Inspector: ${reason}`);
      click("cancel");
      const unavailable = await instructions(0);
      assert(unavailable.includes(other.url) && !unavailable.includes("font-size:"), `Copy: ${reason}`);
    }
    document.body.prepend(target);
    select();
    assert(!inspector.hidden && inspector.textContent.includes("156px"), "New element inspector");
    click("cancel");
    const missing = [];
    for (const [tool, x, y, x1 = 80, y1 = 60] of [["box", 30, 25], ["arrow", 30, 25], ["arrow", 30, 60],
      ["arrow", 80, 25], ["arrow", 205, 90], ["arrow", 86, 60], ["arrow", 8, 40, 2, 40],
      ["arrow", 24, 24, 1, 1], ["arrow", innerWidth - 1, innerHeight - 1], ["box", 30, 59]]) {
      const rect = { x: Math.min(x, x1), y: Math.min(y, y1), w: Math.abs(x1 - x), h: Math.abs(y1 - y) };
      const arrow = { x1, y1, x2: x, y2: y };
      const checkOutline = (state, selector) => {
        if (tool === "arrow") return checkArrow(arrow, state, state === "saved" ? selector : null);
        if (!visibleOutline(selector, rect)) missing.push(`${tool} ${x},${y} ${state}`);
      };
      draw(tool, x, y, x1, y1);
      assert(!form.hidden && inspector.hidden && !q(".ma-form pre").textContent, `No inspector for ${tool}`);
      checkOutline("draft", ".ma-highlight.is-selected");
      text.value = tool;
      click("save");
      await wait(() => form.hidden, `save ${tool}`);
      const index = rows().length - 1;
      const saved = (await records())[index];
      assert(JSON.stringify(saved.rect) === JSON.stringify(rect) &&
        (tool !== "arrow" || JSON.stringify(saved.arrow) === JSON.stringify(arrow)), `Raw geometry: ${tool}`);
      const mark = `.ma-mark[data-note-id="${saved.id}"]`;
      checkOutline("saved", mark);
      if (tool === "arrow") {
        assert(document.documentElement.scrollWidth === innerWidth && document.documentElement.scrollHeight === innerHeight,
          "The arrow must not add scrollbars");
        click("reload");
        await wait(() => !reload.disabled, "reload arrow");
        checkArrow(arrow, "reloaded", mark);
      }
      const pin = q(`.ma-pin[data-index="${index}"]`);
      if (tool === "arrow") checkPin(pin, arrow);
      else assert(pin.style.left === `${x + rect.w / 2}px` && pin.style.top === `${y}px`, "Raw pin position");
      pin.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      checkOutline("hover", ".ma-highlight:not(.is-selected)");
      if (tool === "arrow") {
        pin.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }));
        checkArrow(arrow, "leave", mark);
        pin.focus();
        checkArrow(arrow, "focus");
        pin.click();
        assert(!q(mark) && !visibleLines().length, "Toggle off while focused");
        menu(index, "edit");
        checkArrow(arrow, "edit hidden mark");
        click("cancel");
        assert(!q(mark) && !visibleLines().length, "Cancel restores hidden mark state");
        rows()[index].click();
        checkArrow(arrow, "toggle on", mark);
      }
      menu(index, "edit");
      checkOutline("edit", ".ma-highlight.is-selected");
      click("cancel");
      if (tool === "arrow") checkArrow(arrow, "cancel", mark);
      if (tool === "arrow" && x === 205) {
        menu(index, "edit");
        text.value = "Ajustar el texto";
        click("save");
        await wait(() => form.hidden, "save arrow edit");
        checkArrow(arrow, "edited", mark);
        const updated = (await records())[index];
        assert(JSON.stringify(updated.rect) === JSON.stringify(rect) &&
          JSON.stringify(updated.arrow) === JSON.stringify(arrow), "Edit changed the arrow geometry");
      }
      const geometry = await instructions(index);
      const expected = tool === "box" ? `x: ${x}, y: ${y}, ancho: ${rect.w}, alto: ${rect.h}`
        : `(${x1}, ${y1}) a (${x}, ${y})`;
      assert(geometry.includes(expected) && !geometry.includes("CSS"), `Geometry: ${tool}`);
      menu(index, "delete");
      await wait(() => rows().length === 1, `remove ${tool}`);
    }
    assert(!missing.length, `Missing outlines: ${missing.join("; ")}`);
    document.body.style.cssText += ";height:200vh;width:200vw";
    scrollTo(30, 50);
    draw("arrow", 125, 110);
    const scrolled = { x1: 110, y1: 110, x2: 155, y2: 160 };
    scrollTo(15, 20);
    checkArrow(scrolled, "scrolled draft");
    click("cancel");
    assert(!visibleLines().length, "Discard draft arrow");
    window.fetch = async () => Response.json({ notes: [
      { tool: "arrow", arrow: scrolled },
      { id: "invalid", tool: "arrow", arrow: { x1: null }, rect: before.rect }
    ] });
    click("reload");
    await wait(() => !reload.disabled, "load legacy arrows");
    scrollTo(0, 0);
    const existing = '.ma-mark[data-note-id=""]';
    checkArrow(scrolled, "arrow without rect", existing);
    checkPin(q(".ma-pin"), scrolled);
    assert(visibleOutline('.ma-mark[data-note-id="invalid"]', before.rect), "Incomplete arrow falls back to rect");
    q(".ma-pin").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    scrollTo(10, 10);
    checkArrow(scrolled, "scrolled hover");
    q('[data-tool="select"]').click();
    checkArrow(scrolled, "change tool", existing);
    menu(0, "edit");
    toggle.click();
    assert(form.hidden && !visibleLines().length, "Close mode while editing");
    toggle.click();
    checkArrow(scrolled, "reopen mode", existing);
    scrollTo(0, 0);
    document.body.style.removeProperty("height");
    document.body.style.removeProperty("width");

    const farY = innerHeight + 300;
    const down = { x1: 100, y1: 100, x2: 100, y2: farY };
    const up = { x1: 200, y1: farY, x2: 200, y2: 100 };
    const rendered = async () => {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    };
    window.fetch = async () => Response.json({ notes: [
      { tool: "arrow", arrow: down }, { tool: "arrow", arrow: up }
    ] });
    click("reload");
    await wait(() => !reload.disabled, "load arrows before page expansion");
    const downPin = q('.ma-pin[data-index="0"]'), upPin = q('.ma-pin[data-index="1"]');
    const savedDown = q('.ma-arrow[data-index="0"]'), savedUp = q('.ma-arrow[data-index="1"]');
    downPin.focus();
    const activeDown = q(".ma-arrow:not(.ma-mark)");
    await rendered();
    assert(document.documentElement.scrollHeight === innerHeight, "Off-page arrow added a scrollbar");
    document.body.style.height = `${farY + 300}px`;
    await rendered();
    assert(root.activeElement === downPin && !visible(savedDown) && visible(activeDown),
      "Page growth lost focus or duplicated the highlight");
    const containsTip = svg => {
      const head = svg.querySelector("polygon"), tip = head.points[0];
      const point = new DOMPoint(tip.x, tip.y).matrixTransform(head.getScreenCTM());
      const bounds = svg.getBoundingClientRect();
      return point.x === down.x2 && point.y === down.y2 && point.y < bounds.bottom && point.y >= bounds.top &&
        point.x >= bounds.left && point.x < bounds.right;
    };
    assert(containsTip(activeDown), "Page growth left the highlighted arrow tip clipped");
    downPin.blur();
    assert(containsTip(savedDown) && savedUp.getBoundingClientRect().bottom > farY,
      "Page growth left a saved arrow clipped");
    scrollTo(0, farY - innerHeight / 2);
    checkPin(upPin, up);
    scrollTo(0, 0);
    document.body.style.removeProperty("height");
    await rendered();
    assert(document.documentElement.scrollHeight === innerHeight, "Arrows kept the page expanded");
    window.fetch = request;
    click("reload");
    await wait(() => !reload.disabled, "restore notes");
    const write = navigator.clipboard.writeText;
    navigator.clipboard.writeText = () => Promise.reject(Error("denied"));
    menu(0, "instructions");
    await message("copiar las instrucciones");
    assert(q(".ma-toast.is-warn"), "Clipboard failure");
    navigator.clipboard.writeText = write;
    q('[data-tool="select"]').click();
    select();
    const capture = q(action("capture")), discard = q(action("discard")), preview = q(".ma-form img");
    const save = q(action("save")), cancel = q(".ma-form__foot " + action("cancel"));
    const hint = q(".ma-form__foot .ma-form__hint");
    const enter = options => text.dispatchEvent(new KeyboardEvent("keydown",
      { key: "Enter", bubbles: true, cancelable: true, ...options }));
    const plain = existing => {
      assert(!capture.hidden && capture.textContent === (existing ? "Cambiar captura" : "Adjuntar captura") &&
        discard.hidden && !save.disabled && save.textContent === "Guardar" && !hint.hidden &&
        hint.textContent.includes("Enter: guardar"), "Ordinary save and shortcuts");
    };
    const pending = () => {
      assert(save.disabled && hint.hidden && !save.title && !discard.hidden && !discard.disabled &&
        !cancel.hidden && !cancel.disabled, "Pending preview must block only saving");
      text.focus();
      assert(!enter() && root.activeElement === text, "Pending Enter");
      save.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      assert(!form.hidden && !discard.disabled && !discard.hidden, "Direct save bypassed pending review");
    };
    const ready = replacement => {
      assert(!preview.hidden && preview.naturalWidth && preview.getClientRects().length &&
        capture.hidden && !discard.hidden && discard.textContent === (replacement ? "Deshacer cambio" : "Quitar") &&
        q(".ma-capture [role=status]").textContent === "Captura", "Review header and image");
      assert(!save.disabled && save.textContent === "Guardar con imagen" && !save.title &&
        form.querySelectorAll(".ma-btn--primary").length === 1 && save.matches(".ma-form__foot .ma-btn--primary") &&
        hint.hidden && !cancel.hidden && cancel.textContent === "Cancelar", "Single explicit save action");
      assert(root.activeElement !== save, "Preview must not focus upload automatically");
      assert(form.innerText.includes("se reemplazará la imagen anterior") === replacement, "Replacement warning");
    };
    assert(capture && calls === 0, "Missing explicit capture control");
    plain(false);
    const getDisplayMedia = navigator.mediaDevices.getDisplayMedia;
    delete navigator.mediaDevices.getDisplayMedia;
    click("capture");
    await message("pegar");
    assert(!form.hidden && !q(action("save")).disabled, "Unsupported capture blocks saving");
    navigator.mediaDevices.getDisplayMedia = getDisplayMedia;
    q(".ma-toast").textContent = "";
    media = () => Promise.reject(Error("denied"));
    click("capture");
    await message("pegar");
    assert(calls === 1 && constraints.audio === false && constraints.video, "Only request video");
    text.value = "Sin imagen";
    click("save");
    await wait(() => form.hidden, "save after denial");
    assert(!(await records())[1].image, "Denial is optional");
    menu(1, "delete");
    await wait(() => rows().length === 1, "remove plain annotation");

    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const stream = () => canvas.captureStream();
    const ended = stream => stream.getTracks().every(track => track.readyState === "ended");
    const late = stream();
    let grant;
    media = () => new Promise(resolve => { grant = resolve; });
    select();
    text.value = "Pending";
    click("capture");
    pending();
    key(text, "Escape");
    select();
    grant(late);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert(ended(late) && preview.hidden && !text.value && (await records()).length === 1,
      "Late permission leaked to next form");
    plain(false);
    const failed = stream();
    media = async () => failed;
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = () => Promise.reject(Error("playback failed"));
    q(".ma-toast").textContent = "";
    click("capture");
    await message("pegar");
    HTMLMediaElement.prototype.play = play;
    assert(ended(failed), "Playback failure must stop capture");
    plain(false);
    const waiting = stream();
    media = async () => waiting;
    HTMLMediaElement.prototype.play = () => new Promise(() => {});
    click("capture");
    await Promise.resolve();
    key(text, "Escape");
    assert(ended(waiting) && form.hidden, "Escape during playback must stop capture");
    HTMLMediaElement.prototype.play = play;
    select();
    const live = stream();
    media = async () => live;
    const timer = setInterval(() => ctx.fillRect(0, 0, 100, 100), 25);
    text.value = "Captura revisada";
    click("capture");
    await wait(() => !preview.hidden && !save.disabled, "capture preview");
    clearInterval(timer);
    assert(ended(live) && (await records()).length === 1, "Track stopped before review");
    ready(false);
    const url = preview.src;
    for (const ctrlKey of [false, true]) {
      text.focus();
      assert(enter({ shiftKey: true }) && enter({ isComposing: true }) && root.activeElement === text,
        "Preserve line breaks and composition");
      assert(!enter({ ctrlKey }) && root.activeElement === save && preview.src === url && !save.disabled,
        "Enter should focus the save action without submitting or discarding");
      assert(!save.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat: true, cancelable: true })),
        "Holding Enter must not activate the newly focused button");
    }
    assert((await records()).length === 1, "Review shortcut uploaded an image");
    click("save");
    await wait(() => form.hidden, "save capture directly");
    assert((await records())[1].image && !preview.hasAttribute("src"), "Missing capture upload");
    assert(await request(url).then(() => false, () => true), "Saved URL not revoked");
    menu(1, "delete");
    await wait(() => rows().length === 1, "remove capture");

    const paste = async () => {
      const file = new File([await new Promise(resolve => canvas.toBlob(resolve))], "clip.png",
        { type: "image/png" });
      const clipboardData = new DataTransfer();
      clipboardData.items.add(file);
      const event = new Event("paste", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "clipboardData", { value: clipboardData });
      text.dispatchEvent(event);
      assert(event.defaultPrevented, "Image should not paste into text");
      await wait(() => !preview.hidden && preview.src.startsWith("blob:") && !save.disabled, "paste preview");
    };
    select();
    text.value = "Cancel";
    attempts = 0;
    window.fetch = () => { attempts++; return Promise.reject(Error("unexpected upload")); };
    const decode = preview.decode.bind(preview);
    let finishDecode;
    preview.decode = () => new Promise(resolve => { finishDecode = resolve; });
    const pasting = paste();
    await wait(() => finishDecode, "preview awaiting decode");
    pending();
    preview.decode = decode;
    await decode();
    finishDecode();
    await pasting;
    ready(false);
    const canceled = preview.src;
    cancel.click();
    window.fetch = request;
    assert(!attempts && form.hidden && !text.value && (await records()).length === 1 &&
      await request(canceled).then(() => false, () => true), "Cancel should discard the draft and revoke its URL");

    select();
    text.value = "Plain";
    status.value = "resolved";
    priority.value = "low";
    await paste();
    const removed = preview.src;
    click("discard");
    plain(false);
    assert(preview.hidden && !preview.hasAttribute("src") && text.value === "Plain" &&
      status.value === "resolved" && priority.value === "low" &&
      await request(removed).then(() => false, () => true), "Remove only the proposed image");
    key(text, "Enter");
    await wait(() => form.hidden, "text-only Enter after removal");
    assert(!(await records())[1].image, "Removed image was uploaded");
    menu(1, "delete");
    await wait(() => rows().length === 1, "remove text-only annotation");

    select();
    text.value = "Con imagen";
    await paste();
    ready(false);
    copied = null;
    attempts = 0;
    window.fetch = () => { attempts++; return Promise.reject(Error("offline")); };
    click("save");
    click("save");
    key(text, "Enter");
    await wait(() => !q(".ma-error").hidden, "attachment failure");
    assert(attempts === 1 && !form.hidden && text.value === "Con imagen" && rows().length === 1 && !copied &&
      !preview.hidden && !q(action("discard")).hidden, "Attachment retry, no failed copy");
    ready(false);
    window.fetch = request;
    click("save");
    await wait(() => form.hidden, "attachment retry");
    click("reload");
    await message("recargadas");
    const saved = (await records())[1];
    assert(saved.image && (await instructions(1)).includes(saved.image), "Image reference");
    menu(1, "edit");
    const imagePath = `/_annotate/notes/${saved.id}/image`;
    assert(preview.src.endsWith(imagePath), "View only by ID");
    plain(true);
    await preview.decode();
    text.value = "Updated";
    status.value = "in_progress";
    priority.value = "high";
    await paste();
    ready(true);
    assert(root.getElementById(save.getAttribute("aria-describedby"))?.textContent.includes("se reemplazará"),
      "The save action must announce that it replaces the original");
    key(text, "Enter");
    assert(root.activeElement === save && !save.disabled && (await records())[1].image === saved.image,
      "Enter must not replace the saved image");
    click("discard");
    plain(true);
    assert(!save.hasAttribute("aria-describedby") && preview.src.endsWith(imagePath) &&
      text.value === "Updated" && status.value === "in_progress" &&
      priority.value === "high", "Restore previous image and preserve other edits");
    enter({ ctrlKey: true });
    await wait(() => form.hidden, "save with unchanged attachment");
    const updated = (await records())[1];
    assert(updated.image === saved.image && updated.note === "Updated", "Undo preserved stored image");
    menu(1, "edit");
    await paste();
    ready(true);
    const replacement = preview.src;
    window.fetch = async () => new Response("", { status: 500 });
    click("save");
    await wait(() => !q(".ma-error").hidden, "failed replacement");
    window.fetch = request;
    assert(preview.src === replacement && (await records())[1].image === saved.image,
      "Replacement failure lost the preview or original");
    ready(true);
    click("save");
    await wait(() => form.hidden, "replace image");
    assert((await records())[1].image !== saved.image, "Replacement not saved");
    let confirmation;
    window.confirm = message => { confirmation = message; return true; };
    window.fetch = async (...args) => {
      const response = await request(...args);
      return new Response(response.body, { status: response.status, headers: { "X-Annotate-Cleanup": "failed" } });
    };
    menu(1, "delete");
    await wait(() => rows().length === 1, "delete attachment");
    window.fetch = request;
    assert(confirmation.includes("imagen") && q(".ma-toast.is-warn").textContent.includes("eliminada"),
      "Confirm attachment deletion and report cleanup separately");
    copied = null;
    select();
    text.value = "Local";
    window.fetch = () => Promise.reject(Error("offline"));
    click("save");
    await wait(() => !q(".ma-warn").hidden && copied, "failed create");
    window.fetch = request;
    assert(JSON.parse(copied).status === "pending" && q(action("download")), "Failure recovery");
    let download;
    window.addEventListener("click", event => {
      const link = event.composedPath()[0];
      if (!link.download) return;
      event.preventDefault();
      download = request(link.href).then(response => response.json());
    }, true);
    click("download");
    assert(download && (await download)[0].note === "Local" && form.hidden, "Download failed create");
    click("reload");
    await message("recargadas");
    assert(rows().length === 2 && !rows()[1].querySelector(action("menu")), "Local only");
    window.fetch = () => Promise.reject(Error("offline"));
    clear.focus();
    click("clear");
    clear.blur();
    await wait(() => !clear.disabled, "failed clear");
    assert(root.activeElement === clear && rows().length === 2, "Failed clear focus and list");
    window.fetch = request;
    click("clear");
    clear.blur();
    await wait(() => q(".ma-empty"), "clear");
    assert(root.activeElement === clear, "Clear focus");
    assert(confirmation.includes("imágenes"), "Confirm image cleanup");
    assert(!(await records()).length && q(".ma-warn").hidden, "Cleared");
    reload.focus();
    let refocused = false;
    const focusReload = reload.focus.bind(reload);
    reload.focus = (...args) => { refocused = true; focusReload(...args); };
    click("reload");
    toggle.click();
    await wait(() => !reload.disabled, "reload while closed");
    // Firefox can defer blurring the hidden button until the next render.
    if (root.activeElement === reload) {
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
    }
    delete reload.focus;
    assert(!refocused, "Reload tried to restore focus after closing");
    assert(panel.hidden && q(".ma-pins").hidden && root.activeElement !== reload, "Exit");
    await request("/result", { method: "POST", body: JSON.stringify({ ok: true }) });
  } catch (error) {
    await request("/result", { method: "POST", body: JSON.stringify({ error: String(error), stack: error.stack }) });
  }
});
