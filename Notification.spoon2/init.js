/**
 * Reports notifications from other apps by reading Notification Center's database, and lets you
 * filter and subscribe to them like hs.windowfilter does for windows.
 *
 * Hammerspoon 2 needs Full Disk Access to read the database. Notification Center's database is
 * undocumented, so its location and format may change in any macOS release; any changes made
 * will likely cause this Spoon to fail.
 *
 * Subscribing to a filter starts the Spoon automatically, and stops it again once the last
 * filter unsubscribes. Pass `start: true` to keep it running regardless.
 *
 * ### Things to know
 *
 * - Notifications are seen when Notification Center writes them to its database, about five
 *   seconds after they stop arriving. One dismissed within about two seconds is never written,
 *   and each app keeps only its latest 100 notifications.
 * - Notifications from apps whose "Allow notifications" setting is off are included, with
 *   `silenced: true`.
 * - Any code you run in Hammerspoon can read your notifications through this module, including
 *   one-time codes. Avoid logging their text.
 * - `appName` is read from the app bundle's own `Info.plist`, since Hammerspoon 2 has no
 *   equivalent of classic Hammerspoon's `hs.application.nameForBundleID`. A handful of apps
 *   localize their display name through a separate `InfoPlist.strings` file rather than storing
 *   it directly in `Info.plist`; for those, this returns the base (often English) name instead of
 *   the localized one.
 * - See [FILTERING.md](https://github.com/m-j-r/Notification/blob/main/FILTERING.md) for the full
 *   filter API.
 *
 * @example
 * hs.spoons.use("Notification")
 *
 * const slack = hs.spoons.Notification.filter.new("com.tinyspeck.slackmacgap")
 * slack.subscribe(hs.spoons.Notification.filter.delivered, (note) => console.log(note.title, note.body))
 */

const Archive = require("./archive.js");
const Database = require("./database.js");
const makeFilter = require("./filter.js");

const HOME = hs.fs.homeDirectory();
const GROUP = `${HOME}/Library/Group Containers/group.com.apple.usernoted/`;
const ALLOW_NOTIFICATIONS = 1 << 25;

function resolveDisplayName(bundleID) {
  const path = hs.application.pathForBundleID(bundleID);
  if (!path) return null;
  const info = hs.plist.fromFile(`${path}Contents/Info.plist`);
  return (info && (info.CFBundleDisplayName || info.CFBundleName)) || null;
}

const notification = {
  /**
   * Notification Center's database. Override it before first use if a macOS release moves it.
   * @type {string}
   */
  databasePath: `${GROUP}db2/db`,

  /**
   * Notification Center's settings file, used for the `silenced` field and for app names.
   * Override it before first use if a macOS release moves it.
   * @type {string}
   */
  settingsPath: `${GROUP}Library/Preferences/group.com.apple.usernoted.plist`,

  /**
   * The `sqlite3` tool used to read the database.
   * @type {string}
   */
  sqlite3Path: "/usr/bin/sqlite3",

  /**
   * The compiled change watcher. Defaults to the one built inside the Spoon.
   * @type {string}
   */
  helperPath: undefined,

  /**
   * Seconds to wait after a change before reading the database.
   * @type {number}
   */
  debounce: 0.2,

  /**
   * Seconds between 1 January 2001, which the database counts from, and 1 January 1970.
   * @type {number}
   */
  epochOffset: 978307200,

  /**
   * The logger used by this module. There's no `hs.logger` in Hammerspoon 2, so this just
   * prefixes `console.error`/`console.warn`.
   * @type {object}
   */
  logger: {
    e: (message) => console.error(`[Notification] ${message}`),
    w: (message) => console.warn(`[Notification] ${message}`),
  },

  /** Called by Hammerspoon 2 when the Spoon is loaded. */
  init() {
    this.helperPath = this.helperPath || `${__dirname}/helper/vnode_watch`;
    this.filter = makeFilter(this);
    this._filters = new Set();
    this._names = {};
  },

  _settings() {
    const attributes = hs.fs.attributes(this.settingsPath);
    const modified = attributes ? attributes.modificationDate : false;
    if (this._settingsModified !== modified) {
      this._settingsModified = modified;
      this._settingsMap = {};
      this._names = {};
      const data = attributes ? hs.plist.fromFile(this.settingsPath) : null;
      for (const app of (data && data.apps) || []) {
        const flags = Number.isInteger(app.flags) ? app.flags : 0;
        this._settingsMap[app["bundle-id"].toLowerCase()] = {
          bundleID: app["bundle-id"],
          silenced: (flags & ALLOW_NOTIFICATIONS) === 0,
        };
      }
    }
    return this._settingsMap;
  },

  _silenced(bundleID) {
    const entry = this._settings()[bundleID.toLowerCase()];
    return entry ? entry.silenced : undefined;
  },

  _appName(bundleID) {
    const cached = this._names[bundleID];
    if (cached) return cached;
    const entry = this._settings()[bundleID.toLowerCase()];
    const name = (entry && resolveDisplayName(entry.bundleID)) || resolveDisplayName(bundleID) || bundleID;
    this._names[bundleID] = name;
    return name;
  },

  _existingDatabase() {
    return this._db;
  },

  _database() {
    if (!this._db) {
      this._db = new Database({
        databasePath: this.databasePath,
        sqlite3Path: this.sqlite3Path,
        helperPath: this.helperPath,
        debounce: this.debounce,
        epochOffset: this.epochOffset,
        logger: this.logger,
        archive: Archive,
        now: () => Date.now() / 1000,
        resolveApp: (bundleID) => this._appName(bundleID),
        resolveSilenced: (bundleID) => this._silenced(bundleID),
      });
      this._db.addListener((event, note) => this._dispatch(event, note));
    }
    return this._db;
  },

  _dispatch(event, note) {
    for (const candidate of Array.from(this._filters)) candidate._deliver(event, note);
  },

  _register(candidate) {
    this._filters.add(candidate);
    const database = this._database();
    if (!database.isRunning()) {
      this._autoStarted = true;
      database.start();
    }
  },

  _unregister(candidate) {
    this._filters.delete(candidate);
    if (this._filters.size === 0 && this._autoStarted) {
      this._autoStarted = false;
      if (this._db) this._db.stop();
    }
  },

  /**
   * Starts reading the database and watching it for changes. Subscribing starts it
   * automatically, and stops it again when the last filter unsubscribes; calling this yourself
   * keeps it running until `stop()`.
   * @param {function} [callback] Called once the database has been read
   * @returns {object} The Spoon, so calls can be chained
   */
  start(callback) {
    this._autoStarted = false;
    const database = this._database();
    database.start();
    if (callback) database.whenReady(callback);
    return this;
  },

  /**
   * Stops reading and watching the database, and stops the change watcher process.
   * @returns {object} The Spoon, so calls can be chained
   */
  stop() {
    this._autoStarted = false;
    if (this._db) this._db.stop();
    return this;
  },

  /**
   * Whether the database has been read yet.
   * @returns {boolean} `true` once the database has been read
   */
  isReady() {
    return this._db !== undefined && this._db.isReady();
  },
};

module.exports = notification;
