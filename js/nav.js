/* ===== v1.77 导航增强（v1.119 重写）=====
   1. 不劫持任何点击，路由交给原生 a 标签
   2. 下划线改为 .site-link 的 ::after，画在链接盒内部：
      不再由 JS 量取文字宽度，字体/缩放/字距怎么变都不会错位
   3. 这里只保留滚动阴影与「入场动画只播一次」 */
(function () {
  var nav = document.querySelector('.site-nav');
  if (!nav) return;

  function onScroll() {
    nav.classList.toggle('is-scrolled', window.scrollY > 8);
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  /* 首屏入场动画约 0.5s 播完后打标记，之后路由切换不再重播 */
  function steady() {
    nav.classList.add('nav-steady');
    document.documentElement.classList.add('calm-table');
  }
  setTimeout(steady, 560);
})();
