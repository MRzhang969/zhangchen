/* ===== 云同步核心（必须在业务脚本之前定义） ===== */
var MT_SUPA_URL = "https://uxgyshanpespvhqsbyzx.supabase.co";
var MT_SUPA_KEY = "sb_publishable_9_MPIMwjmjSbCSEF2OWxxA_Al79wS9u";
var MT_SYNC_KEYS = ["inspect_archive_data","inspect_archive_cfg","bill_dept_cfg_v5","bill_manual_map_v5","bill_emp_rules_v6","bill_layout_v8"];
var MT_HYDRATED_KEY = "mt_hydrated_uid";
var mtClient = null, mtUid = null, mtReady = false;
var mtTimers = {};

function mtInitClient(){
  try{
    mtClient = window.supabase.createClient(MT_SUPA_URL, MT_SUPA_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
    });
    return true;
  }catch(e){
    console.error("[mt] Supabase 客户端创建失败", e);
    return false;
  }
}

function mtReadLocal(key){
  try{
    var raw = localStorage.getItem(key);
    if (!raw) return null;
    try { return JSON.parse(raw); } catch(e){ return raw; }
  }catch(e){ return null; }
}

/* ===== v1.228 本地存储加固 =====
   原来到处直接 localStorage.setItem：配额满 / 隐私模式会抛异常，
   写失败后面那句 mtCloudPush 也一起不执行，用户看到「保存成功」其实哪都没存。
   统一走 mtSafeSet：失败返回 false 并按 key 做防抖提示，不再刷屏。 */
var MT_SET_WARNED = {};
function mtSafeSet(key, val){
  try{
    localStorage.setItem(key, val);
    return true;
  }catch(e){
    console.error("[mt] 本地保存失败", key, e && e.name, e && e.message);
    if (!MT_SET_WARNED[key]){
      MT_SET_WARNED[key] = 1;
      setTimeout(function(){ MT_SET_WARNED[key] = 0; }, 2500);
      try{ if (window.mtToast) window.mtToast("本地存储写不进去（可能已满），先导出备份再清理", true); }catch(e2){}
    }
    return false;
  }
}

/* 本地数据损坏时的处理：隔离原串 + 暂停该键上云。
   这条最关键——坏数据被当成空数据读进去，再一同步就把云端那份好的盖掉了。 */
var MT_PUSH_BLOCK = {};
/* 光放内存里不够：损坏 → 空数据启动 → 新增一条写回原 key → 刷新后本地「合法」了，
   隔离就失效，下一次保存照样用「空 + 1 条」把云端完整配置盖掉。
   所以标记必须落盘：key__blocked__，刷新、重开浏览器都还在，直到真的从云端恢复过。 */
var MT_BLOCK_SUFFIX = "__blocked__";
function mtBlockPush(key, reason){
  MT_PUSH_BLOCK[key] = reason || "local-corrupt";
  try{ localStorage.setItem(key + MT_BLOCK_SUFFIX, JSON.stringify({ reason: MT_PUSH_BLOCK[key], at: Date.now() })); }catch(e){}
}
function mtClearBlock(key){
  delete MT_PUSH_BLOCK[key];
  try{ localStorage.removeItem(key + MT_BLOCK_SUFFIX); }catch(e){}
}
function mtLoadBlocks(){
  var n = 0;
  try{
    for (var i = 0; i < localStorage.length; i++){
      var k = localStorage.key(i);
      if (!k || k.length <= MT_BLOCK_SUFFIX.length) continue;
      if (k.slice(-MT_BLOCK_SUFFIX.length) !== MT_BLOCK_SUFFIX) continue;
      MT_PUSH_BLOCK[k.slice(0, k.length - MT_BLOCK_SUFFIX.length)] = "corrupt-local";
      n++;
    }
  }catch(e){}
  return n;
}
function mtHasBlock(){
  for (var k in MT_PUSH_BLOCK){ if (MT_PUSH_BLOCK[k]) return true; }
  return false;
}
function mtReadJSON(key, fallback, label){
  var raw = null;
  try{ raw = localStorage.getItem(key); }catch(e){ console.error("[mt] 本地读取失败", key, e); return fallback; }
  if (!raw) return fallback;
  try{
    var v = JSON.parse(raw);
    return (v === null || v === undefined) ? fallback : v;
  }catch(e){
    var bk = key + "__corrupt__" + Date.now();
    try{ localStorage.setItem(bk, raw); }catch(e2){}
    mtBlockPush(key, "corrupt-local");
    console.error("[mt] 本地数据损坏，已隔离原串并暂停上云", key, "备份键：" + bk, e && e.message);
    try{ if (window.mtToast) window.mtToast((label || "本地数据") + "已损坏，已备份原始内容，本次不同步云端", true); }catch(e3){}
    return fallback;
  }
}

var MT_CLOUD_WARNED = {};
function mtCloudWarn(key, msg){
  console.error("[mt] 云端保存失败", key, msg || "");
  if (MT_CLOUD_WARNED[key]) return;
  MT_CLOUD_WARNED[key] = 1;
  setTimeout(function(){ MT_CLOUD_WARNED[key] = 0; }, 3000);
  try{ if (window.mtToast) window.mtToast("云端同步失败，本机已保存，稍后会自动重试", true); }catch(e){}
}

function mtCloudWrite(key, value){
  if (!mtClient || !mtUid) return null;
  try{
    return mtClient.from("mt_store").upsert(
      { user_id: mtUid, key: key, value: value, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" }
    ).then(function(res){
      if (res && res.error) mtCloudWarn(key, res.error.message);
      return res;
    });
  }catch(e){
    mtCloudWarn(key, e && e.message);
    return null;
  }
}

/* 业务侧保存后调用：本地已写好，这里做 500ms 防抖上云 */
function mtCloudPush(key){
  if (!mtReady || !mtClient || !mtUid) return;
  /* 本地这份已经损坏、被隔离过：宁可不推，也不能拿空数据盖掉云端 */
  if (MT_PUSH_BLOCK[key]){ console.warn("[mt] 本地数据已损坏，暂停上云：", key); return; }
  clearTimeout(mtTimers[key]);
  mtTimers[key] = setTimeout(function(){
    mtCloudWrite(key, mtReadLocal(key));
  }, 500);
}
/* ==== v1.140：考勤配置云端共享（mt_shared 单行表）====
   读：所有登录用户；写：仅管理员（数据库 RLS 兜底，客户端先拦一层） */
var MT_SHARED_ATT_KEY = "att_cfg";
var MT_ATT_CFG_KEY = "mini_attendance_cfg_v2";
var MT_ATT_STAMP_KEY = "mt_att_cfg_stamp";
/* v1.178：云端为唯一权威。登录后必须先拉云端，拉取成功前一律不允许上传，
   避免带着本地旧配置的客户端把云端盖回去；同时记住云端时间戳用于防覆盖 */
var mtAttSynced = false, mtAttRemoteAt = "";
var MT_ADMIN_UID = "dc0660c1-6662-4994-ad23-8b42528d8853";

/* ===== v1.228：考勤「当前岗位」隔离 =====
   post 与下面这 9 个字段都是 applyPost() 从岗位规则算出来的本机状态：
   存进共享配置后，一个管理员切岗位，所有普通用户下次登录都被切到他那岗，自己切了也留不住。
   所以：上云剔除、拉取时保留本机、切岗位只写本机偏好（按账号隔离）。 */
var MT_ATT_LOCAL_ONLY = ["post","exPost","exShift","exStart","exEnd","restHours","minSpanHours","autoOt","showOtTag","useHoliday"];
var MT_ATT_POST_KEY = "mt_att_post_v1";
function mtAttPostPrefKey(){ return MT_ATT_POST_KEY + ":" + String(mtUid || "anon"); }
function mtAttPostPref(){
  try { return localStorage.getItem(mtAttPostPrefKey()) || ""; } catch(e){ return ""; }
}
function mtAttSetPostPref(k){
  try { if (k) localStorage.setItem(mtAttPostPrefKey(), k); else localStorage.removeItem(mtAttPostPrefKey()); } catch(e){}
}
/* 本机配置里记的当前岗位（偏好键还没建立时的兜底来源） */
function mtAttLocalPost(){
  try{
    var raw = localStorage.getItem(MT_ATT_CFG_KEY);
    if (!raw) return "";
    var o = JSON.parse(raw);
    return (o && typeof o.post === "string") ? o.post : "";
  }catch(e){ return ""; }
}

function mtIsAttAdmin(){
  return !!mtUid && String(mtUid).toLowerCase() === MT_ADMIN_UID;
}

/* v1.141：同步状态显示在配置面板底部，失败原因不再只写控制台 */
function mtHhmm(){ var d = new Date(); return ("0" + d.getHours()).slice(-2) + ":" + ("0" + d.getMinutes()).slice(-2); }
function mtAttSyncState(txt, isErr){
  var el = document.getElementById("acSyncState");
  if (!el) return;
  el.textContent = txt || "";
  if (isErr) el.classList.add("is-err"); else el.classList.remove("is-err");
}
/* 整份考勤配置上云：只有管理员能写，非管理员直接返回 */
function mtStampMs(v){
  v = String(v == null ? "" : v);
  if (!v) return 0;
  if (/^\d+$/.test(v)) return Number(v);
  var t = Date.parse(v);
  return isNaN(t) ? 0 : t;
}
/* 上云：force=true 只用于「云端还没有配置」时的首次发布与显式重试 */
function mtAttCfgPush(force){
  if (!mtClient || !mtUid || !mtIsAttAdmin()) return Promise.resolve(false);
  /* 关键：首次拉取完成前绝不上传，防止本地旧配置抢先覆盖云端 */
  if (!mtAttSynced && force !== true){
    mtAttSyncState("云端：等待首次同步，暂不上传", true);
    return Promise.resolve(false);
  }
  var payload = null;
  try { payload = JSON.parse(localStorage.getItem(MT_ATT_CFG_KEY) || "null"); } catch(e){ payload = null; }
  if (!payload || typeof payload !== "object") return Promise.resolve(false);
  /* v1.228：只推共享部分——岗位规则、人员名单、门禁白名单、节假日；
     本机当前岗位与派生字段一律剔除 */
  var out = {};
  for (var pk in payload){
    if (Object.prototype.hasOwnProperty.call(payload, pk) && MT_ATT_LOCAL_ONLY.indexOf(pk) < 0) out[pk] = payload[pk];
  }
  /* 先读云端时间戳：和本次会话拿到的基准不一致，说明别处已经改过，拒绝覆盖 */
  return mtClient.from("mt_shared").select("updated_at")
    .eq("key", MT_SHARED_ATT_KEY).limit(1)
    .then(function(probe){
      var remoteAt = (probe && !probe.error && probe.data && probe.data[0]) ? String(probe.data[0].updated_at || "") : "";
      if (remoteAt && mtAttRemoteAt && Math.abs(mtStampMs(remoteAt) - mtStampMs(mtAttRemoteAt)) > 1500){
        mtAttSyncState("云端：已被其他设备更新，已阻止覆盖", true);
        try { mtToast("云端配置已被其他设备更新，请先重新同步再修改", true); } catch(e){}
        return false;
      }
      var at = new Date().toISOString();
      return mtClient.from("mt_shared").upsert(
        { key: MT_SHARED_ATT_KEY, value: out, updated_by: mtUid, updated_at: at },
        { onConflict: "key" }
      ).then(function(res){
        if (res && res.error){
          console.warn("[mt] 考勤配置上云失败：" + res.error.message);
          mtAttSyncState("云端：上传失败", true);
          try { mtToast("云端同步失败：" + (res.error.message || "未知错误"), true); } catch(e){}
          return false;
        }
        mtAttRemoteAt = at;
        mtAttSynced = true;
        try { localStorage.setItem(MT_ATT_STAMP_KEY, String(Date.now())); } catch(e){}
        /* v1.228：推和拉分开写，出问题能一眼看出是哪个方向 */
        mtAttSyncState("云端：已上传 " + mtHhmm(), false);
        return true;
      });
    }).catch(function(e){
      console.warn("[mt] 考勤配置上云异常", e);
      mtAttSyncState("云端：上传失败", true);
      try { mtToast("云端同步异常，请检查网络", true); } catch(e){}
      return false;
    });
}

/* 把云端那份写到本地并重载内存规则；返回是否真的换了 */
function mtApplyRemoteAtt(value, at){
  var prev = "";
  try { prev = localStorage.getItem(MT_ATT_STAMP_KEY) || ""; } catch(e){}
  if (at && prev === at){
    /* 时间戳一致说明「不用换」，但本地那份可能本身就是坏的：
       先确认它能解析，确认得了才解除阻断，否则会出现「标记清了、数据还是空的」 */
    var localOk = false;
    try{
      var raw = localStorage.getItem(MT_ATT_CFG_KEY);
      if (raw){ var o = JSON.parse(raw); localOk = !!o && typeof o === "object"; }
    }catch(e){ localOk = false; }
    if (localOk) mtClearBlock(MT_ATT_CFG_KEY);
    return false;
  }
  /* v1.228：云端不再存「当前岗位」，整份覆盖前先把本机岗位保留回来，
     否则覆盖后 CONFIG.post 没了会回退默认岗——换一种方式出错 */
  var merged = value;
  try{
    var keep = mtAttPostPref() || mtAttLocalPost();
    merged = {};
    for (var mk in value){ if (Object.prototype.hasOwnProperty.call(value, mk)) merged[mk] = value[mk]; }
    if (keep && value && value.posts && value.posts[keep]){
      merged.post = keep;                        /* 本机有岗位：保留，云端那份 post 不用 */
    } else {
      delete merged.post;                        /* 本机没有：忽略云端残留的 post，由 loadCfg 落默认岗 */
      if (keep){ mtAttSetPostPref(""); }         /* 偏好岗位已被删：清掉 */
    }
  }catch(e){ merged = value; }
  /* 返回 true=真的换了 / false=与本地一致 / 2=本机写不进去（云端那份没落地，调用方别标已同步） */
  if (!mtSafeSet(MT_ATT_CFG_KEY, JSON.stringify(merged))) return 2;
  if (at) { try { localStorage.setItem(MT_ATT_STAMP_KEY, at); } catch(e){} }
  mtClearBlock(MT_ATT_CFG_KEY);
  try { if (typeof loadCfg === "function") loadCfg(); } catch(e){}
  /* v1.228：岗位派生字段一律由本机重算，不信任云端那份 */
  try { if (typeof applyPost === "function") applyPost(); } catch(e){}
  try { if (window.AC && typeof AC.renderPostBar === "function") AC.renderPostBar(); } catch(e){}
  if (window.AC && AC.BOOTED && typeof AC.acRender === "function"){ try { AC.acRender(); } catch(e){} }
  return true;
}

/* 登录后拉一次：管理员以本地为准（本地没有就用云端），其他人一律跟随云端 */
/* v1.228：attendance.js 可能晚于本次拉取才执行，登录态就绪后补套一次本机岗位偏好（最多等 6 秒） */
function mtAttRestorePostPrefSoon(){
  var n = 0;
  (function tick(){
    if (window.AC && typeof AC.restorePostPref === "function"){
      try { AC.restorePostPref(); } catch(e){}
      return;
    }
    if (++n < 20) setTimeout(tick, 300);
  })();
}
function mtAttCfgPull(){
  if (!mtClient || !mtUid) return Promise.resolve(false);
  /* v1.228：先把本机岗位偏好套回来，再决定要不要用云端那份覆盖 */
  try { if (window.AC && typeof AC.restorePostPref === "function") AC.restorePostPref(); } catch(e){}
  return mtClient.from("mt_shared").select("value,updated_at")
    .eq("key", MT_SHARED_ATT_KEY).limit(1)
    .then(function(res){
      if (res && res.error){
        console.warn("[mt] 考勤配置读取失败：" + res.error.message + "（表未建或策略未生效时可忽略）");
        /* 拉不到云端就保持「未同步」，本机这轮不允许写回，避免拿旧数据覆盖 */
        mtAttSynced = false;
        mtAttSyncState("云端：读取失败，暂不上传", true);
        return false;
      }
      var row = (res.data && res.data[0]) || null;
      var remote = row ? row.value : null;
      var at = row ? String(row.updated_at || "") : "";
      var localRaw = null;
      try { localRaw = localStorage.getItem(MT_ATT_CFG_KEY); } catch(e){}
      var isAdmin = mtIsAttAdmin();

      /* v1.178：登录后一律以云端为准（管理员也一样），本地不再抢着上传 */
      if (remote && typeof remote === "object"){
        var changed = mtApplyRemoteAtt(remote, at);
        if (changed === 2){
          /* 本机写不进去：云端那份没落地，绝不能标「已同步」，否则管理员接着改旧配置会盖掉云端 */
          mtAttSynced = false;
          mtAttSyncState("云端：本机写入失败，暂不上传", true);
          try { mtToast("本地存储写不进去，云端配置未能落地，请先清理空间", true); } catch(e){}
          return false;
        }
        mtAttRemoteAt = at;
        mtAttSynced = true;
        mtAttSyncState("云端：已拉取 " + mtHhmm(), false);
        mtAttRestorePostPrefSoon();
        return changed;
      }
      /* 云端还没有配置：管理员把本地发布成基线，这才允许强制上传
         v1.228：本地这份若被判过损坏，绝不能再当基线推上去 */
      if (MT_PUSH_BLOCK[MT_ATT_CFG_KEY]){
        mtAttSynced = false;
        mtAttSyncState("云端：本地配置损坏，暂不上传", true);
        return false;
      }
      if (isAdmin && localRaw) return mtAttCfgPush(true).then(function(ok){ if (ok && window.MT_DEBUG) console.log("[mt] 考勤配置已发布为基线"); return ok; });
      mtAttSynced = true;
      return false;
    }).catch(function(e){ console.warn("[mt] 考勤配置读取异常", e); return false; });
}

/* 非管理员：隐藏考勤「配置」入口；顺带兜底关掉已打开的面板 */
function mtApplyAttPerm(){
  var admin = mtIsAttAdmin();
  var btn = document.getElementById("btnCfg");
  if (btn) btn.style.display = admin ? "" : "none";
  var foot = document.querySelector("#cfgPanelMask .foot-bar");
  if (foot){ var np = foot.querySelector("button"); if (np) np.style.display = admin ? "" : "none"; }
  var mask = document.getElementById("cfgPanelMask");
  if (!admin && mask && mask.classList.contains("is-show")){ try { closeMask("cfgPanelMask"); } catch(e){ try { mask.classList.remove("is-show"); } catch(e2){} } }
  var uid = document.getElementById("acUidVal");
  if (uid) uid.textContent = mtUid || "未登录";
  if (!admin){ mtAttSyncState("", false); }
  else { var _ss = document.getElementById("acSyncState"); if (_ss && !_ss.textContent) mtAttSyncState("云端：未同步", false); }
}

/* ===== v1.228 启动时把上次的隔离标记读回来 =====
   刷新 / 重开浏览器都不能解除阻断；要解除只有一条路：从云端把那份恢复回来。 */
(function(){
  var n = 0;
  try{ n = mtLoadBlocks(); }catch(e){}
  if (!n) return;
  try{
    if (window.mtToast) setTimeout(function(){
      mtToast("有 " + n + " 项本地数据曾损坏，已暂停上云；云端若有副本，可用右上角「同步数据」恢复", true);
    }, 1500);
  }catch(e){}
})();
