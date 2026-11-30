/* v1.9.72 성장 기록 카드 (대표님 2026-11-30)
   "사진 몇 장을 성장 간격으로 쭉 내보낼 수 있게" · "최대 6장을 본인이 선택" · "기본 4장, 추가 2장해서 최대 6장, 2~6장" · "인스타 피드용도" */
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
const G = (id, name, extra) => ({ id, name, gender: "female", morph: "66헷초초", status: "own", createdAt: T, updatedAt: T, ...(extra || {}) });
const E = (id, ind, type, date, data) => ({ id, individualId: ind, type, date, data, createdAt: T, updatedAt: T });
const DATES = ["2026-08-01","2026-08-09","2026-08-22","2026-08-30","2026-09-06","2026-09-15","2026-09-24","2026-10-06","2026-10-15","2026-10-30","2026-11-08","2026-11-18","2026-11-24","2026-11-28"];
const seed = () => {
  const evs = [];
  DATES.forEach((d, i) => { evs.push(E("p" + i, "k", "photo", d, { photo: "data:image/jpeg;base64,AAA" + i })); evs.push(E("w" + i, "k", "growth", d, { weight: 2 + i })); });
  evs.push(E("x", "k", "ledger", "2026-09-01", { photo: "data:image/jpeg;base64,LEDGER" }));   // 가계부 사진은 절대 안 나감
  evs.push(E("m", "k", "memo", "2026-09-02", { photo: "data:image/jpeg;base64,MEMO" }));
  return { cg_individuals: [G("k", "빛산3호", { hatchDate: "2026-08-01" })], cg_events: evs };
};

test("사진 목록 — 날짜순, 생후 일수, 그 무렵 몸무게, 공유 가능한 기록만", async () => {
  const run = await load(seed());
  const L = run("return growthPhotos(DB.getIndividuals()[0]);");
  assert.equal(L.length, 14, "가계부·메모 사진은 빠짐");
  assert.equal(L[0].age, 0); assert.equal(L[2].age, 21); assert.equal(L[2].g, 4);
  assert.ok(!L.some(p => /LEDGER|MEMO/.test(p.src)));
});

test("자동 고르기 — 기본 4장, 처음과 마지막 포함, 날짜 간격대로", async () => {
  const run = await load(seed());
  const k4 = run("return growthAutoPick(growthPhotos(DB.getIndividuals()[0]), GROWTH_DEFAULT);");
  assert.equal(k4.length, 4); assert.equal(k4[0], "p0"); assert.equal(k4[3], "p13");
  const k6 = run("return growthAutoPick(growthPhotos(DB.getIndividuals()[0]), GROWTH_MAX);");
  assert.equal(k6.length, 6);
  assert.equal(run("return [GROWTH_MIN, GROWTH_DEFAULT, GROWTH_MAX];").join(), "2,4,6");
  const two = run("return growthAutoPick(growthPhotos(DB.getIndividuals()[0]).slice(0, 2), 4);");
  assert.equal(two.length, 2, "2장뿐이면 2장");
});

test("고른 사진 저장 → 공유 링크도 같은 사진 (생후 일수·몸무게 함께)", async () => {
  const run = await load(seed());
  run("DB.updateIndividual('k', { growthPicks: ['p1', 'p5', 'p12'] }); return 1;");
  const ph = run("return publicSnapshot(DB.getIndividuals()[0]).photos;");
  assert.deepEqual(ph.map(p => p.date), ["2026-08-09", "2026-09-15", "2026-11-24"]);
  assert.equal(ph[0].age, 8); assert.equal(ph[0].g, 3);
  run("DB.updateIndividual('k', { growthPicks: ['p1'] }); return 1;");
  assert.equal(run("return publicSnapshot(DB.getIndividuals()[0]).photos.length;"), 4, "저장된 게 2장 미만이면 자동 4장");
});

test("카드 — 스토리(9:16)·피드(4:5), 2~6장 배치, 화면 연결", async () => {
  const [card, ex, app, g] = await Promise.all([read("src/card.js"), read("src/extras.jsx"), read("src/app.jsx"), read("g.html")]);
  assert.match(card, /story: \{ 2: \[1, 1\], 3: \[1, 2\], 4: \[2, 2\], 5: \[1, 2, 2\], 6: \[2, 2, 2\] \}/);
  assert.match(card, /feed:  \{ 2: \[2\], 3: \[3\], 4: \[2, 2\], 5: \[2, 3\], 6: \[3, 3\] \}/);
  assert.match(card, /GH = story \? 1920 : 1350/);
  assert.match(card, /window\.CREG_CARD = \{ draw, growth, qr \}/);
  assert.match(ex, /function GrowthCardSheet\(/);
  assert.match(ex, /ks\.length >= GROWTH_MAX \?/, "6장 넘게는 못 고름");
  assert.match(ex, /disabled=\{keys\.length < GROWTH_MIN\}/, "2장 미만이면 못 만듦");
  assert.match(ex, /data-testid="growth-feed"/);
  assert.match(app, /data-testid="growth-open"/);
  assert.match(g, /자라온 모습/); assert.match(g, /'D\+' \+ p\.age/);
});

/* v1.9.73 "성장카드 만들어줘 기능 추가하자" (대표님 2026-11-30) */
test("대화 — 성장 카드 말로 열기 (분양 카드와 안 헷갈림)", async () => {
  const run = await load(seed());
  const k = (txt, withTarget) => run(`const g = DB.getIndividuals()[0]; const p = planAppChat(${JSON.stringify(txt)}, ${withTarget ? 'g' : 'null'}, ${withTarget ? '[g]' : '[]'}); return p ? p.kind + ':' + (p.g ? p.g.name : '-') : null;`);
  assert.equal(k("성장카드 만들어줘", false), "growth:-", "누구인지 없으면 고르게");
  assert.equal(k("빛산3호 성장카드 만들어줘", true), "growth:빛산3호");
  assert.equal(k("빛산3호 성장 기록 카드 뽑아줘", true), "growth:빛산3호");
  assert.equal(k("빛산3호 자라온 모습 보여줘", true), "growth:빛산3호");
  assert.equal(k("빛산3호 성장 사진 모아줘", true), "growth:빛산3호");
  assert.equal(k("빛산3호 분양 카드 만들어줘", true), "card:빛산3호", "분양 카드는 그대로");
  assert.notEqual(k("빛산3호 사진", true), "growth:빛산3호", "사진 올리기는 그대로");
  const [ex, app] = await Promise.all([read("src/extras.jsx"), read("src/app.jsx")]);
  assert.match(ex, /if \(p\.kind === 'growth'\)/);
  assert.match(ex, /openGrowth: true/);
  assert.match(app, /useState\(!!openGrowth\)/);
  assert.match(app, /'trait', 'growth'\]\.indexOf\(p\.kind\)/);
});
