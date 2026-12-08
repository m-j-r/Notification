// Finds the Spoons in this repository, the same way Hammerspoon 2 does when it installs from a
// repository: `*.spoon2` directories at the top level, or in a `Spoons` directory.

"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { execFileSync } = require("node:child_process")

const ROOT = path.resolve(__dirname, "..", "..")

/**
 * Every `*.spoon2` directory in the repository, sorted by name (case-insensitively).
 * @param {string} [root] The repository's root directory
 * @returns {{dirName: string, name: string, dir: string, relDir: string}[]}
 */
function findSpoons(root = ROOT) {
    const spoons = []
    for (const parent of [root, path.join(root, "Spoons")]) {
        let entries
        try {
            entries = fs.readdirSync(parent, { withFileTypes: true })
        } catch {
            continue
        }
        for (const entry of entries) {
            if (!entry.isDirectory() || !entry.name.endsWith(".spoon2")) continue
            const dir = path.join(parent, entry.name)
            spoons.push({
                dirName: entry.name,
                name: entry.name.slice(0, -".spoon2".length),
                dir,
                relDir: path.relative(root, dir),
            })
        }
    }
    return spoons.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }))
}

/**
 * Reads a Spoon's spoon.json and init.js. Either may be missing or malformed; `json` is then
 * null, and `jsonError` or `missing` says why.
 * @param {{dir: string}} spoon A Spoon from findSpoons()
 */
function readSpoon(spoon) {
    const result = { ...spoon, json: null, jsonError: null, source: null, missing: [] }
    const jsonPath = path.join(spoon.dir, "spoon.json")
    const initPath = path.join(spoon.dir, "init.js")
    if (fs.existsSync(jsonPath)) {
        try {
            result.json = JSON.parse(fs.readFileSync(jsonPath, "utf8"))
        } catch (e) {
            result.jsonError = e.message
        }
    } else {
        result.missing.push("spoon.json")
    }
    if (fs.existsSync(initPath)) {
        result.source = fs.readFileSync(initPath, "utf8")
    } else {
        result.missing.push("init.js")
    }
    return result
}

/**
 * The repository's GitHub "owner/repo", for the `source` in usage examples. Taken from
 * $SPOONS_REPOSITORY, then $GITHUB_REPOSITORY (set in GitHub Actions), then the `origin` remote.
 * @returns {string|null}
 */
function repositorySlug(root = ROOT) {
    const fromEnv = process.env.SPOONS_REPOSITORY || process.env.GITHUB_REPOSITORY
    if (fromEnv) return fromEnv
    try {
        const url = execFileSync("git", ["remote", "get-url", "origin"], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim()
        const match = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/)
        if (match) return match[1]
    } catch {
        // No git, or no origin remote
    }
    return null
}

/**
 * Where the generated docs are published: $SPOONS_DOCS_URL, or GitHub Pages' default address
 * for the repository.
 * @returns {string|null} A URL ending in "/", or null if it can't be worked out
 */
function docsURL(slug = repositorySlug()) {
    let url = process.env.SPOONS_DOCS_URL
    if (!url && slug) {
        const [owner, repo] = slug.split("/")
        url = repo.toLowerCase() === `${owner.toLowerCase()}.github.io`
            ? `https://${repo.toLowerCase()}/`
            : `https://${owner.toLowerCase()}.github.io/${repo}/`
    }
    if (!url) return null
    // GitHub Pages reports a custom domain's address as http:// even when it's served over HTTPS
    url = url.replace(/^http:\/\//, "https://")
    return url.endsWith("/") ? url : `${url}/`
}

module.exports = { ROOT, findSpoons, readSpoon, repositorySlug, docsURL }
