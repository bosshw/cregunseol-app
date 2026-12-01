/* v1.9.2 처음 온 사람 안내 — 필요할 때만 불러오는 조각 (welcome.min.js)
   app.min.js 가 먼저 떠 있어야 합니다. useState·TRACK·STORE·addDaysISO 등은 거기 것을 씁니다.
   window.CREG_WELCOME = { demoData, OpenHint, DemoGuide, Tutorial, InstallGate } */
(function () {
const INAPP = (() => {
  try {
    const ua = navigator.userAgent || '';
    const L = [[/Instagram/i, '인스타'], [/KAKAOTALK/i, '카카오톡'], [/FBAN|FBAV|FB_IAB/, '페이스북'], [/Barcelona/, '스레드'],
      [/NAVER\(inapp/i, '네이버'], [/ Line\//, '라인'], [/DaumApps/, '다음'], [/BAND\//, '밴드']];
    const hit = L.find(([re]) => re.test(ua));
    return hit ? hit[1] : '';
  } catch (e) { return ''; }
})();

/* 예시 아이들 — 오늘 날짜를 기준으로 만듭니다(언제 열어도 캘린더·브리핑이 살아 있게).
   루나(암) × 솔(수) 한 쌍이 30일마다 알을 낳고, 아기 셋이 나왔고, 하나는 분양됐습니다.
   모카는 얼마 전 메이팅해서 첫 산란을 기다리는 중입니다. */
function demoData(t) {
  const D = (n) => addDaysISO(t, n);
  const at = now();
  const inds = [], events = [];
  const I = (name, gender, morph, hatch, x) => {
    const i = { id: uuid(), name, gender, morph, spots: '', hatchDate: hatch, isFromCreGunseol: false, isExternal: false,
      sireId: null, damId: null, status: 'own', favorite: false, keep: false, shareCode: '', createdAt: at, ...(x || {}) };
    inds.push(i); return i;
  };
  const E = (ind, type, n, data) => { const e = { id: uuid(), individualId: ind ? ind.id : null, type, date: D(n), data: data || {}, createdAt: at }; events.push(e); return e; };
  const luna = I('루나', 'female', '릴리화이트', D(-730), { favorite: true, keep: true });
  const sol = I('솔', 'male', '할리퀸 핀스트라이프', D(-900), { keep: true });
  const moka = I('모카', 'female', '달마시안', D(-560));
  const pa = { sireId: sol.id, sireName: sol.name };
  const kid = { sireId: sol.id, damId: luna.id };
  const dotori = I('도토리', 'unknown', '할리퀸', D(-82), { ...kid, status: 'sold' });
  const berry = I('베리', 'unknown', '릴리화이트', D(-82), { ...kid, status: 'available', salePrice: '180000' });
  const cookie = I('쿠키', 'unknown', '핀스트라이프', D(-52), kid);
  E(luna, 'mating', -175, { partnerId: sol.id, partnerName: sol.name });
  E(moka, 'mating', -25, { partnerId: sol.id, partnerName: sol.name });
  const L = [-150, -120, -90, -60, -30].map(n => E(luna, 'laying', n, { eggCount: '2', ...pa }));
  E(luna, 'hatching', -82, { count: '2', layingId: L[0].id, ...pa });
  E(luna, 'hatching', -52, { count: '1', layingId: L[1].id, ...pa });
  E(luna, 'hatching', -22, { count: '2', layingId: L[2].id, ...pa });
  [[dotori, -40, '3.1'], [berry, -40, '3.0'], [berry, -20, '5.2'], [berry, -5, '7.4'], [cookie, -30, '2.4'], [cookie, -10, '4.0'],
   [luna, -14, '48'], [sol, -14, '42'], [moka, -14, '39']].forEach(([i, n, w]) => E(i, 'growth', n, { weight: w }));
  [[luna, -1, '슈푸'], [sol, -1, '슈푸'], [moka, -1, '충식'], [berry, -1, '슈푸'], [cookie, -2, '슈푸']].forEach(([i, n, f]) => E(i, 'feeding', n, { foodType: f, notes: '' }));
  E(moka, 'feeding', -3, { ate: false, foodType: '', notes: '안 먹음' });
  E(cookie, 'shed', -6, {});
  E(dotori, 'distribution', -6, { price: '150000', free: false, notes: '분양처: 인스타 DM' });
  E(null, 'ledger', -12, { flow: 'out', category: '사료·먹이', amount: 32000, notes: '슈퍼푸드' });
  E(null, 'ledger', -20, { flow: 'out', category: '용품', amount: 18000, notes: '인큐베이터 온도계' });
  return { inds, events };
}

// 앱 안 브라우저에서 크롬·사파리로 내보내기 (안내 카드와 튜토리얼 첫 화면이 같이 씁니다)
// v1.9.70 넘어간 쪽에 ?inst=1 을 붙여 "설치 버튼 하나만" 화면으로 맞습니다.
//   안드로이드는 크롬이 없으면 기본 브라우저로 열리게(browser_fallback_url) — 예전엔 크롬 없는 폰에서 아무 일도 없었습니다.
function openOutside() {
  const url = location.origin + location.pathname + '?inst=1';
  try {
    if (INAPP === '카카오톡') location.href = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(url);
    else if (TRACK.device() === 'android') location.href = 'intent://' + url.replace(/^https?:\/\//, '') + '#Intent;scheme=https;package=com.android.chrome;S.browser_fallback_url=' + encodeURIComponent(url) + ';end';
    else location.href = 'x-safari-' + url;
  } catch (e) {}
}
/* v1.9.70 인스타·카톡 안에서 처음 열면 누르지 않아도 바로 크롬으로 넘깁니다 (대표님 2026-11-24 "줄일 수 있는 건 줄여봐")
   · 안드로이드(인스타·페북·스레드·네이버 등)와 카카오톡(아이폰 포함)만 — 아이폰 인스타는 자동으로 넘기면 막히는 경우가 있어 버튼 그대로
   · 한 번만(이번 방문). 안 넘어가면 지금처럼 [앱 받기] 버튼이 남습니다 */
const AUTO_OUT_KEY = 'cg_auto_out';
function autoOutside() {
  try {
    if (!INAPP || sessionStorage.getItem(AUTO_OUT_KEY)) return false;
    if (!(TRACK.device() === 'android' || INAPP === '카카오톡')) return false;
    sessionStorage.setItem(AUTO_OUT_KEY, '1');
    try { TRACK.step('onb_autoout'); } catch (e) {}   // v1.9.71 표의 허용 이름(onb_…)에 맞춤 — 'auto_out'은 서버가 거절했습니다
    setTimeout(openOutside, 350);
    return true;
  } catch (e) { return false; }
}
/* 바깥 브라우저로 막 넘어온 참인지 (?inst=1) — 주소에서는 바로 지웁니다 */
const CAME_OUT = (() => {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('inst') !== '1') return false;
    q.delete('inst');
    const rest = q.toString();
    history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    return true;
  } catch (e) { return false; }
})();

function OpenHint() {
  const [, bump] = useState(0);
  const [copied, setCopied] = useState(false);
  const [hide, setHide] = useState(() => {
    try { return INAPP ? !!sessionStorage.getItem('cg_inapp_off') : !!localStorage.getItem('cg_install_off'); } catch (e) { return false; }
  });
  useEffect(() => {
    const f = () => bump(v => v + 1);
    window.addEventListener('cg-install', f);
    return () => window.removeEventListener('cg-install', f);
  }, []);
  const os = TRACK.device();
  if (hide || TRACK.standalone() || (!INAPP && os === 'pc')) return null;
  const url = location.origin + location.pathname;
  const close = () => {
    try { if (INAPP) sessionStorage.setItem('cg_inapp_off', '1'); else STORE.set('cg_install_off', '1'); } catch (e) {}
    setHide(true);
  };
  const copy = () => {
    const done = () => setCopied(true);
    try { navigator.clipboard.writeText(url).then(done, () => { try { window.prompt('주소를 길게 눌러 복사하세요', url); } catch (e) {} }); }
    catch (e) { try { window.prompt('주소를 길게 눌러 복사하세요', url); } catch (x) {} }
  };
  const openOut = openOutside;
  const install = () => {
    const ev = window.CG_INSTALL_EVT;
    if (!ev) return;
    try { ev.prompt(); ev.userChoice.then(() => { window.CG_INSTALL_EVT = null; bump(v => v + 1); }, () => {}); } catch (e) {}
  };
  const browser = os === 'ios' ? '사파리' : '크롬';
  const withRo = os === 'ios' ? '사파리로' : '크롬으로';
  return INAPP ? (
    <div className="openhint inapp" data-testid="open-hint" data-kind="inapp">
      <button className="x" onClick={close} aria-label="닫기">×</button>
      <b>{INAPP} 안에서 열려 있어요</b>
      <span>여기서 적은 기록은 {browser}에서 안 보여요.{'\n'}{withRo} 열어서 써 주세요.</span>
      <div className="row">
        <button onClick={openOut} data-testid="open-out">{withRo} 열기</button>
        <button className="ghost" onClick={copy}>{copied ? '복사됐어요 ✓' : '주소 복사'}</button>
      </div>
      <small>안 열리면 오른쪽 위 {os === 'ios' ? '⋯' : '⋮'} 를 누르고 '외부 브라우저로 열기'를 고르세요.</small>
    </div>
  ) : (
    <div className="openhint" data-testid="open-hint" data-kind="install">
      <button className="x" onClick={close} aria-label="닫기">×</button>
      <b>홈 화면에 앱으로 설치하세요</b>
      <span>아이콘 한 번에 열리고, 알림도 받을 수 있어요.</span>
      {os === 'android' && window.CG_INSTALL_EVT ? (
        <div className="row"><button onClick={install} data-testid="install-btn">설치하기</button></div>
      ) : (
        <small>{os === 'ios' ? "공유 버튼(□↑) → '홈 화면에 추가'" : "오른쪽 위 ⋮ → '홈 화면에 추가' 또는 '앱 설치'"}</small>
      )}
    </div>
  );
}

/* 연습 중 홈 맨 위 — 튜토리얼을 다시 볼 수 있는 작은 카드 */
function DemoGuide() {
  const again = () => { tutSet(0); try { window.dispatchEvent(new Event('cg-tut')); } catch (e) {} };
  return (
    <div className="card demo-guide" data-testid="demo-guide">
      <div className="dg-t">🦎 연습용 예시 아이들이에요</div>
      <div className="dg-s">마음껏 눌러 보고 적어 보세요. 다 해 보셨으면 맨 위 '내 것으로 시작'을 누르면 깨끗하게 비워져요.</div>
      <button className="dg-b" onClick={again} data-testid="tut-again">
        <span className="dg-i">▶</span><span><b>사용법 다시 보기</b><small>아이 등록 → 기록 → 저장</small></span><span className="dg-a">›</span>
      </button>
    </div>
  );
}

/* ══════════════════════════════════════════
   v1.9.3 게임식 튜토리얼 — 화면을 어둡게 하고 누를 곳만 밝혀, 크한이가 한 단계씩 시킵니다
   예시 아이들로 직접: 대화 열기 → 새 아이 등록(하늘이·성별) → 루나 산란 말하기 → 저장 → 홈 → 캘린더 → 브리핑 → 내 아이로 시작
   (v1.9.4 대표님: 산란보다 아이 등록이 먼저)
   ★ 단계는 "눌렀는가"가 아니라 "그 화면이 나왔는가(until)"로 넘어갑니다 — 앱 쪽 동작을 건드리지 않고,
     빨리 누르거나 뒤로가기를 눌러도 꼬이지 않게. 필요한 화면이 사라지면(need) 앞 단계로 되돌아갑니다.
   ★ 진행 칸(cg_tut)은 연습(DEMO)과 함께 지워집니다.
   ══════════════════════════════════════════ */
const tutGet = () => { try { const v = parseInt(localStorage.getItem('cg_tut'), 10); return v >= 0 ? v : -1; } catch (e) { return -1; } };   // 없음·'done' → -1
const tutSet = (n) => { try { if (n < 0) STORE.set('cg_tut', 'done'); else STORE.set('cg_tut', String(n)); } catch (e) {} };
const Q = (sel) => { try { return document.querySelector(sel); } catch (e) { return null; } };
const lastWith = (sel, re) => { try { const l = [...document.querySelectorAll(sel)].filter(el => re.test(el.textContent || '')); return l[l.length - 1] || null; } catch (e) { return null; } };
const inChat = () => Q('textarea[name=cgChat]');
const fillChat = (text) => {
  const ta = inChat(); if (!ta) return;
  try {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, text);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (e) {}
};
const onHome = () => !inChat() && !Q('[data-tut=save-final]') && Q('[data-tut=home].active');

const NEWBIE = '하늘이';
const newbie = () => { try { return DB.getIndividuals().find(i => i.name === NEWBIE) || null; } catch (e) { return null; } };
const TUT = [
  { modal: true, title: '안녕하세요, 브리딩비서예요!', text: '예시 아이들로 아이 등록부터 기록까지\n1분 만에 알려 드릴게요.', next: '시작하기' },
  { at: () => Q('[data-tut=chat]'), text: '등록도 기록도 전부 대화로 해요.\n가운데 [대화] 버튼을 눌러 보세요.', until: inChat, tap: '대화 열기' },
  // ── 아이 등록 ──
  { at: () => Q('[data-tut=chat-bar]'), text: '먼저 새 아이를 등록해 볼게요.\n이름과 모프만 말하면 돼요.\n아래 버튼으로 글을 채운 뒤 보내기를 눌러 주세요.',
    act: ['"하늘이 릴리화이트" 채우기', () => fillChat(NEWBIE + ' 릴리화이트')],
    until: () => lastWith('.chip-btn', /네, 등록/), skip: newbie, need: inChat, back: 1 },
  { at: () => lastWith('.chip-btn', /네, 등록/), text: '처음 듣는 이름이면 새 아이인지 물어봐요.\n[네, 등록해주세요]를 눌러 주세요.',
    until: newbie, need: inChat, back: 1 },
  { at: () => lastWith('.chip-btn', /암컷/), text: '하늘이가 식구가 됐어요! 🎉\n성별도 버튼으로 바로 고를 수 있어요.\n[암컷]을 눌러 보세요.',
    until: () => { const i = newbie(); return !!(i && i.gender && i.gender !== 'unknown'); }, need: inChat, back: 1 },
  // ── 기록 ──
  { at: () => Q('[data-tut=chat-bar]'), text: '이번엔 기록이에요.\n루나가 오늘 알을 2개 낳았다고 해 볼게요.\n글을 채운 뒤 보내기를 눌러 주세요.',
    act: ['"루나 산란 2개" 채우기', () => fillChat('루나 산란 2개')], until: () => Q('.pending-bar'), need: inChat, back: 1 },
  { at: () => lastWith('.chip-btn', /저장할래/), text: '"산란 · 알 2개"로 알아들었어요!\n[이제 저장할래]를 눌러 주세요.',
    until: () => Q('[data-tut=save-final]'), need: () => inChat() || Q('[data-tut=save-final]'), back: 1 },
  { at: () => Q('[data-tut=save-final]'), text: '저장하기 전에 한 번 더 보여 드려요.\n맞으면 눌러 주세요.',
    until: onHome, need: () => Q('[data-tut=save-final]') || onHome(), back: 1 },
  { at: () => lastWith('.gecko-card', new RegExp(NEWBIE)), text: '홈에 하늘이가 생겼어요.\n누르면 프로필과 기록이 한곳에 모여 있어요.', next: '다음' },
  // v1.9.25 대표님: 캘린더·브리핑은 보면 아는 화면이라 사용법에서 뺍니다(폴드5에서 프로필로 들어간 뒤 아래 탭이 없어 멈추던 단계)
  { modal: true, title: '이제 끝이에요!', text: '부화 예정일·밥 줄 날은 캘린더와 브리핑에 저절로 모여요.\n\n연습으로 적은 건 지우고\n내 아이로 시작해 볼까요?', final: true },
];
const PAD = 6;

function Tutorial() {
  const [n, setN] = useState(() => { const v = tutGet(); return v >= TUT.length ? TUT.length - 1 : v; });   // 단계를 줄였으니 옛 진행 칸은 마지막으로
  const [rect, setRect] = useState(null);
  const miss = useRef(0);
  const go = (k) => { tutSet(k); setN(k); setRect(null); miss.current = 0; setStall(false); };
  /* v1.9.24 대표님 제보 "사용법 배우기 — 캘린더로 가기에서 멈춘다" — 폰마다(앱 안 브라우저·주소창·글자 크기) 화면이 달라
     밝힌 곳을 눌러도 다음으로 안 넘어가는 경우가 있었습니다. 어느 폰에서든 절대 멈추지 않게:
     ① [캘린더 열기]·[브리핑 열기]·[대화 열기] 버튼은 화면을 열고 곧바로 다음 단계로 넘깁니다
     ② 화면을 여는 단계에서 6초가 지나도 그대로면 [다음 ›]을 크게 보여 줍니다
     ③ 몇 번째 단계까지 갔는지 셉니다(onb_tutN) — 어디서 나가는지 숫자로 봅니다 */
  const [stall, setStall] = useState(false);
  useEffect(() => {
    if (n >= 0) { try { TRACK.step('onb_tut' + n); } catch (e) {} }
    const s0 = TUT[n];
    if (!s0 || !s0.tap) return;
    const t = setTimeout(() => setStall(true), 6000);
    return () => clearTimeout(t);
  }, [n]);
  const openAndGo = () => {
    const s0 = TUT[n]; const el = s0 && s0.at && s0.at();
    if (el) el.click();
    const at = n;
    setTimeout(() => { if (tutGet() === at) go(at + 1); }, 700);
  };
  useEffect(() => {   // '사용법 다시 보기'
    const f = () => go(0);
    window.addEventListener('cg-tut', f);
    return () => window.removeEventListener('cg-tut', f);
  }, []);
  useEffect(() => {
    const s = TUT[n];
    if (!s) return;
    const t = setInterval(() => {
      if ((s.until && s.until()) || (s.skip && s.skip())) { go(n + 1); return; }   // skip: 이미 해 둔 단계(되돌아왔을 때)는 건너뜀
      if (s.need) { if (s.need()) miss.current = 0; else if (++miss.current > 10) { go(s.back); return; } }
      const el = s.at && s.at();
      if (!el) { setRect(null); return; }
      /* v1.9.7 아이폰: 키보드를 쓰고 나면 창 전체가 밀려 올라가 아래 탭바(캘린더·브리핑)가 화면 밖으로 사라질 수 있습니다.
         → 창은 늘 맨 위로, 스크롤은 그 아이가 든 칸(.screen)만. 그래도 안 보이면 구멍 대신 [열기] 버튼으로 이어 갑니다. */
      const vh = (window.visualViewport && window.visualViewport.height) || innerHeight;
      const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || '');
      if (window.scrollY && !typing) window.scrollTo(0, 0);
      let r = el.getBoundingClientRect();
      if (r.bottom < 0 || r.top > vh || r.bottom > vh + 2) {
        const sc = el.closest && !el.closest('.tabbar') && el.closest('.screen');
        if (sc) { sc.scrollTop += r.top - vh / 2; r = el.getBoundingClientRect(); }
      }
      if (!(r.width > 0 && r.top >= -2 && r.bottom <= vh + 2)) { setRect(null); return; }
      setRect(p => (p && Math.abs(p.x - r.left) < 1 && Math.abs(p.y - r.top) < 1 && Math.abs(p.w - r.width) < 1 && Math.abs(p.h - r.height) < 1)
        ? p : { x: r.left, y: r.top, w: r.width, h: r.height });
    }, 150);
    return () => clearInterval(t);
  }, [n]);

  const s = TUT[n];
  if (!s) return null;
  const hole = !s.modal && rect ? { x: rect.x - PAD, y: rect.y - PAD, w: rect.w + PAD * 2, h: rect.h + PAD * 2 } : null;
  const H = (window.visualViewport && window.visualViewport.height) || innerHeight, W = innerWidth;
  const block = (st) => <div className="tut-block" style={st} />;
  const low = hole && hole.y + hole.h / 2 > H / 2;
  const bubblePos = !hole ? { top: '50%', transform: 'translateY(-50%)' }
    : low ? { bottom: Math.max(12, H - hole.y + 12) } : { top: Math.min(H - 160, hole.y + hole.h + 12) };
  const total = TUT.length - 1;
  const end = () => go(-1);
  return (
    <div className="tut" data-testid="tutorial" data-step={n}>
      {hole ? (
        <>
          {block({ left: 0, top: 0, width: W, height: Math.max(0, hole.y) })}
          {block({ left: 0, top: hole.y + hole.h, width: W, height: Math.max(0, H - hole.y - hole.h) })}
          {block({ left: 0, top: hole.y, width: Math.max(0, hole.x), height: hole.h })}
          {block({ left: hole.x + hole.w, top: hole.y, width: Math.max(0, W - hole.x - hole.w), height: hole.h })}
          <div className="tut-hole" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} />
        </>
      ) : <div className="tut-dim" />}
      <div className={'tut-bubble' + (s.modal ? ' modal' : '')} style={bubblePos}>
        <img src="./assets/brand/gecko-transparent.webp" alt="" width="52" height="52" />
        <div className="tut-body">
          {s.title && <b>{s.title}</b>}
          <p>{s.text}</p>
          {n === 0 && INAPP && (
            <p className="tut-warn">지금 {INAPP} 안에서 열려 있어요. 여기서 적은 건 {TRACK.device() === 'ios' ? '사파리' : '크롬'}에서 안 보이니, 밖으로 열어서 하시는 게 좋아요.</p>
          )}
          <div className="tut-row">
            {n === 0 && INAPP && <button className="ghost" onClick={openOutside}>{TRACK.device() === 'ios' ? '사파리로' : '크롬으로'} 열기</button>}
            {s.act && <button onClick={s.act[1]} data-testid="tut-act">{s.act[0]}</button>}
            {s.tap && <button className={rect && !stall ? 'ghost' : ''} onClick={openAndGo} data-testid="tut-tap">{s.tap} ›</button>}
            {s.tap && stall && <button onClick={() => go(n + 1)} data-testid="tut-force">다음 ›</button>}
            {s.next && <button onClick={() => go(n + 1)} data-testid="tut-next">{s.next}</button>}
            {s.final && <button onClick={() => { tutSet(-1); DEMO.exit('chat'); }} data-testid="tut-start">내 아이 등록하기</button>}
            {s.final && <button className="ghost" onClick={end}>조금 더 둘러볼게요</button>}
          </div>
          {!s.final && (
            <div className="tut-foot">
              <span>{n > 0 ? n + ' / ' + (total - 1) : ''}</span>
              <button onClick={end} data-testid="tut-skip">건너뛰기</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   v1.9.21 처음 시작 — 예시 대신 "내 아이 1마리"를 진짜로 등록합니다 (대표님 2026-10-04)
   예전 튜토리얼은 예시(하늘이·루나)로 연습만 하고 끝나면 다 지워져서, 끝까지 해도 실제 기록이 0건이었습니다.
   · 한 화면에 할 일 하나, 큰 버튼 하나. 모든 단계에 작은 [건너뛰기]
   · 이름 → 성별 → 모프 → 해칭일 → 사진(선택) → 등록 → 첫 밥 기록 → 대화 소개
   · [아직 아이가 없어요 — 구경만] → 예시 아이들 둘러보기(연습 모드)
   · 진행 칸: cg_onb = '0'(처음)… 숫자 / 'done' / 'skip'.  쓰다 만 내용은 cg_onb_draft
   ══════════════════════════════════════════ */
(function injectOnbCss() {   // 첫 등록 화면 모양 — 첫 화면 크기 한도 때문에 index.html 이 아니라 여기서 넣습니다
  try {
    if (document.getElementById('cg-onb-css')) return;
    const st = document.createElement('style');
    st.id = 'cg-onb-css';
    st.textContent = `.onb { position: fixed; inset: 0; z-index: 1000; background: var(--bg); display: flex; align-items: flex-start; justify-content: center; overflow-y: auto; padding: calc(28px + var(--safe-top)) 18px calc(24px + var(--safe-bottom)); } .onb-card { position: relative; width: 100%; max-width: 420px; display: flex; flex-direction: column; align-items: stretch; text-align: center; padding-top: 18px; } .onb-card h2 { font-size: 23px; line-height: 1.38; margin: 18px 0 8px; color: var(--text); word-break: keep-all; } .onb-card p { font-size: 14.5px; line-height: 1.6; color: var(--text2); margin: 0 0 14px; word-break: keep-all; } .onb-hero { align-self: center; margin-top: 18px; } .onb-bar { height: 5px; border-radius: 3px; background: var(--border); overflow: hidden; margin: 0 34px 0 44px; } .onb-bar i { display: block; height: 100%; background: var(--accent); border-radius: 3px; transition: width .25s; } .onb-back { position: absolute; left: -4px; top: 2px; background: none; border: none; font-size: 30px; line-height: 1; color: var(--text3); cursor: pointer; padding: 0 8px; } .onb-input { width: 100%; font-size: 19px; padding: 14px 16px; border-radius: 14px; border: 1.5px solid var(--border); background: var(--card); color: var(--text); margin: 8px 0 4px; text-align: center; } .onb-input:focus { outline: none; border-color: var(--accent); } .onb-err { color: var(--accent2); font-size: 13px; margin: 4px 0; } .onb-main { margin-top: 18px; background: var(--accent); color: var(--on-accent); border: none; border-radius: 16px; padding: 16px; font-size: 17px; font-weight: 800; cursor: pointer; } .onb-main:disabled { opacity: .55; } .onb-sub { margin-top: 12px; background: none; border: none; color: var(--text2); font-size: 14px; text-decoration: underline; cursor: pointer; padding: 6px; } .onb-sub.strong { color: var(--accent2); font-weight: 700; } .onb-skip { margin-top: 26px; align-self: center; background: none; border: none; color: var(--text3); font-size: 12.5px; text-decoration: underline; cursor: pointer; padding: 6px 10px; } .onb-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 10px; } .onb-grid.two { grid-template-columns: repeat(2, 1fr); } .onb-opt { background: var(--card); border: 1.5px solid var(--border); border-radius: 14px; padding: 15px 6px; font-size: 15px; font-weight: 700; color: var(--text); cursor: pointer; word-break: keep-all; } .onb-opt.on { border-color: var(--accent); background: var(--accent-soft); color: var(--accent2); } .onb-or { font-size: 12.5px; color: var(--text3); margin-top: 14px; } .onb-done { font-size: 48px; margin-top: 18px; } .onb-say { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 12px; font-size: 15px; line-height: 1.8; color: var(--accent2); font-weight: 700; } .onb-warn { font-size: 12.5px !important; color: var(--accent2) !important; background: var(--accent-soft); border-radius: 10px; padding: 8px 10px; margin-top: 12px !important; text-align: left; } .onb-link { background: none; border: none; color: var(--accent2); text-decoration: underline; font-weight: 700; padding: 0; cursor: pointer; font-size: inherit; }`;
    document.head.appendChild(st);
  } catch (e) {}
})();
const ONB_MORPHS = ['노말', '할리퀸', '핀스트라이프', '달마시안', '릴리화이트', '트라이컬러'];
const ONB_FOODS = ['슈푸', '충식', '기타'];
const onbGet = () => { try { return localStorage.getItem('cg_onb') || ''; } catch (e) { return ''; } };
const onbSet = (v) => { try { STORE.set('cg_onb', String(v)); } catch (e) {} };
const onbDraft = () => { try { return JSON.parse(localStorage.getItem('cg_onb_draft') || '{}') || {}; } catch (e) { return {}; } };
const onbKeep = (d) => { try { STORE.set('cg_onb_draft', JSON.stringify(d)); } catch (e) {} };
const onbStep = (k) => { try { TRACK.step('onb_' + k); } catch (e) {} };
const ageToDate = (k) => addDaysISO(todayStr(), k === 'baby' ? -120 : k === 'young' ? -540 : -900);

function Onboard({ onClose, navigate, refreshIndividuals }) {
  const [n, setN] = useState(() => { const v = parseInt(onbGet(), 10); return v >= 0 ? v : 0; });
  const [d, setD] = useState(onbDraft);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  useEffect(() => { onbStep(n === 0 ? 'start' : 'step' + n); }, [n]);
  const go = (k) => { setErr(''); onbSet(k); setN(k); };
  const put = (o) => { const x = { ...d, ...o }; setD(x); onbKeep(x); };
  const finish = (how) => {
    onbSet(how); try { localStorage.removeItem('cg_onb_draft'); } catch (e) {}
    onbStep(how); onClose && onClose(how);
  };
  const skip = () => finish(d.savedId ? 'done' : 'skip');
  const browse = () => { onbStep('browse'); try { localStorage.removeItem('cg_onb_draft'); } catch (e) {} onbSet('skip'); if (DEMO.start()) { STORE.set('cg_tut', 'done'); DEMO.reopen(); } };
  const name = String(d.name || '').trim();

  const register = (photo) => {
    if (d.savedId) { go(6); return; }
    setBusy(true);
    try {
      const saved = DB.addIndividual({
        name, gender: d.gender || 'unknown', morph: d.morph || '', hatchDate: d.hatch || '',
        isFromCreGunseol: false, isExternal: false, sireId: null, damId: null, status: 'own',
        shareCode: newShareCode(),
      });
      if (photo) DB.addEvent({ individualId: saved.id, type: 'photo', date: todayStr(), data: { photo } });
      put({ savedId: saved.id });
      refreshIndividuals && refreshIndividuals();
      onbStep('registered');
      go(6);
    } catch (e) { setErr('저장하지 못했어요. 한 번 더 눌러 주세요.'); }
    setBusy(false);
  };
  const feed = (food) => {
    try {
      if (food) DB.addEvent({ individualId: d.savedId, type: 'feeding', date: todayStr(), data: { foodType: food, notes: '' } });
      onbStep(food ? 'fed' : 'notfed');
      refreshIndividuals && refreshIndividuals();
    } catch (e) {}
    put({ fed: food || 'no' });
    go(8);
  };
  const nextName = () => {
    if (!name) { setErr('이름을 적어 주세요'); return; }
    if (isBadName(name)) { setErr('예쁜 이름으로 다시 적어 주세요 🙂'); return; }
    if (name.length > 20) { setErr('이름은 20자까지 적을 수 있어요'); return; }
    if (DB.getIndividuals().some(i => i.name === name)) { setErr('이미 같은 이름의 아이가 있어요'); return; }
    onbStep('named'); go(2);
  };

  const Btn = ({ on, k, children, ...p }) => <button className={'onb-opt' + (on ? ' on' : '')} data-testid={k} {...p}>{children}</button>;
  let body = null;
  if (n === 0) body = (
    <>
      <img className="onb-hero" src="./assets/brand/gecko-transparent.webp" alt="" width="120" height="120" />
      <h2>우리 아이 한 마리부터<br />등록해 볼까요?</h2>
      <p>이름만 알려주시면 돼요. 30초면 끝나요.</p>
      {INAPP && <p className="onb-warn">지금 {INAPP} 안에서 열려 있어요. 여기서 적은 건 {TRACK.device() === 'ios' ? '사파리' : '크롬'}에서 안 보이니, 밖으로 열어서 하시는 게 좋아요. <button className="onb-link" onClick={openOutside}>{TRACK.device() === 'ios' ? '사파리로' : '크롬으로'} 열기</button></p>}
      <button className="onb-main" onClick={() => go(1)} data-testid="onb-start">시작하기</button>
      <button className="onb-sub" onClick={browse} data-testid="onb-browse">아직 아이가 없어요 — 구경만 할게요</button>
    </>
  );
  else if (n === 1) body = (
    <>
      <h2>아이 이름이 뭐예요?</h2>
      <input className="onb-input" autoFocus maxLength={20} placeholder="예: 크범이" value={d.name || ''} data-testid="onb-name"
        onChange={e => { setErr(''); put({ name: e.target.value }); }} onKeyDown={e => { if (e.key === 'Enter') nextName(); }} />
      {err && <div className="onb-err">{err}</div>}
      <button className="onb-main" onClick={nextName} data-testid="onb-next">다음</button>
      <button className="onb-sub" onClick={() => navigate && (finish('skip'), navigate('import'))}>마리가 많으면 — 엑셀로 한 번에 가져오기</button>
    </>
  );
  else if (n === 2) body = (
    <>
      <h2>{eunneun(name)} 암컷인가요, 수컷인가요?</h2>
      <div className="onb-grid">
        <Btn k="onb-female" on={d.gender === 'female'} onClick={() => { put({ gender: 'female' }); go(3); }}>♀ 암컷</Btn>
        <Btn k="onb-male" on={d.gender === 'male'} onClick={() => { put({ gender: 'male' }); go(3); }}>♂ 수컷</Btn>
        <Btn k="onb-unknown" on={d.gender === 'unknown'} onClick={() => { put({ gender: 'unknown' }); go(3); }}>아직 몰라요</Btn>
      </div>
    </>
  );
  else if (n === 3) body = (
    <>
      <h2>모프는 뭐예요?</h2>
      <div className="onb-grid">
        {ONB_MORPHS.map(m => <Btn key={m} k={'onb-morph-' + m} on={d.morph === m} onClick={() => { put({ morph: m }); go(4); }}>{m}</Btn>)}
      </div>
      <input className="onb-input" placeholder="직접 적기" value={ONB_MORPHS.indexOf(d.morph) >= 0 ? '' : (d.morph || '')} data-testid="onb-morph"
        onChange={e => put({ morph: e.target.value })} onKeyDown={e => { if (e.key === 'Enter') go(4); }} />
      <button className="onb-main" onClick={() => go(4)} data-testid="onb-next">{d.morph ? '다음' : '잘 몰라요'}</button>
    </>
  );
  else if (n === 4) body = (
    <>
      <h2>언제 태어났어요?</h2>
      <input className="onb-input" type="date" max={todayStr()} value={d.hatch || ''} data-testid="onb-hatch" onChange={e => put({ hatch: e.target.value })} />
      <div className="onb-or">날짜를 모르면 대략으로</div>
      <div className="onb-grid">
        <Btn k="onb-age-baby" onClick={() => { put({ hatch: ageToDate('baby') }); go(5); }}>1살 미만</Btn>
        <Btn k="onb-age-young" onClick={() => { put({ hatch: ageToDate('young') }); go(5); }}>1~2살</Btn>
        <Btn k="onb-age-adult" onClick={() => { put({ hatch: ageToDate('adult') }); go(5); }}>2살 이상</Btn>
      </div>
      <button className="onb-main" onClick={() => go(5)} data-testid="onb-next">{d.hatch ? '다음' : '몰라요'}</button>
    </>
  );
  else if (n === 5) body = (
    <>
      <h2>{name} 사진도 한 장 넣을까요?</h2>
      <p>홈 목록과 공유할 때 대표 사진이 돼요. 나중에 넣어도 돼요.</p>
      <input ref={fileRef} type="file" accept="image/*" style={{ display: 'none' }} data-testid="onb-file"
        onChange={e => { const f = e.target.files && e.target.files[0]; if (!f) return; setBusy(true); takePhoto(f, (src) => { setBusy(false); register(src); }); }} />
      {err && <div className="onb-err">{err}</div>}
      <button className="onb-main" disabled={busy} onClick={() => fileRef.current && fileRef.current.click()} data-testid="onb-photo">📷 사진 고르기</button>
      <button className="onb-sub strong" disabled={busy} onClick={() => register(null)} data-testid="onb-nophoto">나중에 넣을게요 — 등록하기</button>
    </>
  );
  else if (n === 6) body = (
    <>
      <div className="onb-done">🎉</div>
      <h2>{name}, 우리 식구가 됐어요!</h2>
      <p>이제 첫 기록을 남겨 볼게요.<br /><b>오늘 {name} 밥 줬나요?</b></p>
      <div className="onb-grid two">
        <Btn k="onb-fed" onClick={() => go(7)}>🍽 줬어요</Btn>
        <Btn k="onb-notfed" onClick={() => feed(null)}>아직이요</Btn>
      </div>
    </>
  );
  else if (n === 7) body = (
    <>
      <h2>무엇을 줬어요?</h2>
      <div className="onb-grid">
        {ONB_FOODS.map(f => <Btn key={f} k={'onb-food-' + f} onClick={() => feed(f)}>{f}</Btn>)}
      </div>
    </>
  );
  else body = (
    <>
      <div className="onb-done">{d.fed && d.fed !== 'no' ? '✅' : '🗓'}</div>
      <h2>{d.fed && d.fed !== 'no' ? '첫 기록 완료!' : '좋아요, 밥 줄 날은 챙겨 드릴게요'}</h2>
      <p>다음부터는 대화창에 말만 하면 돼요.</p>
      <div className="onb-say">"{name} 밥 먹었어"<br />"{name} 몸무게 45g"<br />"{name} 탈피했어"</div>
      {TRACK.device() === 'ios' && !TRACK.standalone() && <p className="onb-warn">아이폰은 사파리와 홈 화면 앱의 저장 칸이 달라요. 앱으로 설치해 쓰실 거면 설정에서 로그인을 먼저 해 두세요.</p>}
      <button className="onb-main" onClick={() => { finish('done'); navigate && navigate('chat'); }} data-testid="onb-chat">대화창 열어 보기</button>
      <button className="onb-sub" onClick={() => finish('done')} data-testid="onb-home">홈으로</button>
    </>
  );
  const total = 8;
  return (
    <div className="onb" data-testid="onboard" data-step={n}>
      <div className="onb-card">
        {n > 0 && n < 8 && <div className="onb-bar"><i style={{ width: Math.round(n / total * 100) + '%' }} /></div>}
        {n > 0 && n < 6 && <button className="onb-back" onClick={() => go(n - 1)} aria-label="이전">‹</button>}
        {body}
        {n < 8 && <button className="onb-skip" onClick={skip} data-testid="onb-skip">건너뛰기</button>}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   v1.9.5 앱 먼저 받기 (InstallGate) — 대표님: "요새 누가 웹으로 해. 앱을 먼저 다운받게"
   설치하지 않은 폰으로 처음 들어오면, 앱보다 먼저 가운데 크한이 + 큰 [앱 받기] 화면을 보여 드립니다.
   · 안드로이드 크롬: 버튼 한 번 → 크롬의 설치 창(beforeinstallprompt) → 앱 목록·홈 화면에 아이콘
   · 아이폰: 웹이 대신 설치할 방법이 없어(애플 정책) 튜토리얼처럼 단계별로 짚어 드립니다.
     Safari 버전마다 공유 버튼 자리가 달라 버전별 안내(18↓ 아래 공유, 26 ⋯→공유, 27↑ 주소창 길게 누르기)
   · 인스타·카톡 안: 설치가 안 되니 먼저 크롬·사파리로 내보냅니다
   · (v1.9.74부터 "나중에 할게요" — 오늘 하루 안 뜸)
   ★ 이미 이 브라우저에 기록이 있는 분께는 띄우지 않습니다 — 아이폰은 홈 화면 앱과 사파리의 저장 칸이 달라서,
     로그인 안 한 채 설치하면 기록이 없는 것처럼 보여 놀랄 수 있습니다.
   ══════════════════════════════════════════ */
const safariMajor = () => { try { const m = (navigator.userAgent || '').match(/Version\/(\d+)/); return m ? parseInt(m[1], 10) : 0; } catch (e) { return 0; } };
const IOS_STEPS = () => {
  const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
  const other = /CriOS|FxiOS|EdgiOS|Whale|NAVER/.test(ua);   // 아이폰의 다른 브라우저
  const v = safariMajor();
  const add = { t: "'홈 화면에 추가'를 눌러요", d: "메뉴를 아래로 조금 내리면 있어요.", mock: '홈 화면에 추가', ic: '⊞' };
  const done = { t: "오른쪽 위 '추가'를 누르면 끝!", d: "홈 화면에 생긴 브리딩비서 아이콘으로 열어 주세요.\n그때부터 앱으로 열려요.", mock: '추가', ic: '✓' };
  if (other) return [{ t: '주소창 오른쪽 공유 버튼을 눌러요', d: '네모에 화살표(□↑) 모양이에요.', arrow: 'top-right' }, add, done];
  if (v >= 27) return [{ t: '아래 주소창을 길게 눌러요', d: "뜨는 메뉴에서 '공유'를 눌러요.\n(공유 버튼 □↑ 이 보이면 그걸 눌러도 돼요)", arrow: 'bottom' }, add, done];
  if (v >= 26) return [{ t: '주소창 옆 ⋯ 버튼을 눌러요', d: "뜨는 메뉴에서 '공유'를 눌러요.\n(공유 버튼 □↑ 이 바로 보이면 그걸 눌러도 돼요)", arrow: 'bottom-right' },
    add, { ...done, d: "'웹 앱으로 열기'는 켜 둔 채로요.\n" + done.d }];
  return [{ t: '화면 아래 공유 버튼을 눌러요', d: '네모에 화살표(□↑) 모양이에요.', arrow: 'bottom' }, add, done];
};

/* v1.9.74 써 보고 나서 받기 — 대표님 "그래 1번 업뎃하자" (12-01 실측: 폰 브라우저 첫 방문 66명 중 설치 관문 통과 13명)
   · 처음 들어오면 관문 없이 바로 '처음 시작'(내 아이 1마리 등록)부터. 앱 받기는 첫 기록이 생긴 뒤에 권합니다
   · 인스타·카톡 안이면 첫 방문 때 바깥 브라우저로 내보내는 건 그대로 (안드로이드·카톡만, 자동)
   · 아이폰·앱 안 브라우저는 사파리/홈 화면 앱의 저장 칸이 달라 기록이 그대로 안 넘어갑니다
     → 로그인 안 했으면 '먼저 로그인하고 받기'를 같이 띄웁니다 (안드로이드 크롬은 설치하면 기록이 그대로)
   · '나중에 할게요' → 오늘은 안 뜸(cg_gate_later). 다음 날 다시 한 번
   · 숫자: onb_gate(봤음) · onb_gateget(앱 받기 누름) · onb_gatelater(나중에) */
const gateHasReal = () => {
  try { const real = JSON.parse(localStorage.getItem('cg_individuals') || '[]'); return Array.isArray(real) && real.length > 0; } catch (e) { return false; }
};
const gateCount = () => { try { const r = JSON.parse(localStorage.getItem('cg_individuals') || '[]'); return Array.isArray(r) ? r.length : 0; } catch (e) { return 0; } };
const gateOnbNow = () => { try { return /^\d+$/.test(localStorage.getItem('cg_onb') || ''); } catch (e) { return false; } };
const gateToday = () => { try { const d = new Date(); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); } catch (e) { return ''; } };
const gateLaterToday = () => { try { return localStorage.getItem('cg_gate_later') === gateToday() || !!sessionStorage.getItem('cg_gate_off'); } catch (e) { return false; } };
const gateNeedsLogin = (os) => { try { return (os === 'ios' || !!INAPP) && !(SYNC && SYNC.loggedIn()); } catch (e) { return os === 'ios' || !!INAPP; } };

function InstallGate() {
  const os = TRACK.device();
  const [hide, setHide] = useState(gateLaterToday);
  const [phase, setPhase] = useState('main');   // main | login | guide | installing | done
  const [copied, setCopied] = useState(false);
  const [form, setForm] = useState({ email: '', password: '' });
  const [mode, setMode] = useState('signup');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [shown, setShown] = useState(false);
  const [, bump] = useState(0);
  const ready = gateHasReal() && !gateOnbNow() && !(DEMO && DEMO.on && DEMO.on());
  useEffect(() => {
    if (!gateHasReal() && !TRACK.standalone() && os !== 'pc') autoOutside();   // v1.9.70 인스타·카톡 첫 방문은 바로 바깥 브라우저로
    const f = () => bump(v => v + 1);
    const ok = () => setPhase('done');
    window.addEventListener('cg-install', f);
    window.addEventListener('appinstalled', ok);
    window.addEventListener('cg-onb', f);
    return () => { window.removeEventListener('cg-install', f); window.removeEventListener('appinstalled', ok); window.removeEventListener('cg-onb', f); };
  }, []);
  // 첫 기록이 막 생긴 참이면 축하 화면을 잠깐 보고 나서 (1.2초 뒤)
  useEffect(() => {
    if (!ready || shown) return;
    const t = setTimeout(() => { setShown(true); try { TRACK.step('onb_gate'); } catch (e) {} }, 1200);
    return () => clearTimeout(t);
  }, [ready, shown]);
  if (hide || !ready || !shown || TRACK.standalone() || os === 'pc') return null;
  const needLogin = gateNeedsLogin(os);
  const later = () => {
    try { localStorage.setItem('cg_gate_later', gateToday()); sessionStorage.setItem('cg_gate_off', '1'); } catch (e) {}
    try { TRACK.step('onb_gatelater'); } catch (e) {}
    setHide(true);
  };
  const doAuth = async () => {
    const email = form.email.trim();
    if (!email) return setNote('⚠️ 이메일을 넣어주세요');
    if (!form.password) return setNote('⚠️ 비밀번호를 넣어주세요');
    if (mode === 'signup' && form.password.length < 6) return setNote('⚠️ 비밀번호는 6자 이상이어야 해요');
    setBusy(true); setNote('');
    try {
      if (mode === 'signup') {
        const r = await SYNC.signUp(email, form.password);
        if (!r.signedIn) { setNote('📧 인증 메일을 보냈어요. 메일의 링크를 누른 뒤 다시 열어 로그인하면 돼요.'); setBusy(false); return; }
        try { TRACK.step('signup'); } catch (e) {}
      } else {
        await SYNC.signIn(email, form.password);
      }
      try { await SYNC.firstSync(); } catch (e) {}
      setForm({ email: '', password: '' });
      setPhase('main');
    } catch (e) { setNote('⚠️ ' + ((e && e.message) || '실패')); }
    setBusy(false);
  };
  const url = location.origin + location.pathname;
  const copy = () => { try { navigator.clipboard.writeText(url).then(() => setCopied(true), () => {}); } catch (e) {} };
  const browser = os === 'ios' ? '사파리' : '크롬';
  const get = () => {
    try { TRACK.step('onb_gateget'); } catch (e) {}
    if (needLogin && !SYNC.loggedIn()) { setPhase('login'); return; }
    if (INAPP) { openOutside(); return; }
    const ev = window.CG_INSTALL_EVT;
    if (os === 'android' && ev) {
      try {
        ev.prompt();
        ev.userChoice.then((c) => { window.CG_INSTALL_EVT = null; setPhase(c && c.outcome === 'accepted' ? 'installing' : 'main'); }, () => {});
      } catch (e) { setPhase('guide'); }
      return;
    }
    setPhase('guide');
  };
  const steps = os === 'ios' ? IOS_STEPS() : [
    { t: "오른쪽 위 ⋮ 를 눌러요", d: "삼성 인터넷이면 아래 ≡ 를 눌러요.", arrow: 'top-right' },
    { t: "'앱 설치' 또는 '홈 화면에 추가'", d: "둘 중 보이는 걸 누르면 돼요.", mock: '앱 설치', ic: '⊕' },
    { t: "'설치'를 누르면 끝!", d: "앱 목록·홈 화면에 생긴 브리딩비서로 열어 주세요.", mock: '설치', ic: '✓' },
  ];
  const logo = <img src="./assets/brand/gecko-transparent.webp" alt="" width="64" height="64" />;
  return (
    <div className="gate" data-testid="install-gate" data-phase={phase}>
      {phase === 'login' ? (
        <div className="gate-card guide" data-testid="gate-login">
          {logo}
          <b className="gate-t">{mode === 'signup' ? '기록을 앱으로 옮기려면' : '로그인'}</b>
          <p className="gate-sub sm">{os === 'ios' ? <>아이폰은 사파리와 홈 화면 앱의<br />저장 칸이 따로라서, </> : <>{INAPP} 안의 기록은 크롬으로<br />그대로 안 넘어가서, </>}
            이메일로 가입해 두면<br /><b>앱에서도 지금 기록이 그대로</b> 보여요.</p>
          <input className="input" type="email" autoComplete="username" placeholder="이메일" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} data-testid="gate-email" />
          <input className="input" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} placeholder={mode === 'signup' ? '비밀번호 (6자 이상)' : '비밀번호'}
            value={form.password} onChange={e => setForm({ ...form, password: e.target.value })} data-testid="gate-pw" />
          {note && <div className="pn-note">{note}</div>}
          <button className="gate-big" disabled={busy} onClick={doAuth} data-testid="gate-auth">{busy ? '진행 중…' : mode === 'signup' ? '가입하고 앱 받기' : '로그인하고 앱 받기'}</button>
          <button className="gate-link" onClick={() => { setMode(mode === 'signup' ? 'signin' : 'signup'); setNote(''); }}>{mode === 'signup' ? '이미 계정이 있어요 · 로그인' : '← 처음이에요 · 가입하기'}</button>
          <div className="gate-row"><button className="ghost" onClick={() => setPhase('main')}>← 처음으로</button></div>
        </div>
      ) : phase === 'guide' ? (
        <>
          {/* v1.9.70 단계를 한 화면에 다 — [다음]을 누르며 넘기지 않아도 보면서 바로 따라 하게 */}
          {steps[0].arrow && <div className={'gate-arrow ' + steps[0].arrow} aria-hidden="true">{steps[0].arrow.indexOf('top') === 0 ? '▲' : '▼'}</div>}
          <div className="gate-card guide" data-testid="gate-guide">
            {logo}
            <b className="gate-t">{os === 'ios' ? '홈 화면에 추가하면 앱이 돼요' : '이렇게 설치해요'}</b>
            <ol className="gate-list">
              {steps.map((x, i) => (
                <li key={i}><span className="gate-n">{i + 1}</span><div><b>{x.t}</b><small>{x.d}</small>
                  {x.mock && <div className="gate-mock"><span>{x.mock}</span><i>{x.ic}</i></div>}</div></li>
              ))}
            </ol>
            <div className="gate-row"><button className="ghost" onClick={() => setPhase('main')} data-testid="gate-again">← 처음으로</button></div>
            <button className="gate-web" onClick={later} data-testid="gate-web">나중에 할게요</button>
          </div>
        </>
      ) : (
        <div className="gate-card">
          <img src="./assets/brand/gecko-transparent.webp" alt="크한이" width="170" height="170" className="gate-mascot" />
          <div className="gate-brand">{gateCount() <= 2 ? '첫 기록 완료! 🎉' : '기록이 쌓이고 있어요 📒'}</div>
          <p className="gate-sub">이제 앱으로 받아 두면<br />홈 화면에서 바로 열려요</p>
          {phase === 'installing' || phase === 'done' ? (
            <div className="gate-okmsg" data-testid="gate-installed">설치됐어요! 🎉<br />홈 화면(앱 목록)의 <b>브리딩비서</b> 아이콘으로 열어 주세요.{os === 'android' && !INAPP ? <><br />지금까지 적은 기록도 그대로 있어요.</> : null}</div>
          ) : (
            <>
              <button className="gate-big" onClick={get} data-testid="gate-get">📲 브리딩비서 앱 받기</button>
              {needLogin ? (
                <p className="gate-note">{os === 'ios' ? '아이폰은 사파리 기록이 앱으로 바로 안 넘어가요.' : INAPP + ' 안 기록은 크롬으로 바로 안 넘어가요.'}<br /><b>가입(무료)하고 받으면 기록이 그대로</b> 옮겨져요</p>
              ) : INAPP ? (
                <p className="gate-note">{INAPP} 안에서는 설치가 안 돼요.<br />{browser}에서 열리면 바로 받을 수 있어요.<br />
                  <button className="gate-link" onClick={copy}>{copied ? '주소 복사됐어요 ✓' : '주소 복사하기'}</button></p>
              ) : (
                <p className="gate-note">{CAME_OUT ? <><b>{os === 'ios' ? '사파리로' : '크롬으로'} 넘어왔어요!</b><br /></> : null}지금까지 적은 기록은 그대로예요<br />{os === 'ios' ? '아이폰은 3단계로 홈 화면에 추가해요' : '버튼 한 번이면 설치돼요'}</p>
              )}
            </>
          )}
          <button className="gate-web" onClick={later} data-testid="gate-web">나중에 할게요</button>
        </div>
      )}
    </div>
  );
}

window.CREG_WELCOME = { demoData, OpenHint, DemoGuide, Tutorial, InstallGate, Onboard };
})();
