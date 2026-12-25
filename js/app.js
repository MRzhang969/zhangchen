/* 关于空 catch（v1.228 约定）：只放行「读旧值 / 清理缓存 / 兼容旧版」这类失败确实无所谓的地方；
   保存、云端同步、文件解析这三条链路不允许静默，必须 console.error + 用户可见提示。 */
/* ===== 站点路由（仅新增，不进台账逻辑） ===== */
var VIEWS = {home:'view-home', tools:'view-tools', docs:'view-docs', log:'view-log'};
var TITLES = {
    home:'MINI TOOLKIT',
    tools:'工具 · MINI TOOLKIT',
    docs:'使用说明 · MINI TOOLKIT',
    log:'更新日志 · MINI TOOLKIT'
};
var TOOL_MEM_KEY = 'mini_last_tool_v1';
var DOC_MEM_KEY  = 'mini_last_doc_v1';
var TOOLS = {archive:'巡查台账', express:'快递月结', attendance:'考勤结算'};
var DOCS  = {archive:'巡查台账说明', express:'快递月结说明', attendance:'考勤结算说明'};
var DOC_FOOT = {archive:'巡查台账 · 使用说明', express:'快递月结 · 使用说明', attendance:'考勤结算 · 使用说明'};

function memGet(k, def){
    try {
        var v = localStorage.getItem(k);
        return (v && v !== 'null' && v !== 'undefined') ? v : def;
    } catch (e) { return def; }
}
function memSet(k, v){
    try { localStorage.setItem(k, v); } catch (e) {}
}
function hashInfo(){
    var raw = (location.hash || '').replace(/^#\/?/, '');
    var q = raw.indexOf('?');
    var path = q >= 0 ? raw.slice(0, q) : raw;
    var params = {};
    if (q >= 0){
        var arr = raw.slice(q + 1).split('&');
        for (var i2 = 0; i2 < arr.length; i2++){
            if (!arr[i2]) continue;
            var kv = arr[i2].split('=');
            params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1] === undefined ? '' : kv[1]);
        }
    }
    return { path: path, params: params };
}
function routeKey(){
    var info = hashInfo();
    return VIEWS[info.path] ? info.path : 'home';
}
function currentTool(){
    var info = hashInfo();
    if (info.params.tool && TOOLS[info.params.tool]) return info.params.tool;
    var last = memGet(TOOL_MEM_KEY, 'archive');
    return TOOLS[last] ? last : 'archive';
}
function currentDoc(){
    var info = hashInfo();
    if (info.params.doc && DOCS[info.params.doc]) return info.params.doc;
    var last = memGet(DOC_MEM_KEY, 'archive');
    return DOCS[last] ? last : 'archive';
}
function applyTool(tool){
    if (!TOOLS[tool]) tool = 'archive';
    var pa = document.getElementById('pane-archive');
    var pe = document.getElementById('tool-express');
    var pat = document.getElementById('tool-attendance');
    if (pa) pa.hidden = (tool !== 'archive');
    if (pe) pe.hidden = (tool !== 'express');
    if (pat) pat.hidden = (tool !== 'attendance');
    /* 考勤表格列宽按文字实测，必须真正显示后初始化，否则量到的宽度是 0 */
    if (tool === 'attendance' && window.AC && typeof window.AC.boot === 'function') window.AC.boot();
    var tabs = document.querySelectorAll('[data-tool-tab]');
    for (var i2 = 0; i2 < tabs.length; i2++){
        if (tabs[i2].getAttribute('data-tool-tab') === tool) tabs[i2].classList.add('active');
        else tabs[i2].classList.remove('active');
    }
    memSet(TOOL_MEM_KEY, tool);
    var link = document.getElementById('toolDocLink');
    if (link) link.setAttribute('href', '#/docs?doc=' + tool);
    try { mtApplyAttPerm(); } catch(e){}
}
function switchTool(tool){
    if (!TOOLS[tool]) return;
    applyTool(tool);
    try { history.replaceState(null, '', '#/tools?tool=' + tool); }
    catch (e) { location.hash = '#/tools?tool=' + tool; }
}
function applyDoc(doc){
    if (!DOCS[doc]) doc = 'archive';
    var da = document.getElementById('doc-archive');
    var de = document.getElementById('doc-express');
    var dat = document.getElementById('doc-attendance');
    if (da) da.hidden = (doc !== 'archive');
    if (de) de.hidden = (doc !== 'express');
    if (dat) dat.hidden = (doc !== 'attendance');
    var tabs = document.querySelectorAll('[data-doc-tab]');
    for (var i2 = 0; i2 < tabs.length; i2++){
        if (tabs[i2].getAttribute('data-doc-tab') === doc) tabs[i2].classList.add('active');
        else tabs[i2].classList.remove('active');
    }
    memSet(DOC_MEM_KEY, doc);
    var foot = document.getElementById('docFootTitle');
    if (foot) foot.textContent = DOC_FOOT[doc] || DOC_FOOT.archive;
}
function switchDoc(doc){
    if (!DOCS[doc]) return;
    applyDoc(doc);
    try { history.replaceState(null, '', '#/docs?doc=' + doc); }
    catch (e) { location.hash = '#/docs?doc=' + doc; }
    window.scrollTo(0, 0);
}
function renderRoute(){
    var key = routeKey();
    for (var k in VIEWS){
        var el = document.getElementById(VIEWS[k]);
        if (el) el.hidden = (k !== key);
    }
    if (key === 'tools') applyTool(currentTool());
    if (key === 'docs') applyDoc(currentDoc());
    var navs = document.querySelectorAll('[data-nav]');
    for (var i2 = 0; i2 < navs.length; i2++){
        if (navs[i2].getAttribute('data-nav') === key) navs[i2].setAttribute('aria-current', 'page');
        else navs[i2].removeAttribute('aria-current');
    }
    document.title = TITLES[key] || '巡查台账';
    /* 首页白底版式：用 body / .site-body 的 class 代替 CSS :has()，兼容旧浏览器 */
    document.body.classList.toggle('is-home', key === 'home');
    var siteBody = document.querySelector('.site-body');
    if (siteBody) siteBody.classList.toggle('is-home', key === 'home');
    /* 每次切视图重播一次入场动画 */
    var shown = document.getElementById(VIEWS[key]);
    if (shown){
        var boxes = shown.querySelectorAll('.container');
        for (var b = 0; b < boxes.length; b++){
            boxes[b].classList.remove('view-in');
            void boxes[b].offsetWidth;
            boxes[b].classList.add('view-in');
        }
    }
}
window.addEventListener('hashchange', function(){
    renderRoute();
    window.scrollTo(0, 0);
});
/* ===== 更新日志：按日期分组折叠 =====
   默认露出最近 3 个日期分组；这三组若超过 1100px，就退到 2 组、再退到 1 组，
   保证打开时不会一上来就是两三屏。截断永远落在两个日期之间，不会拦腰切断一条记录 */
(function () {
  var GROUPS = 3, MAX_H = 1100;
  var list = document.getElementById('logList');
  var more = document.getElementById('logMore');
  var btn = document.getElementById('logToggle');
  var txt = document.getElementById('logToggleText');
  if (!list || !more || !btn || !txt) return;

  var open = false, timer = null, foldPx = MAX_H;

  function contentH() { return list.scrollHeight; }

  /* 先按日期分组求出每组的底部位置，再从 3 组往下试：
     某组底部不超过 MAX_H 就采用它；返回 0 表示不用折叠（内容本来就短） */
  function foldHeight() {
    var items = list.querySelectorAll('.log-item');
    if (!items.length) return 0;
    var top0 = list.getBoundingClientRect().top;
    var ends = [], prevKey = null;
    for (var i = 0; i < items.length; i++) {
      var d = items[i].querySelector('.log-date');
      var key = d ? d.textContent.replace(/\s+/g, '') : '';
      if (prevKey !== null && key !== prevKey && i > 0) {
        ends.push(Math.round(items[i - 1].getBoundingClientRect().bottom - top0));
      }
      prevKey = key;
    }
    ends.push(Math.round(items[items.length - 1].getBoundingClientRect().bottom - top0));
    if (ends.length <= GROUPS && contentH() <= MAX_H) return 0;
    var from = Math.min(GROUPS, ends.length - 1);
    for (var k = from; k >= 1; k--) {
      if (ends[k - 1] <= MAX_H) return ends[k - 1];
    }
    return ends[0];
  }

  function reset() {
    var view = document.getElementById('view-log');
    if (!view || view.hidden) return;
    open = false;
    clearTimeout(timer);
    more.classList.remove('is-open');
    txt.textContent = '展开全部更新记录';
    list.style.transition = 'none';
    list.style.maxHeight = 'none';
    list.style.transition = '';
    var fold = foldHeight();
    if (fold) {
      foldPx = Math.round(fold);
      list.classList.add('is-clipped');
      list.style.maxHeight = foldPx + 'px';
      more.hidden = false;
    } else {
      list.classList.remove('is-clipped');
      list.style.maxHeight = 'none';
      more.hidden = true;
    }
  }

  btn.addEventListener('click', function () {
    if (!open) {
      open = true;
      list.style.maxHeight = contentH() + 'px';
      list.classList.remove('is-clipped');
      more.classList.add('is-open');
      txt.textContent = '收起';
      timer = setTimeout(function () {
        if (open) list.style.maxHeight = 'none';
      }, 340);
    } else {
      open = false;
      clearTimeout(timer);
      list.style.maxHeight = contentH() + 'px';
      void list.offsetHeight;
      list.style.maxHeight = foldPx + 'px';
      list.classList.add('is-clipped');
      more.classList.remove('is-open');
      txt.textContent = '展开全部更新记录';
    }
  });

  window.addEventListener('hashchange', function () { setTimeout(reset, 80); });
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { setTimeout(reset, 60); });
  }
  setTimeout(reset, 120);
})();

function scrollToSec(id){
    var el = document.getElementById(id);
    if (!el) return;
    var top = el.getBoundingClientRect().top + (window.pageYOffset || 0) - 64;
    if (top < 0) top = 0;
    try { window.scrollTo({top: top, behavior: 'smooth'}); }
    catch (e) { window.scrollTo(0, top); }
}

/* ===== 台账（以下为原版逻辑，未改动） ===== */
const STORAGE_KEY = "inspect_archive_data";
const CFG_STORAGE_KEY = "inspect_archive_cfg";
let recordList = [];
let editIdx = null;
let previewTempList = [];
let cfg = {
    plates: [
        {
            name: "工程",
            kw: ["维修", "设施", "门器", "钟表", "草皮", "窗帘", "门屏", "地板", "筒灯"],
            priority: 1,
            items: [
                { name: "设施故障", kw: ["维修", "故障", "松动", "没电", "异常", "塌陷", "缺胶", "检修", "不亮"] }
            ],
            owners: ["叶阔"],
            defOwner: "叶阔",
            floorOwnerMap: []
        },
        {
            name: "环境",
            kw: ["清洁", "清理", "垃圾"],
            priority: 2,
            items: [
                { name: "日常清洁", kw: ["清理", "垃圾", "清扫"] }
            ],
            owners: ["曾虎成", "董心"],
            defOwner: "曾虎成",
            floorOwnerMap: [
                { floorKw: ["B12"], owner: "董心" }
            ]
        },
        {
            name: "安全",
            kw: ["安全", "灭火器", "饮水机", "锂电池", "照明", "地垫"],
            priority: 3,
            items: [
                { name: "现场环境", kw: ["未关闭", "需整理", "缺失", "需安装", "废弃"] },
                { name: "物资补充", kw: ["更换", "补货", "添加", "需补", "没墨"] }
            ],
            owners: ["张坤"],
            defOwner: "张坤",
            floorOwnerMap: []
        },
        {
            name: "客服",
            kw: ["白板笔", "洗发乳", "补货"],
            priority: 4,
            items: [
                { name: "物资补充", kw: ["更换", "补货", "添加", "需补"] }
            ],
            owners: ["廖媛欣", "廖媛馨"],
            defOwner: "廖媛欣",
            floorOwnerMap: [
                { floorKw: ["B12"], owner: "廖媛馨" }
            ]
        }
    ]
};

// 弹窗打开工具函数
function openModal(maskId){
    const mask = document.getElementById(maskId);
    const dialogEl = mask.querySelector('.t-modal');
    mask.classList.add('is-show');
    dialogEl.classList.remove('is-closing');
    dialogEl.classList.add('is-open');
}
// 弹窗关闭工具函数，执行退出缩放动画后清除状态
function closeModal(maskId){
    const mask = document.getElementById(maskId);
    const dialogEl = mask.querySelector('.t-modal');
    dialogEl.classList.remove('is-open');
    dialogEl.classList.add('is-closing');
    const closeDur = getComputedStyle(document.documentElement).getPropertyValue('--modal-close-dur');
    const ms = parseInt(closeDur) || 150;
    setTimeout(()=>{
        mask.classList.remove('is-show');
        dialogEl.classList.remove('is-closing');
    },ms);
}

// 识别预览弹窗：将所有行时间同步为第一行的时间
function syncAllPreviewTime(){
    const firstTimeEl = document.querySelector(".pre-time[data-pidx='0']");
    if(!firstTimeEl){
        mtToast("暂无预览行");
        return;
    }
    const syncVal = firstTimeEl.value.trim();
    if(!syncVal){
        mtToast("第一行时间不能为空");
        return;
    }
    document.querySelectorAll(".pre-time").forEach(el=>{
        el.value = syncVal;
        const pidx = Number(el.dataset.pidx);
        if(previewTempList[pidx]){
            previewTempList[pidx].time = syncVal;
        }
    });
}

function init() {
    try { renderTable(); } catch (e) { console.error("[archive] 首次渲染失败", e); }
    /* v1.228：原来 JSON.parse 裸调，本地串一坏就整页初始化中断且没有任何提示。
       现在走 mtReadJSON：坏数据隔离备份、空数据启动、并暂停该键上云。 */
    const recs = mtReadJSON(STORAGE_KEY, [], "巡查台账数据");
    recordList = Array.isArray(recs) ? recs : [];
    const cfgLocal = mtReadJSON(CFG_STORAGE_KEY, null, "台账配置");
    if (cfgLocal && typeof cfgLocal === "object") cfg = cfgLocal;
    renderTable();
}
function saveRecLocal() {
    /* 本地没写进去就别推云端：否则云端和本地状态不一致，用户还以为存好了 */
    if (!mtSafeSet(STORAGE_KEY, JSON.stringify(recordList))) return false;
    mtCloudPush(STORAGE_KEY);
    return true;
}
function saveCfgLocal() {
    if (!mtSafeSet(CFG_STORAGE_KEY, JSON.stringify(cfg))) return false;
    mtCloudPush(CFG_STORAGE_KEY);
    return true;
}

function openCfgModal() {
    if (!mtAuthGuard()) return;
    renderCfgPanel();
    openModal('cfgMask');
}
function closeCfgMask() {
    closeModal('cfgMask');
}
function nzKey(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[\s\u3000]+/g, "");
}
function detectPlate(text) {
    const list = [...cfg.plates].sort((a, b) => a.priority - b.priority);
    const t = nzKey(text);
    for (const p of list) {
        for (const k of p.kw) {
            if (t.includes(nzKey(k))) return p;
        }
    }
    return null;
}
function detectItem(text, plate) {
    if (!plate || !plate.items) return null;
    const t = nzKey(text);
    for (const it of plate.items) {
        for (const kw of it.kw) {
            if (t.includes(nzKey(kw))) return it.name;
        }
    }
    return null;
}
function detectFloorOwner(text, plate) {
    if (!plate || !plate.floorOwnerMap) return plate.defOwner || "";
    const t = nzKey(text);
    for (const fm of plate.floorOwnerMap) {
        for (const fkw of fm.floorKw) {
            if (fkw && t.includes(nzKey(fkw))) {
                return fm.owner;
            }
        }
    }
    return plate.defOwner || "";
}
/* 清洗粘贴进来的问题描述：去行首序号、去行尾标点、去结尾括号注释（如（已闭环）、（闭环时间11.10）） */
function cleanDesc(raw) {
    var t = String(raw === undefined || raw === null ? "" : raw);
    t = t.replace(/\u3000/g, " ").trim();
    /* 行首序号：1、 1. 1) （1） (1) 全角数字同样处理 */
    t = t.replace(/^[（(]\s*[0-9０-９]+\s*[)）]\s*/, "");
    t = t.replace(/^[0-9０-９]+\s*[、。．.．)）,，:：;；!！]\s*/, "");
    t = t.replace(/^[0-9０-９]+\s+(?=[^0-9０-９])/, "");
    t = t.replace(/^[、，,。.；;\-·•]+\s*/, "");
    /* 反复去掉结尾括号注释（中英文括号都算） */
    var guard = 0;
    while (guard++ < 8) {
        var before = t;
        t = t.replace(/\s*[（(][^（()）]*[)）]\s*[；;。.，,、]?\s*$/, "");
        t = t.replace(/\s*[；;。.，,、!！?？]+\s*$/, "");
        if (t === before) break;
    }
    return normSpace(t);
}

/* 空格归一：全角空格转半角、连续空格并一个，再去掉中文 / 数字 / 标点两侧的空格，
   只在两个英文单词之间保留一个空格（如 fire door 不会被粘成 firedoor） */
function normSpace(raw) {
    var t = String(raw === undefined || raw === null ? "" : raw);
    t = t.replace(/[\u3000]/g, " ").replace(/[\t\f\v]/g, " ");
    t = t.replace(/\s+/g, " ").trim();
    var i;
    for (i = 0; i < 4; i++) {
        var before = t;
        t = t.replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, "$1");
        t = t.replace(/([\u4e00-\u9fa5\u3000-\u303f])\s+([0-9A-Za-z])/g, "$1$2");
        t = t.replace(/([0-9A-Za-z])\s+([\u4e00-\u9fa5\u3000-\u303f])/g, "$1$2");
        t = t.replace(/([0-9])\s+([0-9])/g, "$1$2");
        t = t.replace(/([\u3000-\u303f\uff00-\uffef])\s+/g, "$1");
        t = t.replace(/\s+([\u3000-\u303f\uff00-\uffef])/g, "$1");
        if (t === before) break;
    }
    return t.trim();
}
function openPreview() {
    if (!mtAuthGuard()) return;
    const text = document.getElementById("inputText").value.trim();
    if (!text) {
        mtToast("请粘贴问题");
        return;
    }
    const lines = text.split(/\r?\n/).filter(x => x.trim());
    previewTempList = [];
    const now = new Date();
    const timeStr = (now.getMonth() + 1) + "/" + now.getDate();
    for (const line of lines) {
        const t = line.trim();
        const plateObj = detectPlate(t);
        const plateName = plateObj ? plateObj.name : "";
        const itemName = plateObj ? detectItem(t, plateObj) : "";
        const owner = plateObj ? detectFloorOwner(t, plateObj) : "";
        previewTempList.push({
            time: timeStr,
            plate: plateName,
            item: itemName,
            desc: cleanDesc(t),
            owner: owner
        });
    }
    renderPreviewTable();
    openModal('previewMask');
}
function closePreviewMask() {
    closeModal('previewMask');
    previewTempList = [];
}
function renderPreviewTable() {
    const tbody = document.getElementById("previewBody");
    tbody.innerHTML = "";
    previewTempList.forEach((row, idx) => {
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td><input type="text" data-pidx="${idx}" class="pre-time" value="${escapeHtml(row.time)}" style="width:74px;"></td>
            <td><select data-pidx="${idx}" class="pre-plate" onchange="previewPlateChange(${idx})"></select></td>
            <td><select data-pidx="${idx}" class="pre-item"></select></td>
            <td><textarea data-pidx="${idx}" class="pre-desc" rows="2">${escapeHtml(row.desc)}</textarea></td>
            <td><select data-pidx="${idx}" class="pre-owner"></select></td>
            <td><button class="btn-mini danger" onclick="delPreviewRow(${idx})">删除</button></td>
        `;
        tbody.appendChild(tr);
        fillPreviewSelect(idx, row.plate, row.item, row.owner);
    });
}
function fillPreviewSelect(pidx, selPlateName, selItemName, selOwnerName) {
    const plateSel = document.querySelector(`.pre-plate[data-pidx="${pidx}"]`);
    plateSel.innerHTML = `<option value="">--选择板块--</option>`;
    cfg.plates.forEach(p => {
        const opt = document.createElement("option");
        opt.value = p.name;
        opt.innerText = p.name;
        if (p.name === selPlateName) opt.selected = true;
        plateSel.appendChild(opt);
    });
    previewPlateChange(pidx, selPlateName, selItemName, selOwnerName);
}
function previewPlateChange(pidx, initPlateName, initItemName, initOwnerName) {
    const plateSel = document.querySelector(`.pre-plate[data-pidx="${pidx}"]`);
    const plateName = initPlateName || plateSel.value;
    const plateObj = cfg.plates.find(p => p.name === plateName);
    const itemSel = document.querySelector(`.pre-item[data-pidx="${pidx}"]`);
    const ownerSel = document.querySelector(`.pre-owner[data-pidx="${pidx}"]`);
    itemSel.innerHTML = `<option value="">--选择重点项--</option>`;
    ownerSel.innerHTML = `<option value="">--选择负责人--</option>`;
    if (plateObj) {
        plateObj.items.forEach(it => {
            const opt = document.createElement("option");
            opt.value = it.name;
            opt.innerText = it.name;
            itemSel.appendChild(opt);
        });
        plateObj.owners.forEach(o => {
            const opt = document.createElement("option");
            opt.value = o;
            opt.innerText = o;
            ownerSel.appendChild(opt);
        });
        if (initItemName) itemSel.value = initItemName;
        if (initOwnerName) ownerSel.value = initOwnerName;
        else ownerSel.value = plateObj.defOwner;
        previewTempList[pidx].plate = plateName;
        previewTempList[pidx].item = itemSel.value;
        previewTempList[pidx].owner = ownerSel.value;
    } else {
        previewTempList[pidx].plate = plateName;
        previewTempList[pidx].item = "";
        previewTempList[pidx].owner = "";
    }
}
function delPreviewRow(idx) {
    previewTempList.splice(idx, 1);
    renderPreviewTable();
}
function confirmPreviewAdd() {
    document.querySelectorAll("#previewBody tr").forEach((tr, i) => {
        previewTempList[i].time = tr.querySelector(".pre-time").value.trim();
        previewTempList[i].plate = tr.querySelector(".pre-plate").value;
        previewTempList[i].item = tr.querySelector(".pre-item").value;
        previewTempList[i].desc = tr.querySelector(".pre-desc").value.trim();
        previewTempList[i].owner = tr.querySelector(".pre-owner").value;
    });
    recordList.push(...previewTempList);
    saveRecLocal();
    renderTable();
    mtToast("已添加 " + previewTempList.length + " 条记录");
    closePreviewMask();
    document.getElementById("inputText").value = "";
}
/* ===== v1.81 巡查记录：日期检索 + 分页 ===== */
/* v1.228：桌面一页 20 条（表格工具，一屏放得下，翻页次数少），
   手机仍 10 条，屏幕窄、多了要滚很久 */
var PAGE_SIZE_MOBILE = 10, PAGE_SIZE_DESKTOP = 20;
function pageSize(){
    try{ return window.matchMedia("(max-width: 640px)").matches ? PAGE_SIZE_MOBILE : PAGE_SIZE_DESKTOP; }
    catch(e){ return PAGE_SIZE_MOBILE; }
}
var pageIdx = 0;
var lastFilteredCount = 0;

/* 统一日期写法：年月日、斜杠、点、中文单位都归一成 2026-11-18 形式 */
function normDateText(t) {
    return String(t === undefined || t === null ? "" : t)
        .replace(/[年]/g, "-")
        .replace(/[月]/g, "-")
        .replace(/[日号]/g, "")
        .replace(/\./g, "-")
        .replace(/\//g, "-");
}

/* 取文本里第一段日期（年可缺省），返回 {y,m,d} 或 null；时分秒不参与比较 */
function firstDateParts(t) {
    var str = normDateText(t);
    var m4 = str.match(/(\d{4})\s*-\s*(\d{1,2})\s*(?:-\s*(\d{1,2}))?/);
    if (m4) return { y: Number(m4[1]), m: Number(m4[2]), d: m4[3] ? Number(m4[3]) : null };
    var m2 = str.match(/(\d{1,2})\s*-\s*(\d{1,2})/);
    if (m2) return { y: null, m: Number(m2[1]), d: Number(m2[2]) };
    return null;
}

/* 从搜索词里拆出日期片段（2026-11-18 / 11-18 / 2026-11 / 11.18 / 11月18日），剩下的是普通关键词 */
function splitSearchQuery(raw) {
    var dates = [];
    var rest = String(raw || "").replace(/\d{2,4}\s*[年月.\/\-]\s*\d{1,2}\s*[月.\/\-]?\s*\d{0,2}\s*[日号]?/g, function (m) {
        var parts = firstDateParts(m);
        if (parts) dates.push(parts);
        return " ";
    });
    return { dates: dates, rest: nzKey(rest).toLowerCase() };
}

/* 记录时间是否命中查询日期：只比年/月/日，忽略具体时分 */
function matchDateQuery(recTime, q) {
    if (!q) return false;
    var r = firstDateParts(recTime);
    if (!r) return false;
    if (q.y !== null && q.y !== r.y) return false;
    if (q.m !== r.m) return false;
    if (q.d !== null && q.d !== r.d) return false;
    return true;
}

function onLedgerSearch() {
    pageIdx = 0;
    renderTable();
}

function gotoPage(n) {
    var totalPages = Math.max(1, Math.ceil(lastFilteredCount / pageSize()));
    var target = Math.min(Math.max(0, n), totalPages - 1);
    if (target === pageIdx) return;
    pageIdx = target;
    renderTable();
}

/* 记录时间转可比较的数值，用于排序；解析不出来时退回字符串比较 */
function recordTimeNum(r) {
    var t = String((r && r.time) || "");
    var d = new Date(t.replace(/-/g, "/"));
    return isNaN(d.getTime()) ? 0 : d.getTime();
}

/* 页面展示用：日期最新的排在最上面；同一天里后登记的排在同日最前。
   日期为主键倒序，登记索引为同日次级键倒序（登记顺序不变） */
function recordListForView() {
    return recordList.map(function (r, i) { return { r: r, i: i }; })
        .sort(function (a, b) {
            var dt = recordTimeNum(b.r) - recordTimeNum(a.r);
            if (dt !== 0) return dt;
            return b.i - a.i;
        })
        .map(function (x) { return x.r; });
}

/* 导出用：由早到晚，同一天按登记先后（先登记的在前）；时间解析不出时保持原序 */
function recordListForExport() {
    return recordList.map(function (r, i) { return { r: r, i: i }; })
        .sort(function (a, b) {
            var dt = recordTimeNum(a.r) - recordTimeNum(b.r);
            if (dt !== 0) return dt;
            return a.i - b.i;
        })
        .map(function (x) { return x.r; });
}

function renderTable() {
    const tbody = document.getElementById("tableBody");
    if (!tbody) return;
    tbody.innerHTML = "";
    const rawQuery = document.getElementById("searchVal").value || "";
    const q = splitSearchQuery(rawQuery);
    const list = recordListForView().filter(r => {
        if (q.dates.length) {
            const okDate = q.dates.some(dp => matchDateQuery(r.time || "", dp));
            if (!okDate) return false;
        }
        if (!q.rest) return true;
        return (
            nzKey(r.desc || "").toLowerCase().includes(q.rest) ||
            nzKey(r.plate || "").toLowerCase().includes(q.rest) ||
            nzKey(r.owner || "").toLowerCase().includes(q.rest) ||
            nzKey(r.item || "").toLowerCase().includes(q.rest)
        );
    });
    lastFilteredCount = list.length;
    const totalPages = Math.max(1, Math.ceil(list.length / pageSize()));
    if (pageIdx > totalPages - 1) pageIdx = totalPages - 1;
    if (pageIdx < 0) pageIdx = 0;
    const start = pageIdx * pageSize();
    const pageList = list.slice(start, start + pageSize());
    pageList.forEach((r, i) => {
        const realIdx = recordList.indexOf(r);
        const tr = document.createElement("tr");
        tr.innerHTML = `
            <td>${start + i + 1}</td>
            <td>${escapeHtml(r.time)}</td>
            <td>${escapeHtml(r.plate)}</td>
            <td>${escapeHtml(r.item)}</td>
            <td class="left">${escapeHtml(r.desc)}</td>
            <td>${escapeHtml(r.owner)}</td>
            <td>
                <button class="btn-mini" onclick="openEdit(${realIdx})">编辑</button>
                <button class="btn-mini danger" onclick="delRec(${realIdx})">删除</button>
            </td>
        `;
        tbody.appendChild(tr);
    });
    if (!pageList.length) {
        tbody.innerHTML = '<tr><td colspan="7" style="color:var(--min-gray);">' +
            (recordList.length ? "没有匹配的记录，换个关键词或日期试试" : "暂无记录，粘贴问题后点「识别」添加") +
            '</td></tr>';
    }
    renderPager(list.length, totalPages);
}

function renderPager(total, totalPages) {
    const info = document.getElementById("pagerInfo");
    const num = document.getElementById("pagerNum");
    const prev = document.getElementById("pagerPrev");
    const next = document.getElementById("pagerNext");
    if (!info || !num || !prev || !next) return;
    if (!total) {
        info.innerText = "共 0 条";
        num.innerText = "0 / 0";
        prev.disabled = true;
        next.disabled = true;
        return;
    }
    const from = pageIdx * pageSize() + 1;
    const to = Math.min(total, (pageIdx + 1) * pageSize());
    info.innerText = "共 " + total + " 条，当前 " + from + " - " + to;
    num.innerText = (pageIdx + 1) + " / " + totalPages;
    prev.disabled = pageIdx <= 0;
    next.disabled = pageIdx >= totalPages - 1;
}
function escapeHtml(s) {
    if (s === null || s === undefined) return "";
    return String(s)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;");
}
function openEdit(idx) {
    editIdx = idx;
    const r = recordList[idx];
    document.getElementById("eTime").value = r.time || "";
    document.getElementById("eDesc").value = r.desc || "";
    fillEditPlateSelect(r.plate, r.item, r.owner);
    openModal('editMask');
}
function closeEditMask() {
    closeModal('editMask');
    editIdx = null;
}
function fillEditPlateSelect(selectedPlateName, selItemName, selOwnerName) {
    const sel = document.getElementById("ePlate");
    sel.innerHTML = `<option value="">--选择板块--</option>`;
    cfg.plates.forEach(p => {
        const opt = document.createElement("option");
        opt.value = p.name;
        opt.innerText = p.name;
        if (p.name === selectedPlateName) opt.selected = true;
        sel.appendChild(opt);
    });
    editPlateChange(selItemName, selOwnerName);
}
function editPlateChange(initItemName, initOwnerName) {
    const plateSel = document.getElementById("ePlate");
    const plateName = plateSel.value;
    const plateObj = cfg.plates.find(p => p.name === plateName);
    const itemSel = document.getElementById("eItem");
    const ownerSel = document.getElementById("eOwner");
    itemSel.innerHTML = `<option value="">--选择重点项--</option>`;
    ownerSel.innerHTML = `<option value="">--选择负责人--</option>`;
    if (plateObj) {
        plateObj.items.forEach(it => {
            const opt = document.createElement("option");
            opt.value = it.name;
            opt.innerText = it.name;
            itemSel.appendChild(opt);
        });
        plateObj.owners.forEach(o => {
            const opt = document.createElement("option");
            opt.value = o;
            opt.innerText = o;
            ownerSel.appendChild(opt);
        });
        if (initItemName) itemSel.value = initItemName;
        if (initOwnerName) ownerSel.value = initOwnerName;
        else ownerSel.value = plateObj.defOwner;
    }
}
function saveEdit() {
    const r = recordList[editIdx];
    r.time = document.getElementById("eTime").value.trim();
    r.plate = document.getElementById("ePlate").value;
    r.item = document.getElementById("eItem").value;
    r.desc = document.getElementById("eDesc").value.trim();
    r.owner = document.getElementById("eOwner").value;
    saveRecLocal();
    renderTable();
    closeEditMask();
}
async function delRec(idx) {
    if (!(await mtConfirm({ title:"删除记录", text:"确认删除这条台账记录？", ok:"删除", danger:true }))) return;
    recordList.splice(idx, 1);
    saveRecLocal();
    renderTable();
}
function exportXlsx() {
    if (!mtAuthGuard()) return;
    if (!recordList.length) {
        mtToast("暂无记录");
        return;
    }
    try {
        const data = [["序号", "时间", "问题板块", "问题重点项", "问题描述", "负责人"]];
        /* 导出固定按时间由早到晚排列，同一天先登记的在前 */
        recordListForExport().forEach((r, i) => {
            data.push([i + 1, r.time, r.plate, r.item, r.desc, r.owner]);
        });
        const ws = XLSX.utils.aoa_to_sheet(data);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(wb, ws, "每日巡查问题月度汇总");
        const dateStr = new Date().toLocaleDateString().replace(/\//g, "-");
        XLSX.writeFile(wb, "每日巡查问题月度汇总_" + dateStr + ".xlsx");
    } catch (err) {
        mtToast("导出失败：" + err.message, true);
        console.error(err);
    }
}
document.getElementById("fileAppend").addEventListener("change", async function (e) {
    if (!mtAuthGuard()) return;
    const f = e.target.files[0];
    if (!f) return;
    try {
        const buf = await f.arrayBuffer();
        const wbOld = XLSX.read(buf);
        const sheet = wbOld.Sheets[wbOld.SheetNames[0]];
        const rows = recordListForExport().map((r, i) => [i + 1, r.time, r.plate, r.item, r.desc, r.owner]);
        XLSX.utils.sheet_add_aoa(sheet, rows, { origin: -1 });
        const dateStr = new Date().toLocaleDateString().replace(/\//g, "-");
        XLSX.writeFile(wbOld, "台账_追加完成_" + dateStr + ".xlsx");
        mtToast("追加完成，已下载合并台账");
    } catch (err) {
        mtToast("追加导出失败：" + err.message, true);
        console.error(err);
    }
    e.target.value = "";
});
document.getElementById("fileImport").addEventListener("change", async function (e) {
    if (!mtAuthGuard()) return;
    const f = e.target.files[0];
    if (!f) return;
    try {
        const buf = await f.arrayBuffer();
        const wb = XLSX.read(buf);
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json(sheet);
        const temp = json.map(row => ({
            time: row["时间"] || "",
            plate: row["问题板块"] || "",
            item: row["问题重点项"] || "",
            desc: row["问题描述"] || "",
            owner: row["负责人"] || ""
        }));
        pendingImport = temp;
        pendingImportName = f.name || "导入文件";
        showImportMode();
    } catch (err) {
        mtToast("读取文件失败：" + err.message, true);
        console.error(err);
    }
    e.target.value = "";
});
let pendingImport = [];
let pendingImportName = "";

/* 导入前提示：追加 还是 覆盖（以前默认直接覆盖） */
function showImportMode() {
    const oldCount = recordList.length;
    const newCount = pendingImport.length;
    const box = document.getElementById("importInfo");
    if (box) {
        box.innerHTML =
            "文件「" + escapeHtml(pendingImportName) + "」读到 <b>" + newCount + "</b> 条；当前台账已有 <b>" + oldCount + "</b> 条。<br><br>" +
            "· 追加：保留原有 " + oldCount + " 条，把新读到的 " + newCount + " 条加在后面；时间、板块、重点项、描述、负责人五项完全一致的会跳过，避免重复导入（共 " + (oldCount + newCount) + " 条）；<br>" +
            "· 覆盖：清空原有 " + oldCount + " 条，只保留这个文件的 " + newCount + " 条。";
    }
    openModal("importMask");
}
/* 去重键：时间 + 问题板块 + 重点项 + 问题描述 + 负责人 全部一致才算重复 */
function recKey(r) {
    return [r.time, r.plate, r.item, r.desc, r.owner].map(function (x) {
        return String(x === undefined || x === null ? "" : x).trim();
    }).join("\u0001");
}
function doImportAppend() {
    if (!pendingImport.length) { closeModal("importMask"); mtToast("文件里没有有效数据"); return; }
    const existed = {};
    recordList.forEach(function (r) { existed[recKey(r)] = 1; });
    let added = 0, dupOld = 0, dupFile = 0;
    const addList = [];
    pendingImport.forEach(function (r) {
        const k = recKey(r);
        if (existed[k]) {
            if (addList.some(function (a) { return recKey(a) === k; })) dupFile++;
            else dupOld++;
            return;
        }
        existed[k] = 1;
        addList.push(Object.assign({}, r));
        added++;
    });
    recordList = recordList.concat(addList);
    saveRecLocal();
    renderTable();
    closeModal("importMask");
    pendingImport = [];
    const dupAll = dupOld + dupFile;
    mtToast("已追加 " + added + " 条" + (dupAll ? "，跳过 " + dupAll + " 条重复" : ""));
}
function doImportReplace() {
    if (!pendingImport.length) { closeModal("importMask"); mtToast("文件里没有有效数据"); return; }
    const n = pendingImport.length;
    recordList = pendingImport.map(r => Object.assign({}, r));
    saveRecLocal();
    renderTable();
    closeModal("importMask");
    pendingImport = [];
    mtToast("已覆盖导入 " + n + " 条");
}

function renderCfgPanel() {
    let plateHtml = "";
    cfg.plates.forEach((p, pidx) => {
        plateHtml += `
            <div class="cfg-acc-item" data-pidx="${pidx}" aria-expanded="false">
                <div class="cfg-acc-head" onclick="togglePlatePanel(this)">
                    <span class="cfg-acc-title">${escapeHtml(p.name)}</span>
                    <button class="btn-mini danger" onclick="event.stopPropagation();delPlate(${pidx})">删除板块</button>
                </div>
                <div class="cfg-acc-panel">
                    <div class="cfg-acc-panel-inner">
                        <div class="cfg-acc-body" id="plBody_${pidx}"></div>
                    </div>
                </div>
            </div>
        `;
    });
    if (!plateHtml) {
        plateHtml = `<div class="row-line" style="padding:var(--space-3) 0;color:var(--min-gray);font-size:var(--font-base);">还没有板块，点上方「新增板块」添加</div>`;
    } else {
        plateHtml = `<div class="cfg-accordion">${plateHtml}</div>`;
    }
    document.getElementById("plateListWrap").innerHTML = plateHtml;
}

/* 点击板块名称：原位展开并在面板内直接编辑，同一时间只展开一个 */
function togglePlatePanel(headEl) {
    const item = headEl.parentNode;
    const isOpen = item.getAttribute("aria-expanded") === "true";
    document.querySelectorAll("#plateListWrap .cfg-acc-item").forEach(el => {
        el.setAttribute("aria-expanded", "false");
    });
    if (isOpen) return;
    const pidx = Number(item.getAttribute("data-pidx"));
    if (isNaN(pidx) || !cfg.plates[pidx]) return;
    item.setAttribute("aria-expanded", "true");
    const body = document.getElementById("plBody_" + pidx);
    if (body && !body.innerHTML.trim()) renderPlateInline(pidx);
}

function collapsePlatePanel(pidx) {
    const item = document.querySelector('#plateListWrap .cfg-acc-item[data-pidx="' + pidx + '"]');
    if (item) item.setAttribute("aria-expanded", "false");
}

/* 面板内表单：直接用当前板块数据渲染 */
function plateFieldId(pidx, key) { return "pl" + pidx + "_" + key; }
function plateFieldVal(pidx, key) {
    const el = document.getElementById(plateFieldId(pidx, key));
    return el ? el.value : "";
}

function renderPlateInline(pidx) {
    const p = cfg.plates[pidx];
    const body = document.getElementById("plBody_" + pidx);
    if (!p || !body) return;
    const id = key => plateFieldId(pidx, key);
    let itemsHtml = p.items.map((it, i) => `
        <div class="pl-line">
            <input type="text" class="pl-w-item" id="${id('itName_' + i)}" value="${escapeHtml(it.name)}" placeholder="重点项名称">
            <input type="text" class="pl-grow" id="${id('itKw_' + i)}" value="${escapeHtml(it.kw.join(","))}" placeholder="关键词，逗号分隔">
            <button class="info btn-mini" onclick="plateInlineDelItem(${pidx},${i})">删除</button>
        </div>`).join("");
    let floorsHtml = p.floorOwnerMap.map((fm, i) => `
        <div class="pl-line">
            <input type="text" class="pl-w-item" id="${id('fmKw_' + i)}" value="${escapeHtml(fm.floorKw.join(","))}" placeholder="楼层关键字">
            <input type="text" class="pl-w-owner" id="${id('fmOwner_' + i)}" value="${escapeHtml(fm.owner)}" placeholder="对应负责人">
            <button class="info btn-mini" onclick="plateInlineDelFloor(${pidx},${i})">删除</button>
        </div>`).join("");
    body.innerHTML = `
        <div class="pl-inline">
            <div class="pl-row-flex">
                <div class="pl-cell pl-w-name">
                    <label>板块名称</label>
                    <input type="text" id="${id('name')}" value="${escapeHtml(p.name)}">
                </div>
                <div class="pl-cell pl-w-pri">
                    <label>优先级</label>
                    <input type="text" id="${id('pri')}" value="${p.priority}">
                </div>
                <div class="pl-cell pl-w-owner">
                    <label>默认负责人</label>
                    <input type="text" id="${id('defOwner')}" value="${escapeHtml(p.defOwner)}">
                </div>
            </div>
            <div class="pl-row">
                <label>板块关键词</label>
                <input type="text" id="${id('kw')}" value="${escapeHtml(p.kw.join(","))}" placeholder="维修,设施,门禁">
            </div>
            <div class="pl-row">
                <label>负责人列表</label>
                <input type="text" id="${id('owners')}" value="${escapeHtml(p.owners.join(","))}" placeholder="叶阔,张伟">
            </div>
            <div class="pl-sub">
                <div class="pl-sub-title">板块下属重点项</div>
                <div id="${id('itemWrap')}">${itemsHtml || '<div class="pl-empty">暂无，可添加</div>'}</div>
                <div class="pl-line">
                    <input type="text" class="pl-w-item" id="${id('newItemName')}" placeholder="重点项名称">
                    <input type="text" class="pl-grow" id="${id('newItemKw')}" placeholder="关键词，逗号分隔">
                    <button class="primary btn-mini" onclick="plateInlineAddItem(${pidx})">添加</button>
                </div>
            </div>
            <div class="pl-sub">
                <div class="pl-sub-title">楼层负责人映射</div>
                <div id="${id('floorWrap')}">${floorsHtml || '<div class="pl-empty">暂无，可添加</div>'}</div>
                <div class="pl-line">
                    <input type="text" class="pl-w-item" id="${id('newFloorKw')}" placeholder="楼层关键字">
                    <input type="text" class="pl-w-owner" id="${id('newFloorOwner')}" placeholder="对应负责人">
                    <button class="primary btn-mini" onclick="plateInlineAddFloor(${pidx})">添加</button>
                </div>
            </div>
            <div class="pl-actions">
                <span class="pl-saved" id="${id('saved')}">已保存</span>
                <button class="primary btn-mini" onclick="plateInlineSave(${pidx})">保存</button>
                <button class="info btn-mini" onclick="collapsePlatePanel(${pidx})">收起</button>
            </div>
        </div>`;
}

/* 把面板里当前填的内容写回内存（保存、增删重点项前都先调一次，避免丢改动） */
function plateInlineRead(pidx) {
    const p = cfg.plates[pidx];
    if (!p || !document.getElementById(plateFieldId(pidx, "name"))) return;
    p.name = plateFieldVal(pidx, "name").trim();
    p.kw = plateFieldVal(pidx, "kw").split(",").map(x => x.trim()).filter(x => x);
    p.priority = Number(plateFieldVal(pidx, "pri")) || 0;
    p.owners = plateFieldVal(pidx, "owners").split(",").map(x => x.trim()).filter(x => x);
    p.defOwner = plateFieldVal(pidx, "defOwner").trim();
    p.items.forEach((it, i) => {
        it.name = plateFieldVal(pidx, "itName_" + i).trim();
        it.kw = plateFieldVal(pidx, "itKw_" + i).split(",").map(x => x.trim()).filter(x => x);
    });
    p.floorOwnerMap.forEach((fm, i) => {
        fm.floorKw = plateFieldVal(pidx, "fmKw_" + i).split(",").map(x => x.trim()).filter(x => x);
        fm.owner = plateFieldVal(pidx, "fmOwner_" + i).trim();
    });
}

function plateInlineAddItem(pidx) {
    plateInlineRead(pidx);
    const iname = plateFieldVal(pidx, "newItemName").trim();
    const ikwStr = plateFieldVal(pidx, "newItemKw").trim();
    if (!iname) { mtToast("填写重点项名称"); return; }
    cfg.plates[pidx].items.push({ name: iname, kw: ikwStr.split(",").map(x => x.trim()).filter(x => x) });
    renderPlateInline(pidx);
    const el = document.getElementById(plateFieldId(pidx, "newItemName"));
    if (el) el.focus({ preventScroll: true });
}

async function plateInlineDelItem(pidx, iIdx) {
    if (!(await mtConfirm({ title:"删除重点项", text:"确认删除这个板块里的这条重点项？", ok:"删除", danger:true }))) return;
    plateInlineRead(pidx);
    cfg.plates[pidx].items.splice(iIdx, 1);
    renderPlateInline(pidx);
}

function plateInlineAddFloor(pidx) {
    plateInlineRead(pidx);
    const fKwStr = plateFieldVal(pidx, "newFloorKw").trim();
    const fOwner = plateFieldVal(pidx, "newFloorOwner").trim();
    if (!fKwStr || !fOwner) { mtToast("填写楼层关键字和负责人"); return; }
    cfg.plates[pidx].floorOwnerMap.push({ floorKw: fKwStr.split(",").map(x => x.trim()).filter(x => x), owner: fOwner });
    renderPlateInline(pidx);
}

async function plateInlineDelFloor(pidx, iIdx) {
    if (!(await mtConfirm({ title:"删除楼层映射", text:"确认删除这条楼层负责人映射？", ok:"删除", danger:true }))) return;
    plateInlineRead(pidx);
    cfg.plates[pidx].floorOwnerMap.splice(iIdx, 1);
    renderPlateInline(pidx);
}

function plateInlineSave(pidx) {
    plateInlineRead(pidx);
    saveCfgLocal();
    /* 就地刷新列表标题，再重新展开当前板块，保持编辑态 */
    renderCfgPanel();
    const item = document.querySelector('#plateListWrap .cfg-acc-item[data-pidx="' + pidx + '"]');
    if (item) {
        item.setAttribute("aria-expanded", "true");
        renderPlateInline(pidx);
        const saved = document.getElementById(plateFieldId(pidx, "saved"));
        if (saved) {
            saved.classList.add("show");
            setTimeout(() => {
                const s2 = document.getElementById(plateFieldId(pidx, "saved"));
                if (s2) s2.classList.remove("show");
            }, 1600);
        }
    }
}

function openNewPlateMask() {
    document.getElementById("newPlateName").value = "";
    document.getElementById("newPlateKw").value = "";
    document.getElementById("newPlatePri").value = 10;
    document.getElementById("newPlateOwners").value = "";
    document.getElementById("newPlateDefOwner").value = "";
    openModal('newPlateMask');
    const nameEl = document.getElementById("newPlateName");
    setTimeout(() => { try { nameEl.focus({ preventScroll: true }); } catch (e) {} }, 180);
}
function closeNewPlateMask() {
    closeModal('newPlateMask');
}
function addPlate() {
    const name = document.getElementById("newPlateName").value.trim();
    const kwStr = document.getElementById("newPlateKw").value.trim();
    const pri = Number(document.getElementById("newPlatePri").value);
    const ownerStr = document.getElementById("newPlateOwners").value.trim();
    const defOwner = document.getElementById("newPlateDefOwner").value.trim();
    if (!name) {
        mtToast("填写板块名称");
        return;
    }
    const kw = kwStr.split(",").map(x => x.trim()).filter(x => x);
    const owners = ownerStr.split(",").map(x => x.trim()).filter(x => x);
    cfg.plates.push({
        name,
        kw,
        priority: pri,
        items: [],
        owners,
        defOwner,
        floorOwnerMap: []
    });
    saveCfgLocal();
    renderCfgPanel();
    closeNewPlateMask();
    document.getElementById("newPlateName").value = "";
    document.getElementById("newPlateKw").value = "";
    document.getElementById("newPlatePri").value = 10;
    document.getElementById("newPlateOwners").value = "";
    document.getElementById("newPlateDefOwner").value = "";
}
async function delPlate(idx) {
    if (!(await mtConfirm({ title:"删除板块", text:"确认删除这个板块？板块下的配置会一并移除。", ok:"删除", danger:true }))) return;
    cfg.plates.splice(idx, 1);
    saveCfgLocal();
    renderCfgPanel();
}
function exportCfg() {
    if (!mtAuthGuard()) return;
    const blob = new Blob([JSON.stringify(cfg, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "台账配置.json";
    a.click();
    URL.revokeObjectURL(url);
}
document.getElementById("cfgImport").addEventListener("change", async function (e) {
    if (!mtAuthGuard()) return;
    const f = e.target.files[0];
    if (!f) return;
    const txt = await f.text();
    try {
        const newCfg = JSON.parse(txt);
        if (await mtConfirm({ title:"覆盖当前配置", text:"导入的配置会覆盖当前全部配置，确认继续？", ok:"覆盖" })) {
            cfg = newCfg;
            saveCfgLocal();
            renderCfgPanel();
        }
    } catch (err) {
        mtToast("配置文件解析失败", true);
    }
    e.target.value = "";
});
async function clearAll() {
    if (!mtAuthGuard()) return;
    if (!(await mtConfirm({ title:"清空台账记录", text:"清空全部台账记录？配置不会跟着清空，清空后不可恢复。", ok:"清空", danger:true }))) return;
    recordList = [];
    saveRecLocal();
    renderTable();
}

renderRoute();
try {
    init();
} catch (err) {
    console.error("台账初始化失败：", err);
}
