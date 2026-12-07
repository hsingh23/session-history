# 60-second demo on fake session data. Record from the repo root:  vhs demo/demo.tape
# Needs vhs (brew install vhs). The data comes from scripts/demo-data.ts: made-up projects
# under a fake home folder, so nothing from your own ~/.claude is shown.
Output demo/demo.gif

Set Shell "bash"
Set FontSize 15
Set Width 1280
Set Height 760
Set Padding 18
Set Theme "Catppuccin Mocha"
Set TypingSpeed 35ms
Set WindowBar Colorful

Hide
Type `export PS1='$ ' D="${TMPDIR:-/tmp}/cs-demo"; bun scripts/demo-data.ts "$D" >/dev/null` Enter
Type `export HOME=/Users/demo CLAUDE_PROJECTS_DIR="$D/projects" CLAUDE_SESSIONS_CONFIG_DIR="$D/cfg"` Enter
Type `alias claude-sessions="bun $PWD/src/cli.ts"; clear` Enter
Sleep 1s
Show

Type "# Which projects had Claude Code sessions this week?" Enter
Type "claude-sessions --since 7d" Enter
Sleep 4s

Type "clear" Enter
Type "# What did I ask in acme-shop, and where did I push back?" Enter
Type "claude-sessions acme-shop --since 3d" Enter
Sleep 9s

Type "clear" Enter
Type "# Where did stripe come up, in messages and in tool calls? (secrets stay masked)" Enter
Type "claude-sessions --grep stripe --tools --since 7d" Enter
Sleep 6s

Type "clear" Enter
Type "# Which sessions touched the weather-cli folder, from any project?" Enter
Type "claude-sessions --repo weather-cli --since 7d" Enter
Sleep 6s

Type "clear" Enter
Type "# What did auto mode, safety checks and hooks block?" Enter
Type "claude-sessions --denials --since 7d" Enter
Sleep 8s

Type "clear" Enter
Type "# Tokens and context per session, and which models the subagents ran on" Enter
Type "claude-sessions --usage --since 7d" Enter
Sleep 9s
