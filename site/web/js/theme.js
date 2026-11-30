// 首帧无闪烁主题初始化：默认采用与【约战·开场建档】同源的宣纸暖白昼色（parchment），支持随时切换星夜深色（dark）。
(function () {
  var key = 'dalcygf-theme';
  var saved = '';
  try {
    saved = localStorage.getItem(key) || '';
  } catch (e) {}
  var theme = saved === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = theme;
  window.__dalToggleTheme = function () {
    var next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(key, next);
    } catch (e) {}
    return next;
  };
})();
