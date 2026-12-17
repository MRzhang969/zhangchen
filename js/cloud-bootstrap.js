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

function mtCloudWrite(key, value){
  if (!mtClient || !mtUid) return null;
  try{
    return mtClient.from("mt_store").upsert(
      { user_id: mtUid, key: key, value: value, updated_at: new Date().toISOString() },
      { onConflict: "user_id,key" }
    ).then(function(res){
      if (res && res.error) console.warn("[mt] 云端保存失败", key, res.error.message);
      return res;
    });
  }catch(e){
    console.warn("[mt] 云端写入异常", e);
    return null;
  }
}

/* 业务侧保存后调用：本地已写好，这里做 500ms 防抖上云 */
function mtCloudPush(key){
  if (!mtReady || !mtClient || !mtUid) return;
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
        { key: MT_SHARED_ATT_KEY, value: payload, updated_by: mtUid, updated_at: at },
        { onConflict: "key" }
      ).then(function(res){
        if (res && res.error){
          console.warn("[mt] 考勤配置上云失败：" + res.error.message);
          mtAttSyncState("云端：同步失败", true);
          try { mtToast("云端同步失败：" + (res.error.message || "未知错误"), true); } catch(e){}
          return false;
        }
        mtAttRemoteAt = at;
        mtAttSynced = true;
        try { localStorage.setItem(MT_ATT_STAMP_KEY, String(Date.now())); } catch(e){}
        mtAttSyncState("云端：已同步 " + mtHhmm(), false);
        return true;
      });
    }).catch(function(e){
      console.warn("[mt] 考勤配置上云异常", e);
      mtAttSyncState("云端：同步失败", true);
      try { mtToast("云端同步异常，请检查网络", true); } catch(e){}
      return false;
    });
}

/* 把云端那份写到本地并重载内存规则；返回是否真的换了 */
function mtApplyRemoteAtt(value, at){
  var prev = "";
  try { prev = localStorage.getItem(MT_ATT_STAMP_KEY) || ""; } catch(e){}
  if (at && prev === at) return false;
  try {
    localStorage.setItem(MT_ATT_CFG_KEY, JSON.stringify(value));
    if (at) localStorage.setItem(MT_ATT_STAMP_KEY, at);
  } catch(e){ return false; }
  try { if (typeof loadCfg === "function") loadCfg(); } catch(e){}
  try { if (window.AC && typeof AC.renderPostBar === "function") AC.renderPostBar(); } catch(e){}
  if (window.AC && AC.BOOTED && typeof AC.acRender === "function"){ try { AC.acRender(); } catch(e){} }
  return true;
}

/* 登录后拉一次：管理员以本地为准（本地没有就用云端），其他人一律跟随云端 */
function mtAttCfgPull(){
  if (!mtClient || !mtUid) return Promise.resolve(false);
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
        mtAttRemoteAt = at;
        mtAttSynced = true;
        var changed = mtApplyRemoteAtt(remote, at);
        if (changed) toast("已同步管理员的最新考勤配置");
        mtAttSyncState("云端：已同步 " + mtHhmm(), false);
        return changed;
      }
      /* 云端还没有配置：管理员把本地发布成基线，这才允许强制上传 */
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
