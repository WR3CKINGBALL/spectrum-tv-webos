/*
 * Spectrum TV helper server. Runs on the TV with the system node (v0.12), so ES5 only.
 *
 * The TV's web engine (Chrome 53) can't parse Spectrum's modern JavaScript, so the page's
 * user script asks this server for converted copies:
 *
 *   GET  /t/<host>/<path>?<query>  ->  https://<host>/<path>?<query>, converted by esbuild
 *                                      to Chrome 53 syntax and cached on disk
 *   GET  /b/<host>/<path>          ->  an ES module (type="module", which Chrome 53 ignores) and
 *                                      everything it imports, bundled into one classic script
 *   GET  /health                   ->  "ok <version>"
 *   POST /log                      ->  appends the body to the log (page diagnostics)
 *   POST /quit                     ->  exits (the installer restarts us with new code)
 *
 * Video, DRM licences and API calls never pass through here, only .js files.
 */
'use strict';

var http = require('http');
var fs = require('fs');
var path = require('path');
var crypto = require('crypto');
var urlmod = require('url');
var spawn = require('child_process').spawn;

var VERSION = '0.1.6';
var PORT = parseInt(process.env.SPX_PORT || '8765', 10);
var BIND = process.env.SPX_BIND || '127.0.0.1';
var ESBUILD = process.env.SPX_ESBUILD || path.join(__dirname, 'esbuild');
var CURL = process.env.SPX_CURL || 'curl';
var CACHE = process.env.SPX_CACHE || '/var/lib/spectrumtv/cache';
var LOG = process.env.SPX_LOG || '/tmp/spectrumtv.log';
var TARGET = process.env.SPX_TARGET || 'chrome53';
var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';
var STALE_MS = 12 * 3600 * 1000;        // unversioned URLs are re-fetched after this
var PIPELINE = 'v1|' + TARGET;          // part of the cache key; bump when conversion changes
var BUNDLE_REV = '2';                   // 2: bundles built with --minify-identifiers

var lastHit = Date.now();
var inflight = {};

function log(msg) {
  try { fs.appendFileSync(LOG, new Date().toISOString() + ' ' + msg + '\n'); } catch (e) { /* ignore */ }
}

function trimLog() {
  try {
    var st = fs.statSync(LOG);
    if (st.size > 1024 * 1024) {
      var buf = fs.readFileSync(LOG);
      fs.writeFileSync(LOG, buf.slice(buf.length - 256 * 1024));
    }
  } catch (e) { /* ignore */ }
}

function mkdirp(dir) {
  if (fs.existsSync(dir)) return;
  mkdirp(path.dirname(dir));
  fs.mkdirSync(dir);
}

function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return null; }
}

function once(fn) {
  var called = false;
  return function () { if (called) return; called = true; fn.apply(null, arguments); };
}

// URLs that carry a content hash or a version folder never change, so they're cached forever.
function isVersioned(url) {
  return /[\/.\-_][0-9a-f]{8,}[\/.\-_]/i.test(url) || /\/\d+\.\d+\.\d+\//.test(url);
}

function fetchUpstream(url, dest, cb) {
  cb = once(cb);
  var tmp = dest + '.dl';
  var args = ['-sS', '-L', '--compressed', '--max-time', '90', '-A', UA, '-o', tmp, '-w', '%{http_code}', url];
  var p = spawn(CURL, args);
  var out = '', err = '';
  p.stdout.on('data', function (d) { out += d; });
  p.stderr.on('data', function (d) { err += d; });
  p.on('error', function (e) { cb(new Error('curl: ' + e.message)); });
  p.on('close', function (code) {
    if (code !== 0) return cb(new Error('curl exit ' + code + ': ' + err.trim().slice(0, 200)));
    if (out.trim() !== '200') return cb(new Error('upstream HTTP ' + out.trim()));
    fs.rename(tmp, dest, function (e) { cb(e || null); });
  });
}

function convert(src, dest, cb) {
  cb = once(cb);
  var tmp = dest + '.tmp';
  var inFd = fs.openSync(src, 'r');
  var outFd = fs.openSync(tmp, 'w');
  var err = '';
  var p = spawn(ESBUILD, ['--target=' + TARGET, '--loader=js', '--log-level=error', '--log-limit=3'],
    { stdio: [inFd, outFd, 'pipe'] });
  p.stderr.on('data', function (d) { err += d; });
  p.on('error', function (e) { finish(new Error('esbuild: ' + e.message)); });
  p.on('close', function (code) {
    finish(code === 0 ? null : new Error('esbuild exit ' + code + ': ' + err.trim().slice(0, 400)));
  });
  function finish(e) {
    try { fs.closeSync(inFd); } catch (x) { /* ignore */ }
    try { fs.closeSync(outFd); } catch (x) { /* ignore */ }
    if (e) return cb(e);
    fs.rename(tmp, dest, function (re) { cb(re || null); });
  }
}

function rmrf(p) {
  var st;
  try { st = fs.lstatSync(p); } catch (e) { return; }
  if (st.isDirectory()) {
    fs.readdirSync(p).forEach(function (f) { rmrf(path.join(p, f)); });
    try { fs.rmdirSync(p); } catch (e) { /* ignore */ }
  } else {
    try { fs.unlinkSync(p); } catch (e) { /* ignore */ }
  }
}

function moduleLocalPath(dir, url) {
  var u = urlmod.parse(url);
  return path.join(dir, u.host, decodeURIComponent(u.pathname));
}

// Download an ES module and, recursively, every relative module it imports (static and dynamic).
var IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)["'`](\.{0,2}\/[^"'`\s]+)["'`]/g;
function crawlModules(entryUrl, dir, cb) {
  cb = once(cb);
  var host = urlmod.parse(entryUrl).host;
  var seen = {}, queue = [entryUrl], active = 0, count = 0, failed = false;
  seen[entryUrl] = true;
  function pump() {
    if (failed) return;
    while (active < 6 && queue.length) start(queue.shift());
    if (!active && !queue.length) cb(null, count);
  }
  function start(u) {
    active++;
    count++;
    if (count > 3000) { failed = true; return cb(new Error('too many modules')); }
    var lp = moduleLocalPath(dir, u);
    mkdirp(path.dirname(lp));
    fetchUpstream(u, lp, function (err) {
      active--;
      if (failed) return;
      if (err) { failed = true; return cb(new Error(u + ': ' + err.message)); }
      var text = fs.readFileSync(lp, 'utf8'), m;
      IMPORT_RE.lastIndex = 0;
      while ((m = IMPORT_RE.exec(text))) {
        var dep = urlmod.resolve(u, m[1]).split('#')[0];
        if (!seen[dep] && urlmod.parse(dep).host === host) { seen[dep] = true; queue.push(dep); }
      }
      pump();
    });
  }
  pump();
}

function bundleModules(entryLocal, dest, cb) {
  cb = once(cb);
  var tmp = dest + '.tmp', err = '';
  // --minify-identifiers: esbuild's normal renamer can give an imported binding the same name as a
  // class expression's own name (e.g. `class r { ... select(r) }`), so inside that class the
  // import silently becomes the class. That broke Spectrum's sign-in. The minifying renamer
  // doesn't have that problem.
  var p = spawn(ESBUILD, [entryLocal, '--bundle', '--format=iife', '--target=' + TARGET, '--minify-identifiers',
    '--log-level=error', '--log-limit=5', '--outfile=' + tmp]);
  p.stdout.on('data', function () {});
  p.stderr.on('data', function (d) { err += d; });
  p.on('error', function (e) { cb(new Error('esbuild: ' + e.message)); });
  p.on('close', function (code) {
    if (code !== 0) return cb(new Error('esbuild bundle exit ' + code + ': ' + err.trim().slice(0, 400)));
    fs.rename(tmp, dest, function (e) { cb(e || null); });
  });
}

// Produce `file` for one request. kind 't': one script converted (falls back to the original
// if conversion fails). kind 'b': a module graph bundled into one classic script.
function build(kind, url, file, cb) {
  if (kind === 't') {
    var raw = file + '.orig';
    fetchUpstream(url, raw, function (ferr) {
      if (ferr) return cb(ferr);
      convert(raw, file, function (cerr) {
        try {
          if (cerr) fs.writeFileSync(file, fs.readFileSync(raw));   // serve the original rather than nothing
          fs.unlinkSync(raw);
        } catch (e) { return cb(e); }
        cb(null, { converted: !cerr, error: cerr ? String(cerr.message).slice(0, 500) : null });
      });
    });
    return;
  }
  var dir = file + '.mods';
  rmrf(dir);
  crawlModules(url, dir, function (err, count) {
    if (err) { rmrf(dir); return cb(err); }
    bundleModules(moduleLocalPath(dir, url), file, function (berr) {
      rmrf(dir);
      if (berr) return cb(berr);
      cb(null, { converted: true, modules: count, error: null });
    });
  });
}

function refresh(kind, url, key, file, metaFile, cb) {
  if (inflight[key]) { inflight[key].push(cb); return; }
  inflight[key] = [cb];
  var t0 = Date.now();
  build(kind, url, file, function (err, info) {
    if (err) return done(err, null);
    var meta = { url: url, kind: kind, time: Date.now(), ms: Date.now() - t0, converted: info.converted,
      modules: info.modules || 0, error: info.error };
    try { fs.writeFileSync(metaFile, JSON.stringify(meta)); } catch (e) { return done(e, null); }
    log((info.error ? 'CONVERT FAILED ' : (kind === 'b' ? 'bundled ' + meta.modules + ' modules ' : 'converted ')) +
      url + ' in ' + meta.ms + 'ms' + (info.error ? ' :: ' + info.error : ''));
    done(null, meta);
  });
  function done(err, meta) {
    var cbs = inflight[key];
    delete inflight[key];
    if (err) log('ERROR ' + url + ' :: ' + err.message);
    for (var i = 0; i < cbs.length; i++) cbs[i](err, file, meta);
  }
}

function getConverted(kind, url, cb) {
  // bundles are keyed with BUNDLE_REV so a change to how they're built replaces old cached copies
  var key = crypto.createHash('sha1').update(PIPELINE + (kind === 't' ? '' : '|' + kind + BUNDLE_REV) + '|' + url).digest('hex');
  var file = path.join(CACHE, key + '.js');
  var metaFile = path.join(CACHE, key + '.json');
  var meta = readJSON(metaFile);
  var have = meta && fs.existsSync(file);
  if (have && (isVersioned(url) || Date.now() - meta.time < STALE_MS)) return cb(null, file, meta);
  if (have) {                               // stale: answer now, refresh in the background
    refresh(kind, url, key, file, metaFile, function () {});
    return cb(null, file, meta);
  }
  refresh(kind, url, key, file, metaFile, cb);
}

function pruneCache() {
  var cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  try {
    fs.readdirSync(CACHE).forEach(function (f) {
      var p = path.join(CACHE, f);
      try { if (fs.statSync(p).mtime.getTime() < cutoff) fs.unlinkSync(p); } catch (e) { /* ignore */ }
    });
  } catch (e) { /* ignore */ }
}

function send(res, status, headers, body) {
  headers['Access-Control-Allow-Origin'] = '*';
  res.writeHead(status, headers);
  res.end(body);
}

var server = http.createServer(function (req, res) {
  lastHit = Date.now();
  var url = req.url;

  if (req.method === 'OPTIONS') {
    return send(res, 204, { 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Content-Type' }, '');
  }
  if (url === '/health') return send(res, 200, { 'Content-Type': 'text/plain' }, 'ok ' + VERSION);
  if (url === '/quit' && req.method === 'POST') {          // used by the installer to restart us
    send(res, 204, {}, '');
    log('quit requested');
    setTimeout(function () { process.exit(0); }, 100);
    return;
  }

  if (url === '/log' && req.method === 'POST') {
    var body = '';
    req.on('data', function (d) { if (body.length < 64 * 1024) body += d; });
    req.on('end', function () {
      body.split('\n').forEach(function (line) { if (line) log('page ' + line.slice(0, 2000)); });
      send(res, 204, {}, '');
    });
    return;
  }

  var m = /^\/([tb])\/([a-z0-9.\-]+(?::\d+)?)(\/[^?#]*)?(\?[^#]*)?$/i.exec(url);
  if (!m) return send(res, 404, { 'Content-Type': 'text/plain' }, 'not found');
  var kind = m[1];
  var upstream = 'https://' + m[2] + (m[3] || '/') + (m[4] || '');

  // Only scripts are converted; anything else goes straight to the real server.
  if (!/\.m?js$/i.test(m[3] || '')) return send(res, 302, { 'Location': upstream }, '');

  getConverted(kind, upstream, function (err, file, meta) {
    if (err) {
      return send(res, 502, { 'Content-Type': 'application/javascript; charset=utf-8' },
        '/* spectrumtv: ' + String(err.message).replace(/\*\//g, '* /') + ' */');
    }
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Access-Control-Allow-Origin': '*',
      'Cache-Control': 'no-cache',
      'X-Spx-Converted': meta && meta.converted ? '1' : '0'
    });
    fs.createReadStream(file).pipe(res);
  });
});

server.on('error', function (e) {
  if (e.code === 'EADDRINUSE') { log('already running on ' + PORT); process.exit(0); }
  log('server error ' + e.message);
  process.exit(1);
});

mkdirp(CACHE);
trimLog();
pruneCache();
server.listen(PORT, BIND, function () {
  log('spectrumtv helper ' + VERSION + ' listening on ' + BIND + ':' + PORT + ' (node ' + process.version + ')');
});

// The helper is started at boot (init.d/41-spectrumtv-helper) because the app itself can't start
// it, so it stays running rather than exiting when idle.
setInterval(trimLog, 10 * 60 * 1000);
