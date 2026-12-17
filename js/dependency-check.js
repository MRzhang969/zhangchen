/* ===== 依赖自检（独立脚本，不干预任何业务逻辑；不需要可整段删除） ===== */
(function () {
  function check() {
    if (typeof XLSX === "undefined" || !XLSX || typeof XLSX.read !== "function") {
      if (document.getElementById("depWarnBox")) return;
      var box = document.createElement("div");
      box.id = "depWarnBox";
      box.style.cssText = "position:fixed;left:16px;right:16px;bottom:16px;z-index:var(--z-tip-bottom);" +
        "background:#fff8e1;border:1px solid #ffe08a;color:#7a5b00;padding:12px 14px;" +
        "border-radius:8px;font-size:12.5px;line-height:1.8;box-shadow:0 6px 20px rgba(0,0,0,.12)";
      box.innerHTML = "<b>Excel 解析库未加载</b><br>" +
        "此时拖拽 / 导入表格一定会提示「表格解析失败」。<br>" +
        "请确认 <code>vendor/xlsx.full.min.js</code> 与本文件在同一目录（保持相对路径 ./vendor/），然后刷新页面。";
      document.body.appendChild(box);
    }
  }
  if (document.readyState === "complete") check();
  else window.addEventListener("load", check);
})();
