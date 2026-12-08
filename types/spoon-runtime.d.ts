// What Hammerspoon 2's require() gives each file it loads, which hammerspoon.d.ts doesn't
// declare. Used by `npm run typecheck`.

declare var module: { exports: any }
declare var exports: any
declare function require(path: string): any
declare var __filename: string
declare var __dirname: string
