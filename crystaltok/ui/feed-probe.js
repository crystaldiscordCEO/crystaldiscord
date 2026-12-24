/* One currently visible video only, no media downloads, storage, cookies,
   background feed API, account info, or navigation URL sent to the room. */
(()=>{
 "use strict";
 if(location.origin!=="https://www.tiktok.com"&&location.origin!=="https://tiktok.com")return null;
 const route=location.pathname;
 if(!/^\/(?:foryou\/?|following\/?|friends\/?|@[^/]+\/video\/\d{17,22}\/?|)$/.test(route))return null;
 const idPattern=/^\d{17,22}$/;
 const publicId=href=>{
   try{const u=new URL(href,location.origin);if(u.origin!==location.origin&&u.origin!=="https://www.tiktok.com"&&u.origin!=="https://tiktok.com")return "";
   if(u.username||u.password||u.port)return "";return u.pathname.match(/^\/@[^/]+\/video\/(\d{17,22})\/?$/)?.[1]||""}catch(_){return ""}
 };
 const W=innerWidth,H=innerHeight;
 let best=null,score=0;
 for(const v of document.querySelectorAll("video")){
   const r=v.getBoundingClientRect();if(r.width<80||r.height<100||v.readyState<1)continue;
   const c=getComputedStyle(v);if(c.visibility==="hidden"||c.display==="none"||+c.opacity===0)continue;
   const w=Math.max(0,Math.min(W,r.right)-Math.max(0,r.left)),h=Math.max(0,Math.min(H,r.bottom)-Math.max(0,r.top));
   const fraction=w*h/(r.width*r.height);if(fraction<.6)continue;
   const distance=Math.abs((r.top+r.bottom)/2-H/2)/Math.max(H,1);
   const s=fraction-distance+(v.paused?0:.15);
   if(s>score){best=v;score=s}
 }
 if(!best)return null;
 // Prefer the active item's own public permalink. Do not select unrelated
 // posts elsewhere on the page or inspect private application state.
 let id="";
 const direct=publicId(location.href);
 let node=best;
 for(let depth=0;node&&depth<9;depth++,node=node.parentElement){
   if(node===document.body||node===document.documentElement)break;
   const ids=new Set();
   if(node.matches?.("a[href]")){const x=publicId(node.getAttribute("href"));if(x)ids.add(x)}
   const explicit=node.getAttribute?.("data-video-id");if(explicit&&idPattern.test(explicit))ids.add(explicit);
   for(const a of node.querySelectorAll('a[href*="/video/"],[data-video-id]')){
     const x=a.matches("a")?publicId(a.getAttribute("href")):a.getAttribute("data-video-id");
     if(x&&idPattern.test(x))ids.add(x);if(ids.size>1)break;
   }
   if(ids.size===1){id=[...ids][0];break}if(ids.size>1)break;
 }
 if(!id&&direct)id=direct;
 if(!idPattern.test(id))return null;
 const ms=Math.round(best.currentTime*1000);
 if(!Number.isFinite(ms)||ms<0||ms>86400000)return null;
 return {id,ms,paused:!!(best.paused||best.ended)};
})()
