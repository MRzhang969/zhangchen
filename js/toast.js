/* v1.139：通用确认弹窗与轻提示（全局可用，不依赖任何工具作用域） */
/* v1.210：轻提示换成卡片件：图标 + 进度条 + 关闭 + 悬停暂停 + 手机划走，最多同屏 3 条 */
(function(){
  var mask = document.getElementById("mcMask");
  var box  = mask ? mask.querySelector(".mc-box") : null;
  var tEl  = document.getElementById("mcTitle");
  var bEl  = document.getElementById("mcBody");
  var okEl = document.getElementById("mcOk");
  var ccEl = document.getElementById("mcCancel");
  var pending = null;
  var lastFocus = null;
  if (!mask) return;
  function finish(val){
    if (!pending) return;
    var r = pending; pending = null;
    mask.classList.remove("on");
    mask.setAttribute("aria-hidden", "true");
    document.body.classList.remove("mc-lock");
    if (lastFocus && lastFocus.focus) { try { lastFocus.focus(); } catch(e){} }
    r(val);
  }
  function onKey(e){
    if (!pending) return;
    if (e.key === "Escape" || e.key === "Esc"){ e.preventDefault(); finish(false); }
    if (e.key === "Enter" && document.activeElement !== ccEl){ e.preventDefault(); finish(true); }
  }
  if (okEl) okEl.addEventListener("click", function(){ finish(true); });
  if (ccEl) ccEl.addEventListener("click", function(){ finish(false); });
  mask.addEventListener("mousedown", function(e){ if (e.target === mask) finish(false); });
  document.addEventListener("keydown", onKey, true);

  /* opts: { title, text, ok, cancel, danger } → Promise<boolean> */
  window.mtConfirm = function(opts){
    opts = opts || {};
    if (pending){ var old = pending; pending = null; mask.classList.remove("on"); document.body.classList.remove("mc-lock"); old(false); }
    return new Promise(function(resolve){
      pending = resolve;
      lastFocus = document.activeElement;
      tEl.textContent = opts.title || "确认操作";
      bEl.textContent = opts.text || "";
      okEl.textContent = opts.ok || "确定";
      ccEl.textContent = opts.cancel || "取消";
      okEl.classList.toggle("danger", !!opts.danger);
      mask.setAttribute("aria-hidden", "false");
      mask.classList.add("on");
      document.body.classList.add("mc-lock");
      setTimeout(function(){ try { box.focus(); } catch(e){} }, 30);
    });
  };
})();

/* 轻提示，替代原生 alert；isErr 传 true 显示红底 */
(function(){
  var MAX = 3;
  var stack = null;
  var list = [];
  var reduced = false;
  try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch(e){}

  var ICON_OK  = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.5 4 4 8-9"/></svg>';
  var ICON_ERR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6.5v7"/><path d="M12 17.2v.4"/></svg>';
  var ICON_X   = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';

  function ensureStack(){
    if (stack && stack.parentNode) return stack;
    stack = document.getElementById("mcTipStack");
    if (!stack){
      stack = document.createElement("div");
      stack.id = "mcTipStack";
      stack.className = "mc-tip-stack";
      stack.setAttribute("aria-live", "polite");
      document.body.appendChild(stack);
    }
    return stack;
  }
  /* 还在屏上的条目元素：排除已脱离排版流正在退场的那条 */
  function liveEls(){
    return Array.prototype.slice.call(stack.children).filter(function(e){
      return e.style.position !== "absolute" && !e.classList.contains("out");
    });
  }
  function topsOf(els){
    var m = new Map();
    els.forEach(function(e){ m.set(e, e.getBoundingClientRect().top); });
    return m;
  }
  /* 去掉一条之后，其余各条从旧位置滑下来，不会先掉一格再弹回来 */
  function slide(els, tops){
    els.forEach(function(e){
      if (!tops.has(e)) return;
      var d = tops.get(e) - e.getBoundingClientRect().top;
      if (!d) return;
      e.style.transition = "none";
      e.style.transform = "translateY(" + d + "px)";
      requestAnimationFrame(function(){ e.style.transition = ""; e.style.transform = "translateY(0px)"; });
    });
  }

  /* 按字数算停留：短句约 2.4 秒，长句最长 5.6 秒；错误多给 0.7 秒 */
  function lifeOf(text, isErr){
    var ms = 2100 + String(text || "").length * 55;
    if (isErr) ms += 700;
    return Math.max(2400, Math.min(5600, ms));
  }
  function schedule(item, ms){
    item.left = (ms == null ? item.left : ms);
    item.t0 = Date.now();
    clearTimeout(item.tm);
    item.tm = setTimeout(function(){ dismiss(item); }, item.left);
  }
  function pause(item){
    if (!item || item.gone || item.paused) return;
    item.paused = true;
    clearTimeout(item.tm);
    item.left = Math.max(600, item.left - (Date.now() - item.t0));
    item.el.classList.add("is-paused");
  }
  function resume(item){
    if (!item || item.gone || !item.paused) return;
    item.paused = false;
    item.el.classList.remove("is-paused");
    schedule(item, item.left);
  }
  function dismiss(item, quiet){
    if (!item || item.gone) return;
    item.gone = true;
    clearTimeout(item.tm);
    var i = list.indexOf(item);
    if (i > -1) list.splice(i, 1);

    var el = item.el;
    if (!el || !el.parentNode) return;

    var others = liveEls().filter(function(e){ return e !== el; });
    var tops = topsOf(others);

    /* 退场那条脱离排版流、原地淡出，后面的同时补位 */
    var top = el.offsetTop, w = el.offsetWidth, h = el.offsetHeight;
    el.style.position = "absolute";
    el.style.left = "50%";
    el.style.top = top + "px";
    el.style.width = w + "px";
    el.style.height = h + "px";
    el.style.marginLeft = (-w / 2) + "px";
    el.style.pointerEvents = "none";
    el.classList.add("out");

    if (!quiet) slide(others, tops);
    setTimeout(function(){ if (el.parentNode) el.parentNode.removeChild(el); }, 240);
  }

  window.mtToast = function(msg, isErr){
    var text = String(msg == null ? "" : msg);
    var err  = !!isErr;
    var st = ensureStack();

    /* 同一句话还在屏幕上时不重复弹、也不续时间；等它消失后再点才会重新弹 */
    for (var k = 0; k < list.length; k++){
      var it = list[k];
      if (!it.gone && it.text === text && it.isErr === err) return it;
    }

    var ms = lifeOf(text, err);
    var prev = liveEls();
    var tops = topsOf(prev);

    /* 最多同屏 3 条：第 4 条进来，最早那条静默脱离排版流淡出 */
    if (list.length >= MAX){ var oldest = list[list.length - 1]; if (oldest) dismiss(oldest, true); }

    var el = document.createElement("div");
    el.className = "mc-tip" + (err ? " is-err" : "");
    el.setAttribute("role", err ? "alert" : "status");
    el.innerHTML =
      '<span class="mc-tip-ic" aria-hidden="true">' + (err ? ICON_ERR : ICON_OK) + '</span>' +
      '<span class="mc-tip-tx"></span>' +
      '<button type="button" class="mc-tip-x" aria-label="关闭">' + ICON_X + '</button>' +
      '<span class="mc-tip-pb" aria-hidden="true"><i style="animation-duration:' + ms + 'ms"></i></span>';
    el.querySelector(".mc-tip-tx").textContent = text;

    var item = { el: el, text: text, isErr: err, total: ms, left: ms, t0: 0, tm: null, paused: false, gone: false };

    el.querySelector(".mc-tip-x").addEventListener("click", function(e){ e.stopPropagation(); dismiss(item); });
    el.addEventListener("mouseenter", function(){ pause(item); });
    el.addEventListener("mouseleave", function(){ resume(item); });
    el.addEventListener("touchstart", function(){ pause(item); }, { passive: true });
    el.addEventListener("touchend", function(){ resume(item); }, { passive: true });
    el.addEventListener("touchcancel", function(){ resume(item); }, { passive: true });

    if (!reduced){
      var sx = 0, sy = 0, dx = 0, dragging = false;
      el.addEventListener("pointerdown", function(e){
        /* 划走只给手指和笔：鼠标拖动不算，避免桌面端误触 */
        if (e.pointerType === "mouse") return;
        if (e.target.closest(".mc-tip-x")) return;
        dragging = true; sx = e.clientX; sy = e.clientY; dx = 0;
        el.classList.add("is-drag");
        pause(item);
      });
      el.addEventListener("pointermove", function(e){
        if (!dragging) return;
        dx = e.clientX - sx;
        if (Math.abs(e.clientY - sy) > 30){
          dragging = false; el.classList.remove("is-drag");
          el.style.transform = "translateY(0px)";
          resume(item); return;
        }
        el.style.transform = "translateX(" + dx + "px)";
        el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / 160));
      });
      function endDrag(){
        if (!dragging) return;
        dragging = false;
        el.classList.remove("is-drag");
        if (Math.abs(dx) > 70){ dismiss(item); return; }
        el.style.transform = "translateY(0px)";
        el.style.opacity = "";
        resume(item);
      }
      el.addEventListener("pointerup", endDrag);
      el.addEventListener("pointercancel", endDrag);
    }

    list.unshift(item);
    st.appendChild(el);

    /* 旧条从原位置平滑上移，给新条让位 */
    slide(prev, tops);

    /* 入场：从下面 10px 浮上来 */
    el.style.transition = "none";
    el.style.transform = "translateY(10px)";
    el.style.opacity = "0";
    requestAnimationFrame(function(){
      el.style.transition = "";
      el.style.opacity = "1";
      el.style.transform = "translateY(0px)";
    });
    schedule(item, ms);
    return item;
  };
})();
