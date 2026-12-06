---
name: session-history
description: "Read past Claude Code sessions with the claude-sessions CLI: what the user asked, where they pushed back, which tools failed, which skills ran, where a topic was discussed, how often a command was really run, and which sessions worked on a folder. Use when asked to check the last session, what was done in a project, what the user asked yesterday, to find where something was discussed, to count real uses of a CLI, or to mine transcripts for a review, instead of writing Python or jq over ~/.claude/projects/*.jsonl."
license: MIT
compatibility: "Needs bun 1.0+ and Claude Code transcripts in ~/.claude/projects (or CLAUDE_PROJECTS_DIR)."
---

# session-history

Claude Code writes each session to `~/.claude/projects/<slug>/<session-id>.jsonl` (slug = the project path with every non-alphanumeric character replaced by `-`). Do not parse these by hand. Run `claude-sessions`: it is read-only, scans gigabytes in seconds, and masks anything that looks like a key or token.

If `claude-sessions` is not on PATH, run `bun <this skill's folder>/../../src/cli.ts` with the same arguments, or install it with `bun install -g github:hsingh23/session-history`.

```bash
claude-sessions --since 1d                          # projects with sessions today: counts, last activity
claude-sessions my-app --since 3d                   # per session: first message, user messages, corrections, tool errors, skills
claude-sessions my-app --grep "IndexedDB"           # matching user/assistant lines with time and session id
claude-sessions --grep "my-cli " --tools --since 7d # also search tool-call inputs; tallies matching calls per tool
claude-sessions --repo my-cli --since 30d           # sessions whose cwd or tool calls touched ~/projects/my-cli
claude-sessions --session 1d5b7c4f                  # one session, every user message in full
```

## Usage

```
claude-sessions [project] [--since 7d|12h|2w|2026-11-20|all] [--grep text [--tools]]
                [--repo path-or-name] [--session id] [--json] [--limit N] [--all] [--include-private]
```

- `project` is a folder name or path fragment. It also matches that project's worktrees, and each session line names which one. When no project slug matches, the name is tried as `--repo`.
- `--since` defaults to 7d; with a project (or `--repo`) plus `--grep` or `--session` it defaults to all time. Only records whose own timestamp is inside the window count.
- `--grep` is a case-insensitive literal match on user and assistant text. Add `--tools` to search tool-call inputs too (Bash commands, file paths, edit text, queries); each hit names its tool and the header counts matching calls per tool. Use `--grep X --tools` to check whether a CLI is really used, not just discussed.
- `--repo` finds work on a folder from any project: a session counts when its cwd is inside the folder or a tool call's input names a path inside it. Mentions in chat text and tool output do not count. Each session shows what it touched (`cwd · 13 file paths · 12 commands`), and the header names the sessions with the most tool calls in the folder.
- Subagent sidechains are skipped; `--all` adds them and `subagents/*.jsonl`.
- `--json` gives session objects, grep hits or project rows for further processing.

## Private projects

Projects and sessions listed in `~/.config/claude-sessions/private.json` are left out of every mode (listing, sessions, grep, `--repo`, `--json`) unless `--include-private` is given. Only a count is printed: `N private sessions hidden`.

```json
{ "projects": ["my-diary", "~/notes/taxes"], "sessions": ["1d5b7c4f"] }
```

A project entry is a folder name under `~/projects`, a path, or a raw slug, and hides that exact project and its worktrees (never a substring match). Session entries are id prefixes, for sessions run from a shared folder such as `$HOME`.

Do not pass `--include-private` unless the user asked about that private project by name.

## Reporting

- Quote the user's messages sparingly and only what answers the question.
- Masking catches common key formats (sk-, ghp_, AKIA, xox, AIza, JWTs, NAME=value secrets). It is not a guarantee: never paste raw transcript lines into commits, issues or messages to others.
- For a session that is running right now, prefer the host's live session tools if it has them; `claude-sessions` reads only what has been written to disk.
