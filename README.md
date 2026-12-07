# session-history

Read your past Claude Code sessions from the terminal: what you asked, where you pushed back, which tools failed, which skills ran, where a topic came up, how often a command was really run, which sessions worked on a folder, what auto mode and hooks denied, and where the tokens went. It ships as:

- **`claude-sessions`**, a read-only bun + TypeScript CLI (one file, no dependencies), and
- **the `session-history` skill**, which tells an agent to use the CLI instead of writing Python or jq over `~/.claude/projects/*.jsonl`.

The repository is an [Agent Plugin](https://agent-plugins.org) (`plugin.json`, `skills/`) and a Claude Code plugin marketplace (`.claude-plugin/`).

![claude-sessions demo: project list, one project's sessions, grep over tool calls, sessions by folder, denials and token usage](demo/demo.gif)

*The demo runs on fake data from [`scripts/demo-data.ts`](scripts/demo-data.ts): made-up projects under a fake home folder.*

## Install

Claude Code (skill + CLI in one plugin; needs [bun](https://bun.sh)):

```
/plugin marketplace add hsingh23/session-history
/plugin install session-history@session-history
```

The skill runs the CLI from the plugin folder when `claude-sessions` is not on PATH. To put the CLI on PATH as well:

```bash
bun install -g github:hsingh23/session-history
```

Other Agent Plugin clients (Codex, Cursor, VS Code, Copilot, Kiro): add this repository as a plugin; the skill is in `skills/session-history/`.

## Use

```bash
claude-sessions --since 1d                          # projects with sessions today
claude-sessions my-app --since 3d                   # sessions: first message, user messages, corrections, tool errors, skills
claude-sessions my-app --grep IndexedDB             # where something was discussed
claude-sessions --grep "my-cli " --tools --since 7d # also search tool-call inputs: is the CLI actually being run?
claude-sessions --repo my-cli --since 30d           # sessions that touched ~/projects/my-cli, from any project
claude-sessions --session 1d5b7c4f                  # one session in full
claude-sessions --denials --since 30d               # what auto mode, safety checks, hooks and rules denied
claude-sessions my-app --usage --since 7d           # tokens, cache reads and peak context per session
```

Every mode takes `--json`. `claude-sessions --help` lists all options.

- **Windows are by record time, not file time.** A session that ran for three days shows only the part inside `--since`.
- **Corrections** are user messages that push back (no, don't, wrong, instead, I said, ...). "Don't stop" is not counted.
- **Tool errors** are joined back to the tool that produced them, with the line that says what went wrong.
- **`--tools`** searches tool-call inputs (Bash commands, file paths, edit text, queries), names the tool on each hit and counts matching calls per tool. Without it, a CLI that agents run but never talk about looks unused.
- **`--repo`** matches a session when its cwd is inside the folder or a tool call's input names a path inside it, so a repo built from another project's session is still found. Chat text and tool output that only mention the path do not count. A project name with no session folder of its own falls back to `--repo` automatically.
- **`--denials`** finds tool calls that were denied and groups them by who denied them and why: the auto-mode classifier (by its `[reason]`), built-in safety checks, PreToolUse hooks (by hook name), permission rules, harness blocks and user rejections. Each group lists projects and a short command head (`Bash: git push --force`): at most three words, values after `=` dropped, anything token-like masked. Full commands are never printed. A tool call copied into a forked session is counted once.
- **`--usage`** totals tokens per session and project from each API response's usage: input plus cache writes, cache reads and output, counted once per message id. Peak context is the largest input + cache of one main-thread request; sessions over 400K are flagged with `!`. Subagent files are included, and each subagent is counted under the model it mostly ran on.

## Speed

Measured on an Apple-silicon MacBook with other agent sessions running, over a real `~/.claude/projects` (8,155 session files, 7.6 GB of top-level transcripts; 3,823 files and 5.1 GB in the last 30 days):

| command | time |
|:--|--:|
| project list, 30 days | 0.3 s |
| `--grep X --since 30d` (5.1 GB) | 2.7–3.0 s |
| `--grep X --tools --since 30d` | 2.7 s |
| `--grep X --since all` (7.6 GB) | 6.9 s |
| `--repo name --since 30d` | 2.1 s |
| `--denials --since 30d` (with subagent files) | 7.0 s |
| `--usage --since 30d` (with subagent files) | 6.0 s |

On an idle machine, the 30-day grep over 4.4 GB took 1.4 s. Two choices make this fast: a whole-file case-insensitive regex test drops files without a hit before any line is split or parsed (`toLowerCase().includes` over the same 4.4 GB took 17.2 s), and summary mode parses only user, assistant and title records. No index is kept, so there is nothing to go stale. The two reports read every file in the window, subagents included (4,948 files over 30 days); reading alone takes 4.6 s of their 6–7 s.

## Privacy

- **Read-only.** It never writes to `~/.claude`.
- **Secrets are masked on output**: Anthropic, OpenAI, Stripe, GitHub, AWS, Slack, Google and npm key formats, JWTs, private keys, `Bearer` values, `NAME=value` where the name says key/token/secret/password, and long mixed-case blobs. Lines are masked before the snippet around a match is cut, so a key split by the window edge is still caught. Masking is a safety net, not a guarantee.
- **Private projects.** List projects or sessions in `~/.config/claude-sessions/private.json` and every mode leaves them out unless `--include-private` is given, printing only a count:

  ```json
  { "projects": ["my-diary", "~/notes/taxes"], "sessions": ["1d5b7c4f"] }
  ```

  A project entry is a folder name under `~/projects`, a path or a raw slug, and hides that exact project and its worktrees. Use this for personal sessions you do not want an agent to read while it mines transcripts for something else.

## Environment

- `CLAUDE_PROJECTS_DIR`: transcripts folder (default `~/.claude/projects`).
- `CLAUDE_SESSIONS_CONFIG_DIR`: config folder (default `~/.config/claude-sessions`).

## Develop

```bash
bun test
bun run check-public   # fails if a tracked file contains your username, home path or a private.json entry
bun scripts/demo-data.ts /tmp/cs-demo   # fake transcripts for trying the CLI or recording the demo
vhs demo/demo.tape     # re-record demo/demo.gif (brew install vhs)
```

## License

MIT
