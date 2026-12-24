/* One currently visible public post only. No private state, account details,
   media source URLs, storage, cookies, or network requests. */
(()=>{
 "use strict";
 if(location.origin!=="https://www.tiktok.com"&&location.origin!=="https://tiktok.com")return null;
 const route=location.pathname;
 if(!/^\/(?:foryou\/?|following\/?|friends\/?|@[^/]+\/video\/\d{17,22}\/?|)$/.test(route))return null;
 const idPattern=/^\d{17,22}$/;
 const publicPath=href=>{
   try{const u=new URL(href,location.origin);if(!["https://www.tiktok.com","https://tiktok.com"].includes(u.origin)||u.username||u.password||u.port)return "";
     return u.pathname.match(/^\/@[A-Za-z0-9._]{1,24}\/video\/\d{17,22}\/?$/)?.[0].replace(/\/$/,"")||""}catch(_){return ""}
 };
 const pathID=p=>p?.split("/").at(-1)||"";
 const W=innerWidth,H=innerHeight;
 let best=null,score=0;
 for(const v of document.querySelectorAll("video")){
   const r=v.getBoundingClientRect();if(r.width<80||r.height<100)continue;
   const c=getComputedStyle(v);if(c.visibility==="hidden"||c.display==="none"||+c.opacity===0)continue;
   const w=Math.max(0,Math.min(W,r.right)-Math.max(0,r.left)),h=Math.max(0,Math.min(H,r.bottom)-Math.max(0,r.top));
   const fraction=w*h/(r.width*r.height);if(fraction<.6)continue;
   const distance=Math.abs((r.top+r.bottom)/2-H/2)/Math.max(H,1);
   const s=fraction-distance+(v.paused?0:.15);
   if(s>score){best=v;score=s}
 }
 if(!best)return null;
 // Prefer the active item's own public permalink. Only look in its bounded
 // ancestors, and stop if more than one candidate post appears.
 let id="",path="";
 const direct=publicPath(location.href);
 let node=best;
 for(let depth=0;node&&depth<12;depth++,node=node.parentElement){
   if(node===document.body||node===document.documentElement)break;
   const ids=new Map();
   const add=(i,p="")=>{if(idPattern.test(i))ids.set(i,p||ids.get(i)||"")};
   if(node.matches?.("a[href]")){const p=publicPath(node.getAttribute("href"));if(p)add(pathID(p),p)}
   for(const attr of ["data-video-id","data-item-id"]){const x=node.getAttribute?.(attr);if(x)add(x)}
   for(const a of node.querySelectorAll('a[href*="/video/"],[data-video-id],[data-item-id]')){
     if(a.matches("a")){const p=publicPath(a.getAttribute("href"));if(p)add(pathID(p),p)}
     else for(const attr of ["data-video-id","data-item-id"]){const x=a.getAttribute(attr);if(x)add(x)}
     if(ids.size>1)break;
   }
   if(ids.size>1)break;
   if(ids.size===1){const [i,p]=[...ids][0];if(id&&i!==id)break;id=i;if(p){path=p;break}}
 }
 if(!id&&direct){id=pathID(direct);path=direct}
 if(id&&direct&&pathID(direct)===id&&!path)path=direct;
 if(!idPattern.test(id))return null;
 const ms=Math.round(best.currentTime*1000);
 if(!Number.isFinite(ms)||ms<0||ms>86400000)return null;
 return {id,path,ms,paused:!!(best.paused||best.ended||best.readyState<1)};
})()
