// Presentation-only projections: keep the source transcript and its keys intact.
const SETTING = /^\/(effort|model|fast|permissions|config|settings|vim|theme|output-style|color)(?:\s|$)/;
export function compactSettings(entries) {
  const result = [];
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index];
    if (entry.command && SETTING.test(entry.text ?? "")) {
      const next = entries[index + 1];
      const success = next?.kind === "notice" && next.event === "settings_changed";
      const cancelled = next?.kind === "output" && /^cancelled\.?$/i.test(next.text.trim());
      const match = success && /^Set effort level to (\S+)/i.exec(next.text);
      const text = match ? `Effort · ${match[1]}` : cancelled ? `${entry.text} · cancelled`
        : success ? next.text : entry.text;
      result.push({ ...entry, kind: "notice", event: "settings_changed", text,
        detail: [entry.text, next && (success || cancelled) ? next.detail ?? next.text : null].filter(Boolean).join("\n"),
        aliasKeys: success || cancelled ? [entry.key, next.key] : [entry.key] });
      if (success || cancelled) index++;
      continue;
    }
    result.push(entry);
  }
  return result;
}
// GPUI truncates horizontal overflow but still honors embedded newlines.
export const summaryLine = text => String(text ?? "").split(/\r?\n/).find(line => line.trim())?.trim() ?? "";
export const commandPreview = text => String(text ?? "").replace(/\s+/g, " ").trim();
export function toolSummary(items, running = false) {
  const active = running && items.find(item => item.result === null);
  if (active || items.length === 1) {
    const item = active || items[0];
    const summary = summaryLine(item.summary);
    return `${item.name}${summary ? " · " + summary : ""}`;
  }
  const groups = new Map(), edited = new Set();
  for (const item of items) {
    const name = item.name.toLowerCase();
    const category = /^(edit|write|multiedit|apply_patch|file_change|edit_file|write_file|replace_file_content|multi_replace_file_content)$/.test(name) ? "edits"
      : /^(read|read_file|file_read|view_file|list_dir)$/.test(name) ? "reads"
      : /^(grep|glob|search|file_search|grep_search|find_by_name)$/.test(name) ? "searches"
      : /^(bash|shell|exec_command|write_stdin|command_execution|run_command)$/.test(name) ? "commands"
      : /^(web|websearch|webfetch|web_search|web_fetch|search_web)$/.test(name) ? "web calls"
      : /^(task|agent|spawn_agent|invoke_subagent|manage_subagents|swarm)$/.test(name) ? "agents" : item.name;
    if (category === "edits" && item.changes?.length) {
      if (item.commands?.length) groups.set("commands", (groups.get("commands") ?? 0) + item.commands.length);
      for (const file of item.changes) {
        if (edited.has(file.path)) continue;
        edited.add(file.path);
        groups.set(category, (groups.get(category) ?? 0) + 1);
      }
      continue;
    }
    if (category === "edits") {
      let input = item.input;
      if (typeof input === "string") { try { input = JSON.parse(input); } catch {} }
      const path = input?.file_path ?? input?.path ?? input?.Path ?? input?.TargetFile;
      if (path && edited.has(path)) continue;
      if (path) edited.add(path);
    }
    groups.set(category, (groups.get(category) ?? 0) + 1);
  }
  const labels = {edits:["edit","edits"],reads:["read","reads"],searches:["search","searches"],commands:["command","commands"],"web calls":["web call","web calls"],agents:["agent","agents"]};
  return [...groups].map(([category,count]) => `${count} ${labels[category]?.[count === 1 ? 0 : 1] ?? category}`).join(" · ");
}

// ChatGPT-style turn folding: collapse intermediate thinking, tool calls, and
// pre-tool commentary into one compact toggle above the preserved final reply.
export function foldThoughtProcess(entries = []) {
  const out = [];
  let i = 0;
  while (i < entries.length) {
    if (entries[i]?.kind === "user") {
      out.push(entries[i]);
      i++;
      continue;
    }
    // Collect one assistant turn slice up to the next user prompt.
    const turnStart = i;
    while (i < entries.length && entries[i]?.kind !== "user") i++;
    const turn = entries.slice(turnStart, i);

    const hasProcess = turn.some((e) => e.kind === "thinking" || e.kind === "tools");
    if (!hasProcess) {
      out.push(...turn);
      continue;
    }

    // Preserve the final assistant reply (and any cards/changes/questions/errors/outputs/notes).
    let lastAssistantIdx = -1;
    for (let k = turn.length - 1; k >= 0; k--) {
      if (turn[k]?.kind === "assistant") { lastAssistantIdx = k; break; }
    }
    let lastProcessIdx = -1;
    for (let k = turn.length - 1; k >= 0; k--) {
      if (turn[k]?.kind === "thinking" || turn[k]?.kind === "tools") { lastProcessIdx = k; break; }
    }

    const processSteps = [];
    const preserved = [];
    for (let k = 0; k < turn.length; k++) {
      const e = turn[k];
      const isProcess = e.kind === "thinking" || e.kind === "tools";
      const isIntermediateCommentary = e.kind === "assistant" && k < lastProcessIdx && k !== lastAssistantIdx;
      if (isProcess || isIntermediateCommentary) {
        processSteps.push(e);
      } else {
        preserved.push(e);
      }
    }

    if (!processSteps.length) {
      out.push(...turn);
      continue;
    }

    let thoughtCount = 0;
    let toolCount = 0;
    let noteCount = 0;
    for (const step of processSteps) {
      if (step.kind === "thinking") thoughtCount++;
      else if (step.kind === "tools") toolCount += step.items?.length ?? 1;
      else if (step.kind === "assistant") noteCount++;
    }
    const groupKey = `thought-group-${processSteps[0].key}`;
    out.push({
      kind: "thought_group",
      key: groupKey,
      steps: processSteps,
      thoughtCount,
      toolCount,
      noteCount,
      hasReply: lastAssistantIdx >= 0,
    });
    out.push(...preserved);
  }
  return out;
}
