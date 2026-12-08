#!/usr/bin/env node
// Builds a static documentation site for the Spoons in this repository: an index of them all,
// and a page for each one, describing its settings, hotkey actions and methods. Everything comes
// from spoon.json and the /** */ comments in init.js (see tools/lib/extract.js).
//
// Usage: node tools/generate-docs.js [output directory, default _site]
//
// $SPOONS_REPOSITORY sets the "owner/repo" put in the examples and source links (in GitHub
// Actions, it's this repository).

"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { Marked } = require("marked")
const hljs = require("highlight.js")
const { ROOT, findSpoons, readSpoon, repositorySlug } = require("./lib/discover")
const { analyseSource, addSourceToExample, splitOverview, LIFECYCLE } = require("./lib/extract")

const GUIDE = "https://www.hammerspoon.org/2/main/js/spoons-guide.html"
const API = "https://www.hammerspoon.org/2/main/js/"

function escapeHTML(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;")
}

function highlight(code, language = "javascript") {
    const lang = hljs.getLanguage(language) ? language : "plaintext"
    return `<pre><code class="hljs language-${lang}">${hljs.highlight(code, { language: lang }).value}</code></pre>`
}

const markdown = new Marked({
    renderer: {
        code({ text, lang }) {
            return highlight(text, lang || "javascript")
        },
    },
})

function md(text) {
    return markdown.parse(text ?? "")
}

function mdInline(text) {
    return markdown.parseInline((text ?? "").replace(/\s*\n\s*/g, " "))
}

// Shifts Markdown headings so the biggest is an h2, like the page's other sections
function promoteHeadings(text) {
    let inFence = false
    const lines = text.split("\n").map((line) => {
        if (/^\s*(```|~~~)/.test(line)) inFence = !inFence
        return { line, heading: !inFence && line.match(/^(#{1,6})\s/) }
    })
    const levels = lines.filter((l) => l.heading).map((l) => l.heading[1].length)
    if (levels.length === 0) return text
    const shift = Math.min(...levels) - 2
    return lines.map(({ line, heading }) =>
        heading ? "#".repeat(Math.min(6, Math.max(1, heading[1].length - shift))) + line.slice(heading[1].length) : line).join("\n")
}

function signature(member) {
    const params = member.params.filter((p) => !p.property).map((p) => {
        const name = p.rest ? `...${p.name}` : p.name
        return p.optional ? `[${name}]` : name
    })
    return `${member.name}(${params.join(", ")})`
}

// ---- Pages ------------------------------------------------------------------------------------

function layout({ title, repoName, spoons, current, body }) {
    const nav = spoons.map((s) =>
        `<li><a href="${encodeURIComponent(s.name)}.html"${s.name === current ? ' aria-current="page"' : ""}>${escapeHTML(s.name)}</a></li>`).join("\n")
    return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHTML(title)}</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<header class="site-header">
  <a class="site-title" href="index.html">${escapeHTML(repoName)}</a>
  <span class="site-subtitle">Spoons for Hammerspoon 2</span>
</header>
<div class="layout">
<nav class="sidebar" aria-label="Spoons">
  <h2>Spoons</h2>
  <ul>
${nav}
  </ul>
  <h2>Reference</h2>
  <ul>
    <li><a href="filtering.html"${current === "filtering" ? ' aria-current="page"' : ""}>Filtering</a></li>
  </ul>
  <h2>Learn more</h2>
  <ul>
    <li><a href="${GUIDE}">The Spoons guide</a></li>
    <li><a href="${API}">Hammerspoon 2 API</a></li>
  </ul>
</nav>
<main>
${body}
</main>
</div>
</body>
</html>
`
}

// FILTERING.md, rendered alongside the generated Spoon pages: repo-specific, since the template
// doesn't have a convention for extra reference pages. The one link in it that only makes sense
// in the repo (back to README.md) is retargeted to the Spoon's page in this same site.
function filteringPage({ spoons, repoName }) {
    const name = spoons[0]?.name ?? "Notification"
    const text = fs.readFileSync(path.join(ROOT, "FILTERING.md"), "utf8")
        .replace("[README.md](README.md)", `[${name}'s page](${encodeURIComponent(name)}.html)`)
    return layout({ title: `Filtering: ${repoName}`, repoName, spoons, current: "filtering", body: md(text) })
}

function indexPage({ spoons, repoName, slug }) {
    const rows = spoons.map((s) => `<tr>
  <td><a href="${encodeURIComponent(s.name)}.html">${escapeHTML(s.name)}</a></td>
  <td>${escapeHTML(s.json.version)}</td>
  <td>${mdInline(s.json.description)}</td>
</tr>`).join("\n")
    const repoLink = slug ? `<a href="https://github.com/${escapeHTML(slug)}">${escapeHTML(slug)}</a>` : "this repository"
    const first = spoons[0]?.name
    const example = first ? highlight(addSourceToExample(`hs.spoons.use("${first}", { config: { ... } })`, first, slug)) : ""
    return layout({
        title: `${repoName}: Spoons for Hammerspoon 2`,
        repoName,
        spoons,
        current: null,
        body: `<h1>Spoons</h1>
<p>The Spoons in ${repoLink}. A Spoon is a packaged, reusable piece of Hammerspoon 2 configuration.
Install one by adding <code>hs.spoons.use()</code> to your <code>init.js</code>, which downloads it the first time it runs:</p>
${example}
<p>Each Spoon's page shows how to set it up. The <a href="${GUIDE}">Spoons guide</a> covers installing, updating and writing Spoons.</p>
<table>
<thead><tr><th>Spoon</th><th>Version</th><th>What it does</th></tr></thead>
<tbody>
${rows}
</tbody>
</table>`,
    })
}

function spoonPage({ spoon, analysis, spoons, repoName, slug }) {
    const json = spoon.json
    const parts = []
    const members = (analysis?.members ?? []).filter((m) => !m.private && !m.reserved)

    parts.push(`<h1>${escapeHTML(spoon.name)} <span class="version">${escapeHTML(json.version)}</span></h1>`)
    parts.push(`<p class="lead">${mdInline(json.description)}</p>`)
    const meta = [`By ${escapeHTML(json.author)}`]
    if (json.minimumHSVersion) meta.push(`Needs Hammerspoon 2 ${escapeHTML(json.minimumHSVersion)} or later`)
    if (slug) meta.push(`<a href="https://github.com/${escapeHTML(slug)}/tree/HEAD/${spoon.relDir.split(path.sep).map(encodeURIComponent).join("/")}">Source</a>`)
    parts.push(`<p class="meta">${meta.join(" · ")}</p>`)

    // The overview's summary, then how to use it, then any reference material from the overview
    const { summary, details } = splitOverview(analysis?.header?.description ?? "")
    if (summary) {
        parts.push(`<section>${md(summary)}</section>`)
    }

    const examples = analysis?.header?.examples ?? []
    if (examples.length > 0) {
        parts.push(`<h2 id="usage">Usage</h2>`)
        parts.push(highlight(examples.map((e) => addSourceToExample(e, spoon.name, slug)).join("\n\n")))
    }

    if (details) {
        parts.push(`<section class="details">${md(promoteHeadings(details))}</section>`)
    }

    const settings = members.filter((m) => m.kind === "setting")
    if (settings.length > 0) {
        parts.push(`<h2 id="settings">Settings</h2>
<p>Set these with <code>hs.spoons.use()</code>'s <code>config</code> option, or directly, as <code>hs.spoons.${escapeHTML(spoon.name)}.<i>setting</i> = <i>value</i></code>.</p>
<table class="settings">
<thead><tr><th>Setting</th><th>Type</th><th>Default</th><th>Description</th></tr></thead>
<tbody>
${settings.map((m) => `<tr id="${escapeHTML(m.name)}">
  <td><code>${escapeHTML(m.name)}</code></td>
  <td>${m.type ? `<code>${escapeHTML(m.type)}</code>` : ""}</td>
  <td>${m.defaultValue !== null ? `<code>${escapeHTML(m.defaultValue)}</code>` : (m.accessor ? "<i>computed</i>" : "")}</td>
  <td>${mdInline(m.description)}${m.deprecated ? ` <strong>Deprecated.</strong> ${mdInline(m.deprecated.description)}` : ""}</td>
</tr>`).join("\n")}
</tbody>
</table>`)
    }

    const bindings = analysis?.bindings ?? []
    if (bindings.length > 0) {
        const defaults = new Map((analysis.defaultHotkeys ?? []).map((d) => [d.name, d.hotkey]))
        parts.push(`<h2 id="hotkeys">Hotkey actions</h2>
<p>Bind hotkeys to these with <code>hs.spoons.use()</code>'s <code>hotkeys</code> option, or with <code>bindHotkeys()</code>: for example, <code>hotkeys: { ${escapeHTML(bindings[0].name)}: [["cmd", "alt"], "x"] }</code>.${defaults.size ? " <code>hotkeys: \"default\"</code> binds the default hotkeys." : ""}</p>
<table class="hotkeys">
<thead><tr><th>Action</th>${defaults.size ? "<th>Default hotkey</th>" : ""}<th>Description</th></tr></thead>
<tbody>
${bindings.map((b) => `<tr id="action-${escapeHTML(b.name)}">
  <td><code>${escapeHTML(b.name)}</code></td>
  ${defaults.size ? `<td>${defaults.get(b.name) ? `<kbd>${escapeHTML(defaults.get(b.name).display)}</kbd>` : ""}</td>` : ""}
  <td>${mdInline(b.description)}</td>
</tr>`).join("\n")}
</tbody>
</table>`)
    }

    const methods = members.filter((m) => m.kind === "method")
    const renderMethod = (m) => {
        const params = m.params.filter((p) => p.description || p.type)
        return `<div class="method" id="${escapeHTML(m.name)}">
<h3><code>${escapeHTML(signature(m))}</code></h3>
${md(m.description)}
${m.deprecated ? `<p><strong>Deprecated.</strong> ${mdInline(m.deprecated.description)}</p>` : ""}
${params.length ? `<dl class="params">${params.map((p) => `<dt><code>${escapeHTML(p.name)}</code>${p.type ? ` <span class="type">${escapeHTML(p.type)}</span>` : ""}${p.optional ? ' <span class="optional">optional</span>' : ""}${p.defaultValue ? ` <span class="optional">default <code>${escapeHTML(p.defaultValue)}</code></span>` : ""}</dt><dd>${mdInline(p.description)}</dd>`).join("")}</dl>` : ""}
${m.returns ? `<p class="returns"><strong>Returns</strong>${m.returns.type ? ` <span class="type">${escapeHTML(m.returns.type)}</span>` : ""} ${mdInline(m.returns.description)}</p>` : ""}
</div>`
    }
    const lifecycle = methods.filter((m) => m.lifecycle).sort((a, b) => LIFECYCLE.indexOf(a.name) - LIFECYCLE.indexOf(b.name))
    const others = methods.filter((m) => !m.lifecycle)
    if (lifecycle.length > 0) {
        parts.push(`<h2 id="lifecycle">Lifecycle</h2>
<p><code>init()</code> is called when the Spoon is loaded, and <code>shutdown()</code> when your config is reloaded or Hammerspoon 2 quits. <code>start: true</code> in <code>hs.spoons.use()</code> calls <code>start()</code>. See the guide's <a href="${GUIDE}#lifecycle">Lifecycle</a> section.</p>`)
        parts.push(lifecycle.map(renderMethod).join("\n"))
    }
    if (others.length > 0) {
        parts.push(`<h2 id="methods">Methods</h2>`)
        parts.push(others.map(renderMethod).join("\n"))
    }

    return layout({ title: `${spoon.name}: ${json.description}`, repoName, spoons, current: spoon.name, body: parts.join("\n") })
}

function stylesheet() {
    const light = fs.readFileSync(require.resolve("highlight.js/styles/github.css"), "utf8")
    const dark = fs.readFileSync(require.resolve("highlight.js/styles/github-dark.css"), "utf8")
    return `:root {
  color-scheme: light dark;
  --bg: #ffffff; --fg: #1f2328; --muted: #59636e; --border: #d1d9e0; --accent: #0969da;
  --code-bg: #f6f8fa; --header-bg: #f6f8fa;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117; --fg: #e6edf3; --muted: #9198a1; --border: #3d444d; --accent: #4493f8;
    --code-bg: #151b23; --header-bg: #151b23;
  }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.site-header { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; padding: 14px 24px; border-bottom: 1px solid var(--border); background: var(--header-bg); }
.site-title { font-weight: 600; font-size: 18px; color: var(--fg); }
.site-subtitle { color: var(--muted); font-size: 14px; }
.layout { display: flex; max-width: 1200px; margin: 0 auto; }
.sidebar { flex: 0 0 220px; padding: 24px; border-right: 1px solid var(--border); }
.sidebar h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); margin: 0 0 8px; }
.sidebar ul { list-style: none; padding: 0; margin: 0 0 24px; }
.sidebar li { margin: 4px 0; }
.sidebar a[aria-current="page"] { font-weight: 600; color: var(--fg); }
main { flex: 1; min-width: 0; padding: 24px 32px 64px; }
h1 { font-size: 32px; margin: 0 0 8px; }
h1 .version { font-size: 16px; font-weight: 400; color: var(--muted); }
h2 { margin-top: 40px; padding-bottom: 6px; border-bottom: 1px solid var(--border); }
.lead { font-size: 18px; margin: 0 0 4px; }
.meta { color: var(--muted); font-size: 14px; margin-top: 0; }
code, kbd, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.9em; }
:not(pre) > code { background: var(--code-bg); padding: 0.1em 0.35em; border-radius: 4px; }
pre { background: var(--code-bg); border: 1px solid var(--border); border-radius: 6px; padding: 14px 16px; overflow-x: auto; line-height: 1.45; }
pre code.hljs { padding: 0; background: transparent; }
kbd { border: 1px solid var(--border); border-bottom-width: 2px; border-radius: 4px; padding: 0.1em 0.4em; white-space: nowrap; }
table { border-collapse: collapse; width: 100%; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--border); padding: 6px 12px; text-align: left; vertical-align: top; }
th { background: var(--header-bg); }
.method { margin: 24px 0; }
.method h3 { margin-bottom: 4px; }
.params dt { margin-top: 8px; }
.params dd { margin-left: 20px; }
.type, .optional { color: var(--muted); font-size: 14px; }
@media (max-width: 760px) {
  .layout { flex-direction: column; }
  .sidebar { border-right: none; border-bottom: 1px solid var(--border); padding: 16px; }
  .sidebar ul { display: flex; flex-wrap: wrap; gap: 4px 16px; }
  main { padding: 16px; }
}
/* highlight.js: GitHub (light) */
${light}
/* highlight.js: GitHub Dark */
@media (prefers-color-scheme: dark) {
${dark}
}
`
}

function main() {
    const outDir = path.resolve(process.argv[2] ?? path.join(ROOT, "_site"))
    const slug = repositorySlug()
    const repoName = slug ? slug.split("/")[1] : path.basename(ROOT)
    const spoons = findSpoons().map(readSpoon).filter((s) => {
        if (!s.json) console.warn(`${s.relDir}: skipped, since its spoon.json is missing or invalid`)
        return s.json
    })

    fs.rmSync(outDir, { recursive: true, force: true })
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(path.join(outDir, ".nojekyll"), "")
    fs.writeFileSync(path.join(outDir, "style.css"), stylesheet())
    fs.writeFileSync(path.join(outDir, "index.html"), indexPage({ spoons, repoName, slug }))

    for (const spoon of spoons) {
        let analysis = null
        if (spoon.source !== null) {
            try {
                analysis = analyseSource(spoon.source)
            } catch (error) {
                console.warn(`${spoon.relDir}/init.js couldn't be parsed, so its page only has spoon.json's details: ${error.message}`)
            }
        }
        fs.writeFileSync(path.join(outDir, `${spoon.name}.html`), spoonPage({ spoon, analysis, spoons, repoName, slug }))
    }

    if (fs.existsSync(path.join(ROOT, "FILTERING.md"))) {
        fs.writeFileSync(path.join(outDir, "filtering.html"), filteringPage({ spoons, repoName }))
    }

    console.log(`Wrote docs for ${spoons.length} Spoon${spoons.length === 1 ? "" : "s"} to ${path.relative(process.cwd(), outDir) || "."}`)
}

if (require.main === module) {
    main()
}

module.exports = { spoonPage, indexPage, filteringPage }
