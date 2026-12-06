import { describe, expect, test } from "bun:test";
import { homedir } from "node:os";
import { displayName, grepNeedles, insidePrivate, isCorrection, isPrivateSlug, maskSecrets, parsePrivate, parseSince, repoTarget, snippet, toolInputText, toolRepoRef } from "./cli";

describe("maskSecrets", () => {
  const cases = [
    "sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345",
    "sk_live_51HabcdefghijklmnopQRST",
    "ghp_abcdefghijklmnopqrstuvwxyz0123456789",
    "AKIAIOSFODNN7EXAMPLE",
    "xoxb-1234567890-abcdefghij",
    "AIzaSyA1234567890abcdefghijklmnopqrstuv",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
  ];
  for (const c of cases) test(c.slice(0, 8), () => {
    const out = maskSecrets(`key is ${c} ok`);
    expect(out).not.toContain(c);
    expect(out).toContain("[masked]");
  });
  test("named values", () => {
    expect(maskSecrets("STRIPE_SECRET_KEY=abc123def456ghi")).toBe("STRIPE_SECRET_KEY=abc1…[masked]");
    expect(maskSecrets('"password": "hunter2hunter2"')).toContain("[masked]");
    expect(maskSecrets("Authorization: Bearer abcdefghijklmnop1234")).toContain("Bearer abcd…[masked]");
  });
  test("leaves ordinary text, env refs, uuids and paths", () => {
    const plain = "export TOKEN=$GITHUB_TOKEN; cd /Users/me/projects/a-b; session 1d5b7c4f-8cb5-409c-9141-939adc2de938";
    expect(maskSecrets(plain)).toBe(plain);
    expect(maskSecrets("commit 3f2a9c1b7e4d5a6b8c9d0e1f2a3b4c5d6e7f8a9b")).not.toContain("[masked]");
  });
});

describe("parseSince", () => {
  const now = Date.parse("2026-11-29T12:00:00Z");
  test("relative", () => {
    expect(parseSince("7d", now)).toBe(now - 7 * 86400e3);
    expect(parseSince("12h", now)).toBe(now - 12 * 3600e3);
    expect(parseSince("2w", now)).toBe(now - 14 * 86400e3);
  });
  test("date is local midnight", () => {
    expect(parseSince("2026-11-20", now)).toBe(new Date("2026-11-20T00:00:00").getTime());
  });
  test("all", () => expect(parseSince("all", now)).toBe(0));
});

describe("isCorrection", () => {
  test("pushback", () => {
    for (const s of ["no, use the other one", "Actually make it blue", "that's wrong", "use bun instead", "I said 3 items", "don't commit that"])
      expect(isCorrection(s)).toBe(true);
  });
  test("not pushback", () => {
    for (const s of ["keep going, don't stop until done", "looks good, ship it", "notes are in the docs folder"])
      expect(isCorrection(s)).toBe(false);
  });
});

describe("displayName", () => {
  const home = homedir().replace(/[^A-Za-z0-9]/g, "-");
  test("strips home and projects", () => expect(displayName(`${home}-projects-my-app`)).toBe("my-app"));
  test("worktrees", () =>
    expect(displayName(`${home}-projects-app--claude-worktrees-calm-x1`)).toBe("app (worktree calm-x1)"));
});

describe("private list", () => {
  const home = homedir().replace(/[^A-Za-z0-9]/g, "-");
  const slug = (p: string) => `${home}-projects-${p}`;
  test("name hides that project and its worktrees, not look-alikes", () => {
    expect(isPrivateSlug(slug("diary"), ["diary"])).toBe(true);
    expect(isPrivateSlug(slug("diary--claude-worktrees-calm-x1"), ["diary"])).toBe(true);
    expect(isPrivateSlug(slug("diary-app"), ["diary"])).toBe(false);
    expect(isPrivateSlug(slug("health-demo"), ["health"])).toBe(false);
  });
  test("scratchpad folders of a private project, not of look-alikes", () => {
    const pad = (p: string) => `-private-tmp-claude-502-${home}-projects-${p}-1d5b7c4f-8cb5-409c-9141-939adc2de938-scratchpad`;
    expect(isPrivateSlug(pad("diary"), ["diary"])).toBe(true);
    expect(isPrivateSlug(pad("diary--claude-worktrees-calm-x1"), ["diary"])).toBe(true);
    expect(isPrivateSlug(pad("diary-app"), ["diary"])).toBe(false);
  });
  test("path and raw slug entries", () => {
    expect(isPrivateSlug(slug("tax-2026"), ["~/projects/tax-2026"])).toBe(true);
    expect(isPrivateSlug(slug("tax-2026"), [slug("tax-2026")])).toBe(true);
    expect(isPrivateSlug(slug("tax-2026-site"), ["~/projects/tax-2026"])).toBe(false);
  });
  test("parse and reject bad files", () => {
    expect(parsePrivate('{"projects":["a"]}')).toEqual({ projects: ["a"], sessions: [] });
    expect(parsePrivate('{"projects":[],"sessions":["ABC1"]}').sessions).toEqual(["abc1"]);
    expect(() => parsePrivate("{oops")).toThrow();
    expect(() => parsePrivate('{"projects":"a"}')).toThrow();
    expect(() => parsePrivate('["a"]')).toThrow();
  });
});

describe("grep helpers", () => {
  test("needle also matches the JSON-escaped form", () => {
    const { raw } = grepNeedles('say "hi"');
    expect(raw.test(JSON.stringify({ command: 'say "hi" now' }))).toBe(true);
  });
  test("snippet masks before cutting the window", () => {
    const key = "sk-ant-api03-" + "a1B2c3D4e5F6g7H8i9J0".repeat(3);
    const line = "x".repeat(60) + " my-cli --key " + key + " " + "y".repeat(200);
    const out = snippet(line, /my-cli/i)!;
    expect(out).toContain("[masked]");
    expect(out).not.toContain(key.slice(4, 24));
  });
  test("a match only inside a secret is dropped", () => {
    expect(snippet("token sk-ant-api03-abcdefghijklmnopqrstuvwxyz", /qrstuv/i)).toBeNull();
  });
  test("tool input text", () => {
    expect(toolInputText("Bash", { command: "my-cli --x", description: "Run it" })).toBe("my-cli --x");
    expect(toolInputText("Edit", { file_path: "/a/b.ts", old_string: "x" })).toBe("file_path: /a/b.ts\nold_string: x");
  });
});

describe("repo matching", () => {
  const h = homedir();
  test("name under ~/projects, all spellings, with a boundary", () => {
    const { re, label } = repoTarget("my-cli");
    expect(label).toBe("~/projects/my-cli");
    for (const s of [`${h}/projects/my-cli`, "~/projects/my-cli/src/a.ts", "cd $HOME/projects/my-cli && ls", "in ~/projects/my-cli."])
      expect(re.test(s)).toBe(true);
    for (const s of [`${h}/projects/my-cli-web`, "~/projects/my-cli.git", "~/old-projects/my-cli"])
      expect(re.test(s)).toBe(false);
  });
  test("tool refs are classified, results and text are not inputs", () => {
    const { re } = repoTarget("my-cli");
    expect(toolRepoRef("Write", { file_path: `${h}/projects/my-cli/a.ts`, content: "x" }, re)).toBe("files");
    expect(toolRepoRef("Bash", { command: "git -C ~/projects/my-cli status" }, re)).toBe("commands");
    expect(toolRepoRef("Agent", { prompt: "look at ~/projects/my-cli" }, re)).toBe("other");
    expect(toolRepoRef("Bash", { command: "ls ~/projects/other" }, re)).toBeNull();
  });
});

// Regressions from the 2026-12-06 Codex review.
describe("review fixes", () => {
  const H = homedir();
  test("lowercase bearer and short or spaced quoted passwords are masked", () => {
    expect(maskSecrets("authorization: bearer QUJDREVGR0hJSktMTU5PUA==")).not.toContain("QUJDREVG");
    expect(maskSecrets('PASSWORD="hunter2x"')).not.toContain("hunter2x");
    expect(maskSecrets('"secret": "correct horse battery staple"')).not.toContain("horse battery");
    expect(maskSecrets('{\\"api_key\\": \\"abc def ghi\\"}')).not.toContain("def ghi");
    expect(maskSecrets('password: "$DB_PASS"')).toContain("$DB_PASS");
    expect(maskSecrets("the token count was high")).toBe("the token count was high");
  });
  test("private.json: unknown keys and null lists are errors, not 'nothing is private'", () => {
    expect(() => parsePrivate('{"project": ["diary"]}')).toThrow(/unknown key "project"/);
    expect(() => parsePrivate('{"projects": null}')).toThrow(/list of non-empty strings/);
    expect(parsePrivate('{"_comment": "x", "projects": ["diary"]}').projects).toEqual(["diary"]);
  });
  test("path entries are normalised", () => {
    const d = (H + "/projects/diary").replace(/[^A-Za-z0-9]/g, "-");
    expect(isPrivateSlug(d, ["~/projects/./diary"])).toBe(true);
    expect(isPrivateSlug(d, ["~/projects/x/../diary/"])).toBe(true);
  });
  test("a folder inside a private project is private", () => {
    expect(insidePrivate(H + "/projects/diary/src/a", ["diary"])).toBe(true);
    expect(insidePrivate(H + "/projects/diary-public", ["diary"])).toBe(false);
    expect(insidePrivate(H + "/projects/other", ["diary"])).toBe(false);
  });
  test("end to end: PEM bodies, titles and tool inputs stay masked; --repo below a private folder exits 1", async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const root = mkdtempSync(tmpdir() + "/cs-test-");
    const projects = root + "/projects", cfg = root + "/cfg";
    mkdirSync(projects + "/-tmp-public", { recursive: true });
    mkdirSync(cfg);
    writeFileSync(cfg + "/private.json", JSON.stringify({ projects: ["diary"] }));
    const ts = new Date().toISOString();
    const pem = "-----BEGIN PRIVATE KEY-----\nmarker KEYBODYmaterial\n-----END PRIVATE KEY-----";
    const tok = "sk-ant-api03-abcdefghijklmnopqrstuvwxyz012345";
    const lines = [
      { type: "custom-title", customTitle: "marker " + tok },
      { type: "user", timestamp: ts, cwd: "/tmp/public", message: { content: pem } },
      { type: "assistant", timestamp: ts, message: { content: [{ type: "tool_use", id: "t1", name: "Write", input: { file_path: "/tmp/k.pem", content: pem + "\nmarker plain line" } }] } },
    ];
    writeFileSync(projects + "/-tmp-public/1d5b7c4f-8cb5-409c-9141-939adc2de938.jsonl", lines.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const env = { ...process.env, CLAUDE_PROJECTS_DIR: projects, CLAUDE_SESSIONS_CONFIG_DIR: cfg };
    const run = (args: string[]) => Bun.spawnSync(["bun", import.meta.dir + "/cli.ts", ...args], { env });
    for (const args of [["--grep", "marker", "--tools", "--json"], ["--grep", "marker", "--tools"], ["--grep", "marker", "--json"]]) {
      const r = run([...args, "--since", "all"]);
      const out = r.stdout.toString() + r.stderr.toString();
      expect(r.exitCode).toBe(0);
      if (args.includes("--tools")) expect(out).toContain("marker plain line");
      expect(out).not.toContain("KEYBODY");
      expect(out).not.toContain("abcdefghijklmnop");
    }
    const r = run(["--repo", H + "/projects/diary/src"]);
    expect(r.exitCode).toBe(1);
  });
});
