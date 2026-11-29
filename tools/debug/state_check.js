(function(){
  try { var inj = angular.element(document.body).injector(); var $state = inj.get('$state'); var bs = inj.get('browserSupport');
    return JSON.stringify({ path: location.pathname + location.hash, state: $state.current && $state.current.name, params: JSON.stringify($state.params).slice(0, 400),
      unsupported: bs.isUnSupportedBrowser(), msg: bs.getMessage() && bs.getMessage().title }); }
  catch (e) { return 'err ' + e; }
})()
