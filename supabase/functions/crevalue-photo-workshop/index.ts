import { ownerId, workerGzip, templatePng } from './assets.ts';

function allowsOrigin(origin: string) {
  if (origin === 'https://bosshw.github.io') return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && url.protocol === 'http:' && ['127.0.0.1','localhost'].includes(url.hostname);
  } catch { return false; }
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  const headers = new Headers({ 'Cache-Control': 'private, no-store', 'Vary': 'Origin', 'X-Content-Type-Options': 'nosniff' });
  if (origin && !allowsOrigin(origin)) return new Response(null, { status: 403, headers });
  if (origin) headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', 'GET, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'authorization, apikey, content-type');
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (req.method !== 'GET') return new Response(null, { status: 405, headers });
  const authorization = req.headers.get('Authorization') || '';
  if (!/^Bearer \S+$/i.test(authorization)) return new Response(null, { status: 401, headers });
  let user;
  try {
    const verified = await fetch(Deno.env.get('SUPABASE_URL') + '/auth/v1/user', {
      headers: { authorization, apikey: Deno.env.get('SUPABASE_ANON_KEY') || req.headers.get('apikey') || '' },
      signal: AbortSignal.timeout(8000),
    });
    if (!verified.ok) return new Response(null, { status: verified.status === 401 || verified.status === 403 ? 401 : 503, headers });
    user = await verified.json();
  } catch {
    return new Response(null, { status: 503, headers });
  }
  if (user?.id !== ownerId) return new Response(null, { status: 403, headers });
  const asset = new URL(req.url).searchParams.get('asset');
  if (asset === 'access') return new Response(null, { status: 204, headers });
  if (asset !== 'worker' && asset !== 'base') return new Response(null, { status: 404, headers });
  if (asset === 'worker') headers.set('Link', '<https://bosshw.github.io/cregunseol-app/supabase/functions/crevalue-photo-workshop/opencv-LICENSE.txt>; rel="license"');
  headers.set('Content-Type', asset === 'base' ? 'image/png' : 'text/javascript; charset=utf-8');
  const raw = atob(asset === 'base' ? templatePng : workerGzip);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const body = asset === 'worker' ? new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')) : bytes;
  return new Response(body, { headers });
});
