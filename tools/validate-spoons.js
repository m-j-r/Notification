#!/usr/bin/env node
// Checks every Spoon's structure and spoon.json: the things that would stop Hammerspoon 2
// installing or loading it, plus a few that would make it awkward to use. The JavaScript itself
// is checked by ESLint (`npm run lint:js`), with the rules in tools/eslint-plugin-spoon.js.
//
// Usage: node tools/validate-spoons.js
// Exits with status 1 if any Spoon has an error. Warnings don't fail it.

"use strict"

const fs = require("node:fs")
const path = require("node:path")
const Ajv = require("ajv/dist/2020").default
const semver = require("semver")
const { ROOT, findSpoons, readSpoon } = require("./lib/discover")

const schema = JSON.parse(fs.readFileSync(path.join(ROOT, "schema", "spoon.schema.json"), "utf8"))
const validateSchema = new Ajv({ allErrors: true, strict: false }).compile(schema)
const KNOWN_FIELDS = new Set(Object.keys(schema.properties))

/**
 * Checks one Spoon.
 * @param {ReturnType<typeof readSpoon>} spoon
 * @returns {{level: "error"|"warning", file: string, message: string}[]}
 */
function checkSpoon(spoon) {
    const problems = []
    const jsonFile = path.join(spoon.relDir, "spoon.json")
    const error = (message, file = jsonFile) => problems.push({ level: "error", file, message })
    const warning = (message, file = jsonFile) => problems.push({ level: "warning", file, message })

    for (const missing of spoon.missing) {
        error(`${spoon.dirName} has no ${missing}`, spoon.relDir)
    }
    if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(spoon.name)) {
        error(`"${spoon.name}" isn't a valid Spoon name: use letters, digits, '_', '.' and '-', not starting with '.' or '-'`, spoon.relDir)
    } else if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(spoon.name)) {
        warning(`"${spoon.name}" isn't a JavaScript identifier, so users will have to write hs.spoons["${spoon.name}"] rather than hs.spoons.${spoon.name}`, spoon.relDir)
    }
    if (spoon.jsonError) {
        error(`spoon.json isn't valid JSON: ${spoon.jsonError}`)
    }
    const json = spoon.json
    if (json === null) return problems

    if (typeof json !== "object" || Array.isArray(json)) {
        error("spoon.json must contain a JSON object")
        return problems
    }

    if (!validateSchema(json)) {
        for (const e of validateSchema.errors) {
            const field = e.instancePath.replace(/^\//, "")
            if (e.keyword === "required") {
                error(`spoon.json is missing "${e.params.missingProperty}"`)
            } else if (e.keyword === "pattern" && field === "minimumHSVersion") {
                error(`minimumHSVersion "${json.minimumHSVersion}" isn't a version like 1.2.3 or 1.2.3-beta.4`)
            } else if (e.keyword === "pattern" && field === "name") {
                error(`name "${json.name}" isn't a valid Spoon name: use letters, digits, '_', '.' and '-', not starting with '.' or '-'`)
            } else if (e.keyword === "pattern") {
                error(`"${field}" must not be empty`)
            } else {
                error(`"${field}" ${e.message}`)
            }
        }
    }

    if (typeof json.name === "string" && json.name !== spoon.name) {
        error(`name is "${json.name}", but the directory is ${spoon.dirName}. They must match: hs.spoons.load("${spoon.name}") finds the Spoon by its directory, and warns when spoon.json says otherwise`)
    }
    if (typeof json.version === "string" && json.version.trim() && !semver.valid(json.version)) {
        warning(`version "${json.version}" isn't a Semantic Versioning version (like 1.2.3). It doesn't have to be, but users expect it to be`)
    }
    if (typeof json.description === "string") {
        if (json.description.includes("\n")) {
            warning("description should be one line: it's the Spoon's summary in the README's table")
        } else if (json.description.length > 120) {
            warning(`description is ${json.description.length} characters long. Keep it to a short summary (under 120 characters): it's shown in the README's table, and init.js's overview comment is the place for the details`)
        }
    }
    for (const field of Object.keys(json)) {
        if (!KNOWN_FIELDS.has(field)) {
            warning(`"${field}" isn't a spoon.json field that Hammerspoon 2 knows, so it's ignored`)
        }
    }

    return problems
}

/**
 * Checks every Spoon in the repository, and the repository as a whole.
 */
function checkRepository(root = ROOT) {
    const spoons = findSpoons(root).map(readSpoon)
    const problems = []

    if (spoons.length === 0) {
        problems.push({ level: "warning", file: ".", message: "There are no Spoons yet: put each one in a *.spoon2 directory, at the top level or in Spoons/" })
    }

    const byName = new Map()
    for (const spoon of spoons) {
        const key = spoon.name.toLowerCase()
        if (byName.has(key)) {
            problems.push({
                level: "error",
                file: spoon.relDir,
                message: `${spoon.relDir} has the same name as ${byName.get(key).relDir}. Hammerspoon 2 would only install one of them`,
            })
        } else {
            byName.set(key, spoon)
        }
        problems.push(...checkSpoon(spoon))
    }
    return { spoons, problems }
}

function report({ spoons, problems }) {
    const inActions = Boolean(process.env.GITHUB_ACTIONS)
    for (const p of problems) {
        if (inActions) {
            // Shows the problem on the file in the pull request
            console.log(`::${p.level} file=${p.file}::${p.message.replace(/%/g, "%25").replace(/\r?\n/g, "%0A")}`)
        } else {
            console.log(`${p.level === "error" ? "✖" : "⚠"} ${p.file}: ${p.message}`)
        }
    }
    const errors = problems.filter((p) => p.level === "error").length
    const warnings = problems.length - errors
    console.log(`Checked ${spoons.length} Spoon${spoons.length === 1 ? "" : "s"}: ${errors} error${errors === 1 ? "" : "s"}, ${warnings} warning${warnings === 1 ? "" : "s"}`)
    return errors
}

if (require.main === module) {
    process.exitCode = report(checkRepository()) > 0 ? 1 : 0
}

module.exports = { checkSpoon, checkRepository }
