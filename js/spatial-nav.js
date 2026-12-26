/*
 * Spatial D-Pad & LG Magic Remote Navigation Engine for LG webOS 5 (v3.0.4 High-Performance)
 *
 * Optimizations for locked 60fps on LG webOS 5 (Chromium 68):
 *  - O(1) fast-path sibling navigation inside horizontal shelves, tabs, player rows, and sidebar
 *    (zero querySelectorAll / zero getBoundingClientRect loops on Left/Right shelf scrolling!)
 *  - Single-pass getBoundingClientRect() spatial fallback (eliminates 2x layout reads per node)
 *  - Batched DOM reads before writes in scrollIntoSafeView() (zero read-after-write reflows)
 *  - Cached stageScale updated only on window resize
 *
 * Strictly Chromium 68 / ES5 compatible.
 */
(function (global) {
  'use strict';

  var KEYS = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    ESC: 27,
    BACKSPACE: 8,
    WEBOS_BACK: 461,
    MEDIA_PLAY: 415,
    MEDIA_PAUSE: 19,
    MEDIA_PLAY_PAUSE: 402,
    MEDIA_PLAY_PAUSE_ALT: 179,
    MEDIA_STOP: 413,
    MEDIA_RW: 412,
    MEDIA_FF: 417
  };

  var currentFocus = null;
  var lastMainFocus = null;
  var scopeSelector = null; // null = normal app (sidebar + main), or CSS selector for modal/player
  var keyInterceptor = null;
  var onBackHandler = null;
  var onMediaKeyHandler = null;
  var isPointerMode = false;

  // Cached stage scale (updated only on init / resize to avoid repeated layout reads)
  var cachedStageScale = 1;

  function refreshStageScale() {
    var stage = document.getElementById('tv-stage');
    if (!stage) { cachedStageScale = 1; return 1; }
    var vw = global.innerWidth || 1920;
    var vh = global.innerHeight || 1080;
    if (vw === 1920 && vh === 1080) {
      cachedStageScale = 1;
      return 1;
    }
    var rect = stage.getBoundingClientRect();
    cachedStageScale = rect.width ? (rect.width / 1920) : Math.min(vw / 1920, vh / 1080);
    return cachedStageScale;
  }

  function hasHiddenAncestor(el) {
    var cur = el;
    while (cur && cur !== document.body) {
      if (cur.classList && cur.classList.contains('hidden')) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  function isQuickCandidate(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled || (el.classList && el.classList.contains('hidden'))) return false;
    if (!el.offsetParent) {
      var style = global.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
    }
    return !hasHiddenAncestor(el);
  }

  function isVisible(el) {
    if (!isQuickCandidate(el)) return false;
    var rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getFocusableElements(rootEl) {
    var root = rootEl || (scopeSelector ? document.querySelector(scopeSelector) : document.getElementById('tv-stage'));
    if (!root) return [];
    var nodes = root.querySelectorAll('.focusable');
    var list = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (isVisible(n)) {
        list.push(n);
      }
    }
    return list;
  }

  function setSidebarExpanded(expanded) {
    var sidebar = document.getElementById('tv-sidebar');
    if (!sidebar) return;
    if (expanded) {
      sidebar.classList.add('expanded');
    } else {
      sidebar.classList.remove('expanded');
    }
  }

  function isInSidebar(el) {
    if (!el) return false;
    var sidebar = document.getElementById('tv-sidebar');
    return Boolean(sidebar && sidebar.contains(el));
  }

  function findScrollParent(el) {
    var cur = el ? el.parentNode : null;
    while (cur && cur !== document.body) {
      if (cur.classList && (
        cur.classList.contains('shelf-track') ||
        cur.classList.contains('filter-bar') ||
        cur.classList.contains('season-tabs')
      )) {
        return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  /*
   * Batched Read -> Write Scroll Centering (zero chained layout thrashing on Chromium 68)
   */
  function scrollIntoSafeView(el) {
    if (!el) return;
    var scale = cachedStageScale || 1;
    var track = findScrollParent(el);
    var main = document.getElementById('tv-main');
    var inMain = Boolean(main && main.contains(el));
    var drawerList = document.getElementById('drawer-list');
    var inDrawer = Boolean(drawerList && drawerList.contains(el));

    // ---- BATCH READS ----
    var elRect = el.getBoundingClientRect();
    var trackDelta = 0;
    if (track) {
      var trackRect = track.getBoundingClientRect();
      trackDelta = ((elRect.left + elRect.width / 2) - (trackRect.left + trackRect.width / 2)) / scale;
    }

    var nextMainTop = null;
    if (inMain) {
      var inHeroTop = Boolean(global.CinemanaUtils.closestByClass(el, 'ctv-featured-banner') || global.CinemanaUtils.closestByClass(el, 'detail-hero-stage'));
      if (inHeroTop) {
        nextMainTop = 0;
      } else {
        var mainRect = main.getBoundingClientRect();
        var relTop = (elRect.top - mainRect.top) / scale;
        var relBottom = (elRect.bottom - mainRect.top) / scale;
        var viewH = main.clientHeight;
        if (relTop < 140) {
          nextMainTop = Math.max(0, main.scrollTop + relTop - 160);
        } else if (relBottom > viewH - 130) {
          nextMainTop = main.scrollTop + (relBottom - viewH) + 170;
        }
      }
    }

    var drawerDelta = 0;
    if (inDrawer) {
      var dRect = drawerList.getBoundingClientRect();
      var rTop = (elRect.top - dRect.top) / scale;
      var rBot = (elRect.bottom - dRect.top) / scale;
      var dH = drawerList.clientHeight;
      if (rTop < 20) drawerDelta = rTop - 24;
      else if (rBot > dH - 20) drawerDelta = rBot - dH + 24;
    }

    // ---- BATCH WRITES ----
    if (track && Math.abs(trackDelta) > 2) {
      track.scrollLeft += trackDelta;
    }
    if (nextMainTop !== null && Math.abs(nextMainTop - main.scrollTop) > 1) {
      main.scrollTop = nextMainTop;
    }
    if (inDrawer && Math.abs(drawerDelta) > 1) {
      drawerList.scrollTop += drawerDelta;
    }
  }

  function focusElement(el, skipScroll) {
    if (!el || !isQuickCandidate(el)) return false;

    var activeEl = document.activeElement;
    if (activeEl && activeEl.tagName === 'INPUT' && !el.contains(activeEl)) {
      try { activeEl.blur(); } catch (e) {}
      try { el.focus({ preventScroll: true }); } catch (e2) {
        try { el.focus(); } catch (e3) {}
      }
    }

    if (currentFocus && currentFocus !== el) {
      currentFocus.classList.remove('is-focused');
    }

    currentFocus = el;
    currentFocus.classList.add('is-focused');

    if (!scopeSelector) {
      if (isInSidebar(el)) {
        setSidebarExpanded(true);
      } else {
        setSidebarExpanded(false);
        lastMainFocus = el;
      }
    }

    if (!skipScroll) {
      scrollIntoSafeView(el);
    }

    // Notify element listeners (e.g., debounced playback prefetch)
    try {
      var ev = document.createEvent('CustomEvent');
      ev.initCustomEvent('tvfocus', true, false, { element: el });
      el.dispatchEvent(ev);
    } catch (e) {}

    return true;
  }

  /*
   * O(1) Fast-Path Sibling Navigation inside single-axis lists (shelves, tabs, bars, sidebar)
   */
  function isContainerRTL(parent) {
    if (!parent) return document.documentElement.getAttribute('dir') === 'rtl';
    if (parent.classList && parent.classList.contains('is-ltr')) return false;
    var dir = parent.getAttribute && parent.getAttribute('dir');
    if (dir === 'ltr') return false;
    if (dir === 'rtl') return true;
    return document.documentElement.getAttribute('dir') === 'rtl';
  }

  function isHorizontalTrack(el) {
    if (!el || !el.classList) return false;
    var cl = el.classList;
    return cl.contains('shelf-track') ||
           cl.contains('filter-bar') ||
           cl.contains('season-tabs') ||
           cl.contains('featured-actions') ||
           cl.contains('featured-dots') ||
           cl.contains('sub-seg-bar') ||
           cl.contains('sub-color-row') ||
           cl.contains('osd-transport') ||
           cl.contains('osd-tools') ||
           cl.contains('upnext-actions') ||
           cl.contains('detail-actions') ||
           cl.contains('detail-top-nav') ||
           cl.contains('top-btn-bar') ||
           cl.contains('offline-error-actions') ||
           cl.contains('ctv-search-bar-row') ||
           cl.contains('hero-nav-arrows');
  }

  function findFastSibling(fromEl, direction) {
    var parent = fromEl ? fromEl.parentNode : null;
    if (!parent) return null;

    var stepForward = false;
    if ((direction === 'left' || direction === 'right') && isHorizontalTrack(parent)) {
      var rtl = isContainerRTL(parent);
      stepForward = rtl ? (direction === 'left') : (direction === 'right');
    } else if ((direction === 'up' || direction === 'down') && parent.classList && parent.classList.contains('sidebar-nav')) {
      stepForward = (direction === 'down');
    } else {
      return null;
    }

    var cur = stepForward ? fromEl.nextElementSibling : fromEl.previousElementSibling;
    while (cur) {
      if (cur.classList && cur.classList.contains('focusable') && isQuickCandidate(cur)) {
        return cur;
      }
      cur = stepForward ? cur.nextElementSibling : cur.previousElementSibling;
    }
    return null;
  }

  /*
   * Single-Pass Spatial Candidate Search (reads getBoundingClientRect ONCE per node)
   */
  function findBestCandidate(fromEl, direction, rootEl) {
    var root = rootEl || (scopeSelector ? document.querySelector(scopeSelector) : document.getElementById('tv-stage'));
    if (!root) return null;

    var fromRect = fromEl.getBoundingClientRect();
    var fx = fromRect.left + fromRect.width / 2;
    var fy = fromRect.top + fromRect.height / 2;
    var isHoriz = (direction === 'left' || direction === 'right');
    var maxHorizSecondary = Math.min(Math.max(fromRect.height * 0.55, 100), 165);

    var nodes = root.querySelectorAll('.focusable');
    var best = null;
    var bestScore = Infinity;

    for (var i = 0; i < nodes.length; i++) {
      var cand = nodes[i];
      if (cand === fromEl) continue;
      if (cand.disabled || cand.classList.contains('hidden')) continue;
      if (!cand.offsetParent) {
        var st = global.getComputedStyle(cand);
        if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') continue;
      }
      if (hasHiddenAncestor(cand)) continue;

      var rect = cand.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;

      var cx = rect.left + rect.width / 2;
      var cy = rect.top + rect.height / 2;
      var dx = cx - fx;
      var dy = cy - fy;

      var primary = 0;
      var secondary = 0;

      if (direction === 'left') {
        if (dx >= -4) continue;
        primary = -dx;
        secondary = Math.abs(dy);
        if (secondary > maxHorizSecondary) continue;
      } else if (direction === 'right') {
        if (dx <= 4) continue;
        primary = dx;
        secondary = Math.abs(dy);
        if (secondary > maxHorizSecondary) continue;
      } else if (direction === 'up') {
        if (dy >= -4) continue;
        primary = -dy;
        secondary = Math.abs(dx);
      } else if (direction === 'down') {
        if (dy <= 4) continue;
        primary = dy;
        secondary = Math.abs(dx);
      }

      var penalty = isHoriz ? 3.2 : 2.6;
      var score = primary + secondary * penalty;

      if (isHoriz && fromEl.parentNode === cand.parentNode) {
        score *= 0.6;
      }

      if (score < bestScore) {
        bestScore = score;
        best = cand;
      }
    }

    return best;
  }

  function move(direction) {
    if (!currentFocus || !document.body.contains(currentFocus) || !isVisible(currentFocus)) {
      var initial = getFocusableElements();
      if (initial.length) focusElement(initial[0]);
      return;
    }

    // Fast O(1) sibling step for horizontal tracks & sidebar list (zero layout scan!)
    var fastNext = findFastSibling(currentFocus, direction);
    if (fastNext) {
      focusElement(fastNext);
      return;
    }

    var isRTL = document.documentElement.getAttribute('dir') === 'rtl';

    // Handle smooth sidebar <-> main transitions when not in a modal scope
    if (!scopeSelector) {
      var sidebar = document.getElementById('tv-sidebar');
      var main = document.getElementById('tv-main');
      var inSide = isInSidebar(currentFocus);
      var enterSidebarDir = isRTL ? 'right' : 'left';
      var leaveSidebarDir = isRTL ? 'left' : 'right';

      if (inSide) {
        if (direction === leaveSidebarDir) {
          if (lastMainFocus && document.body.contains(lastMainFocus) && isVisible(lastMainFocus)) {
            focusElement(lastMainFocus);
          } else {
            var mainItems = getFocusableElements(main);
            if (mainItems.length) focusElement(mainItems[0]);
          }
          return;
        }
        if (direction === 'up' || direction === 'down') {
          var nextSide = findBestCandidate(currentFocus, direction, sidebar);
          if (nextSide) focusElement(nextSide);
          return;
        }
        return;
      } else {
        // If at the leading edge of a horizontal shelf and pressing toward the sidebar, jump straight to sidebar
        var inShelf = Boolean(currentFocus.parentNode && currentFocus.parentNode.classList && currentFocus.parentNode.classList.contains('shelf-track'));
        if (inShelf && direction === enterSidebarDir) {
          var shelfSideTarget = sidebar.querySelector('.nav-link.active.focusable') || sidebar.querySelector('.nav-link.focusable');
          if (shelfSideTarget) {
            focusElement(shelfSideTarget);
            return;
          }
        }

        // Inside main content: try navigating within main first
        var nextMain = findBestCandidate(currentFocus, direction, main);
        if (nextMain) {
          focusElement(nextMain);
          return;
        }
        // If at the edge toward the sidebar, jump into active sidebar item
        if (direction === enterSidebarDir) {
          var activeNav = sidebar.querySelector('.nav-link.active.focusable') || sidebar.querySelector('.nav-link.focusable');
          if (activeNav) {
            focusElement(activeNav);
          }
          return;
        }
        return;
      }
    }

    // Scoped navigation (e.g., player OSD or drawer)
    var nextScoped = findBestCandidate(currentFocus, direction, null);
    if (nextScoped) {
      focusElement(nextScoped);
    }
  }

  function activateCurrent() {
    if (currentFocus && isVisible(currentFocus)) {
      currentFocus.click();
    }
  }

  function handleKeyDown(e) {
    var code = e.keyCode || e.which;
    isPointerMode = false;

    // Allow text typing when actual <input> is focused (except nav/escape)
    var activeTag = document.activeElement ? document.activeElement.tagName : '';
    if (activeTag === 'INPUT' && code !== KEYS.ESC && code !== KEYS.WEBOS_BACK && code !== KEYS.DOWN && code !== KEYS.UP) {
      return;
    }

    if (typeof keyInterceptor === 'function') {
      var handled = keyInterceptor(code, e);
      if (handled === true) {
        e.preventDefault();
        return;
      }
    }

    switch (code) {
      case KEYS.LEFT:
        e.preventDefault();
        move('left');
        break;
      case KEYS.RIGHT:
        e.preventDefault();
        move('right');
        break;
      case KEYS.UP:
        e.preventDefault();
        move('up');
        break;
      case KEYS.DOWN:
        e.preventDefault();
        move('down');
        break;
      case KEYS.ENTER:
        e.preventDefault();
        activateCurrent();
        break;
      case KEYS.WEBOS_BACK:
      case KEYS.ESC:
      case KEYS.BACKSPACE:
        e.preventDefault();
        if (typeof onBackHandler === 'function') {
          onBackHandler();
        }
        break;
      case KEYS.MEDIA_PLAY:
      case KEYS.MEDIA_PAUSE:
      case KEYS.MEDIA_PLAY_PAUSE:
      case KEYS.MEDIA_PLAY_PAUSE_ALT:
      case KEYS.MEDIA_STOP:
      case KEYS.MEDIA_RW:
      case KEYS.MEDIA_FF:
        e.preventDefault();
        if (typeof onMediaKeyHandler === 'function') {
          onMediaKeyHandler(code);
        }
        break;
      default:
        break;
    }
  }

  var lastPointerX = -1;
  var lastPointerY = -1;
  var suppressMouseOverUntil = 0;

  function handleMouseOver(e) {
    if (Date.now() < suppressMouseOverUntil) return;
    var px = typeof e.clientX === 'number' ? e.clientX : -1;
    var py = typeof e.clientY === 'number' ? e.clientY : -1;
    if (lastPointerX !== -1 && Math.abs(px - lastPointerX) < 3 && Math.abs(py - lastPointerY) < 3) {
      return;
    }
    lastPointerX = px;
    lastPointerY = py;

    var target = global.CinemanaUtils.closestByClass(e.target, 'focusable');
    if (!target || target === currentFocus || !isQuickCandidate(target)) return;
    if (scopeSelector) {
      var scopeEl = document.querySelector(scopeSelector);
      if (!scopeEl || !scopeEl.contains(target)) return;
    }
    isPointerMode = true;
    focusElement(target, true);
  }

  var navInitialized = false;

  var SpatialNav = {
    KEYS: KEYS,

    init: function (opts) {
      onBackHandler = opts && opts.onBack ? opts.onBack : null;
      onMediaKeyHandler = opts && opts.onMediaKey ? opts.onMediaKey : null;
      refreshStageScale();
      if (navInitialized) return;
      navInitialized = true;
      global.addEventListener('resize', refreshStageScale, false);
      document.addEventListener('keydown', handleKeyDown, false);
      document.addEventListener('mouseover', handleMouseOver, false);

      // Keep sidebar collapsed when mouse leaves sidebar in pointer mode
      var sidebar = document.getElementById('tv-sidebar');
      if (sidebar) {
        sidebar.addEventListener('mouseleave', function () {
          if (isPointerMode && !scopeSelector) {
            setSidebarExpanded(false);
          }
        });
      }
    },

    refreshScale: refreshStageScale,

    setScope: function (selector) {
      scopeSelector = selector || null;
    },

    setKeyInterceptor: function (fn) {
      keyInterceptor = fn || null;
    },

    focus: function (elOrSelector, skipScroll) {
      var el = typeof elOrSelector === 'string' ? document.querySelector(elOrSelector) : elOrSelector;
      return focusElement(el, skipScroll);
    },

    focusFirstIn: function (selector) {
      var root = typeof selector === 'string' ? document.querySelector(selector) : selector;
      var items = getFocusableElements(root);
      if (items.length) {
        return focusElement(items[0], true);
      }
      return false;
    },

    getCurrentFocus: function () {
      return currentFocus;
    },

    clearLastMainFocus: function () {
      lastMainFocus = null;
    },

    captureFocusState: function () {
      var main = document.getElementById('tv-main');
      var el = currentFocus && !isInSidebar(currentFocus) ? currentFocus : lastMainFocus;
      var track = el ? findScrollParent(el) : null;
      return {
        focusKey: el && el.getAttribute ? (el.getAttribute('data-focus-key') || '') : '',
        id: el && el.id ? el.id : '',
        scrollTop: main ? main.scrollTop : 0,
        trackScrollLeft: track ? track.scrollLeft : 0
      };
    },

    restoreFocusState: function (snapshot, fallbackContainer) {
      suppressMouseOverUntil = Date.now() + 300;
      var main = document.getElementById('tv-main');
      if (snapshot && main && typeof snapshot.scrollTop === 'number') {
        main.scrollTop = snapshot.scrollTop;
      }
      var target = null;
      if (snapshot) {
        if (snapshot.focusKey) {
          var safeKey = String(snapshot.focusKey).replace(/"/g, '\\"');
          target = document.querySelector('[data-focus-key="' + safeKey + '"]');
        }
        if (!target && snapshot.id) {
          target = document.getElementById(snapshot.id);
        }
      }
      if (target && isVisible(target)) {
        var track = findScrollParent(target);
        if (track && snapshot && typeof snapshot.trackScrollLeft === 'number') {
          track.scrollLeft = snapshot.trackScrollLeft;
        }
        return focusElement(target, true);
      }
      return this.focusFirstIn(fallbackContainer || '#view-container');
    }
  };

  global.SpatialNav = SpatialNav;
})(window);
