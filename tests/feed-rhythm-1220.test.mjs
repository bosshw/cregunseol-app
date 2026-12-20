/* v1.9.78 밥 박자 — 일정 아닌 날 밥이면 오늘부터 다시 간격을 딸지 묻는다 (대표님 2026-12-20) */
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
const day = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
const G = (id) => ({ id, name: id, gender: "female", morph: "", status: "own", createdAt: T, updatedAt: T });
const F = (id, ind, d) => ({ id, type: "feeding", individualId: ind, date: d, data: {}, createdAt: T, updatedAt: T });
const seed = (settings, events) => ({ cg_individuals: [G("a"), G("b")], cg_settings: { feedMode: "gap", feedInterval: 3, ...settings }, cg_events: events });
const feedToday = `DB.addEvents([{ type: 'feeding', individualId: 'a', date: todayStr(), data: {} }, { type: 'feeding', individualId: 'b', date: todayStr(), data: {} }]); return 0;`;

test("제때 주면 묻지 않고, 박자를 조용히 잡는다", async () => {
  const run = await load(seed({}, [F("e1", "a", day(-3))]));
  run(feedToday);
  assert.equal(run(`return feedAskPending();`), null);
  assert.equal(run(`return DB.getSettings().feedAnchor;`), day(0));
  assert.equal(run(`return feedPlan().nextDay;`), day(3));
});

test("일정 아닌 날(일찍) 주면 묻고 — 네: 오늘부터 3일 / 캘린더도 따라감", async () => {
  const run = await load(seed({ feedAnchor: day(-4) }, [F("e1", "a", day(-1))]));
  assert.equal(run(`return feedPlan().nextDay;`), day(2));
  run(feedToday);
  const q = run(`return feedAskPending();`);
  assert.equal(q.planned, day(2));
  run(feedToday);   // 같은 날 두 번째 기록은 다시 묻지 않음
  assert.equal(run(`return feedAskPending().planned;`), day(2));
  run(`feedAskAnswer(true); return 0;`);
  assert.equal(run(`return feedPlan().nextDay;`), day(3));
  assert.deepEqual(run(`return feedSchedule('${day(9)}');`), [day(3), day(6), day(9)]);
  assert.equal(run(`return feedAskPending();`), null, "한 번만");
});

test("아니요 → 원래 박자 그대로", async () => {
  const run = await load(seed({ feedAnchor: day(-4) }, [F("e1", "a", day(-1))]));
  run(feedToday);
  run(`feedAskAnswer(false); return 0;`);
  assert.equal(run(`return feedPlan().nextDay;`), day(2));
  assert.deepEqual(run(`return feedSchedule('${day(8)}');`), [day(2), day(5), day(8)]);
});

test("늦게 줬을 때 (박자 없던 기존 사용자) — 아니요면 원래 예정일 박자로", async () => {
  const run = await load(seed({}, [F("e1", "a", day(-4))]));
  run(feedToday);
  assert.equal(run(`return feedAskPending().planned;`), day(-1));
  run(`feedAskAnswer(false); return 0;`);
  assert.equal(run(`return DB.getSettings().feedAnchor;`), day(-1));
  assert.equal(run(`return feedPlan().nextDay;`), day(2));
});

test("늦게 줬을 때 — 네면 오늘부터", async () => {
  const run = await load(seed({}, [F("e1", "a", day(-4))]));
  run(feedToday);
  run(`feedAskAnswer(true); return 0;`);
  assert.equal(run(`return feedPlan().nextDay;`), day(3));
});

test("고정 요일·지난 날짜 기록은 묻지 않는다", async () => {
  const run = await load(seed({ feedMode: "days", feedDays: [1, 4] }, [F("e1", "a", day(-1))]));
  run(feedToday);
  assert.equal(run(`return feedAskPending();`), null);
  const run2 = await load(seed({ feedAnchor: day(-4) }, [F("e1", "a", day(-1))]));
  run2(`DB.addEvents([{ type: 'feeding', individualId: 'a', date: '${day(-2)}', data: {} }]); return 0;`);
  assert.equal(run2(`return feedAskPending();`), null);
});
