---
name: hammerspoon2-spoons
description: Write, change, review or document Hammerspoon 2 Spoons (`*.spoon2` directories with spoon.json and init.js) in this repository, and use its lint, README and docs tooling. Use for any work on a Spoon's code, settings, hotkeys or documentation, or on this repository's tools and workflows.
---

# Hammerspoon 2 Spoons

This repository holds one or more Spoons for [Hammerspoon 2](https://github.com/Hammerspoon/Hammerspoon2), a macOS automation app that runs JavaScript in JavaScriptCore, and the tooling that checks and documents them.

## Read the guide first

How Spoons work (`spoon.json`, `init.js`, `hs.spoons.load()` and `use()`, the lifecycle, settings, `bindings` and `defaultHotkeys`, and what to put in `init()`, `start()`, `stop()` and `shutdown()`) is described in the **Spoons guide**. Read it before writing or reviewing a Spoon, rather than working from memory or from Hammerspoon 1's Lua Spoons, which differ in many ways:

- Spoons guide: https://www.hammerspoon.org/2/main/js/spoons-guide.html
- Getting started (object lifecycle, `require()`, hotkeys, timers): https://www.hammerspoon.org/2/main/js/getting-started.html
- API reference: https://www.hammerspoon.org/2/main/js/

The guide is the authority on Spoons. If anything here seems to disagree with it, follow the guide, and say so.

For exact API signatures, read `types/hammerspoon.d.ts` (run `npm run types` to download it), which declares every `hs.*` module, function and type. Check every API you use against it: Hammerspoon 2's API is not Hammerspoon 1's, and names that look plausible often don't exist.

## What this repository adds

The guide covers Spoons in general. On top of that, this repository's tooling expects:

1. **Each Spoon is a `Name.spoon2` directory**, at the top level or in `Spoons/`, whose `spoon.json` `name` is `Name`.
2. **`init.js` starts with a `/** */` overview comment**, before any code: a Markdown description of the Spoon, then one `@example` showing `hs.spoons.use("Name", {...})`. Several usages go in the same `@example`, separated by a blank line and a `// or, ...` comment. The README shows the description only up to its first Markdown heading (`### ...`), so put reference material, such as the details of objects a method returns, under a heading: it's then only on the Spoon's docs page. Don't put `source` in the examples: the README and docs add this repository's.
3. **`module.exports` is set once, at the top level, to an object literal**, directly or as `const spoon = module.exports = {...}`. Every export is a property of that literal, not added later, so the tooling can see it.
4. **Every export has a `/** */` comment**:
   - a setting: what it does, and `@type {...}` (its default comes from the code);
   - a method: on the property, or on the `function` it names (`start,` documents from `function start()`), with `@param {type} name Description` for each parameter and `@returns {type} Description`;
   - each action in `bindings`: a comment on it, or a `message`.
   Exports whose names start with `_`, or whose comment has `@private`, are left out of the docs.

`Example.spoon2/init.js` follows all of these: copy it when starting a new Spoon. Most repositories delete it once they have Spoons of their own, so if it isn't here, use the template's copy at https://github.com/Hammerspoon/Spoons2Template/tree/main/Example.spoon2.

The README's list of Spoons (between the `BEGIN SPOONS` and `END SPOONS` markers) and the docs site are generated from these comments and `spoon.json`. Never edit the generated part of the README by hand: change the Spoon and run `npm run readme`.

## Commands

Run `npm install` once, then:

| Command | What it does |
| --- | --- |
| `npm run lint` | Checks every `spoon.json` (`tools/validate-spoons.js`) and lints the JavaScript with ESLint, including the Spoon rules in `tools/eslint-plugin-spoon.js` |
| `npm run typecheck` | Type-checks the Spoons against `types/hammerspoon.d.ts` with TypeScript. Advisory: it can flag code that works, so judge each error, but a misspelled `hs.*` name is always a real bug |
| `npm run readme` | Regenerates the list of Spoons in README.md |
| `npm run docs` | Builds the docs site into `_site/` |
| `npm test` | Tests the tooling itself |

Run `npm run lint`, `npm run typecheck` and `npm run readme` after changing a Spoon, and fix what they report before finishing.

## Making changes

- **New Spoon**: copy `Example.spoon2` (here, or from the template) to `Name.spoon2`, set `name`, `author`, `version` (start at `1.0.0`) and `description` (one short line) in `spoon.json`, then rewrite `init.js`. Set `minimumHSVersion` only if the Spoon needs an API added in a particular Hammerspoon 2 release.
- **Changing a Spoon**: bump `version` in its `spoon.json` for any change users should receive: `hs.spoons.update()` only reinstalls a Spoon whose version has changed. Use Semantic Versioning.
- **Settings** are read from the exported object each time they're used, never copied into variables, since users change them after the Spoon is loaded.
- **Nothing starts at the top level of `init.js`**: timers, watchers, hotkeys and UI belong in `start()` or methods users call. The `spoon/no-top-level-side-effects` lint rule checks the common cases.
- **Hotkeys are the user's choice**: export `bindings` (and optionally `defaultHotkeys`), never bind keys yourself.
- You can't run Hammerspoon 2 from here (it's a macOS GUI app). Say which behaviour you couldn't test, so the user can try it, for example by loading the Spoon with `hs.spoons.use("Name", { path: "/path/to/Name.spoon2" })`.

## The tooling

- `tools/lib/extract.js` parses `init.js` and finds its overview, settings, methods, bindings and default hotkeys. The README generator, docs generator and lint rules all use it, so a change to the conventions starts there.
- `tools/lib/discover.js` finds the Spoons, and works out the repository's `owner/repo` (from `$SPOONS_REPOSITORY`, `$GITHUB_REPOSITORY` or the `origin` remote) and docs URL (`$SPOONS_DOCS_URL`, or GitHub Pages').
- `schema/spoon.schema.json` describes `spoon.json`, and matches what Hammerspoon 2 accepts.
- `.github/workflows/`: `lint.yml` (pull requests and pushes), `readme.yml` (commits the regenerated README on pushes to `main`) and `docs.yml` (publishes `_site/` to GitHub Pages).
