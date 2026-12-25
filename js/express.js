/* 关于空 catch（v1.228 约定）：只放行「读旧值 / 清理缓存 / 兼容旧版」这类失败确实无所谓的地方；
   保存、云端同步、文件解析这三条链路不允许静默，必须 console.error + 用户可见提示。 */
/* ===== 快递月结（独立作用域，不污染台账） ===== */
(function(){

var ST_DEPT = "bill_dept_cfg_v5";
var ST_MAP = "bill_manual_map_v5";

var billRaw = [];
var fieldState = { bill: {}, roster: {} };
var rosterRaw = [];
var rosterMap = {};
var rosterByName = {};
var rosterByWay = {};
var validRows = [];
var unmatchRows = [];
var excludedRows = [];
var sumRows = [];
var TAX_RATE = 0.06;
var TAX_RATE_TEXT = "6%";
function netOf(total) { return (Number(total || 0) / (1 + TAX_RATE)).toFixed(2); }
var collectRows = [];
var curTab = "sum";
var editingIdx = -1;
var keyword = "";

function q(s) { return document.querySelector(s); }
/* v1.228：结果表里少数单元格是组件（部门下拉、操作按钮、状态标签），其余全是导入的数据。
   原来靠「以 < 开头就当 HTML」来区分，等于把 Excel 里的姓名当代码执行——
   现在组件一律用 H() 包一层，数据无论长什么样都只走 textContent。 */
function H(html) { return { __html: String(html) }; }

function esc(s) {
  if (s === undefined || s === null) return "";
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/* ---------- 部门 ---------- */
function defaultDepts() {
  return [];
}
/* 一条部门记录三个字段：code 核算组织编码、admin 行政组织名称（花名册匹配键）、acct 核算组织名称（汇总输出） */
function normDeptItem(it) {
  if (typeof it === "string") { var str = String(it).trim(); return { code: "", admin: str, acct: str, name: str }; }
  var code = String(it.code || "").trim();
  var admin = String(it.admin || it.adminName || it.name || "").trim();
  var acct = String(it.acct || it.acctName || it.name || "").trim();
  var out = acct || admin;
  return { code: code, admin: admin, acct: out, name: out };
}
function loadDept() {
  try {
    var s = localStorage.getItem(ST_DEPT);
    if (!s) return defaultDepts();
    var arr = JSON.parse(s);
    if (!arr || !arr.length) return defaultDepts();
    return arr.map(normDeptItem);
  } catch (e) { return defaultDepts(); }
}
function saveDept(arr) { if (!mtSafeSet(ST_DEPT, JSON.stringify(arr))) return false; mtCloudPush(ST_DEPT); deptCntCache = null; return true; }
/* 行政组织名称归一：去首尾斜杠、合并连续斜杠、去掉斜杠两侧空格，只用于比对，不改输出 */
function normDeptPath(v) {
  var t = String(v === undefined || v === null ? "" : v).trim();
  if (!t) return "";
  t = t.replace(/\s*\/\s*/g, "/");
  t = t.replace(/\/+/g, "/");
  t = t.replace(/^\/+/, "").replace(/\/+$/, "");
  return t;
}
function findDeptByValue(v) {
  var raw = String(v === undefined || v === null ? "" : v).trim();
  var val = normDeptPath(raw);
  if (!val) return null;
  var list = loadDept();
  var i;
  /* 花名册给的是「行政组织名称」（完整路径），先按 admin 完全相等匹配；
     再按 acct（核算组织名称）兜底；最后按编码兜底（人员映射与旧数据） */
  for (i = 0; i < list.length; i++) if (list[i].admin && normDeptPath(list[i].admin) === val) return list[i];
  for (i = 0; i < list.length; i++) if (list[i].acct && normDeptPath(list[i].acct) === val) return list[i];
  for (i = 0; i < list.length; i++) if (list[i].code && String(list[i].code).trim() === raw) return list[i];
  return null;
}
/* 路径按「/」拆成层级数组，忽略首尾与连续斜杠、空格 */
function deptPathSegs(v) {
  return String(v === undefined || v === null ? "" : v)
    .split("/").map(function (s) { return deepClean(s); }).filter(Boolean);
}

/* 逐级截头匹配：先用完整路径，再依次砍掉最前面一级，用剩余路径去比对映射路径的末尾。
   例：一级单位/二级中心/三级部门/四级小组
   → 二级中心/三级部门/四级小组
   → 三级部门/四级小组（最后一轮保留两级，不再往下砍，避免只按单个组名乱配）
   返回 { dept, dropped, ambiguous }：dropped 表示砍掉了几级 */
function findDeptByPath(v) {
  var raw = deepClean(v);
  if (!raw) return null;
  var exact = findDeptByValue(raw);
  if (exact) return { dept: exact, dropped: 0, tried: [normDeptPath(raw)] };

  var segs = deptPathSegs(raw);
  if (!segs.length) return null;
  var list = loadDept(), idx = [], tried = [];
  list.forEach(function (d) {
    var a = deptPathSegs(d.admin);
    if (a.length) idx.push({ d: d, segs: a });
  });

  var k, cand, hits, i, dropped;
  for (k = segs.length; k >= 2; k--) {
    dropped = segs.length - k;
    cand = segs.slice(dropped).join("/").toLowerCase();
    tried.push(segs.slice(dropped).join("/"));
    hits = [];
    for (i = 0; i < idx.length; i++) {
      var tail = idx[i].segs.slice(Math.max(0, idx[i].segs.length - k)).join("/").toLowerCase();
      if (tail === cand) hits.push(idx[i].d);
    }
    if (hits.length) {
      var samePath = hits.every(function (x) { return normDeptPath(x.admin) === normDeptPath(hits[0].admin); });
      if (hits.length === 1 || samePath) return { dept: hits[0], dropped: dropped, tried: tried };
      return { dept: null, dropped: dropped, ambiguous: hits, tried: tried };
    }
  }
  return { dept: null, dropped: 0, ambiguous: null, tried: tried };
}

/* 匹配日志：控制台能看到每一轮试过的路径，方便核对哪一级命中的 */
function logDeptMatchHit(name, raw, hit) {
  try {
    if (window.MT_DEBUG) console.log("[部门匹配] " + (name || "") + " 原始：「" + normDeptPath(deepClean(raw)) + "」→ 砍掉 " + hit.dropped +
      " 级后命中「" + normDeptPath(deepClean(hit.dept.admin)) + "」（试过：" + (hit.tried || []).join(" → ") + "）");
  } catch (e) {}
}
function logDeptMatchFail(name, raw, hit) {
  try {
    var amb = hit && hit.ambiguous ? "多条同后缀：" + hit.ambiguous.map(function (x) { return normDeptPath(x.admin); }).join(" / ") : "";
    if (window.MT_DEBUG) console.log("[部门匹配] " + (name || "") + " 原始：「" + normDeptPath(deepClean(raw)) + "」未找到部门，" + amb +
      "（试过：" + ((hit && hit.tried) || []).join(" → ") + "）");
  } catch (e) {}
}

var deptKw = "";
var mapKw = "";
function onDeptSearch(v) { deptKw = String(v || "").trim(); renderDept(); }
function onMapSearch(v) { mapKw = String(v || "").trim(); renderManual(); }

/* ===== v1.81：设置内三张表固定只露 6 行，其余在容器内滚动 ===== */
function clampRows6(sel, maxRows) {
  var n = maxRows || 6;
  var wrap = q(sel);
  if (!wrap) return;
  var tb = wrap.querySelector("tbody");
  if (!tb) return;
  var rows = tb.rows || [];
  if (rows.length <= n) {
    wrap.style.maxHeight = "";
    wrap.classList.remove("has-more");
    return;
  }
  var headRow = wrap.querySelector("thead tr");
  var headH = headRow ? headRow.getBoundingClientRect().height : 0;
  if (!headH) return; /* 页签未显示时量不到高度，等切过来再算 */
  /* 直接量「表头 + 前 n 行」的底部位置，比按行高累加更准，最后一行不会被切一半 */
  var wrapTop = wrap.getBoundingClientRect().top;
  var keep = rows[Math.min(n, rows.length) - 1];
  var limit = keep.getBoundingClientRect().bottom - wrapTop;
  if (!(limit > 0)) return;
  wrap.style.maxHeight = Math.ceil(limit + 1) + "px";
  wrap.classList.add("has-more");
}
function clampAllRows6() {
  clampRows6("#deptScroll");
  clampRows6("#manualScroll");
  /* 人员类型表预留 7 行，所以按 7 行夹 */
  clampRows6("#rulesScroll", SET_RULES_MIN_ROWS);
}
var clampRows6Timer = null;
window.addEventListener("resize", function () {
  if (clampRows6Timer) clearTimeout(clampRows6Timer);
  clampRows6Timer = setTimeout(function () {
    clampAllRows6();
    var ms = q("#modalSettings");
    if (maskOn(ms)) reflowSetBody();
  }, 120);
});

function renderDept() {
  var list = loadDept();
  var tb = q("#deptTbody");
  tb.innerHTML = "";
  if (!list.length) {
    tb.innerHTML = '<tr><td colspan="4" class="muted">暂无部门，请先添加映射或导入映射</td></tr>';
    var et = q("#deptSearchTip");
    if (et) et.textContent = "共 0 条";
    fillTableRows("#deptTbody", SET_TABLE_MIN_ROWS);
    clampRows6("#deptScroll");
    return;
  }
  var showed = 0;
  list.forEach(function (d, i) {
    if (deptKw) {
      var hay = nzKey(d.code) + " " + nzKey(d.admin) + " " + nzKey(d.acct) + " " + nzKey(d.name);
      if (hay.indexOf(nzKey(deptKw)) < 0) return;
    }
    showed++;
    var tr = document.createElement("tr");
    if (i === editingIdx) tr.className = "row-editing";
    tr.innerHTML = "<td>" + esc(d.code) + "</td><td>" + esc(d.admin) + "</td><td>" + esc(d.acct) + "</td>" +
      '<td><button class="btn-mini info" onclick="EXPRESS.editDept(' + i + ')">编辑</button> ' +
      '<button class="btn-mini danger" onclick="EXPRESS.delDept(' + i + ')">删除</button></td>';
    tb.appendChild(tr);
  });
  if (!showed) tb.innerHTML = '<tr><td colspan="4" class="muted">没有匹配的部门，换个关键词试试</td></tr>';
  var tip = q("#deptSearchTip");
  if (tip) tip.textContent = deptKw ? ("共 " + list.length + " 条，筛出 " + showed + " 条") : ("共 " + list.length + " 条");
  fillTableRows("#deptTbody", SET_TABLE_MIN_ROWS);
  clampRows6("#deptScroll");
}
function editDept(i) {
  var list = loadDept(); var d = list[i]; if (!d) return;
  editingIdx = i;
  q("#inpDeptCode").value = d.code;
  q("#inpDeptAdmin").value = d.admin;
  q("#inpDeptAcct").value = d.acct;
  q("#btnDeptSave").textContent = "保存修改";
  q("#btnDeptSave").className = "success btn-mini";
  renderDept();
  var box = q("#inpDeptCode");
  if (box && box.scrollIntoView) {
    try { box.scrollIntoView({block: "nearest", behavior: "smooth"}); } catch (e) { box.scrollIntoView(); }
    try { box.focus({preventScroll: true}); } catch (e) {}
  }
  toast("已载入：" + d.acct);
}
function resetDeptInput() {
  editingIdx = -1;
  q("#inpDeptCode").value = "";
  q("#inpDeptAdmin").value = "";
  q("#inpDeptAcct").value = "";
  q("#btnDeptSave").textContent = "添加映射";
  q("#btnDeptSave").className = "primary btn-mini";
}
function saveDeptItem() {
  var code = q("#inpDeptCode").value.trim();
  var admin = normDeptPath(q("#inpDeptAdmin").value);
  var acct = normDeptPath(q("#inpDeptAcct").value);
  if (!code) { toast("请填写核算组织编码"); return; }
  if (!admin) { toast("请填写行政组织名称"); return; }
  if (!acct) acct = admin;
  var list = loadDept();
  for (var i = 0; i < list.length; i++) {
    if (i === editingIdx) continue;
    /* 核算组织编码允许多条共用（多个分部门归同一个核算组织），只有行政组织名称是唯一键 */
    if (normDeptPath(deepClean(list[i].admin)) === admin) {
      toast("名称重复：" + admin);
      return;
    }
  }
  var item = { code: code, admin: admin, acct: acct };
  if (editingIdx > -1) list[editingIdx] = item;
  else list.push(item);
  saveDept(list); resetDeptInput(); renderDept(); renderAll();
  toast("部门映射已保存");
}
async function delDept(i) {
  var list = loadDept();
  if (!(await mtConfirm({ title:"删除部门映射", text:"确认删除 " + list[i].code + " " + list[i].acct + " 这条部门映射？", ok:"删除", danger:true }))) return;
  list.splice(i, 1); saveDept(list); renderDept(); renderAll();
}

function toast(msg, isErr) {
  /* 全站统一提示：走 #mtToast 底部胶囊，避免一个产品两套反馈语言 */
  if (window.mtToast) { window.mtToast(msg, isErr); return; }
  var box = document.getElementById("mtToast");
  if (!box) return;
  box.textContent = msg;
  box.classList.add("on");
  setTimeout(function () { box.classList.remove("on"); }, 2400);
}

/* ---------- 设置弹窗 ---------- */
/* 快递月结弹窗统一走全局 .modal-mask 的 opacity 显隐：加 / 去 is-show 即可
   打开时去掉 inert（可交互），关闭时立刻加 inert（即使淡出还没播完也不可点、不可聚焦） */
function showMask(el) { if (!el) return; el.removeAttribute("inert"); el.classList.add("is-show"); }
function hideMask(el) { if (!el) return; el.classList.remove("is-show"); el.setAttribute("inert", ""); }
function maskOn(el) { return !!el && el.classList.contains("is-show"); }

function openSettings() {
  if (!mtAuthGuard()) return;
  /* 先打开遮罩，再渲染内容：渲染anything出错也不会出现「点了配置没反应」，
     错误会直接摆在面板里，而不是静默失败 */
  var ms = q("#modalSettings");
  showMask(ms);
  var body = q("#setBody");
  try {
    migrateRuleDefaults();
    renderDept(); renderManual(); syncFieldTip(); renderLayoutCfg();
    /* 三张表都先渲染一次再量高度：否则切到「人员类型」时表格才第一次渲染，
       量出来的容器高度会比打开时大一截，弹窗会跳 */
    renderRules();
    if (body) body.style.height = "0px";
    setPaneReady = false;
    fillAllPlaceholders();
    clampAllRows6();
    setTab(curSetTab || "dept");
  } catch (err) {
    console.error("[配置面板渲染失败]", err);
    if (body) {
      body.style.height = "auto";
      body.innerHTML = '<div style="padding:var(--space-5);font-size:var(--font-base);line-height:var(--lh-loose);">'
        + '<b>配置面板渲染出错</b><br>'
        + esc(String(err && err.message ? err.message : err))
        + '<br><span class="muted">数据还在，刷新页面后可重试；把这段文字发给我就能定位。</span></div>';
    }
  }
}
function closeSettings() {
  hideMask(q("#modalSettings"));
  resetDeptInput();
  resetMapDeptPick();
  if (typeof closeDeptPick === "function") closeDeptPick();
  setPaneReady = false;
}
var curSetTab = "dept";
var setPaneReady = false;
var SET_PANES = { dept: "#setPaneDept", manual: "#setPaneManual", fields: "#setPaneFields", rules: "#setPaneRules", backup: "#setPaneBackup" };

var SET_TABLE_MIN_ROWS = 6;
/* 人员类型规则表给 7 行预留框，其余两张表仍是 6 行 */
var SET_RULES_MIN_ROWS = 7;
/* 表格补占位行：数据不足 6 行时补空白行，行高与数据行一致，把预留框撑满 */
function fillTableRows(tbodySel, minRows) {
  var tb = q(tbodySel);
  if (!tb) return;
  /* 先记住真实行的行高：占位行要跟它一样高，表格框才是齐的 */
  var rowH = 0, real = 0, sumH = 0, tipRow = 0;
  Array.prototype.forEach.call(tb.rows, function (tr) {
    if (tr.classList.contains("ph-row")) return;
    /* 空态提示行（colspan 跨列）占 1 行，但不参与行高参考 */
    if (tr.cells.length === 1 && tr.cells[0].hasAttribute("colspan")) { tipRow = 1; return; }
    real++;
    sumH += tr.getBoundingClientRect().height;
  });
  if (real) rowH = Math.round(sumH / real);
  /* 清掉旧占位行 */
  Array.prototype.forEach.call(tb.querySelectorAll("tr.ph-row"), function (tr) {
    if (tr.parentNode) tr.parentNode.removeChild(tr);
  });
  var table = tb.closest ? tb.closest("table") : null;
  var cols = (table && table.tHead && table.tHead.rows[0]) ? table.tHead.rows[0].cells.length : 1;
  var need = minRows - real - tipRow;
  for (var i = 0; i < need; i++) {
    var tr = document.createElement("tr");
    tr.className = "ph-row";
    if (rowH > 0) tr.style.height = rowH + "px";
    var html = "";
    for (var c = 0; c < cols; c++) html += "<td>&nbsp;</td>";
    tr.innerHTML = html;
    tb.appendChild(tr);
  }
}
function fillAllPlaceholders() {
  fillTableRows("#deptTbody", SET_TABLE_MIN_ROWS);
  fillTableRows("#manualTbody", SET_TABLE_MIN_ROWS);
  fillTableRows("#rulesTbody", SET_RULES_MIN_ROWS);
}

/* 量出五个页签里最高的一个，作为容器固定高度（再受视口可用高度约束） */
function measureSetPanes() {
  var maxH = 0;
  Object.keys(SET_PANES).forEach(function (k) {
    var p = q(SET_PANES[k]);
    if (!p) return;
    maxH = Math.max(maxH, p.scrollHeight);
  });
  var body = q("#setBody");
  var modal = body && body.closest ? body.closest(".set-modal") : null;
  var limit = Math.round(window.innerHeight * 0.88) - 10;
  if (modal && modal.getBoundingClientRect().height > 0) {
    var cs = getComputedStyle(modal);
    var boxOf = function (el) {
      var s2 = getComputedStyle(el);
      return el.getBoundingClientRect().height + (parseFloat(s2.marginTop) || 0) + (parseFloat(s2.marginBottom) || 0);
    };
    var chrome = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0)
      + (parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.borderBottomWidth) || 0);
    Array.prototype.forEach.call(modal.children, function (el) {
      if (el === body) return;
      chrome += boxOf(el);
    });
    limit = limit - chrome;
  }
  return Math.max(200, Math.min(maxH, Math.round(limit)));
}
/* 容器高度固定：只在打开弹窗、数据重绘、窗口尺寸变化时更新，切页签时不动它 */
function layoutSetBody() {
  var body = q("#setBody");
  if (!body) return;
  body.style.height = "0px";
  body.style.height = measureSetPanes() + "px";
}
function reflowSetBody() {
  var ms = q("#modalSettings");
  if (!maskOn(ms)) return;
  layoutSetBody();
}

function setTab(name) {
  /* 重复点击当前页签：直接返回，不重播动画 */
  if (name === curSetTab && setPaneReady) return;

  curSetTab = name;
  var tabs = document.querySelectorAll(".set-tab");
  Array.prototype.forEach.call(tabs, function (el) {
    if (el.getAttribute("data-set") === name) el.classList.add("active");
    else el.classList.remove("active");
  });

  /* 数据先渲染、表格先补满占位行，接下来量出来的高度才是稳定的 */
  if (name === "rules") renderRules();
  if (name === "backup") renderBackupStat();
  syncFieldTip();
  fillAllPlaceholders();
  if (typeof clampAllRows6 === "function") clampAllRows6();

  if (typeof closeDeptPick === "function") closeDeptPick();

  /* 非激活页签立刻隐去（visibility 不参与过渡），只让新页签淡入 */
  Object.keys(SET_PANES).forEach(function (k) {
    var p = q(SET_PANES[k]);
    if (p) p.classList.remove("pane-in");
  });
  layoutSetBody();

  var pane = q(SET_PANES[name]);
  if (pane) {
    pane.scrollTop = 0;
    /* 隔两帧再加入场类：先让 0 状态落地，0.28s 的过渡才会真正跑起来 */
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { pane.classList.add("pane-in"); });
    });
  }
  setPaneReady = true;
}

function renderRules() {
  var rules = loadRules();
  var tb = q("#rulesTbody");
  tb.innerHTML = "";
  if (!rules.length) {
    tb.innerHTML = '<tr><td colspan="5" class="muted">还没有人员类型规则，此时所有工号都会进未匹配清单，请按贵司工号规则在下面手动添加。</td></tr>';
    fillTableRows("#rulesTbody", SET_RULES_MIN_ROWS);
    clampRows6("#rulesScroll", SET_RULES_MIN_ROWS);
    reflowSetBody();
    return;
  }
  rules.forEach(function (r, i) {
    var tr = document.createElement("tr");
    tr.innerHTML =
      "<td>" + (r.mode === "length" ? "工号长度" : (r.mode === "exact" ? "工号匹配" : "前缀匹配")) + "</td>" +
      "<td>" + esc(r.value) + "</td>" +
      "<td>" + esc(r.label) + "</td>" +
      "<td>" + (r.outer ? "外包/供应商（需人工确认）" : "内部员工（走花名册）") + "</td>" +
      '<td><button class="btn-mini" onclick="EXPRESS.editRule(' + i + ')">编辑</button> ' +
      '<button class="btn-mini danger" onclick="EXPRESS.delRule(' + i + ')">删除</button></td>';
    tb.appendChild(tr);
  });
  fillTableRows("#rulesTbody", SET_RULES_MIN_ROWS);
  /* 规则超过 7 行时表格内部滚动，弹窗高度不跟着长 */
  clampRows6("#rulesScroll", SET_RULES_MIN_ROWS);
  reflowSetBody();
}
/* 正在编辑的规则下标，-1 表示新增 */
var editingRule = -1;

function resetRuleForm() {
  editingRule = -1;
  q("#inpRuleValue").value = "";
  q("#inpRuleLabel").value = "";
  var addBtn = q("#btnAddRule");
  if (addBtn) addBtn.textContent = "添加规则";
}

function editRule(i) {
  var rules = loadRules();
  var r = rules[i];
  if (!r) return;
  editingRule = i;
  q("#selRuleMode").value = r.mode;
  q("#inpRuleValue").value = r.value;
  q("#inpRuleLabel").value = r.label;
  q("#selRuleOuter").value = r.outer ? "1" : "0";
  var addBtn = q("#btnAddRule");
  if (addBtn) addBtn.textContent = "保存修改";
  var panel = q("#selRuleMode");
  if (panel && panel.scrollIntoView) { try { panel.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { panel.scrollIntoView(); } }
  toast("正在编辑第 " + (i + 1) + " 条");
}

async function addRule() {
  var mode = q("#selRuleMode").value;
  var val = q("#inpRuleValue").value.trim();
  var label = q("#inpRuleLabel").value.trim();
  var outer = q("#selRuleOuter").value === "1";
  if (!val) { toast("请填写匹配值"); return; }
  if (!label) { toast("请填写类型名称"); return; }
  if (mode === "length" && !(Number(val) > 0)) { toast("工号长度必须是正整数"); return; }
  var rules = loadRules();
  var dupIdx = -1;
  rules.forEach(function (r, idx) {
    if (idx === editingRule) return;  /* 编辑中这条不算重复 */
    if (r.mode === mode && r.value.toUpperCase() === val.toUpperCase()) dupIdx = idx;
  });
  if (dupIdx > -1) {
    if (!(await mtConfirm({ title:"覆盖已有规则", text:"已存在相同规则（" + rules[dupIdx].value + "），要用新规则覆盖吗？", ok:"覆盖" }))) return;
    rules.splice(dupIdx, 1);
    if (dupIdx < editingRule) editingRule--;
  }
  var target = editingRule;
  if (target > -1) {
    /* 保存修改：原位替换，不影响规则前后顺序 */
    rules[target] = { mode: mode, value: val, label: label, outer: outer };
    saveRules(rules);
    resetRuleForm();
    renderRules();
    toast("已保存修改：" + val + " -> " + label);
    return;
  }
  /* 新增规则追加到末尾：顺序即匹配顺序，从上到下第一条命中即生效 */
  rules.push({ mode: mode, value: val, label: label, outer: outer });
  saveRules(rules);
  q("#inpRuleValue").value = "";
  q("#inpRuleLabel").value = "";
  renderRules();
  toast("已添加规则：" + val + " -> " + label);
}
async function delRule(i) {
  var rules = loadRules();
  if (!(await mtConfirm({ title:"删除规则", text:"删除规则「" + rules[i].value + " → " + rules[i].label + "」？", ok:"删除", danger:true }))) return;
  rules.splice(i, 1);
  saveRules(rules);
  if (editingRule === i) resetRuleForm();
  else if (editingRule > i) editingRule--;
  renderRules();
}
/* 只做一次：把旧版本内置的四个默认规则从已保存配置里剔掉，用户自己加的规则保留 */
function migrateRuleDefaults() {
  if (localStorage.getItem(ST_RULES_LEGACY)) return;
  try {
    var raw = localStorage.getItem(ST_RULES);
    if (raw) {
      var arr = JSON.parse(raw);
      if (arr && arr.length) {
        var keep = arr.filter(function (r) {
          return !LEGACY_DEFAULT_RULES.some(function (d) {
            return d.mode === r.mode && String(d.value).toUpperCase() === String(r.value).toUpperCase();
          });
        });
        if (keep.length !== arr.length) { if (mtSafeSet(ST_RULES, JSON.stringify(keep))) mtCloudPush(ST_RULES); }
      }
    }
  } catch (e) {}
  mtSafeSet(ST_RULES_LEGACY, "1");
}

function renderBackupStat() {
  var depts = loadDept(), map = loadMap();
  q("#backupStat").innerHTML =
    "部门映射：<b>" + depts.length + "</b> 条<br>" +
    "人员映射：<b>" + Object.keys(map).length + "</b> 条<br>" +
    "人员类型规则：<b>" + loadRules().length + "</b> 条<br>" +
    "表结构：<b>账单第 " + getLayout().bill.headRow + " 行 / 花名册第 " + getLayout().roster.headRow + " 行</b>";
}

function exportConfig() {
    if (!mtAuthGuard()) return;
  var data = {
    app: "顺丰月结账单-姓名部门匹配",
    version: 1,
    exportedAt: new Date().toLocaleString(),
    depts: loadDept(),
    manualMap: loadMap(),
    empRules: loadRules(),
    layout: getLayout()
  };
  var blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = "顺丰部门配置备份.json";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  toast("已导出备份 JSON");
}

var pendingBk = null;

function importConfig(input) {
    if (!mtAuthGuard()) return;
  var f = input.files && input.files[0];
  if (!f) return;
  var fr = new FileReader();
  fr.onload = function (e) {
    var data;
    try { data = JSON.parse(e.target.result); }
    catch (err) { toast("文件不是有效的备份文件"); input.value = ""; return; }

    if (!data || (!data.depts && !data.manualMap)) { toast("备份文件内容不完整"); input.value = ""; return; }
    pendingBk = data;

    var dCount = (data.depts || []).length;
    var mCount = Object.keys(data.manualMap || {}).length;
    var rCount = (data.empRules || []).length;
    var layoutTxt = (data.layout && data.layout.bill && data.layout.roster)
      ? ("账单第 " + (Number(data.layout.bill.headRow) || 2) + " 行 / 花名册第 " + (Number(data.layout.roster.headRow) || 1) + " 行")
      : "无";
    q("#bkModeBody").innerHTML =
      "备份文件包含：部门映射 <b>" + dCount + " 条</b>、人员映射 <b>" + mCount + " 条</b>、人员类型规则 <b>" + rCount + " 条</b>、字段识别 <b>" + layoutTxt + "</b>。" +
      "<br><br><b>覆盖导入</b>：先清空当前全部配置，再整体恢复备份。" +
      "<br><b>合并导入</b>：保留现有配置，同编码 / 同工号用备份里的内容更新，其余追加。";
    showMask(q("#modalBkMode"));
    input.value = "";
  };
  fr.readAsText(f);
}

function closeBkMode() {
  hideMask(q("#modalBkMode"));
  pendingBk = null;
}

function mergeDepts(base, incoming) {
  var out = base.slice(), idx = {};
  function dKey(d) {
    return String(d.code || "").trim() + "\u0001" + normDeptPath(deepClean(d.admin)).toLowerCase();
  }
  out.forEach(function (d, i) { idx[dKey(d)] = i; });
  incoming.map(normDeptItem).forEach(function (d) {
    var k = dKey(d);
    if (idx[k] !== undefined) out[idx[k]] = d;
    else { idx[k] = out.length; out.push(d); }
  });
  return out;
}

function mergeRules(base, incoming) {
  var out = base.slice();
  incoming.forEach(function (r) {
    var i = out.findIndex(function (x) { return String(x.mode) === String(r.mode) && String(x.value) === String(r.value); });
    if (i >= 0) out[i] = { mode: r.mode, value: String(r.value || ""), label: String(r.label || ""), outer: !!r.outer };
    else out.push({ mode: r.mode, value: String(r.value || ""), label: String(r.label || ""), outer: !!r.outer });
  });
  return out;
}

function applyBkMode(mode) {
  var data = pendingBk;
  if (!data) { closeBkMode(); return; }
  var hasLayout = !!(data.layout && data.layout.bill && data.layout.roster);

  if (mode === "replace") {
    if (data.depts && data.depts.length) saveDept(data.depts.map(normDeptItem));
    else saveDept([]);
    saveMap((data.manualMap && typeof data.manualMap === "object") ? data.manualMap : {});
    saveRules((data.empRules && data.empRules.length) ? data.empRules : DEFAULT_RULES.map(function (r) { return Object.assign({}, r); }));
  } else {
    if (data.depts && data.depts.length) saveDept(mergeDepts(loadDept(), data.depts));
    if (data.manualMap && typeof data.manualMap === "object") {
      var cur = loadMap();
      Object.keys(data.manualMap).forEach(function (k) { cur[k] = data.manualMap[k]; });
      saveMap(cur);
    }
    if (data.empRules && data.empRules.length) saveRules(mergeRules(loadRules(), data.empRules));
  }

  if (hasLayout) {
    layoutCfg = null;
    if (mtSafeSet(ST_LAYOUT, JSON.stringify({
      bill: { sheet: String(data.layout.bill.sheet || ""), headRow: Number(data.layout.bill.headRow) || 2 },
      roster: { sheet: String(data.layout.roster.sheet || ""), headRow: Number(data.layout.roster.headRow) || 1 }
    }))) mtCloudPush(ST_LAYOUT);
  }

  dedupeManualMap();
  renderDept(); renderManual(); renderRules(); renderBackupStat(); renderAll();
  closeBkMode();
  var loaded = !!(billRaw && billRaw.length);
  toast((mode === "replace" ? "备份已覆盖导入" : "备份已合并导入") + (loaded ? "，点「重新解析」生效" : ""));
}
function syncFieldTip() {
  var has = billRaw.length || rosterRaw.length;
  q("#fieldEmptyTip").classList.toggle("hide", !!has);
}

/* ---------- 工号类型规则（可配置） ---------- */
var ST_RULES = "bill_emp_rules_v6";
/* 默认规则留空：人员类型由用户按贵司工号规则自己添加 */
var DEFAULT_RULES = [];
/* 旧版本内置的四个默认规则，升级时一次性从已保存配置里剔除（只剔这四个，用户自加的保留） */
var LEGACY_DEFAULT_RULES = [
  { mode: "prefix", value: "W", label: "W外包", outer: true },
  { mode: "prefix", value: "V", label: "V供应商", outer: true },
  { mode: "prefix", value: "F", label: "F外部合作", outer: true },
  { mode: "length", value: "8", label: "内部员工", outer: false }
];
var ST_RULES_LEGACY = "bill_emp_rules_default_cleared";
function loadRules() {
  try {
    var s = localStorage.getItem(ST_RULES);
    if (!s) return [];
    var arr = JSON.parse(s);
    if (!arr || !arr.length) return [];
    var list = arr.map(function (r) {
      var md = (r.mode === "length" || r.mode === "exact") ? r.mode : "prefix";
      return { mode: md, value: String(r.value || ""), label: String(r.label || ""), outer: !!r.outer };
    });
    return list;
  } catch (e) { return []; }
}
function saveRules(arr) {
  if (!mtSafeSet(ST_RULES, JSON.stringify(arr))) return false;
  mtCloudPush(ST_RULES);
  return true;
}
function classify(no) {
  var s = String(no || "").trim();
  if (!s) return null;
  var rules = loadRules();
  for (var i = 0; i < rules.length; i++) {
    var r = rules[i];
    if (!r.value) continue;
    if (r.mode === "prefix") {
      if (s.toUpperCase().indexOf(r.value.toUpperCase()) === 0) return r;
    } else if (r.mode === "exact") {
      if (s.toUpperCase() === String(r.value).trim().toUpperCase()) return r;
    } else {
      if (s.length === Number(r.value)) return r;
    }
  }
  return null;
}
function empType(no) {
  var r = classify(no);
  return r ? r.label : "未知";
}
function isOuterNo(no) {
  var r = classify(no);
  return r ? !!r.outer : false;
}
function reasonOf(type, kind) {
  /* 部门没匹配上只报「未找到部门」；外包 / 供应商、未知工号段在前面的分支里已单独给原因 */
  return kind === "dept" ? "未找到部门" : "未找到姓名";
}
function typeText(t) {
  if (t === "inner") return "内部员工";
  if (t === "w") return "W外包";
  if (t === "v") return "V供应商";
  if (!t) return "未知";
  return t;
}

/* ---------- 文件 ---------- */
function fillSelOpt(id, headers, keys, emptyLabel, prefer) {
  var best = fillSel(id, headers, keys, prefer);
  if (best < 0){
    var sel = q(id);
    var op = document.createElement("option");
    op.value = "-1"; op.textContent = emptyLabel;
    sel.insertBefore(op, sel.firstChild);
    sel.value = "-1";
  }
  return best;
}
function normWay(v) {
  return String(v === undefined || v === null ? "" : v).replace(/\s+/g, "").toUpperCase();
}
function normName(v) {
  var t = String(v === undefined || v === null ? "" : v);
  t = t.replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  t = t.replace(/\u3000/g, " ");
  t = t.replace(/\s+/g, "");
  return t.toLowerCase();
}
/* 表头归一：去空格、全角转半角、去括号说明，便于按常见列名精确命中 */
function normHead(h) {
  var t = String(h === undefined || h === null ? "" : h);
  t = t.replace(/[\uFF01-\uFF5E]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
  t = t.replace(/\s+/g, "").toLowerCase();
  return t;
}
/* 优先完全等于首选列名（如「应付金额」「运单号码」），其次首选项包含，最后才用宽泛关键字。
   都是从前往后取第一个命中，不再「谁靠后谁赢」 */
function pickCol(headers, prefer, keys) {
  var norm = headers.map(normHead);
  var p, k, i;
  for (p = 0; p < prefer.length; p++) {
    var pk = normHead(prefer[p]);
    for (i = 0; i < norm.length; i++) if (norm[i] === pk) return i;
  }
  for (p = 0; p < prefer.length; p++) {
    var pk2 = normHead(prefer[p]);
    for (i = 0; i < norm.length; i++) if (norm[i].indexOf(pk2) > -1) return i;
  }
  for (k = 0; k < (keys || []).length; k++) {
    var kk = normHead(keys[k]);
    for (i = 0; i < norm.length; i++) if (norm[i].indexOf(kk) > -1) return i;
  }
  return -1;
}
function fillSel(id, headers, keys, prefer) {
  var sel = q(id);
  sel.innerHTML = "";
  headers.forEach(function (h, i) {
    var op = document.createElement("option");
    op.value = i;
    op.textContent = String(h);
    sel.appendChild(op);
  });
  var best = pickCol(headers, prefer || [], keys || []);
  if (best >= 0) sel.value = best;
  syncFieldTip();
  return best;
}
function onBillFile(file) { readWorkbook(file, "bill"); }
function applyBillRows(rows, name) {
    billRaw = rows;
    q("#billFileInfo").textContent = "文件：" + name + "，共 " + rows.length + " 行";
    var h = Object.keys(rows[0] || {});
    fieldState.bill = {
      amt: fillSel("#selAmt", h, ["金额", "费用", "运费", "应付"], ["应付金额", "运费金额", "实付金额", "金额"]),
      pay: fillSel("#selPay", h, ["付款方式", "支付方式", "结算方式", "付款"], ["付款方式", "支付方式"]),
      name: fillSel("#selName", h, ["姓名", "寄件人", "发件人"], ["经手人", "寄件人姓名"]),
      way: fillSel("#selBillWay", h, ["运单号", "运单编号", "快递单号", "运单"], ["运单号码", "运单号"])
    };
    checkBillHeader(h);
}
function onRosterFile(file) { readWorkbook(file, "roster"); }
function applyRosterRows(rows, name) {
    rosterRaw = rows;
    q("#rosterFileInfo").textContent = "文件：" + name + "，共 " + rows.length + " 行";
    var h = Object.keys(rows[0] || {});
    fieldState.roster = {
      no: fillSelOpt("#selRostEmp", h, ["工号", "员工号", "员工编号", "员工"], "（花名册里没有工号）", ["工号", "员工工号"]),
      name: fillSel("#selRostName", h, ["姓名", "员工", "寄件人"], ["寄件人姓名", "员工姓名", "姓名"]),
      dept: fillSel("#selRostDept", h, ["行政组织名称", "组织名称", "部门全称", "部门名称", "部门", "费用归属"], ["部门", "行政组织名称", "费用归属部门名称", "组织名称"]),
      way: fillSel("#selRostWay", h, ["运单号", "运单编号", "快递单号", "运单"], ["运单编号", "运单号"])
    };
    checkRosterHeader(h);
}
function closeWarn() { hideMask(q("#modalWarn")); }
function showWarn(title, html) {
  q("#warnTitle").textContent = title;
  q("#warnBody").innerHTML = html;
  showMask(q("#modalWarn"));
}
function headerList(h) {
  var arr = h.map(function (x) { return "<span class='hk'>" + esc(String(x)) + "</span>"; });
  return arr.length ? arr.join("") : "（无表头）";
}
function buildWarnBody(fileName, headers, missing, optionalMissing) {
  var html = "";
  html += "<div class='warn-file'>文件：" + esc(fileName || "") + "</div>";
  html += "<div class='warn-line'>表格实际表头：" + headerList(headers) + "</div>";
  html += "<div class='warn-line danger'>缺少必填列：" + missing.map(function (m) { return "<b>" + m + "</b>"; }).join("、") + "</div>";
  if (optionalMissing && optionalMissing.length) {
    html += "<div class='warn-line muted'>选填列未识别：" + optionalMissing.join("、") + "（不影响统计，姓名会显示为空）</div>";
  }
  html += "<div class='warn-line'>处理办法：把 Excel 的表头改成上面的列名之一，或到「配置 → 字段识别」里把对应字段改成你实际的列名，然后重新上传。</div>";
  html += "<div class='warn-line muted'>本次已停止识别，不会产生错误的统计结果。</div>";
  return html;
}
function checkBillHeader(h) {
  var st = fieldState.bill;
  var miss = [];
  if (st.name < 0) miss.push("姓名");
  if (st.amt < 0) miss.push("金额");
  if (st.pay < 0) miss.push("付款方式");
  var opt = [];
  st.invalid = miss.length > 0;
  st.headers = h;
  if (miss.length) {
    showHeaderMiss("bill", "表头里没认出这些列：" + miss.join("、") + "。也可以在下面手动指定列。");
    toast("账单缺少必填列：" + miss.join("、"), true);
  }
}
function checkRosterHeader(h) {
  var st = fieldState.roster;
  var miss = [];
  if (st.name < 0) miss.push("姓名");
  if (st.dept < 0) miss.push("行政组织名称 / 部门全称");
  var opt = st.no < 0 ? ["工号（可选）"] : [];
  st.invalid = miss.length > 0;
  st.headers = h;
  if (miss.length) {
    showHeaderMiss("roster", "表头里没认出这些列：" + miss.join("、") + "。也可以在下面手动指定列。");
    toast("花名册缺少必填列：" + miss.join("、"), true);
  } else if (opt.length) {
    toast("花名册没有工号列，类型显示未知");
  }
}


/* ---------- 花名册 ---------- */
function buildRosterMap() {
  rosterMap = {};
  rosterByName = {};
  rosterByWay = {};
  if (!rosterRaw.length) return;
  var h = Object.keys(rosterRaw[0]);
  if (!h.length) return;
  var ei = Number(q("#selRostEmp").value);
  var ni = Number(q("#selRostName").value);
  var di = Number(q("#selRostDept").value);
  var wi = Number(q("#selRostWay").value);
  var bucket = {}, nameBucket = {}, wayBucket = {};
  rosterRaw.forEach(function (row) {
    var no = ei >= 0 ? String(row[h[ei]] || "").trim() : "";
    var nm = String(row[h[ni]] || "").trim();
    var deptVal = normDeptPath(row[h[di]]);
    if (no) {
      if (!bucket[no]) bucket[no] = [];
      bucket[no].push({ name: nm, deptVal: deptVal });
    }
    var nk = normName(nm);
    if (nk) {
      if (!nameBucket[nk]) nameBucket[nk] = [];
      nameBucket[nk].push({ no: no, name: nm, deptVal: deptVal });
    }
    var way = wi >= 0 ? normWay(row[h[wi]]) : "";
    if (way) {
      if (!wayBucket[way]) wayBucket[way] = [];
      wayBucket[way].push({ no: no, name: nm, deptVal: deptVal });
    }
  });
  Object.keys(wayBucket).forEach(function (w) {
    var arr = wayBucket[w];
    var uniqNo = {}; arr.forEach(function (a) { if (a.no) uniqNo[a.no] = 1; });
    var nos = Object.keys(uniqNo);
    rosterByWay[w] = nos.length > 1
      ? { conflict: true, list: arr }
      : { conflict: false, no: arr[0].no, name: arr[0].name, deptVal: arr[0].deptVal };
  });
  Object.keys(nameBucket).forEach(function (nk) {
    var arr = nameBucket[nk], uniq = {}, uniqNo = {};
    arr.forEach(function (a) {
      if (a.deptVal) uniq[a.deptVal] = 1;
      if (a.no) uniqNo[a.no] = 1;
    });
    var keys = Object.keys(uniq), nos = Object.keys(uniqNo);
    /* 同名同姓必须工号也相同，才算同一个人；工号不同一律按同名多人处理，不自动认人 */
    var isConflict = keys.length > 1 || nos.length > 1;
    rosterByName[nk] = isConflict
      ? { conflict: true, list: arr, nos: nos }
      : { conflict: false, deptVal: arr[0].deptVal, name: arr[0].name, no: arr[0].no };
  });
  Object.keys(bucket).forEach(function (no) {
    var arr = bucket[no]; var uniq = {};
    arr.forEach(function (a) { uniq[a.deptVal] = 1; });
    var keys = Object.keys(uniq);
    if (keys.length > 1) rosterMap[no] = { conflict: true, list: arr };
    else rosterMap[no] = { conflict: false, deptVal: arr[0].deptVal, name: arr[0].name };
  });
}

/* ---------- 人员映射 ---------- */
function loadMap() {
  try { var s = localStorage.getItem(ST_MAP); return s ? JSON.parse(s) : {}; }
  catch (e) { return {}; }
}
function saveMap(o) { if (!mtSafeSet(ST_MAP, JSON.stringify(o))) return false; mtCloudPush(ST_MAP); return true; }
function dedupeManualMap() {
  /* 旧版本会同时写「姓名:XXX」和工号两条，回收为一条：工号已存在同名记录时删掉姓名键 */
  var m = loadMap(), dirty = false;
  Object.keys(m).forEach(function (k) {
    if (k.indexOf("姓名:") !== 0) return;
    var e = m[k] || {};
    var no = String(e.no || "").trim();
    if (no && m[no]) { delete m[k]; dirty = true; }
  });
  if (dirty) saveMap(m);
  return dirty;
}

function renderManual() {
  dedupeManualMap();
  var m = loadMap(); var tb = q("#manualTbody"); tb.innerHTML = "";
  var keys = Object.keys(m);
  if (!keys.length) {
    tb.innerHTML = '<tr><td colspan="7" class="muted">暂无人员映射记录，处理未匹配清单后会自动记录</td></tr>';
    var emptyTip = q("#mapSearchTip");
    if (emptyTip) emptyTip.textContent = "共 0 条";
    fillTableRows("#manualTbody", SET_TABLE_MIN_ROWS);
    clampRows6("#manualScroll");
    return;
  }
  var showed = 0;
  keys.forEach(function (no) {
    var it = m[no];
    if (mapKw) {
      var hay = nzKey(no) + " " + nzKey(it.name) + " " + nzKey(it.code) + " " + nzKey(it.dept) + " " + nzKey(typeText(it.type));
      if (hay.indexOf(nzKey(mapKw)) < 0) return;
    }
    showed++;
    var t = it.ts ? new Date(it.ts).toLocaleString() : "-";
    var tr = document.createElement("tr");
    var keyTxt = no.indexOf("姓名:") === 0 ? '<span class="muted">（按姓名）</span>' : esc(no);
    tr.innerHTML = "<td>" + keyTxt + "</td><td>" + esc(it.name) + "</td><td>" + typeText(it.type) + "</td>" +
      "<td>" + esc(it.code) + "</td><td>" + esc(it.dept) + "</td><td>" + esc(t) + "</td>" +
      '<td><button class="btn-mini info" onclick="EXPRESS.editManual(\'' + String(no).replace(/'/g, "") + '\')">编辑</button> ' +
      '<button class="btn-mini danger" onclick="EXPRESS.delManual(\'' + String(no).replace(/'/g, "") + '\')">删除</button></td>';
    tb.appendChild(tr);
  });
  if (!showed) tb.innerHTML = '<tr><td colspan="7" class="muted">没有匹配的记录，换个关键词试试</td></tr>';
  var tip = q("#mapSearchTip");
  if (tip) tip.textContent = mapKw ? ("共 " + keys.length + " 条，筛出 " + showed + " 条") : ("共 " + keys.length + " 条");
  fillTableRows("#manualTbody", SET_TABLE_MIN_ROWS);
  clampRows6("#manualScroll");
}
function delManual(no) {
  var m = loadMap(); delete m[no]; saveMap(m); renderManual(); toast("已删除 " + no + " 的映射");
}

/* 搜到只剩一个部门时直接选中，省一次点开下拉 */
function autoPickSingleDept(sel) {
  if (!sel || sel.value) return;
  var real = Array.prototype.filter.call(sel.options, function (o) { return !!o.value; });
  if (real.length === 1) sel.value = real[0].value;
}
function onEditMapDeptSearch(v) {
  var sel = q("#editMapDept");
  if (!sel) return;
  var cur = sel.value;
  sel.innerHTML = deptOptions(cur, v);
  if (cur) sel.value = cur;
  autoPickSingleDept(sel);
}

var editMapOldNo = "";

function editManual(no) {
  var m = loadMap();
  var it = m[no];
  if (!it) { toast("该映射不存在"); return; }
  editMapOldNo = no;
  q("#editMapNo").value = no;
  q("#editMapName").value = it.name || "";
  var sel = q("#editMapDept");
  var sInp = q("#editMapDeptSearch");
  if (sInp) sInp.value = "";
  sel.innerHTML = deptOptions(it.code || "", "");
  if (it.code) sel.value = it.code;
  showMask(q("#modalEditMap"));
}

function closeEditManual() { hideMask(q("#modalEditMap")); }

async function saveEditManual() {
  var no = q("#editMapNo").value.trim();
  var nm = q("#editMapName").value.trim();
  var code = q("#editMapDept").value;
  if (!no) { toast("工号不能为空"); return; }
  if (isBadNo(no)) { toast("工号异常，到未匹配清单指定部门"); return; }
  if (!code) { toast("请选择部门"); return; }
  var d = findDeptByValue(code);
  if (!d) { toast("部门不存在"); return; }

  var m = loadMap();
  if (no !== editMapOldNo && m[no] && !(await mtConfirm({ title:"覆盖工号映射", text:"工号 " + no + " 已有映射，要用新的覆盖吗？", ok:"覆盖" }))) return;
  if (no !== editMapOldNo) delete m[editMapOldNo];
  m[no] = { name: nm, type: empType(no), code: d.code, dept: d.name, ts: Date.now() };
  saveMap(m);

  // 当前结果同步更新
  validRows.forEach(function (v) {
    if (v.no === editMapOldNo) { v.no = no; v.name = nm || v.name; v.type = empType(no); v.code = d.code; v.dept = d.name; }
  });
  var keep = [];
  unmatchRows.forEach(function (u) {
    if (u.no === editMapOldNo || u.no === no) {
      validRows.push({ no: u.no, name: nm || u.name, type: u.type, code: d.code, dept: d.name, amt: u.amt, row: u.row, src: "人员映射" });
    } else {
      keep.push(u);
    }
  });
  unmatchRows = keep;

  closeEditManual();
  renderManual();
  renderAll();
  toast("已更新映射：" + no + " -> " + d.name);
}

/* 人员映射新增行：可搜索下拉选中的部门编码 */
function manualPickCode() {
  var wrap = q("#dpMapDept");
  return wrap ? String(wrap.getAttribute("data-code") || "").trim() : "";
}
function resetMapDeptPick() {
  var wrap = q("#dpMapDept");
  if (!wrap) return;
  wrap.setAttribute("data-code", "");
  var btn = wrap.querySelector(".dp-btn");
  if (btn) btn.innerHTML = '<span class="dp-ph">搜索并选择部门</span> <span class="dp-arrow">▾</span>';
}

async function addManual() {
  var no = q("#inpMapNo").value.trim();
  var nm = q("#inpMapName").value.trim();
  var code = manualPickCode();
  if (!no) { toast("请填写工号"); return; }
  if (!code) { toast("请选择部门"); return; }
  var d = findDeptByValue(code);
  if (!d) { toast("部门不存在"); return; }

  var m = loadMap();
  if (m[no] && !(await mtConfirm({ title:"覆盖工号映射", text:"工号 " + no + " 已有映射（" + (m[no].dept || "") + "），要用新的覆盖吗？", ok:"覆盖" }))) return;
  m[no] = { name: nm || (m[no] ? m[no].name : ""), type: empType(no), code: d.code, dept: d.name, ts: Date.now() };
  saveMap(m);

  // 立即对当前结果生效：把该工号的未匹配记录转入有效
  var keep = [];
  unmatchRows.forEach(function (u) {
    if (u.no === no) {
      validRows.push({ no: u.no, name: nm || u.name, type: u.type, code: d.code, dept: d.name, amt: u.amt, row: u.row, src: "人员映射" });
    } else {
      keep.push(u);
    }
  });
  unmatchRows = keep;

  q("#inpMapNo").value = "";
  q("#inpMapName").value = "";
  resetMapDeptPick();
  renderManual();
  renderAll();
  toast("已添加映射：" + no + " -> " + d.name);
}

/* ---------- 人员映射：批量导入 / 模板 / 清空 ---------- */
function applyMapToUnmatch() {
  var m = loadMap(), moved = 0, keep = [];
  unmatchRows.forEach(function (u) {
    if (u.dup || String(u.no || "").indexOf(" / ") > -1) { keep.push(u); return; }
    var it = m[String(u.no || "").trim()];
    if (it) {
      validRows.push({ no: u.no, name: u.name, type: it.type || u.type, code: it.code, dept: it.dept, amt: u.amt, row: u.row, src: "人员映射" });
      moved++;
    } else keep.push(u);
  });
  unmatchRows = keep;
  return moved;
}

function pickMapFile() { if (!mtAuthGuard()) return; q("#fileMapImport").click(); }

function importMapFile(input) {
  if (!mtAuthGuard()) return;
  var file = input.files && input.files[0];
  if (!file) return;
  var fr = new FileReader();
  fr.onload = function (e) {
    var rows;
    try {
      var wb = XLSX.read(e.target.result, { type: "array" });
      rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: "", blankrows: false });
    } catch (err) { console.error("[express] 表格解析失败", err); toast("表格解析失败：" + err.message, true); input.value = ""; return; }
    if (!rows.length) { toast("表里没有内容"); input.value = ""; return; }

    var head = rows[0].map(function (x) { return String(x).trim(); });
    var idxNo = -1, idxName = -1, idxDept = -1;
    head.forEach(function (t, i) {
      if (idxNo < 0 && /工号|员工号|员工编号/.test(t)) idxNo = i;
      if (idxName < 0 && /姓名|名字/.test(t)) idxName = i;
      if (idxDept < 0 && /部门编码|部门代码/.test(t)) idxDept = i;
    });
    if (idxDept < 0) head.forEach(function (t, i) { if (idxDept < 0 && /部门/.test(t)) idxDept = i; });
    var start = 1;
    if (idxNo < 0 && idxName < 0 && idxDept < 0) { start = 0; idxNo = 0; idxName = 1; idxDept = 2; }
    if (idxNo < 0) idxNo = 0;
    if (idxDept < 0) idxDept = 2;

    var m = loadMap(), added = 0, updated = 0, skipped = 0;
    rows.slice(start).forEach(function (row) {
      var no = cellText(row[idxNo]);
      var nm = idxName > -1 ? cellText(row[idxName]) : "";
      var key = cellText(row[idxDept]);
      if (!no && !nm && !key) return;
      if (!no || !key) { skipped++; return; }
      var d = findDeptByValue(key);
      if (!d) { skipped++; return; }
      if (m[no]) updated++; else added++;
      m[no] = { name: nm || (m[no] ? m[no].name : ""), type: empType(no), code: d.code, dept: d.name, ts: Date.now() };
    });

    if (!added && !updated) { toast("映射为空，检查工号和部门编码列"); input.value = ""; return; }
    saveMap(m);
    var moved = applyMapToUnmatch();
    renderManual();
    if (typeof renderAll === "function") renderAll();
    toast("新增 " + added + "，覆盖 " + updated + "，跳过 " + skipped + (moved ? "，转入 " + moved : ""));
  };
  fr.readAsArrayBuffer(file);
  input.value = "";
}

function mapTemplate() {
  var aoa = [["工号", "姓名", "部门编码"], ["W1001", "王五", "0201"], ["W1000000000", "", "0101"], ["80012345", "张三", "0301"]];
  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 16 }, { wch: 16 }, { wch: 16 }];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "人员映射");
  XLSX.writeFile(wb, "人员映射导入模板.xlsx");
  toast("模板已下载");
}

/* 清空部门映射：破坏性操作，二次确认 */
async function clearDept() {
    if (!mtAuthGuard()) return;
  var n = loadDept().length;
  if (!n) { toast("还没有部门映射记录"); return; }
  if (!(await mtConfirm({ title:"清空部门映射", text:"确定清空全部 " + n + " 条部门映射？清空后要重新点「开始识别匹配」才会重算。", ok:"清空", danger:true }))) return;
  saveDept([]);
  renderDept();
  clampAllRows6();
  toast("已清空 " + n + " 条部门映射");
}

async function clearManual() {
    if (!mtAuthGuard()) return;
  var m = loadMap(), n = Object.keys(m).length;
  if (!n) { toast("还没有人员映射记录"); return; }
  if (!(await mtConfirm({ title:"清空人员映射", text:"确定清空全部 " + n + " 条人员映射？清空后未匹配的单据要重新指定。", ok:"清空", danger:true }))) return;
  saveMap({});
  renderManual();
  toast("已清空 " + n + " 条人员映射");
}

/* ---------- 匹配 ---------- */
/* ===== 工号异常值处理（#N/A 等） ===== */
var ERRTXT = { 0: "#NULL!", 7: "#DIV/0!", 15: "#VALUE!", 23: "#REF!", 29: "#NAME?", 36: "#NUM!", 42: "#N/A", 43: "#GETTING_DATA" };
var BADNO_RE = /^#?(N\/A|NA|VALUE!|REF!|NAME\?|NUM!|DIV\/0!|NULL!|GETTING_DATA)$/i;

function normalizeCell(v){
  if (v && typeof v === "object" && !(v instanceof Date)){
    if (v.t === "e") return ERRTXT[v.v] || "#N/A";
    if (v.w !== undefined && v.v === undefined) return String(v.w);
    if (v.v !== undefined) return v.v;
    return "";
  }
  return v === undefined || v === null ? "" : v;
}
function isBadNo(no){
  var s = String(no === undefined || no === null ? "" : no).trim();
  return !s || BADNO_RE.test(s);
}

function doMatch() {
    if (!mtAuthGuard()) return;
  if (!billRaw.length) { toast("请先导入顺丰账单"); return; }
  if (fieldState.bill.invalid) {
    showWarn("账单表头校验未通过，已停止识别", buildWarnBody(q("#billFileInfo").textContent.replace("文件：", ""), fieldState.bill.headers || [], [], []));
    return;
  }
  if (rosterRaw.length && fieldState.roster.invalid) {
    showWarn("花名册表头校验未通过，已停止识别", buildWarnBody(q("#rosterFileInfo").textContent.replace("文件：", ""), fieldState.roster.headers || [], [], []));
    return;
  }
  if (!loadDept().length) { toast("请先在【配置】里维护部门编码和名称"); return; }
  buildRosterMap();

  var h = Object.keys(billRaw[0]);
  var ai = Number(q("#selAmt").value);
  var pi = Number(q("#selPay").value);
  var ei = -1;
  var ni = Number(q("#selName").value);
  var bwi = Number(q("#selBillWay").value);

  validRows = []; unmatchRows = []; excludedRows = []; collectRows = [];
  var manual = loadMap();
  var payOf = function (row) {
    return pi >= 0 ? String(row[h[pi]] === undefined || row[h[pi]] === null ? "" : row[h[pi]]).trim() : "";
  };

  billRaw.forEach(function (row) {
    var pay = payOf(row);
    var amt = Number(row[h[ai]] || 0);
    var nm = ni >= 0 ? String(row[h[ni]] === undefined || row[h[ni]] === null ? "" : row[h[ni]]).trim() : "";
    var nk = normName(nm);
    var wayNo = bwi >= 0 ? normWay(row[h[bwi]]) : "";

    /* 到付单不自动匹配，全部交人工：选部门加入账单，或直接删除 */
    if (pay.indexOf("到付") > -1) {
      collectRows.push({ name: nm, amt: amt, pay: pay, row: row, state: "pending", code: "", dept: "", no: rosterNoOf(nm) || "", type: empType(rosterNoOf(nm)),
        refDept: (rosterByName[normName(nm)] || {}).deptVal || "" });
      return;
    }

    /* 人员映射优先级最高：工号或姓名命中了手动映射，就以映射里的部门为准，不再取花名册部门 */
    var preNo = "";
    var preWay = wayNo ? rosterByWay[wayNo] : null;
    if (preWay && !preWay.conflict && preWay.no) preNo = String(preWay.no).trim();
    if (!preNo && rosterByName[nk] && !rosterByName[nk].conflict && rosterByName[nk].no) preNo = String(rosterByName[nk].no).trim();
    var preMk = preNo ? manual[preNo] : null;
    /* 运单号 / 姓名命中多人时，逐个候选工号去人员映射里找，命中就用 */
    if (!preMk) {
      var preCand = [];
      if (preWay && preWay.conflict) preCand = (preWay.list || []).map(function (x) { return String(x.no || "").trim(); }).filter(Boolean);
      else if (rosterByName[nk] && rosterByName[nk].conflict) preCand = rosterNoList(nm);
      for (var ci2 = 0; ci2 < preCand.length; ci2++) {
        var cm = manual[preCand[ci2]];
        if (cm && (cm.code || cm.dept)) { preMk = cm; preNo = preCand[ci2]; break; }
      }
    }
    if (!preMk) preMk = manual["姓名:" + nk];
    if (preMk && (preMk.code || preMk.dept)) {
      validRows.push({ no: preNo || preMk.no || "", name: nm || preMk.name || "", type: preMk.type || (preNo ? empType(preNo) : "未知"),
        code: preMk.code || "", dept: preMk.dept, amt: amt, row: row, pay: pay, src: "人员映射" });
      return;
    }

    /* 运单号优先：花名册按运单号能唯一定位到人时，直接认这条人，不再走姓名匹配（同名也不冲突） */
    var wayHit = wayNo ? rosterByWay[wayNo] : null;
    if (wayHit && wayHit.conflict) {
      var wSameDept = sameDeptOf(wayHit.list);
      var wCands = deptCandsOf(wayHit.list);
      if (!wSameDept && wCands.length) wSameDept = wCands[0].dept;
      if (wSameDept) {
        var wNos = (wayHit.list || []).map(function (x) { return x.no; }).filter(Boolean).join(" / ");
        validRows.push({ no: wNos, name: nm || ((wayHit.list || [])[0] || {}).name || "", type: "未知",
          code: wSameDept.code, dept: wSameDept.name, amt: amt, row: row, pay: pay,
          src: wCands.length === 1 ? "运单号·唯一部门" : "运单号·自动" });
        return;
      }
      unmatchRows.push({ no: (wayHit.list || []).map(function (x) { return x.no; }).join(" / "), name: nm || ((wayHit.list || [])[0] || {}).name || "", dup: true,
        type: "未知", amt: amt, row: row, pay: pay, reason: "未找到部门", refDept: ((wayHit.list || [])[0] || {}).deptVal || "" });
      return;
    }
    if (wayHit && !wayHit.conflict) {
      var wno = wayHit.no || "";
      var wname = wayHit.name || nm;
      var wrm = { conflict: false, no: wno, name: wname, deptVal: wayHit.deptVal };
      var wmk = (wno ? manual[String(wno).trim()] : null) || (normName(wname) ? manual["姓名:" + normName(wname)] : null);
      if (wmk && (wmk.code || wmk.dept)) {
        validRows.push({ no: wno || wmk.no || "", name: wname, type: wmk.type || empType(wno), code: wmk.code || "", dept: wmk.dept, amt: amt, row: row, pay: pay, src: "人员映射" });
        return;
      }
      if (wno && isPublicAcct(wno)) {
        unmatchRows.push({ no: wno, name: wname, type: empType(wno), amt: amt, row: row, pay: pay,
          reason: empType(wno) || "公共账号", refDept: wrm.deptVal || "" });
        return;
      }
      if (wno && !classify(wno)) {
        unmatchRows.push({ no: wno, name: wname, type: "未知", amt: amt, row: row, pay: pay, reason: "未知工号段", refDept: wrm.deptVal || "" }); return;
      }
      if (isOuterNo(wno)) {
        unmatchRows.push({ no: wno, name: wname, type: empType(wno), amt: amt, row: row, pay: pay, reason: empType(wno) || "需人工确认", refDept: wrm.deptVal || "" }); return;
      }
      if (!wrm.deptVal) { unmatchRows.push({ no: wno, name: wname, type: wno ? empType(wno) : "未知", amt: amt, row: row, pay: pay, reason: reasonOf(wno ? empType(wno) : "", "dept") }); return; }
      var wOrgC = noOrgConflict(wno);
      if (wOrgC) {
        unmatchRows.push({ no: wno, name: wname, type: wno ? empType(wno) : "未知", amt: amt, row: row, pay: pay,
          reason: "同工号·多个核算组织", refDept: wOrgC.deptVal });
        return;
      }
      var wdHit = findDeptByPath(wrm.deptVal);
      var wd = wdHit && wdHit.dept;
      if (!wd) {
        logDeptMatchFail(wname, wrm.deptVal, wdHit);
        unmatchRows.push({ no: wno, name: wname, type: wno ? empType(wno) : "未知", amt: amt, row: row, pay: pay, reason: reasonOf(wno ? empType(wno) : "", "dept"), refDept: wrm.deptVal || "" });
        return;
      }
      if (wdHit.dropped > 0) logDeptMatchHit(wname, wrm.deptVal, wdHit);
      validRows.push({ no: wno, name: wname, type: wno ? empType(wno) : "未知", code: wd.code, dept: wd.name, amt: amt, row: row, pay: pay, src: "运单号匹配" });
      return;
    }

    if (!nk) { unmatchRows.push({ no: "", name: nm, type: "未知", amt: amt, row: row, pay: pay, reason: "未找到姓名" }); return; }

    var rm = rosterByName[nk];
    /* 工号映射优先：同名不同人时姓名键会串号，工号才是唯一标识 */
    var mk = (rm && rm.no && !rm.conflict) ? manual[String(rm.no).trim()] : null;
    if (!mk) mk = manual["姓名:" + nk];
    if (mk && (mk.code || mk.dept)) {
      validRows.push({ no: mk.no || (rm && rm.no) || "", name: nm, type: mk.type || "未知", code: mk.code || "", dept: mk.dept, amt: amt, row: row, pay: pay, src: "人员映射" });
      return;
    }
    if (!rm) { unmatchRows.push({ no: "", name: nm, type: "未知", amt: amt, row: row, pay: pay, reason: "未找到姓名" }); return; }
    if (rm.conflict) {
      var cand = rosterNoList(nm);
      /* 同名的几条记录其实是同一个工号、该工号又挂了多个核算组织 -> 真冲突，先拦 */
      if (cand.length === 1) {
        var cOrg = noOrgConflict(cand[0]);
        if (cOrg) {
          unmatchRows.push({ no: cand[0], name: nm, type: empType(cand[0]), amt: amt, row: row, pay: pay,
            reason: "同工号·多个核算组织", refDept: cOrg.deptVal });
          return;
        }
      }
      var nSameDept = sameDeptOf(rm.list || []);
      var sameType = "未知";
      if (cand.length) {
        var t0 = empType(cand[0]);
        var allSame = cand.every(function (x) { return empType(x) === t0; });
        if (allSame) sameType = t0;
      }
      var nCands = deptCandsOf(rm.list || []);
      /* 规则：只要花名册里有部门就归入，不因同名 / 工号不同 / 部门不同拦人工。
         同名多候选且部门不一致时取花名册里第一条的部门，并在工号列列出全部候选、来源列标「同名·自动」。 */
      if (nSameDept) {
        validRows.push({ no: cand.join(" / "), name: nm, type: sameType,
          code: nSameDept.code, dept: nSameDept.name, amt: amt, row: row, pay: pay, src: "同名·同部门" });
        return;
      }
      if (nCands.length) {
        var nTake = nCands[0].dept;
        validRows.push({ no: cand.join(" / "), name: nm, type: sameType,
          code: nTake.code, dept: nTake.name, amt: amt, row: row, pay: pay,
          src: nCands.length === 1 ? "同名·唯一部门" : "同名·自动" });
        return;
      }
      /* 全部候选在花名册里都没有部门：只能人工选 */
      unmatchRows.push({ no: cand.join(" / "), name: nm, dup: true, type: sameType, amt: amt, row: row, pay: pay,
        reason: "未找到部门", refDept: ((rm.list || [])[0] || {}).deptVal || "" });
      return;
    }
    var rmNo = rm.no || "";
    var nOrgC = noOrgConflict(rmNo);
    if (nOrgC) {
      unmatchRows.push({ no: rmNo, name: nm, type: rmNo ? empType(rmNo) : "未知", amt: amt, row: row, pay: pay,
        reason: "同工号·多个核算组织", refDept: nOrgC.deptVal });
      return;
    }
    if (rmNo && isPublicAcct(rmNo)) {
      unmatchRows.push({ no: rmNo, name: nm, type: empType(rmNo), amt: amt, row: row, pay: pay,
        reason: empType(rmNo) || "公共账号", refDept: rm.deptVal || "" });
      return;
    }
    /* 不在人员类型规则里的工号段：一律进未匹配等人工确认 */
    if (rmNo && !classify(rmNo)) {
      unmatchRows.push({ no: rmNo, name: nm, type: "未知", amt: amt, row: row, pay: pay, reason: "未知工号段", refDept: rm.deptVal || "" });
      return;
    }
    /* 外包 / 供应商员工不自动归属，一律进未匹配等人工选部门 */
    if (isOuterNo(rmNo)) {
      unmatchRows.push({ no: rmNo, name: nm, type: empType(rmNo), amt: amt, row: row, pay: pay,
        reason: empType(rmNo) || "需人工确认", refDept: rm.deptVal || "" });
      return;
    }
    if (!rm.deptVal) { unmatchRows.push({ no: rmNo, name: nm, type: rmNo ? empType(rmNo) : "未知", amt: amt, row: row, pay: pay, reason: reasonOf(rmNo ? empType(rmNo) : "", "dept") }); return; }

    var dHit = findDeptByPath(rm.deptVal);
    var d = dHit && dHit.dept;
    if (!d) {
      logDeptMatchFail(nm, rm.deptVal, dHit);
      unmatchRows.push({ no: rmNo, name: nm, type: rmNo ? empType(rmNo) : "未知", amt: amt, row: row, pay: pay, reason: reasonOf(rmNo ? empType(rmNo) : "", "dept"), refDept: rm.deptVal || "" });
      return;
    }
    if (dHit.dropped > 0) logDeptMatchHit(nm, rm.deptVal, dHit);

    validRows.push({ no: rm.no || "", name: nm, type: rm.no ? empType(rm.no) : "未知", code: d.code, dept: d.name, amt: amt, row: row, pay: pay, src: dHit.dropped > 0 ? "姓名匹配·逐级" : "姓名匹配" });
  });

  /* 需要人工确认的行：先按花名册路径把核算部门预选好，人工只需核实后点保存 */
  function attachSug(list) {
    list.forEach(function (u) {
      if (u.sug || !u.refDept) return;
      /* 公共账号每单部门都可能不同，预选反而容易批量归错，一律留空手动选 */
      if (isPublicAcct(u.no) || /公共|前台|公用/.test(typeText(u.type))) return;   /* 公共账号不自动预选，但保留花名册路径，保存后好按同一路径联动 */
      var h = findDeptByPath(u.refDept);
      if (h && h.dept) u.sug = h.dept.code;
    });
  }
  attachSug(unmatchRows);
  attachSug(collectRows);

  renderAll();
  q("#resultWrap").classList.remove("hide");
  q("#btnExport").classList.remove("hide");
  switchTab("unmatch");
  q("#resultWrap").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ---------- 编辑操作 ---------- */
function changeValidDept(i, code) {
  var d = findDeptByValue(code);
  if (!d) return;
  var it = validRows[i];
  it.code = d.code; it.dept = d.name; it.src = "手动调整";
  renderAll();
  toast("已改为 " + d.name);
}
async function voidValidRow(i) {
  var it = validRows[i];
  if (!(await mtConfirm({ title:"移出有效统计", text:"把工号 " + it.no + " 这条 ¥" + it.amt.toFixed(2) + " 移出有效统计？", ok:"移出", danger:true }))) return;
  validRows.splice(i, 1);
  var h = Object.keys(billRaw[0]);
  excludedRows.push({ row: it.row, pay: String(it.row[h[Number(q("#selPay").value)]] || ""), reason: "手动移出有效统计", amt: it.amt });
  renderAll();
}
/* 同名多人 / 同运单号多人：这些人的花名册部门都能查到、且指向同一个核算组织时，
   就不再拦成「需确认」——最终要的是核算部门，部门一致就能直接归集 */
function sameDeptOf(list) {
  if (!list || !list.length) return null;
  var dept = null, bad = false;
  list.forEach(function (x) {
    var hit = findDeptByPath(x.deptVal || "");
    var d = hit && hit.dept;
    if (!d) { bad = true; return; }
    if (!dept) dept = d;
    else if (String(d.code) !== String(dept.code) || String(d.name) !== String(dept.name)) bad = true;
  });
  return bad ? null : dept;
}
/* 同一个工号在花名册里出现多次、且解析出多个不同核算组织：真冲突，必须人工定
   （多条部门只是挂在同一个核算组织下则不算冲突） */
function noOrgConflict(no) {
  var key = String(no || "").trim();
  if (!key) return null;
  var r = rosterMap[key];
  if (!r || !r.conflict) return null;
  var orgs = [];
  (r.list || []).forEach(function (a) {
    var h = findDeptByPath(a.deptVal || "");
    var d = h && h.dept;
    if (d && !orgs.some(function (o) { return String(o.code) === String(d.code) && String(o.name) === String(d.name); })) orgs.push(d);
  });
  if (orgs.length <= 1) return null;
  return { orgs: orgs, deptVal: ((r.list || [])[0] || {}).deptVal || "" };
}
/* 公共账号（前台 O / F 之类）：每单归属部门都可能不同，一律不自动归属、也不做预选，只交人工 */
function isPublicAcct(no) {
  var r = classify(no);
  if (!r) return false;
  return /公共|前台|公用/.test(String(r.label || ""));
}
/* 同名 / 同运单号多人时，把每个候选能查到的部门都解析出来（查不到的不算） */
function deptCandsOf(list) {
  return (list || []).map(function (x) {
    var hit = findDeptByPath(x.deptVal || "");
    return { item: x, dept: hit && hit.dept };
  }).filter(function (o) { return !!o.dept; });
}
function rosterNoList(name) {
  var it = rosterByName[normName(name)];
  if (!it) return [];
  var out = [], seen = {};
  var arr = it.conflict ? (it.list || []) : [{ no: it.no }];
  arr.forEach(function (a) {
    var no = String(a.no || "").trim();
    if (no && !seen[no]) { seen[no] = 1; out.push(no); }
  });
  return out;
}
function rosterNoOf(name) {
  var rm = rosterByName[normName(name)];
  return (rm && !rm.conflict) ? (rm.no || "") : "";
}
/* 到付清单里同名多行：给其中一行选定部门后，其它还没选部门的同名行自动预选同一个核算组织 */
function propagateCollectSug(i, code) {
  var src = collectRows[i];
  if (!src || !code) return 0;
  var key = normName(src.name || "");
  var n = 0;
  collectRows.forEach(function (r, j) {
    if (j === i) return;
    if (r.code || r.state !== "pending") return;
    if (normName(r.name || "") !== key) return;
    r.sug = code;
    n++;
  });
  return n;
}
function joinCollect(i) {
  var it = collectRows[i];
  if (!it) return;
  var sel = document.querySelector('.pick-collect[data-idx="' + i + '"]');
  var code = sel ? (sel.getAttribute("data-code") || "") : "";
  if (!code) { toast("请选择部门"); return; }
  var d = findDeptByValue(code);
  if (!d) { toast("部门不存在，请重新选择"); return; }
  it.code = d.code; it.dept = d.name;
  it.no = it.no || rosterNoOf(it.name);
  it.type = it.no ? empType(it.no) : "未知";
  if (!it._v) {
    it._v = { no: it.no, name: it.name, type: it.type, code: it.code, dept: it.dept, amt: it.amt, row: it.row, pay: it.pay, src: "到付人工加入" };
    validRows.push(it._v);
  } else {
    it._v.code = it.code; it._v.dept = it.dept; it._v.no = it.no; it._v.type = it.type;
  }
  it.sug = d.code;
  propagateCollectSug(i, d.code);
  it.state = "joined";
  renderAll();
  toast("已加入：" + (it.name || "该行") + " -> " + d.name);
}
function dropCollect(i) {
  var it = collectRows[i];
  if (!it) return;
  if (it._v) {
    var idx = validRows.indexOf(it._v);
    if (idx > -1) validRows.splice(idx, 1);
    it._v = null;
  }
  it.state = "dropped";
  renderAll();
  toast("已删除该到付单：" + (it.name || "") + " ¥" + Number(it.amt || 0).toFixed(2));
}
function restoreCollect(i) {
  var it = collectRows[i];
  if (!it) return;
  it.state = "pending";
  renderAll();
}
var pendingBind = null;

function confirmUnmatch(i) {
  var sel = document.querySelector('.pick-unmatch[data-idx="' + i + '"]');
  var code = sel ? (sel.getAttribute("data-code") || "") : "";
  if (!code) { toast("请选择部门"); return; }
  var d = findDeptByValue(code);
  if (!d) { toast("部门已变更，重新选"); return; }
  var it = unmatchRows[i];
  if (!it) return;
  /* 公共账号每单部门都特殊，不弹绑定，保存后同路径的一起预选，不写部门映射 */
  if (isPublicAcct(it.no) || /公共|前台|公用/.test(String(it.type || ""))) {
    commitUnmatchRow(it, d);
    return;
  }
  /* 花名册有部门、部门映射里没有这条路径：问一句要不要绑定，两个按钮都会把单据归入明细 */
  var refPath = it.refDept || "";
  if (refPath) {
    var hit = findDeptByPath(refPath);
    if (!(hit && hit.dept)) {
      askAddDeptMapping(refPath, d, (it.name || it.no || "该行") + " -> " + d.name, function () {
        commitUnmatchRow(it, d);
      });
      return;
    }
  }
  commitUnmatchRow(it, d);
}
/* 保存：这一条直接进明细清单，不再写人员映射（人员映射统一去设置里维护） */
function commitUnmatchRow(it, d) {
  var idx = unmatchRows.indexOf(it);
  if (idx < 0) return;
  validRows.push({ no: it.no || "", name: it.name, type: it.type, code: d.code, dept: d.name,
    amt: it.amt, row: it.row, pay: it.pay || "", src: "手动指定" });
  unmatchRows.splice(idx, 1);
  var n = propagateUnmatchSug(it.refDept, d.code);
  renderAll();
  toast("已归入：" + (it.name || it.no || "该行") + " -> " + d.name + (n ? "，另有 " + n + " 条待归入" : ""));
}
/* 同一花名册部门路径的未匹配行，一起预选刚选定的核算组织，省得一条条选 */
function propagateUnmatchSug(path, code) {
  var p = normDeptPath(deepClean(path || ""));
  if (!p || !code) return 0;
  var n = 0;
  unmatchRows.forEach(function (u) {
    if (u.sug || !u.refDept) return;
    if (normDeptPath(deepClean(u.refDept)).toLowerCase() !== p.toLowerCase()) return;
    u.sug = code; n++;
  });
  return n;
}
/* 部门映射新增后，重新给所有还没预选的行算一遍 */
function resugAll() {
  var n = 0;
  unmatchRows.forEach(function (u) {
    if (u.sug || !u.refDept) return;
    var h = findDeptByPath(u.refDept);
    if (h && h.dept) { u.sug = h.dept.code; n++; }
  });
  return n;
}

function closeBindDept() {
  hideMask(q("#modalBindDept"));
  pendingBind = null;
}

function applyBind(withMap, rowOnly) {
  if (!pendingBind) return;
  var p = pendingBind;
  var d = findDeptByValue(p.code);
  if (!d) { closeBindDept(); toast("部门已变更，重新选"); return; }

  if (withMap) {
    var m = loadMap();
    var entry = { no: p.no || "", name: p.name, type: (unmatchRows[p.i] || {}).type || "", code: d.code, dept: d.name, ts: Date.now() };
    var nk2 = normName(p.name);
    /* 只写一条：有工号就按工号存，工号无效（空 / #N/A 等）才用姓名做键，
       避免同一个人出现两条映射记录，也避免同名不同人被一条姓名键串到同一个部门 */
    var mapKey = String(p.no || "").trim() || (nk2 ? "姓名:" + nk2 : "");
    if (mapKey) {
      m[mapKey] = entry;
      if (p.no && nk2 && m["姓名:" + nk2] && String(m["姓名:" + nk2].no || "") === String(p.no)) delete m["姓名:" + nk2];
      saveMap(m);
    }
  }

  var keep = [];
  unmatchRows.forEach(function (u, idx) {
    var uk = !(isBadNo(u.no) || /^#/.test(String(u.no || ""))) ? String(u.no) : (normName(u.name) ? "姓名:" + normName(u.name) : "");
    var samePerson = !!p.no && String(u.no || "") === String(p.no);
    if (rowOnly ? idx === p.i : (withMap && p.key ? uk === p.key : (idx === p.i || samePerson))) {
      validRows.push({ no: u.no || "", name: u.name, type: u.type, code: d.code, dept: d.name, amt: u.amt, row: u.row, pay: u.pay || "", src: withMap ? "人员映射" : "手动指定" });
    } else keep.push(u);
  });
  unmatchRows = keep;
  renderAll();
  var label = (p.name || p.no || "该行") + " -> " + d.name;
  closeBindDept();
  var baseMsg = p.autoMsg || (withMap ? "已绑定并写入人员映射：" + label + "（下次自动匹配）"
      : rowOnly ? "已指定：" + label + "（仅本行生效，同工号其他单据仍在未匹配）"
      : "已指定：" + label + "（本批同工号一起生效，未写入映射）");
  toast(baseMsg);
  /* 原因是「未找到部门」时，顺手问一句要不要把花名册里的路径补进部门映射 */
  if (p.reason === "未找到部门" && p.refDept) askAddDeptMapping(p.refDept, d, label);
}

var pendingDeptAdd = null;
function askAddDeptMapping(path, d, label, after) {
  var p = normDeptPath(deepClean(path));
  if (!p) { if (after) after(); return; }
  var exist = loadDept().some(function (x) {
    return normDeptPath(deepClean(x.admin)).toLowerCase() === p.toLowerCase();
  });
  if (exist) { if (after) after(); return; }
  pendingDeptAdd = { path: p, code: d.code, acct: (d.acct || d.name || ""), label: label || "", after: after || null };
  q("#addDeptBody").innerHTML =
    "花名册里的部门在「部门映射」里没有："+
    '<div class="mono" style="font-size:var(--font-base);color:var(--min-gray);word-break:break-all;margin:var(--space-2) 0;">' + esc(p) + "</div>" +
    "绑到 <b>" + esc(d.acct || d.name) + "</b>（" + esc(d.code || "—") + "）？<br>" +
    '<span class="muted" style="font-size:var(--font-base);">确认绑定＝写入部门映射，下次同路径自动匹配；仅本次生效＝不写映射，下次还要再选。</span>';
  showMask(q("#modalAddDept"));
}
function closeAddDept() {
  hideMask(q("#modalAddDept"));
  var p = pendingDeptAdd; pendingDeptAdd = null; return p;
}
/* 仅本次生效：不写部门映射，单据照常归入明细 */
function skipAddDept() {
  var p = closeAddDept();
  if (p && p.after) p.after();
}
function confirmAddDept() {
  if (!pendingDeptAdd) return;
  var list = loadDept();
  var p = pendingDeptAdd.path;
  var dup = list.some(function (x) { return normDeptPath(deepClean(x.admin)).toLowerCase() === p.toLowerCase(); });
  var after = pendingDeptAdd.after;
  if (!dup) {
    list.push(normDeptItem({ code: pendingDeptAdd.code, admin: p, acct: pendingDeptAdd.acct }));
    saveDept(list);
    deptCntCache = null;
    try { renderDept(); } catch (e) {}
    var n = resugAll();
    toast("已绑定：" + p + (n ? "，另有 " + n + " 条已预选" : ""));
  } else {
    toast("该路径已在部门映射里");
  }
  closeDeptDlgSilently();
  if (after) after();
}
function closeDeptDlgSilently() {
  hideMask(q("#modalAddDept"));
  pendingDeptAdd = null;
}

function bindDeptYes() { applyBind(true, false); }
function bindDeptNo() { applyBind(false, false); }
function bindDeptRow() { applyBind(false, true); }

/* 一键把「已按花名册路径预选好部门」的未匹配行归入对应核算组织，人工只核实结果 */
async function applyAllSuggested() {
  var pick = unmatchRows.filter(function (u) { return !!u.sug; });
  if (!pick.length) { toast("当前没有可预选的单据"); return; }
  if (!(await mtConfirm({ title:"批量归入核算组织", text:"把 " + pick.length + " 条已预选部门的单据直接归入对应核算组织？\n不写入人员映射，归完可在「明细清单」里改部门或移出。", ok:"归入" }))) return;
  var done = 0;
  unmatchRows = unmatchRows.filter(function (u) {
    if (!u.sug) return true;
    var d = findDeptByValue(u.sug);
    if (!d) return true;
    validRows.push({ no: u.no || "", name: u.name, type: u.type, code: d.code, dept: d.name, amt: u.amt, row: u.row, pay: u.pay || "", src: "按花名册预选" });
    done++;
    return false;
  });
  renderAll();
  toast(done ? "已归入 " + done + " 条" : "预选已失效，重新选择");
}

async function ignoreUnmatch(i) {
  var it = unmatchRows[i];
  if (!(await mtConfirm({ title:"忽略这条记录", text:"忽略 " + (it.name || it.no) + " 这条记录？将移入人工忽略清单。", ok:"忽略" }))) return;
  unmatchRows.splice(i, 1);
  excludedRows.push({ idx: billRaw.indexOf(it.row), row: it.row, pay: "（人工忽略）", reason: "手动忽略，不计入统计", amt: it.amt });
  renderAll();
}

/* ---------- 搜索 ---------- */
function onSearch(v) {
  keyword = String(v || "").trim().toLowerCase();
  if (keyword) switchTab("search");
  else if (curTab === "search") switchTab("unmatch");
}
function clearSearch() {
  q("#searchInput").value = "";
  keyword = "";
  if (curTab === "search") switchTab("unmatch");
  else renderTable(curTab);
}
function matchRow(no, name, code, dept, typeTxt) {
  if (!keyword) return false;
  var pool = [no, name, code, dept, typeTxt].join(" ").toLowerCase();
  return pool.indexOf(keyword) > -1;
}

/* ---------- 渲染 ---------- */
function renderAll() {
  var sumMap = {};
  validRows.forEach(function (it) {
    var key = it.code + "|" + it.dept;
    if (!sumMap[key]) sumMap[key] = { code: it.code, dept: it.dept, count: 0, total: 0 };
    sumMap[key].count++;
    sumMap[key].total += it.amt;
  });
  sumRows = Object.keys(sumMap).map(function (k) { return sumMap[k]; });

  var h = Object.keys(billRaw[0] || {});
  var ai = Number(q("#selAmt").value);
  var rawTotal = 0;
  billRaw.forEach(function (r) { rawTotal += Number(r[h[ai]] || 0); });
  var exMoney = 0;
  excludedRows.forEach(function (e) { exMoney += Number(e.amt !== undefined ? e.amt : (e.row[h[ai]] || 0)); });
  var pendingRows = collectRows.filter(function (r) { return r.state === "pending"; });
  var droppedRows = collectRows.filter(function (r) { return r.state === "dropped"; });
  var joinedRows = collectRows.filter(function (r) { return r.state === "joined"; });
  var pendingMoney = 0;
  pendingRows.forEach(function (r) { pendingMoney += Number(r.amt || 0); });
  var droppedMoney = 0;
  droppedRows.forEach(function (r) { droppedMoney += Number(r.amt || 0); });
  var valMoney = 0;
  validRows.forEach(function (v) { valMoney += v.amt; });
  var unMoney = 0;
  unmatchRows.forEach(function (u) { unMoney += u.amt; });

  var banner = q("#eqBanner");
  var left = rawTotal - exMoney;
  var right = valMoney + unMoney + pendingMoney + droppedMoney;
  if (Math.abs(left - right) < 0.01) {
    if (pendingRows.length || unmatchRows.length) {
      banner.className = "banner-check banner-warn";
      banner.textContent = "金额校验正确：原始 " + rawTotal.toFixed(2) + " - 人工忽略 " + exMoney.toFixed(2) + " = 有效 " + valMoney.toFixed(2) + " + 未匹配 " + unMoney.toFixed(2) + " + 到付待处理 " + pendingMoney.toFixed(2) + " + 到付已删 " + droppedMoney.toFixed(2) + "。还有 " + (pendingRows.length + unmatchRows.length) + " 条待处理";
    } else {
      banner.className = "banner-check banner-ok";
      banner.textContent = "金额校验通过：原始 " + rawTotal.toFixed(2) + " - 人工忽略 " + exMoney.toFixed(2) + " = 有效 " + valMoney.toFixed(2) + "，所有单据已归属部门";
    }
  } else {
    banner.className = "banner-check banner-warn";
    banner.textContent = "金额校验不匹配：原始 - 人工忽略 = " + left.toFixed(2) + "，有效 + 未匹配 + 到付待处理 + 到付已删 = " + right.toFixed(2) + "，请核对";
  }

  var inner = 0, outer = 0;
  validRows.forEach(function (v) {
    if (isOuterNo(v.no)) outer++;
    else inner++;
  });

  q("#summaryBox").innerHTML =
    '<div class="sm-title">本次匹配结果</div>' +
    '<div class="sm-main">本次匹配成功 <b>' + validRows.length + '</b> 条，内部员工 <b>' + inner + '</b> 条，外包/供应商 <b>' + outer + '</b> 条，到付待处理 <b>' + pendingRows.length + '</b> 条，未匹配 <b>' + unmatchRows.length + '</b> 条。</div>';
  q("#statBox").innerHTML =
    statCard("原始单据总数", billRaw.length) +
    statCard("到付单", collectRows.length) +
    statCard("到付待处理", pendingRows.length + " / ¥ " + pendingMoney.toFixed(2)) +
    statCard("有效成功单据", validRows.length) +
    statCard("有效合计金额", "¥ " + valMoney.toFixed(2)) +
    statCard("未匹配待处理", unmatchRows.length) +
    statCard("外包/供应商", outer) +
    statCard("忽略单据", excludedRows.length + " / ¥ " + exMoney.toFixed(2));

  renderTable(curTab);
}

function statCard(k, v) {
  return '<div class="stat-card"><div class="label">' + k + '</div><div class="val">' + v + "</div></div>";
}

function switchTab(tab) {
  curTab = tab;
  var items = document.querySelectorAll("#resultTabBar .tab-item");
  Array.prototype.forEach.call(items, function (el) {
    if (el.getAttribute("data-tab") === tab) el.classList.add("active");
    else el.classList.remove("active");
  });
  renderTable(tab);
}

var deptCntCache = null;
function deptCodeCounts() {
  if (deptCntCache) return deptCntCache;
  var cnt = {};
  loadDept().forEach(function (d) { var c = String(d.code || "").trim(); if (c) cnt[c] = (cnt[c] || 0) + 1; });
  deptCntCache = cnt;
  return cnt;
}
/* 同一个核算组织编码被多个分部门共用时，标签后面补上级路径末段，便于区分 */
function deptLabelOf(d, plain) {
  var nm = d.acct || d.name || d.admin || "";
  var label = d.code ? (nm + "（" + d.code + "）") : nm;
  var c = String(d.code || "").trim();
  /* 未匹配清单 / 到付清单里是按核算组织手动选部门，不看小组后缀，标签保持干净 */
  if (plain) return label;
  var cnt = deptCodeCounts();
  if (c && cnt[c] > 1) {
    var seg = String(d.admin || "").split("/").filter(Boolean).pop() || "";
    if (seg && seg !== nm) label += " · " + seg;
  }
  return label;
}
var dpWrap = null;
function dpPanelOf() { return q("#deptPickPanel"); }
function closeDeptPick() {
  var pn = dpPanelOf();
  if (pn) pn.style.display = "none";
  dpWrap = null;
}
function filterDeptPick() {
  var kw = nzKey((q("#deptPickSearch") || {}).value || "");
  var plain = true; /* 下拉候选一律只显示「核算组织名称（编码）」，不再带小组后缀、同一核算组织只列一条 */
  var list = loadDept().filter(function (d) {
    if (!kw) return true;
    var hay = nzKey(d.code) + " " + nzKey(d.acct) + " " + nzKey(d.admin) + " " + nzKey(d.name);
    return hay.indexOf(kw) > -1;
  });
  if (plain) {
    /* 手工选核算组织时不看小组后缀，同一核算组织（编码+名称）只列一条，避免一长串一模一样 */
    var seen = {};
    list = list.filter(function (d) {
      var k = String(d.code || "").trim() + "|" + normDeptPath(deepClean(d.acct || d.name || d.admin || "")).toLowerCase();
      if (seen[k]) return false;
      seen[k] = 1;
      return true;
    });
  }
  var box = q("#deptPickList");
  if (!list.length) { box.innerHTML = '<div class="dp-empty">没有匹配的部门</div>'; return; }
  box.innerHTML = list.map(function (d) {
    var on = dpWrap && dpWrap.getAttribute("data-code") === d.code;
    return '<div class="dp-item' + (on ? " active" : "") + '" data-code="' + esc(d.code) + '" title="' + esc(d.admin || "") + '">' +
      '<span class="dp-name">' + esc(deptLabelOf(d, plain)) + '</span></div>';
  }).join("");
  Array.prototype.forEach.call(box.querySelectorAll(".dp-item"), function (el) {
    el.onclick = function () { chooseDeptPick(el.getAttribute("data-code")); };
  });
}
function openDeptPick(btn) {
  var wrap = btn.parentNode;
  if (dpWrap === wrap) { closeDeptPick(); return; }
  dpWrap = wrap;
  var pn = dpPanelOf();
  var r = btn.getBoundingClientRect();
  var w = Math.max(260, r.width);
  var left = Math.min(r.left, window.innerWidth - w - 12);
  var top = r.bottom + 4;
  var maxH = 300;
  if (top + maxH > window.innerHeight - 8) top = Math.max(8, r.top - maxH - 4);
  pn.style.left = Math.max(8, left) + "px";
  pn.style.top = top + "px";
  pn.style.width = w + "px";
  pn.style.display = "block";
  q("#deptPickSearch").value = "";
  filterDeptPick();
  setTimeout(function () { q("#deptPickSearch").focus(); }, 0);
}
function toggleDeptPick(btn) { openDeptPick(btn); }
function chooseDeptPick(code) {
  if (!dpWrap) return;
  var d = findDeptByValue(code);
  var wrap = dpWrap;
  var plain = /pick-unmatch|pick-collect|pick-manual/.test(wrap.className);
  if (d) {
    wrap.setAttribute("data-code", d.code);
    var btn = wrap.querySelector(".dp-btn");
    if (btn) btn.innerHTML = esc(deptLabelOf(d, plain)) + ' <span class="dp-arrow">▾</span>';
    /* 配置 → 人员映射的新增行：只记下选择，等点「添加映射」再落配置 */
    if (/pick-manual-new/.test(wrap.className)) {
      closeDeptPick();
      var noInp = q("#inpMapNo");
      if (noInp && noInp.value.trim()) q("#inpMapName").focus();
      return;
    }
    if (wrap.getAttribute("data-valid") === "1") {
      var i = Number(wrap.getAttribute("data-idx"));
      changeValidDept(i, d.code);
    } else if (/pick-collect/.test(wrap.className)) {
      var ci = Number(wrap.getAttribute("data-idx"));
      if (collectRows[ci]) collectRows[ci].sug = d.code;   /* 本行也要记住，重绘后不丢 */
      if (propagateCollectSug(ci, d.code)) { closeDeptPick(); renderTable("collect"); return; }
    }
  }
  closeDeptPick();
}
function deptPickHtml(cls, idx, code, isValid) {
  var d = code ? findDeptByValue(code) : null;
  var plain = true; /* 三处清单的下拉统一只显示「核算组织名称（编码）」，不再带小组后缀 */
  return '<div class="dp-wrap ' + cls + '" data-idx="' + idx + '" data-code="' + esc(code || "") + '" data-valid="' + (isValid ? "1" : "0") + '">' +
    '<button  class="dp-btn" onclick="EXPRESS.toggleDeptPick(this)">' +
    (d ? esc(deptLabelOf(d, plain)) : '<span class="dp-ph">-- 选择部门 --</span>') + ' <span class="dp-arrow">▾</span></button></div>';
}
function deptOptions(selected, kw) {
  var opts = '<option value="">-- 选择部门 --</option>';
  var list = loadDept();
  var k = nzKey(kw || "");
  if (k) {
    list = list.filter(function (d) {
      var hay = nzKey(d.code) + " " + nzKey(d.acct) + " " + nzKey(d.admin) + " " + nzKey(d.name);
      return hay.indexOf(k) > -1;
    });
  }
  var seenKey = {}, hasSel = false;
  list.forEach(function (d) {
    var label = d.code ? (d.acct + "（" + d.code + "）") : d.acct;
    var optKey = String(d.code || "").trim() + "|" + normDeptPath(deepClean(d.acct || d.name || ""));
    if (seenKey[optKey.toLowerCase()]) return;
    seenKey[optKey.toLowerCase()] = 1;
    if (d.code && d.code === selected) hasSel = true;
    opts += '<option value="' + esc(d.code) + '"' + (d.code === selected ? " selected" : "") + ' title="' + esc(d.admin) + '">' + esc(label) + "</option>";
  });
  /* 搜索会把当前选中项筛掉时，补一条保留它，避免一输入就丢选择 */
  if (selected && !hasSel) {
    var keepD = findDeptByValue(selected);
    if (keepD) opts += '<option value="' + esc(keepD.code) + '" selected title="' + esc(keepD.admin) + '">' + esc(deptLabelOf(keepD, true)) + "</option>";
  }
  return opts;
}

/* v1.92：清单里「工号」「姓名」按单行排版，姓名不再被挤成竖排 */
var RESULT_COL_CLASS = { "工号": "rc-no", "姓名": "rc-name" };

function renderTable(tab) {
  var thead = q("#resultThead");
  var tbody = q("#resultTbody");
  var tip = q("#editTip");
  thead.innerHTML = ""; tbody.innerHTML = "";

  var h = Object.keys(billRaw[0] || {});
  var ai = Number(q("#selAmt").value);
  var ei = -1;
  var ni = Number(q("#selName").value);

  var heads = [], rows = [];

  if (tab === "sum") {
    heads = ["部门", "部门编码", "应付金额", "不含税金额", "税率", "数量"];
    var list = sumRows.slice();
    if (keyword) list = list.filter(function (r) { return matchRow("", "", r.code, r.dept, "") || (r.code + r.dept).toLowerCase().indexOf(keyword) > -1; });
    list.forEach(function (r) {
      rows.push([r.dept, r.code, r.total.toFixed(2), netOf(r.total), TAX_RATE_TEXT, String(r.count)]);
    });
    tip.textContent = "说明：部门汇总为自动计算，随「明细清单」的调整实时更新。";
  } else if (tab === "valid") {
    heads = ["工号", "姓名", "部门编码", "部门名称", "金额", "来源", "修改部门", "操作"];
    validRows.forEach(function (r, i) {
      if (keyword && !matchRow(r.no, r.name, r.code, r.dept, typeText(r.type))) return;
      rows.push([
        r.no, r.name, r.code, r.dept, r.amt.toFixed(2), r.src || "花名册",
        H(deptPickHtml("", i, r.code, true)),
        H('<div class="cell-ops"><button class="op-btn" onclick="EXPRESS.voidValidRow(' + i + ')">移出</button></div>')
      ]);
    });
    tip.textContent = "说明：部门选择框可直接输入名称或编码检索，选好后立即重算汇总并写回本地配置；「移出」把该单据转到人工忽略清单。";
  } else if (tab === "unmatch") {
    heads = ["工号", "姓名", "人员类型", "未匹配原因", "金额", "选择部门", "操作"];
    unmatchRows.forEach(function (r, i) {
      if (keyword && !matchRow(r.no, r.name, "", "", typeText(r.type))) return;
      /* 原因就是人员类型本身时（外包 / 公共账号 / 未知工号段），和左边那一列重复，统一显示「/」 */
      var reasonTxt = String(r.reason || "");
      if (!reasonTxt || reasonTxt === typeText(r.type)) reasonTxt = "/";
      rows.push([
        r.no || H('<span class="muted">—</span>'), r.name, typeText(r.type), reasonTxt, r.amt.toFixed(2),
        H(deptPickHtml("pick-unmatch", i, r.sug || "") +
        (r.refDept ? '<div class="muted" style="font-size:var(--font-sm);line-height:var(--lh-tight);margin-top:var(--space-1);word-break:break-all;">' + esc(r.refDept) + "</div>" : "")),
        H('<div class="cell-ops"><button class="op-btn op-primary" onclick="EXPRESS.confirmUnmatch(' + i + ')">保存</button>' +
        '<button class="op-btn" onclick="EXPRESS.ignoreUnmatch(' + i + ')">忽略</button></div>')
      ]);
    });
    tip.textContent = "说明：能按花名册路径找到核算部门的单据，下拉框已经帮你预选好，核实无误点「保存」即可；也可点右上角「按预选批量归入」一次全部归入。原因为「未找到部门」的，保存后会问要不要把这条路径补进部门映射。";
  } else if (tab === "collect") {
    heads = ["姓名", "金额", "付款方式", "所属部门", "状态", "选择部门", "操作"];
    collectRows.forEach(function (r, i) {
      if (keyword && !matchRow("", r.name, r.code || "", r.dept || "", "")) return;
      var stateTxt = r.state === "joined" ? '<span class="tag-ok">已加入账单</span>'
                   : r.state === "dropped" ? '<span class="tag-warn">已删除</span>'
                   : '<span class="tag-warn">待处理</span>';
      var ops = "";
      if (r.state === "joined") {
        ops += '<button class="op-btn" onclick="EXPRESS.joinCollect(' + i + ')">更新部门</button>';
      } else {
        ops += '<button class="op-btn op-primary" onclick="EXPRESS.joinCollect(' + i + ')">加入账单</button>';
      }
      if (r.state !== "dropped") ops += '<button class="op-btn" onclick="EXPRESS.dropCollect(' + i + ')">删除</button>';
      else ops += '<button class="op-btn" onclick="EXPRESS.restoreCollect(' + i + ')">恢复</button>';
      rows.push([
        r.name, Number(r.amt || 0).toFixed(2), r.pay || "到付",
        r.code ? (r.code + " " + r.dept) : H('<span class="muted">未选择</span>'),
        H(stateTxt),
        H(deptPickHtml("pick-collect", i, r.code || r.sug || "")),
        H('<div class="cell-ops">' + ops + "</div>")
      ]);
    });
    tip.textContent = "说明：到付单不自动匹配，部门已按花名册路径预选好，核实后点「加入账单」才计入汇总；不需要的单子点「删除」即不计入。";
  } else {
    heads = ["工号", "姓名", "人员类型", "部门编码", "部门名称", "金额", "付款方式", "状态"];
    var res = [];
    validRows.forEach(function (r) {
      if (matchRow(r.no, r.name, r.code, r.dept, typeText(r.type))) res.push([r.no, r.name, typeText(r.type), r.code, r.dept, r.amt.toFixed(2), r.pay || "", "已匹配"]);
    });
    unmatchRows.forEach(function (r) {
      if (matchRow(r.no, r.name, "", "", typeText(r.type))) res.push([r.no, r.name, typeText(r.type), "", "", r.amt.toFixed(2), r.pay || "", "未匹配"]);
    });
    excludedRows.forEach(function (r) {
      var no = String(r.row[h[ei]] || ""), nm = String(r.row[h[ni]] || "");
      var amt = r.amt !== undefined ? Number(r.amt) : Number(r.row[h[ai]] || 0);
      if (matchRow(no, nm, "", "", "")) res.push([no, nm, typeText(empType(no)), "", "", amt.toFixed(2), r.pay, "已忽略"]);
    });
    rows = res;
    tip.textContent = "说明：在当前账单内搜索姓名 / 工号 / 部门 / 人员类型，输入 W 会列出全部外包与供应商记录。";
  }

  var btnSug = q("#btnApplySug");
  if (btnSug) {
    var sugCnt = (tab === "unmatch") ? unmatchRows.filter(function (u) { return !!u.sug; }).length : 0;
    btnSug.style.display = sugCnt ? "" : "none";
    btnSug.textContent = "按预选批量归入（" + sugCnt + " 条）";
  }

  var htr = document.createElement("tr");
  heads.forEach(function (t) {
    var th = document.createElement("th");
    th.textContent = t;
    var hc = RESULT_COL_CLASS[t];
    if (hc) th.className = hc;
    htr.appendChild(th);
  });
  thead.appendChild(htr);

  if (!rows.length) {
    var empty = document.createElement("tr");
    var td = document.createElement("td");
    td.colSpan = heads.length; td.className = "muted";
    td.textContent = tab === "search" ? "没有匹配到记录，换个关键词试试（可输入姓名、工号、部门编码或 W / V）" : "暂无数据";
    empty.appendChild(td); tbody.appendChild(empty); return;
  }

  rows.forEach(function (r) {
    var tr = document.createElement("tr");
    r.forEach(function (v, ci) {
      var td = document.createElement("td");
      var cc = RESULT_COL_CLASS[heads[ci]];
      if (cc) td.className = cc;
      if (v && typeof v === "object" && typeof v.__html === "string") td.innerHTML = v.__html;
      else td.textContent = v;
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
}

/* ---------- 导出 ---------- */
function exportExcel() {
    if (!mtAuthGuard()) return;
  if (!validRows.length && !excludedRows.length && !unmatchRows.length && !collectRows.length) { toast("暂无可导出数据"); return; }
  /* 有原始账单文件就走「复刻原表样式」的导出，失败再退回纯数据导出 */
  if (billBuf && /xlsx$/i.test(fileStore.bill || "")) {
    ensureExcelJS().then(function () { return exportStyled(); }).catch(function () { exportPlain(); });
    return;
  }
  exportPlain();
}

/* 按需加载 exceljs（只有导出时才拉，不拖慢首屏）；离线部署：走本地 vendor 目录 */
var exceljsP = null;
function ensureExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (exceljsP) return exceljsP;
  exceljsP = new Promise(function (res, rej) {
    var s1 = document.createElement("script");
    s1.src = "./vendor/exceljs.min.js";
    s1.onload = function () { res(window.ExcelJS); };
    s1.onerror = function () { rej(new Error("exceljs 加载失败（请检查 vendor/exceljs.min.js 是否存在）")); };
    document.head.appendChild(s1);
  });
  return exceljsP;
}
/* 全站共用这一份加载器（考勤模块按需复用，不再各自实现一遍） */
window.ensureExcelJS = ensureExcelJS;

function styleSnap(cell) {
  /* 深拷贝一份样式，跨工作簿赋值时不能共用对象 */
  try { return JSON.parse(JSON.stringify(cell.style || {})); } catch (e) { return {}; }
}
/* 复刻原账单样式导出：列宽、行高、表头底色 / 字体 / 边框、金额两位小数 */
function exportStyled() {
  var fileName = fileStore.bill || "";
  var lay = getLayout().bill;
  var headRow = Number(lay.headRow) || 2;
  var srcWb = new ExcelJS.Workbook();
  return srcWb.xlsx.load(billBuf).then(function () {
    var srcWs = srcWb.getWorksheet(lay.sheet || "") || srcWb.worksheets[0];
    var wb = new ExcelJS.Workbook();
    var h = Object.keys(billRaw[0] || {});
    var ai = Number(q("#selAmt").value);
    var ni = Number(q("#selName").value);
    var bwi = Number(q("#selBillWay").value);
    var ei = -1;
    /* 运单号取值：优先用账单侧指定的列，取不到就留空 */
    function wayOf(r){
      if (!r || bwi < 0) return "";
      var v = r.row ? r.row[h[bwi]] : "";
      return (v === undefined || v === null) ? "" : String(v).trim();
    }
    /* 人工忽略：按原始账单行号顺序排，字段整行照搬原表 */
    var exSorted = excludedRows.slice().sort(function(a,b){
      var ia = (typeof a.idx === "number" && a.idx >= 0) ? a.idx : billRaw.indexOf(a.row);
      var ib = (typeof b.idx === "number" && b.idx >= 0) ? b.idx : billRaw.indexOf(b.row);
      return ia - ib;
    });

    /* ---------- 明细清单：原表列原样复刻样式，后面追加三列 ---------- */
    var ws = wb.addWorksheet("明细清单", { views: [{ state: "frozen", ySplit: 1 }] });
    var heads = h.concat(["工号（花名册）", "部门编码", "部门名称"]);
    var lastHeadCell = srcWs.getRow(headRow).getCell(h.length || 1);
    heads.forEach(function (t, i) {
      var c = ws.getCell(1, i + 1);
      c.value = t;
      var srcC = srcWs.getRow(headRow).getCell(i + 1);
      c.style = styleSnap(i < h.length ? srcC : lastHeadCell);
      var sw = srcWs.getColumn(i + 1).width;
      ws.getColumn(i + 1).width = i < h.length ? (sw || 14) : (i === h.length ? 16 : (i === h.length + 1 ? 12 : 34));
    });
    var srcHeadH = srcWs.getRow(headRow).height;
    ws.getRow(1).height = srcHeadH || 22;

    validRows.forEach(function (r) {
      var ridx = billRaw.indexOf(r.row);
      var srcRowNum = headRow + (ridx >= 0 ? ridx : 0) + 1;
      var srcRow = srcWs.getRow(srcRowNum);
      var n = ws.rowCount + 1;
      var row = ws.getRow(n);
      row.height = srcRow.height || undefined;
      h.forEach(function (k, ci) {
        var cell = row.getCell(ci + 1);
        var v = r.row ? r.row[k] : "";
        cell.value = (v === "" || v === undefined || v === null) ? null : v;
        cell.style = styleSnap(srcRow.getCell(ci + 1));
        if (ci === ai) {
          var num = Number(v);
          cell.value = isNaN(num) ? null : num;
          cell.numFmt = "0.00";          /* 金额统一两位小数 */
        }
      });
      var c1 = row.getCell(h.length + 1); c1.value = r.no || ""; c1.style = styleSnap(srcRow.getCell(h.length) || srcRow.getCell(1)); c1.numFmt = "@";
      var c2 = row.getCell(h.length + 2); c2.value = r.code || ""; c2.style = styleSnap(srcRow.getCell(h.length) || srcRow.getCell(1)); c2.numFmt = "@";
      var c3 = row.getCell(h.length + 3); c3.value = r.dept || ""; c3.style = styleSnap(srcRow.getCell(h.length) || srcRow.getCell(1)); c3.numFmt = "@";
    });

    /* ---------- 其余四张表：表头沿用原表表头样式，金额两位小数 ---------- */
    var headStyle = styleSnap(srcWs.getRow(headRow).getCell(1));
    function sheetOf(name, cols, rows) {
      var w = wb.addWorksheet(name);
      cols.forEach(function (t, i) {
        var c = w.getCell(1, i + 1);
        c.value = t;
        c.style = JSON.parse(JSON.stringify(headStyle));
        w.getColumn(i + 1).width = (i === 0 ? 18 : 14);
        if (/金额/.test(t)) w.getColumn(i + 1).width = 14;
      });
      w.getRow(1).height = srcHeadH || 22;
      rows.forEach(function (vals, ri) {
        vals.forEach(function (v, ci) {
          var c = w.getCell(ri + 2, ci + 1);
          c.value = (v === "" || v === undefined || v === null) ? null : v;
          if (/金额/.test(cols[ci]) && typeof v === "number") c.numFmt = "0.00";
        });
      });
      return w;
    }
    sheetOf("部门汇总", ["部门", "部门编码", "应付金额", "不含税金额", "税率", "数量"],
      sumRows.map(function (r) { return [r.dept, String(r.code || ""), Number(r.total.toFixed(2)), Number(netOf(r.total)), TAX_RATE_TEXT, r.count]; }));
    sheetOf("未匹配清单", ["快递单号", "工号（花名册）", "姓名", "人员类型", "未匹配原因", "金额"],
      unmatchRows.map(function (r) { return [wayOf(r), String(r.no || ""), r.name, typeText(r.type), (!r.reason || String(r.reason) === typeText(r.type)) ? "/" : r.reason, Number(r.amt || 0)]; }));
    sheetOf("到付清单", ["快递单号", "姓名", "金额", "付款方式", "部门编码", "部门名称", "状态"],
      collectRows.map(function (r) { return [wayOf(r), r.name || "", Number(r.amt || 0), r.pay || "到付", String(r.code || ""), r.dept || "", r.state === "joined" ? "已加入账单" : (r.state === "dropped" ? "已删除" : "待处理")]; }));
    if (excludedRows.length) {
      /* 与原始账单同列同序，末列补「忽略原因」，方便和原表逐行对照 */
      sheetOf("人工忽略清单", h.concat(["忽略原因"]),
        exSorted.map(function (r) {
          var vals = h.map(function (k) {
            var v = r.row ? r.row[k] : "";
            if (v === undefined || v === null) v = "";
            if (/金额/.test(k) && v !== "" && !isNaN(Number(v))) v = Number(v);
            return v;
          });
          vals.push(r.reason || "手动忽略");
          return vals;
        }));
    }

    return wb.xlsx.writeBuffer().then(function (buf) {
      downloadBuf(buf, "顺丰账单部门匹配结果.xlsx");
      toast("已导出 Excel（样式按原表复刻）");
    });
  }).catch(function (err) {
    console.warn("styled export failed:", err);
    exportPlain();
  });
}
function downloadBuf(buf, name) {
  var blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  var a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 400);
}

function exportPlain() {
  var wb = XLSX.utils.book_new();
  var h = Object.keys(billRaw[0] || {});
  var ai = Number(q("#selAmt").value);
  var ei = -1;
  var ni = Number(q("#selName").value);
  var bwi = Number(q("#selBillWay").value);
  function wayOf(r){
    if (!r || bwi < 0) return "";
    var v = r.row ? r.row[h[bwi]] : "";
    return (v === undefined || v === null) ? "" : String(v).trim();
  }

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sumRows.map(function (r) {
    return { 部门: r.dept, 部门编码: r.code, 应付金额: Number(r.total.toFixed(2)), 不含税金额: Number(netOf(r.total)), 税率: TAX_RATE_TEXT, 数量: r.count };
  })), "部门汇总");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(validRows.map(function (r) {
    var o = {};
    var src = r.row || {};
    Object.keys(src).forEach(function (k) { o[k] = src[k]; });   /* 原表整行照搬，列顺序不变 */
    if (ei < 0) o["工号（花名册）"] = r.no || "";
    o["部门编码"] = r.code;
    o["部门名称"] = r.dept;
    return o;
  })), "明细清单");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(unmatchRows.map(function (r) {
    var o = {};
    o["快递单号"] = wayOf(r);
    o["工号（花名册）"] = r.no || "";
    o["姓名"] = r.name;
    o["人员类型"] = typeText(r.type);
    o["未匹配原因"] = (!r.reason || String(r.reason) === typeText(r.type)) ? "/" : r.reason;
    o["金额"] = r.amt;
    return o;
  })), "未匹配清单");

  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(collectRows.map(function (r) {
    var o = {};
    o["快递单号"] = wayOf(r);
    o["姓名"] = r.name || "";
    o["金额"] = Number(r.amt || 0);
    o["付款方式"] = r.pay || "到付";
    o["部门编码"] = r.code || "";
    o["部门名称"] = r.dept || "";
    o["状态"] = r.state === "joined" ? "已加入账单" : (r.state === "dropped" ? "已删除" : "待处理");
    return o;
  })), "到付清单");

  if (excludedRows.length) {
    var exSorted = excludedRows.slice().sort(function(a,b){
      var ia = (typeof a.idx === "number" && a.idx >= 0) ? a.idx : billRaw.indexOf(a.row);
      var ib = (typeof b.idx === "number" && b.idx >= 0) ? b.idx : billRaw.indexOf(b.row);
      return ia - ib;
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(exSorted.map(function (r) {
      var o = {};
      h.forEach(function (k) { o[k] = r.row ? r.row[k] : ""; });   /* 原表整行照搬，列顺序不变 */
      o["忽略原因"] = r.reason || "手动忽略";
      return o;
    })), "人工忽略清单");
  }

  XLSX.writeFile(wb, "顺丰账单部门匹配结果.xlsx");
}

window.onload = function () {

  migrateRuleDefaults();
  if (typeof dedupeManualMap === "function") dedupeManualMap();

  /* 部门搜索浮层：点空白处或按 Esc 收起 */
  document.addEventListener("click", function (e) {
    var pn = document.getElementById("deptPickPanel");
    if (!pn || pn.style.display !== "block") return;
    if (pn.contains(e.target)) return;
    if (e.target.closest && e.target.closest(".dp-btn")) return;
    if (typeof closeDeptPick === "function") closeDeptPick();
  });
  document.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && typeof closeDeptPick === "function") closeDeptPick();
  });

  var dropBill = q("#dropBill"), fileBill = q("#fileBill");
  dropBill.onclick = function () { if (!mtAuthGuard()) return; fileBill.click(); };
  fileBill.onchange = function () { if (fileBill.files[0]) onBillFile(fileBill.files[0]); fileBill.value = ""; };
  dropBill.ondragover = function (e) { e.preventDefault(); dropBill.classList.add("hover"); };
  dropBill.ondragleave = function () { dropBill.classList.remove("hover"); };
  dropBill.ondrop = function (e) { e.preventDefault(); dropBill.classList.remove("hover"); if (e.dataTransfer.files[0]) onBillFile(e.dataTransfer.files[0]); };

  var dropRoster = q("#dropRoster"), fileRoster = q("#fileRoster");
  dropRoster.onclick = function () { if (!mtAuthGuard()) return; fileRoster.click(); };
  fileRoster.onchange = function () { if (fileRoster.files[0]) onRosterFile(fileRoster.files[0]); fileRoster.value = ""; };
  dropRoster.ondragover = function (e) { e.preventDefault(); dropRoster.classList.add("hover"); };
  dropRoster.ondragleave = function () { dropRoster.classList.remove("hover"); };
  dropRoster.ondrop = function (e) { e.preventDefault(); dropRoster.classList.remove("hover"); if (e.dataTransfer.files[0]) onRosterFile(e.dataTransfer.files[0]); };

  var masks = document.querySelectorAll("#tool-express .modal-mask");
  Array.prototype.forEach.call(masks, function (m) {
    /* 初始隐藏的弹窗直接锁成 inert：不会存在「看不见但点得到」的状态 */
    if (!m.classList.contains("is-show")) m.setAttribute("inert", "");
    /* 设置弹窗内容多、要反复改配置，只认「关闭」按钮，避免点到空白处被关掉、搜到一半丢状态 */
    if (m.id === "modalSettings") return;
    m.onclick = function (e) { if (e.target === m) hideMask(m); };
  });
};

/* ===== 部门批量导入 ===== */
function pickDeptFile(){ if (!mtAuthGuard()) return; q("#fileDeptImport").click(); }

/* 单元格深清洗：零宽字符 / 不换行空格 / 全角空格 / 换行 / 成对引号 / 连续空格 */
function deepClean(v){
  var t = String(v === undefined || v === null ? "" : v);
  t = t.replace(/\uFEFF|\u200B|\u200C|\u200D|\u2060/g, "");
  t = t.replace(/\u00A0|\u3000/g, " ");
  t = t.replace(/[\r\n\t]+/g, " ");
  t = t.replace(/ {2,}/g, " ");
  t = t.trim();
  t = t.replace(/^[\u201C\u201D\u2018\u2019"'「」《》]+|[\u201C\u201D\u2018\u2019"'「」《》]+$/g, "").trim();
  return t;
}
function cellText(v){
  return deepClean(v);
}
/* 编码按文本读：数字 1001.0 之类的尾零去掉，避免同一个编码出现两种写法 */
function cellCode(v){
  var t = deepClean(v);
  if (/^\d+(\.0+)+$/.test(t)) t = t.replace(/(\.0+)+$/, "");
  return t;
}
var CODE_PAT = ["部门编码", "部门代码", "编码", "代码", "编号", "costcenter", "deptcode", "code"];
var NAME_PAT = ["部门名称", "部门全称", "部门", "名称", "deptname", "name"];

/* 展开合并单元格：把左上角的值填进整块区域，避免合并的编码 / 路径列只读到一格 */
function deptExpandMerges(sh){
  var merges = (sh && sh["!merges"]) || [];
  merges.forEach(function(m){
    var v = null, r, c, addr, cell;
    for (r = m.s.r; r <= m.e.r && v === null; r++){
      for (c = m.s.c; c <= m.e.c; c++){
        addr = XLSX.utils.encode_cell({ r: r, c: c });
        cell = sh[addr];
        if (cell && cell.v !== undefined && cell.v !== null && String(cell.v) !== ""){ v = cell.v; break; }
      }
    }
    if (v === null) return;
    for (r = m.s.r; r <= m.e.r; r++){
      for (c = m.s.c; c <= m.e.c; c++){
        addr = XLSX.utils.encode_cell({ r: r, c: c });
        if (!sh[addr]) sh[addr] = { t: "s", v: v };
        else if (sh[addr].v === undefined || sh[addr].v === null || String(sh[addr].v) === "") sh[addr].v = v;
      }
    }
  });
}

var DEPT_HEAD_KW = ["核算组织编码", "组织编码", "成本中心编码", "部门编码", "部门代码", "行政组织名称", "行政组织", "部门全称", "部门名称", "核算组织名称"];

/* 选工作表：优先挑表头里带部门/核算组织字段的那一张，不再盲取第一个 */
function deptPickSheet(wb){
  var names = wb.SheetNames || [], best = null, bestScore = -1, i, j, k, q;
  for (i = 0; i < names.length; i++){
    var sh = wb.Sheets[names[i]];
    if (!sh) continue;
    deptExpandMerges(sh);
    var rows = XLSX.utils.sheet_to_json(sh, { header: 1, defval: "", blankrows: true });
    var score = 0;
    for (j = 0; j < Math.min(30, rows.length); j++){
      for (k = 0; k < (rows[j] || []).length; k++){
        var t = deepClean(rows[j][k]).replace(/\s/g, "");
        if (!t) continue;
        for (q = 0; q < DEPT_HEAD_KW.length; q++){
          if (t.indexOf(DEPT_HEAD_KW[q]) > -1){ score++; break; }
        }
      }
    }
    if (score > bestScore){ bestScore = score; best = { name: names[i], rows: rows }; }
  }
  return best;
}

function deptFindCol(head, pats, used){
  var i, p;
  for (p = 0; p < pats.length; p++){
    for (i = 0; i < head.length; i++){
      if (used.indexOf(i) > -1) continue;
      if (head[i] === pats[p]){ used.push(i); return i; }
    }
  }
  for (p = 0; p < pats.length; p++){
    for (i = 0; i < head.length; i++){
      if (used.indexOf(i) > -1) continue;
      if (pats[p] && head[i] && head[i].indexOf(pats[p]) > -1){ used.push(i); return i; }
    }
  }
  return -1;
}

/* 表头识别：最多往下找 20 行，标题行、说明行在前也能找到真正的表头 */
function deptDetectHead(rows){
  var codePats = ["核算组织编码", "组织编码", "成本中心编码", "部门编码", "部门代码", "部门编号", "编码"];
  var adminPats = ["行政组织名称", "行政组织全称", "行政组织", "部门全称", "部门名称", "部门"];
  var acctPats = ["核算组织名称", "核算组织全称"];
  var best = null, i, j;
  for (i = 0; i < Math.min(20, rows.length); i++){
    var head = (rows[i] || []).map(function(c){ return deepClean(c).replace(/\s/g, ""); });
    var used = [];
    var acctCol = deptFindCol(head, acctPats, used);
    var codeCol = deptFindCol(head, codePats, used);
    var adminCol = deptFindCol(head, adminPats, used);
    var hit = (codeCol > -1 ? 1 : 0) + (adminCol > -1 ? 1 : 0) + (acctCol > -1 ? 1 : 0);
    if (hit >= 2){ return { row: i, code: codeCol, admin: adminCol, acct: acctCol }; }
    if (hit >= 1 && !best) best = { row: i, code: codeCol, admin: adminCol, acct: acctCol };
  }
  return best;
}

/* 导出失败明细：哪些行被跳过、原因是什么，直接另存成 CSV 核对 */
function exportDeptFailCsv(rep){
  function cell(v){
    var t = String(v === undefined || v === null ? "" : v).replace(/"/g, '""');
    return '"' + t + '"';
  }
  var lines = ["行号,原因,核算组织编码,行政组织名称（原值）"];
  rep.skipped.forEach(function(it){
    lines.push([cell(it.row), cell(it.why), cell(it.code), cell(it.admin)].join(","));
  });
  var text = "\uFEFF" + lines.join("\r\n");
  var blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  var url = URL.createObjectURL(blob);
  var a = document.createElement("a");
  a.href = url;
  a.download = "部门映射导入失败明细.csv";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(url); }, 1000);
}

/* 导入结果说明弹窗：把跳过的行和重复编码列出来，不用靠猜 */
function showDeptImportReport(rep){
  var host = document.getElementById("tool-express") || document.body;
  var old = document.getElementById("modalDeptReport");
  if (old && old.parentNode) old.parentNode.removeChild(old);

  var mask = document.createElement("div");
  mask.className = "modal-mask";
  mask.id = "modalDeptReport";
  mask.style.zIndex = "var(--z-pop-dep)";

  var box = document.createElement("div");
  box.className = "modal";
  box.style.minWidth = "0";
  box.style.width = "660px";
  box.style.maxWidth = "92vw";

  var html = "";
  html += "<h3>部门映射导入结果</h3>";
  html += "<div style='line-height:2;font-size:13.5px;'>";
  html += "来源工作表：<b>" + esc(rep.sheet) + "</b>；识别表头：<b>第 " + rep.headerRow + " 行</b>；列位置：编码第 " + (rep.codeCol + 1) + " 列 / 行政组织名称第 " + (rep.adminCol + 1) + " 列";
  if (rep.acctCol !== rep.adminCol) html += " / 核算组织名称第 " + (rep.acctCol + 1) + " 列";
  html += "。<br>共读取数据行 <b>" + rep.total + "</b> 条：新增 <b>" + rep.added + "</b>，更新 <b>" + rep.updated + "</b>，跳过 <b>" + rep.skipped.length + "</b>。";
  if (rep.noCode) html += "<br>其中 <b>" + rep.noCode + "</b> 条没有编码，已按行政组织名称照常导入（汇总表里编码列为空）。";
  html += "</div>";

  if (rep.skipped.length){
    html += "<div style='margin-top:14px;border-top:1px solid var(--min-line);padding-top:12px;font-size:12.5px;line-height:1.95;'>";
    html += "<div><b>跳过的行（最多显示 20 条）</b></div>";
    rep.skipped.slice(0, 20).forEach(function(it){
      html += "<div>第 " + it.row + " 行：" + esc(it.why) + (it.code ? "（编码 " + esc(it.code) + "）" : "") + "</div>";
    });
    if (rep.skipped.length > 20) html += "<div>…… 另有 " + (rep.skipped.length - 20) + " 条</div>";
    html += "</div>";
  }

  if (rep.dupCodes.length){
    html += "<div style='margin-top:14px;border-top:1px solid var(--min-line);padding-top:12px;font-size:12.5px;line-height:1.95;'>";
    html += "<div><b>共用的核算组织编码（多个分部门归同一核算组织，已各自保留）</b></div>";
    rep.dupCodes.slice(0, 10).forEach(function(t){ html += "<div>" + esc(t) + "</div>"; });
    if (rep.dupCodes.length > 10) html += "<div>…… 另有 " + (rep.dupCodes.length - 10) + " 条</div>";
    html += "</div>";
  }

  html += "<div class='btn-group' style='margin-top:18px;'>";
  if (rep.skipped.length) html += "<button class='info' type='button' data-act='csv'>导出失败明细（CSV）</button>";
  html += "<button class='primary' type='button' data-act='ok'>知道了</button></div>";
  box.innerHTML = html;
  mask.appendChild(box);
  host.appendChild(mask);
  showMask(mask);
  var okBtn = box.querySelector("button[data-act='ok']");
  var csvBtn = box.querySelector("button[data-act='csv']");
  if (okBtn) okBtn.addEventListener("click", function(){ mask.parentNode.removeChild(mask); });
  if (csvBtn) csvBtn.addEventListener("click", function(){ exportDeptFailCsv(rep); });
  mask.addEventListener("click", function(e){ if (e.target === mask) mask.parentNode.removeChild(mask); });
}

/* 导入核算组织映射表：核算组织编码 / 行政组织名称 / 核算组织名称 */
function importDeptFile(input){
  if (!mtAuthGuard()) return;
  var file = input.files && input.files[0];
  if (!file) return;
  var fr = new FileReader();
  fr.onload = function(e){
    var picked = null;
    try {
      var wb = XLSX.read(e.target.result, { type: "array" });
      picked = deptPickSheet(wb);
    } catch (err) {
      toast("表格解析失败：" + err.message, true);
      input.value = "";
      return;
    }
    if (!picked || !picked.rows || !picked.rows.length) { toast("表里没有内容"); input.value = ""; return; }
    var rows = picked.rows;

    var head = deptDetectHead(rows);
    var codeCol = -1, adminCol = -1, acctCol = -1, startRow = 0;
    if (head){
      codeCol = head.code; adminCol = head.admin; acctCol = head.acct;
      startRow = head.row + 1;
    }
    if (codeCol < 0 && adminCol < 0){ codeCol = 0; adminCol = 1; acctCol = 2; startRow = 0; }
    if (adminCol < 0){ adminCol = codeCol === 0 ? 1 : 0; }
    if (acctCol < 0 && adminCol > -1){ acctCol = adminCol; }   /* 两列老格式：名称同时当行政与核算名称 */

    var list = loadDept(), byCode = {}, byAdmin = {};
    list.forEach(function(d){
      var aKey = normDeptPath(deepClean(d.admin)).toLowerCase();
      if (aKey) byAdmin[aKey] = d;
      if (d.code) byCode[String(d.code).trim()] = d;
    });

    var rep = {
      sheet: picked.name || "工作表1",
      headerRow: startRow > 0 ? startRow : 1,
      codeCol: codeCol, adminCol: adminCol, acctCol: acctCol,
      total: 0, added: 0, updated: 0, noCode: 0, skipped: [], dupCodes: []
    };

    var seenAdmin = {}, seenCode = {};
    rows.slice(startRow).forEach(function(row, ri){
      var r = row || [];
      var code = codeCol > -1 ? cellCode(r[codeCol]) : "";
      var adminRaw = adminCol > -1 ? deepClean(r[adminCol]) : "";
      var admin = normDeptPath(adminRaw);
      var acct = (acctCol === adminCol) ? admin : normDeptPath(deepClean(acctCol > -1 ? r[acctCol] : ""));

      /* 全空行：静默略过，不计入跳过 */
      var otherHas = false;
      for (var c = 0; c < r.length; c++){
        if (c === codeCol || c === adminCol) continue;
        if (deepClean(r[c])) { otherHas = true; break; }
      }
      if (!code && !admin && !otherHas) return;

      rep.total++;

      /* 汇总行 / 说明行 */
      if (/^(合计|总计|小计|汇总|以上合计)$/.test(code) || /^(合计|总计|小计|汇总|说明|备注)/.test(admin) || /^[：:]/.test(admin)){
        rep.skipped.push({ row: startRow + ri + 1, why: "汇总或说明行", code: code, admin: adminRaw });
        return;
      }
      if (!admin){
        rep.skipped.push({ row: startRow + ri + 1, why: "行政组织名称为空", code: code, admin: adminRaw });
        return;
      }
      if (!code) rep.noCode++;

      var aKey = admin.toLowerCase();
      /* 1) 同一条行政组织名称：更新已有记录 */
      if (byAdmin[aKey]){
        var ex = byAdmin[aKey];
        var chg = false;
        if (code && String(ex.code || "") !== code){ ex.code = code; chg = true; }
        if ((acct || admin) !== ex.acct){ ex.acct = acct || admin; chg = true; }
        if (chg) rep.updated++; else rep.updated++;
        return;
      }
      /* 2) 同一行在文件里重复出现 */
      if (seenAdmin[aKey]){
        rep.skipped.push({ row: startRow + ri + 1, why: "与表内前面的行重复", code: code, admin: adminRaw });
        return;
      }
      /* 3) 同一个编码换了路径：各自保留，不吞掉任何一条 */
      if (code && byCode[code] && normDeptPath(deepClean(byCode[code].admin)) !== admin){
        if (seenCode[code]) {
          rep.dupCodes.push(code + "：" + byCode[code].admin + " / " + admin);
        } else {
          rep.dupCodes.push(code + "：" + byCode[code].admin + " / " + admin);
          seenCode[code] = true;
        }
      }

      var item = { code: code, admin: admin, acct: acct || admin };
      list.push(item);
      byAdmin[aKey] = item;
      if (code && !byCode[code]) byCode[code] = item;
      seenAdmin[aKey] = true;
      rep.added++;
    });

    if (!rep.added && !rep.updated){
      var rep0 = rep;
      saveDept(list);   /* 即使没新增，也保证已有数据不被清空 */
      renderDept();
      showDeptImportReport(rep0);
      input.value = "";
      return;
    }

    saveDept(list);

    /* 写入后回读一次，确认真的存进去（localStorage 满了会静默失败） */
    var savedLen = -1;
    try { savedLen = (JSON.parse(localStorage.getItem(ST_DEPT) || "[]") || []).length; } catch (err2) { savedLen = -1; }
    if (savedLen > -1 && savedLen !== list.length){
      toast("存储空间不足，先导出备份", true);
      input.value = "";
      return;
    }

    renderDept();
    if (typeof renderAll === "function") renderAll();

    if (rep.skipped.length || rep.dupCodes.length || rep.added === 0){
      showDeptImportReport(rep);
    } else {
      toast("新增 " + rep.added + "，更新 " + rep.updated + "，跳过 " + rep.skipped.length);
    }
    input.value = "";
  };
  fr.readAsArrayBuffer(file);
  input.value = "";
}

function deptTemplate(){
  var aoa = [
    ["核算组织编码", "行政组织名称", "核算组织名称"],
    ["KJ001", "一级/二级/三级/四级/行政组", "一级/二级/三级/四级"],
    ["KJ002", "一级/二级/三级/四级/后勤组", "一级/二级/三级/四级"]
  ];
  var ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{ wch: 18 }, { wch: 62 }, { wch: 52 }];
  var wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "部门映射");
  XLSX.writeFile(wb, "核算组织映射表模板.xlsx");
  toast("模板已下载");
}

/* ===== 导入：按设置里的工作表与表头行直接解析（不再弹窗） ===== */
var wbStore = { bill: null, roster: null };
var fileStore = { bill: null, roster: null };
var layoutCfg = null;
var ST_LAYOUT = "bill_layout_v8";

function getLayout() {
  if (!layoutCfg) {
    var def = { bill: { sheet: "", headRow: 2 }, roster: { sheet: "", headRow: 1 } };
    try {
      var o = JSON.parse(localStorage.getItem(ST_LAYOUT) || "null");
      if (o && o.bill && o.roster) {
        layoutCfg = {
          bill: { sheet: o.bill.sheet || "", headRow: Number(o.bill.headRow) || 2 },
          roster: { sheet: o.roster.sheet || "", headRow: Number(o.roster.headRow) || 1 }
        };
      } else layoutCfg = def;
    } catch (e) { layoutCfg = def; }
  }
  return layoutCfg;
}
function saveLayoutCfg() {
  if (!mtSafeSet(ST_LAYOUT, JSON.stringify(getLayout()))) return false;
  mtCloudPush(ST_LAYOUT);
  return true;
}

function gridOf(wb, sheetName) {
  if (!wb || !sheetName) return [];
  var sh = wb.Sheets[sheetName];
  if (!sh || !sh["!ref"]) return [];
  /* 逐格取值：错误单元格（#N/A 等）在 sheet_to_json 里会变成空，这里保留原文 */
  var rg = XLSX.utils.decode_range(sh["!ref"]), rows = [], r, c, cell, row;
  for (r = rg.s.r; r <= rg.e.r; r++) {
    row = [];
    for (c = rg.s.c; c <= rg.e.c; c++) {
      cell = sh[XLSX.utils.encode_cell({ r: r, c: c })];
      if (!cell) { row.push(""); continue; }
      if (cell.t === "e") { row.push(ERRTXT[cell.v] || cell.w || "#N/A"); continue; }
      if (cell.t === "s" || cell.t === "str") { row.push(cell.v == null ? "" : String(cell.v)); continue; }
      if (cell.t === "b") { row.push(cell.v ? "TRUE" : "FALSE"); continue; }
      if (cell.t === "d") { row.push(cell.w || ""); continue; }
      row.push(cell.v == null ? "" : cell.v);
    }
    rows.push(row);
  }
  while (rows.length && rows[rows.length - 1].every(function (v) { return String(v).trim() === ""; })) rows.pop();
  return rows;
}

function rowsToObjs(rows, hr) {
  if (!rows.length || !hr || hr < 1 || hr > rows.length) return [];
  var head = [], seen = {};
  rows[hr - 1].forEach(function (v, i) {
    var k = String(v === null || v === undefined ? "" : v).trim() || ("列" + (i + 1));
    if (seen[k]) k = k + "_" + (i + 1);
    seen[k] = 1;
    head.push(k);
  });
  var objs = [];
  for (var i = hr; i < rows.length; i++) {
    var o = {}, has = false;
    for (var c = 0; c < head.length; c++) {
      var val = normalizeCell(rows[i][c]);
      o[head[c]] = val;
      if (String(val === null || val === undefined ? "" : val).trim()) has = true;
    }
    if (has) objs.push(o);
  }
  return objs;
}

function pickSheet(kind) {
  var wb = wbStore[kind];
  if (!wb) return "";
  var lay = getLayout()[kind], names = wb.SheetNames || [];
  if (lay.sheet && names.indexOf(lay.sheet) > -1) return lay.sheet;
  return names.filter(function (n) { return /明细|detail/i.test(n); })[0] || names[0] || "";
}

var billBuf = null;   /* 账单原始文件二进制，导出明细时按它复刻单元格样式 */
function readWorkbook(file, kind) {
    if (!mtAuthGuard()) return;
  var fr = new FileReader();
  fr.onload = function (e) {
    var wb;
    if (kind === "bill") billBuf = e.target.result;
    try { wb = XLSX.read(e.target.result, { type: "array" }); }
    catch (err) { toast("表格解析失败：" + err.message, true); return; }
    if (!wb.SheetNames || !wb.SheetNames.length) { toast("文件里没有工作表"); return; }
    wbStore[kind] = wb;
    fileStore[kind] = file.name;
    handleWorkbook(kind);
  };
  fr.readAsArrayBuffer(file);
}

function handleWorkbook(kind) {
  var wb = wbStore[kind];
  if (!wb) { toast("请先上传" + (kind === "bill" ? "账单" : "花名册")); return; }
  var lay = getLayout()[kind];
  lay.sheet = pickSheet(kind);
  saveLayoutCfg();
  var hr = Number(lay.headRow) || (kind === "bill" ? 2 : 1);
  var rows = gridOf(wb, lay.sheet);
  if (!rows.length) { showHeaderMiss(kind, "工作表「" + (lay.sheet || "—") + "」读不到内容，可能选错了工作表。"); renderLayoutCfg(); return; }
  var objs = rowsToObjs(rows, hr);
  if (!objs.length) { showHeaderMiss(kind, "按第 " + hr + " 行当表头后，下面没有数据行。"); renderLayoutCfg(); return; }
  if (maskOn(q("#modalWarn"))) closeWarn();
  if (kind === "bill") applyBillRows(objs, fileStore[kind] || "已上传");
  else applyRosterRows(objs, fileStore[kind] || "已上传");
  renderLayoutCfg();
}

function showHeaderMiss(kind, why) {
  var label = kind === "bill" ? "账单" : "花名册";
  var html = '<p class="warn-p">' + esc(why) + "</p>" +
    '<p class="warn-p">默认表头行：账单第 2 行、花名册第 1 行。点下面的「去字段识别」，可以换工作表、改表头行号，再点「重新解析」。</p>';
  showWarn(label + "没找到表头", html);
}

function gotoFields() {
  closeWarn();
  openSettings();
  setTab("fields");
  renderLayoutCfg();
}

function renderLayoutCfg() {
  var lay = getLayout();
  [["bill", "#selBillSheet", "#inpBillHeadRow"], ["roster", "#selRosterSheet", "#inpRosterHeadRow"]].forEach(function (row) {
    var kind = row[0], sel = q(row[1]), inp = q(row[2]), wb = wbStore[kind];
    if (sel) {
      sel.innerHTML = "";
      if (!wb) {
        var op0 = document.createElement("option");
        op0.value = ""; op0.textContent = "（先上传文件）";
        sel.appendChild(op0);
      } else {
        wb.SheetNames.forEach(function (n) {
          var op = document.createElement("option");
          op.value = n; op.textContent = n;
          sel.appendChild(op);
        });
        sel.value = lay[kind].sheet || (wb.SheetNames[0] || "");
      }
    }
    if (inp) inp.value = lay[kind].headRow;
  });
}

function changeSheetCfg(kind, val) {
  getLayout()[kind].sheet = val || "";
  saveLayoutCfg();
  if (wbStore[kind]) handleWorkbook(kind);
  else renderLayoutCfg();
}
function changeHeadRowCfg(kind, val) {
  var n = parseInt(val, 10);
  if (!n || n < 1) { toast("表头行号填 ≥1 的整数"); renderLayoutCfg(); return; }
  getLayout()[kind].headRow = n;
  saveLayoutCfg();
  if (wbStore[kind]) handleWorkbook(kind);
  else renderLayoutCfg();
}
function reparseAll() {
    if (!mtAuthGuard()) return;
  if (!wbStore.bill && !wbStore.roster) { toast("请先上传账单或花名册"); return; }
  if (wbStore.bill) handleWorkbook("bill");
  if (wbStore.roster) handleWorkbook("roster");
}

window.EXPRESS = {
  skipAddDept: skipAddDept,
  addManual: addManual,
  clearDept: clearDept,
  clearManual: clearManual,
  importMapFile: importMapFile,
  mapTemplate: mapTemplate,
  pickMapFile: pickMapFile,
  addRule: addRule,
  changeValidDept: changeValidDept,
  toggleDeptPick: toggleDeptPick,
  filterDeptPick: filterDeptPick,
  clearSearch: clearSearch,
  closeEditManual: closeEditManual,
  closeSettings: closeSettings,
  closeWarn: closeWarn,
  changeHeadRowCfg: changeHeadRowCfg,
  changeSheetCfg: changeSheetCfg,
  gotoFields: gotoFields,
  reparseAll: reparseAll,
  renderLayoutCfg: renderLayoutCfg,
  confirmUnmatch: confirmUnmatch,
  bindDeptYes: bindDeptYes,
  bindDeptNo: bindDeptNo,
  bindDeptRow: bindDeptRow,
  closeBindDept: closeBindDept,
  applyAllSuggested: applyAllSuggested,
  onEditMapDeptSearch: onEditMapDeptSearch,
  confirmAddDept: confirmAddDept,
  closeAddDept: closeAddDept,
  delDept: delDept,
  delManual: delManual,
  delRule: delRule,
  editRule: editRule,
  doMatch: doMatch,
  editDept: editDept,
  editManual: editManual,
  exportConfig: exportConfig,
  applyBkMode: applyBkMode,
  closeBkMode: closeBkMode,
  exportExcel: exportExcel,
  ignoreUnmatch: ignoreUnmatch,
  importConfig: importConfig,
  onSearch: onSearch,
  openSettings: openSettings,
  resetDeptInput: resetDeptInput,
  onDeptSearch: onDeptSearch,
  onMapSearch: onMapSearch,
  saveDeptItem: saveDeptItem,
  saveEditManual: saveEditManual,
  setTab: setTab,
  switchTab: switchTab,
  voidValidRow: voidValidRow,
  pickDeptFile: pickDeptFile,
  importDeptFile: importDeptFile,
  deptTemplate: deptTemplate,
  joinCollect: joinCollect,
  dropCollect: dropCollect,
  restoreCollect: restoreCollect
};
})();
