(function(){ var v = document.querySelector('video'); if (!v) return 'no video';
  var b = []; for (var i = 0; i < v.buffered.length; i++) b.push(Math.round(v.buffered.start(i)) + '-' + Math.round(v.buffered.end(i)));
  var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
  return JSON.stringify({ paused: v.paused, ended: v.ended, rs: v.readyState, ns: v.networkState, err: v.error && v.error.code, t: Math.round(v.currentTime), buffered: b, size: v.videoWidth + 'x' + v.videoHeight,
    dropped: q ? q.droppedVideoFrames + '/' + q.totalVideoFrames : (v.webkitDroppedFrameCount + '/' + v.webkitDecodedFrameCount),
    overlay: Array.prototype.map.call(document.querySelectorAll('.player-controls [class*=error], .player-controls [class*=message], [class*=player-error], [class*=errorMessage]'), function(e){ return (e.innerText || '').replace(/\s+/g,' ').trim().slice(0, 80); }).filter(Boolean).slice(0, 3) }); })()
