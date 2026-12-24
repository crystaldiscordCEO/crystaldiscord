"use strict";

// Only account-level aggregate counts are public. The heartbeat never includes a track,
// nickname, email, room, device ID, or playback history.
Crystal.community = (() => {
  const { events, store, player, audio } = Crystal;
  const PERIOD = 35000;
  const TTL = 180000;
  const number = n => Number.isSafeInteger(n) && n >= 0;
  const parse = d => {
    if (!d || !["total", "online", "listening", "offline"].every(k => number(d[k])) ||
      d.listening > d.online || d.online + d.offline !== d.total || !Number.isFinite(Date.parse(d.updated_at)) ||
      (d.last_registration !== null && !Number.isFinite(Date.parse(d.last_registration)))) return null;
    return d;
  };
  const makeSession = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const h = [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
    return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
  };
  const config = () => ({
    url: (store.get("plugin.together.url", "") || window.CRYSTALFY_CONFIG?.supabaseUrl || "").trim().replace(/\/$/, ""),
    key: (store.get("plugin.together.key", "") || window.CRYSTALFY_CONFIG?.supabaseKey || "").trim()
  });
  const symbol = n => new Intl.NumberFormat("ru-RU").format(n);
  const date = value => value ? new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value)) : "Пока нет";
  let account = null, session = makeSession(), departing = false, pending = null, dirty = false, last = null, lastAt = 0;
  let snapshot = null, fetched = 0, fetchPending = null, failed = false;
  const mounted = new Set();
  const preference = a => !!a && store.get("community.share." + a.id, true) !== false;
  const listening = () => !!player.current() && !audio.paused;
  const draw = () => {
    const now = Date.now(), good = snapshot && !failed && now - fetched < TTL;
    for (const box of mounted) {
      if (!box.isConnected) {mounted.delete(box); continue;}
      for (const key of ["listening","online","offline","total"]) {
        box.querySelector('[data-community="'+key+'"]').textContent = good ? symbol(snapshot[key]) : "—";
      }
      box.querySelector('[data-community="new"]').textContent = good ? date(snapshot.last_registration) : "—";
      box.querySelector("[data-community-state]").textContent = good ? "Обновлено: "+new Date(snapshot.updated_at).toLocaleTimeString("ru-RU", {hour:"2-digit",minute:"2-digit"}) : failed ? "Статистика временно недоступна" : "Загрузка…";
      const share = box.querySelector("[data-community-pref]");
      share.hidden = !account;
      share.querySelector("input").checked = preference(account);
    }
  };
  const readPublic = async () => {
    const {url,key} = config();
    if (!/^https:\/\//.test(url) || !key) throw Error("not configured");
    const controller = new AbortController();
    const timeout = setTimeout(()=>controller.abort(), 9000);
    try {
      const r = await fetch(url+"/rest/v1/rpc/community_stats", {method:"POST",headers:{apikey:key,"Content-Type":"application/json"},body:"{}",credentials:"omit",signal:controller.signal});
      if (!r.ok) throw Error("community stats unavailable");
      return await r.json();
    } finally {clearTimeout(timeout);}
  };
  const refresh = (force=false) => {
    if (!mounted.size || document.hidden || fetchPending || !force && Date.now()-fetched<15000) return fetchPending;
    fetchPending = (async()=>{
      try { const data=parse(await readPublic()); if(!data)throw Error("bad aggregate");snapshot=data;failed=false; }
      catch (_) {failed=true;}
      finally {fetched=Date.now();fetchPending=null;draw();}
    })();
    return fetchPending;
  };
  const call = async (client, args) => {
    const ctl=new AbortController();
    const timeout=setTimeout(()=>ctl.abort(),5000);
    try {
      let req=client.rpc("community_heartbeat",args);
      if(req.abortSignal)req=req.abortSignal(ctl.signal);
      const result=await Promise.race([req, new Promise(done=>ctl.signal.addEventListener("abort",()=>done({error:"timeout"}),{once:true}))]);
      if(result?.error)throw result.error;
    }finally{clearTimeout(timeout);}
  };
  const beat = (force=false) => {
    if (!account?.client || departing || !preference(account)) return pending;
    const value=listening(), now=Date.now();
    if (!force && last===value && now-lastAt<PERIOD-1000) return pending;
    if (pending) {dirty=true;return pending;}
    const client=account.client, id=session;
    last=value;lastAt=now;
    pending=(async()=>{
      try { await call(client,{p_session:id,p_listening:value,p_active:true}); }
      catch (_) { /* Independent of the player and accounts. Retry on next heartbeat. */ }
      finally { pending=null; if(dirty){dirty=false;beat();} }
    })();
    return pending;
  };
  const clearSignal = async (target=account, id=session) => {
    if(!target?.client)return;
    try{await call(target.client,{p_session:id,p_listening:false,p_active:false});}catch(_){}
  };
  const leave = async () => {
    departing=true;dirty=false;
    const target=account,id=session;
    if(pending) await pending.catch(()=>{});
    await clearSignal(target,id);
  };
  const onAccount = value => {
    if(account?.id===value?.id && account?.client===value?.client && !departing)return;
    account=value||null;session=makeSession();departing=false;last=null;lastAt=0;dirty=false;draw();
    if(account)beat(true);
    refresh(true);
  };
  const toggle = async enabled => {
    const target=account;if(!target)return;
    store.set("community.share."+target.id,!!enabled);
    draw();
    if(enabled) {departing=false;beat(true);}
    else {if(pending)await pending.catch(()=>{});if(!preference(target)&&account===target)await clearSignal(target,session);}
    refresh(true);
  };
  const mount = parent => {
    if(!parent || parent.querySelector("[data-community-box]"))return;
    const box=document.createElement("section");
    box.className="community-panel";box.dataset.communityBox="";
    box.innerHTML=`<header class="community-head"><div><small>CRYSTALFY / LIVE</small><h3>Сообщество сейчас</h3></div><span class="community-state" data-community-state>Загрузка…</span></header>
      <div class="community-grid">
        <div class="community-stat community-listen"><small><i></i>Слушают сейчас</small><b data-community="listening">—</b></div>
        <div class="community-stat community-online"><small><i></i>В сети</small><b data-community="online">—</b></div>
        <div class="community-stat"><small><i></i>Офлайн / нет сигнала</small><b data-community="offline">—</b></div>
        <div class="community-stat"><small>Всего аккаунтов</small><b data-community="total">—</b></div>
      </div>
      <div class="community-bottom"><span>Последняя регистрация <b data-community="new">—</b></span><label data-community-pref hidden title="В общих цифрах учитываются только состояние онлайн и воспроизведение, без названия музыки, ника и почты"><input type="checkbox">Учитывать мою активность</label></div>
      <p class="community-hint">Только зарегистрированные аккаунты. Без сигнала 3 минуты — офлайн. Старые версии, гости и отключённая активность не учитываются в онлайне.</p>`;
    box.querySelector("[data-community-pref] input").addEventListener("change",e=>toggle(e.target.checked));
    parent.prepend(box);mounted.add(box);draw();refresh();
  };
  events.on("home", el => {
    // The taste plug-in replaces the contents of homeExtra when recommendations change.
    // Keep an independent host so the live panel survives those updates.
    let slot = el.parentNode.querySelector(":scope > #communityExtra");
    if (!slot) { slot = document.createElement("div"); slot.id = "communityExtra"; el.before(slot); }
    mount(slot);
  });
  events.on("account",onAccount);
  for(const name of ["play","pause","trackchange"])events.on(name,()=>beat());
  setInterval(()=>{beat();draw();refresh();},PERIOD);
  window.addEventListener("online",()=>{beat(true);refresh(true);});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){beat(true);refresh(true);}});
  window.addEventListener("pagehide",()=>{if(account&&preference(account))clearSignal(account,session);});
  return {mount,leave,parse};
})();
