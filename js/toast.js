/* v1.139：通用确认弹窗与轻提示（全局可用，不依赖任何工具作用域） */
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

  /* 轻提示，替代原生 alert；isErr 传 true 显示红底 */
  window.mtToast = function(msg, isErr){
    var d = document.createElement("div");
    d.className = "mc-tip" + (isErr ? " is-err" : "");
    d.textContent = String(msg == null ? "" : msg);
    var stack = document.getElementById("mcTipStack");
    if (!stack){ stack = document.createElement("div"); stack.id = "mcTipStack"; stack.className = "mc-tip-stack"; document.body.appendChild(stack); }
    stack.appendChild(d);
    requestAnimationFrame(function(){ d.classList.add("on"); });
    setTimeout(function(){ d.classList.remove("on"); }, 1900);
    setTimeout(function(){ if (d.parentNode) d.parentNode.removeChild(d); }, 2400);
  };
})();
