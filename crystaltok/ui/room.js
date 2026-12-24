(()=>{
"use strict";
const config=__ROOM_CONFIG__,offline=__OFFLINE__,accent=__ROOM_ACCENT__;
const $=id=>document.getElementById(id);
if(/^#[a-f0-9]{6}$/i.test(accent))document.documentElement.style.setProperty("--accent",accent);
const playerOrigin="https://www.tiktok.com";
let member=null,state=null,player=null,videoId="",ready=false,enabled=false,visible=true,position=0,duration=0,playing=false,pollingEpoch=-1,publishing=false,queued=null,timer=null,lastPublish=0,lastSync=0,epoch=0,busy=false,feedWanted=false,feedMode=false,feedLast=null,feedCandidate=null,feedMatches=0,feedMissing=0;
const validId=v=>typeof v==="string"&&/^[0-9]{17,22}$/.test(v);
function parseId(input){const s=String(input||"").trim();if(validId(s))return s;try{const u=new URL(s);if(u.protocol!=="https:"||!["www.tiktok.com","tiktok.com"].includes(u.hostname)||u.username||u.password||u.port)return "";const m=u.pathname.match(/^\/@[^/]+\/video\/([0-9]{17,22})\/?$/)||u.pathname.match(/^\/player\/v1\/([0-9]{17,22})\/?$/);return m?.[1]||""}catch(_){return ""}}
const normalizeCode=v=>String(v||"").toUpperCase().replace(/[-\s]/g,"");
function error(message=""){ $("error").textContent=message }
function net(label){$("net").textContent=label}
function sync(label){$("sync").textContent=label}
function formatCode(code){return code?.match(/.{1,4}/g)?.join("-")||""}
function explain(e){const code=String(e?.message||"");if(code.includes("ROOM_NOT_FOUND")||code.includes("ROOM_CLOSED"))return "Комната не найдена или ведущий вышел.";if(code.includes("ROOM_FULL"))return "Комната заполнена (16 участников).";if(code.includes("INVALID_NAME"))return "Введите имя от 1 до 24 символов.";if(code.includes("INVALID_CODE"))return "Проверьте код приглашения.";if(code.includes("HOST_ONLY"))return "Управлять видео может только ведущий.";if(code.includes("ROOM_LIMIT"))return "Достигнут лимит комнат. Попробуйте позже.";if(code.includes("PGRST202")||code.includes("404"))return "Сервер комнат пока не подключён. Требуется миграция crystaltok_rooms.sql.";return "Связь с комнатой не удалась. Проверьте интернет и повторите."}
let fake=null; // Only used in --offline-test, never reaches TikTok or Supabase.
async function rpc(method,args){
 if(offline){if(method==="ct_create_room"||method==="ct_join_room"){fake={token:"offline",code:"A1B2C3D4E5F6",host:method==="ct_create_room",video_id:"",position_ms:0,paused:true,revision:0,members:[{name:args.p_name,host:method==="ct_create_room"}]};return {...fake}}if(method==="ct_leave_room"){fake=null;return true}if(!fake)throw Error("ROOM_CLOSED");if(method==="ct_room_publish"){if(!fake.host)throw Error("HOST_ONLY");fake={...fake,video_id:args.p_video,position_ms:args.p_position_ms,paused:args.p_paused,revision:fake.revision+1}}return {...fake}}
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),9000);
 try{const response=await fetch(config.url+"/rest/v1/rpc/"+method,{method:"POST",headers:{apikey:config.key,"Content-Type":"application/json"},body:JSON.stringify(args),signal:controller.signal,credentials:"omit",cache:"no-store"});
 let value;try{value=await response.json()}catch(_){throw Error("HTTP "+response.status)}if(!response.ok)throw Error(value?.code+" "+value?.message+" "+response.status);return value}
 finally{clearTimeout(timeout)}
}
function busyUI(flag){busy=flag;for(const id of ["create","join","setVideo","leave","startFeed"])$(id).disabled=flag}
function render(s){if(!s||!member)return;state=s;$("code").textContent=formatCode(s.code);$("role").textContent=s.host?"Ведущий":"Участник";$("leave").textContent=s.host?"Закрыть комнату":"Выйти";$("hostControls").hidden=!s.host;$("enable").hidden=s.host||enabled||!s.video_id;$("count").textContent=(s.members||[]).length;
 $("members").replaceChildren();for(const m of (s.members||[]).slice(0,16)){const row=document.createElement("div"),avatar=document.createElement("div"),name=document.createElement("div"),caption=document.createElement("div");row.className="member";avatar.className="avatar";name.className="name";caption.className="tiny";avatar.textContent=String(m.name||"?").slice(0,1).toUpperCase();name.textContent=String(m.name||"Участник").slice(0,24);caption.textContent=m.host?"Ведущий":"В комнате";row.append(avatar,name,caption);$("members").append(row)}
}
function dropPlayer(){if(player){player.remove();player=null}videoId="";ready=false;position=0;duration=0;playing=false;lastSync=0;$("empty").hidden=false}
function reset(){feedWanted=false;feedMode=false;feedLast=null;feedCandidate=null;feedMatches=0;feedMissing=0;$("feedStatus").textContent="Показ выключен";epoch++;clearTimeout(timer);timer=null;member=null;state=null;queued=null;publishing=false;enabled=false;dropPlayer();$("inside").hidden=true;$("lobby").hidden=false;busyUI(false);net("Готово");sync("Ожидание ведущего")}
function post(type,value){if(!player||!ready||offline)return;player.contentWindow.postMessage({"x-tiktok-player":true,type,value},playerOrigin)}
function load(id){if(!validId(id))return;dropPlayer();videoId=id;sync("Загрузка официального плеера");if(offline){$("empty").hidden=false;$("emptyText").textContent="Локальный тест: ID "+id;ready=true;sync("Тест синхронизации");return}
 $("empty").hidden=true;player=document.createElement("iframe");player.title="Официальный плеер TikTok";player.allow="fullscreen; autoplay";player.setAttribute("allowfullscreen","");player.setAttribute("sandbox","allow-scripts allow-same-origin allow-presentation");player.referrerPolicy="no-referrer";player.src=playerOrigin+"/player/v1/"+id+"?autoplay=0&loop=0&rel=0&description=1";$("stage").append(player);
}
function target(s){return Math.max(0,Math.min(duration||86400,s.position_ms/1000+(!s.paused?Math.max(0,Math.min(3,(performance.now()-s.received)/1000)):0)))}
function apply(s,force=false){if(!member||s.host||!enabled||!visible||!validId(s.video_id))return;if(videoId!==s.video_id)load(s.video_id);if(!ready)return;const t=target(s);
 if(force||Math.abs(position-t)>1.8){if(force||performance.now()-lastSync>1300){post("seekTo",t);lastSync=performance.now()}}
 if(s.paused&&playing)post("pause");else if(!s.paused&&!playing)post("play");
 sync(s.paused?"Пауза ведущего":"Синхронно с ведущим");
}
async function publish(id,ms,paused){if(!member?.host||!validId(id)||busy)return;queued={id,ms:Math.max(0,Math.min(86400000,Math.round(ms))),paused:!!paused,epoch};
 if(publishing)return;publishing=true;const original=epoch;try{while(queued&&epoch===original){const next=queued;queued=null;const s=await rpc("ct_room_publish",{p_token:member.token,p_video:next.id,p_position_ms:next.ms,p_paused:next.paused});if(epoch!==original)break;s.received=performance.now();render(s);lastPublish=performance.now();net("На связи")}}
 catch(e){if(epoch===original){error(explain(e));net("Связь прервана")}}
 finally{if(epoch===original)publishing=false}
}
function hostUpdate(force=false){if(feedMode||!member?.host||!validId(videoId)||!ready||!visible||busy)return;if(force||performance.now()-lastPublish>3500)publish(videoId,position*1000,!playing)}
window.addEventListener("message",e=>{if(!player||e.origin!==playerOrigin||e.source!==player.contentWindow||e.data?.["x-tiktok-player"]!==true)return;
 const {type,value}=e.data;if(type==="onPlayerReady"){ready=true;if(state&&!state.host)apply(state,true);else sync("Плеер готов · нажмите воспроизведение")}
 else if(type==="onCurrentTime"&&value&&Number.isFinite(value.currentTime)&&Number.isFinite(value.duration)){position=Math.max(0,value.currentTime);duration=Math.max(0,value.duration);if(member?.host&&playing)hostUpdate()}
 else if(type==="onStateChange"&&[-1,0,1,2,3].includes(value)){const was=playing;playing=value===1;if(member?.host&&was!==playing)hostUpdate(true)}
 else if(type==="onError"||type==="onPlayerError"){sync("TikTok не смог открыть ролик. Проверьте его доступность или нажмите воспроизведение.");if(member?.host){playing=false;hostUpdate(true)}}
});
async function poll(){if(!member||pollingEpoch===epoch)return;const nowEpoch=epoch;pollingEpoch=nowEpoch;try{const s=await rpc("ct_room_state",{p_token:member.token});if(epoch!==nowEpoch)return;if(!s)throw Error("ROOM_CLOSED");s.received=performance.now();if(!state||s.revision>=state.revision){render(s);if(!s.host)apply(s)}net("На связи");error()}
 catch(e){if(epoch!==nowEpoch)return;if(String(e.message).includes("ROOM_CLOSED")){reset();error("Ведущий закрыл комнату или отключился.");return}net("Переподключение…");error(explain(e))}
 finally{if(member&&epoch===nowEpoch){pollingEpoch=-1;timer=setTimeout(poll,member?.host?1800:1100)}}
}
async function enter(host){if(busy||member)return;const name=$("name").value.trim();const code=normalizeCode($("joinCode").value);if(!name||name.length>24){error("Введите имя от 1 до 24 символов.");return}if(!host&&!/^[A-F0-9]{12}$/.test(code)){error("Введите 12 символов кода приглашения.");return}
 busyUI(true);error();try{const s=await rpc(host?"ct_create_room":"ct_join_room",host?{p_name:name}:{p_code:code,p_name:name});if(!s?.token)throw Error("ROOM_NOT_FOUND");epoch++;member={token:s.token,host:s.host};s.received=performance.now();enabled=!!s.host;$("lobby").hidden=true;$("inside").hidden=false;render(s);net("На связи");poll()}
 catch(e){error(explain(e))}finally{busyUI(false)}
}
$("create").onclick=()=>enter(true);$("join").onclick=()=>enter(false);
$("setVideo").onclick=async()=>{if(!member?.host||busy)return;window.ctFeedStop();const id=parseId($("video").value);if(!id){error("Нужна полная HTTPS-ссылка на публичное видео TikTok или его ID.");return}error();busyUI(true);queued=null;try{for(let i=0;publishing&&i<100;i++)await new Promise(r=>setTimeout(r,100));if(publishing)throw Error("RETRY");post("pause");const s=await rpc("ct_room_publish",{p_token:member.token,p_video:id,p_position_ms:0,p_paused:true});s.received=performance.now();render(s);load(id);$("video").value="";lastPublish=performance.now();net("На связи")}catch(e){error(explain(e))}finally{busyUI(false)}};
$("enable").onclick=()=>{enabled=true;$("enable").hidden=true;if(state)apply(state,true);sync("Подключаю просмотр. Если TikTok требует, нажмите на видео.")};
$("invite").onclick=async()=>{if(!state)return;const code=formatCode(state.code),text="Заходи в мою комнату CrystalTok! Код: "+code;try{if(navigator.clipboard?.writeText)await navigator.clipboard.writeText(text);else{const t=document.createElement("textarea");t.value=text;document.body.append(t);t.select();const ok=document.execCommand("copy");t.remove();if(!ok)throw Error("copy")}error("Приглашение скопировано.")}catch(_){const selection=window.getSelection(),range=document.createRange();range.selectNodeContents($("code"));selection.removeAllRanges();selection.addRange(range);error("Код выделен. Нажмите Ctrl+C, чтобы скопировать.")}};
$("leave").onclick=async()=>{if(!member||busy)return;busyUI(true);const tok=member.token;try{await rpc("ct_leave_room",{p_token:tok});reset();error()}catch(e){error(explain(e))}finally{busyUI(false)}};
// Only used by native local shell when the separate room panel is hidden.
window.ctVisibility=show=>{visible=!!show;if(!show&&member){if(member.host&&feedMode)return;if(member.host&&playing){post("pause");playing=false;publish(videoId,position*1000,true)}else post("pause")}else if(show&&state&&!state.host)apply(state,true)};

// Native host polls this one local flag; the remote TikTok view has no binding.
$("startFeed").onclick=()=>{if(!member?.host||busy)return;feedWanted=true;$("feedStatus").textContent="Открываю ленту…";error()};
window.ctFeedRequest=()=>member?.host&&feedWanted?"start":member?.host&&feedMode?"active":"off";
window.ctFeedStart=()=>{if(!member?.host||!feedWanted)return false;feedWanted=false;feedMode=true;feedLast=null;feedCandidate=null;feedMatches=0;feedMissing=0;post("pause");dropPlayer();$("feedStatus").textContent="Показ ленты включён";return true};
window.ctFeedStop=()=>{const was=feedMode;feedWanted=false;feedMode=false;feedCandidate=null;feedMatches=0;feedMissing=0;if(was&&member?.host&&feedLast){publish(feedLast.id,feedLast.ms,true)}const last=feedLast;feedLast=null;$("feedStatus").textContent=offline&&last?"Тест: передан ID "+last.id:"Показ выключен";return true};
window.ctFeedSample=sample=>{
 if(!feedMode||!member?.host)return;
 if(!sample||!validId(sample.id)||!Number.isInteger(sample.ms)||sample.ms<0||sample.ms>86400000||typeof sample.paused!=="boolean"){
   feedCandidate=null;feedMatches=0;
   if(++feedMissing>=3&&feedLast&&!feedLast.paused){publish(feedLast.id,feedLast.ms,true);feedLast={...feedLast,paused:true}}
   return;
 }
 feedMissing=0;
 if(feedCandidate!==sample.id){feedCandidate=sample.id;feedMatches=1;return}
 if(++feedMatches<2)return;
 const prev=feedLast;
 const changed=!prev||prev.id!==sample.id||prev.paused!==sample.paused;
 const stale=performance.now()-lastPublish>2800;
 feedLast=sample;
 if(changed||stale)publish(sample.id,sample.ms,sample.paused);
};
window.ctAccent=c=>{if(/^#[a-f0-9]{6}$/i.test(c))document.documentElement.style.setProperty("--accent",c)};
if(offline){$("sub").textContent="Локальный тест комнат · сеть и медиаконтент не загружаются.";net("Локальный тест")}
})();
