// --denials and --usage: pure scanners over one transcript's text, plus grouping.
// Nothing here prints a full command or message: denials keep a short, masked command head.
import { maskSecrets } from "./mask";

// ---------- denials ----------
export type DenialKind = "classifier" | "safety check" | "hook" | "permission rule" | "harness" | "user";
export type Denial = { kind: DenialKind; reason: string };

const trimTo = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

// Sorts a denied tool's error text into who denied it and why. Returns null for ordinary errors.
// The messages are matched at their start: a failed command whose output merely quotes one
// (a grep over transcripts, a test fixture) is not a denial.
export function classifyDenial(text: string): Denial | null {
  const d = classifyRaw(text);
  return d && { kind: d.kind, reason: maskSecrets(d.reason) };
}
function classifyRaw(text: string): Denial | null {
  const t = text.replace(/\s+/g, " ").trim().replace(/^<tool_use_error>(?=Permission )/, "");
  if (/^Permission for this (?:action|command) was denied by the Claude Code auto mode classifier/i.test(t)) {
    const m = t.match(/Reason: (\[[^\]]{1,60}\])/);
    if (m) return { kind: "classifier", reason: m[1] };
    if (/server-side auto mode classifier/i.test(t)) return { kind: "classifier", reason: "server-side: judged dangerous" };
    const r = t.match(/Reason: ([^.]{1,60})/);
    return { kind: "classifier", reason: r ? trimTo(r[1].trim(), 50) : "no reason given" };
  }
  if (/^Permission for this (?:action|command) was denied by a built-in Claude Code safety check/i.test(t)) {
    const m = t.match(/safety check, not by the user\. ([^:.]{1,120})/);
    return { kind: "safety check", reason: m ? trimTo(m[1].trim(), 70) : "safety check" };
  }
  const hook = t.match(/^(PreToolUse|PermissionRequest)(?::[\w.-]+)? hook error: (.*)$/);
  if (hook && /\bblocked\b|\bdenied\b|\bnot allowed\b|\brefused?\b/i.test(t)) {
    const by = hook[2].match(/Blocked by (?:the )?([^:]{1,60}?)(?::|$)/i);
    const raw = by ? by[1] : hook[2].replace(/^\[[^\]]*\]:\s*/, "").split(/[:\s]/)[0];
    const name = raw.trim().replace(/^.*\//, "").replace(/ hook$/i, "") || "hook";
    return { kind: "hook", reason: `${trimTo(name, 40)} (${hook[1]})` };
  }
  const rule = t.match(/^Permission to use (\S+?)(?: with .*?)? has been denied/);
  if (rule) return { kind: "permission rule", reason: trimTo(rule[1], 50) };
  if (/^Skill execution blocked by permission rules/.test(t)) return { kind: "permission rule", reason: "Skill" };
  const harness = t.match(/^<tool_use_error>Blocked: (\w+)/);
  if (harness) return { kind: "harness", reason: harness[1] === "sleep" ? "chained sleep" : trimTo(harness[1], 30) };
  if (/^The user doesn't want to proceed with this tool use/.test(t)) return { kind: "user", reason: "rejected the tool call" };
  return null;
}

const SECRET_NAME = /pass(?:word|wd|phrase)?|pwd|token|secret|api[_-]?key|apikey|auth|credential|cookie|private[_-]?key|access[_-]?key/i;
// A word of a command head: no values after "=" or a secret-named "Name:", nothing token-like,
// a quoted phrase cut to its first word, home shown as ~.
function safeWord(w: string, home: string): string {
  const quoted = /^(["']).*\1$/s.test(w) && /\s/.test(w);
  let x = w.replace(/^["']|["']$/g, "");
  if (quoted) {
    const hdr = x.match(/^([\w-]+):/);
    if (hdr && SECRET_NAME.test(hdr[1])) return `${hdr[1]}: …`;
    x = x.split(/\s+/)[0] + " …";
  }
  if (home) x = x.split(home).join("~").split(home.replace(/[^A-Za-z0-9]/g, "-")).join("~");
  const eq = x.indexOf("=");
  if (eq > 0) return x.slice(0, eq + 1) + "…"; // NAME=..., --token=...
  if (x.includes("…[masked]") || maskSecrets(x) !== x) return "…";
  if (/[A-Za-z0-9+\/_\-]{20,}/.test(x) && /\d/.test(x) && /[A-Za-z]/.test(x) && !x.includes("/")) return "…";
  return trimTo(x, 32);
}
const SKIP_SEGMENT = /^(cd|pushd|export|source|\.|set|sleep|true|echo|printf)$/;
// Short, masked description of what was denied: "Bash: rm -rf ~/build", "Write: notes.md".
export function commandHead(tool: string, input: unknown, home = ""): string {
  const i: any = input && typeof input === "object" ? input : {};
  if (tool === "Bash" && typeof i.command === "string") {
    // Mask the whole command first: contextual patterns ("Bearer <token>", "token: <value>") need
    // the words around a secret, which are gone once the command is split into words.
    const segs = maskSecrets(i.command).split(/\s*(?:&&|\|\||;|\||\n)\s*/).map((s: string) => s.trim()).filter(Boolean);
    // Leading NAME=value words are an env prefix and are dropped, except NAME=$(cmd ...), whose
    // command is what ran: "TOKEN=$(python3 -c ..." keeps "TOKEN=$(python3 -c".
    // Quote-aware: DB_PASSWORD='a b' is one word, so the whole assignment is dropped.
    const words = (seg: string): string[] => {
      const w = seg.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+|["'][^\s]*/g) ?? [];
      while (w.length) {
        const m = w[0].match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
        if (!m) break;
        const sub = m[2].match(/^(\$?\()(.*)$/);
        if (sub) { w[0] = `${m[1]}=${sub[1]}\u0000${sub[2]}`; break; }
        w.shift();
      }
      return w;
    };
    const pick = segs.find((s: string) => { const w = words(s); return w.length && !SKIP_SEGMENT.test(w[0]); }) ?? segs[0] ?? "";
    // The word after a secret-named flag (--password x, --token x) is a value: mask it.
    const ws = words(pick).slice(0, 3);
    const head = ws.map((w, k) => {
      if (k > 0 && /^-{1,2}[\w-]+$/.test(ws[k - 1]) && SECRET_NAME.test(ws[k - 1])) return "…";
      const z = w.indexOf("\u0000");
      return z < 0 ? safeWord(w, home) : w.slice(0, z) + (w.length > z + 1 ? safeWord(w.slice(z + 1), home) : "");
    }).join(" ");
    return `Bash: ${head || "…"}`;
  }
  const name = tool.startsWith("mcp__") ? tool.replace(/^mcp__([^_]+(?:_[^_]+)*?)__/, (_m, s) => `${s.length > 20 ? s.slice(0, 8) : s}:`) : tool;
  if (typeof i.file_path === "string") return `${name}: ${safeWord(i.file_path.replace(/^.*\//, ""), home)}`;
  if (typeof i.url === "string") { try { return `${name}: ${new URL(i.url).host}`; } catch { return name; } }
  if (typeof i.skill === "string") return `${name}: ${safeWord(i.skill, home)}`;
  if (typeof i.subagent_type === "string") return `${name}: ${safeWord(i.subagent_type, home)}`;
  return name;
}

export type DenialEvent = Denial & { id: string; ts: string; head: string; sidechain: boolean };
// All denials in one transcript at or after `since`. Error results are found first; the denied
// tool call is then looked up by id, so ordinary tool calls are never parsed.
export function scanDenials(text: string, since: number, home = ""): DenialEvent[] {
  const out: DenialEvent[] = [];
  if (!text.includes('"is_error":true')) return out;
  // Jump from one error result to the next instead of walking every line.
  for (let at = text.indexOf('"is_error":true'); at >= 0; ) {
    const ls = text.lastIndexOf("\n", at) + 1;
    let le = text.indexOf("\n", at);
    if (le < 0) le = text.length;
    const line = text.slice(ls, le);
    at = text.indexOf('"is_error":true', le);
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (!r.timestamp || Date.parse(r.timestamp) < since) continue;
    for (const c of Array.isArray(r.message?.content) ? r.message.content : []) {
      if (c?.type !== "tool_result" || !c.is_error) continue;
      const body = typeof c.content === "string" ? c.content
        : Array.isArray(c.content) ? c.content.map((x: any) => (typeof x?.text === "string" ? x.text : "")).join(" ") : "";
      const d = classifyDenial(body);
      if (!d) continue;
      out.push({ ...d, id: String(c.tool_use_id ?? ""), ts: r.timestamp, head: toolHead(text, c.tool_use_id, home), sidechain: !!r.isSidechain });
    }
  }
  return out;
}
function toolHead(text: string, id: unknown, home: string): string {
  if (typeof id !== "string" || !id) return "?";
  for (const key of [`"id":"${id}"`, `"id": "${id}"`]) {
    const at = text.indexOf(key);
    if (at < 0) continue;
    const ls = text.lastIndexOf("\n", at) + 1;
    let le = text.indexOf("\n", at);
    if (le < 0) le = text.length;
    try {
      const r = JSON.parse(text.slice(ls, le));
      for (const c of r.message?.content ?? []) if (c?.type === "tool_use" && c.id === id) return commandHead(String(c.name ?? "?"), c.input, home);
    } catch { /* fall through */ }
  }
  return "?";
}

export type DenialGroup = { kind: DenialKind; reason: string; count: number; sessions: number; last: string; projects: [string, number][]; heads: [string, number][] };
export function groupDenials(events: (DenialEvent & { session: string; project: string })[]): DenialGroup[] {
  const groups = new Map<string, { kind: DenialKind; reason: string; count: number; sessions: Set<string>; last: string; projects: Map<string, number>; heads: Map<string, number> }>();
  for (const e of events) {
    const k = `${e.kind}\0${e.reason}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { kind: e.kind, reason: e.reason, count: 0, sessions: new Set(), last: "", projects: new Map(), heads: new Map() }));
    g.count++;
    g.sessions.add(e.session);
    if (e.ts > g.last) g.last = e.ts;
    g.projects.set(e.project, (g.projects.get(e.project) ?? 0) + 1);
    g.heads.set(e.head, (g.heads.get(e.head) ?? 0) + 1);
  }
  const top = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return [...groups.values()]
    .map((g) => ({ kind: g.kind, reason: g.reason, count: g.count, sessions: g.sessions.size, last: g.last, projects: top(g.projects), heads: top(g.heads) }))
    .sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

// ---------- usage ----------
export const CONTEXT_FLAG = 400_000;
export type Usage = {
  requests: number; input: number; cache_write: number; cache_read: number; output: number;
  peak_context: number; models: Record<string, number>;
};
export const emptyUsage = (): Usage => ({ requests: 0, input: 0, cache_write: 0, cache_read: 0, output: 0, peak_context: 0, models: {} });
// Token totals for one transcript at or after `since`. One API response is written as several
// records (one per content block) that repeat its usage, so each message id counts once.
// Context of a request = input + cache write + cache read; peak_context is the largest.
// Subagent turns recorded inside the main transcript (isSidechain) count toward tokens but not peak_context.
// `seen` carries message ids across files: a forked or resumed session repeats earlier records.
export function scanUsage(text: string, since: number, seen?: Set<string>): Usage {
  const u = emptyUsage();
  const byId = new Map<string, { model: string; input: number; cw: number; cr: number; out: number; side: boolean }>();
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end);
    start = end + 1;
    if (!line.includes('"usage"') || !line.includes('"assistant"')) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.type !== "assistant" || !r.message?.usage) continue;
    if (!r.timestamp || Date.parse(r.timestamp) < since) continue;
    const model = String(r.message.model ?? "?");
    if (model === "<synthetic>") continue;
    const us = r.message.usage;
    // Only a message id is matched across files; other keys dedupe within this file only.
    const id = r.message.id ? String(r.message.id) : `\u0000${r.requestId ?? r.uuid ?? `pos:${start}`}`;
    const prev = byId.get(id);
    const row = { model, input: us.input_tokens ?? 0, cw: us.cache_creation_input_tokens ?? 0, cr: us.cache_read_input_tokens ?? 0, out: us.output_tokens ?? 0, side: !!r.isSidechain };
    // Later records of the same message carry the final output count.
    if (!prev || row.out >= prev.out) byId.set(id, row);
  }
  for (const [id, r] of byId) {
    if (seen && !id.startsWith("\u0000")) { if (seen.has(id)) continue; seen.add(id); }
    u.requests++;
    u.input += r.input; u.cache_write += r.cw; u.cache_read += r.cr; u.output += r.out;
    if (!r.side) u.peak_context = Math.max(u.peak_context, r.input + r.cw + r.cr);
    u.models[r.model] = (u.models[r.model] ?? 0) + 1;
  }
  return u;
}
export function addUsage(a: Usage, b: Usage): Usage {
  const models = { ...a.models };
  for (const [m, n] of Object.entries(b.models)) models[m] = (models[m] ?? 0) + n;
  return {
    requests: a.requests + b.requests, input: a.input + b.input, cache_write: a.cache_write + b.cache_write,
    cache_read: a.cache_read + b.cache_read, output: a.output + b.output,
    peak_context: Math.max(a.peak_context, b.peak_context), models,
  };
}
// The model a transcript used most (a subagent's model).
export function mainModel(u: Usage): string | undefined {
  return Object.entries(u.models).sort((a, b) => b[1] - a[1])[0]?.[0];
}
export function tokens(n: number): string {
  if (n >= 1e9) return (n / 1e9).toFixed(1) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return Math.round(n / 1e3) + "K";
  return String(n);
}
export const shortModel = (m: string) => m.replace(/^claude-/, "").replace(/-\d{8}$/, "");
