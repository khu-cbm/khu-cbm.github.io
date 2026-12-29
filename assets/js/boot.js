/* 항상 최신 버전의 스크립트·스타일을 불러옵니다.
   페이지(HTML)가 브라우저에 저장돼 있어도 version.json 을 새로 확인해서 최신 파일을 씁니다. */
(function () {
  var me = document.currentScript;
  var base = (me && me.getAttribute('data-base')) || '';
  var built = (me && me.getAttribute('data-build')) || '';
  function load(src, cb) {
    var s = document.createElement('script');
    s.src = src; s.onload = cb || null; s.onerror = cb || null;
    document.head.appendChild(s);
  }
  function start(v) {
    if (v && v !== built) {   // 저장된 페이지보다 새 버전이 있으면 최신 스타일도 덧씌움
      var l = document.createElement('link');
      l.rel = 'stylesheet'; l.href = base + '/assets/css/style.css?v=' + v;
      document.head.appendChild(l);
    }
    var q = '?v=' + (v || built);
    load(base + '/assets/js/config.js' + q, function () {
      load(base + '/assets/js/vendor/supabase.js', function () {
        load(base + '/assets/js/lab.js' + q);
      });
    });
  }
  fetch(base + '/version.json?t=' + Date.now(), { cache: 'no-store' })
    .then(function (r) { return r.ok ? r.json() : {}; })
    .then(function (d) { start(String(d.v || '')); })
    .catch(function () { start(''); });
})();
