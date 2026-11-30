(async function () {
  var h = new URLSearchParams(location.search).get('h') || '';
  var title = document.getElementById('title');
  var msg = document.getElementById('msg');
  if (!h) {
    title.textContent = '缺少登录参数';
    msg.textContent = '请关闭此页，返回创意工坊重新点击登录。';
    return;
  }
  for (var i = 0; i < 6; i++) {
    try {
      var res = await fetch('/api/auth/handoff/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: h }),
      });
      var data = await res.json();
      if (res.ok && data.url) {
        location.replace(data.url);
        return;
      }
      if (data.error === 'handoff-not-ready' && i < 5) {
        await new Promise(function (r) { setTimeout(r, 350); });
        continue;
      }
      title.textContent = '无法发起登录';
      msg.textContent = data.message || '请返回创意工坊重试。';
      return;
    } catch (_) {
      await new Promise(function (r) { setTimeout(r, 400); });
    }
  }
  title.textContent = '连接超时';
  msg.textContent = '请检查网络后返回创意工坊重试。';
})();
