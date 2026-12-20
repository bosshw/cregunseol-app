// ★ 이 번호는 화면 버전과 따로 갑니다. 화면 버전은 1.7 → 1.0 으로 되돌렸지만
//    캐시 이름은 올라가기만 합니다(v17 → v18). 옛 이름을 다시 쓰면 폰에 남아 있던
//    헌 파일 묶음을 새것으로 착각해서 화면이 안 바뀝니다.
const CACHE = 'creg-v114';

// 화면을 그리는 데 꼭 필요한 파일 — 이것도 폰에 저장해둬야 인터넷 없이 열립니다
const ASSETS = [
  './index.html',
  './brand-art.js',
  './brand-art.css',
  './assets/brand/applause.svg',
  './assets/brand/archive.svg',
  './assets/brand/back.svg',
  './assets/brand/backup.svg',
  './assets/brand/bell.svg',
  './assets/brand/birthday.svg',
  './assets/brand/blocked.svg',
  './assets/brand/book.svg',
  './assets/brand/bowl.svg',
  './assets/brand/briefing.svg',
  './assets/brand/calendar.svg',
  './assets/brand/chart.svg',
  './assets/brand/chat.svg',
  './assets/brand/clean.svg',
  './assets/brand/close.svg',
  './assets/brand/cloud.svg',
  './assets/brand/condition.svg',
  './assets/brand/delete.svg',
  './assets/brand/distribution.svg',
  './assets/brand/dna.svg',
  './assets/brand/done.svg',
  './assets/brand/down.webp',
  './assets/brand/download.svg',
  './assets/brand/edit.svg',
  './assets/brand/egg.svg',
  './assets/brand/email.svg',
  './assets/brand/environment.svg',
  './assets/brand/expense.svg',
  './assets/brand/fasting.svg',
  './assets/brand/favorite.svg',
  './assets/brand/feeding.svg',
  './assets/brand/feedingPlan.svg',
  './assets/brand/female.svg',
  './assets/brand/gecko-transparent.webp',
  './assets/brand/khan-full.webp',
  './assets/brand/click-pixel.png',
  './assets/brand/gift.svg',
  './assets/brand/good.webp',
  './assets/brand/growth.svg',
  './assets/brand/hatch.webp',
  './assets/brand/home.svg',
  './assets/brand/import.svg',
  './assets/brand/income.svg',
  './assets/brand/insect.svg',
  './assets/brand/ledger.svg',
  './assets/brand/lineage.svg',
  './assets/brand/link.svg',
  './assets/brand/lock.svg',
  './assets/brand/male.svg',
  './assets/brand/mating.svg',
  './assets/brand/memo.svg',
  './assets/brand/memorial.svg',
  './assets/brand/merge.svg',
  './assets/brand/mobile.svg',
  './assets/brand/next.svg',
  './assets/brand/normal.webp',
  './assets/brand/photo.svg',
  './assets/brand/pin.svg',
  './assets/brand/plus.svg',
  './assets/brand/price.svg',
  './assets/brand/sad.webp',
  './assets/brand/save.svg',
  './assets/brand/search.svg',
  './assets/brand/season.svg',
  './assets/brand/settings.svg',
  './assets/brand/shed.svg',
  './assets/brand/skip.svg',
  './assets/brand/sort.svg',
  './assets/brand/sparkle.svg',
  './assets/brand/starOutline.svg',
  './assets/brand/sun.svg',
  './assets/brand/sync.svg',
  './assets/brand/target.svg',
  './assets/brand/thanks.svg',
  './assets/brand/theme.svg',
  './assets/brand/trend.svg',
  './assets/brand/unknown.svg',
  './assets/brand/urgent.svg',
  './assets/brand/voice.svg',
  './assets/brand/warning.svg',
  './app.min.js',
  './importer.min.js',
  './welcome.min.js',
  './card.min.js',
  './extras.min.js',
  './crevalue.min.js',
  './vendor/preact-shim.min.js',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-180.png',
];

self.addEventListener('install', e => {
  // 하나가 실패해도 나머지는 저장되도록 한 개씩 담습니다 (addAll은 전부 아니면 전무)
  e.waitUntil(caches.open(CACHE).then(c =>
    // Revalidate the HTTP cache too, so a fresh worker never installs old artwork.
    Promise.all(ASSETS.map(a => c.add(new Request(a, { cache: 'reload' })).catch(() => {})))
  ));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))
  ));
  self.clients.claim();
});

self.addEventListener('fetch', e => {
  // 서버 동기화(Supabase) 요청과 GET 이외 요청은 캐시를 건너뜁니다
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  // 새 버전 확인 파일은 절대 캐시하지 않습니다 (캐시되면 새 버전을 영영 못 봅니다)
  if (u.pathname.endsWith('/version.json')) return;
  const mine = u.origin === self.location.origin;
  if (!mine) return;
  // CREVALUE owner tools update independently; preserve all other offline assets.
  if (u.pathname.endsWith('/crevalue.min.js')) {
    e.respondWith(fetch(new Request(e.request, { cache: 'no-cache' })).then(res => {
      if (!res.ok) throw new Error('CREVALUE unavailable');
      const copy = res.clone();
      e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}));
      return res;
    }).catch(() => caches.match(e.request)));
    return;
  }
  // 저장해둔 게 있으면 그것부터, 없으면 받아오고 다음을 위해 저장합니다
  e.respondWith(
    caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      if (res && res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
      }
      return res;
    }))
  );
});

/* ══════════════════════════════════════════
   폰 밖으로 나가는 알림 (웹 푸시)

   앱이 꺼져 있어도 이 서비스워커는 깨어나 알림을 띄웁니다.
   보낼 내용은 서버가 정해서 실어 보냅니다 — 여기서는 받아서 보여주기만 합니다.
     t = 제목 / b = 내용 / u = 누르면 갈 화면 / g = 묶음 이름(같으면 덮어씁니다)
   ══════════════════════════════════════════ */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) {
    try { d = { t: e.data.text() }; } catch (_e) { d = {}; }
  }
  const title = d.t || '브리딩비서';
  e.waitUntil(self.registration.showNotification(title, {
    body: d.b || '',
    icon: './icon-192.png',
    badge: './icon-192.png',
    tag: d.g || 'creg',
    renotify: true,
    data: { url: d.u || 'reminders' },
  }));
});

// 알림을 누르면 이미 열린 앱으로 가고, 없으면 새로 엽니다
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const go = (e.notification.data && e.notification.data.url) || 'reminders';
  const target = new URL('./?go=' + encodeURIComponent(go), self.location.href).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) {
      if (c.url.startsWith(self.location.origin) && 'focus' in c) {
        c.postMessage({ type: 'go', screen: go });
        return c.focus();
      }
    }
    return self.clients.openWindow(target);
  }));
});
// v1.5 deploy 2026-09-13 (웹 푸시 — 부화 예정 · 밥 주는 날)
// v1.6 deploy 2026-09-23 (한 클러치에서 알이 며칠 걸쳐 나올 때 연계)
// v1.8 deploy 2026-09-24 (쓰던 엑셀·메모 가져오기 — importer.min.js 는 누를 때만 불러옴)
// v1.9 deploy 2026-09-25 (부화 예정일을 우리 집 실제 부화 기록으로 학습)
// v1.9.1 deploy 2026-09-25 (대표님 계정 ID 오타 수정 · 새 버전 안내 한 줄로)
// v1.9.2 deploy 2026-09-25 (이름 브리딩비서 · 처음 온 사람 예시 구경 · 인스타 안이면 밖으로 열기 안내 — welcome.min.js 는 필요할 때만)
// v1.9.3 deploy 2026-09-25 (게임식 튜토리얼 — 누를 곳만 밝히고 크한이가 한 단계씩 · 예시 아이 루나로 연습)
// v1.9.4 deploy 2026-09-25 (튜토리얼: 산란보다 아이 등록을 먼저 — 하늘이 등록·성별 고르기)
// v1.9.5 deploy 2026-09-27 (앱 먼저 받기 — 가운데 크한이 + 큰 [앱 받기], 아이폰은 단계별 안내)
// v1.9.6 deploy 2026-09-28 (사용자 제보 — 대화 날짜 연도 인식 · 프로필 연필로 기본 정보 수정 · 알마다 부화 · 두 번 못 알아들으면 직접 고치기)
// v1.9.7 deploy 2026-09-28 (아이폰 튜토리얼 캘린더 단계 멈춤 — 창 밀림 되돌리기 · 탭 단계에 [열기] 버튼)
// v1.9.8 deploy 2026-09-28 (아이폰 엑셀 가져오기 — 파일 종류 제한 풀기 · 위치 안내 · Numbers 안내)
// v1.9.9 deploy 2026-09-28 (대화 성별 알아듣기 — '크범이 암컷' · '암컷으로 바꿔줘' / 프로필 오늘 컨디션 카드 빼기 · 기록 공유하기 버튼)
// v1.9.10 deploy 2026-09-28 (대화로 입양처·입양가·점 적기 — '새벽피딩에서 데려왔어' 먹이 오인 막기)
// v1.9.11 deploy 2026-09-28 (프로필 — 활동 기록·몸무게 그래프를 [기록하기] 위로, 그래프 빈 자리 안내)
// v1.9.12 deploy 2026-09-28 (기록 공유 한 장 — 한눈에 요약·브리딩 이력·자식·미리 보기, 먹이 줄 묶기)
// v1.9.13 deploy 2026-10-01 (가계부 분양완료 카드 — 별·최근·먹이 빼고 분양가·입양자(연락처 가림) 카드 안에, 분양 창에 입양자 이름·연락처)
// v1.9.14 deploy 2026-10-02 (가계부 떠남 칸 → 🌈 무지개다리 — 최근·먹이·별 빼고 떠난 날 표시, 안내 문장 한 번만)
// v1.9.15 deploy 2026-10-03 (산란 탭 직접 입력 — 메이팅·산란 기록/수정, 알 대기↔부화, 따로 등록한 아이 잇기, 해칭 마릿수↔알별 기록 맞춤, 같은 이름 합치기, 대화로도 같은 일)
// v1.9.16 deploy 2026-10-03 (알 부화를 거두면 그때 자동 등록된 아기도 같이 지울지 여쭙기 — 별산1호 제보)
// v1.9.17 deploy 2026-10-03 (대화 ↔ 화면 기능 전수 연동 — 공유·즐겨찾기·KEEP·MY·시즌·삭제/합치기·기록 고치기/지우기·대표사진·알림·설정·엑셀/백업·화면 열기)
// v1.9.18 deploy 2026-10-04 (알 개수 빈칸 — 공유 기록에 '알 0개'로 안 보이게, 오늘의 제안에서 채우기, 남은 알 결과 묻기)
// v1.9.19 deploy 2026-10-04 (대화에서 산란하면 알 몇 개, 부화하면 몇 마리인지 묻기 — 칩 또는 글로 답)
// v1.9.20 deploy 2026-10-04 (동기화 경합 — 올리는 사이 고친 기록이 서버 옛 값으로 덮이던 것 고침)
// v1.9.21 deploy 2026-10-04 (처음 시작=내 아이 1마리 등록·첫 밥 · 시즌 노트 · 분양 카드/입양 보내기(실험, ?labs=1) · 입양 받기 · card.min.js/extras.min.js 는 필요할 때만)
// v1.9.22 deploy 2026-10-05 (축양 화면 검색란 옆 [개체 추가] — 직접 입력 등록)
// v1.9.23 deploy 2026-10-05 ([개체 추가] 버튼 — + 대신 크한이 전신(배경 없음) khan-full.webp)
// v1.9.24 deploy 2026-10-05 (사용법 배우기 — 화면 여는 단계가 멈추지 않게: 열기 버튼은 바로 다음으로, 6초 뒤 [다음], 단계 집계 onb_tutN)
// v1.9.25 deploy 2026-10-05 (사용법 배우기에서 캘린더·브리핑 단계 뺌 — 폴드5 프로필 화면에서 멈추던 것)
// v1.9.26 deploy 2026-10-05 (빈 홈 — '직접 입력해서 추가' 뺌, 첫 등록하기 위에 픽셀 '클릭!' 글씨 click-pixel.png)
// v1.9.27 deploy 2026-10-13 (밥 주기 — 섞어 준 것 체크: 유산균·칼슘·해치랩(암컷만), 대화·기록·공유 한 장에도 표시)
// v1.9.28 deploy 2026-10-14 (아기들 생일 — 생일날 홈 축하 팝업(멘트 8가지·하루 한 번·끄기)·브리핑 맨 위 생일 문구·설정 켜기/끄기 · 중복 정리 카드는 extras 로)
// v1.9.29 deploy 2026-10-14 (생일 팝업 — 등록한 사진이 있으면 그 아이 사진(대표 사진 순서), 여러 마리면 3장까지, 못 불러오면 크한이)
// v1.9.30 deploy 2026-10-15 (산란 화면 알 수 122 — 대화로 적은 알 개수가 글자("2")라 더하면 이어 붙던 것: 숫자로 읽고 숫자로 저장 · '품는 알(확인분)')
// v1.9.31 deploy 2026-10-19 (엑셀 오류 문의 — 못 읽었을 때·읽은 결과가 이상할 때 [💬 엑셀 오류 문의하기]: 오류·파일 정보 복사 + 문의 오픈채팅 열기 · 이름만 xlsx 인 Numbers 파일 알아보기)
// v1.9.32 deploy 2026-10-21 (예정일은 전부 그 아이 기준 — 대화 '다음 산란 언제?'도 그 아이 평균 · 저장 확인 화면 '산란일 +N일' 실제 값 · 인큐 온도를 바꿔도 배운 부화 차이 유지(새 온도 계산 + 우리 집 차이) · 산란 '예정 대비'를 그 아이 예정일과 비교)
// v1.9.33 deploy 2026-10-22 (의견 한 줄 — 앱을 몇 번 열어 본 분께 홈에서 한 번만 · 보내기/안 보낼게요 둘 다 · 두 경우 모두 감사 인사와 설정 오픈채팅 안내 · 대표님 설정에 받은 의견 보기)
// v1.9.34 deploy 2026-10-22 (모프누락명령 — 대화창에 치면 모프가 빈 아이를 한 마리씩 소개(부모·몇 차 해칭·부화일·데려온 날/곳)하고 답한 모프를 그대로 적음 · 모름/넘어가·그만·취소)
// v1.9.35 deploy 2026-10-24 (대화 '○○ 새끼 몇 마리야' — 엄마·아빠 어느 쪽이든 새끼 수를 곁에 있는/분양 간/떠난 아이로 나눠 이름까지 · '애기 몇 마리'가 메모로 담기던 것 고침 · 익명 방문 집계 카드를 extras.min.js 로 옮김(첫 화면 크기 한도))
// v1.9.36 deploy 2026-10-25 (대화 '빛산5호 태어났어' — 처음 보는 ○○N호라도 같은 앞부분 형제가 있으면 새 등록 대신 그 엄마의 해칭 1마리(이름 그대로)로 담음 · '어제 태어났어'를 엄마 생일로 읽던 것 막음 · 띄어 쓴 '빛산 6호'도 형제 띄어쓰기에 맞춤)
// v1.9.37 deploy 2026-10-25 ('크산이 새끼 2마리 나왔어'도 부화로 · 형제 이름 해칭은 엄마·아빠를 둘 다 말하고 아빠도 형제들 아빠로 저장 · 저장 공간 카드를 extras.min.js 로 옮김(첫 화면 크기 한도))
// v1.9.38 deploy 2026-10-28 (캘린더 — 한 클러치에서 날을 달리해 나온 두 번째 부화부터도 '엄마 × 아빠 · N차 부화'로 · 예전엔 첫 부화만 짝 이름)
// v1.9.39 deploy 2026-10-30 (대화 이어 묻기 — 분양 보냈어: 얼마에·누구에게 → 저장 때 분양완료·분양가·입양자·가계부 수입 / 입양했어: 얼마에·어디서 → 프로필 입양처·입양가·가계부 개체 구입(그 달) / 태어났어: 모프 → 아기들 모프 · '크뽀 입양했어' 새 이름도 등록 흐름으로)
// v1.9.40 deploy 2026-10-31 (혈통 말하기 — '얘 아빠가 마인이야'는 방금 그 아이에게, 이름 끝말(이야·예요)을 붙여도 등록된 이름으로 · '마동이들이랑 아빠가 같아'·'엄마도 같아'는 형제들 부모를 그대로 잇기 · 아빠만 같아도 반동배는 교배 불가로 · 폰 알림 카드를 extras.min.js 로 옮김(첫 화면 크기 한도))
// v1.9.41 deploy 2026-10-31 ('아빠마인이'·'엄마는 크동이야'처럼 부모 이름만 말하면 그 부모가 대화 대상이 돼 혈통 조회로 새던 것 → 지금 이야기하던 아이에게 저장)
// v1.9.42 deploy 2026-10-31 (외부 개체 — 혈통에 없는 부모 이름을 말하면 [외부 개체로 등록·연결]/[내 아이로 등록·연결] 버튼 한 번으로 · '○○ 외부 개체야'·'남의 아이야'/'다시 내 아이야' · 프로필 '외부 개체' 배지 · 서버 동기화 카드를 extras.min.js 로 옮김(첫 화면 크기 한도))
// v1.9.43 deploy 2026-11-01 (대화 — '💾 이제 저장할래'를 항상 대화 맨 아래에: 부화 뒤 모프를 이어 묻고 답해도 저장 칩이 위쪽 말풍선에 남지 않음 · 묻는 중엔 숨기고 답·모름 뒤 맨 아래에)
// v1.9.44 deploy 2026-11-03 (산란 체크표 — 예정 3일 전부터 이번 차수만 모아 [낳았어요] 한 번에 산란 기록·예정 대비 며칠 늦었는지 · 산란 예정 폰 알림 3일 전·당일(누르면 체크표) · 색 테마 연하늘·연핑크·핫핑크·화이트)
// v1.9.45 deploy 2026-11-03 (산란 체크표 버튼 '낳았어요' → '산란' · 겨울철(10~4월 예정일)은 예정일 3주 지나서 시즌 확인, 5~9월은 그대로 2주 · 10~4월 예정일은 산란 알림을 3일 뒤에도 한 번 더)
// v1.9.46 deploy 2026-11-03 (해칭 체크표 — 부화 예정 3일 전부터 안 나온 알둥지만 모아 [해칭] 한 번에 알 부화 기록·아기 등록 · 홈 칩 순서 축양·해칭·산란·메이팅 · 해칭 칩에도 체크할 수)
// v1.9.47 deploy 2026-11-03 (대화 부화 — 아기 이름이 그 알둥지 아빠(이름만 적힌 아빠 포함)를 따라 '안울3호' · 저장 화면에 아기마다 모프 칸·대화로 쉼표 답하면 아기별 모프 · 모프 질문에 [모름] 칩 · 이름 맞추기는 먼저 태어난 형제 이름이 기준)
// v1.9.48 deploy 2026-11-03 (체크표의 '이번에 낳은/나온 아이'를 화살표로 접기(처음엔 접힘·펼친 걸 기억) · 같은 알둥지 같은 날 해칭이 두 줄로 나오던 것 한 줄로)
// v1.9.49 deploy 2026-11-03 (점검 — 아빠를 찾는 곳 전부(알둥지·산란 예정·체크표·알 화면 부화·산란 기록)가 이름으로만 적힌 아빠도 등록된 수컷과 이음 · 알 화면 부화도 아기별 모프(쉼표) · 지난 [모름] 칩 막기)
// v1.9.50 deploy 2026-11-04 (대화 명령 — 무게체크명령(한 마리씩·숫자만·줄면 표시·취소) · 기록점검명령(이름만 적힌 아빠·아기 아빠 잇기, 설정 카드) · 분양준비명령(5g·90일 기준, 가계부 분양 카드) · 명령어 목록 · 아이별 산란 리듬(겨울/봄·여름 간격 따로))
// v1.9.51 deploy 2026-11-04 (근친점검명령 — 최근 1년 메이팅 짝·앞으로 피할 짝·한 아이 기준, 부모 모르는 아이는 모른다고 · 월간보고명령 — 메이팅·산란·해칭·분양·돌봄·가장 많이 자란 아이·가계부·다음 달 예정, 지난달 칩)
// v1.9.52 deploy 2026-11-06 (분양 준비 → KEEP 체크 — 키울 아이만 🔒 누르고, KEEP 아닌 아이 중 기준 넘긴 아이를 한 번에 분양가능으로(한 번 더 묻고) · 킵체크명령)
// v1.9.53 deploy 2026-11-07 (KEEP 체크 카드 → 분양 결정 대기함 — 정할 게 있을 때만 분양 화면 위 한 줄, 누르면 그 아이들만 [KEEP]/[분양], 정하면 사라짐 · 나머지 전부 KEEP · 킵체크명령 = 보낼 번호만, 나머지 KEEP)
// v1.9.54 deploy 2026-11-07 (분양 결정 대기함 — 무게 기록이 없는 아이는 나이(90일)만 보고 '무게 없음'으로 표시, 잰 무게가 있으면 나이+무게)
// v1.9.55 deploy 2026-11-07 (데려온 아이는 MY 아님 — "데려왔어"·입양처·입양가를 적으면 adopted, 부모를 알아도 저절로 MY 안 됨 · 예전에 입양처/입양가 적힌 아이도 한 번 정리 · 프로필에서 MY 직접 켠 것은 그대로)
// v1.9.56 deploy 2026-11-07 (MY 판정 같은 종류 점검 — 외부 개체·공유로 받은 아이는 부모를 알아도 MY 아님 · 개체 추가에서 MY 안 켜면 MY 아님 · 처음 보는 이름 + 데려왔어도 데려온 아이 · 공유 기록 '우리 집 출신'·엑셀 해칭기록도 MY 판정과 같게)
// v1.9.57 deploy 2026-11-07 (동기화 칸 단위 합치기 — 두 기기가 같은 아이·설정을 고쳐도 서로의 칸을 덮지 않음(_ft) · 합친 결과 다시 올림 · 입양 메모 정리를 열 때마다·동기화 뒤에도)
// v1.9.58 deploy 2026-11-07 (전체 점검 — 이름 바꾸면 메이팅·산란 기록 속 짝·아빠 이름도 · 합치기 뒤 산란 아빠 연결 유지 · 같은 시각 동시 수정은 못 올린 쪽 우선 · 아빠·엄마인 아이는 분양 대기함 제외 · 최근 업데이트 날짜 · 안 쓰는 코드 정리)
// v1.9.59 deploy 2026-11-07 (메이팅·산란 기록하기 — 수컷 자리엔 수컷만·암컷 자리엔 암컷만·미구분과 떠난 아이 제외 · 프로필/개체 추가 부모 고르기도 같게 · 메이팅 목록은 최근 메이팅 짝이 맨 위 · 짝 이름은 지금 이름으로)
// v1.9.60 deploy 2026-11-09 (해칭 화면 숫자 — '부화 대기·품는 알' 합쳐 '인큐 속 알'(아직 안 나온 알 개수) · '7일 내 부화'도 알 개수로)
// v1.9.61 deploy 2026-11-09 (새 버전 자동 적용 — 켤 때만·홈 화면·파일 안 지우고 새 파일 확인 뒤·같은 버전 한 번만, 아무 말 없이)
// v1.9.62 deploy 2026-11-10 (산란·해칭 체크표 — '다가오는 예정·시즌 쉬는 아이·다가오는 부화' 뒤 몇 마리/묶음 숫자 빼기 · '다음은 누구 날짜'는 그대로)
// v1.9.63 deploy 2026-11-13 (대화로 마릿수 묻기 — '초초 몇 마리야?'·'초초 관련'·'모프별 몇 마리'·'암컷 몇 마리', 이름 없이 물으면 곁에 있는 아이를 모프·성별로 셉니다)
// v1.9.64 deploy 2026-11-13 (반동배 — 아빠나 엄마 한쪽만 같아도 혈통에 '반동배 · 서로 붙이면 안 돼요', 메이팅 기록 화면 ⛔ 경고. 동명이크레 — 부모는 id로만 같다고 보고, 데려온·외부 아이의 부모를 같은 이름에 이을 땐 '같은 아이인지' 먼저 여쭙니다)
// v1.9.65 deploy 2026-11-20 (메이팅은 암컷 쪽에 — 대화에서 수컷 이름을 먼저 말해도 산란 예정이 뜹니다. 이미 수컷 쪽에 저장된 메이팅은 열 때 암컷 쪽으로 옮깁니다)
// v1.9.66 deploy 2026-11-20 (대화 중인 아이에게 '점이많아'·'점이 많아'라고 하면 새 이름 등록을 묻지 않고 '점 많음'으로 적습니다)
// v1.9.67 deploy 2026-11-20 (못 알아듣던 말 정리 — '방금·꼬리·컨디션·습도·헷초초야' 같은 첫 낱말을 새 이름으로 잡지 않음, 물·은신처·약은 먹이 아님, 꼬리가 끊겼어·무게 12·도살점·죽었어·메모해줘·이름 바꿀래, '크온이2'는 새 이름)
// v1.9.68 deploy — 열성 헷 자동 표기
// v1.9.69 deploy — 떠난 형제는 혈통 칩에서 빼기
// v1.9.70 deploy — 인스타·카톡에서 자동으로 크롬 넘기기 · 설치 단계 한 화면
// v1.9.71 deploy — 시험 환경 집계 제외 · 첫 기록 뒤 알림 권유
// v1.9.72 deploy — 성장 기록 카드(2~6장, 스토리·피드) · 공유 링크 사진 성장 순서
// v1.9.73 deploy — 대화로 성장 카드 열기
// v1.9.74 deploy — 써 보고 나서 앱 받기
// v1.9.75 deploy — 밥 주기 카드에 영양제 마지막 날
// v1.9.76 deploy — 뒤에 붙은 헷(초초 100헷·초초(헷)) 읽기, 잘못 붙은 아기 헷 바로잡기
// v1.9.77 deploy — 헷인지 애매한 부모 모프는 붙이지 않고 물어보기
// v1.9.78 deploy — 밥 박자: 일정 아닌 날 밥이면 오늘부터 다시 간격을 딸지 묻기
