# AGENTS.md

This repository holds Spoons (plugins) for Hammerspoon 2, a macOS automation app scripted in JavaScript, plus tooling that lints them and generates their README and docs.

Before working on a Spoon or the tooling, read the skill in [`.agents/skills/hammerspoon2-spoons/SKILL.md`](.agents/skills/hammerspoon2-spoons/SKILL.md). It points to the Hammerspoon 2 Spoons guide, which explains how Spoons work, and describes the conventions this repository's tooling expects on top of it.

The short version:

- Each Spoon is a `Name.spoon2` directory with a `spoon.json` and an `init.js`. `Example.spoon2` shows the expected layout; if it's been deleted, the template's copy is at https://github.com/Hammerspoon/Spoons2Template/tree/main/Example.spoon2.
- `init.js` starts with a `/** */` overview comment with an `@example`, and every export has its own `/** */` comment. The README and docs are generated from them.
- After changing a Spoon, bump its `version`, then run `npm run lint`, `npm run typecheck` and `npm run readme`.
- Check every `hs.*` API you use against `types/hammerspoon.d.ts` (`npm run types` downloads it). Hammerspoon 2's API is not Hammerspoon 1's.
