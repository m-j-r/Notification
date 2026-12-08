// ESLint configuration for the Spoons in this repository.
//
// All JavaScript gets ESLint's recommended rules, with the globals Hammerspoon 2 provides. Each
// Spoon's init.js also gets the rules in tools/eslint-plugin-spoon.js, which check that it's
// structured the way Hammerspoon 2 and the README and docs generators expect.

"use strict"

const fs = require("node:fs")
const path = require("node:path")
const js = require("@eslint/js")
const globals = require("globals")
const spoon = require("./tools/eslint-plugin-spoon")

// Hammerspoon 2's globals: `hs`, its types (HSColor, HSImage, ...), and the CommonJS names its
// require() gives each file. They're read from types/hammerspoon.d.ts when it's been
// downloaded (`npm run types`), so new ones are picked up, or else taken from this list.
function hammerspoonGlobals() {
    const names = new Set([
        "hs", "console", "fetch", "Headers", "Request", "Response", "AbortController", "AbortSignal", "EventEmitter",
        "require", "module", "exports", "__filename", "__dirname",
    ])
    const dts = path.join(__dirname, "types", "hammerspoon.d.ts")
    if (fs.existsSync(dts)) {
        const text = fs.readFileSync(dts, "utf8")
        for (const match of text.matchAll(/^declare (?:abstract )?(?:const|let|var|function|class|namespace|enum) ([A-Za-z_$][\w$]*)/gm)) {
            names.add(match[1])
        }
    } else {
        for (const name of [
            "HSColor", "HSFont", "HSImage", "HSPoint", "HSRect", "HSSize", "HSString", "HSVideo",
        ]) {
            names.add(name)
        }
    }
    return Object.fromEntries([...names].map((name) => [name, "readonly"]))
}

module.exports = [
    {
        ignores: ["node_modules/", "_site/", "types/", "tools/tests/fixtures/"],
    },

    // The Spoons
    {
        files: ["**/*.js"],
        ignores: ["tools/**", "eslint.config.js"],
        ...js.configs.recommended,
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "commonjs",
            globals: {
                ...globals.es2025,
                ...hammerspoonGlobals(),
            },
        },
        rules: {
            ...js.configs.recommended.rules,
            "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
        },
    },
    {
        files: ["*.spoon2/init.js", "Spoons/*.spoon2/init.js"],
        plugins: { spoon },
        rules: spoon.configs.recommended.rules,
    },

    // This repository's own tooling, which runs in Node.js
    {
        files: ["tools/**/*.js", "eslint.config.js"],
        ...js.configs.recommended,
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "commonjs",
            globals: globals.node,
        },
    },
]
