---
name: ready
description: Use before saying that a Today pull request is ready, done, finished or good to merge, before handing it to Codex, and after any new commit on one that was ready.
---

# Ready for Codex

A pull request is ready when this prints READY for its latest commit:

```sh
node scripts/pr-ready.mjs <number>
```

It checks that the pull request is out of draft without conflicts, that `worker`, `browser` and `ios` passed, that "Reviewed commit" is the latest commit, and that every thread, comment and review is handled. It records the answer as the "Ready for Codex" status on that commit. A new commit starts without it.

If it prints NOT READY, do what it lists and run it again. Until then, call the pull request "not ready" and say what is left. Report checks that are still running as running.

- Change "Reviewed commit" only after the review agents have read that commit. If the only new commit is a merge from main or a small fix, they need to read just that difference.
- Never set the status by hand.
- If CodeRabbit hasn't reviewed the latest commit, say so in the handoff and on the board. This doesn't block, because its free reviews run out.

Then update the board. Codex merges. If it finds something, go back to the `pr-feedback` skill.
