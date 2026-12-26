/*
 * Cinemana webOS 5 — Two-Tier Local Cache (In-Memory LRU Map + IndexedDB with TTL & SWR)
 * Replicates Android Room DB + Fresco caching for instant 0ms Home & Details rendering
 * while silently refreshing stale entries in the background.
 * Strictly Chromium 68 / ES5 compatible.
 */
(function (global) {
  'use strict';

  var DB_NAME = 'cinemana_webos5_cache_v1';
  var DB_VERSION = 1;
  var STORE_NAME = 'entries';
  var MAX_MEM_ENTRIES = 36;

  var memMap = typeof Map !== 'undefined' ? new Map() : null;
  var memObj = {};
  var memKeys = [];

  var dbInstance = null;
  var dbFailed = false;
  var dbWaiters = [];

  function memGet(key) {
    if (memMap) {
      if (!memMap.has(key)) return null;
      var val = memMap.get(key);
      // Touch LRU: move to most-recently-used position
      memMap.delete(key);
      memMap.set(key, val);
      return val;
    }
    if (!memObj.hasOwnProperty(key)) return null;
    return memObj[key];
  }

  function memSet(key, entry) {
    if (memMap) {
      if (memMap.has(key)) memMap.delete(key);
      memMap.set(key, entry);
      if (memMap.size > MAX_MEM_ENTRIES) {
        var oldestKey = memMap.keys().next().value;
        memMap.delete(oldestKey);
      }
      return;
    }
    if (!memObj.hasOwnProperty(key)) {
      memKeys.push(key);
      if (memKeys.length > MAX_MEM_ENTRIES) {
        var oldK = memKeys.shift();
        delete memObj[oldK];
      }
    }
    memObj[key] = entry;
  }

  function memDelete(key) {
    if (memMap) memMap.delete(key);
    else delete memObj[key];
  }

  function memClear() {
    if (memMap) memMap.clear();
    memObj = {};
    memKeys = [];
  }

  var pruneScheduled = false;
  var pruneRunning = false;

  function isValidEntry(entry) {
    return Boolean(
      entry &&
      typeof entry === 'object' &&
      typeof entry.ts === 'number' &&
      isFinite(entry.ts) &&
      entry.ts > 0 &&
      typeof entry.data !== 'undefined' &&
      entry.data !== null
    );
  }

  function pruneExpiredIdb(onDone) {
    if (pruneRunning || !dbInstance) {
      if (onDone) onDone();
      return;
    }
    pruneRunning = true;
    try {
      var tx = dbInstance.transaction(STORE_NAME, 'readwrite');
      var store = tx.objectStore(STORE_NAME);
      var req = store.openCursor();
      var now = Date.now();
      req.onsuccess = function (ev) {
        var cursor = ev.target.result;
        if (!cursor) {
          pruneRunning = false;
          if (onDone) onDone();
          return;
        }
        var val = cursor.value;
        var maxAge = (val && typeof val.staleMs === 'number' && val.staleMs > 0) ? val.staleMs : 21600000;
        if (!isValidEntry(val) || (now - val.ts) > maxAge) {
          try { cursor.delete(); } catch (e) {}
        }
        try { cursor.continue(); } catch (e2) {
          pruneRunning = false;
          if (onDone) onDone();
        }
      };
      req.onerror = function () {
        pruneRunning = false;
        if (onDone) onDone();
      };
    } catch (e) {
      pruneRunning = false;
      if (onDone) onDone();
    }
  }

  function openDb(cb) {
    if (dbInstance) { cb(dbInstance); return; }
    if (dbFailed || typeof global.indexedDB === 'undefined') { cb(null); return; }

    dbWaiters.push(cb);
    if (dbWaiters.length > 1) return;

    function flush(db) {
      var list = dbWaiters.slice();
      dbWaiters = [];
      for (var i = 0; i < list.length; i++) {
        try { list[i](db); } catch (e) {}
      }
    }

    try {
      var req = global.indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = function (ev) {
        dbInstance = ev.target.result;
        dbInstance.onversionchange = function () {
          try { dbInstance.close(); } catch (e) {}
          dbInstance = null;
        };
        flush(dbInstance);
        // Gentle one-time cleanup of expired IndexedDB entries after startup settles
        if (!pruneScheduled) {
          pruneScheduled = true;
          setTimeout(function () { pruneExpiredIdb(); }, 12000);
        }
      };
      req.onerror = function () {
        dbFailed = true;
        flush(null);
      };
      req.onblocked = function () {
        dbFailed = true;
        flush(null);
      };
    } catch (e) {
      dbFailed = true;
      flush(null);
    }
  }

  function idbGet(key, cb) {
    openDb(function (db) {
      if (!db) { cb(null); return; }
      try {
        var tx = db.transaction(STORE_NAME, 'readonly');
        var store = tx.objectStore(STORE_NAME);
        var req = store.get(key);
        req.onsuccess = function () {
          var res = req.result || null;
          if (res && !isValidEntry(res)) {
            idbDelete(key);
            cb(null);
            return;
          }
          cb(res);
        };
        req.onerror = function () { cb(null); };
      } catch (e) {
        cb(null);
      }
    });
  }

  function idbPut(entry, isRetry) {
    openDb(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        var req = tx.objectStore(STORE_NAME).put(entry);
        req.onerror = function (ev) {
          var err = ev && ev.target && ev.target.error;
          if (!isRetry && err && (err.name === 'QuotaExceededError' || err.code === 22)) {
            pruneExpiredIdb(function () { idbPut(entry, true); });
          }
        };
      } catch (e) {
        if (!isRetry && e && (e.name === 'QuotaExceededError' || e.code === 22)) {
          pruneExpiredIdb(function () { idbPut(entry, true); });
        }
      }
    });
  }

  function idbDelete(key) {
    openDb(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(key);
      } catch (e) {}
    });
  }

  function idbClear() {
    openDb(function (db) {
      if (!db) return;
      try {
        var tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).clear();
      } catch (e) {}
    });
  }

  function evaluateEntry(entry, freshMs, staleMs) {
    if (!isValidEntry(entry)) return null;
    var age = Date.now() - entry.ts;
    if (age < 0) age = 0;
    var maxAge = typeof staleMs === 'number' ? staleMs : (entry.staleMs || 21600000);
    var freshAge = typeof freshMs === 'number' ? freshMs : (entry.freshMs || 300000);
    if (age > maxAge) return null;
    return {
      data: entry.data,
      ts: entry.ts,
      fresh: age <= freshAge,
      stale: age > freshAge
    };
  }

  var Cache = {
    /*
     * Synchronous Memory LRU lookup (0ms)
     */
    getMemory: function (key, freshMs, staleMs) {
      var entry = memGet(key);
      var ev = evaluateEntry(entry, freshMs, staleMs);
      if (!ev && entry) memDelete(key);
      return ev;
    },

    /*
     * Two-tier lookup: Memory LRU first (sync), then IndexedDB (async).
     * Calls cb(hitOrNull) where hit = { data, ts, fresh, stale }.
     */
    get: function (key, opts, cb) {
      var options = opts || {};
      var freshMs = options.freshMs;
      var staleMs = options.staleMs;

      var memHit = this.getMemory(key, freshMs, staleMs);
      if (memHit) {
        cb(memHit);
        return;
      }

      if (options.memoryOnly) {
        cb(null);
        return;
      }

      idbGet(key, function (entry) {
        var evaluated = evaluateEntry(entry, freshMs, staleMs);
        if (evaluated) {
          memSet(key, entry);
          cb(evaluated);
        } else {
          if (entry) idbDelete(key);
          cb(null);
        }
      });
    },

    set: function (key, data, opts) {
      if (typeof data === 'undefined' || data === null) return;
      var options = opts || {};
      var now = Date.now();
      var existing = memGet(key);
      if (existing && typeof existing.ts === 'number' && existing.ts > now) {
        return;
      }
      var entry = {
        key: key,
        data: data,
        ts: now,
        freshMs: typeof options.freshMs === 'number' ? options.freshMs : 300000,
        staleMs: typeof options.staleMs === 'number' ? options.staleMs : 21600000
      };
      memSet(key, entry);
      if (!options.memoryOnly) {
        idbPut(entry, false);
      }
    },

    remove: function (key) {
      memDelete(key);
      idbDelete(key);
    },

    clear: function () {
      memClear();
      idbClear();
    },

    getMemoryValues: function () {
      var out = [];
      if (memMap) {
        memMap.forEach(function (entry) {
          if (entry && entry.data) out.push(entry.data);
        });
      } else {
        for (var i = 0; i < memKeys.length; i++) {
          var e = memObj[memKeys[i]];
          if (e && e.data) out.push(e.data);
        }
      }
      return out;
    }
  };

  // Pre-warm IndexedDB handle immediately on app boot
  openDb(function () {});

  global.CinemanaCache = Cache;
})(typeof window !== 'undefined' ? window : globalThis);
