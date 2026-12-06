#!/usr/bin/env bun
// claude-sessions: read past Claude Code sessions from ~/.claude/projects/<slug>/*.jsonl.
// Read-only. Records are filtered by their own timestamp, sidechains are skipped, tool
// errors are joined to the tool that produced them, every printed string goes through
// maskSecrets(), and projects listed in ~/.config/claude-sessions/private.json are left
// out unless --include-private is given.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const HELP = `claude-sessions - read past Claude Code sessions

Usage:
  claude-sessions [project] [--since 7d|12h|2w|2026-11-20|all] [--grep text [--tools]]
                  [--repo path-or-name] [--session id] [--json] [--limit N] [--all]
                  [--include-private]

  project        folder name or path fragment (matches ~/.claude/projects/<slug>,
                 slug = path with / replaced by -). Omit to list projects. When no
                 slug matches, it is tried as --repo <project>.
  --since        window start (default 7d; "all" when a project is given with
                 --grep or --session). Only records inside the window count.
  --grep text    case-insensitive search of user + assistant text; prints each
                 matching line with time and session id.
  --tools        with --grep: also search tool-call inputs (Bash commands, file
                 paths, edits, queries). Each hit names its tool.
  --repo path    sessions whose cwd, tool file paths or Bash commands touch this
                 folder (a path, or a name under ~/projects), from any project.
                 Combine with --grep to search only those sessions.
  --session id   one session (id prefix); prints all its user messages.
  --limit N      max sessions (default 10), grep hits (default 50) or projects (30).
  --all          include subagent sidechains and subagents/*.jsonl files.
  --json         machine-readable output.
  --include-private  include projects and sessions listed in
                 ~/.config/claude-sessions/private.json (hidden by default).

Examples:
  claude-sessions --since 1d                       projects active today
  claude-sessions my-app --since 3d                recent sessions in one project
  claude-sessions my-app --grep IndexedDB          where something was discussed
  claude-sessions --grep "my-cli " --tools -s 7d   how often a CLI was actually run
  claude-sessions --repo my-cli --since 30d        sessions that worked on ~/projects/my-cli
  claude-sessions --session 1d5b7c4f               one session in full`;

// ---------- args ----------
type Opts = {
  project?: string; since?: string; grep?: string; session?: string; repo?: string;
  json: boolean; limit?: number; all: boolean; tools: boolean; includePrivate: boolean;
};
function parseArgs(argv: string[]): Opts {
  const o: Opts = { json: false, all: false, tools: false, includePrivate: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => {
      const eq = a.indexOf("=");
      if (eq > 0) return a.slice(eq + 1);
      const v = argv[++i];
      if (v === undefined) die(`${a} needs a value`);
      return v;
    };
    const flag = a.split("=")[0];
    if (flag === "-h" || flag === "--help") { console.log(HELP); process.exit(0); }
    else if (flag === "--since" || flag === "-s") o.since = val();
    else if (flag === "--grep" || flag === "-g") o.grep = val();
    else if (flag === "--session") o.session = val();
    else if (flag === "--repo" || flag === "-r") o.repo = val();
    else if (flag === "--limit" || flag === "-n") {
      const n = Number(val());
      if (!Number.isInteger(n) || n < 1) die("--limit needs a positive integer");
      o.limit = n;
    }
    else if (flag === "--json") o.json = true;
    else if (flag === "--all") o.all = true;
    else if (flag === "--tools") o.tools = true;
    else if (flag === "--include-private") o.includePrivate = true;
    else if (a.startsWith("-")) die(`unknown option ${a} (see --help)`);
    else if (!o.project) o.project = a;
    else die(`unexpected argument ${a}`);
  }
  if (o.tools && !o.grep) die("--tools works with --grep");
  return o;
}
function die(msg: string, code = 2): never { console.error(`claude-sessions: ${msg}`); process.exit(code); }

export function parseSince(s: string | undefined, now = Date.now()): number {
  if (!s || s === "all") return 0;
  const m = /^(\d+)\s*([hdwm])$/i.exec(s.trim());
  if (m) {
    const n = Number(m[1]);
    const unit = { h: 3600e3, d: 86400e3, w: 7 * 86400e3, m: 30 * 86400e3 }[m[2].toLowerCase() as "h"];
    return now - n * unit;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00`).getTime(); // local midnight
  const t = Date.parse(s);
  if (Number.isNaN(t)) die(`bad --since ${s} (use 7d, 12h, 2w, 2026-11-20 or all)`);
  return t;
}

// ---------- secrets ----------
const SECRET_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\bsk-(?:ant-|proj-|or-)?[A-Za-z0-9_\-]{16,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bwhsec_[A-Za-z0-9]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAIza[0-9A-Za-z_\-]{30,}/g,
  /\bya29\.[0-9A-Za-z_\-]{20,}/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /\bnfp_[A-Za-z0-9]{20,}/g,
  /\bsbp_[A-Za-z0-9]{20,}/g,
  /\bnpm_[A-Za-z0-9]{20,}/g,
  /\bglpat-[A-Za-z0-9_\-]{20,}/g,
];
// NAME=value / "name": "value" where the name says key/token/secret/password.
const NAMED_SECRET =
  /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|pwd|auth|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*)(["']?\s*[:=]\s*["']?)([^\s"'&,;)}\]]{8,})/gi;
const BEARER = /\b(Bearer|Basic|token)\s+([A-Za-z0-9._~+\/=\-]{16,})/gi;
// Quoted values may be short or hold spaces: PASSWORD="hunter2", "secret": "correct horse battery".
const NAMED_QUOTED =
  /\b([A-Za-z0-9_]*(?:api[_-]?key|apikey|secret|token|passw(?:or)?d|pwd|credential|private[_-]?key|access[_-]?key)[A-Za-z0-9_]*)((?:\\?["'])?\s*[:=]\s*)(\\?["'])([^"'\\\n]{4,}?)\3/gi;
// High-entropy blobs: 32+ chars mixing upper, lower and digits (not uuids, paths or hex SHAs).
const BLOB = /[A-Za-z0-9+\/_\-]{32,}/g;

function mask(s: string): string { return s.slice(0, 4) + "…[masked]"; }
export function maskSecrets(text: string): string {
  let t = text;
  for (const re of SECRET_PATTERNS) t = t.replace(re, (m) => mask(m));
  t = t.replace(NAMED_SECRET, (_m, name, sep, value) =>
    /^\$|^<|^\{|^process\.env|^os\.environ|^\.\.\.$/.test(value) ? `${name}${sep}${value}` : `${name}${sep}${mask(value)}`);
  t = t.replace(NAMED_QUOTED, (m, name, sep, q, value) =>
    value.includes("…[masked]") || /^\$|^<|^\{|^process\.env|^os\.environ/.test(value) ? m : `${name}${sep}${q}${mask(value)}${q}`);
  t = t.replace(BEARER, (_m, kind, value) => `${kind} ${mask(value)}`);
  t = t.replace(BLOB, (m) =>
    /[A-Z]/.test(m) && /[a-z]/.test(m) && /\d/.test(m) && !m.includes("/") ? mask(m) : m);
  return t;
}

// ---------- text helpers ----------
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
function trunc(s: string, n: number): string {
  const t = oneLine(s);
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
}
function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content))
    return content.filter((c: any) => c && c.type === "text").map((c: any) => c.text ?? "").join("\n");
  return "";
}
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The raw JSONL line holds strings JSON-escaped ("\"", "\\"), so a needle with quotes or
// backslashes only matches the line in its escaped form.
const jsonEsc = (s: string) => JSON.stringify(s).slice(1, -1);
export function grepNeedles(text: string): { needle: RegExp; raw: RegExp } {
  const plain = escRe(text), esc = escRe(jsonEsc(text));
  return { needle: new RegExp(plain, "i"), raw: new RegExp(plain === esc ? plain : `${plain}|${esc}`, "i") };
}
// Mask the whole line first, then cut the window around the match: cutting first can split a
// key so that no pattern recognises the half that is printed.
export function snippet(line: string, needle: RegExp): string | null {
  const l = maskSecrets(oneLine(line));
  const hit = needle.exec(l);
  if (!hit) return null; // the only match was inside a masked secret
  const i = hit.index, stop = i + hit[0].length + 110;
  const from = Math.max(0, i - 90);
  return (from > 0 ? "…" : "") + l.slice(from, stop).trim() + (stop < l.length ? "…" : "");
}
// Searchable text of a tool call's input: the command for Bash, otherwise every string field
// as "key: value" (file_path, pattern, url, query, old_string, content, ...).
export function toolInputText(name: string, input: unknown): string {
  if (input && typeof input === "object" && name === "Bash" && typeof (input as any).command === "string")
    return (input as any).command;
  const out: string[] = [];
  const walk = (v: unknown, k: string) => {
    if (typeof v === "string") out.push(k ? `${k}: ${v}` : v);
    else if (Array.isArray(v)) for (const x of v) walk(x, k);
    else if (v && typeof v === "object") for (const [kk, vv] of Object.entries(v)) walk(vv, kk);
  };
  walk(input, "");
  return out.join("\n");
}
const CORRECTION =
  /(^|[^a-z'])(no[,.!]|no\s+(?:that|this|not|don'?t|i|we|it)\b|nope\b|don'?t\b|do not\b|stop\b|wrong\b|not what\b|why did you\b|you didn'?t\b|didn'?t work\b|still (?:broken|not|doesn'?t)\b|i said\b|instead\b|actually\b|that'?s not\b)/i;
// "keep going, don't stop" is encouragement, not pushback.
export const isCorrection = (s: string) =>
  CORRECTION.test(s.slice(0, 300).replace(/\b(don'?t|do not) stop\b/gi, ""));

// ---------- projects ----------
const ROOT = process.env.CLAUDE_PROJECTS_DIR || join(homedir(), ".claude", "projects");
const CONFIG_DIR = process.env.CLAUDE_SESSIONS_CONFIG_DIR || join(homedir(), ".config", "claude-sessions");
export const slugify = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");
const HOME_SLUG = slugify(homedir()) + "-";
const expandHome = (p: string) => p.replace(/^~(?=\/|$)/, homedir()).replace(/^\$HOME(?=\/|$)/, homedir());
export function displayName(slug: string): string {
  let n = slug.startsWith(HOME_SLUG) ? slug.slice(HOME_SLUG.length) : slug.replace(/^-/, "");
  n = n.replace(/^projects-/, "").replace(/^-/, ".");
  n = n.replace(/^Library-Application-Support-Claude-scratch-workspaces-.*-scratch-/, "scratch ");
  return n.replace(/--claude-worktrees-/, " (worktree ").replace(/^(.* \(worktree .*)$/, "$1)") || slug;
}
function allProjectDirs(): string[] {
  if (!existsSync(ROOT)) die(`no ${ROOT}`);
  return readdirSync(ROOT, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
}

// ---------- private projects ----------
// ~/.config/claude-sessions/private.json: { "projects": [...], "sessions": [...] }.
// A project entry is a folder name under ~/projects ("my-diary"), a path ("~/notes/tax"),
// or a raw slug ("-Users-me-notes-tax"). It hides that exact project and its worktrees,
// never a substring match, so "health" does not hide "health-dashboard-demo".
// Session entries are id prefixes, for sessions run from a shared folder such as $HOME.
export type PrivateList = { projects: string[]; sessions: string[] };
// A broken file is an error, never "nothing is private".
export function parsePrivate(text: string, where = "private.json"): PrivateList {
  let j: any;
  try { j = JSON.parse(text); } catch { throw new Error(`${where} is not valid JSON; fix it or move it away`); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error(`${where} must be an object with "projects" and "sessions" lists`);
  const unknown = Object.keys(j).filter((k) => k !== "projects" && k !== "sessions" && !k.startsWith("_"));
  if (unknown.length) throw new Error(`${where}: unknown key "${unknown[0]}" (expected "projects" and "sessions")`);
  const list = (k: string): string[] => {
    const v = j[k] === undefined ? [] : j[k];
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x.trim()))
      throw new Error(`${where}: "${k}" must be a list of non-empty strings`);
    return v.map((x: string) => x.trim());
  };
  return { projects: list("projects"), sessions: list("sessions").map((s) => s.toLowerCase()) };
}
function loadPrivate(): PrivateList {
  const p = join(CONFIG_DIR, "private.json");
  if (!existsSync(p)) return { projects: [], sessions: [] };
  try { return parsePrivate(readFileSync(p, "utf8"), p); } catch (e) { die((e as Error).message); }
}
// Scratchpad folders embed the project's slug: -private-tmp-...--Users-me-projects-x-<uuid>-scratchpad.
const EMBEDDED_TAIL = "(?:--claude-worktrees-[a-z0-9-]+?)?-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-scratchpad";
export function isPrivateSlug(slug: string, entries: string[]): boolean {
  const l = slug.toLowerCase();
  const base = displayName(slug).replace(/ \(worktree .*\)$/, "").toLowerCase();
  for (const e of entries) {
    if (!e.startsWith("-") && !/^[~\/$]/.test(e) && base === e.toLowerCase()) return true;
    const s = e.startsWith("-") ? e.toLowerCase()
      : slugify(/^[~\/$]/.test(e) ? resolve(expandHome(e)) : join(homedir(), "projects", e)).toLowerCase();
    if (l === s || l.startsWith(s + "--claude-worktrees-")) return true;
    if (new RegExp(escRe(s) + EMBEDDED_TAIL).test(l)) return true;
  }
  return false;
}
// A folder is private when it or any folder above it is a private project.
export function insidePrivate(path: string, entries: string[]): boolean {
  for (let p = resolve(path); ; p = dirname(p)) {
    if (isPrivateSlug(slugify(p), entries)) return true;
    if (p === dirname(p)) return false;
  }
}
let PRIV: PrivateList = { projects: [], sessions: [] };
const isPrivateSession = (id: string) => PRIV.sessions.some((p) => id.toLowerCase().startsWith(p));

function listProjectDirs(): string[] {
  return allProjectDirs().filter((d) => !isPrivateSlug(d, PRIV.projects));
}
function hiddenProjectDirs(fragment?: string): string[] {
  if (!PRIV.projects.length) return [];
  const hidden = allProjectDirs().filter((d) => isPrivateSlug(d, PRIV.projects));
  return fragment ? matchSlugs(hidden, fragment) : hidden;
}
function matchSlugs(all: string[], fragment: string): string[] {
  const frag = expandHome(fragment).replace(/\/+$/, "");
  const s = slugify(frag).toLowerCase();
  const exact = all.filter((d) => d.toLowerCase() === s);
  if (exact.length && frag.startsWith("/")) {
    // Absolute path: that folder plus its worktrees.
    return all.filter((d) => d.toLowerCase() === s || d.toLowerCase().startsWith(s + "--claude-worktrees-"));
  }
  return all.filter((d) => d.toLowerCase().includes(s));
}

type FileRef = { path: string; slug: string; id: string; mtime: number; size: number; subagentOf?: string; last?: number };

// mtime is not activity: the app rewrites metadata records (cost-state, last-prompt)
// long after a session ends. Read the newest record timestamp from the file's tail.
const TS_RE = /"timestamp":\s*"([^"]+)"/g;
async function lastTimestamp(f: FileRef): Promise<number> {
  for (const n of [65536, 1 << 20, 8 << 20]) {
    const from = Math.max(0, f.size - n);
    const chunk = await Bun.file(f.path).slice(from, f.size).text();
    let last = "";
    for (const line of chunk.split("\n")) {
      if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
      for (const m of line.matchAll(TS_RE)) if (m[1] > last) last = m[1];
    }
    if (last) return Date.parse(last);
    if (from === 0) break;
  }
  return f.mtime;
}
async function withActivity(files: FileRef[], since: number): Promise<FileRef[]> {
  await Promise.all(files.map(async (f) => { f.last = await lastTimestamp(f); }));
  return files.filter((f) => f.last! >= since);
}
function sessionFiles(slug: string, since: number, withSubagents: boolean): FileRef[] {
  const dir = join(ROOT, slug);
  const out: FileRef[] = [];
  let entries: import("node:fs").Dirent[];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.isFile() && e.name.endsWith(".jsonl")) {
      const p = join(dir, e.name);
      const st = statSync(p);
      if (st.mtimeMs >= since) out.push({ path: p, slug, id: e.name.slice(0, -6), mtime: st.mtimeMs, size: st.size });
    } else if (withSubagents && e.isDirectory()) {
      const sub = join(dir, e.name, "subagents");
      if (!existsSync(sub)) continue;
      for (const f of readdirSync(sub)) {
        if (!f.endsWith(".jsonl")) continue;
        const p = join(sub, f);
        const st = statSync(p);
        if (st.mtimeMs >= since)
          out.push({ path: p, slug, id: f.slice(0, -6), mtime: st.mtimeMs, size: st.size, subagentOf: e.name });
      }
    }
  }
  return out;
}
const sessionOf = (f: FileRef) => f.subagentOf ?? f.id;

// Sessions left out by private.json in this window: a count only, never names or text.
// With a project fragment, only private projects matching it are counted.
async function hiddenCount(since: number, shownFiles: FileRef[], withSubagents: boolean, fragment?: string): Promise<number> {
  const hidden = hiddenProjectDirs(fragment).flatMap((slug) => sessionFiles(slug, since, withSubagents));
  const active = await withActivity(hidden, since);
  return active.length + shownFiles.filter((f) => isPrivateSession(sessionOf(f))).length;
}
function reportHidden(n: number, json: boolean) {
  if (!n) return;
  const line = `${n} private session${n === 1 ? "" : "s"} hidden (--include-private to show)`;
  if (json) console.error(line); else console.log(`\n${line}`);
}

// ---------- repo matching ----------
// A repo is a folder. A session touched it when a record's cwd is inside it, or a tool call's
// input (file path, Bash command, glob, ...) names a path inside it. Text that only mentions
// the path does not count, and neither do tool results.
export function repoTarget(arg: string): { path: string; label: string; re: RegExp } {
  const isPath = /^[~\/$.]/.test(arg) || arg.includes("/");
  const p = isPath ? resolve(expandHome(arg)) : join(homedir(), "projects", arg);
  const home = homedir();
  const label = p.startsWith(home + "/") ? "~" + p.slice(home.length) : p;
  const end = "(?![A-Za-z0-9_-])(?!\\.[A-Za-z0-9])";
  const projects = join(home, "projects") + "/";
  // Under ~/projects, match "projects/<name>" so ~/, $HOME/ and absolute forms all count.
  const body = p.startsWith(projects)
    ? `(?<![A-Za-z0-9_.-])projects/${escRe(p.slice(projects.length))}`
    : `(?:${escRe(p)}${label !== p ? `|~${escRe(label.slice(1))}|\\$HOME${escRe(label.slice(1))}` : ""})`;
  return { path: p, label, re: new RegExp(body + end) };
}
export type RepoRefs = { cwd: number; files: number; commands: number; other: number };
const PATH_KEYS = new Set(["file_path", "path", "notebook_path", "cwd", "directory", "dir"]);
export function toolRepoRef(name: string, input: unknown, re: RegExp): keyof RepoRefs | null {
  if (!input || typeof input !== "object") return null;
  let kind: keyof RepoRefs | null = null;
  const rank = { files: 3, commands: 2, other: 1, cwd: 0 };
  const walk = (v: unknown, k: string) => {
    if (typeof v === "string") {
      if (!re.test(v)) return;
      const c: keyof RepoRefs = PATH_KEYS.has(k) ? "files" : name === "Bash" || k === "command" ? "commands" : "other";
      if (!kind || rank[c] > rank[kind]) kind = c;
    } else if (Array.isArray(v)) for (const x of v) walk(x, k);
    else if (v && typeof v === "object") for (const [kk, vv] of Object.entries(v)) walk(vv, kk);
  };
  walk(input, "");
  return kind;
}
async function repoRefs(f: FileRef, since: number, re: RegExp, all: boolean): Promise<RepoRefs | null> {
  const text = await Bun.file(f.path).text();
  if (!re.test(text)) return null;
  const refs: RepoRefs = { cwd: 0, files: 0, commands: 0, other: 0 };
  const cwds = new Set<string>();
  for (const line of text.split("\n")) {
    if (!re.test(line)) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.type !== "user" && r.type !== "assistant") continue;
    if (!r.timestamp || Date.parse(r.timestamp) < since) continue;
    if (r.isSidechain && !all && !f.subagentOf) continue;
    if (typeof r.cwd === "string" && re.test(r.cwd) && !cwds.has(r.cwd)) { cwds.add(r.cwd); refs.cwd++; }
    if (r.type !== "assistant") continue;
    for (const c of r.message?.content ?? []) {
      if (c?.type !== "tool_use") continue;
      const k = toolRepoRef(c.name ?? "", c.input, re);
      if (k) refs[k]++;
    }
  }
  return refs.cwd + refs.files + refs.commands + refs.other ? refs : null;
}
const refsTotal = (r: RepoRefs) => r.files + r.commands + r.other;
function refsLine(r: RepoRefs): string {
  const parts: string[] = [];
  if (r.cwd) parts.push("cwd");
  if (r.files) parts.push(`${r.files} file paths`);
  if (r.commands) parts.push(`${r.commands} commands`);
  if (r.other) parts.push(`${r.other} other tool inputs`);
  return parts.join(" · ");
}

// ---------- session parsing ----------
type Msg = { ts: string; text: string };
type Session = {
  id: string; project: string; slug: string; file: string; subagentOf?: string;
  title?: string; first_ts?: string; last_ts?: string;
  user_messages: Msg[]; corrections: Msg[]; tool_errors: { ts: string; tool: string; error: string }[];
  skills: string[]; commands: string[]; tool_calls: number; interrupts: number; scheduled?: string;
  repo_refs?: RepoRefs;
};
type Hit = { ts: string; session: string; project: string; role: "user" | "assistant" | "tool"; tool?: string; line: string };

const WANTED = ['"type":"user"', '"type":"assistant"', '"type":"custom-title"', '"type": "user"', '"type": "assistant"'];

function cleanUserText(raw: string, r: any, s: Session | null): string | null {
  if (!raw || r.isMeta) return null;
  if (s) for (const m of raw.matchAll(/<command-name>\/?([^<]+)<\/command-name>/g)) s.commands.push("/" + m[1].trim());
  if (raw.includes("[Request interrupted")) { if (s) s.interrupts++; return null; }
  const sched = /^<scheduled-task name="([^"]+)"/.exec(raw);
  if (sched) { if (s) s.scheduled = sched[1]; return null; }
  if (raw.startsWith("<") || raw.includes("tool_use_id")) return null;
  if (r.isCompactSummary || raw.startsWith("This session is being continued from a previous conversation")) return null;
  const clean = raw.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  return clean || null;
}

function errorLine(content: unknown): string {
  const t = typeof content === "string" ? content : Array.isArray(content) ? textOf(content) : String(content ?? "");
  const lines = t.split("\n").map((l) => l.trim()).filter(Boolean);
  const exit = lines[0] && /^Exit code \d+$/.test(lines[0]) ? lines.shift()!.replace("Exit code ", "exit ") + ": " : "";
  // Prefer the line that says what went wrong over leading stdout noise.
  const telling = lines.find((l) => /error|ERR_|fail|denied|not found|no such|cannot|can't|invalid|refused|blocked|timed? ?out|unauthori[sz]ed|forbidden/i.test(l));
  return exit + (telling ?? lines[0] ?? "");
}

type GrepOpts = { text: string; tools: boolean; hits: Hit[]; toolCounts: Map<string, number> };
async function parseSession(f: FileRef, since: number, opts: { all: boolean; grep?: GrepOpts }): Promise<Session> {
  const s: Session = {
    id: f.id, project: displayName(f.slug), slug: f.slug, file: f.path, subagentOf: f.subagentOf,
    user_messages: [], corrections: [], tool_errors: [], skills: [], commands: [], tool_calls: 0, interrupts: 0,
  };
  const toolNames = new Map<string, string>();
  const g = opts.grep;
  // Case-insensitive regex, not toLowerCase(): lowercasing 4 GB of transcripts costs ~15 s,
  // a /i regex scan over the same bytes ~0.1 s.
  const { needle, raw } = g ? grepNeedles(g.text) : ({} as ReturnType<typeof grepNeedles>);
  const text = await Bun.file(f.path).text();
  if (g && !raw.test(text)) return s;
  let start = 0;
  while (start < text.length) {
    let end = text.indexOf("\n", start);
    if (end === -1) end = text.length;
    const line = text.slice(start, end);
    start = end + 1;
    if (!line) continue;
    if (g) { if (!raw.test(line) && !line.includes('"type":"custom-title"')) continue; }
    else if (!WANTED.some((w) => line.includes(w))) continue;
    let r: any;
    try { r = JSON.parse(line); } catch { continue; }
    if (r.type === "custom-title" && r.customTitle) { s.title = maskSecrets(String(r.customTitle)); continue; }
    const ts: string | undefined = r.timestamp;
    if (!ts || Date.parse(ts) < since) continue;
    if (r.isSidechain && !opts.all && !f.subagentOf) continue;
    if (r.type !== "user" && r.type !== "assistant") continue;
    if (!s.first_ts || ts < s.first_ts) s.first_ts = ts;
    if (!s.last_ts || ts > s.last_ts) s.last_ts = ts;
    const msg = r.message ?? {};
    if (g) {
      const body = r.type === "user" ? cleanUserText(textOf(msg.content), r, null) : textOf(msg.content);
      for (const l of maskSecrets(body ?? "").split("\n")) {
        if (!needle.test(l)) continue;
        const sn = snippet(l, needle);
        if (sn) g.hits.push({ ts, session: f.id, project: s.project, role: r.type, line: sn });
      }
      if (g.tools && r.type === "assistant" && Array.isArray(msg.content)) {
        for (const c of msg.content) {
          if (c?.type !== "tool_use") continue;
          const tool = String(c.name ?? "?");
          let matched = false;
          for (const l of maskSecrets(toolInputText(tool, c.input)).split("\n")) {
            if (!needle.test(l)) continue;
            const sn = snippet(l, needle);
            if (sn) { g.hits.push({ ts, session: f.id, project: s.project, role: "tool", tool, line: sn }); matched = true; }
          }
          if (matched) g.toolCounts.set(tool, (g.toolCounts.get(tool) ?? 0) + 1);
        }
      }
      continue;
    }
    if (r.type === "user") {
      const content = msg.content;
      if (Array.isArray(content)) {
        for (const c of content) {
          if (c && c.type === "tool_result" && c.is_error) {
            s.tool_errors.push({ ts, tool: toolNames.get(c.tool_use_id) ?? "?", error: maskSecrets(trunc(errorLine(c.content), 220)) });
          }
        }
      }
      const clean = cleanUserText(textOf(content), r, s);
      if (!clean) continue;
      const m = { ts, text: maskSecrets(clean.length > 4000 ? clean.slice(0, 4000) + "…" : clean) };
      if (s.user_messages.length > 0 && isCorrection(clean)) s.corrections.push(m);
      s.user_messages.push(m);
    } else {
      for (const c of msg.content ?? []) {
        if (!c || c.type !== "tool_use") continue;
        toolNames.set(c.id, c.name ?? "?");
        s.tool_calls++;
        if (c.name === "Skill" && c.input?.skill) s.skills.push(String(c.input.skill));
      }
    }
  }
  const byTs = (a: { ts: string }, b: { ts: string }) => a.ts.localeCompare(b.ts);
  s.user_messages.sort(byTs);
  s.corrections.sort(byTs);
  s.tool_errors.sort(byTs);
  return s;
}

// ---------- formatting ----------
const pad = (n: number) => String(n).padStart(2, "0");
function localDate(ms: number) { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function localTime(ms: number) { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function stamp(ts: string, ref?: string) {
  const ms = Date.parse(ts);
  return ref && localDate(Date.parse(ref)) === localDate(ms) ? localTime(ms) : `${localDate(ms).slice(5)} ${localTime(ms)}`;
}
function uniqCounts(xs: string[]): string {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  return [...m].map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join(", ");
}
function ago(ms: number) {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 60) return `${m}m ago`;
  if (m < 48 * 60) return `${Math.round(m / 60)}h ago`;
  return `${Math.round(m / 1440)}d ago`;
}

function printSession(s: Session, full: boolean) {
  const first = Date.parse(s.first_ts!);
  const range = `${localDate(first)} ${localTime(first)} → ${stamp(s.last_ts!, s.first_ts)}`;
  const tag = s.subagentOf ? `  [subagent of ${s.subagentOf.slice(0, 8)}]` : "";
  console.log(`\n${range}  ${s.id.slice(0, 8)}  ${s.project}${tag}${s.title ? `  "${maskSecrets(trunc(s.title, 80))}"` : ""}`);
  const stats = [`${s.user_messages.length} user msgs`, `${s.tool_calls} tool calls`];
  if (s.interrupts) stats.push(`${s.interrupts} interrupts`);
  if (s.scheduled) stats.push(`scheduled: ${s.scheduled}`);
  console.log(`  ${stats.join(" · ")}`);
  if (s.repo_refs) console.log(`  touched: ${refsLine(s.repo_refs)}`);
  const um = s.user_messages;
  if (um.length) console.log(`  first: ${trunc(um[0].text, full ? 2000 : 300)}`);
  const rest = um.slice(1);
  const cap = full ? rest.length : 15;
  if (rest.length) {
    console.log(`  user:`);
    const shown = rest.length > cap ? [...rest.slice(0, 5), ...rest.slice(-(cap - 5))] : rest;
    shown.forEach((m, i) => {
      if (rest.length > cap && i === 5) console.log(`    … ${rest.length - cap} more (--session ${s.id.slice(0, 8)} for all)`);
      console.log(`    ${stamp(m.ts, s.first_ts)}  ${trunc(m.text, full ? 1000 : 200)}`);
    });
  }
  if (s.corrections.length) {
    console.log(`  corrections (${s.corrections.length}):`);
    for (const m of s.corrections.slice(0, full ? 100 : 8)) console.log(`    ${stamp(m.ts, s.first_ts)}  ${trunc(m.text, 200)}`);
  }
  if (s.tool_errors.length) {
    console.log(`  tool errors (${s.tool_errors.length}):`);
    for (const e of s.tool_errors.slice(0, full ? 100 : 8)) console.log(`    ${e.tool}: ${trunc(e.error, 160)}`);
    if (!full && s.tool_errors.length > 8) console.log(`    … ${s.tool_errors.length - 8} more`);
  }
  const used = [...s.skills, ...s.commands];
  if (used.length) console.log(`  skills: ${uniqCounts(used)}`);
}

// ---------- main ----------
async function main() {
  const t0 = performance.now();
  const o = parseArgs(process.argv.slice(2));
  PRIV = loadPrivate();
  if (o.includePrivate) PRIV = { projects: [], sessions: [] };
  const elapsed = () => `${((performance.now() - t0) / 1000).toFixed(2)}s`;

  // A project name with no slug of its own (built from another project's sessions):
  // fall back to the sessions that touched ~/projects/<name>.
  let slugs: string[] | undefined;
  if (o.project) {
    slugs = matchSlugs(listProjectDirs(), o.project);
    if (!slugs.length) {
      if (hiddenProjectDirs(o.project).length)
        die(`"${o.project}" matches only private projects (--include-private to show)`, 1);
      if (o.repo) die(`no project matches "${o.project}" (run claude-sessions --since all to list)`);
      if (!existsSync(repoTarget(o.project).path))
        die(`no project matches "${o.project}" and there is no ${repoTarget(o.project).label} (run claude-sessions --since all to list)`);
      o.repo = o.project;
      o.project = undefined;
      slugs = undefined;
      console.error(`claude-sessions: no project slug matches "${o.repo}"; showing sessions that touched ${repoTarget(o.repo).label} (--repo)`);
    }
  }
  const repo = o.repo ? repoTarget(o.repo) : undefined;
  if (repo && PRIV.projects.length && insidePrivate(repo.path, PRIV.projects))
    die(`${repo.label} is a private project (--include-private to show)`, 1);

  const narrow = (!!o.project || !!repo) && (!!o.grep || !!o.session);
  const sinceArg = o.since ?? (narrow || o.session ? "all" : "7d");
  const since = parseSince(sinceArg);
  const sinceLabel = since ? `since ${localDate(since)} ${localTime(since)}` : "all time";

  // No project, no grep, no session, no repo: list projects.
  if (!o.project && !o.grep && !o.session && !repo) {
    const limit = o.limit ?? 30;
    const rows = (await Promise.all(listProjectDirs().map(async (slug) => {
      const files = (await withActivity(sessionFiles(slug, since, false), since)).filter((f) => !isPrivateSession(f.id));
      return { project: displayName(slug), slug, sessions: files.length, last_activity: files.length ? Math.max(...files.map((f) => f.last!)) : 0, bytes: files.reduce((a, f) => a + f.size, 0) };
    }))).filter((r) => r.sessions > 0).sort((a, b) => b.last_activity - a.last_activity);
    const hidden = await hiddenCount(since, listProjectDirs().flatMap((slug) => sessionFiles(slug, since, false)).filter((f) => isPrivateSession(f.id)), false);
    if (o.json) {
      console.log(JSON.stringify(rows.slice(0, limit).map((r) => ({ ...r, last_activity: new Date(r.last_activity).toISOString() })), null, 1));
      reportHidden(hidden, true);
      return;
    }
    console.log(`${rows.length} projects with sessions ${sinceLabel}${rows.length > limit ? ` (showing ${limit}, --limit for more)` : ""}`);
    const w = Math.min(60, Math.max(7, ...rows.slice(0, limit).map((r) => r.project.length)));
    console.log(`${"project".padEnd(w)}  sessions  last activity`);
    for (const r of rows.slice(0, limit))
      console.log(`${r.project.padEnd(w)}  ${String(r.sessions).padStart(8)}  ${localDate(r.last_activity)} ${localTime(r.last_activity)} (${ago(r.last_activity)})`);
    reportHidden(hidden, false);
    console.error(`\n${elapsed()} · claude-sessions <project> for sessions`);
    return;
  }

  let files = (slugs ?? listProjectDirs()).flatMap((slug) => sessionFiles(slug, since, o.all));
  const hidden = await hiddenCount(since, files, o.all, o.project);
  files = files.filter((f) => !isPrivateSession(sessionOf(f)));
  if (o.session) {
    const id = o.session.toLowerCase();
    files = files.filter((f) => f.id.toLowerCase().startsWith(id) || (o.all && f.subagentOf?.toLowerCase().startsWith(id)));
    if (!files.length) die(`no session ${o.session}${o.project ? ` in ${o.project}` : ""} ${sinceLabel}${hidden ? " (private sessions are hidden; --include-private to search them)" : ""}`);
  }
  files = await withActivity(files, since);
  files.sort((a, b) => b.last! - a.last!);

  const refs = new Map<string, RepoRefs>();
  if (repo) {
    const kept: FileRef[] = [];
    await Promise.all(files.map(async (f) => {
      const r = await repoRefs(f, since, repo.re, o.all);
      if (r) { refs.set(f.path, r); kept.push(f); }
    }));
    files = kept.sort((a, b) => b.last! - a.last!);
  }
  const scope = repo ? `sessions that touched ${repo.label}` : o.project ?? "all projects";

  if (o.grep) {
    const limit = o.limit ?? 50;
    const g: GrepOpts = { text: o.grep, tools: o.tools, hits: [], toolCounts: new Map() };
    const sessions: Session[] = [];
    for (const f of files) {
      const s = await parseSession(f, since, { all: o.all, grep: g });
      if (s.title) sessions.push(s);
    }
    const hits = g.hits.sort((a, b) => b.ts.localeCompare(a.ts));
    const titles = new Map(sessions.map((s) => [s.id, s.title]));
    if (o.json) {
      console.log(JSON.stringify(hits.slice(0, limit).map((h) => ({ ...h, title: titles.get(h.session) })), null, 1));
      reportHidden(hidden, true);
      return;
    }
    const nSess = new Set(hits.map((h) => h.session)).size;
    const tools = [...g.toolCounts].sort((a, b) => b[1] - a[1]).map(([t, n]) => `${n} ${t}`).join(", ");
    console.log(`${hits.length} matching lines for "${o.grep}" in ${nSess} sessions (${files.length} ${repo ? scope : "scanned"}, ${sinceLabel})${hits.length > limit ? `, newest ${limit} shown` : ""}`);
    if (o.tools) console.log(`tool calls matching: ${tools || "none"}`);
    let last = "";
    for (const h of hits.slice(0, limit)) {
      if (h.session !== last) {
        const t = titles.get(h.session);
        console.log(`\n${h.session.slice(0, 8)}  ${h.project}${t ? `  "${maskSecrets(trunc(t, 70))}"` : ""}`);
        last = h.session;
      }
      const ms = Date.parse(h.ts);
      const who = h.role === "tool" ? `${h.tool}` : h.role === "user" ? "user" : "asst";
      console.log(`  ${localDate(ms)} ${localTime(ms)}  ${who}: ${h.line}`);
    }
    reportHidden(hidden, false);
    console.error(`\n${elapsed()}`);
    return;
  }

  const limit = o.limit ?? 10;
  const out: Session[] = [];
  for (const f of files) {
    if (out.length >= limit) break;
    const s = await parseSession(f, since, { all: o.all });
    if (!s.first_ts || (!s.user_messages.length && !s.tool_calls)) continue;
    if (repo) s.repo_refs = refs.get(f.path);
    out.push(s);
  }
  out.sort((a, b) => b.last_ts!.localeCompare(a.last_ts!));
  if (o.json) { console.log(JSON.stringify(out, null, 1)); reportHidden(hidden, true); return; }
  const more = files.length > out.length ? ` (newest ${out.length} of ${files.length}; --limit for more)` : "";
  console.log(`${out.length} ${repo ? scope : `sessions in ${scope}`} ${sinceLabel}${more}`);
  if (repo && files.length) {
    const lead = files.map((f) => ({ f, n: refsTotal(refs.get(f.path)!) })).sort((a, b) => b.n - a.n).slice(0, 3)
      .map(({ f, n }) => `${f.id.slice(0, 8)} (${n})`).join(", ");
    console.log(`most tool calls in the folder: ${lead}`);
  }
  for (const s of out) printSession(s, !!o.session);
  reportHidden(hidden, false);
  console.error(`\n${elapsed()}`);
}

if (import.meta.main) await main();
