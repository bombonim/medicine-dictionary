// 평호경현보미윤성: 사진 창고 문지기 (Cloudflare Worker + R2)
// 설정: 새 Worker(예: family-photos)를 만들고, Bindings에 R2 bucket "family-photos"를 변수 이름 PHOTOS 로 연결하세요.
// 가족 멤버인지, 게시물을 쓴 사람인지는 Supabase에 물어봅니다 (supabase.sql의 family_photo_access).

const SUPA_URL = 'https://uioylmrhsewjddtshclu.supabase.co';
const SUPA_KEY = 'sb_publishable_kJC0Vj-S_UgxBDcx5oZUAA_TDeXQMEO';
const ALLOWED_ORIGINS = ['https://bombonim.github.io'];
const MAX_BYTES = 8 * 1024 * 1024;
const NAME_RE = /^([A-Za-z0-9]{6,40})-[A-Za-z0-9-]{1,40}\.jpg$/; // <게시물 id>-<이름>.jpg

const cache = new Map(); // 같은 질문은 1분 동안 기억

async function access(space, device, post) {
  const key = `${space}|${device}|${post}`;
  const hit = cache.get(key);
  if (hit && hit.t > Date.now() - 60000) return hit.v;
  const res = await fetch(`${SUPA_URL}/rest/v1/rpc/family_photo_access`, {
    method: 'POST',
    headers: { apikey: SUPA_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_space: space, p_device: device, p_post: post }),
  });
  if (!res.ok) throw new Error('supabase ' + res.status);
  const v = await res.json();
  cache.set(key, { v, t: Date.now() });
  return v;
}

function cors(req) {
  const origin = req.headers.get('Origin') || '';
  return {
    'Access-Control-Allow-Origin': ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-Space, X-Device',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export default {
  async fetch(req, env) {
    const h = cors(req);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h });
    const reply = (status, body = '') => new Response(body, { status, headers: h });

    const url = new URL(req.url);
    const m = url.pathname.match(/^\/photo\/(.+)$/);
    if (!m) return reply(404, 'not found');
    const name = m[1];
    const nm = name.match(NAME_RE);
    const space = req.headers.get('X-Space') || '';
    const device = req.headers.get('X-Device') || '';
    if (!nm || space.length < 20 || device.length < 16) return reply(400, 'bad request');

    let who;
    try { who = await access(space, device, nm[1]); } catch { return reply(502, 'check failed'); }
    if (who === 'none') return reply(403, 'not a member');
    const key = `${space}/${name}`;

    if (req.method === 'GET') {
      const obj = await env.PHOTOS.get(key);
      if (!obj) return reply(404, 'no photo');
      return new Response(obj.body, { headers: { ...h, 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' } });
    }
    if (who !== 'author') return reply(403, 'only the author can change this post');
    if (req.method === 'PUT') {
      const len = Number(req.headers.get('Content-Length') || 0);
      if (len > MAX_BYTES) return reply(413, 'too big');
      const body = await req.arrayBuffer();
      if (body.byteLength > MAX_BYTES) return reply(413, 'too big');
      await env.PHOTOS.put(key, body, { httpMetadata: { contentType: 'image/jpeg' } });
      return reply(200, 'ok');
    }
    if (req.method === 'DELETE') {
      await env.PHOTOS.delete(key);
      return reply(200, 'ok');
    }
    return reply(405, 'method not allowed');
  },
};
