---
name: ready
description: Use before saying that a Today pull request is ready, done, finished or good to merge, before handing it to Codex, and after any new commit on one that was ready.
---

# Ready for Codex

A pull request is ready when this prints READY for its latest commit:

```sh
node scripts/pr-ready.mjs <number>
```

It checks that the pull request is out of draft without conflicts, that `worker`, `browser` and `ios` passed, that the test plan and untested parts are filled in, that every reviewer the changed files call for has a result, that "Reviewed commit" is the latest commit, that Codex read that commit or the reason it couldn't is given, and that every thread, comment and review is handled. It records the answer as the "Ready for Codex" status on that commit. A new commit starts without it, and a new comment makes it out of date.

If it prints NOT READY, do what it lists and run it again. If it says the owner decides, stop there and say so on the board. Until it prints READY, call the pull request "not ready" and say what is left. Report checks that are still running as running.

- The script can't tell whether a review happened, only that you say it did. Write a reviewer's line only after that agent has read the change. "Reviewed commit" is the last commit `review-behavior` read. Another agent's line still stands if nothing in its subject changed after it read.
- Never set the status by hand.
- If CodeRabbit hasn't reviewed the latest commit, say so in the handoff and on the board. This doesn't block, because its free reviews run out.

Then update the board. Codex merges. If it finds something, go back to the `pr-feedback` skill.
