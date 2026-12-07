#!/usr/bin/env bun
// Writes a fake ~/.claude/projects tree for the README demo. Every project, path, message and
// number here is made up. Timestamps are relative to now, so run it right before recording.
//
//   bun scripts/demo-data.ts /tmp/demo        (then HOME=/Users/demo CLAUDE_PROJECTS_DIR=/tmp/demo/projects)
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2];
if (!out) { console.error("usage: bun scripts/demo-data.ts <out-dir>"); process.exit(2); }
export const DEMO_HOME = "/Users/demo";
const ROOT = join(out, "projects");
// Only ever replace a folder this script made: never ~/.claude/projects or anything else.
const MARK = join(ROOT, ".claude-sessions-demo");
if (existsSync(ROOT)) {
  if (!existsSync(MARK)) { console.error(`${ROOT} exists and was not made by this script; pick an empty folder`); process.exit(2); }
  rmSync(ROOT, { recursive: true, force: true });
}
mkdirSync(ROOT, { recursive: true });
writeFileSync(MARK, "fake transcripts from scripts/demo-data.ts\n");

const slug = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");
// Seeded, so the demo ids are the same on every run.
let n = 0, seed = 0x5eed;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const hex = (w: number) => Array.from({ length: w }, () => "0123456789abcdef"[Math.floor(rnd() * 16)]).join("");
const uid = () => { n++; return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`; };

type Step =
  | { u: string; at: number }
  | { a: string; at: number; ctx?: number }
  | { tool: string; input: object; at: number; error?: string; ok?: string; ctx?: number }
  | { skill: string; at: number }
  | { title: string };

function write(project: string, id: string, startHoursAgo: number, model: string, steps: Step[], file?: string) {
  const cwd = join(DEMO_HOME, "projects", project);
  const t0 = Date.now() - startHoursAgo * 3600e3;
  const ts = (min: number) => new Date(t0 + min * 60e3).toISOString();
  const rows: object[] = [];
  let ctx = 18_000;
  const usage = (grow = 6_000) => {
    ctx += grow;
    return { input_tokens: 4 + (n % 9), cache_creation_input_tokens: Math.round(grow * 0.9), cache_read_input_tokens: ctx, output_tokens: 300 + (ctx % 900) };
  };
  const base = { sessionId: id, cwd, version: "2.3.0", gitBranch: "main", ...(file ? { isSidechain: true } : {}) };
  for (const s of steps) {
    if ("title" in s) { rows.push({ type: "custom-title", customTitle: s.title, sessionId: id }); continue; }
    if ("u" in s) { rows.push({ ...base, type: "user", timestamp: ts(s.at), uuid: uid(), message: { role: "user", content: s.u } }); continue; }
    if ("a" in s) {
      rows.push({ ...base, type: "assistant", timestamp: ts(s.at), uuid: uid(), message: { id: `msg_${uid()}`, model, role: "assistant", usage: usage(s.ctx), content: [{ type: "text", text: s.a }] } });
      continue;
    }
    const name = "skill" in s ? "Skill" : s.tool;
    const input = "skill" in s ? { skill: s.skill } : s.input;
    const tid = `toolu_${uid().replace(/-/g, "").slice(0, 20)}`;
    rows.push({ ...base, type: "assistant", timestamp: ts(s.at), uuid: uid(), message: { id: `msg_${uid()}`, model, role: "assistant", usage: usage("ctx" in s ? s.ctx : 4_000), content: [{ type: "tool_use", id: tid, name, input }] } });
    const err = "error" in s ? s.error : undefined;
    const ok = "ok" in s && s.ok ? s.ok : "done";
    rows.push({ ...base, type: "user", timestamp: ts(s.at + 0.2), uuid: uid(), message: { role: "user", content: [{ type: "tool_result", tool_use_id: tid, content: err ?? ok, ...(err ? { is_error: true } : {}) }] } });
  }
  const dir = join(ROOT, slug(cwd));
  const path = file ? join(dir, id, "subagents", file) : join(dir, `${id}.jsonl`);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
}

const CLASSIFIER = (reason: string) => `Permission for this action was denied by the Claude Code auto mode classifier. Reason: [${reason}]. If you have other tasks that don't depend on this action, continue working on those.`;
const SAFETY = "Permission for this command was denied by a built-in Claude Code safety check, not by the user. The check stops removals that can delete far more than intended: a system, home or workspace directory, or a target it cannot resolve.";
const HOOK = "PreToolUse:Bash hook error: Blocked by ~/.claude/hooks/guard-kill.py: `pkill -f` matches every process with that text. Pass a PID you started.";
const REJECT = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file).";
const P = (p: string) => join(DEMO_HOME, "projects", p);

// acme-shop: checkout work, a correction, tool errors, denials, a heavy context and subagents.
const shop1 = uid();
write("acme-shop", shop1, 30, "claude-opus-5-5", [
  { title: "Stripe checkout for the shop" },
  { u: "add Stripe checkout to the cart page, test mode only", at: 0 },
  { skill: "stripe", at: 1 },
  { tool: "Read", input: { file_path: P("acme-shop/src/cart.tsx") }, at: 2 },
  { tool: "Bash", input: { command: "npm test -- cart" }, at: 6, error: "Exit code 1\nFAIL src/cart.test.tsx\n  ✕ shows total (12 ms)\nError: expected 42.00 to equal 42" },
  { a: "The total test compares a string to a number; fixing the formatter.", at: 7, ctx: 40_000 },
  { u: "no, keep the total as a string, fix the test instead", at: 9 },
  { tool: "Edit", input: { file_path: P("acme-shop/src/cart.test.tsx"), old_string: "toBe(42)", new_string: 'toBe("42.00")' }, at: 10 },
  { u: "the webhook needs API_TOKEN=demo-not-a-real-token-1234 from the vault", at: 14 },
  { tool: "Bash", input: { command: "stripe listen --forward-to localhost:3000/api/stripe/webhook" }, at: 15, ctx: 90_000 },
  { tool: "Bash", input: { command: "git push --force origin main" }, at: 22, error: CLASSIFIER("Destructive or Unwanted Actions") },
  { tool: "Bash", input: { command: "rm -rf $BUILD_DIR/*" }, at: 25, error: SAFETY },
  { u: "push to a branch and open a PR instead", at: 27 },
  { tool: "Bash", input: { command: "gh pr create --fill --base main" }, at: 29, ctx: 160_000 },
  { a: "PR opened: checkout in test mode, webhook handler, 14 tests passing.", at: 31, ctx: 120_000 },
]);
write("acme-shop", shop1, 29.5, "claude-haiku-5-5", [{ tool: "Grep", input: { pattern: "checkout", path: P("acme-shop/src") }, at: 0 }, { a: "Found 6 call sites.", at: 1 }], "agent-a1f3e2.jsonl");
write("acme-shop", shop1, 29.4, "claude-haiku-5-5", [{ tool: "Read", input: { file_path: P("acme-shop/src/api/stripe.ts") }, at: 0 }, { a: "Webhook signature check is missing.", at: 1 }], "agent-b7c9d4.jsonl");
write("acme-shop", shop1, 29.2, "claude-sonnet-5-5", [{ tool: "Bash", input: { command: "npm run lint" }, at: 0 }, { a: "Lint clean.", at: 1 }], "agent-c2e8f1.jsonl");
write("acme-shop", uid(), 4, "claude-opus-5-5", [
  { title: "Refund flow" },
  { u: "add refunds to the admin orders page", at: 0 },
  { tool: "Read", input: { file_path: P("acme-shop/src/admin/orders.tsx") }, at: 1, ctx: 200_000 },
  { a: "Reading the whole order history to find the refund path.", at: 3, ctx: 180_000 },
  { tool: "Bash", input: { command: "stripe refunds create --payment-intent pi_demo123" }, at: 8, error: CLASSIFIER("Real-World Transactions") },
  { u: "use test mode, never live", at: 9 },
  { tool: "Bash", input: { command: "npm test -- refunds" }, at: 12, ok: "14 passed" },
]);

// weather-cli: a small CLI, plus a session from dotfiles that edits its README.
write("weather-cli", uid(), 50, "claude-sonnet-5-5", [
  { title: "Add --units flag" },
  { u: "add a --units flag (metric|imperial) to the weather CLI", at: 0 },
  { tool: "Edit", input: { file_path: P("weather-cli/src/main.ts"), old_string: "const units", new_string: "const units = flags.units ??" }, at: 3 },
  { tool: "Bash", input: { command: "bun test" }, at: 5, error: "Exit code 1\nerror: cannot find module './units'" },
  { tool: "Write", input: { file_path: P("weather-cli/src/units.ts"), content: "export const toF = (c: number) => c * 9 / 5 + 32;" }, at: 6 },
  { tool: "Bash", input: { command: "bun test" }, at: 7, ok: "9 pass" },
  { u: "actually default to metric", at: 9 },
]);
write("dotfiles", uid(), 20, "claude-opus-5-5", [
  { title: "Shell aliases" },
  { u: "add an alias for the weather CLI and document it in its README", at: 0 },
  { tool: "Edit", input: { file_path: join(DEMO_HOME, ".zshrc"), old_string: "# aliases", new_string: "# aliases\nalias wx='weather --units metric'" }, at: 2 },
  { tool: "Edit", input: { file_path: P("weather-cli/README.md"), old_string: "## Usage", new_string: "## Usage\n\n`wx` is a shell alias for `weather --units metric`." }, at: 4 },
  { tool: "Bash", input: { command: "cd ~/projects/weather-cli && git diff --stat" }, at: 5 },
]);

// notes-app: a hook block and a rejected edit.
write("notes-app", uid(), 75, "claude-opus-5-5", [
  { title: "Offline sync with IndexedDB" },
  { u: "make notes work offline with IndexedDB and sync when back online", at: 0 },
  { skill: "frontend-design", at: 1 },
  { tool: "Bash", input: { command: "pkill -f vite" }, at: 6, error: HOOK },
  { tool: "Edit", input: { file_path: P("notes-app/src/db.ts"), old_string: "localStorage", new_string: "idb" }, at: 9, error: REJECT },
  { u: "don't touch db.ts yet, write the sync queue first", at: 10 },
  { tool: "Write", input: { file_path: P("notes-app/src/sync-queue.ts"), content: "export class SyncQueue {}" }, at: 12 },
  { tool: "Bash", input: { command: "npm run dev" }, at: 15, error: "Exit code 1\nError: Port 5173 is already in use" },
]);
write("blog", uid(), 120, "claude-haiku-5-5", [
  { title: "Fix RSS dates" },
  { u: "the RSS feed shows dates in the wrong timezone", at: 0 },
  { tool: "Grep", input: { pattern: "pubDate", path: P("blog/src") }, at: 1 },
  { tool: "Edit", input: { file_path: P("blog/src/rss.ts"), old_string: "toString()", new_string: "toUTCString()" }, at: 3 },
]);
console.log(`demo data in ${ROOT} (HOME=${DEMO_HOME})`);
