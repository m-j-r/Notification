// Works out what a Spoon's init.js exports, and the documentation for each export, from its
// source code. The README generator, the docs generator and the lint rules all use this, so
// they always agree about what a Spoon looks like.
//
// The conventions it understands (see AGENTS.md):
//
// - A `/** ... */` comment at the top of init.js, before any code, describes the Spoon. Its
//   text is the Spoon's overview (Markdown), and its `@example` blocks show how to use it.
// - `module.exports` is set, once, at the top level, to an object literal, either directly or
//   through a variable (`const spoon = module.exports = {...}`).
// - Each property of that object can have a `/** ... */` comment. A property that's a function,
//   or the name of a function declared in init.js (`start,` or `start: start`), is a method, and
//   can be documented on the function instead. Every other property is a setting.
// - `bindings` and `defaultHotkeys` are hotkey actions and their suggested hotkeys.
// - Exports whose names start with `_`, or whose comment has `@private`, aren't documented.

"use strict"

const espree = require("espree")

const LIFECYCLE = ["init", "start", "stop", "shutdown"]
const RESERVED = ["name", "author", "description", "version"]
const BINDING_CALLBACKS = ["pressed", "released", "repeat"]

/**
 * Parses init.js source text into an ESTree AST, with comments.
 * @param {string} text
 */
function parse(text) {
    return espree.parse(text, {
        ecmaVersion: "latest",
        sourceType: "script",
        ecmaFeatures: { globalReturn: true },
        comment: true,
        range: true,
        loc: true,
    })
}

// ---- JSDoc ------------------------------------------------------------------------------------

/**
 * Parses the text of a `/** ... *\/` comment (its `value`, without the delimiters).
 * @param {string} value
 * @returns {{description: string, tags: object[]}}
 */
function parseJSDoc(value) {
    // A one-line comment can have tags part-way along: /** Says hi. @param who Who to greet */
    const text = value.includes("\n") ? value : value.replace(/\s+@(?=\w)/g, "\n@")
    const lines = text.split("\n").map((line, i) =>
        i === 0 ? line.replace(/^\*\s?/, "") : line.replace(/^\s*\*(?: |$)/, ""))

    const descriptionLines = []
    const tags = []
    let current = null
    for (const line of lines) {
        const match = line.match(/^\s*@(\w+)\s?(.*)$/)
        if (match && !(current && current.tag === "example" && /^\s/.test(line))) {
            current = { tag: match[1], lines: [match[2]] }
            tags.push(current)
        } else if (current) {
            current.lines.push(line)
        } else {
            descriptionLines.push(line)
        }
    }

    return {
        description: trimBlankLines(descriptionLines).join("\n").trim(),
        tags: tags.map(parseTag),
    }
}

function parseTag({ tag, lines }) {
    if (tag === "example") {
        return { tag, code: dedent(trimBlankLines(lines)).join("\n") }
    }
    let text = trimBlankLines(lines).join("\n").trim()
    const result = { tag, type: null, name: null, optional: false, defaultValue: null, description: "" }

    if (text.startsWith("{")) {
        let depth = 0
        let end = -1
        for (let i = 0; i < text.length; i++) {
            if (text[i] === "{") depth++
            else if (text[i] === "}" && --depth === 0) { end = i; break }
        }
        if (end > 0) {
            result.type = text.slice(1, end).trim()
            text = text.slice(end + 1).trim()
        }
    }

    if (["param", "arg", "argument", "property", "prop"].includes(tag)) {
        const optional = text.match(/^\[([^\]=]+)(?:=([^\]]*))?\]\s*/)
        if (optional) {
            result.name = optional[1].trim()
            result.optional = true
            result.defaultValue = optional[2] !== undefined ? optional[2].trim() : null
            text = text.slice(optional[0].length)
        } else {
            const name = text.match(/^([\w$.]+)\s*/)
            if (name) {
                result.name = name[1]
                text = text.slice(name[0].length)
            }
        }
    }

    result.description = text.replace(/^-\s+/, "").trim()
    return result
}

function trimBlankLines(lines) {
    let start = 0
    let end = lines.length
    while (start < end && lines[start].trim() === "") start++
    while (end > start && lines[end - 1].trim() === "") end--
    return lines.slice(start, end)
}

function dedent(lines) {
    const indents = lines.filter((l) => l.trim() !== "").map((l) => l.match(/^\s*/)[0].length)
    const indent = indents.length ? Math.min(...indents) : 0
    return lines.map((l) => l.slice(indent).replace(/\s+$/, ""))
}

function isJSDoc(comment) {
    return comment.type === "Block" && comment.value.startsWith("*") && !comment.value.startsWith("**")
}

/**
 * The JSDoc comment directly before `node`, with nothing but whitespace between them.
 */
function jsDocBefore(node, comments, text) {
    let found = null
    for (const comment of comments) {
        if (comment.range[1] > node.range[0]) break
        if (isJSDoc(comment) && text.slice(comment.range[1], node.range[0]).trim() === "") {
            found = comment
        }
    }
    return found
}

// ---- Exports ----------------------------------------------------------------------------------

function isModuleExports(node) {
    return node && node.type === "MemberExpression" && !node.computed &&
        node.object.type === "Identifier" && node.object.name === "module" &&
        node.property.type === "Identifier" && node.property.name === "exports"
}

/**
 * Finds `module.exports = <value>` in an expression, following chained assignments and
 * returning the names of any variables assigned the same value along the way.
 */
function findExportsAssignment(expression, aliases = []) {
    if (!expression || expression.type !== "AssignmentExpression" || expression.operator !== "=") {
        return null
    }
    if (isModuleExports(expression.left)) {
        return { assignment: expression, value: expression.right, aliases }
    }
    if (expression.left.type === "Identifier") {
        return findExportsAssignment(expression.right, [...aliases, expression.left.name])
    }
    return null
}

function functionLike(node) {
    return node && ["FunctionExpression", "ArrowFunctionExpression", "FunctionDeclaration"].includes(node.type)
}

function propertyName(property) {
    if (property.computed) {
        return property.key.type === "Literal" ? String(property.key.value) : null
    }
    if (property.key.type === "Identifier") return property.key.name
    if (property.key.type === "Literal") return String(property.key.value)
    return null
}

function inferType(node) {
    if (!node) return null
    switch (node.type) {
        case "Literal":
            if (node.regex) return "RegExp"
            if (node.value === null) return null
            return typeof node.value
        case "TemplateLiteral": return "string"
        case "ArrayExpression": return "Array"
        case "ObjectExpression": return "object"
        case "UnaryExpression":
            if (node.operator === "-" || node.operator === "+") return inferType(node.argument)
            if (node.operator === "!") return "boolean"
            return null
        case "NewExpression":
            return node.callee.type === "Identifier" ? node.callee.name : null
        default:
            return null
    }
}

function paramsOf(fn, text, doc) {
    const docParams = doc ? doc.tags.filter((t) => ["param", "arg", "argument"].includes(t.tag) && t.name && !t.name.includes(".")) : []
    const fromSource = fn.params.map((param, index) => {
        let name
        let optional = false
        let defaultValue = null
        let rest = false
        let p = param
        if (p.type === "AssignmentPattern") {
            optional = true
            defaultValue = text.slice(p.right.range[0], p.right.range[1])
            p = p.left
        }
        if (p.type === "RestElement") {
            rest = true
            p = p.argument
        }
        if (p.type === "Identifier") name = p.name
        else name = docParams[index]?.name ?? (p.type === "ObjectPattern" ? "options" : `arg${index + 1}`)
        return { name, optional, defaultValue, rest }
    })
    // Documented parameters win, since they can say more than the source can; the source fills
    // in anything left undocumented.
    const names = new Set()
    const params = []
    for (const [index, sourceParam] of fromSource.entries()) {
        const documented = docParams.find((d) => d.name === sourceParam.name) ?? docParams[index]
        params.push({
            name: documented?.name ?? sourceParam.name,
            type: documented?.type ?? null,
            description: documented?.description ?? "",
            optional: sourceParam.optional || Boolean(documented?.optional),
            defaultValue: sourceParam.defaultValue ?? documented?.defaultValue ?? null,
            rest: sourceParam.rest,
            documented: Boolean(documented),
        })
        names.add(params.at(-1).name)
    }
    // Documented parameters the source doesn't name, including an options object's properties
    // (`@param {string} [options.name]`), which follow the parameter they belong to
    const allDocParams = doc ? doc.tags.filter((t) => ["param", "arg", "argument"].includes(t.tag) && t.name) : []
    for (const documented of allDocParams) {
        if (names.has(documented.name)) continue
        if (documented.name.includes(".")) {
            const parent = documented.name.split(".")[0]
            const index = params.findLastIndex((p) => p.name === parent || p.name.startsWith(`${parent}.`))
            if (index >= 0) {
                params.splice(index + 1, 0, {
                    name: documented.name, type: documented.type, description: documented.description,
                    optional: documented.optional, defaultValue: documented.defaultValue, rest: false, documented: true, property: true,
                })
                names.add(documented.name)
                continue
            }
        }
        params.push({
            name: documented.name, type: documented.type, description: documented.description,
            optional: documented.optional, defaultValue: documented.defaultValue, rest: false, documented: true,
        })
    }
    return params
}

function returnsOf(doc) {
    const tag = doc?.tags.find((t) => t.tag === "returns" || t.tag === "return")
    return tag ? { type: tag.type, description: tag.description } : null
}

const MODIFIER_SYMBOLS = {
    ctrl: "⌃", control: "⌃", alt: "⌥", opt: "⌥", option: "⌥", shift: "⇧", cmd: "⌘", command: "⌘", fn: "fn ",
}
const MODIFIER_ORDER = ["fn ", "⌃", "⌥", "⇧", "⌘"]

/**
 * Formats a hotkey the way macOS menus do, e.g. ⌃⌥⌘R.
 */
function formatHotkey(mods, key) {
    const symbols = [...new Set(mods.map((m) => MODIFIER_SYMBOLS[m.toLowerCase()] ?? `${m}+`))]
    symbols.sort((a, b) => MODIFIER_ORDER.indexOf(a) - MODIFIER_ORDER.indexOf(b))
    const keyName = key.length === 1 ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1)
    return symbols.join("") + keyName
}

function stringLiteral(node) {
    if (node?.type === "Literal" && typeof node.value === "string") return node.value
    if (node?.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked
    return null
}

function parseHotkey(node) {
    let modsNode
    let keyNode
    if (node.type === "ArrayExpression") {
        [modsNode, keyNode] = node.elements
    } else if (node.type === "ObjectExpression") {
        for (const p of node.properties) {
            if (p.type !== "Property") continue
            if (propertyName(p) === "mods") modsNode = p.value
            if (propertyName(p) === "key") keyNode = p.value
        }
    } else {
        return null
    }
    if (modsNode?.type !== "ArrayExpression") return null
    const mods = modsNode.elements.map(stringLiteral)
    const key = stringLiteral(keyNode)
    if (mods.includes(null) || !key) return null
    return { mods, key, display: formatHotkey(mods, key) }
}

/**
 * Analyses a parsed init.js.
 * @param {object} ast An ESTree Program, with `comments` and `range`s
 * @param {string} text The source text it was parsed from
 */
function analyse(ast, text) {
    const comments = [...(ast.comments ?? [])].sort((a, b) => a.range[0] - b.range[0])
    const result = {
        header: null,           // the overview comment: {description, examples, comment}
        exports: null,          // the object literal module.exports is set to
        exportsAssignment: null,
        exportsAliases: [],
        problems: [],           // [{node, message}] - things that stop the Spoon being analysed
        members: [],
        bindings: null,         // null if there's no `bindings`, else a list
        defaultHotkeys: null,   // null if there's no `defaultHotkeys`, else a list
    }

    // The overview: the first JSDoc comment, if it comes before any code.
    const firstCode = ast.body.find((s) => !s.directive)
    const headerComment = comments.find(isJSDoc)
    if (headerComment && (!firstCode || headerComment.range[1] <= firstCode.range[0])) {
        const doc = parseJSDoc(headerComment.value)
        result.header = {
            comment: headerComment,
            description: doc.description,
            examples: doc.tags.filter((t) => t.tag === "example").map((t) => t.code).filter(Boolean),
            tags: doc.tags,
        }
    }

    // Top-level declarations, for resolving `start,` to `function start() {...}`
    const declarations = new Map()
    for (const statement of ast.body) {
        if (statement.type === "FunctionDeclaration" && statement.id) {
            declarations.set(statement.id.name, { node: statement, docNode: statement })
        } else if (statement.type === "VariableDeclaration") {
            for (const declarator of statement.declarations) {
                if (declarator.id.type === "Identifier") {
                    declarations.set(declarator.id.name, {
                        node: declarator.init,
                        docNode: statement.declarations.length === 1 ? statement : declarator,
                    })
                }
            }
        }
    }

    // module.exports = ...
    const assignments = []
    for (const statement of ast.body) {
        if (statement.type === "ExpressionStatement") {
            const found = findExportsAssignment(statement.expression)
            if (found) assignments.push(found)
        } else if (statement.type === "VariableDeclaration") {
            for (const declarator of statement.declarations) {
                if (declarator.id.type !== "Identifier") continue
                const found = findExportsAssignment(declarator.init, [declarator.id.name])
                if (found) assignments.push(found)
            }
        }
    }

    if (assignments.length === 0) {
        result.problems.push({ node: firstCode ?? ast, message: "init.js must set `module.exports` to an object, at the top level of the file" })
        return result
    }
    if (assignments.length > 1) {
        result.problems.push({ node: assignments[1].assignment, message: "`module.exports` is set more than once" })
    }

    const { assignment, aliases } = assignments[0]
    let value = assignments[0].value
    result.exportsAssignment = assignment
    result.exportsAliases = aliases
    if (value.type === "Identifier" && declarations.has(value.name)) {
        result.exportsAliases.push(value.name)
        value = declarations.get(value.name).node
    }
    if (!value || value.type !== "ObjectExpression") {
        const what = functionLike(value) ? "a function" : "something other than an object literal"
        result.problems.push({
            node: assignment,
            message: `\`module.exports\` is set to ${what}. Set it to an object literal (\`module.exports = { ... }\`), so hs.spoons.load() can use it and the docs can describe it`,
        })
        return result
    }
    result.exports = value

    // Members
    const accessors = new Map()
    for (const property of value.properties) {
        if (property.type !== "Property") {
            result.problems.push({ node: property, message: "Spread properties in `module.exports` can't be documented; list each property instead" })
            continue
        }
        const name = propertyName(property)
        if (name === null) {
            result.problems.push({ node: property, message: "Computed property names in `module.exports` can't be documented" })
            continue
        }

        const ownDocComment = jsDocBefore(property, comments, text)
        let docComment = ownDocComment
        let fn = null
        let valueNode = property.value
        let kind

        if (property.kind === "get" || property.kind === "set") {
            kind = "setting"
            if (accessors.has(name)) {
                const existing = accessors.get(name)
                existing.accessor[property.kind] = true
                if (!existing.docComment && docComment) {
                    existing.docComment = docComment
                    existing.doc = parseJSDoc(docComment.value)
                }
                continue
            }
        } else if (functionLike(property.value)) {
            kind = "method"
            fn = property.value
        } else if (property.value.type === "Identifier" && declarations.has(property.value.name)) {
            const declaration = declarations.get(property.value.name)
            if (functionLike(declaration.node)) {
                kind = "method"
                fn = declaration.node
            } else {
                kind = "setting"
                valueNode = declaration.node
            }
            if (!docComment) docComment = jsDocBefore(declaration.docNode, comments, text)
        } else {
            kind = "setting"
        }

        if (name === "bindings" || name === "defaultHotkeys") kind = name

        const doc = docComment ? parseJSDoc(docComment.value) : null
        const typeTag = doc?.tags.find((t) => t.tag === "type")
        const member = {
            name,
            kind,
            property,
            node: property,
            docComment,
            doc,
            description: doc?.description ?? "",
            private: name.startsWith("_") || Boolean(doc?.tags.some((t) => ["private", "internal", "ignore"].includes(t.tag))),
            deprecated: doc?.tags.find((t) => t.tag === "deprecated") ?? null,
            lifecycle: kind === "method" && LIFECYCLE.includes(name),
            reserved: RESERVED.includes(name),
            fn,
            params: fn ? paramsOf(fn, text, doc) : [],
            returns: fn ? returnsOf(doc) : null,
            type: typeTag?.type ?? (kind === "setting" ? inferType(valueNode) : null),
            defaultValue: kind === "setting" && valueNode && property.kind === "init" ? text.slice(valueNode.range[0], valueNode.range[1]) : null,
            accessor: property.kind === "get" || property.kind === "set" ? { [property.kind]: true } : null,
        }
        if (member.accessor) accessors.set(name, member)
        result.members.push(member)
    }

    for (const member of result.members) {
        if (member.accessor && member.doc) {
            member.description = member.doc.description
            member.type = member.doc.tags.find((t) => t.tag === "type")?.type ?? member.type
            member.private = member.private || member.doc.tags.some((t) => ["private", "internal", "ignore"].includes(t.tag))
        }
    }

    // bindings
    const bindingsMember = result.members.find((m) => m.kind === "bindings")
    if (bindingsMember) {
        result.bindings = []
        const node = bindingsMember.property.value
        if (node.type !== "ObjectExpression") {
            result.problems.push({ node, message: "`bindings` should be an object literal, so its actions can be checked and documented" })
        } else {
            for (const property of node.properties) {
                if (property.type !== "Property" || propertyName(property) === null) {
                    result.problems.push({ node: property, message: "Each of `bindings`' actions should be a plain property, so it can be checked and documented" })
                    continue
                }
                const docComment = jsDocBefore(property, comments, text)
                const doc = docComment ? parseJSDoc(docComment.value) : null
                const binding = {
                    name: propertyName(property),
                    property,
                    node: property,
                    doc,
                    message: null,
                    callbacks: [],
                    shape: "unknown",      // "function", "object" or "unknown"
                    unknownKeys: [],
                }
                const v = property.value
                if (functionLike(v) || v.type === "Identifier" || v.type === "MemberExpression") {
                    binding.shape = "function"
                    binding.callbacks = ["pressed"]
                } else if (v.type === "ObjectExpression") {
                    binding.shape = "object"
                    for (const p of v.properties) {
                        const key = p.type === "Property" ? propertyName(p) : null
                        if (BINDING_CALLBACKS.includes(key)) {
                            if (!(p.value.type === "Literal" && p.value.value === null)) binding.callbacks.push(key)
                        } else if (key === "message") {
                            binding.message = stringLiteral(p.value)
                        } else {
                            binding.unknownKeys.push({ key, node: p })
                        }
                    }
                }
                binding.description = doc?.description || binding.message || ""
                result.bindings.push(binding)
            }
        }
    }

    // defaultHotkeys
    const defaultsMember = result.members.find((m) => m.kind === "defaultHotkeys")
    if (defaultsMember) {
        result.defaultHotkeys = []
        const node = defaultsMember.property.value
        if (node.type !== "ObjectExpression") {
            result.problems.push({ node, message: "`defaultHotkeys` should be an object literal, so it can be checked and documented" })
        } else {
            for (const property of node.properties) {
                if (property.type !== "Property" || propertyName(property) === null) continue
                result.defaultHotkeys.push({
                    name: propertyName(property),
                    node: property,
                    hotkey: parseHotkey(property.value),
                })
            }
        }
    }

    return result
}

/**
 * Parses and analyses init.js source text. Throws a SyntaxError if it doesn't parse.
 */
function analyseSource(text) {
    return analyse(parse(text), text)
}

/**
 * Splits an overview at its first heading: the summary before it goes in the README, and the
 * details from it on (reference material) only on the Spoon's docs page.
 * @param {string} description
 * @returns {{summary: string, details: string}}
 */
function splitOverview(description) {
    const lines = description.split("\n")
    let inFence = false
    for (const [index, line] of lines.entries()) {
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
        if (!inFence && /^#{1,6}\s/.test(line)) {
            return { summary: lines.slice(0, index).join("\n").trim(), details: lines.slice(index).join("\n").trim() }
        }
    }
    return { summary: description, details: "" }
}

/**
 * Adds `source: "owner/repo"` to each `hs.spoons.use("Name", {...})` in an example that doesn't
 * already say where to install from, so the examples in init.js stay repository-agnostic and
 * the ones in the README and docs can be copied and pasted.
 */
function addSourceToExample(code, spoonName, slug) {
    if (!slug) return code
    const escaped = spoonName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const pattern = new RegExp(`(hs\\.spoons\\.use\\(\\s*(["'\`])${escaped}\\2\\s*)(\\)|,\\s*\\{)`, "g")
    return code.replace(pattern, (match, prefix, _quote, rest, offset) => {
        const opening = offset + match.length
        // Skip it if the options object already has a source or path
        const after = code.slice(opening, findClosingBrace(code, opening - 1))
        if (/(^|[\s,{])(source|path)\s*:/.test(after)) return match
        if (rest === ")") return `${prefix}, { source: "${slug}" })`
        const newline = code.slice(opening).match(/^[ \t]*\n([ \t]*)/)
        if (newline) {
            return `${match}\n${newline[1]}source: "${slug}",`
        }
        const empty = code.slice(opening).match(/^\s*\}/)
        return `${match} source: "${slug}"${empty ? " " : ","}`
    })
}

function findClosingBrace(code, openIndex) {
    let depth = 0
    for (let i = openIndex; i < code.length; i++) {
        if (code[i] === "{") depth++
        else if (code[i] === "}" && --depth === 0) return i
    }
    return code.length
}

module.exports = {
    LIFECYCLE, RESERVED, BINDING_CALLBACKS,
    parse, analyse, analyseSource, parseJSDoc, formatHotkey, addSourceToExample, splitOverview,
}
