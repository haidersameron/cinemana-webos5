/*
 * LG webOS TV JS Bridge (webOS 5.0 / Chromium 68 compatible)
 * Gracefully wraps window.webOS / PalmSystem on real LG Smart TVs
 * and provides safe fallbacks when previewed in a desktop browser.
 */
(function (global) {
  'use strict';

  var isWebOS = Boolean(
    typeof global.PalmSystem !== 'undefined' ||
    (global.navigator && /Web0S|webOS|NetCast/i.test(global.navigator.userAgent))
  );

  var webOSTVBridge = {
    isWebOS: isWebOS,

    platformBack: function () {
      if (global.webOS && typeof global.webOS.platformBack === 'function') {
        global.webOS.platformBack();
      } else if (global.PalmSystem && typeof global.PalmSystem.platformBack === 'function') {
        global.PalmSystem.platformBack();
      }
    },

    getDeviceInfo: function (callback) {
      var fallback = {
        modelName: isWebOS ? 'LG webOS 5 TV' : 'Web Browser Preview',
        sdkVersion: isWebOS ? '5.0.0' : 'Preview',
        screenWidth: 1920,
        screenHeight: 1080,
        uhd: true,
        isWebOS: isWebOS
      };

      if (global.webOS && typeof global.webOS.deviceInfo === 'function') {
        try {
          global.webOS.deviceInfo(function (info) {
            if (info) {
              info.isWebOS = true;
              callback(info);
            } else {
              callback(fallback);
            }
          });
          return;
        } catch (e) {}
      }

      if (global.PalmSystem && global.PalmSystem.deviceInfo) {
        try {
          var parsed = JSON.parse(global.PalmSystem.deviceInfo);
          parsed.isWebOS = true;
          callback(parsed);
          return;
        } catch (e2) {}
      }

      callback(fallback);
    },

    onVisibilityChange: function (handler) {
      document.addEventListener('visibilitychange', function () {
        handler(document.hidden || document.webkitHidden);
      });
      document.addEventListener('webOSRelaunch', function (ev) {
        if (global.PalmSystem && typeof global.PalmSystem.activate === 'function') {
          try { global.PalmSystem.activate(); } catch (e) {}
        }
        handler(false, ev);
      });
    },

    onCursorVisibilityChange: function (handler) {
      document.addEventListener('cursorStateChange', function (ev) {
        var visible = ev && ev.detail ? Boolean(ev.detail.visibility) : false;
        handler(visible);
      });
    }
  };

  global.WebOSTVBridge = webOSTVBridge;
})(window);
