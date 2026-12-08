#!/usr/bin/env node
// Downloads Hammerspoon 2's TypeScript declarations, hammerspoon.d.ts, into types/. ESLint
// reads Hammerspoon 2's globals from it, and `npm run typecheck` checks the Spoons against it.
//
// Usage: node tools/fetch-types.js [--if-missing] [--version <version>]
//
// --version picks the docs version to download from: "main" (the default) or a release, such
// as 1.0.0-beta.5. $HS2_TYPES_VERSION sets it too. If you have Hammerspoon 2 installed, you can
// instead symlink the copy in the app, which always matches the version you're running:
//   ln -sf "/Applications/Hammerspoon 2.app/Contents/Resources/hammerspoon.d.ts" types/

"use strict"

const fs = require("node:fs")
const path = require("node:path")

const destination = path.join(__dirname, "..", "types", "hammerspoon.d.ts")
const args = process.argv.slice(2)
const versionIndex = args.indexOf("--version")
const version = versionIndex >= 0 ? args[versionIndex + 1] : (process.env.HS2_TYPES_VERSION || "main")

async function main() {
    if (args.includes("--if-missing") && fs.existsSync(destination)) return
    const url = `https://www.hammerspoon.org/2/${encodeURIComponent(version)}/hammerspoon.d.ts`
    const response = await fetch(url)
    if (!response.ok) {
        throw new Error(`Couldn't download ${url}: ${response.status} ${response.statusText}`)
    }
    fs.writeFileSync(destination, await response.text())
    console.log(`Downloaded hammerspoon.d.ts (${version}) to ${path.relative(process.cwd(), destination)}`)
}

main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
})
