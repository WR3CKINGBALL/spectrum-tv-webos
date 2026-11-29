/*
 * Spectrum TV for webOS 4. webOS injects this into every page the app opens (page context).
 *
 *  1. Every https .js file the page loads is fetched through the helper server on the TV
 *     (http://127.0.0.1:8765), which converts it to syntax Chrome 53 can run.
 *  2. The bundles in the initial HTML fail to parse before we can reroute them, so once the
 *     page has parsed we run converted copies of the ones that failed, in their original order.
 *  3. Arrow keys / OK / Back on the remote move focus, click, and go back.
 *  4. Errors and progress are sent to the helper's log (/tmp/spectrumtv.log on the TV).
 */
(function () {
  'use strict';
  if (location.protocol !== 'https:' || window.__spx) return;

  var SERVER = 'http://127.0.0.1:8765';
  var SPX = window.__spx = { version: '0.1.20', failed: {}, routed: [], log: [], started: Date.now() };
  var lateInjection = document.readyState !== 'loading';

  // DRM: use Widevine, as desktop Chrome does with Spectrum, rather than the TV's PlayReady (with
  // PlayReady Spectrum only played SD). The player picks the first key system the browser offers,
  // so report PlayReady as unavailable. Nothing is bypassed: Widevine is a key system this TV
  // supports and Spectrum's own Widevine licence server decides what may play.
  // localStorage 'spx-drm' = 'playready' switches back.
  (function () {
    var pref = 'widevine';
    try { pref = localStorage.getItem('spx-drm') || pref; } catch (e) { /* ignore */ }
    if (!navigator.requestMediaKeySystemAccess) return;
    var orig = navigator.requestMediaKeySystemAccess.bind(navigator);
    var logged = {};
    navigator.requestMediaKeySystemAccess = function (keySystem, configs) {
      var off = pref === 'widevine' ? /playready/i : pref === 'playready' ? /widevine/i : null;
      if (off && off.test(keySystem)) {
        var err = new Error(keySystem + ' not used (spectrumtv prefers ' + pref + ')');
        err.name = 'NotSupportedError';
        return Promise.reject(err);
      }
      return orig(keySystem, configs).then(function (access) {
        if (!logged[keySystem]) { logged[keySystem] = 1; log('DRM: using', keySystem); }
        return access;
      });
    };
  })();

  // Browser version. Spectrum refuses Chrome older than a minimum it raises over time (142 in
  // Nov 2026). appinfo.json sends Chrome 148; here we also report roughly today's Chrome version
  // (a new one about every 4 weeks since Chrome 120 in Dec 2023) so the minimum never catches up.
  (function () {
    var est = 120 + Math.floor((Date.now() - Date.UTC(2023, 11, 5)) / (28 * 864e5));
    var m = /Chrome\/(\d+)/.exec(navigator.userAgent);
    if (!m || est <= +m[1]) return;
    var ua = navigator.userAgent.replace(/Chrome\/[\d.]+/, 'Chrome/' + est + '.0.0.0');
    try {
      Object.defineProperty(navigator, 'userAgent', { configurable: true, get: function () { return ua; } });
      Object.defineProperty(navigator, 'appVersion', { configurable: true, get: function () { return ua.replace(/^Mozilla\//, ''); } });
    } catch (e) { /* ignore */ }
  })();

  // ---------------------------------------------------------------- logging
  var queue = [], flushTimer = null;
  function str(x) {
    if (typeof x === 'string') return x;
    if (x instanceof Error) return x.name + ': ' + x.message;
    try { return JSON.stringify(x); } catch (e) { return String(x); }
  }
  function log() {
    var line = Array.prototype.map.call(arguments, str).join(' ');
    SPX.log.push(line);
    if (SPX.log.length > 400) SPX.log.shift();
    queue.push(((Date.now() - SPX.started) / 1000).toFixed(1) + 's ' + location.host + location.pathname + ' | ' + line);
    if (!flushTimer) flushTimer = setTimeout(flush, 400);
  }
  function flush() {
    flushTimer = null;
    if (!queue.length) return;
    var body = queue.join('\n');
    queue = [];
    try {
      var x = new XMLHttpRequest();
      x.open('POST', SERVER + '/log', true);
      x.setRequestHeader('Content-Type', 'text/plain');
      x.send(body);
    } catch (e) { /* ignore */ }
  }
  SPX.logf = log;
  if (window.__spxShimErrors) log('shim errors:', window.__spxShimErrors);

  window.addEventListener('error', function (e) {
    var t = e && e.target;
    if (t && t !== window && t.tagName) {                // a script/link/img that failed to load
      log('resource failed:', t.tagName, t.src || t.href || '');
      return;
    }
    var msg = (e && e.message) || '';
    if (e && e.filename && /SyntaxError/.test(msg)) SPX.failed[e.filename] = msg;
    log('error:', msg, (e && e.filename) || '', e ? e.lineno + ':' + e.colno : '');
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    log('unhandled rejection:', e && e.reason);
  });
  document.addEventListener('securitypolicyviolation', function (e) {
    log('CSP blocked', e.violatedDirective, e.blockedURI);
  });

  // Referrer. Modern browsers send only the origin to other sites (strict-origin-when-cross-origin);
  // Chrome 53 sends the full URL. After sign-in, watch.spectrum.net only accepts the returned code
  // if its saved sign-in URL contains document.referrer, so with the full URL it ignores the code
  // and sends you back to sign in, forever. Report the referrer the way a modern browser would.
  (function () {
    var ref = document.referrer, fixed = ref, a = document.createElement('a');
    var signInReturn = /[?&]code=/.test(location.search) && /[?&]state=/.test(location.search);
    try {
      if (ref) {
        a.href = ref;
        var origin = a.protocol + '//' + a.host;
        if (origin !== location.protocol + '//' + location.host) fixed = origin + '/';
      } else if (signInReturn) {
        fixed = 'https://id.spectrum.net/';
      }
    } catch (e) { /* ignore */ }
    if (fixed !== ref) {
      Object.defineProperty(document, 'referrer', { configurable: true, get: function () { return fixed; } });
    }
    if (signInReturn || fixed !== ref) {
      var keys = [];
      [['local', window.localStorage], ['session', window.sessionStorage]].forEach(function (s) {
        try {
          for (var i = 0; i < s[1].length; i++) {
            var k = s[1].key(i);
            // names only, plus the sign-in URL without its query: never token values
            if (/idm|authuri/i.test(k)) keys.push(s[0] + ':' + k + (/authuri/i.test(k) ? '=' + String(s[1].getItem(k)).replace(/\?.*/, '?…').slice(0, 60) : ''));
          }
        } catch (e) { /* ignore */ }
      });
      log('referrer', ref ? ref.replace(/\?.*/, '?…') : '(empty)', '->', fixed, '| sign-in return:', signInReturn, '| saved:', keys);
    }
  })();

  // Request tracer: which requests the page sends and how they end. Method, address (query
  // string removed) and status only: never headers or bodies, so credentials never reach the log.
  (function () {
    var clean = function (u) { return String(u && u.url || u).replace(/[?#].*$/, '').slice(0, 140); };
    var mine = function (t) { return t.indexOf(SERVER) > -1; };
    var oOpen = XMLHttpRequest.prototype.open, oSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__spxT = m + ' ' + clean(u); return oOpen.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      var x = this, t = x.__spxT || '?';
      if (!mine(t)) {
        log('xhr', t);
        x.addEventListener('loadend', function () { log('xhr done', t, 'status=' + x.status); });
      }
      try { return oSend.apply(this, arguments); } catch (e) { log('xhr send threw', t, str(e)); throw e; }
    };
    if (window.fetch) {
      var oFetch = window.fetch;
      window.fetch = function (u, o) {
        var t = ((o && o.method) || (u && u.method) || 'GET') + ' ' + clean(u);
        if (mine(t)) return oFetch.apply(this, arguments);
        log('fetch', t);
        try {
          return oFetch.apply(this, arguments).then(function (r) {
            log('fetch done', t, 'status=' + r.status + (r.redirected ? ' via ' + String(r.url).split('/')[2] : ''));
            if (/manifest\.mpd/.test(t)) logManifest(r);
            return r;
          },
            function (e) { log('fetch failed', t, str(e)); throw e; });
        } catch (e) { log('fetch threw', t, str(e)); throw e; }
      };
    }
    // Stream diagnostics: the quality levels a manifest offers (logged once per stream), and what
    // the video element does. Only sizes, bitrates and timings, nothing about the account.
    var seenLevels = {};
    function logManifest(r) {
      try {
        r.clone().text().then(function (txt) {
          var reps = (txt.match(/<Representation[^>]*>/g) || []).map(function (x) {
            var bw = /bandwidth="(\d+)"/.exec(x), w = /width="(\d+)"/.exec(x), h = /height="(\d+)"/.exec(x);
            return (w ? w[1] + 'x' + h[1] : 'audio') + '@' + (bw ? Math.round(bw[1] / 1000) + 'k' : '?');
          });
          var key = reps.join(',');
          if (r.status !== 200) log('manifest status', r.status, txt.slice(0, 160).replace(/\s+/g, ' '));
          else if (!seenLevels[key]) { seenLevels[key] = 1; log('manifest levels:', reps.join(' ')); }
        });
      } catch (e) { /* ignore */ }
    }
    // Keep the player's own volume at 100% and unmuted (its controls are hidden): the TV remote
    // controls the volume.
    ['volumechange', 'playing', 'loadedmetadata'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        var v = e.target;
        if (!v || v.tagName !== 'VIDEO') return;
        if (v.volume !== 1) v.volume = 1;
        if (v.muted) v.muted = false;
      }, true);
    });
    var lastVideoLog = 0;
    ['resize', 'waiting', 'stalled', 'error', 'playing', 'pause', 'emptied', 'ended'].forEach(function (type) {
      document.addEventListener(type, function (e) {
        var v = e.target;
        if (!v || v.tagName !== 'VIDEO') return;
        if (type === 'waiting' && Date.now() - lastVideoLog < 3000) return;
        lastVideoLog = Date.now();
        var q = v.webkitDroppedFrameCount != null ? ' dropped ' + v.webkitDroppedFrameCount + '/' + v.webkitDecodedFrameCount : '';
        log('video', type, v.videoWidth + 'x' + v.videoHeight, 't=' + Math.round(v.currentTime), v.error ? 'error code ' + v.error.code : '', q);
      }, true);
    });

    var oBtoa = window.btoa;
    window.btoa = function () { try { return oBtoa.apply(this, arguments); } catch (e) { log('btoa threw', e.name); throw e; } };
    // Angular reports errors with console.error; keep just the error names and messages.
    var oErr = console.error;
    console.error = function () {
      try {
        log('console.error', Array.prototype.map.call(arguments, function (x) {
          return x && x.message ? (x.name || 'Error') + ': ' + String(x.message).slice(0, 200) : typeof x === 'string' ? x.slice(0, 160) : typeof x;
        }).join(' | '));
      } catch (e) { /* ignore */ }
      return oErr.apply(console, arguments);
    };
  })();

  // Some Spectrum pages (the sign-in site) have a Content-Security-Policy <meta> that only
  // allows scripts from their own hosts, so <script src="http://127.0.0.1..."> is refused.
  // Those policies do allow inline scripts or blob: URLs, so there we fetch the converted code
  // with XHR and run it that way. We never load anything the page's own policy forbids.
  function cspInfo() {
    var meta = document.querySelector('meta[http-equiv="Content-Security-Policy" i]');
    var content = meta ? meta.getAttribute('content') || '' : '';
    var m = /script-src([^;]*)/i.exec(content);
    var src = m ? m[1] : '';
    return {
      scriptSrc: src,
      blocksHelper: !!m && !/127\.0\.0\.1|\shttp:|\s\*(\s|$)/.test(' ' + src + ' '),
      inline: /'unsafe-inline'/.test(src),
      blob: /\sblob:/.test(' ' + src)
    };
  }

  // ------------------------------------------------- route scripts via the helper
  var parser = document.createElement('a');
  function routed(u) {
    if (!u) return null;
    parser.href = String(u);
    if (parser.protocol !== 'https:') return null;          // our own http URLs, data:, blob:
    if (!/\.m?js$/i.test(parser.pathname)) return null;     // JSONP and other endpoints go direct
    if (cspInfo().blocksHelper) return null;                // the page's policy would refuse us
    return helperUrl('t', u);
  }
  function helperUrl(kind, u) {
    parser.href = String(u);
    return SERVER + '/' + kind + '/' + parser.host.replace(/:443$/, '') + parser.pathname + parser.search;
  }
  SPX.routedUrl = routed;

  var srcDesc = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'src');
  Object.defineProperty(HTMLScriptElement.prototype, 'src', {
    configurable: true,
    enumerable: true,
    get: function () { return srcDesc.get.call(this); },
    set: function (v) {
      var r = routed(v);
      if (r) { SPX.routed.push(String(v)); log('route', String(v)); }
      srcDesc.set.call(this, r || v);
    }
  });
  var origSetAttribute = Element.prototype.setAttribute;
  Element.prototype.setAttribute = function (name, value) {
    if (this instanceof HTMLScriptElement && String(name).toLowerCase() === 'src') {
      var r = routed(value);
      if (r) { SPX.routed.push(String(value)); log('route', String(value)); value = r; }
    }
    return origSetAttribute.call(this, name, value);
  };

  // ------------------------------------- run converted copies of the page's own scripts
  // Classic scripts that failed to parse get a converted copy (/t/). Module scripts
  // (type="module", ignored entirely by Chrome 53) get their whole import graph bundled (/b/).
  function fire(target, type) {
    var ev = document.createEvent('Event');
    ev.initEvent(type, type === 'DOMContentLoaded', false);
    target.dispatchEvent(ev);
  }
  var initialDone = false;
  function rerunInitialScripts() {
    if (initialDone) return;
    initialDone = true;
    var jobs = [];
    Array.prototype.forEach.call(document.querySelectorAll('script[src]'), function (s) {
      var u = srcDesc.get.call(s);
      if (!/^https:/.test(u)) return;
      var type = (s.getAttribute('type') || '').toLowerCase();
      if (type === 'module') { jobs.push({ url: u, kind: 'module' }); return; }
      if (type && !/javascript|ecmascript/.test(type)) return;
      if (!/\.m?js(\?|$)/.test(u)) return;
      if (SPX.failed[u] || (lateInjection && /\.(bundle|chunk)\.js(\?|$)/.test(u))) jobs.push({ url: u, kind: 'classic' });
    });
    if (document.querySelector('script[type="module"]:not([src])')) log('WARNING: inline module script not handled');
    log('initial scripts to run:', jobs.length, lateInjection ? '(late injection, readyState=' + document.readyState + ')' : '',
      jobs.map(function (j) { return j.kind + ' ' + j.url; }));
    if (!jobs.length) { hideOverlay(); return; }
    showOverlay();
    var csp = cspInfo();
    if (csp.blocksHelper) {
      log('page CSP refuses helper scripts; running converted code', csp.inline ? 'inline' : csp.blob ? 'from blob: URLs' : 'NOT POSSIBLE', '| script-src:', csp.scriptSrc);
      runFetched(jobs, csp);
    } else {
      runFromHelper(jobs);
    }
  }

  // The converted code missed DOMContentLoaded (and maybe load), which the page may rely on to
  // start up: watch.spectrum.net starts everything from window.onload.
  function finishInitial(loadAlreadyFired) {
    fire(document, 'DOMContentLoaded');
    if (loadAlreadyFired) fire(window, 'load');
    log('initial scripts done; replayed DOMContentLoaded' + (loadAlreadyFired ? ' and load' : ''));
    setTimeout(hideOverlay, 1500);
  }

  // Normal case: <script src> pointing at the helper. Inserted all at once with async=false so
  // they run in order, and if the page hasn't finished loading its "load" event waits for them.
  function runFromHelper(jobs) {
    var loadAlreadyFired = document.readyState === 'complete';
    var pending = jobs.length;
    jobs.forEach(function (job) {
      var s = document.createElement('script');
      var t0 = Date.now();
      s.async = false;
      s.onload = function () { log('ran', job.kind, job.url, (Date.now() - t0) + 'ms'); done(); };
      s.onerror = function () { log('FAILED to load converted', job.kind, job.url); done(); };
      srcDesc.set.call(s, helperUrl(job.kind === 'module' ? 'b' : 't', job.url));
      (document.head || document.documentElement).appendChild(s);
    });
    function done() { if (--pending === 0) finishInitial(loadAlreadyFired); }
  }

  // CSP case: download the converted code with XHR (allowed), then run it as an inline script
  // or from a blob: URL, whichever the page's policy permits. Fetched in parallel, run in order.
  function runFetched(jobs, csp) {
    var texts = new Array(jobs.length), next = 0, running = false, loadAlreadyFired = null;
    jobs.forEach(function (job, i) {
      var x = new XMLHttpRequest(), t0 = Date.now();
      x.open('GET', helperUrl(job.kind === 'module' ? 'b' : 't', job.url), true);
      x.onload = function () {
        if (x.status === 200) {
          texts[i] = x.responseText;
          log('fetched', job.kind, job.url, Math.round(x.responseText.length / 1024) + 'KB', (Date.now() - t0) + 'ms');
        } else {
          texts[i] = null;
          log('FAILED to fetch converted', job.url, 'HTTP ' + x.status, x.responseText.slice(0, 300));
        }
        drain();
      };
      x.onerror = function () { texts[i] = null; log('FAILED to fetch converted (network)', job.url); drain(); };
      x.send();
    });
    function drain() {
      if (running) return;
      while (next < jobs.length && texts[next] !== undefined) {
        var job = jobs[next], code = texts[next];
        texts[next] = null;                       // free the memory once it has run
        next++;
        if (code === null) continue;
        if (loadAlreadyFired === null) loadAlreadyFired = document.readyState === 'complete';
        if (csp.inline || !csp.blob) {
          var t0 = Date.now();
          var s = document.createElement('script');
          s.text = code + '\n//# sourceURL=' + job.url;
          (document.head || document.documentElement).appendChild(s);   // runs synchronously
          log('ran inline', job.kind, job.url, (Date.now() - t0) + 'ms');
        } else {
          running = true;
          var b = document.createElement('script');
          var blobUrl = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
          b.onload = b.onerror = function (ev) {
            log(ev.type === 'load' ? 'ran from blob' : 'FAILED from blob', this.__spxUrl);
            URL.revokeObjectURL(this.src);
            running = false;
            drain();
          };
          b.__spxUrl = job.url;
          srcDesc.set.call(b, blobUrl);
          (document.head || document.documentElement).appendChild(b);
          return;
        }
      }
      if (next >= jobs.length && !running) finishInitial(!!loadAlreadyFired);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', rerunInitialScripts);
  else setTimeout(rerunInitialScripts, 0);

  // keep the helper alive while the app is open (it exits after hours of silence)
  setInterval(function () {
    try { var x = new XMLHttpRequest(); x.open('GET', SERVER + '/health', true); x.send(); } catch (e) { /* ignore */ }
  }, 10 * 60 * 1000);

  // ------------------------------------------------------------ loading overlay
  var overlay = null;
  function showOverlay() {
    if (overlay) return;
    overlay = document.createElement('div');
    overlay.id = 'spx-overlay';
    overlay.innerHTML = '<div style="font-size:44px;font-weight:600;margin-bottom:18px">Spectrum TV</div>' +
      '<div style="font-size:26px;opacity:.75">Loading&hellip;</div>';
    overlay.setAttribute('style', 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;background:#000;color:#e8eef6;' +
      'display:flex;flex-direction:column;align-items:center;justify-content:center;font-family:sans-serif;text-align:center');
    document.documentElement.appendChild(overlay);   // outside <body>, so page zoom doesn't scale it
    setTimeout(hideOverlay, 90000);
  }
  function hideOverlay() {
    if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
    overlay = null;
  }

  // ------------------------------------------------------------------- zoom
  // Spectrum's pages are desktop pages; on a TV across the room they're small (the sign-in page
  // is a 600px column). Yellow = zoom in, green = zoom out, red = back to the default for this
  // site. The choice is remembered per site.
  var ZOOM_DEFAULTS = { 'id.spectrum.net': 1.5 };
  function zoomDefault() { return ZOOM_DEFAULTS[location.host] || 1; }
  function getZoom() {
    try { var z = parseFloat(localStorage.getItem('spx-zoom')); if (z > 0) return z; } catch (e) { /* ignore */ }
    return zoomDefault();
  }
  function applyZoom(z) {
    if (document.body) document.body.style.zoom = z === 1 ? '' : String(z);
    document.documentElement.style.setProperty('--spx-vh', Math.round(innerHeight / z) + 'px');
  }
  function setZoom(z, remember) {
    z = Math.max(0.5, Math.min(3, Math.round(z * 10) / 10));
    try {
      if (remember) localStorage.setItem('spx-zoom', String(z)); else localStorage.removeItem('spx-zoom');
    } catch (e) { /* ignore */ }
    applyZoom(z);
    toast('Zoom ' + Math.round(z * 100) + '%');
    log('zoom', z);
  }
  if (document.body) applyZoom(getZoom());
  else document.addEventListener('DOMContentLoaded', function () { applyZoom(getZoom()); });

  // The sign-in site caps its whole layout at 37.5rem (a phone-width column, even on desktop).
  // On a TV let the header, content and footer use the full width; keep the form card centred.
  if (/(^|\.)id\.spectrum\.net$/.test(location.host)) {
    var wide = document.createElement('style');
    // TV layout: full width, no website footer (store finder, outage info... useless on a TV),
    // "Leave Feedback" / "En español" in the top corners inside the TV-safe margin, and the card
    // centred in the screen. --spx-vh is the screen height in the page's zoomed CSS pixels.
    wide.textContent = '.idm { max-width: none !important; width: 100% !important; min-height: var(--spx-vh, 720px) !important; }' +
      '.idm > .background { flex: 1 1 auto !important; display: flex !important; flex-direction: column !important; }' +
      '.idm > footer, idm-footer { display: none !important; }' +
      '.idm-main { flex: 1 1 auto !important; align-items: stretch !important; }' +
      '.idm-main-content { display: flex !important; flex-direction: column !important; flex: 1 1 auto !important; ' +
      'max-width: none !important; width: 100% !important; margin: 1.5rem 0 !important; padding: 0 4rem !important; box-sizing: border-box !important; }' +
      '.idm-main-content-top-row { padding: 0 !important; }' +
      '.idm-main-content-card { max-width: 48rem !important; min-width: 30rem !important; margin: auto !important; }' +
      // The typed sign-in form, laid out for widescreen: title across the top, a wide form on the
      // left, "Forgot username / password" on the right behind a divider, help text underneath.
      // (This site's rem is ~10.7px, so sizes are in px.)
      '.idm-main-content-card:not(.x) { max-width: 960px !important; }' +
      '.idm-login-container { display: flex !important; flex-wrap: wrap !important; align-items: center !important; justify-content: center !important; width: 100% !important; }' +
      '.idm-login-container > h1 { flex: 0 0 100% !important; text-align: center !important; margin-bottom: 28px !important; }' +
      '.idm-form-container { flex: 0 0 420px !important; width: 420px !important; max-width: none !important; margin: 0 !important; padding-right: 40px !important; box-sizing: border-box !important; }' +
      '.idm-form-container kite-input { margin-bottom: 14px !important; }' +
      '.idm-form-container kite-button { margin-top: 10px !important; }' +
      '.idm-login-recover-links { flex: 0 0 340px !important; width: 340px !important; max-width: none !important; padding-left: 40px !important; box-sizing: border-box !important; ' +
      'border-left: 1px solid rgba(255,255,255,.3) !important; align-items: flex-start !important; text-align: left !important; }' +
      '.idm-login-recover-links .forgot-link, .idm-login-recover-links .idm-extra-links { text-align: left !important; justify-content: flex-start !important; align-items: flex-start !important; width: 100% !important; }' +
      // no "Leave Feedback" (En español stays top-right), and the help text's web links
      // (spectrum.net/username, Sign in to SpectrumU) are plain text on a TV
      // "Sign in to get started": big, in the top-left corner (across from En español)
      '.idm-main-content { position: relative !important; }' +
      '.idm-main-content-card, .idm-main-content-card > *, .idm-login-container { position: static !important; }' +
      '.idm-login-container > h1 { position: absolute !important; top: -4px !important; left: 42px !important; margin: 0 !important; ' +
      'text-align: left !important; font-size: 40px !important; line-height: 1.2 !important; width: auto !important; flex: none !important; }' +
      '[class*="idm-feedback-placement"] { display: none !important; }' +
      'idm-translation-buttons { display: none !important; }' +            // no En español (English only)
      '.idm-main-content-top-row { justify-content: flex-end !important; }' +
      '.idm-extra-links a, .idm-extra-links a:hover, .idm-extra-links a:visited { color: inherit !important; text-decoration: none !important; ' +
      'pointer-events: none !important; cursor: default !important; border: 0 !important; }';
    (document.head || document.documentElement).appendChild(wide);
    // the login form needs a wider card than the other sign-in screens; and the help text's links
    // lose their address so they're plain text that the remote's highlight skips
    setInterval(function () {
      var card = document.querySelector('.idm-main-content-card');
      if (card) card.style.setProperty('width', document.querySelector('.idm-login-container') ? '960px' : '', 'important');
      Array.prototype.forEach.call(document.querySelectorAll('.idm-extra-links a[href]'), function (a) {
        a.removeAttribute('href');
        a.setAttribute('tabindex', '-1');
      });
    }, 1000);

    // Start on the main action so OK just works: the Username field on the sign-in form (OK opens
    // the keyboard), otherwise the Continue / Sign in button. Only when nothing is focused, so it
    // never takes focus away from the user. (Angular changes pages without reloading: keep checking.)
    setInterval(function () {
      if (current && document.contains(current) && isVisible(current)) return;
      if (window.__spxKeyboard && window.__spxKeyboard.isOpen()) return;
      var field = Array.prototype.filter.call(document.querySelectorAll('input[type="text"], input[type="email"], input:not([type])'), isVisible)[0];
      var btn = Array.prototype.filter.call(document.querySelectorAll('button'), function (b) {
        return isVisible(b) && /^\s*(Continue|Sign in|Next|Submit)\s*$/i.test(b.innerText || '');
      })[0];
      if (field || btn) setFocus(field || btn);
    }, 1000);
  }

  // What the page sees, for fixing layout problems from the log.
  setTimeout(function () {
    var sup = function (p, v) { try { return CSS.supports(p, v); } catch (e) { return false; } };
    log('screen', innerWidth + 'x' + innerHeight, 'dpr', devicePixelRatio, 'zoom', getZoom(),
      'css grid/gap/clamp:', sup('display', 'grid'), sup('gap', '1px'), sup('width', 'clamp(1px,2px,3px)'));
  }, 3000);

  // ------------------------------------------------------- remote control keys
  var style = document.createElement('style');
  style.textContent =
    // white outline + blue glow: visible on dark backgrounds and on Spectrum's blue buttons alike
    '.spx-focus, .spx-focus:focus { outline: 4px solid #fff !important; outline-offset: 3px !important; ' +
    'box-shadow: 0 0 0 8px rgba(62,160,255,.55) !important; }' +
    '#spx-toast { position: fixed; left: 50%; bottom: 60px; transform: translateX(-50%); z-index: 2147483647; ' +
    'background: rgba(0,0,0,.85); color: #fff; font: 26px sans-serif; padding: 14px 28px; border-radius: 10px; }' +
    // On a TV the player is always full screen and the TV remote does volume: hide those controls.
    '.player-controls .volume-control, .player-controls .fullscreen-button { display: none !important; }' +
    '#spx-chbox { position: fixed; top: 60px; right: 80px; z-index: 2147483647; display: none; background: rgba(0,0,0,.82); ' +
    'color: #fff; font: 600 64px sans-serif; letter-spacing: 4px; padding: 14px 36px; border-radius: 12px; }';
  (document.head || document.documentElement).appendChild(style);

  // ovp-click is Spectrum's own click directive (channel rows in the channel list use it)
  var FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [ng-click], [ovp-click], [role="button"], [role="link"], ' +
    '[role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="switch"]';
  var current = null;

  function isVisible(el) {
    if (el.disabled || el.getAttribute('aria-hidden') === 'true') return false;
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (r.bottom < -innerHeight || r.top > innerHeight * 2 || r.right < 0 || r.left > innerWidth) return false;
    var cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0.05;
  }
  function candidates(root) {
    var list = Array.prototype.slice.call((root || document).querySelectorAll(FOCUSABLE)).filter(function (el) {
      if (el.getAttribute('tabindex') === '-1' && !el.hasAttribute('ng-click') && !el.hasAttribute('ovp-click') &&
          !/^(A|BUTTON)$/.test(el.tagName)) return false;
      return isVisible(el);
    });
    // Spectrum wraps whole areas (the header, the Live TV page) in focusable containers. Skip a
    // focusable element that contains others when it covers a big part of the screen; small ones
    // (a channel row with a little start-over icon in it) stay.
    var big = innerWidth * innerHeight * 0.15;
    return list.filter(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width * r.height < big) return true;
      for (var i = 0; i < list.length; i++) if (list[i] !== el && el.contains(list[i])) return false;
      return true;
    });
  }
  // an open dialog (e.g. closed-caption settings), if any: navigation stays inside it
  var CLOSE_SEL = '[aria-label="close dialog"], [aria-label="Close dialog"], [aria-label="Close"], [aria-label="close"]';
  function visibleDialog() {
    var ds = document.querySelectorAll('[role="dialog"], [aria-modal="true"], .modal-dialog, .kite-modal, .modal');
    for (var i = ds.length - 1; i >= 0; i--) {
      var r = ds[i].getBoundingClientRect(), cs = getComputedStyle(ds[i]);
      if (r.width > 50 && r.height > 50 && cs.display !== 'none' && cs.visibility !== 'hidden') return ds[i];
    }
    // Panels without dialog markup (the closed-caption settings): anything with a visible close
    // button. Its dialog is the nearest ancestor that also holds other controls.
    var closers = document.querySelectorAll(CLOSE_SEL);
    for (var j = closers.length - 1; j >= 0; j--) {
      if (!isVisible(closers[j])) continue;
      var p = closers[j].parentElement;
      while (p && p !== document.body && candidates(p).length < 3) p = p.parentElement;
      if (p && p !== document.body) return p;
    }
    return null;
  }
  function closeDialog(d) {
    var b = d.querySelector(CLOSE_SEL + ', .close, [class*="close-button"]');
    if (b) { b.click(); }
    else {                                                 // no close button: try Escape
      var ev = document.createEvent('Event');
      ev.initEvent('keydown', true, true);
      ev.keyCode = ev.which = 27;
      (document.activeElement || document.body).dispatchEvent(ev);
    }
    setFocus(null);
    later(function () { return focusBar() || true; });
    return true;
  }
  function setFocus(el) {
    if (current && current !== el) current.classList.remove('spx-focus');
    current = el;
    if (!el) return;
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
    el.classList.add('spx-focus');
    try { el.focus(); } catch (e) { /* ignore */ }
    if (el.scrollIntoViewIfNeeded) el.scrollIntoViewIfNeeded(false); else el.scrollIntoView(false);
  }
  // Move focus in a direction, among `list` (default: everything focusable on the page).
  function move(dir, list) {
    list = list || candidates();
    var from = (current && document.contains(current) && isVisible(current) && list.indexOf(current) > -1) ? current :
      (document.activeElement && document.activeElement !== document.body && list.indexOf(document.activeElement) > -1 ? document.activeElement : null);
    if (!from) {
      list.sort(function (a, b) {
        var ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        return (ra.top - rb.top) || (ra.left - rb.left);
      });
      setFocus(list[0] || null);
      return list[0] || null;
    }
    var fr = from.getBoundingClientRect();
    var fx = fr.left + fr.width / 2, fy = fr.top + fr.height / 2;
    var best = null, bestScore = Infinity;
    list.forEach(function (el) {
      if (el === from || from.contains(el) || el.contains(from)) return;
      var r = el.getBoundingClientRect();
      var x = r.left + r.width / 2, y = r.top + r.height / 2;
      var main, cross, overlap;
      if (dir === 'left' || dir === 'right') {
        main = dir === 'left' ? fr.left - r.right : r.left - fr.right;
        if ((dir === 'left' ? fx - x : x - fx) <= 0) return;
        overlap = Math.min(fr.bottom, r.bottom) - Math.max(fr.top, r.top);
        cross = overlap > 0 ? 0 : Math.abs(y - fy);
      } else {
        main = dir === 'up' ? fr.top - r.bottom : r.top - fr.bottom;
        if ((dir === 'up' ? fy - y : y - fy) <= 0) return;
        overlap = Math.min(fr.right, r.right) - Math.max(fr.left, r.left);
        cross = overlap > 0 ? 0 : Math.abs(x - fx);
      }
      var score = Math.max(main, 0) + cross * 3;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    if (best) setFocus(best);
    return best;
  }

  var toastTimer = null, backArmedAt = 0;
  function toast(text) {
    var t = document.getElementById('spx-toast');
    if (!t) { t = document.createElement('div'); t.id = 'spx-toast'; document.documentElement.appendChild(t); }
    t.textContent = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 2000);
  }
  function goBack() {
    var fs = document.webkitFullscreenElement || document.fullscreenElement;
    if (fs) { (document.webkitExitFullscreen || document.exitFullscreen).call(document); return; }
    var atHome = /^\/?(#\/?)?$/.test(location.pathname + location.hash) || /^\/(livetv|guide)?\/?$/.test(location.pathname);
    if (!atHome && history.length > 1) { history.back(); return; }
    if (Date.now() - backArmedAt < 2500) { window.close(); return; }
    backArmedAt = Date.now();
    toast('Press Back again to exit Spectrum TV');
  }

  // ------------------------------------------------------------ video player
  // Spectrum's player shows its control bar when the mouse moves (its playerOverlayTimer
  // service), which never happens with a remote. When video fills the screen:
  //   any arrow / OK shows the bar and focuses its buttons; Left/Right move along it; Left from
  //   the first button opens the channel list; Up goes to the top menu; Down hides the bar;
  //   in the channel list Up/Down move, OK tunes, Right/Back close it;
  //   the remote's play/pause/rewind/fast-forward buttons work the player.
  var KEY = { LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40, OK: 13, BACK: 461, PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252,
    MEDIA_PLAYPAUSE: 179, STOP: 413, REWIND: 412, FFWD: 417 };

  function playerVideo() {
    var vids = document.getElementsByTagName('video');
    for (var i = 0; i < vids.length; i++) {
      var r = vids[i].getBoundingClientRect();
      if (r.width >= innerWidth * 0.7 && r.height >= innerHeight * 0.7) return vids[i];
    }
    return null;
  }
  function ng(name) {
    try { var inj = window.angular && angular.element(document.body).injector(); return inj ? inj.get(name) : null; } catch (e) { return null; }
  }
  function digest() { var rs = ng('$rootScope'); if (rs) { try { rs.$applyAsync(); } catch (e) { /* ignore */ } } }
  function inControls(el) { return !!(el && el.closest && el.closest('.player-controls')); }
  function onScreen(r) { return r.left >= -2 && r.right <= innerWidth + 2 && r.top >= -2 && r.bottom <= innerHeight + 2; }
  // the control bar: visible player buttons in the bottom part of the screen
  function barButtons() {
    return candidates().filter(function (el) {
      var r = el.getBoundingClientRect();
      // skip the volume slider that pops up next to Mute: the remote's own volume keys do that
      if ((el.tagName === 'INPUT' && el.type === 'range') || /^volume$/i.test(label(el))) return false;
      if (el.closest('.mini-guide')) return false;
      return inControls(el) && onScreen(r) && r.top > innerHeight * 0.55;
    });
  }
  // the channel list (mini guide): visible player items in the left part, above the bar
  function guideItems() {
    // channel rows plus the Filter button; not the small icons inside rows
    return candidates().filter(function (el) {
      if (!el.closest('.mini-guide')) return false;
      // rows just below the screen count too, so Down scrolls the list (it renders more as it scrolls)
      return el.classList.contains('channel-list-item') || el.tagName === 'BUTTON';
    });
  }
  // the top menu (My Library, Live TV, Guide...): visible items outside the player
  function topItems() {
    return candidates().filter(function (el) { return !inControls(el) && onScreen(el.getBoundingClientRect()); });
  }
  function byLeft(list) { return list.slice().sort(function (a, b) { return a.getBoundingClientRect().left - b.getBoundingClientRect().left; }); }
  function label(el) { return ((el && (el.getAttribute('aria-label') || el.title || el.innerText)) || '').replace(/\s+/g, ' ').trim(); }
  function findButton(re) { return barButtons().filter(function (el) { return re.test(label(el)); })[0] || null; }

  function focusBar() {
    var bar = barButtons();
    if (!bar.length) return false;
    var pp = bar.filter(function (el) { return /^(play|pause)/i.test(label(el)); })[0];
    setFocus(pp || byLeft(bar)[0]);
    return true;
  }
  function focusGuide() {
    var items = guideItems();
    if (!items.length) return false;
    var cur = items.filter(function (el) { return /\b(tuned|active|selected|current|playing)\b/i.test(String(el.className)); })[0];
    setFocus(cur || items[0]);
    return true;
  }
  // after asking Angular to change the overlay, wait for it to render, then focus
  function later(fn) { setTimeout(function () { if (!fn()) setTimeout(fn, 400); }, 300); }

  // The bar hides after 7 s without a key press; every press restarts that. While the user is in
  // the top menu (or a dialog) it stays open until they come back to the bar or press Back.
  var BAR_MS = 7000;
  function showBar(ot) { ot.startOverlayTimer(BAR_MS); digest(); }
  function keepOpen(ot) { ot.startOverlayTimer(BAR_MS); ot.clearOverlayTimer(); digest(); }
  function focusTop() {
    var t = topItems();
    if (!t.length) return false;
    var row = t.filter(function (el) { return el.getBoundingClientRect().top >= 50; });   // My Library, Live TV...
    var here = row.filter(function (el) { return /\b(active|selected|true)\b/.test(String(el.className)); })[0];
    setFocus(here || byLeft(row)[0] || t[0]);
    return true;
  }

  function mediaKey(k, video, ot) {
    if (k === KEY.PLAY || k === KEY.PAUSE || k === KEY.PLAYPAUSE || k === KEY.MEDIA_PLAYPAUSE) {
      var want = k === KEY.PLAY ? 'play' : k === KEY.PAUSE ? 'pause' : (video.paused ? 'play' : 'pause');
      var btn = findButton(want === 'play' ? /^play/i : /^pause/i);
      if (btn) btn.click(); else if (want === 'play') video.play(); else video.pause();
    } else if (k === KEY.FFWD || k === KEY.REWIND) {
      var fwd = k === KEY.FFWD;
      var b = findButton(fwd ? /forward|ahead|skip/i : /rewind|back|replay|restart/i);
      if (b) b.click();
      else if (isFinite(video.duration)) video.currentTime = Math.max(0, Math.min(video.duration - 1, video.currentTime + (fwd ? 30 : -10)));
      else toast(fwd ? 'Can’t fast-forward live TV' : 'Can’t rewind this channel');
    } else if (k === KEY.STOP) {
      ot.hideOverlays(); digest();
      return;
    }
    showBar(ot);
  }

  // The channel list sits inside the player header, whose own keydown handler re-shows the bar
  // on every key (onKeyDown: startOverlayTimer), and re-showing the bar closes the channel list.
  // So once <channel-list> has handled a key, stop it there.
  function guardChannelList() {
    var cl = document.querySelector('channel-list');
    if (!cl || cl.__spxGuard) return;
    cl.__spxGuard = true;
    ['keydown', 'keyup'].forEach(function (type) {
      cl.addEventListener(type, function (e) { if ([13, 37, 38, 39, 40].indexOf(e.keyCode) > -1) e.stopPropagation(); });
    });
  }

  // Spectrum closes the channel list whenever anything asks to show the player bar, and the
  // player does that every time playback resumes after buffering (setContentLoading(false) on
  // "playback-playing"), which on this TV is every few seconds. While the list is open, hold
  // those requests back; the held loading state is applied when the list closes.
  function patchOverlay(ot) {
    if (ot.__spxPatched) return;
    ot.__spxPatched = true;
    var origStart = ot.startOverlayTimer, origLoading = ot.setContentLoading, origToggle = ot.toggleMiniGuide;
    var pending = null;
    ot.startOverlayTimer = function () {
      if (ot.isMiniGuideOpen()) return;
      return origStart.apply(ot, arguments);
    };
    ot.setContentLoading = function (v) {
      if (ot.isMiniGuideOpen()) { pending = v; return; }
      return origLoading.apply(ot, arguments);
    };
    ot.toggleMiniGuide = function () {
      var r = origToggle.apply(ot, arguments);
      if (!ot.isMiniGuideOpen() && pending !== null) { var v = pending; pending = null; origLoading.call(ot, v); }
      return r;
    };
  }

  // returns true when it handled the key, 'pass' to let Spectrum handle it
  function playerKey(k) {
    var video = playerVideo(), ot = video && ng('playerOverlayTimer');
    if (!ot) return false;
    patchOverlay(ot);
    var guideOpen = ot.isMiniGuideOpen();
    var bar = barButtons();

    if (k === KEY.BACK) {                                 // Back undoes one step
      if (guideOpen) { ot.toggleMiniGuide(); digest(); later(focusBar); return true; }
      if (bar.length && current && topItems().indexOf(current) > -1) { focusBar(); showBar(ot); return true; }
      if (bar.length) { ot.hideOverlays(); digest(); setFocus(null); return true; }
      return false;                                       // nothing open: normal Back
    }
    if ([KEY.PLAY, KEY.PAUSE, KEY.PLAYPAUSE, KEY.MEDIA_PLAYPAUSE, KEY.STOP, KEY.REWIND, KEY.FFWD].indexOf(k) > -1) {
      mediaKey(k, video, ot);
      return true;
    }
    if ([KEY.LEFT, KEY.RIGHT, KEY.UP, KEY.DOWN, KEY.OK].indexOf(k) < 0) return false;

    // channel list open. Spectrum's channel list has its own keyboard handling (ng-keydown on
    // <channel-list>): Up/Down move and scroll its virtual list (only ~14 rows exist at a time and
    // get recycled, so moving focus ourselves loses it and the list closes), OK tunes. Let those
    // through when focus is in the list; Right / Back close it.
    if (guideOpen) {
      var inList = document.activeElement && document.activeElement.closest && document.activeElement.closest('channel-list');
      if (k === KEY.RIGHT) { ot.toggleMiniGuide(); digest(); later(focusBar); return true; }
      if (k === KEY.LEFT) return true;
      if (inList && (k === KEY.UP || k === KEY.DOWN || k === KEY.OK)) { guardChannelList(); return 'pass'; }
      focusGuide();                                       // focus not in the list yet: put it there
      return true;
    }
    // nothing showing yet: Up brings up the top menu, anything else the control bar
    if (!bar.length) {
      if (k === KEY.UP) { keepOpen(ot); later(focusTop); }
      else { showBar(ot); later(focusBar); }
      return true;
    }

    var top = topItems();
    var inTop = current && top.indexOf(current) > -1;
    if (inTop) {
      keepOpen(ot);                                       // in the menu: no auto-hide
      if (k === KEY.DOWN) {
        // the header has two rows (menu / Support / Sign Out, then My Library, Live TV...):
        // Down goes from the first row to the second, and from the second back to the bar
        if (current.getBoundingClientRect().top >= 50 || !move('down', top)) { focusBar(); showBar(ot); }
      }
      else if (k === KEY.OK) { current.click(); }
      else move({ 37: 'left', 38: 'up', 39: 'right' }[k], top);
      return true;
    }
    showBar(ot);                                          // on the bar: restart the 7 s
    var ordered = byLeft(bar);                            // the bar as a simple left-to-right row
    var i = ordered.indexOf(current);
    if (i < 0 && current) {
      // Angular re-renders some bar items (the programme title) when the bar appears, so the
      // element we focused may have been replaced by an identical one
      var lbl = label(current);
      for (var j = 0; j < ordered.length; j++) if (lbl && label(ordered[j]) === lbl) { i = j; setFocus(ordered[j]); break; }
    }
    if (i < 0) { focusBar(); return true; }
    if (k === KEY.OK) { current.click(); return true; }
    // on the bar: Up goes to the top menu (and keeps everything open); Down does nothing
    if (k === KEY.UP) { keepOpen(ot); focusTop(); return true; }
    if (k === KEY.DOWN) { return true; }
    if (k === KEY.LEFT && i === 0) {                      // past the first button: channel list
      ot.toggleMiniGuide(); digest(); later(focusGuide);
      return true;
    }
    setFocus(ordered[Math.max(0, Math.min(ordered.length - 1, i + (k === KEY.LEFT ? -1 : 1)))]);
    return true;
  }

  // ------------------------------------------------------- number pad channels
  // While watching, type a channel number on the remote; 3 s after the last digit we tune to it
  // with Spectrum's own selectChannel (the same thing OK in the channel list does). Each channel
  // has several numbers (e.g. Bay News 9 is 9, 1009 and 1209); any of them works.
  var chDigits = '', chTimer = null, chHideTimer = null, chBox = null;
  function miniGuideCtrl() {
    var el = document.querySelector('mini-guide');
    return el && window.angular ? angular.element(el).data('$miniGuideController') : null;
  }
  function channelBox(text, hideAfter) {
    if (!chBox) { chBox = document.createElement('div'); chBox.id = 'spx-chbox'; document.documentElement.appendChild(chBox); }
    chBox.textContent = text;
    chBox.style.display = 'block';
    clearTimeout(chHideTimer);
    if (hideAfter) chHideTimer = setTimeout(function () { chBox.style.display = 'none'; }, hideAfter);
  }
  function tuneTo(num) {
    var c = miniGuideCtrl(), n = parseInt(num, 10), ch = null;
    if (!c || !c.channels) { channelBox(num + '  ?', 2000); return; }
    c.channels.forEach(function (x) { if (!ch && (x.channelNumbers || x.channels || []).indexOf(n) > -1) ch = x; });
    if (!ch) { channelBox(n + '  no such channel', 2500); log('tune by number', n, 'not found'); return; }
    if (ch.available === false) { channelBox(n + '  ' + (ch.callSign || '') + ' not available', 2500); return; }
    channelBox(n + '  ' + (ch.callSign || ''), 2500);
    log('tune by number', n, ch.callSign);
    var rs = ng('$rootScope');
    if (rs) rs.$evalAsync(function () { c.selectChannel(ch); }); else c.selectChannel(ch);
  }
  function digitKey(d) {
    if (chDigits.length >= 5) chDigits = '';
    chDigits += d;
    channelBox(chDigits + '-');
    clearTimeout(chTimer);
    chTimer = setTimeout(function () { var num = chDigits; chDigits = ''; tuneTo(num); }, 3000);
  }
  function cancelDigits() {
    clearTimeout(chTimer);
    chDigits = '';
    if (chBox) chBox.style.display = 'none';
  }

  // When Spectrum moves focus itself (its channel list does), move our outline along with it.
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    if (!el || el === current || !el.closest || !el.closest('.mini-guide')) return;
    if (current) current.classList.remove('spx-focus');
    current = el;
    el.classList.add('spx-focus');
  }, true);

  // Listen on window in the capture phase, ahead of Spectrum's own key handlers (some of them
  // re-show the player bar on every key and would close the channel list we just opened), and
  // swallow the key-up / key-press of every key we handle.
  var swallowedKey = null;
  function swallow(e) {
    swallowedKey = e.keyCode;
    e.preventDefault(); e.stopPropagation();
    if (e.stopImmediatePropagation) e.stopImmediatePropagation();
  }
  ['keyup', 'keypress'].forEach(function (type) {
    window.addEventListener(type, function (e) {
      if (swallowedKey === null || (e.keyCode !== swallowedKey && type === 'keyup')) return;
      e.preventDefault(); e.stopPropagation();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (type === 'keyup') swallowedKey = null;
    }, true);
  });

  window.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    var t = e.target || {};
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '') || t.isContentEditable;

    var dialog = visibleDialog();
    if (dialog && !typing && (k === 461 || k === 13 || (k >= 37 && k <= 40))) {   // keep focus inside dialogs
      swallow(e);
      var dOt = playerVideo() && ng('playerOverlayTimer');
      if (dOt) keepOpen(dOt);                           // don't let the player bar hide under a dialog
      if (k === 461) { closeDialog(dialog); return; }   // Back closes the dialog
      var inside = candidates(dialog);
      var here = current && inside.indexOf(current) > -1;
      if (!here) { if (inside.length) setFocus(inside[0]); return; }   // first press: jump into it
      if (k === 13) { current.click(); return; }
      move({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' }[k], inside);
      return;
    }
    // number pad on Live TV (also when the stream failed and there's no picture)
    if (!dialog && !typing && (playerVideo() || /^\/livetv/.test(location.pathname)) && miniGuideCtrl()) {
      if ((k >= 48 && k <= 57) || (k >= 96 && k <= 105)) { swallow(e); digitKey(k >= 96 ? k - 96 : k - 48); return; }
      if (k === 461 && chDigits) { swallow(e); cancelDigits(); return; }   // Back cancels a half-typed number
    }
    var handled = !dialog && !typing && playerKey(k);  // video player on screen
    if (handled === 'pass') return;                     // leave it to Spectrum's own handler
    if (handled) { swallow(e); return; }
    if (k === 461 || (k === 8 && !typing)) {            // webOS Back (461), Backspace
      swallow(e);
      goBack();
      return;
    }
    if (k === 405 || k === 404 || k === 403) {          // yellow / green / red: zoom
      swallow(e);
      if (k === 403) setZoom(zoomDefault(), false);
      else setZoom(getZoom() + (k === 405 ? 0.1 : -0.1), true);
      return;
    }
    if (k >= 37 && k <= 40) {
      if (typing && (k === 37 || k === 39)) return;     // move the cursor inside text fields
      swallow(e);
      move({ 37: 'left', 38: 'up', 39: 'right', 40: 'down' }[k]);
    } else if (k === 13 && !typing) {
      var el = current && document.contains(current) ? current : document.activeElement;
      if (el && el !== document.body) { swallow(e); el.click(); }
    }
  }, true);

  log('spectrumtv userScript', SPX.version, 'loaded', lateInjection ? 'late (readyState=' + document.readyState + ')' : 'at document start',
    navigator.userAgent);
})();
