// Conversation prompt outline: maps user turns to scroll positions for the left tick rail.

export function rowMargin(entries, index) {
  if (!index) return 0;
  const entry = entries[index];
  const previous = entries[index - 1];
  const completed = entry?.kind === "notice" && entry?.event === "completed";
  if (completed) return 0;
  const tight = Boolean(previous) && (
    (["assistant", "tools", "thinking", "thought_group"].includes(previous.kind)
      && ["assistant", "tools", "thinking", "thought_group"].includes(entry?.kind))
    || entry?.kind === "changes"
  );
  return tight ? 8 : 18;
}

export function promptPreview(entry) {
  const raw = String(entry?.text ?? "");
  const firstLine = raw.split(/\r?\n/).find((line) => line.trim()) ?? "";
  const compact = firstLine.replace(/\s+/g, " ").trim();
  if (compact) return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
  if (entry?.images?.length) return entry.images.length === 1 ? "[Image]" : `[${entry.images.length} images]`;
  if (entry?.files?.length) return entry.files[0]?.name ? `[File: ${entry.files[0].name}]` : "[Attachment]";
  return "Message";
}

export function promptItems(ents = [], start = 0) {
  const items = [];
  for (let entIndex = 0; entIndex < ents.length; entIndex++) {
    const entry = ents[entIndex];
    if (entry?.kind !== "user") continue;
    const hasBody = Boolean(String(entry.text ?? "").trim() || entry.images?.length || entry.files?.length);
    if (!hasBody) continue;
    items.push({
      key: entry.key,
      number: items.length + 1,
      entIndex,
      visible: entIndex >= start,
      text: promptPreview(entry),
    });
  }
  return items;
}

function estimateHeight(entry) {
  if (entry?.kind === "user") return 56;
  if (entry?.kind === "assistant") return 120;
  if (entry?.kind === "changes") return 76;
  if (entry?.kind === "tools" || entry?.kind === "thinking") return 34;
  if (entry?.kind === "notice" || entry?.kind === "note") return 24;
  return 60;
}

export function rowKeyOf(entry, index) {
  return entry?.key ?? (entry?.kind === "pending" ? `pending-${entry.index}` : `row-${index}`);
}

export function promptOffsets(rendered = [], heights = null, { padTop = 24, bannerH = 0 } = {}) {
  const offsets = new Map();
  let y = padTop + bannerH;
  for (let index = 0; index < rendered.length; index++) {
    const entry = rendered[index];
    y += rowMargin(rendered, index);
    const key = rowKeyOf(entry, index);
    offsets.set(key, y);
    const measured = heights?.get?.(key);
    y += Number.isFinite(measured) && measured >= 0 ? measured : estimateHeight(entry);
  }
  return offsets;
}

export function allMeasuredUpTo(rendered = [], targetKey, heights = null) {
  if (!heights || !targetKey) return false;
  for (let index = 0; index < rendered.length; index++) {
    const key = rowKeyOf(rendered[index], index);
    const measured = heights.get?.(key);
    if (!Number.isFinite(measured) || measured < 0) return false;
    if (key === targetKey) return true;
  }
  return false;
}

export function clampInnerScroll(offset, deltaY, contentH, viewH) {
  const max = Math.max(0, (contentH ?? 0) - (viewH ?? 0));
  if (max <= 0) return 0;
  return Math.max(0, Math.min((offset ?? 0) - deltaY, max));
}

export function isRowInViewport(y, height, scrollTopY, viewH, overscan = 560) {
  if (!Number.isFinite(y) || !Number.isFinite(height) || viewH <= 0) return true;
  const top = scrollTopY - overscan;
  const bottom = scrollTopY + viewH + overscan;
  return (y + height) >= top && y <= bottom;
}

export function jumpOffset(targetY, contentH, viewH, topMargin = 20) {
  const max = Math.max(0, contentH - viewH);
  if (!Number.isFinite(targetY) || max <= 0) return 0;
  return Math.max(0, Math.min(max, Math.round(contentH - viewH - targetY + topMargin)));
}

export function activePromptKey(prompts = [], offsets = null, { off = 0, contentH = 0, viewH = 0 } = {}) {
  if (!prompts.length) return null;
  if (off <= 8) return prompts[prompts.length - 1].key;
  const scrollTopY = Math.max(0, contentH - viewH - off);
  const threshold = scrollTopY + Math.min(120, Math.max(60, viewH * 0.22));
  let chosen = null;
  let firstVisible = null;
  for (const item of prompts) {
    const y = offsets?.get?.(item.key);
    if (!Number.isFinite(y)) continue;
    if (firstVisible === null) firstVisible = item.key;
    if (y <= threshold) chosen = item.key;
  }
  return chosen ?? firstVisible ?? prompts[prompts.length - 1].key;
}
