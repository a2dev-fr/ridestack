---
name: run-ridestack
description: Launch the Ridestack dev app by yourself and drive it to test, check or screenshot a feature. One command starts the Ridestack emulator with test messages and the app on its own empty data folder with a debugging port; cdp.mjs clicks, types, reads text and takes screenshots; one command stops everything. Same commands from Bash, PowerShell or cmd. Use it whenever a change should be seen working in the real app, a UI bug reproduced, or screenshots taken.
---

# Run and drive Ridestack

This skill is shared with other agents (Antigravity reads `.agents/skills`): read
`.agents/skills/run-ridestack/SKILL.md` and follow it. Its scripts are in `.agents/skills/run-ridestack/scripts/`,
run from the repository root with Bash or PowerShell.

In Claude Code: run `ridestack.mjs up` in the foreground (it returns once the window is ready, no
`run_in_background`), read the window with `cdp.mjs ui`, and open screenshots with Read when the look matters.
