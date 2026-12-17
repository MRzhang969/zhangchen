/* 首页入场：整页刷新播放一次；hash 切回首页时重播 */
(function () {
  function replay() {
    var view = document.getElementById('view-home');
    if (!view || view.hidden) return;
    var hero = view.querySelector('.hm-hero');
    if (!hero) return;
    hero.style.animation = 'none';
    void hero.offsetWidth;
    hero.style.animation = '';
  }
  window.addEventListener('hashchange', function () {
    setTimeout(replay, 0);
  });
})();
