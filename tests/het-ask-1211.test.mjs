/* v1.9.77 확실히 못 읽은 헷은 물어본다 (대표님 2026-12-11 "그랴 넣자") */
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

test("헷인지 보이는 건지 애매하면 애매하다고 본다", async () => {
  const run = await load({});
  const amb = (m, k = "choco") => run(`return recAmbiguous(${JSON.stringify(m)}, RECESSIVE_GENES.find(g => g.key === '${k}'));`);
  for (const m of ["초초 헷?", "초초?", "헷초초?", "초초(헷?)", "초초 헷임", "릴리 초초 보인자일걸"]) assert.equal(amb(m), true, m);
  for (const m of ["100헷초초", "초초", "초초 100헷", "초초(헷)", "릴리화이트 50헷초초", "릴리 초초 할리", ""]) assert.equal(amb(m), false, m);
  assert.equal(amb("아잔틱 헷초초", "axan"), false, "옆 유전자에 붙은 헷은 상관없음");
  assert.equal(amb("초초헷 아잔틱", "axan"), false);
});

test("애매한 부모면 아기에게 헷을 붙이지 않고 물어볼 목록에 넣는다", async () => {
  const run = await load({});
  assert.equal(run(`return inheritRecessive({ id: 'a', morph: '초초 헷?' }, { id: 'b', morph: '' }).map(x => x.tag).join(' ');`), "");
  assert.deepEqual(run(`return hetAskList();`), [{ id: "a", gene: "choco" }]);
  run(`hetQueue('a', 'choco'); return 0;`);
  assert.equal(run(`return hetAskList().length;`), 1, "같은 질문은 한 번만");
  run(`STORE.set(HET_ASK_SKIP, JSON.stringify(['a|choco'])); return 0;`);
  assert.equal(run(`return inheritRecessive({ id: 'a', morph: '초초 헷?' }, { id: 'b', morph: '' }).map(x => x.tag).join(' ');`), "", "아니에요 → 초초 없는 것으로");
  assert.equal(run(`return inheritRecessive({ id: 'c', morph: '초초 100헷' }, { id: 'b', morph: '' }).map(x => x.tag).join(' ');`), "50헷초초", "읽히는 건 그대로 계산");
});

test("대답대로 모프 칸을 맞춘다", async () => {
  const run = await load({});
  const fix = (m, a) => run(`return morphWithRecAnswer(${JSON.stringify(m)}, RECESSIVE_GENES[1], ${JSON.stringify(a)});`);
  assert.equal(fix("릴리 초초 헷?", 100), "릴리 100헷초초");
  assert.equal(fix("초초(헷?)", 50), "50헷초초");
  assert.equal(fix("릴리 초초?", "vis"), "릴리 초초");
  assert.equal(fix("할리 초초 헷임", 66), "할리 66헷초초");
  assert.equal(fix("릴리 초초 보인자일걸", 100), "릴리 100헷초초");
});

test("잘못 붙은 헷 바로잡기 — 애매한 부모의 아기는 헷을 떼고 물어본다", async () => {
  const run = await load({
    cg_individuals: [
      G("a", "크안이", "male", "초초 헷?"), G("b", "크울이", "female", "릴리화이트"),
      G("k1", "아기1", "unknown", "100헷초초", { sireId: "a", damId: "b" }),
    ],
  });
  const ch = run(`return runHetFixOnce();`);
  assert.equal(ch.length, 1);
  assert.equal(run(`return DB.getIndividuals().find(i => i.id === 'k1').morph;`), "");
  assert.deepEqual(run(`return hetAskList();`), [{ id: "a", gene: "choco" }]);
  run(`DB.updateIndividual('a', { morph: morphWithRecAnswer('초초 헷?', RECESSIVE_GENES[1], 100) }); return 0;`);
  run(`return backfillInheritedHet();`);
  assert.equal(run(`return DB.getIndividuals().find(i => i.id === 'k1').morph;`), "50헷초초", "대답하면 그때 붙임");
});
