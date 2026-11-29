(function(){ var p = Array.prototype.slice.call(document.querySelectorAll('input[type=password], input[name*=pass i], input[id*=pass i]'));
  var revealed = Array.prototype.some.call(document.querySelectorAll('input'), function(i){ return /pass/i.test((i.name || '') + (i.id || '') + (i.getAttribute('aria-label') || '')) && i.type !== 'password'; });
  return JSON.stringify({ passwordFields: p.length, allEmpty: p.every(function(x){ return x.value.length === 0; }), revealedPasswordField: revealed }); })()
