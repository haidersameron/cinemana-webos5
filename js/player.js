/*
 * Cinemana CTV v3.0 — Ultra-Fast Native HTML5 TV Video Player (Android-Parity Pipeline)
 *
 * Optimizations mirrored from decompiled Android `cinemana/player`:
 *  - Consumes prefetched `transcoddedFiles`, subtitles & skipping ranges for near-0ms TTFF
 *  - 120s Signed CDN URL Expiry Guard on playback start & quality switching (auto-refreshes if expiring)
 *  - Triggers `video.play()` immediately on `loadedmetadata` / `canplay` with zero artificial delay
 *  - Keeps LG webOS hardware video plane unobstructed (no CSS filter/backdrop-filter on <video>)
 *  - Throttles progress-bar/time DOM writes to 500ms intervals while keeping RTL subtitles crisp
 *  - Parses ALL Android subtitle & skip-intro fields (`translations`, `arTranslationFilePath`,
 *    `arTranslationFilePathVTT`, `introSkipping`, `skippingDurations: {start:[], end:[]}`)
 *  - Prefetches next episode streams + subtitles 45s before episode end for instant auto-play
 *  - Preserves 5-level Subtitle Size Slider (1..5 up to 82px), 5 Subtitle Colors, Box/Outline style,
 *    ±0.5s Sync Offset, 3s OSD auto-hide, and instant hide-controls Full Screen button
 *
 * Strictly Chromium 68 / ES5 compatible.
 */
(function (global) {
  'use strict';

  var Utils = global.CinemanaUtils;
  var I18n = global.CinemanaI18n;
  var Storage = global.CinemanaStorage;
  var API = global.CinemanaAPI;
  var Nav = global.SpatialNav;

  var PROGRESS_UI_THROTTLE_MS = 500;
  var SUB_SYNC_INTERVAL_MS = 120;

  var MAX_RECOVERY_ATTEMPTS = 2;
  var STALL_WATCHDOG_MS = 18000;
  var STARTUP_WATCHDOG_MS = 15000;
  var STABLE_PLAY_RESET_MS = 25000;

  var state = {
    initialized: false,
    open: false,
    item: null,
    episodes: [],
    currentEpisodeIndex: -1,
    files: [],
    selectedFileIndex: 0,
    lastWorkingFileIndex: -1,
    switchingFromIndex: -1,
    triedFileIndices: {},
    subtitles: [],
    selectedSubIndex: -1,
    skipRanges: [],
    osdVisible: false,
    osdTimer: null,
    drawerMode: null, // 'quality' | 'subtitles' | 'episodes' | null
    progressTimer: null,
    stallTimer: null,
    startupTimer: null,
    subTimer: null,
    upNextActive: false,
    upNextCancelled: false,
    upNextCountdown: 12,
    upNextTimer: null,
    onCloseCallback: null,
    lastProgressUiUpdate: 0,
    lastKnownTime: 0,
    nextEpPrefetched: false,
    loadSeq: 0,
    recoveryAttempts: 0,
    stablePlayStart: 0,
    initialPlayShown: false,
    isResettingMedia: false,
    needsReloadOnResume: false,
    userTouchedSub: false
  };

  var dom = {};
  var subEngine = null;
  var activeStreamCleanup = null;
  var skipAutoFocused = false;
  var lastDrawerTrigger = null;

  var SVG_PLAY = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
  var SVG_PAUSE = '<svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>';

  function cacheDom() {
    dom.overlay = document.getElementById('player-overlay');
    dom.video = document.getElementById('tv-video');
    dom.osd = document.getElementById('player-osd');
    dom.subtitleStage = document.getElementById('subtitle-stage');
    dom.spinner = document.getElementById('player-spinner');
    dom.spinnerText = document.getElementById('player-spinner-text');
    dom.skipBtn = document.getElementById('btn-skip-intro');
    dom.skipLabel = document.getElementById('skip-intro-label');
    dom.upnextCard = document.getElementById('upnext-card');
    dom.upnextCountdown = document.getElementById('upnext-countdown');
    dom.upnextTitle = document.getElementById('upnext-title');
    dom.btnUpnextPlay = document.getElementById('btn-upnext-play');
    dom.btnUpnextCancel = document.getElementById('btn-upnext-cancel');
    dom.btnBack = document.getElementById('btn-player-back');
    dom.title = document.getElementById('player-title');
    dom.meta = document.getElementById('player-subtitle-meta');
    dom.timeCurrent = document.getElementById('player-time-current');
    dom.timeTotal = document.getElementById('player-time-total');
    dom.seekbar = document.getElementById('player-seekbar');
    dom.seekBuffered = document.getElementById('seekbar-buffered');
    dom.seekFill = document.getElementById('seekbar-fill');
    dom.seekThumb = document.getElementById('seekbar-thumb');
    dom.btnRw = document.getElementById('btn-player-rw');
    dom.btnPlayPause = document.getElementById('btn-player-playpause');
    dom.btnFf = document.getElementById('btn-player-ff');
    dom.btnNext = document.getElementById('btn-player-next');
    dom.btnSubtitles = document.getElementById('btn-player-subtitles');
    dom.lblSubtitles = document.getElementById('lbl-player-subtitles');
    dom.badgeSubtitles = document.getElementById('badge-player-subtitles');
    dom.btnQuality = document.getElementById('btn-player-quality');
    dom.lblQuality = document.getElementById('lbl-player-quality');
    dom.badgeQuality = document.getElementById('badge-player-quality');
    dom.btnEpisodes = document.getElementById('btn-player-episodes');
    dom.lblEpisodes = document.getElementById('lbl-player-episodes');
    dom.drawer = document.getElementById('player-drawer');
    dom.drawerTitle = document.getElementById('drawer-title');
    dom.drawerList = document.getElementById('drawer-list');
    dom.btnDrawerClose = document.getElementById('btn-drawer-close');
  }

  var suppressMouseWakeUntil = 0;
  var lastMouseX = -1;
  var lastMouseY = -1;

  function formatSubBadge(sub) {
    if (!sub) return I18n.t('player.off');
    var t = String(sub.type || '').toLowerCase();
    var n = String(sub.name || '').trim();
    if (t === 'ar' || n.toLowerCase().indexOf('arab') !== -1 || /[\u0600-\u06FF]/.test(n)) {
      return I18n.getLang() === 'ar' ? 'العربية' : 'Arabic';
    }
    if (t === 'en' || n.toLowerCase().indexOf('eng') !== -1) {
      return 'English';
    }
    return n ? n.slice(0, 12) : (t ? t.toUpperCase() : 'ON');
  }

  function cleanSubDisplayName(sub, duplicateNameMap) {
    var raw = String(sub.name || '').trim();
    var t = String(sub.type || '').toLowerCase();
    var base = raw.replace(/\s*\((vtt|srt|ass|ssa)\)\s*$/i, '').replace(/\.(vtt|srt|ass|ssa)$/i, '').trim();
    if (!base) {
      if (t === 'ar') base = 'العربية';
      else if (t === 'en') base = 'English';
      else base = t ? t.toUpperCase() : I18n.t('player.subtitles');
    }
    if (duplicateNameMap && duplicateNameMap[base.toLowerCase()] > 1) {
      var fmt = String(sub.extention || '').toUpperCase();
      if (fmt) return base + ' (' + fmt + ')';
    }
    return base;
  }

  function showSpinner(visible) {
    if (!dom.spinner) return;
    dom.spinnerText.textContent = I18n.t('player.buffering');
    if (visible) dom.spinner.classList.remove('hidden');
    else dom.spinner.classList.add('hidden');
  }

  function showOSD(autoHide) {
    state.osdVisible = true;
    dom.overlay.classList.add('osd-visible');
    updateProgressUI(true);
    if (state.osdTimer) {
      clearTimeout(state.osdTimer);
      state.osdTimer = null;
    }
    if (autoHide !== false && !state.drawerMode) {
      state.osdTimer = setTimeout(function () {
        if (!state.drawerMode && !dom.video.paused) {
          hideOSD();
        }
      }, 3000);
    }
  }

  function hideOSD() {
    if (state.drawerMode) return;
    state.osdVisible = false;
    dom.overlay.classList.remove('osd-visible');
    if (state.osdTimer) {
      clearTimeout(state.osdTimer);
      state.osdTimer = null;
    }
  }

  function updatePlayPauseIcon() {
    if (!dom.btnPlayPause) return;
    dom.btnPlayPause.innerHTML = dom.video.paused ? SVG_PLAY : SVG_PAUSE;
  }

  function seekBy(deltaSeconds) {
    if (!dom.video || !isFinite(dom.video.duration)) return;
    var next = Math.max(0, Math.min(dom.video.duration - 1, dom.video.currentTime + deltaSeconds));
    dom.video.currentTime = next;
    updateProgressUI(true);
    showOSD(true);
  }

  function togglePlayPause() {
    if (!dom.video) return;
    if (dom.video.paused) {
      var p = dom.video.play();
      if (p && typeof p.catch === 'function') p.catch(function () {});
      showOSD(true);
    } else {
      dom.video.pause();
      showOSD(false);
    }
    updatePlayPauseIcon();
  }

  /*
   * Throttled Progress Bar & Time UI Updater (500ms interval during playback)
   * Subtitles & Skip-Intro stay responsive on every timeupdate tick.
   */
  function updateProgressUI(force) {
    var cur = dom.video.currentTime || 0;
    var dur = dom.video.duration || 0;

    // Keep subtitle cues & skip-intro responsive without waiting for 500ms throttle
    if (subEngine) subEngine.renderAt(cur);
    updateSkipIntroVisibility(cur);

    var now = Date.now();
    if (!force && (now - state.lastProgressUiUpdate) < PROGRESS_UI_THROTTLE_MS) {
      return;
    }
    state.lastProgressUiUpdate = now;

    // Only touch progress bar DOM when OSD is visible or forced
    if (force || state.osdVisible) {
      dom.timeCurrent.textContent = Utils.formatTime(cur);
      dom.timeTotal.textContent = Utils.formatTime(dur);

      var ratio = dur > 0 ? Math.min(1, Math.max(0, cur / dur)) : 0;
      dom.seekFill.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
      dom.seekThumb.style.left = (ratio * 100).toFixed(2) + '%';

      if (dom.video.buffered && dom.video.buffered.length > 0 && dur > 0) {
        var bufEnd = dom.video.buffered.end(dom.video.buffered.length - 1);
        var bufRatio = Math.min(1, Math.max(0, bufEnd / dur));
        dom.seekBuffered.style.transform = 'scaleX(' + bufRatio.toFixed(4) + ')';
      } else {
        dom.seekBuffered.style.transform = 'scaleX(0)';
      }
    }

    // Prefetch next episode streams & subtitles 45s before episode ends (instant auto-play!)
    if (!state.nextEpPrefetched && hasNextEpisode() && dur > 60 && (dur - cur) <= 45) {
      state.nextEpPrefetched = true;
      var nextEp = state.episodes[state.currentEpisodeIndex + 1];
      if (nextEp && nextEp.nb) {
        API.prefetchPlayback(nextEp.nb, nextEp);
      }
    }

    checkUpNextTrigger(cur, dur);
  }

  function updateSkipIntroVisibility(curTime) {
    var match = null;
    for (var i = 0; i < state.skipRanges.length; i++) {
      var r = state.skipRanges[i];
      var s = Number(r.start || 0);
      var e = Number(r.end || 0);
      if (e > s && curTime >= s && curTime < e) { match = r; break; }
    }
    if (match && !state.drawerMode) {
      var wasHidden = dom.skipBtn.classList.contains('hidden');
      dom.skipLabel.textContent = I18n.t('actions.skipIntro');
      dom.skipBtn.setAttribute('data-skip-end', String(match.end));
      dom.skipBtn.classList.remove('hidden');
      if (wasHidden && !state.osdVisible && !skipAutoFocused) {
        skipAutoFocused = true;
        Nav.focus(dom.skipBtn, true);
      }
    } else {
      dom.skipBtn.classList.add('hidden');
      skipAutoFocused = false;
    }
  }

  function stopSubTimer() {
    if (state.subTimer) {
      clearInterval(state.subTimer);
      state.subTimer = null;
    }
  }

  function startSubTimer() {
    stopSubTimer();
    if (!state.open || !subEngine || state.selectedSubIndex < 0 || !dom.video || dom.video.paused) return;
    state.subTimer = setInterval(function () {
      if (!state.open || !subEngine || state.selectedSubIndex < 0 || !dom.video || dom.video.paused || document.hidden || document.webkitHidden) {
        if (!state.open || !dom.video || dom.video.paused || state.selectedSubIndex < 0) stopSubTimer();
        return;
      }
      subEngine.renderAt(dom.video.currentTime || 0);
    }, SUB_SYNC_INTERVAL_MS);
  }

  /* ---------------- Subtitle Track Selection ---------------- */
  function selectSubtitleTrack(index) {
    state.selectedSubIndex = index;
    var settings = Storage.getSettings();
    if (subEngine) {
      subEngine.setSize(settings.subtitleSize || 3);
      subEngine.setStyle(settings.subtitleStyle || 'box');
      subEngine.setColor(settings.subtitleColor || '#FFFFFF');
    }

    if (dom.lblSubtitles) dom.lblSubtitles.textContent = I18n.t('player.subtitles');

    if (index < 0 || !state.subtitles[index]) {
      stopSubTimer();
      if (subEngine) subEngine.clear();
      if (dom.badgeSubtitles) dom.badgeSubtitles.textContent = I18n.t('player.off');
      return;
    }

    var sub = state.subtitles[index];
    if (dom.badgeSubtitles) dom.badgeSubtitles.textContent = formatSubBadge(sub);

    if (subEngine) {
      subEngine.load(sub, function () {
        if (state.open && dom.video && !dom.video.paused && state.selectedSubIndex === index) {
          startSubTimer();
        }
      });
    }
  }

  /* ---------------- Up Next ---------------- */
  function hasNextEpisode() {
    return state.episodes.length > 0 && state.currentEpisodeIndex >= 0 && state.currentEpisodeIndex < state.episodes.length - 1;
  }

  function checkUpNextTrigger(curTime, duration) {
    if (!hasNextEpisode()) return;
    // Cancel Up Next card if user seeks backward away from episode end
    if (state.upNextActive && duration > 40 && (duration - curTime) > 18) {
      clearUpNext();
      return;
    }
    if (state.upNextActive || state.upNextCancelled) return;
    if (!Storage.getSettings().autoPlayNext) return;
    if (dom.video && dom.video.paused) return;
    if (duration > 40 && (duration - curTime) <= 15) {
      triggerUpNext();
    }
  }

  function triggerUpNext() {
    var nextEp = state.episodes[state.currentEpisodeIndex + 1];
    if (!nextEp) return;
    state.upNextActive = true;
    var rem = (dom.video && isFinite(dom.video.duration))
      ? Math.ceil(dom.video.duration - (dom.video.currentTime || 0))
      : 12;
    state.upNextCountdown = Math.max(5, Math.min(15, rem));
    dom.upnextTitle.textContent = I18n.pickTitle(nextEp);
    dom.btnUpnextPlay.textContent = I18n.t('actions.playNow');
    dom.btnUpnextCancel.textContent = I18n.t('actions.cancel');
    dom.upnextCountdown.textContent = I18n.t('player.upNextIn') + ' ' + state.upNextCountdown + ' ' + I18n.t('player.seconds');
    dom.upnextCard.classList.remove('hidden');

    if (state.upNextTimer) clearInterval(state.upNextTimer);
    state.upNextTimer = setInterval(function () {
      if (!state.open || !dom.video || dom.video.paused || document.hidden || document.webkitHidden) {
        return;
      }
      state.upNextCountdown -= 1;
      if (state.upNextCountdown <= 0) {
        clearUpNext();
        playEpisodeByIndex(state.currentEpisodeIndex + 1);
      } else {
        dom.upnextCountdown.textContent = I18n.t('player.upNextIn') + ' ' + state.upNextCountdown + ' ' + I18n.t('player.seconds');
      }
    }, 1000);
  }

  function clearUpNext() {
    state.upNextActive = false;
    if (state.upNextTimer) { clearInterval(state.upNextTimer); state.upNextTimer = null; }
    dom.upnextCard.classList.add('hidden');
  }

  /* ---------------- Stream Selection & Instant Startup ---------------- */
  function selectPreferredQualityIndex(files) {
    if (!files || !files.length) return 0;
    var pref = Storage.getSettings().preferredQuality || '1080p';
    for (var i = 0; i < files.length; i++) {
      if (files[i].resolution === pref) return i;
    }
    var order = ['2160p', '1080p', '720p', '480p', '360p', '240p'];
    for (var o = 0; o < order.length; o++) {
      for (var j = 0; j < files.length; j++) {
        if (files[j].resolution === order[o]) return j;
      }
    }
    return 0;
  }

  function clearStallTimer() {
    if (state.stallTimer) {
      clearTimeout(state.stallTimer);
      state.stallTimer = null;
    }
  }

  function clearStartupTimer() {
    if (state.startupTimer) {
      clearTimeout(state.startupTimer);
      state.startupTimer = null;
    }
  }

  /*
   * Independent startup watchdog: fires even while video.paused === true before loadedmetadata
   */
  function armStartupWatchdog() {
    clearStartupTimer();
    if (!state.open || !dom.video) return;
    var seqSnap = state.loadSeq;
    state.startupTimer = setTimeout(function () {
      state.startupTimer = null;
      if (!state.open || seqSnap !== state.loadSeq || !dom.video) return;
      if (dom.video.readyState < 2) {
        attemptPlaybackRecovery('startup');
      }
    }, STARTUP_WATCHDOG_MS);
  }

  function armStallWatchdog() {
    clearStallTimer();
    if (!state.open || !dom.video || dom.video.paused) return;
    var seqSnap = state.loadSeq;
    state.stallTimer = setTimeout(function () {
      state.stallTimer = null;
      if (!state.open || seqSnap !== state.loadSeq || !dom.video || dom.video.paused) return;
      if (dom.video.readyState < 3) {
        attemptPlaybackRecovery('stall');
      }
    }, STALL_WATCHDOG_MS);
  }

  function stopMediaElementSafely() {
    stopSubTimer();
    clearStallTimer();
    clearStartupTimer();
    if (typeof activeStreamCleanup === 'function') {
      activeStreamCleanup();
      activeStreamCleanup = null;
    }
    if (!dom.video) return;
    state.isResettingMedia = true;
    try {
      dom.video.pause();
      dom.video.removeAttribute('src');
      dom.video.load();
    } catch (e) {}
    state.isResettingMedia = false;
  }

  function isSafeMediaUrl(url) {
    if (!url || typeof url !== 'string') return false;
    return /^(https?:\/\/|blob:|data:)/i.test(url.trim());
  }

  function findAlternateQualityIndex() {
    if (!state.files || state.files.length <= 1) return -1;
    var order = ['1080p', '720p', '480p', '360p', '240p', '2160p'];
    for (var o = 0; o < order.length; o++) {
      for (var i = 0; i < state.files.length; i++) {
        if (i !== state.selectedFileIndex && !state.triedFileIndices[i] &&
            state.files[i] && state.files[i].videoUrl &&
            state.files[i].resolution === order[o]) {
          return i;
        }
      }
    }
    for (var j = 0; j < state.files.length; j++) {
      if (j !== state.selectedFileIndex && !state.triedFileIndices[j] &&
          state.files[j] && state.files[j].videoUrl) {
        return j;
      }
    }
    return -1;
  }

  function attemptPlaybackRecovery(reason) {
    if (!state.open || !state.item) return false;
    clearStallTimer();
    clearStartupTimer();
    stopSubTimer();
    state.stablePlayStart = 0;

    var resumeAt = (dom.video && isFinite(dom.video.currentTime) && dom.video.currentTime > 1)
      ? dom.video.currentTime
      : (state.lastKnownTime || 0);

    var mediaErrCode = (dom.video && dom.video.error && typeof dom.video.error.code === 'number')
      ? dom.video.error.code
      : 0;
    var isCodecOrFormatError = (reason === 'error' && (mediaErrCode === 3 || mediaErrCode === 4));

    // 1. If failure happened immediately after a quality switch, roll back cleanly to last working quality
    if (state.switchingFromIndex >= 0 &&
        state.switchingFromIndex !== state.selectedFileIndex &&
        state.files[state.switchingFromIndex]) {
      var fallbackIdx = state.switchingFromIndex;
      state.switchingFromIndex = -1;
      if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('player.errorPlayback'));
      loadStreamFile(fallbackIdx, resumeAt, true);
      return true;
    }

    // 2. Codec / decode / container error (MediaError 3 or 4): try another untried quality/stream instead of re-fetching the same broken codec
    if (isCodecOrFormatError) {
      var altIdx = findAlternateQualityIndex();
      if (altIdx >= 0) {
        var altFile = state.files[altIdx];
        if (global.CinemanaApp && altFile && altFile.resolution) {
          global.CinemanaApp.showToast(I18n.t('toasts.qualitySwitched') + ' ' + altFile.resolution);
        }
        loadStreamFile(altIdx, resumeAt, false);
        return true;
      }
    }

    // 3. Bounded network/expiry recovery (max 2 attempts): re-fetch fresh signed CDN URLs & resume at same position
    if (state.recoveryAttempts < MAX_RECOVERY_ATTEMPTS && state.item.nb && API.getActiveSource() === 'live') {
      state.recoveryAttempts += 1;
      var seqSnap = state.loadSeq;
      var curFile = state.files[state.selectedFileIndex];
      var targetRes = curFile ? curFile.resolution : null;
      showSpinner(true);
      API.getVideoFiles(state.item.nb, function (err, freshFiles) {
        if (!state.open || seqSnap !== state.loadSeq) return;
        if (!err && Array.isArray(freshFiles) && freshFiles.length) {
          state.files = freshFiles;
          var matchedIdx = state.selectedFileIndex;
          if (targetRes) {
            for (var i = 0; i < freshFiles.length; i++) {
              if (freshFiles[i].resolution === targetRes) { matchedIdx = i; break; }
            }
          }
          loadStreamFile(Math.min(matchedIdx, freshFiles.length - 1), resumeAt, true);
        } else {
          showSpinner(false);
          showOSD(false);
          if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('player.errorPlayback'));
        }
      }, { forceRefresh: true, group: 'player' });
      return true;
    }

    // 4. Retries exhausted -> stop retrying and surface clean error + OSD
    showSpinner(false);
    showOSD(false);
    if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('player.errorPlayback'));
    return false;
  }

  function loadStreamFile(index, resumeSeconds, isRetryAfterRefresh) {
    if (!state.open) return;
    var file = state.files[index];
    if (!file || !isSafeMediaUrl(file.videoUrl)) return;
    var seqSnap = state.loadSeq;
    state.triedFileIndices[index] = true;

    // Signed URL Expiry Guard: if URL is within 120s of Expires, auto-refetch fresh URLs before playing
    if (!isRetryAfterRefresh && state.item && state.item.nb && Utils.isSignedUrlExpiring(file.videoUrl, 120)) {
      var targetRes = file.resolution;
      showSpinner(true);
      API.getVideoFiles(state.item.nb, function (err, freshFiles) {
        if (!state.open || seqSnap !== state.loadSeq) return;
        if (!err && Array.isArray(freshFiles) && freshFiles.length) {
          state.files = freshFiles;
          var matchedIdx = index;
          for (var i = 0; i < freshFiles.length; i++) {
            if (freshFiles[i].resolution === targetRes) { matchedIdx = i; break; }
          }
          loadStreamFile(Math.min(matchedIdx, freshFiles.length - 1), resumeSeconds, true);
        } else {
          loadStreamFile(index, resumeSeconds, true);
        }
      }, { forceRefresh: true, group: 'player' });
      return;
    }

    function isDocumentHidden() {
      return Boolean(document.hidden || document.webkitHidden);
    }

    if (typeof activeStreamCleanup === 'function') {
      activeStreamCleanup();
      activeStreamCleanup = null;
    }
    clearStallTimer();
    clearStartupTimer();
    stopSubTimer();
    state.stablePlayStart = 0;

    state.selectedFileIndex = index;
    var resLabel = file.resolution || 'HD';
    if (dom.lblQuality) dom.lblQuality.textContent = I18n.t('player.quality');
    if (dom.badgeQuality) dom.badgeQuality.textContent = resLabel;

    if (isDocumentHidden()) {
      state.needsReloadOnResume = true;
      showSpinner(false);
      updatePlayPauseIcon();
      showOSD(false);
      return;
    }

    showSpinner(true);

    var seekApplied = false;
    var playTriggered = false;

    function applySeekAndPlay() {
      if (!state.open || seqSnap !== state.loadSeq) return;
      if (!seekApplied && resumeSeconds && resumeSeconds > 3 && isFinite(dom.video.duration) && resumeSeconds < dom.video.duration - 5) {
        seekApplied = true;
        try { dom.video.currentTime = resumeSeconds; } catch (e) {}
        if (subEngine) subEngine.renderAt(resumeSeconds);
      }
      if (!playTriggered) {
        playTriggered = true;
        if (isDocumentHidden()) {
          clearStartupTimer();
          showSpinner(false);
          updatePlayPauseIcon();
          showOSD(false);
        } else {
          var playPromise = dom.video.play();
          if (playPromise && typeof playPromise.catch === 'function') {
            playPromise.catch(function () {
              if (!state.open || seqSnap !== state.loadSeq) return;
              clearStartupTimer();
              showSpinner(false);
              updatePlayPauseIcon();
              showOSD(false);
            });
          }
        }
      }
      updatePlayPauseIcon();
      updateProgressUI(true);
    }

    var onMeta = function () {
      dom.video.removeEventListener('loadedmetadata', onMeta);
      if (!state.open || seqSnap !== state.loadSeq) return;
      clearStartupTimer();
      applySeekAndPlay();
    };
    var onCanPlay = function () {
      dom.video.removeEventListener('canplay', onCanPlay);
      if (!state.open || seqSnap !== state.loadSeq) return;
      clearStartupTimer();
      clearStallTimer();
      showSpinner(false);
      applySeekAndPlay();
    };

    activeStreamCleanup = function () {
      dom.video.removeEventListener('loadedmetadata', onMeta);
      dom.video.removeEventListener('canplay', onCanPlay);
    };

    dom.video.addEventListener('loadedmetadata', onMeta);
    dom.video.addEventListener('canplay', onCanPlay);

    // Direct signed CDN URL straight to native <video> element (zero proxy!)
    state.isResettingMedia = false;
    dom.video.src = file.videoUrl;
    dom.video.load();
    armStartupWatchdog();
  }

  /* ---------------- Redesigned Floating Side Drawers (Subtitles / Quality / Episodes) ---------------- */
  function openDrawer(mode, triggerEl) {
    state.drawerMode = mode;
    lastDrawerTrigger = triggerEl || null;
    renderDrawerContent();
    dom.drawer.classList.remove('hidden');
    showOSD(false);
    Nav.setScope('#player-drawer');
    var activeTarget = dom.drawerList.querySelector('.pdrawer-radio-row.active, .pdrawer-ep-row.active') ||
                       dom.drawerList.querySelector('.focusable');
    Nav.focus(activeTarget || dom.btnDrawerClose);
  }

  function renderDrawerContent(focusSelectorAfter) {
    var mode = state.drawerMode;
    dom.drawerList.innerHTML = '';

    if (mode === 'quality') {
      dom.drawerTitle.textContent = I18n.t('player.qualityTitle');
      for (var i = 0; i < state.files.length; i++) {
        (function (idx, f) {
          var isAct = idx === state.selectedFileIndex;
          var btn = document.createElement('button');
          btn.className = 'pdrawer-radio-row focusable' + (isAct ? ' active' : '');
          btn.setAttribute('tabindex', '-1');
          var resText = f.resolution || ('Stream ' + (idx + 1));
          var resTag = resText === '2160p' ? '4K' : ((f.container || '').toUpperCase());
          btn.innerHTML =
            '<span class="pdrawer-radio-main">' +
              '<span class="pdrawer-radio-dot"></span>' +
              '<span class="pdrawer-radio-text">' + Utils.escapeHtml(resText) + '</span>' +
            '</span>' +
            '<span class="pdrawer-radio-right">' + (isAct ? '✓' : Utils.escapeHtml(resTag)) + '</span>';
          btn.onclick = function () {
            if (idx === state.selectedFileIndex) { closeDrawer(); return; }
            var cur = dom.video.currentTime || state.lastKnownTime || 0;
            state.switchingFromIndex = state.lastWorkingFileIndex >= 0 ? state.lastWorkingFileIndex : state.selectedFileIndex;
            state.recoveryAttempts = 0;
            if (f.resolution) Storage.saveSetting('preferredQuality', f.resolution);
            loadStreamFile(idx, cur, false);
            closeDrawer();
            if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('toasts.qualitySwitched') + ' ' + (f.resolution || 'HD'));
          };
          dom.drawerList.appendChild(btn);
        })(i, state.files[i]);
      }
    } else if (mode === 'subtitles') {
      dom.drawerTitle.textContent = I18n.t('player.subtitles');
      var settings = Storage.getSettings();

      // ---- SECTION 1: Select Subtitle (Radio-style rows, clean labels without redundant .VTT clutter) ----
      var sec1 = document.createElement('div');
      sec1.className = 'pdrawer-section-title';
      sec1.textContent = I18n.t('player.selectSubtitle');
      dom.drawerList.appendChild(sec1);

      var offAct = state.selectedSubIndex === -1;
      var offBtn = document.createElement('button');
      offBtn.className = 'pdrawer-radio-row focusable' + (offAct ? ' active' : '');
      offBtn.setAttribute('data-sub-idx', '-1');
      offBtn.setAttribute('tabindex', '-1');
      offBtn.innerHTML =
        '<span class="pdrawer-radio-main">' +
          '<span class="pdrawer-radio-dot"></span>' +
          '<span class="pdrawer-radio-text">' + Utils.escapeHtml(I18n.t('player.off')) + '</span>' +
        '</span>' +
        '<span class="pdrawer-radio-right">' + (offAct ? '✓' : '') + '</span>';
      offBtn.onclick = function () {
        state.userTouchedSub = true;
        selectSubtitleTrack(-1);
        renderDrawerContent('[data-sub-idx="-1"]');
      };
      dom.drawerList.appendChild(offBtn);

      // Count base names so we only show format tag when two tracks share the exact same name
      var dupMap = {};
      for (var d = 0; d < state.subtitles.length; d++) {
        var dn = cleanSubDisplayName(state.subtitles[d], null).toLowerCase();
        dupMap[dn] = (dupMap[dn] || 0) + 1;
      }

      for (var s = 0; s < state.subtitles.length; s++) {
        (function (idx, sub) {
          var isAct = idx === state.selectedSubIndex;
          var btn = document.createElement('button');
          btn.className = 'pdrawer-radio-row focusable' + (isAct ? ' active' : '');
          btn.setAttribute('data-sub-idx', String(idx));
          btn.setAttribute('tabindex', '-1');
          var displayName = cleanSubDisplayName(sub, dupMap);
          btn.innerHTML =
            '<span class="pdrawer-radio-main">' +
              '<span class="pdrawer-radio-dot"></span>' +
              '<span class="pdrawer-radio-text">' + Utils.escapeHtml(displayName) + '</span>' +
            '</span>' +
            '<span class="pdrawer-radio-right">' + (isAct ? '✓' : '') + '</span>';
          btn.onclick = function () {
            state.userTouchedSub = true;
            selectSubtitleTrack(idx);
            renderDrawerContent('[data-sub-idx="' + idx + '"]');
            if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('toasts.subtitleSwitched') + ' ' + displayName);
          };
          dom.drawerList.appendChild(btn);
        })(s, state.subtitles[s]);
      }

      // Visual divider between Track Selection & Appearance
      var divider = document.createElement('div');
      divider.className = 'pdrawer-divider';
      dom.drawerList.appendChild(divider);

      // ---- SECTION 2: Subtitle Appearance (Font Size 1..5, Text Color, Background Toggle, Sync) ----
      var sec2 = document.createElement('div');
      sec2.className = 'pdrawer-section-title';
      sec2.textContent = I18n.t('player.subtitleAppearance');
      dom.drawerList.appendChild(sec2);

      // 2a. Font Size (1-5 Segmented Pill Bar — preserving all 5 sizes 36px..82px)
      var rawSize = settings.subtitleSize;
      var curLevel = 3;
      if (rawSize === 'small') curLevel = 1;
      else if (rawSize === 'medium') curLevel = 2;
      else if (rawSize === 'big' || rawSize === 'verybig') curLevel = 3;
      else {
        var parsedLvl = parseInt(rawSize, 10);
        if (!isNaN(parsedLvl) && parsedLvl >= 1 && parsedLvl <= 5) curLevel = parsedLvl;
      }

      var sizeLbl = document.createElement('div');
      sizeLbl.className = 'pdrawer-field-label';
      sizeLbl.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('player.textSize')) + '</span><span class="pdrawer-field-val">' + curLevel + ' / 5</span>';
      dom.drawerList.appendChild(sizeLbl);

      var sizeBar = document.createElement('div');
      sizeBar.className = 'sub-seg-bar is-ltr';
      for (var lvl = 1; lvl <= 5; lvl++) {
        (function (levelNum) {
          var stepBtn = document.createElement('button');
          stepBtn.className = 'sub-seg-btn focusable' + (curLevel === levelNum ? ' active' : '');
          stepBtn.setAttribute('data-lvl', String(levelNum));
          stepBtn.setAttribute('tabindex', '-1');
          stepBtn.textContent = String(levelNum);
          stepBtn.onclick = function () {
            Storage.saveSetting('subtitleSize', levelNum);
            if (subEngine) subEngine.setSize(levelNum);
            renderDrawerContent('.sub-seg-btn[data-lvl="' + levelNum + '"]');
          };
          sizeBar.appendChild(stepBtn);
        })(lvl);
      }
      dom.drawerList.appendChild(sizeBar);

      // 2b. Text Color Swatches
      var colorLbl = document.createElement('div');
      colorLbl.className = 'pdrawer-field-label';
      colorLbl.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('player.subColor')) + '</span>';
      dom.drawerList.appendChild(colorLbl);

      var curColor = (settings.subtitleColor || '#FFFFFF').toUpperCase();
      var colorOpts = [
        { hex: '#FFFFFF', label: I18n.t('player.colorWhite') },
        { hex: '#FFD83D', label: I18n.t('player.colorYellow') },
        { hex: '#4DE8FF', label: I18n.t('player.colorCyan') },
        { hex: '#6BFF7B', label: I18n.t('player.colorGreen') },
        { hex: '#FFF1C9', label: I18n.t('player.colorCream') }
      ];
      var colorRow = document.createElement('div');
      colorRow.className = 'sub-color-row';
      for (var ci = 0; ci < colorOpts.length; ci++) {
        (function (co, cIdx) {
          var cBtn = document.createElement('button');
          cBtn.className = 'sub-color-btn focusable' + (curColor === co.hex ? ' active' : '');
          cBtn.setAttribute('data-color-idx', String(cIdx));
          cBtn.setAttribute('tabindex', '-1');
          cBtn.setAttribute('title', co.label);
          cBtn.setAttribute('aria-label', co.label);
          cBtn.innerHTML = '<span class="sub-color-dot" style="background:' + co.hex + '"></span>';
          cBtn.onclick = function () {
            Storage.saveSetting('subtitleColor', co.hex);
            if (subEngine) subEngine.setColor(co.hex);
            renderDrawerContent('.sub-color-btn[data-color-idx="' + cIdx + '"]');
          };
          colorRow.appendChild(cBtn);
        })(colorOpts[ci], ci);
      }
      dom.drawerList.appendChild(colorRow);

      // 2c. Background Opacity Toggle (Dark Box vs Transparent Outline)
      var bgLbl = document.createElement('div');
      bgLbl.className = 'pdrawer-field-label';
      bgLbl.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('player.subStyle')) + '</span>';
      dom.drawerList.appendChild(bgLbl);

      var curStyle = settings.subtitleStyle || 'box';
      var bgBar = document.createElement('div');
      bgBar.className = 'sub-seg-bar';

      var btnDark = document.createElement('button');
      btnDark.className = 'sub-seg-btn focusable' + (curStyle !== 'outline' ? ' active' : '');
      btnDark.setAttribute('data-bg', 'box');
      btnDark.setAttribute('tabindex', '-1');
      btnDark.textContent = I18n.t('player.bgDark');
      btnDark.onclick = function () {
        Storage.saveSetting('subtitleStyle', 'box');
        if (subEngine) subEngine.setStyle('box');
        renderDrawerContent('.sub-seg-btn[data-bg="box"]');
      };

      var btnTrans = document.createElement('button');
      btnTrans.className = 'sub-seg-btn focusable' + (curStyle === 'outline' ? ' active' : '');
      btnTrans.setAttribute('data-bg', 'outline');
      btnTrans.setAttribute('tabindex', '-1');
      btnTrans.textContent = I18n.t('player.bgTransparent');
      btnTrans.onclick = function () {
        Storage.saveSetting('subtitleStyle', 'outline');
        if (subEngine) subEngine.setStyle('outline');
        renderDrawerContent('.sub-seg-btn[data-bg="outline"]');
      };

      bgBar.appendChild(btnDark);
      bgBar.appendChild(btnTrans);
      dom.drawerList.appendChild(bgBar);

      // 2d. Timing Sync Offset (-0.5s / 0.0s / +0.5s)
      var curOff = subEngine ? subEngine.getOffset() : 0;
      var syncLbl = document.createElement('div');
      syncLbl.className = 'pdrawer-field-label';
      syncLbl.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('player.subSync')) + '</span><span class="pdrawer-field-val">' + (curOff > 0 ? '+' : '') + curOff.toFixed(1) + 's</span>';
      dom.drawerList.appendChild(syncLbl);

      var syncBar = document.createElement('div');
      syncBar.className = 'sub-seg-bar is-ltr';

      var btnMinus = document.createElement('button');
      btnMinus.className = 'sub-seg-btn focusable';
      btnMinus.setAttribute('data-sync', 'minus');
      btnMinus.textContent = '-0.5s';
      btnMinus.setAttribute('tabindex', '-1');
      btnMinus.onclick = function () {
        if (subEngine) subEngine.setOffset(Math.max(-5, subEngine.getOffset() - 0.5));
        renderDrawerContent('.sub-seg-btn[data-sync="minus"]');
      };

      var btnReset = document.createElement('button');
      btnReset.className = 'sub-seg-btn focusable' + (curOff === 0 ? ' active' : '');
      btnReset.setAttribute('data-sync', 'reset');
      btnReset.textContent = '0.0s';
      btnReset.setAttribute('tabindex', '-1');
      btnReset.onclick = function () {
        if (subEngine) subEngine.setOffset(0);
        renderDrawerContent('.sub-seg-btn[data-sync="reset"]');
      };

      var btnPlus = document.createElement('button');
      btnPlus.className = 'sub-seg-btn focusable';
      btnPlus.setAttribute('data-sync', 'plus');
      btnPlus.textContent = '+0.5s';
      btnPlus.setAttribute('tabindex', '-1');
      btnPlus.onclick = function () {
        if (subEngine) subEngine.setOffset(Math.min(5, subEngine.getOffset() + 0.5));
        renderDrawerContent('.sub-seg-btn[data-sync="plus"]');
      };

      syncBar.appendChild(btnMinus);
      syncBar.appendChild(btnReset);
      syncBar.appendChild(btnPlus);
      dom.drawerList.appendChild(syncBar);
    } else if (mode === 'episodes') {
      dom.drawerTitle.textContent = I18n.t('player.episodes');
      for (var e = 0; e < state.episodes.length; e++) {
        (function (idx, ep) {
          var isAct = idx === state.currentEpisodeIndex;
          var btn = document.createElement('button');
          btn.className = 'pdrawer-ep-row focusable' + (isAct ? ' active' : '');
          btn.setAttribute('tabindex', '-1');
          var epTag = 'S' + (ep.season || '1') + ' • E' + (ep.episodeNummer || (idx + 1));
          btn.innerHTML =
            '<span class="pdrawer-ep-info">' +
              '<span class="pdrawer-ep-tag">' + Utils.escapeHtml(epTag) + '</span>' +
              '<span class="pdrawer-ep-title">' + Utils.escapeHtml(I18n.pickTitle(ep)) + '</span>' +
            '</span>' +
            '<span class="pdrawer-radio-right">' + (isAct ? '▶' : '') + '</span>';
          btn.onclick = function () {
            closeDrawer();
            playEpisodeByIndex(idx);
          };
          dom.drawerList.appendChild(btn);
        })(e, state.episodes[e]);
      }
    }

    if (focusSelectorAfter) {
      var target = dom.drawerList.querySelector(focusSelectorAfter);
      if (target) Nav.focus(target);
    }
  }

  function closeDrawer() {
    state.drawerMode = null;
    dom.drawer.classList.add('hidden');
    Nav.setScope('#player-overlay');
    Nav.focus(lastDrawerTrigger || dom.btnPlayPause);
    lastDrawerTrigger = null;
    showOSD(true);
  }

  function playEpisodeByIndex(idx) {
    if (!state.episodes[idx]) return;
    saveCurrentProgress();
    clearUpNext();
    state.upNextCancelled = false;
    state.currentEpisodeIndex = idx;
    loadMediaItem(state.episodes[idx], state.episodes, idx, false);
  }

  function saveCurrentProgress() {
    if (!state.item || !dom.video || state.isResettingMedia || !dom.video.getAttribute('src')) return;
    if (isFinite(dom.video.duration) && dom.video.duration > 10) {
      var cur = dom.video.currentTime || 0;
      var dur = dom.video.duration;
      Storage.saveProgress(state.item, cur, dur);
      if ((cur / dur) >= 0.93 && hasNextEpisode()) {
        var nextEp = state.episodes[state.currentEpisodeIndex + 1];
        if (nextEp && nextEp.nb && typeof Storage.saveNextEpisodeContinue === 'function') {
          Storage.saveNextEpisodeContinue(nextEp);
        }
      }
    }
  }

  /* Extract legacy Android arTranslationFilePath / arTranslationFilePathVTT fields */
  function extractInlineSubs(obj) {
    var out = [];
    if (!obj) return out;
    if (Array.isArray(obj.translations)) {
      for (var i = 0; i < obj.translations.length; i++) out.push(obj.translations[i]);
    }
    if (obj.arTranslationFilePathVTT) {
      out.push({ file: obj.arTranslationFilePathVTT, name: 'Arabic', type: 'ar', extention: 'vtt' });
    }
    if (obj.arTranslationFilePath) {
      out.push({ file: obj.arTranslationFilePath, name: 'Arabic', type: 'ar', extention: '' });
    }
    return out;
  }

  function mergeSkipRanges(newRanges) {
    if (!Array.isArray(newRanges) || !newRanges.length) return;
    var seen = {};
    var combined = [];
    var all = state.skipRanges.concat(newRanges);
    for (var i = 0; i < all.length; i++) {
      var r = all[i];
      if (!r || !(r.end > r.start)) continue;
      var k = r.start + '-' + r.end;
      if (!seen[k]) {
        seen[k] = true;
        combined.push(r);
      }
    }
    combined.sort(function (a, b) { return a.start - b.start; });
    state.skipRanges = combined;
  }

  function loadMediaItem(item, episodesList, episodeIdx, allowResume) {
    API.cancelGroup('player');
    // Stop and detach previous media BEFORE mutating state.item so old events cannot save wrong progress or double-skip
    stopMediaElementSafely();

    state.item = item;
    state.episodes = episodesList || [];
    state.currentEpisodeIndex = typeof episodeIdx === 'number' ? episodeIdx : -1;
    state.files = [];
    state.selectedFileIndex = 0;
    state.lastWorkingFileIndex = -1;
    state.switchingFromIndex = -1;
    state.triedFileIndices = {};
    state.recoveryAttempts = 0;
    state.stablePlayStart = 0;
    state.initialPlayShown = false;
    state.needsReloadOnResume = false;
    state.subtitles = [];
    state.selectedSubIndex = -1;
    state.skipRanges = [];
    state.upNextCancelled = false;
    state.nextEpPrefetched = false;
    state.lastProgressUiUpdate = 0;
    state.lastKnownTime = 0;
    clearUpNext();
    if (subEngine) {
      subEngine.clear();
      subEngine.setOffset(0);
    }
    dom.skipBtn.classList.add('hidden');

    Storage.addToHistory(item);

    dom.title.textContent = I18n.pickTitle(item);
    var metaParts = [];
    if (item.season && item.episodeNummer && item.episodeNummer !== '0') {
      metaParts.push(I18n.t('meta.season') + ' ' + item.season + ' • ' + I18n.t('meta.episode') + ' ' + item.episodeNummer);
    } else if (item.year) {
      metaParts.push(item.year);
    }
    if (metaParts.length) {
      dom.meta.textContent = metaParts.join(' • ');
      dom.meta.classList.remove('hidden');
    } else {
      dom.meta.textContent = '';
      dom.meta.classList.add('hidden');
    }

    if (hasNextEpisode()) dom.btnNext.classList.remove('hidden'); else dom.btnNext.classList.add('hidden');
    if (state.episodes.length > 0) {
      if (dom.lblEpisodes) dom.lblEpisodes.textContent = I18n.t('player.episodes');
      dom.btnEpisodes.classList.remove('hidden');
    } else {
      dom.btnEpisodes.classList.add('hidden');
    }
    if (dom.lblQuality) dom.lblQuality.textContent = I18n.t('player.quality');
    if (dom.badgeQuality) dom.badgeQuality.textContent = Storage.getSettings().preferredQuality || 'HD';
    if (dom.lblSubtitles) dom.lblSubtitles.textContent = I18n.t('player.subtitles');
    if (dom.badgeSubtitles) dom.badgeSubtitles.textContent = I18n.t('player.off');

    showSpinner(true);
    showOSD(true);

    var savedProg = allowResume ? Storage.getProgress(item.nb) : null;
    var resumeAt = savedProg && savedProg.currentTime ? savedProg.currentTime : 0;
    state.lastKnownTime = resumeAt;

    state.loadSeq = (state.loadSeq || 0) + 1;
    var mySeq = state.loadSeq;

    // 1. Transcoded streams (instant 0ms hit if prefetched on Detail/Episode focus, with 120s Expires guard!)
    API.getVideoFiles(item.nb, function (err, files) {
      if (!state.open || mySeq !== state.loadSeq) return;
      if (err || !files || !files.length) {
        showSpinner(false);
        showOSD(false);
        if (global.CinemanaApp) global.CinemanaApp.showToast(I18n.t('player.errorPlayback'));
        return;
      }
      state.files = files;
      loadStreamFile(selectPreferredQualityIndex(files), resumeAt, false);
    }, { group: 'player' });

    // 2. Multi-source Subtitle Discovery (inline translations + arTranslationFilePath + translationFiles + allVideoInfo)
    var seenSubUrls = {};
    state.userTouchedSub = false;

    function normalizeSub(raw) {
      if (!raw) return null;
      var url = raw.file || raw.url || raw.src || '';
      if (!url) return null;
      url = String(url).trim();
      if (url.indexOf('http://') !== 0 && url.indexOf('https://') !== 0 && url.indexOf('blob:') !== 0 && url.indexOf('data:') !== 0) {
        var origin = (Storage.getSettings().apiBase || 'https://cinemana.shabakaty.cc/api/android/').replace(/\/api\/.*$/i, '');
        url = origin + (url.charAt(0) === '/' ? '' : '/') + url;
      }
      var ext = String(raw.extention || raw.extension || raw.ext || '').toLowerCase();
      if (!ext) {
        var m = url.match(/\.(vtt|srt|ass|ssa)(?:\?|#|$)/i);
        if (m) ext = m[1].toLowerCase();
      }
      var rawType = String(raw.type || raw.language || raw.lang || '').toLowerCase();
      var rawName = String(raw.name || raw.label || raw.title || rawType || 'Subtitle').trim();
      var langKey = rawType;
      if (!langKey || (langKey !== 'ar' && langKey !== 'en')) {
        var probe = (rawType + ' ' + rawName).toLowerCase();
        if (probe.indexOf('arab') !== -1 || probe.indexOf('ar') === 0 || /[\u0600-\u06FF]/.test(rawName)) langKey = 'ar';
        else if (probe.indexOf('eng') !== -1 || probe.indexOf('en') === 0) langKey = 'en';
      }
      return {
        file: url,
        name: rawName,
        type: langKey || rawType || 'sub',
        extention: ext
      };
    }

    function matchesPrefLang(sub, prefLang) {
      if (!sub || !prefLang) return false;
      var t = String(sub.type || '').toLowerCase();
      var n = String(sub.name || '').toLowerCase();
      if (prefLang === 'ar') {
        return t === 'ar' || t.indexOf('arab') !== -1 || n.indexOf('arab') !== -1 || /[\u0600-\u06FF]/.test(n);
      }
      if (prefLang === 'en') {
        return t === 'en' || t.indexOf('eng') !== -1 || n.indexOf('eng') !== -1;
      }
      return t === prefLang;
    }

    function mergeSubs(rawList) {
      if (!state.open || mySeq !== state.loadSeq || !Array.isArray(rawList) || !rawList.length) return;
      var addedAny = false;
      for (var i = 0; i < rawList.length; i++) {
        var norm = normalizeSub(rawList[i]);
        if (norm && !seenSubUrls[norm.file]) {
          seenSubUrls[norm.file] = true;
          state.subtitles.push(norm);
          addedAny = true;
        }
      }
      if (!addedAny) return;

      var prefLang = Storage.getSettings().subtitleLang || 'ar';
      if (!state.userTouchedSub && state.selectedSubIndex === -1 && prefLang !== 'off') {
        var picked = -1;
        for (var a = 0; a < state.subtitles.length; a++) {
          if (matchesPrefLang(state.subtitles[a], prefLang) && state.subtitles[a].extention === 'vtt') { picked = a; break; }
        }
        if (picked === -1) {
          for (var b = 0; b < state.subtitles.length; b++) {
            if (matchesPrefLang(state.subtitles[b], prefLang) && state.subtitles[b].extention !== 'ass') { picked = b; break; }
          }
        }
        if (picked === -1) {
          for (var c = 0; c < state.subtitles.length; c++) {
            if (matchesPrefLang(state.subtitles[c], prefLang)) { picked = c; break; }
          }
        }
        if (picked === -1 && state.subtitles.length > 0) picked = 0;

        if (picked !== -1) {
          selectSubtitleTrack(picked);
        }
      }

      if (state.drawerMode === 'subtitles') {
        renderDrawerContent();
      }
    }

    // Source A: inline item.translations + legacy arTranslationFilePath
    var inlineSubs = extractInlineSubs(item);
    if (inlineSubs.length) {
      mergeSubs(inlineSubs);
    }

    // Inline Android introSkipping / skippingDurations from item
    var inlineSkips = Utils.parseSkippingData(item);
    if (inlineSkips.length) {
      mergeSkipRanges(inlineSkips);
    }

    // Source B: official translationFiles/id/{id} endpoint (cached via SWR / prefetched)
    API.getTranslationFiles(item.nb, function (err, subs) {
      if (!state.open || mySeq !== state.loadSeq) return;
      if (!err && Array.isArray(subs) && subs.length) {
        mergeSubs(subs);
      }
    }, { group: 'player' });

    // Source C: if item came from videoSeason/banner without translations or skips, fetch allVideoInfo/id/{id}
    if (!inlineSubs.length || !inlineSkips.length) {
      API.getVideoInfo(item.nb, function (err, fullInfo) {
        if (!state.open || mySeq !== state.loadSeq || err || !fullInfo) return;
        var extraSubs = extractInlineSubs(fullInfo);
        if (extraSubs.length) mergeSubs(extraSubs);
        var extraSkips = Utils.parseSkippingData(fullInfo);
        if (extraSkips.length) mergeSkipRanges(extraSkips);
      }, { group: 'player' });
    }

    // 3. Dedicated skippingDurations/id/{id} endpoint only if inline skipping data is absent
    if (!inlineSkips.length && item.hasIntroSkipping !== false) {
      API.getSkippingDurations(item.nb, function (err, ranges) {
        if (!state.open || mySeq !== state.loadSeq) return;
        if (!err && Array.isArray(ranges) && ranges.length) {
          mergeSkipRanges(ranges);
        }
      }, { group: 'player' });
    }
  }

  function isBottomActionFocus(el) {
    if (!el) return false;
    var bar = document.querySelector('#player-osd .osd-bar-row');
    return Boolean(bar && bar.contains(el));
  }

  function handlePlayerKey(code) {
    if (!state.open) return false;
    var K = Nav.KEYS;

    if (code === K.WEBOS_BACK || code === K.ESC || code === K.BACKSPACE) {
      if (state.drawerMode) { closeDrawer(); return true; }
      if (state.upNextActive) { state.upNextCancelled = true; clearUpNext(); return true; }
      if (state.osdVisible) { hideOSD(); return true; }
      Player.close();
      return true;
    }

    if (state.drawerMode) return false;

    if (!state.osdVisible) {
      if (code === K.ENTER) {
        if (!dom.skipBtn.classList.contains('hidden')) { dom.skipBtn.click(); return true; }
        togglePlayPause();
        Nav.focus(dom.btnPlayPause);
        return true;
      }
      if (code === K.LEFT) { seekBy(-10); return true; }
      if (code === K.RIGHT) { seekBy(10); return true; }
      if (code === K.UP || code === K.DOWN) { showOSD(true); Nav.focus(dom.btnPlayPause); return true; }
    }

    var focused = Nav.getCurrentFocus();

    // Exact D-pad vertical transitions: Back <-> Seekbar <-> Bottom Action Row -> Down hides OSD!
    if (focused === dom.seekbar) {
      if (code === K.LEFT) { seekBy(-10); return true; }
      if (code === K.RIGHT) { seekBy(10); return true; }
      if (code === K.ENTER) { togglePlayPause(); return true; }
      if (code === K.UP) { showOSD(true); Nav.focus(dom.btnBack, true); return true; }
      if (code === K.DOWN) { showOSD(true); Nav.focus(dom.btnPlayPause, true); return true; }
    } else if (focused === dom.btnBack) {
      if (code === K.DOWN) { showOSD(true); Nav.focus(dom.seekbar, true); return true; }
    } else if (isBottomActionFocus(focused)) {
      if (code === K.UP) { showOSD(true); Nav.focus(dom.seekbar, true); return true; }
      if (code === K.DOWN) { hideOSD(); return true; }
    }

    showOSD(true);
    return false;
  }

  function handleMediaKey(code) {
    if (!state.open) return;
    var K = Nav.KEYS;
    if (code === K.MEDIA_PLAY) { dom.video.play(); updatePlayPauseIcon(); showOSD(true); }
    else if (code === K.MEDIA_PAUSE) { dom.video.pause(); updatePlayPauseIcon(); showOSD(false); }
    else if (code === K.MEDIA_PLAY_PAUSE || code === K.MEDIA_PLAY_PAUSE_ALT) { togglePlayPause(); }
    else if (code === K.MEDIA_STOP) { Player.close(); }
    else if (code === K.MEDIA_FF) { seekBy(15); }
    else if (code === K.MEDIA_RW) { seekBy(-15); }
  }

  var Player = {
    init: function () {
      if (state.initialized) return;
      state.initialized = true;
      cacheDom();
      subEngine = new global.CinemanaSubtitleEngine(dom.subtitleStage, dom.video);

      dom.video.addEventListener('waiting', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        stopSubTimer();
        showSpinner(true);
        armStallWatchdog();
      });
      dom.video.addEventListener('stalled', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src') || dom.video.paused) return;
        armStallWatchdog();
      });
      dom.video.addEventListener('playing', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        clearStallTimer();
        clearStartupTimer();
        state.lastWorkingFileIndex = state.selectedFileIndex;
        state.switchingFromIndex = -1;
        if (!state.stablePlayStart) state.stablePlayStart = Date.now();
        showSpinner(false);
        updatePlayPauseIcon();
        startSubTimer();
        if (!state.initialPlayShown) {
          state.initialPlayShown = true;
          showOSD(true);
        }
      });
      dom.video.addEventListener('canplay', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        clearStartupTimer();
        clearStallTimer();
        showSpinner(false);
      });
      dom.video.addEventListener('pause', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        clearStallTimer();
        stopSubTimer();
        state.stablePlayStart = 0;
        updatePlayPauseIcon();
        saveCurrentProgress();
      });
      dom.video.addEventListener('timeupdate', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        if (isFinite(dom.video.currentTime) && dom.video.currentTime > 0) {
          state.lastKnownTime = dom.video.currentTime;
        }
        if (state.recoveryAttempts > 0 && !dom.video.paused && state.stablePlayStart > 0 && (Date.now() - state.stablePlayStart) >= STABLE_PLAY_RESET_MS) {
          state.recoveryAttempts = 0;
        }
        updateProgressUI(false);
      });
      dom.video.addEventListener('ended', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        clearStallTimer();
        clearStartupTimer();
        stopSubTimer();
        saveCurrentProgress();
        if (hasNextEpisode() && Storage.getSettings().autoPlayNext) {
          playEpisodeByIndex(state.currentEpisodeIndex + 1);
        } else {
          showOSD(false);
        }
      });
      dom.video.addEventListener('error', function () {
        if (!state.open || state.isResettingMedia || !dom.video.getAttribute('src')) return;
        attemptPlaybackRecovery('error');
      });

      dom.btnBack.onclick = function () { Player.close(); };
      dom.btnPlayPause.onclick = function () { togglePlayPause(); };
      dom.btnRw.onclick = function () { seekBy(-10); };
      dom.btnFf.onclick = function () { seekBy(10); };
      dom.btnNext.onclick = function () { if (hasNextEpisode()) playEpisodeByIndex(state.currentEpisodeIndex + 1); };
      dom.btnQuality.onclick = function () { openDrawer('quality', dom.btnQuality); };
      dom.btnSubtitles.onclick = function () { openDrawer('subtitles', dom.btnSubtitles); };
      dom.btnEpisodes.onclick = function () { openDrawer('episodes', dom.btnEpisodes); };
      dom.btnDrawerClose.onclick = function () { closeDrawer(); };

      // Magic Remote click on empty center video area toggles OSD immediately
      if (dom.osd) {
        dom.osd.addEventListener('click', function (e) {
          if (e.target === dom.osd && !state.drawerMode) {
            suppressMouseWakeUntil = Date.now() + 450;
            hideOSD();
          }
        });
      }
      dom.video.addEventListener('click', function () {
        if (state.drawerMode) { closeDrawer(); return; }
        if (state.osdVisible) {
          suppressMouseWakeUntil = Date.now() + 450;
          hideOSD();
        } else {
          showOSD(true);
          Nav.focus(dom.btnPlayPause, true);
        }
      });

      dom.skipBtn.onclick = function () {
        var endSec = parseFloat(dom.skipBtn.getAttribute('data-skip-end') || '0');
        if (endSec > 0 && isFinite(dom.video.duration)) {
          dom.video.currentTime = Math.min(dom.video.duration - 1, endSec);
          dom.skipBtn.classList.add('hidden');
          skipAutoFocused = false;
          updateProgressUI(true);
        }
      };

      dom.btnUpnextPlay.onclick = function () { clearUpNext(); playEpisodeByIndex(state.currentEpisodeIndex + 1); };
      dom.btnUpnextCancel.onclick = function () { state.upNextCancelled = true; clearUpNext(); };

      dom.seekbar.onclick = function (e) {
        if (!isFinite(dom.video.duration)) return;
        var rect = dom.seekbar.getBoundingClientRect();
        var ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        dom.video.currentTime = ratio * dom.video.duration;
        updateProgressUI(true);
        showOSD(true);
      };

      dom.overlay.addEventListener('mousemove', function (e) {
        if (!state.open || state.drawerMode) return;
        var dx = lastMouseX === -1 ? 99 : Math.abs(e.clientX - lastMouseX);
        var dy = lastMouseY === -1 ? 99 : Math.abs(e.clientY - lastMouseY);
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
        if (Date.now() < suppressMouseWakeUntil) return;
        if (dx > 5 || dy > 5) {
          showOSD(true);
        }
      });
    },

    open: function (item, opts) {
      var options = opts || {};
      state.open = true;
      state.onCloseCallback = options.onClose || null;
      skipAutoFocused = false;
      lastDrawerTrigger = null;

      // Preserve main scroll position & hide background DOM to free TV GPU/VRAM layers during playback
      var mainEl = document.getElementById('tv-main');
      state.savedMainScrollTop = mainEl ? mainEl.scrollTop : 0;
      var stageEl = document.getElementById('tv-stage');
      if (stageEl) stageEl.classList.add('player-active');

      dom.overlay.classList.remove('hidden');

      var settings = Storage.getSettings();
      if (subEngine) {
        subEngine.setSize(settings.subtitleSize || 3);
        subEngine.setStyle(settings.subtitleStyle || 'box');
        subEngine.setColor(settings.subtitleColor || '#FFFFFF');
      }

      Nav.setScope('#player-overlay');
      Nav.setKeyInterceptor(handlePlayerKey);

      loadMediaItem(item, options.episodes || [], options.episodeIndex, options.resume !== false);
      Nav.focus(dom.btnPlayPause);

      if (state.progressTimer) clearInterval(state.progressTimer);
      state.progressTimer = setInterval(saveCurrentProgress, 15000);
    },

    close: function () {
      if (!state.open) return;
      // Bump loadSeq immediately so no in-flight API or metadata callback can start playback after close
      state.loadSeq = (state.loadSeq || 0) + 1;
      API.cancelGroup('player');
      saveCurrentProgress();
      clearUpNext();
      state.open = false;
      state.drawerMode = null;
      lastDrawerTrigger = null;
      skipAutoFocused = false;
      dom.drawer.classList.add('hidden');
      dom.drawerList.innerHTML = '';

      if (state.osdTimer) { clearTimeout(state.osdTimer); state.osdTimer = null; }
      if (state.progressTimer) { clearInterval(state.progressTimer); state.progressTimer = null; }
      if (subEngine) subEngine.clear();

      stopMediaElementSafely();

      // Release retained media arrays so k6lp RAM stays lean after closing playback
      state.item = null;
      state.files = [];
      state.episodes = [];
      state.subtitles = [];
      state.skipRanges = [];
      state.selectedSubIndex = -1;
      state.selectedFileIndex = 0;
      state.lastWorkingFileIndex = -1;
      state.switchingFromIndex = -1;
      state.triedFileIndices = {};
      state.recoveryAttempts = 0;
      state.stablePlayStart = 0;
      state.initialPlayShown = false;
      state.needsReloadOnResume = false;
      state.lastKnownTime = 0;

      dom.overlay.classList.add('hidden');
      dom.overlay.classList.remove('osd-visible');
      if (global.CinemanaApp && typeof global.CinemanaApp.hideToast === 'function') {
        global.CinemanaApp.hideToast();
      }

      // Restore background DOM & scroll position before resuming UI
      var stageEl = document.getElementById('tv-stage');
      if (stageEl) stageEl.classList.remove('player-active');
      var mainEl = document.getElementById('tv-main');
      if (mainEl && typeof state.savedMainScrollTop === 'number') {
        mainEl.scrollTop = state.savedMainScrollTop;
      }

      Nav.setKeyInterceptor(null);
      Nav.setScope(null);

      if (typeof state.onCloseCallback === 'function') {
        var cb = state.onCloseCallback;
        state.onCloseCallback = null;
        cb();
      }
    },

    pauseForBackground: function () {
      if (!state.open || !dom.video) return;
      clearStallTimer();
      clearStartupTimer();
      clearUpNext();
      stopSubTimer();
      state.stablePlayStart = 0;
      saveCurrentProgress();
      if (!state.files.length || !dom.video.getAttribute('src') || dom.video.readyState === 0) {
        state.needsReloadOnResume = true;
      }
      if (!dom.video.paused) {
        try { dom.video.pause(); } catch (e) {}
        updatePlayPauseIcon();
        showOSD(false);
      }
    },

    resumeFromBackground: function () {
      if (!state.open) return;
      if (state.needsReloadOnResume && state.item) {
        state.needsReloadOnResume = false;
        var hasReadyFreshStream = Boolean(
          dom.video &&
          dom.video.getAttribute('src') &&
          dom.video.readyState >= 1 &&
          state.files.length &&
          !Utils.areStreamsExpiring(state.files, 120)
        );
        if (hasReadyFreshStream) {
          showSpinner(false);
          updatePlayPauseIcon();
          showOSD(false);
        } else {
          loadMediaItem(state.item, state.episodes, state.currentEpisodeIndex, true);
        }
      }
    },

    isOpen: function () {
      return state.open;
    },

    handleMediaKey: handleMediaKey
  };

  global.CinemanaPlayer = Player;
})(window);
