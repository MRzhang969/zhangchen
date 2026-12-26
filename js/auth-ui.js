/* 关于空 catch（v1.228 约定）：只放行「读旧值 / 清理缓存 / 兼容旧版」这类失败确实无所谓的地方；
   保存、云端同步、文件解析这三条链路不允许静默，必须 console.error + 用户可见提示。 */
/* ===== 登录 / 资料 / 云同步界面逻辑 ===== */
(function(){
  var $ = function(id){ return document.getElementById(id); };

  var maskLogin = $("mtMaskLogin"), maskProfile = $("mtMaskProfile"), maskPwd = $("mtMaskPwd");
  var loginErr = $("mtLoginErr");
  var avatar = $("mtAvatar"), dot = $("mtDot");
  var dd = $("mtDd");
  var busy = false;

  function toast(msg, isErr){
    /* 统一走全站提示（.mc-tip，底部居中）：不再维护第二套胶囊样式 */
    if (window.mtToast) { window.mtToast(msg, isErr); return; }
  }
  window.mtToast = toast;

  /* 动画状态锁：同一时间只放行一次开 / 关动画，避免快速连点把类名状态打乱 */
  var animLock = false, ANIM_MS = 220;
  function openMask(m){
    if (!m || animLock) return;
    m.classList.remove("closing");
    m.classList.add("open");
  }
  /* 关闭：与登录成功共用同一套原地缩放退场；done 在该弹窗动画结束后执行 */
  function closeMask(m, done){
    if (!m || animLock) return;
    if (!m.classList.contains("open") && !m.classList.contains("closing")) return;
    animLock = true;
    m.classList.add("closing");
    m.classList.remove("open");
    setTimeout(function(){
      m.classList.remove("closing");
      animLock = false;
      if (typeof done === "function") done();
    }, ANIM_MS);
  }
  /* 头像回弹：只在登录成功、弹窗淡出之后触发一次 */
  function avatarPop(){
    if (!avatar) return;
    avatar.classList.remove("pop");
    void avatar.offsetWidth;
    avatar.classList.add("pop");
    setTimeout(function(){ avatar.classList.remove("pop"); }, 460);
  }
  function err(el, msg){
    if (!msg){ el.textContent = ""; el.classList.remove("on"); return; }
    el.textContent = msg; el.classList.add("on");
  }

  maskLogin.addEventListener("click", function(e){ if (e.target === maskLogin) closeMask(maskLogin); });
  maskProfile.addEventListener("click", function(e){ if (e.target === maskProfile) closeMask(maskProfile); });
  maskPwd.addEventListener("click", function(e){ if (e.target === maskPwd) closeMask(maskPwd); });
  $("mtLoginClose").onclick = function(){ closeMask(maskLogin); };
  $("mtProfileClose").onclick = function(){ closeMask(maskProfile); };
  $("mtPwdClose").onclick = function(){ closeMask(maskPwd); };

  $("mtEmail").addEventListener("input", function(){ $("mtEmailBox").classList.remove("bad"); err(loginErr, ""); });
  $("mtPassword").addEventListener("input", function(){ $("mtPwdBox").classList.remove("bad"); err(loginErr, ""); });
  $("mtNick").addEventListener("input", function(){ $("mtNickBox").classList.remove("bad"); err($("mtNickErr"), ""); });
  $("mtOldPwd").addEventListener("input", function(){ $("mtOldBox").classList.remove("bad"); err($("mtOldErr"), ""); });

  /* ---------- 密码显隐：所有带 data-eye 的小眼睛统一绑定 ---------- */
  Array.prototype.forEach.call(document.querySelectorAll(".mt-eye[data-eye]"), function(btn){
    var input = $(btn.getAttribute("data-eye"));
    if (!input) return;
    btn.addEventListener("click", function(){
      var show = input.type === "password";
      input.type = show ? "text" : "password";
      btn.setAttribute("aria-pressed", show ? "true" : "false");
      btn.setAttribute("aria-label", show ? "隐藏密码" : "显示密码");
      input.focus();
    });
  });

  /* ---------- 新密码规则：至少 8 位 + 含字母 + 含特殊符号 ---------- */
  /* 未全部满足：强度条与提示为红、保存按钮禁用；全部满足：转黑、按钮放开 */
  function pwdRules(v){
    return {
      len:    v.length >= 8,
      letter: /[A-Za-z]/.test(v),
      symbol: /[^A-Za-z0-9\s]/.test(v)
    };
  }
  function renderPwdRules(){
    var v = $("mtNewPwd").value;
    var c = pwdRules(v);
    var pass = c.len && c.letter && c.symbol;
    var n = (c.len ? 1 : 0) + (c.letter ? 1 : 0) + (c.symbol ? 1 : 0);

    ["len", "letter", "symbol"].forEach(function(k){
      var li = document.querySelector('#mtRules li[data-rule="' + k + '"]');
      if (li) li.classList.toggle("ok", c[k]);
    });
    Array.prototype.forEach.call(document.querySelectorAll("#mtPwr .mt-pwr-bars i"), function(bar, i){
      bar.classList.toggle("on", v.length > 0 && i < n);
    });
    $("mtPwr").classList.toggle("ok", v.length > 0 && pass);
    $("mtPwrTxt").textContent = (v.length > 0 && pass) ? "已达标" : "未达标";

    var btn = $("mtPwdSave");
    btn.disabled = !pass;
    if (pass){ $("mtNewBox").classList.remove("bad"); err($("mtNewErr"), ""); }
    return pass;
  }
  $("mtNewPwd").addEventListener("input", function(){
    $("mtNewBox").classList.remove("bad");
    err($("mtNewErr"), "");
    renderPwdRules();
  });
  $("mtCfPwd").addEventListener("input", function(){ $("mtCfBox").classList.remove("bad"); err($("mtCfErr"), ""); });
  renderPwdRules();   /* 初始空值：规则全灰、保存按钮禁用 */

  /* ---------- 记住账号（v1.228） ----------
     原来「记住密码」存的是 btoa(encodeURIComponent(pwd))，可逆编码等于明文，
     任何能跑同源脚本的东西都能直接还原。现在只存邮箱 + 7 天时效，密码一律不落本地。 */
  var REM_KEY = "mt_remember_email_v1";
  var REM_LEGACY_KEY = "mt_remember_v1";    /* 旧记录里带密码，读到就删干净 */
  var REM_MS  = 7 * 24 * 60 * 60 * 1000;    /* 记住账号有效期：7 天 */
  var remBox = $("mtRemember");
  function remSave(email){
    mtSafeSet(REM_KEY, JSON.stringify({ e: email, t: Date.now(), exp: Date.now() + REM_MS }));
  }
  function remClear(){
    try{ localStorage.removeItem(REM_KEY); }catch(e2){}
    try{ localStorage.removeItem(REM_LEGACY_KEY); }catch(e3){}
  }
  /* v1.228：旧记录里存的是 btoa 后的密码，不能等用户哪天点开登录框才清掉，
     脚本一加载就删，会话有效期间也不会让它继续躺在本地 */
  try{ localStorage.removeItem(REM_LEGACY_KEY); }catch(e0){}
  /* 读取时先校验时效：过 7 天、或没有时效字段的旧记录，一律清掉不再回填 */
  function remLoad(){
    /* 不管新记录怎么样，先把旧版带密码的串删掉，别让它继续躺着 */
    try{ if (localStorage.getItem(REM_LEGACY_KEY) !== null) localStorage.removeItem(REM_LEGACY_KEY); }catch(e0){}
    var o = null;
    try{
      var raw = localStorage.getItem(REM_KEY);
      if (raw) o = JSON.parse(raw);
    }catch(e2){ o = null; }
    var expired = true;
    if (o && o.e && typeof o.exp === "number"){
      expired = (Date.now() >= o.exp);
    }
    if (expired){ remClear(); remBox.checked = false; return; }
    /* 只回填账号；密码框留空，由用户自己输 */
    $("mtEmail").value = o.e;
    $("mtPassword").value = "";
    remBox.checked = true;
  }
  remBox.addEventListener("change", function(){
    if (!remBox.checked){
      remClear();
      return;
    }
    /* 勾上时若已填了邮箱，立刻记一份账号 */
    var e0 = $("mtEmail").value.trim();
    if (e0) remSave(e0);
  });

  /* 打开登录面板：不再页面载入自动弹出，只在点右上角头像（或旧文字按钮）时唤起 */
  function openLogin(){
    err(loginErr, "");
    $("mtEmailBox").classList.remove("bad");
    $("mtPwdBox").classList.remove("bad");
    /* 每次打开都回到掩码态，不在界面上留明文 */
    var lfEye = document.querySelector('.mt-eye[data-eye="mtPassword"]');
    if (lfEye){
      $("mtPassword").type = "password";
      lfEye.setAttribute("aria-pressed", "false");
      lfEye.setAttribute("aria-label", "显示密码");
    }
    remLoad();
    openMask(maskLogin);
    setTimeout(function(){
      try{
        /* 账号已回填时直接聚焦密码框（密码现在不回填了）；否则先聚焦邮箱 */
        if (remBox.checked) $("mtPassword").focus();
        else $("mtEmail").focus();
      }catch(e){}
    }, 240);
  }
  $("mtLoginTrigger").onclick = openLogin;
  window.mtOpenLogin = openLogin;

  /* ---------- 下线：销毁会话 + 清空本机业务缓存 ----------
     不写任何提示，表现与原生会话失效一致；
     askLogin 为 true 时，刷新后自动唤起登录面板（点功能动作被拦下时用） */
  function fullSignOut(opt){
    opt = opt || {};
    var draft = "";
    var ta = document.getElementById("inputText");
    if (ta) draft = ta.value;
    var finished = false;
    function done(){
      if (finished) return;
      finished = true;
      mtLocalSweep();                    /* 业务缓存 + 会话键一并抹掉 */
      try{
        sessionStorage.clear();
        if (draft) sessionStorage.setItem(MT_DRAFT_KEY, draft);
        if (opt.askLogin) sessionStorage.setItem(MT_ASK_LOGIN_KEY, "1");
      }catch(e){}
      mtUid = null; mtEmail = ""; mtReady = false;
      clearUI();
      try{ location.reload(); }catch(e){}
    }
    if (mtClient && mtClient.auth){
      try{ mtClient.auth.signOut().then(done, done); }catch(e){ done(); }
      setTimeout(done, 1600);            /* 断网时不等服务端，直接本地清干净 */
    } else done();
  }
  window.mtFullSignOut = fullSignOut;

  /* ---------- 头像 ---------- */
  /* 昵称还没拿到时留空，不再先用「管」占位再跳成名字（登录后会闪一下） */
  function initial(name){
    var a = Array.from(String(name || "").trim());
    return a.length ? a[0] : "";
  }
  function paintAvatar(){
    var ch = initial(mtNickname);
    avatar.textContent = ch;
    avatar.title = mtUid ? (mtNickname || "加载中") : "点击登录";
  }
  /* 昵称本机缓存：同一账号再次登录时首帧就是正确的字，资料回来只是校对 */
  var MT_NICK_PREFIX = "mt_nick_";
  function nickCacheGet(uid){
    try{ return String(localStorage.getItem(MT_NICK_PREFIX + uid) || ""); }catch(e){ return ""; }
  }
  function nickCacheSet(uid, nick){
    try{ if (uid && nick) localStorage.setItem(MT_NICK_PREFIX + uid, nick); }catch(e){}
  }

  /* ---------- 登录 ---------- */
  function friendly(msg){
    var m = String(msg || "").toLowerCase();
    if (m.indexOf("invalid login credentials") >= 0) return "邮箱或密码不正确";
    if (m.indexOf("email not confirmed") >= 0) return "该邮箱尚未确认，请在后台标记为已验证";
    if (m.indexOf("rate limit") >= 0) return "尝试过于频繁，请稍后再试";
    if (m.indexOf("failed to fetch") >= 0 || m.indexOf("network") >= 0) return "网络异常，请稍后重试";
    return msg || "登录失败，请重试";
  }

  $("mtLoginSubmit").onclick = function(){
    if (busy) return;
    err(loginErr, "");
    var email = $("mtEmail").value.trim();
    var pwd = $("mtPassword").value.trim();
    var bad = false;
    /* 逐项给文字提示，不再只抖动输入框 */
    if (!email){
      $("mtEmailBox").classList.add("bad"); bad = true;
      err(loginErr, "请输入登录邮箱");
    } else if (email.indexOf("@") < 0 || email.length < 5){
      $("mtEmailBox").classList.add("bad"); bad = true;
      err(loginErr, "邮箱格式不正确，请检查后重试");
    }
    if (!pwd){
      $("mtPwdBox").classList.add("bad"); bad = true;
      if (!email) err(loginErr, "请输入邮箱和密码");
      else if (email.indexOf("@") >= 0) err(loginErr, "请输入登录密码");
    }
    if (bad) return;
    if (!mtClient){ err(loginErr, "登录组件未就绪，请刷新页面重试"); return; }

    busy = true;
    var btn = $("mtLoginSubmit");
    btn.disabled = true; btn.textContent = "登录中…";

    mtClient.auth.signInWithPassword({ email: email, password: pwd }).then(function(res){
      busy = false;
      btn.disabled = false; btn.textContent = "登录";
      if (res.error){
        $("mtPwdBox").classList.add("bad");
        err(loginErr, friendly(res.error.message));
        return;
      }
      /* 登录成功：记录本次登录的失效时刻（登录日往后第 7 天 00:00） */
      mtSetLoginExpire();
      /* 登录成功：按勾选状态记住账号 / 清除记录（只存邮箱，不碰密码） */
      if (remBox.checked) remSave(email); else remClear();
      $("mtPassword").value = "";
      /* 登录成功：密码框回到隐藏态，避免下次打开仍是明文 */
      var lfEye = document.querySelector('.mt-eye[data-eye="mtPassword"]');
      if (lfEye){
        $("mtPassword").type = "password";
        lfEye.setAttribute("aria-pressed", "false");
        lfEye.setAttribute("aria-label", "显示密码");
      }
      /* 登录成功：与手动关闭共用同一套缩放退场，唯一区别是退场结束后头像回弹一次 */
      closeMask(maskLogin, avatarPop);
    }).catch(function(e){
      busy = false;
      btn.disabled = false; btn.textContent = "登录";
      console.error("[auth] 登录请求异常", e);
      err(loginErr, friendly(e && e.message));
    });
  };

  $("mtPassword").addEventListener("keydown", function(e){
    if (e.key === "Enter") $("mtLoginSubmit").click();
  });

  /* ---------- 下拉 ---------- */
  $("mtAvatarTrigger").onclick = function(e){
    e.stopPropagation();
    if (!mtUid){ dd.classList.remove("open"); openLogin(); return; }
    dd.classList.toggle("open");
  };
  document.addEventListener("click", function(e){
    if (!e.target.closest || !e.target.closest(".mt-user")) dd.classList.remove("open");
  });

  function setDdState(){
    $("mtDdMail").textContent = mtEmail || "—";
    var s = $("mtDdSync");
    if (mtReady){ s.textContent = "数据已同步"; s.style.color = "#27ae60"; dot.className = "mt-dot on"; }
    else if (mtUid){ s.textContent = "已登录（数据同步异常）"; s.style.color = "#d92b1e"; dot.className = "mt-dot on off"; }
    else { s.textContent = "未登录"; s.style.color = ""; dot.className = "mt-dot"; }
  }

  /* ---------- 资料 / 改密 / 退出 ---------- */
  document.querySelectorAll(".mt-dd-item").forEach(function(el){
    el.onclick = function(){
      var act = el.getAttribute("data-mt-act");
      dd.classList.remove("open");

      if (act === "profile"){
        $("mtAcc").value = mtEmail || "—";
        $("mtNick").value = mtNickname;
        err($("mtNickErr"), ""); $("mtNickBox").classList.remove("bad");
        openMask(maskProfile);
      } else if (act === "pwd"){
        $("mtOldPwd").value = $("mtNewPwd").value = $("mtCfPwd").value = "";
        ["mtOldBox","mtNewBox","mtCfBox"].forEach(function(id){ $(id).classList.remove("bad"); });
        ["mtOldErr","mtNewErr","mtCfErr","mtPwdErr"].forEach(function(id){ err($(id), ""); });
        /* 三个密码框回到隐藏态，规则与按钮回到未达标 */
        Array.prototype.forEach.call(maskPwd.querySelectorAll(".mt-eye[data-eye]"), function(b){
          var inp = $(b.getAttribute("data-eye"));
          if (inp) inp.type = "password";
          b.setAttribute("aria-pressed", "false");
          b.setAttribute("aria-label", "显示密码");
        });
        renderPwdRules();
        openMask(maskPwd);
      } else if (act === "pull"){
        if (!mtAuthGuard()) return;
        localStorage.removeItem(MT_HYDRATED_KEY);
        mtReady = false;
        setDdState();
        toast("正在同步数据…");
    hydrate(mtUid).then(function(){ setDdState(); try { mtApplyAttPerm(); mtAttCfgPull(); } catch(e){} });
      } else if (act === "logout"){
        /* 退出登录：销毁会话并清空本机全部业务缓存，不弹任何提示 */
        fullSignOut();
      }
    };
  });

  $("mtProfileSave").onclick = function(){
    var v = $("mtNick").value.trim();
    if (!v){ $("mtNickBox").classList.add("bad"); err($("mtNickErr"), "昵称不能为空"); return; }
    if (!mtUid || !mtClient){ closeMask(maskProfile); return; }

    var btn = $("mtProfileSave");
    btn.disabled = true;
    mtClient.from("profiles").upsert(
      { id: mtUid, nickname: v, updated_at: new Date().toISOString() },
      { onConflict: "id" }
    ).then(function(res){
      btn.disabled = false;
      if (res.error){ toast("昵称保存失败：" + res.error.message, true); return; }
      mtNickname = v;
      nickCacheSet(mtUid, v);
      paintAvatar();
      toast("昵称已保存");
      closeMask(maskProfile);
    });
  };

  $("mtPwdSave").onclick = function(){
    var bad = false;
    var o = $("mtOldPwd").value.trim();
    var n = $("mtNewPwd").value.trim();
    var c = $("mtCfPwd").value;
    if (!o){ $("mtOldBox").classList.add("bad"); err($("mtOldErr"), "原密码不能为空"); bad = true; }
    if (!renderPwdRules()){
      $("mtNewBox").classList.add("bad");
      err($("mtNewErr"), "新密码需至少 8 位，并包含字母与特殊符号");
      bad = true;
    }
    if (!c || c !== n){ $("mtCfBox").classList.add("bad"); err($("mtCfErr"), "两次输入不一致"); bad = true; }
    if (bad) return;
    if (!mtClient || !mtEmail) return;
    err($("mtPwdErr"), "");

    var btn = $("mtPwdSave");
    btn.disabled = true; btn.textContent = "保存中…";

    /* 先用原密码重新认证，校验原密码是否正确 */
    mtClient.auth.signInWithPassword({ email: mtEmail, password: o }).then(function(res){
      if (res.error){
        btn.disabled = false; btn.textContent = "保存";
        $("mtOldBox").classList.add("bad");
        err($("mtOldErr"), "原密码不正确");
        return;
      }
      return mtClient.auth.updateUser({ password: n }).then(function(r2){
        btn.disabled = false; btn.textContent = "保存";
        if (r2.error){ err($("mtPwdErr"), "修改失败：" + r2.error.message); return; }
        toast("密码已修改，下次请用新密码登录");
        closeMask(maskPwd);
      });
    });
  };

  /* ---------- 云端拉取 / 首次迁移 ---------- */
  function hydrate(uid){
    /* v1.228：正常情况一次同步就够，但只要有键被判过损坏，就必须再走一遍云端，
       否则隔离永远解除不了，「从云端恢复」这条唯一出路也没了 */
    if (localStorage.getItem(MT_HYDRATED_KEY) === uid && !mtHasBlock()){
      mtReady = true;
      setDdState();
      return Promise.resolve();
    }
    return mtClient.from("mt_store").select("key,value").eq("user_id", uid).then(function(res){
      if (res.error){
        mtReady = false;
        setDdState();
        toast("数据读取失败：" + res.error.message, true);
        return;
      }
      var rows = res.data || [];
      if (rows.length){
        var fail = 0;
        rows.forEach(function(r){
          if (MT_SYNC_KEYS.indexOf(r.key) < 0) return;
          if (mtSafeSet(r.key, JSON.stringify(r.value))) mtClearBlock(r.key);
          else fail++;
        });
        if (fail){
          /* 本机没落地就别说同步成功，标记也别置，下次还能重来 */
          mtReady = false;
          setDdState();
          toast("有 " + fail + " 项数据没能写进本机，请先清理空间再同步", true);
          return;
        }
        mtSafeSet(MT_HYDRATED_KEY, uid);
        mtReady = true;
        /* v1.228：还有没解除的阻断（云端根本没有这个键的副本）时绝不 reload——
           否则「重拉 → 阻断还在 → 再重拉」会刷成死循环，直接把页面拖废。
           这种情况下保持隔离，把话说清楚，等人工处理 */
        if (mtHasBlock()){
          setDdState();
          var leftKeys = [];
          for (var bk in MT_PUSH_BLOCK){ if (MT_PUSH_BLOCK[bk]) leftKeys.push(bk); }
          toast("本机有 " + leftKeys.length + " 项数据损坏且云端没有副本，已保持隔离；请先人工处理（" + leftKeys.join("、") + "）", true);
          return;
        }
        toast("数据已同步");
        setTimeout(function(){ location.reload(); }, 600);
        return;
      }
      /* 云端为空：把本机数据整体迁上去
         v1.228：损坏被隔离过的键一律不迁，否则会把坏数据/空数据写成云端基线 */
      mtSafeSet(MT_HYDRATED_KEY, uid);
      mtReady = true;
      setDdState();
      var pushed = 0, skipped = 0;
      var chain = Promise.resolve();
      MT_SYNC_KEYS.forEach(function(k){
        if (MT_PUSH_BLOCK[k]){ skipped++; return; }
        var v = mtReadLocal(k);
        if (v === null) return;
        pushed++;
        chain = chain.then(function(){ return mtCloudWrite(k, v); });
      });
      if (skipped) toast("有 " + skipped + " 项本地数据损坏，已跳过上传", true);
      chain.then(function(){
        if (pushed) toast("已同步 " + pushed + " 项配置");
      });
    });
  }

  /* ---------- 会话 ---------- */
  function loadProfile(){
    if (!mtUid || !mtClient) return;
    mtClient.from("profiles").select("nickname").eq("id", mtUid).then(function(res){
      if (res.error || !res.data || !res.data.length){
        /* 没有资料行就补一条；头像别停在空态，先用邮箱前缀顶上 */
        mtClient.from("profiles").insert({ id: mtUid, nickname: "" }).then(function(){});
        if (!mtNickname){ mtNickname = defaultNick(); paintAvatar(); }
        return;
      }
      var nick = String(res.data[0].nickname || "").trim();
      mtNickname = nick || defaultNick();
      nickCacheSet(mtUid, nick);
      paintAvatar();
    });
  }

  function clearUI(){
    mtUid = null; mtEmail = ""; mtReady = false;
    $("mtLoginTrigger").style.display = "";
    $("mtAvatarWrap").style.display = "none";
    if (avatar){ avatar.textContent = ""; avatar.title = "点击登录"; }
    dd.classList.remove("open");
    setDdState();
    try { mtApplyAttPerm(); } catch(e){}
    /* 下线后立即收起岗位栏与在编名单 */
    try { if (window.AC && typeof AC.renderPostBar === "function") AC.renderPostBar(); } catch(e){}
  }

  /* 不再用「管」当占位——它会在登录后先闪一下再变成真名 */
  var mtNickname = "";
  var mtEmail = "";

  function defaultNick(){
    var p = String(mtEmail || "").split("@")[0];
    return p ? p.slice(0, 6) : "";
  }

  function onAuth(session){
    if (!session){ clearUI(); return; }
    var same = (mtUid === session.user.id);
    /* v1.178：换账号或首次进入都视为「未同步」，拉完云端才允许写回 */
    if (!same) mtAttSynced = false;
    mtUid = session.user.id;
    try { if (window.AC && typeof AC.renderPostBar === "function") AC.renderPostBar(); } catch(e){}
    mtEmail = session.user.email || "";
    /* 先上本机缓存的昵称：同一账号再登录首帧就是正确的字，资料回来只做校对 */
    if (!same || !mtNickname) mtNickname = nickCacheGet(mtUid);
    $("mtLoginTrigger").style.display = "none";
    $("mtAvatarWrap").style.display = "block";
    paintAvatar();
    setDdState();
    if (!same) loadProfile();
    /* 恢复会话时同样要先拉考勤配置：以前这里只 hydrate 通用数据，
       导致带着上次的本地旧配置直接进入工作状态 */
    hydrate(mtUid).then(function(){
      setDdState();
      try { mtApplyAttPerm(); } catch(e){}
      try { mtAttCfgPull(); } catch(e){}
    });
  }

  /* 静默下线后是否需要把登录面板唤起来（只在下线由功能动作触发时才置位） */
  function askLogin(){
    try{
      if (sessionStorage.getItem(MT_ASK_LOGIN_KEY) === "1"){
        sessionStorage.removeItem(MT_ASK_LOGIN_KEY);
        setTimeout(openLogin, 100);
      }
    }catch(e){}
  }

  /* 输入框草稿：上一次静默下线暂存在会话里，回填后立刻销毁 */
  try{
    var draftKeep = sessionStorage.getItem(MT_DRAFT_KEY);
    if (draftKeep !== null){
      var taKeep = document.getElementById("inputText");
      if (taKeep) taKeep.value = draftKeep;
      sessionStorage.removeItem(MT_DRAFT_KEY);
    }
  }catch(e){}

  /* 启动 */
  if (!mtInitClient()){
    toast("登录组件加载失败，请刷新页面重试", true);
    setDdState();
    return;
  }

  mtClient.auth.getSession().then(function(res){
    var s = res && res.data ? res.data.session : null;
    if (!s){ setDdState(); askLogin(); return; }
    /* 页面加载即校验时效：已失效直接静默下线，不弹任何提示 */
    if (mtLoginExpired()){ fullSignOut({ askLogin: false }); return; }
    onAuth(s);
    askLogin();
  }).catch(function(){ setDdState(); });

  mtClient.auth.onAuthStateChange(function(event, session){
    if (event === "SIGNED_OUT"){ clearUI(); return; }
    if (!session) return;
    if (!mtUid || mtUid !== session.user.id) onAuth(session);
  });

  window.mtGetNickname = function(){ return mtNickname; };
})();
