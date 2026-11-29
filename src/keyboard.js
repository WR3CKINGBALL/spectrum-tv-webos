/*
 * On-screen keyboard for text fields. The TV's own keyboard doesn't come up on Spectrum's pages,
 * and OK (Enter) on a field would submit the form, so OK on a text field opens this instead.
 *
 * Arrows move between keys, OK types, number buttons type digits, Back or Done closes,
 * red = backspace. Typed text only ever goes into the page's field: it is never logged.
 */
(function () {
  'use strict';
  if (location.protocol !== 'https:' || window.__spxKeyboard) return;

  var TEXT_TYPES = /^(text|email|password|search|tel|url|number|)$/;
  var LAYOUTS = {
    lower: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
      ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', '@'],
      ['SHIFT', 'z', 'x', 'c', 'v', 'b', 'n', 'm', '.', '-'],
      ['SYM', '_', 'SPACE', 'BKSP', 'CLEAR', 'DONE']
    ],
    sym: [
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
      ['!', '@', '#', '$', '%', '^', '&', '*', '(', ')'],
      ['-', '_', '=', '+', '[', ']', '{', '}', '\\', '|'],
      [';', ':', "'", '"', ',', '.', '<', '>', '/', '?'],
      ['ABC', '~', '`', 'SPACE', 'BKSP', 'DONE']
    ]
  };
  var LABELS = { SHIFT: '⇧ Shift', SYM: '#+=', ABC: 'ABC', SPACE: 'Space', BKSP: '⌫ Delete', CLEAR: 'Clear', DONE: 'Done' };
  var SPANS = { SPACE: 3, DONE: 2, BKSP: 2, CLEAR: 1, SHIFT: 1, SYM: 1, ABC: 1 };

  var state = { open: false, input: null, layout: 'lower', shift: false, row: 1, col: 0, swallowUp: false };
  var panel = null, display = null, grid = null, labelEl = null;

  var css = document.createElement('style');
  css.textContent =
    '#spx-kb{position:fixed;left:0;right:0;bottom:0;z-index:2147483646;background:#101820;border-top:3px solid #3ea0ff;' +
    'padding:18px 60px 26px;font-family:sans-serif;color:#e8eef6;box-shadow:0 -10px 40px rgba(0,0,0,.6)}' +
    '#spx-kb .spx-kb-top{display:flex;align-items:center;margin-bottom:14px}' +
    '#spx-kb .spx-kb-label{font-size:24px;opacity:.75;min-width:220px}' +
    '#spx-kb .spx-kb-value{flex:1;font-size:34px;background:#fff;color:#111;border-radius:8px;padding:10px 16px;min-height:44px;' +
    'white-space:pre;overflow:hidden}' +
    '#spx-kb .spx-kb-hint{font-size:20px;opacity:.6;margin-left:20px}' +
    '#spx-kb .spx-kb-row{display:flex;margin:6px 0}' +
    '#spx-kb .spx-kb-key{flex:1;margin:0 5px;height:64px;line-height:64px;text-align:center;font-size:30px;background:#2a3542;' +
    'border-radius:8px;border:3px solid transparent}' +
    '#spx-kb .spx-kb-key.spx-wide{font-size:24px}' +
    '#spx-kb .spx-kb-key.spx-on{border-color:#3ea0ff;background:#3ea0ff;color:#fff}' +
    '#spx-kb .spx-kb-key.spx-active{background:#46607d}';
  (document.head || document.documentElement).appendChild(css);

  function isTextInput(el) {
    if (!el || el.disabled || el.readOnly) return false;
    if (el.tagName === 'TEXTAREA') return true;
    return el.tagName === 'INPUT' && TEXT_TYPES.test((el.getAttribute('type') || '').toLowerCase());
  }

  function fieldLabel(el) {
    var t = '';
    if (el.labels && el.labels.length) t = el.labels[0].textContent;
    t = t || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.name || el.type || 'Text';
    return t.replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  function nativeSet(el, v) {
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v);
  }
  function fire(el, type) {
    var ev = document.createEvent('Event');
    ev.initEvent(type, true, false);
    el.dispatchEvent(ev);
  }

  function currentRows() {
    var rows = LAYOUTS[state.layout];
    if (state.layout === 'lower' && state.shift) {
      rows = rows.map(function (r) { return r.map(function (k) { return k.length === 1 ? k.toUpperCase() : k; }); });
    }
    return rows;
  }

  function render() {
    var rows = currentRows();
    grid.innerHTML = '';
    rows.forEach(function (row, ri) {
      var rowEl = document.createElement('div');
      rowEl.className = 'spx-kb-row';
      row.forEach(function (k, ci) {
        var key = document.createElement('div');
        key.className = 'spx-kb-key' + (LABELS[k] ? ' spx-wide' : '') +
          (ri === state.row && ci === state.col ? ' spx-on' : '') + (k === 'SHIFT' && state.shift ? ' spx-active' : '');
        key.style.flex = String(SPANS[k] || 1);
        key.textContent = LABELS[k] || k;
        rowEl.appendChild(key);
      });
      grid.appendChild(rowEl);
    });
    var v = state.input ? state.input.value : '';
    var isPw = state.input && (state.input.getAttribute('type') || '').toLowerCase() === 'password';
    display.textContent = (isPw ? new Array(v.length + 1).join('•') : v) + '│';
    labelEl.textContent = state.input ? fieldLabel(state.input) : '';
  }

  function build() {
    panel = document.createElement('div');
    panel.id = 'spx-kb';
    var top = document.createElement('div');
    top.className = 'spx-kb-top';
    labelEl = document.createElement('div');
    labelEl.className = 'spx-kb-label';
    display = document.createElement('div');
    display.className = 'spx-kb-value';
    var hint = document.createElement('div');
    hint.className = 'spx-kb-hint';
    hint.textContent = 'Back = done · Red = delete';
    top.appendChild(labelEl);
    top.appendChild(display);
    top.appendChild(hint);
    grid = document.createElement('div');
    panel.appendChild(top);
    panel.appendChild(grid);
  }

  function open(el) {
    if (!panel) build();
    state.open = true;
    state.input = el;
    state.layout = 'lower';
    state.shift = false;
    state.row = 1;
    state.col = 0;
    document.documentElement.appendChild(panel);   // outside <body>, so page zoom doesn't scale it
    try { el.focus(); } catch (e) { /* ignore */ }
    render();
    if (window.__spx) window.__spx.logf('keyboard opened for', fieldLabel(el));
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    var el = state.input;
    state.input = null;
    if (el) { fire(el, 'change'); try { el.focus(); } catch (e) { /* ignore */ } }
  }

  function type(text) {
    var el = state.input;
    if (!el) return;
    var v = el.value + text;
    if (el.maxLength > 0 && v.length > el.maxLength) return;
    nativeSet(el, v);
    fire(el, 'input');
    if (state.shift && state.layout === 'lower') state.shift = false;
    render();
  }
  function backspace() {
    var el = state.input;
    if (!el || !el.value) return;
    nativeSet(el, el.value.slice(0, -1));
    fire(el, 'input');
    render();
  }

  function press() {
    var k = currentRows()[state.row][state.col];
    if (k === 'DONE') return close();
    if (k === 'BKSP') return backspace();
    if (k === 'SPACE') return type(' ');
    if (k === 'CLEAR') { nativeSet(state.input, ''); fire(state.input, 'input'); return render(); }
    if (k === 'SHIFT') { state.shift = !state.shift; return render(); }
    if (k === 'SYM') { state.layout = 'sym'; return render(); }
    if (k === 'ABC') { state.layout = 'lower'; return render(); }
    type(k);
  }

  // Move to the key in the next row whose centre is closest, so wide keys line up sensibly.
  function centres(row) {
    var keys = currentRows()[row], total = 0, x = 0;
    keys.forEach(function (k) { total += SPANS[k] || 1; });
    return keys.map(function (k) { var w = (SPANS[k] || 1) / total; var c = x + w / 2; x += w; return c; });
  }
  function move(dr, dc) {
    var rows = currentRows();
    if (dc) {
      state.col = (state.col + dc + rows[state.row].length) % rows[state.row].length;
    } else {
      var target = centres(state.row)[state.col];
      state.row = (state.row + dr + rows.length) % rows.length;
      var cs = centres(state.row), best = 0;
      cs.forEach(function (c, i) { if (Math.abs(c - target) < Math.abs(cs[best] - target)) best = i; });
      state.col = best;
    }
    render();
  }

  function swallow(e) { e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); }

  window.addEventListener('keydown', function (e) {
    var k = e.keyCode;
    if (!state.open) {
      // OK on a text field: open the keyboard instead of letting Enter submit the form.
      if (k === 13 && isTextInput(e.target)) { swallow(e); state.swallowUp = true; open(e.target); }
      return;
    }
    swallow(e);
    state.swallowUp = true;
    if (k === 37) move(0, -1);
    else if (k === 39) move(0, 1);
    else if (k === 38) move(-1, 0);
    else if (k === 40) move(1, 0);
    else if (k === 13) press();
    else if (k === 461 || k === 27 || k === 406) close();                 // Back, Esc, blue
    else if (k === 8 || k === 403) backspace();                           // Backspace, red
    else if (k >= 48 && k <= 57 && !e.shiftKey) type(String(k - 48));     // remote number buttons
    else if (e.key && e.key.length === 1) type(e.key);                    // a USB/Bluetooth keyboard
  }, true);
  ['keyup', 'keypress'].forEach(function (t) {
    window.addEventListener(t, function (e) {
      if (state.open || state.swallowUp) {
        swallow(e);
        if (t === 'keyup' && !state.open) state.swallowUp = false;
      }
    }, true);
  });

  // If the TV's own keyboard does appear (e.g. pointer click on a field), get out of its way.
  document.addEventListener('keyboardStateChange', function (e) {
    if (e && e.detail && e.detail.visibility) close();
  });

  window.__spxKeyboard = { open: open, close: close, isOpen: function () { return state.open; }, isTextInput: isTextInput };
})();
