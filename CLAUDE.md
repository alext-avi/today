@AGENTS.md

## Claude Code specifics

- The `today` MCP server configured in Claude Code points at the owner's **real** diary. Use its write tools (`log_meal`, `set_goals`, `remove_meal`, ...) only when the owner explicitly asks to change their diary, never to test code. Exercise changes against a local Worker with `test/integration.mjs` instead.
- Build every feature in its own git worktree based on `main`. The owner's main folder follows `main` where possible: when it is clean and on `main`, pull after a merge. Never discard, stash or move uncommitted work there.
- Long suites (`npm run test:ios`, `npm run test:ui`) are good candidates for background runs. Do not start two suites that share port 4187 or 8787 at the same time.
- When a Maestro run fails, read the screenshot in `mobile/artifacts/<date>/<build>/native/<timestamp>/` before rerunning.
- Use the `ticket` skill to start a ticket, and `pr-feedback` for anything on an open pull request and before calling one ready or done.
