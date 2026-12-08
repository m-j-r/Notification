// ESLint rules that check a Spoon's init.js is structured the way Hammerspoon 2 and this
// repository's README and docs generators expect. eslint.config.js applies them to each
// `*.spoon2/init.js`. The conventions they check are in the Spoons guide:
// https://www.hammerspoon.org/2/main/js/spoons-guide.html

"use strict"

const path = require("node:path")
const { analyse, RESERVED, LIFECYCLE, BINDING_CALLBACKS } = require("./lib/extract")

const DOCS = "https://www.hammerspoon.org/2/main/js/spoons-guide.html"

// Analyse each file once, however many rules ask.
const cache = new WeakMap()
function analysis(context) {
    const sourceCode = context.sourceCode
    if (!cache.has(sourceCode.ast)) {
        cache.set(sourceCode.ast, analyse(sourceCode.ast, sourceCode.text))
    }
    return cache.get(sourceCode.ast)
}

// The Spoon's name, from the `Name.spoon2` directory its init.js is in.
function spoonName(context) {
    const dir = path.basename(path.dirname(context.filename))
    return dir.endsWith(".spoon2") ? dir.slice(0, -".spoon2".length) : null
}

function rule(description, anchor, create, type = "problem") {
    return {
        meta: { type, docs: { description, url: `${DOCS}#${anchor}` }, schema: [] },
        create,
    }
}

const rules = {
    "valid-exports": rule(
        "init.js sets module.exports, once, at the top level, to an object literal",
        "anatomy-of-a-spoon",
        (context) => ({
            "Program:exit"() {
                const result = analysis(context)
                for (const problem of result.problems) {
                    context.report({ node: problem.node, message: problem.message })
                }
            },
            // `module.exports.foo = ...`, `exports.foo = ...` and `spoon.foo = ...` (where
            // `spoon` is the exported object) add exports the docs can't see. Assigning to an
            // export that's already in the object literal is fine: that's just changing it.
            AssignmentExpression(node) {
                const left = node.left
                if (left.type !== "MemberExpression") return
                const target = left.object
                const result = analysis(context)
                const isExportsObject = (target.type === "Identifier" && target.name === "exports") ||
                    (target.type === "Identifier" && result.exportsAliases.includes(target.name)) ||
                    (target.type === "MemberExpression" && !target.computed && target.object.type === "Identifier" &&
                        target.object.name === "module" && target.property.type === "Identifier" && target.property.name === "exports")
                if (!isExportsObject) return
                const name = left.computed ? null : left.property.name
                if (name !== null && result.members.some((m) => m.name === name)) return
                context.report({
                    node,
                    message: `Add ${name === null ? "this property" : `\`${name}\``} to the object literal that \`module.exports\` is set to, rather than adding it afterwards, so it's documented`,
                })
            },
        }),
    ),

    "no-reserved-exports": rule(
        "Spoons don't export name, author, description or version, which hs.spoons.load() sets from spoon.json",
        "conventions-worth-following",
        (context) => ({
            "Program:exit"() {
                for (const member of analysis(context).members) {
                    if (RESERVED.includes(member.name)) {
                        context.report({
                            node: member.node,
                            message: `Don't export \`${member.name}\`: hs.spoons.load() sets it from spoon.json, replacing this`,
                        })
                    }
                }
            },
        }),
    ),

    "valid-hotkeys": rule(
        "bindings, defaultHotkeys and bindHotkeys() are used the way hs.spoons.load() expects",
        "hotkeys",
        (context) => ({
            "Program:exit"() {
                const result = analysis(context)
                const names = new Set(result.members.map((m) => m.name))

                if (result.bindings !== null) {
                    for (const own of ["bindHotkeys", "unbindHotkeys"]) {
                        if (names.has(own)) {
                            const member = result.members.find((m) => m.name === own)
                            context.report({
                                node: member.node,
                                message: `Export either \`bindings\` or your own \`${own}()\`, not both: hs.spoons.load() replaces \`${own}()\` with one generated from \`bindings\``,
                            })
                        }
                    }
                    for (const binding of result.bindings) {
                        if (binding.shape === "object") {
                            if (binding.callbacks.length === 0) {
                                context.report({
                                    node: binding.node,
                                    message: `The \`${binding.name}\` action needs at least one of ${BINDING_CALLBACKS.map((c) => `\`${c}\``).join(", ")}`,
                                })
                            }
                            for (const unknown of binding.unknownKeys) {
                                context.report({
                                    node: unknown.node,
                                    message: `\`${unknown.key}\` isn't part of an action: use ${BINDING_CALLBACKS.map((c) => `\`${c}\``).join(", ")} and \`message\``,
                                })
                            }
                        } else if (binding.shape === "unknown") {
                            context.report({
                                node: binding.node,
                                message: `The \`${binding.name}\` action should be a function, or an object with \`pressed\`, \`released\` and/or \`repeat\` functions`,
                            })
                        }
                    }
                }

                if (result.defaultHotkeys !== null) {
                    if (result.bindings === null && !names.has("bindHotkeys")) {
                        const member = result.members.find((m) => m.kind === "defaultHotkeys")
                        context.report({
                            node: member.node,
                            message: "`defaultHotkeys` is only used with `bindings` or your own `bindHotkeys()`, and this Spoon has neither",
                        })
                    }
                    const actions = result.bindings ? new Set(result.bindings.map((b) => b.name)) : null
                    for (const entry of result.defaultHotkeys) {
                        if (actions && !actions.has(entry.name)) {
                            context.report({
                                node: entry.node,
                                message: `\`defaultHotkeys\` has a hotkey for \`${entry.name}\`, but there's no such action in \`bindings\``,
                            })
                        }
                        if (actions && !entry.hotkey) {
                            context.report({
                                node: entry.node,
                                message: `The default hotkey for \`${entry.name}\` should be \`[mods, key]\` or \`{ mods, key }\`, e.g. \`[["cmd", "alt"], "g"]\``,
                            })
                        }
                    }
                }
            },
        }),
    ),

    "lifecycle": rule(
        "init(), start(), stop() and shutdown() are functions, and a Spoon with start() has stop()",
        "lifecycle",
        (context) => ({
            "Program:exit"() {
                const members = new Map(analysis(context).members.map((m) => [m.name, m]))
                for (const name of LIFECYCLE) {
                    const member = members.get(name)
                    if (member && member.kind !== "method") {
                        context.report({ node: member.node, message: `\`${name}\` should be a function: hs.spoons.load(), hs.spoons.use() or Hammerspoon 2 call it` })
                    }
                }
                // stop() without start() is fine: it can cancel something a method started
                if (members.get("start")?.kind === "method" && !members.has("stop")) {
                    context.report({
                        node: members.get("start").node,
                        message: "This Spoon has `start()` but no `stop()`. Users expect to be able to stop what they've started",
                    })
                }
                const shutdown = members.get("shutdown")
                if (shutdown?.fn && shutdown.fn.params.length > 1) {
                    context.report({ node: shutdown.node, message: "`shutdown()` is only ever called with one argument, the reason (`\"reload\"` or `\"quit\"`)" })
                }
            },
        }),
    ),

    "no-top-level-side-effects": rule(
        "init.js doesn't start timers, watchers, hotkeys or UI at the top level",
        "lifecycle",
        (context) => {
            const STARTING_METHODS = new Set([
                "start", "show", "on", "addWatcher", "addVolumeWatcher", "bind", "bindSpec", "bindHotkey",
                "createModal", "doAfter", "doEvery", "doAt", "doUntil", "doWhile", "waitUntil", "waitWhile",
                "preventSleep",
            ])
            const STARTING_MODULES = new Set(["hotkey", "menubar", "eventtap"])

            // ["hs", "timer", "doEvery"] for hs.timer.doEvery(...), following calls in a chain
            function calleePath(callee) {
                const parts = []
                let node = callee
                while (node) {
                    if (node.type === "MemberExpression") {
                        parts.unshift(node.computed ? "[]" : node.property.name)
                        node = node.object
                    } else if (node.type === "CallExpression") {
                        node = node.callee
                    } else if (node.type === "Identifier") {
                        parts.unshift(node.name)
                        break
                    } else {
                        parts.unshift("?")
                        break
                    }
                }
                return parts
            }

            return {
                CallExpression(node) {
                    const inFunction = context.sourceCode.getAncestors(node).some((a) =>
                        ["FunctionDeclaration", "FunctionExpression", "ArrowFunctionExpression", "StaticBlock"].includes(a.type))
                    if (inFunction) return
                    const parts = calleePath(node.callee)
                    const method = parts.at(-1)
                    const fromHS = parts[0] === "hs"
                    const starts = (fromHS && (STARTING_METHODS.has(method) || STARTING_MODULES.has(parts[1]))) ||
                        (method === "start" && parts.length > 1)
                    if (!starts) return
                    context.report({
                        node,
                        message: `Don't call \`${parts.join(".")}()\` at the top level of init.js: it runs when the Spoon is loaded, whether or not it's wanted. Do it in \`start()\` (or a method users call), and undo it in \`stop()\``,
                    })
                },
            }
        },
        "suggestion",
    ),

    "overview": rule(
        "init.js starts with a /** */ comment describing the Spoon, with an @example that uses it",
        "a-complete-example",
        (context) => ({
            "Program:exit"(program) {
                const result = analysis(context)
                const name = spoonName(context) ?? "Name"
                const example = `hs.spoons.use("${name}", { ... })`
                if (!result.header) {
                    context.report({
                        node: program,
                        loc: { line: 1, column: 0 },
                        message: `Start init.js with a /** */ comment that describes the Spoon, with an @example such as \`${example}\`. It's the Spoon's section in the README, and its page in the docs`,
                    })
                    return
                }
                const loc = result.header.comment.loc
                if (!result.header.description) {
                    context.report({ loc, message: "The overview comment should start with a description of what the Spoon does" })
                }
                if (result.header.examples.length === 0) {
                    context.report({ loc, message: `The overview comment should have an @example showing how to use the Spoon, e.g. \`${example}\`` })
                } else if (spoonName(context) && !result.header.examples.some((code) => code.includes(`hs.spoons.use("${name}"`))) {
                    context.report({ loc, message: `The overview's @example should show \`hs.spoons.use("${name}", ...)\`, which is what users copy into their config` })
                }
            },
        }),
        "suggestion",
    ),

    "documented-exports": rule(
        "Each of the Spoon's settings, methods and hotkey actions has a /** */ comment",
        "configuration",
        (context) => ({
            "Program:exit"() {
                const result = analysis(context)
                for (const member of result.members) {
                    if (member.private || member.reserved || member.kind === "bindings" || member.kind === "defaultHotkeys") continue
                    if (!member.description) {
                        const what = member.kind === "method" ? "method" : "setting"
                        context.report({
                            node: member.node,
                            message: `Document the \`${member.name}\` ${what} with a /** */ comment${member.kind === "method" ? " (on the property, or on the function)" : ", saying what it does, and its @type if its default doesn't make that clear"}`,
                        })
                        continue
                    }
                    for (const param of member.params) {
                        if (!param.documented && !member.lifecycle) {
                            context.report({ node: member.node, message: `Document \`${member.name}()\`'s \`${param.name}\` parameter with @param` })
                        }
                    }
                }
                for (const binding of result.bindings ?? []) {
                    if (!binding.description) {
                        context.report({
                            node: binding.node,
                            message: `Describe the \`${binding.name}\` action with a /** */ comment, or give it a \`message\``,
                        })
                    }
                }
            },
        }),
        "suggestion",
    ),
}

module.exports = {
    meta: { name: "eslint-plugin-spoon" },
    rules,
    configs: {
        recommended: {
            rules: {
                "spoon/valid-exports": "error",
                "spoon/no-reserved-exports": "error",
                "spoon/valid-hotkeys": "error",
                "spoon/lifecycle": "error",
                "spoon/no-top-level-side-effects": "error",
                "spoon/overview": "error",
                "spoon/documented-exports": "warn",
            },
        },
    },
}
