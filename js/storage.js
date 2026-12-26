/*
 * Persistent Local Storage for LG webOS 5 (Settings, Watchlist, Favorites, History, Resume)
 * v3.0.4: In-memory mirror eliminates hundreds of synchronous JSON.parse(localStorage)
 *         reads per screen render and during video playback timeupdate ticks.
 * Strictly Chromium 68 / ES5 compatible.
 */
(function (global) {
  'use strict';

  var KEYS = {
    SETTINGS: 'cinemana_webos5_settings_v1',
    WATCHLIST: 'cinemana_webos5_watchlist_v1',
    FAVORITES: 'cinemana_webos5_favorites_v1',
    HISTORY: 'cinemana_webos5_history_v1',
    PROGRESS: 'cinemana_webos5_progress_v1',
    SEARCH_HISTORY: 'cinemana_webos5_search_history_v1'
  };

  var DEFAULT_SETTINGS = {
    lang: 'ar',
    mode: 'live', // 'live' | 'auto' | 'demo'
    apiBase: 'https://cinemana.shabakaty.cc/api/android/',
    parentalLevel: '0',
    preferredQuality: '1080p',
    subtitleLang: 'ar',
    subtitleSize: 3, // 1..5 slider levels (4 & 5 larger than previous verybig)
    subtitleStyle: 'box', // box | outline
    subtitleColor: '#FFFFFF',
    autoPlayNext: true
  };

  // In-memory mirror of localStorage buckets (parsed once per key, updated on write)
  var mem = {
    settings: null,
    watchlist: null,
    favorites: null,
    history: null,
    progress: null,
    searchHistory: null
  };

  function readJson(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw);
    } catch (e) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      global.localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {}
  }

  function ensureSettings() {
    if (!mem.settings) {
      var saved = readJson(KEYS.SETTINGS, {});
      var merged = {};
      for (var k in DEFAULT_SETTINGS) {
        if (DEFAULT_SETTINGS.hasOwnProperty(k)) {
          merged[k] = typeof saved[k] !== 'undefined' ? saved[k] : DEFAULT_SETTINGS[k];
        }
      }
      mem.settings = merged;
    }
    return mem.settings;
  }

  function ensureList(bucket, storageKey) {
    if (!mem[bucket]) {
      var arr = readJson(storageKey, []);
      mem[bucket] = Array.isArray(arr) ? arr : [];
    }
    return mem[bucket];
  }

  function ensureProgress() {
    if (!mem.progress) {
      var obj = readJson(KEYS.PROGRESS, {});
      mem.progress = (obj && typeof obj === 'object' && !Array.isArray(obj)) ? obj : {};
    }
    return mem.progress;
  }

  function compactItem(item) {
    if (!item) return null;
    return {
      nb: String(item.nb),
      en_title: item.en_title || '',
      ar_title: item.ar_title || '',
      year: item.year || '',
      stars: item.stars || '',
      kind: String(item.kind || '1'),
      rootSeries: String(item.rootSeries || '0'),
      season: item.season || '',
      episodeNummer: item.episodeNummer || '0',
      duration: item.duration || 0,
      m_age: item.m_age || '',
      imgObjUrl: item.imgObjUrl || '',
      imgThumbObjUrl: item.imgThumbObjUrl || '',
      imgMediumThumbObjUrl: item.imgMediumThumbObjUrl || '',
      backdropUrl: item.backdropUrl || ''
    };
  }

  var Storage = {
    getSettings: function () {
      return ensureSettings();
    },

    saveSetting: function (key, value) {
      var current = ensureSettings();
      if (current[key] === value) return current;
      current[key] = value;
      writeJson(KEYS.SETTINGS, current);
      return current;
    },

    getWatchlist: function () {
      return ensureList('watchlist', KEYS.WATCHLIST).slice();
    },

    isInWatchlist: function (id) {
      var sid = String(id);
      var list = ensureList('watchlist', KEYS.WATCHLIST);
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nb) === sid) return true;
      }
      return false;
    },

    toggleWatchlist: function (item) {
      var sid = String(item.nb);
      var list = ensureList('watchlist', KEYS.WATCHLIST);
      var idx = -1;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nb) === sid) { idx = i; break; }
      }
      if (idx >= 0) {
        list.splice(idx, 1);
        writeJson(KEYS.WATCHLIST, list);
        return false;
      }
      list.unshift(compactItem(item));
      if (list.length > 60) list.length = 60;
      writeJson(KEYS.WATCHLIST, list);
      return true;
    },

    getFavorites: function () {
      return ensureList('favorites', KEYS.FAVORITES).slice();
    },

    isFavorite: function (id) {
      var sid = String(id);
      var list = ensureList('favorites', KEYS.FAVORITES);
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nb) === sid) return true;
      }
      return false;
    },

    toggleFavorite: function (item) {
      var sid = String(item.nb);
      var list = ensureList('favorites', KEYS.FAVORITES);
      var idx = -1;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nb) === sid) { idx = i; break; }
      }
      if (idx >= 0) {
        list.splice(idx, 1);
        writeJson(KEYS.FAVORITES, list);
        return false;
      }
      list.unshift(compactItem(item));
      if (list.length > 60) list.length = 60;
      writeJson(KEYS.FAVORITES, list);
      return true;
    },

    getHistory: function () {
      return ensureList('history', KEYS.HISTORY).slice();
    },

    addToHistory: function (item) {
      if (!item || !item.nb) return;
      var sid = String(item.nb);
      var list = ensureList('history', KEYS.HISTORY);
      var next = [];
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].nb) !== sid) next.push(list[i]);
      }
      var entry = compactItem(item);
      entry.watchedAt = Date.now();
      next.unshift(entry);
      if (next.length > 40) next.length = 40;
      mem.history = next;
      writeJson(KEYS.HISTORY, next);
    },

    getProgress: function (id) {
      var all = ensureProgress();
      return all[String(id)] || null;
    },

    saveProgress: function (item, currentTime, duration) {
      if (!item || !item.nb || !duration || duration < 10) return;
      var sid = String(item.nb);
      var all = ensureProgress();
      var ratio = currentTime / duration;

      // Mark completed if past 93%
      if (ratio >= 0.93) {
        delete all[sid];
      } else if (currentTime >= 5) {
        var entry = compactItem(item);
        entry.currentTime = Math.floor(currentTime);
        entry.duration = Math.floor(duration);
        entry.percent = Math.min(99, Math.max(1, Math.round(ratio * 100)));
        entry.updatedAt = Date.now();
        all[sid] = entry;
      }
      writeJson(KEYS.PROGRESS, all);
    },

    saveNextEpisodeContinue: function (nextEp) {
      if (!nextEp || !nextEp.nb) return;
      var sid = String(nextEp.nb);
      var all = ensureProgress();
      if (all[sid] && all[sid].currentTime && all[sid].currentTime >= 5) return;
      var entry = compactItem(nextEp);
      entry.currentTime = 0;
      entry.duration = 0;
      entry.percent = 1;
      entry.updatedAt = Date.now();
      all[sid] = entry;
      writeJson(KEYS.PROGRESS, all);
    },

    getContinueWatchingList: function () {
      var all = ensureProgress();
      var items = [];
      for (var k in all) {
        if (all.hasOwnProperty(k) && all[k]) {
          items.push(all[k]);
        }
      }
      items.sort(function (a, b) {
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });
      return items;
    },

    getSearchHistory: function () {
      return ensureList('searchHistory', KEYS.SEARCH_HISTORY).slice();
    },

    addSearchHistory: function (term) {
      var clean = String(term || '').trim();
      if (!clean || clean.length < 2) return;
      var list = ensureList('searchHistory', KEYS.SEARCH_HISTORY);
      var lower = clean.toLowerCase();
      var next = [clean];
      for (var i = 0; i < list.length; i++) {
        if (String(list[i] || '').toLowerCase() !== lower) {
          next.push(list[i]);
        }
        if (next.length >= 10) break;
      }
      mem.searchHistory = next;
      writeJson(KEYS.SEARCH_HISTORY, next);
    },

    clearSearchHistory: function () {
      mem.searchHistory = [];
      writeJson(KEYS.SEARCH_HISTORY, []);
    },

    clearWatchData: function () {
      mem.watchlist = [];
      mem.favorites = [];
      mem.history = [];
      mem.progress = {};
      mem.searchHistory = [];
      writeJson(KEYS.WATCHLIST, []);
      writeJson(KEYS.FAVORITES, []);
      writeJson(KEYS.HISTORY, []);
      writeJson(KEYS.PROGRESS, {});
      writeJson(KEYS.SEARCH_HISTORY, []);
    }
  };

  global.CinemanaStorage = Storage;
})(window);
