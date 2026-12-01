import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {publicConfig} from '../scripts/crevalue/server.mjs';
import {profileFor, scoreObservation} from '../src/crevalue/engine.js';

const root=fileURLToPath(new URL('../',import.meta.url)), home=process.argv[2];
if (!home) throw Error('홈페이지 프로젝트의 경로를 입력해 주세요.');
const qa=path.join(root,'.crevalue-qa','photo-workshop');
await mkdir(qa,{recursive:true});
const photos=[1,2].map(n=>path.join(home,'public/photo-workshop','photo'+n+'.webp'));

const pack=await readFile(path.join(root,'supabase/functions/crevalue-photo-workshop/assets.ts'),'utf8').catch(error=>{if(error.code==='ENOENT')throw Error('먼저 scripts/crevalue/pack-photo-workshop.mjs에 같은 홈페이지 경로를 주어 비공개 템플릿을 준비해 주세요.');throw error;});
const worker=gunzipSync(Buffer.from(JSON.parse(pack.match(/export const workerGzip = ("[^"]+")/)[1]),'base64'));
assert.equal(createHash('sha256').update(worker).digest('hex'),'4bd6c06830d294f5280593a6457de7e7e812e4fb598ccc432d9620afadff7061');
const base=Buffer.from(JSON.parse(pack.match(/export const templatePng = ("[^"]+")/)[1]),'base64');
const workshopEndpoint=new URL('/functions/v1/crevalue-photo-workshop',(await publicConfig()).url);
const profile=profileFor(['lilly']);
const jobs=await Promise.all(photos.slice(0,2).map(async (file,i)=>{
  const photo={id:'photo-'+i,angle:i?'미지정':'좌측',fired:'미확인',dataUrl:'data:image/webp;base64,'+(await readFile(file)).toString('base64')};
  const observation={subject:'gecko',strengths:[],limitations:[],suggestions:[],summary:'시험 관찰',tail:'미확인',lighting:'미확인',traits:Object.keys(profile.weights).map(id=>({id,observable:true,level:2,confidence:.5,photoIds:[photo.id],observation:'관찰',reason:'원본'}))};
  return {id:'job-'+i,name:'시험 '+i,createdAt:'2026-12-01T00:00:0'+i+'Z',photos:[photo],status:'completed',result:scoreObservation(observation,profile,'manual')};
}));
const html='<!doctype html><html lang="ko"><meta name="viewport" content="width=device-width, initial-scale=1"><style>body{margin:0;font-family:system-ui;--border:#cfc4bd;--bg3:#f3efea;--accent:#80384a;--text:#342d2b;--accent-soft:#f4e6eb;--card:white}.card{border:1px solid var(--border);border-radius:14px}.btn,.chip-btn{padding:8px;border:1px solid var(--border);border-radius:8px;background:white}*{box-sizing:border-box}</style><main id="app"></main><script src="vendor/preact-shim.min.js"></script><script src="crevalue.min.js"></script><script>ReactDOM.createRoot(document.getElementById("app")).render(React.createElement(window.CREG_VALUE.Screen,{bridge:window.bridge,navigate:()=>{}}));</script></html>';
const server=createServer(async(req,res)=>{
  const pathname=new URL(req.url,'http://localhost').pathname.replace(/^\/cregunseol-app\//,'');
  if (!pathname) {res.setHeader('Content-Type','text/html;charset=utf-8');res.end(html);return;}
  if (!['vendor/preact-shim.min.js','crevalue.min.js'].includes(pathname)) {res.writeHead(404);res.end();return;}
  try {const data=await readFile(path.join(root,pathname));res.setHeader('Content-Type','application/javascript');res.end(data);}
  catch {res.writeHead(500);res.end('Fixture script unavailable');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port, url=origin+'/cregunseol-app/';
let browser;
try {
  browser=await chromium.launch({channel:'chrome',headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},locale:'ko-KR'});
  const requests=[],errors=[];
  let allowed=true, retryTemplate=true;
  page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{
    const target=new URL(req.url()); if(!['http:','https:'].includes(target.protocol))return;
    const expected=target.href==='http://127.0.0.1:4264/api/status' || (target.origin===origin ? !target.search && ['/cregunseol-app/','/cregunseol-app/crevalue.min.js','/cregunseol-app/vendor/preact-shim.min.js','/favicon.ico'].includes(target.pathname) : target.origin===workshopEndpoint.origin && target.pathname===workshopEndpoint.pathname && /^\?asset=(access|worker|base)$/.test(target.search));
    requests.push([req.method(),expected,!!req.postDataBuffer(),target.origin===origin?'fixture':target.origin===workshopEndpoint.origin?'workshop':target.hostname==='127.0.0.1'?'local':'other',target.pathname.slice(0,90),[...target.searchParams.keys()].length]);
  });
  await page.addInitScript(({jobs})=>{
    window.owner=true; window.saves=[];
    window.bridge={isOwner:()=>window.owner, ensure:async()=>{},token:()=> 'fixture', animals:()=>[],
      list:async kind=>kind==='crevalue'?jobs.map(({photos,...summary})=>summary):[],
      get:async(kind,id)=>jobs.find(j=>j.id===id)||null, save:async(kind,data)=>{window.saves.push([kind,data]);if(kind==='crevalue')jobs.push(data);},
      saveMany:async()=>{}, photos:()=>[]};
  },{jobs});
  await page.route('**/*',async route=>{
    const request=route.request(), target=new URL(request.url());
    if (target.origin===origin) return route.continue();
    if (!target.pathname.endsWith('/functions/v1/crevalue-photo-workshop')) return route.abort();
    const asset=target.searchParams.get('asset');
    const headers={'Access-Control-Allow-Origin':origin,'Cache-Control':'no-store'};
    if (request.method()==='OPTIONS') return route.fulfill({status:204,headers:{...headers,'Access-Control-Allow-Headers':'authorization, apikey','Access-Control-Allow-Methods':'GET, OPTIONS'}});
    if (!allowed) return route.fulfill({status:403,headers});
    assert.equal(request.headers().authorization,'Bearer fixture');
    if(asset==='base' && retryTemplate){retryTemplate=false;return route.fulfill({status:200,headers,body:'incomplete test template',contentType:'image/png'});}
    return route.fulfill(asset==='access'?{status:204,headers}:{status:200,headers,body:asset==='worker'?worker:base,contentType:asset==='worker'?'text/javascript':'image/png'});
  });
  await page.goto(url);
  await page.getByRole('button',{name:'비교·성장',exact:true}).click();
  const quick=page.locator('details').filter({has:page.getByText('사진 두 장으로 바로 비교',{exact:true})}).first();
  await quick.locator('summary').first().click();
  await quick.getByLabel('아이 A 왼쪽 옆구리 사진 선택').setInputFiles(photos[0]);
  const retry=quick.getByRole('button',{name:'자동 확인 다시 시도',exact:true});
  await retry.click();
  const recovered=quick.getByRole('button',{name:'자동 확인 완료',exact:true});
  await recovered.waitFor({timeout:95000});assert.equal(await recovered.getAttribute('aria-disabled'),'true');
  assert.equal(await recovered.evaluate(button=>button===document.activeElement),true);
  await quick.getByLabel('아이 B 왼쪽 옆구리 사진 선택').setInputFiles(photos[1]);
  const cols=quick.locator('.cv-evidence-col');
  for(const col of await cols.all()) await col.getByRole('status').filter({hasText:/자동으로 찾은|자동 확인이 어렵/}).waitFor({timeout:95000});
  const automatic=await quick.getByRole('img',{name:/원본 옆구리 확대/}).count();
  assert.equal(automatic,2);
  await quick.getByRole('button',{name:'원본 보기',exact:true}).click();
  assert.equal(await quick.getByRole('img',{name:/원본 사진/}).count(),2);
  const uploaded=await cols.first().getByRole('img',{name:/원본 사진/}).evaluate(async img=>{
    const bytes=await (await fetch(img.src)).arrayBuffer();
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
  });
  assert.equal(uploaded,createHash('sha256').update(await readFile(photos[0])).digest('hex'));
  await cols.first().getByText('옆구리 직접 지정',{exact:true}).click();
  const slider=cols.first().getByRole('slider',{name:'아이 A 왼쪽 경계'});
  await slider.focus(); await slider.press('ArrowRight');
  await cols.first().getByRole('button',{name:'이 영역으로 보기'}).click();
  await cols.first().getByText('직접 지정한 옆구리',{exact:true}).waitFor();
  await quick.getByRole('button',{name:'옆구리 확대',exact:true}).click();
  await page.waitForFunction(()=>(document.querySelector('[aria-label="아이 A 원본 옆구리 확대"] img')?.naturalWidth || 0)>1);
  const cropDimensions=await cols.first().getByRole('img',{name:/원본 옆구리 확대/}).evaluate(frame=>{const img=frame.querySelector('img'), area=frame.getBoundingClientRect();return {width:area.width,height:area.height,original:img.src.startsWith('blob:'),natural:img.naturalWidth};});
  assert.ok(cropDimensions.width>1 && cropDimensions.height>1 && cropDimensions.original && cropDimensions.natural>1);
  const crop=cols.first().getByRole('img',{name:/원본 옆구리 확대/});
  const actual=await crop.evaluate(frame=>{const a=frame.getBoundingClientRect(),b=frame.querySelector('img').getBoundingClientRect();return [(a.left-b.left)/b.width,(a.top-b.top)/b.height,a.width/b.width,a.height/b.height];});
  await quick.getByRole('button',{name:'원본 보기',exact:true}).click();
  const bounds=await cols.first().locator('.cv-frame').evaluate(el=>['left','top','width','height'].map(key=>Number.parseFloat(el.style[key])/100));
  assert.ok(bounds.every((v,i)=>Math.abs(v-actual[i])<.002));
  await quick.getByRole('button',{name:'옆구리 확대',exact:true}).click();
  await quick.scrollIntoViewIfNeeded();await quick.screenshot({path:path.join(qa,'mobile.png')});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await page.setViewportSize({width:1280,height:900});await quick.screenshot({path:path.join(qa,'desktop.png')});
  await quick.getByRole('button',{name:'오른쪽 옆구리',exact:true}).click();
  assert.equal(await quick.getByText('오른쪽 옆구리 사진이 없습니다.',{exact:true}).count(),2);
  await quick.getByRole('button',{name:'왼쪽 옆구리',exact:true}).click();
  await cols.first().getByText('직접 지정한 옆구리',{exact:true}).waitFor();
  await quick.getByLabel('아이 A 왼쪽 옆구리 사진 선택').setInputFiles({name:'invalid.png',mimeType:'image/png',buffer:Buffer.from('invalid')});
  await cols.first().getByText(/사진을 불러오지 못했습니다/).waitFor();
  await cols.first().getByText('직접 지정한 옆구리',{exact:true}).waitFor();
  await quick.locator('summary').first().click();
  const saved=page.locator('details').filter({has:page.getByText('월 패턴 · 저장한 원본 비교',{exact:true})}).first();
  await saved.locator('summary').first().click();
  await saved.getByRole('button',{name:'왼쪽 옆구리 사진으로 확인'}).click();
  await saved.locator('.cv-evidence-col').last().getByRole('status').filter({hasText:/자동으로 찾은|자동 확인이 어렵/}).waitFor({timeout:95000});
  await saved.getByRole('button',{name:'오른쪽 옆구리',exact:true}).click();
  assert.equal(await saved.getByRole('button',{name:'오른쪽 옆구리 사진으로 확인'}).count(),0);
  await saved.getByRole('button',{name:'왼쪽 옆구리',exact:true}).click();
  await saved.getByRole('button',{name:'촬영 방향 다시 지정'}).waitFor();
  assert.equal(await page.locator('.cv-table').count(),0);
  assert.equal(await page.getByText(/왼쪽 (?:\d+|보류)점 \/ 오른쪽/).count(),0);
  assert.equal(await page.evaluate(()=>window.saves.length),0);
  await page.getByRole('button',{name:'평가 기록',exact:true}).click();
  await page.locator('summary').filter({hasText:'시험 0'}).click();
  await page.locator('.cv-trait .cv-muted').filter({hasText:/근거 사진:\s*#1$/}).first().waitFor();
  await page.getByText('우리 아이 사진 캐릭터',{exact:true}).click();
  await page.getByAltText('이 아이의 무늬를 옮긴 크레 캐릭터').waitFor({timeout:95000});
  await page.locator('.cv-portrait').screenshot({path:path.join(qa,'portrait.png')});
  const avatar=await page.getByAltText('이 아이의 무늬를 옮긴 크레 캐릭터').evaluate(i=>[i.naturalWidth,i.naturalHeight]);
  assert.deepEqual(avatar,[147,107]);
  allowed=false;
  await page.getByRole('button',{name:'비교·성장',exact:true}).click();
  await page.getByText('사진 두 장으로 바로 비교',{exact:true}).click();
  await page.getByRole('alert').filter({hasText:'대표님 계정으로 다시 로그인'}).waitFor();
  assert.equal(await quick.locator('input[type=file]').count(),0);
  allowed=true;
  await page.getByRole('button',{name:'사진 평가',exact:true}).click();
  await page.getByLabel('사진 추가 · 최대 6장').setInputFiles(photos[0]);
  await page.getByAltText('분석 사진 1').waitFor();
  await page.getByText('AI 없이 수동 평가하기',{exact:true}).click();
  const manual=page.locator('details').filter({has:page.getByText('AI 없이 수동 평가하기',{exact:true})}).first();
  const trait=manual.locator('.cv-row').first();
  await trait.locator('select').selectOption('2');await trait.locator('input').fill('원본 무늬 확인');
  await manual.getByRole('button',{name:'수동 평가 저장'}).click();
  await page.locator('.cv-trait .cv-muted').filter({hasText:/근거 사진:\s*#1$/}).first().waitFor();
  await page.getByRole('button',{name:'사진 1 제외'}).click();
  await page.getByText('이 평가에 사용한 사진',{exact:true}).click();
  const evidenceImage=page.getByAltText('이 평가의 근거 사진 1');
  await evidenceImage.waitFor();
  assert.equal(await evidenceImage.evaluate(async img=>{await img.decode();return img.naturalWidth>0 && img.currentSrc===window.saves.find(([kind])=>kind==='crevalue')[1].photos[0].dataUrl;}),true);
  await page.locator('.cv-trait .cv-muted').filter({hasText:/근거 사진:\s*#1$/}).first().waitFor();
  assert.deepEqual(requests.filter(([method,expected,body])=>!expected || !['GET','OPTIONS'].includes(method) || body),[]);
  assert.deepEqual(errors,[]);
  const result={automaticOutOfTwo:automatic,templateRetrySuccessful:true,manualCrop:true,originalBytesPreserved:true,manualAndDirectionSurviveSwitch:true,failedReplacementPreservesPhoto:true,oppositeSideEmpty:true,legacySideConfirmation:true,blindScoresHidden:true,sourcePhotoNumberAfterReload:true,avatar,nonOwnerBlocked:true,photoUploadRequests:0};
  await writeFile(path.join(qa,'result.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));
} finally {try {await browser?.close();} finally {await new Promise(resolve=>server.close(resolve));}}
