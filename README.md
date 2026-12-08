# Notification

A Spoon for [Hammerspoon 2](https://www.hammerspoon.org/2) that reports notifications from other
apps by reading Notification Center's database, and lets you filter and subscribe to them the way
`hs.windowfilter` does for windows.

Notification Center's database is undocumented, so its location and format may change in any
macOS release. Any changes made will likely cause this tool to fail.

> **This Spoon is for Hammerspoon 2 only.** It's a from-scratch JavaScript app, separate from
> classic Hammerspoon, and the two can run side by side. If you're on classic (Lua) Hammerspoon,
> use [m-j-r/NotificationsSpoon-lua](https://github.com/m-j-r/NotificationsSpoon-lua) instead —
> this one won't load there, since classic Hammerspoon doesn't run JS Spoons.

## Requirements

* [Hammerspoon 2](https://www.hammerspoon.org/2) — the JavaScript-based rewrite, not classic
  Hammerspoon.
* Full Disk Access granted to Hammerspoon2.app, in System Settings → Privacy & Security (it needs
  its own grant, separate from classic Hammerspoon's).

## Installing

### From a release

Download the latest `Notification.spoon2.zip` from
[Releases](https://github.com/m-j-r/Notification/releases), unzip it, and double-click the
resulting `Notification.spoon2` file — Hammerspoon 2 installs it into
`~/.config/Hammerspoon2/Spoons/` automatically.

### From source

The change watcher helper is a small Swift binary that needs compiling once, with the Xcode
command line tools installed:

```sh
git clone https://github.com/m-j-r/Notification.git
cd Notification
make install
```

`make install` builds the helper and copies the Spoon into
`~/.config/Hammerspoon2/Spoons/Notification.spoon2/` (override the destination with
`make install SPOONS_DIR=/some/other/path`).

## Usage

```js
hs.spoons.load("Notification.spoon2")

const slack = notification.filter.new("com.tinyspeck.slackmacgap")
slack.subscribe(notification.filter.delivered, (note) => console.log(note.title, note.body))
```

Subscribing starts the Spoon automatically and stops it again once the last filter unsubscribes.
Call `notification.start()` yourself if you want it to keep running regardless.

### Things to know

* Notifications are seen when Notification Center writes them to its database, about five seconds
  after they stop arriving. One dismissed within about two seconds is never written, and each app
  keeps only its latest 100 notifications.
* Notifications from apps whose "Allow notifications" setting is off are included, with
  `silenced: true`.
* Any code you run in Hammerspoon can read your notifications through this module, including
  one-time codes. Avoid logging their text.
* `appName` is read from the app bundle's own `Info.plist` — Hammerspoon 2 has no equivalent of
  classic Hammerspoon's `hs.application.nameForBundleID`. A handful of apps localize their display
  name through a separate `InfoPlist.strings` file rather than storing it directly in
  `Info.plist`; for those, this returns the base (often English) name instead of the localized
  one.
* `allow`/`reject` text rules take a `RegExp` (or a string compiled as one), not a Lua pattern —
  the one deliberate API difference from the Lua version.

### The notification object

Every notification passed to a filter or callback is an object with:

* `id` — the notification's UUID, lowercase with dashes
* `bundleID` — the sending app's bundle identifier, as Notification Center stores it (lowercase)
* `appName` — the app's name, or its bundle identifier if the name can't be found
* `title`, `subtitle`, `body` — strings, empty if absent
* `deliveredAt` — when it was delivered, as a Unix time in seconds with a fractional part
* `category` — the notification category the app assigned, or `undefined`
* `actions` — the buttons the app attached through its category, in order, each an object with
  `id`, `title`, `authRequired`, `destructive`, `foreground`, and `textInput` (with `buttonTitle`
  and `placeholder` for reply fields). Empty if there are none, or if the app's category can't be
  found. Notification Center's own buttons (Close, Options) are not included.
* `attachments` — the files attached to the notification, each an object with `id`, `type` (a
  uniform type identifier such as `public.jpeg`) and `path`; empty if there are none.
* `listed` — true once the notification is shown in Notification Center
* `silenced` — true if the app's "Allow notifications" setting is off, false if on, `undefined` if
  the app has no settings
* `payload` — the decoded notification data

### Filtering

```js
// Only Slack and Teams, titles at least 1 character, reject anything matching /typing\.\.\./
const work = notification.filter.new({
  "com.tinyspeck.slackmacgap": true,
  "com.microsoft.teams2": { rejectBodies: /typing\.\.\./ },
  default: false,
})

work.subscribe(notification.filter.listed, (note, appName) => {
  console.log(`${appName}: ${note.title}`)
}, true) // true replays notifications already stored, oldest first
```

`setAppFilter(app, spec)` (and the `filters` object above) take a boolean, or an object with:

* `allowTitles` / `allowSubtitles` / `allowBodies` — a number (minimum length) or a `RegExp` (or
  list of them); only matching text is allowed
* `rejectTitles` / `rejectSubtitles` / `rejectBodies` — a `RegExp` (or list); matching text is
  rejected
* `listed` — only allow notifications shown (`true`) or not yet shown (`false`) in Notification
  Center
* `silenced` — only allow notifications from silenced (`true`) or non-silenced (`false`) apps

The filter also exposes `getNotifications()`, `unsubscribe()`, `pause()`/`resume()`, and the
`notification.filter.delivered` / `notification.filter.listed` event constants — see
[FILTERING.md](FILTERING.md) for the full filter API.

## Configuration

All of these have defaults that work on macOS Golden Gate, and you shouldn't need to change any
of them for normal use. They're exposed as overridable properties because Notification Center's
database and settings files are undocumented, and could move or change format in a future macOS
release. If you're on a version of macOS where one of these defaults doesn't work, please
[open an issue](https://github.com/m-j-r/Notification/issues).

Override a property before first use, e.g. before calling `hs.spoons.load`:

| Property | Default | Meaning |
|---|---|---|
| `databasePath` | Notification Center's `db2/db` | the database to read |
| `settingsPath` | `group.com.apple.usernoted.plist` | used for `silenced` and app names |
| `sqlite3Path` | `/usr/bin/sqlite3` | the `sqlite3` tool used to read the database |
| `helperPath` | the Spoon's built `helper/vnode_watch` | the compiled change watcher |
| `debounce` | `0.2` | seconds to wait after a change before reading the database |
| `logger` | prefixes `console.error`/`console.warn` | the logger used by this module |

## License

MIT.

## See also

* [m-j-r/NotificationsSpoon-lua](https://github.com/m-j-r/NotificationsSpoon-lua) — the original
  Spoon this was ported from, for classic (Lua) Hammerspoon.
