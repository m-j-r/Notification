// A notification passed to filters and callbacks is an object with these
// fields:
//  * id - the notification's UUID, lowercase with dashes
//  * bundleID - the sending app's bundle identifier, as Notification Center stores it (lowercase)
//  * appName - the app's name, or its bundle identifier if the name can't be found
//  * title, subtitle, body - strings, empty if absent
//  * deliveredAt - when it was delivered, as a Unix time in seconds with a fractional part
//  * category - the notification category the app assigned, or undefined
//  * actions - the buttons the app attached through its category, in order, each an object with
//    id, title, authRequired, destructive, foreground, and textInput (with buttonTitle and
//    placeholder for reply fields). Empty if there are none, or if the app's category can't be
//    found. Notification Center's own buttons (Close, Options) are not included.
//  * attachments - the files attached to the notification, each an object with id, type (a
//    uniform type identifier such as public.jpeg) and path; empty if there are none.
//  * listed - true once the notification is shown in Notification Center
//  * silenced - true if the app's "Allow notifications" setting is off, false if on, undefined
//    if the app has no settings
//  * payload - the decoded notification data
//
// allow/reject text rules take a RegExp (or a string compiled as one) rather than a Lua pattern.

module.exports = function (spoon) {
  const validEvents = { delivered: true, listed: true };
  const textFields = { Titles: "title", Subtitles: "subtitle", Bodies: "body" };

  function key(name) {
    return String(name).toLowerCase();
  }

  function matchesAny(value, patterns) {
    const list = Array.isArray(patterns) ? patterns : [patterns];
    for (const pattern of list) {
      const regexp = pattern instanceof RegExp ? pattern : new RegExp(pattern);
      if (regexp.test(value)) return true;
    }
    return false;
  }

  function textRulesAllow(spec, note) {
    for (const suffix of Object.keys(textFields)) {
      const field = textFields[suffix];
      const value = note[field] || "";
      const allow = spec[`allow${suffix}`];
      const reject = spec[`reject${suffix}`];
      if (allow !== undefined) {
        if (typeof allow === "number") {
          if (value.length < allow) return false;
        } else if (!matchesAny(value, allow)) {
          return false;
        }
      }
      if (reject !== undefined && matchesAny(value, reject)) return false;
    }
    return true;
  }

  function normalizeSpec(spec) {
    return spec === undefined ? true : spec;
  }

  function copyRules(from, to) {
    to._default = from._default;
    to._predicate = from._predicate;
    for (const name of Object.keys(from._apps)) to._apps[name] = from._apps[name];
  }

  function isStringList(value) {
    return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string");
  }

  function callbacksFor(event, fn) {
    const pairsToAdd = [];
    if (typeof event === "object" && event !== null && !Array.isArray(event)) {
      for (const name of Object.keys(event)) pairsToAdd.push([name, event[name]]);
    } else {
      const names = Array.isArray(event) ? event : [event];
      const callbacks = Array.isArray(fn) ? fn : [fn];
      for (const name of names) for (const callback of callbacks) pairsToAdd.push([name, callback]);
    }
    for (const [name, callback] of pairsToAdd) {
      if (!validEvents[name]) throw new Error(`unknown event: ${name}`);
      if (typeof callback !== "function") throw new Error("callbacks must be functions");
    }
    return pairsToAdd;
  }

  function hasSubscriptions(self) {
    return self._subscriptions.delivered.length > 0 || self._subscriptions.listed.length > 0;
  }

  class Filter {
    // new Filter(arg): if undefined, returns a copy of Filter.default; if true, a filter that
    // allows every notification; if false, one that rejects every notification; if a string or
    // array of strings, one that only allows notifications from those apps (bundle identifiers
    // or app names); if an object, one defined as per setFilters, which rejects everything by
    // default; if a function, one that allows the notifications for which the function (given
    // the notification) returns true.
    constructor(arg) {
      this._apps = {};
      this._default = true;
      this._subscriptions = { delivered: [], listed: [] };
      this._paused = false;
      this._attached = false;

      if (arg === undefined) {
        if (Filter.default) copyRules(Filter.default, this);
      } else if (arg === true) {
        this._default = true;
      } else if (arg === false) {
        this._default = false;
      } else if (typeof arg === "string") {
        this._default = false;
        this.allowApp(arg);
      } else if (typeof arg === "function") {
        this._predicate = arg;
      } else if (isStringList(arg)) {
        this._default = false;
        for (const app of arg) this.allowApp(app);
      } else if (typeof arg === "object" && arg !== null) {
        this._default = false;
        this.setFilters(arg);
      } else {
        throw new Error(`Filter: unsupported argument of type ${typeof arg}`);
      }
    }

    // Returns a copy of this filter's rules, without its subscriptions.
    copy() {
      const other = new Filter(true);
      copyRules(this, other);
      return other;
    }

    // Sets the rules for the notifications of one app.
    //  * app - a bundle identifier or app name, matched case-insensitively
    //  * spec - if false, reject the app; if true, undefined, or omitted, allow all its
    //    notifications; otherwise an object with any of:
    //     * allowTitles, allowSubtitles, allowBodies - a number: only allow text at least that
    //       many characters long; a RegExp (or string compiled as one) or array of them: only
    //       allow text matching (one of) them
    //     * rejectTitles, rejectSubtitles, rejectBodies - a RegExp or array of them: reject text
    //       matching (one of) them
    //     * listed - if true, only allow notifications shown in Notification Center; if false,
    //       reject them
    //     * silenced - if true, only allow notifications from apps whose "Allow notifications"
    //       setting is off; if false, reject those
    setAppFilter(app, spec) {
      this._apps[key(app)] = normalizeSpec(spec);
      return this;
    }

    // Allows all notifications of an app.
    allowApp(app) {
      return this.setAppFilter(app, true);
    }

    // Rejects all notifications of an app.
    rejectApp(app) {
      return this.setAppFilter(app, false);
    }

    // Sets the rules for apps that have none of their own. spec is as for setAppFilter.
    setDefaultFilter(spec) {
      this._default = normalizeSpec(spec);
      return this;
    }

    // Replaces all the rules. filters maps app names to setAppFilter specs, and the special key
    // "default" sets the default rules. If it has no "default" key, notifications from apps not
    // listed are rejected.
    setFilters(filters) {
      this._apps = {};
      this._default = false;
      for (const app of Object.keys(filters)) {
        if (app === "default") this._default = normalizeSpec(filters[app]);
        else this._apps[key(app)] = normalizeSpec(filters[app]);
      }
      return this;
    }

    // Returns false if the app is rejected outright by these rules.
    isAppAllowed(app) {
      let spec = this._apps[key(app)];
      if (spec === undefined) spec = this._default;
      return spec !== false;
    }

    // Returns true if the notification passes these rules.
    isNotificationAllowed(note) {
      if (this._predicate) return !!this._predicate(note);
      let spec = this._apps[key(note.bundleID)];
      if (spec === undefined && note.appName) spec = this._apps[key(note.appName)];
      if (spec === undefined) spec = this._default;
      if (spec === true) return true;
      if (spec === false) return false;
      if (spec.listed !== undefined && (note.listed === true) !== spec.listed) return false;
      if (spec.silenced === true && note.silenced !== true) return false;
      if (spec.silenced === false && note.silenced === true) return false;
      return textRulesAllow(spec, note);
    }

    // Returns the notifications currently stored that pass this filter, newest first. Returns an
    // empty array, with a warning in the log, until the notification source has started and read
    // the database: subscribe first, or call spoon.start().
    getNotifications() {
      const database = spoon._existingDatabase();
      if (!(database && database.isReady())) {
        spoon.logger.w("getNotifications called before the notification source was ready; returning an empty list");
        return [];
      }
      return database.notifications().filter((note) => this.isNotificationAllowed(note));
    }

    // Subscribes to events on the notifications that pass this filter.
    //  * event - an event name or array of names (see Filter.delivered and Filter.listed), or a
    //    map {event1: fn1, event2: fn2}, in which case fn is ignored
    //  * fn - a function or array of functions, each called with the notification, the app name
    //    and the event
    //  * immediate - if true, also call the new callbacks straight away, oldest first, for the
    //    notifications already stored: for delivered all of them, for listed those shown in
    //    Notification Center now. This happens once the database has been read.
    //
    // Subscribing resumes a paused filter and starts the notification source if it isn't
    // running. Notifications are seen when Notification Center writes them to its database,
    // about five seconds after they stop arriving.
    subscribe(event, fn, immediate) {
      const added = callbacksFor(event, fn);
      for (const [name, callback] of added) {
        const list = this._subscriptions[name];
        if (!list.includes(callback)) list.push(callback);
      }
      this._paused = false;
      this._attach();
      if (immediate) {
        const database = spoon._database();
        database.whenReady(() => {
          const notes = database.notifications();
          for (let index = notes.length - 1; index >= 0; index--) {
            const note = notes[index];
            if (this.isNotificationAllowed(note)) {
              for (const [name, callback] of added) {
                if (name === "delivered" || (name === "listed" && note.listed)) callback(note, note.appName, name);
              }
            }
          }
        });
      }
      return this;
    }

    // Removes subscriptions: all of them, those for an event, or one function (from one event or
    // from all).
    unsubscribe(event, fn) {
      if (event === undefined && fn === undefined) return this.unsubscribeAll();
      if (typeof event === "function") {
        fn = event;
        event = undefined;
      }
      const names = event !== undefined ? (Array.isArray(event) ? event : [event]) : ["delivered", "listed"];
      for (const name of names) {
        const list = this._subscriptions[name];
        if (list) {
          this._subscriptions[name] = fn === undefined ? [] : list.filter((callback) => callback !== fn);
        }
      }
      if (!hasSubscriptions(this)) this._detach();
      return this;
    }

    // Removes all subscriptions.
    unsubscribeAll() {
      this._subscriptions = { delivered: [], listed: [] };
      this._detach();
      return this;
    }

    // Stops delivering events, keeping the subscriptions.
    pause() {
      this._paused = true;
      this._detach();
      return this;
    }

    // Resumes a paused filter.
    resume() {
      this._paused = false;
      if (hasSubscriptions(this)) this._attach();
      return this;
    }

    _attach() {
      if (!this._attached) {
        this._attached = true;
        spoon._register(this);
      }
    }

    _detach() {
      if (this._attached) {
        this._attached = false;
        spoon._unregister(this);
      }
    }

    _deliver(event, note) {
      if (this._paused || !this.isNotificationAllowed(note)) return;
      const callbacks = this._subscriptions[event] ? this._subscriptions[event].slice() : [];
      for (const callback of callbacks) {
        try {
          callback(note, note.appName, event);
        } catch (e) {
          spoon.logger.e(e && e.stack ? e.stack : String(e));
        }
      }
    }
  }

  // Event: a notification was first seen.
  Filter.delivered = "delivered";
  // Event: a notification is now shown in Notification Center.
  Filter.listed = "listed";

  // Matches v1's Notification.filter.new(arg); `new Filter(arg)` also works.
  Filter.new = (arg) => new Filter(arg);

  Filter.default = new Filter(true);

  return Filter;
};
