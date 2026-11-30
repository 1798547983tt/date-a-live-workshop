(function () {
  var btn = document.getElementById('close');
  if (btn) btn.addEventListener('click', function () { window.close(); });
  if (document.body.dataset.ok === '1') {
    setTimeout(function () { window.close(); }, 1200);
  }
})();
