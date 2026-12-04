import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import {
  rowMargin,
  rowKeyOf,
  promptPreview,
  promptItems,
  promptOffsets,
  allMeasuredUpTo,
  clampInnerScroll,
  jumpOffset,
  activePromptKey,
} from "../mods/chat/outline.js";

test("promptItems collects non-empty user prompts with visibility and compact previews", () => {
  const ents = [
    { key: "u1", kind: "user", text: "  First line\n  second line  " },
    { key: "a1", kind: "assistant", text: "reply 1" },
    { key: "u-empty", kind: "user", text: "   " },
    { key: "u2", kind: "user", text: "", images: [{ ref: "img1" }] },
    { key: "u3", kind: "user", text: "", files: [{ name: "spec.md" }] },
    { key: "a3", kind: "assistant", text: "reply 3" },
  ];
  const items = promptItems(ents, 3);
  assert.deepEqual(items, [
    { key: "u1", number: 1, entIndex: 0, visible: false, text: "First line" },
    { key: "u2", number: 2, entIndex: 3, visible: true, text: "[Image]" },
    { key: "u3", number: 3, entIndex: 4, visible: true, text: "[File: spec.md]" },
  ]);
  assert.equal(promptPreview({ text: "a".repeat(160) }).length, 141);
});

test("promptOffsets, jumpOffset, and activePromptKey align with chat scroll math", () => {
  const rendered = [
    { key: "u1", kind: "user", text: "Q1" },
    { key: "a1", kind: "assistant", text: "A1" },
    { key: "t1", kind: "tools", items: [] },
    { key: "u2", kind: "user", text: "Q2" },
    { key: "a2", kind: "assistant", text: "A2" },
    { key: "u3", kind: "user", text: "Q3" },
    { key: "a3", kind: "assistant", text: "A3" },
  ];
  const heights = new Map([
    ["u1", 60],
    ["a1", 400],
    ["t1", 40],
    ["u2", 60],
    ["a2", 500],
    ["u3", 60],
    ["a3", 400],
  ]);
  const offsets = promptOffsets(rendered, heights, { padTop: 24, bannerH: 0 });
  // u1: 24
  // a1: 24 + 60 + 18 = 102
  // t1: 102 + 400 + 8 = 510
  // u2: 510 + 40 + 18 = 568
  // a2: 568 + 60 + 18 = 646
  // u3: 646 + 500 + 18 = 1164
  assert.equal(offsets.get("u1"), 24);
  assert.equal(offsets.get("u2"), 568);
  assert.equal(offsets.get("u3"), 1164);
  assert.equal(rowMargin(rendered, 2), 8);
  assert.equal(rowMargin(rendered, 3), 18);

  const contentH = 1600;
  const viewH = 600;
  const prompts = promptItems(rendered, 0);

  // Jump to Q2 (y=568): off = 1600 - 600 - 568 + 20 = 452
  const off2 = jumpOffset(offsets.get("u2"), contentH, viewH, 20);
  assert.equal(off2, 452);
  assert.equal(activePromptKey(prompts, offsets, { off: off2, contentH, viewH }), "u2");

  // At bottom (off=0): Q3 is active
  assert.equal(activePromptKey(prompts, offsets, { off: 0, contentH, viewH }), "u3");

  // Jump to Q1 (y=24): clamped at max=1000? 1600-600-24+20 = 996
  const off1 = jumpOffset(offsets.get("u1"), contentH, viewH, 20);
  assert.equal(off1, 996);
  assert.equal(activePromptKey(prompts, offsets, { off: off1, contentH, viewH }), "u1");
});

test("Chat left prompt rail renders ticks, expands on hover, and jumps to visible or earlier prompts", () => {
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
        else if (key === "on_size_change") state.resize = args[0];
        else if (key === "on_click") state.click = args[0];
        else if (key === "on_hover") state.hover = args[0];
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
  });

  const ents = [
    { key: "u1", kind: "user", text: "Earlier question" },
    { key: "a1", kind: "assistant", text: "Earlier answer" },
    { key: "u2", kind: "user", text: "Current question" },
    { key: "a2", kind: "assistant", text: "Current answer" },
  ];
  const view = Object.assign(Object.create(Chat.prototype), {
    off: 0,
    contentH: 1200,
    viewH: 600,
    width: 960,
    limit: 2,
    open: new Set(),
    t: {},
    pending: [],
    entryHeights: new Map([["u2", 60], ["a2", 500]]),
    bannerH: 26,
    settle() {},
    cacheShown() {},
    shown() {
      const start = Math.max(0, ents.length - this.limit);
      return { start, ents };
    },
    streamShown: () => null,
    entry: () => element(),
  });
  const cx = { notify() {} };
  const theme = {
    accent: "#61afef",
    dim: "#6b7280",
    foreground: "#d7dae0",
    muted: "#9da5b4",
    selected: "#323844",
    hover: "#383e4a",
    border: "#363c46",
    popover: "#21252b",
    surface: "#2c313c",
  };

  view.body(theme);
  assert.ok(elements.has("prompt-rail-wrap"), "rail should render");
  assert.ok(elements.has("rail-tick-0"), "first prompt tick should render");
  assert.ok(elements.has("rail-tick-1"), "second prompt tick should render");
  assert.ok(!elements.has("prompt-rail-bubble"), "single bubble should stay unmounted until hovered");

  // Hover first tick -> shows single floating bubble for u1
  elements.get("rail-tick-0").hover(true, cx);
  elements.clear();
  view.body(theme);
  assert.ok(elements.has("prompt-rail-bubble"), "single bubble should appear on tick hover");
  assert.equal(view.railBubbleItem.key, "u1");

  // Click bubble for earlier hidden prompt (u1) -> expands limit, hides bubble, schedules pending jump
  elements.get("prompt-rail-bubble").click({}, cx);
  assert.ok(view.limit >= 4, "limit should expand to include earlier prompt");
  assert.equal(view.pendingJumpKey, "u1");
  assert.equal(view.railBubbleMounted, false, "clicking bubble should dismiss it");

  // Next render measures u1 and contentH -> resolves scroll offset to u1
  elements.clear();
  view.entryHeights.set("u1", 60);
  view.entryHeights.set("a1", 400);
  view.body(theme);
  elements.get("content").resize({ height: 1800 }, cx);
  assert.equal(view.pendingJumpKey, null);
  assert.equal(view.off, jumpOffset(24, 1800, 600, 20));
});

test("Chat layout uses One Dark/Light themes and removes hardcoded purple user bubbles", () => {
  const layout = JSON.parse(readFileSync(new URL("../layouts/chat.json", import.meta.url), "utf8"));
  assert.deepEqual(layout.theme, { light: "chat-one-light", dark: "chat-one-dark" });
  const dark = JSON.parse(readFileSync(new URL("../themes/chat-one-dark.json", import.meta.url), "utf8"));
  assert.equal(dark.colors.accent, "#61afef");
  assert.equal(dark.colors.solid, "#61afef");
  const main = readFileSync(new URL("../mods/chat/main.js", import.meta.url), "utf8");
  assert.ok(!main.includes("#4e3087"), "hardcoded dark purple bubble should be removed");
  assert.ok(!main.includes("#ede5fa"), "hardcoded light purple bubble should be removed");
});

test("Prompt popover scrolls internally, preserves zero-height rows, and waits until preceding rows are measured", () => {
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
        else if (key === "on_size_change") state.resize = args[0];
        else if (key === "on_click") state.click = args[0];
        else if (key === "on_hover") state.hover = args[0];
        else if (key === "on_scroll_wheel") state.wheel = args[0];
        else if (key === "top") state.top = args[0];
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
  });

  // Build a long 25-turn conversation with tall assistant responses and 0px notices
  const ents = [];
  for (let i = 1; i <= 25; i++) {
    ents.push({ key: `u${i}`, kind: "user", text: `Prompt number ${i}` });
    ents.push({ key: `a${i}`, kind: "assistant", text: `Long reply ${i}` });
    ents.push({ key: `n${i}`, kind: "notice", event: "completed", text: "" });
  }

  const view = Object.assign(Object.create(Chat.prototype), {
    off: 0,
    contentH: 20000,
    viewH: 600,
    width: 1200,
    limit: 100,
    open: new Set(),
    t: {},
    pending: [],
    entryHeights: new Map(),
    bannerH: 0,
    settle() {},
    cacheShown() {},
    shown: () => ({ start: 0, ents }),
    streamShown: () => null,
    entry: () => element(),
  });

  let stopped = false;
  const cx = { notify() {}, stop_propagation() { stopped = true; } };
  const theme = {};

  view.body(theme);
  // Every rendered row wrapper must have a stable GPUI id so on_size_change fires reliably
  assert.ok(elements.has("wrap-u1"));
  assert.ok(elements.has("wrap-a1"));
  assert.ok(elements.has("wrap-n1"));
  assert.ok(elements.has("wrap-u25"));

  // Hovering ticks glides the single floating bubble vertically and applies magnetic bar ripple
  const timers = [];
  const timedCx = {
    notify() {},
    stop_propagation() { stopped = true; },
    timer: { after(ms, fn) { timers.push({ ms, fn }); } },
  };
  elements.get("rail-tick-2").hover(true, timedCx);
  elements.clear();
  view.body(theme);
  assert.ok(elements.has("prompt-rail-bubble"), "bubble mounts at opacity 0 before fade-in");
  assert.equal(view.railBubbleShown, false);
  const topAt2 = elements.get("prompt-rail-bubble").top;
  timers.shift().fn(timedCx);
  assert.equal(view.railBubbleShown, true);

  // Move pointer to tick 8 -> single bubble glides downward to align with tick 8
  elements.get("rail-tick-8").hover(true, timedCx);
  elements.clear();
  view.body(theme);
  const topAt8 = elements.get("prompt-rail-bubble").top;
  assert.ok(topAt8 > topAt2, "single bubble top should glide downward when hovering lower ticks");

  // Mouse wheel on tick strip scrolls ticks without touching main chat offset
  view.railTicksH = 500;
  view.railTicksCount = 25;
  elements.clear();
  view.body(theme);
  elements.get("prompt-rail-wrap").wheel({ delta: { y: -60 } }, cx);
  assert.equal(stopped, true);
  assert.ok(view.railTicksOff > 0, "tick strip should scroll internally");
  assert.equal(view.off, 0, "main chat scroll offset must remain untouched");

  // Jump to prompt #10 while preceding rows are not yet measured -> keeps pendingJumpKey until measured
  view.jumpToPrompt({ key: "u10", entIndex: 27, visible: true }, cx);
  assert.equal(view.pendingJumpKey, "u10", "should remain pending while preceding rows lack measured heights");

  // Now simulate GPUI reporting real measured heights (including 0px completed notices)
  for (let i = 1; i <= 10; i++) {
    elements.get(`wrap-u${i}`).resize({ height: 64 }, cx);
    elements.get(`wrap-a${i}`).resize({ height: 700 }, cx);
    elements.get(`wrap-n${i}`).resize({ height: 0 }, cx);
  }
  assert.equal(view.pendingJumpKey, null, "pendingJumpKey should clear once all rows through u10 are measured");
  const expectedOffsets = promptOffsets(ents, view.entryHeights, { padTop: 24, bannerH: 0 });
  // Zero-height notice must contribute 0px, not estimateHeight(24px)
  assert.equal(expectedOffsets.get("u2") - expectedOffsets.get("u1"), 64 + 18 + 700 + 0 + 0 + 18);
  assert.equal(view.off, jumpOffset(expectedOffsets.get("u10"), 20000, 600, 20));
});
