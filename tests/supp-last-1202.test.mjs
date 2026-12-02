/* v1.9.75 밥 주기 카드에 "영양제 마지막으로 준 날" (대표님 2026-12-02 "굿 해보자") */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");

test("feedPlan 이 첨가제마다 마지막으로 먹은 날을 모읍니다 (먹은 기록만)", async () => {
  const a = await read("src/app.jsx");
  assert.match(a, /const ateBy = \{\}, seenBy = \{\}, suppBy = \{\};/);
  assert.match(a, /if \(!isAte\(e\)\) return;[\s\S]{0,260}\(e\.data && e\.data\.supplements \|\| \[\]\)\.forEach/, "안 먹은 날은 안 셉니다");
  assert.match(a, /ateBy, seenBy, suppBy, doneToday/);
});

test("준 적 있는 것만, 암컷용은 암컷만, 30일 넘으면 빨간 글자", async () => {
  const a = await read("src/app.jsx");
  const src = a.slice(a.indexOf("const SUPP_WARN_DAYS"), a.indexOf("/* 분양 상태 중"));
  const SUPPLEMENTS = [
    { key: 'probiotic', label: '유산균' }, { key: 'calcium', label: '칼슘' }, { key: 'hatchlab', label: '해치랩', femaleOnly: true }];
  const f = new Function("SUPPLEMENTS", src + "; return { suppLast, suppAgo, SUPP_WARN_DAYS };")(SUPPLEMENTS);
  const by = { calcium: '2026-11-28', hatchlab: '2026-10-02' };
  assert.deepEqual(f.suppLast({ gender: 'female' }, by, '2026-12-02').map(x => [x.label, f.suppAgo(x.days), x.warn]),
    [['칼슘', '4일 전', false], ['해치랩', '61일 전', true]]);
  assert.deepEqual(f.suppLast({ gender: 'male' }, by, '2026-12-02').map(x => x.label), ['칼슘'], "수컷엔 해치랩 안 보임");
  assert.deepEqual(f.suppLast({ gender: 'female' }, undefined, '2026-12-02'), [], "기록 없으면 줄 자체가 없음");
  assert.equal(f.suppAgo(0), '오늘'); assert.equal(f.suppAgo(1), '어제');
  assert.equal(f.SUPP_WARN_DAYS, 30);
});

test("밥 주기 카드 — 마지막 섭취 아래 한 줄", async () => {
  const a = await read("src/app.jsx");
  assert.match(a, /const sl = suppLast\(i, fp\.suppBy\[i\.id\], today\);/);
  assert.match(a, /data-testid="supp-last"/);
});
