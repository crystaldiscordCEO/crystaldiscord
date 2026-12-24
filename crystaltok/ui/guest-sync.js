/* Official top-level TikTok page only; no media URLs, requests, credentials or
   private page state. One play request per host pause/play transition; browser
   autoplay restrictions and TikTok availability remain authoritative. */
((s)=>{
 "use strict";
 if(!s||!["https://www.tiktok.com","https://tiktok.com"].includes(location.origin)||
    location.pathname.replace(/\/$/,"")!==s.path||!/^\/@[A-Za-z0-9._]{1,24}\/video\/[0-9]{17,22}$/.test(s.path)||
    s.path.split("/").at(-1)!==s.id)return "waiting";
 let best=null,score=0;
 for(const v of document.querySelectorAll("video")){
   const r=v.getBoundingClientRect(),c=getComputedStyle(v);
   if(r.width<80||r.height<100||c.display==="none"||c.visibility==="hidden"||+c.opacity===0||v.readyState<1)continue;
   const visible=Math.max(0,Math.min(innerWidth,r.right)-Math.max(0,r.left))*Math.max(0,Math.min(innerHeight,r.bottom)-Math.max(0,r.top))/(r.width*r.height);
   if(visible>=.6&&visible>score){best=v;score=visible}
 }
 if(!best)return "waiting";
 const key="__crystalTokGuestSync";
 const old=window[key];
 const state=old&&old.id===s.id&&old.video===best?old:{id:s.id,video:best,paused:null,lastSeek:0,attempted:false,blocked:false};
 window[key]=state;
 if(state.paused!==s.paused){state.paused=s.paused;state.attempted=false;state.blocked=false}
 const now=performance.now(),duration=Number.isFinite(best.duration)?best.duration:86400;
 const position=Math.max(0,Math.min(duration,s.ms/1000));
 if(!s.skipSeek&&Math.abs(best.currentTime-position)>2&&now-state.lastSeek>1300){
   try{best.currentTime=position;state.lastSeek=now}catch(_){}
 }
 if(s.paused){if(!best.paused)best.pause();return "paused"}
 if(!best.paused){state.blocked=false;return "playing"}
 if(!state.attempted){
   state.attempted=true;
   // Do not retry a denied autoplay or try to bypass a private/unavailable post.
   try{const result=best.play();if(result?.catch)result.catch(()=>{state.blocked=true})}catch(_){state.blocked=true}
 }
 return state.blocked||best.paused?"gesture":"playing";
})
