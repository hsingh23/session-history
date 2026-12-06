#!/usr/bin/env bun
// Fails if a tracked file names this machine's user, home folder, a private.json entry or one of
// your Claude Code project names. Run before making the repository public. Prints only the
// file and the kind of match, so its own output is safe to paste.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";

const home = homedir();
const user = userInfo().username;
const slug = (p: string) => p.replace(/[^A-Za-z0-9]/g, "-");
const needles: { kind: string; text: string }[] = [
  { kind: "username", text: user },
  { kind: "home path", text: home },
  { kind: "home slug", text: slug(home) },
];
const cfg = join(process.env.CLAUDE_SESSIONS_CONFIG_DIR || join(home, ".config", "claude-sessions"), "private.json");
if (existsSync(cfg)) {
  const j = JSON.parse(readFileSync(cfg, "utf8"));
  for (const p of [...(j.projects ?? []), ...(j.sessions ?? [])]) needles.push({ kind: "private.json entry", text: String(p) });
}
// Your own project names (folders under ~/projects that have sessions), except this repo's.
const own = new Set(["claude-sessions", "session-history", "agent-plugins"]); // this repo, and the spec it follows
const root = process.env.CLAUDE_PROJECTS_DIR || join(home, ".claude", "projects");
const prefix = slug(home) + "-projects-";
if (existsSync(root))
  for (const d of readdirSync(root)) {
    if (!d.startsWith(prefix)) continue;
    const name = d.slice(prefix.length).split("--claude-worktrees-")[0];
    if (name.length >= 6 && name.includes("-") && !own.has(name)) needles.push({ kind: "project name", text: name });
  }

const files = (await Bun.$`git ls-files`.text()).split("\n").filter(Boolean);
let bad = 0;
for (const f of files) {
  if (!existsSync(f)) continue;
  const text = readFileSync(f, "utf8").toLowerCase();
  const kinds = new Set(needles.filter((n) => n.text && text.includes(n.text.toLowerCase())).map((n) => n.kind));
  if (kinds.size) { bad++; console.log(`${f}: ${[...kinds].join(", ")}`); }
}
console.log(bad ? `\n${bad} files name personal data; fix them before publishing` : `ok: ${files.length} tracked files, ${needles.length} personal strings checked`);
process.exit(bad ? 1 : 0);
