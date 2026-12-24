"use strict";
// Public aggregate-only RPC. No user authentication, cookies or track data.
(() => {
  const box=document.querySelector(".cf-live-panel");
  if (!box)return;
  const endpoint="https://lnijaxzpveuarksbntii.supabase.co/rest/v1/rpc/community_stats";
  const publicKey="sb_publishable_14X7MxSH1vpd5Bv1KBtiiA_crZTjFbP";
  const names=["total","online","listening","offline"];
  const number=n=>Number.isSafeInteger(n)&&n>=0;
  const valid=d=>d&&names.every(k=>number(d[k]))&&d.listening<=d.online&&d.online+d.offline===d.total&&Number.isFinite(Date.parse(d.updated_at))&&(d.last_registration===null||Number.isFinite(Date.parse(d.last_registration)));
  let latest=null,failed=false,busy=false,fetched=0;
  function draw(){
    const en=document.documentElement.lang==="en",locale=en?"en-US":"ru-RU";
    const good=latest&&!failed&&Date.now()-fetched<180000;
    const nf=new Intl.NumberFormat(locale);
    const df=new Intl.DateTimeFormat(locale,{day:"numeric",month:"short",year:"numeric",hour:"2-digit",minute:"2-digit"});
    names.forEach(k=>box.querySelector('[data-cf-live="'+k+'"]').textContent=good?nf.format(latest[k]):"—");
    box.querySelector('[data-cf-live="last_registration"]').textContent=good?(latest.last_registration?df.format(new Date(latest.last_registration)):en?"None yet":"Пока нет"):"—";
    box.querySelector("[data-cf-live-state]").textContent=good?(en?"Updated: ":"Обновлено: ")+new Date(latest.updated_at).toLocaleTimeString(locale,{hour:"2-digit",minute:"2-digit"}):failed?(en?"Live statistics unavailable":"Статистика временно недоступна"):(en?"Loading…":"Загрузка…");
  }
  async function refresh(){
    if (busy||document.hidden)return;
    busy=true;const c=new AbortController(),timer=setTimeout(()=>c.abort(),9000);
    try{
      const response=await fetch(endpoint,{method:"POST",headers:{apikey:publicKey,"Content-Type":"application/json"},body:"{}",credentials:"omit",cache:"no-store",signal:c.signal});
      if(!response.ok)throw Error("unavailable");
      const data=await response.json();
      if(!valid(data))throw Error("bad aggregate");
      latest=data;failed=false;fetched=Date.now();
    }catch(_){failed=true;}
    finally{clearTimeout(timer);busy=false;draw();}
  }
  new MutationObserver(draw).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden){draw();refresh();}});
  window.addEventListener("online",refresh);
  refresh();setInterval(()=>{draw();refresh();},35000);
})();
