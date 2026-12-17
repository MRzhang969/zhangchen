/* v1.131：弹窗交互统一 —— ESC 关闭 / 点击遮罩空白关闭 / 背景滚动锁定 */
(function(){
  var WORDS = /^(取消|关闭|返回|知道了)$/;
  function closeBtnOf(mask){
    var btns = [].slice.call(mask.querySelectorAll("button"));
    var cand = btns.filter(function(b){
      var t = (b.textContent || "").replace(/\s+/g, "").trim();
      return WORDS.test(t) && b.offsetParent !== null && !b.disabled;
    });
    return cand.length ? cand[cand.length - 1] : null;
  }
  function closeMaskEl(mask){
    var b = closeBtnOf(mask);
    if (b){ b.click(); return; }
    var dlg = mask.querySelector(".t-modal");
    if (dlg){
      dlg.classList.remove("is-open");
      dlg.classList.add("is-closing");
      setTimeout(function(){ mask.classList.remove("is-show"); dlg.classList.remove("is-closing"); }, 150);
      return;
    }
    if (mask.classList.contains("open")) mask.classList.remove("open");
    mask.classList.remove("is-show");
  }
  function openMasks(){
    return [].slice.call(document.querySelectorAll(".modal-mask.is-show, .mt-mask.open"));
  }
  function syncLock(){
    document.body.classList.toggle("modal-open", openMasks().length > 0);
  }
  document.addEventListener("click", function(e){
    var t = e.target;
    if (t && t.classList && (t.classList.contains("modal-mask") || t.classList.contains("mt-mask")) &&
        (t.classList.contains("is-show") || t.classList.contains("open"))) closeMaskEl(t);
  }, true);
  document.addEventListener("keydown", function(e){
    if (e.key !== "Escape" && e.key !== "Esc") return;
    var list = openMasks();
    if (!list.length) return;
    e.preventDefault();
    closeMaskEl(list[list.length - 1]);
  });
  var mo = typeof MutationObserver !== "undefined" ? new MutationObserver(syncLock) : null;
  var all = [].slice.call(document.querySelectorAll(".modal-mask, .mt-mask"));
  all.forEach(function(m){ if (mo) mo.observe(m, { attributes: true, attributeFilter: ["class"] }); });
  syncLock();
  window.__maskSync = syncLock;
})();
