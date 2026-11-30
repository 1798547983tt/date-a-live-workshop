// 首屏同步主题锁定（默认深色，杜绝闪白）。
(function () {
  var KEY = 'dalcygf-theme';
  function get() {
    try {
      return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark';
    } catch (_) {
      return 'dark';
    }
  }
  function apply(mode) {
    var t = mode === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.style.colorScheme = t;
    return t;
  }
  apply(get());
  window.dalTheme = {
    get: get,
    set: function (mode) {
      var t = apply(mode);
      try {
        localStorage.setItem(KEY, t);
      } catch (_) {}
      return t;
    },
  };
})();
