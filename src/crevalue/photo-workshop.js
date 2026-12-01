export const SIDES = ['좌측', '우측'];
export const canLabelSide = angle => !angle || angle === '미지정' || angle === '전신';
const pickedOriginals = new WeakSet();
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
  return width >= .02 && height >= .02 ? { x, y, width, height } : null;
}

async function ownerRequest(bridge, url, signal) {
  if (!bridge.isOwner()) throw Error('대표님 계정으로 로그인해 주세요.');
  await bridge.ensure();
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
    if (signal.aborted || error.denied || !bridge.isOwner() || !bridge.token()) throw error;
    // An unavailable renderer must not prevent a verified owner from cropping
    // their own local photo. Auth still verifies the bearer on the server.
    const response = await ownerRequest(bridge, new URL('/auth/v1/user',CREVALUE_PHOTO_URL), signal);
    if ((await response.json())?.id !== CREVALUE_PHOTO_OWNER) throw Error('대표님 계정으로 다시 로그인해 주세요.');
  }
}

async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth * image.naturalHeight > 40000000)
    throw Error('사진은 4천만 화소 이하로 선택해 주세요.');
  return image;
}

export async function readComparisonPhoto(file, angle) {
  if (file.size > 25*1024*1024) throw Error('사진 한 장은 25MB 이하로 선택해 주세요.');
  const signature = new Uint8Array(await file.slice(0,12).arrayBuffer());
  let type;
  if (signature[0]===255 && signature[1]===216 && signature[2]===255) type='image/jpeg';
  else if (signature[0]===137 && String.fromCharCode(...signature.slice(1,4))==='PNG') type='image/png';
  else if (String.fromCharCode(...signature.slice(0,4))==='RIFF' && String.fromCharCode(...signature.slice(8,12))==='WEBP') type='image/webp';
  else throw Error('JPG·PNG·WebP 사진을 선택해 주세요.');
  const dataUrl = URL.createObjectURL(file.slice(0,file.size,type));
  try {
    await loadImage(dataUrl);
    const photo = {id:crypto.randomUUID(), dataUrl, angle, fired:'미확인'};
    pickedOriginals.add(photo);
    return photo;
  } catch (error) { URL.revokeObjectURL(dataUrl); throw error; }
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
  let resources, workerUrl, queue = Promise.resolve();
  async function loadResources() {
    const signal = lifetime.signal;
    const [program, base] = await Promise.all(['worker', 'base'].map(asset => photoAsset(bridge, asset, signal)));
    const templateUrl = URL.createObjectURL(await base.blob());
    try {
      const template = raster(await loadImage(templateUrl), 147);
      const bytes = await program.arrayBuffer();
      signal.throwIfAborted();
      workerUrl = URL.createObjectURL(new Blob([bytes], {type:'text/javascript'}));
      return template;
    } finally { URL.revokeObjectURL(templateUrl); }
  }
  async function run(photo, signal) {
    signal.throwIfAborted();
    if (!bridge.isOwner()) throw Error('대표님 계정으로 로그인해 주세요.');
    const cached = results.get(photo);
    if (cached) return cached;
    if (!hasOriginal(photo)) throw Error('원본 사진을 읽지 못했습니다.');
    if (!resources) resources = loadResources().catch(error => { resources = undefined; throw error; });
    const [base, source] = await Promise.all([resources, loadImage(photo.dataUrl)]);
    signal.throwIfAborted();
    const pixels = raster(source, 1400);
    const result = await new Promise((resolve, reject) => {
      const worker = new Worker(workerUrl);
      let fallback;
      const stop = () => { clearTimeout(timer); signal.removeEventListener('abort', onAbort); worker.terminate(); };
      const onAbort = () => { stop(); reject(signal.reason); };
      const finish = (data, error) => {
        stop();
        if (data) resolve(data);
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
      try { worker.postMessage({ photo:pixels, photoId:photo.id, base }, [pixels.data.buffer]); }
      catch (error) { finish(null, error.message); }
    });
    signal.throwIfAborted();
    const value = { avatar:portraitUrl(result.image), region:flankRegion(result.analysis, photo.id, pixels.width, pixels.height) };
    results.set(photo, value);
    return value;
  }
  return {
    analyze(photo, signal) {
      const active = anySignal([signal, lifetime.signal]);
      const task = queue.then(() => run(photo, active));
      queue = task.catch(() => {});
      return task;
    },
    dispose() { lifetime.abort(); if (workerUrl) URL.revokeObjectURL(workerUrl); },
  };
}
