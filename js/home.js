/* 首页入场（v1.211）：标题逐字上浮 → 副标题 → 按钮接力。
   每次切到首页都重播一遍；减少动效模式下直接静态呈现。 */
(function () {
  var reduced = false;
  try { reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
  var timer = null;

  function play() {
    if (reduced) return;
    var view = document.getElementById('view-home');
    if (!view || view.hidden) return;
    var hero = view.querySelector('.hm-hero');
    if (!hero) return;
    /* 先摘掉触发类并强制回流，再挂回去：同一套动画才能从头跑，不是接着上次的状态 */
    clearTimeout(timer);
    hero.classList.remove('is-go');
    void hero.offsetWidth;
    hero.classList.add('is-go');
    timer = setTimeout(function () { hero.classList.remove('is-go'); }, 2200);
  }

  window.addEventListener('hashchange', function () { setTimeout(play, 0); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', play);
  else play();
})();
