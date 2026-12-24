"use strict";

// Only account-level aggregate counts are public. The heartbeat never includes a track,
// nickname, email, room, device ID, or playback history.
Crystal.community = (() => {
  const { events, store, player, audio } = Crystal;
  const PERIOD = 35000;
  const makeSession = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 15) | 64; bytes[8] = (bytes[8] & 63) | 128;
    const h = [...bytes].map(x => x.toString(16).padStart(2, "0")).join("");
    return h.slice(0,8)+"-"+h.slice(8,12)+"-"+h.slice(12,16)+"-"+h.slice(16,20)+"-"+h.slice(20);
  };
  let account = null, session = makeSession(), departing = false, pending = null, dirty = false, last = null, lastAt = 0;
  let preferenceBox = null, clearing = null;
  const preference = a => !!a && store.get("community.share." + a.id, true) !== false;
  const listening = () => !!player.current() && !audio.paused;
  const draw = () => {
    if (!preferenceBox) return;
    preferenceBox.hidden = !account;
    preferenceBox.querySelector("input").checked = preference(account);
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
    if (clearing) return clearing;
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
    if(clearing) await clearing.catch(()=>{});
    await clearSignal(target,id);
  };
  const onAccount = value => {
    if(account?.id===value?.id && account?.client===value?.client && !departing)return;
    account=value||null;session=makeSession();departing=false;last=null;lastAt=0;dirty=false;draw();
    if(account)beat(true);
  };
  const toggle = async enabled => {
    const target=account;if(!target)return;
    store.set("community.share."+target.id,!!enabled);
    draw();
    if(enabled) {departing=false;beat(true);return;}
    if(clearing)return clearing;
    const id=session;
    clearing=(async()=>{
      if(pending)await pending.catch(()=>{});
      if(!preference(target)&&account===target)await clearSignal(target,id);
    })();
    try{await clearing;}finally{clearing=null; if(account&&!departing&&preference(account))beat(true);}

  };
  const mountPreference = parent => {
    if (!parent || parent.querySelector("[data-community-pref]")) return;
    const box=document.createElement("section");
    box.className="soc-card community-preference";
    box.dataset.communityPref="";
    box.innerHTML='<h3>Конфиденциальность</h3><label><input type="checkbox"> Учитывать мою активность в общей статистике на сайте</label><p class="hint">Передаются только факт присутствия и состояние воспроизведения. Название трека, ник и почта не публикуются. Настройка действует на этом устройстве.</p>';
    box.querySelector("input").addEventListener("change",e=>toggle(e.target.checked));
    parent.append(box);preferenceBox=box;draw();
  };
  events.on("account",onAccount);
  for(const name of ["play","pause","trackchange"])events.on(name,()=>beat());
  setInterval(()=>beat(),PERIOD);
  window.addEventListener("online",()=>beat(true));
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)beat(true)});
  window.addEventListener("pagehide",()=>{if(account&&preference(account))clearSignal(account,session);});
  return {mountPreference,leave};
})();
