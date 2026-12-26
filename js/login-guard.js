/* ===== 登录时效守卫 + 本地数据清理（v1.105） =====
   1. 登录成功后记录失效时刻：登录日往后第 7 天的 00:00
   2. 只在「页面初始化」和「功能动作」两处校验，浏览 / 录入过程不打扰
   3. 失效或未登录时静默下线，不弹任何到期提示，表现同原生会话失效 */
var MT_LOGIN_EXPIRE_KEY = "mt_login_expire_at";
var MT_LOGIN_DAYS = 7;                  /* 登录后第 7 天凌晨 0 点失效 */
var MT_ASK_LOGIN_KEY  = "mt_ask_login"; /* 下线后是否需要唤起登录面板 */
var MT_DRAFT_KEY      = "mt_draft_keep";/* 输入框草稿，只跨一次刷新 */

/* 登录时刻 → 第 7 天 00:00 时间戳 */
function mtExpireStamp(base){
  var d = new Date(base || Date.now());
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + MT_LOGIN_DAYS);
  return d.getTime();
}
function mtSetLoginExpire(base){
  try{ localStorage.setItem(MT_LOGIN_EXPIRE_KEY, String(mtExpireStamp(base))); }catch(e){}
}
/* 是否已失效：没有记录的旧会话从现在起算，不误伤已在用的登录 */
function mtLoginExpired(){
  var v = 0;
  try{ v = Number(localStorage.getItem(MT_LOGIN_EXPIRE_KEY) || 0) || 0; }catch(e){ v = 0; }
  if (!v){ mtSetLoginExpire(); return false; }
  return Date.now() >= v;
}
/* 抹掉本机所有业务缓存与会话键 */
function mtLocalSweep(){
  try{
    MT_SYNC_KEYS.forEach(function(k){ try{ localStorage.removeItem(k); }catch(e){} });
    /* v1.178：退出登录时连同考勤配置与巡查标记一起清掉，和巡检台账口径一致，
       避免下次登录后台还带着上一个人的旧配置去覆盖云端 */
    ["inspect_last_export_time", MT_HYDRATED_KEY, MT_LOGIN_EXPIRE_KEY, "mt_remember_email_v1", "mt_remember_v1",
     "mini_attendance_cfg_v2", "mt_att_cfg_stamp", "mini_attendance_patrol_v1"].forEach(function(k){
      try{ localStorage.removeItem(k); }catch(e){}
    });
    Object.keys(localStorage).forEach(function(k){
      if (k.indexOf("sb-") === 0){ try{ localStorage.removeItem(k); }catch(e){} }
      /* 昵称缓存按账号存，退出时一并抹掉，别把上一个人的名字留给下一个人 */
      if (k.indexOf("mt_nick_") === 0){ try{ localStorage.removeItem(k); }catch(e){} }
    });
  }catch(e){}
}

/* 功能动作前统一校验：未登录 / 已失效 → 静默下线（必要时唤起登录面板） */
function mtAuthGuard(){
  if (mtUid && !mtLoginExpired()) return true;
  if (mtUid && mtLoginExpired() && typeof window.mtFullSignOut === "function"){
    window.mtFullSignOut({ askLogin: true });
  } else if (typeof window.mtOpenLogin === "function"){
    window.mtOpenLogin();
  }
  return false;
}
