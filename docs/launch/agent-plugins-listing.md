# Draft: agent-plugins.org listing (not submitted)

agent-plugins.org has no plugin directory. The spec says distribution is up to each client. The place the project points authors to is the spec repository's GitHub Discussions, category **Show and tell**: <https://github.com/agentplugins/agent-plugins-spec/discussions/categories/show-and-tell>. This file is the post, ready for the maintainer to submit. Nothing has been posted.

## Title

session-history: read your past Claude Code sessions (CLI + skill, Agent Plugins 1.0.0)

## Body

**session-history** is an Agent Plugin with one skill and a small read-only CLI, `claude-sessions`, for looking back at Claude Code sessions from the terminal:

- what you asked in a project, and where you pushed back (corrections)
- which tool calls failed, joined back to the tool, with the line that says why
- where a topic came up, in messages and, with `--tools`, in tool-call inputs, so you can tell whether a CLI is really being run
- which sessions touched a folder (`--repo`), from any project
- what auto mode, safety checks, hooks and permission rules denied (`--denials`), grouped by reason, with short masked command heads
- tokens, cache reads and peak context per session and project, flagging sessions over 400K context, and the models subagents ran on (`--usage`)

The skill tells an agent to use the CLI instead of writing Python or jq over `~/.claude/projects/*.jsonl`, which is what agents otherwise do when asked "what did we do yesterday?".

![demo](https://raw.githubusercontent.com/hsingh23/session-history/main/demo/demo.gif)

*(The demo runs on generated fake data: `scripts/demo-data.ts`.)*

**Package:** `plugin.json` (Agent Plugins 1.0.0) and `skills/session-history/SKILL.md`. It passes the Agent Plugins validator with 0 errors. The same repository is also a Claude Code marketplace (`.claude-plugin/`).

**Privacy:** read-only. Secrets are masked on every output path (key formats, JWTs, PEM blocks, bearer values, `NAME=value` secrets). Projects listed in `~/.config/claude-sessions/private.json` are left out of every mode, which prints only a count.

**Speed:** no index. A 30-day grep over 5.1 GB of transcripts takes about 3 s.

**Install (Claude Code):**

```
/plugin marketplace add hsingh23/session-history
/plugin install session-history@session-history
```

Other clients: add the repository as a plugin. The skill is in `skills/session-history/` and needs [bun](https://bun.sh) for the CLI.

Repository: <https://github.com/hsingh23/session-history> (MIT)

Feedback on the skill's portability is welcome. It is written for Claude Code transcripts, so the question for other clients is whether a similar transcript reader belongs in their own plugin.

## Submit (owner)

Check that the README demo GIF shows on <https://github.com/hsingh23/session-history>, then either paste the title and body above into a new **Show and tell** discussion, or run:

```bash
gh api graphql -F repositoryId=R_kgDOR4eh-A -F categoryId=DIC_kwDOR4eh-M4C56_U \
  -F title="session-history: read your past Claude Code sessions (CLI + skill, Agent Plugins 1.0.0)" \
  -F body="$(sed -n '/^## Body$/,/^## Submit/p' docs/launch/agent-plugins-listing.md | sed '1d;$d')" \
  -f query='mutation($repositoryId:ID!,$categoryId:ID!,$title:String!,$body:String!){createDiscussion(input:{repositoryId:$repositoryId,categoryId:$categoryId,title:$title,body:$body}){discussion{url}}}'
```

(The ids are for `agentplugins/agent-plugins-spec` and its "Show and tell" category, looked up on 2026-12-06.)
