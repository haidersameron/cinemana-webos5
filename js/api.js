/*
 * Cinemana Official Android-Parity API Client for LG webOS 5 (v3.0)
 *
 * Optimizations mirrored from decompiled Android `cinemana` architecture:
 *  - Direct `/api/android/` JSON endpoints (zero proxy overhead; direct CDN streams)
 *  - Two-tier In-Memory LRU + IndexedDB caching with Stale-While-Revalidate (SWR)
 *  - Group-based request cancellation (aborts stale XHRs on rapid TV remote navigation)
 *  - Parallelized Promise.allSettled bundle fetchers for Home & Detail pages
 *  - Signed CDN URL Expiry Guard (120s window on `Expires` query param for `transcoddedFiles`)
 *  - Background `prefetchPlayback(videoId)` triggered on Detail open / Play focus / Episode focus
 *  - Unified Android `SkippingDurationsApi` + `IntroSkippingApi` parsing
 *
 * Strictly Chromium 68 / ES5 compatible.
 */
(function (global) {
  'use strict';

  var Utils = global.CinemanaUtils;
  var Storage = global.CinemanaStorage;
  var Cache = global.CinemanaCache;
  var Demo = global.CinemanaDemoData;

  var activeSource = 'live'; // 'live' | 'demo'
  var connectionState = 'live'; // 'live' | 'cached' | 'demo'
  var hasConfirmedLive = false;
  var fallbackNotified = false;

  // Lightweight Auto-mode Live recovery with exponential backoff (15s -> 30s -> 60s -> 120s)
  var RECOVERY_INITIAL_MS = 15000;
  var RECOVERY_MAX_MS = 120000;
  var recoveryBackoffMs = RECOVERY_INITIAL_MS;
  var nextRecoveryAt = 0;
  var recoveryProbeInflight = false;

  // Per-cache-key monotonic sequence to prevent older slow responses overwriting newer cache entries
  var cacheWriteSeq = {};

  // Track active XHR handles by navigation group so rapid remote nav cancels stale calls
  var activeGroups = {}; // groupName -> Array<{ abort: fn }>

  // In-memory stream cache ONLY (never IndexedDB) protected by 120s Signed URL Expiry Guard
  var streamCache = {}; // videoId -> { files: Array, ts: number }
  var STREAM_FALLBACK_MAX_AGE = 900000; // 15 min fallback if a stream URL has no Expires param
  var EXPIRY_MARGIN_SEC = 120;

  // In-flight deduplication map for identical concurrent URLs
  var inflightUrls = {}; // url -> Array<callback>

  // TTL presets (freshMs = serve without revalidation; staleMs = serve stale + revalidate silently)
  var TTL = {
    HOME:     { freshMs: 300000,  staleMs: 21600000 }, // 5 min fresh / 6 hr stale
    CATS:     { freshMs: 1800000, staleMs: 86400000 }, // 30 min fresh / 24 hr stale
    BROWSE:   { freshMs: 180000,  staleMs: 7200000  }, // 3 min fresh / 2 hr stale
    DETAIL:   { freshMs: 600000,  staleMs: 43200000 }, // 10 min fresh / 12 hr stale
    SEASONS:  { freshMs: 600000,  staleMs: 43200000 }, // 10 min fresh / 12 hr stale
    RELATED:  { freshMs: 600000,  staleMs: 43200000 }, // 10 min fresh / 12 hr stale
    SUBS:     { freshMs: 1800000, staleMs: 43200000 }, // 30 min fresh / 12 hr stale
    SKIP:     { freshMs: 1800000, staleMs: 43200000 }, // 30 min fresh / 12 hr stale
    SEARCH:   { freshMs: 120000,  staleMs: 600000, memoryOnly: true }
  };

  var HOST_CC = 'https://cinemana.shabakaty.cc/api/android/';
  var HOST_COM = 'https://cinemana.shabakaty.com/api/android/';
  var HOST_FAILOVER_COOLDOWN_MS = 30000;
  var lastHostFailoverFailAt = 0;
  var lastPrefetchId = null;

  function getBase() {
    var settings = Storage.getSettings();
    var base = String(settings.apiBase || HOST_CC).trim();
    if (!/^https?:\/\/[a-z0-9.-]+\//i.test(base)) {
      base = HOST_CC;
    }
    if (base.charAt(base.length - 1) !== '/') base += '/';
    return base;
  }

  function getAlternateUrl(url) {
    if (!url) return null;
    if (url.indexOf('cinemana.shabakaty.cc') !== -1) {
      return url.replace('cinemana.shabakaty.cc', 'cinemana.shabakaty.com');
    }
    if (url.indexOf('cinemana.shabakaty.com') !== -1) {
      return url.replace('cinemana.shabakaty.com', 'cinemana.shabakaty.cc');
    }
    return null;
  }

  function getLevel() {
    var settings = Storage.getSettings();
    return settings.parentalLevel || '0';
  }

  function getMode() {
    var settings = Storage.getSettings();
    return settings.mode || 'live';
  }

  function nextCacheSeq(cacheKey) {
    var n = (cacheWriteSeq[cacheKey] || 0) + 1;
    cacheWriteSeq[cacheKey] = n;
    return n;
  }

  function isLatestCacheSeq(cacheKey, seq) {
    return seq >= (cacheWriteSeq[cacheKey] || 0);
  }

  function markLiveSuccess() {
    var wasDemo = (activeSource === 'demo' || connectionState === 'demo');
    activeSource = 'live';
    connectionState = 'live';
    hasConfirmedLive = true;
    fallbackNotified = false;
    recoveryBackoffMs = RECOVERY_INITIAL_MS;
    nextRecoveryAt = 0;
    if (wasDemo && typeof global.CinemanaOnLiveRecovered === 'function') {
      try { global.CinemanaOnLiveRecovered(); } catch (e) {}
    }
  }

  function shouldUseDemoImmediately() {
    var mode = getMode();
    if (mode === 'demo') {
      activeSource = 'demo';
      connectionState = 'demo';
      return true;
    }
    if (mode === 'auto' && activeSource === 'demo') {
      // Allow a Live retry once the exponential backoff cooldown has elapsed
      if (Date.now() < nextRecoveryAt) {
        return true;
      }
      // Advance nextRecoveryAt immediately so concurrent calls don't stampede while probing
      nextRecoveryAt = Date.now() + recoveryBackoffMs;
      return false;
    }
    return false;
  }

  function registerHandle(group, handle) {
    if (!group || !handle) return;
    if (!activeGroups[group]) activeGroups[group] = [];
    activeGroups[group].push(handle);
  }

  function unregisterHandle(group, handle) {
    if (!group || !handle || !activeGroups[group]) return;
    var arr = activeGroups[group];
    var idx = arr.indexOf(handle);
    if (idx >= 0) arr.splice(idx, 1);
  }

  function cancelGroup(group) {
    if (!group || !activeGroups[group]) return;
    var arr = activeGroups[group];
    activeGroups[group] = [];
    for (var i = 0; i < arr.length; i++) {
      try { arr[i].abort(); } catch (e) {}
    }
  }

  function cancelBrowsing() {
    cancelGroup('home');
    cancelGroup('browse');
    cancelGroup('search');
    cancelGroup('detail');
    cancelGroup('prefetch');
    lastPrefetchId = null;
  }

  function cancelAll() {
    for (var g in activeGroups) {
      if (activeGroups.hasOwnProperty(g)) {
        cancelGroup(g);
      }
    }
  }

  function fetchLiveJson(url, opts, cb) {
    var options = opts || {};
    var group = options.group || null;
    var timeout = typeof options.timeout === 'number' ? options.timeout : 4500;

    // Deduplicate concurrent identical requests when not bound to an abortable group
    if (!group && inflightUrls[url]) {
      inflightUrls[url].push(cb);
      return null;
    }
    if (!group) {
      inflightUrls[url] = [cb];
    }

    var aborted = false;
    var activeInner = null;
    var wrapperHandle = {
      abort: function () {
        aborted = true;
        if (activeInner && typeof activeInner.abort === 'function') {
          try { activeInner.abort(); } catch (e) {}
        }
      }
    };

    function finish(err, data) {
      unregisterHandle(group, wrapperHandle);
      if (aborted) return;
      if (!err && data) {
        markLiveSuccess();
      }
      if (!group) {
        var waiters = inflightUrls[url] || [];
        delete inflightUrls[url];
        for (var i = 0; i < waiters.length; i++) {
          try { waiters[i](err, data); } catch (e) {}
        }
      } else {
        cb(err, data);
      }
    }

    activeInner = Utils.xhrGet(url, { timeout: timeout }, function (err, data) {
      if (aborted) return;
      if (!err && data) {
        finish(null, data);
        return;
      }

      // Single-shot automatic failover between cinemana.shabakaty.cc <-> cinemana.shabakaty.com
      var altUrl = getAlternateUrl(url);
      var now = Date.now();
      if (altUrl && !options.noHostFailover && (now - lastHostFailoverFailAt) >= HOST_FAILOVER_COOLDOWN_MS) {
        var altTimeout = Math.min(timeout, 3500);
        activeInner = Utils.xhrGet(altUrl, { timeout: altTimeout }, function (altErr, altData) {
          if (aborted) return;
          if (!altErr && altData) {
            var targetBase = altUrl.indexOf('cinemana.shabakaty.com') !== -1 ? HOST_COM : HOST_CC;
            if (Storage && typeof Storage.saveSetting === 'function' && getBase() !== targetBase) {
              Storage.saveSetting('apiBase', targetBase);
            }
            finish(null, altData);
          } else {
            lastHostFailoverFailAt = Date.now();
            finish(err, null);
          }
        });
        return;
      }

      finish(err, data);
    });

    registerHandle(group, wrapperHandle);
    return wrapperHandle;
  }

  function triggerDemoFallback(demoFn, callback) {
    var alreadyDemo = (activeSource === 'demo');
    activeSource = 'demo';
    connectionState = 'demo';
    if (getMode() === 'auto') {
      if (alreadyDemo) {
        recoveryBackoffMs = Math.min(RECOVERY_MAX_MS, recoveryBackoffMs * 2);
      } else {
        recoveryBackoffMs = RECOVERY_INITIAL_MS;
      }
      nextRecoveryAt = Date.now() + recoveryBackoffMs;
    }
    if (!fallbackNotified && typeof global.CinemanaOnDemoFallback === 'function') {
      fallbackNotified = true;
      global.CinemanaOnDemoFallback();
    }
    callback(null, demoFn(), 'demo', { fromCache: false, stale: false });
  }

  /*
   * Core SWR request with automatic Demo fallback + Live auto-recovery (in Auto mode)
   * Clearly distinguishes Live, Cached, Offline, and Demo states and prevents stale background writes.
   */
  function requestSWR(url, demoFn, callback, opts) {
    var options = opts || {};
    var ttl = options.ttl || TTL.BROWSE;
    var group = options.group || null;
    var allowRevalCb = Boolean(options.allowRevalidateCallback);

    if (shouldUseDemoImmediately()) {
      setTimeout(function () {
        callback(null, demoFn(), 'demo', { fromCache: false, stale: false });
      }, 10);
      return;
    }

    var cacheKey = 'api:' + url;
    var delivered = false;

    if (Cache && !options.bypassCache) {
      Cache.get(cacheKey, ttl, function (hit) {
        if (hit && hit.data) {
          delivered = true;
          if (!hasConfirmedLive && activeSource !== 'demo') {
            connectionState = 'cached';
          }
          var hitSrc = hasConfirmedLive ? 'live' : 'cached';
          callback(null, hit.data, hitSrc, { fromCache: true, stale: hit.stale });
          if (hit.fresh && activeSource !== 'demo') return;

          // Stale-While-Revalidate (or Live recovery probe): silently refresh in background
          var revalSeq = nextCacheSeq(cacheKey);
          fetchLiveJson(url, { timeout: options.timeout || 5000, group: group }, function (err, fresh) {
            if (!err && fresh) {
              if (isLatestCacheSeq(cacheKey, revalSeq)) {
                Cache.set(cacheKey, fresh, ttl);
                if (allowRevalCb) {
                  callback(null, fresh, 'live', { fromCache: false, stale: false, revalidated: true });
                }
              }
            } else if (!hasConfirmedLive && activeSource !== 'demo') {
              connectionState = 'cached';
            }
          });
          return;
        }

        // Cache miss -> network
        var missSeq = nextCacheSeq(cacheKey);
        fetchLiveJson(url, { timeout: options.timeout || 4500, group: group }, function (err, data) {
          if (!err && data) {
            if (isLatestCacheSeq(cacheKey, missSeq)) {
              Cache.set(cacheKey, data, ttl);
            }
            callback(null, data, 'live', { fromCache: false, stale: false });
            return;
          }
          if (getMode() === 'live') {
            connectionState = 'offline';
            callback(err || new Error('API request failed'), null, 'offline', { fromCache: false });
            return;
          }
          triggerDemoFallback(demoFn, callback);
        });
      });
      return;
    }

    // No cache path
    fetchLiveJson(url, { timeout: options.timeout || 4500, group: group }, function (err, data) {
      if (!err && data) {
        callback(null, data, 'live', { fromCache: false, stale: false });
        return;
      }
      if (getMode() === 'live') {
        connectionState = 'offline';
        callback(err || new Error('API request failed'), null, 'offline', { fromCache: false });
        return;
      }
      if (!delivered) triggerDemoFallback(demoFn, callback);
    });
  }

  /* Helper: convert a single-shot request into a Promise for Promise.allSettled bundles */
  function asPromise(fn) {
    return new Promise(function (resolve) {
      fn(function (err, data, src, meta) {
        resolve({ err: err, data: data, src: src, meta: meta || {} });
      });
    });
  }

  /* Validate cached signed stream URLs against 120s Expires guard */
  function getValidCachedStreams(videoId) {
    var key = String(videoId);
    var entry = streamCache[key];
    if (!entry || !Array.isArray(entry.files) || !entry.files.length) return null;
    if ((Date.now() - entry.ts) > STREAM_FALLBACK_MAX_AGE) {
      delete streamCache[key];
      return null;
    }
    if (Utils.areStreamsExpiring(entry.files, EXPIRY_MARGIN_SEC)) {
      delete streamCache[key];
      return null;
    }
    return entry.files;
  }

  var streamCacheOrder = [];
  var MAX_STREAM_CACHE = 12;

  function cacheStreams(videoId, files) {
    if (!Array.isArray(files) || !files.length) return;
    if (Utils.areStreamsExpiring(files, EXPIRY_MARGIN_SEC)) return;
    var key = String(videoId);
    streamCache[key] = { files: files, ts: Date.now() };
    var idx = streamCacheOrder.indexOf(key);
    if (idx >= 0) streamCacheOrder.splice(idx, 1);
    streamCacheOrder.push(key);
    while (streamCacheOrder.length > MAX_STREAM_CACHE) {
      var oldest = streamCacheOrder.shift();
      delete streamCache[oldest];
    }
  }

  function unwrapTranslations(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.translations)) return data.translations;
    if (data && Array.isArray(data.translation)) return data.translation;
    if (data && Array.isArray(data.data)) return data.data;
    return [];
  }

  var Api = {
    getActiveSource: function () {
      return activeSource;
    },

    getConnectionState: function () {
      return connectionState;
    },

    cancelGroup: cancelGroup,
    cancelBrowsing: cancelBrowsing,
    cancelAll: cancelAll,

    resetConnection: function () {
      cancelAll();
      streamCache = {};
      streamCacheOrder = [];
      cacheWriteSeq = {};
      if (Cache) Cache.clear();
      fallbackNotified = false;
      hasConfirmedLive = false;
      lastHostFailoverFailAt = 0;
      recoveryBackoffMs = RECOVERY_INITIAL_MS;
      nextRecoveryAt = 0;
      activeSource = getMode() === 'demo' ? 'demo' : 'live';
      connectionState = activeSource;
    },

    /*
     * Clear temporary API/SWR/stream caches ONLY (preserves Favorites, Watchlist, History, Progress, Settings)
     * Also clears Demo backoff & host failover cooldown so the next request retries Live immediately.
     */
    clearCache: function () {
      cancelBrowsing();
      streamCache = {};
      streamCacheOrder = [];
      cacheWriteSeq = {};
      if (Cache) Cache.clear();
      fallbackNotified = false;
      lastHostFailoverFailAt = 0;
      recoveryBackoffMs = RECOVERY_INITIAL_MS;
      nextRecoveryAt = 0;
      if (getMode() !== 'demo') {
        activeSource = 'live';
        connectionState = 'live';
      }
    },

    /*
     * Lightweight single recovery probe (called on foreground resume when stuck in Demo during Auto mode)
     */
    probeRecovery: function (callback) {
      if (getMode() !== 'auto' || activeSource !== 'demo' || recoveryProbeInflight) {
        if (callback) callback(false);
        return;
      }
      if (Date.now() < nextRecoveryAt) {
        if (callback) callback(false);
        return;
      }
      recoveryProbeInflight = true;
      var url = getBase() + 'banner/level/' + getLevel();
      Utils.xhrGet(url, { timeout: 3500 }, function (err, data) {
        recoveryProbeInflight = false;
        if (!err && data) {
          markLiveSuccess();
          if (callback) callback(true);
        } else {
          recoveryBackoffMs = Math.min(RECOVERY_MAX_MS, recoveryBackoffMs * 2);
          nextRecoveryAt = Date.now() + recoveryBackoffMs;
          if (callback) callback(false);
        }
      });
    },

    testLiveConnection: function (callback) {
      var url = getBase() + 'banner/level/' + getLevel();
      Utils.xhrGet(url, { timeout: 5000 }, function (err, data) {
        if (!err && data) {
          streamCache = {};
          streamCacheOrder = [];
          cacheWriteSeq = {};
          if (Cache) Cache.clear();
          markLiveSuccess();
          callback(true, data);
        } else {
          callback(false, err);
        }
      });
    },

    getBanners: function (callback, opts) {
      var options = opts || {};
      var url = getBase() + 'banner/level/' + getLevel();
      requestSWR(url, function () {
        return Demo.getBanners();
      }, function (err, data, src, meta) {
        var list = Array.isArray(data) ? data : (data && data.banners ? data.banners : []);
        callback(err, list, src, meta);
      }, { ttl: TTL.HOME, group: options.group, allowRevalidateCallback: options.allowRevalidateCallback });
    },

    getHomeGroups: function (lang, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'videoGroups/lang/' + (lang || 'ar') + '/level/' + getLevel();
      requestSWR(url, function () {
        return { groups: Demo.getHomeGroups(lang) };
      }, function (err, data, src, meta) {
        var groups = [];
        if (data && Array.isArray(data.groups)) groups = data.groups;
        else if (Array.isArray(data)) groups = data;
        callback(err, groups, src, meta);
      }, { ttl: TTL.HOME, group: options.group, allowRevalidateCallback: options.allowRevalidateCallback });
    },

    /*
     * Parallel Home Bundle (banners + videoGroups concurrently via Promise.allSettled)
     * Renders immediately from two-tier SWR cache (0ms) and silently refreshes if stale.
     */
    getHomeBundle: function (lang, callback) {
      var self = this;
      cancelGroup('home');

      if (shouldUseDemoImmediately()) {
        setTimeout(function () {
          callback({
            banners: Demo.getBanners(),
            groups: Demo.getHomeGroups(lang),
            src: 'demo',
            fromCache: false
          });
        }, 10);
        return;
      }

      var bUrl = getBase() + 'banner/level/' + getLevel();
      var gUrl = getBase() + 'videoGroups/lang/' + (lang || 'ar') + '/level/' + getLevel();
      var bKey = 'api:' + bUrl;
      var gKey = 'api:' + gUrl;

      // 1. Check instant Memory LRU first (0ms synchronous render!)
      var memB = Cache ? Cache.getMemory(bKey, TTL.HOME.freshMs, TTL.HOME.staleMs) : null;
      var memG = Cache ? Cache.getMemory(gKey, TTL.HOME.freshMs, TTL.HOME.staleMs) : null;

      if (memB && memG) {
        var bList = Array.isArray(memB.data) ? memB.data : (memB.data && memB.data.banners ? memB.data.banners : []);
        var gList = (memG.data && Array.isArray(memG.data.groups)) ? memG.data.groups : (Array.isArray(memG.data) ? memG.data : []);
        if (!hasConfirmedLive && activeSource !== 'demo') connectionState = 'cached';
        callback({ banners: bList, groups: gList, src: hasConfirmedLive ? 'live' : 'cached', fromCache: true, stale: memB.stale || memG.stale });

        if (memB.fresh && memG.fresh && activeSource !== 'demo') return;

        // Silent background revalidation in parallel
        var bSeq = nextCacheSeq(bKey);
        var gSeq = nextCacheSeq(gKey);
        Promise.allSettled([
          asPromise(function (done) { fetchLiveJson(bUrl, { group: 'home', timeout: 5000 }, done); }),
          asPromise(function (done) { fetchLiveJson(gUrl, { group: 'home', timeout: 5000 }, done); })
        ]).then(function (res) {
          var bRes = res[0].value;
          var gRes = res[1].value;
          var changed = false;
          var nextB = bList;
          var nextG = gList;
          if (bRes && !bRes.err && bRes.data && isLatestCacheSeq(bKey, bSeq)) {
            Cache.set(bKey, bRes.data, TTL.HOME);
            nextB = Array.isArray(bRes.data) ? bRes.data : (bRes.data.banners || []);
            changed = true;
          }
          if (gRes && !gRes.err && gRes.data && isLatestCacheSeq(gKey, gSeq)) {
            Cache.set(gKey, gRes.data, TTL.HOME);
            nextG = Array.isArray(gRes.data.groups) ? gRes.data.groups : (Array.isArray(gRes.data) ? gRes.data : []);
            changed = true;
          }
          if (changed) {
            callback({ banners: nextB, groups: nextG, src: 'live', fromCache: false, revalidated: true });
          }
        });
        return;
      }

      // 2. Parallel IndexedDB/Network fetch via Promise.allSettled
      Promise.allSettled([
        asPromise(function (done) { self.getBanners(done, { group: 'home' }); }),
        asPromise(function (done) { self.getHomeGroups(lang, done, { group: 'home' }); })
      ]).then(function (results) {
        var rB = results[0].value || {};
        var rG = results[1].value || {};
        var bArr = Array.isArray(rB.data) ? rB.data : [];
        var gArr = Array.isArray(rG.data) ? rG.data : [];
        callback({
          banners: bArr,
          groups: gArr,
          src: rG.src || rB.src || activeSource,
          fromCache: Boolean((rB.meta && rB.meta.fromCache) || (rG.meta && rG.meta.fromCache)),
          error: Boolean((rB.err || rG.err) && !bArr.length && !gArr.length)
        });
      });
    },

    getLatestMovies: function (page, callback, opts) {
      var options = opts || {};
      var p = page || 0;
      var url = getBase() + 'latestMovies/level/' + getLevel() + '/itemsPerPage/24/page/' + p + '/';
      requestSWR(url, function () {
        return Demo.getMovies('all');
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    getLatestSeries: function (page, callback, opts) {
      var options = opts || {};
      var p = page || 0;
      var url = getBase() + 'latestSeries/level/' + getLevel() + '/itemsPerPage/24/page/' + p + '/';
      requestSWR(url, function () {
        return Demo.getSeries('all');
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    getPopular: function (period, page, callback, opts) {
      var options = opts || {};
      var per = period || 'M';
      var p = page || 0;
      var url = getBase() + 'popularFilms/kind/' + per + '/level/' + getLevel() + '/page/' + p;
      requestSWR(url, function () {
        return Demo.getPopular(per);
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    getAnime: function (videoKind, offset, callback, opts) {
      var options = opts || {};
      var kind = videoKind || '1';
      var off = offset || 0;
      var url = getBase() + 'videosByCategoryAndLanguage?category_id=57&language_id=0&orderby=desc&videoKind=' + kind + '&offset=' + off + '&level=' + getLevel();
      requestSWR(url, function () {
        return Demo.getAnime();
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    getCategories: function (lang, callback) {
      var url = getBase() + 'mainCategories?lang=' + (lang || 'ar');
      requestSWR(url, function () {
        return Demo.getCategories();
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.CATS });
    },

    getVideosByCategory: function (categoryId, videoKind, offset, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'videosByCategory?categoryID=' + encodeURIComponent(categoryId) + '&orderby=desc&videoKind=' + (videoKind || '1') + '&offset=' + (offset || 0) + '&level=' + getLevel();
      requestSWR(url, function () {
        return String(videoKind) === '2' ? Demo.getSeries(categoryId) : Demo.getMovies(categoryId);
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    /*
     * Harvest already-cached catalog items from memory LRU for instant local fuzzy enrichment
     */
    getCachedCatalogPool: function () {
      var pool = [];
      var seen = {};
      if (!Cache || typeof Cache.getMemoryValues !== 'function') return pool;
      var entries = Cache.getMemoryValues();
      function addItem(it) {
        if (!it || !it.nb) return;
        var k = String(it.nb);
        if (!seen[k]) {
          seen[k] = true;
          pool.push(it);
        }
      }
      for (var i = 0; i < entries.length; i++) {
        var val = entries[i];
        if (Array.isArray(val)) {
          for (var j = 0; j < val.length; j++) addItem(val[j]);
        } else if (val && Array.isArray(val.groups)) {
          for (var g = 0; g < val.groups.length; g++) {
            var content = val.groups[g].content || val.groups[g].videos || [];
            for (var c = 0; c < content.length; c++) addItem(content[c]);
          }
        } else if (val && Array.isArray(val.banners)) {
          for (var b = 0; b < val.banners.length; b++) addItem(val.banners[b]);
        }
      }
      return pool;
    },

    /*
     * Official Cinemana Home Group Pagination ("Show All" / إظهار الكل):
     * Uses exact endpoint `videoListPagination/groupID/{groupId}/level/{level}/itemsPerPage/12/page/{page}`
     */
    getGroupVideos: function (groupId, page, callback, opts) {
      var options = opts || {};
      var p = Number(page || 0);
      var gid = encodeURIComponent(String(groupId || ''));
      var url = getBase() + 'videoListPagination/groupID/' + gid + '/level/' + getLevel() + '/itemsPerPage/12/page/' + p;
      requestSWR(url, function () {
        return Demo.getGroupVideos(groupId, p);
      }, function (err, data, src) {
        var list = [];
        if (Array.isArray(data)) list = data;
        else if (data && Array.isArray(data.content)) list = data.content;
        else if (data && Array.isArray(data.videos)) list = data.videos;
        else if (data && Array.isArray(data.data)) list = data.data;
        callback(err, list, src);
      }, { ttl: TTL.BROWSE, group: options.group || 'browse' });
    },

    /*
     * High-Efficiency Typo-Tolerant Cinemana Search:
     *  1. Fixes `simpleSearch` encoding using official URL-safe Base64 (`Utils.encodeCinemanaSearchKey`)
     *  2. Runs `simpleSearch` + `AdvancedSearch?level={l}&videoTitle={kw}&page=0` in parallel
     *  3. Automatically recovers from minor Arabic/English typos via normalized/token/stem fallback queries
     *  4. Re-ranks merged results with Damerau-Levenshtein fuzzy scoring + cached catalog enrichment
     */
    search: function (keyword, callback, opts) {
      var self = this;
      var options = opts || {};
      var tab = options.tab || 'all'; // 'all' | '1' (movies) | '2' (series)
      var trimmed = String(keyword || '').trim().replace(/\s+/g, ' ');
      cancelGroup('search');

      if (!trimmed) {
        if (shouldUseDemoImmediately()) {
          setTimeout(function () {
            callback(null, Demo.search(''), 'demo', { fuzzyUsed: false, hasMore: false });
          }, 10);
          return;
        }
        this.getPopular('M', 0, function (err, items, src) {
          callback(err, Array.isArray(items) ? items : [], src, { fuzzyUsed: false, hasMore: false });
        }, { group: 'search' });
        return;
      }

      if (shouldUseDemoImmediately()) {
        setTimeout(function () {
          var demoRes = Demo.search(trimmed);
          callback(null, demoRes, 'demo', { fuzzyUsed: false, hasMore: false });
        }, 10);
        return;
      }

      var cacheKey = 'search_v2:' + getBase() + '|' + getLevel() + '|' + tab + '|' + trimmed.toLowerCase();
      if (Cache) {
        var memHit = Cache.getMemory(cacheKey, TTL.SEARCH.freshMs, TTL.SEARCH.staleMs);
        if (memHit && memHit.data) {
          callback(null, memHit.data.items || [], 'live', memHit.data.meta || {});
          return;
        }
      }

      function buildSimpleUrl(q) {
        var enc = Utils.encodeCinemanaSearchKey(q);
        return getBase() + 'video/V/2/itemsPerPage/20/video_title_search/' + enc + '/itemsPerPage/20/pageNumber/0/level/' + getLevel();
      }

      function buildAdvancedUrl(q, pageNum) {
        var url = getBase() + 'AdvancedSearch?level=' + getLevel() + '&videoTitle=' + encodeURIComponent(q) + '&page=' + (pageNum || 0);
        if (tab === '1') url += '&type=movies';
        else if (tab === '2') url += '&type=series';
        return url;
      }

      function fetchSearchEndpoint(url) {
        return new Promise(function (resolve) {
          fetchLiveJson(url, { timeout: 5000, group: 'search' }, function (err, data) {
            if (!err && Array.isArray(data)) resolve({ ok: true, items: data });
            else if (!err && data && Array.isArray(data.data)) resolve({ ok: true, items: data.data });
            else resolve({ ok: false, items: [], err: err });
          });
        });
      }

      function mergeAndRank(rawLists, rawQuery, includeLocalPool) {
        var map = {};
        var merged = [];
        function add(it, sourceBonus) {
          if (!it || !it.nb) return;
          var id = String(it.nb);
          if (!map[id]) {
            map[id] = { item: it, bonus: sourceBonus || 0 };
            merged.push(map[id]);
          } else if (sourceBonus > map[id].bonus) {
            map[id].bonus = sourceBonus;
          }
        }
        for (var l = 0; l < rawLists.length; l++) {
          var arr = rawLists[l].items || [];
          var b = rawLists[l].bonus || 0;
          for (var i = 0; i < arr.length; i++) add(arr[i], b);
        }

        // Enrich with local cached catalog items that strongly fuzzy-match the query
        if (includeLocalPool) {
          var pool = self.getCachedCatalogPool();
          for (var p = 0; p < pool.length; p++) {
            var localScore = Utils.fuzzyScoreItem(pool[p], rawQuery);
            if (localScore >= 52) {
              add(pool[p], 0);
            }
          }
        }

        // Rank with Damerau-Levenshtein fuzzy scorer + primary source bonus
        for (var m = 0; m < merged.length; m++) {
          var fScore = Utils.fuzzyScoreItem(merged[m].item, rawQuery);
          // Preserve exact server hits (e.g. matches by Arabic/English alt title or description)
          merged[m].score = (fScore > 0 ? fScore : 25) + merged[m].bonus;
        }
        merged.sort(function (a, b) { return b.score - a.score; });

        var out = [];
        for (var k = 0; k < merged.length; k++) {
          out.push(merged[k].item);
        }
        return out;
      }

      // Phase 1: Official URL-safe Base64 simpleSearch + AdvancedSearch in parallel!
      Promise.allSettled([
        fetchSearchEndpoint(buildSimpleUrl(trimmed)),
        fetchSearchEndpoint(buildAdvancedUrl(trimmed, 0))
      ]).then(function (primaryResults) {
        var rSimple = primaryResults[0].value || { ok: false, items: [] };
        var rAdv = primaryResults[1].value || { ok: false, items: [] };

        // If both network requests failed (e.g., outside Shabakaty network), fall back cleanly to Demo
        if (!rSimple.ok && !rAdv.ok) {
          if (getMode() === 'live') {
            callback(rSimple.err || rAdv.err || new Error('Search failed'), [], 'live', { fuzzyUsed: false, hasMore: false });
          } else {
            triggerDemoFallback(function () { return Demo.search(trimmed); }, callback);
          }
          return;
        }

        var primaryMerged = mergeAndRank([
          { items: rSimple.items, bonus: 8 },
          { items: rAdv.items, bonus: 6 }
        ], trimmed, false);

        var advHasMore = rAdv.items.length >= 10;

        // Phase 2: Automatic Typo-Tolerance Fallback if exact query returned fewer than 4 items
        var fallbacks = (primaryMerged.length < 4 && trimmed.length >= 3)
          ? Utils.buildTypoFallbackQueries(trimmed)
          : [];

        if (!fallbacks.length) {
          var finalDirect = mergeAndRank([
            { items: rSimple.items, bonus: 10 },
            { items: rAdv.items, bonus: 8 }
          ], trimmed, true);
          var metaDirect = { fuzzyUsed: false, hasMore: advHasMore, query: trimmed };
          if (Cache) Cache.set(cacheKey, { items: finalDirect, meta: metaDirect }, TTL.SEARCH);
          callback(null, finalDirect, 'live', metaDirect);
          return;
        }

        // Fire typo-recovery fallback queries in parallel (simpleSearch + AdvancedSearch for top variants)
        var fbPromises = [];
        for (var f = 0; f < fallbacks.length; f++) {
          fbPromises.push(fetchSearchEndpoint(buildSimpleUrl(fallbacks[f])));
          if (f === 0) {
            fbPromises.push(fetchSearchEndpoint(buildAdvancedUrl(fallbacks[f], 0)));
          }
        }

        Promise.allSettled(fbPromises).then(function (fbResults) {
          var lists = [
            { items: rSimple.items, bonus: 14 },
            { items: rAdv.items, bonus: 12 }
          ];
          var extraFound = false;
          for (var i = 0; i < fbResults.length; i++) {
            var res = fbResults[i].value;
            if (res && res.items && res.items.length) {
              // Filter noisy short-stem matches using fuzzyScoreItem so unrelated movies don't pollute results
              var relevant = [];
              for (var r = 0; r < res.items.length; r++) {
                if (Utils.fuzzyScoreItem(res.items[r], trimmed) >= 34) {
                  relevant.push(res.items[r]);
                }
              }
              // If nothing passed strict score (e.g. Arabic/English transliteration or partial stem), keep top 6
              var chosen = relevant.length ? relevant : res.items.slice(0, 6);
              if (chosen.length) extraFound = true;
              lists.push({ items: chosen, bonus: 0 });
            }
          }

          var finalItems = mergeAndRank(lists, trimmed, true);
          var meta = {
            fuzzyUsed: extraFound && primaryMerged.length < finalItems.length,
            hasMore: advHasMore,
            query: trimmed
          };
          if (Cache) Cache.set(cacheKey, { items: finalItems, meta: meta }, TTL.SEARCH);
          callback(null, finalItems, 'live', meta);
        });
      });
    },

    /*
     * Load additional paginated results from `AdvancedSearch` (page 1, 2, ...)
     */
    searchPage: function (keyword, page, tab, callback) {
      var trimmed = String(keyword || '').trim().replace(/\s+/g, ' ');
      if (!trimmed || shouldUseDemoImmediately()) {
        callback(null, [], activeSource);
        return;
      }
      var url = getBase() + 'AdvancedSearch?level=' + getLevel() + '&videoTitle=' + encodeURIComponent(trimmed) + '&page=' + Number(page || 1);
      if (tab === '1') url += '&type=movies';
      else if (tab === '2') url += '&type=series';

      fetchLiveJson(url, { timeout: 5000, group: 'search' }, function (err, data) {
        var list = Array.isArray(data) ? data : (data && Array.isArray(data.data) ? data.data : []);
        callback(err, list, 'live');
      });
    },

    getVideoInfo: function (videoId, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'allVideoInfo/id/' + encodeURIComponent(videoId);
      requestSWR(url, function () {
        return Demo.getVideoInfo(videoId);
      }, callback, { ttl: TTL.DETAIL, group: options.group });
    },

    /*
     * Signed CDN URL Expiry-Guarded Stream Fetcher (`transcoddedFiles/id/{id}`):
     * Never returns cached URLs if `Expires` is within 120 seconds of expiring.
     */
    getVideoFiles: function (videoId, callback, opts) {
      var options = opts || {};
      var forceRefresh = Boolean(options.forceRefresh);
      var group = options.group || null;

      if (shouldUseDemoImmediately()) {
        setTimeout(function () {
          callback(null, Demo.getVideoFiles(videoId), 'demo');
        }, 10);
        return;
      }

      if (!forceRefresh) {
        var cached = getValidCachedStreams(videoId);
        if (cached) {
          callback(null, cached, 'live');
          return;
        }
      }

      var url = getBase() + 'transcoddedFiles/id/' + encodeURIComponent(videoId);
      fetchLiveJson(url, { timeout: options.timeout || 5000, group: group }, function (err, data) {
        if (!err && Array.isArray(data) && data.length) {
          cacheStreams(videoId, data);
          callback(null, data, 'live');
          return;
        }
        if (getMode() === 'live') {
          callback(err || new Error('No video streams returned'), [], 'live');
          return;
        }
        triggerDemoFallback(function () { return Demo.getVideoFiles(videoId); }, callback);
      });
    },

    getTranslationFiles: function (videoId, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'translationFiles/id/' + encodeURIComponent(videoId);
      requestSWR(url, function () {
        return { translations: Demo.getVideoInfo(videoId).translations || [] };
      }, function (err, data, src) {
        callback(err, unwrapTranslations(data), src);
      }, { ttl: TTL.SUBS, group: options.group });
    },

    getSeasonsVideos: function (seriesId, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'videoSeason/id/' + encodeURIComponent(seriesId);
      requestSWR(url, function () {
        return Demo.getSeasonsVideos(seriesId);
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.SEASONS, group: options.group });
    },

    getRelatedVideos: function (videoId, kind, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'relatedVideos/id/' + encodeURIComponent(videoId) + '/kind/' + (kind || '1') + '/level/' + getLevel();
      requestSWR(url, function () {
        return Demo.getRelated(videoId);
      }, function (err, data, src) {
        callback(err, Array.isArray(data) ? data : [], src);
      }, { ttl: TTL.RELATED, group: options.group });
    },

    getSkippingDurations: function (videoId, callback, opts) {
      var options = opts || {};
      var url = getBase() + 'skippingDurations/id/' + encodeURIComponent(videoId);
      requestSWR(url, function () {
        return Demo.getSkipping(videoId);
      }, function (err, data, src) {
        callback(err, Utils.parseSkippingData(data), src);
      }, { ttl: TTL.SKIP, group: options.group });
    },

    /*
     * Instant Playback Prefetcher:
     * Pre-fetches `transcoddedFiles` (with 120s expiry guard) + `translationFiles` in parallel
     * when opening Detail view, focusing Play, or focusing an Episode card so pressing Play starts instantly.
     */
    prefetchPlayback: function (videoId, itemHint) {
      if (!videoId || shouldUseDemoImmediately()) return;
      var sid = String(videoId);
      if (lastPrefetchId && lastPrefetchId !== sid) {
        cancelGroup('prefetch');
      }
      lastPrefetchId = sid;

      // 1. Prefetch streams if not cached or expiring soon
      if (!getValidCachedStreams(sid)) {
        this.getVideoFiles(sid, function () {}, { timeout: 4500, group: 'prefetch' });
      }

      // 2. Prefetch translations in parallel (warm two-tier cache)
      this.getTranslationFiles(sid, function () {}, { timeout: 4500, group: 'prefetch' });

      // 3. If itemHint lacks inline skipping info, warm skippingDurations too
      if (!itemHint || (!itemHint.introSkipping && !itemHint.skippingDurations)) {
        this.getSkippingDurations(sid, function () {}, { timeout: 4500, group: 'prefetch' });
      }
    },

    /*
     * Parallel Detail Bundle:
     * Fetches `allVideoInfo`, `videoSeason` (for series), and `relatedVideos` concurrently
     * via Promise.allSettled AND immediately kicks off `prefetchPlayback` for movies!
     */
    getDetailBundle: function (videoId, previewItem, callback) {
      var self = this;
      cancelGroup('detail');

      var itemKind = previewItem && previewItem.kind ? String(previewItem.kind) : '1';
      var isSeriesHint = itemKind === '2';
      var rootIdHint = (previewItem && previewItem.rootSeries && String(previewItem.rootSeries) !== '0')
        ? String(previewItem.rootSeries)
        : String(videoId);

      // Kick off movie playback prefetch immediately in parallel!
      if (!isSeriesHint) {
        self.prefetchPlayback(videoId, previewItem);
      }

      var infoP = asPromise(function (done) { self.getVideoInfo(videoId, done, { group: 'detail' }); });
      var relP = asPromise(function (done) { self.getRelatedVideos(videoId, itemKind, done, { group: 'detail' }); });
      var epsP = isSeriesHint
        ? asPromise(function (done) { self.getSeasonsVideos(rootIdHint, done, { group: 'detail' }); })
        : Promise.resolve({ err: null, data: [] });

      Promise.allSettled([infoP, epsP, relP]).then(function (results) {
        var infoRes = results[0].value || {};
        var epsRes = results[1].value || {};
        var relRes = results[2].value || {};

        var info = infoRes.data || previewItem || null;
        var episodes = Array.isArray(epsRes.data) ? epsRes.data : [];
        var related = Array.isArray(relRes.data) ? relRes.data : [];

        // If info reveals it is a series but previewItem didn't tell us, fetch seasons now
        var actuallySeries = info && String(info.kind) === '2';
        if (actuallySeries && !episodes.length && !isSeriesHint) {
          var realRoot = (info.rootSeries && String(info.rootSeries) !== '0') ? String(info.rootSeries) : String(info.nb || videoId);
          self.getSeasonsVideos(realRoot, function (e, eps) {
            var finalEps = Array.isArray(eps) ? eps : [];
            if (finalEps.length) self.prefetchPlayback(finalEps[0].nb, finalEps[0]);
            callback({ info: info, episodes: finalEps, related: related });
          }, { group: 'detail' });
          return;
        }

        // Prefetch first episode streams for instant Play on series Detail page
        if (actuallySeries && episodes.length) {
          self.prefetchPlayback(episodes[0].nb, episodes[0]);
        } else if (info && info.nb) {
          self.prefetchPlayback(info.nb, info);
        }

        callback({ info: info, episodes: episodes, related: related });
      });
    },

    /*
     * Instant Synchronous Cached Info Lookup (for 0ms Detail rendering)
     */
    getCachedVideoInfoSync: function (videoId) {
      if (!Cache || !videoId) return null;
      var url = getBase() + 'allVideoInfo/id/' + encodeURIComponent(videoId);
      var hit = Cache.getMemory('api:' + url, TTL.DETAIL.freshMs, TTL.DETAIL.staleMs);
      return hit ? hit.data : null;
    }
  };

  global.CinemanaAPI = Api;
})(typeof window !== 'undefined' ? window : globalThis);
