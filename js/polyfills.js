/*
 * Chrome 68 / LG webOS 5.0 Safe Helpers, Polyfills & Signed-URL/Skipping Utilities
 */
(function (global) {
  'use strict';

  // Polyfill Promise.allSettled for Chromium 68 (LG webOS 5.0)
  if (typeof Promise !== 'undefined' && typeof Promise.allSettled !== 'function') {
    Promise.allSettled = function (promises) {
      var list = Array.prototype.slice.call(promises || []);
      return Promise.all(list.map(function (p) {
        return Promise.resolve(p).then(
          function (value) { return { status: 'fulfilled', value: value }; },
          function (reason) { return { status: 'rejected', reason: reason }; }
        );
      }));
    };
  }

  var Utils = {
    escapeHtml: function (str) {
      if (str === null || typeof str === 'undefined') return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    /* Escape CSS url('...') delimiters & block active URL schemes without double-encoding %XX */
    escapeCssUrl: function (url) {
      if (url === null || typeof url === 'undefined') return '';
      var s = String(url).trim();
      if (!s) return '';
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(s) && !/^https?:\/\//i.test(s)) {
        return '';
      }
      return s.replace(/[\r\n\t '"()\\]/g, function (ch) {
        var hex = ch.charCodeAt(0).toString(16).toUpperCase();
        return '%' + (hex.length < 2 ? '0' + hex : hex);
      });
    },

    formatTime: function (seconds) {
      var s = Math.floor(Number(seconds) || 0);
      if (s < 0) s = 0;
      var h = Math.floor(s / 3600);
      var m = Math.floor((s % 3600) / 60);
      var sec = s % 60;
      var mm = (m < 10 ? '0' : '') + m;
      var ss = (sec < 10 ? '0' : '') + sec;
      if (h > 0) {
        return h + ':' + mm + ':' + ss;
      }
      return mm + ':' + ss;
    },

    formatDurationLabel: function (seconds, lang) {
      var s = Math.floor(Number(seconds) || 0);
      if (!s) return '';
      var h = Math.floor(s / 3600);
      var m = Math.floor((s % 3600) / 60);
      if (lang === 'ar') {
        if (h > 0 && m > 0) return h + ' س ' + m + ' د';
        if (h > 0) return h + ' س';
        return m + ' د';
      }
      if (h > 0 && m > 0) return h + 'h ' + m + 'm';
      if (h > 0) return h + 'h';
      return m + 'm';
    },

    /* Parse query parameter value without relying on URLSearchParams edge cases */
    getQueryParam: function (url, paramName) {
      if (!url || !paramName) return null;
      var qIdx = String(url).indexOf('?');
      if (qIdx === -1) return null;
      var query = String(url).substring(qIdx + 1).split('#')[0];
      var pairs = query.split('&');
      var target = String(paramName).toLowerCase();
      for (var i = 0; i < pairs.length; i++) {
        var eq = pairs[i].indexOf('=');
        if (eq === -1) continue;
        var k = pairs[i].substring(0, eq).toLowerCase();
        if (k === target) {
          try {
            return decodeURIComponent(pairs[i].substring(eq + 1));
          } catch (e) {
            return pairs[i].substring(eq + 1);
          }
        }
      }
      return null;
    },

    /*
     * Signed CDN URL Expiry Guard:
     * Supports both:
     *  1) Unix epoch `Expires` / `expires` / `exp` (seconds or ms)
     *  2) AWS/S3/MinIO presigned `X-Amz-Date` (YYYYMMDDTHHMMSSZ) + `X-Amz-Expires` (seconds)
     * Returns true if the URL is expired or within `marginSeconds` (default 120s) of expiry.
     */
    isSignedUrlExpiring: function (url, marginSeconds) {
      if (!url) return true;
      var margin = typeof marginSeconds === 'number' ? marginSeconds : 120;
      var nowSec = Math.floor(Date.now() / 1000);

      var rawExp = this.getQueryParam(url, 'Expires') ||
                   this.getQueryParam(url, 'expires') ||
                   this.getQueryParam(url, 'exp');
      if (rawExp) {
        var expNum = Number(rawExp);
        if (isFinite(expNum) && expNum > 0) {
          if (expNum > 100000000000) {
            expNum = Math.floor(expNum / 1000);
          }
          return (expNum - nowSec) <= margin;
        }
      }

      var amzDate = this.getQueryParam(url, 'X-Amz-Date') || this.getQueryParam(url, 'x-amz-date');
      var amzExpires = this.getQueryParam(url, 'X-Amz-Expires') || this.getQueryParam(url, 'x-amz-expires');
      if (amzDate && amzExpires) {
        var durSec = Number(amzExpires);
        var m = String(amzDate).match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/i);
        if (m && isFinite(durSec) && durSec > 0) {
          var startSec = Math.floor(Date.UTC(
            parseInt(m[1], 10),
            parseInt(m[2], 10) - 1,
            parseInt(m[3], 10),
            parseInt(m[4], 10),
            parseInt(m[5], 10),
            parseInt(m[6], 10)
          ) / 1000);
          return ((startSec + durSec) - nowSec) <= margin;
        }
      }

      return false;
    },

    areStreamsExpiring: function (files, marginSeconds) {
      if (!Array.isArray(files) || !files.length) return true;
      var margin = typeof marginSeconds === 'number' ? marginSeconds : 120;
      for (var i = 0; i < files.length; i++) {
        var f = files[i];
        var u = f && (f.videoUrl || f.url);
        if (u && this.isSignedUrlExpiring(u, margin)) {
          return true;
        }
      }
      return false;
    },

    /*
     * Unified Android/API Skipping Parser:
     * Handles ALL three Shabakaty Cinemana formats:
     *  1) Android IntroSkippingApi list: [{ start: "12.5", end: "92.0", control_level: "..." }]
     *  2) Android SkippingDurationsApi object: { start: ["10", "500"], end: ["85", "530"] }
     *  3) Wrapped object: { skippingDurations: ..., introSkipping: ... }
     */
    parseSkippingData: function (raw) {
      var ranges = [];
      if (!raw) return ranges;

      function pushRange(sVal, eVal, kind) {
        var s = parseFloat(sVal);
        var e = parseFloat(eVal);
        if (!isNaN(s) && !isNaN(e) && e > s) {
          ranges.push({ start: s, end: e, type: kind || 'intro' });
        }
      }

      if (Array.isArray(raw)) {
        for (var i = 0; i < raw.length; i++) {
          var r = raw[i];
          if (r && typeof r === 'object') {
            pushRange(r.start, r.end, r.control_level ? 'intro' : 'skip');
          }
        }
        return ranges;
      }

      if (typeof raw === 'object') {
        if (Array.isArray(raw.introSkipping)) {
          for (var j = 0; j < raw.introSkipping.length; j++) {
            var it = raw.introSkipping[j];
            if (it) pushRange(it.start, it.end, 'intro');
          }
        }
        var sd = raw.skippingDurations || raw;
        if (sd && Array.isArray(sd.start) && Array.isArray(sd.end)) {
          var len = Math.min(sd.start.length, sd.end.length);
          for (var k = 0; k < len; k++) {
            pushRange(sd.start[k], sd.end[k], 'skip');
          }
        } else if (Array.isArray(sd)) {
          for (var m = 0; m < sd.length; m++) {
            if (sd[m]) pushRange(sd[m].start, sd[m].end, 'skip');
          }
        }
      }

      // Deduplicate identical ranges
      var deduped = [];
      var seen = {};
      for (var d = 0; d < ranges.length; d++) {
        var key = ranges[d].start + '-' + ranges[d].end;
        if (!seen[key]) {
          seen[key] = true;
          deduped.push(ranges[d]);
        }
      }
      deduped.sort(function (a, b) { return a.start - b.start; });
      return deduped;
    },

    /* Convert text to a Blob URL (safe on Chromium 68 / webOS 5) */
    textToBlobUrl: function (content, mimeType) {
      try {
        var blob = new Blob([content], { type: mimeType || 'text/vtt;charset=utf-8' });
        return URL.createObjectURL(blob);
      } catch (e) {
        return 'data:' + (mimeType || 'text/vtt') + ';charset=utf-8,' + encodeURIComponent(content);
      }
    },

    /*
     * Abort-safe XHR GET helper (supports AbortSignal if available, plus direct .abort() handle)
     */
    xhrGet: function (url, options, callback) {
      var opts = options || {};
      var timeout = typeof opts.timeout === 'number' ? opts.timeout : 7000;
      var responseType = opts.responseType || 'json';
      var xhr = new XMLHttpRequest();
      var done = false;
      var aborted = false;

      function finish(err, data, status) {
        if (done || aborted) return;
        done = true;
        callback(err, data, status);
      }

      var handle = {
        xhr: xhr,
        abort: function () {
          if (aborted || done) return;
          aborted = true;
          done = true;
          try { xhr.abort(); } catch (e) {}
        }
      };

      if (opts.signal) {
        if (opts.signal.aborted) {
          aborted = true;
          done = true;
          return handle;
        }
        if (typeof opts.signal.addEventListener === 'function') {
          opts.signal.addEventListener('abort', function () { handle.abort(); });
        }
      }

      try {
        xhr.open('GET', url, true);
        xhr.timeout = timeout;
        if (opts.headers) {
          for (var key in opts.headers) {
            if (opts.headers.hasOwnProperty(key)) {
              xhr.setRequestHeader(key, opts.headers[key]);
            }
          }
        }
        xhr.onload = function () {
          if (aborted) return;
          if (xhr.status >= 200 && xhr.status < 300) {
            if (responseType === 'text') {
              finish(null, xhr.responseText, xhr.status);
            } else {
              try {
                var parsed = JSON.parse(xhr.responseText);
                finish(null, parsed, xhr.status);
              } catch (parseErr) {
                finish(new Error('Invalid JSON response'), null, xhr.status);
              }
            }
          } else {
            finish(new Error('HTTP ' + xhr.status), null, xhr.status);
          }
        };
        xhr.onabort = function () {
          aborted = true;
          done = true;
        };
        xhr.ontimeout = function () {
          finish(new Error('Request timed out'), null, 0);
        };
        xhr.onerror = function () {
          finish(new Error('Network error'), null, 0);
        };
        xhr.send();
      } catch (e) {
        finish(e, null, 0);
      }
      return handle;
    },

    debounce: function (fn, delay) {
      var timer = null;
      return function () {
        var ctx = this;
        var args = arguments;
        if (timer) clearTimeout(timer);
        timer = setTimeout(function () {
          timer = null;
          fn.apply(ctx, args);
        }, delay);
      };
    },

    /*
     * Official Cinemana `simpleSearch` keyword encoder:
     * Matches Cinemana's exact `m0(x0(isArabic ? kw : escape(kw)))` pipeline:
     * UTF-8 bytes -> Base64 -> URL-safe (strip `=`, `+` -> `-`, `/` -> `_`).
     */
    encodeCinemanaSearchKey: function (keyword) {
      var raw = String(keyword || '').trim();
      if (!raw) return '';
      var prepared = /[\u0600-\u06FF]/.test(raw) ? raw : escape(raw);
      // UTF-8 encode to binary string (Chromium 68 / ES5 safe without TextEncoder dependency)
      var utf8 = unescape(encodeURIComponent(prepared));
      var b64 = '';
      if (typeof btoa === 'function') {
        b64 = btoa(utf8);
      } else if (typeof Buffer !== 'undefined') {
        b64 = Buffer.from(prepared, 'utf8').toString('base64');
      } else {
        return encodeURIComponent(raw);
      }
      return b64.replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
    },

    /*
     * Normalize Arabic & Latin text for typo-tolerant matching:
     * - Strips Arabic diacritics (tashkeel) and tatweel
     * - Unifies alef forms (أ إ آ ٱ -> ا), ta marbuta (ة -> ه), alef maksura (ى -> ي), hamza (ؤ ئ -> ء)
     * - Lowercases Latin and collapses punctuation/whitespace
     */
    normalizeSearchText: function (text) {
      if (!text) return '';
      return String(text)
        .toLowerCase()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .replace(/[ؤئ]/g, 'ء')
        .replace(/['"`.,:;!?()\[\]{}\-_\/\\+\u2013\u2014\u060C\u061B\u061F]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    },

    /*
     * Fast Damerau-Levenshtein edit distance (handles insertions, deletions,
     * substitutions, and adjacent transpositions like "spidre" <-> "spider")
     */
    editDistance: function (a, b, maxDist) {
      var s = String(a || '');
      var t = String(b || '');
      var m = s.length;
      var n = t.length;
      var limit = typeof maxDist === 'number' ? maxDist : 3;
      if (Math.abs(m - n) > limit) return limit + 1;
      if (m === 0) return n;
      if (n === 0) return m;

      var prev2 = new Array(n + 1);
      var prev = new Array(n + 1);
      var curr = new Array(n + 1);
      var i, j;

      for (j = 0; j <= n; j++) prev[j] = j;

      for (i = 1; i <= m; i++) {
        curr[0] = i;
        var rowMin = curr[0];
        var sc = s.charCodeAt(i - 1);
        for (j = 1; j <= n; j++) {
          var tc = t.charCodeAt(j - 1);
          var cost = sc === tc ? 0 : 1;
          var del = prev[j] + 1;
          var ins = curr[j - 1] + 1;
          var sub = prev[j - 1] + cost;
          var val = del < ins ? del : ins;
          if (sub < val) val = sub;

          if (i > 1 && j > 1 && sc === t.charCodeAt(j - 2) && s.charCodeAt(i - 2) === tc) {
            var trans = prev2[j - 2] + 1;
            if (trans < val) val = trans;
          }
          curr[j] = val;
          if (val < rowMin) rowMin = val;
        }
        if (rowMin > limit) return limit + 1;
        for (j = 0; j <= n; j++) {
          prev2[j] = prev[j];
          prev[j] = curr[j];
        }
      }
      return prev[n];
    },

    /*
     * Score how well a Cinemana item matches a user query (0..110),
     * handling Arabic normalization, partial words, and minor typos (edit distance <= 2).
     */
    fuzzyScoreItem: function (item, rawQuery) {
      if (!item) return 0;
      var q = this.normalizeSearchText(rawQuery);
      if (!q) return 0;

      var titles = [];
      if (item.en_title) titles.push(this.normalizeSearchText(item.en_title));
      if (item.ar_title) titles.push(this.normalizeSearchText(item.ar_title));
      if (item.custom_en_title) titles.push(this.normalizeSearchText(item.custom_en_title));
      if (item.custom_ar_title) titles.push(this.normalizeSearchText(item.custom_ar_title));

      var qTokens = q.split(' ').filter(function (w) { return w.length > 0; });
      var best = 0;

      for (var i = 0; i < titles.length; i++) {
        var title = titles[i];
        if (!title) continue;
        var score = 0;

        if (title === q) {
          score = 100;
        } else if (title.indexOf(q) === 0) {
          score = 92;
        } else if (title.indexOf(q) !== -1) {
          score = 84;
        } else {
          var tTokens = title.split(' ').filter(function (w) { return w.length > 0; });

          // Full-string fuzzy match for single-word or close multi-word typos
          var fullMax = q.length <= 4 ? 1 : 2;
          var fullDist = this.editDistance(q, title, fullMax);
          if (fullDist <= fullMax) {
            score = Math.max(score, 82 - fullDist * 10);
          }

          // Token-level fuzzy matching (handles typos in any word or missing "ال")
          if (qTokens.length && tTokens.length) {
            var matchedWeight = 0;
            for (var qt = 0; qt < qTokens.length; qt++) {
              var qw = qTokens[qt];
              var qwNoAl = (qw.indexOf('ال') === 0 && qw.length > 3) ? qw.substring(2) : qw;
              var bestTok = 0;

              for (var tt = 0; tt < tTokens.length; tt++) {
                var tw = tTokens[tt];
                var twNoAl = (tw.indexOf('ال') === 0 && tw.length > 3) ? tw.substring(2) : tw;

                if (tw === qw || twNoAl === qwNoAl) {
                  bestTok = 1.0;
                  break;
                }
                if (tw.indexOf(qw) === 0 || (qwNoAl.length >= 3 && twNoAl.indexOf(qwNoAl) === 0)) {
                  if (0.9 > bestTok) bestTok = 0.9;
                } else if (qw.length >= 3 && (tw.indexOf(qw) !== -1 || qw.indexOf(tw) !== -1)) {
                  if (0.78 > bestTok) bestTok = 0.78;
                } else if (qw.length >= 3 && tw.length >= 3) {
                  var maxD = qw.length <= 4 ? 1 : 2;
                  var d1 = this.editDistance(qw, tw, maxD);
                  var d2 = (qwNoAl !== qw || twNoAl !== tw) ? this.editDistance(qwNoAl, twNoAl, maxD) : d1;
                  var d = d1 < d2 ? d1 : d2;
                  if (d <= maxD) {
                    var tokScore = d === 1 ? 0.76 : 0.58;
                    if (tokScore > bestTok) bestTok = tokScore;
                  }
                }
              }
              matchedWeight += bestTok;
            }

            var avgRatio = matchedWeight / qTokens.length;
            if (avgRatio >= 0.5) {
              var tokenScore = Math.round(avgRatio * 76);
              if (tokenScore > score) score = tokenScore;
            }
          }
        }

        if (score > best) best = score;
      }

      if (best > 0) {
        // Gentle popularity tie-breaker using IMDb stars
        var stars = parseFloat(item.stars || 0);
        if (isFinite(stars) && stars > 0) {
          best += Math.min(5, stars * 0.5);
        }
      }
      return best;
    },

    /*
     * Build smart server fallback queries when the exact keyword yields too few results
     * (handles Arabic orthography differences, extra/missing "ال", typos in one word, or single-word typos)
     */
    buildTypoFallbackQueries: function (rawQuery) {
      var trimmed = String(rawQuery || '').trim().replace(/\s+/g, ' ');
      if (!trimmed || trimmed.length < 3) return [];

      var candidates = [];
      var seen = {};
      seen[trimmed.toLowerCase()] = true;

      function pushCand(q) {
        var clean = String(q || '').trim();
        if (!clean || clean.length < 2) return;
        var k = clean.toLowerCase();
        if (!seen[k]) {
          seen[k] = true;
          candidates.push(clean);
        }
      }

      // 1. Arabic orthography normalized variant (أ/إ/آ -> ا, ى -> ي, strip tashkeel/tatweel)
      if (/[\u0600-\u06FF]/.test(trimmed)) {
        var arNorm = trimmed
          .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
          .replace(/[أإآٱ]/g, 'ا')
          .replace(/ى/g, 'ي');
        pushCand(arNorm);
        // Strip leading "ال" from Arabic words (e.g. "السفاح" -> "سفاح")
        var noAl = arNorm.replace(/(^|\s)ال(?=[\u0600-\u06FF]{3,})/g, '$1').trim();
        pushCand(noAl);
        // Swap final ه <-> ة if present
        if (/ه(\s|$)/.test(arNorm)) pushCand(arNorm.replace(/ه(\s|$)/g, 'ة$1'));
        else if (/ة(\s|$)/.test(arNorm)) pushCand(arNorm.replace(/ة(\s|$)/g, 'ه$1'));
      }

      // 2. Multi-word query: try longest distinctive token(s) so a typo in 1 word still finds the title
      var words = trimmed.split(' ').filter(function (w) { return w.length >= 2; });
      var stopWords = { the: 1, and: 1, of: 1, in: 1, to: 1, for: 1, a: 1, an: 1, في: 1, من: 1, على: 1, عن: 1, الى: 1, مع: 1 };
      var meaningful = [];
      for (var i = 0; i < words.length; i++) {
        if (!stopWords[words[i].toLowerCase()]) meaningful.push(words[i]);
      }

      if (words.length >= 2) {
        // Sort meaningful tokens longest-first
        meaningful.sort(function (a, b) { return b.length - a.length; });
        for (var m = 0; m < Math.min(2, meaningful.length); m++) {
          if (meaningful[m].length >= 3) {
            pushCand(meaningful[m]);
          }
        }
      }

      // 3. Prefix stem fallback for single-word typos (e.g. "interstelar" -> "interst", "batmn" -> "batm", "avngers" -> "avng")
      var primaryWord = meaningful.length ? meaningful[0] : (words[0] || trimmed);
      if (primaryWord.length >= 5) {
        var stemLen = primaryWord.length >= 8 ? Math.max(4, primaryWord.length - 3) : Math.max(3, primaryWord.length - 2);
        pushCand(primaryWord.substring(0, stemLen));
        // Also try first 4 chars if typo was near the middle/end
        if (primaryWord.length >= 6 && stemLen > 4) {
          pushCand(primaryWord.substring(0, 4));
        }
      } else if (primaryWord.length === 4) {
        pushCand(primaryWord.substring(0, 3));
      }

      return candidates.slice(0, 3);
    },

    closestByClass: function (el, className) {
      var curr = el;
      while (curr && curr !== document) {
        if (curr.classList && curr.classList.contains(className)) {
          return curr;
        }
        curr = curr.parentNode;
      }
      return null;
    }
  };

  global.CinemanaUtils = Utils;
})(typeof window !== 'undefined' ? window : globalThis);
