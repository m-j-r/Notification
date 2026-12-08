# Filtering

`notification.filter` lets you build rules for which notifications you care about, and subscribe
to events on just those. The examples below assume `const notification = hs.spoons.Notification`
(after `hs.spoons.use("Notification")`). See [README.md](README.md) for the shape of the
notification object itself.

## Creating a filter

```js
const f = notification.filter.new(arg)
```

`arg` can be:

* omitted or `undefined` — a copy of `notification.filter.default` (allows everything)
* `true` — allows every notification
* `false` — rejects every notification
* a string, or an array of strings — only allows notifications from those apps (bundle
  identifiers or app names)
* a function — allows the notifications for which the function (given the notification) returns
  true
* an object — defined as per `setFilters` below, which rejects everything not explicitly allowed

`filter.copy()` returns a copy of a filter's rules, without its subscriptions.

## Per-app rules

```js
f.setAppFilter("com.tinyspeck.slackmacgap", spec)
f.allowApp("com.apple.iCal")
f.rejectApp("com.apple.MobileSMS")
f.setDefaultFilter(spec)
f.setFilters({
  "com.tinyspeck.slackmacgap": true,
  "com.microsoft.teams2": spec,
  default: false,
})
```

* `setAppFilter(app, spec)` — sets the rules for one app. `app` is a bundle identifier or app
  name, matched case-insensitively.
* `allowApp(app)` / `rejectApp(app)` — shortcuts for `setAppFilter(app, true)` /
  `setAppFilter(app, false)`.
* `setDefaultFilter(spec)` — sets the rules for apps that have none of their own.
* `setFilters(filters)` — replaces all the rules at once. `filters` maps app names to `spec`s, and
  the special key `default` sets the default rules. If there's no `default` key, notifications
  from apps not listed are rejected.

A `spec` is `false` (reject the app), `true`/`undefined` (allow all its notifications), or an
object with any of:

* `allowTitles`, `allowSubtitles`, `allowBodies` — a number: only allow text at least that many
  characters long; a `RegExp` (or list of them): only allow text matching (one of) them
* `rejectTitles`, `rejectSubtitles`, `rejectBodies` — a `RegExp` (or list): reject text matching
  (one of) them
* `listed` — if `true`, only allow notifications shown in Notification Center; if `false`, reject
  them
* `silenced` — if `true`, only allow notifications from apps whose "Allow notifications" setting
  is off; if `false`, reject those

## Querying

* `isAppAllowed(app) -> boolean` — false if the app is rejected outright by these rules.
* `isNotificationAllowed(note) -> boolean` — true if the notification passes these rules.
* `getNotifications() -> array` — the notifications currently stored that pass this filter, newest
  first. Returns an empty array, with a warning in the log, until the notification source has
  started and read the database: subscribe first, or call `notification.start()`.

## Subscribing

```js
f.subscribe(notification.filter.delivered, (note, appName, event) => {
  console.log(`${appName}: ${note.title}`)
}, true)
```

* `subscribe(event, fn[, immediate])` — subscribes to events on the notifications that pass this
  filter.
  * `event` — an event name or array of names (`notification.filter.delivered` /
    `notification.filter.listed`), or a map `{event1: fn1, event2: fn2}` (in which case `fn` is
    ignored)
  * `fn` — a function or array of functions, each called with the notification, the app name and
    the event
  * `immediate` — if true, also calls the new callbacks straight away, oldest first, for the
    notifications already stored: for `delivered` all of them, for `listed` those shown in
    Notification Center now. This happens once the database has been read.
  * Subscribing resumes a paused filter and starts the notification source if it isn't running.
* `unsubscribe([event][, fn])` — removes subscriptions: all of them, those for an event, or one
  function (from one event or from all).
* `unsubscribeAll()` — removes all subscriptions.
* `pause()` — stops delivering events, keeping the subscriptions.
* `resume()` — resumes a paused filter.

## Events

* `notification.filter.delivered` — a notification was first seen.
* `notification.filter.listed` — a notification is now shown in Notification Center.
