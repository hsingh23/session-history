import { describe, expect, test } from "bun:test";
import { classifyDenial, commandHead, groupDenials, scanDenials, scanUsage } from "./reports";
import { maskSecrets } from "./mask";

const ts = new Date().toISOString();
const jl = (...rows: object[]) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
const use = (id: string, name: string, input: object) => ({ type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", id, name, input }] } });
const err = (id: string, content: string) => ({ type: "user", timestamp: ts, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: true, content }] } });

describe("classifyDenial", () => {
  test("each kind and its reason", () => {
    expect(classifyDenial("Permission for this action was denied by the Claude Code auto mode classifier. Reason: [Destructive or Unwanted Actions]. If you have other tasks")).toEqual({ kind: "classifier", reason: "[Destructive or Unwanted Actions]" });
    expect(classifyDenial("Permission for this action was denied by the Claude Code auto mode classifier. Reason: The server-side auto mode classifier judged this action dangerous.")).toEqual({ kind: "classifier", reason: "server-side: judged dangerous" });
    expect(classifyDenial("Permission for this command was denied by a built-in Claude Code safety check, not by the user. The check stops removals that can delete far more than intended: a system")).toEqual({ kind: "safety check", reason: "The check stops removals that can delete far more than intended" });
    expect(classifyDenial("PreToolUse:Bash hook error: Blocked by ~/.claude/hooks/guard-kill.py: `pkill` got 2 patterns")).toEqual({ kind: "hook", reason: "guard-kill.py (PreToolUse)" });
    expect(classifyDenial("PreToolUse:Bash hook error: Blocked by the image-sheet hook: use the CLI")).toEqual({ kind: "hook", reason: "image-sheet (PreToolUse)" });
    expect(classifyDenial("Permission to use StructuredOutput has been denied.")).toEqual({ kind: "permission rule", reason: "StructuredOutput" });
    expect(classifyDenial("<tool_use_error>Blocked: sleep 60 followed by: cat x")).toEqual({ kind: "harness", reason: "chained sleep" });
    expect(classifyDenial("The user doesn't want to proceed with this tool use. The tool use was rejected")).toEqual({ kind: "user", reason: "rejected the tool call" });
  });
  test("ordinary errors are not denials", () => {
    expect(classifyDenial("Exit code 1\nnpm ERR! permission denied, open '/x'")).toBeNull();
    expect(classifyDenial("File does not exist.")).toBeNull();
  });
});

describe("commandHead", () => {
  const home = "/Users/me";
  test("Bash: first real command, three words, no values or secrets", () => {
    expect(commandHead("Bash", { command: "cd ~/x && rm -rf build dist" }, home)).toBe("Bash: rm -rf build");
    expect(commandHead("Bash", { command: "API_KEY=sk-ant-api03-abcdefghijklmnopqrstuv npm publish --tag x" }, home)).toBe("Bash: npm publish --tag");
    expect(commandHead("Bash", { command: "curl -H 'Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456' https://x" }, home)).toBe("Bash: curl -H Authorization: …");
    expect(commandHead("Bash", { command: "gh auth login --with-token ghp_abcdefghijklmnopqrstuvwxyz0123456789" }, home)).toBe("Bash: gh auth login");
    expect(commandHead("Bash", { command: "mytool --password=hunter22 --user me" }, home)).toBe("Bash: mytool --password=… --user");
    expect(commandHead("Bash", { command: "deploy sk_live_51HabcdefghijklmnopQRST now" }, home)).toBe("Bash: deploy … now");
    expect(commandHead("Bash", { command: "TOKEN=$(security find-generic-password -w)" }, home)).toBe("Bash: TOKEN=$(security find-generic-password -w)");
    expect(commandHead("Bash", { command: "ls /Users/me/projects/a" }, home)).toBe("Bash: ls ~/projects/a");
    expect(commandHead("Bash", { command: "cat /tmp/-Users-me-projects-a/out" }, home)).toBe("Bash: cat /tmp/~-projects-a/out");
  });
  test("curl -u user:password hides the password, in heads and in any masked text", () => {
    expect(commandHead("Bash", { command: "curl -u admin:hunter2 https://x" })).toBe("Bash: curl -u …");
    expect(maskSecrets("curl -s -u 'admin:hunter2' https://x")).toBe("curl -s -u 'admin:…[masked]' https://x");
    expect(maskSecrets("curl --user=admin:hunter2 https://x")).toBe("curl --user=admin:…[masked] https://x");
    for (const plain of ["curl -u $USER:$PASS https://x", "git push -u origin main:main", "locust -u http://localhost:8080"])
      expect(maskSecrets(plain)).toBe(plain);
  });
  test("other tools: a name and one safe field", () => {
    expect(commandHead("Write", { file_path: "/Users/me/secret/notes.md", content: "x" }, home)).toBe("Write: notes.md");
    expect(commandHead("WebFetch", { url: "https://example.com/a?token=abc" }, home)).toBe("WebFetch: example.com");
    expect(commandHead("mcp__scheduled-tasks__run_scheduled_task", { id: "x" }, home)).toBe("scheduled-tasks:run_scheduled_task");
  });
});

describe("scanDenials", () => {
  test("finds denials in the window and links each to a masked command head", () => {
    const text = jl(
      use("t1", "Bash", { command: "rm -rf $DIR/*" }),
      err("t1", "Permission for this command was denied by a built-in Claude Code safety check, not by the user. The check stops removals: x"),
      use("t2", "Bash", { command: "ls" }),
      err("t2", "Exit code 2\nls: x: No such file"),
      { ...err("t3", "Permission to use StructuredOutput has been denied."), timestamp: "2020-01-01T00:00:00Z" },
    );
    const ev = scanDenials(text, Date.now() - 864e5);
    expect(ev.map((e) => [e.kind, e.head, e.id])).toEqual([["safety check", "Bash: rm -rf $DIR/*", "t1"]]);
  });
  test("groups by kind and reason with projects and heads", () => {
    const e = (reason: string, project: string, head: string, session: string) => ({ kind: "classifier" as const, reason, id: "", ts, head, sidechain: false, session, project });
    const g = groupDenials([e("[A]", "p1", "Bash: gh pr merge", "s1"), e("[A]", "p2", "Bash: gh pr merge", "s2"), e("[B]", "p1", "Bash: x", "s1")]);
    expect(g[0]).toMatchObject({ reason: "[A]", count: 2, sessions: 2, heads: [["Bash: gh pr merge", 2]] });
    expect(g[1]).toMatchObject({ reason: "[B]", count: 1 });
  });
});

describe("scanUsage", () => {
  const msg = (id: string, model: string, u: object, extra: object = {}) => ({ type: "assistant", timestamp: ts, ...extra, message: { id, model, usage: u, content: [] } });
  test("one count per message id; peak context from the main thread only", () => {
    const u1 = { input_tokens: 10, cache_creation_input_tokens: 100, cache_read_input_tokens: 1000, output_tokens: 5 };
    const text = jl(
      msg("m1", "claude-opus-5-5", u1), msg("m1", "claude-opus-5-5", { ...u1, output_tokens: 50 }),
      msg("m2", "claude-opus-5-5", { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000, output_tokens: 1 }),
      msg("m3", "claude-haiku-5-5", { input_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 900000, output_tokens: 1 }, { isSidechain: true }),
      msg("m4", "<synthetic>", { input_tokens: 9, output_tokens: 9 }),
    );
    const u = scanUsage(text, 0);
    expect(u).toMatchObject({ requests: 3, input: 12, cache_write: 100, cache_read: 903000, output: 52, peak_context: 2001 });
    expect(u.models).toEqual({ "claude-opus-5-5": 2, "claude-haiku-5-5": 1 });
  });
  test("a seen set skips messages already counted in another file", () => {
    const text = jl(msg("m1", "claude-opus-5-5", { input_tokens: 10, output_tokens: 1 }));
    const seen = new Set<string>();
    expect(scanUsage(text, 0, seen).requests).toBe(1);
    expect(scanUsage(text, 0, seen).requests).toBe(0);
  });
});

// Regressions from the Codex review of the 0.3.0 branch.
describe("review fixes (0.3.0)", () => {
  test("secret values after flags and inside quoted assignments never reach a head", () => {
    expect(commandHead("Bash", { command: "deploy --password violet" })).toBe("Bash: deploy --password …");
    expect(commandHead("Bash", { command: "deploy --api-key short1 now" })).toBe("Bash: deploy --api-key …");
    expect(commandHead("Bash", { command: "DB_PASSWORD='a violet' deploy --prod" })).toBe("Bash: deploy --prod");
    expect(commandHead("Bash", { command: `python3 -c "import os; print(os.environ['TOKEN'])"` })).toBe("Bash: python3 -c import");
    expect(commandHead("Bash", { command: `python3 -c "import json, os"` })).toBe("Bash: python3 -c import …");
    expect(commandHead("Bash", { command: "mkdir -p build" })).toBe("Bash: mkdir -p build");
  });
  test("denial text quoted inside another error is not a denial; reasons are masked", () => {
    expect(classifyDenial("Exit code 1\nfixture: Permission for this action was denied by the Claude Code auto mode classifier. Reason: [x]")).toBeNull();
    expect(classifyDenial("PreToolUse:Bash hook error: request timed out connecting to blocklist.example")).toBeNull();
    expect(classifyDenial("Permission to use Bash with npm test in ./src has been denied.")).toEqual({ kind: "permission rule", reason: "Bash" });
    const d = classifyDenial("Permission for this action was denied by the Claude Code auto mode classifier. Reason: [sk-ant-api03-abcdefghijklmnopqrstuv]");
    expect(d?.reason).not.toContain("abcdefghijklmnop");
  });
  test("contextual secrets are masked on the whole command, before it is split into words", () => {
    for (const command of [
      "printf 'Bearer abcdefghijklmnopqrstuvwx' > /tmp/header",
      "mytool Bearer abcdefghijklmnopqrstuvwx",
      "mytool token abcdefghijklmnopqrstuvwx",
      "curl -H Authorization:Bearer abcdefghijklmnopqrstuvwx https://x",
    ]) expect(commandHead("Bash", { command })).not.toContain("abcdefghijklmnop");
    expect(commandHead("Bash", { command: "TOKEN=$(security find-generic-password -w)" })).toBe("Bash: TOKEN=$(security find-generic-password -w)");
  });
  test("a password inside a URL is masked whole, in heads and in any masked text", () => {
    expect(commandHead("Bash", { command: "git clone https://user:abcdefghijklmnopqrstuvwx@github.com/x" })).toBe("Bash: git clone …");
    expect(maskSecrets("psql postgres://admin:hunter22@db.local/app")).toBe("psql postgres://admin:…[masked]@db.local/app");
    expect(maskSecrets("git clone https://x:$GH_TOKEN@github.com/a")).toContain("$GH_TOKEN");
    expect(maskSecrets("ssh git@github.com:org/repo and https://example.com:8443/a")).toBe("ssh git@github.com:org/repo and https://example.com:8443/a");
  });
  test("usage records without a message id are never matched across files", () => {
    const text = jl({ type: "assistant", timestamp: ts, message: { model: "claude-opus-5-5", usage: { input_tokens: 1, output_tokens: 1 }, content: [] } });
    const seen = new Set<string>();
    expect(scanUsage(text, 0, seen).requests).toBe(1);
    expect(scanUsage(text, 0, seen).requests).toBe(1);
  });
  test("demo-data refuses to replace a projects folder it did not make", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, existsSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const out = mkdtempSync(tmpdir() + "/cs-demo-");
    mkdirSync(out + "/projects");
    writeFileSync(out + "/projects/keep.jsonl", "{}\n");
    const script = import.meta.dir + "/../scripts/demo-data.ts";
    const r = Bun.spawnSync(["bun", script, out]);
    expect(r.exitCode).toBe(2);
    expect(existsSync(out + "/projects/keep.jsonl")).toBe(true);
    const fresh = mkdtempSync(tmpdir() + "/cs-demo-");
    expect(Bun.spawnSync(["bun", script, fresh]).exitCode).toBe(0);
    expect(Bun.spawnSync(["bun", script, fresh]).exitCode).toBe(0); // its own folder may be replaced
  });
});
