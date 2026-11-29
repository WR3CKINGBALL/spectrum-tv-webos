/*
 * Small stand-ins for browser features newer than Chrome 53 that core-js doesn't cover
 * (DOM methods, fullscreen, media capabilities, BigInt...). Each one only installs itself
 * when the feature is missing, and a failure in one never stops the others.
 */
(function () {
  'use strict';
  var w = window;
  function tryShim(name, fn) { try { fn(); } catch (e) { (w.__spxShimErrors = w.__spxShimErrors || []).push(name + ': ' + e); } }
  function def(obj, name, value) {
    if (!obj || name in obj) return;
    Object.defineProperty(obj, name, { value: value, configurable: true, writable: true, enumerable: false });
  }

  // BigInt: Spectrum only uses it to build an analytics id, so a Number stand-in is enough
  // to keep that code from crashing. Real BigInt maths isn't possible on this engine.
  tryShim('BigInt', function () {
    if (typeof w.BigInt === 'undefined') w.BigInt = function BigInt(v) { return Number(v); };
  });

  // ParentNode.append/prepend and ChildNode.before/after/replaceWith (Chrome 54)
  tryShim('dom-mutation', function () {
    function toNode(args) {
      var frag = document.createDocumentFragment();
      for (var i = 0; i < args.length; i++) {
        var a = args[i];
        frag.appendChild(a instanceof Node ? a : document.createTextNode(String(a)));
      }
      return frag;
    }
    [Element.prototype, Document.prototype, DocumentFragment.prototype].forEach(function (p) {
      def(p, 'append', function () { this.appendChild(toNode(arguments)); });
      def(p, 'prepend', function () { this.insertBefore(toNode(arguments), this.firstChild); });
      def(p, 'replaceChildren', function () {
        while (this.firstChild) this.removeChild(this.firstChild);
        this.appendChild(toNode(arguments));
      });
    });
    [Element.prototype, CharacterData.prototype, DocumentType.prototype].forEach(function (p) {
      def(p, 'before', function () { if (this.parentNode) this.parentNode.insertBefore(toNode(arguments), this); });
      def(p, 'after', function () { if (this.parentNode) this.parentNode.insertBefore(toNode(arguments), this.nextSibling); });
      def(p, 'replaceWith', function () { if (this.parentNode) this.parentNode.replaceChild(toNode(arguments), this); });
    });
  });

  // DOMTokenList.replace (Chrome 61): the sign-in page switches its theme with
  // document.body.classList.replace(...), which crashes its components without it.
  tryShim('classList.replace', function () {
    def(DOMTokenList.prototype, 'replace', function (oldToken, newToken) {
      if (!this.contains(oldToken)) return false;
      this.remove(oldToken);
      this.add(newToken);
      return true;
    });
  });

  tryShim('element-misc', function () {
    var E = Element.prototype;
    def(E, 'toggleAttribute', function (name, force) {
      var has = this.hasAttribute(name);
      var want = force === undefined ? !has : !!force;
      if (want && !has) this.setAttribute(name, '');
      if (!want && has) this.removeAttribute(name);
      return want;
    });
    def(E, 'getAttributeNames', function () {
      var out = [];
      for (var i = 0; i < this.attributes.length; i++) out.push(this.attributes[i].name);
      return out;
    });
    def(E, 'scrollTo', function (x, y) {
      if (x && typeof x === 'object') { y = x.top; x = x.left; }
      if (typeof x === 'number' && !isNaN(x)) this.scrollLeft = x;
      if (typeof y === 'number' && !isNaN(y)) this.scrollTop = y;
    });
    def(E, 'scroll', E.scrollTo);
    def(E, 'scrollBy', function (x, y) {
      if (x && typeof x === 'object') { y = x.top; x = x.left; }
      this.scrollLeft += x || 0;
      this.scrollTop += y || 0;
    });
    // window.scrollTo({top, left}) is ignored by Chrome 53; translate it.
    var origScrollTo = w.scrollTo;
    w.scrollTo = function (x, y) {
      if (x && typeof x === 'object') return origScrollTo.call(w, x.left == null ? w.pageXOffset : x.left, x.top == null ? w.pageYOffset : x.top);
      return origScrollTo.apply(w, arguments);
    };
    w.scroll = w.scrollTo;
  });

  // Unprefixed Fullscreen API (Chrome 71); Chrome 53 only has the webkit-prefixed one.
  tryShim('fullscreen', function () {
    var E = Element.prototype, D = Document.prototype;
    if (!E.requestFullscreen && E.webkitRequestFullscreen) {
      E.requestFullscreen = function () {
        try { this.webkitRequestFullscreen(); return Promise.resolve(); } catch (e) { return Promise.reject(e); }
      };
    }
    if (!D.exitFullscreen && D.webkitExitFullscreen) {
      D.exitFullscreen = function () {
        try { this.webkitExitFullscreen(); return Promise.resolve(); } catch (e) { return Promise.reject(e); }
      };
    }
    if (!('fullscreenElement' in document)) {
      Object.defineProperty(D, 'fullscreenElement', { configurable: true, get: function () { return this.webkitFullscreenElement || null; } });
    }
    if (!('fullscreenEnabled' in document)) {
      Object.defineProperty(D, 'fullscreenEnabled', { configurable: true, get: function () { return !!this.webkitFullscreenEnabled; } });
    }
    document.addEventListener('webkitfullscreenchange', function () {
      var ev = document.createEvent('Event');
      ev.initEvent('fullscreenchange', true, false);
      (document.webkitFullscreenElement || document).dispatchEvent(ev);
    });
  });

  // AbortController (Chrome 66). Requests can't actually be cancelled, but code that creates
  // controllers and listens for "abort" keeps working.
  tryShim('AbortController', function () {
    if (typeof w.AbortController === 'function') return;
    function AbortSignal() { this.aborted = false; this.reason = undefined; this.onabort = null; this._l = []; }
    AbortSignal.prototype.addEventListener = function (t, fn) { if (t === 'abort' && fn) this._l.push(fn); };
    AbortSignal.prototype.removeEventListener = function (t, fn) { this._l = this._l.filter(function (f) { return f !== fn; }); };
    AbortSignal.prototype.throwIfAborted = function () { if (this.aborted) throw this.reason; };
    AbortSignal.prototype.dispatchEvent = function (ev) {
      if (typeof this.onabort === 'function') this.onabort(ev);
      this._l.slice().forEach(function (f) { try { f.call(this, ev); } catch (e) { setTimeout(function () { throw e; }); } }, this);
      return true;
    };
    AbortSignal.abort = function (reason) { var c = new AbortController(); c.abort(reason); return c.signal; };
    AbortSignal.timeout = function (ms) { var c = new AbortController(); setTimeout(function () { c.abort(new Error('TimeoutError')); }, ms); return c.signal; };
    function AbortController() { this.signal = new AbortSignal(); }
    AbortController.prototype.abort = function (reason) {
      var s = this.signal;
      if (s.aborted) return;
      s.aborted = true;
      s.reason = reason === undefined ? new Error('AbortError') : reason;
      s.dispatchEvent({ type: 'abort', target: s });
    };
    w.AbortController = AbortController;
    w.AbortSignal = AbortSignal;
  });

  // ResizeObserver (Chrome 64): reports sizes on observe() and whenever the window resizes.
  tryShim('ResizeObserver', function () {
    if (typeof w.ResizeObserver === 'function') return;
    var all = [];
    function RO(cb) { this._cb = cb; this._els = []; all.push(this); }
    RO.prototype.observe = function (el) { if (this._els.indexOf(el) < 0) this._els.push(el); this._fire([el]); };
    RO.prototype.unobserve = function (el) { this._els = this._els.filter(function (e) { return e !== el; }); };
    RO.prototype.disconnect = function () { this._els = []; };
    RO.prototype._fire = function (els) {
      var self = this;
      setTimeout(function () {
        var entries = els.filter(function (e) { return e.isConnected !== false; }).map(function (el) {
          var r = el.getBoundingClientRect();
          var box = [{ inlineSize: r.width, blockSize: r.height }];
          return { target: el, contentRect: { x: 0, y: 0, top: 0, left: 0, width: r.width, height: r.height, right: r.width, bottom: r.height },
                   borderBoxSize: box, contentBoxSize: box };
        });
        if (entries.length) { try { self._cb(entries, self); } catch (e) { setTimeout(function () { throw e; }); } }
      }, 0);
    };
    w.addEventListener('resize', function () { all.forEach(function (o) { if (o._els.length) o._fire(o._els); }); });
    w.ResizeObserver = RO;
  });

  // window.postMessage(message, options) (Chrome 81). Newer browsers also treat any object as
  // the options form, so reCAPTCHA's postMessage(msg, [port]) works there; Chrome 53 throws
  // "Invalid target origin". Translate objects to (targetOrigin, transfer) like they do.
  tryShim('postMessage-options', function () {
    var orig = w.postMessage;
    w.postMessage = function (message, targetOrigin, transfer) {
      var self = this == null ? w : this;
      if (targetOrigin && typeof targetOrigin === 'object') {
        var isOpts = !Array.isArray(targetOrigin) && !(typeof MessagePort !== 'undefined' && targetOrigin instanceof MessagePort);
        var opts = isOpts ? targetOrigin : {};
        return opts.transfer ? orig.call(self, message, opts.targetOrigin || '/', opts.transfer)
                             : orig.call(self, message, opts.targetOrigin || '/');
      }
      return orig.apply(self, arguments);
    };
  });

  // crypto.randomUUID (Chrome 92)
  tryShim('randomUUID', function () {
    var c = w.crypto;
    if (!c || c.randomUUID || !c.getRandomValues) return;
    c.randomUUID = function () {
      var b = c.getRandomValues(new Uint8Array(16));
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      var h = [];
      for (var i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1));
      return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' +
        h.slice(8, 10).join('') + '-' + h.slice(10).join('');
    };
  });

  // navigator.mediaCapabilities.decodingInfo (Chrome 66), used by newer video players.
  // Answers from MediaSource.isTypeSupported and, for DRM, requestMediaKeySystemAccess.
  tryShim('mediaCapabilities', function () {
    if (navigator.mediaCapabilities) return;
    function typeOk(t) {
      if (!t) return true;
      try { return w.MediaSource ? MediaSource.isTypeSupported(t) : !!document.createElement('video').canPlayType(t); } catch (e) { return false; }
    }
    var mc = {
      decodingInfo: function (cfg) {
        cfg = cfg || {};
        var v = cfg.video, a = cfg.audio;
        var supported = typeOk(v && v.contentType) && typeOk(a && a.contentType);
        var res = { supported: supported, smooth: supported, powerEfficient: supported };
        var ksc = cfg.keySystemConfiguration;
        if (!supported || !ksc || !navigator.requestMediaKeySystemAccess) return Promise.resolve(res);
        var conf = {
          initDataTypes: ksc.initDataType ? [ksc.initDataType] : ['cenc'],
          distinctiveIdentifier: ksc.distinctiveIdentifier || 'optional',
          persistentState: ksc.persistentState || 'optional',
          sessionTypes: ksc.sessionTypes || ['temporary']
        };
        if (v) conf.videoCapabilities = [{ contentType: v.contentType, robustness: (ksc.video && ksc.video.robustness) || '' }];
        if (a) conf.audioCapabilities = [{ contentType: a.contentType, robustness: (ksc.audio && ksc.audio.robustness) || '' }];
        return navigator.requestMediaKeySystemAccess(ksc.keySystem, [conf]).then(function (access) {
          res.keySystemAccess = access;
          return res;
        }, function () {
          return { supported: false, smooth: false, powerEfficient: false };
        });
      },
      encodingInfo: function () { return Promise.resolve({ supported: false, smooth: false, powerEfficient: false }); }
    };
    Object.defineProperty(navigator, 'mediaCapabilities', { value: mc, configurable: true });
  });
})();
