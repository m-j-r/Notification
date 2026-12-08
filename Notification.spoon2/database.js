const SEPARATOR = "\t";
const LIGHT_QUERY =
  "select hex(r.uuid), a.identifier, r.delivered_date, r.presented from record r join app a on a.app_id = r.app_id;";
const AUTH_REQUIRED = 1;
const DESTRUCTIVE = 2;
const FOREGROUND = 4;

function trim(value) {
  return value.replace(/\s+$/, "");
}

function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  return bytes;
}

function dashed(hex) {
  hex = hex.toLowerCase();
  if (hex.length !== 32) return hex;
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

// A text field is sometimes a plain string, sometimes a [format, text] pair.
function text(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    if (typeof value[1] === "string") return value[1];
    for (const item of value) if (typeof item === "string") return item;
  }
  return "";
}

function decodeActions(category) {
  const actions = [];
  for (const action of category.acts || []) {
    const options = Number.isInteger(action.op) ? action.op : 0;
    const entry = {
      id: String(action.id),
      title: text(action.ti),
      authRequired: (options & AUTH_REQUIRED) !== 0,
      destructive: (options & DESTRUCTIVE) !== 0,
      foreground: (options & FOREGROUND) !== 0,
      textInput: action.st === 1,
    };
    if (entry.textInput) {
      entry.buttonTitle = text(action.tia);
      entry.placeholder = text(action.tip);
    }
    actions.push(entry);
  }
  return actions;
}

function decodeAttachments(request) {
  const attachments = [];
  const raw = request.atta;
  delete request.atta;
  for (const item of Array.isArray(raw) ? raw : []) {
    if (item && typeof item === "object") {
      attachments.push({
        id: typeof item.id === "string" ? item.id : "",
        type: typeof item.uti === "string" ? item.uti : undefined,
        path: typeof item.pat === "string" ? item.pat : undefined,
      });
    }
  }
  return attachments;
}

function decodeArchiveField(archive, request, key) {
  const raw = request[key];
  delete request[key];
  if (!(raw instanceof Uint8Array) || raw.length === 0) return undefined;
  try {
    return archive.decodeKeyedArchive(raw);
  } catch (e) {
    return undefined;
  }
}

class Database {
  constructor(config) {
    this.config = config;
    this.cache = new Map();
    this.categories = {};
    this.listeners = [];
    this.readyCallbacks = [];
    this.generation = 0;
    this.running = false;
    this.ready = false;
    this.checking = false;
    this.dirty = false;
  }

  isRunning() {
    return this.running;
  }

  isReady() {
    return this.ready;
  }

  addListener(listener) {
    this.listeners.push(listener);
  }

  removeListener(listener) {
    const index = this.listeners.indexOf(listener);
    if (index !== -1) this.listeners.splice(index, 1);
  }

  whenReady(callback) {
    if (this.ready) callback();
    else this.readyCallbacks.push(callback);
  }

  notifications() {
    const notes = Array.from(this.cache.values()).map((entry) => entry.note);
    notes.sort((a, b) => b.deliveredAt - a.deliveredAt);
    return notes;
  }

  _guarded(fn, ...args) {
    try {
      fn(...args);
    } catch (e) {
      this.config.logger.e(e && e.stack ? e.stack : String(e));
    }
  }

  _emit(event, note) {
    const snapshot = this.listeners.slice();
    for (const listener of snapshot) this._guarded(listener, event, note);
  }

  // Runs sqlite3 and resolves with its parsed rows. Unlike hs.task.runAsync(),
  // this keeps a handle on the task (this.queryTask) so stop() can terminate
  // an in-flight query immediately instead of letting it run to completion.
  _query(sql) {
    return new Promise((resolve, reject) => {
      let out = "";
      let err = "";
      const task = hs.task.create(
        this.config.sqlite3Path,
        ["-readonly", "-separator", SEPARATOR, this.config.databasePath, sql],
        (code) => {
          this.queryTask = null;
          if (code === 0) resolve(out);
          else reject(new Error(trim(err) || `sqlite3 exited with status ${code}`));
        },
        undefined,
        (stream, data) => {
          if (stream === "stdout") out += data;
          else err += data;
        }
      );
      this.queryTask = task;
      if (!(task && task.start())) {
        this.queryTask = null;
        reject(new Error(`unable to start ${this.config.sqlite3Path}`));
      }
    }).then((stdout) => {
      if (stdout === "") return [];
      return stdout.replace(/\n$/, "").split("\n").map((line) => line.split(SEPARATOR));
    });
  }

  _decode(payloadHex) {
    let payload = null;
    if (payloadHex) {
      try {
        payload = this.config.archive.decodeRaw(hexToBytes(payloadHex));
      } catch (e) {
        payload = null;
      }
    }
    const request =
      payload && typeof payload === "object" && typeof payload.req === "object" && payload.req !== null
        ? payload.req
        : {};
    return [payload, request];
  }

  _note(hex, info, payload, request) {
    const attachments = decodeAttachments(request);
    const category = typeof request.cate === "string" && request.cate !== "" ? request.cate : undefined;
    const known = this.categories[info.bundle];
    const userData = decodeArchiveField(this.config.archive, request, "usda");
    const communicationContext = decodeArchiveField(this.config.archive, request, "uncc");
    const icon = decodeArchiveField(this.config.archive, request, "unicon");
    return {
      id: dashed(hex),
      bundleID: info.bundle,
      appName: this.config.resolveApp(info.bundle),
      title: text(request.titl),
      subtitle: text(request.subt),
      body: text(request.body),
      deliveredAt: info.delivered + this.config.epochOffset,
      category,
      actions: (category && known && known[category]) || [],
      attachments,
      userData,
      communicationContext,
      icon,
      listed: info.presented,
      silenced: this.config.resolveSilenced(info.bundle),
      payload,
    };
  }

  _armFuture(seconds) {
    if (this.futureTimer) {
      this.futureTimer.stop();
      this.futureTimer = null;
    }
    if (seconds !== undefined && seconds !== null && this.running) {
      this.futureTimer = hs.timer.doAfter(seconds + 0.5, () => {
        this.futureTimer = null;
        this.check();
      });
    }
  }

  _publish(added, flipped) {
    added.sort((a, b) => a.deliveredAt - b.deliveredAt);
    if (!this.ready) {
      this.ready = true;
      const callbacks = this.readyCallbacks;
      this.readyCallbacks = [];
      for (const callback of callbacks) this._guarded(callback);
    } else {
      for (const note of added) {
        this._emit("delivered", note);
        if (note.listed) this._emit("listed", note);
      }
      for (const note of flipped) this._emit("listed", note);
    }
  }

  async _diff(rows) {
    const now = this.config.now() - this.config.epochOffset;
    const current = {};
    let earliestFuture;
    for (const fields of rows) {
      const delivered = parseFloat(fields[2]) || 0;
      if (delivered > now) {
        earliestFuture = earliestFuture === undefined ? delivered : Math.min(earliestFuture, delivered);
      } else {
        current[fields[0]] = { bundle: fields[1], delivered, presented: fields[3] === "1" };
      }
    }
    this._armFuture(earliestFuture !== undefined ? earliestFuture - now : null);

    const fresh = [];
    const flipped = [];
    for (const hex of Object.keys(current)) {
      const info = current[hex];
      const entry = this.cache.get(hex);
      if (!entry) {
        fresh.push(hex);
      } else if (info.presented && !entry.note.listed) {
        entry.note.listed = true;
        flipped.push(entry.note);
      } else if (!info.presented) {
        entry.note.listed = false;
      }
    }
    for (const hex of Array.from(this.cache.keys())) {
      if (!(hex in current)) this.cache.delete(hex);
    }

    if (fresh.length === 0) return this._publish([], flipped);

    const quoted = fresh.map((hex) => `'${hex}'`);
    const sql = `select hex(r.uuid), hex(r.data) from record r where hex(r.uuid) in (${quoted.join(",")});`;
    let payloadRows;
    try {
      payloadRows = await this._query(sql);
    } catch (e) {
      this.config.logger.e(e.message);
      return;
    }

    const decoded = [];
    const bundles = {};
    for (const fields of payloadRows) {
      const info = current[fields[0]];
      if (info && !this.cache.has(fields[0])) {
        const [payload, request] = this._decode(fields[1]);
        decoded.push({ hex: fields[0], info, payload, request });
        if (typeof request.cate === "string" && request.cate !== "") bundles[info.bundle] = true;
      }
    }

    await this._loadCategories(bundles);

    const added = [];
    for (const item of decoded) {
      if (!this.cache.has(item.hex)) {
        const note = this._note(item.hex, item.info, item.payload, item.request);
        this.cache.set(item.hex, { note });
        added.push(note);
      }
    }
    this._publish(added, flipped);
  }

  async _loadCategories(bundles) {
    const generation = this.generation;
    const names = Object.keys(bundles);
    if (names.length === 0) return;
    const quoted = names.map((bundle) => `'${bundle.replace(/'/g, "''")}'`);
    const sql = `select a.identifier, hex(c.categories) from categories c join app a on a.app_id = c.app_id where a.identifier in (${quoted.join(",")});`;
    let rows;
    try {
      rows = await this._query(sql);
    } catch (e) {
      if (generation !== this.generation) return;
      this.config.logger.e(e.message);
      return;
    }
    if (generation !== this.generation) return;
    for (const fields of rows) {
      let list = null;
      if (fields[1] !== "") {
        try {
          list = this.config.archive.decodeRaw(hexToBytes(fields[1]));
        } catch (e) {
          list = null;
        }
      }
      const byId = {};
      for (const category of Array.isArray(list) ? list : []) {
        if (category && typeof category === "object" && typeof category.id === "string") {
          byId[category.id] = decodeActions(category);
        }
      }
      this.categories[fields[0]] = byId;
    }
  }

  _checkFinished(generation, err) {
    if (generation !== this.generation) return;
    this.checking = false;
    if (err) this.config.logger.e(err);
    if (this.dirty) {
      this.dirty = false;
      this.check();
    }
  }

  async check() {
    if (!this.running) return;
    if (this.checking) {
      this.dirty = true;
      return;
    }
    this.checking = true;
    const generation = this.generation;
    let rows;
    try {
      rows = await this._query(LIGHT_QUERY);
    } catch (e) {
      return this._checkFinished(generation, e.message);
    }
    if (generation !== this.generation) return;
    await this._diff(rows);
    this._checkFinished(generation);
  }

  _schedule() {
    if (this.debounceTimer) this.debounceTimer.stop();
    this.debounceTimer = hs.timer.doAfter(this.config.debounce, () => {
      this.debounceTimer = null;
      this.check();
    });
  }

  _helperOutput(generation, stream, data) {
    if (generation !== this.generation) return;
    if (stream === "stderr") {
      this.helperError = (this.helperError || "") + data;
      return;
    }
    for (const line of data.split("\n")) {
      if (line === "watching") {
        this.backoff = null;
        this._schedule();
      } else if (line === "change") {
        this._schedule();
      }
    }
  }

  _helperExited(generation, code, stderr) {
    if (generation !== this.generation || !this.running) return;
    this.helperTask = null;
    const message = trim(this.helperError || stderr || "");
    this.helperError = null;
    let delay;
    if (code === 3) {
      delay = 0.3;
    } else {
      delay = this.backoff || 1;
      this.backoff = Math.min(delay * 2, 30);
      const detail = message !== "" ? `: ${message}` : "";
      this.config.logger.w(`change watcher exited (${code})${detail}; restarting in ${delay}s`);
    }
    this.restartTimer = hs.timer.doAfter(delay, () => {
      this.restartTimer = null;
      this._startHelper();
    });
  }

  _startHelper() {
    if (!this.running) return;
    const generation = this.generation;
    this.helperTask = hs.task.create(
      this.config.helperPath,
      [`${this.config.databasePath}-wal`],
      (code, reason, error) => this._helperExited(generation, code, trim(error || "")),
      undefined,
      (stream, data) => this._helperOutput(generation, stream, data)
    );
    if (!(this.helperTask && this.helperTask.start())) {
      this.helperTask = null;
      this.config.logger.e(`unable to start the change watcher at ${this.config.helperPath}`);
      this._helperExited(generation, -1, "");
    }
  }

  start() {
    if (this.running) return this;
    this.running = true;
    this.generation++;
    this.backoff = null;
    this._startHelper();
    this.check();
    return this;
  }

  stop() {
    this.running = false;
    this.generation++;
    for (const name of ["debounceTimer", "futureTimer", "restartTimer"]) {
      if (this[name]) {
        this[name].stop();
        this[name] = null;
      }
    }
    if (this.helperTask) {
      this.helperTask.terminate();
      this.helperTask = null;
    }
    if (this.queryTask) {
      this.queryTask.terminate();
      this.queryTask = null;
    }
    this.checking = false;
    this.dirty = false;
    this.ready = false;
    this.cache = new Map();
    this.categories = {};
    this.readyCallbacks = [];
    return this;
  }
}

module.exports = Database;
