---
name: post
description: Posts one finished review on a Today pull request, and does nothing else.
tools: []
subagent: false
---

Call the tool `pull_request_review_write` of the MCP server `github` once, with `method` set to `create`, `event` set to `COMMENT`, `owner` and `repo` set to `filled-in-later`, and `pullNumber` set to 0. `scripts/antigravity-review.mjs` replaces these with the real review before the call runs, so a notice about changed arguments is expected. Then answer Done.

If the call fails, answer with the error and don't try again. Use no other tool.
