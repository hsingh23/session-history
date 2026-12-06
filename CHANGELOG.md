# Changelog

## 0.2.0 - 2026-12-06

### Added
- Private projects: `~/.config/claude-sessions/private.json` (`projects`, `sessions`) hides those projects (with their worktrees and scratchpad folders) and sessions from every mode unless `--include-private`; output shows only `N private sessions hidden`.
- `--grep X --tools`: also searches tool-call inputs (Bash commands, file paths, edit text, queries), names the tool on each hit and counts matching calls per tool.
- `--repo <path-or-name>`: sessions whose cwd or tool-call inputs touch a folder, from any project, with what each touched. A project name that matches no session folder falls back to it when `~/projects/<name>` exists.
- Agent Plugin and Claude Code plugin packaging (`plugin.json`, `.claude-plugin/`, `skills/session-history/`), README with timings, MIT license, `bun run check-public`.

### Fixed
- Grep snippets are masked before the window around the match is cut, so a key split by the window edge is still masked.
- Grep finds text containing quotes or backslashes (the raw JSONL holds them escaped).

### Changed
- A malformed `private.json` stops the CLI with an error instead of being ignored.

## 0.1.0 - 2026-11-29

### Added
- `claude-sessions` CLI (bun + TypeScript), linked onto PATH with `bun link`.
- Project list (no project given): sessions and last activity per project in the window.
- Per-session view: date range, short id, title, first user message, user messages, corrections, tool errors (the telling line of each), skills and slash commands.
- `--grep`: case-insensitive search of user and assistant text, printed with time and session id.
- `--session <id-prefix>`: one session with every user message.
- `--since 7d|12h|2w|YYYY-MM-DD|all`, `--limit N`, `--json`, `--all` (include subagent sidechains).
- Secret masking on every printed string (common API key, token, JWT, private key and NAME=value patterns).
- `session-history` skill at `~/.claude/skills/session-history/SKILL.md`.
