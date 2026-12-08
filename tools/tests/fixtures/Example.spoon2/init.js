/**
 * Shows a reminder to take a break every so often.
 *
 * Once started, it shows an alert with `message` every `interval` minutes. The `remind` hotkey
 * shows one straight away, and `toggle` starts or stops the reminders. When your config is
 * reloaded, it remembers when the next reminder was due, so reloading doesn't restart the wait.
 *
 * This is the template's example Spoon. Copy it, rename it and make it your own: it has the
 * parts most Spoons have (settings, hotkey actions, `start()`, `stop()` and `shutdown()`), laid
 * out the way this repository's README, docs and lint tooling expect.
 *
 * @example
 * hs.spoons.use("Example", {
 *     hotkeys: "default",
 *     start: true,
 * })
 *
 * // or, configured:
 * hs.spoons.use("Example", {
 *     config: { message: "Stand up and stretch!", interval: 45 },
 *     hotkeys: { remind: [["cmd", "alt", "ctrl"], "b"] },
 *     start: true,
 * })
 */

let timer = null     // the HSTimer for the next reminder, while running
let nextDue = null   // when the next reminder is due, in milliseconds since the epoch

const example = module.exports = {
    /**
     * The text of each reminder.
     * @type {string}
     */
    message: "Time for a break!",

    /**
     * Minutes between reminders.
     * @type {number}
     */
    interval: 60,

    /**
     * Seconds each reminder stays on screen.
     * @type {number}
     */
    duration: 5,

    bindings: {
        /** Shows a reminder now. */
        remind: { pressed: () => remind(), message: "Show a reminder" },
        /** Starts the reminders if they're stopped, or stops them if they're running. */
        toggle: { pressed: () => toggle(), message: "Toggle reminders" },
    },

    defaultHotkeys: {
        remind: [["cmd", "alt", "ctrl"], "r"],
        toggle: [["cmd", "alt", "ctrl"], "t"],
    },

    remind, toggle, isRunning, start, stop, shutdown,
}

/**
 * Shows a reminder now, without changing when the next one is due.
 * @returns {object} The Spoon, so calls can be chained
 */
function remind() {
    hs.ui.alert(example.message).duration(example.duration).show()
    return example
}

/**
 * Starts the reminders if they're stopped, or stops them if they're running.
 * @returns {object} The Spoon, so calls can be chained
 */
function toggle() {
    return isRunning() ? stop() : start()
}

/**
 * Whether the reminders are running.
 * @returns {boolean} `true` if `start()` has been called, and `stop()` hasn't since
 */
function isRunning() {
    return timer !== null
}

/**
 * Starts the reminders. The first is due `interval` minutes from now, or, just after a config
 * reload, when it was due before the reload. Does nothing if they're already running.
 * @returns {object} The Spoon, so calls can be chained
 */
function start() {
    if (timer) return example
    const saved = takeSavedState()
    const due = saved?.nextDue > Date.now() ? saved.nextDue : Date.now() + example.interval * 60_000
    schedule(due)
    console.log("[Example] started")
    return example
}

/**
 * Stops the reminders. Does nothing if they aren't running.
 * @returns {object} The Spoon, so calls can be chained
 */
function stop() {
    if (!timer) return example
    timer.stop()
    timer = null
    nextDue = null
    console.log("[Example] stopped")
    return example
}

/**
 * Called by Hammerspoon 2 when your config is reloaded or it quits. It doesn't need to stop the
 * timer, since Hammerspoon 2 stops every timer itself. It saves when the next reminder was due,
 * for `start()` to pick up after a reload.
 * @param {string} reason `"reload"` or `"quit"`
 */
function shutdown(reason) {
    if (reason === "reload" && nextDue !== null) {
        hs.fs.write(statePath(), JSON.stringify({ nextDue }))
    }
}

// Shows a reminder when `due` comes, and then schedules the next one.
function schedule(due) {
    nextDue = due
    timer = hs.timer.doAfter(Math.max(0, (due - Date.now()) / 1000), () => {
        remind()
        schedule(Date.now() + example.interval * 60_000)
    })
}

// A hidden file in the config directory, so config file watchers ignore it. Not in __dirname,
// since that's replaced when the Spoon is updated.
function statePath() {
    return `${hs.appinfo.configDir}/.Example.json`
}

// Reads the state that shutdown() saved, and deletes it, so it's only used once.
function takeSavedState() {
    const path = statePath()
    const text = hs.fs.read(path)
    if (text === null) return null
    hs.fs.deletePath(path)
    try {
        return JSON.parse(text)
    } catch {
        return null
    }
}
