import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {test} from 'node:test';
import {transform} from 'esbuild';
import {canLabelSide, commonSide, comparisonImageType, flankRegion, regionFromCorners} from '../src/crevalue/photo-workshop.js';

test('check still-image dimensions before starting a browser decoder',()=>{
  const png=new ArrayBuffer(45), view=new DataView(png), pngBytes=new Uint8Array(png);
  view.setUint32(0,0x89504e47);view.setUint32(4,0x0d0a1a0a);view.setUint32(8,13);
  pngBytes.set(Buffer.from('IHDR'),12);pngBytes.set(Buffer.from('IDAT'),37);
  view.setUint32(16,8000);view.setUint32(20,5000);
  assert.equal(comparisonImageType(png),'image/png');
  view.setUint32(20,5001);assert.throws(()=>comparisonImageType(png),/4천만/);
  view.setUint32(20,5000);pngBytes.set(Buffer.from('acTL'),37);assert.throws(()=>comparisonImageType(png),/정지 사진/);
  const webp=new Uint8Array(30);webp.set(Buffer.from('RIFF'));webp.set(Buffer.from('WEBPVP8X'),8);
  assert.equal(comparisonImageType(webp.buffer),'image/webp');
  webp[20]=2;assert.throws(()=>comparisonImageType(webp.buffer),/정지 사진/);
  const jpeg=Uint8Array.from([255,216,255,225,0,3,0,255,194,0,8,8,0,48,0,64,1]);
  assert.equal(comparisonImageType(jpeg.buffer),'image/jpeg');
  assert.throws(()=>comparisonImageType(new ArrayBuffer(2)),/JPG/);
});

test('only a confident, separately identified flank of this photo can become an automatic original crop', () => {
  const stroke={radius:.01,points:[[.2,.3],[.65,.75]]};
  const selection={photoId:'p',strokes:[stroke,stroke,stroke,stroke]};
  const parts={body:selection,face:selection,dorsal:selection};
  const crop=selections=>flankRegion({selections},'p',100,100);
  assert.ok(crop(parts).width>.4);
  assert.equal(crop({body:selection}),null);
  assert.equal(crop({...parts,face:{...selection,photoId:'other'}}),null);
  assert.equal(flankRegion({selections:parts,uncertain:true},'p',100,100),null);
  assert.equal(crop({...parts,body:{...selection,strokes:[{...stroke,erase:true},{...stroke,erase:true}]}}),null);
});

test('manual crop works in either direction and compares only documented sides by default', () => {
  assert.deepEqual(regionFromCorners([.75,.75],[.25,.25]),{x:.25,y:.25,width:.5,height:.5});
  assert.equal(regionFromCorners([.5,.5],[.501,.501]),null);
  assert.equal(regionFromCorners([NaN,0],[1,1]),null);
  assert.equal(commonSide([{angle:'좌측'},{angle:'우측'}],[{angle:'우측'}]),'우측');
  assert.equal(commonSide([{angle:'우측'}],[{angle:'미지정'}]),'우측');
  assert.equal(canLabelSide('등'),false);
  assert.equal(canLabelSide('우측'),false);
  assert.equal(canLabelSide('미지정'),true);
  assert.equal(canLabelSide(undefined),true);
});

test('private function authenticates every asset, including the access check, before returning bytes', async () => {
  const source=await readFile(new URL('../supabase/functions/crevalue-photo-workshop/index.ts',import.meta.url),'utf8');
  const wrapper=source.replace(/^import[^;]+;/,'').replace('Deno.serve(', 'return (');
  const compiled=await transform('function make(Deno, fetch, ownerId, workerGzip, templatePng){'+wrapper+'}',{loader:'ts'});
  const make=new Function(compiled.code+';return make;')();
  const dummyDeno={env:{get:()=> 'https://test.invalid'}};
  let verifiedId='someone-else', authUp=true, checks=0;
  const forwarded=[];
  const verify=async(url,{headers})=>{
    assert.ok(url.endsWith('/auth/v1/user')); forwarded.push([headers.authorization,verifiedId==='owner-fixture'?'Bearer valid':'Bearer ordinary']); checks++;
    return Response.json({id:verifiedId},{status:authUp?200:503});
  };
  const binary=Buffer.from('test worker'), template=Buffer.from('test template');
  const api=make(dummyDeno,verify,'owner-fixture',gzipSync(binary).toString('base64'),template.toString('base64'));
  const call=(asset,token,origin='https://bosshw.github.io')=>api(new Request('https://test.invalid/?asset='+asset,{headers:{Origin:origin,...(token?{Authorization:'Bearer '+token}:{})}}));
  for (const asset of ['access','worker','base']) {
    assert.equal((await call(asset,'')).status,401);
    const other=await call(asset,'ordinary'); assert.equal(other.status,403); assert.equal(await other.text(),'');
  }
  assert.equal(checks,3);
  verifiedId='owner-fixture';
  assert.equal((await call('access','valid')).status,204);
  assert.equal(await (await call('worker','valid')).text(),'test worker');
  assert.equal(await (await call('base','valid')).text(),'test template');
  assert.equal((await call('unknown','valid')).status,404);
  assert.equal((await call('worker','valid','https://unrelated.invalid')).status,403);
  assert.equal((await call('access','valid','http://127.0.0.1:58113')).status,204);
  assert.equal((await call('access','valid','http://localhost.example:4264')).status,403);
  authUp=false;
  assert.equal((await call('worker','valid')).status,503);
  for (const [actual,expected] of forwarded) assert.equal(actual,expected);
});

test('manual tools can recover from a renderer outage only for a server-verified owner',async t=>{
  const source=await readFile(new URL('../src/crevalue/photo-workshop.js',import.meta.url),'utf8');
  const built=await transform(source,{format:'esm',define:{CREVALUE_PHOTO_URL:'"https://example.invalid/functions/v1/workshop"',CREVALUE_PHOTO_KEY:'"public-fixture"',CREVALUE_PHOTO_OWNER:'"owner"'}});
  const {verifyWorkshopOwner}=await import('data:text/javascript;base64,'+Buffer.from(built.code).toString('base64'));
  const bridge={isOwner:()=>true,ensure:async()=>{},token:()=>'fixture'};
  const signal=new AbortController().signal;
  let status=503, userId='owner', authCalls=0;
  t.mock.method(globalThis,'fetch',async url=>{
    if (new URL(url).pathname==='/auth/v1/user') {authCalls++;return Response.json({id:userId});}
    return new Response(null,{status});
  });
  await verifyWorkshopOwner(bridge,signal);
  userId='other';await assert.rejects(verifyWorkshopOwner(bridge,signal),/대표님/);
  status=403;userId='owner';await assert.rejects(verifyWorkshopOwner(bridge,signal),/대표님/);
  assert.equal(authCalls,2);
  let renewalAttempts=0;bridge.ensure=async()=>{renewalAttempts++;throw Error('갱신 시간 초과');};
  await assert.rejects(verifyWorkshopOwner(bridge,signal),/갱신 시간 초과/);assert.equal(renewalAttempts,1);assert.equal(authCalls,2);
});

test('concurrent workshop assets wait for the same owner session renewal',async t=>{
  const source=await readFile(new URL('../src/crevalue/photo-workshop.js',import.meta.url),'utf8');
  const built=await transform(source,{format:'esm',define:{CREVALUE_PHOTO_URL:'"https://example.invalid/workshop"',CREVALUE_PHOTO_KEY:'"public-test"'}});
  const {photoAsset}=await import('data:text/javascript;base64,'+Buffer.from(built.code).toString('base64'));
  let finish, checks=0, requests=0;
  const bridge={isOwner:()=>true,token:()=>'test-session',ensure:()=>{checks++;return new Promise(resolve=>{finish=resolve;});}};
  t.mock.method(globalThis,'fetch',async (_url,options)=>{assert.equal(options.headers.Authorization,'Bearer test-session');requests++;return new Response(null,{status:200});});
  const signal=new AbortController().signal;
  const both=Promise.all(['worker','base'].map(name=>photoAsset(bridge,name,signal)));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(checks,1);assert.equal(requests,0);
  const closed=new AbortController();
  const abandoned=photoAsset(bridge,'access',closed.signal);closed.abort();
  await assert.rejects(abandoned,{name:'AbortError'});
  finish();await both;assert.equal(checks,1);assert.equal(requests,2);
});

test('normal sync and workshop calls share renewal and a late response cannot restore a signed-out user',async()=>{
  const source=await readFile(new URL('../src/app.jsx',import.meta.url),'utf8');
  const sync=source.slice(source.indexOf('const SYNC = {'));
  const methods=sync.slice(sync.indexOf('  async refresh() {'),sync.indexOf('  /* ── 로컬'));
  const api=new Function('return ({'+methods+'})')();
  let session={access_token:'first',refresh_token:'refresh-a',expires_at:0}, finish, network=0;
  Object.assign(api,{ses:()=>session,userId:()=>session?.id || '',saveSes:value=>{session=value;},saveSt:()=>{},api:()=>{network++;return new Promise(resolve=>{finish=resolve;});}});
  const first=api.ensureSession(),second=api.ensureSession();
  assert.equal(network,1);
  finish(Response.json({access_token:'second',refresh_token:'refresh-b',expires_in:3600}));
  await Promise.all([first,second]);assert.equal(session.access_token,'second');
  session.expires_at=0;
  const outgoing=api.ensureSession();api.signOut();finish(Response.json({access_token:'obsolete'}));
  await assert.rejects(outgoing);assert.equal(session,null);
  session={access_token:'other',refresh_token:'refresh-c',expires_at:0};
  const stopped=api.ensureSession();finish(new Response(null,{status:503}));
  await assert.rejects(stopped);assert.equal(session.access_token,'other');
  session.id='same-fixture-account';
  const fromTab=api.ensureSession();
  session={...session,access_token:'from-another-tab',refresh_token:'newer-refresh',expires_at:Date.now()+3600000};
  finish(new Response(null,{status:401}));await fromTab;assert.equal(session.access_token,'from-another-tab');
});

test('failed synchronization records the error only for the login that started it',async()=>{
  const source=await readFile(new URL('../src/app.jsx',import.meta.url),'utf8');
  const sync=source.slice(source.indexOf('const SYNC = {'));
  const method=sync.slice(sync.indexOf('  async run(reason'),sync.indexOf('  /* ── 첫 연결'));
  const api=new Function('VER','return ({'+method+'})')({blocked:()=>false});
  const saved=[];
  let id='owner', explicitChange=false;
  Object.assign(api,{active:()=>true,userId:()=>id,loggedIn:()=>!!id,emit:()=>{},saveSt:state=>saved.push(state),
    ensureSession:async()=>{if(explicitChange)api.loginGeneration++;else id='';throw Error('fixture sync failed');},loginGeneration:0});
  await api.run();assert.equal(saved[0].lastError,'fixture sync failed');
  saved.length=0;id='owner';explicitChange=true;
  await api.run();assert.deepEqual(saved,[]);
});
