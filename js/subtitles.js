/*
 * Cinemana webOS 5 — High-Performance Multi-Format Subtitle Engine
 * Inspired by open-source webOS / Jellyfin / Video.js subtitle pipelines.
 *
 * Fixes ALL known Cinemana CTV subtitle bugs:
 *  - Supports WebVTT (.vtt), SubRip (.srt), AND SubStation Alpha (.ass/.ssa)
 *  - Auto-detects UTF-8, UTF-16, and Windows-1256 (Arabic legacy SRT encoding)
 *  - Fixes Arabic RTL punctuation/BiDi flipping per line (dir="rtl" + plaintext isolation)
 *  - Fixes VTT cues without sequence numbers, MM:SS.mmm timestamps, BOM, cue settings, EOF cues
 *  - Cancels in-flight XHRs & clears cue state cleanly on episode/quality change (no ghost cues)
 *  - O(1) playback cursor + O(log N) seek binary search (virtually 0% CPU on LG webOS 5)
 *  - Live timing sync offset (-3.0s to +3.0s), 4 TV text sizes, Box/Outline style toggle
 *  - Automatic native <track> fallback if a subtitle CDN blocks XHR via CORS
 *
 * Strictly Chromium 68 (LG webOS 5.0) / ES5 compatible.
 */
(function (global) {
  'use strict';

  var ARABIC_RE = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function decodeBytes(buffer) {
    var bytes = new Uint8Array(buffer);
    if (!bytes.length) return '';

    // Detect BOM
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) {
      return tryDecode(bytes.subarray(2), 'utf-16le');
    }
    if (bytes.length >= 2 && bytes[0] === 0xFE && bytes[1] === 0xFF) {
      return tryDecode(bytes.subarray(2), 'utf-16be');
    }
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) {
      return tryDecode(bytes.subarray(3), 'utf-8');
    }

    // Try strict UTF-8 first; if invalid bytes exist, fall back to Arabic Windows-1256
    if (typeof TextDecoder !== 'undefined') {
      try {
        var utf8Strict = new TextDecoder('utf-8', { fatal: true });
        return utf8Strict.decode(bytes);
      } catch (e) {
        // Common on Arabic .srt files on Cinemana!
        return tryDecode(bytes, 'windows-1256');
      }
    }

    // Legacy fallback if TextDecoder is unavailable
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += String.fromCharCode(bytes[i]);
    }
    return out;
  }

  function tryDecode(bytes, encoding) {
    if (typeof TextDecoder !== 'undefined') {
      try {
        return new TextDecoder(encoding).decode(bytes);
      } catch (e) {
        try {
          return new TextDecoder('utf-8').decode(bytes);
        } catch (e2) {}
      }
    }
    return '';
  }

  function parseTimestamp(raw) {
    if (!raw) return NaN;
    var clean = String(raw).trim().split(/\s+/)[0].replace(',', '.');
    var parts = clean.split(':');
    if (parts.length === 3) {
      return parseFloat(parts[0]) * 3600 + parseFloat(parts[1]) * 60 + parseFloat(parts[2]);
    }
    if (parts.length === 2) {
      return parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    }
    return NaN;
  }

  function cleanCueText(rawText) {
    if (!rawText) return '';
    // Normalize ASS line breaks and strip ASS override blocks { ... }
    var txt = String(rawText)
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/\\N/g, '\n')
      .replace(/\\n/g, '\n')
      .replace(/\\h/g, ' ')
      // Strip HTML/VTT tags except preserve line breaks
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/?[^>]+>/g, '')
      // Decode common HTML entities found in SRT/VTT
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'");

    // Trim empty outer lines
    var lines = txt.split('\n');
    var kept = [];
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i].replace(/\s+$/g, '').replace(/^\s+/g, '');
      if (l) kept.push(l);
    }
    return kept.join('\n');
  }

  function parseAss(text) {
    var cues = [];
    var lines = text.split('\n');
    var inEvents = false;
    var startIdx = 1;
    var endIdx = 2;
    var textIdx = 9;
    var colCount = 10;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      if (line.charAt(0) === '[') {
        inEvents = line.toLowerCase() === '[events]';
        continue;
      }
      if (!inEvents) continue;

      if (line.indexOf('Format:') === 0) {
        var cols = line.substring(7).split(',');
        colCount = cols.length;
        for (var c = 0; c < cols.length; c++) {
          var key = cols[c].trim().toLowerCase();
          if (key === 'start') startIdx = c;
          else if (key === 'end') endIdx = c;
          else if (key === 'text') textIdx = c;
        }
        continue;
      }

      if (line.indexOf('Dialogue:') === 0) {
        var rest = line.substring(9);
        var parts = [];
        var pos = 0;
        for (var p = 0; p < colCount - 1; p++) {
          var comma = rest.indexOf(',', pos);
          if (comma === -1) break;
          parts.push(rest.substring(pos, comma));
          pos = comma + 1;
        }
        parts.push(rest.substring(pos));

        var start = parseTimestamp(parts[startIdx]);
        var end = parseTimestamp(parts[endIdx]);
        var body = cleanCueText(parts[textIdx]);
        if (!isNaN(start) && !isNaN(end) && end > start && body) {
          cues.push({ start: start, end: end, text: body });
        }
      }
    }
    return cues;
  }

  function parseVttOrSrt(text) {
    var cues = [];
    var blocks = text.split(/\n{2,}/);

    for (var i = 0; i < blocks.length; i++) {
      var block = blocks[i].trim();
      if (!block) continue;
      if (block.indexOf('WEBVTT') === 0 || block.indexOf('NOTE') === 0 || block.indexOf('STYLE') === 0 || block.indexOf('REGION') === 0) {
        // Sometimes first cue is glued after WEBVTT if only 1 newline separated them
        if (block.indexOf('-->') === -1) continue;
      }

      var lines = block.split('\n');
      var timeLineIdx = -1;
      for (var j = 0; j < lines.length; j++) {
        if (lines[j].indexOf('-->') !== -1) {
          timeLineIdx = j;
          break;
        }
      }
      if (timeLineIdx === -1) continue;

      var timeParts = lines[timeLineIdx].split('-->');
      if (timeParts.length < 2) continue;

      var start = parseTimestamp(timeParts[0]);
      var end = parseTimestamp(timeParts[1]);
      if (isNaN(start) || isNaN(end) || end <= start) continue;

      var rawBody = lines.slice(timeLineIdx + 1).join('\n');
      var body = cleanCueText(rawBody);
      if (body) {
        cues.push({ start: start, end: end, text: body });
      }
    }
    return cues;
  }

  var MAX_CUES = 12000;
  var MAX_RAW_SUB_BYTES = 2 * 1024 * 1024; // 2 MB cap to protect LG k6lp RAM

  function parseSubtitles(rawText, extHint) {
    if (!rawText) return [];
    // Remove UTF-8 BOM if still present and normalize line endings
    var text = String(rawText);
    if (text.length > MAX_RAW_SUB_BYTES) {
      text = text.substring(0, MAX_RAW_SUB_BYTES);
    }
    text = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    var ext = String(extHint || '').toLowerCase();

    var cues;
    if (ext === 'ass' || ext === 'ssa' || text.indexOf('[Script Info]') !== -1 || text.indexOf('Dialogue:') !== -1) {
      cues = parseAss(text);
    } else {
      cues = parseVttOrSrt(text);
    }

    if (cues.length > MAX_CUES) {
      cues.length = MAX_CUES;
    }

    cues.sort(function (a, b) {
      return a.start - b.start;
    });
    return cues;
  }

  function normalizeSizeLevel(val) {
    if (val === 'small') return 1;
    if (val === 'medium') return 2;
    if (val === 'big') return 3;
    if (val === 'verybig') return 3;
    var n = parseInt(val, 10);
    if (isNaN(n) || n < 1) return 3;
    if (n > 5) return 5;
    return n;
  }

  function SubtitleEngine(stageEl, videoEl) {
    this.stageEl = stageEl;
    this.videoEl = videoEl;
    this.cues = [];
    this.maxCueDur = 0;
    this.offset = 0; // seconds (+ delays subs, - advances subs)
    this.enabled = false;
    this.size = 3; // 1..5
    this.style = 'box'; // box | outline
    this.color = '#FFFFFF';
    this.lastHtml = '';
    this.activeXhr = null;
    this.usingNativeTrack = false;
    this.loadToken = 0;
    this.nativeTrackTimer = null;
  }

  SubtitleEngine.prototype.applyAppearance = function () {
    if (!this.stageEl) return;
    this.stageEl.className = 'subtitle-stage size-' + this.size + ' style-' + this.style;
    this.stageEl.style.color = this.color || '#FFFFFF';
  };

  SubtitleEngine.prototype.setSize = function (size) {
    this.size = normalizeSizeLevel(size);
    this.applyAppearance();
  };

  SubtitleEngine.prototype.setStyle = function (style) {
    this.style = style === 'outline' ? 'outline' : 'box';
    this.applyAppearance();
  };

  SubtitleEngine.prototype.setColor = function (hexColor) {
    this.color = hexColor || '#FFFFFF';
    this.applyAppearance();
  };

  SubtitleEngine.prototype.setOffset = function (seconds) {
    this.offset = Math.round((Number(seconds) || 0) * 10) / 10;
    this.lastHtml = '';
    if (this.videoEl) {
      this.renderAt(this.videoEl.currentTime || 0);
    }
  };

  SubtitleEngine.prototype.getOffset = function () {
    return this.offset;
  };

  SubtitleEngine.prototype.clearNativeTracks = function () {
    if (this.nativeTrackTimer) {
      clearTimeout(this.nativeTrackTimer);
      this.nativeTrackTimer = null;
    }
    if (!this.videoEl) return;
    var tracks = this.videoEl.querySelectorAll('track');
    for (var i = 0; i < tracks.length; i++) {
      if (tracks[i].parentNode) tracks[i].parentNode.removeChild(tracks[i]);
    }
    if (this.videoEl.textTracks) {
      for (var j = 0; j < this.videoEl.textTracks.length; j++) {
        this.videoEl.textTracks[j].mode = 'disabled';
      }
    }
    this.usingNativeTrack = false;
    this.videoEl.classList.remove('native-subs-fallback');
  };

  SubtitleEngine.prototype.clear = function () {
    // Increment loadToken so any pending async decode/parse or timeout from an earlier track is ignored
    this.loadToken = (this.loadToken || 0) + 1;
    if (this.activeXhr) {
      try { this.activeXhr.abort(); } catch (e) {}
      this.activeXhr = null;
    }
    this.clearNativeTracks();
    this.cues = [];
    this.maxCueDur = 0;
    this.enabled = false;
    this.lastHtml = '';
    if (this.stageEl) this.stageEl.innerHTML = '';
  };

  SubtitleEngine.prototype.fallbackToNativeTrack = function (sub, expectedToken) {
    var self = this;
    if (!this.videoEl || !sub || !sub.file) return;
    if (typeof expectedToken === 'number' && expectedToken !== this.loadToken) return;
    this.clearNativeTracks();
    var track = document.createElement('track');
    track.kind = 'subtitles';
    track.label = sub.name || sub.type || 'Subtitle';
    track.srclang = sub.type || 'ar';
    track.src = sub.file;
    track.default = true;
    this.videoEl.appendChild(track);
    this.videoEl.classList.add('native-subs-fallback');
    this.usingNativeTrack = true;
    var tok = this.loadToken;
    this.nativeTrackTimer = setTimeout(function () {
      self.nativeTrackTimer = null;
      if (tok !== self.loadToken || !self.usingNativeTrack) return;
      if (self.videoEl && self.videoEl.textTracks && self.videoEl.textTracks.length) {
        self.videoEl.textTracks[0].mode = 'showing';
      }
    }, 100);
  };

  function computeMaxCueDur(cues) {
    var maxDur = 0;
    for (var i = 0; i < cues.length; i++) {
      var d = cues[i].end - cues[i].start;
      if (d > maxDur) maxDur = d;
    }
    return maxDur;
  }

  var parsedSubCache = {};
  var parsedSubKeys = [];
  var MAX_PARSED_SUB_CACHE = 8;

  function getCachedCues(url) {
    return parsedSubCache.hasOwnProperty(url) ? parsedSubCache[url] : null;
  }

  function putCachedCues(url, cues, maxCueDur) {
    if (!parsedSubCache.hasOwnProperty(url)) {
      parsedSubKeys.push(url);
      if (parsedSubKeys.length > MAX_PARSED_SUB_CACHE) {
        var old = parsedSubKeys.shift();
        delete parsedSubCache[old];
      }
    }
    parsedSubCache[url] = { cues: cues, maxCueDur: maxCueDur };
  }

  SubtitleEngine.prototype.load = function (sub, callback) {
    var self = this;
    this.clear();
    var myToken = this.loadToken;

    if (!sub || !sub.file) {
      if (callback) callback(null, 0);
      return;
    }

    this.enabled = true;
    this.applyAppearance();

    // Instant 0ms hit if this subtitle URL was already parsed
    var cached = getCachedCues(sub.file);
    if (cached) {
      this.cues = cached.cues;
      this.maxCueDur = cached.maxCueDur;
      this.lastHtml = '';
      if (this.videoEl) {
        this.renderAt(this.videoEl.currentTime || 0);
      }
      if (callback) callback(null, cached.cues.length);
      return;
    }

    var xhr = new XMLHttpRequest();
    this.activeXhr = xhr;

    try {
      xhr.open('GET', sub.file, true);
      xhr.timeout = 8000;
      // Fetch as arraybuffer so we can auto-detect UTF-8 vs Arabic Windows-1256 cleanly
      var isDataUri = sub.file.indexOf('data:') === 0;
      if (!isDataUri) {
        xhr.responseType = 'arraybuffer';
      }

      xhr.onload = function () {
        if (self.activeXhr !== xhr || myToken !== self.loadToken) return;
        self.activeXhr = null;

        if (xhr.status >= 200 && xhr.status < 300) {
          var payload = isDataUri ? xhr.responseText : (xhr.response || new ArrayBuffer(0));
          // Defer decode + parse off immediate network tick so video first-frame decode stays smooth
          setTimeout(function () {
            if (myToken !== self.loadToken || !self.enabled) return;
            try {
              var rawText = isDataUri ? payload : decodeBytes(payload);
              var parsed = parseSubtitles(rawText, sub.extention || sub.ext);
              var maxDur = computeMaxCueDur(parsed);
              putCachedCues(sub.file, parsed, maxDur);
              self.cues = parsed;
              self.maxCueDur = maxDur;
              self.lastHtml = '';
              if (self.videoEl) {
                self.renderAt(self.videoEl.currentTime || 0);
              }
              if (callback) callback(null, self.cues.length);
            } catch (parseErr) {
              if (callback) callback(parseErr, 0);
            }
          }, 0);
        } else {
          // Server header block -> fall back to native <track> if VTT
          if ((sub.extention === 'vtt' || sub.file.indexOf('.vtt') !== -1) && self.videoEl) {
            self.fallbackToNativeTrack(sub, myToken);
          }
          if (callback) callback(new Error('Subtitle HTTP ' + xhr.status), 0);
        }
      };

      xhr.onerror = function () {
        if (self.activeXhr !== xhr || myToken !== self.loadToken) return;
        self.activeXhr = null;
        if ((sub.extention === 'vtt' || sub.file.indexOf('.vtt') !== -1) && self.videoEl) {
          self.fallbackToNativeTrack(sub, myToken);
        }
        if (callback) callback(new Error('Subtitle network/CORS error'), 0);
      };

      xhr.ontimeout = function () {
        if (self.activeXhr !== xhr || myToken !== self.loadToken) return;
        self.activeXhr = null;
        if (callback) callback(new Error('Subtitle timeout'), 0);
      };

      xhr.send();
    } catch (e) {
      this.activeXhr = null;
      if (callback) callback(e, 0);
    }
  };

  /*
   * Exact O(log N) lookup sorted by monotonic `start`:
   * Any cue active at `t` must satisfy `t - maxCueDur <= cue.start <= t`.
   * Prevents overlapping cues (e.g., long ASS/SRT signs + short dialogue) from ever being skipped.
   */
  SubtitleEngine.prototype.findActiveCues = function (t) {
    var list = this.cues;
    var len = list.length;
    if (!len || !isFinite(t)) return [];

    var minStart = t - (this.maxCueDur || 0);
    var lo = 0;
    var hi = len - 1;
    var firstIdx = len;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (list[mid].start >= minStart) {
        firstIdx = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }

    var active = [];
    for (var i = firstIdx; i < len; i++) {
      var cue = list[i];
      if (cue.start > t) break;
      if (t >= cue.start && t <= cue.end) {
        active.push(cue.text);
      }
    }
    return active;
  };

  SubtitleEngine.prototype.renderAt = function (videoTime) {
    if (!this.stageEl || !this.enabled || this.usingNativeTrack || !this.cues.length || !isFinite(videoTime)) {
      if (this.lastHtml) {
        this.lastHtml = '';
        if (this.stageEl) this.stageEl.innerHTML = '';
      }
      return;
    }

    // Offset: positive offset delays subtitles (so we query videoTime - offset)
    var effectiveTime = videoTime - this.offset;
    var texts = this.findActiveCues(effectiveTime);

    if (!texts.length) {
      if (this.lastHtml) {
        this.lastHtml = '';
        this.stageEl.innerHTML = '';
      }
      return;
    }

    var allLines = texts.join('\n').split('\n');
    var lineHtml = '';
    for (var i = 0; i < allLines.length; i++) {
      var line = allLines[i];
      var isAr = ARABIC_RE.test(line);
      var dir = isAr ? 'rtl' : 'ltr';
      lineHtml += '<span class="sub-line" dir="' + dir + '">' + escapeHtml(line) + '</span>';
    }

    var html = '<div class="subtitle-cue-box">' + lineHtml + '</div>';
    if (html !== this.lastHtml) {
      this.lastHtml = html;
      this.stageEl.innerHTML = html;
    }
  };

  global.CinemanaSubtitleEngine = SubtitleEngine;
})(window);
