Crystal.plugin({id:'yandex',name:'Яндекс Музыка',icon:'🟡',description:'Официальный поиск и воспроизведение по ссылке. Без получения закрытых аудиопотоков.',inspired:'Яндекс Музыка',tags:['Поиск'],defaultEnabled:true,start:function start(api) {
  // Official links only. Preserve the region/domain selected by the listener.
  // Never obtain an audio URL, intercept a token, or route around access controls.
  const allowed=new Set(["music.yandex.ru","music.yandex.com","music.yandex.kz","music.yandex.by","music.yandex.uz","music.yandex.kg"]);
  function parsePublicLink(raw){
    if(typeof raw!=="string"||raw.length>8192)return null;
    raw=raw.trim();
    // The official Share → HTML code may be pasted as text. Read only a
    // single quoted src URL; never insert or execute the supplied HTML.
    if(/^<iframe\b/i.test(raw)){
      const start=raw.slice(0,raw.indexOf(">")+1);
      const urls=[...start.matchAll(/(?:^|\s)src\s*=\s*(["'])(https:\/\/music\.yandex\.[a-z]+\/[^"']+)\1/gi)];
      if(urls.length!==1)return null;
      raw=urls[0][2].replace(/&amp;/g,"&");
    }else{
      if(raw.startsWith("<")&&raw.endsWith(">"))raw=raw.slice(1,-1).trim();
      if(!/^(?:https?:\/\/|music\.yandex\.)/i.test(raw)){
        const urls=[...raw.matchAll(/https:\/\/music\.yandex\.[a-z]+\/[^\s<>"']+/gi)];
        if(urls.length!==1)return null;
        raw=urls[0][0].replace(/[),.;]+$/,"");
      }
    }
    if(/^music\.yandex\.[a-z]+(?:\/|$)/i.test(raw))raw="https://"+raw;
    if(raw.length>2048||!/^https:\/\//i.test(raw))return null;
    let u;try{u=new URL(raw);}catch{return null;}
    if(u.protocol!=="https:"||!allowed.has(u.hostname)||u.username||u.password||u.port)return null;
    const origin=u.origin;
    const path=u.pathname;
    const track=/^\/album\/([1-9]\d{0,14})\/track\/([1-9]\d{0,14})\/?$/.exec(path);
    const embed=/^\/iframe\/?$/.test(path)?/^#track\/([1-9]\d{0,14})\/([1-9]\d{0,14})\/?$/.exec(u.hash):null;
    const pair=track||embed;
    if(pair)return {kind:"track",albumId:pair[1],trackId:pair[2],url:`${origin}/album/${pair[1]}/track/${pair[2]}`,embed:`${origin}/iframe/#track/${pair[1]}/${pair[2]}`};
    const single=/^\/track\/([1-9]\d{0,14})\/?$/.exec(path);
    if(single)return {kind:"track",trackId:single[1],url:`${origin}/track/${single[1]}`,embed:null};
    const album=/^\/album\/([1-9]\d{0,14})\/?$/.exec(path);
    if(album)return {kind:"album",albumId:album[1],url:`${origin}/album/${album[1]}`,embed:null};
    const uuid=/^\/playlists\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i.exec(path);
    if(uuid)return {kind:"playlist",url:`${origin}/playlists/${uuid[1].toLowerCase()}`,embed:null};
    const collection=/^\/users\/([A-Za-z0-9._-]{1,80})\/playlists\/([1-9]\d{0,14})\/?$/.exec(path);
    if(collection)return {kind:"playlist",url:`${origin}/users/${collection[1]}/playlists/${collection[2]}`,embed:null};
    return null;
  }
  const linkFor=t=>parsePublicLink(t?.home)||parsePublicLink(t?.link);
  let dialog=null;
  function closeOfficial(){const own=dialog;dialog=null;if(own){if(own.open)own.close();own.remove();}}
  function openOfficial(t) {
    const link=linkFor(t);
    if(!link)return false;
    closeOfficial();
    const own=dialog=document.createElement("dialog");
    own.className="cf-yandex-playback";
    own.innerHTML='<header><strong>Яндекс Музыка</strong><button class="chip" aria-label="Закрыть">×</button></header><p data-ym-info></p><div data-ym-frame></div><p data-ym-status role="status"></p><a class="chip" target="_blank" rel="noopener noreferrer">Открыть официальный плеер на сайте</a>';
    own.querySelector("button").onclick=closeOfficial;
    own.querySelector("a").href=link.url;
    own.querySelector("[data-ym-info]").textContent="Воспроизведение управляется официальным плеером Яндекса. Для полного трека может понадобиться вход в свой аккаунт и подписка.";
    const status=own.querySelector("[data-ym-status]"),holder=own.querySelector("[data-ym-frame]");
    let timer=0, frame;
    if(link.embed){
      frame=document.createElement("iframe");
      frame.title="Официальный плеер Яндекс Музыки";
      frame.allow="autoplay; encrypted-media";
      frame.referrerPolicy="strict-origin-when-cross-origin";
      status.textContent="Открывается виджет…";
      // Loading an iframe cannot confirm the song's availability or actual playback.
      timer=setTimeout(()=>{if(dialog===own)status.textContent="Виджет не ответил вовремя. Открой официальный плеер на сайте."},8000);
      frame.addEventListener("load",()=>{clearTimeout(timer);if(dialog===own)status.textContent="Нажми Play в виджете. Если он не отображается или доступна только часть трека, открой официальный сайт."});
      frame.addEventListener("error",()=>{clearTimeout(timer);if(dialog===own)status.textContent="Виджет не загрузился. Открой официальный сайт."});
      frame.src=link.embed;holder.appendChild(frame);
    }else{
      status.textContent=link.kind==="track"?"Для ссылки без альбома открой официальный сайт: у виджета необходим идентификатор альбома.":"Открой официальную страницу альбома или плейлиста.";
    }
    own.addEventListener("close",()=>{clearTimeout(timer);frame?.remove();own.remove();if(dialog===own)dialog=null;},{once:true});
    document.body.appendChild(own);own.showModal();return true;
  }
  Crystal.services ||= {};
  Crystal.services.yandexPlayback={open:openOfficial,close:closeOfficial,link:linkFor,parse:parsePublicLink};
  api.onDispose(()=>{closeOfficial();delete Crystal.services.yandexPlayback;});
  api.ui.css(".cf-yandex-playback{color:var(--text);background:var(--surface);border:1px solid var(--line);border-radius:20px;padding:20px;width:min(510px,calc(100vw - 32px));max-width:100%;box-shadow:0 12px 50px #0008}.cf-yandex-playback::backdrop{background:#0008}.cf-yandex-playback header{display:flex;justify-content:space-between;align-items:center}.cf-yandex-playback p,.cf-yandex-playback [data-ym-frame]{font-size:13px;color:var(--muted);line-height:1.55}.cf-yandex-playback iframe{width:100%;height:220px;border:0;border-radius:12px}.cf-yandex-playback a{display:inline-block;margin-top:12px}.cf-yandex-search-link{display:inline-flex!important;margin:10px 0 12px;align-items:center;gap:8px}");
  api.addSearchProvider({
    id:"yandex",name:"Яндекс Музыка",short:"Яндекс",color:"#fc3f1d",
    icon:'<svg viewBox="0 0 24 24"><path d="M12 1.5l2 6.6 6.2-3.1-3.2 6.5 5.9 3.3-6.5 1.8 3.3 6.5-6.3-3.1-1.6 6.3-2-6.5-6.3 3.2 3.3-6.5-6.5-1.8 5.9-3.3L3.8 5l6.5 3.1z"/></svg>',
    priority:1.7,trust:2,mixed:true,solo:true,
    note:items=>items.length?"Нажми на результат, чтобы открыть официальный плеер.":"Прямой доступ к каталогу из приложения недоступен. Открой официальный поиск и скопируй ссылку на нужный трек сюда.",
    empty:"Поиск выполняется на официальном сайте Яндекс Музыки.",
    outside:q=>{
      const link=parsePublicLink(q);if(link)return link.url;
      return `https://music.yandex.ru/search?text=${encodeURIComponent(String(q).slice(0,200))}&type=tracks`;
    },
    pages:()=>0,
    more:async()=>[],
    async search(q){
      const direct=parsePublicLink(q);
      if(!direct)return []; // don't send requests to a catalog that rejects this client
      const title=direct.kind==="track"?"Трек Яндекс Музыки":direct.kind==="album"?"Альбом Яндекс Музыки":"Плейлист Яндекс Музыки";
      return [{id:"ya_link_"+encodeURIComponent(direct.url),title,artist:"Официальный плеер",link:direct.url,source:"yandex",provider:"yandex",ref:direct.trackId||direct.albumId||"",needsMatch:false}];
    }
  });
}});
