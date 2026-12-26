/*
 * Cinemana CTV v3.0 — Ultra-Fast Android-Parity SPA Controller for LG webOS 5
 *
 * Key v3.0 optimizations mirrored from decompiled Android `cinemana`:
 *  - Instant 0ms SWR Home & Detail rendering (renders immediately from LRU/IndexedDB cache
 *    or preview item while revalidating silently in the background)
 *  - Parallelized Home & Detail bundles via Promise.allSettled + automatic XHR group cancellation
 *  - Aggressive Playback Prefetch: warms `transcoddedFiles` + subtitles on Detail open,
 *    Play button focus, and Episode card focus (debounced 180ms) for near-instant TTFF
 *  - Android 3-tier Poster optimization: smallest `imgThumbObjUrl` for cards with
 *    `loading="lazy" decoding="async" width="216" height="300"`, medium for Detail, full for Hero
 *  - Lean horizontal shelves (capped at 18 cards/row) for 60fps low-memory TV scrolling
 *  - Exact Focus & Scroll Restoration when pressing Back from Detail or closing Player
 *  - Local Search History chips (`SearchItem` Room DB parity)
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
  var Player = global.CinemanaPlayer;

  var MAX_SHELF_ITEMS = 12;
  var EMPTY_IMG = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  var lazyImgObserver = null;

  function ensureLazyObserver() {
    if (lazyImgObserver || typeof global.IntersectionObserver !== 'function') return lazyImgObserver;
    var rootEl = document.getElementById('tv-main');
    lazyImgObserver = new global.IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        var entry = entries[i];
        if (!entry.isIntersecting) continue;
        var img = entry.target;
        var realSrc = img.getAttribute('data-src');
        if (realSrc) {
          img.removeAttribute('data-src');
          img.src = realSrc;
        }
        lazyImgObserver.unobserve(img);
      }
    }, {
      root: rootEl || null,
      rootMargin: '280px 320px'
    });
    return lazyImgObserver;
  }

  function resetLazyObserver() {
    if (lazyImgObserver) {
      try { lazyImgObserver.disconnect(); } catch (e) {}
      lazyImgObserver = null;
    }
  }

  function promoteLazyImage(img) {
    if (!img) return;
    var realSrc = img.getAttribute('data-src');
    if (realSrc) {
      img.removeAttribute('data-src');
      img.src = realSrc;
      if (lazyImgObserver) {
        try { lazyImgObserver.unobserve(img); } catch (e) {}
      }
    }
  }

  var NAV_ITEMS = [
    { id: 'home', icon: 'assets/icons/home.svg', labelKey: 'nav.home' },
    { id: 'search', icon: 'assets/icons/search.svg', labelKey: 'nav.search' },
    { id: 'movies', icon: 'assets/icons/movies.svg', labelKey: 'nav.movies' },
    { id: 'series', icon: 'assets/icons/series.svg', labelKey: 'nav.series' },
    { id: 'anime', icon: 'assets/icons/animation.svg', labelKey: 'nav.anime' },
    { id: 'popular', icon: 'assets/icons/popular.svg', labelKey: 'nav.popular' },
    { divider: true },
    { id: 'continue-watching', icon: 'assets/icons/continue-watch.svg', labelKey: 'nav.continueWatching' },
    { id: 'watchlist', icon: 'assets/icons/watchlist.svg', labelKey: 'nav.watchlist' },
    { id: 'favorites', icon: 'assets/icons/favorites.svg', labelKey: 'nav.favorites' },
    { id: 'history', icon: 'assets/icons/history.svg', labelKey: 'nav.history' },
    { divider: true },
    { id: 'settings', icon: 'assets/icons/setting.svg', labelKey: 'nav.settings' }
  ];

  var appState = {
    route: 'home',
    routeParams: {},
    historyStack: [],
    pendingFocusRestore: null,
    heroBanners: [],
    heroIndex: 0,
    heroTimer: null,
    searchQuery: '',
    searchTab: 'all', // all | 1 | 2
    drawerOpen: false,
    toastTimer: null,
    backExitArmed: false,
    backExitTimer: null,
    deviceInfo: null,
    renderSeq: 0,
    isViewLoading: false,
    isSearchLoading: false,
    resumeSearchFn: null
  };

  var debouncedPrefetch = Utils.debounce(function (videoId, itemHint) {
    if (videoId && API && typeof API.prefetchPlayback === 'function') {
      API.prefetchPlayback(videoId, itemHint);
    }
  }, 180);

  /* ---------------- 1920x1080 Stage Scaling ---------------- */
  function scaleStageToViewport() {
    var stage = document.getElementById('tv-stage');
    if (!stage) return;
    var vw = global.innerWidth || 1920;
    var vh = global.innerHeight || 1080;
    if (vw === 1920 && vh === 1080) {
      stage.style.transform = 'none';
      return;
    }
    var scale = Math.min(vw / 1920, vh / 1080);
    stage.style.transform = 'scale(' + scale.toFixed(4) + ')';
  }

  function showToast(message) {
    var toast = document.getElementById('tv-toast');
    if (!toast) return;
    toast.textContent = message;
    toast.classList.remove('hidden');
    if (appState.toastTimer) clearTimeout(appState.toastTimer);
    appState.toastTimer = setTimeout(function () {
      toast.classList.add('hidden');
      appState.toastTimer = null;
    }, 3000);
  }

  function hideToast() {
    var toast = document.getElementById('tv-toast');
    if (appState.toastTimer) {
      clearTimeout(appState.toastTimer);
      appState.toastTimer = null;
    }
    if (toast) toast.classList.add('hidden');
  }

  function releaseContainerImages(rootEl) {
    if (!rootEl) return;
    // Prompt Chromium 68 on LG k6lp (1.5GB RAM) to drop decoded poster textures immediately on view switch
    var imgs = rootEl.querySelectorAll('img');
    for (var i = 0; i < imgs.length; i++) {
      try {
        imgs[i].removeAttribute('data-src');
        imgs[i].src = EMPTY_IMG;
      } catch (e) {}
    }
  }

  function updateChrome() {
    var bn = document.getElementById('brand-name');
    if (bn) bn.textContent = I18n.t('appName');
    updateConnectionBadge();
  }

  function updateConnectionBadge() {
    var pill = document.getElementById('conn-pill');
    if (!pill) return;
    var stateName = (API && typeof API.getConnectionState === 'function')
      ? API.getConnectionState()
      : (API.getActiveSource() === 'live' ? 'live' : 'demo');
    var isAr = I18n.getLang() === 'ar';
    if (stateName === 'live') {
      pill.className = 'conn-pill is-live';
      pill.textContent = isAr ? 'مباشر' : 'LIVE';
    } else if (stateName === 'cached') {
      pill.className = 'conn-pill is-live';
      pill.textContent = isAr ? 'محفوظ' : 'CACHED';
    } else if (stateName === 'offline') {
      pill.className = 'conn-pill is-offline';
      pill.textContent = isAr ? 'غير متصل' : 'OFFLINE';
    } else {
      pill.className = 'conn-pill is-demo';
      pill.textContent = isAr ? 'معاينة' : 'DEMO';
    }
  }

  /* ---------------- CTV Sidebar ---------------- */
  function renderSidebar() {
    var navEl = document.getElementById('sidebar-nav');
    if (!navEl) return;
    navEl.innerHTML = '';

    for (var i = 0; i < NAV_ITEMS.length; i++) {
      var item = NAV_ITEMS[i];
      if (item.divider) {
        var div = document.createElement('div');
        div.className = 'nav-divider';
        navEl.appendChild(div);
        continue;
      }

      (function (navItem) {
        var btn = document.createElement('button');
        var isActive = appState.route === navItem.id;
        btn.className = 'nav-link focusable' + (isActive ? ' active' : '');
        btn.setAttribute('data-route', navItem.id);
        btn.setAttribute('tabindex', '-1');
        btn.innerHTML = '<img src="' + navItem.icon + '" alt="" width="26" height="26" /><span>' + Utils.escapeHtml(I18n.t(navItem.labelKey)) + '</span>';
        btn.onclick = function () {
          closeSideDrawer();
          navigate(navItem.id, {}, false);
        };
        navEl.appendChild(btn);
      })(item);
    }
  }

  function setActiveSidebarItem(routeId) {
    var nodes = document.querySelectorAll('#sidebar-nav .nav-link');
    for (var i = 0; i < nodes.length; i++) {
      if (nodes[i].getAttribute('data-route') === routeId) nodes[i].classList.add('active');
      else nodes[i].classList.remove('active');
    }
  }

  /* ---------------- Android 3-Tier Image Selection ---------------- */
  function getCardPosterUrl(item) {
    // Prefer smallest thumbnail (`imgThumbObjUrl`) for 216x300 cards to minimize TV bandwidth & decode time
    return item.imgThumbObjUrl || item.imgMediumThumbObjUrl || item.imgObjUrl || 'assets/posters/placeholder.svg';
  }

  function getDetailPosterUrl(item) {
    // Medium thumbnail for larger 390x555 Detail poster
    return item.imgMediumThumbObjUrl || item.imgObjUrl || item.imgThumbObjUrl || 'assets/posters/placeholder.svg';
  }

  function getBackdropUrl(item) {
    return item.backdropUrl || item.imgObjUrl || item.imgMediumThumbObjUrl || 'assets/posters/placeholder.svg';
  }

  function getCategoryNames(item) {
    if (!item || !item.categories || !item.categories.length) return '';
    var out = [];
    for (var i = 0; i < Math.min(2, item.categories.length); i++) {
      var c = item.categories[i];
      var name = I18n.getLang() === 'ar' ? (c.ar_title || c.en_title) : (c.en_title || c.ar_title);
      if (name) out.push(name);
    }
    return out.join(', ');
  }

  function createCtvCard(item, opts) {
    var options = opts || {};
    var card = document.createElement('div');
    card.className = 'item-video focusable';
    card.setAttribute('tabindex', '-1');
    var keyPrefix = options.rowKey ? (options.rowKey + ':') : '';
    card.setAttribute('data-focus-key', 'card-' + keyPrefix + String(item.nb || '0'));

    var title = I18n.pickTitle(item);
    var isSeries = String(item.kind) === '2';
    var dur = item.duration ? Utils.formatDurationLabel(item.duration, I18n.getLang()) : '';
    var epPill = (isSeries && item.season && item.episodeNummer && item.episodeNummer !== '0')
      ? '<span class="card-ep-pill">' + Utils.escapeHtml(I18n.t('meta.season') + ' ' + item.season + ' • ' + I18n.t('meta.episode') + ' ' + item.episodeNummer) + '</span>'
      : '';

    var prog = options.showProgress ? Storage.getProgress(item.nb) : null;
    var pct = prog && prog.percent ? prog.percent : (item.percent || 0);
    var progHtml = pct > 0 ? '<div class="card-progress"><div class="card-progress-fill" style="width:' + pct + '%"></div></div>' : '';

    var ratingNum = item.stars && parseFloat(item.stars) > 0 ? String(item.stars).slice(0, 3) : '';
    var catStr = getCategoryNames(item);
    var kindLabel = isSeries ? I18n.t('meta.series') : I18n.t('meta.movie');
    var metaLine = [item.year || '', catStr || kindLabel].filter(Boolean).join(' • ');
    var ratingBadge = (!epPill && ratingNum)
      ? '<span class="card-rating-badge">★ ' + Utils.escapeHtml(ratingNum) + '</span>'
      : '';

    var posterUrl = getCardPosterUrl(item);
    var useLazy = !options.eager && typeof global.IntersectionObserver === 'function';
    var imgAttr = useLazy
      ? ('src="' + EMPTY_IMG + '" data-src="' + Utils.escapeHtml(posterUrl) + '"')
      : ('src="' + Utils.escapeHtml(posterUrl) + '"');

    card.innerHTML =
      '<div class="video-poster-box">' +
        '<img class="video-image" ' + imgAttr + ' alt="' + Utils.escapeHtml(title) + '" width="240" height="360" decoding="async" />' +
        epPill +
        ratingBadge +
        (dur ? '<span class="card-duration">' + Utils.escapeHtml(dur) + '</span>' : '') +
        progHtml +
      '</div>' +
      '<div class="video-title">' + Utils.escapeHtml(title) + '</div>' +
      '<div class="video-meta-line">' + Utils.escapeHtml(metaLine) + '</div>';

    var img = card.querySelector('.video-image');
    img.onerror = function () {
      if (this.getAttribute('data-src')) return;
      this.onerror = null;
      this.src = 'assets/posters/placeholder.svg';
    };

    if (useLazy) {
      var obs = ensureLazyObserver();
      if (obs) {
        obs.observe(img);
      } else {
        promoteLazyImage(img);
      }
      card.addEventListener('tvfocus', function () {
        promoteLazyImage(img);
      });
    }

    if (options.prefetchOnFocus && item.nb) {
      card.addEventListener('tvfocus', function () {
        debouncedPrefetch(item.nb, item);
      });
    }

    card.onclick = function () {
      Nav.focus(card, true);
      if (options.onActivate) {
        options.onActivate(item);
        return;
      }
      if (options.directPlay) openPlayerForItem(item);
      else openDetail(item);
    };

    return card;
  }

  function createRowSection(title, items, opts) {
    var options = opts || {};
    var sec = document.createElement('section');
    sec.className = 'contentgroup';

    var header = document.createElement('div');
    header.className = 'row-header';

    var heading = document.createElement('h2');
    heading.className = 'row-title';
    heading.textContent = title;
    header.appendChild(heading);

    if (typeof options.onShowAll === 'function') {
      var showAllBtn = document.createElement('button');
      showAllBtn.className = 'row-show-all-btn focusable';
      showAllBtn.setAttribute('tabindex', '-1');
      if (options.rowKey) {
        showAllBtn.setAttribute('data-focus-key', 'showall-' + options.rowKey);
      }
      var arrow = I18n.isRTL() ? '‹' : '›';
      showAllBtn.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('actions.showAll')) + '</span><span class="show-all-arrow">' + arrow + '</span>';
      showAllBtn.onclick = options.onShowAll;
      header.appendChild(showAllBtn);
    }

    sec.appendChild(header);

    var track = document.createElement('div');
    track.className = 'shelf-track';
    var frag = document.createDocumentFragment();
    var cap = typeof options.maxItems === 'number' ? options.maxItems : MAX_SHELF_ITEMS;
    var limit = Math.min(items.length, cap);
    var eagerRow = Boolean(options.eagerRow);
    for (var i = 0; i < limit; i++) {
      var cardOpts = {
        showProgress: options.showProgress,
        directPlay: options.directPlay,
        prefetchOnFocus: options.prefetchOnFocus,
        rowKey: options.rowKey,
        onActivate: options.onActivate,
        eager: eagerRow && i < 7
      };
      frag.appendChild(createCtvCard(items[i], cardOpts));
    }
    track.appendChild(frag);
    sec.appendChild(track);
    return sec;
  }

  function applyPendingFocus(fallbackSelector) {
    if (appState.pendingFocusRestore) {
      var snap = appState.pendingFocusRestore;
      appState.pendingFocusRestore = null;
      Nav.restoreFocusState(snap, fallbackSelector || '#view-container');
      return;
    }
    Nav.focusFirstIn(fallbackSelector || '#view-container');
  }

  /* ---------------- Navigation & Side Drawer ---------------- */
  function clearHeroTimer() {
    if (appState.heroTimer) { clearInterval(appState.heroTimer); appState.heroTimer = null; }
  }

  function closeSideDrawer() {
    if (!appState.drawerOpen) return;
    appState.drawerOpen = false;
    var d = document.getElementById('side-drawer');
    if (d) { d.classList.add('hidden'); d.innerHTML = ''; }
    Nav.setScope(null);
  }

  function navigate(route, params, pushHistory) {
    clearHeroTimer();
    closeSideDrawer();

    // Abort stale in-flight requests from previous views
    API.cancelGroup('browse');
    API.cancelGroup('search');
    API.cancelGroup('detail');
    API.cancelGroup('prefetch');

    if (pushHistory && appState.route) {
      appState.historyStack.push({
        route: appState.route,
        params: appState.routeParams,
        focusState: Nav.captureFocusState()
      });
      if (appState.historyStack.length > 20) appState.historyStack.shift();
    } else if (!pushHistory) {
      appState.historyStack = [];
    }

    appState.pendingFocusRestore = null;
    appState.route = route;
    appState.routeParams = params || {};
    Nav.clearLastMainFocus();

    var mainEl = document.getElementById('tv-main');
    if (mainEl) mainEl.scrollTop = 0;

    if (route !== 'detail' && route !== 'group') setActiveSidebarItem(route);
    renderCurrentView();
  }

  function openDetail(item) {
    navigate('detail', { id: item.nb, previewItem: item }, true);
  }

  function openGroupView(groupObj, titleText, initialItems) {
    var gid = groupObj && (groupObj.groupsID || groupObj.groupID || groupObj.id) ? String(groupObj.groupsID || groupObj.groupID || groupObj.id) : '';
    var hasPag = groupObj && typeof groupObj.hasPagination !== 'undefined' ? Number(groupObj.hasPagination) : 1;
    navigate('group', {
      groupId: gid,
      title: titleText || I18n.t('sections.featured'),
      hasPagination: hasPag,
      initialItems: Array.isArray(initialItems) ? initialItems.slice() : []
    }, true);
  }

  function openPlayerForItem(item, episodes, episodeIndex) {
    var returnFocus = Nav.captureFocusState();
    Player.open(item, {
      episodes: episodes || [],
      episodeIndex: typeof episodeIndex === 'number' ? episodeIndex : -1,
      resume: true,
      onClose: function () {
        appState.pendingFocusRestore = returnFocus;
        if (appState.route === 'home' || appState.route === 'continue-watching' || appState.route === 'history' || appState.route === 'detail') {
          renderCurrentView();
        } else {
          applyPendingFocus('#view-container');
        }
      }
    });
  }

  function renderCurrentView() {
    resetLazyObserver();
    appState.renderSeq += 1;
    appState.isViewLoading = false;
    appState.isSearchLoading = false;
    appState.resumeSearchFn = null;
    var seq = appState.renderSeq;
    var container = document.getElementById('view-container');
    if (!container) return;
    releaseContainerImages(container);

    switch (appState.route) {
      case 'home': renderHomeView(container, seq); break;
      case 'group': renderGroupView(container, seq, appState.routeParams); break;
      case 'search': renderSearchView(container, seq); break;
      case 'movies': renderBrowseWithFilterSort(container, seq, '1', I18n.t('nav.movies')); break;
      case 'series': renderBrowseWithFilterSort(container, seq, '2', I18n.t('nav.series')); break;
      case 'anime': renderAnimeView(container, seq); break;
      case 'popular': renderPopularView(container, seq); break;
      case 'continue-watching': renderLibraryView(container, 'continue-watching'); break;
      case 'watchlist': renderLibraryView(container, 'watchlist'); break;
      case 'favorites': renderLibraryView(container, 'favorites'); break;
      case 'history': renderLibraryView(container, 'history'); break;
      case 'detail': renderDetailView(container, seq, appState.routeParams); break;
      case 'settings': renderSettingsView(container); break;
      default: renderHomeView(container, seq); break;
    }
  }

  /* ---------------- HOME VIEW (Instant 0ms SWR Bundle + Show All per Group) ---------------- */
  var lastManualRefreshAt = 0;
  var REFRESH_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A7.958 7.958 0 0 0 12 4c-4.42 0-7.99 3.58-7.99 8s3.57 8 7.99 8c3.73 0 6.84-2.55 7.73-6h-2.08A5.99 5.99 0 0 1 12 18c-3.31 0-6-2.69-6-6s2.69-6 6-6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>';

  function refreshEverything(btnEl) {
    var now = Date.now();
    if (now - lastManualRefreshAt < 600) return;
    lastManualRefreshAt = now;
    if (btnEl && btnEl.classList) btnEl.classList.add('is-spinning');
    clearHeroTimer();
    API.clearCache();
    updateConnectionBadge();
    showToast(I18n.t('toasts.refreshed'));
    appState.pendingFocusRestore = null;
    var mainEl = document.getElementById('tv-main');
    if (mainEl) mainEl.scrollTop = 0;
    renderCurrentView();
  }

  function renderHomeView(container, seq) {
    appState.isViewLoading = true;
    container.innerHTML = '<div class="empty-state">' + Utils.escapeHtml(I18n.t('player.buffering')) + '</div>';
    var lang = I18n.getLang();
    var renderedOnce = false;

    function paintHome(banners, groups, isSilentRefresh, hasError) {
      if (seq !== appState.renderSeq) return;
      appState.isViewLoading = false;
      updateConnectionBadge();

      // If this is a silent background SWR refresh, preserve user's exact focus & scroll
      var preserveSnap = isSilentRefresh && renderedOnce ? Nav.captureFocusState() : null;
      renderedOnce = true;

      resetLazyObserver();
      releaseContainerImages(container);
      container.innerHTML = '';
      var homeFrag = document.createDocumentFragment();

      var bannerSource = (banners && banners.length)
        ? banners
        : (groups && groups.length ? (groups[0].content || groups[0].videos || []) : []);
      appState.heroBanners = bannerSource.slice(0, 8);
      appState.heroIndex = 0;

      if (appState.heroBanners.length > 0) {
        var heroEl = document.createElement('section');
        heroEl.id = 'hero-section';
        heroEl.className = 'ctv-featured-banner';
        homeFrag.appendChild(heroEl);
        renderHeroSlide(heroEl, 0);
        startHeroAutoRotate();
      } else {
        var topUtil = document.createElement('div');
        topUtil.className = 'home-top-utility';
        topUtil.innerHTML = '<button id="btn-home-refresh" class="home-refresh-btn focusable" tabindex="-1" aria-label="' + Utils.escapeHtml(I18n.t('actions.refreshAll')) + '" title="' + Utils.escapeHtml(I18n.t('actions.refreshAll')) + '">' + REFRESH_SVG + '</button>';
        var fbRefreshBtn = topUtil.querySelector('#btn-home-refresh');
        if (fbRefreshBtn) {
          fbRefreshBtn.onclick = function () { refreshEverything(fbRefreshBtn); };
        }
        homeFrag.appendChild(topUtil);
      }

      if (!appState.heroBanners.length && !groups.length) {
        var errCard = document.createElement('section');
        errCard.className = 'offline-error-card';
        errCard.innerHTML =
          '<h2 class="offline-error-title">' + Utils.escapeHtml(I18n.t('empty.offlineTitle')) + '</h2>' +
          '<p class="offline-error-desc">' + Utils.escapeHtml(I18n.t('empty.offlineDesc')) + '</p>' +
          '<div class="offline-error-actions">' +
            '<button id="btn-offline-retry" class="ctv-btn-red focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.retry')) + '</button>' +
            '<button id="btn-offline-switch" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.switchServer')) + '</button>' +
            '<button id="btn-offline-demo" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.demoPreview')) + '</button>' +
          '</div>';
        errCard.querySelector('#btn-offline-retry').onclick = function () {
          refreshEverything(container.querySelector('#btn-home-refresh'));
        };
        errCard.querySelector('#btn-offline-switch').onclick = function () {
          var curBase = Storage.getSettings().apiBase || '';
          var nextBase = curBase.indexOf('.com') !== -1
            ? 'https://cinemana.shabakaty.cc/api/android/'
            : 'https://cinemana.shabakaty.com/api/android/';
          Storage.saveSetting('apiBase', nextBase);
          API.resetConnection();
          updateConnectionBadge();
          renderCurrentView();
        };
        errCard.querySelector('#btn-offline-demo').onclick = function () {
          Storage.saveSetting('mode', 'demo');
          API.resetConnection();
          updateConnectionBadge();
          renderCurrentView();
        };
        homeFrag.appendChild(errCard);
      }

      var eagerRowsRemaining = 2;
      var cw = Storage.getContinueWatchingList();
      if (cw.length > 0) {
        homeFrag.appendChild(createRowSection(I18n.t('sections.continueWatching'), cw, {
          showProgress: true,
          directPlay: true,
          prefetchOnFocus: true,
          rowKey: 'cw',
          eagerRow: eagerRowsRemaining > 0,
          onShowAll: function () { navigate('continue-watching', {}, false); }
        }));
        eagerRowsRemaining -= 1;
      }

      for (var i = 0; i < groups.length; i++) {
        (function (grp, idx) {
          var list = grp.content || grp.videos || [];
          if (list.length > 0) {
            var gTitle = grp.title || grp.ar_title || grp.en_title || I18n.t('sections.featured');
            homeFrag.appendChild(createRowSection(gTitle, list, {
              showProgress: true,
              rowKey: 'g' + idx,
              eagerRow: eagerRowsRemaining > 0,
              onShowAll: function () { openGroupView(grp, gTitle, list); }
            }));
            if (eagerRowsRemaining > 0) eagerRowsRemaining -= 1;
          }
        })(groups[i], i);
      }

      container.appendChild(homeFrag);

      if (preserveSnap) {
        Nav.restoreFocusState(preserveSnap, '#view-container');
      } else {
        var defaultSel = container.querySelector('.featured-actions')
          ? '.featured-actions'
          : (container.querySelector('.offline-error-actions') ? '.offline-error-actions' : '#view-container');
        applyPendingFocus(defaultSel);
      }
    }

    API.getHomeBundle(lang, function (bundle) {
      paintHome(bundle.banners || [], bundle.groups || [], Boolean(bundle.revalidated), Boolean(bundle.error));
    });
  }

  /* ---------------- HOME GROUP "SHOW ALL" PAGINATED VIEW (Android Parity) ---------------- */
  function renderGroupView(container, seq, params) {
    API.cancelGroup('browse');
    var groupId = params.groupId || '';
    var titleText = params.title || I18n.t('sections.featured');
    var initial = Array.isArray(params.initialItems) ? params.initialItems : [];
    var backArrow = I18n.isRTL() ? '→ ' : '← ';

    container.innerHTML =
      '<div class="group-top-bar">' +
        '<div class="group-top-left">' +
          '<button id="btn-g-back" class="nav-pill-btn focusable" tabindex="-1">' + backArrow + Utils.escapeHtml(I18n.t('actions.back')) + '</button>' +
          '<h1 class="page-heading">' + Utils.escapeHtml(titleText) + '</h1>' +
        '</div>' +
        '<span id="group-count-pill" class="group-count-pill"></span>' +
      '</div>' +
      '<div id="group-grid" class="poster-grid"></div>' +
      '<div id="group-loadmore-wrap" class="load-more-wrap hidden">' +
        '<button id="btn-g-loadmore" class="load-more-btn focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.loadMore')) + '</button>' +
      '</div>';

    container.querySelector('#btn-g-back').onclick = function () { handleBackAction(); };

    var gridEl = container.querySelector('#group-grid');
    var countEl = container.querySelector('#group-count-pill');
    var loadWrap = container.querySelector('#group-loadmore-wrap');
    var loadBtn = container.querySelector('#btn-g-loadmore');

    var seenIds = {};
    var totalCount = 0;
    var nextPage = 0;
    var loadingMore = false;
    var hasMore = Boolean(groupId && params.hasPagination !== 0);

    function appendItems(items) {
      var added = 0;
      if (!Array.isArray(items)) return 0;
      var frag = document.createDocumentFragment();
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.nb) continue;
        var k = String(it.nb);
        if (seenIds[k]) continue;
        seenIds[k] = true;
        frag.appendChild(createCtvCard(it, { showProgress: true, rowKey: 'grp', eager: totalCount < 14 }));
        totalCount += 1;
        added += 1;
      }
      if (added > 0) gridEl.appendChild(frag);
      countEl.textContent = String(totalCount);
      return added;
    }

    function updateLoadMoreVisibility() {
      if (hasMore && groupId) {
        loadWrap.classList.remove('hidden');
      } else {
        loadWrap.classList.add('hidden');
      }
    }

    function fetchBatch(pagesCount, focusFirstNew) {
      if (!groupId || loadingMore || !hasMore) return;
      loadingMore = true;
      appState.isViewLoading = true;
      loadBtn.textContent = I18n.t('player.buffering');

      var startP = nextPage;
      var tasks = [];
      for (var p = 0; p < pagesCount; p++) {
        (function (pageNum) {
          tasks.push(new Promise(function (resolve) {
            API.getGroupVideos(groupId, pageNum, function (err, list) {
              resolve({ err: err, list: Array.isArray(list) ? list : [] });
            }, { group: 'browse' });
          }));
        })(startP + p);
      }

      Promise.allSettled(tasks).then(function (results) {
        if (seq !== appState.renderSeq) return;
        loadingMore = false;
        appState.isViewLoading = false;
        loadBtn.textContent = I18n.t('actions.loadMore');

        var firstNewCard = null;
        var gotFullPage = false;
        var pagesFetched = 0;

        for (var i = 0; i < results.length; i++) {
          var r = results[i].value || { list: [] };
          pagesFetched += 1;
          if (r.list.length >= 10) gotFullPage = true;
          var prevLen = gridEl.children.length;
          var added = appendItems(r.list);
          if (!firstNewCard && added > 0 && gridEl.children[prevLen]) {
            firstNewCard = gridEl.children[prevLen];
          }
          if (r.list.length < 10) {
            hasMore = false;
            break;
          }
        }

        nextPage = startP + pagesFetched;
        if (!gotFullPage) hasMore = false;
        updateLoadMoreVisibility();

        if (focusFirstNew && firstNewCard) {
          Nav.focus(firstNewCard);
        } else if (focusFirstNew && !hasMore) {
          var lastCard = gridEl.children.length ? gridEl.children[gridEl.children.length - 1] : null;
          Nav.focus(lastCard || '#btn-g-back');
        } else if (totalCount === 0) {
          gridEl.innerHTML = '<div class="empty-state" style="width:100%">' + Utils.escapeHtml(I18n.t('empty.generic')) + '</div>';
          Nav.focus('#btn-g-back');
        }
      });
    }

    loadBtn.onclick = function () {
      fetchBatch(2, true);
    };

    // Instant 0ms paint of already-loaded items from Home shelf
    if (initial.length) {
      appendItems(initial);
      applyPendingFocus('#group-grid');
    } else {
      Nav.focus('#btn-g-back');
    }

    updateLoadMoreVisibility();
    // Immediately fetch full pages 0 & 1 from official videoListPagination endpoint
    if (groupId) {
      fetchBatch(2, false);
    }
  }

  function startHeroAutoRotate() {
    clearHeroTimer();
    if (!appState.heroBanners || appState.heroBanners.length <= 1) return;
    appState.heroTimer = setInterval(function () {
      if (Player.isOpen() || appState.route !== 'home' || appState.drawerOpen) return;
      var mainEl = document.getElementById('tv-main');
      if (mainEl && mainEl.scrollTop > 320) return;
      var curF = Nav.getCurrentFocus();
      var hEl = document.getElementById('hero-section');
      if (hEl && curF && hEl.contains(curF)) return;
      appState.heroIndex = (appState.heroIndex + 1) % appState.heroBanners.length;
      if (hEl) renderHeroSlide(hEl, appState.heroIndex);
    }, 9000);
  }

  function renderHeroSlide(heroEl, idx) {
    var total = appState.heroBanners.length;
    var item = appState.heroBanners[idx];
    if (!item) return;
    var isSeries = String(item.kind) === '2';
    var isRTL = I18n.isRTL();
    var playLabel = Storage.getProgress(item.nb)
      ? I18n.t('actions.resumeWatch')
      : (isSeries ? I18n.t('actions.playEpisode') : I18n.t('actions.playMovie'));

    var dots = '';
    for (var i = 0; i < total; i++) {
      dots += '<button class="hero-dot focusable' + (i === idx ? ' active' : '') + '" data-dot="' + i + '" tabindex="-1" aria-label="Slide ' + (i + 1) + '"></button>';
    }

    var newlyLabel = I18n.getLang() === 'ar' ? 'أضيف حديثاً' : 'Newly Added';
    var eyebrowText = newlyLabel + ' • ' + (isSeries ? I18n.t('meta.series') : I18n.t('meta.movie'));
    var playSvg = '<svg class="btn-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';
    var chevronRightSvg = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M10 6L8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z"/></svg>';
    var chevronLeftSvg = '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M15.41 7.41L14 6l-6 6 6 6 1.41-1.41L10.83 12z"/></svg>';

    var prevSvg = isRTL ? chevronRightSvg : chevronLeftSvg;
    var nextSvg = isRTL ? chevronLeftSvg : chevronRightSvg;
    var arrowsHtml = total > 1
      ? ('<div class="hero-nav-arrows">' +
          '<button id="btn-hero-prev" class="hero-arrow-btn focusable" tabindex="-1" aria-label="Previous">' + prevSvg + '</button>' +
          '<button id="btn-hero-next" class="hero-arrow-btn focusable" tabindex="-1" aria-label="Next">' + nextSvg + '</button>' +
        '</div>')
      : '';

    var refreshBtnHtml = '<button id="btn-home-refresh" class="home-refresh-btn focusable" tabindex="-1" aria-label="' + Utils.escapeHtml(I18n.t('actions.refreshAll')) + '" title="' + Utils.escapeHtml(I18n.t('actions.refreshAll')) + '">' + REFRESH_SVG + '</button>';

    heroEl.innerHTML =
      '<div class="featured-bg" style="background-image:url(\'' + Utils.escapeHtml(Utils.escapeCssUrl(getBackdropUrl(item))) + '\')"></div>' +
      '<div class="featured-scrim"></div>' +
      '<div class="featured-scrim-bottom"></div>' +
      refreshBtnHtml +
      arrowsHtml +
      '<div class="featured-slide-inner">' +
        '<div class="featured-body">' +
          '<div class="featured-eyebrow-row">' +
            '<div class="featured-eyebrow"><span class="eyebrow-dot"></span><span>' + Utils.escapeHtml(eyebrowText) + '</span></div>' +
            (total > 1 ? '<span class="hero-slide-counter">' + (idx + 1) + ' / ' + total + '</span>' : '') +
          '</div>' +
          '<h1 class="featured-title">' + Utils.escapeHtml(I18n.pickTitle(item)) + '</h1>' +
          '<div class="featured-meta">' +
            (item.stars ? '<span class="imdb-tag">IMDb</span><span class="featured-meta-val">' + Utils.escapeHtml(String(item.stars).slice(0, 3)) + '</span>' : '') +
            (item.year ? '<span class="meta-pill">' + Utils.escapeHtml(item.year) + '</span>' : '') +
            '<span>' + Utils.escapeHtml(getCategoryNames(item)) + '</span>' +
          '</div>' +
          '<p class="featured-desc">' + Utils.escapeHtml(I18n.pickDesc(item)) + '</p>' +
          '<div class="featured-actions">' +
            '<button id="btn-hero-play" class="ctv-btn-red focusable" tabindex="-1">' + playSvg + '<span>' + Utils.escapeHtml(playLabel) + '</span></button>' +
            '<button id="btn-hero-more" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.more')) + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="featured-poster-wrap">' +
          '<img class="featured-poster-img" src="' + Utils.escapeHtml(getDetailPosterUrl(item)) + '" alt="" width="280" height="420" decoding="async" onerror="this.onerror=null;this.src=\'assets/posters/placeholder.svg\'" />' +
        '</div>' +
      '</div>' +
      (total > 1 ? '<div class="featured-dots">' + dots + '</div>' : '');

    var refreshBtn = heroEl.querySelector('#btn-home-refresh');
    if (refreshBtn) {
      refreshBtn.onclick = function () { refreshEverything(refreshBtn); };
    }

    var heroPlayBtn = heroEl.querySelector('#btn-hero-play');
    heroPlayBtn.onclick = function () {
      if (isSeries) openDetail(item); else openPlayerForItem(item);
    };
    if (!isSeries && item.nb) {
      heroPlayBtn.addEventListener('tvfocus', function () {
        debouncedPrefetch(item.nb, item);
      });
    }
    heroEl.querySelector('#btn-hero-more').onclick = function () { openDetail(item); };

    var prevBtn = heroEl.querySelector('#btn-hero-prev');
    if (prevBtn) {
      prevBtn.onclick = function () {
        appState.heroIndex = (idx - 1 + total) % total;
        renderHeroSlide(heroEl, appState.heroIndex);
        startHeroAutoRotate();
        Nav.focus(heroEl.querySelector('#btn-hero-prev'), true);
      };
    }

    var nextBtn = heroEl.querySelector('#btn-hero-next');
    if (nextBtn) {
      nextBtn.onclick = function () {
        appState.heroIndex = (idx + 1) % total;
        renderHeroSlide(heroEl, appState.heroIndex);
        startHeroAutoRotate();
        Nav.focus(heroEl.querySelector('#btn-hero-next'), true);
      };
    }

    var dotBtns = heroEl.querySelectorAll('.hero-dot');
    for (var d = 0; d < dotBtns.length; d++) {
      (function (di) {
        dotBtns[di].onclick = function () {
          appState.heroIndex = di;
          renderHeroSlide(heroEl, di);
          startHeroAutoRotate();
          Nav.focus(heroEl.querySelector('.hero-dot.active'), true);
        };
      })(d);
    }
  }

  /* ---------------- MOVIES & SERIES WITH CTV FILTER & SORT DRAWERS ---------------- */
  function renderBrowseWithFilterSort(container, seq, videoKind, titleText) {
    API.cancelGroup('browse');
    appState.isViewLoading = true;
    var selectedCat = appState.routeParams.categoryId || 'all';
    var minRating = appState.routeParams.minRating || 0;
    var sortBy = appState.routeParams.sortBy || 'new';

    var hasFilter = selectedCat !== 'all' || minRating > 0;
    container.innerHTML =
      '<div class="page-top-bar">' +
        '<h1 class="page-heading">' + Utils.escapeHtml(titleText) + '</h1>' +
        '<div class="top-btn-bar">' +
          '<button id="btn-open-filter" class="ctv-top-action focusable' + (hasFilter ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.filter')) + '</button>' +
          '<button id="btn-open-sort" class="ctv-top-action focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.sort')) + '</button>' +
        '</div>' +
      '</div>' +
      '<div id="browse-grid-slot"><div class="empty-state">' + Utils.escapeHtml(I18n.t('player.buffering')) + '</div></div>';

    var categoriesCache = [];
    API.getCategories(I18n.getLang(), function (e, cats) {
      if (seq !== appState.renderSeq) return;
      if (Array.isArray(cats)) categoriesCache = cats.slice(0, 14);
    }, { group: 'browse' });

    container.querySelector('#btn-open-filter').onclick = function () {
      openFilterDrawer(categoriesCache, selectedCat, minRating, function (nextCat, nextRating) {
        appState.routeParams.categoryId = nextCat;
        appState.routeParams.minRating = nextRating;
        renderCurrentView();
      });
    };

    container.querySelector('#btn-open-sort').onclick = function () {
      openSortDrawer(sortBy, function (nextSort) {
        appState.routeParams.sortBy = nextSort;
        renderCurrentView();
      });
    };

    var onLoaded = function (err, items) {
      if (seq !== appState.renderSeq) return;
      appState.isViewLoading = false;
      updateConnectionBadge();
      var list = Array.isArray(items) ? items.slice() : [];
      if (minRating > 0) {
        list = list.filter(function (it) { return parseFloat(it.stars || 0) >= minRating; });
      }
      if (sortBy === 'old') list.reverse();
      else if (sortBy === 'year_new') list.sort(function (a, b) { return Number(b.year || 0) - Number(a.year || 0); });
      else if (sortBy === 'year_old') list.sort(function (a, b) { return Number(a.year || 0) - Number(b.year || 0); });
      else if (sortBy === 'rating') list.sort(function (a, b) { return parseFloat(b.stars || 0) - parseFloat(a.stars || 0); });
      else if (sortBy === 'alpha') list.sort(function (a, b) { return I18n.pickTitle(a).localeCompare(I18n.pickTitle(b)); });

      var slot = container.querySelector('#browse-grid-slot');
      releaseContainerImages(slot);
      resetLazyObserver();
      slot.innerHTML = '';
      if (!list.length) {
        slot.innerHTML = '<div class="empty-state">' + Utils.escapeHtml(I18n.t('empty.generic')) + '</div>';
        Nav.focus('#btn-open-filter');
        return;
      }
      var grid = document.createElement('div');
      grid.className = 'poster-grid';
      var frag = document.createDocumentFragment();
      for (var i = 0; i < list.length; i++) {
        frag.appendChild(createCtvCard(list[i], { showProgress: true, rowKey: 'br', eager: i < 14 }));
      }
      grid.appendChild(frag);
      slot.appendChild(grid);
      applyPendingFocus('#browse-grid-slot');
    };

    if (selectedCat === 'all') {
      if (videoKind === '2') API.getLatestSeries(0, onLoaded, { group: 'browse' });
      else API.getLatestMovies(0, onLoaded, { group: 'browse' });
    } else {
      API.getVideosByCategory(selectedCat, videoKind, 0, onLoaded, { group: 'browse' });
    }
  }

  function openFilterDrawer(categories, curCat, curRating, onApply) {
    var drawer = document.getElementById('side-drawer');
    if (!drawer) return;
    appState.drawerOpen = true;
    var tempCat = curCat;
    var tempRating = curRating;

    function draw(focusSelector) {
      var prevScrollEl = drawer.querySelector('#filter-scroll');
      var savedScrollTop = prevScrollEl ? prevScrollEl.scrollTop : 0;

      drawer.innerHTML =
        '<div class="drawer-head">' +
          '<h3 class="drawer-title">' + Utils.escapeHtml(I18n.t('actions.filter')) + '</h3>' +
          '<button id="btn-f-close" class="drawer-close-btn focusable" tabindex="-1">✕</button>' +
        '</div>' +
        '<div id="filter-scroll" class="drawer-list"></div>' +
        '<div class="drawer-footer-btns">' +
          '<button id="btn-f-apply" class="ctv-btn-red focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.applyFilter')) + '</button>' +
          '<button id="btn-f-clear" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.clearAll')) + '</button>' +
        '</div>';

      var listEl = drawer.querySelector('#filter-scroll');

      var gHead = document.createElement('div');
      gHead.className = 'drawer-section-label';
      gHead.textContent = I18n.t('filter.genres');
      listEl.appendChild(gHead);

      var allBtn = document.createElement('button');
      allBtn.className = 'ctv-menu-option focusable' + (tempCat === 'all' ? ' active' : '');
      allBtn.setAttribute('data-filter-cat', 'all');
      allBtn.setAttribute('tabindex', '-1');
      allBtn.innerHTML = '<span>' + Utils.escapeHtml(I18n.t('actions.allCategories')) + '</span><span>' + (tempCat === 'all' ? '✓' : '') + '</span>';
      allBtn.onclick = function () { tempCat = 'all'; draw('[data-filter-cat="all"]'); };
      listEl.appendChild(allBtn);

      for (var i = 0; i < categories.length; i++) {
        (function (cat) {
          var cid = String(cat.id || cat.categoryID || '');
          if (!cid) return;
          var btn = document.createElement('button');
          btn.className = 'ctv-menu-option focusable' + (tempCat === cid ? ' active' : '');
          btn.setAttribute('data-filter-cat', cid);
          btn.setAttribute('tabindex', '-1');
          var lbl = I18n.getLang() === 'ar' ? (cat.ar_title || cat.en_title || cat.title) : (cat.en_title || cat.ar_title || cat.title);
          btn.innerHTML = '<span>' + Utils.escapeHtml(lbl) + '</span><span>' + (tempCat === cid ? '✓' : '') + '</span>';
          btn.onclick = function () { tempCat = cid; draw('[data-filter-cat="' + cid.replace(/"/g, '\\"') + '"]'); };
          listEl.appendChild(btn);
        })(categories[i]);
      }

      var rHead = document.createElement('div');
      rHead.className = 'drawer-section-label';
      rHead.textContent = I18n.t('filter.rating');
      listEl.appendChild(rHead);

      var ratings = [0, 6, 7, 8, 8.5];
      for (var r = 0; r < ratings.length; r++) {
        (function (rv) {
          var btn = document.createElement('button');
          btn.className = 'ctv-menu-option focusable' + (tempRating === rv ? ' active' : '');
          btn.setAttribute('data-filter-rating', String(rv));
          btn.setAttribute('tabindex', '-1');
          var lbl = rv === 0 ? I18n.t('filter.allRatings') : ('★ ' + rv + '+');
          btn.innerHTML = '<span>' + Utils.escapeHtml(lbl) + '</span><span>' + (tempRating === rv ? '✓' : '') + '</span>';
          btn.onclick = function () { tempRating = rv; draw('[data-filter-rating="' + rv + '"]'); };
          listEl.appendChild(btn);
        })(ratings[r]);
      }

      drawer.querySelector('#btn-f-close').onclick = function () { closeSideDrawer(); Nav.focus('#btn-open-filter'); };
      drawer.querySelector('#btn-f-apply').onclick = function () { closeSideDrawer(); onApply(tempCat, tempRating); };
      drawer.querySelector('#btn-f-clear').onclick = function () { closeSideDrawer(); onApply('all', 0); };

      if (savedScrollTop > 0) listEl.scrollTop = savedScrollTop;
      if (focusSelector) {
        var focusTarget = drawer.querySelector(focusSelector);
        if (focusTarget) Nav.focus(focusTarget, true);
        else Nav.focusFirstIn('#filter-scroll');
      }
    }

    draw(null);
    drawer.classList.remove('hidden');
    Nav.setScope('#side-drawer');
    Nav.focusFirstIn('#filter-scroll');
  }

  function openSortDrawer(curSort, onApply) {
    var drawer = document.getElementById('side-drawer');
    if (!drawer) return;
    appState.drawerOpen = true;

    drawer.innerHTML =
      '<div class="drawer-head">' +
        '<h3 class="drawer-title">' + Utils.escapeHtml(I18n.t('actions.sort')) + '</h3>' +
        '<button id="btn-s-close" class="drawer-close-btn focusable" tabindex="-1">✕</button>' +
      '</div>' +
      '<div id="sort-scroll" class="drawer-list"></div>';

    var listEl = drawer.querySelector('#sort-scroll');
    var opts = [
      { id: 'new', label: I18n.t('filter.sortNew') },
      { id: 'old', label: I18n.t('filter.sortOld') },
      { id: 'year_new', label: I18n.t('filter.sortYearNew') },
      { id: 'year_old', label: I18n.t('filter.sortYearOld') },
      { id: 'rating', label: I18n.t('filter.sortRating') },
      { id: 'alpha', label: I18n.t('filter.sortAlpha') }
    ];

    for (var i = 0; i < opts.length; i++) {
      (function (o) {
        var btn = document.createElement('button');
        btn.className = 'ctv-menu-option focusable' + (curSort === o.id ? ' active' : '');
        btn.setAttribute('tabindex', '-1');
        btn.innerHTML = '<span>' + Utils.escapeHtml(o.label) + '</span><span>' + (curSort === o.id ? '✓' : '') + '</span>';
        btn.onclick = function () { closeSideDrawer(); onApply(o.id); };
        listEl.appendChild(btn);
      })(opts[i]);
    }

    drawer.querySelector('#btn-s-close').onclick = function () { closeSideDrawer(); Nav.focus('#btn-open-sort'); };
    drawer.classList.remove('hidden');
    Nav.setScope('#side-drawer');
    Nav.focus(listEl.querySelector('.ctv-menu-option.active') || listEl.querySelector('.ctv-menu-option'));
  }

  /* ---------------- ANIME & POPULAR ---------------- */
  function renderAnimeView(container, seq) {
    API.cancelGroup('browse');
    appState.isViewLoading = true;
    var kind = appState.routeParams.animeKind || '2';
    container.innerHTML =
      '<div class="page-top-bar">' +
        '<h1 class="page-heading">' + Utils.escapeHtml(I18n.t('nav.anime')) + '</h1>' +
        '<div class="top-btn-bar">' +
          '<button id="btn-an-s" class="ctv-top-action focusable' + (kind === '2' ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('nav.series')) + '</button>' +
          '<button id="btn-an-m" class="ctv-top-action focusable' + (kind === '1' ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('nav.movies')) + '</button>' +
        '</div>' +
      '</div><div id="anime-grid"></div>';

    container.querySelector('#btn-an-s').onclick = function () { appState.routeParams.animeKind = '2'; renderCurrentView(); };
    container.querySelector('#btn-an-m').onclick = function () { appState.routeParams.animeKind = '1'; renderCurrentView(); };

    API.getAnime(kind, 0, function (e, items) {
      if (seq !== appState.renderSeq) return;
      appState.isViewLoading = false;
      updateConnectionBadge();
      renderGridInto(container.querySelector('#anime-grid'), items || [], null, false, 'an');
    }, { group: 'browse' });
  }

  function renderPopularView(container, seq) {
    API.cancelGroup('browse');
    appState.isViewLoading = true;
    var period = appState.routeParams.period || 'M';
    container.innerHTML =
      '<div class="page-top-bar">' +
        '<h1 class="page-heading">' + Utils.escapeHtml(I18n.t('nav.popular')) + '</h1>' +
        '<div class="top-btn-bar">' +
          '<button id="btn-p-d" class="ctv-top-action focusable' + (period === 'D' ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('meta.day')) + '</button>' +
          '<button id="btn-p-w" class="ctv-top-action focusable' + (period === 'W' ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('meta.week')) + '</button>' +
          '<button id="btn-p-m" class="ctv-top-action focusable' + (period === 'M' ? ' has-active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('meta.month')) + '</button>' +
        '</div>' +
      '</div><div id="pop-grid"></div>';

    container.querySelector('#btn-p-d').onclick = function () { appState.routeParams.period = 'D'; renderCurrentView(); };
    container.querySelector('#btn-p-w').onclick = function () { appState.routeParams.period = 'W'; renderCurrentView(); };
    container.querySelector('#btn-p-m').onclick = function () { appState.routeParams.period = 'M'; renderCurrentView(); };

    API.getPopular(period, 0, function (e, items) {
      if (seq !== appState.renderSeq) return;
      appState.isViewLoading = false;
      updateConnectionBadge();
      renderGridInto(container.querySelector('#pop-grid'), items || [], null, false, 'pop');
    }, { group: 'browse' });
  }

  function renderGridInto(slot, items, emptyMsg, directPlay, rowKey) {
    slot.innerHTML = '';
    if (!items.length) {
      slot.innerHTML = '<div class="empty-state">' + Utils.escapeHtml(emptyMsg || I18n.t('empty.generic')) + '</div>';
      Nav.focus('#sidebar-nav .nav-link.active');
      return;
    }
    var grid = document.createElement('div');
    grid.className = 'poster-grid';
    var frag = document.createDocumentFragment();
    for (var i = 0; i < items.length; i++) {
      frag.appendChild(createCtvCard(items[i], {
        showProgress: true,
        directPlay: Boolean(directPlay),
        prefetchOnFocus: Boolean(directPlay),
        rowKey: rowKey || 'g',
        eager: i < 14
      }));
    }
    grid.appendChild(frag);
    slot.appendChild(grid);
    applyPendingFocus(slot);
  }

  /* ---------------- LIBRARY VIEWS ---------------- */
  function renderLibraryView(container, type) {
    var map = {
      'continue-watching': { items: Storage.getContinueWatchingList(), title: I18n.t('nav.continueWatching'), empty: I18n.t('empty.continueWatching'), play: true },
      'watchlist': { items: Storage.getWatchlist(), title: I18n.t('nav.watchlist'), empty: I18n.t('empty.watchlist'), play: false },
      'favorites': { items: Storage.getFavorites(), title: I18n.t('nav.favorites'), empty: I18n.t('empty.favorites'), play: false },
      'history': { items: Storage.getHistory(), title: I18n.t('nav.history'), empty: I18n.t('empty.history'), play: false }
    };
    var cfg = map[type];
    container.innerHTML =
      '<div class="page-top-bar"><h1 class="page-heading">' + Utils.escapeHtml(cfg.title) + '</h1></div>' +
      '<div id="lib-grid"></div>';
    renderGridInto(container.querySelector('#lib-grid'), cfg.items, cfg.empty, cfg.play, 'lib');
  }

  /* ---------------- CTV SEARCH VIEW (Native webOS System Keyboard + Typo-Tolerant Search + Load More) ---------------- */
  function renderSearchView(container, seq) {
    container.innerHTML =
      '<div class="ctv-search-bar-row">' +
        '<div id="search-box-wrap" class="ctv-search-box focusable" tabindex="-1">' +
          '<svg class="search-icon-svg" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>' +
          '<input id="search-input" class="ctv-search-input" type="text" value="' + Utils.escapeHtml(appState.searchQuery) + '" placeholder="' + Utils.escapeHtml(I18n.t('search.placeholder')) + '" />' +
        '</div>' +
        '<button id="btn-search-clear" class="search-clear-btn focusable' + (appState.searchQuery ? '' : ' hidden') + '" tabindex="-1" aria-label="Clear">✕</button>' +
        '<button id="tab-all" class="search-tab-btn focusable' + (appState.searchTab === 'all' ? ' active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('search.all')) + '</button>' +
        '<button id="tab-movies" class="search-tab-btn focusable' + (appState.searchTab === '1' ? ' active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('search.movies')) + '</button>' +
        '<button id="tab-series" class="search-tab-btn focusable' + (appState.searchTab === '2' ? ' active' : '') + '" tabindex="-1">' + Utils.escapeHtml(I18n.t('search.series')) + '</button>' +
      '</div>' +
      '<div id="recent-search-bar" class="recent-search-bar hidden"></div>' +
      '<div class="row-header">' +
        '<h2 id="search-res-title" class="row-title"></h2>' +
        '<span id="search-fuzzy-note" class="search-fuzzy-note hidden"></span>' +
      '</div>' +
      '<div id="search-res-grid" class="poster-grid"></div>' +
      '<div id="search-loadmore-wrap" class="load-more-wrap hidden">' +
        '<button id="btn-s-loadmore" class="load-more-btn focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.loadMore')) + '</button>' +
      '</div>';

    var inputEl = container.querySelector('#search-input');
    var clearBtn = container.querySelector('#btn-search-clear');
    var recentEl = container.querySelector('#recent-search-bar');
    var resTitle = container.querySelector('#search-res-title');
    var fuzzyNote = container.querySelector('#search-fuzzy-note');
    var resGrid = container.querySelector('#search-res-grid');
    var loadWrap = container.querySelector('#search-loadmore-wrap');
    var loadBtn = container.querySelector('#btn-s-loadmore');

    var searchSeq = 0;
    var activeTrimmed = '';
    var searchSeen = {};
    var nextSearchPage = 1;
    var loadingMore = false;

    function syncClearBtn() {
      if (appState.searchQuery && appState.searchQuery.length > 0) {
        clearBtn.classList.remove('hidden');
      } else {
        clearBtn.classList.add('hidden');
      }
    }

    function drawRecentHistory() {
      var recent = Storage.getSearchHistory();
      recentEl.innerHTML = '';
      if (!recent.length) {
        recentEl.classList.add('hidden');
        return;
      }
      recentEl.classList.remove('hidden');

      var lbl = document.createElement('span');
      lbl.className = 'recent-label';
      lbl.textContent = I18n.t('search.recentSearches') + ':';
      recentEl.appendChild(lbl);

      for (var i = 0; i < Math.min(6, recent.length); i++) {
        (function (term) {
          var chip = document.createElement('button');
          chip.className = 'recent-chip focusable';
          chip.setAttribute('tabindex', '-1');
          chip.textContent = term;
          chip.onclick = function () { setQuery(term); };
          recentEl.appendChild(chip);
        })(recent[i]);
      }

      var clrBtn = document.createElement('button');
      clrBtn.className = 'recent-chip recent-clear focusable';
      clrBtn.setAttribute('tabindex', '-1');
      clrBtn.textContent = '✕ ' + I18n.t('actions.clearAll');
      clrBtn.onclick = function () {
        Storage.clearSearchHistory();
        drawRecentHistory();
        Nav.focus('#search-box-wrap');
      };
      recentEl.appendChild(clrBtn);
    }

    function appendSearchCards(items, trimmed) {
      var added = 0;
      var existingCount = resGrid.children.length;
      var frag = document.createDocumentFragment();
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        if (!it || !it.nb) continue;
        if (appState.searchTab !== 'all' && String(it.kind || '1') !== appState.searchTab) continue;
        var k = String(it.nb);
        if (searchSeen[k]) continue;
        searchSeen[k] = true;
        (function (item, isEager) {
          frag.appendChild(createCtvCard(item, {
            showProgress: true,
            rowKey: 'sr',
            eager: isEager,
            onActivate: function () {
              if (trimmed.length >= 2) Storage.addSearchHistory(trimmed);
              openDetail(item);
            }
          }));
        })(it, (existingCount + added) < 14);
        added += 1;
      }
      if (added > 0) resGrid.appendChild(frag);
      return added;
    }

    loadBtn.onclick = function () {
      if (loadingMore || !activeTrimmed) return;
      loadingMore = true;
      appState.isSearchLoading = true;
      loadBtn.textContent = I18n.t('player.buffering');
      var mySearchSeq = searchSeq;
      var pageToLoad = nextSearchPage;

      API.searchPage(activeTrimmed, pageToLoad, appState.searchTab, function (err, moreItems) {
        if (seq !== appState.renderSeq || mySearchSeq !== searchSeq) return;
        loadingMore = false;
        appState.isSearchLoading = false;
        loadBtn.textContent = I18n.t('actions.loadMore');
        var list = Array.isArray(moreItems) ? moreItems : [];
        var prevLen = resGrid.children.length;
        var added = appendSearchCards(list, activeTrimmed);
        nextSearchPage = pageToLoad + 1;

        var hidLoadMore = list.length < 10;
        if (hidLoadMore) {
          loadWrap.classList.add('hidden');
        }
        if (added > 0 && resGrid.children[prevLen]) {
          Nav.focus(resGrid.children[prevLen]);
        } else if (hidLoadMore) {
          var lastSearchCard = resGrid.children.length ? resGrid.children[resGrid.children.length - 1] : null;
          Nav.focus(lastSearchCard || '#search-box-wrap');
        }
      });
    };

    function executeSearch(q) {
      if (seq !== appState.renderSeq) return;
      if (document.hidden || document.webkitHidden) {
        appState.isSearchLoading = true;
        return;
      }
      searchSeq += 1;
      var mySearchSeq = searchSeq;
      var trimmed = String(q || '').trim().replace(/\s+/g, ' ');
      activeTrimmed = trimmed;
      searchSeen = {};
      nextSearchPage = 1;
      loadingMore = false;
      appState.isSearchLoading = true;
      loadWrap.classList.add('hidden');
      fuzzyNote.classList.add('hidden');

      resTitle.textContent = trimmed ? (I18n.t('search.resultsFor') + ' "' + trimmed + '"') : I18n.t('search.popularSuggestions');
      if (trimmed) {
        resGrid.innerHTML = '<div class="empty-state" style="padding:48px 0;width:100%">' + Utils.escapeHtml(I18n.t('search.searching')) + '</div>';
      }

      API.search(trimmed, function (err, items, src, meta) {
        if (seq !== appState.renderSeq || mySearchSeq !== searchSeq) return;
        appState.isSearchLoading = false;
        updateConnectionBadge();
        var list = Array.isArray(items) ? items : [];
        resGrid.innerHTML = '';
        searchSeen = {};

        var added = appendSearchCards(list, trimmed);
        if (!added) {
          resGrid.innerHTML = '<div class="empty-state" style="padding:48px 0;width:100%">' + Utils.escapeHtml(I18n.t('search.noResults')) + '</div>';
          return;
        }

        if (meta && meta.fuzzyUsed && trimmed) {
          fuzzyNote.textContent = I18n.t('search.fuzzyHint') + ' «' + trimmed + '»';
          fuzzyNote.classList.remove('hidden');
        }
        if (meta && meta.hasMore && trimmed) {
          loadWrap.classList.remove('hidden');
        }
      }, { tab: appState.searchTab });
    }

    var runSearch = Utils.debounce(executeSearch, 280);

    appState.resumeSearchFn = function () {
      if (seq !== appState.renderSeq) return;
      if (loadingMore) {
        loadingMore = false;
        appState.isSearchLoading = false;
        loadBtn.textContent = I18n.t('actions.loadMore');
        loadBtn.onclick();
      } else {
        executeSearch(inputEl.value);
      }
    };

    function setQuery(val) {
      appState.searchQuery = val;
      inputEl.value = val;
      syncClearBtn();
      runSearch(val);
    }

    container.querySelector('#search-box-wrap').onclick = function () {
      inputEl.focus();
    };

    clearBtn.onclick = function () {
      setQuery('');
      Nav.focus('#search-box-wrap');
    };

    inputEl.addEventListener('input', function () {
      appState.searchQuery = inputEl.value;
      syncClearBtn();
      runSearch(inputEl.value);
    });

    // Dismiss LG system keyboard cleanly when pressing Enter, Back, or Down on remote
    function dismissSearchInputFocus(nextTargetEl) {
      try { inputEl.blur(); } catch (e) {}
      if (nextTargetEl && typeof nextTargetEl.focus === 'function') {
        try { nextTargetEl.focus({ preventScroll: true }); } catch (e2) {
          try { nextTargetEl.focus(); } catch (e3) {}
        }
      }
    }

    inputEl.addEventListener('keydown', function (e) {
      var code = e.keyCode || e.which;
      if (code === 13) {
        e.preventDefault();
        e.stopPropagation();
        var trimmed = String(inputEl.value || '').trim();
        if (trimmed.length >= 2) {
          Storage.addSearchHistory(trimmed);
          drawRecentHistory();
        }
        var firstCard = resGrid.querySelector('.focusable');
        if (firstCard) {
          dismissSearchInputFocus(firstCard);
          Nav.focus(firstCard);
        } else {
          var boxWrap = container.querySelector('#search-box-wrap');
          dismissSearchInputFocus(boxWrap);
          Nav.focus(boxWrap);
        }
      } else if (code === 27 || code === 461) {
        e.preventDefault();
        e.stopPropagation();
        var wrapEl = container.querySelector('#search-box-wrap');
        dismissSearchInputFocus(wrapEl);
        Nav.focus(wrapEl);
      } else if (code === 40) {
        try { inputEl.blur(); } catch (e4) {}
      }
    });

    container.querySelector('#tab-all').onclick = function () { appState.searchTab = 'all'; appState.pendingFocusRestore = { id: 'tab-all' }; renderCurrentView(); };
    container.querySelector('#tab-movies').onclick = function () { appState.searchTab = '1'; appState.pendingFocusRestore = { id: 'tab-movies' }; renderCurrentView(); };
    container.querySelector('#tab-series').onclick = function () { appState.searchTab = '2'; appState.pendingFocusRestore = { id: 'tab-series' }; renderCurrentView(); };

    drawRecentHistory();
    runSearch(appState.searchQuery);
    applyPendingFocus('#search-box-wrap');
  }

  /* ---------------- CTV TWO-COLUMN DETAIL PAGE (0ms Instant + Parallel Bundle + Prefetch) ---------------- */
  function renderDetailView(container, seq, params) {
    var cachedSync = API.getCachedVideoInfoSync(params.id);
    var activeItem = cachedSync || params.previewItem || null;
    var loadedEpisodes = [];

    function paintDetailShell(item, preserveFocus) {
      if (!item) {
        container.innerHTML = '<div class="empty-state">' + Utils.escapeHtml(I18n.t('player.buffering')) + '</div>';
        return;
      }

      var isSeries = String(item.kind) === '2';
      var inWL = Storage.isInWatchlist(item.nb);
      var isFav = Storage.isFavorite(item.nb);
      var savedProg = Storage.getProgress(item.nb);
      var backArrow = I18n.isRTL() ? '→ ' : '← ';
      var playText = savedProg
        ? I18n.t('actions.resumeWatch')
        : (isSeries ? I18n.t('actions.playEpisode') : I18n.t('actions.playMovie'));

      var castHtml = '';
      if (item.directorsInfo && item.directorsInfo.length) {
        castHtml += '<div class="cast-row"><span class="cast-label">' + Utils.escapeHtml(I18n.t('meta.director')) + '</span><span>' + Utils.escapeHtml(item.directorsInfo.map(function (x) { return x.name; }).join(', ')) + '</span></div>';
      }
      if (item.actorsInfo && item.actorsInfo.length) {
        castHtml += '<div class="cast-row"><span class="cast-label">' + Utils.escapeHtml(I18n.t('meta.cast')) + '</span><span>' + Utils.escapeHtml(item.actorsInfo.slice(0, 5).map(function (x) { return x.name; }).join(', ')) + '</span></div>';
      }

      // If shell already exists and we are enriching metadata from allVideoInfo, patch in-place without flashing focus!
      var existingInfo = container.querySelector('#detail-info-col');
      if (preserveFocus && existingInfo) {
        var descEl = container.querySelector('#detail-desc-p');
        if (descEl) descEl.textContent = I18n.pickDesc(item);
        var bgEl = container.querySelector('#detail-backdrop-bg');
        if (bgEl) bgEl.style.backgroundImage = "url('" + Utils.escapeCssUrl(getBackdropUrl(item)) + "')";
        var metaEl = container.querySelector('#detail-meta-strip');
        if (metaEl) {
          metaEl.innerHTML =
            (item.stars ? '<span class="imdb-tag">IMDb</span><span class="featured-meta-val">' + Utils.escapeHtml(String(item.stars).slice(0, 3)) + '</span>' : '') +
            (item.year ? '<span class="meta-pill">' + Utils.escapeHtml(item.year) + '</span>' : '') +
            (item.duration ? '<span class="meta-pill">' + Utils.escapeHtml(Utils.formatDurationLabel(item.duration, I18n.getLang())) + '</span>' : '') +
            '<span class="meta-pill">' + Utils.escapeHtml(isSeries ? I18n.t('meta.series') : I18n.t('meta.movie')) + '</span>' +
            '<span>' + Utils.escapeHtml(getCategoryNames(item)) + '</span>';
        }
        var castSlot = container.querySelector('#detail-cast-slot');
        if (castSlot) castSlot.innerHTML = castHtml ? ('<div class="detail-cast-rows">' + castHtml + '</div>') : '';
        return;
      }

      var playSvg = '<svg class="btn-svg" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>';

      container.innerHTML =
        '<section class="detail-hero-stage">' +
          '<div id="detail-backdrop-bg" class="detail-backdrop-bg" style="background-image:url(\'' + Utils.escapeHtml(Utils.escapeCssUrl(getBackdropUrl(item))) + '\')"></div>' +
          '<div class="detail-backdrop-scrim"></div>' +
          '<div class="detail-backdrop-fade"></div>' +
          '<div class="detail-stage-inner">' +
            '<div class="detail-top-nav">' +
              '<button id="btn-d-back" class="nav-pill-btn focusable" tabindex="-1">' + backArrow + Utils.escapeHtml(I18n.t('actions.back')) + '</button>' +
              '<button id="btn-d-home" class="nav-pill-btn focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.home')) + '</button>' +
            '</div>' +
            '<div class="ctv-detail-grid">' +
              '<div class="detail-poster-col">' +
                '<img class="detail-poster-img" src="' + Utils.escapeHtml(getDetailPosterUrl(item)) + '" alt="" width="306" height="459" decoding="async" onerror="this.onerror=null;this.src=\'assets/posters/placeholder.svg\'" />' +
              '</div>' +
              '<div id="detail-info-col" class="detail-info-col">' +
                '<h1 class="detail-title">' + Utils.escapeHtml(I18n.pickTitle(item)) + '</h1>' +
                '<div id="detail-meta-strip" class="detail-meta-strip">' +
                  (item.stars ? '<span class="imdb-tag">IMDb</span><span class="featured-meta-val">' + Utils.escapeHtml(String(item.stars).slice(0, 3)) + '</span>' : '') +
                  (item.year ? '<span class="meta-pill">' + Utils.escapeHtml(item.year) + '</span>' : '') +
                  (item.duration ? '<span class="meta-pill">' + Utils.escapeHtml(Utils.formatDurationLabel(item.duration, I18n.getLang())) + '</span>' : '') +
                  '<span class="meta-pill">' + Utils.escapeHtml(isSeries ? I18n.t('meta.series') : I18n.t('meta.movie')) + '</span>' +
                  '<span>' + Utils.escapeHtml(getCategoryNames(item)) + '</span>' +
                '</div>' +
                '<p id="detail-desc-p" class="detail-desc">' + Utils.escapeHtml(I18n.pickDesc(item)) + '</p>' +
                '<div id="detail-cast-slot">' + (castHtml ? '<div class="detail-cast-rows">' + castHtml + '</div>' : '') + '</div>' +
                '<div class="detail-actions">' +
                  '<button id="btn-d-play" class="ctv-btn-red focusable" tabindex="-1">' + playSvg + '<span>' + Utils.escapeHtml(playText) + '</span></button>' +
                  '<button id="btn-d-wl" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(inWL ? I18n.t('actions.removeWatchlist') : I18n.t('actions.addWatchlist')) + '</button>' +
                  '<button id="btn-d-fav" class="ctv-btn-outline focusable" tabindex="-1">' + Utils.escapeHtml(isFav ? I18n.t('actions.removeFavorite') : I18n.t('actions.addFavorite')) + '</button>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</section>' +
        '<div id="detail-episodes-slot"></div>' +
        '<div id="detail-related-slot"></div>';

      container.querySelector('#btn-d-back').onclick = function () { handleBackAction(); };
      container.querySelector('#btn-d-home').onclick = function () { navigate('home', {}, false); };

      var playBtn = container.querySelector('#btn-d-play');
      playBtn.onclick = function () {
        var cur = activeItem || item;
        if (String(cur.kind) === '2' && loadedEpisodes.length > 0) {
          openPlayerForItem(loadedEpisodes[0], loadedEpisodes, 0);
        } else {
          openPlayerForItem(cur);
        }
      };
      // Prefetch streams on Play button focus for instant TTFF
      playBtn.addEventListener('tvfocus', function () {
        var cur = activeItem || item;
        if (String(cur.kind) === '2' && loadedEpisodes.length > 0) {
          API.prefetchPlayback(loadedEpisodes[0].nb, loadedEpisodes[0]);
        } else if (cur && cur.nb) {
          API.prefetchPlayback(cur.nb, cur);
        }
      });

      var wlBtn = container.querySelector('#btn-d-wl');
      wlBtn.onclick = function () {
        var added = Storage.toggleWatchlist(activeItem || item);
        wlBtn.textContent = added ? I18n.t('actions.removeWatchlist') : I18n.t('actions.addWatchlist');
        showToast(I18n.t(added ? 'toasts.addedWatchlist' : 'toasts.removedWatchlist'));
      };

      var favBtn = container.querySelector('#btn-d-fav');
      favBtn.onclick = function () {
        var added = Storage.toggleFavorite(activeItem || item);
        favBtn.textContent = added ? I18n.t('actions.removeFavorite') : I18n.t('actions.addFavorite');
        showToast(I18n.t(added ? 'toasts.addedFavorite' : 'toasts.removedFavorite'));
      };

      if (appState.pendingFocusRestore) {
        applyPendingFocus('#view-container');
      } else {
        Nav.focus(playBtn);
      }
    }

    // 1. Instant 0ms initial paint from cache or preview item
    paintDetailShell(activeItem, false);

    // 2. Parallel Detail Bundle: allVideoInfo + videoSeason + relatedVideos + playback prefetch!
    appState.isViewLoading = true;
    API.getDetailBundle(params.id, activeItem, function (bundle) {
      if (seq !== appState.renderSeq) return;
      appState.isViewLoading = false;
      var fullInfo = bundle.info || activeItem;
      if (!fullInfo) {
        container.innerHTML = '<div class="empty-state">' + Utils.escapeHtml(I18n.t('empty.generic')) + '</div>';
        return;
      }

      var hadShell = Boolean(activeItem);
      activeItem = fullInfo;
      paintDetailShell(fullInfo, hadShell);

      if (Array.isArray(bundle.episodes) && bundle.episodes.length) {
        loadedEpisodes = bundle.episodes;
        var epSlot = container.querySelector('#detail-episodes-slot');
        if (epSlot) renderCtvSeasons(epSlot, bundle.episodes);
      }

      if (Array.isArray(bundle.related) && bundle.related.length) {
        var relSlot = container.querySelector('#detail-related-slot');
        if (relSlot) {
          relSlot.innerHTML = '';
          relSlot.appendChild(createRowSection(I18n.t('sections.recommended'), bundle.related, {
            showProgress: true,
            rowKey: 'rel'
          }));
        }
      }
    });
  }

  function renderCtvSeasons(slot, allEpisodes) {
    var map = {};
    var keys = [];
    for (var i = 0; i < allEpisodes.length; i++) {
      var k = String(allEpisodes[i].season || '1');
      if (!map[k]) { map[k] = []; keys.push(k); }
      map[k].push(allEpisodes[i]);
    }
    keys.sort(function (a, b) { return Number(a) - Number(b); });
    var activeSeason = keys[0] || '1';

    function draw() {
      releaseContainerImages(slot);
      slot.innerHTML = '';
      var sec = document.createElement('section');
      sec.className = 'contentgroup';

      var bar = document.createElement('div');
      bar.className = 'seasons-bar';
      var lbl = document.createElement('span');
      lbl.className = 'seasons-label';
      lbl.textContent = I18n.t('meta.season');
      bar.appendChild(lbl);

      var tabsWrap = document.createElement('div');
      tabsWrap.className = 'season-tabs';
      for (var s = 0; s < keys.length; s++) {
        (function (sk) {
          var b = document.createElement('button');
          b.className = 'season-btn focusable' + (sk === activeSeason ? ' active' : '');
          b.textContent = sk;
          b.setAttribute('tabindex', '-1');
          b.onclick = function () {
            activeSeason = sk;
            draw();
            Nav.focus(slot.querySelector('.season-btn.active'));
          };
          tabsWrap.appendChild(b);
        })(keys[s]);
      }
      bar.appendChild(tabsWrap);
      sec.appendChild(bar);

      var track = document.createElement('div');
      track.className = 'shelf-track';
      var frag = document.createDocumentFragment();
      var eps = map[activeSeason] || [];
      for (var e = 0; e < eps.length; e++) {
        (function (ep, gIdx, isEager) {
          var card = createCtvCard(ep, {
            showProgress: true,
            prefetchOnFocus: true,
            eager: isEager,
            rowKey: 'ep' + activeSeason,
            onActivate: function () { openPlayerForItem(ep, allEpisodes, gIdx); }
          });
          frag.appendChild(card);
        })(eps[e], allEpisodes.indexOf(eps[e]), e < 7);
      }
      track.appendChild(frag);
      sec.appendChild(track);
      slot.appendChild(sec);
    }

    draw();
  }

  /* ---------------- SETTINGS VIEW ---------------- */
  function renderSettingsView(container, focusSelector) {
    var s = Storage.getSettings();
    var connState = (API && typeof API.getConnectionState === 'function')
      ? API.getConnectionState()
      : (API.getActiveSource() === 'live' ? 'live' : 'demo');
    var statusText = I18n.t('settings.statusDemo');
    if (connState === 'live') statusText = I18n.t('settings.statusLive');
    else if (connState === 'cached') statusText = I18n.t('settings.statusCached');
    else if (connState === 'offline') statusText = I18n.t('settings.statusOffline');

    var modeMap = { auto: I18n.t('settings.modeAuto'), live: I18n.t('settings.modeLive'), demo: I18n.t('settings.modeDemo') };
    var subLangMap = { ar: 'العربية (Arabic)', en: 'English', off: I18n.t('player.off') };
    var devText = appState.deviceInfo ? (appState.deviceInfo.modelName + ' • webOS ' + appState.deviceInfo.sdkVersion) : 'LG webOS 5';

    container.innerHTML =
      '<div class="page-top-bar"><h1 class="page-heading">' + Utils.escapeHtml(I18n.t('settings.title')) + '</h1></div>' +
      '<div class="settings-wrap">' +
        '<div class="settings-banner">' +
          '<div>' +
            '<div class="setting-name">' + Utils.escapeHtml(statusText) + '</div>' +
            '<div class="setting-sub">' + Utils.escapeHtml(s.apiBase) + ' • ' + Utils.escapeHtml(devText) + '</div>' +
          '</div>' +
          '<button id="btn-test-api" class="ctv-btn-red focusable" tabindex="-1">' + Utils.escapeHtml(I18n.t('actions.testConnection')) + '</button>' +
        '</div>' +
        '<div id="settings-list"></div>' +
      '</div>';

    container.querySelector('#btn-test-api').onclick = function () {
      API.testLiveConnection(function (ok) {
        updateConnectionBadge();
        showToast(I18n.t(ok ? 'toasts.liveConnected' : 'toasts.liveFailed'));
        renderSettingsView(container, '#btn-test-api');
      });
    };

    var rows = [
      {
        title: I18n.t('settings.language'), desc: I18n.t('settings.languageDesc'),
        val: s.lang === 'ar' ? 'العربية (RTL)' : 'English (LTR)',
        fn: function (idx) {
          var next = s.lang === 'ar' ? 'en' : 'ar';
          Storage.saveSetting('lang', next);
          I18n.setLang(next);
          updateChrome();
          renderSidebar();
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.connectionMode'), desc: I18n.t('settings.connectionDesc'),
        val: modeMap[s.mode] || modeMap.live,
        fn: function (idx) {
          var o = ['live', 'auto', 'demo'];
          Storage.saveSetting('mode', o[(o.indexOf(s.mode) + 1) % o.length]);
          API.resetConnection(); updateConnectionBadge();
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.apiServer'), desc: I18n.t('settings.apiServerDesc'),
        val: s.apiBase.indexOf('.com') !== -1 ? 'cinemana.shabakaty.com' : 'cinemana.shabakaty.cc',
        fn: function (idx) {
          var nb = s.apiBase.indexOf('.com') !== -1 ? 'https://cinemana.shabakaty.cc/api/android/' : 'https://cinemana.shabakaty.com/api/android/';
          Storage.saveSetting('apiBase', nb); API.resetConnection(); updateConnectionBadge();
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.quality'), desc: I18n.t('settings.qualityDesc'),
        val: s.preferredQuality,
        fn: function (idx) {
          var q = ['2160p', '1080p', '720p', '480p', '360p'];
          Storage.saveSetting('preferredQuality', q[(q.indexOf(s.preferredQuality) + 1) % q.length]);
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.subtitleLang'), desc: I18n.t('settings.subtitleLang'),
        val: subLangMap[s.subtitleLang] || subLangMap.ar,
        fn: function (idx) {
          var l = ['ar', 'en', 'off'];
          Storage.saveSetting('subtitleLang', l[(l.indexOf(s.subtitleLang) + 1) % l.length]);
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.subtitleSize'), desc: I18n.t('settings.subtitleSize'),
        val: (function () {
          var cur = parseInt(s.subtitleSize, 10);
          if (isNaN(cur) || cur < 1 || cur > 5) cur = 3;
          return cur + ' / 5';
        })(),
        fn: function (idx) {
          var cur = parseInt(s.subtitleSize, 10);
          if (isNaN(cur) || cur < 1 || cur > 5) cur = 3;
          Storage.saveSetting('subtitleSize', (cur % 5) + 1);
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.subtitleStyle'), desc: I18n.t('settings.subtitleStyle'),
        val: (s.subtitleStyle === 'outline') ? I18n.t('player.styleOutline') : I18n.t('player.styleBox'),
        fn: function (idx) {
          Storage.saveSetting('subtitleStyle', s.subtitleStyle === 'outline' ? 'box' : 'outline');
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.subtitleColor'), desc: I18n.t('settings.subtitleColor'),
        val: (function () {
          var cmap = { '#FFFFFF': I18n.t('player.colorWhite'), '#FFD83D': I18n.t('player.colorYellow'), '#4DE8FF': I18n.t('player.colorCyan'), '#6BFF7B': I18n.t('player.colorGreen'), '#FFF1C9': I18n.t('player.colorCream') };
          return cmap[(s.subtitleColor || '#FFFFFF').toUpperCase()] || I18n.t('player.colorWhite');
        })(),
        fn: function (idx) {
          var colors = ['#FFFFFF', '#FFD83D', '#4DE8FF', '#6BFF7B', '#FFF1C9'];
          var cur = (s.subtitleColor || '#FFFFFF').toUpperCase();
          var ci = colors.indexOf(cur);
          Storage.saveSetting('subtitleColor', colors[(ci + 1) % colors.length]);
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.parentalLevel'), desc: I18n.t('settings.parentalDesc'),
        val: 'Level ' + s.parentalLevel,
        fn: function (idx) {
          var lv = ['0', '1', '2', '3', '4', '5'];
          Storage.saveSetting('parentalLevel', lv[(lv.indexOf(String(s.parentalLevel)) + 1) % lv.length]);
          API.resetConnection(); updateConnectionBadge();
          renderSettingsView(container, '[data-setting-idx="' + idx + '"]');
        }
      },
      {
        title: I18n.t('settings.clearCache'), desc: I18n.t('settings.clearCacheDesc'),
        val: I18n.t('actions.clearCache'),
        fn: function () {
          API.clearCache();
          updateConnectionBadge();
          showToast(I18n.t('toasts.cacheCleared'));
        }
      },
      {
        title: I18n.t('settings.clearData'), desc: I18n.t('settings.clearDataDesc'),
        val: I18n.t('actions.clearAll'),
        fn: function () { Storage.clearWatchData(); showToast(I18n.t('toasts.dataCleared')); }
      }
    ];

    var list = container.querySelector('#settings-list');
    for (var i = 0; i < rows.length; i++) {
      (function (r, idx) {
        var el = document.createElement('div');
        el.className = 'setting-item focusable';
        el.setAttribute('data-setting-idx', String(idx));
        el.setAttribute('tabindex', '-1');
        el.innerHTML = '<div><div class="setting-name">' + Utils.escapeHtml(r.title) + '</div><div class="setting-sub">' + Utils.escapeHtml(r.desc) + '</div></div><span class="setting-val">' + Utils.escapeHtml(r.val) + '</span>';
        el.onclick = function () { r.fn(idx); };
        list.appendChild(el);
      })(rows[i], i);
    }
    var targetEl = focusSelector ? container.querySelector(focusSelector) : null;
    if (targetEl) Nav.focus(targetEl, true);
    else Nav.focusFirstIn('#settings-list');
  }

  /* ---------------- Back Key Handling (With Exact Focus & Scroll Restoration) ---------------- */
  function handleBackAction() {
    if (Player.isOpen()) return;
    if (appState.drawerOpen) {
      closeSideDrawer();
      Nav.focusFirstIn('#view-container');
      return;
    }
    if (appState.historyStack.length > 0) {
      API.cancelGroup('detail');
      var prev = appState.historyStack.pop();
      appState.route = prev.route;
      appState.routeParams = prev.params || {};
      appState.pendingFocusRestore = prev.focusState || null;
      if (prev.route !== 'detail') setActiveSidebarItem(prev.route);
      renderCurrentView();
      return;
    }
    if (appState.route !== 'home') {
      navigate('home', {}, false);
      return;
    }
    if (appState.backExitArmed) {
      appState.backExitArmed = false;
      if (global.WebOSTVBridge) global.WebOSTVBridge.platformBack();
      return;
    }
    appState.backExitArmed = true;
    showToast(I18n.t('hints.exitConfirm'));
    if (appState.backExitTimer) clearTimeout(appState.backExitTimer);
    appState.backExitTimer = setTimeout(function () { appState.backExitArmed = false; }, 2500);
  }

  /* ---------------- Bootstrap ---------------- */
  var appInitialized = false;

  function initApp() {
    if (appInitialized) return;
    appInitialized = true;

    var settings = Storage.getSettings();
    I18n.setLang(settings.lang || 'ar');
    scaleStageToViewport();
    global.addEventListener('resize', scaleStageToViewport);

    if (global.WebOSTVBridge) {
      global.WebOSTVBridge.getDeviceInfo(function (info) { appState.deviceInfo = info; });

      // webOS 5.6.2 lifecycle: cleanly pause video & free idle work when hidden, resume fast on relaunch
      global.WebOSTVBridge.onVisibilityChange(function (isHidden) {
        if (isHidden) {
          clearHeroTimer();
          API.cancelBrowsing();
          if (Player && typeof Player.pauseForBackground === 'function') {
            Player.pauseForBackground();
          }
        } else {
          scaleStageToViewport();
          if (Nav && typeof Nav.refreshScale === 'function') Nav.refreshScale();
          if (Player && Player.isOpen()) {
            if (typeof Player.resumeFromBackground === 'function') {
              Player.resumeFromBackground();
            }
          } else if (appState.route === 'search' && appState.isSearchLoading && typeof appState.resumeSearchFn === 'function') {
            appState.resumeSearchFn();
          } else if (appState.isViewLoading) {
            renderCurrentView();
          } else if (appState.route === 'home') {
            startHeroAutoRotate();
          }
          // Probe Live recovery once when returning from background if Auto mode had dropped to Demo
          if (API && typeof API.probeRecovery === 'function') {
            API.probeRecovery(function (recovered) {
              if (recovered) {
                updateConnectionBadge();
                if (!Player.isOpen() && (appState.route === 'home' || appState.route === 'movies' || appState.route === 'series' || appState.route === 'anime' || appState.route === 'popular')) {
                  renderCurrentView();
                }
              }
            });
          }
        }
      });

      // webOS 5.6.2 Magic Remote cursor hook: keep D-pad focus clean when pointer hides
      global.WebOSTVBridge.onCursorVisibilityChange(function (visible) {
        if (!visible && !Player.isOpen()) {
          var cur = Nav.getCurrentFocus();
          if (!cur || !document.body.contains(cur)) {
            Nav.focusFirstIn('#view-container');
          }
        }
      });
    }

    global.CinemanaOnDemoFallback = function () {
      updateConnectionBadge();
      showToast(I18n.t('toasts.demoFallback'));
    };

    global.CinemanaOnLiveRecovered = function () {
      updateConnectionBadge();
      showToast(I18n.t('toasts.liveConnected'));
    };

    Nav.init({
      onBack: handleBackAction,
      onMediaKey: function (code) { Player.handleMediaKey(code); }
    });

    Player.init();
    updateChrome();
    renderSidebar();
    navigate('home', {}, false);
  }

  global.CinemanaApp = { showToast: showToast, hideToast: hideToast, navigate: navigate, refreshEverything: refreshEverything };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initApp);
  else initApp();
})(window);
