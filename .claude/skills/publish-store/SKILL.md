---
name: publish-store
description: Publish a Ridestack release to the Microsoft Store with the Microsoft Store Developer CLI (msstore): check the setup, build the unsigned MSIX, upload it to a draft submission, update the listing texts and release notes from docs/STORE_LISTING_<version>.md, follow certification, and commit the draft only when the user says so. Use it whenever the user wants to ship a version to the Store, update the Store listing, or know where a submission stands.
---

# Publish Ridestack to the Microsoft Store

This skill is shared with other agents (Antigravity reads `.agents/skills`): read
`.agents/skills/publish-store/SKILL.md` and follow it.

In Claude Code: run `npm run make:store` and `msstore submission poll` with `run_in_background`; write the
submission JSON in the scratchpad directory; committing a submission (`msstore submission publish`, or
`msstore publish` without `--noCommit`) needs the user's go-ahead in this conversation, every time.
