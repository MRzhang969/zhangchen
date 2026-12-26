(function(){
/* 关于空 catch（v1.228 约定）：只放行「读旧值 / 清理缓存 / 兼容旧版」这类失败确实无所谓的地方；
   保存、云端同步、文件解析这三条链路不允许静默，必须 console.error + 用户可见提示。 */
/* ================= 配置（可持久化） ================= */
const CFG_KEY = "mini_attendance_cfg_v2";
/* 巡逻岗：按日期单独存，一天只认一个人（安管主力区专用，早班才可担任） */
const PATROL_KEY = "mini_attendance_patrol_v1";
let PATROL = {};
function loadPatrolStore(){
  try { PATROL = JSON.parse(localStorage.getItem(PATROL_KEY) || "{}") || {}; }
  catch(e){ PATROL = {}; }
}
function savePatrolStore(){
  /* v1.228：巡逻岗属于会随导出走的数据，写不进去要能提示，不再静默吞掉 */
  if (!mtSafeSet(PATROL_KEY, JSON.stringify(PATROL))) return false;
  return true;
}
function patrolStaffOf(date){ return PATROL[date] || null; }
function isPatrolOf(rec){ return !!(rec && !rec.night && rec.shiftName !== "晚班" && PATROL[rec.date] === rec.staffId); }
/* 点「巡逻岗」：同一天单选，换人即顶上；点同一个人不变 */
function markPatrolByKey(key){
  const rec = records.find(r=>r.key === key);
  if (!rec) return;
  if (rec.night === true || /晚班/.test(rec.shiftName || "")){ toast("巡逻岗仅限早班人员"); return; }
  if (PATROL[rec.date] === rec.staffId) return;
  const prevId = PATROL[rec.date];
  PATROL[rec.date] = rec.staffId;
  savePatrolStore();
  /* 只局部更新当天记录的标记与排序，不重建打卡、不全页刷新，避免整表闪烁 */
  records.forEach(r=>{ if (r.date === rec.date) r.isPatrol = (r.staffId === rec.staffId) && !(r.night === true || /晚班/.test(r.shiftName || "")); });
  records.sort((a,b)=>{
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const rank = r => r.isPatrol ? 0 : (r.shiftName === "晚班" ? 2 : 1);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return STAFF_LIST.findIndex(x=>x.id === a.staffId) - STAFF_LIST.findIndex(x=>x.id === b.staffId);
  });
  PANE_DIRTY.issue = true; PANE_DIRTY.ot = true; PANE_DIRTY.leave = true;
  renderAtt();
  pushLog(`巡逻岗：${rec.date} ${rec.name}${prevId ? `（顶替 ${nameOf(prevId)}）` : ""}`);
  toast(`巡逻岗已设为 ${rec.name}（${rec.date}）`);
}
/* 岗位规则：同一张打卡流水，切换岗位 = 切换一套判定口径 */
const POST_DEFS = {
  clean: { label:"保洁员", post:"保洁员", shift:"保洁班", family:"clean",
           start:"07:30:00", end:"17:30:00", restHours:2, minSpanHours:4,
           autoOt:true,  showOtTag:true },
  admin: { label:"行政", post:"行政",   shift:"行政班", family:"admin",
           start:"09:00:00", end:"18:30:00", restHours:1.5, minSpanHours:4,
           autoOt:false, showOtTag:false, useHoliday:true },   /* 行政加班一律手动登记，明细不显示加班 */
  lead: { label:"安保负责人", post:"安保负责人", shift:"白班", family:"lead",
           start:"07:30:00", end:"19:30:00", restHours:0, minSpanHours:4,
           autoOt:false, showOtTag:false,            /* 固定白班：不参与夜班编制/缺岗/顶岗 */
           dayInWin:"06:30~07:30", dayOutWin:"19:30~23:30" },
  guard: { label:"安管岗", post:"安管岗", shift:"早班", family:"guard",
           start:"07:30:00", end:"19:30:00", restHours:0, minSpanHours:4,
           autoOt:false, showOtTag:false,
           nightStart:"19:30:00", nightEnd:"07:30:00",
           /* 打卡有效窗口：超出窗口的刷脸是无效卡，不能拿来当上下班卡 */
           dayInWin:"06:30~07:30", dayOutWin:"19:30~23:30",
           nightInWin:"17:30~19:30", nightOutWin:"00:00~09:30",
           nightQuota:5 },
  /* 安管1/2/3：双人点位模式（simple）——白班 08:00–16:00、夜班 16:00–24:00，
     各 1 人；周日固定休息，周日打卡全算加班；夜班 0 点后算加班；加班按半小时向下取整、不足 0.5 记 0.5；
     周内无打卡记异常；无午休；打卡窗口暂不限制 */
  g1: { label:"安管1", post:"安管1", shift:"早班", simple:true, family:"simple",
           start:"08:00:00", end:"16:00:00", restHours:0, minSpanHours:4,
           autoOt:true, showOtTag:true,
           nightStart:"16:00:00", nightEnd:"00:00:00", nightQuota:2 },
  g2: { label:"安管2", post:"安管2", shift:"早班", simple:true, family:"simple",
           start:"08:00:00", end:"16:00:00", restHours:0, minSpanHours:4,
           autoOt:true, showOtTag:true,
           nightStart:"16:00:00", nightEnd:"00:00:00", nightQuota:2 },
  g3: { label:"安管3", post:"安管3", shift:"早班", simple:true, family:"simple",
           start:"08:00:00", end:"16:00:00", restHours:0, minSpanHours:4,
           autoOt:true, showOtTag:true,
           nightStart:"16:00:00", nightEnd:"00:00:00", nightQuota:2 },
};
/* 安管系岗位（主力区 + 安管1/2/3）：判定逻辑同源，规则各自独立配置 */
/* 基础岗位：固定 7 个；自定义岗位（新建规则模板）由 CONFIG.postsOrder 追加在后 */
const BASE_POSTS = ["clean", "admin", "lead", "guard", "g1", "g2", "g3"];
function postKeys(){
  const arr = (CONFIG && Array.isArray(CONFIG.postsOrder) && CONFIG.postsOrder.length) ? CONFIG.postsOrder : BASE_POSTS;
  return arr.filter(k=>((CONFIG && CONFIG.posts && CONFIG.posts[k]) || POST_DEFS[k]));
}
/* 岗位族（clean / admin / lead / guard / simple）：判定逻辑与导出归属都按族走，复制模板整族继承 */
function postFamily(k){
  const p = (CONFIG && CONFIG.posts && CONFIG.posts[k]) || POST_DEFS[k] || {};
  return p.family || (POST_DEFS[k] && POST_DEFS[k].family) || "clean";
}
function isGuardKey(k){ const f = postFamily(k); return f === "guard" || f === "simple"; }
function isGuardPost(){ return isGuardKey(CONFIG.post); }
/* 双人点位模式：安管1/2/3 及其副本专用 */
function isSimpleKey(k){ return postFamily(k) === "simple"; }
function isSimplePost(){ return isSimpleKey(CONFIG.post); }
function isLeadKey(k){ return postFamily(k) === "lead"; }
function postKeysOfFamily(fam){ return postKeys().filter(k=>postFamily(k) === fam); }

const DEFAULT_CFG = {
  post: "clean",                                     // 当前岗位
  posts: JSON.parse(JSON.stringify(POST_DEFS)),      // 各岗位独立规则
  otStandardHours: 2,     // 加班额定时长（小时）
  faceKey: "人脸",        // 人脸打卡：原始表「数据来源」里的匹配值
  gateKey: "门禁",        // 门禁打卡：原始表「数据来源」里的匹配值
  gateAllow: true,        // 门禁放行开关：开=白名单岗位的门禁打卡也算数
  gatePosts: [],          // 门禁岗位白名单：留空=只认人脸；只有名单内岗位的门禁打卡才算数
  cleanNames: ["张桂兰","李秀英","王素芬","赵春梅","孙桂芳","周凤兰","刘爱华"],  // 保洁在编人员（顺序即添加顺序）
  adminStaff: [ {name:"陈静",post:""}, {name:"王丽",post:""}, {name:"李娜",post:""}, {name:"周敏",post:""} ],  // 行政人员 + 手填子岗位
  /* 安保负责人：固定白班，单独一张表 / 一个页签 */
  leadNames: ["王建军"],
  /* 安管人员：role = day 白班 / night 夜班 / flex 机动岗（按添加顺序保存） */
  guardStaff: [
    { name:"杨书严", role:"day" }, { name:"李广星", role:"day" }, { name:"齐海亮", role:"day" },
    { name:"张晨",   role:"day" }, { name:"李梦瑶", role:"day" }, { name:"曹香辉", role:"day" },
    { name:"王桥森", role:"night" }, { name:"王成忠", role:"night" }, { name:"王培熔", role:"night" },
    { name:"王宝宝", role:"night" }, { name:"赵韩博", role:"night" },
    { name:"蔡国隆", role:"flex" }, { name:"马万里", role:"flex" }
  ],
  /* 其余安管区域：结构同主力区（白班 / 夜班 / 机动岗），名单与规则各自独立 */
  guardStaffSets: {
    g1: [ { name:"周凯", role:"day" }, { name:"孙鹏", role:"night" } ],
    g2: [ { name:"彭飞", role:"day" }, { name:"唐宇", role:"night" } ],
    g3: [ { name:"任杰", role:"day" }, { name:"金鑫", role:"night" } ]
  },
  headRow: 1,             // 表头在第几行（1 起算）
  colName: "姓名",        // 姓名列表头文字
  colTime: "签到时间",    // 时间列表头文字
  colSource: "数据来源",  // 来源列表头文字
  /* 以下为「当前岗位」的镜像字段，切换岗位时由 applyPost 同步，页面与导出直接读 */
  exPrefix: "",
  exArea: "",
  exPost: "保洁员",
  exShift: "保洁班",
  exStart: "07:30:00",
  exEnd: "17:30:00",
  restHours: 2,
  minSpanHours: 4,
  autoOt: true,           // 是否自动识别加班
  showOtTag: true,        // 考勤明细是否显示「加班」标记
  useHoliday: false,      // 是否套用法定节假日（行政）
  holidays: [],           // 额外补充的节假日（yyyy/mm/dd 或 mm/dd）
  hideCols: []            // 页面隐藏的列 key
};
let CONFIG = Object.assign({}, DEFAULT_CFG);

/* 加班窗口：起算 = 当前岗位下班时间，闸口 = 下班 + 额定加班时长 */
/* ===== 内置年度放假安排（含调休放假日、调休上班日） =====
   2025 / 2026 按国务院办公厅通知录入；未收录的年份退回「固定日 + 农历四大节」近似，不吃调休 */
const HOLIDAY_PLAN = {
  2025: {
    off:  ["01/01",
           "01/28","01/29","01/30","01/31","02/01","02/02","02/03","02/04",
           "04/04","04/05","04/06",
           "05/01","05/02","05/03","05/04","05/05",
           "05/31","06/01","06/02",
           "10/01","10/02","10/03","10/04","10/05","10/06","10/07","10/08"],
    work: ["01/26","02/08","04/27","09/28","10/11"]
  },
  2026: {
    off:  ["01/01","01/02","01/03",
           "02/15","02/16","02/17","02/18","02/19","02/20","02/21","02/22",
           "04/04","04/05","04/06",
           "05/01","05/02","05/03","05/04","05/05",
           "06/19","06/20","06/21",
           "09/25","09/26","09/27",
           "10/01","10/02","10/03","10/04","10/05","10/06","10/07"],
    work: ["01/04","02/28","05/09","10/10"]
  }
};
/* 未收录年份的兜底：元旦、劳动节、国庆（法定 3 天）+ 农历四大节 */
const HOLIDAY_LUNAR = {
  2024: { cny:"02/10", qingming:"04/04", duanwu:"06/10", midautumn:"09/17" },
  2027: { cny:"02/06", qingming:"04/05", duanwu:"06/09", midautumn:"09/15" },
  2028: { cny:"01/26", qingming:"04/04", duanwu:"05/28", midautumn:"10/03" }
};
const HOLIDAY_FIXED = ["01/01", "05/01", "10/01", "10/02", "10/03"];
let _holidayCache = { y:null, off:null, work:null };

function dataYears(){
  return [...new Set((DATE_RANGE || []).map(d=>+d.split("/")[0]))].filter(Boolean);
}
/* 放假日集合：yyyy/mm/dd */
function holidaySet(){
  const years = dataYears();
  const key = years.join(",");
  if (_holidayCache.y === key) return _holidayCache.off;
  const off = new Set(), work = new Set();
  years.forEach(y=>{
    const plan = HOLIDAY_PLAN[y];
    if (plan){
      plan.off.forEach(md=> off.add(`${y}/${md}`));
      plan.work.forEach(md=> work.add(`${y}/${md}`));
    } else {
      HOLIDAY_FIXED.forEach(md=> off.add(`${y}/${md}`));
      const lun = HOLIDAY_LUNAR[y];
      if (lun) Object.keys(lun).forEach(k=> off.add(`${y}/${lun[k]}`));
    }
  });
  /* 手工补充（只补放假日；写 月/日 时按数据年份展开） */
  (CONFIG.holidays || []).forEach(x=>{
    let t = String(x||"").trim().replace(/[-.]/g,"/").replace(/\/+/g,"/");
    if (!t) return;
    if (/^\d{1,2}\/\d{1,2}$/.test(t)){
      const [m,d] = t.split("/").map(n=>pad2(+n));
      years.forEach(y=> off.add(`${y}/${m}/${d}`));
    } else off.add(t);
  });
  _holidayCache = { y:key, off, work };
  return off;
}
/* 调休上班日（周末但要上班） */
function makeupWorkSet(){
  holidaySet();
  return _holidayCache.work || new Set();
}
function isMakeupWorkday(dstr){ return CONFIG.useHoliday && makeupWorkSet().has(dstr); }

/* 把日期集合压成 01-01 ~ 01-03、05-01 这种展示形式 */
function compressDates(list){
  const ds = list.map(x=>+x.slice(-2)).sort((a,b)=>a-b);
  const out = [];
  let i = 0;
  while (i < ds.length){
    let j = i;
    while (j + 1 < ds.length && ds[j+1] === ds[j] + 1) j++;
    out.push(i === j ? pad2(ds[i]) : `${pad2(ds[i])}~${pad2(ds[j])}`);
    i = j + 1;
  }
  return out.join("、");
}
/* 配置页展示用：按年、月分组 */
function holidayList(){
  const set = holidaySet();
  return [...set].sort();
}

/* 法定节假日：命中当天按休息处理；有打卡也不算正常工时（加班另行手动登记） */
function isHoliday(dstr){
  if (!CONFIG.useHoliday) return false;        /* 只有行政套用节假日 */
  return holidaySet().has(dstr);
}

function otStartTxt(){ return CONFIG.exEnd; }
function secToHms(sec){
  sec = ((sec % 86400) + 86400) % 86400;
  return `${pad2(Math.floor(sec/3600))}:${pad2(Math.floor((sec%3600)/60))}:${pad2(sec%60)}`;
}
function otGateTxt(){ return secToHms(hmsToSec(CONFIG.exEnd) + Math.max(1, Number(CONFIG.otStandardHours)||2) * 3600); }

/* v1.228：登录态就绪后再套一次本机岗位偏好。
   loadCfg 在登录前已跑过一轮，那时拿不到 uid，偏好键读不出来，会先落到默认岗 */
function restorePostPref(){
  try{
    if (typeof mtAttPostPref !== "function") return false;
    var pref = mtAttPostPref();
    if (!pref || !CONFIG.posts || !CONFIG.posts[pref]) return false;
    if (CONFIG.post === pref) return false;
    CONFIG.post = pref;
    applyPost();
    renderPostBar();
    return true;
  }catch(e){ return false; }
}
function loadCfg(){
  try {
    const raw = localStorage.getItem(CFG_KEY);
    if (raw) CONFIG = Object.assign({}, DEFAULT_CFG, JSON.parse(raw));
  } catch(e){ CONFIG = Object.assign({}, DEFAULT_CFG); }
  /* 表头公司/区域信息不落地（涉及公司信息），一律留空 */
  CONFIG.exPrefix = "";
  CONFIG.exArea = "";
  /* 岗位规则表补齐：老缓存没有 posts 时用默认值兜底 */
  const defs = JSON.parse(JSON.stringify(POST_DEFS));
  CONFIG.posts = CONFIG.posts || {};
  /* 岗位顺序：基础 7 岗固定在前，自定义岗位按创建顺序追加 */
  if (!Array.isArray(CONFIG.postsOrder) || !CONFIG.postsOrder.length) CONFIG.postsOrder = BASE_POSTS.slice();
  CONFIG.postsOrder = CONFIG.postsOrder.filter(k=>CONFIG.posts[k] && k !== "__proto__");
  BASE_POSTS.forEach(k=>{ if (CONFIG.postsOrder.indexOf(k) < 0) CONFIG.postsOrder.push(k); });
  /* 自定义岗位的人员清单（只存自己填的名单，不复制模板名单） */
  if (!CONFIG.postStaff || typeof CONFIG.postStaff !== "object") CONFIG.postStaff = {};
  /* 先记下原始缓存里是否已是双人点位（合并前判定，避免默认字段污染判断） */
  const rawSimple = {};
  BASE_POSTS.filter(k=>isSimpleKey(k)).forEach(k=>{ rawSimple[k] = ((CONFIG.posts[k]||{}).simple === true); });
  BASE_POSTS.forEach(k=>{
    CONFIG.posts[k] = Object.assign({}, defs[k], CONFIG.posts[k] || {});
  });
  /* 旧缓存里的安管1/2/3 还是主力安管规则，升级为双人点位默认规则 */
  BASE_POSTS.filter(k=>isSimpleKey(k)).forEach(k=>{
    if (!rawSimple[k]){
      CONFIG.posts[k] = JSON.parse(JSON.stringify(POST_DEFS[k]));
    } else if (CONFIG.posts[k].shift === "白班"){
      CONFIG.posts[k].shift = "早班";
    }
  });
  if (!CONFIG.posts[CONFIG.post]) CONFIG.post = "clean";
  /* v1.228：本机岗位偏好优先；偏好指向的岗位已被删就清掉，避免每次进来都回退一次 */
  try{
    var _prefPost = (typeof mtAttPostPref === "function") ? mtAttPostPref() : "";
    if (_prefPost){
      if (CONFIG.posts[_prefPost]) CONFIG.post = _prefPost;
      else if (typeof mtAttSetPostPref === "function") mtAttSetPostPref("");
    }
  }catch(e){}
  /* 保洁在编人员：以配置为准，按顺序回填为 POST_STAFF */
  if (!Array.isArray(CONFIG.cleanNames) || !CONFIG.cleanNames.length){
    CONFIG.cleanNames = DEFAULT_CFG.cleanNames.slice();
  }
  CONFIG.cleanNames = CONFIG.cleanNames.map(n=>String(n).trim()).filter(Boolean);
  POST_STAFF.clean = CONFIG.cleanNames.map((n,i)=>({ id:"s"+(i+1), name:n }));
  if (!Array.isArray(CONFIG.adminStaff) || !CONFIG.adminStaff.length){
    CONFIG.adminStaff = DEFAULT_CFG.adminStaff.map(x=>({...x}));
  }
  CONFIG.adminStaff = CONFIG.adminStaff
    .map(x=>({ name:String(x.name||"").trim(), post:String(x.post||"").trim() }))
    .filter(x=>x.name);
  POST_STAFF.admin = CONFIG.adminStaff.map((x,i)=>({ id:"a"+(i+1), name:x.name, post:x.post }));
  /* 安保负责人：固定白班，独立名单 */
  if (!Array.isArray(CONFIG.leadNames) || !CONFIG.leadNames.length){
    CONFIG.leadNames = DEFAULT_CFG.leadNames.slice();
  }
  CONFIG.leadNames = CONFIG.leadNames.map(n=>String(n).trim()).filter(Boolean);
  POST_STAFF.lead = CONFIG.leadNames.map((n,i)=>({ id:"L"+(i+1), name:n }));
  /* 安管在编人员：白班 / 夜班 / 机动岗 */
  if (!Array.isArray(CONFIG.guardStaff) || !CONFIG.guardStaff.length){
    CONFIG.guardStaff = DEFAULT_CFG.guardStaff.map(x=>({ ...x }));
  }
  CONFIG.guardStaff = CONFIG.guardStaff
    .map(x=>({ name:String(x.name||"").trim(), role:(x.role==="night"||x.role==="flex")?x.role:"day" }))
    .filter(x=>x.name);
  POST_STAFF.guard = CONFIG.guardStaff.map((x,i)=>({ id:"guard"+(i+1), name:x.name, role:x.role }));
  /* 安管1/2/3：各自名单，老缓存没有就回落到默认名单 */
  if (!CONFIG.guardStaffSets || typeof CONFIG.guardStaffSets !== "object") CONFIG.guardStaffSets = {};
  BASE_POSTS.filter(k=>isGuardKey(k) && k !== "guard").forEach(k=>{
    const oldList = CONFIG.guardStaffSets[k];
    const stale = !Array.isArray(oldList) || !oldList.length ||
      (isSimpleKey(k) && (oldList.some(x=>x.role==="flex") || oldList.length > 2));
    if (stale){
      CONFIG.guardStaffSets[k] = (DEFAULT_CFG.guardStaffSets[k] || []).map(x=>({ ...x }));
    }
    CONFIG.guardStaffSets[k] = CONFIG.guardStaffSets[k]
      .map(x=>({ name:String(x.name||"").trim(), role:(x.role==="night"||x.role==="flex")?x.role:"day" }))
      .filter(x=>x.name);
    POST_STAFF[k] = CONFIG.guardStaffSets[k].map((x,i)=>({ id:k + (i+1), name:x.name, role:x.role }));
  });
  /* 自定义岗位：补齐 family，按岗位键前缀隔离编号，生成 POST_STAFF */
  postKeys().filter(k=>BASE_POSTS.indexOf(k) < 0).forEach(k=>{
    const fam = postFamily(k);
    const list = Array.isArray(CONFIG.postStaff[k]) ? CONFIG.postStaff[k] : (CONFIG.postStaff[k] = []);
    const norm = list.map(x=>({
      name: String(x.name || "").trim(),
      role: (fam === "guard" || fam === "simple") ? ((x.role === "night" || x.role === "flex") ? x.role : "day") : "",
      post: (fam === "admin") ? String(x.post || "").trim() : ""
    })).filter(x=>x.name);
    CONFIG.postStaff[k] = norm;
    POST_STAFF[k] = norm.map((x,i)=>({ id:k + (i+1), name:x.name, role:x.role, post:x.post }));
  });
  applyPost();
  STAFF_LIST = staffOf(CONFIG.post);
}

/* 把当前岗位的规则同步到扁平字段，页面 / 导出统一读 CONFIG.exXxx */
function applyPost(){
  const p = CONFIG.posts && CONFIG.posts[CONFIG.post] ? CONFIG.posts[CONFIG.post] : POST_DEFS.clean;
  CONFIG.exPost  = p.post;
  CONFIG.exShift = p.shift;
  CONFIG.exStart = p.start;
  CONFIG.exEnd   = p.end;
  CONFIG.restHours   = Number(p.restHours) || 0;
  CONFIG.minSpanHours = Number(p.minSpanHours) || 4;
  CONFIG.autoOt    = p.autoOt !== false;
  CONFIG.showOtTag = p.showOtTag !== false;
  /* 主力安管岗加班一律线下手工录，页面不参与加班识别与记录；双人点位（安管1/2/3）按规则自动识别加班 */
  if (isGuardPost() && !isSimplePost()){ CONFIG.autoOt = false; CONFIG.showOtTag = false; }
  CONFIG.useHoliday = p.useHoliday === true;     /* 法定节假日只对行政生效 */
}
function postLabelOf(key){
  const p = CONFIG.posts[key] || POST_DEFS[key] || POST_DEFS.clean;
  return p.post;
}
/* 页签 / 配置组标题用的显示名，和「岗位名称」分开：岗位名称决定导出，显示名只方便区分 */
function postTabLabelOf(key){
  const p = CONFIG.posts[key] || POST_DEFS[key] || POST_DEFS.clean;
  return (p.label || "").trim() || p.post;
}
/* v1.228：本地没写成功就不要推云——否则推的是上一次的旧值，云端看着「同步成功」，
   实际存的和界面上的不是一份东西 */
/* v1.228：本地写与上云拆开——切岗位只改本机偏好，不该动共享配置。
   saveCfgLocal 只落本机；saveCfgStore = 落本机 + 推云（其余保存动作保持原语义） */
function saveCfgLocal(){
  return mtSafeSet(CFG_KEY, JSON.stringify(CONFIG));
}
function saveCfgStore(){
  if (!saveCfgLocal()) return false;
  try { mtAttCfgPush(); } catch(e){}
  return true;
}

/* ================= 人员清单（固定，可写死） ================= */
/* 各岗位在编人员（导入真实数据后按姓名匹配，名单外的人整行忽略） */
const POST_STAFF = {
  clean: [
    { id:"s1", name:"张桂兰" }, { id:"s2", name:"李秀英" }, { id:"s3", name:"王素芬" },
    { id:"s4", name:"赵春梅" }, { id:"s5", name:"孙桂芳" }, { id:"s6", name:"周凤兰" },
    { id:"s7", name:"刘爱华" }
  ],
  admin: [
    { id:"a1", name:"陈静" }, { id:"a2", name:"王丽" },
    { id:"a3", name:"李娜" }, { id:"a4", name:"周敏" }
  ],
  lead: [],
  guard: [
    { id:"guard1", name:"杨书严", role:"day" }, { id:"guard2", name:"李广星", role:"day" },
    { id:"guard3", name:"齐海亮", role:"day" }, { id:"guard4", name:"张晨",   role:"day" },
    { id:"guard5", name:"李梦瑶", role:"day" }, { id:"guard6", name:"曹香辉", role:"day" },
    { id:"guard7", name:"王桥森", role:"night" }, { id:"guard8", name:"王成忠", role:"night" },
    { id:"guard9", name:"王培熔", role:"night" }, { id:"guard10", name:"王宝宝", role:"night" },
    { id:"guard11", name:"赵韩博", role:"night" },
    { id:"guard12", name:"蔡国隆", role:"flex" }, { id:"guard13", name:"马万里", role:"flex" }
  ],
  g1: [], g2: [], g3: []
};
function staffOf(post){ return (POST_STAFF[post] || POST_STAFF.clean).map(x=>Object.assign({}, x)); }
function postHasStaff(k){ return (POST_STAFF[k] || []).length > 0; }
function isCustomPost(k){ return k !== "common" && BASE_POSTS.indexOf(k) < 0; }
let STAFF_LIST = staffOf(CONFIG.post);

/* ================= 打卡原始行（姓名 + 时间 + 来源） ================= */




/* ================= 安管：早班 / 晚班 / 机动岗 ================= */
/* 判定口径（2026-11 定稿）
   ① 打卡必须落在有效窗口内，才算「上班卡 / 下班卡」；窗口外的刷脸视为无效卡，不参与取卡；
   ② 夜班编制固定（默认 5 人）；某夜班 D 日当晚 17:30 之后（含晚班上班窗口）没有任何打卡 = 休假，产生 1 个缺岗；
   ③ 缺岗由机动岗顶上，晚班实际出勤按编制人数对齐；
   ④ 机动岗：当晚有缺岗 + 本人当晚有卡 + 当天早上没刷早班上班卡 → 顶晚班（白天卡忽略）；
      没有缺岗或当天已在走早班 → 走早班校验；同一天早/晚班互斥；
   ⑤ 晚班次日 00:00–09:30 的卡归属前一晚，不参与次日的休假判定，也不占次日的早班卡。 */
const GUARD_ROLE_LABEL = { day:"白班", night:"夜班", flex:"机动岗" };
function guardCfgOf(){ return CONFIG.posts[CONFIG.post] || CONFIG.posts.guard || POST_DEFS.guard; }
function hh6(v){
  const t = String(v == null ? "" : v).trim();
  if (!t) return "";
  return t.split(":").length >= 3 ? t : t + ":00";
}
function nextDayStr(dstr){
  const p = dstr.split("/").map(Number);
  const d = new Date(p[0], p[1]-1, p[2]+1);
  return `${d.getFullYear()}/${pad2(d.getMonth()+1)}/${pad2(d.getDate())}`;
}
function guardRoleOf(staffId){
  const s = STAFF_LIST.find(x=>x.id === staffId);
  return (s && s.role) || "day";
}
/* 某人默认班次名：优先取该人当天台账行的班次名，其次按岗位规则（双人点位看白/夜角色） */
function shiftNameOfStaff(staffId, date){
  const rec = records.find(r=>r.staffId === staffId && (!date || r.date === date));
  if (rec && rec.shiftName) return rec.shiftName;
  if (isSimpleKey(CONFIG.post)) return guardRoleOf(staffId) === "night" ? "晚班" : "早班";
  return CONFIG.exShift;
}
/* 打卡窗口：配置形如 "17:30~19:30"，解析成秒区间；格式错返回 null */
function parseWinTxt(str){
  const m = String(str == null ? "" : str).trim()
    .match(/(\d{1,2})\s*[:：.．]\s*(\d{2})\s*(?:[~～\-—至到]+)\s*(\d{1,2})\s*[:：.．]\s*(\d{2})/);
  if (!m) return null;
  const h1 = +m[1], m1 = +m[2], h2 = +m[3], m2 = +m[4];
  if (h1 > 23 || m1 > 59 || h2 > 23 || m2 > 59) return null;
  return { a: h1*3600 + m1*60, b: h2*3600 + m2*60,
           txt: `${pad2(h1)}:${pad2(m1)}~${pad2(h2)}:${pad2(m2)}` };
}
function guardWindows(){
  const cfg = guardCfgOf();
  const win = (k, dflt) => parseWinTxt(cfg[k]) || parseWinTxt(dflt);
  const nightStart = hmsToSec(hh6(cfg.nightStart || "19:30"));
  const nightEnd   = hmsToSec(hh6(cfg.nightEnd   || "07:30"));
  return {
    dayIn:    win("dayInWin",    "06:30~07:30"),
    dayOut:   win("dayOutWin",   "19:30~23:30"),
    nightIn:  win("nightInWin",  "17:30~19:30"),
    nightOut: win("nightOutWin", "00:00~09:30"),
    quota:    Math.max(1, parseInt(cfg.nightQuota, 10) || 5),
    nightStart, nightEnd,
    nightEndTxt: secToHms(nightEnd).slice(0,5)
  };
}
/* 窗口内最早 / 最晚一张卡；窗口内没有 → 退回窗口外的首/末卡，并标记 ok:false */
function pickCard(arr, w, side){
  const ins = arr.filter(x=>x.sec >= w.a && x.sec <= w.b).sort((x,y)=>x.sec-y.sec);
  if (ins.length) return { card: side === "in" ? ins[0] : ins[ins.length-1], ok:true };
  const all = arr.slice().sort((x,y)=>x.sec-y.sec);
  if (!all.length) return { card:null, ok:false };
  return { card: side === "in" ? all[0] : all[all.length-1], ok:false };
}
/* 上班卡：只要不早于窗口起点就算有效；晚于窗口终点 = 迟到，卡仍然有效，继续去配下班卡 */
function pickInCard(arr, w){
  const cand = arr.filter(x=>x.sec >= w.a).sort((x,y)=>x.sec - y.sec);
  if (!cand.length) return { card:null, late:false };
  const c = cand[0];
  return { card:c, late: c.sec > w.b };
}

/* ================= 安保负责人：固定白班，独立一张表 ================= */
/* 判定口径与安管白班一致：上班卡窗内取最早一张（超窗记迟到、卡仍有效），下班卡窗内取最晚一张 */
function leadCfgOf(){ return CONFIG.posts[CONFIG.post] || CONFIG.posts.lead || POST_DEFS.lead; }
function leadWindows(){
  const cfg = leadCfgOf();
  const win = (k, dflt) => parseWinTxt(cfg[k]) || parseWinTxt(dflt);
  return { dayIn: win("dayInWin","06:30~07:30"), dayOut: win("dayOutWin","19:30~23:30") };
}
function buildLeadRecords(){
  invalidateDerived();
  const cfg = leadCfgOf(), W = leadWindows();
  const list = [];
  const byStaff = {};
  RAW_PUNCHES.forEach(p2=>{
    const t = parseTs(p2.ts);
    (byStaff[p2.staffId] = byStaff[p2.staffId] || []).push({
      d: dateOf(p2.ts),
      sec: t.getHours()*3600 + t.getMinutes()*60 + t.getSeconds(),
      ts: p2.ts, used:false
    });
  });
  function recOf(s, d, arr){
    const inPick  = pickInCard(arr, W.dayIn);
    const outPick = pickCard(arr, W.dayOut, "out");
    let inCard = inPick.card, outCard = outPick.card;
    if (inCard && outCard && inCard.ts === outCard.ts){
      if (inPick.ok) outCard = null;
      else if (outPick.ok) inCard = null;
      else outCard = null;
    }
    const notes = [];
    let bad = false;
    if (!inCard){
      notes.push(`缺上班卡（${W.dayIn.txt}）`); bad = true;
    } else if (inPick.late){
      notes.push(`迟到 ${secToHms(inCard.sec).slice(0,5)}（应 ≤ ${secToHms(W.dayIn.b).slice(0,5)}）`);
    }
    if (!outCard){
      notes.push(`缺下班卡（${W.dayOut.txt}）`); bad = true;
    } else if (!outPick.ok){
      notes.push(`下班卡 ${secToHms(outCard.sec).slice(0,5)} 超出 ${W.dayOut.txt}`); bad = true;
    }
    const rec = {
      key:`${s.id}|${d}`, staffId:s.id, name:s.name, date:d,
      punches:[inCard, outCard].filter(Boolean).map(x=>x.ts),
      shiftName: cfg.shift || "白班",
      shiftStartTxt: hh6(cfg.start || "07:30"), shiftEndTxt: hh6(cfg.end || "19:30"),
      night:false, why: notes.join("；"), inList: s.inOvertimeList
    };
    if (bad) rec.forceStatus = "abnormal";
    return rec;
  }
  calDays().forEach(d=>{
    STAFF_LIST.forEach(s=>{
      const all = (byStaff[s.id] || []).filter(x=>x.d === d && !x.used);
      if (!all.length) return;                 /* 整天无卡 → 不建行，导出/明细自动铺「休息」 */
      all.forEach(x=>{ x.used = true; });
      list.push(recOf(s, d, all));
    });
  });
  records = list.filter(r => !recState(r.key).deleted);
  /* 手动新增的行同样保留 */
  Object.keys(state).forEach(k=>{
    const st = state[k];
    if (!st.manualRow || st.deleted) return;
    if (records.some(r=>r.key===k)) return;
    const idx = k.indexOf("|");
    if (idx < 0) return;
    const staff = STAFF_LIST.find(x=>x.id === k.slice(0, idx));
    if (!staff) return;
    records.push({ key:k, staffId:staff.id, name:staff.name, date:k.slice(idx+1), punches:[], manualOnly:true, inList:staff.inOvertimeList });
  });
  records.forEach(r=>{
    const st = recState(r.key);
    if (st.rest === true) r.isLeave = true;
    else if (st.rest === false) r.isLeave = false;
  });
}

/* 手动「添加记录」的行：原始流水里没有这天，也要留在台账里（安管台账用；通用与负责人台账各自已有同样逻辑） */
function appendManualRows(list){
  Object.keys(state).forEach(k=>{
    const st = state[k];
    if (!st.manualRow || st.deleted) return;
    if (list.some(r=>r.key === k)) return;
    const idx = k.indexOf("|");
    if (idx < 0) return;
    const staff = STAFF_LIST.find(x=>x.id === k.slice(0, idx));
    if (!staff) return;
    const fs = st.forceShift || null;
    list.push({ key:k, staffId:staff.id, name:staff.name, date:k.slice(idx+1), punches:[], manualOnly:true, inList:staff.inOvertimeList,
                shiftName: fs ? fs.name : undefined,
                shiftStartTxt: fs ? fs.start : undefined,
                shiftEndTxt: fs ? fs.end : undefined });
  });
  list.sort((a,b)=>{
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const rank = r => r.isPatrol ? 0 : (r.shiftName === "晚班" ? 2 : 1);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return STAFF_LIST.findIndex(x=>x.id === a.staffId) - STAFF_LIST.findIndex(x=>x.id === b.staffId);
  });
  list.forEach(r=>{
    const st = recState(r.key);
    if (st.rest === true) r.isLeave = true;
    else if (st.rest === false) r.isLeave = false;
  });
}

/* 每日夜班统计：在岗 / 缺岗 / 机动岗补齐 */
let GUARD_STAT = {};
let GUARD_QUOTA = 5;

/* 安管台账：一天一条（晚班把次日早上的打卡并进来，日期仍挂夜班起始那天） */
function buildGuardRecords(){
  invalidateDerived();
  const cfg = guardCfgOf();
  const W = guardWindows();
  const dayStartTxt = hh6(cfg.start), dayEndTxt = hh6(cfg.end);
  const days = calDays();
  const list = [];
  const nightRecs = {};
  const stat = {};
  const byStaff = {};
  const dayStartSec = hmsToSec(dayStartTxt), dayEndSec = hmsToSec(dayEndTxt);

  RAW_PUNCHES.forEach(p2=>{
    const t = parseTs(p2.ts);
    (byStaff[p2.staffId] = byStaff[p2.staffId] || []).push({
      d: dateOf(p2.ts),
      sec: t.getHours()*3600 + t.getMinutes()*60 + t.getSeconds(),
      ts: p2.ts, used:false
    });
  });
  days.forEach(d=>{ stat[d] = { onDuty:0, need:0, vacancy:0, covered:0 }; });

  const cardsOn = (s, d) => (byStaff[s.id] || []).filter(x=>x.d === d && !x.used);
  const cardsNext = (s, d) => (byStaff[s.id] || [])
    .filter(x=>x.d === nextDayStr(d) && !x.used && x.sec <= 12*3600);
  const useAll = arr => arr.forEach(x=>{ x.used = true; });

  /* 一条班次记录：窗口取卡 + 缺卡/超窗说明（异常状态优先级最高） */
  function buildRec(s, d, shift, inArr, outArr, extra, fbArr){
    const night = shift === "晚班";
    const wIn  = night ? W.nightIn  : W.dayIn;
    const wOut = night ? W.nightOut : W.dayOut;
    const inPick  = pickInCard(inArr, wIn);
    const outPick = pickCard(outArr, wOut, "out");
    /* 只有一张打卡时，同一张卡不能既当上班卡又当下班卡 */
    let inCard = inPick.card, outCard = outPick.card, fbEarly = false;
    if (inCard && outCard && inCard.ts === outCard.ts){
      if (inPick.ok) outCard = null;
      else if (outPick.ok) inCard = null;
      else outCard = null;
    }
    /* 次日 09:30 前取不到下班卡：回看当晚晚间最晚一张，按早退兜底（不与上班卡重复） */
    if (!outCard && fbArr && fbArr.length){
      const fb = fbArr.filter(x=>!inCard || x.ts !== inCard.ts)
        .slice().sort((a,b)=>a.sec-b.sec).pop();
      if (fb){ outCard = fb; fbEarly = true; }
    }
    const notes = [];
    let bad = false;
    const inBase = secToHms(wIn.b).slice(0,5);
    if (!inCard){
      notes.push(`缺上班卡（${wIn.txt}）`); bad = true;
    } else if (inPick.late){
      notes.push(`迟到 ${secToHms(inCard.sec).slice(0,5)}（应 ≤ ${inBase}）`);
    }
    if (!outCard){
      notes.push(`缺下班卡（${night ? "次日 " : ""}${wOut.txt}）`); bad = true;
    } else if (fbEarly){
      notes.push(`早退下班卡 ${secToHms(outCard.sec).slice(0,5)}（当晚提前离岗，基准 ${W.nightEndTxt}）`); bad = true;
    } else if (!outPick.ok){
      notes.push(`下班卡 ${secToHms(outCard.sec).slice(0,5)} 超出 ${night ? "次日 " : ""}${wOut.txt}`); bad = true;
    } else if (night && outCard.sec > W.nightEnd + 30*60){
      notes.push(`下班补卡 ${secToHms(outCard.sec).slice(0,5)}`);
    }
    const punches = [inCard, outCard].filter(Boolean).map(x=>x.ts);
    const rec = {
      key:`${s.id}|${d}`, staffId:s.id, name:s.name, date:d, punches,
      shiftName: shift,
      shiftStartTxt: night ? secToHms(W.nightStart) : dayStartTxt,
      shiftEndTxt:   night ? secToHms(W.nightEnd)   : dayEndTxt,
      night, why: notes.join("；"), inList: s.inOvertimeList
    };
    if (bad) rec.forceStatus = "abnormal";
    if (extra) Object.assign(rec, extra);
    return rec;
  }

  const nightStaff = STAFF_LIST.filter(s=>guardRoleOf(s.id) === "night");
  const flexStaff  = STAFF_LIST.filter(s=>guardRoleOf(s.id) === "flex");
  const dayStaff   = STAFF_LIST.filter(s=>guardRoleOf(s.id) !== "night");
  GUARD_QUOTA = W.quota;

  days.forEach(d=>{
    /* 1) 固定夜班：当晚 17:30 之后没有打卡 = 休假，不建行，记 1 个缺岗 */
    nightStaff.forEach(s=>{
      const all = cardsOn(s, d);
      const eve = all.filter(x=>x.sec >= W.nightIn.a);
      if (!eve.length) return;
      stat[d].onDuty += 1;
      const next = cardsNext(s, d);
      useAll(all); useAll(next);
      nightRecs[s.id + "|" + d] = buildRec(s, d, "晚班", eve, next, null, eve);
    });

    /* 2) 缺岗 = 编制人数 − 在岗夜班人数 */
    stat[d].need = stat[d].vacancy = Math.max(0, W.quota - stat[d].onDuty);

    /* 3) 机动岗：有缺岗 + 当晚有卡 + 当天早上没刷早班上班卡 → 顶晚班 */
    flexStaff.forEach(s=>{
      const all = cardsOn(s, d);
      if (!all.length) return;
      if (all.some(x=>x.sec >= W.dayIn.a && x.sec <= W.dayIn.b)) return;   /* 当天在走早班 */
      const eve = all.filter(x=>x.sec >= W.nightIn.a);
      if (!eve.length || stat[d].vacancy <= 0) return;
      stat[d].vacancy -= 1;
      stat[d].covered  += 1;
      const next = cardsNext(s, d);
      useAll(all); useAll(next);
      const coverRec = buildRec(s, d, "晚班", eve, next, { flexCover:true }, eve);
      coverRec.why = (coverRec.why ? coverRec.why + "；" : "") + "机动岗顶岗（补夜班缺岗）";
      nightRecs[s.id + "|" + d] = coverRec;
    });

    /* 4) 早班：白班人员 + 没顶夜班的机动岗；当天没卡 = 休假，不建行 */
    dayStaff.forEach(s=>{
      if (nightRecs[s.id + "|" + d]) return;
      const all = cardsOn(s, d);
      if (!all.length) return;
      useAll(all);
      list.push(buildRec(s, d, "早班", all, all));
    });
  });

  Object.keys(nightRecs).forEach(k=>list.push(nightRecs[k]));
  GUARD_STAT = stat;

  /* 当天巡逻岗：只有早班能担任；一天仅一人，排在该日第一行 */
  list.forEach(r=>{ r.isPatrol = isPatrolOf(r); });
  list.sort((a,b)=>{
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const rank = r => r.isPatrol ? 0 : (r.shiftName === "晚班" ? 2 : 1);
    if (rank(a) !== rank(b)) return rank(a) - rank(b);
    return STAFF_LIST.findIndex(x=>x.id === a.staffId) - STAFF_LIST.findIndex(x=>x.id === b.staffId);
  });
  records = list.filter(r=>!recState(r.key).deleted);
  appendManualRows(records);
}

/* ================= 双人点位（安管1/2/3）：白班 08:00–16:00 / 夜班 16:00–24:00 ================= */
function buildSimpleRecords(){
  invalidateDerived();
  const cfg = guardCfgOf();
  const DS = hh6(cfg.start), DE = hh6(cfg.end);
  const NS = hh6(cfg.nightStart || "16:00:00"), NE = hh6(cfg.nightEnd || "00:00:00");
  const days = calDays();
  const byStaff = {};
  RAW_PUNCHES.forEach(p2=>{
    const t = parseTs(p2.ts);
    (byStaff[p2.staffId] = byStaff[p2.staffId] || []).push({
      d: dateOf(p2.ts),
      sec: t.getHours()*3600 + t.getMinutes()*60 + t.getSeconds(),
      ts: p2.ts
    });
  });
  const list = [];
  const dowOf = d => { const p = d.split("/").map(Number); return new Date(p[0], p[1]-1, p[2]).getDay(); };

  function mkRec(s, d, night, inCard, outCard, notes, opts){
    const rec = {
      key:`${s.id}|${d}`, staffId:s.id, name:s.name, date:d,
      punches: [inCard, outCard].filter(Boolean).map(x=>x.ts),
      shiftName: night ? "晚班" : "早班",
      shiftStartTxt: night ? NS : DS,
      shiftEndTxt:   night ? NE : DE,
      night, simpleVariant: true, why: (notes||[]).join("；"),
      inList: s.inOvertimeList
    };
    if (opts) Object.assign(rec, opts);
    return rec;
  }

  STAFF_LIST.forEach(s=>{
    const night = guardRoleOf(s.id) === "night";
    days.forEach(d=>{
      const sunday = dowOf(d) === 0;
      const st = recState(`${s.id}|${d}`);
      /* 夜班凌晨（12 点前）的卡归前一晚，不进当天白天卡池 */
      const arr  = (byStaff[s.id]||[])
        .filter(x=>x.d===d && (!night || x.sec >= 12*3600)).sort((a,b)=>a.sec-b.sec);
      /* 晚班的下班卡只认次日 06:00 之前（延续当晚）；06:00 之后的卡属于次日，不抢当天台账 */
      const next = night ? (byStaff[s.id]||[])
        .filter(x=>x.d===nextDayStr(d) && x.sec < 6*3600).sort((a,b)=>a.sec-b.sec) : [];

      /* ① 手动标休息：整行按休息呈现（包括原本有打卡的日子） */
      if (st.rest === true){
        const rec = mkRec(s, d, night, null, null, ["手动标记休息"]);
        rec.isLeave = true;
        list.push(rec);
        return;
      }

      /* ①.5 周日固定休息：当天打卡只进加班单，行按休息呈现，不套班次窗口、不判异常
         周日加班时段不固定（白班 9:00–19:00、夜班 8:00–18:00 都有可能），一律按实际首末卡计算；
         06:00 之前的卡视为前一晚夜班收尾，不参与周日加班 */
      if (sunday){
        const pool = (byStaff[s.id] || [])
          .filter(x=>x.d === d && x.sec >= 6*3600).sort((a,b)=>a.sec-b.sec);
        const mIn = st.punchFirst, mOut = st.punchLast;
        let cards;
        if (mIn || mOut){
          const mk = (txt, asOut) => {
            let dd = d, sec = hmsToSec(txt);
            if (asOut && sec < 12*3600) dd = nextDayStr(d);
            return { d:dd, sec, ts:`${dd} ${txt}`, manual:true };
          };
          cards = [];
          if (mIn) cards.push(mk(mIn, false));
          else if (pool.length) cards.push(pool[0]);
          if (mOut) cards.push(mk(mOut, true));
          else if (pool.length > 1) cards.push(pool[pool.length-1]);
        } else {
          cards = pool;
        }
        const inCard  = cards[0] || null;
        const outCard = cards.length > 1 ? cards[cards.length-1] : null;
        /* 周日只按休息呈现，不自动算加班（周末加班一律到「加班记录」手动登记）；
           打卡仍留在记录里，方便手动登记时按当天首末卡自动带出时段 */
        const rec = mkRec(s, d, night, inCard, outCard, []);
        rec.isLeave = true;
        rec.otOnly  = true;
        rec.why     = "";
        list.push(rec);
        return;
      }

      /* ② 手填打卡时间：按时段重新判定（休息改成时间、改上下班时间都走这里） */
      const mIn = st.punchFirst, mOut = st.punchLast;
      const manualEdit = !!(mIn || mOut);
      let inCard, outCard;
      if (manualEdit){
        const cardOf = (txt, asOut) => {
          let dd = d, sec = hmsToSec(txt);
          if (asOut && night && sec < 12*3600) dd = nextDayStr(d);   /* 夜班手填 0x:xx 归次日 */
          return { d:dd, sec, ts:`${dd} ${txt}`, manual:true };
        };
        inCard  = mIn  ? cardOf(mIn, false) : (arr[0] || next[0] || null);
        outCard = mOut ? cardOf(mOut, true)  : (next.length ? next[next.length-1] : (arr[arr.length-1] || null));
        if (inCard && outCard && inCard.ts === outCard.ts) outCard = null;
      } else {
        /* 周内无打卡：记异常待排查 */
        if (!arr.length && !next.length){
          const rec = mkRec(s, d, night, null, null, ["周内无打卡记录，待排查"]);
          rec.forceStatus = "abnormal";
          list.push(rec);
          return;
        }
        inCard = arr[0] || next[0] || null;
        /* 下班卡：有次日凌晨卡就取次日最晚一张（当晚 23:xx 的中间刷脸自动作废），否则取当天最晚一张 */
        outCard = next.length ? next[next.length-1] : (arr[arr.length-1] || null);
        /* 只有一张打卡时，同一张卡不能既当上班卡又当下班卡 */
        if (inCard && outCard && inCard.ts === outCard.ts) outCard = null;
      }
      const notes = [];
      let bad = false;
      if (!inCard){ notes.push("缺上班卡"); bad = true; }
      if (!outCard){ notes.push("缺下班卡"); bad = true; }
      /* 夜班 24:00 下班：下班卡应该落在次日 0 点之后；最晚一张仍在当天 24 点前 = 早退 */
      const nightEarlyGo = night && outCard && outCard.d === d;
      if (nightEarlyGo){ notes.push(`夜班未到 0 点离岗（早退 ${secToHms(outCard.sec).slice(0,5)}）`); bad = true; }
      /* v1.191：双人点位同样按班次判迟到 / 早退（秒级也算，和自动台账一致） */
      if (inCard){
        const stdIn = hmsToSec(night ? NS : DS);
        if (inCard.sec > stdIn){
          notes.push(`迟到 ${secToHms(inCard.sec).slice(0,5)}（应 ≤ ${(night?NS:DS).slice(0,5)}）`);
          bad = true;
        }
      }
      if (!night && outCard && outCard.d === d){
        const stdOut = hmsToSec(DE);
        if (outCard.sec < stdOut){
          notes.push(`早退 ${secToHms(outCard.sec).slice(0,5)}（应 ≥ ${DE.slice(0,5)}）`);
          bad = true;
        }
      }

      const opts = {};
      if (night && outCard && outCard.d !== d){
        /* 夜班 0 点后加班：0:00 之后超过半小时才算，几分钟收尾不计 */
        const outSec = outCard.sec;
        if (outSec > 30*60){
          opts.autoOtOverride = { start:"00:00:00", end: secToHms(outSec) };
          notes.push("0点后加班");
        }
      }
      const rec = mkRec(s, d, night, inCard, outCard, notes, opts);
      if (bad) rec.forceStatus = "abnormal";
      list.push(rec);
    });
  });

  list.sort((a,b)=> a.date===b.date
    ? STAFF_LIST.findIndex(x=>x.id===a.staffId) - STAFF_LIST.findIndex(x=>x.id===b.staffId)
    : (a.date<b.date ? -1 : 1));
  records = list.filter(r=>!recState(r.key).deleted);
  appendManualRows(records);
  GUARD_STAT = {};
  GUARD_QUOTA = 2;
}


/* 按来源过滤后的有效打卡 */
let RAW_PUNCHES = [];
/* 统计日期范围（导入后按实际数据日期生成） */
let DATE_RANGE = [];
/* 导入过的打卡文件信息：切换岗位时要用它刷新「当前岗位可用条数」 */
let PUNCH_FILE = { name:"", rows:0 };
/* 本次导入批次：多个区域打卡表逐个拖入合并，按「文件名 + 大小」去重 */
let PUNCH_BATCH = [];   /* 每项：{ name, size, rows:[{name,ts,source,noSrc}] } */
let PUNCH_LIST_OPEN = false;  /* 文件清单展开状态：默认收起，切岗位/刷新后保持 */

/* ================= 运行态 ================= */
let state = {};        // key: staffId|date → { overrideStatus, manualOt:[], autoOtEdited, autoVoided }
let leaves = [];       // 休假记录：{ key, staffId, name, date }
let parsed = false;    // 是否已点击「开始解析考勤」并生成台账
let logs = [];
let filterId = null;
let paneTab = "att";
let records = [];      // 人员日记录（考勤主数据源）

/* ================= 时间工具 ================= */
function parseTs(ts){ return new Date(ts.replace(/\//g,"-")); }
function pad2(n){ return String(n).padStart(2,"0"); }
function hms(d){ return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`; }
function hmsToSec(t){ const [h,m,s]=t.split(":").map(Number); return h*3600+m*60+(s||0); }
function dateOf(ts){ return ts.split(" ")[0]; }
/* 加班时长：按小时向下取整，不足 1 小时舍去 */
function otHours(start, end){
  const sec = hmsToSec(end) - hmsToSec(start);
  return Math.max(0, Math.floor(sec/3600));
}
/* 双人点位加班时长：按半小时向下取整，不足半小时记 0.5 小时（1h20m→1h，1h40m→1.5h，2h10m→2h） */
function otHoursHalf(start, end){
  let sec = hmsToSec(end) - hmsToSec(start);
  if (sec < 0) sec += 86400;
  const min = Math.max(0, Math.floor(sec/60));
  let h = Math.floor(min/30) * 0.5;
  if (min > 0 && h < 0.5) h = 0.5;
  return h;
}
/* 是否休息日（周末 / 法定节假日；调休上班日算工作日） */
function isRestDay(dstr){
  if (isHoliday(dstr)) return true;
  const p = dstr.split("/").map(Number);
  const dow = new Date(p[0], p[1]-1, p[2]).getDay();
  if (dow === 0 || dow === 6) return !isMakeupWorkday(dstr);
  return false;
}
/* 加班午休窗口：12:30–13:30（固定 1 小时，只对周末/法定节假日加班生效） */
const OT_REST_FROM = "12:30:00", OT_REST_TO = "13:30:00";
/* 手动登记加班：按 0.5 小时向下取整；
   休息日（周末/法定节假日）与 12:30–13:30 有重叠就整段扣 1 小时（重叠多少都扣满），完全避开则不扣；
   安管体系中午不设休息，休息日加班不扣；工作日加班一律不扣午休 */
function manualOtHours(start, end, date){
  let sec = hmsToSec(end) - hmsToSec(start);
  if (sec < 0) sec += 86400;
  /* 安管体系（主力区 / 双人点位 / 安保负责人）中午不设休息，休息日加班不扣午休 */
  const noLunch = ["guard","simple","lead"].indexOf(postFamily(CONFIG.post)) > -1;
  if (date && isRestDay(date) && !noLunch){
    const a = hmsToSec(start), b = a + sec;
    const rs = hmsToSec(OT_REST_FROM), re = hmsToSec(OT_REST_TO);
    if (Math.min(b, re) > Math.max(a, rs)) sec -= 3600;   /* 有重叠：扣满 1 小时 */
  }
  return Math.max(0, Math.floor(sec / 1800) * 0.5);
}
function nowTime(){
  const d=new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function todayStr(){ const d=new Date(); return `${d.getFullYear()}/${pad2(d.getMonth()+1)}/${pad2(d.getDate())}`; }

/* 导入表所在月份前缀，例如 2026/11/ */
function dataMonthPrefix(){
  if (!DATE_RANGE.length) return "";
  const d = DATE_RANGE[0];
  return d.slice(0, d.lastIndexOf("/") + 1);   /* 2026/11/ */
}
/* 宽松日期解析：2026/11/5、2026-11-05、11/5、11.5、只写 5（补当前月份） */

/* ================= 打卡数据：规范化 / 名单过滤 / 来源过滤 ================= */
/* 只提取本模块人员：原始表混有安管、保洁、行政，名单外的姓名一律忽略 */
function staffByName(name){
  return STAFF_LIST.find(x=>x.name===name) || null;
}
/* 明细/导出岗位：优先取人员绑定的子岗位，未绑定回退当前大岗位 */
function staffPostOfStaff(st){
  const sp = st && String(st.post || "").trim();
  if (sp) return sp;
  /* 行政按人员子岗位走：未填则回退页签显示名，不再依赖岗位名称 */
  if (postFamily(CONFIG.post) === "admin") return postTabLabelOf(CONFIG.post);
  return CONFIG.exPost;
}
function staffPostOf(rec){
  return staffPostOfStaff(STAFF_LIST.find(x=>x.id===rec.staffId));
}

/* 门禁岗位白名单：逗号 / 顿号 / 空格分隔 → 去空后的数组 */
function gatePostList(){
  const raw = CONFIG.gatePosts;
  const arr = Array.isArray(raw) ? raw : String(raw == null ? "" : raw).split(/[,，、;；\s]+/);
  return arr.map(x=>String(x == null ? "" : x).trim()).filter(Boolean);
}
/* 当前岗位是否在白名单里：按岗位名称 / 页签显示名 / 岗位键 三种写法都认 */
function gatePostAllowed(key){
  const k = key || CONFIG.post;
  const p = CONFIG.posts[k] || POST_DEFS[k] || {};
  const names = [p.post, p.label, k]
    .map(x=>String(x == null ? "" : x).trim()).filter(Boolean);
  return names.some(n => gatePostList().indexOf(n) > -1);
}
/* 门禁打卡是否算数：开关关 → 一律不算；开关开 → 只有白名单岗位才算 */
function gatePunchPass(rec){
  if (CONFIG.gateAllow === false) return false;
  return gatePostAllowed();
}
/* v1.228：原始打卡行。此前只在首次解析时隐式创建，未导入文件就切岗位会 ReferenceError */
var RAW_ALL = [];
/* 来源过滤的本次统计，供日志用 */
const RAW_STATS = { gateDrop: 0, otherDrop: 0 };

/* 按配置的来源规则过滤，生成有效打卡并推导日期范围 */
function applyPunchFilter(){
  RAW_STATS.gateDrop = 0; RAW_STATS.otherDrop = 0;
  const rows = RAW_ALL.filter(r=>{
    if (r.source === "gate"){
      if (gatePunchPass(r)) return true;
      RAW_STATS.gateDrop++; return false;
    }
    if (r.source === "other"){
      /* 原始表没有「数据来源」列时，全量当作人脸；有列但值不认识则忽略 */
      if (r.noSrc === true) return true;
      RAW_STATS.otherDrop++; return false;
    }
    return true;
  });
  const out = [];
  rows.forEach(r=>{
    const st = staffByName(r.name);
    if (!st) return;            /* 非本模块人员（安管/行政等）直接忽略 */
    out.push({ staffId: st.id, ts: r.ts });
  });
  RAW_PUNCHES = out;
  if (isGuardPost()){
    /* 安管晚班会打出次日早上的卡，日期范围只保留当天中午之后的打卡日，
       避免 11/01 早卡把整月范围拉长到 11 月 */
    DATE_RANGE = [...new Set(out.filter(p2=>parseTs(p2.ts).getHours() >= 12).map(p2=>dateOf(p2.ts)))].sort();
    if (!DATE_RANGE.length) DATE_RANGE = [...new Set(out.map(p2=>dateOf(p2.ts)))].sort();
  } else {
    DATE_RANGE = [...new Set(out.map(p2=>dateOf(p2.ts)))].sort();
  }
  return { rows };
}

/* 从首末打卡日铺满整段日历（不含周末跳过，全部日都列） */
/* 按自然月铺满：从起始月 1 号到结束月最后一天，休假行才不会有缺口 */
function calDays(){
  if (!DATE_RANGE.length) return [];
  const p1 = DATE_RANGE[0].split("/").map(Number);
  const p2 = DATE_RANGE[DATE_RANGE.length-1].split("/").map(Number);
  const out = [];
  let d = new Date(p1[0], p1[1]-1, 1);
  const end = new Date(p2[0], p2[1], 0);   /* 结束月最后一天 */
  while (d <= end){
    out.push(`${d.getFullYear()}/${pad2(d.getMonth()+1)}/${pad2(d.getDate())}`);
    d.setDate(d.getDate()+1);
  }
  return out;
}

/* 时间单元格规范化 → yyyy/MM/dd HH:mm:ss */
function normTs(v){
  const fmt = d => `${d.getFullYear()}/${pad2(d.getMonth()+1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  const isDate = Object.prototype.toString.call(v) === "[object Date]";
  if (isDate && !isNaN(v.getTime())) return fmt(v);
  if (typeof v === "number"){ // Excel 序列号
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    const utcFix = new Date(d.getTime() + d.getTimezoneOffset()*60000);
    return fmt(utcFix);
  }
  const str = String(v==null?"":v).trim();
  if (!str) return "";
  const m = str.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[\sT]+|$)(\d{1,2})?:?(\d{1,2})?(?::?(\d{1,2}))?/);
  if (!m || m[4]===undefined || m[5]===undefined) return "";
  return `${m[1]}/${pad2(+m[2])}/${pad2(+m[3])} ${pad2(+m[4])}:${pad2(+m[5])}:${pad2(+(m[6]||0))}`;
}

/* 匹配值支持多值：逗号 / 顿号 / 分号 / 空格分隔，如「门禁,手动签到」 */
function keyTokens(v, dflt){
  const s = String(v == null || v === "" ? dflt : v);
  return s.split(/[,，、;；\s]+/).map(x=>x.trim()).filter(Boolean);
}
function sourceKey(text){
  const t = String(text||"").trim();
  if (!t) return "other";
  const gk = keyTokens(CONFIG.gateKey, "门禁");
  const fk = keyTokens(CONFIG.faceKey, "人脸");
  if (gk.some(k=>t.indexOf(k) > -1)) return "gate";
  if (fk.some(k=>t.indexOf(k) > -1)) return "face";
  return "other";
}

/* ================= 工时明细口径（页面与导出共用） ================= */
function recHoursNote(rec){
  const inf = infer(rec);
  const status = finalStatus(rec);
  const st = recState(rec.key);
  /* 休息行（当天没有任何打卡与手工覆盖）工时记 0，不按排班工时补 */
  const blank = !rec.punches.length && st.punchFirst == null && st.punchLast == null;
  /* 保洁工时固定 8 小时（07:30–17:30 扣午休）；异常行工时栏写 "-"；加班另行计算 */
  let hours;
  const holidayPunched = !blank && isHoliday(rec.date);   /* 节假日上班：工时记 0，进加班单 */
  if (status === "abnormal") hours = null;
  else if (blank) hours = 0;
  else if (holidayPunched || rec.otOnly) hours = null;
  else hours = shiftHours();
  if (st.manualRow && !rec.isLeave) hours = manualSpanHours(rec, inf);
  if (st.hoursOverride != null) hours = st.hoursOverride;
  if (rec.isLeave) hours = null;                     /* 休息行（含手动标休息）工时记 "-" */
  /* 备注只保留人工填写的内容：异常/休息/加班等自动原因不再写进备注 */
  return { hours, note: st.note || "", status, blank: blank && st.hoursOverride == null };
}

/* 手动补录行的工时：按实打卡跨度计算；行政/保洁扣午休 1 小时，安管体系不扣 */
function manualSpanHours(rec, inf){
  /* v1.189：手工补录的工时统一按「班次标准工时」计，不按期实打卡跨度算。
     例：08:00–16:00 一律 8 小时，晚班 16:00–00:00 也是 8 小时；打卡时间只做展示。
     确实要按实际时长记的，在工时列单独覆盖。 */
  const st = recState(rec.key);
  const fs = st && st.forceShift;
  if (fs && fs.start && fs.end){
    let a = hmsToSec(hh6(fs.start)), b = hmsToSec(hh6(fs.end));
    if (b <= a) b += 86400;
    const noLunch = ["guard","simple","lead"].indexOf(postFamily(CONFIG.post)) > -1;
    const rest = noLunch ? 0 : Math.max(0, Number(CONFIG.restHours) || 0) * 3600;
    return Math.max(0, Math.floor((b - a - rest) / 3600));
  }
  return shiftHours();
}

/* ================= 导出「岗位工时明细」（领导成品格式） ================= */
const WEEK_CN = ["星期日","星期一","星期二","星期三","星期四","星期五","星期六"];

function normHHMM(v){
  const m = String(v||"").trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return "";
  const h = +m[1], mi = +m[2];
  if (h > 23 || mi > 59) return "";
  return `${pad2(h)}:${pad2(mi)}:${pad2(m[3]===undefined?0:+m[3])}`;
}

/* 宽松时间解析：7:23:26 / 7.23.26 / 7-23.26 / 0723 等统一成 HH:MM:SS */
function parseTimeLoose(v){
  let t = String(v||"").trim().replace(/[：:．.。、,，;；\-\/\s]+/g, ":");
  t = t.replace(/:+/g, ":").replace(/^:|:$/g, "");
  const m = t.match(/^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (m){
    const h = +m[1], mi = +m[2], se = +(m[3] || 0);
    if (h <= 23 && mi <= 59 && se <= 59) return `${pad2(h)}:${pad2(mi)}:${pad2(se)}`;
    return "";
  }
  if (/^\d{3,4}$/.test(t)){
    const d = t.padStart(4, "0");
    const h = +d.slice(0,2), mi = +d.slice(2,4);
    if (h <= 23 && mi <= 59) return `${pad2(h)}:${pad2(mi)}:00`;
  }
  if (/^\d{5,6}$/.test(t)){
    const d = t.padStart(6, "0");
    const h = +d.slice(0,2), mi = +d.slice(2,4), se = +d.slice(4,6);
    if (h <= 23 && mi <= 59 && se <= 59) return `${pad2(h)}:${pad2(mi)}:${pad2(se)}`;
  }
  return "";
}

/* 宽松日期解析：2026/11/25、2026-11-25、2026.11.25、25 都能识别 */
function parseDateLoose(v){
  let t = String(v||"").trim().replace(/[．.。、]/g, "/").replace(/[-]/g, "/").replace(/\s+/g, "");
  const last = DATE_RANGE[DATE_RANGE.length-1] || todayStr();
  const [dy, dm] = last.split("/").map(Number);
  const seg = t.split("/").filter(x=>x!=="");
  let y, m, d;
  if (seg.length === 3){ y = +seg[0]; m = +seg[1]; d = +seg[2]; }
  else if (seg.length === 2){ y = dy; m = +seg[0]; d = +seg[1]; }
  else if (seg.length === 1 && /^\d{1,2}$/.test(seg[0])){ y = dy; m = dm; d = +seg[0]; }
  else return "";
  if (!(y > 2000) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return "";
  return `${y}/${pad2(m)}/${pad2(d)}`;
}

/* 排班工时 = 下班 - 上班 - 午休扣除（小时，向下取整，跨天兼容） */
function shiftHours(){
  const hh = v => (String(v).split(":").length >= 2 ? String(v) : v + ":00");
  const a = hmsToSec(hh(CONFIG.exStart));
  let b = hmsToSec(hh(CONFIG.exEnd));
  if (b <= a) b += 86400;
  /* 先按分钟算在岗时长，再扣午休，最后整点向下取整（09:00–18:30 扣 1.5 → 8 小时） */
  const rest = Math.max(0, Number(CONFIG.restHours) || 0) * 3600;
  return Math.max(0, Math.floor((b - a - rest) / 3600));
}

function weekdayCN(dstr){
  const p = dstr.split("/").map(Number);
  return WEEK_CN[new Date(p[0], p[1]-1, p[2]).getDay()];
}
function monthCN(dates){
  if (!dates.length) return "";
  const ms = [...new Set(dates.map(d=>d.split("/").slice(0,2).join("/")))];
  if (ms.length === 1){
    const [y, m] = ms[0].split("/");
    return `${+m}月份`;
  }
  const m1 = +ms[0].split("/")[1], m2 = +ms[ms.length-1].split("/")[1];
  return `${m1}月-${m2}月`;
}
function postLabel(){
  return CONFIG.exPost.replace(/岗$/, "员");
}


/* 有效打卡（首末卡）：行内改过打卡时间就以改为准，和页面显示同一口径 */
function effPunch(rec){
  const st = recState(rec.key);
  const rawFL = rawFirstLast(rec);
  let first = rawFL.first ? hms(rawFL.first) : "";
  let last  = rawFL.last  ? hms(rawFL.last)  : "";
  if (st.punchFirst !== undefined) first = st.punchFirst ? hms(tsAt(rec.date, st.punchFirst)) : "";
  if (st.punchLast  !== undefined) last  = st.punchLast  ? hms(tsAt(rec.date, st.punchLast))  : "";
  return { first, last };
}

/* 组装导出行：[序号, 日期, 星期, 岗位, 姓名, 班次, 上班时间, 下班时间, 上班打卡, 下班打卡, 工时, 备注] */
/* 休假（休息）行一并写入：上班/下班时间显示「-」，打卡列显示「休息」 */
function buildLedgerRows(){
  const rows = [];
  const hasRec = new Set(records.map(r=>`${r.staffId}|${r.date}`));
  records.forEach(r=>{
    const { hours, note } = recHoursNote(r);
    const hoursTxt = (hours === null) ? "-" : hours;
    if (r.isLeave){
      /* 手动标成的休息：有打卡也只按休息呈现 */
      rows.push({ staffId:r.staffId, date:r.date, week:weekdayCN(r.date), post:staffPostOf(r), name:r.name, isPatrol:false,
                  shift:(r.shiftName || CONFIG.exShift), start:"-", end:"-", inPunch:"休息", outPunch:"休息",
                  hours:"-", note, isLeave:true });
      return;
    }
    const { first, last } = effPunch(r);
    rows.push({ staffId:r.staffId, date:r.date, week:weekdayCN(r.date),
                post:(r.isPatrol ? "安管巡逻岗" : staffPostOf(r)), name:r.name, isPatrol:!!r.isPatrol,
                shift:(r.shiftName || CONFIG.exShift),
                start:(r.shiftStartTxt || CONFIG.exStart), end:(r.shiftEndTxt || CONFIG.exEnd),
                inPunch:first, outPunch:last, hours:hoursTxt, note, isLeave:false });
  });
  /* 整月铺满：当天没有任何打卡即为休息（休假或整天无卡同样处理）
     安管不铺休息行：明细只保留真实在岗记录 */
  if (!isGuardPost()){
    const days = calDays();
    STAFF_LIST.forEach(st=>{
      days.forEach(d=>{
        const k = `${st.id}|${d}`;
        if (hasRec.has(k)) return;
        rows.push({ staffId:st.id, date:d, week:weekdayCN(d), post:staffPostOfStaff(st), name:st.name,
                    shift:CONFIG.exShift, start:"-", end:"-", inPunch:"休息", outPunch:"休息",
                    hours:"-", note:"", isLeave:true });
      });
    });
  }
  /* 同一天：巡逻岗第一行 → 早班 → 晚班 → 人员顺序 */
  const shiftRank = r => (String(r.shift||"").indexOf("晚") >= 0 || String(r.shift||"").indexOf("夜") >= 0) ? 1 : 0;
  rows.sort((a,b)=>{
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    const pa = a.isPatrol ? 0 : 1, pb = b.isPatrol ? 0 : 1;
    if (pa !== pb) return pa - pb;
    const ia = STAFF_LIST.findIndex(x=>x.id===a.staffId), ib = STAFF_LIST.findIndex(x=>x.id===b.staffId);
    if (ia !== ib) return ia - ib;
    return shiftRank(a) - shiftRank(b);
  });
  rows.forEach((r,i)=> r.seq = i + 1);
  const out = rows.map(r=>({ seq:r.seq, staffId:r.staffId, date:r.date, week:r.week, post:r.post, name:r.name, isPatrol:r.isPatrol,
                             shift:r.shift, start:r.start, end:r.end,
                             inPunch:r.inPunch, outPunch:r.outPunch, hours:r.hours, note:r.note }));
  return out;
}

/* 一张表一个人：按在编人员拆 sheet，序号从头开始 */
/* 工作表名清洗：去掉 Excel 非法字符并按 31 字符截断，空则回退 */
function sheetSafeName(s, fallback){
  const v = String(s || "").replace(/[\\\/\?\*\[\]:]/g, "").trim().slice(0, 31);
  return v || fallback;
}
/* 分人工作表名：直接用姓名 */
function sheetNameOf(name){
  return sheetSafeName(name, "人员");
}
/* 分岗位工作表名：统一取「页签显示名」，未填则回退岗位名称 */
function sheetNameOfPost(key){
  return sheetSafeName(postTabLabelOf(key), postLabelOf(key) || "岗位");
}
/* 导出大标题用名：区域（页签显示名）+ 岗位名称；两者相同或岗位名已含区域时只写一次 */
function exportTitleName(key){
  const lab = (postTabLabelOf(key) || "").trim();
  const pos = (postLabelOf(key) || "").trim();
  if (!lab) return pos || "岗位";
  if (!pos || pos === lab) return lab;
  if (pos.indexOf(lab) === 0) return pos;     /* 岗位名已含区域，如 安管 / 安管岗 */
  if (lab.indexOf(pos) >= 0) return lab;      /* 区域名已含岗位，如 总部行政 / 行政 */
  return lab + pos;
}
function ledgerPacksByStaff(){
  const rows = buildLedgerRows();
  const packs = [];
  STAFF_LIST.forEach(st=>{
    const rs = rows.filter(r=>r.staffId === st.id).sort((a,b)=> a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
    if (!rs.length) return;
    const seqRows = rs.map((r,i)=> Object.assign({}, r, { seq: i + 1 }));
    /* 分人成表的岗位（行政/保洁等）：标题用该人子岗位名，未填则回退岗位口径 */
    const nameTxt = (String(st.post || "").trim())
      || (postFamily(CONFIG.post) === "admin" ? (postTabLabelOf(CONFIG.post) || "岗位") : exportTitleName(CONFIG.post));
    const pack = packAoa(seqRows, "工时明细", `${monthCN([...new Set(seqRows.map(r=>r.date))])}${nameTxt}工时明细`);
    /* v1.182：行政按人分表时 sheet 用「岗位-姓名」，岗位为空才退回姓名
       例：项目经理-张晨 / 客服-前台接待-谢佳英；保洁、安管仍按各自口径 */
    const adminPost = postFamily(CONFIG.post) === "admin" ? String(st.post || "").trim() : "";
    pack.sheetName = isLeadKey(CONFIG.post)
      ? sheetNameOfPost(CONFIG.post)
      : (adminPost ? sheetSafeName(adminPost + "-" + st.name, st.name).slice(0, 31) : sheetNameOf(st.name));
    pack.staffName = st.name;
    packs.push(pack);
  });
  return packs;
}

function guardPack(){
  const p = ledgerAoa();
  p.sheetName = sheetNameOfPost(CONFIG.post);
  return p;
}
function ledgerAoa(){
  const rows = buildLedgerRows();
  return packAoa(rows, "工时明细", `${monthCN([...new Set(rows.map(r=>r.date))])}${exportTitleName(CONFIG.post)}工时明细`);
}

/* 加班明细：同样的列结构，时间口径换成 17:30–19:30 加班窗口 */
function otLedgerRows(){
  const list = collectOvertime();
  return list.map((ot, i)=>({
    seq: i + 1,
    date: ot.date, week: weekdayCN(ot.date), post: CONFIG.exPost, name: ot.name,
    shift: ot.shift || CONFIG.exShift, start: otStartTxt(), end: otGateTxt(),
    inPunch: ot.start, outPunch: ot.end,
    hours: ot.hours, note: ""
  }));
}

function otLedgerAoa(){
  const rows = otLedgerRows();
  if (!rows.length) return null;
  const title = `${monthCN([...new Set(rows.map(r=>r.date))])}${exportTitleName(CONFIG.post)}加班明细`;
  return packAoaOt(rows, title);
}

/* v1.133：加班单改为按人聚合 —— 日期逐行写全，末列该人工时小计（同一人合并） */
function cnYMD(dstr){
  const p = String(dstr || "").split("/");
  return p.length === 3 ? `${p[0]}年${+p[1]}月${+p[2]}日` : String(dstr || "");
}
function packAoaOt(rows, title){
  const head = ["序号","日期","星期","岗位","姓名","班次","上班打卡","下班打卡","工时/小时","加班工时小计","备注"];
  const aoa = [[title], head];
  const merges = [{ s:{r:0,c:0}, e:{r:0,c:10} }];

  /* 排序：名单顺序优先，名单外的按首次出现顺序排在后面；同一人内部按日期升序 */
  const order = STAFF_LIST.map(s=> (typeof s === "string" ? s : s.name)).filter(Boolean);
  const firstAt = {};
  rows.forEach((r, k)=>{ if (firstAt[r.name] === undefined) firstAt[r.name] = k; });
  const sorted = rows.slice().sort((a, b)=>{
    let ia = order.indexOf(a.name), ib = order.indexOf(b.name);
    if (ia < 0) ia = 10000 + firstAt[a.name];
    if (ib < 0) ib = 10000 + firstAt[b.name];
    if (ia !== ib) return ia - ib;
    return String(a.date).localeCompare(String(b.date));
  });

  const sumOf = {};
  sorted.forEach(r=>{ sumOf[r.name] = (sumOf[r.name] || 0) + (typeof r.hours === "number" ? r.hours : 0); });

  let i = 0, seq = 0;
  while (i < sorted.length){
    const name = sorted[i].name;
    let k = i;
    const idxs = [];
    while (k < sorted.length && sorted[k].name === name) k++;
    for (let m = i; m < k; m++){
      const r = sorted[m];
      seq++;
      const idx = aoa.push([
        seq, cnYMD(r.date), r.week, r.post, r.name, r.shift,
        r.inPunch, r.outPunch, r.hours,
        (m === i ? sumOf[name] : ""), ""
      ]) - 1;
      idxs.push(idx);
    }
    if (idxs.length > 1) merges.push({ s:{r:idxs[0], c:9}, e:{r:idxs[idxs.length-1], c:9} });
    i = k;
  }

  const total = rows.reduce((a,r)=>a + (typeof r.hours === "number" ? r.hours : 0), 0);
  const sumIdx = aoa.push(["岗位合计工时：","","","","","","","", total, "",""]) - 1;
  merges.push({ s:{r:sumIdx,c:0}, e:{r:sumIdx,c:7} });
  merges.push({ s:{r:sumIdx,c:8}, e:{r:sumIdx,c:10} });
  return { aoa, merges, total, title, count: rows.length, kind:"加班明细", sheetName:"加班明细", colCount:11 };
}

/* 把行数组打包成 aoa + merges */
function packAoa(rows, kind, title){
  const head = ["序号","日期","星期","岗位","姓名","班次","上班时间","下班时间","上班打卡","下班打卡","工时/小时","备注"];
  const aoa = [[title], head];
  const merges = [{ s:{r:0,c:0}, e:{r:0,c:11} }];
  const groups = {};
  rows.forEach(r=>{
    const idx = aoa.push([r.seq, r.date, r.week, r.post, r.name, r.shift, r.start, r.end,
                           r.inPunch, r.outPunch, r.hours, r.note]) - 1;
    (groups[r.date] = groups[r.date] || []).push(idx);
  });
  Object.keys(groups).forEach(d=>{
    const g = groups[d];
    if (g.length > 1){
      [1,2].forEach(c=>merges.push({ s:{r:g[0],c}, e:{r:g[g.length-1],c} }));
      /* 岗位列：按当天连续相同的岗位合并（巡逻岗独占一格，固定岗整块合并） */
      let runStart = 0;
      for (let i = 1; i <= g.length; i++){
        const same = i < g.length && String(aoa[g[i]][3] || "") === String(aoa[g[runStart]][3] || "");
        if (!same){
          if (i - runStart > 1) merges.push({ s:{r:g[runStart],c:3}, e:{r:g[i-1],c:3} });
          runStart = i;
        }
      }
    }
  });
  const total = rows.reduce((a,r)=>a + (typeof r.hours === "number" ? r.hours : 0), 0);
  const sumIdx = aoa.push(["岗位合计工时：","","","","","","","","","", total, ""]) - 1;
  merges.push({ s:{r:sumIdx,c:0}, e:{r:sumIdx,c:9} });
  /* v1.135：合计数字并入「工时/小时」列，备注列留白 */
  return { aoa, merges, total, title, count: rows.length, kind };
}


/* 复用前面模块已挂到 window 的加载器（同一份实现 + 同一份缓存） */
const ensureExcelJS = window.ensureExcelJS;

/* 基准列宽：岗位列原来固定 9，「客服-前台接待」这类长岗位会被裁掉 */
function baseColW(pack){
  const nCol = pack.colCount || 12;
  const w = (pack.kind === "加班明细")
    ? [6,15,9,15,10,8,11,11,11,13,18]
    : [6,13,9,9,10,8,11,11,12,12,9,30].slice(0, nCol);
  if (pack.kind !== "加班明细") w[nCol-1] = 30;
  return w;
}
/* v1.208-2：列宽按实际内容自适应。只在内容确实超宽时撑开，并设上限，
   避免个别超长文本把整张表拉变形。备注列（末列）走固定宽度 + 自动换行。 */
const txtW = s => String(s == null ? "" : s)
  .split("").reduce((a, ch) => a + (/[\u2E80-\uFFFF]/.test(ch) ? 2 : 1), 0);
function fitColW(pack, colW){
  const nCol = colW.length;
  for (let c = 0; c < nCol - 1; c++){
    let mx = txtW(pack.aoa[1] ? pack.aoa[1][c] : "");
    for (let r = 2; r < pack.aoa.length - 1; r++){
      const v = pack.aoa[r][c];
      if (typeof v === "number") continue;      /* 工时等数字列不参与撑宽 */
      const w = txtW(v);
      if (w > mx) mx = w;
    }
    colW[c] = Math.min(Math.max(colW[c], mx + 2), Math.max(colW[c], 22));
  }
  return colW;
}

/* 统一样式：标题 + 表头 + 数据 + 合并 + 合计 */
function fillLedgerSheet(ws, pack, withFooter, forceColW){
  const nCol = pack.colCount || 12;
  /* forceColW：同一工作簿内多张表共用一套列宽，保证各岗位表头对齐 */
  const colW = (forceColW || fitColW(pack, baseColW(pack))).slice();
  ws.columns = colW.map(w=>({ width:w }));
  ws.views = [{ state:"frozen", ySplit:2 }];
  const border = { top:{style:"thin"}, left:{style:"thin"}, bottom:{style:"thin"}, right:{style:"thin"} };

  ws.mergeCells(1, 1, 1, nCol);
  const t = ws.getCell(1, 1);
  t.value = pack.title;
  t.font = { bold:true, size:14 };
  t.alignment = { horizontal:"center", vertical:"middle" };
  t.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFDCE6F1" } };
  ws.getRow(1).height = 30;

  const headRow = ws.getRow(2);
  pack.aoa[1].forEach((v, i)=>{
    const c = headRow.getCell(i+1);
    c.value = v;
    c.font = { bold:true, size:11 };
    c.alignment = { horizontal:"center", vertical:"middle" };
    /* v1.180：表头底色与大标题一致（浅蓝 DCE6F1），不再用灰底 */
    c.fill = { type:"pattern", pattern:"solid", fgColor:{ argb:"FFDCE6F1" } };
    c.border = border;
  });
  headRow.height = 24;

  pack.aoa.slice(2, pack.aoa.length-1).forEach((arr, i)=>{
    const row = ws.getRow(3 + i);
    arr.forEach((v, j)=>{
      const c = row.getCell(j+1);
      c.value = (v === "" ? null : v);
      const isNote = j === nCol-1;
      c.alignment = { horizontal: isNote ? "left" : "center", vertical:"middle", wrapText: isNote };
      c.border = border;
      c.font = { size:11 };
      /* 工时列整数就显示整数、有半天显示小数：用 General，不能写 "0.#"（Excel 会渲染成 "2."） */
      if (typeof v === "number" && String(pack.aoa[1][j] || "").indexOf("工时") >= 0) c.numFmt = "General";
    });
    row.height = 20;                     /* 明细行高统一，不按备注长短变化 */
  });

  pack.merges.forEach(m=>{
    const r1 = m.s.r + 1, c1 = m.s.c + 1, r2 = m.e.r + 1, c2 = m.e.c + 1;
    if (r1 === 1) return;
    try { ws.mergeCells(r1, c1, r2, c2); } catch(e){}
  });

  const lastRowIdx = pack.aoa.length;
  const sumRow = ws.getRow(lastRowIdx);
  for (let c=1; c<=nCol; c++){
    const cell = sumRow.getCell(c);
    cell.border = border;
    cell.font = { bold:true, size:11 };
    cell.alignment = { horizontal: c === 1 ? "left" : "center", vertical:"middle" };
  }
  const sumLab = sumRow.getCell(1);
  sumLab.value = "岗位合计工时：";
  /* v1.179：合计标签与数字统一红色（行政 / 保洁 / 安管系一致） */
  sumLab.font = { bold:true, size:12, color:{ argb:"FFFF0000" } };
  const valCell = sumRow.getCell(pack.kind === "加班明细" ? 9 : 11);
  valCell.value = pack.total;
  valCell.font = { bold:true, size:12, color:{ argb:"FFFF0000" } };
  sumRow.height = 24;

  /* 页尾确认区：只有加班表带
     普通岗位（环普安管、安管领班）两段：卓越物业 / OPPO接口人
     安管岗（离岸）三段：黄区接口人 / 卓越物业 / OPPO接口人（v1.179） */
  const blocks = pack.signMode === "three" ? 3 : 2;
  const footRows = !withFooter ? [] : (blocks === 3 ? [
    { cells:["黄区接口人确认：","卓越物业确认：","OPPO接口人确认："], h:30 },
    { cells:["确认日期：","确认日期：","确认日期："], h:30 }
  ] : [
    { cells:["卓越物业确认：","OPPO接口人确认："], h:30 },
    { cells:["确认日期：","确认日期："], h:30 }
  ]);
  footRows.forEach((fr, i)=>{
    const r = ws.getRow(lastRowIdx + 1 + i);
    r.height = fr.h;
    for (let c=1; c<=nCol; c++){
      const cell = r.getCell(c);
      cell.border = border;
      cell.font = { size:11, bold:true };
      cell.alignment = { horizontal:"left", vertical:"middle", indent:1 };
    }
    /* 按列三等分 / 两等分合并，每块左对齐写文案 */
    const per = Math.ceil(nCol / blocks);
    fr.cells.forEach((txt, bi)=>{
      const c1 = bi * per + 1;
      const c2 = bi === fr.cells.length - 1 ? nCol : Math.min(nCol, (bi + 1) * per);
      if (c2 > c1){ try { ws.mergeCells(r.number, c1, r.number, c2); } catch(e){} }
      r.getCell(c1).value = txt || null;
    });
  });

  /* v1.136：保持正常字号、宽按一页，行数多时自然分页；表头每页重复，翻到下一页也能看懂 */
  ws.pageSetup = { paperSize:9, orientation:"landscape", fitToPage:true, fitToWidth:1, fitToHeight:0,
                   margins:{ left:0.4, right:0.4, top:0.5, bottom:0.5, header:0.3, footer:0.3 } };
  try { ws.pageSetup.printTitlesRow = "1:2"; } catch(e){}
}


function downloadBlob(buf, name){
  const blob = new Blob([buf], { type:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(()=>URL.revokeObjectURL(url), 1500);
}

/* ================= 新建岗位（复制模板出独立副本） ================= */
const FAMILY_NAME = { clean:"保洁", admin:"行政", lead:"安保负责人", guard:"安管主力区", simple:"双人点位" };
function familyNameOf(k){ return FAMILY_NAME[postFamily(k)] || postFamily(k); }
/* 建议名称：同族同词干取最大序号 +1，如 安管1/2/3 → 安管4、行政 → 行政2 */
function npSuggestName(base){
  const stem = String(postTabLabelOf(base) || "").replace(/\s*\d+$/, "");
  let maxN = 1;
  postKeysOfFamily(postFamily(base)).forEach(k=>{
    const lab = String(postTabLabelOf(k) || "");
    if (lab.replace(/\s*\d+$/, "") !== stem) return;
    const m = /\s*(\d+)$/.exec(lab);
    if (m) maxN = Math.max(maxN, parseInt(m[1], 10));
  });
  return stem + (maxN + 1);
}
/* 新岗位内部键：按族前缀顺延，不与已有岗位撞键 */
function genPostKey(base){
  const fam = postFamily(base);
  const prefix = (fam === "simple") ? "g" : fam;
  const re = new RegExp("^" + prefix + "(\\d+)$");
  let max = 0;
  postKeys().forEach(k=>{ const m = re.exec(k); if (m) max = Math.max(max, parseInt(m[1], 10)); });
  return prefix + (max + 1);
}
function openNewPostModal(){
  const sel = document.getElementById("npBase");
  /* v1.228：改用 new Option(文本, 值) 构造，浏览器按纯文本写入，姓名/岗位名里带 < >
     也不会被当标签解析（云端共享配置里塞一段 HTML 就能影响所有人的口子，在这里堵掉） */
  sel.innerHTML = "";
  postKeys().forEach(function(k){
    sel.appendChild(new Option(postTabLabelOf(k) + "（" + familyNameOf(k) + "）", k));
  });
  sel.value = CONFIG.post;
  document.getElementById("npName").value = npSuggestName(sel.value);
  document.getElementById("npHint").textContent = npHintOf(sel.value);
  openMask("newPostMask");
}
function npHintOf(base){
  return `只复制「${postTabLabelOf(base)}」的规则与班次口径，人员名单不复制、留空自己填；导出归入「${exportGroupOf(base)}」。`;
}
function npBaseChanged(){
  const base = document.getElementById("npBase").value;
  document.getElementById("npName").value = npSuggestName(base);
  document.getElementById("npHint").textContent = npHintOf(base);
}
function createPostFromBase(){
  if (!mtAuthGuard()) return;
  const base = document.getElementById("npBase").value;
  if (!base){ toast("先选择要复制的岗位"); return; }
  const label = (document.getElementById("npName").value || "").trim() || npSuggestName(base);
  if (postKeys().some(k=>postTabLabelOf(k) === label)){ toast(`「${label}」已存在，换个名字`); return; }
  if (postKeys().length >= 40){ toast("岗位数量已达上限，先删掉不用的岗位"); return; }
  const src = CONFIG.posts[base] || POST_DEFS[base];
  if (!src){ toast("源岗位规则不存在"); return; }
  /* clone 后彻底解绑：改源模板不影响副本，改副本也不影响源 */
  const clone = JSON.parse(JSON.stringify(src));
  clone.label = label;
  clone.post  = label;
  clone.family = postFamily(base);
  const key = genPostKey(base);
  CONFIG.posts[key] = clone;
  if (!Array.isArray(CONFIG.postsOrder) || !CONFIG.postsOrder.length) CONFIG.postsOrder = BASE_POSTS.slice();
  if (CONFIG.postsOrder.indexOf(key) < 0){
    /* 插在同族最后一个岗位后面，页签不会跑到最末尾 */
    const famKey = postFamily(base);
    const sibs = CONFIG.postsOrder.filter(k=>postFamily(k) === famKey);
    const anchorKey = sibs.length ? sibs[sibs.length - 1] : null;
    const at = anchorKey ? CONFIG.postsOrder.indexOf(anchorKey) + 1 : CONFIG.postsOrder.length;
    CONFIG.postsOrder.splice(at, 0, key);
  }
  if (!CONFIG.postStaff || typeof CONFIG.postStaff !== "object") CONFIG.postStaff = {};
  CONFIG.postStaff[key] = [];
  POST_STAFF[key] = [];
  saveCfgStore();

  closeMask("newPostMask");
  acStaffDraft = buildStaffDraft();
  AC_SNAP[key] = acValues(key);
  acRender();
  acSetOpen(key);
  renderPostBar();
  pushLog(`新建岗位：${label}（复制自 ${postTabLabelOf(base)}）`);
  toast(`已创建「${label}」，请填写人员名单`);
}

/* ================= 选择导出（按岗位勾选 + 分组打包） ================= */
/* 导出分组：保洁 / 行政各自独立工作簿；安管体系（负责人、安管岗、安管1/2/3）选中项合并一簿 */
/* 导出归属按岗位族走：保洁→保洁员簿，行政→行政簿，其余（安保负责人/安管/双人点位及副本）→安管体系簿 */
function exportGroupOf(k){
  const fam = postFamily(k);
  return fam === "clean" ? "保洁" : (fam === "admin" ? "行政" : "安管");
}
/* 加班表名称：同样取「页签显示名」，未填回退岗位名称；预留后缀长度，整体不超过 31 字符 */
function otSheetNameOf(k, suffix, fallback){
  const base = String(postTabLabelOf(k) || postLabelOf(k) || "").replace(/[\\\/\?\*\[\]:]/g, "").trim().slice(0, 31 - suffix.length);
  return (base || fallback) + suffix;
}
function exportOtSheetOf(k){
  /* v1.181：加班 sheet 与标题统一叫「加班明细」，不再分「加班表 / 加班明细」两套后缀 */
  return otSheetNameOf(k, "加班明细", "加班明细");
}
function EXPORT_POSTS(){
  return postKeys().map(k=>({ key:k, group:exportGroupOf(k), otSheet:exportOtSheetOf(k) }));
}

function openExportSelect(){
  if (!mtAuthGuard()) return;
  const box = document.getElementById("expCheckList");
  box.innerHTML = EXPORT_POSTS().map(meta=>{
    const lab = postTabLabelOf(meta.key);
    return `<label class="exp-row"><input type="checkbox" value="${meta.key}" ${meta.key===CONFIG.post?"checked":""}>`
         + `<span>${acEsc(lab)}</span><em>${acEsc(meta.group)}</em></label>`;
  }).join("");
  openMask("expMask");
}

function ensureJSZip(){
  return new Promise((resolve, reject)=>{
    if (window.JSZip) return resolve(window.JSZip);
    const sc = document.createElement("script");
    sc.src = "./vendor/jszip.min.js";
    sc.onload = () => window.JSZip ? resolve(window.JSZip) : reject(new Error("JSZip 加载失败"));
    sc.onerror = () => reject(new Error("JSZip 加载失败，请确认 vendor/jszip.min.js 已就位"));
    document.head.appendChild(sc);
  });
}

/* 临时切到指定岗位，重建台账与加班单，收集 packs（不改当前页面状态，结束后恢复） */
function snapshotPostPacks(key){
  CONFIG.post = key;
  applyPost();
  STAFF_LIST = staffOf(key);
  applyPunchFilter();
  buildRecords();
  const packs = isGuardKey(key) ? [guardPack()] : ledgerPacksByStaff();
  const otPack = otLedgerAoa();
  /* v1.179：安管岗（离岸）的加班表用三段签字区，其余保持两段 */
  if (otPack) otPack.signMode = (String(postLabelOf(key)).indexOf("离岸") >= 0) ? "three" : "two";
  return { packs, otPack };
}

async function buildGroupWorkbook(sheets){
  const ExcelJS = await ensureExcelJS();
  const wb = new ExcelJS.Workbook();
  wb.creator = "考勤结算工具";
  /* v1.208-2：同一类表（工时明细 / 加班明细）在一个文件里共用一套列宽，
     取各岗位内容撑开后的最大值，避免有的岗位格子宽、有的窄，表头对不齐 */
  const perKind = {};
  sheets.forEach(sh=>{
    const k = sh.pack.kind;
    const w = fitColW(sh.pack, baseColW(sh.pack));
    if (!perKind[k]) perKind[k] = w.slice();
    else w.forEach((v, i)=>{ if (v > perKind[k][i]) perKind[k][i] = v; });
  });
  sheets.forEach(sh=> fillLedgerSheet(wb.addWorksheet(sh.sheetName), sh.pack, sh.footer, perKind[sh.pack.kind]));
  return await wb.xlsx.writeBuffer();
}

async function confirmExportSelection(){
  if (!mtAuthGuard()) return;
  const checked = [...document.querySelectorAll("#expCheckList input:checked")].map(i=>i.value);
  if (!checked.length){ toast("请先勾选要导出的岗位"); return; }
  const origPost = CONFIG.post;
  const hideId = (typeof toastLoading === "function") ? toastLoading("正在按岗位生成工作表…") : null;
  try {
    const groups = new Map();   /* group → { sheets: [] } */
    for (const meta of EXPORT_POSTS()){
      if (checked.indexOf(meta.key) < 0) continue;
      const { packs, otPack } = snapshotPostPacks(meta.key);
      if (!packs.length) continue;          /* 无记录岗位不出表 */
      const g = groups.get(meta.group) || { main: [], ot: [] };
      packs.filter(p=> (p.count || 0) > 0).forEach(p=> g.main.push({ sheetName:p.sheetName, pack:p, footer: false }));  /* v1.137：无数据的表不出 */
      if (otPack && (otPack.count || 0) > 0) g.ot.push({ sheetName: meta.otSheet, pack: otPack, footer: true });
      groups.set(meta.group, g);
    }
    /* 排列口径：先出全部工时明细（按岗位顺序），加班单统一排到后面 */
    const list = [...groups.entries()].map(([group, v])=>{ v.sheets = v.main.concat(v.ot); return [group, v]; })
                   .filter(([,v])=>v.sheets.length);
    if (!list.length){ toast("选中的岗位暂无记录"); return; }

    const m = monthCN(DATE_RANGE);
    const bufs = [];
    for (const [group, v] of list){
      const buf = await buildGroupWorkbook(v.sheets);
      bufs.push({ group, buf });
    }

    if (bufs.length === 1){
      downloadBlob(bufs[0].buf, `${bufs[0].group}工时明细${m ? "_" + m : ""}.xlsx`);
    } else {
      const JSZip = await ensureJSZip();
      const zip = new JSZip();
      bufs.forEach(b=> zip.file(`${b.group}.xlsx`, b.buf));
      const zipBuf = await zip.generateAsync({ type:"blob" });
      downloadBlob(zipBuf, `考勤明细${m ? "_" + m : ""}.zip`);
    }
    closeMask("expMask");
    pushLog(`选择导出：${checked.join("、")}，共 ${bufs.length} 个工作簿`);
    toast(`已导出 ${bufs.length} 个工作簿`);
  } catch(err){
    /* 关键链路（导出）：失败不能只弹一句，控制台留全量错误，排查时能拿到堆栈 */
    console.error("[att] 导出失败", err);
    toast("导出失败：" + (err.message || err), true);
  } finally {
    /* 恢复原岗位与页面状态 */
    CONFIG.post = origPost;
    applyPost();
    STAFF_LIST = staffOf(origPost);
    applyPunchFilter();
    buildRecords();
    render();
    if (hideId) hideId();
  }
}

/* ================= 导入打卡流水 ================= */
function triggerImport(){
  if (!mtAuthGuard()) return;
  if (typeof XLSX === "undefined"){
    toast("缺少 xlsx 库，无法解析表格", true);
    return;
  }
  document.getElementById("filePunch").click();
}

function onPunchFile(input){
  if (!mtAuthGuard()) return;
  const files = input.files && input.files.length ? Array.from(input.files) : [];
  if (!files.length) return;
  enqueuePunchFiles(files);
  input.value = "";
}

/* 读取单个 Excel 为二维数组（取第一个 sheet） */
function readFileAoa(file){
  return new Promise((resolve, reject)=>{
    const reader = new FileReader();
    reader.onload = function(e){
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), { type:"array", cellDates:true });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const aoa = XLSX.utils.sheet_to_json(ws, { header:1, raw:true, defval:null, blankrows:false });
        resolve(aoa);
      } catch(err){ reject(err); }
    };
    reader.onerror = ()=> reject(new Error("文件读取失败"));
    reader.readAsArrayBuffer(file);
  });
}

/* 把一张表的二维数组解析成打卡行；返回 { rows, bad, unknownNames }，表头识别失败 / 无有效行时返回 null */
function parseAoaRows(aoa){
  function colMatch(cells, override, fallbacks){
    const key = String(override || "").trim();
    if (key){
      const i = cells.findIndex(t=>t===key || t.indexOf(key)>-1);
      if (i>-1) return i;
    }
    for (const fb of fallbacks){
      const i = cells.findIndex(t=>t.indexOf(fb)>-1);
      if (i>-1) return i;
    }
    return -1;
  }
  let hi = -1, cName = -1, cTime = -1, cSrc = -1;
  const forcedRow = parseInt(CONFIG.headRow, 10);
  if (forcedRow >= 1){
    hi = Math.min(forcedRow - 1, aoa.length - 1);
    const cells = (aoa[hi] || []).map(x=>String(x==null?"":x).replace(/\s/g,""));
    cName = colMatch(cells, CONFIG.colName, ["姓名"]);
    cTime = colMatch(cells, CONFIG.colTime, ["签到时间","打卡时间"]);
    cSrc = colMatch(cells, CONFIG.colSource, ["数据来源"]);
  } else {
    for (let i=0; i<Math.min(aoa.length, 10); i++){
      const cells = (aoa[i] || []).map(x=>String(x==null?"":x).replace(/\s/g,""));
      const ni = colMatch(cells, CONFIG.colName, ["姓名"]);
      const ti = colMatch(cells, CONFIG.colTime, ["签到时间","打卡时间"]);
      if (ni>-1 && ti>-1){
        hi = i; cName = ni; cTime = ti;
        cSrc = colMatch(cells, CONFIG.colSource, ["数据来源"]);
        break;
      }
    }
  }
  if (hi === -1 || cName === -1 || cTime === -1) return null;

  const rows = [];
  let bad = 0;
  for (let i=hi+1; i<aoa.length; i++){
    const r = aoa[i] || [];
    const name = String(r[cName]==null?"":r[cName]).trim();
    const ts = normTs(r[cTime]);
    if (!name || !ts){ if (name || r[cTime]) bad++; continue; }
    rows.push({
      name, ts,
      source: sourceKey(cSrc>-1 ? r[cSrc] : ""),
      noSrc: cSrc === -1
    });
  }
  if (!rows.length) return null;
  const unknownNames = [...new Set(rows.filter(r=>!staffByName(r.name)).map(r=>r.name))];
  return { rows, bad, unknownNames };
}

/* 汇总批次内所有打卡行并落库：过滤、统计、提示、刷新清单 */
function commitPunchRows(rows, extra){
  const tail = extra ? `；${extra}` : "";
  RAW_ALL = rows;
  applyPunchFilter();
  initState();
  parsed = false;
  records = [];
  render();
  updateSub();

  const dates = DATE_RANGE;
  const span = dates.length ? `${dates[0]} – ${dates[dates.length-1]}` : "无";
  const dropNote = [
    RAW_STATS.gateDrop ? `门禁忽略 ${RAW_STATS.gateDrop} 条` : "",
    RAW_STATS.otherDrop ? `来源未识别 ${RAW_STATS.otherDrop} 条` : ""
  ].filter(Boolean).join("，");
  const totalRows = PUNCH_BATCH.reduce((s, f)=>s + f.rows.length, 0);
  const bad = PUNCH_BATCH.reduce((s, f)=>s + (f.bad || 0), 0);
  PUNCH_FILE = { name: PUNCH_BATCH.map(f=>f.name).join("、"), rows: totalRows };
  pushLog(`导入打卡流水：原始 ${rows.length} 条，有效 ${RAW_PUNCHES.length} 条，来源规则=${sourceLabel()}${dropNote?`（${dropNote}）`:""}${bad?`，时间异常 ${bad} 条`:""}`);

  refreshPunchFileInfo();

  const unknownNames = [...new Set(rows.filter(r=>!staffByName(r.name)).map(r=>r.name))];
  if (!RAW_PUNCHES.length){
    const hits = postNameHits();
    if (hits.length){
      toast(`这个文件是「${hits[0].label}」的，点标签切换`);
    } else {
      toast("没匹配到人员，核对姓名列");
    }
  } else {
    toast(`已导入 ${RAW_PUNCHES.length} 条${unknownNames.length ? `，${unknownNames.length} 人不在名单` : ""}`);
  }
}

/* 逐个拖入 / 多选：追加到当前批次，同名同大小视为重复跳过 */
async function enqueuePunchFiles(fileArr){
  if (typeof XLSX === "undefined"){
    toast("缺少 xlsx 库，无法解析表格", true);
    return;
  }
  const skippedDup = [];
  let added = 0;
  for (const file of fileArr){
    const dup = PUNCH_BATCH.find(f=>f.name === file.name && f.size === file.size);
    if (dup){ skippedDup.push(file.name); continue; }
    let parsed = null, errMsg = "";
    try {
      const aoa = await readFileAoa(file);
      parsed = parseAoaRows(aoa);
    } catch(err){ console.error("[att] 打卡文件解析失败", file && file.name, err); errMsg = err && err.message ? err.message : "文件格式不支持"; }
    if (!parsed){
      toast(`「${file.name}」${errMsg ? "解析失败" : "没有有效打卡，已跳过"}`, !!errMsg);
      continue;
    }
    PUNCH_BATCH.push({ name: file.name, size: file.size, rows: parsed.rows, bad: parsed.bad });
    added++;
  }
  /* 没有新文件（纯重复 / 全部失败）：不重新导入，只提示重复，避免再弹一条导入成功 */
  if (!added){
    if (skippedDup.length){
      toast(`${skippedDup.length} 个文件已存在，已跳过：${skippedDup.join("、")}`);
    }
    return;
  }
  const all = PUNCH_BATCH.reduce((s, f)=>s.concat(f.rows), []);
  const dupNote = skippedDup.length ? `${skippedDup.length} 个文件已存在，已跳过：${skippedDup.join("、")}` : "";
  commitPunchRows(all, dupNote);
}

/* 移除批次中的单个文件，重新合并落库 */
function removePunchFile(i){
  if (i < 0 || i >= PUNCH_BATCH.length) return;
  PUNCH_BATCH.splice(i, 1);
  if (!PUNCH_BATCH.length){
    PUNCH_LIST_OPEN = false;
    RAW_ALL = []; applyPunchFilter(); initState(); parsed = false; records = [];
    render(); updateSub();
    setPunchFileInfo("尚未导入打卡文件，点上方区域选择 Excel");
    return;
  }
  const all = PUNCH_BATCH.reduce((s, f)=>s.concat(f.rows), []);
  commitPunchRows(all);
}

/* 上传框下方的文件信息：切岗位后同步刷新，避免显示的条数与页面数据对不上 */
function refreshPunchFileInfo(){
  if (!PUNCH_BATCH.length){ setPunchFileInfo("尚未导入打卡文件，点上方区域选择 Excel"); return; }
  const total = PUNCH_BATCH.reduce((s, f)=>s + f.rows.length, 0);
  const ok = RAW_PUNCHES.length;
  const lines = PUNCH_BATCH.map((f, i)=>{
    const nm = String(f.name || "").replace(/[<>&]/g, "");
    return `<li class="pf-item" data-i="${i}">
      <span class="pf-name" title="${nm}">${nm}</span>
      <span class="pf-meta">${fmtSize(f.size)} · ${f.rows.length} 行</span>
      <button class="pf-x" type="button" title="移除该文件" onclick="AC.removePunchFile(${i})">✕</button>
    </li>`;
  }).join("");
  const head = `已合并 <b>${PUNCH_BATCH.length}</b> 个文件 · 共 <b>${total}</b> 行 · 当前岗位可用 ${ok} 条${ok ? "" : "（未识别到有效打卡）"}`;
  const caret = PUNCH_LIST_OPEN ? "▴" : "▾";
  const listHidden = PUNCH_LIST_OPEN ? "" : " hidden";
  setPunchFileInfo(`<div class="pf-summary"><span class="pf-head">${head}</span>
      <button class="pf-toggle" type="button" onclick="AC.togglePunchList()">${PUNCH_LIST_OPEN ? "收起" : "展开"}<span class="pf-caret">${caret}</span></button>
    </div><ul class="pf-list"${listHidden}>${lines}</ul>`);
}

/* 展开 / 收起文件清单 */
function togglePunchList(){
  PUNCH_LIST_OPEN = !PUNCH_LIST_OPEN;
  refreshPunchFileInfo();
}

function setPunchFileInfo(txt){
  const el = document.getElementById("punchFileInfo");
  if (el) el.innerHTML = txt || "";
}

function fmtSize(bytes){
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024*1024) return `${(n/1024).toFixed(1)} KB`;
  return `${(n/1024/1024).toFixed(2)} MB`;
}

function importAoa(aoa, fileName){
  const parsed = parseAoaRows(aoa);
  if (!parsed){
    const noName = !aoa.length || (aoa[0] || []).filter(c=>String(c||"").trim()).length === 0;
    toast(noName ? "没找到表头，核对表头行号和姓名列" : "没解析到打卡，检查签到时间列", true);
    return;
  }
  PUNCH_BATCH = [{ name: fileName ? String(fileName) : "（剪贴板/内置）", size: 0, rows: parsed.rows }];
  commitPunchRows(parsed.rows);
}

/* 原始文件里的姓名分别属于哪些岗位：用于「当前岗位无可用打卡」时给出切换建议 */
function postNameHits(){
  const all = RAW_ALL || [];
  const names = new Set(all.map(r=>r.name));
  const out = [];
  postKeys().forEach(k=>{
    const list = staffOf(k).map(s=>s.name);
    const rows = all.filter(r=>list.indexOf(r.name) > -1).length;
    if (rows) out.push({ key:k, label:postTabLabelOf(k), rows });
  });
  return out.sort((a,b)=> b.rows - a.rows);
}

function sourceLabel(){
  const list = gatePostList();
  if (CONFIG.gateAllow === false) return "仅人脸（门禁放行已关闭）";
  if (!list.length) return "仅人脸（门禁岗位白名单为空）";
  if (!gatePostAllowed()) return `仅人脸（本岗位不在白名单：${list.join("、")}）`;
  return `人脸 + 门禁（白名单：${list.join("、")}）`;
}

const PAGE_SLOGAN = "井不达泉，则犹不掘也。一步未至，则犹不往也。";
function updateSub(){
  const el = document.getElementById("pageSub");
  if (!el) return;
  const dates = DATE_RANGE;
  const span = dates.length ? `${dates[0]} – ${dates[dates.length-1]}` : "无日期";
  el.title = `已导入打卡数据 · ${span} · 当前岗位：${CONFIG.exPost}（${CONFIG.exShift}）`;
  el.textContent = PAGE_SLOGAN;
}

/* ================= 构建人员日记录（核心：补矩阵） ================= */
function buildRecords(){
  buildRecordsCore();
  applyForceShifts();      /* v1.185：手动选过的班次，回写到考勤明细/加班记录的行里 */
}
/* 手动新增/修改时选定的班次 → 覆盖该人员当天台账行（原有打卡行也改，不只是补录行） */
function applyForceShifts(){
  records.forEach(r=>{
    const st = state[r.key];
    if (!st || !st.forceShift) return;
    const fs = st.forceShift;
    r.shiftName     = fs.name;
    r.shiftStartTxt = fs.start;
    r.shiftEndTxt   = fs.end;
    r.night = /晚班|夜/.test(String(fs.name)) || hmsToSec(hh6(fs.end)) <= hmsToSec(hh6(fs.start));
  });
}
function buildRecordsCore(){
  invalidateDerived();
  /* 双人点位（安管1/2/3）走独立解析；主力安管岗早班/晚班/机动岗另走一套 */
  if (isSimpleKey(CONFIG.post)){ buildSimpleRecords(); return; }
  if (isGuardKey(CONFIG.post)){ buildGuardRecords(); return; }
  if (isLeadKey(CONFIG.post)){ buildLeadRecords(); return; }
  const list = [];
  STAFF_LIST.forEach(s=>{
    /* 只输出原始流水里存在的人员日；无打卡不补行、不记休假 */
    const byDate = {};
    RAW_PUNCHES.filter(p=>p.staffId===s.id).forEach(p=>{
      const d = dateOf(p.ts);
      (byDate[d] = byDate[d] || []).push(p.ts);
    });
    Object.keys(byDate).sort().forEach(d=>{
      list.push({ key:`${s.id}|${d}`, staffId:s.id, name:s.name, date:d,
                  punches:byDate[d].sort((a,b)=>parseTs(a)-parseTs(b)),
                  inList:s.inOvertimeList });
    });
  });
  /* 日期升序、同日内按人员顺序 */
  list.sort((a,b)=> a.date===b.date
      ? STAFF_LIST.findIndex(x=>x.id===a.staffId) - STAFF_LIST.findIndex(x=>x.id===b.staffId)
      : (a.date < b.date ? -1 : 1));
  records = list.filter(r => !recState(r.key).deleted);
  /* 手动新增的考勤行：原始流水里没有这天，也要留在台账里 */
  Object.keys(state).forEach(k=>{
    const st = state[k];
    if (!st.manualRow || st.deleted) return;
    if (records.some(r=>r.key===k)) return;
    const idx = k.indexOf("|");
    if (idx < 0) return;
    const staffId = k.slice(0, idx), date = k.slice(idx+1);
    const staff = STAFF_LIST.find(x=>x.id===staffId);
    if (!staff) return;
    records.push({ key:k, staffId, name:staff.name, date, punches:[], manualOnly:true, inList:staff.inOvertimeList });
  });
  records.sort((a,b)=> a.date===b.date
      ? STAFF_LIST.findIndex(x=>x.id===a.staffId) - STAFF_LIST.findIndex(x=>x.id===b.staffId)
      : (a.date < b.date ? -1 : 1));
  /* 行政（套用法定节假日）的休息日一律按休息：周六周日（调休上班日除外）与法定节假日，
     即使有打卡也不记工时、不进异常，需要算加班的在「加班记录」手动登记 */
  if (CONFIG.useHoliday){
    records.forEach(r=>{ if (isRestDay(r.date)) r.isLeave = true; });
  }
  /* 行内手工改过状态：st.rest=true 有打卡也按休息算，false 无打卡也按出勤算 */
  records.forEach(r=>{
    const st = recState(r.key);
    if (st.rest === true) r.isLeave = true;
    else if (st.rest === false) r.isLeave = false;
  });
}

/* ================= 考勤推理 ================= */
/* 推理结果与加班清单在一次渲染里会被反复用到（每格都查一次），做派生缓存，
   数据或状态一变就整体失效，避免 O(行×列×人数) 的重复计算 */
let _inferCache = new Map();
let _otCache = null;
let _otDaySet = null;
function invalidateDerived(){ _inferCache = new Map(); _otCache = null; _otDaySet = null; }

function infer(rec){
  const hit = _inferCache.get(rec.key);
  if (hit) return hit;
  const r = inferRaw(rec);
  _inferCache.set(rec.key, r);
  return r;
}

/* 只有一次打卡时分不清是上班卡还是下班卡：按离班次起止时间更近的一侧落位 */
function singlePunchSide(rec, ts){
  const t = hmsToSec(hms(ts));
  const s = hmsToSec(hh6(rec.shiftStartTxt || CONFIG.exStart));
  const e = hmsToSec(hh6(rec.shiftEndTxt   || CONFIG.exEnd));
  const dist = (a,b)=>{ const d = Math.abs(a-b) % 86400; return Math.min(d, 86400-d); };
  return dist(t,s) <= dist(t,e) ? "first" : "last";
}

/* 原始卡的首末卡；单卡只落一侧，不复制成上下班两条 */
function rawFirstLast(rec){
  const t = rec.punches.map(parseTs).sort((a,b)=>a-b);
  if (!t.length) return { first:null, last:null };
  if (t.length === 1){
    const ts = t[0];
    return singlePunchSide(rec, ts) === "first" ? { first:ts, last:null } : { first:null, last:ts };
  }
  return { first:t[0], last:t[t.length-1] };
}

function inferRaw(rec){
  const punches = rec.punches;
  const st = recState(rec.key);
  /* v1.190：手动添加 / 手工改过班次的行，也按该班次判迟到早退（秒级也算，和自动台账同一口径），
     只填一侧打卡记缺卡异常；休息行不参与判定 */
  if (st.manualRow && !rec.isLeave){
    /* 有效打卡：改过的一侧以改为准，没改过的一侧仍按原始卡，别把另一侧抹掉 */
    const rawFL = rawFirstLast(rec);
    const pf = st.punchFirst !== undefined ? (st.punchFirst ? tsAt(rec.date, st.punchFirst) : null) : rawFL.first;
    const pl = st.punchLast  !== undefined ? (st.punchLast  ? tsAt(rec.date, st.punchLast)  : null) : rawFL.last;
    /* 只填一侧 = 缺卡：另一侧留空，不把这侧镜像过去（否则改上班，下班跟着变成同一时间） */
    if (!pf || !pl) return { status:"abnormal", first:pf, last:pl, spanMin:0, autoOt:null };
    const first = pf, last = pl;
    /* 按班次长度对齐，跨天夜班同样成立：上班卡落在班次开始前后 12 小时内，下班卡不早于上班卡 */
    const sS = hmsToSec(hh6(rec.shiftStartTxt || CONFIG.exStart));
    const eSraw = hmsToSec(hh6(rec.shiftEndTxt || CONFIG.exEnd));
    const len = ((eSraw - sS) + 86400) % 86400;
    let fS = hmsToSec(hms(first));
    let lS = hmsToSec(hms(last));
    const endAbs = sS + len;                    /* 下班基准，>86400 表示班次跨天 */
    if (fS < sS - 12*3600) fS += 86400;         /* 夜班凌晨刷的上班卡 */
    if (lS < fS && endAbs >= 86400) lS += 86400;/* 跨天班次的下班卡（0x:xx 归次日） */
    if (lS === fS) return { status:"abnormal", first, last, spanMin:0, autoOt:null };  /* 上下班同一时间 = 缺卡 */
    const spanMin = Math.max(0, Math.round((lS - fS) / 60));
    const late  = fS > sS;                      /* 与自动台账一致：秒级也算迟到 */
    const early = lS < sS + len;
    return { status:(late || early) ? "abnormal" : "normal", first, last, spanMin, autoOt:null };
  }
  /* 双人点位：状态由构建器直接给定，不按打卡窗口跨度反推；首末卡仍用于页面展示 */
  if (rec.simpleVariant){
    let first = null, last = null;
    if (rec.punches.length){
      const rawFL = rawFirstLast(rec);
      first = rawFL.first; last = rawFL.last;   /* 单卡只落一侧 */
    }
    if (st.punchFirst !== undefined) first = st.punchFirst ? tsAt(rec.date, st.punchFirst) : null;
    if (st.punchLast  !== undefined) last  = st.punchLast  ? tsAt(rec.date, st.punchLast)  : null;
    const spanMin = (first && last) ? Math.round((last-first)/60000) : 0;
    return { status: rec.forceStatus || "normal", first, last, spanMin, autoOt:null };
  }
  if (!punches.length && !st.punchFirst && !st.punchLast){
    return { status:"abnormal", first:null, last:null, spanMin:0, autoOt:null };
  }
  let first, last;
  if (punches.length){
    /* 单卡只落一侧（上班或下班），不复制成上下班两条 */
    const rawFL = rawFirstLast(rec);
    first = rawFL.first; last = rawFL.last;
  } else {
    first = null; last = null;
  }
  /* 行内手工改过的打卡时间优先；明确清空（null）也要生效，不能掉回原始卡 */
  if (st.punchFirst !== undefined) first = st.punchFirst ? tsAt(rec.date, st.punchFirst) : null;
  if (st.punchLast  !== undefined) last  = st.punchLast  ? tsAt(rec.date, st.punchLast)  : null;
  /* 一侧缺卡就留空，不镜像成同一时间；缺一侧即缺卡异常 */
  const spanMin = (first && last) ? Math.max(0, Math.round((last-first)/60000)) : 0;
  const reach = spanMin >= CONFIG.minSpanHours*60;
  /* 晚于上班基准 = 迟到；早于下班基准 = 早退；两种都归「异常」 */
  const sTxt = hmsToSec(hh6(rec.shiftStartTxt || CONFIG.exStart));
  const eTxt = hmsToSec(hh6(rec.shiftEndTxt   || CONFIG.exEnd));
  const startGate = sTxt;
  const endGate   = eTxt;
  const holiday = isHoliday(rec.date);
  const late  = !holiday && !!first && hmsToSec(hms(first)) > startGate;
  const early = !holiday && !!last  && hmsToSec(hms(last))  < endGate;
  const status = (reach && !late && !early) ? "normal" : "abnormal";

  let autoOt = null;
  /* 异常日不生成加班单（迟到/早退/缺卡当天先按异常处理） */
  if (CONFIG.autoOt !== false && status === "normal" && !holiday &&
      hmsToSec(hms(last)) > hmsToSec(otGateTxt())){
    autoOt = { start: otStartTxt(), end: hms(last) };
  }
  return { status, first, last, spanMin, autoOt };
}

function recState(key){
  if (!state[key]) state[key] = { overrideStatus:null, manualOt:[], autoOtEdited:null, autoVoided:false };
  return state[key];
}
/* 行内改过打卡时间的行，状态按改后的时间重判，不再沿用建行时固化下来的异常
   （安管台账的异常是建行时按原始卡写死在一行上的，不改这条，手改成正常时间也消不掉） */
function manualPunchEdited(rec){
  const st = recState(rec.key);
  return !!st.manualRow && (st.punchFirst != null || st.punchLast != null);
}
function finalStatus(rec){
  const st = recState(rec.key);
  if (st.overrideStatus) return st.overrideStatus;
  if (rec.forceStatus && !manualPunchEdited(rec)) return rec.forceStatus;
  return infer(rec).status;
}

/* ================= 加班汇总 ================= */
function collectOvertime(){
  if (_otCache) return _otCache;
  const list = [];
  records.forEach(rec=>{
    const st = recState(rec.key), inf = infer(rec), status = finalStatus(rec);
    const autoOtRaw = inf.autoOt || rec.autoOtOverride;
    if (!rec.isLeave && CONFIG.autoOt !== false && autoOtRaw && status==="normal" && !st.autoVoided){
      const t = st.autoOtEdited || autoOtRaw;
      let rawSpan = (hmsToSec(t.end) - hmsToSec(t.start)) / 3600;
      if (rawSpan < 0) rawSpan += 24;
      rawSpan = Math.max(0, rawSpan);
      if (rawSpan > 0){
        const hours = st.autoOtHours != null ? st.autoOtHours
          : (isSimplePost() ? otHoursHalf(t.start, t.end) : otHours(t.start, t.end));
        const over = hours > CONFIG.otStandardHours;
        const note = recState(rec.key).note || "";
        list.push({
          staffId: rec.staffId, name: rec.name, date: rec.date,
          source:"auto", shift:rec.shiftName, start:t.start, end:t.end, hours, rawSpan, note, over,
          key: rec.key + "-auto"
        });
      }
    }
    st.manualOt.forEach((ot,i)=>{
      let rawSpan = (hmsToSec(ot.end) - hmsToSec(ot.start)) / 3600;
      if (rawSpan < 0) rawSpan += 24;              /* v1.184：夜班跨零点按跨天算跨度 */
      rawSpan = Math.max(0, rawSpan);
      const auto = manualOtHours(ot.start, ot.end, rec.date);
      const hours = ot.hoursOverride != null ? ot.hoursOverride : auto;
      list.push({
        staffId: rec.staffId, name: rec.name, date: rec.date,
        source:"manual", shift:ot.shift || rec.shiftName, start:ot.start, end:ot.end, hours, rawSpan, hoursOverride:ot.hoursOverride,
        note: recState(rec.key).note || "", over: hours > CONFIG.otStandardHours,
        key: rec.key + "-manual-" + i
      });
    });
  });
  /* 补：当天没有台账行（如周末没卡）但手动登记过加班的日子 */
  Object.keys(state).forEach(key=>{
    const st = state[key];
    if (!st || !st.manualOt || !st.manualOt.length) return;
    if (records.some(r=>r.key === key)) return;
    const [staffId, date] = key.split("|");
    /* v1.184：state 是全局的，切岗位后仍留着别的岗位人员的手工加班；
       这里只汇总当前岗位在编人员，避免别的区域的记录串到本页（还会显示成 guard9 这类内部 id） */
    const staff = STAFF_LIST.find(x=>x.id===staffId);
    if (!staff) return;
    st.manualOt.forEach((ot,i)=>{
      let rawSpan = (hmsToSec(ot.end) - hmsToSec(ot.start)) / 3600;
      if (rawSpan < 0) rawSpan += 24;              /* v1.184：夜班跨零点按跨天算跨度 */
      rawSpan = Math.max(0, rawSpan);
      const auto = manualOtHours(ot.start, ot.end, date);
      const hours = ot.hoursOverride != null ? ot.hoursOverride : auto;
      list.push({
        staffId, name:staff.name, date,
        source:"manual", shift:ot.shift || shiftNameOfStaff(staffId, date), start:ot.start, end:ot.end, hours, rawSpan, hoursOverride:ot.hoursOverride,
        note: st.note || "", over: hours > CONFIG.otStandardHours,
        key: key + "-manual-" + i
      });
    });
  });
  _otCache = list;
  _otDaySet = new Set(list.map(o=>o.staffId + "|" + o.date));
  return list;
}

/* ================= 渲染 ================= */
const STATUS_MAP = {
  normal:  { label:"正常", cls:"tag-full"     },
  overtime:{ label:"加班", cls:"tag-full"     },
  abnormal:{ label:"异常", cls:"tag-danger"   }
};
function isIssue(status){ return status === "abnormal"; }

/* 当天是否产生加班（自动或人工） */
function hasOvertime(rec){
  collectOvertime();
  return _otDaySet.has(rec.staffId + "|" + rec.date);
}
/* 表格显示用状态：正常 / 加班 / 异常；当天有加班（自动或手录）就在状态列标黑底「加班」 */
function rowStatus(rec){
  const st = finalStatus(rec);
  if (st === "abnormal") return "abnormal";
  if (rec.isLeave) return "normal";
  return hasOvertime(rec) ? "overtime" : "normal";
}

/* 各页签是否需要重建；数据一变先整体标记，当前页签立即重建，其余切到时再重建 */
const PANE_DIRTY = { att:true, issue:true, ot:true, leave:true, log:true };
const PANE_RENDER = { att:renderAtt, issue:renderIssue, ot:renderOt, leave:renderLeave, log:renderLog };

/* 把一张表拆成「独立表头层 + 滚动表体层」，表头不再随表体滚动，彻底避免吸顶残影 */
const _HEAD_BOUND = {};
function splitTable(html){
  const col = (html.match(/<colgroup>[\s\S]*?<\/colgroup>/)||[""])[0];
  const head = (html.match(/<thead>[\s\S]*?<\/thead>/)||[""])[0];
  const body = html.replace(/<thead>[\s\S]*?<\/thead>/,"");
  return { headTable: `<table class="ledger-table head-table">${col}${head}</table>`, bodyTable: body };
}
function mountTable(boxId, html){
  const box = document.getElementById(boxId);
  const head = document.getElementById(boxId+"Head");
  if (!head || !/<thead>/.test(html)){ if (head) head.innerHTML=""; box.innerHTML = html; return; }
  const { headTable, bodyTable } = splitTable(html);
  head.innerHTML = headTable; box.innerHTML = bodyTable;
  const syncHead = ()=>{ const t = head.querySelector("table"); if (t) t.style.transform = `translateX(${-box.scrollLeft}px)`; };
  const syncCols = ()=>{
    const bt = box.querySelector("table"), ht = head.querySelector("table");
    if (!bt || !ht) return;
    const bcols = bt.querySelectorAll("colgroup col"), hcols = ht.querySelectorAll("colgroup col");
    if (!bcols.length) return;
    const n = bcols.length;
    const ths = [...ht.querySelectorAll("thead th")];
    /* 按文本实测列宽：输入框默认宽度 / 合并单元格都会把列撑歪，量文字最稳 */
    const meas = (font)=>{
      const sp = document.createElement("span");
      sp.style.cssText = "position:absolute;left:-9999px;top:0;white-space:pre;visibility:hidden;font:" + font;
      document.body.appendChild(sp);
      return sp;
    };
    const thFont = ths[0] ? getComputedStyle(ths[0]) : null;
    const tdFont = bt.querySelector("tbody td") ? getComputedStyle(bt.querySelector("tbody td")) : thFont;
    const spTh = meas(thFont ? `${thFont.fontWeight} ${thFont.fontSize} ${thFont.fontFamily}` : "13px system-ui");
    const spTd = meas(tdFont ? `${tdFont.fontWeight} ${tdFont.fontSize} ${tdFont.fontFamily}` : "13px system-ui");
    const wTh = (t)=>{ spTh.textContent = t || ""; return spTh.getBoundingClientRect().width; };
    const wTd = (t)=>{ spTd.textContent = t || ""; return spTd.getBoundingClientRect().width; };
    const FLOOR = {"序号":44,"日期":100,"星期":64,"岗位":88,"姓名":80,"班次":64,"上班时间":88,"下班时间":88,"上班打卡":92,"下班打卡":92,"工时/小时":80,"备注":150,"考勤状态":84,"操作":130};
    const CAP = {"备注":200,"操作":170};
    const widths = ths.map(th=>{
      const lab = th.textContent.trim();
      return Math.max(wTh(lab) + 14, FLOOR[lab] || 60);
    });
    const rows = bt.tBodies && bt.tBodies[0] ? bt.tBodies[0].rows : [];
    for (const tr of rows){
      let idx = 0;
      for (const cell of tr.cells){
        const cs = +cell.colSpan || 1;
        const inp = cell.querySelector("input, select, textarea");
        const txt = inp ? (inp.value || inp.placeholder || "") : cell.textContent.trim();
        const need = wTd(txt) + (inp ? 18 : 14);
        for (let k = 0; k < cs && idx + k < n; k++) widths[idx + k] = Math.max(widths[idx + k], Math.ceil(need));
        idx += cs;
      }
    }
    for (let i = 0; i < n; i++){
      const lab = ths[i] ? ths[i].textContent.trim() : "";
      const cap = CAP[lab] || 260;
      widths[i] = Math.min(Math.max(widths[i], FLOOR[lab] || 44), cap);
    }
    spTh.remove(); spTd.remove();
    const sum = widths.reduce((a, b)=> a + b, 0);
    const total = Math.max(sum, box.clientWidth || 0);
    /* 列数少的表（如休假明细）撑满容器时，多余宽度不按比例塞给序号 / 日期 / 星期，
       全部由姓名列（无姓名列时为最后一列）吸收，保持其它列自然窄宽 */
    let leftover = total - sum;
    if (leftover > 0){
      const labels = ths.map(t=> t.textContent.trim());
      let fi = labels.indexOf("姓名");
      if (fi < 0) fi = n - 1;
      widths[fi] += leftover;
    }
    /* 两层用同一套列宽，整表宽度也钉成同一像素值，避免某一列被内容顶宽后整体错位 */
    widths.forEach((w, i)=>{ if (w > 0){ bcols[i].style.width = w + "px"; if (hcols[i]) hcols[i].style.width = w + "px"; } });
    [bt, ht].forEach(t=>{ t.style.tableLayout = "fixed"; t.style.minWidth = "0"; t.style.width = total + "px"; });
    /* 表体竖向滚动条占掉的宽度，在表头层右侧留出同样槽位，避免列位整体右偏 */
    head.style.paddingRight = (box.offsetWidth - box.clientWidth) + "px";
  };
  syncHead(); syncCols();
  if (!_HEAD_BOUND[boxId]){
    _HEAD_BOUND[boxId] = true;
    box.addEventListener("scroll", syncHead);
  }
}

function renderPane(name){
  if (PANE_RENDER[name]) PANE_RENDER[name]();
  PANE_DIRTY[name] = false;
}

function render(){
  invalidateDerived();
  document.getElementById("resultArea").hidden = !parsed;
  const btnSel = document.getElementById("btnExportSel"); if (btnSel) btnSel.hidden = !parsed;
  renderPostBar();
  renderRoster();
  renderFilterBar();
  renderCounts();
  Object.keys(PANE_DIRTY).forEach(k=>PANE_DIRTY[k]=true);
  renderPane(paneTab);
}

function renderRoster(){
  const list = STAFF_LIST.slice();
  document.getElementById("roster").innerHTML =
    list.map(p=>`<button class="roster-chip ${filterId===p.id?"active":""}" onclick="AC.pickStaff('${p.id}')">${acEsc(p.name)}</button>`).join("");
}

/* 点清单里的名字：只留这个人的整月记录；再点同一个人则恢复全部名单。
   停留在当前页签，不跳回考勤明细 */
function pickStaff(id){
  filterId = (filterId === id) ? null : id;
  render();
  pushLog(filterId ? `筛选人员：${nameOf(filterId)}` : "清除人员筛选");
}
/* 点已选中的人再点一次即取消筛选，恢复全部人员 */
function clearFilter(){ filterId = null; render(); }
function nameOf(id){ const p = STAFF_LIST.find(x=>x.id===id); return p ? p.name : id; }

function switchPane(tab){
  paneTab = tab;
  document.querySelectorAll(".tab-item").forEach(b=>b.classList.toggle("active", b.dataset.pane===tab));
  document.getElementById("pane-att").hidden   = tab!=="att";
  document.getElementById("pane-issue").hidden = tab!=="issue";
  document.getElementById("pane-ot").hidden    = tab!=="ot";
  document.getElementById("pane-leave").hidden = tab!=="leave";
  document.getElementById("pane-log").hidden   = tab!=="log";
  /* 操作日志、休假明细没有列可设置，不显示列设置 */
  document.getElementById("btnColSet").hidden  = (tab==="log" || tab==="leave");
  document.getElementById("btnOtAdd").hidden   = (tab!=="ot");
  document.getElementById("btnRecAdd").hidden  = (tab!=="att");
  renderFilterBar();
  if (PANE_DIRTY[tab]) renderPane(tab);
}

function renderFilterBar(){
  const bar = document.getElementById("filterBar");
  if (filterId){
    const p = STAFF_LIST.find(x=>x.id===filterId);
    document.getElementById("filterName").textContent = p ? p.name : "";
  }
  const show = (paneTab==="att" || paneTab==="issue" || paneTab==="ot" || paneTab==="leave") && !!filterId;
  bar.classList.toggle("show", show);
}

/* ================= 表格列定义（页面可按需隐藏，导出始终完整） ================= */
const COLS = [
  { k:"seq",    label:"序号",      w:44 },
  { k:"date",   label:"日期",      w:92,  cls:"mono" },
  { k:"week",   label:"星期",      w:68 },
  { k:"post",   label:"岗位",      w:62 },
  { k:"name",   label:"姓名",      w:76 },
  { k:"shift",  label:"班次",      w:56 },
  { k:"start",  label:"上班时间",  w:80,  cls:"mono" },
  { k:"end",    label:"下班时间",  w:80,  cls:"mono" },
  { k:"inp",    label:"上班打卡",  w:88,  cls:"mono" },
  { k:"outp",   label:"下班打卡",  w:88,  cls:"mono" },
  { k:"hours",  label:"工时/小时", w:66,  cls:"mono" },
  { k:"note",   label:"备注",      w:180 },
  { k:"status", label:"考勤状态",  w:80 },
  { k:"ops",    label:"操作",      w:74 }
];
const MERGED_KEYS = ["date","week","post"];

function visibleCols(){
  const hide = CONFIG.hideCols || [];
  let list = COLS.filter(c=>hide.indexOf(c.k) === -1);
  if (!list.length) list = COLS;
  /* 安管主力区操作列要放「巡逻岗 + 删除」两个按钮，单独加宽 */
  if (isGuardPost() && !isSimplePost()) list = list.map(c=> c.k === "ops" ? Object.assign({}, c, { w:142 }) : c);
  return list;
}
/* 加班记录页：领导口径不要上班时间 / 下班时间两列 */
const OT_COLS = COLS.filter(c=> c.k !== "start" && c.k !== "end")
  .reduce((a, c)=>{ a.push(c); if (c.k === "hours") a.push({ k:"otsum", label:"加班工时小计", w:96, cls:"mono" }); return a; }, []);
function otVisibleCols(){
  const hide = CONFIG.hideCols || [];
  const list = OT_COLS.filter(c=>hide.indexOf(c.k) === -1);
  return list.length ? list : OT_COLS;
}

function postCellHtml(g, row, i, span){
  const pat = g.rows.find(r=>r.isPatrol);
  if (pat){
    if (row.isPatrol) return `<td class="merged">安管巡逻岗</td>`;
    const others = g.rows.filter(r=>!r.isPatrol);
    if (row === others[0]) return `<td class="merged" rowspan="${others.length}">${acEsc(staffPostOf(row))}</td>`;
    return "";
  }
  if (span) return `<td class="merged" rowspan="${span}">${acEsc(staffPostOf(g.rows[0]))}</td>`;
  return "";
}
/* 把平铺行按日期分组 */
function toGroups(list){
  const groups = [];
  list.forEach(r=>{
    const last = groups[groups.length-1];
    if (last && last.date === r.date) last.rows.push(r);
    else groups.push({ date:r.date, rows:[r] });
  });
  return groups;
}

/* 生成整张表（含 colgroup / thead / 日期跨行合并） */
function tableHtml(cols, groups, cellFn, total){
  const widths = cols.map(c=>`<col style="width:${c.w}px">`).join("");
  const head = cols.map(c=>`<th>${c.label}</th>`).join("");
  let body = "", seq = 0;
  groups.forEach(g=>{
    g.rows.forEach((row, i)=>{
      seq += 1;
      const span = i === 0 ? g.rows.length : 0;
      let cells = "";
      cols.forEach(c=>{
        if (c.k === "date"){ if (span) cells += `<td class="mono merged" rowspan="${span}">${g.date}</td>`; return; }
        if (c.k === "week"){ if (span) cells += `<td class="merged" rowspan="${span}">${weekdayCN(g.date)}</td>`; return; }
        if (c.k === "post"){ cells += postCellHtml(g, row, i, span); return; }
        cells += `<td class="${c.cls || ""}">${cellFn(row, c.k, seq)}</td>`;
      });
      body += `<tr>${cells}</tr>`;
    });
  });
  return `<table class="ledger-table"><colgroup>${widths}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/* 按人员分块渲染：不再插入人员抬头行，序号全局连续 */
/* 安管明细：按日期整组显示，日期/星期/岗位三列纵向合并，同日早班在前晚班在后 */
function dateBlocksHtml(cols, list, cellFn, total){
  const widths = cols.map(c=>`<col style="width:${c.w}px">`).join("");
  const head = cols.map(c=>`<th>${c.label}</th>`).join("");
  let body = "", seq = 0;
  toGroups(list).forEach(g=>{
    g.rows.forEach((row, i)=>{
      seq += 1;
      const span = i === 0 ? g.rows.length : 0;
      let cells = "";
      cols.forEach(c=>{
        if (c.k === "date"){ if (span) cells += `<td class="mono merged" rowspan="${span}">${g.date}</td>`; return; }
        if (c.k === "week"){ if (span) cells += `<td class="merged" rowspan="${span}">${weekdayCN(g.date)}</td>`; return; }
        if (c.k === "post"){ cells += postCellHtml(g, row, i, span); return; }
        cells += `<td class="${c.cls || ""}">${cellFn(row, c.k, seq)}</td>`;
      });
      body += `<tr>${cells}</tr>`;
    });
  });
  if (!body) body = `<tr><td colspan="${cols.length}" class="log-empty">暂无考勤记录</td></tr>`;
  return `<table class="ledger-table"><colgroup>${widths}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function personBlocksHtml(cols, list, cellFn, total){
  if (isGuardPost()) return dateBlocksHtml(cols, list, cellFn, total);
  const widths = cols.map(c=>`<col style="width:${c.w}px">`).join("");
  const head = cols.map(c=>`<th>${c.label}</th>`).join("");
  const staffOrder = STAFF_LIST.map(s=>s.id);
  const blocks = [];
  staffOrder.concat([...new Set(list.map(r=>r.staffId))].filter(id=>staffOrder.indexOf(id) === -1))
    .forEach(id=>{
      const rs = list.filter(r=>r.staffId === id).sort((a,b)=> a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
      if (rs.length) blocks.push({ id, rows: rs });
    });
  let body = "", seq = 0;
  blocks.forEach(b=>{
    b.rows.forEach(row=>{
      seq += 1;
      let cells = "";
      cols.forEach(c=>{
        if (c.k === "date"){ cells += `<td class="mono">${row.date}</td>`; return; }
        if (c.k === "week"){ cells += `<td>${weekdayCN(row.date)}</td>`; return; }
        if (c.k === "post"){ cells += `<td>${acEsc(staffPostOf(row))}</td>`; return; }
        cells += `<td class="${c.cls || ""}">${cellFn(row, c.k, seq)}</td>`;
      });
      body += `<tr>${cells}</tr>`;
    });
  });
  if (!blocks.length) body = `<tr><td colspan="${cols.length}" class="log-empty">暂无考勤记录</td></tr>`;
  return `<table class="ledger-table"><colgroup>${widths}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

/* ---------- 考勤行单元格 ---------- */
function attCell(rec, k, seq){
  const isRest = !!rec.isLeave;
  const inf = infer(rec), base = finalStatus(rec), shown = rowStatus(rec);
  const { hours, note, blank } = recHoursNote(rec);
  const st = recState(rec.key);
  const firstTxt = inf.first ? hms(inf.first) : "";
  const lastTxt  = inf.last  ? hms(inf.last)  : "";
  /* 休息行：没改过就显示「休息」，改过就显示改后的时间 */
  const showFirst = isRest ? (st.punchFirst || "休息") : firstTxt;
  const showLast  = isRest ? (st.punchLast  || "休息") : lastTxt;
  const punchTitle = rec.punches.length ? rec.punches.map(ts=>hms(parseTs(ts))).join("  ") : "无打卡";
  const inp = (f, v) => `<input class="cell-in mono${isRest ? " ctr" : ""}" value="${v}" placeholder="${isRest ? "休息" : "HH:MM:SS"}" title="${punchTitle}" `+
                       `data-k="${rec.key}" data-f="${f}" onchange="AC.onAttCell(this)">`;
  switch (k){
    case "seq": return seq;
    case "name": return `<button class="name-link" onclick="AC.pickStaff('${rec.staffId}')">${acEsc(rec.name)}</button>`;
    case "shift": return acEsc(rec.shiftName || CONFIG.exShift);
    case "start": return isRest ? "-" : acEsc(rec.shiftStartTxt || CONFIG.exStart);
    case "end": return isRest ? "-" : acEsc(rec.shiftEndTxt || CONFIG.exEnd);
    case "inp": return inp("punchFirst", showFirst);
    case "outp": return inp("punchLast", showLast);
    case "hours": {
      const val = st.hoursOverride != null ? st.hoursOverride : (blank || isRest || hours === null ? "-" : hours);
      return `<input class="cell-in num" value="${val}" placeholder="-" data-k="${rec.key}" data-f="hours" onchange="AC.onAttCell(this)">`;
    }
    case "note": return `<input class="cell-in" value="${acEsc(note)}" placeholder="填写备注" data-k="${rec.key}" data-f="note" onchange="AC.onAttCell(this)">`;
    case "status":
      if (isRest) return "";           /* 休息行不标状态 */
      if (shown === "overtime")
        return `<span class="tag tag-full">加班</span>`;
      if (shown === "abnormal")
        return `<span class="tag tag-danger">异常</span>`;
      return "";  /* 正常：状态留空 */
    case "ops": {
      const isNight = rec.night === true || /晚班/.test(rec.shiftName || "");
      const patrolBtn = (isGuardPost() && !isSimplePost())
        ? `<button class="btn-mini${rec.isPatrol ? " on" : ""}${isNight ? " off" : ""}"${isNight ? " disabled" : ` onclick="AC.markPatrolByKey('${rec.key}')"`} title="${isNight ? "巡逻岗仅限早班" : "设为当天巡逻岗"}">巡逻岗</button>`
        : "";
      const del = `<button class="btn-mini danger" onclick="AC.delRecord('${rec.key}')">删除</button>`;
      return `<div class="ops-wrap">${patrolBtn}${del}</div>`;
    }
    default: return "";
  }
}

function sumHours(list){
  return list.reduce((a,r)=>{
    if (r.isLeave) return a;
    const h = recHoursNote(r).hours;
    return a + (typeof h === "number" ? h : 0);
  }, 0);
}

function deletedCount(){
  return Object.keys(state).filter(k=>state[k].deleted).length;
}

/* 页面明细也带休假行：和导出的每人 sheet 一致，休息日上班/下班时间显示「-」，打卡列「休息」 */
function attListWithLeaves(list){
  const out = list.slice();
  if (isGuardPost()) return out;     /* 安管明细不显示休假 */
  const has = new Set(list.map(r=>`${r.staffId}|${r.date}`));
  const days = calDays();
  const staffs = filterId ? STAFF_LIST.filter(x=>x.id===filterId) : STAFF_LIST;
  staffs.forEach(st=>{
    days.forEach(d=>{
      const k = `${st.id}|${d}`;
      if (has.has(k)) return;
      if (state[k] && state[k].deleted) return;   /* 手工删掉的休息日不再出现 */
      out.push({ key:k, staffId:st.id, name:st.name, date:d, punches:[], isLeave:true });
    });
  });
  return out;
}

function renderAtt(){
  let list = records;
  if (filterId) list = list.filter(r=>r.staffId===filterId);
  list = attListWithLeaves(list);
mountTable("attScroll", personBlocksHtml(visibleCols(), list, attCell));
  document.getElementById("sumAtt").textContent = list.filter(r=>!r.isLeave).length;
  document.getElementById("sumAttHours").textContent = sumHours(list);
  const gvEl = document.getElementById("sumGuardVac");
  if (gvEl){
    const keys = Object.keys(GUARD_STAT || {});
    if (isGuardPost() && !isSimplePost() && keys.length){
      /* 巡逻岗覆盖情况：本月应设天数 / 已设 / 未设（防止漏设） */
      const allDays = calDays();
      const setDays = allDays.filter(d=>!!PATROL[d]);
      const miss = allDays.length - setDays.length;
      gvEl.hidden = false;
      gvEl.innerHTML = `巡逻岗已设定 <b>${setDays.length}</b> 天` +
                       (miss ? ` · 未设定 <b class="vac-left">${miss}</b> 天` : ` · 已全部设定`);
    } else if (isGuardPost() && keys.length){
      const need = keys.reduce((a,k)=> a + (GUARD_STAT[k].need || 0), 0);
      const cov  = keys.reduce((a,k)=> a + (GUARD_STAT[k].covered || 0), 0);
      const left = keys.reduce((a,k)=> a + (GUARD_STAT[k].vacancy || 0), 0);
      gvEl.hidden = false;
      gvEl.innerHTML = `夜班编制 <b>${GUARD_QUOTA}</b> 人 · 缺岗 <b>${need}</b> 人次 · 机动岗顶岗 <b>${cov}</b> 次` +
                       (left ? ` · 未补齐 <b class="vac-left">${left}</b> 人次` : "");
    } else {
      gvEl.hidden = true;
      gvEl.innerHTML = "";
    }
  }
  const delEl = document.getElementById("sumAttDel");
  if (delEl){
    const n = deletedCount();
    delEl.innerHTML = n ? `已删除 <b>${n}</b> 条 <button class="link-del" onclick="AC.openDelPanel()">查看恢复</button>` : "";
  }
}

function renderIssue(){
  let list = records.filter(r=>!r.isLeave && isIssue(finalStatus(r)));
  if (filterId) list = list.filter(r=>r.staffId===filterId);
mountTable("issueScroll", tableHtml(visibleCols(), toGroups(list), attCell));
  document.getElementById("sumIssue").textContent = list.length;
}

/* ---------- 休假明细 ---------- */
/* 休假清单与考勤明细同源：当天没有任何打卡（含无卡日）就是休假 */
function restList(){
  /* 双人点位：每天都有台账行，休息就是台账里标成休息的行（周日固定休息 + 手动改休息） */
  if (isSimplePost()){
    return records.filter(r=>r.isLeave)
      .filter(r=>!filterId || r.staffId === filterId)
      .map(r=>({ staffId:r.staffId, name:r.name, date:r.date, shift:r.shiftName || "早班",
                 why: r.why || "休息" }))
      .sort((a,b)=> a.date===b.date
        ? STAFF_LIST.findIndex(x=>x.id===a.staffId) - STAFF_LIST.findIndex(x=>x.id===b.staffId)
        : (a.date < b.date ? -1 : 1));
  }
  const days = calDays();
  const out = [];
  const staffs = filterId ? STAFF_LIST.filter(x=>x.id===filterId) : STAFF_LIST;
  const hasRec = new Set(records.map(r=>`${r.staffId}|${r.date}`));
  const guard = isGuardPost();
  staffs.forEach(st=>{
    const role = guard ? guardRoleOf(st.id) : "";
    days.forEach(d=>{
      const k = `${st.id}|${d}`;
      if (hasRec.has(k)) return;
      if (state[k] && state[k].deleted) return;
      if (guard){
        /* 安管三类角色都铺：夜班当晚无卡 = 缺岗，机动岗当天无记录 = 休假，白班当天无卡 = 休息。
           以前白班被整段跳过，主力安管的休假明细里只剩夜班和机动岗的人 */
        if (role === "night") out.push({ staffId:st.id, name:st.name, date:d, shift:"晚班", why:"夜班休假 → 记 1 个缺岗" });
        else if (role === "flex") out.push({ staffId:st.id, name:st.name, date:d, shift:"机动岗", why:"机动岗休假" });
        else out.push({ staffId:st.id, name:st.name, date:d, shift:"早班", why:"白班无卡（休息）" });
        return;
      }
      out.push({ staffId:st.id, name:st.name, date:d });
    });
  });
  /* 手动「添加记录」里标了休息的日子：台账里有行、不在上面补的行里，要单独补进休假明细 */
  records.forEach(r=>{
    if (!r.isLeave) return;
    if (filterId && r.staffId !== filterId) return;   /* 筛选某个人时，别把别人的休息一起带出来 */
    const k = `${r.staffId}|${r.date}`;
    if (!state[k] || !state[k].manualRow) return;
    if (out.some(o=>`${o.staffId}|${o.date}` === k)) return;
    out.push({ staffId:r.staffId, name:r.name, date:r.date, shift:r.shiftName || "", why:r.why || "手动标休息" });
  });
  return out.sort((a,b)=> a.date===b.date
    ? STAFF_LIST.findIndex(x=>x.id===a.staffId) - STAFF_LIST.findIndex(x=>x.id===b.staffId)
    : (a.date < b.date ? -1 : 1));
}
function renderLeave(){
  const box = document.getElementById("leaveScroll");
  const list = restList();
  const isGuard = isGuardPost();
  if (!list.length){
    document.getElementById("leaveScrollHead").innerHTML = "";
    box.innerHTML = `<div class="log-empty">${isGuard ? "本月没有安管休假记录（夜班 / 机动岗 / 白班）" : "本月没有休假记录"}</div>`;
  } else {
    const groups = [];
    list.forEach(l=>{
      const g = groups[groups.length-1];
      if (g && g.date === l.date) g.rows.push(l);
      else groups.push({ date:l.date, rows:[l] });
    });
    let body = "", seq = 0;
    groups.forEach(g=>{
      g.rows.forEach((l,i)=>{
        seq += 1;
        const span = i === 0 ? g.rows.length : 0;
        let cells = `<td class="mono">${seq}</td>`;
        if (span) cells += `<td class="mono merged" rowspan="${span}">${g.date}</td>`+
                           `<td class="merged" rowspan="${span}">${weekdayCN(g.date)}</td>`;
        cells += `<td><button class="name-link" onclick="AC.pickStaff('${l.staffId}')">${acEsc(l.name)}</button></td>`;
        if (isGuard){
          cells += `<td>${acEsc(l.shift || "-")}</td>`;
        }
        body += `<tr>${cells}</tr>`;
      });
    });
    const colSet = isGuard
      ? `<col style="width:70px"><col style="width:120px"><col style="width:90px"><col style="width:140px"><col style="width:90px">`
      : `<col style="width:80px"><col style="width:130px"><col style="width:100px"><col style="width:180px">`;
    const headSet = isGuard
      ? `<th>序号</th><th>日期</th><th>星期</th><th>姓名</th><th>班次</th>`
      : `<th>序号</th><th>日期</th><th>星期</th><th>姓名</th>`;
    mountTable("leaveScroll", `<table class="ledger-table" style="width:auto;min-width:0;table-layout:auto">
      <colgroup>${colSet}</colgroup>
      <thead><tr>${headSet}</tr></thead>
      <tbody>${body}</tbody></table>`);
  }
  document.getElementById("sumLeave").textContent = list.length;
  document.getElementById("sumLeaveStaff").textContent = [...new Set(list.map(l=>l.staffId))].length;
}

/* ---------- 加班行单元格 ---------- */
function otCell(ot, k, seq){
  const inp = (f, v) => `<input class="cell-in mono" value="${v}" placeholder="HH:MM:SS" `+
                       `data-k="${ot.key}" data-f="${f}" onchange="AC.onOtCell(this)">`;
  switch (k){
    case "seq": return seq;
    case "name": return `<button class="name-link" onclick="AC.pickStaff('${ot.staffId}')">${acEsc(ot.name)}</button>`;
    case "shift": return acEsc(ot.shift || CONFIG.exShift);
    case "start": return otStartTxt();
    case "end": return otGateTxt();
    case "inp": return inp("start", ot.start);
    case "outp": return inp("end", ot.end);
    case "hours": {
      const v = (typeof ot.hours === "number") ? (Math.round(ot.hours*10)/10) : ot.hours;
      const cap = (typeof ot.rawSpan === "number") ? Math.round(ot.rawSpan*10)/10 : "";
      return `<input class="cell-in num" value="${v}" placeholder="工时" data-k="${ot.key}" data-f="hours" `+
             `title="打卡时长上限 ${cap} 小时" onchange="AC.onOtCell(this)">`;
    }
    case "note": return `<input class="cell-in" value="${acEsc(ot.note || "")}" placeholder="填写备注" data-k="${ot.key}" data-f="note" onchange="AC.onOtCell(this)">`;
    case "status": return `<span class="tag tag-full">加班</span>`;
    case "ops": return `<button class="btn-mini danger" onclick="AC.removeOt('${ot.key}')">删除</button>`;
    default: return "";
  }
}


/* v1.136：加班页按人分块，与导出加班单同构 —— 日期逐行、同一人「加班工时小计」纵向合并 */
function otBlocksHtml(cols, list, cellFn, total){
  const widths = cols.map(c=>`<col style="width:${c.w}px">`).join("");
  const head = cols.map(c=>`<th>${c.label}</th>`).join("");
  const order = STAFF_LIST.map(s=>s.id);
  const ids = order.concat([...new Set(list.map(r=>r.staffId))].filter(id=>order.indexOf(id) === -1));
  let body = "", seq = 0;
  ids.forEach(id=>{
    const rs = list.filter(r=>r.staffId === id).sort((a,b)=> a.date < b.date ? -1 : (a.date > b.date ? 1 : 0));
    if (!rs.length) return;
    const sum = Math.round(rs.reduce((a,r)=> a + (r.hours || 0), 0) * 10) / 10;
    rs.forEach((row, i)=>{
      seq += 1;
      let cells = "";
      cols.forEach(c=>{
        if (c.k === "otsum"){
          if (i === 0) cells += `<td class="mono merged sum-cell" rowspan="${rs.length}">${sum}</td>`;
          return;
        }
        if (c.k === "date"){ cells += `<td class="mono">${row.date}</td>`; return; }
        if (c.k === "week"){ cells += `<td>${weekdayCN(row.date)}</td>`; return; }
        if (c.k === "post"){ cells += `<td>${acEsc(staffPostOf(row))}</td>`; return; }
        cells += `<td class="${c.cls || ""}">${cellFn(row, c.k, seq)}</td>`;
      });
      body += `<tr>${cells}</tr>`;
    });
  });
  if (!body) body = `<tr><td colspan="${cols.length}" class="log-empty">暂无加班记录</td></tr>`;
  return `<table class="ledger-table"><colgroup>${widths}</colgroup><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}

function renderOt(){
  const all = collectOvertime();
  const list = filterId ? all.filter(o=>o.staffId===filterId) : all;
  mountTable("otScroll", list.length
    ? otBlocksHtml(otVisibleCols(), list, otCell, Math.round(list.reduce((a,o)=> a + (o.hours || 0), 0) * 10) / 10)
    : `<div style="padding:28px"></div>`);
  document.getElementById("sumAuto").textContent = list.filter(o=>o.source==="auto").length;
  document.getElementById("sumManual").textContent = list.filter(o=>o.source==="manual").length;
  const elH = document.getElementById("sumOtHours");
  if (elH) elH.textContent = list.reduce((a,o)=>a + (o.hours||0), 0);
}

/* ================= 行内编辑 ================= */
function tsAt(dateStr, timeTxt){
  const p = dateStr.split("/").map(Number);
  const sec = hmsToSec(timeTxt);
  return new Date(p[0], p[1]-1, p[2], Math.floor(sec/3600), Math.floor((sec%3600)/60), sec%60);
}

function onAttCell(el){
  const key = el.dataset.k, field = el.dataset.f;
  let val = (el.value || "").trim().replace(/^次日\s*/,"");   /* 「次日 00:10」编辑时去掉前缀 */
  const st = recState(key);
  if (field === "note"){
    st.note = val;
  } else if (field === "hours"){
    if (val === "" || val === "-" || val === "－"){ st.hoursOverride = null; }
    else {
      const n = parseFloat(val);
      st.hoursOverride = isNaN(n) ? null : Math.max(0, n);
    }
  } else if (field === "punchFirst" || field === "punchLast"){
    const rec = records.find(r=>r.key===key);
    const restWord = (val === "休息" || val === "休假");
    if (restWord){
      /* 打卡列填「休息」：另一侧打卡、上下班时间、工时一起填充，不用逐个改 */
      st.manualRow = true;
      st.rest = true;
      st.punchFirst = null;
      st.punchLast = null;
      st.hoursOverride = null;
      if (rec) st.overrideStatus = null;
    } else if (!val || val === "-" || val === "－"){
      st[field] = null;
      if (st.rest === true && !st.punchFirst && !st.punchLast){
        st.rest = true;                     /* 仍按休息 */
      }
    } else {
      const t = parseTimeLoose(val);
      if (!t){ toast("时间格式请填 HH:MM:SS，7.23.12 这种也行"); render(); return; }
      st.manualRow = true;
      st[field] = t;
      if (st.rest === true) st.rest = false;   /* 手填时间即取消休息，回到出勤 */
    }
  }
  buildRecords();
  render();
  pushLog(`行内修改：${key} ${field} → ${val || "清空"}`);
}

function onOtCell(el){
  const key = el.dataset.k, field = el.dataset.f;
  const ot = collectOvertime().find(o=>o.key===key);
  if (!ot) return;
  if (field === "hours"){
    const raw = parseFloat((el.value || "").trim().replace(/[^0-9.]/g, ""));
    const cap = (typeof ot.rawSpan === "number") ? ot.rawSpan : 0;
    if (isNaN(raw) || raw <= 0){
      toast("工时请填大于 0 的数字"); render(); return;
    }
    if (raw > cap + 0.001){
      toast(`工时不能大于打卡时长（${Math.round(cap*10)/10} 小时）`);
      render(); return;
    }
    const val = Math.round(raw * 10) / 10;
    const baseKey = key.replace(/-(auto|manual-\d+)$/, "");
    const st = recState(baseKey);
    if (ot.source === "auto") st.autoOtHours = val;
    else {
      const idx = +key.split("-manual-")[1];
      if (st.manualOt[idx]) st.manualOt[idx].hoursOverride = val;
    }
    render();
    pushLog(`行内修改加班工时：${ot.name} ${ot.date} ${ot.start}~${ot.end} → ${val} 小时`);
    return;
  }
  if (field === "note"){
    const rec = records.find(r=>r.key===key.replace(/-(auto|manual-\d+)$/, ""));
    if (rec){ recState(rec.key).note = el.value.trim(); }
  } else {
    const val = (el.value || "").trim();
    const t = parseTimeLoose(val);
    if (!t){ toast("时间格式请填 HH:MM:SS，7.23.12 这种也行"); render(); return; }
    const baseKey = key.replace(/-(auto|manual-\d+)$/, "");
    const st = recState(baseKey);
    if (ot.source === "auto"){
      st.autoOtEdited = { start: field === "start" ? t : ot.start, end: field === "end" ? t : ot.end };
      /* 时段变了，之前手改的工时如果超出新打卡时长就退回自动判定 */
      const span = Math.max(0, (hmsToSec(st.autoOtEdited.end) - hmsToSec(st.autoOtEdited.start)) / 3600);
      if (st.autoOtHours != null && st.autoOtHours > span + 0.001) st.autoOtHours = null;
    } else {
      const idx = +key.split("-manual-")[1];
      const item = st.manualOt[idx];
      if (item){
        if (field === "start") item.start = t; else item.end = t;
        const span = Math.max(0, (hmsToSec(item.end) - hmsToSec(item.start)) / 3600);
        if (item.hoursOverride != null && item.hoursOverride > span + 0.001) delete item.hoursOverride;
      }
    }
  }
  render();
  pushLog(`行内修改加班：${key} ${field}`);
}

async function delRecord(key){
  if (!mtAuthGuard()) return;
  let rec = records.find(r=>r.key===key);
  if (!rec){
    const idx = key.indexOf("|");
    if (idx < 0) return;
    const st = STAFF_LIST.find(x=>x.id===key.slice(0, idx));
    if (!st) return;
    rec = { key, staffId:st.id, name:st.name, date:key.slice(idx+1) };
  }
  if (!(await mtConfirm({ title:"删除考勤记录", text:`确认删除 ${rec.name} ${rec.date} 这条考勤记录？`, ok:"删除", danger:true }))) return;
  recState(key).deleted = true;
  const stPunch = state[key] || {};
  let first = stPunch.punchFirst || "";
  let last  = stPunch.punchLast || "";
  if (rec.punches && rec.punches.length){
    const ps = rec.punches.map(parseTs).sort((a,b)=>a-b);
    if (!first) first = hms(ps[0]);
    if (!last)  last = ps.length > 1 ? hms(ps[ps.length-1]) : "";
  }
  recState(key).delInfo = { name:rec.name, date:rec.date, shift:rec.shiftName || "", inTxt:first, outTxt:last };
  if (PATROL[rec.date] === rec.staffId){ delete PATROL[rec.date]; savePatrolStore(); }
  buildRecords(); render();
  pushLog(`删除考勤记录：${rec.name} ${rec.date}`);
  toast("已删除，可在“已删除”处恢复");
}

/* ===== 已删除记录：支持单条恢复（避免删错一条要全部重来） ===== */
function deletedList(){
  return Object.keys(state).filter(k=>state[k] && state[k].deleted).map(k=>{
    const idx = k.indexOf("|");
    const staffId = idx>=0 ? k.slice(0,idx) : k;
    const date = idx>=0 ? k.slice(idx+1) : "";
    const staff = STAFF_LIST.find(x=>x.id===staffId);
    const info = state[k].delInfo || {};
    return { key:k, staffId, date, name: info.name || (staff?staff.name:staffId), shift: info.shift || "", inTxt: info.inTxt || "", outTxt: info.outTxt || "" };
  }).sort((a,b)=> a.date===b.date ? 0 : (a.date < b.date ? -1 : 1));
}
function openDelPanel(){
  renderDelList();
  openMask("delMask");
}
function renderDelList(){
  const list = deletedList();
  const box = document.getElementById("delList");
  if (!box) return;
  if (!list.length){ box.innerHTML = `<div class="log-empty">没有已删除的记录</div>`; return; }
  box.innerHTML = list.map(r=>{
    const punch = (!r.inTxt && !r.outTxt) ? "—" : `${r.inTxt || "—"} - ${r.outTxt || "—"}`;
    return `<div class="del-row">
       <span class="del-date mono">${r.date}</span>
       <span class="del-name">${acEsc(r.name)}</span>
       <span class="del-shift">${acEsc(r.shift || "-")}</span>
       <span class="del-punch mono">${punch}</span>
       <button class="btn-mini" onclick="AC.restoreOne('${r.key}')">恢复</button>
     </div>`;
  }).join("");
}
function restoreOne(key){
  if (!state[key] || !state[key].deleted) return;
  state[key].deleted = false;
  delete state[key].delInfo;
  buildRecords(); render();
  pushLog(`恢复考勤记录：${key}`);
  if (deletedList().length) renderDelList(); else closeMask("delMask");
}

function restoreDeleted(){
  if (!mtAuthGuard()) return;
  const keys = Object.keys(state).filter(k=>state[k] && state[k].deleted);
  if (!keys.length) return;
  keys.forEach(k=>{ state[k].deleted = false; delete state[k].delInfo; });
  buildRecords(); render();
  pushLog("恢复全部已删除记录");
  /* 全部恢复后列表必为空：直接关闭面板，避免残留旧行 */
  if (deletedList().length) renderDelList(); else closeMask("delMask");
}

/* ================= 列设置 ================= */
/* 这两列固定常显，不允许在页面上隐藏（导出仍完整输出） */
const LOCK_COLS = ["status", "ops"];
function openColModal(){
  const hide = CONFIG.hideCols || [];
  document.getElementById("colSetBox").innerHTML = COLS
    .filter(c=> LOCK_COLS.indexOf(c.k) === -1)
    .map(c=>
    `<label><input type="checkbox" value="${c.k}" ${hide.indexOf(c.k)===-1?"checked":""}>${c.label}</label>`
  ).join("");
  openMask("colMask");
}
function closeColModal(){ closeMask("colMask"); }
function saveColSet(){
  if (!mtAuthGuard()) return;
  const boxes = [...document.querySelectorAll("#colSetBox input")];
  const hide = boxes.filter(b=>!b.checked).map(b=>b.value);
  /* 锁定列（考勤状态 / 操作）与姓名不允许隐藏，避免整表空掉 */
  LOCK_COLS.concat(["name"]).forEach(k=>{ const i = hide.indexOf(k); if (i > -1) hide.splice(i,1); });
  CONFIG.hideCols = hide;
  saveCfgStore(); closeColModal();
  render();
  pushLog(`表头显示设置：隐藏 ${hide.length ? hide.join("、") : "无"}`);
  toast(hide.length ? `已隐藏 ${hide.length} 列` : "已显示全部列");
}

/* 加班页签所有岗位都常显：安管 / 安保负责人只做手动登记，不做自动识别 */
function syncOtEntry(){
  const tab = document.getElementById("tabOt");
  if (tab) tab.hidden = false;
}
function renderCounts(){
  syncOtEntry();
  const issueCnt = records.filter(r=>!r.isLeave && isIssue(finalStatus(r))).length;
  const otCnt = collectOvertime().length;
  document.getElementById("cntAtt").textContent   = records.length ? records.length : "";
  document.getElementById("cntIssue").textContent = issueCnt ? issueCnt : "";
  document.getElementById("cntOt").textContent    = otCnt ? otCnt : "";
  const leaveCnt = restList().length;
  document.getElementById("cntLeave").textContent = leaveCnt ? leaveCnt : "";
}

function renderLog(){
  const box = document.getElementById("logBox");
  if (!logs.length){ box.innerHTML = `<div class="log-empty">暂无操作记录</div>`; return; }
  box.innerHTML = `<div class="log-list">` + logs.map(l=>
    `<div class="log-item"><span class="time">${escapeHtml(l.time)}</span><span>${escapeHtml(l.text)}</span></div>`).join("") + `</div>`;
}
function pushLog(text){ logs.unshift({ time:nowTime(), text }); }

/* ================= 弹窗 ================= */
function openMask(id){
  const mask = document.getElementById(id);
  const dlg = mask.querySelector(".t-modal");
  mask.classList.add("is-show");
  dlg.classList.remove("is-closing");
  dlg.classList.add("is-open");
}
function closeMask(id){
  const mask = document.getElementById(id);
  const dlg = mask.querySelector(".t-modal");
  dlg.classList.remove("is-open");
  dlg.classList.add("is-closing");
  setTimeout(()=>{ mask.classList.remove("is-show"); dlg.classList.remove("is-closing"); }, 150);
}

function toast(msg, isErr){
  /* 复用全站的底部胶囊提示（window.mtToast 由前面的模块统一提供） */
  if (window.mtToast){ window.mtToast(msg, isErr); return; }
  const el = document.getElementById("acToast");
  if (!el) return;
  el.textContent = msg; el.classList.add("on");
}


/* 切换岗位后：换人员名单、按新岗位过滤打卡、清掉筛选 */
function switchRuntimeToPost(){
  STAFF_LIST = staffOf(CONFIG.post);
  filterId = null;
  if (!STAFF_LIST.length){ records = []; return; }
  applyPunchFilter();
  buildRecords();
  refreshPunchFileInfo();
}


/* ================= 页面内配置区（折叠面板） ================= */
/* 配置分组：通用 + 各岗位族（安保负责人 → 安管族 → 行政 → 保洁），自定义岗位插在自己族里 */
function acGroupKeys(){
  const out = ["common"];
  ["lead","guard","simple","admin","clean"].forEach(f=>postKeysOfFamily(f).forEach(k=>out.push(k)));
  return out;
}
const AC_SNAP = {};            /* 每组展开时的数据快照 */
let acOpenKey = null;
let acPendingAction = null;      /* 待执行的后续动作：switchGroup / switchPost / close */

function acGroupMeta(key){
  if (key === "common") return { title:"通用配置", sub:"所有岗位共用" };
  const p = CONFIG.posts[key] || POST_DEFS[key];
  const name = (p && (String(p.label || "").trim() || p.post)) || POST_DEFS[key].post;
  return { title: name + "岗位规则", sub:"仅影响该岗位" };
}
function acFields(key){
  if (key === "common") return [
    { k:"headRow", label:"表头在第几行", type:"number", half:true,
      hint:"第一行是合并大标题填 2；表头与数据从第一行开始填 1。" },
    { k:"colName", label:"姓名列表头", type:"text", half:true,
      hint:"按原始表列名匹配，留空默认「姓名」。" },
    { k:"colTime", label:"时间列表头", type:"text", half:true,
      hint:"留空默认识别「签到时间 / 打卡时间」。" },
    { k:"colSource", label:"来源列表头", type:"text", half:true,
      hint:"留空默认识别「数据来源」；无此列可留空。" },
    { k:"faceKey", label:"人脸匹配值", type:"text", half:true, ph:"人脸,指纹",
      hint:"来源列里出现这些字样的打卡，按人脸计入。可填多个，逗号 / 顿号 / 空格分隔，如 人脸,指纹。" },
    { k:"gateKey", label:"门禁匹配值", type:"text", half:true, ph:"门禁,手动签到",
      hint:"来源列里出现这些字样的打卡，按门禁处理。可填多个，逗号 / 顿号 / 空格分隔，如 门禁,手动签到。" },
    { k:"__gate", type:"gate" },
    { k:"holidays", label:"补充节假日", type:"text", stretch:true,
      hint:"只填自动算不到的日子，如 10/04,10/05；逗号、顿号或空格分隔。" },
    { k:"holidayAuto", label:"法定节假日", type:"ro", stretch:true },
    { k:"makeupAuto", label:"调休上班日", type:"ro", stretch:true }
  ];
  const p = CONFIG.posts[key] || POST_DEFS[key];
  const f = [
    { k:"label", label:"页签显示名", type:"text", half:true,
      hint:"只改页签 / 本组标题，方便区分多个同类岗位；不影响导出。" },
    { k:"post",  label:"岗位名称", type:"text", half:true,
      hint:"导出文件名、Sheet 标题、岗位列用它。" },
    { k:"shift", label:"班次名称", type:"text", half:true, short:true },
    { k:"start", label:"上班时间", type:"text", half:true, tiny:true },
    { k:"end",   label:"下班时间", type:"text", half:true, tiny:true },
    { k:"minSpanHours", label:"白班最小跨度", type:"number", half:true },
    { k:"restHours", label:"午休（小时）", type:"number", half:true }
  ];
  if (isSimpleKey(key)){
    /* 双人点位：早班 / 晚班各 1 人；周日休息；周日与 0 点后算加班；不设打卡窗口 */
    return [
      { k:"label", label:"页签显示名", type:"text", half:true,
        hint:"只改页签 / 本组标题，方便区分多个点位；不影响导出。" },
      { k:"post",  label:"岗位名称", type:"text", half:true,
        hint:"导出文件名、Sheet 标题、岗位列用它。" },
      { k:"shift", label:"班次名称", type:"text", half:true, short:true },
      { k:"start", label:"早班上班", type:"text", half:true, tiny:true },
      { k:"end",   label:"早班下班", type:"text", half:true, tiny:true },
      { k:"nightStart", label:"晚班上班", type:"text", half:true, tiny:true },
      { k:"nightEnd",   label:"晚班下班·0点", type:"text", half:true, tiny:true },
      { k:"minSpanHours", label:"最小跨度", type:"number", half:true },
      { k:"restHours", label:"午休（小时）", type:"number", half:true }
    ];
  }
  if (isGuardKey(key)){
    /* 安管（主力区 / 安管1 / 安管2 / 安管3）：早班 / 晚班分开配，晚班跨天；加班一律手动登记 */
    const g = [
      { k:"label", label:"页签显示名", type:"text", half:true,
        hint:"只改页签 / 本组标题，方便区分多个同类岗位；不影响导出。" },
      { k:"post",  label:"岗位名称", type:"text", half:true,
        hint:"导出文件名、Sheet 标题、岗位列用它。" },
      { k:"nightQuota", label:"夜班编制（人）", type:"number", half:true,
        hint:"夜班固定人数，缺岗由机动岗补齐，晚班出勤按这个数对齐。" },
      { k:"start", label:"早班上班", type:"text", half:true, tiny:true },
      { k:"end",   label:"早班下班", type:"text", half:true, tiny:true },
      { k:"nightStart", label:"晚班上班", type:"text", half:true, tiny:true },
      { k:"nightEnd",   label:"晚班下班·次日", type:"text", half:true, tiny:true },
      { k:"dayInWin", label:"早班上班卡窗", type:"text", half:true,
        hint:"06:30 之前刷脸无效；07:30 之后到岗记迟到。" },
      { k:"dayOutWin", label:"早班下班卡窗", type:"text", half:true,
        hint:"超窗即判异常。" },
      { k:"nightInWin", label:"晚班上班卡窗", type:"text", half:true,
        hint:"17:30 起刷脸都算上班卡；19:30 之后到岗记迟到。" },
      { k:"nightOutWin", label:"晚班下班卡窗·次日", type:"text", half:true,
        hint:"次日早卡窗内取最晚一张；无次日早卡时，当晚最晚一张按早退兜底。" },
      { k:"minSpanHours", label:"最小跨度", type:"number", half:true },
      { k:"restHours", label:"午休（小时）", type:"number", half:true }
    ];
    return g;
  }
  if (isLeadKey(key)){
    /* 安保负责人：固定白班，只配白班时间与打卡窗口，不参与夜班编制 / 顶岗 */
    return [
      { k:"label", label:"页签显示名", type:"text", half:true,
        hint:"只改页签 / 本组标题；不影响导出。" },
      { k:"post",  label:"岗位名称", type:"text", half:true,
        hint:"导出文件名、Sheet 标题、岗位列用它。" },
      { k:"shift", label:"班次名称", type:"text", half:true, short:true },
      { k:"start", label:"上班时间", type:"text", half:true, tiny:true },
      { k:"end",   label:"下班时间", type:"text", half:true, tiny:true },
      { k:"dayInWin", label:"上班卡窗", type:"text", half:true,
        hint:"06:30 之前刷脸无效；07:30 之后到岗记迟到。" },
      { k:"dayOutWin", label:"下班卡窗", type:"text", half:true,
        hint:"超窗即判异常。" },
      { k:"minSpanHours", label:"最小跨度", type:"number", half:true },
      { k:"restHours", label:"午休（小时）", type:"number", half:true }
    ];
  }
  if (postFamily(key) === "admin"){
    /* 行政按人员子岗位走：岗位名称不再单独配置，导出取各人的子岗位，未填回退页签显示名 */
    const postF = f.find(x=>x.k === "post");
    if (postF) f.splice(f.indexOf(postF), 1);
    const rest = f.find(x=>x.k === "restHours");
    const span = f.find(x=>x.k === "minSpanHours");
    if (rest && span){ f.splice(f.indexOf(rest),1); f.splice(f.indexOf(span),1); f.push(rest, span); }
  }
  if (p.autoOt !== false){
    f.push({ k:"otStandardHours", label:"加班起算时长", type:"number", half:true, hint:"单位小时；超过下班时间该时长后开始识别加班。" });
  }
  return f;
}
function acHolidayText(){
  const list = holidayList();
  if (!list.length) return "（当前没有数据日期）";
  const years = dataYears();
  return years.map(y=>{
    const byM = {};
    list.filter(d=>d.startsWith(y + "/")).forEach(d=>{ const m = d.slice(5,7); (byM[m] = byM[m] || []).push(d); });
    const segs = Object.keys(byM).sort().map(m=>m + "月 " + compressDates(byM[m])).join("；");
    return y + "：" + (segs || "—");
  }).join(" ／ ");
}
function acMakeupText(){
  const y = dataYears()[0];
  const plan = HOLIDAY_PLAN[y];
  if (!plan || !plan.work) return "—";
  /* work 里是 01/04 这种「月/日」，跨月不能按日号压缩，直接逐条列 */
  return plan.work.map(md=>String(md).replace("-","/")).join("、");
}
function acOtCondText(key){
  const p = CONFIG.posts[key] || POST_DEFS[key];
  if (p.autoOt === false) return "本岗位不自动识别加班，加班在「加班记录」手动登记";
  const e = String(p.end).length === 5 ? p.end + ":00" : p.end;
  const gate = secToHms(hmsToSec(e) + (Number(CONFIG.otStandardHours)||2)*3600);
  return `状态正常 + 末次打卡 > ${gate.slice(0,5)} → 识别加班（${String(p.end).slice(0,5)} 起算）`;
}
function acValues(key){
  const v = {};
  if (key === "common"){
    v.headRow = CONFIG.headRow || 1;
    v.colName = CONFIG.colName || "姓名";
    v.colTime = CONFIG.colTime || "签到时间";
    v.colSource = CONFIG.colSource || "数据来源";
    v.faceKey = CONFIG.faceKey == null ? "人脸" : CONFIG.faceKey;
    v.gateKey = CONFIG.gateKey == null ? "门禁" : CONFIG.gateKey;
    v.gateAllow = CONFIG.gateAllow === false ? "0" : "1";
    v.gatePosts = gatePostList().join(",");
    v.holidays = (CONFIG.holidays || []).join(",");
    v.holidayAuto = acHolidayText();
    v.makeupAuto = acMakeupText();
    return v;
  }
  const p = CONFIG.posts[key] || POST_DEFS[key];
  v.shift = p.shift; v.post = p.post;
  v.label = String(p.label || "").trim() || p.post;
  v.start = String(p.start).slice(0,5); v.end = String(p.end).slice(0,5);
  v.minSpanHours = p.minSpanHours; v.restHours = p.restHours;
  v.otStandardHours = CONFIG.otStandardHours || 2;
  v.otCond = acOtCondText(key);
  if (isSimpleKey(key)){
    v.nightStart = String(p.nightStart || "16:00:00").slice(0,5);
    v.nightEnd   = String(p.nightEnd   || "00:00:00").slice(0,5);
  }
  if (isGuardKey(key) && !isSimpleKey(key)){
    v.nightStart = String(p.nightStart || "19:30:00").slice(0,5);
    v.nightEnd   = String(p.nightEnd   || "07:30:00").slice(0,5);
    v.nightQuota = p.nightQuota != null ? p.nightQuota : 5;
    v.dayInWin    = p.dayInWin    || "06:30~07:30";
    v.dayOutWin   = p.dayOutWin   || "19:30~23:30";
    v.nightInWin  = p.nightInWin  || "17:30~19:30";
    v.nightOutWin = p.nightOutWin || "00:00~09:30";
  }
  if (key === "lead"){
    v.dayInWin  = p.dayInWin  || "06:30~07:30";
    v.dayOutWin = p.dayOutWin || "19:30~23:30";
  }
  const fam = postFamily(key);
  if (BASE_POSTS.indexOf(key) < 0){
    /* 自定义岗位：名单存在自己的 postStaff 里，只存自己填的人 */
    const src = (CONFIG.postStaff && CONFIG.postStaff[key]) || [];
    v.staff = src.map(x=>{
      if (fam === "admin") return x.name + "|" + (x.post || "");
      if (fam === "guard" || fam === "simple") return x.name + "|" + (x.role || "day");
      return x.name;
    }).join("\n");
  }
  else if (fam === "clean") v.staff = (CONFIG.cleanNames || []).join("\n");
  else if (fam === "lead")  v.staff = (CONFIG.leadNames || []).join("\n");
  else if (fam === "admin") v.staff = (CONFIG.adminStaff || []).map(x=>x.name + "|" + (x.post || "")).join("\n");
  else if (isGuardKey(key)){
    const src = (key === "guard") ? (CONFIG.guardStaff || [])
                                  : ((CONFIG.guardStaffSets && CONFIG.guardStaffSets[key]) || []);
    v.staff = src.map(x=>x.name + "|" + (x.role || "day")).join("\n");
  }
  return v;
}
/* v1.228：原有 acEsc 只处理 & " <，这里补上 > ；姓名/岗位名来自管理员配置且云端共享，
   凡是拼进 innerHTML 的位置都必须过它，不能只在下拉框里做 */
function acEsc(v){ return String(v == null ? "" : v).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;"); }

/* ============ 岗位在编人员清单（保洁 / 行政） ============ */
/* clean 草稿：姓名数组；admin 草稿：{ name, post } 数组（post 为手填子岗位） */
let acStaffDraft = { clean: [], admin: [], lead: [], guard: [], g1: [], g2: [], g3: [] };
/* 按岗位类型从 CONFIG 生成人员草稿（保洁/安保负责人是姓名数组，行政带子岗位，安管带角色） */
function buildStaffDraft(){
  const d = {};
  postKeys().forEach(k=>{
    const fam = postFamily(k);
    if (BASE_POSTS.indexOf(k) < 0){
      d[k] = ((CONFIG.postStaff && CONFIG.postStaff[k]) || []).map(x=>({ name:x.name, role:x.role || "", post:x.post || "" }));
      return;
    }
    if (fam === "clean") d[k] = (CONFIG.cleanNames || []).slice();
    else if (fam === "lead") d[k] = (CONFIG.leadNames || []).slice();
    else if (fam === "admin") d[k] = (CONFIG.adminStaff || []).map(x=>({ name:x.name, post:x.post || "" }));
    else if (isGuardKey(k)){
      const src = (k === "guard") ? (CONFIG.guardStaff || [])
                                  : ((CONFIG.guardStaffSets && CONFIG.guardStaffSets[k]) || []);
      d[k] = src.map(x=>({ name:x.name, role:x.role || "day" }));
    }
  });
  return d;
}
function acStaffDraftOf(key){ return acStaffDraft[key] || (acStaffDraft[key] = []); }
function acStaffParse(key, str){
  const lines = String(str || "").split("\n").map(s=>s.trim()).filter(Boolean);
  if (isGuardKey(key)){
    return lines.map(line=>{
      const parts = line.split("|");
      const name = (parts[0] || "").trim();
      const role = (parts[1] || "").trim();
      return { name, role: (role === "night" || role === "flex") ? role : "day" };
    }).filter(x=>x.name);
  }
  if (postFamily(key) === "admin"){
    return lines.map(line=>{
      const parts = line.split("|");
      const name = (parts[0] || "").trim();
      const post = (parts[1] || "").trim();
      return { name, post };
    }).filter(x=>x.name);
  }
  return lines;
}
function acStaffSerialize(key){
  const d = acStaffDraftOf(key);
  if (postFamily(key) === "admin") return d.map(x=>x.name + "|" + (x.post || "")).join("\n");
  if (isGuardKey(key)) return d.map(x=>x.name + "|" + (x.role || "day")).join("\n");
  return d.join("\n");
}
function acStaffChipHtml(key){
  const d = acStaffDraftOf(key);
  if (!d.length) return `<span class="ac-staff-empty">暂无人员</span>`;
  return d.map((x,i)=>{
    const name = typeof x === "string" ? x : x.name;
    const post = typeof x === "string" ? "" : (x.post || "");
    let role = (typeof x === "string" || !x.role) ? "" : (GUARD_ROLE_LABEL[x.role] || "");
    if (isSimpleKey(key)){ role = x.role === "night" ? "晚班" : (x.role === "day" ? "早班" : ""); }
    const postTag = (role || post) ? `<span class="ac-staff-post">${acEsc(role || post)}</span>` : "";
    return `<span class="ac-staff-chip">${acEsc(name)}${postTag}<i class="ac-staff-x" onclick="AC.acStaffRemove('${key}',${i})">×</i></span>`;
  }).join("");
}
function acStaffBlockHtml(key){
  const d = acStaffDraftOf(key);
  const postInput = postFamily(key) === "admin"
    ? `<input type="text" id="acStaffPost_${key}" placeholder="岗位（手填）" onkeydown="if(event.key==='Enter'){event.preventDefault();acStaffAdd('${key}')}">`
    : (isSimpleKey(key)
      ? `<select id="acStaffRole_${key}"><option value="day">早班</option><option value="night">晚班</option></select>`
      : (isGuardKey(key)
        ? `<select id="acStaffRole_${key}"><option value="day">白班</option><option value="night">夜班</option><option value="flex">机动岗</option></select>`
        : ""));
  return `<div class="ac-staff">
      <div class="ac-staff-head">在编人员清单<span class="ac-staff-num" id="acStaffNum_${key}">${d.length} 人</span></div>
      <div class="ac-staff-chips" id="acStaffChips_${key}">${acStaffChipHtml(key)}</div>
      <div class="ac-staff-add">
        <input type="text" id="acStaffInput_${key}" placeholder="输入姓名，回车添加" onkeydown="if(event.key==='Enter'){event.preventDefault();acStaffAdd('${key}')}">
        ${postInput}
        <button class="btn-mini" onclick="AC.acStaffAdd('${key}')">添加</button>
      </div>
    </div>`;
}
function acStaffRender(key){
  const box = document.getElementById(`acStaffChips_${key}`);
  if (box) box.innerHTML = acStaffChipHtml(key);
  const num = document.getElementById(`acStaffNum_${key}`);
  if (num) num.textContent = acStaffDraftOf(key).length + " 人";
}
function acStaffAdd(key){
  if (!mtAuthGuard()) return;
  const inp = document.getElementById(`acStaffInput_${key}`);
  if (!inp) return;
  const raw = String(inp.value || "").split(/[\s,，、;；]+/).map(s=>s.trim()).filter(Boolean);
  if (!raw.length){ inp.focus(); return; }
  const d = acStaffDraftOf(key);
  let added = 0;
  if (postFamily(key) === "admin"){
    const postInp = document.getElementById(`acStaffPost_${key}`);
    const post = (postInp ? postInp.value : "").trim();
    raw.forEach(name=>{
      if (d.some(x=>x.name === name)) return;
      d.push({ name, post }); added++;
    });
    if (postInp) postInp.value = "";
  } else if (isGuardKey(key)){
    const roleInp = document.getElementById(`acStaffRole_${key}`);
    const role = (roleInp ? roleInp.value : "day") || "day";
    raw.forEach(name=>{
      if (d.some(x=>x.name === name)) return;
      d.push({ name, role }); added++;
    });
  } else {
    raw.forEach(name=>{
      if (d.indexOf(name) > -1) return;
      d.push(name); added++;
    });
  }
  inp.value = "";
  acStaffRender(key);
  if (!added) toast("该人员在名单中");
  inp.focus();
}
function acStaffRemove(key, i){
  if (!mtAuthGuard()) return;
  acStaffDraftOf(key).splice(i, 1);
  acStaffRender(key);
}
/* 门禁放行：开关行 + 折叠子面板（岗位白名单） */
function acGateBlockHtml(snap){
  const on = !(String(snap.gateAllow) === "0" || snap.gateAllow === false);
  const posts = snap.gatePosts == null ? "" : String(snap.gatePosts);
  return `<div class="switch-row" id="acGateRow">
      <div class="txt">
        <div class="t">门禁放行</div>
        <div class="d">白名单内岗位的门禁打卡同等算数；其余岗位门禁直接忽略，不进入异常清单。</div>
      </div>
      <div class="switch${on?" on":""}" id="acGateSwitch" role="switch" tabindex="0" aria-checked="${on?"true":"false"}"
           onclick="AC.acGateToggle(event)" onkeydown="AC.acGateKey(event)"></div>
      <input type="hidden" data-f="gateAllow" value="${on?"1":"0"}">
    </div>
    <div class="ac-subpanel${on?" open":""}" id="acGatePanel"><div class="ac-subpanel-inner"><div class="ac-subpanel-body">
      <div class="ac-row stretch">
        <label>门禁岗位白名单</label>
        <input type="text" data-f="gatePosts" value="${acEsc(posts)}" placeholder="如 安管4,安管2">
      </div>
      <div class="ac-sub-hint">逗号分隔，岗位名或页签名均可（须与配置一致）；留空则忽略全部门禁打卡。</div>
    </div></div></div>`;
}
/* 开关与隐藏值 / 子面板状态同步（取消编辑时也要把视觉还原） */
function acGateSync(){
  const sw = document.getElementById("acGateSwitch");
  if (!sw) return;
  const inp = sw.parentElement.querySelector('[data-f="gateAllow"]');
  const on = !(inp && String(inp.value) === "0");
  sw.classList.toggle("on", on);
  sw.setAttribute("aria-checked", on ? "true" : "false");
  const panel = document.getElementById("acGatePanel");
  if (panel) panel.classList.toggle("open", on);
}
function acGateToggle(e){
  if (e) e.stopPropagation();
  const sw = document.getElementById("acGateSwitch");
  if (!sw) return;
  const on = !sw.classList.contains("on");
  sw.classList.toggle("on", on);
  sw.setAttribute("aria-checked", on ? "true" : "false");
  const inp = sw.parentElement.querySelector('[data-f="gateAllow"]');
  if (inp) inp.value = on ? "1" : "0";
  const panel = document.getElementById("acGatePanel");
  if (panel) panel.classList.toggle("open", on);
}
function acGateKey(e){
  if (!e) return;
  if (e.key === "Enter" || e.key === " "){ e.preventDefault(); acGateToggle(e); }
}
function acRender(){
  const box = document.getElementById("acAccordion");
  if (!box) return;
  box.innerHTML = acGroupKeys().map(key=>{
    const meta = acGroupMeta(key);
    const snap = AC_SNAP[key] || (AC_SNAP[key] = acValues(key));
    const parts = []; const half = [];
    acFields(key).forEach(f=>{
      if (f.type === "gate"){
        if (half.length){ parts.push(`<div class="ac-pair">${half.join("")}</div>`); half.length = 0; }
        parts.push(acGateBlockHtml(snap));
        return;
      }
      const v = snap[f.k];
      let ctl;
      if (f.type === "select"){
        ctl = `<select data-f="${f.k}">${f.options.map(o=>`<option value="${o[0]}"${v===o[0]?" selected":""}>${o[1]}</option>`).join("")}</select>`;
      } else if (f.type === "ro"){
        ctl = `<input class="ro" readonly data-f="${f.k}" value="${acEsc(v)}">`;
      } else if (f.type === "number"){
        ctl = `<input type="number" step="0.5" min="0" data-f="${f.k}" value="${acEsc(v)}">`;
      } else {
        ctl = `<input type="text" data-f="${f.k}" value="${acEsc(v)}"${f.ph?` placeholder="${acEsc(f.ph)}"`:""}>`;
      }
      /* 小字说明不再排版（会打乱左右两列对齐），改成鼠标悬停提示保留信息 */
      const tipAttr = f.hint ? ` title="${acEsc(f.hint)}"` : "";
      const row = `<div class="ac-row${f.stretch ? " stretch" : ""}${f.short ? " short" : ""}${f.tiny ? " tiny" : ""}"${tipAttr}><label>${f.label}</label>${ctl}</div>`;
      if (f.half){
        half.push(row);
        if (half.length === 2){ parts.push(`<div class="ac-pair">${half.join("")}</div>`); half.length = 0; }
      } else {
        if (half.length){ parts.push(`<div class="ac-pair">${half.join("")}</div>`); half.length = 0; }
        parts.push(row);
      }
    });
    if (half.length) parts.push(`<div class="ac-pair">${half.join("")}</div>`);
    const fields = parts.join("");
    return `<div class="ac-item${acOpenKey===key?" open":""}" data-key="${key}">
      <div class="ac-head" onclick="AC.acToggle('${key}')">
        <span class="ac-title">${meta.title}<span class="ac-sub">${meta.sub}</span></span>
        <span class="ac-right">
          <span class="ac-saved" id="acSaved_${key}">已保存</span>
          ${isCustomPost(key) ? `<button class="btn-mini danger" onclick="event.stopPropagation();AC.acDeletePost('${key}')">删除</button>` : ""}
          <span class="ac-arrow">▾</span>
        </span>
      </div>
      <div class="ac-panel"><div class="ac-panel-inner"><div class="ac-body">
        ${(key !== "common") ? acStaffBlockHtml(key) : ""}
        ${fields}
        <div class="ac-actions">
          <button class="btn-mini" onclick="AC.acCancel('${key}')">取消</button>
          <button class="btn-mini primary" onclick="AC.acSave('${key}')">保存</button>
        </div>
      </div></div></div>
    </div>`;
  }).join("");
  acRenderChips();
}
async function acDeletePost(key){
  if (!mtAuthGuard()) return;
  if (!isCustomPost(key)){ toast("基础岗位不能删除"); return; }
  const name = postTabLabelOf(key);
  if (!(await mtConfirm({ title:"删除岗位", text:`确认删除「${name}」？该岗位的规则与人员名单都会一并移除，不可恢复。`, ok:"删除", danger:true }))) return;
  delete CONFIG.posts[key];
  CONFIG.postsOrder = CONFIG.postsOrder.filter(k=>k!==key);
  if (CONFIG.postStaff) delete CONFIG.postStaff[key];
  if (CONFIG.guardStaffSets) delete CONFIG.guardStaffSets[key];
  delete POST_STAFF[key];
  delete acStaffDraft[key];
  if (AC_SNAP[key]) delete AC_SNAP[key];
  if (CONFIG.post === key){
    CONFIG.post = "clean";
  }
  /* v1.228：本机偏好指向的就是这个被删岗位，一并清掉 */
  try { if (typeof mtAttPostPref === "function" && mtAttPostPref() === key && typeof mtAttSetPostPref === "function") mtAttSetPostPref(""); } catch(e){}
  applyPost();
  STAFF_LIST = staffOf(CONFIG.post);
  saveCfgStore();
  if (acOpenKey === key) acOpenKey = null;
  switchRuntimeToPost();
  rebuildAll(); render(); updateSub();
  acRender(); renderPostBar();
  pushLog(`已删除岗位：${name}`);
  toast(`已删除「${name}」`);
}
function acRenderChips(){
  /* 岗位切换已移到页面一级页签（保洁 / 行政 / 安保负责人 / 安管岗），配置弹窗内不再重复 */
  return;
}
/* 页面一级岗位页签：保洁 / 行政 / 安保负责人 / 安管岗 */
function renderPostBar(){
  const wrap = document.getElementById("postBarWrap");
  const box  = document.getElementById("postBar");
  if (!wrap || !box) return;
  /* 岗位切换栏常驻（解析前也要能切岗位），但只在登录后显示：
     岗位名与在编名单属于内部信息，未登录时一律收起，避免打开页面就暴露 */
  const signedIn = (typeof mtUid !== "undefined") && !!mtUid;
  wrap.hidden = !signedIn || !postKeys().some(k=>postHasStaff(k));
  box.innerHTML = postKeys().filter(k=>postHasStaff(k)).map(k=>
    `<button class="post-chip${CONFIG.post===k?" on":""}" ${CONFIG.post===k?"disabled":""} onclick="AC.pageSwitchPost('${k}')">${acEsc(postTabLabelOf(k))}</button>`
  ).join("");
}
function pageSwitchPost(key){
  if (key === CONFIG.post) return;
  if (!postHasStaff(key)){ toast("该岗位还没有人员，先去配置添加"); return; }
  acDoSwitchPost(key);
  renderPostBar();
}

function acOpenPanel(){
  if (!mtAuthGuard()) return;
  if (!mtIsAttAdmin()){ mtToast("仅管理员可改考勤配置"); return; }
  acOpenKey = null;
  acStaffDraft = buildStaffDraft();
  acGroupKeys().forEach(k=>{ AC_SNAP[k] = acValues(k); });
  acRender();
  openMask("cfgPanelMask");
  try { var _u = document.getElementById("acUidVal"); if (_u) _u.textContent = mtUid || "未登录"; } catch(e){}
}
/* 关闭弹窗：当前面板有未保存改动 → 先问「保存/取消」 */
function acClosePanel(){
  if (acOpenKey && acDirty(acOpenKey)){
    acPendingAction = { type:"close" };
    acAskConfirm(acOpenKey);
    return;
  }
  closeMask("cfgPanelMask");
}
/* 顶部按钮切换生效岗位：同样先处理未保存改动 */
function acDoSwitchPost(key){
  if (!mtAuthGuard()) return;
  if (!postHasStaff(key)){ toast("该岗位还没有人员，先去配置添加"); return; }
  CONFIG.post = key;
  applyPost();
  _holidayCache = { y:null, off:null, work:null };
  /* v1.228：切岗位是本机偏好，只落本机 + 记住偏好，不再推云覆盖共享配置 */
  saveCfgLocal();
  try { if (typeof mtAttSetPostPref === "function") mtAttSetPostPref(key); } catch(e){};
  switchRuntimeToPost();
  if (parsed){ parsed = false; parseLedger(true); } else { rebuildAll(); render(); }
  updateSub();
  acRenderChips();
  acStaffDraft = buildStaffDraft();
  acGroupKeys().forEach(k=>{ AC_SNAP[k] = acValues(k); });
  const postLab = postTabLabelOf(CONFIG.post);
  pushLog(`切换生效岗位：${postLab}`);
  /* 切换 + 自动解析合并成一条提示，避免两条轻提示叠在一起 */
  toast(records.length ? `已切换，${records.length} 条记录` : "已切换，暂无打卡");
  renderPostBar();
}
function acRead(key){
  const item = document.querySelector(`.ac-item[data-key="${key}"]`);
  const v = {};
  if (!item) return v;
  item.querySelectorAll("[data-f]").forEach(el=>{ v[el.dataset.f] = (el.value || "").trim(); });
  if (key !== "common") v.staff = acStaffSerialize(key);
  return v;
}
function acDirty(key){
  const item = document.querySelector(`.ac-item[data-key="${key}"]`);
  if (!item) return false;
  const cur = acRead(key), snap = AC_SNAP[key] || {};
  return Object.keys(cur).some(k=>{
    const a = String(cur[k]), b = String(snap[k] == null ? "" : snap[k]);
    return a !== b;
  });
}
function acSetOpen(key){
  acOpenKey = key;
  document.querySelectorAll(".ac-item").forEach(el=>el.classList.toggle("open", el.dataset.key === key));
}
function acToggle(key){
  if (acOpenKey === key){
    /* 收起前同样要处理未保存改动，避免静默丢失 */
    if (acDirty(key)){
      acPendingAction = { type:"collapse" };
      acAskConfirm(key);
      return;
    }
    acSetOpen(null);
    return;
  }
  if (acOpenKey && acDirty(acOpenKey)){
    acPendingAction = { type:"switchGroup", target:key };
    acAskConfirm(acOpenKey);
    return;
  }
  if (!AC_SNAP[key]) AC_SNAP[key] = acValues(key);
  acSetOpen(key);
}
function acAskConfirm(key){
  const tip = document.getElementById("acConfirmTip");
  if (tip){
    const act = acPendingAction || {};
    const after = act.type === "close" ? "关闭配置窗口" :
                  act.type === "collapse" ? "收起该分组" :
                  (act.type === "switchPost" ? `切换到「${postTabLabelOf(act.target)}」` : "切换分组");
    tip.textContent = `「${acGroupMeta(key).title}」有未保存的修改，是否保存后再${after}？`;
  }
  openMask("acConfirmMask");
}
function acConfirmCancel(){
  closeMask("acConfirmMask");
  acPendingAction = null;
}
function acConfirmSave(){
  if (!mtAuthGuard()) return;
  const from = acOpenKey, act = acPendingAction || {};
  acPendingAction = null;
  closeMask("acConfirmMask");
  if (!from) return;
  if (!acSave(from, true)) return;               /* 校验失败：留在原面板，动作取消 */
  if (act.type === "switchGroup" && act.target){
    if (!AC_SNAP[act.target]) AC_SNAP[act.target] = acValues(act.target);
    acSetOpen(act.target);
  } else if (act.type === "collapse"){
    acSetOpen(null);
    acRender();
  } else if (act.type === "switchPost" && act.target){
    acSetOpen(null);
    acRender();
    acDoSwitchPost(act.target);
  } else {
    acSetOpen(null);
    acRender();
    closeMask("cfgPanelMask");
  }
}
function acCancel(key){
  const item = document.querySelector(`.ac-item[data-key="${key}"]`);
  if (key !== "common"){
    acStaffDraft[key] = acStaffParse(key, (AC_SNAP[key] && AC_SNAP[key].staff) || "");
    acStaffRender(key);
  }
  if (item){
    const snap = AC_SNAP[key] || acValues(key);
    item.querySelectorAll("[data-f]").forEach(el=>{
      el.value = snap[el.dataset.f] == null ? "" : String(snap[el.dataset.f]);
    });
    if (key === "common") acGateSync();
  }
  /* 取消 = 丢弃草稿并收起本组面板 */
  acSetOpen(null);
}
function acSave(key, noCollapse){
  var acSingleWarn = false;
  if (!mtIsAttAdmin()){ mtToast("仅管理员可改考勤配置"); return false; }
  const v = acRead(key);
  if (key === "common"){
    const hr = parseInt(v.headRow, 10);
    if (!(hr >= 1)){ toast("表头行号填 ≥1 的整数"); return false; }
    CONFIG.headRow = hr;
    CONFIG.colName = (v.colName || "").trim();
    CONFIG.colTime = (v.colTime || "").trim();
    CONFIG.colSource = (v.colSource || "").trim();
    CONFIG.faceKey = (v.faceKey || "人脸").trim();
    CONFIG.gateKey = (v.gateKey || "门禁").trim();
    CONFIG.gateAllow = String(v.gateAllow) !== "0";
    const gateList = String(v.gatePosts || "").split(/[,，、;；\s]+/).map(x=>x.trim()).filter(Boolean);
    /* 白名单按岗位名称精确匹配：写错一个词就等于没配，这里先校验再存 */
    const badGate = gateList.filter(function(nm){
      return !postKeys().some(function(k){
        const pp = CONFIG.posts[k] || POST_DEFS[k] || {};
        return [pp.post, pp.label, k].map(x=>String(x == null ? "" : x).trim()).indexOf(nm) > -1;
      });
    });
    if (badGate.length){
      toast("白名单缺岗位：" + badGate.join("、"));
      return false;
    }
    CONFIG.gatePosts = gateList;
    CONFIG.holidays = String(v.holidays || "").split(/[,，、;；\s]+/).map(x=>x.trim()).filter(Boolean);
  } else {
    const fam = postFamily(key);
    const base = CONFIG.posts[key] || POST_DEFS[key] || {};
    const start = normHHMM(v.start), end = normHHMM(v.end);
    const span = parseFloat(v.minSpanHours), rest = parseFloat(v.restHours);
    if (!start || !end){ toast("上下班时间填 HH:MM（09:00）"); return false; }
    if (!(span > 0)){ toast("白班最小跨度要填大于 0 的数字"); return false; }
    if (!(rest >= 0)){ toast("午休扣除要填不小于 0 的数字"); return false; }
    if ((fam === "clean" || fam === "admin") && base.autoOt !== false){
      const ot = parseFloat(v.otStandardHours);
      if (!(ot > 0)){ toast("加班起算时长要填大于 0 的数字"); return false; }
      CONFIG.otStandardHours = ot;
    }
    let extra = {};
    if (fam === "lead"){
      const badWin = ["dayInWin","dayOutWin"].filter(k2=>!parseWinTxt(v[k2]));
      if (badWin.length){ toast("打卡窗口填 06:30~07:30（两个都填）"); return false; }
      extra = { dayInWin:parseWinTxt(v.dayInWin).txt, dayOutWin:parseWinTxt(v.dayOutWin).txt };
    }
    if (fam === "simple"){
      const nStart = normHHMM(v.nightStart), nEnd = normHHMM(v.nightEnd);
      if (!nStart || !nEnd){ toast("晚班时间填 HH:MM（16:00 / 00:00）"); return false; }
      extra = { nightStart:nStart, nightEnd:nEnd, simple:true, nightQuota:2 };
    }
    if (fam === "guard"){
      const nStart = normHHMM(v.nightStart), nEnd = normHHMM(v.nightEnd);
      if (!nStart || !nEnd){ toast("晚班时间填 HH:MM（19:30 / 07:30）"); return false; }
      const wKeys = ["dayInWin","dayOutWin","nightInWin","nightOutWin"];
      const badWin = wKeys.filter(k2=>!parseWinTxt(v[k2]));
      if (badWin.length){ toast("打卡窗口填 06:30~07:30（四个都填）"); return false; }
      const quota = parseInt(v.nightQuota, 10);
      if (!(quota > 0)){ toast("夜班编制人数要填大于 0 的整数"); return false; }
      extra = {
        nightStart:nStart, nightEnd:nEnd, nightQuota:quota,
        dayInWin:    parseWinTxt(v.dayInWin).txt,
        dayOutWin:   parseWinTxt(v.dayOutWin).txt,
        nightInWin:  parseWinTxt(v.nightInWin).txt,
        nightOutWin: parseWinTxt(v.nightOutWin).txt
      };
    }
    const newPostName = (v.post || "").trim() || (base.post || "");
    const newLabel = (v.label || "").trim() || newPostName;
    const dup = postKeys().filter(k2=>k2 !== key)
      .some(k2=>{ const q = CONFIG.posts[k2] || POST_DEFS[k2] || {};
                  return (String(q.label || "").trim() || q.post || "").trim() === newLabel; });
    if (dup){ toast(`页签名称「${newLabel}」已被其它岗位占用，换一个`); return false; }
    CONFIG.posts[key] = Object.assign({}, base, extra, {
      family: fam,
      shift: (v.shift || "").trim() || (base.shift || "白班"),
      label: newLabel,
      post:  newPostName,
      start, end, minSpanHours: span, restHours: rest
    });

    /* ---- 人员清单：按族解析，自定义岗位只写自己的 postStaff ---- */
    const isCustom = BASE_POSTS.indexOf(key) < 0;
    if (fam === "clean" || fam === "lead"){
      const seen = new Set();
      const names = String(v.staff || "").split("\n").map(x=>x.trim()).filter(Boolean)
        .filter(n=>{ if (seen.has(n)) return false; seen.add(n); return true; });
      if (!names.length){ toast("人员名单至少留 1 人"); return false; }
      if (isCustom){
        CONFIG.postStaff[key] = names.map(n=>({ name:n, role:"", post:"" }));
      } else if (fam === "clean"){
        CONFIG.cleanNames = names.slice();
        POST_STAFF.clean = names.map((n,i)=>({ id:"s"+(i+1), name:n }));
      } else {
        CONFIG.leadNames = names.slice();
        POST_STAFF.lead = names.map((n,i)=>({ id:"L"+(i+1), name:n }));
      }
      acStaffDraft[key] = names.slice();
    } else if (fam === "admin"){
      const seen = new Set();
      const list = acStaffParse(key, v.staff).filter(x=>{ if (seen.has(x.name)) return false; seen.add(x.name); return true; });
      if (!list.length){ toast("人员名单至少留 1 人"); return false; }
      if (isCustom){
        CONFIG.postStaff[key] = list.map(x=>({ name:x.name, role:"", post:x.post || "" }));
      } else {
        CONFIG.adminStaff = list.map(x=>({ name:x.name, post:x.post || "" }));
        POST_STAFF.admin = list.map((x,i)=>({ id:"a"+(i+1), name:x.name, post:x.post || "" }));
      }
      acStaffDraft[key] = list.map(x=>({ name:x.name, post:x.post || "" }));
    } else {
      const seen = new Set();
      const list = acStaffParse(key, v.staff).filter(x=>{ if (seen.has(x.name)) return false; seen.add(x.name); return true; });
      if (!list.length){ toast("人员名单至少留 1 人"); return false; }
      if (!isSimpleKey(key) && !list.some(x=>x.role === "night")){ toast("安管至少要有 1 名夜班人员"); return false; }
      const norm = list.map(x=>({ name:x.name, role:x.role || "day" }));
      if (isSimpleKey(key) && !norm.some(x=>x.role === "night")) acSingleWarn = true;
      if (isCustom){
        CONFIG.postStaff[key] = norm.map(x=>({ name:x.name, role:x.role, post:"" }));
      } else if (key === "guard"){
        CONFIG.guardStaff = norm;
        POST_STAFF.guard = norm.map((x,i)=>({ id:"guard"+(i+1), name:x.name, role:x.role }));
      } else {
        CONFIG.guardStaffSets = CONFIG.guardStaffSets || {};
        CONFIG.guardStaffSets[key] = norm;
      }
      acStaffDraft[key] = norm.map(x=>({ name:x.name, role:x.role }));
    }
    /* 自定义岗位：编号按岗位键前缀隔离，重建本岗位人员索引 */
    if (isCustom){
      const src = CONFIG.postStaff[key] || [];
      POST_STAFF[key] = src.map((x,i)=>({ id:key+(i+1), name:x.name, role:x.role || "", post:x.post || "" }));
    }
  }
  saveCfgStore();
  AC_SNAP[key] = acValues(key);
  if (noCollapse) acRender();      /* 立即刷新本组标题（岗位名可能已改） */
  const saved = document.getElementById("acSaved_" + key);
  if (saved){
    saved.classList.add("on");
    setTimeout(()=>saved.classList.remove("on"), 1400);
  }
  renderPostBar();                      /* 岗位名可能改了：页签文字立即同步 */
  const affectsView = (key === "common") || (key === CONFIG.post);
  if (affectsView){
    STAFF_LIST = staffOf(CONFIG.post);
    applyPost();
    _holidayCache = { y:null, off:null, work:null };
    applyPunchFilter();
    /* 保存配置后的重算属于内部刷新：不再弹「解析完成」，只保留后面的「配置已保存」 */
    if (parsed){ parsed = false; parseLedger(true); } else { rebuildAll(); render(); }
    updateSub();
  }
  pushLog(`配置已保存：${key === "common" ? "通用配置" : acGroupMeta(key).title}`);
  if (!noCollapse){
    setTimeout(()=>{
      acSetOpen(null);
    toast(acSingleWarn ? "已保存（单人值守，不生成晚班）" : "配置已保存");
    }, 1200);
  }
  return true;
}

/* ================= 考勤编辑 ================= */
/* ================= 加班编辑 / 新增 ================= */
let otEditKey = null;

/* ===== 手动添加：班次选择（仅安管岗 / 安管1/2/3 这类岗位显示） ===== */
function shiftChoices(){
  if (!isGuardKey(CONFIG.post) || isLeadKey(CONFIG.post)) return [];
  const p = (CONFIG.posts && CONFIG.posts[CONFIG.post]) || POST_DEFS[CONFIG.post] || {};
  return [
    { key:"day",   name:"早班", start: hh6(p.start || "07:30:00"), end: hh6(p.end || "19:30:00") },
    { key:"night", name:"晚班", start: hh6(p.nightStart || "19:30:00"), end: hh6(p.nightEnd || "07:30:00") }
  ];
}
function defaultShiftNameFor(staffId){
  const ch = shiftChoices();
  if (!ch.length) return "";
  if (guardRoleOf(staffId) === "night") return "晚班";
  return ch[0].name;
}
function renderShiftPicker(prefix, defName){
  const sel = document.getElementById(prefix + "Shift");
  const row = document.getElementById(prefix + "ShiftRow");
  if (!sel || !row) return;
  const ch = shiftChoices();
  if (!ch.length){ row.hidden = true; sel.innerHTML = ""; return; }
  row.hidden = false;
  sel.innerHTML = "";
  ch.forEach(function(s2){
    sel.appendChild(new Option(s2.name + "（" + s2.start.slice(0,5) + "–" + s2.end.slice(0,5) + "）", s2.key));
  });
  const i = ch.findIndex(s=>s.name === defName);
  sel.value = ch[Math.max(0, i)].key;
}
function curShift(prefix){
  const sel = document.getElementById(prefix + "Shift");
  if (!sel || !sel.value) return null;
  const ch = shiftChoices();
  return ch.find(s=>s.key === sel.value) || ch[0] || null;
}
function onRecShiftChange(){
  const sh = curShift("rec");
  if (!sh) return;
  fillRecFromPunch();
}
function onOtShiftChange(){
  const sh = curShift("ot");
  const hint = document.getElementById("otPunchHint");
  if (sh && hint) hint.textContent = `按「${sh.name}」登记，加班起止按实际填写`;
}
function onRecStaffChange(){
  const staffId = document.getElementById("recStaff").value;
  renderShiftPicker("rec", defaultShiftNameFor(staffId));
  fillRecFromPunch();
}
function onOtStaffChange(){
  const staffId = document.getElementById("otStaff").value;
  renderShiftPicker("ot", defaultShiftNameFor(staffId));
  fillOtFromPunch();
}

function openOtModal(key){
  otEditKey = key || null;
  const sel = document.getElementById("otStaff");
  sel.innerHTML = "";
  STAFF_LIST.forEach(function(p){
    const role = (isGuardPost() && p.role) ? "（" + (GUARD_ROLE_LABEL[p.role] || "") + "）" : "";
    sel.appendChild(new Option(p.name + role, p.id));
  });
  const dateInput = document.getElementById("otDate");

  if (key){
    const ot = collectOvertime().find(o=>o.key===key);
    if (!ot) return;
    document.getElementById("otModalTitle").textContent = "编辑加班记录";
    sel.value = ot.staffId;
    dateInput.value = ot.date;
    document.getElementById("otStart").value = ot.start;
    document.getElementById("otEnd").value = ot.end;
    renderShiftPicker("ot", ot.shift || defaultShiftNameFor(ot.staffId));

  } else {
    document.getElementById("otModalTitle").textContent = "新增加班";
    if (filterId) sel.value = filterId;
    dateInput.value = dataMonthPrefix();     /* 只给到月份，日自己填 */
    document.getElementById("otStart").value = otStartTxt();
    document.getElementById("otEnd").value = "";
    renderShiftPicker("ot", defaultShiftNameFor(sel.value));
    fillOtFromPunch();
  }
  openMask("otMask");
}
function closeOtModal(){ closeMask("otMask"); otEditKey = null; }

/* ================= 考勤记录手动新增 ================= */
function openRecModal(){
  if (!mtAuthGuard()) return;
  const sel = document.getElementById("recStaff");
  sel.innerHTML = "";
  STAFF_LIST.forEach(function(p){
    var tail = (isGuardPost() && p.role && GUARD_ROLE_LABEL[p.role]) ? "（" + GUARD_ROLE_LABEL[p.role] + "）" : "";
    sel.appendChild(new Option(p.name + tail, p.id));
  });
  if (filterId) sel.value = filterId;
  renderShiftPicker("rec", defaultShiftNameFor(sel.value));
  const dateInput = document.getElementById("recDate");
  if (!dateInput.value) dateInput.value = dataMonthPrefix();
  document.getElementById("recIn").value = "";
  document.getElementById("recOut").value = "";
  document.getElementById("recPunchHint").textContent = "";
  openMask("recMask");
  fillRecFromPunch();
}
function closeRecModal(){ closeMask("recMask"); }

/* 班次窗口：跨天班次（下班时间早于上班时间）自动顺延到次日；
   前后各放宽 1 小时，兼容提前到岗、延后离岗的打卡 */
function shiftWindowOf(dateStr, sh){
  const p = dateStr.split("/").map(Number);
  const t1 = sh.start.split(":").map(Number), t2 = sh.end.split(":").map(Number);
  const start = new Date(p[0], p[1]-1, p[2], t1[0], t1[1], t1[2]||0);
  let end = new Date(p[0], p[1]-1, p[2], t2[0], t2[1], t2[2]||0);
  if (end <= start) end = new Date(end.getTime() + 24*3600*1000);
  return { start: new Date(start.getTime() - 3600000), end: new Date(end.getTime() + 3600000),
           rawStart: start, rawEnd: end };
}
/* 在班次窗口内抓该人员的全部打卡（优先用过滤后的原始打卡，未解析时退回台账行） */
function punchesInShiftWindow(staffId, dateStr, sh){
  const w = shiftWindowOf(dateStr, sh);
  let list = [];
  if (typeof RAW_PUNCHES !== "undefined" && Array.isArray(RAW_PUNCHES) && RAW_PUNCHES.length){
    list = RAW_PUNCHES.filter(p=>p.staffId === staffId)
      .map(p=>parseTs(p.ts)).filter(t=>t >= w.start && t <= w.end);
  } else {
    const rec = records.find(r=>r.key === `${staffId}|${dateStr}`);
    list = (rec && rec.punches || []).map(parseTs).filter(t=>t >= w.start && t <= w.end);
  }
  return list.sort((a,b)=>a-b);
}

/* 选人 + 选日期后带出当天已有打卡，方便直接保存或微调 */
function fillRecFromPunch(){
  const hint = document.getElementById("recPunchHint");
  const staffId = document.getElementById("recStaff").value;
  const dateStr = parseDateLoose(document.getElementById("recDate").value);
  if (!dateStr){ if (hint) hint.textContent = "支持 11/05 或 2026/11/05 写法"; return; }
  const sh = curShift("rec");
  if (sh){
    const punches2 = punchesInShiftWindow(staffId, dateStr, sh);
    const cross = hmsToSec(sh.end) <= hmsToSec(sh.start);
    const dayEnd = cross ? nextDayStr(dateStr) : dateStr;
    if (!punches2.length){
      document.getElementById("recIn").value = sh.start;
      document.getElementById("recOut").value = sh.end;
      if (hint) hint.textContent = `${sh.name}（${dateStr} ${sh.start.slice(0,5)} ~ ${dayEnd} ${sh.end.slice(0,5)}）内没有打卡，已按预设时间填充，实际打卡请手改`;
      return;
    }
    const first = hms(punches2[0]), last = hms(punches2[punches2.length-1]);
    document.getElementById("recIn").value = first;
    document.getElementById("recOut").value = punches2.length > 1 ? last : "";
    if (hint) hint.textContent = punches2.length > 1
      ? `${sh.name}窗口内带出 ${first} ~ ${last}（${punches2.length} 条打卡），可直接保存或微调`
      : `${sh.name}窗口内只有一次打卡 ${first}，下班时间可手填`;
    return;
  }
  const rec = records.find(r=>r.key === `${staffId}|${dateStr}`);
  const punches = rec && rec.punches && rec.punches.length
    ? rec.punches.map(parseTs).sort((a,b)=>a-b) : [];
  if (!punches.length){
    if (hint) hint.textContent = `该日（${dateStr}）没有打卡记录，时间可手填；两侧都留空则记为休息`;
    return;
  }
  const first = hms(punches[0]), last = hms(punches[punches.length-1]);
  document.getElementById("recIn").value = first;
  document.getElementById("recOut").value = punches.length > 1 ? last : "";
  if (hint) hint.textContent = punches.length > 1
    ? `已带出当天打卡 ${first} ~ ${last}，可直接保存或微调`
    : `该日只有一次打卡 ${first}，下班时间可手填`;
}

function saveRec(){
  if (!mtAuthGuard()) return;
  const staffId = document.getElementById("recStaff").value;
  const staff = STAFF_LIST.find(x=>x.id === staffId);
  if (!staff){ toast("请先选择人员"); return; }
  const dateStr = parseDateLoose(document.getElementById("recDate").value);
  if (!dateStr){ toast("日期请填 11/05 或 2026/11/05"); return; }
  const rawIn  = String(document.getElementById("recIn").value || "").trim();
  const rawOut = String(document.getElementById("recOut").value || "").trim();
  const inTxt  = rawIn  ? parseTimeLoose(rawIn)  : "";
  const outTxt = rawOut ? parseTimeLoose(rawOut) : "";
  if (rawIn && !inTxt){ toast("上班打卡格式不对，试试 8.30.00"); return; }
  if (rawOut && !outTxt){ toast("下班打卡格式不对，试试 17.30.00"); return; }
  const st = recState(`${staffId}|${dateStr}`);
  st.deleted = false;
  st.manualRow = true;
  const sh = curShift("rec");
  st.forceShift = sh ? { name:sh.name, start:sh.start, end:sh.end } : null;
  if (!inTxt && !outTxt){
    /* 两侧都空 → 记为休息 */
    st.rest = true;
    st.punchFirst = null;
    st.punchLast = null;
    st.hoursOverride = null;
  } else {
    st.rest = false;
    st.punchFirst = inTxt || null;
    st.punchLast  = outTxt || null;
  }
  buildRecords();
  render();
  switchPane("att");
  closeRecModal();
  toast(sh ? `已新增考勤记录（${sh.name}）` : "已新增考勤记录");
  pushLog(`${staff.name} ${dateStr} 手动新增考勤记录 ${inTxt || "—"} ~ ${outTxt || "—"}${sh ? "（" + sh.name + "）" : ""}`);
}


/* 选人 + 选日期后带出加班时段：
   工作日 → 起 = 岗位下班时间（如 18:30），止 = 当天最晚打卡（须晚于 18:30）
   休息日 → 起 = 当天首卡，止 = 当天末卡（全天都算加班） */
function fillOtFromPunch(){
  const hint = document.getElementById("otPunchHint");
  const staffId = document.getElementById("otStaff").value;
  const dateStr = parseDateLoose(document.getElementById("otDate").value);
  if (!dateStr){
    if (hint) hint.textContent = "支持 11/05 或 2026/11/05 写法";
    return;
  }
  const rec = records.find(r=>r.key === `${staffId}|${dateStr}`);
  const punches = rec && rec.punches && rec.punches.length
    ? rec.punches.map(parseTs).sort((a,b)=>a-b) : [];
  const rest = isRestDay(dateStr);

  if (!punches.length){
    document.getElementById("otStart").value = rest ? "" : CONFIG.exEnd.slice(0,5);
    document.getElementById("otEnd").value = "";
    if (hint) hint.textContent = `该日没有打卡记录（${dateStr}），加班起止请手填`;
    return;
  }
  const first = hms(punches[0]), last = hms(punches[punches.length-1]);
  if (rest){
    document.getElementById("otStart").value = first;
    document.getElementById("otEnd").value = punches.length > 1 ? last : "";
    if (hint) hint.textContent = punches.length > 1
      ? `${weekdayCN(dateStr)}·休息日，已带出全天打卡 ${first} ~ ${last}，可直接保存或微调`
      : `休息日只有一次打卡 ${first}，结束时间请手填`;
    return;
  }
  /* 工作日：只取下班基准之后 */
  const gate = CONFIG.exEnd;
  const after = punches.filter(t=>hmsToSec(hms(t)) > hmsToSec(gate));   /* punches 已是 Date */
  document.getElementById("otStart").value = gate.slice(0,5);
  if (!after.length){
    document.getElementById("otEnd").value = "";
    if (hint) hint.textContent = `${weekdayCN(dateStr)}·工作日，${gate.slice(0,5)} 之后没有打卡，结束时间请手填`;
  } else {
    const lastAfter = hms(after[after.length-1]);
    document.getElementById("otEnd").value = lastAfter;
    if (hint) hint.textContent = `${weekdayCN(dateStr)}·工作日，加班从 ${gate.slice(0,5)} 起算，止于最晚打卡 ${lastAfter}，可直接保存或微调`;
  }
}

/* 时间输入框：失焦时把 7.23.26 / 7-23 之类统一成 HH:MM:SS */
function normalizeOtTime(el){
  const v = (el.value || "").trim();
  if (!v){ return; }
  const t = parseTimeLoose(v);
  if (!t){ toast("时间请填 HH:MM:SS，7.23.26 这种也行"); return; }
  el.value = t;
}

function saveOt(){
  if (!mtAuthGuard()) return;
  const staffId = document.getElementById("otStaff").value;
  const dateStr = parseDateLoose(document.getElementById("otDate").value);
  const note = "";   /* 备注栏暂不占用 */
  const sh = curShift("ot");
  const shiftName = sh ? sh.name : "";
  const t1 = parseTimeLoose(document.getElementById("otStart").value);
  const t2 = parseTimeLoose(document.getElementById("otEnd").value);
  if (!dateStr){ toast("日期请填 11/05 或 2026/11/05"); return; }
  if (!t1 || !t2){ toast("时间请填 HH:MM:SS，7.23.26 这种也行"); return; }
  const start = t1, end = t2;
  /* 回填规范化后的值，方便核对 */
  document.getElementById("otDate").value = dateStr;
  document.getElementById("otStart").value = start;
  document.getElementById("otEnd").value = end;
  /* v1.183：夜班加班会跨零点（如 16:00~00:00），结束时间小于开始时间属正常跨天，
     只拦「完全相同」的零时长，时长按跨天补 24 小时计算 */
  if (hmsToSec(end) === hmsToSec(start)){ toast("开始与结束时间不能相同"); return; }
  const hoursPreview = manualOtHours(start, end, dateStr);
  if (hoursPreview <= 0){ toast("该时段扣除午休后不足 0.5 小时，不计加班"); return; }

  const staff = STAFF_LIST.find(x=>x.id===staffId);
  const key = `${staffId}|${dateStr}`;
  /* 加班是额外的：不在考勤明细里补台账行，只落在【加班记录】/加班明细 sheet */
  const st = recState(key);

  if (otEditKey && otEditKey.endsWith("-auto")){
    st.autoOtEdited = { start, end };
    pushLog(`${staff.name} ${dateStr} 自动加班时间调整为 ${start} ~ ${end}`);
  } else if (otEditKey){
    const idx = Number(otEditKey.split("-manual-")[1]);
    st.manualOt[idx] = { start, end, note, shift: shiftName };
    pushLog(`${staff.name} ${dateStr} 人工加班修改为 ${start} ~ ${end}${shiftName ? "（" + shiftName + "）" : ""}`);
  } else {
    st.manualOt.push({ start, end, note, shift: shiftName });
    pushLog(`${staff.name} ${dateStr} 手动新增加班 ${start} ~ ${end}${shiftName ? "（" + shiftName + "）" : ""}`);
  }
  closeOtModal(); render();
  toast(shiftName ? `已新增加班记录（${shiftName}）` : "已新增加班记录");
}

async function removeOt(key){
  const ot = collectOvertime().find(o=>o.key===key);
  if (!ot) return;
  if (!(await mtConfirm({ title:"删除加班单", text:`确认删除 ${ot.name} ${ot.date} 的加班单 ${ot.start} ~ ${ot.end}？`, ok:"删除", danger:true }))) return;
  const st = recState(`${ot.staffId}|${ot.date}`);
  if (key.endsWith("-auto")){
    st.autoVoided = true;
    pushLog(`${ot.name} ${ot.date} 自动加班单已作废`);
  } else {
    const idx = Number(key.split("-manual-")[1]);
    st.manualOt.splice(idx,1);
    pushLog(`${ot.name} ${ot.date} 人工加班单已删除`);
  }
  render();
}


/* 点击「开始解析考勤」：用当前导入的打卡数据生成台账，结果区才展示 */
function parseLedger(silent){
  if (!mtAuthGuard()) return;
  if (!RAW_ALL.length){
    if (!silent) toast("请先上传打卡文件");
    parsed = false; filterId = null; render();
    return;
  }
  if (!STAFF_LIST.length){
    if (!silent) toast("该岗位还没有人员，先去配置添加");
    /* 该岗位没有名单：清空结果区，避免停留在上一个岗位的表格上 */
    parsed = false; render();
    return;
  }
  rebuildAll();
  if (!records.length){
    if (!silent){
      const hits = postNameHits();
      toast(hits.length ? `这个文件是「${hits[0].label}」的，点标签切换` : "还没导入打卡，先上传文件");
    }
    /* 没有可用打卡：同样收回结果区，不能把上一个岗位的数据留在页面上 */
    parsed = false; filterId = null; render();
    return;
  }
  parsed = true;
  /* 默认显示全部名单，不预选任何人 */
  filterId = null;
  render();
  pushLog(`开始解析：生成台账 ${records.length} 条`);
  if (!silent) toast(`解析完成，共 ${records.length} 条人员日记录`);
}

/* ================= 初始化 ================= */
function initState(){
  state = {};
  logs = [];
  records = [];
  leaves = [];
  filterId = null;
}

function rebuildAll(){
  records = [];
  buildRecords();
  /* 保留人工覆盖：key 结构不变，state 无需清空 */
}

/* 初始化延迟到首次显示面板时执行：面板隐藏时量不到文字宽度，列宽会算成 0 */
var AC_BOOTED = false;
function boot(){
  if (AC_BOOTED) return;
  AC_BOOTED = true;
  loadCfg();
  /* v1.228：本机岗位偏好（登录态可能已就绪，也可能稍后才恢复，下面再补一次） */
  try { restorePostPref(); } catch(e){}
  setTimeout(function(){ try { restorePostPref(); } catch(e){} }, 1200);
  loadPatrolStore();
  RAW_ALL = [];
  PUNCH_BATCH = [];
  PUNCH_LIST_OPEN = false;
  applyPunchFilter();
  initState();
  setPunchFileInfo("尚未导入打卡文件，点上方区域选择 Excel");
  render();
  updateSub();
  bindDrop();
  switchPane("att");
}

/* 拖拽上传：拖入文件直接走导入流程 */
function bindDrop(){
  const dz = document.getElementById("dropZone");
  if (!dz || dz.dataset.bound) return;
  dz.dataset.bound = "1";
  dz.ondragover = function(e){ e.preventDefault(); dz.classList.add("hover"); };
  dz.ondragenter = function(e){ e.preventDefault(); dz.classList.add("hover"); };
  dz.ondragleave = function(){ dz.classList.remove("hover"); };
  dz.ondrop = function(e){
    e.preventDefault(); dz.classList.remove("hover");
    const files = e.dataTransfer && e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length) enqueuePunchFiles(files);
  };
}




/* 对外接口：只暴露这一个命名空间对象，避免污染页面全局 */
/* ===== 配置导出 / 导入（JSON；权威数据源是 Supabase，导入后直接写云端） ===== */
function cfgExportName(){
  const d = new Date();
  return `考勤配置_${d.getFullYear()}${pad2(d.getMonth()+1)}${pad2(d.getDate())}.json`;
}
function exportCfg(){
  if (!mtIsAttAdmin()){ toast("仅管理员可导出配置"); return; }
  let payload = null;
  try { payload = JSON.parse(localStorage.getItem(MT_ATT_CFG_KEY) || "null"); } catch(e){ payload = null; }
  if (!payload || typeof payload !== "object"){
    try { payload = JSON.parse(JSON.stringify(CONFIG)); } catch(e){ payload = null; }
  }
  if (!payload || typeof payload !== "object"){ toast("当前没有可导出的配置"); return; }
  const out = { app:"考勤结算", schema:"att-cfg", schemaVersion:1, exportedAt:new Date().toISOString(), cfg:payload };
  const blob = new Blob([JSON.stringify(out, null, 2)], { type:"application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = cfgExportName();
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(()=>URL.revokeObjectURL(url), 1500);
  pushLog("导出配置文件 " + cfgExportName());
}
function triggerImportCfg(){
  if (!mtIsAttAdmin()){ toast("仅管理员可导入配置"); return; }
  const el = document.getElementById("fileCfg");
  if (!el){ toast("找不到导入入口，请刷新页面"); return; }
  el.value = "";
  el.click();
}
function onCfgFile(input){
  const f = input && input.files && input.files[0];
  if (!f) return;
  const fr = new FileReader();
  fr.onload = function(){
    let obj = null;
    try { obj = JSON.parse(String(fr.result || "")); } catch(e){ toast("文件不是合法 JSON", true); return; }
    const payload = (obj && obj.cfg && typeof obj.cfg === "object") ? obj.cfg : obj;
    if (!payload || typeof payload !== "object" || !payload.posts || typeof payload.posts !== "object"){
      toast("配置格式不对：缺少岗位规则", true); return;
    }
    importCfgPayload(payload, f.name);
  };
  fr.onerror = function(){ toast("文件读取失败", true); };
  fr.readAsText(f, "utf-8");
}
async function importCfgPayload(payload, fileName){
  const ok = await mtConfirm({
    title:"导入配置",
    text:`将用「${fileName || "所选文件"}」覆盖当前云端配置（岗位规则、人员名单、门禁白名单、节假日），确定继续？`,
    ok:"覆盖导入", danger:true
  });
  if (!ok) return;
  try {
    if (!mtSafeSet(MT_ATT_CFG_KEY, JSON.stringify(payload))){ toast("本地保存失败，配置未写入", true); return; }
    localStorage.setItem(MT_ATT_STAMP_KEY, String(Date.now()));
  } catch(e){ toast("本地写入失败，配置未变", true); return; }
  loadCfg();
  STAFF_LIST = staffOf(CONFIG.post);
  _holidayCache = { y:null, off:null, work:null };
  Object.keys(AC_SNAP).forEach(k=>{ delete AC_SNAP[k]; });
  try { acGroupKeys().forEach(k=>{ AC_SNAP[k] = acValues(k); }); } catch(e){}
  parsed = false; records = []; filterId = null; leaves = [];
  try { render(); } catch(e){}
  try { renderPostBar(); } catch(e){}
  try { updateSub(); } catch(e){}
  try { if (window.AC && AC.BOOTED && typeof AC.acRender === "function") AC.acRender(); } catch(e){}
  if (!mtSafeSet(CFG_KEY, JSON.stringify(CONFIG))){ toast("本地保存失败，配置未生效", true); return; }
  pushLog("导入配置文件 " + (fileName || ""));
  toast("配置已导入，正在同步云端…");
  const cloudOk = await mtAttCfgPush();
  toast(cloudOk ? "配置已导入，云端已同步" : "配置已导入，云端未同步");
}

/* 合并单元格分段悬停：日期 / 星期 / 小计跨行时，只让鼠标所在行的片段变灰 */
(function(){
  var lastRow = null;
  function clearSeg(){
    var segs = document.querySelectorAll('#tool-attendance .ledger-table td.hover-seg');
    for (var i = 0; i < segs.length; i++){ segs[i].style.background = ''; segs[i].classList.remove('hover-seg'); }
  }
  document.addEventListener('mouseover', function(e){
    var row = e.target && e.target.closest ? e.target.closest('#tool-attendance .ledger-table tbody tr') : null;
    if (!row){ if (lastRow){ lastRow = null; clearSeg(); } return; }
    if (row === lastRow) return;
    lastRow = row; clearSeg();
    var table = row.closest('table');
    if (!table || !table.tBodies.length) return;
    var rows = table.tBodies[0].rows;
    var idx = Array.prototype.indexOf.call(rows, row);
    var cells = table.querySelectorAll('td.merged[rowspan]');
    for (var i = 0; i < cells.length; i++){
      var td = cells[i];
      var start = Array.prototype.indexOf.call(rows, td.parentNode);
      var span = td.rowSpan || 1;
      if (idx < start || idx >= start + span) continue;
      var trR = row.getBoundingClientRect(), tdR = td.getBoundingClientRect();
      var top = Math.max(0, trR.top - tdR.top);
      var bottom = Math.min(tdR.height, trR.bottom - tdR.top);
      if (span > 1 && bottom > top + 1){
        td.style.background = 'linear-gradient(to bottom, #fff 0 ' + top + 'px, #f1f1f1 ' + top + 'px ' + bottom + 'px, #fff ' + bottom + 'px)';
        td.classList.add('hover-seg');
      }
    }
  }, true);
  document.addEventListener('mouseout', function(e){
    if (!e.relatedTarget){ lastRow = null; clearSeg(); }
  }, true);
})();

window.AC = {
  confirmExportSelection,
  buildGroupWorkbook,
  EXPORT_POSTS,
  acAskConfirm,
  acCancel,
  acClosePanel,
  acConfirmCancel,
  acConfirmSave,
  acDeletePost,
  acDirty,
  acDoSwitchPost,
  acEsc,
  acFields,
  acGateBlockHtml,
  acGateSync,
  acGateToggle,
  acGateKey,
  acGroupKeys,
  acGroupMeta,
  acHolidayText,
  acMakeupText,
  acOpenPanel,
  acOtCondText,
  acRead,
  acRender,
  acRenderChips,
  acSave,
  acSetOpen,
  acStaffAdd,
  acStaffBlockHtml,
  acStaffChipHtml,
  acStaffDraftOf,
  acStaffParse,
  acStaffRemove,
  acStaffRender,
  acStaffSerialize,
  acToggle,
  acValues,
  applyPost,
  applyPunchFilter,
  attCell,
  attListWithLeaves,
  bindDrop,
  boot,
  buildGuardRecords,
  buildLeadRecords,
  buildLedgerRows,
  buildRecords,
  buildSimpleRecords,
  buildStaffDraft,
  calDays,
  clearFilter,
  closeColModal,
  closeMask,
  closeOtModal,
  collectOvertime,
  compressDates,
  createPostFromBase,
  dataMonthPrefix,
  dataYears,
  dateBlocksHtml,
  dateOf,
  delRecord,
  deletedCount,
  deletedList,
  downloadBlob,
  ensureExcelJS,
  ensureJSZip,
  exportGroupOf,
  exportOtSheetOf,
  exportTitleName,
  familyNameOf,
  fillLedgerSheet,
  fillOtFromPunch,
  onOtShiftChange,
  onOtStaffChange,
  onRecShiftChange,
  onRecStaffChange,
  exportCfg,
  triggerImportCfg,
  onCfgFile,
  finalStatus,
  genPostKey,
  guardCfgOf,
  guardPack,
  guardRoleOf,
  guardWindows,
  hasOvertime,
  hh6,
  hms,
  hmsToSec,
  holidayList,
  holidaySet,
  importAoa,
  infer,
  inferRaw,
  initState,
  invalidateDerived,
  isCustomPost,
  isGuardKey,
  isGuardPost,
  isHoliday,
  isIssue,
  isLeadKey,
  isMakeupWorkday,
  isPatrolOf,
  isRestDay,
  isSimpleKey,
  isSimplePost,
  leadCfgOf,
  leadWindows,
  ledgerAoa,
  ledgerPacksByStaff,
  loadCfg,
  loadPatrolStore,
  makeupWorkSet,
  manualOtHours,
  markPatrolByKey,
  monthCN,
  mountTable,
  nameOf,
  nextDayStr,
  normHHMM,
  normTs,
  normalizeOtTime,
  nowTime,
  npBaseChanged,
  npHintOf,
  npSuggestName,
  onAttCell,
  onOtCell,
  onPunchFile,
  removePunchFile,
  togglePunchList,
  openColModal,
  openDelPanel,
  openExportSelect,
  openMask,
  openNewPostModal,
  openOtModal,
  openRecModal, closeRecModal, fillRecFromPunch, saveRec,
  otCell,
  otGateTxt,
  otHours,
  otHoursHalf,
  otLedgerAoa,
  otLedgerRows,
  otSheetNameOf,
  otStartTxt,
  otVisibleCols,
  packAoa,
  packAoaOt,
  pad2,
  pageSwitchPost,
  parseDateLoose,
  parseLedger,
  parseTimeLoose,
  parseTs,
  parseWinTxt,
  patrolStaffOf,
  personBlocksHtml,
  pickCard,
  pickInCard,
  pickStaff,
  postCellHtml,
  postFamily,
  postHasStaff,
  postKeys,
  postKeysOfFamily,
  postLabel,
  postLabelOf,
  postTabLabelOf,
  pushLog,
  rebuildAll,
  recHoursNote,
  recState,
  removeOt,
  render,
  renderAtt,
  renderCounts,
  renderDelList,
  renderFilterBar,
  renderIssue,
  renderLeave,
  renderLog,
  renderOt,
  renderPane,
  renderPostBar,
  restorePostPref,
  renderRoster,
  restList,
  restoreDeleted,
  restoreOne,
  rowStatus,
  saveCfgStore,
  saveColSet,
  saveOt,
  savePatrolStore,
  secToHms,
  sheetNameOf,
  sheetNameOfPost,
  sheetSafeName,
  shiftHours,
  shiftNameOfStaff,
  snapshotPostPacks,
  sourceKey,
  sourceLabel,
  splitTable,
  staffByName,
  staffOf,
  staffPostOf,
  staffPostOfStaff,
  sumHours,
  switchPane,
  switchRuntimeToPost,
  syncOtEntry,
  tableHtml,
  toGroups,
  toast,
  todayStr,
  triggerImport,
  tsAt,
  updateSub,
  visibleCols,
  weekdayCN,
  boot
};
})();
