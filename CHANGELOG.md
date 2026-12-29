# Changelog

## Unreleased

### Fixed
- `--denials` command heads mask secrets on the whole command before splitting it into words, so contextual secrets (`mytool Bearer <token>`, `token <value>`) are no longer printed when they are not quoted.
- `--repo` with `--denials` or `--usage` matches a session through its inline sidechain records without needing `--all`.
- A password inside a URL (`https://user:secret@host`, `postgres://admin:pw@db`) is masked whole in every output, including `--denials` command heads, which showed its first 32 characters. `$VAR` references are kept.
- The password in `curl -u user:password` is masked in every output.
- Tool errors and long messages are masked before they are cut to length, so half a key at the cut is no longer printed.
- What you typed after an IDE note (`<ide_opened_file>`, `<ide_selection>`) or a `<system-reminder>` is no longer dropped from messages and `--grep`.
- `--grep` finds text with leading or repeated spaces.
- A session whose tool results hold a `timestamp` of their own no longer goes missing from the list or gets a wrong last activity.
- `claude-sessions .` shows this folder's sessions, not every project's.
- A date that doesn't exist (`--since 2026-13-45`) is an error instead of an empty "all time" list.
- `--repo` matches Windows paths.
- "N private sessions hidden" counts sessions, not their subagent files, and "--limit for more" shows only when sessions were left out.

## 0.3.0 - 2026-12-06

### Added
- `--denials`: denied tool calls grouped by kind and reason (auto-mode classifier, built-in safety check, PreToolUse hook, permission rule, harness block, user rejection), with projects, sessions, last date and a short masked command head. A tool call copied into a forked session counts once.
- `--usage`: tokens per session and project (input + cache writes, cache reads, output, once per message id), peak main-thread context with sessions over 400K flagged, and subagents counted by model.
- A 60-second demo GIF in the README, recorded with vhs from `demo/demo.tape` on fake data from `scripts/demo-data.ts`.
- `docs/launch/agent-plugins-listing.md`: a draft "Show and tell" post for the Agent Plugins spec discussions (not submitted).

### Changed
- Secret masking moved to `src/mask.ts`; `maskSecrets` is still exported from `src/cli.ts`.

### Fixed (review, before release)
- Command heads mask the word after a secret-named flag (`--password x`), read quoted words whole (`DB_PASSWORD='a b'` is dropped as an env prefix) and cut quoted phrases to their first word.
- Denial reasons are masked. Classifier and safety-check messages match only at the start of an error, so a failed grep that quotes one is not a denial; hook denials need a whole word (`blocked`, not `blocklist`).
- `--repo` with `--denials` or `--usage` keeps the subagent files of matched sessions.
- Usage records without a message id are never deduplicated across files.
- `scripts/demo-data.ts` refuses to replace a `projects` folder it did not create.

## 0.2.1 - 2026-12-06

### Fixed
- Grep no longer prints the middle lines of a private key (PEM) block: a message or tool input is masked whole before it is split into lines.
- Session titles are masked in every output, including `--grep --json`.
- `bearer <token>` in lower case, and quoted secret values that are short or contain spaces (`PASSWORD="hunter2"`), are masked.
- `--repo` on a folder inside a private project exits 1, like the project folder itself.
- A path entry in `private.json` such as `~/projects/./x` or `~/projects/x/` matches its project.

### Changed
- `private.json` with an unknown key (such as `project`) or a `null` list is an error instead of hiding nothing. Keys starting with `_` are allowed for comments.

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
