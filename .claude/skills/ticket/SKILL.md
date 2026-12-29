---
name: ticket
description: Use when starting work on a Today GitHub issue, when asked to pick up, build or fix a ticket, or when writing or ranking tickets for this repository.
---

# Ticket to pull request

The owner picks the ticket. Work ends at a pull request that is ready for Codex, which reviews it again and merges. Never merge.

1. **Understand.** Read the issue, its comments and the code as it is today. The ticket states a need. If the code contradicts it, say so on the issue.
2. **Plan.** Make a worktree and branch from `origin/main`, push an empty first commit, and open a **draft** pull request from the template. Fill in the approach in a few lines, and the test plan in plain language: unit tests, integration tests, and what to look at in the browser or simulator. Finish the test plan before you write code. The approach may change as you build. If the test plan changes much, say what and why in the pull request.
3. **Decide.** Choose sensible defaults. If a choice about the product belongs to the owner, put it on the board and carry on with whatever doesn't depend on it.
4. **Build** it, with tests that you have seen fail.
5. **Look.** Follow the test plan in the running app, in a browser or simulator, and look at the result. Script a UI test only for a core flow that is unlikely to change. When a test fails, find out why before you touch the test.
6. **Review.** Commit. Run every agent in `.claude/agents` whose description fits the change, `review-behavior` and `review-slop` always, at the same time and with fresh context. Give them the ticket and the worktree, not your opinion. Check each finding yourself. Fix what the product needs. Decline polish it doesn't need, with a reason. Have the agents that found something read the fixes, until no blocker or medium finding is open.
   Then push and run `node scripts/codex-review.mjs <number> [base branch]`, a second opinion from another model. It is read-only and has none of your connected tools. Judge its findings like any other, and run it again after a significant fix.
7. **Hand over.** Complete the pull request description, take it out of draft, work the feedback with the `pr-feedback` skill, then use the `ready` skill.

Pushing to a draft doesn't use up a CodeRabbit review. Leaving draft does, so do it once the work is finished.

The board is the "Today PR board" Claude Doc, which belongs to the owner and isn't linked here because this repository is public. If you can't open it, put the same facts in the pull request description.

## Writing tickets

State what the person needs, or for a bug what they did, what happened and what should have happened. Leave the design for the day the work starts. File a problem you find outside the current pull request as its own ticket, after checking that none covers it. The repository is public: no personal details, live URLs, ids or keys.
