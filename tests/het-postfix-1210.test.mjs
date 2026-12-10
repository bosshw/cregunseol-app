/* v1.9.76 뒤에 붙은 헷 (대표님 2026-12-10)
   "크안이 크울이 애기가 나왔는데 자동으로 100헷초초로 등록이 되네?? 50헷이잖아"
   원인: "초초 100헷"·"초초(헷)"처럼 헷이 뒤에 붙은 부모를 보이는 초초로 읽음 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");
async function load(seed) {
  const store = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)])), noop = () => {};
  const el = () => ({ style: { setProperty: noop }, appendChild: noop, addEventListener: noop, setAttribute: noop });
  const sb = { console, setTimeout, clearTimeout, setInterval, clearInterval, Math, JSON, Promise, URL, URLSearchParams, Date, Intl, Uint8Array,
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; } },
    navigator: { userAgent: "node" }, document: { documentElement: el(), getElementById: el, createElement: el, head: el(), body: el(), addEventListener: noop, querySelector: () => null },
    location: { search: "", pathname: "/", href: "http://x/", origin: "http://x" }, history: { pushState: noop, replaceState: noop }, fetch: () => Promise.reject(new Error("offline")),
    matchMedia: () => ({ matches: false, addEventListener: noop }), React: { createElement: () => ({}), Fragment: "f" }, ReactDOM: { createRoot: () => ({ render: noop }) },
    addEventListener: noop, removeEventListener: noop, dispatchEvent: noop, innerHeight: 800 };
  sb.window = sb; sb.globalThis = sb; sb.self = sb;
  vm.createContext(sb);
  vm.runInContext(await read("app.min.js"), sb);
  return (code) => JSON.parse(vm.runInContext(`JSON.stringify((() => { ${code} })())`, sb));
}
const T = "2026-01-01T00:00:00.000Z";
const G = (id, name, gender, morph, extra) => ({ id, name, gender, morph, status: "own", createdAt: T, updatedAt: T, ...(extra || {}) });

test("헷이 뒤에 붙어도 헷으로 읽는다", async () => {
  const run = await load({});
  const st = (m, k = "choco") => run(`const s = recState(${JSON.stringify(m)}, RECESSIVE_GENES.find(g => g.key === '${k}')); return s ? (s.vis ? 'vis' : s.het) : null;`);
  for (const [m, want] of [["초초 100헷", 100], ["초초100헷", 100], ["초초 50%헷", 50], ["초초50헷", 50], ["초초(헷)", 100], ["초초 (100헷)", 100],
    ["초초 보인자", 100], ["50%초초헷", 50], ["헷초초50%", 50], ["초초헷 릴리", 100], ["100헷초초", 100], ["헷초초", 100], ["초초헷", 100], ["포스헷초초", 50]]) {
    assert.equal(st(m), want, m);
  }
  assert.equal(st("초초"), "vis");
  assert.equal(st("릴리 초초 할리"), "vis");
  assert.equal(st("아잔틱 헷 초초", "axan"), "vis", "뒤 헷이 다음 유전자 앞말이면 앞 유전자는 보이는 것");
  assert.equal(st("아잔틱 100헷 초초", "axan"), "vis");
  assert.equal(st("아잔틱 100헷 초초"), 100);
});

test("크안이(초초 100헷) × 크울이 → 아기는 50헷초초", async () => {
  const run = await load({});
  assert.equal(run(`return inheritRecessive({ morph: '초초 100헷' }, { morph: '릴리화이트' }).map(x => x.tag).join(' ');`), "50헷초초");
  assert.equal(run(`return inheritRecessive({ morph: '초초(헷)' }, { morph: '' }).map(x => x.tag).join(' ');`), "50헷초초");
});

test("예전에 잘못 붙은 100헷만 바로잡고, 직접 고친 건 안 건드린다", async () => {
  const run = await load({
    cg_individuals: [
      G("a", "크안이", "male", "초초 100헷"), G("b", "크울이", "female", "릴리화이트"),
      G("k1", "아기1", "unknown", "100헷초초", { sireId: "a", damId: "b" }),
      G("k2", "아기2", "unknown", "릴리화이트 100헷초초", { sireId: "a", damId: "b" }),
      G("k3", "아기3", "unknown", "초초", { sireId: "a", damId: "b" }),
      G("g1", "손주", "unknown", "50헷초초", { sireId: "k1", damId: "x" }),
      G("c", "크풀이", "male", "100헷초초"), G("k4", "아기4", "unknown", "50헷초초", { sireId: "c", damId: "b" }),
    ],
  });
  const ch = run(`return runHetFixOnce();`);
  const by = run(`const o = {}; DB.getIndividuals().forEach(i => { o[i.id] = i.morph; }); return o;`);
  assert.equal(by.k1, "50헷초초");
  assert.equal(by.k2, "릴리화이트 50헷초초");
  assert.equal(by.k3, "초초", "보이는 초초라고 직접 적은 아이는 그대로");
  assert.equal(by.g1, "25헷초초", "손주도 따라 고침");
  assert.equal(by.k4, "50헷초초", "원래 맞던 아이는 그대로");
  assert.equal(ch.length, 3);
  assert.equal(run(`return runHetFixOnce();`), null, "한 번만");
});
