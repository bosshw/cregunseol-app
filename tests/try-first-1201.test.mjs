/* v1.9.74 써 보고 나서 받기 (대표님 2026-12-01 "그래 1번 업뎃하자")
   실측: 폰 브라우저 첫 방문 66명 중 설치 관문을 넘은 사람 13명 → 관문을 첫 기록 뒤로 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
const read = (f) => readFile(new URL("../" + f, import.meta.url), "utf8");

test("첫 방문엔 관문 없이 '처음 시작'부터 — 앱 받기는 첫 기록이 생기고, 처음 시작이 끝난 뒤", async () => {
  const w = await read("src/welcome.jsx");
  assert.match(w, /const ready = gateHasReal\(\) && !gateOnbNow\(\) && !\(DEMO && DEMO\.on && DEMO\.on\(\)\);/);
  assert.match(w, /if \(hide \|\| !ready \|\| !shown \|\| TRACK\.standalone\(\) \|\| os === 'pc'\) return null;/);
  assert.match(w, /setTimeout\(\(\) => \{ setShown\(true\); try \{ TRACK\.step\('onb_gate'\); \} catch \(e\) \{\} \}, 1200\)/, "축하 화면을 잠깐 보고 나서");
  assert.match(w, /gateCount\(\) <= 2 \? '첫 기록 완료! 🎉' : '기록이 쌓이고 있어요 📒'/);
});

test("'나중에 할게요'는 오늘 하루 — 다음 날 한 번 더", async () => {
  const w = await read("src/welcome.jsx");
  assert.match(w, /localStorage\.setItem\('cg_gate_later', gateToday\(\)\)/);
  assert.match(w, /localStorage\.getItem\('cg_gate_later'\) === gateToday\(\)/);
  assert.match(w, /나중에 할게요/);
  assert.doesNotMatch(w, /그냥 웹으로 둘러볼게요/);
});

test("아이폰·앱 안 브라우저는 저장 칸이 달라 — 로그인 안 했으면 가입하고 받기", async () => {
  const w = await read("src/welcome.jsx");
  assert.match(w, /const gateNeedsLogin = \(os\) => \{ try \{ return \(os === 'ios' \|\| !!INAPP\) && !\(SYNC && SYNC\.loggedIn\(\)\);/);
  assert.match(w, /if \(needLogin && !SYNC\.loggedIn\(\)\) \{ setPhase\('login'\); return; \}/);
  assert.match(w, /data-testid="gate-login"/);
  assert.match(w, /await SYNC\.signUp\(email, form\.password\)/);
  assert.match(w, /try \{ await SYNC\.firstSync\(\); \} catch \(e\) \{\}/, "가입하자마자 기록을 서버로");
});

test("숫자로 보기 — 봤음·눌렀음·나중에 (서버 허용 이름 onb_…)", async () => {
  const w = await read("src/welcome.jsx");
  for (const k of ["onb_gate", "onb_gateget", "onb_gatelater"]) {
    assert.match(w, new RegExp("TRACK\\.step\\('" + k + "'\\)"));
    assert.match(k, /^onb_[a-z0-9]{1,16}$/);
  }
});

test("폰 브라우저에선 알림 권하기보다 앱 받기가 먼저", async () => {
  const a = await read("src/app.jsx");
  assert.match(a, /if \(!TRACK\.standalone\(\) && TRACK\.device\(\) !== 'pc'\) return false;   \/\/ v1\.9\.74/);
});
