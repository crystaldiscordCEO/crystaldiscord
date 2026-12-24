import { chromium as pw } from 'playwright-core';import chromium from '@sparticuz/chromium';
import {PGlite} from '@electric-sql/pglite';import {readFile,mkdtemp,writeFile} from 'node:fs/promises';import {tmpdir} from 'node:os';import {join} from 'node:path';import {pathToFileURL} from 'node:url';import assert from 'node:assert/strict';
const root=new URL('../',import.meta.url),dir=await mkdtemp(join(tmpdir(),'ct-room-')),file=join(dir,'room.html');
const template=await readFile(new URL('ui/room.html',root),'utf8'),js=await readFile(new URL('ui/room.js',root),'utf8');
await writeFile(file,template.replace('__ROOM_SCRIPT__',js).replace('__ROOM_CONFIG__',JSON.stringify({url:'https://lnijaxzpveuarksbntii.supabase.co',key:'TEST_ONLY'})).replace('__OFFLINE__','false').replace('__ROOM_ACCENT__','"#b49cff"'));
const db=new PGlite();await db.exec('create role anon;create role authenticated;');await db.exec(await readFile(new URL('supabase/crystaltok_rooms.sql',root),'utf8'));await db.exec(await readFile(new URL('supabase/crystaltok_room_links.sql',root),'utf8'));await db.exec('set role anon');
const browser=await pw.launch({executablePath:await chromium.executablePath(),args:chromium.args,headless:true});const context=await browser.newContext({viewport:{width:1250,height:850}});
const permitted=new Set(['ct_create_room','ct_join_room','ct_room_state','ct_room_publish','ct_room_publish_v2','ct_leave_room']);const errors=[],unexpected=[];
const headers={'access-control-allow-origin':'*','access-control-allow-headers':'apikey,content-type','access-control-allow-methods':'POST, OPTIONS','content-type':'application/json'};
const fakePlayer=`<!doctype html><meta charset="utf-8"><button id="play">Play mock</button><button id="pause">Pause mock</button><button id="fail">Error mock</button><div id="state">paused</div><div id="pos">0</div><script>
let time=0,playing=false;const send=(type,value)=>parent.postMessage({"x-tiktok-player":true,type,value},'*');
function state(p){playing=p;document.querySelector('#state').textContent=p?'playing':'paused';send('onStateChange',p?1:2)}
document.querySelector('#play').onclick=()=>state(true);document.querySelector('#pause').onclick=()=>state(false);document.querySelector('#fail').onclick=()=>send('onPlayerError',{errorCode:2001,errorType:'SERVER_ERROR'});
window.addEventListener('message',e=>{if(e.source!==parent||e.data?.['x-tiktok-player']!==true)return;const {type,value}=e.data;if(type==='play')state(true);if(type==='pause')state(false);if(type==='seekTo'){time=value;document.querySelector('#pos').textContent=String(time);send('onCurrentTime',{currentTime:time,duration:40})}});
setInterval(()=>{if(playing)time+=.2;document.querySelector('#pos').textContent=String(time);send('onCurrentTime',{currentTime:time,duration:40})},200);setTimeout(()=>send('onPlayerReady'),50);
</script>`;
await context.route('https://**/*',async route=>{
 const req=route.request(),u=new URL(req.url());
 if(u.hostname==="lnijaxzpveuarksbntii.supabase.co"){
  if(req.method()==="OPTIONS")return route.fulfill({status:204,headers});
  const name=u.pathname.split('/').pop();assert.ok(permitted.has(name));const args=req.postDataJSON();
  // Real SQL runs against the local isolated PGlite database only.
  const values=Object.values(args),params=values.map((_,i)=>'$'+(i+1)).join(',');
  try{const r=await db.query('select public.'+name+'('+params+') as v',values);return route.fulfill({status:200,headers,body:JSON.stringify(r.rows[0].v)})}catch(e){return route.fulfill({status:400,headers,body:JSON.stringify({message:e.message})})}
 }
 if(u.hostname==="www.tiktok.com"&&/^\/player\/v1\/\d{17,22}$/.test(u.pathname))return route.fulfill({status:200,contentType:'text/html',body:fakePlayer});
 unexpected.push(req.url());return route.abort();
});
const host=await context.newPage(),guest=await context.newPage();for(const p of [host,guest])p.on('pageerror',e=>errors.push(String(e)));
await Promise.all([host.goto(pathToFileURL(file).href),guest.goto(pathToFileURL(file).href)]);
await host.locator('#name').fill('Ведущий');await host.locator('#create').click();await host.locator('#inside').waitFor({state:'visible'});
const code=await host.locator('#code').textContent();assert.match(code,/^[A-F0-9]{4}-[A-F0-9]{4}-[A-F0-9]{4}$/);
await guest.locator('#name').fill('Гость');await guest.locator('#joinCode').fill(code);await guest.locator('#join').click();await guest.locator('#inside').waitFor({state:'visible'});
assert.equal(await guest.locator('#hostControls').isVisible(),false);await host.waitForFunction(()=>document.querySelector('#count').textContent==='2');
await host.locator('#manual summary').click();await host.locator('#video').fill('https://evil.example/@test/video/1234567890123456789');await host.locator('#setVideo').click();assert.match(await host.locator('#error').textContent(),/полная HTTPS/);
const id='1234567890123456789',id2='2234567890123456789';
await host.locator('#video').fill('https://www.tiktok.com/@mock/video/'+id);await host.locator('#setVideo').click();
await host.frameLocator('iframe').locator('#play').click();
await guest.locator('#enable').waitFor({state:'visible'});await guest.locator('#enable').click();
await guest.frameLocator('iframe').locator('#state').waitFor({state:'visible'});
await guest.frameLocator('iframe').locator('#state').filter({hasText:'playing'}).waitFor();
await host.frameLocator('iframe').locator('#pause').click();await guest.frameLocator('iframe').locator('#state').filter({hasText:'paused'}).waitFor();
await host.locator('#video').fill(id2);await host.locator('#setVideo').click();await guest.waitForFunction(id=>document.querySelector('iframe')?.src.includes('/'+id+'?'),id2);
await host.locator('#startFeed').click();
assert.equal(await host.evaluate(()=>window.ctFeedRequest()),'start');
await host.evaluate(()=>{window.ctFeedStart();window.ctVisibility(false)});
const f1='3234567890123456789',f2='4234567890123456789';
for(const id of [f1,f2]){
  await host.evaluate(id=>{window.ctFeedSample({id,path:'/@mock/video/'+id,ms:1000,paused:false});window.ctFeedSample({id,path:'/@mock/video/'+id,ms:1000,paused:false})},id);
  await guest.waitForFunction(id=>document.querySelector('iframe')?.src.includes('/'+id+'?'),id);
  await guest.frameLocator('iframe').locator('#state').filter({hasText:'playing'}).waitFor();
}
// The exact server error reported by the user must remain visible after polls,
 // show explicit recovery, and preserve the room's canonical post path.
await guest.frameLocator('iframe').locator('#fail').click();
await guest.locator('#sync').filter({hasText:'2001'}).waitFor();
await guest.locator('#retryPlayer').waitFor({state:'visible'});
await guest.locator('#openDirect').click();
let direct=await guest.evaluate(()=>window.ctGuestRequest());assert.equal(direct.mode,'start');assert.equal(direct.path,'/@mock/video/'+f2);
await guest.evaluate(()=>{window.ctGuestStart();window.ctVisibility(false)});
const f3='5234567890123456789';
await host.evaluate(id=>{window.ctFeedSample({id,path:'/@mock/video/'+id,ms:2000,paused:false});window.ctFeedSample({id,path:'/@mock/video/'+id,ms:2000,paused:false})},f3);
await guest.waitForFunction(id=>window.ctGuestRequest().id===id,f3);
direct=await guest.evaluate(()=>window.ctGuestRequest());assert.equal(direct.mode,'active');assert.equal(direct.path,'/@mock/video/'+f3);
await guest.evaluate(()=>{window.ctGuestStop();window.ctVisibility(true)});
await guest.locator('#enable').click();
await guest.waitForFunction(id=>document.querySelector('iframe')?.src.includes('/'+id+'?'),f3);
await host.evaluate(()=>{window.ctFeedStop();window.ctVisibility(true)});
await guest.frameLocator('iframe').locator('#state').filter({hasText:'paused'}).waitFor();
assert.equal(await host.evaluate(()=>window.ctFeedRequest()),'off');
await host.locator('#leave').click();await guest.locator('#lobby').waitFor({state:'visible'});assert.match(await guest.locator('#error').textContent(),/закрыл|отключился/);
assert.deepEqual(unexpected,[]);assert.deepEqual(errors,[]);await browser.close();await db.close();console.log('PASS two isolated clients, real local SQL, mocked official player, host-only role, join by code, play/pause, new video, host close. No live TikTok content or Supabase traffic.');
