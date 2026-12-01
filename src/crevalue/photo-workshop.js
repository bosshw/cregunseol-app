export const SIDES = ['좌측', '우측'];
export const canLabelSide = angle => !angle || angle === '미지정' || angle === '전신';
const pickedOriginals = new WeakSet();
const sessionChecks = new WeakMap();
let uploadQueue = Promise.resolve(), analysisQueue = Promise.resolve();
export const hasOriginal = photo => pickedOriginals.has(photo) || /^data:image\/(jpeg|png|webp);base64,/i.test(photo?.dataUrl || '');
function anySignal(signals) {
  if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
  const controller = new AbortController();
  const stop = event => {
    controller.abort(event.target.reason);
    for (const signal of signals) signal.removeEventListener('abort',stop);
  };
  const aborted = signals.find(signal=>signal.aborted);
  if (aborted) controller.abort(aborted.reason);
  else for (const signal of signals) signal.addEventListener('abort',stop,{once:true});
  return controller.signal;
}
export function commonSide(left, right) {
  const sets = [left, right];
  const known = (photos, side) => photos.some(p => p.angle === side);
  return SIDES.find(side => sets.every(photos => known(photos, side))) ||
    SIDES.find(side => sets.some(photos => known(photos, side)) &&
      sets.every(photos => known(photos, side) || photos.some(p => canLabelSide(p.angle)))) ||
    SIDES.find(side => sets.some(photos => known(photos, side))) || SIDES[0];
}

// Only the accepted body/dorsal split is a flank. The workshop can paint a
// portrait from body texture alone, including parts not visible in the source.
export function flankRegion(analysis, photoId, width, height) {
  const parts = analysis?.selections;
  if (!parts || analysis.uncertain || ![parts.body, parts.dorsal, parts.face].every(part =>
    part?.photoId === photoId && part.strokes?.length >= 2)) return null;
  let left = 1, top = 1, right = 0, bottom = 0;
  for (const stroke of parts.body.strokes) {
    if (stroke.erase || stroke.intent === 'background') continue;
    const radius = stroke.radius * Math.min(width, height);
    for (const [x, y] of stroke.points) {
      left = Math.min(left, x - radius / width);
      top = Math.min(top, y - radius / height);
      right = Math.max(right, x + radius / width);
      bottom = Math.max(bottom, y + radius / height);
    }
  }
  if (right <= left || bottom <= top) return null;
  return regionFromCorners([left, top], [right, bottom]);
}

export function regionFromCorners(first, second) {
  const clamp = v => Math.max(0, Math.min(1, v));
  if (![...first, ...second].every(Number.isFinite)) return null;
  const x = clamp(Math.min(first[0], second[0])), y = clamp(Math.min(first[1], second[1]));
  const width = clamp(Math.max(first[0], second[0])) - x, height = clamp(Math.max(first[1], second[1])) - y;
  return width+Number.EPSILON >= .02 && height+Number.EPSILON >= .02 ? { x, y, width, height } : null;
}

async function ownerRequest(bridge, url, signal) {
  if (!bridge.isOwner()) throw Error('대표님 계정으로 로그인해 주세요.');
  let check=sessionChecks.get(bridge);
  if (!check) {
    const deadline=AbortSignal.timeout(30000);
    check=untilAborted(Promise.resolve().then(()=>bridge.ensure()),deadline).finally(()=>sessionChecks.delete(bridge));
    sessionChecks.set(bridge,check);
  }
  try { await untilAborted(check,signal); }
  catch (error) {
    if (signal.aborted) throw error;
    throw Object.assign(Error(error?.message || '로그인을 갱신하지 못했습니다.'),{sessionFailure:true});
  }
  signal.throwIfAborted();
  if (!bridge.isOwner()) throw Error('대표님 계정으로 다시 로그인해 주세요.');
  const token = bridge.token();
  if (!token) throw Error('대표님 계정으로 다시 로그인해 주세요.');
  const response = await fetch(url, {
    headers: { apikey: CREVALUE_PHOTO_KEY, Authorization: 'Bearer ' + token },
    cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer',
    signal: anySignal([signal, AbortSignal.timeout(45000)]),
  });
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw Object.assign(Error('대표님 계정으로 다시 로그인해 주세요.'),{denied:true});
    throw Error('사진 공방에 연결할 수 없습니다. 잠시 뒤 다시 시도해 주세요.');
  }
  if (!bridge.isOwner() || !bridge.token()) throw Error('로그인 상태가 바뀌었습니다. 다시 열어 주세요.');
  return response;
}

export function photoAsset(bridge, name, signal) {
  return ownerRequest(bridge, CREVALUE_PHOTO_URL+'?asset='+name, signal);
}

export async function verifyWorkshopOwner(bridge, signal) {
  try { await photoAsset(bridge,'access',signal); }
  catch (error) {
    if (signal.aborted || error.denied || error.sessionFailure || !bridge.isOwner() || !bridge.token()) throw error;
    // An unavailable renderer must not prevent a verified owner from cropping
    // their own local photo. Auth still verifies the bearer on the server.
    const response = await ownerRequest(bridge, new URL('/auth/v1/user',CREVALUE_PHOTO_URL), signal);
    if ((await response.json())?.id !== CREVALUE_PHOTO_OWNER) throw Error('대표님 계정으로 다시 로그인해 주세요.');
  }
}

function untilAborted(promise, signal, cancel) {
  if (!signal) return promise;
  return new Promise((resolve,reject) => {
    function stop() { cancel?.(); reject(signal.reason); }
    signal.addEventListener('abort',stop,{once:true});
    promise.then(resolve,reject).finally(()=>signal.removeEventListener('abort',stop));
    if (signal.aborted) stop();
  });
}

async function loadImage(url, signal) {
  signal?.throwIfAborted();
  const image = new Image();
  image.src = url;
  await untilAborted(image.decode(), signal, ()=>image.removeAttribute('src'));
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40000000)
    throw Error('사진은 4천만 화소 이하로 선택해 주세요.');
  return image;
}

// Inspect container headers before creating a browser decoder. Animation can
// show different frames in the original view and the saved evidence crop.
export function comparisonImageType(buffer) {
  const bytes = new Uint8Array(buffer), header = new DataView(buffer);
  const tag = offset => String.fromCharCode(...bytes.subarray(offset,offset+4));
  const animation = () => { throw Error('움직이는 이미지는 정지 사진으로 저장한 뒤 선택해 주세요.'); };
  function checked(type,width,height) {
    if (!width || !height || width*height>40000000) throw Error('사진은 4천만 화소 이하로 선택해 주세요.');
    return type;
  }
  if (bytes.length>=33 && header.getUint32(0)===0x89504e47 && header.getUint32(4)===0x0d0a1a0a && tag(12)==='IHDR') {
    const type=checked('image/png',header.getUint32(16),header.getUint32(20));
    for (let p=8;p+12<=bytes.length;p+=12+header.getUint32(p)) {
      if (tag(p+4)==='acTL') animation();
      if (tag(p+4)==='IDAT') return type;
    }
  } else if (bytes.length>=25 && tag(0)==='RIFF' && tag(8)==='WEBP') {
    const read24 = p => bytes[p]+256*bytes[p+1]+65536*bytes[p+2];
    switch (tag(12)) {
      case 'VP8X':
        if (bytes.length<30) break;
        if (bytes[20]&2) animation();
        return checked('image/webp',1+read24(24),1+read24(27));
      case 'VP8L':
        if (bytes[20]!==0x2f) break;
        return checked('image/webp',1+(header.getUint16(21,true)&0x3fff),1+((header.getUint32(21,true)>>>14)&0x3fff));
      case 'VP8 ':
        if (bytes.length>=30 && read24(23)===0x2a019d) return checked('image/webp',header.getUint16(26,true)&0x3fff,header.getUint16(28,true)&0x3fff);
    }
  } else if (bytes[0]===255 && bytes[1]===216) {
    let p=2;
    while (p+4<bytes.length && bytes[p]===255) {
      while (bytes[p]===255) p++;
      const marker=bytes[p++];
      if (p+2>bytes.length || marker===0xda || marker===0xd9) break;
      if (marker===1 || (marker>=0xd0 && marker<=0xd7)) continue;
      const size=header.getUint16(p);
      if (size<2 || p+size>bytes.length) break;
      if (size>=8 && marker>=0xc0 && marker<=0xcf && ![0xc4,0xc8,0xcc].includes(marker))
        return checked('image/jpeg',header.getUint16(p+5),header.getUint16(p+3));
      p+=size;
    }
  }
  throw Error('읽을 수 있는 JPG·PNG·WebP 사진을 선택해 주세요.');
}

async function preparePhoto(file, angle, signal) {
  signal?.throwIfAborted();
  if (file.size > 25*1024*1024) throw Error('사진 한 장은 25MB 이하로 선택해 주세요.');
  const reader=new FileReader();
  const read=new Promise((resolve,reject)=>{
    reader.onload=()=>resolve(reader.result);
    reader.onerror=()=>reject(reader.error);
    reader.onabort=()=>reject(signal?.reason || new DOMException('사진 선택 취소','AbortError'));
    reader.readAsArrayBuffer(file);
  });
  const type = comparisonImageType(await untilAborted(read,signal,()=>reader.abort()));
  signal?.throwIfAborted();
  const dataUrl = URL.createObjectURL(file.slice(0,file.size,type));
  try {
    await loadImage(dataUrl,signal);
    const photo = {id:crypto.randomUUID(), dataUrl, angle, fired:'미확인'};
    pickedOriginals.add(photo);
    return photo;
  } catch (error) { URL.revokeObjectURL(dataUrl); throw error; }
}

export function readComparisonPhoto(file, angle, signal) {
  const task = uploadQueue.then(()=>preparePhoto(file,angle,signal));
  uploadQueue = task.catch(()=>{});
  return task;
}

export function releaseComparisonPhoto(photo) {
  if (pickedOriginals.delete(photo)) URL.revokeObjectURL(photo.dataUrl);
}

function raster(image, limit) {
  const scale = Math.min(1, limit / Math.max(image.naturalWidth, image.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const context = canvas.getContext('2d');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  return { width: pixels.width, height: pixels.height, data: pixels.data };
}

function portraitUrl(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(image.data), image.width, image.height), 0, 0);
  return canvas.toDataURL('image/png');
}

// Resources and results belong to one open, authenticated view. Process one
// image at a time so a phone never runs two OpenCV heaps at once.
export function createPhotoWorkshop(bridge) {
  const lifetime = new AbortController(), results = new WeakMap();
  let resources, workerUrl, sectionQueue = Promise.resolve();
  async function loadResources() {
    const signal = lifetime.signal;
    const [program, base] = await Promise.all(['worker', 'base'].map(asset => photoAsset(bridge, asset, signal)));
    const [bytes,template] = await Promise.all([program.arrayBuffer(),base.blob()]);
    signal.throwIfAborted();
    return {program:new Blob([bytes],{type:'text/javascript'}),template,base:null,error:null};
  }
  async function run(photo, signal, bundle, request) {
    signal.throwIfAborted();
    if (!bridge.isOwner()) throw Error('대표님 계정으로 로그인해 주세요.');
    const cached = results.get(photo);
    if (cached) return cached;
    if (bundle.error) throw bundle.error;
    if (!bundle.base) {
      const url=URL.createObjectURL(bundle.template);
      try {
        const base=raster(await loadImage(url,signal),147);
        signal.throwIfAborted();
        workerUrl=URL.createObjectURL(bundle.program);
        bundle.base=base;
      } catch (error) {
        if (!signal.aborted) {
          bundle.error=error;
          if (resources===request) resources=undefined;
        }
        throw error;
      } finally { URL.revokeObjectURL(url); }
    }
    const source = await loadImage(photo.dataUrl,signal);
    signal.throwIfAborted();
    const pixels = raster(source, 1400);
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(workerUrl);
      let fallback;
      const stop = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); worker.terminate(); };
      const onAbort = () => { stop(); reject(signal.reason); };
      const finish = (data, error) => {
        stop();
        if (data) resolve({data, final:!error});
        else reject(Error(error || '사진에서 무늬를 구분하기 어렵습니다.'));
      };
      const timer = setTimeout(() => finish(fallback, '사진 처리 시간이 길어졌습니다. 원본에서 옆구리를 직접 지정해 주세요.'), 45000);
      signal.addEventListener('abort', onAbort, {once:true});
      worker.onerror = worker.onmessageerror = () => finish(fallback, '사진 변환기를 시작하지 못했습니다.');
      worker.onmessage = ({data}) => {
        if (data.fallback) fallback = data.fallback;
        else if (data.error) finish(fallback, data.error);
        else finish(data);
      };
      try { worker.postMessage({ photo:pixels, photoId:photo.id, base:bundle.base }, [pixels.data.buffer]); }
      catch (error) { finish(null, error.message); }
    });
    signal.throwIfAborted();
    const value = { avatar:portraitUrl(result.data.image), region:result.final ? flankRegion(result.data.analysis, photo.id, pixels.width, pixels.height) : null, provisional:!result.final };
    if (result.final) results.set(photo, value);
    return value;
  }
  return {
    async analyze(photo, signal) {
      const active = anySignal([signal, lifetime.signal]);
      active.throwIfAborted();
      if (!bridge.isOwner()) throw Error('대표님 계정으로 로그인해 주세요.');
      if (!hasOriginal(photo)) throw Error('원본 사진을 읽지 못했습니다.');
      if (!resources) resources = loadResources().catch(error => { resources = undefined; throw error; });
      // Fetching bytes for one section must not hold the shared decoder/worker slot.
      const request=resources, bundle=await untilAborted(request,active);
      // At most one photo per section waits for the shared slot. Another
      // open panel can run before the first panel's remaining photos.
      const task = sectionQueue.then(()=>{
        active.throwIfAborted();
        const next=analysisQueue.then(()=>run(photo,active,bundle,request));
        analysisQueue=next.catch(()=>{});
        return next;
      });
      sectionQueue=task.catch(()=>{});
      return task;
    },
    dispose() { lifetime.abort(); if (workerUrl) URL.revokeObjectURL(workerUrl); },
  };
}
