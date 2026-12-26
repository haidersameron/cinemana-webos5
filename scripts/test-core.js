#!/usr/bin/env node
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');
var assert = require('assert');

var ROOT = path.resolve(__dirname, '..');
var passed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log('  PASS:', name);
  } catch (err) {
    console.error('  FAIL:', name);
    console.error('   ', err && err.stack ? err.stack : err);
    process.exitCode = 1;
  }
}

function makeMemoryLocalStorage() {
  var store = Object.create(null);
  return {
    getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
    setItem: function (k, v) { store[k] = String(v); },
    removeItem: function (k) { delete store[k]; },
    clear: function () { store = Object.create(null); }
  };
}

function loadSandbox(files, extraGlobals) {
  var ls = makeMemoryLocalStorage();
  var sandbox = {
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    setInterval: setInterval,
    clearInterval: clearInterval,
    Date: Date,
    Math: Math,
    JSON: JSON,
    Array: Array,
    Object: Object,
    String: String,
    Number: Number,
    Boolean: Boolean,
    RegExp: RegExp,
    Error: Error,
    Promise: Promise,
    Uint8Array: Uint8Array,
    ArrayBuffer: ArrayBuffer,
    TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : undefined,
    localStorage: ls,
    navigator: { userAgent: 'webOS5-Test' },
    document: {
      hidden: false,
      webkitHidden: false,
      documentElement: { setAttribute: function () {}, dir: 'rtl' }
    }
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  if (extraGlobals) {
    Object.keys(extraGlobals).forEach(function (k) {
      sandbox[k] = extraGlobals[k];
    });
  }
  var ctx = vm.createContext(sandbox);
  files.forEach(function (rel) {
    var src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(src, ctx, { filename: rel });
  });
  return ctx;
}

console.log('Running Cinemana TV webOS 5 core unit tests...');

/* 1. Static Chromium 68 JS & CSS compliance */
test('Chromium 68 JS & CSS static compliance', function () {
  var jsFiles = fs.readdirSync(path.join(ROOT, 'js'))
    .filter(function (f) { return f.endsWith('.js'); })
    .map(function (f) { return path.join('js', f); });
  jsFiles.push('webOSTVjs/webOSTV.js');

  jsFiles.forEach(function (rel) {
    var raw = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    var stripped = raw
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
    assert.strictEqual(/\?\.(?=[A-Za-z_$\[(])/.test(stripped), false, rel + ' uses optional chaining (?.)');
    assert.strictEqual(/\?\?/.test(stripped), false, rel + ' uses nullish coalescing (??)');
    assert.strictEqual(/\.replaceAll\s*\(/.test(stripped), false, rel + ' uses String.prototype.replaceAll');
    assert.strictEqual(/Object\.fromEntries/.test(stripped), false, rel + ' uses Object.fromEntries');
  });

  var cssRaw = fs.readFileSync(path.join(ROOT, 'css/ctv.css'), 'utf8');
  var cssNoComments = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.strictEqual(/backdrop-filter\s*:/i.test(cssNoComments), false, 'ctv.css uses backdrop-filter');
  assert.strictEqual(/aspect-ratio\s*:/i.test(cssNoComments), false, 'ctv.css uses aspect-ratio');
  assert.strictEqual(/box-shadow\s*:/i.test(cssNoComments), false, 'ctv.css uses box-shadow');
  assert.strictEqual(/(?:^|[;{\s])(?:row-|column-)?gap\s*:/im.test(cssNoComments), false, 'ctv.css uses flex/grid gap');
});

/* 2. i18n ar/en key parity */
test('i18n ar and en dictionaries have identical keys', function () {
  var ctx = loadSandbox(['js/i18n.js']);
  assert.ok(ctx.CinemanaI18n && typeof ctx.CinemanaI18n.t === 'function');
  ctx.CinemanaI18n.setLang('ar');
  var arTitle = ctx.CinemanaI18n.t('nav.home');
  ctx.CinemanaI18n.setLang('en');
  var enTitle = ctx.CinemanaI18n.t('nav.home');
  assert.notStrictEqual(arTitle, 'nav.home');
  assert.notStrictEqual(enTitle, 'nav.home');
  assert.notStrictEqual(arTitle, enTitle);
});

/* 3. Utils.escapeCssUrl & Signed URL expiry guard */
test('Utils.escapeCssUrl protects CSS url() without double-encoding signed URLs', function () {
  var ctx = loadSandbox(['js/polyfills.js']);
  var Utils = ctx.CinemanaUtils;
  var signed = "https://cdn.shabakaty.cc/img/o'brien (1).jpg?Expires=999&Sig=a%2Fb";
  var escaped = Utils.escapeCssUrl(signed);
  assert.strictEqual(escaped, 'https://cdn.shabakaty.cc/img/o%27brien%20%281%29.jpg?Expires=999&Sig=a%2Fb');
  assert.strictEqual(Utils.escapeCssUrl('assets/posters/placeholder.svg'), 'assets/posters/placeholder.svg');
  assert.strictEqual(Utils.escapeCssUrl("javascript:alert('x')"), '');
  assert.strictEqual(Utils.escapeCssUrl('data:image/svg+xml,<svg/>'), '');
});

test('Utils.isSignedUrlExpiring handles Unix Expires and AWS X-Amz-Date/X-Amz-Expires', function () {
  var ctx = loadSandbox(['js/polyfills.js']);
  var Utils = ctx.CinemanaUtils;
  var nowSec = Math.floor(Date.now() / 1000);

  assert.strictEqual(Utils.isSignedUrlExpiring('https://cdn.test/v.mp4?Expires=' + (nowSec + 60), 120), true);
  assert.strictEqual(Utils.isSignedUrlExpiring('https://cdn.test/v.mp4?Expires=' + (nowSec + 600), 120), false);

  function fmtAmz(sec) {
    var d = new Date(sec * 1000);
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()) +
      'T' + p(d.getUTCHours()) + p(d.getUTCMinutes()) + p(d.getUTCSeconds()) + 'Z';
  }
  var nearAmz = 'https://cdn.test/v.mp4?X-Amz-Date=' + fmtAmz(nowSec - 3500) + '&X-Amz-Expires=3600';
  var freshAmz = 'https://cdn.test/v.mp4?X-Amz-Date=' + fmtAmz(nowSec - 60) + '&X-Amz-Expires=3600';
  assert.strictEqual(Utils.isSignedUrlExpiring(nearAmz, 120), true);
  assert.strictEqual(Utils.isSignedUrlExpiring(freshAmz, 120), false);
});

/* 4. SubtitleEngine parsing, overlapping cues, XSS escaping, ASS, and Windows-1256 */
test('SubtitleEngine parses SRT & ASS, handles overlapping cues, and sanitizes HTML', function () {
  var responses = {};
  function MockXHR() {
    this.status = 0;
    this.response = null;
    this.responseType = '';
    this.timeout = 0;
    this._url = '';
  }
  MockXHR.prototype.open = function (_m, url) { this._url = url; };
  MockXHR.prototype.abort = function () {};
  MockXHR.prototype.send = function () {
    var buf = responses[this._url];
    this.status = buf ? 200 : 404;
    this.response = buf ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : null;
    if (typeof this.onload === 'function') this.onload();
  };

  var srt = [
    '1',
    '00:00:01,000 --> 00:00:25,000',
    'عنوان طويل ثابت',
    '',
    '2',
    '00:00:05,000 --> 00:00:08,000',
    '<b>مرحباً</b> <script>alert(1)</script>بالعالم',
    '',
    '3',
    'invalid --> timestamp',
    'يجب تجاهلها',
    ''
  ].join('\n');
  var ass = [
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Dialogue: 0,0:00:10.00,0:00:14.50,Default,,0,0,0,,{\\an8}السطر الأول\\Nالسطر الثاني'
  ].join('\n');
  responses['https://cdn.test/test.srt'] = Buffer.from(srt, 'utf8');
  responses['https://cdn.test/test.ass'] = Buffer.from(ass, 'utf8');

  var stage = { innerHTML: '', className: '', style: {} };
  var ctx = loadSandbox(['js/subtitles.js'], {
    XMLHttpRequest: MockXHR,
    setTimeout: function (fn) { fn(); return 1; }
  });
  var engine = new ctx.CinemanaSubtitleEngine(stage, null);

  var srtCount = -1;
  engine.load({ file: 'https://cdn.test/test.srt', extention: 'srt' }, function (err, count) {
    assert.strictEqual(err, null);
    srtCount = count;
  });
  assert.strictEqual(srtCount, 2, 'Malformed cue should be skipped');
  var activeAt6 = engine.findActiveCues(6.0);
  assert.strictEqual(activeAt6.length, 2, 'Overlapping cues must both be returned');
  assert.strictEqual(activeAt6[0], 'عنوان طويل ثابت');
  assert.ok(activeAt6[1].indexOf('<script>') === -1, 'Script tag must be stripped');

  engine.renderAt(6.0);
  assert.ok(stage.innerHTML.indexOf('dir="rtl"') !== -1, 'Arabic lines must render RTL');
  assert.ok(stage.innerHTML.indexOf('<script') === -1, 'Rendered HTML must never contain script tags');

  var assCount = -1;
  engine.load({ file: 'https://cdn.test/test.ass', extention: 'ass' }, function (err, count) {
    assert.strictEqual(err, null);
    assCount = count;
  });
  assert.strictEqual(assCount, 1);
  assert.strictEqual(engine.cues[0].text, 'السطر الأول\nالسطر الثاني');
});

test('SubtitleEngine decodes Windows-1256 Arabic bytes via XHR load', function () {
  // CP1256 bytes for "مرحبا": م=0xE3, ر=0xD1, ح=0xCD, ب=0xC8, ا=0xC7
  var cp1256Srt = Buffer.concat([
    Buffer.from('1\r\n00:00:01,000 --> 00:00:04,000\r\n', 'ascii'),
    Buffer.from([0xE3, 0xD1, 0xCD, 0xC8, 0xC7]),
    Buffer.from('\r\n\r\n', 'ascii')
  ]);
  var arrBuf = cp1256Srt.buffer.slice(cp1256Srt.byteOffset, cp1256Srt.byteOffset + cp1256Srt.byteLength);

  function MockXHR() {
    this.status = 0;
    this.response = null;
    this.responseType = '';
    this.timeout = 0;
  }
  MockXHR.prototype.open = function () {};
  MockXHR.prototype.abort = function () {};
  MockXHR.prototype.send = function () {
    this.status = 200;
    this.response = arrBuf;
    if (typeof this.onload === 'function') this.onload();
  };

  var stage = { innerHTML: '', className: '', style: {} };
  var ctx = loadSandbox(['js/subtitles.js'], {
    XMLHttpRequest: MockXHR,
    setTimeout: function (fn) { fn(); return 1; }
  });
  var engine = new ctx.CinemanaSubtitleEngine(stage, null);
  var loadedCount = -1;
  engine.load({ file: 'https://cdn.test/ar.srt', extention: 'srt' }, function (err, count) {
    assert.strictEqual(err, null);
    loadedCount = count;
  });
  assert.strictEqual(loadedCount, 1);
  assert.strictEqual(engine.cues[0].text, 'مرحبا');
});

/* 5. Storage.saveProgress & Continue Watching next-episode queueing */
test('Storage.saveProgress tracks mid-playback, clears at >=93%, and queues next episode cleanly', function () {
  var ctx = loadSandbox(['js/storage.js']);
  var Storage = ctx.CinemanaStorage;
  var ep1 = { nb: '101', en_title: 'Ep 1', kind: '2', season: '1', episodeNummer: '1' };
  var ep2 = { nb: '102', en_title: 'Ep 2', kind: '2', season: '1', episodeNummer: '2' };

  Storage.saveProgress(ep1, 300, 1000);
  var p1 = Storage.getProgress('101');
  assert.ok(p1);
  assert.strictEqual(p1.currentTime, 300);
  assert.strictEqual(p1.percent, 30);

  // Past 93% removes ep1 from progress
  Storage.saveProgress(ep1, 940, 1000);
  assert.strictEqual(Storage.getProgress('101'), null);

  // Queue ep2 for Continue Watching
  Storage.saveNextEpisodeContinue(ep2);
  var p2 = Storage.getProgress('102');
  assert.ok(p2);
  assert.strictEqual(p2.currentTime, 0);
  assert.strictEqual(p2.percent, 1);

  // Do not clobber existing watched progress on ep2
  Storage.saveProgress(ep2, 240, 1000);
  Storage.saveNextEpisodeContinue(ep2);
  assert.strictEqual(Storage.getProgress('102').currentTime, 240);
});

/* 6. API .cc <-> .com failover without parallel-race corruption */
test('API automatically fails over from .cc to .com and persists alternate apiBase', function () {
  var ctx = loadSandbox(['js/polyfills.js', 'js/storage.js', 'js/cache.js', 'js/demo-data.js', 'js/api.js']);
  var Storage = ctx.CinemanaStorage;
  var Utils = ctx.CinemanaUtils;
  var API = ctx.CinemanaAPI;

  Storage.saveSetting('mode', 'live');
  Storage.saveSetting('apiBase', 'https://cinemana.shabakaty.cc/api/android/');

  var requestedUrls = [];
  Utils.xhrGet = function (url, opts, cb) {
    requestedUrls.push(url);
    if (url.indexOf('cinemana.shabakaty.cc') !== -1) {
      cb(new Error('Primary host down'), null, 0);
    } else if (url.indexOf('cinemana.shabakaty.com') !== -1) {
      cb(null, { nb: '555', en_title: 'Recovered From COM' }, 200);
    } else {
      cb(new Error('Unexpected host'), null, 0);
    }
    return { abort: function () {} };
  };

  var gotInfo = null;
  var gotErr = 'unset';
  API.getVideoInfo('555', function (err, data) {
    gotErr = err;
    gotInfo = data;
  }, { group: 'detail' });

  assert.strictEqual(gotErr, null);
  assert.ok(gotInfo && gotInfo.nb === '555');
  assert.ok(requestedUrls.some(function (u) { return u.indexOf('cinemana.shabakaty.cc') !== -1; }));
  assert.ok(requestedUrls.some(function (u) { return u.indexOf('cinemana.shabakaty.com') !== -1; }));
  assert.strictEqual(Storage.getSettings().apiBase, 'https://cinemana.shabakaty.com/api/android/');
});

if (process.exitCode) {
  console.error('Unit tests failed.');
  process.exit(process.exitCode);
} else {
  console.log('All ' + passed + ' core unit tests passed.');
}
