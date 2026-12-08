// Decodes bplist00 binary plists, including NSKeyedArchiver-encoded ones (the
// usda/uncc/unicon fields in a notification request). hs.plist's binary-plist
// support only covers whole files, not in-memory blobs, so every such blob in
// this Spoon -- archiver-encoded or not -- goes through decodeRaw() below
// instead.

const NS_DATE_EPOCH = 978307200;

function readUInt(view, pos, size) {
  let value = 0;
  for (let i = 0; i < size; i++) value = value * 256 + view.getUint8(pos + i);
  return value;
}

function asciiToString(bytes) {
  const chars = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) chars[i] = String.fromCharCode(bytes[i]);
  return chars.join("");
}

function utf16beToUtf8(bytes) {
  const chars = [];
  let i = 0;
  while (i <= bytes.length - 2) {
    const unit = (bytes[i] << 8) | bytes[i + 1];
    i += 2;
    let codepoint = unit;
    if (unit >= 0xd800 && unit <= 0xdbff && i <= bytes.length - 2) {
      const low = (bytes[i] << 8) | bytes[i + 1];
      if (low >= 0xdc00 && low <= 0xdfff) {
        codepoint = ((unit - 0xd800) << 10) + (low - 0xdc00) + 0x10000;
        i += 2;
      }
    }
    chars.push(String.fromCodePoint(codepoint));
  }
  return chars.join("");
}

function formatUUID(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length !== 16) return null;
  let hex = "";
  for (let i = 0; i < 16; i++) hex += bytes[i].toString(16).padStart(2, "0");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20, 32)].join("-");
}

// Parses the bplist00 container into a plain JS value tree. Every array/dict
// element is a structural object-reference in this format, and is resolved
// transparently here; a CFKeyedArchiverUID value (marker 0x8) is not a
// structural reference but an archiver-level one, so it is left as a tagged
// {__uid: n} object for the caller to resolve. UID n addresses $objects by
// array position directly (0-indexed), matching JS array indexing exactly --
// no offset adjustment is needed here, unlike in a 1-indexed language.
function decodeRaw(bytes) {
  if (bytes.length < 40 || asciiToString(bytes.slice(0, 8)) !== "bplist00") {
    throw new Error("not a bplist00 file");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const trailerStart = bytes.length - 32;
  const offsetIntSize = view.getUint8(trailerStart + 6);
  const objectRefSize = view.getUint8(trailerStart + 7);
  const numObjects = readUInt(view, trailerStart + 8, 8);
  const topObject = readUInt(view, trailerStart + 16, 8);
  const offsetTableOffset = readUInt(view, trailerStart + 24, 8);

  const offsetTable = [];
  for (let i = 0; i < numObjects; i++) {
    offsetTable[i] = readUInt(view, offsetTableOffset + i * offsetIntSize, offsetIntSize);
  }

  const cache = new Map();

  function readCountAt(pos, nnnn) {
    if (nnnn !== 0x0f) return [nnnn, pos];
    const marker = view.getUint8(pos);
    const size = 1 << (marker & 0x0f);
    return [readUInt(view, pos + 1, size), pos + 1 + size];
  }

  function readRefs(pos, count, refSize) {
    const refs = [];
    for (let i = 0; i < count; i++) refs[i] = readUInt(view, pos + i * refSize, refSize);
    return refs;
  }

  function decodeObject(objNum) {
    if (cache.has(objNum)) return cache.get(objNum);
    const offset = offsetTable[objNum];
    if (offset === undefined) return null;
    const markerPos = offset;
    const marker = view.getUint8(markerPos);
    const high = marker >> 4;
    const low = marker & 0x0f;
    const pos = markerPos + 1;
    let value;

    if (high === 0x0) {
      if (marker === 0x09) value = true;
      else if (marker === 0x08) value = false;
      else value = null;
    } else if (high === 0x1) {
      value = readUInt(view, pos, 1 << low);
    } else if (high === 0x2) {
      const size = 1 << low;
      value = size === 8 ? view.getFloat64(pos, false) : view.getFloat32(pos, false);
    } else if (high === 0x3) {
      value = view.getFloat64(pos, false) + NS_DATE_EPOCH;
    } else if (high === 0x4) {
      const [count, dpos] = readCountAt(pos, low);
      value = bytes.slice(dpos, dpos + count);
    } else if (high === 0x5) {
      const [count, dpos] = readCountAt(pos, low);
      value = asciiToString(bytes.slice(dpos, dpos + count));
    } else if (high === 0x6) {
      const [count, dpos] = readCountAt(pos, low);
      value = utf16beToUtf8(bytes.slice(dpos, dpos + count * 2));
    } else if (high === 0x8) {
      value = { __uid: readUInt(view, pos, low + 1) };
    } else if (high === 0xa || high === 0xb || high === 0xc) {
      const [count, rpos] = readCountAt(pos, low);
      const refs = readRefs(rpos, count, objectRefSize);
      value = [];
      cache.set(objNum, value);
      for (let i = 0; i < count; i++) value[i] = decodeObject(refs[i]);
    } else if (high === 0xd) {
      const [count, rpos] = readCountAt(pos, low);
      const keyRefs = readRefs(rpos, count, objectRefSize);
      const valRefs = readRefs(rpos + count * objectRefSize, count, objectRefSize);
      value = {};
      cache.set(objNum, value);
      for (let i = 0; i < count; i++) value[decodeObject(keyRefs[i])] = decodeObject(valRefs[i]);
    } else {
      value = null;
    }

    cache.set(objNum, value);
    return value;
  }

  return decodeObject(topObject);
}

// Resolves an NSKeyedArchiver object graph (as produced by decodeRaw) into
// plain JS values, following every {__uid: n} reference against $objects and
// reconstructing well-known Foundation classes. Anything else is returned as
// its fields plus a $class name, so unrecognized types are still inspectable
// rather than dropped.
function resolveArchive(outer) {
  const objects = outer["$objects"];
  if (!Array.isArray(objects)) throw new Error("missing $objects");
  const RESOLVING = Symbol("resolving");
  const resolved = new Map();
  let resolve, resolveObject;

  function resolveTable(value) {
    if (Array.isArray(value)) return value.map(resolve);
    const out = {};
    for (const key of Object.keys(value || {})) out[key] = resolve(value[key]);
    return out;
  }

  function className(classRef) {
    if (classRef === null || typeof classRef !== "object" || classRef.__uid === undefined) return null;
    const info = objects[classRef.__uid];
    return info && typeof info === "object" ? info["$classname"] || null : null;
  }

  resolveObject = function (obj) {
    if (obj === null || typeof obj !== "object") return obj;

    const cls = className(obj["$class"]);
    if (cls === null) return resolveTable(obj);

    const fields = {};
    for (const key of Object.keys(obj)) if (key !== "$class") fields[key] = obj[key];

    if (cls === "NSDictionary" || cls === "NSMutableDictionary") {
      const keys = resolveTable(fields["NS.keys"] || []);
      const values = resolveTable(fields["NS.objects"] || []);
      const out = {};
      for (let i = 0; i < keys.length; i++) out[keys[i]] = values[i];
      return out;
    } else if (["NSArray", "NSMutableArray", "NSSet", "NSMutableSet", "NSOrderedSet"].includes(cls)) {
      return resolveTable(fields["NS.objects"] || []);
    } else if ((cls === "NSString" || cls === "NSMutableString") && fields["NS.string"] !== undefined) {
      return resolve(fields["NS.string"]);
    } else if (cls === "NSUUID" && fields["NS.uuidbytes"] !== undefined) {
      return formatUUID(resolve(fields["NS.uuidbytes"]));
    } else if (cls === "NSDate" && fields["NS.time"] !== undefined) {
      return { $class: cls, secondsSince2001: resolve(fields["NS.time"]) };
    } else {
      const out = resolveTable(fields);
      out.$class = cls;
      return out;
    }
  };

  resolve = function (value) {
    if (value === null || typeof value !== "object") return value;
    if (value.__uid === undefined) return resolveTable(value);

    const idx = value.__uid;
    if (idx === 0) return null;
    if (resolved.has(idx)) {
      const existing = resolved.get(idx);
      return existing === RESOLVING ? null : existing;
    }
    resolved.set(idx, RESOLVING);
    const result = resolveObject(objects[idx]);
    resolved.set(idx, result);
    return result;
  };

  const top = outer["$top"];
  let root = null;
  if (top && typeof top === "object") {
    root = top.root !== undefined ? top.root : Object.values(top)[0];
  }
  return resolve(root);
}

// decodeKeyedArchive(bytes) -> value
// Decodes a binary-plist NSKeyedArchiver blob, such as a notification
// request's usda, uncc, or unicon field, into plain JS values. Throws on
// malformed input or if the blob isn't an NSKeyedArchiver plist.
function decodeKeyedArchive(bytes) {
  const outer = decodeRaw(bytes);
  if (typeof outer !== "object" || outer === null || outer["$archiver"] !== "NSKeyedArchiver") {
    throw new Error("not an NSKeyedArchiver plist");
  }
  return resolveArchive(outer);
}

module.exports = { decodeRaw, decodeKeyedArchive };
