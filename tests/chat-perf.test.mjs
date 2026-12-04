import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import {
  rowMargin,
  rowKeyOf,
  promptItems,
  promptOffsets,
  allMeasuredUpTo,
  clampInnerScroll,
  jumpOffset,
  activePromptKey,
  isRowInViewport,
} from "../mods/chat/outline.js";

test("isRowInViewport culls rows far outside overscan window", () => {
  assert.equal(isRowInViewport(0, 60, 5000, 600, 560), false);
  assert.equal(isRowInViewport(4400, 60, 5000, 600, 560), true);
  assert.equal(isRowInViewport(5100, 200, 5000, 600, 560), true);
  assert.equal(isRowInViewport(6200, 100, 5000, 600, 560), false);
});

test("Viewport culling skips entry() for off-screen measured rows and boundary scroll skips redraws", () => {
  const source = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class Chat", "class Chat");

  const elements = new Map();
  function element() {
    const state = { children: [] };
    let proxy;
    proxy = new Proxy(state, {
      get: (_target, key) => (...args) => {
        if (key === "id") { state.id = args[0]; elements.set(args[0], state); }
        else if (key === "h") state.h = args[0];
        else if (key === "on_scroll_wheel") state.wheel = args[0];
        else if (key === "when") { if (args[0]) args[1](proxy); }
        else if (key === "child") state.children.push(args[0]);
        else if (key === "children") state.children.push(...args[0]);
        return proxy;
      },
    });
    return proxy;
  }

  const Chat = runInNewContext(source + "\nChat", {
    View: class {},
    appWindow: () => ({ platform: "macos" }),
    div: element,
    v_flex: element,
    h_flex: element,
    withPending: (shown) => shown,
    promptItems,
    promptOffsets,
    jumpOffset,
    activePromptKey,
    rowMargin,
    rowKeyOf,
    allMeasuredUpTo,
    clampInnerScroll,
    isRowInViewport,
  });

  const ents = [];
  const heights = new Map();
  for (let i = 1; i <= 40; i++) {
    ents.push({ key: `u${i}`, kind: "user", text: `Q${i}` });
    ents.push({ key: `a${i}`, kind: "assistant", text: `A${i}` });
    heights.set(`u${i}`, 60);
    heights.set(`a${i}`, 400);
  }
  const renderedKeys = [];
  const view = Object.assign(Object.create(Chat.prototype), {
    off: 0,
    contentH: 20000,
    viewH: 600,
    width: 1200,
    limit: 100,
    open: new Set(),
    t: {},
    pending: [],
    entryHeights: heights,
    bannerH: 0,
    settle() {},
    shown: () => ({ start: 0, ents }),
    streamShown: () => null,
    entry: (e) => { renderedKeys.push(e.key); return element(); },
  });

  view.body({});
  // At bottom (off=0), early messages like u1/a1 must be replaced by lightweight placeholders
  assert.ok(renderedKeys.length < 20, `expected fewer than 20 rendered entries, got ${renderedKeys.length}`);
  assert.ok(!renderedKeys.includes("u1"), "far off-screen entry u1 should be culled");
  assert.ok(elements.has("ph-u1"), "culled entry u1 should emit an exact-height placeholder");
  assert.equal(elements.get("ph-u1").h, 60);
  assert.ok(renderedKeys.includes("a40"), "tail entry a40 must stay rendered");

  // Boundary wheel scroll at bottom (delta.y < 0 tries to scroll further down past off=0) must NOT redraw
  let redraws = 0;
  const cx = { notify() { redraws++; } };
  elements.get("scroll").wheel({ delta: { y: -40 } }, cx);
  assert.equal(redraws, 0);
  elements.get("scroll").wheel({ delta: { y: 40 } }, cx);
  assert.equal(redraws, 1);
  assert.equal(view.off, 40);
});

test("changeHover lazily defers diffLines/diffGroups until the file trigger is hovered", () => {
  const source = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class Chat", "class Chat");

  let diffCalls = 0;
  function element() {
    const state = {};
    let proxy;
    proxy = new Proxy(state, {
      get: (_target, key) => {
        if (key === "_state") return state;
        return (...args) => {
          if (key === "on_hover") state.hover = args[0];
          if (key === "when") { if (args[0]) args[1](proxy); }
          return proxy;
        };
      },
    });
    return proxy;
  }
  const HoverCard = { new: () => element() };
  const TextView = { html: () => element() };

  const Chat = runInNewContext(source + "\nChat", {
    View: class {},
    appWindow: () => ({ platform: "macos" }),
    div: element,
    v_flex: element,
    h_flex: element,
    HoverCard,
    TextView,
    layout: () => ({}),
    settings: () => ({ font_family: "JetBrains Mono" }),
    sidebarVisible: () => false,
    hoverGeometry: () => ({ anchor: "top_left", width: 400, height: 300 }),
    diffLines: (f) => { diffCalls++; return String(f.diff ?? "").split("\n"); },
    diffGroups: (lines) => [{ kind: "added", text: lines.join("\n") }],
  });

  const view = Object.assign(Object.create(Chat.prototype), {
    width: 1100,
    viewH: 700,
    hoveredDiffId: null,
  });
  const file = { path: "/repo/a.js", diff: "+line 1\n+line 2" };
  const trigger = element();
  view.changeHover("c1-0", trigger, file, "c1", {});
  assert.equal(diffCalls, 0, "unhovered changeHover must not parse diff lines");

  // Hovering trigger sets hoveredDiffId and builds diff on next render (and caches thereafter)
  const cx = { notify() {}, timer: { after() {} } };
  trigger._state.hover(true, cx);
  assert.equal(view.hoveredDiffId, "c1-0");
  view.changeHover("c1-0", element(), file, "c1", {});
  assert.equal(diffCalls, 1, "hovered changeHover parses diff once");
  view.changeHover("c1-0", element(), file, "c1", {});
  assert.equal(diffCalls, 1, "subsequent renders hit diff cache");
});

test("Scroll coalescing batches rapid 120Hz wheel events into 16ms frames and themes are fully opaque", () => {
  const source = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class Chat", "class Chat");

  let now = 10000;
  class Clock extends Date { static now() { return now; } }
  const Chat = runInNewContext(source + "\nChat", {
    View: class {},
    appWindow: () => ({ platform: "macos" }),
    Date: Clock,
  });
  const view = Object.create(Chat.prototype);
  let notifies = 0;
  const timers = [];
  const cx = {
    notify() { notifies++; },
    timer: { after(ms, fn) { timers.push({ ms, fn }); } },
  };

  // First wheel event fires immediately (0ms latency)
  view.scheduleScrollNotify(cx);
  assert.equal(notifies, 1);
  assert.equal(timers.length, 0);

  // Rapid burst within 16ms schedules only one trailing frame
  now += 4;
  view.scheduleScrollNotify(cx);
  now += 4;
  view.scheduleScrollNotify(cx);
  now += 4;
  view.scheduleScrollNotify(cx);
  assert.equal(notifies, 1);
  assert.equal(timers.length, 1);
  assert.equal(timers[0].ms, 16);

  // Trailing timer fires once to flush accumulated offset
  now += 16;
  timers[0].fn(cx);
  assert.equal(notifies, 2);

  // Themes and layout are fully opaque (no alpha compositing overhead)
  const dark = JSON.parse(readFileSync(new URL("../themes/chat-one-dark.json", import.meta.url), "utf8"));
  const light = JSON.parse(readFileSync(new URL("../themes/chat-one-light.json", import.meta.url), "utf8"));
  const layout = JSON.parse(readFileSync(new URL("../layouts/chat.json", import.meta.url), "utf8"));
  assert.equal(dark.colors.background, "#282c34");
  assert.equal(dark.colors.canvas, "#21252b");
  assert.equal(dark.colors.chrome, "#21252b");
  assert.equal(light.colors.background, "#fafafa");
  assert.equal(layout.terminal_opacity, 1);
});
