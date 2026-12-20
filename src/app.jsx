/* JSX presentation adapter: never touches props.value, placeholders, stored text, or native select options. */
function BrandElement(type, props, ...children) {
 const art = window.CREG_ART;
 if (art && (type === 'option' || type === 'optgroup')) {
   children = art.plain(children);
 } else if (art && ((typeof type === 'string' && !art.skip.has(type)) || type === React.Fragment)) {
   children = art.children(children, React.createElement);
   if(props && Object.prototype.hasOwnProperty.call(props,'children'))props={...props,children:art.children(props.children,React.createElement)};
 }
 return React.createElement(type, props, ...children);
}
function BrandIcon({name,size=22,alt='',style={},...rest}) {
 return React.createElement('img',{src:window.CREG_ART.url(name),alt,width:size,height:size,className:'brand-icon brand-explicit',draggable:false,'data-art':name,style:{width:size,height:size,...style},...rest});
}

const { useState, useEffect, useCallback, useMemo, useRef } = React;

/* ══════════════════════════════════════════
   저장소(STORE) — 브라우저 칸에 글을 적는 유일한 곳
   ──────────────────────────────────────────
   ★ 여기 말고 어디서도 localStorage.setItem 을 부르지 않습니다.
     칸이 꽉 차면 브라우저가 예외를 던지는데, v1.1까지는 그 예외를 아무도 받지 않았습니다.
     그래서 "저장했어요" 소리만 나고 방금 적은 기록이 조용히 사라졌습니다.
     이제는 여기서 받아 대표님께 말씀드립니다.

   칸 크기는 실측값입니다 — 크롬에서 약 517만 글자가 들어가고,
   글자 하나는 한글이든 영문이든 똑같이 한 칸을 씁니다(바이트가 아니라 글자 수).
   여유를 두고 500만으로 잡았습니다.
   ══════════════════════════════════════════ */
const STORE_LIMIT = 5000000;   // 글자
const STORE_WARN  = 0.8;       // 이만큼 차면 미리 알려드립니다
const PHOTO_RE    = /data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g;

const STORE = {
  full: false,
  _tell: null,
  listen(fn) { this._tell = fn; },              // 화면이 한 번 등록해 둡니다
  say(msg) { if (this._tell && msg) { try { this._tell(msg); } catch (e) {} } },
  set(key, val) {
    try { localStorage.setItem(key, val); this.full = false; return true; }
    catch (e) { this.full = true; this.say(STORE_MSG.full()); return false; }
  },
  drop(key) { try { localStorage.removeItem(key); } catch (e) {} },
  /* 지금 얼마나 쓰고 있는지 — 설정 화면 막대가 이 값 하나만 봅니다 */
  usage() {
    let used = 0, photo = 0, shots = 0;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        const v = localStorage.getItem(k) || '';
        used += k.length + v.length;
        const m = v.match(PHOTO_RE);
        if (m) { shots += m.length; photo += m.reduce((a, x) => a + x.length, 0); }
      }
    } catch (e) {}
    return { used, photo, shots, limit: STORE_LIMIT, ratio: used / STORE_LIMIT };
  },
};

/* 사진이 붙어 있는 기록에서 사진만 떼어냅니다 (칸이 없을 때 마지막 수단) */
const withoutPhoto = (ev) =>
  (ev && ev.data && typeof ev.data.photo === 'string' && ev.data.photo.slice(0, 11) === 'data:image/')
    ? { ...ev, data: { ...ev.data, photo: '' } } : ev;

/* ══════════════════════════════════════════
   v1.9.57 칸 단위 동기화 — 대표님 2026-11-07 "동기화 오류 같은 것도 찾아서 고쳐줘"
   예전: 기록 한 줄을 통째로 주고받아서, 폰에서 KEEP 을 누르고 PC 에서 모프를 고치면
         나중에 올린 쪽이 다른 쪽 칸까지 옛 값으로 덮었습니다(설정도 마찬가지 — 테마 vs 분양 기준).
   지금: 고친 칸마다 시각(_ft)을 적어 두고, 서로 다르면 칸마다 더 나중에 고친 쪽을 남깁니다.
   ★ _ft 가 없는 옛 기록은 예전처럼 한 줄 단위(updatedAt)로 판단합니다.
   ══════════════════════════════════════════ */
const FT_SKIP = { updatedAt: 1, _ft: 1, _updatedAt: 1 };
function stampFields(p, r, t) {
  const ft = { ...((p && p._ft) || {}) };
  const keys = new Set([...Object.keys(p || {}), ...Object.keys(r || {})]);
  keys.forEach(k => {
    if (FT_SKIP[k]) return;
    let diff = true;
    try { diff = JSON.stringify(p ? p[k] : undefined) !== JSON.stringify(r ? r[k] : undefined); } catch (e) {}
    if (diff) ft[k] = t;
  });
  return ft;
}
const ftOf = (o, k) => (o && o._ft ? (o._ft[k] || '') : ((o && (o.updatedAt || o._updatedAt)) || ''));
/* 같은 기록의 이 기기 사본(l)과 서버 사본(r)을 칸마다 합칩니다. 시각이 같으면 서버 쪽 —
   단 이 기기에 아직 못 올린 변경이 있으면(mine) 같은 시각에선 이 기기 쪽 (v1.9.58 같은 1/1000초에 고친 경우) */
function mergeFields(l, r, mine) {
  const out = {}, ft = {};
  const keys = new Set([...Object.keys(l || {}), ...Object.keys(r || {})]);
  keys.forEach(k => {
    if (FT_SKIP[k]) return;
    const lt = ftOf(l, k), rt = ftOf(r, k);
    let eq = false;
    try { eq = JSON.stringify(l[k]) === JSON.stringify(r[k]); } catch (e) {}
    const useL = !eq && (lt > rt || (!!mine && lt >= rt && lt !== ''));
    const v = useL ? l[k] : r[k];
    if (v !== undefined) out[k] = v;
    const t = lt > rt ? lt : rt;
    if (t && ((l && l._ft && l._ft[k]) || (r && r._ft && r._ft[k]))) ft[k] = t;
  });
  const ua = (a, b) => (String(a || '') > String(b || '') ? a : b);
  if (l.updatedAt || r.updatedAt) out.updatedAt = ua(l.updatedAt, r.updatedAt);
  if (l._updatedAt || r._updatedAt) out._updatedAt = ua(l._updatedAt, r._updatedAt);
  if ((l && l._ft) || (r && r._ft)) out._ft = ft;
  return out;
}

/* ══════════════════════════════════════════
   데이터 레이어 (localStorage / Supabase 교체 지점)
   ══════════════════════════════════════════ */
const DB = {
  getAll(key) {
    try { return JSON.parse(localStorage.getItem(DEMO.key(key)) || '[]'); } catch { return []; }
  },
  // 저장 시 변경된 레코드에만 updatedAt 을 찍고, 사라진 레코드는 삭제표식(툼스톤)으로 남김
  // → 모든 호출부를 고치지 않고도 서버 동기화에 필요한 정보가 자동으로 쌓임
  save(key, data) {
    const list = Array.isArray(data) ? data : [];
    let prev = [];
    try { prev = this.getAll(key); } catch { prev = []; }
    const prevMap = new Map(prev.map(r => [r && r.id, r]));
    const t = now();
    const changed = [];
    const out = list.map(r => {
      if (!r || !r.id) return r;
      const p = prevMap.get(r.id);
      prevMap.delete(r.id);
      if (!p) { changed.push(r.id); return { ...r, updatedAt: r.updatedAt || t }; }
      let same = false;
      try { same = JSON.stringify({ ...p, updatedAt: 0, _ft: 0 }) === JSON.stringify({ ...r, updatedAt: 0, _ft: 0 }); } catch { same = false; }
      if (same) return { ...r, updatedAt: p.updatedAt || t, ...(p._ft ? { _ft: p._ft } : {}) };
      changed.push(r.id);
      /* v1.9.57 칸마다 고친 시각(_ft) — 두 기기가 같은 아이를 동시에 고쳐도 서로의 칸을 덮지 않게 합니다 */
      return { ...r, updatedAt: t, _ft: stampFields(p, r, t) };
    });
    const gone = [...prevMap.keys()].filter(Boolean);
    /* 칸이 없으면 여기서 false 가 돌아옵니다. 부르는 쪽이 그걸 보고 판단합니다 —
       예전처럼 실패를 못 본 척하면 기록이 조용히 사라집니다. */
    // 예시로 구경하는 중 — 예시 칸에만 쓰고, 서버·사진 쪽은 아무것도 건드리지 않습니다
    if (DEMO.key(key) !== key) return STORE.set(DEMO.key(key), JSON.stringify(out));
    const ok = STORE.set(key, JSON.stringify(out));
    if (!ok) return false;
    /* 사라진 기록에 서버 사진이 붙어 있었으면 서버에서도 지웁니다.
       ★ 실패해도 그냥 넘어갑니다 — 서버에 파일이 남는 건 아깝지만,
         그것 때문에 기록 삭제가 막히면 안 됩니다. */
    if (key === 'cg_events' && gone.length) {
      prevMap.forEach(r => {
        const gp = r && r.data && r.data.photo;
        if (isPhotoUrl(gp)) { try { PHOTO.remove(gp); } catch (e) {} }
      });
    }
    if (typeof SYNC !== 'undefined') {
      if (gone.length) SYNC.addTombstones(key, gone);
      if (changed.length) SYNC.markDirty(key, changed);
      if (gone.length || changed.length) SYNC.touch();
    }
    return true;
  },
  // 서버에서 내려받은 내용을 그대로 반영할 때 사용 (updatedAt 재기록·툼스톤 생성 안 함 → 되돌이 동기화 방지)
  _raw(key, data) {
    return STORE.set(key, JSON.stringify(data));
  },
  getIndividuals() { return this.getAll('cg_individuals'); },
  saveIndividuals(list) { return this.save('cg_individuals', list); },
  getEvents() { return this.getAll('cg_events'); },
  saveEvents(list) { return this.save('cg_events', list); },
  getReminders() { return this.getAll('cg_reminders'); },
  saveReminders(list) { return this.save('cg_reminders', list); },
  addIndividual(ind) {
    const list = this.getIndividuals();
    list.push({ ...ind, id: uuid(), createdAt: now() });
    this.saveIndividuals(list);
    if (!DEMO.on()) { try { TRACK.step('record'); } catch (e) {} pushNudgeArm(); }   // 이 기기에서 처음 뭔가 적은 순간 (예시 구경 중엔 안 셈)
    return list[list.length - 1];
  },
  addEvents(events) {
    const createdAt = now();
    let added = (events || []).map(ev => ({ ...ev, id: uuid(), createdAt }));
    if (!added.length) return [];
    if (!DEMO.on()) { try { TRACK.step('record'); } catch (e) {} pushNudgeArm(); }   // 이 기기에서 처음 뭔가 적은 순간 (예시 구경 중엔 안 셈)
    if (typeof feedRhythmCheck === 'function') feedRhythmCheck(added);   // v1.9.78 일정 아닌 날 밥이면 박자를 물어봅니다
    /* 칸이 꽉 차서 못 적었으면 — 사진만 떼고 한 번 더 넣어 봅니다.
       사진을 잃는 건 아깝지만, 기록까지 통째로 잃는 것보다는 낫습니다. */
    if (!this.saveEvents([...this.getEvents(), ...added])) {
      const slim = added.map(withoutPhoto);
      const lostPhoto = slim.some((e, i) => e !== added[i]);
      if (!lostPhoto) return [];
      if (!this.saveEvents([...this.getEvents(), ...slim])) return [];
      added = slim;
      STORE.say(STORE_MSG.photoDropped());
    }
    /* 첫 사진은 자동으로 얼굴(대표사진)로 잡아 둡니다.
       ★ v1.2부터 사진을 복사하지 않고 "몇 번 기록의 사진"이라고 가리키기만 합니다.
         예전에는 같은 사진이 기록과 프로필에 두 벌 쌓여 칸을 두 배로 먹었습니다.
       이미 얼굴이 있는 아이는 사진을 더 올려도 바뀌지 않습니다 — 바꾸려면 사진을 눌러 지정. */
    added.forEach(ev => {
      if (ev.type !== 'photo' || !ev.data || !ev.data.photo || !ev.individualId) return;
      const me = this.getIndividuals().find(i => i.id === ev.individualId);
      if (me && !me.avatarRef && !me.avatar) this.updateIndividual(ev.individualId, { avatarRef: ev.id });
    });
    /* 폐사·실종을 적으면 목록에서 조용히 빼둡니다 (기록은 지우지 않고 혈통에도 남습니다).
       ★ 버튼으로 적든 대화로 말하든 같은 자리를 지나므로 여기 한 곳에서만 처리합니다. */
    added.forEach(ev => {
      if (ev.type !== 'health' || !ev.individualId || !ev.data) return;
      if (!isGoneIssue(ev.data.issue)) return;
      const me = this.getIndividuals().find(i => i.id === ev.individualId);
      if (!me || statusOf(me) === 'gone') return;
      this.updateIndividual(ev.individualId, {
        status: 'gone', keep: false,
        goneDate: ev.date || todayStr(), goneReason: ev.data.issue,
      });
    });
    return added;
  },
  addEvent(ev) {
    return this.addEvents([ev])[0];
  },
  getEventsFor(individualId) {
    return this.getEvents().filter(e => e.individualId === individualId);
  },
  updateIndividual(id, patch) {
    // 모프를 실제로 적으면 '아직 모르겠어요' 표시는 자동으로 풀립니다 (한 곳에서만 처리)
    const p = { ...patch };
    if (typeof p.morph === 'string' && p.morph.trim() && !('morphUnknown' in p)) p.morphUnknown = false;   // v1.9.68 헷만 붙일 땐 부르는 쪽이 정합니다
    const before = typeof p.name === 'string' ? this.getIndividuals().find(i => i.id === id) : null;
    this.saveIndividuals(this.getIndividuals().map(i => i.id === id ? { ...i, ...p } : i));
    if (before && p.name.trim() && before.name !== p.name) this.relabel(id, p.name);
  },
  /* v1.9.58 이름이 바뀌면 메이팅·산란 기록에 글자로 남은 짝·아빠 이름도 같이 고칩니다
     (예전엔 이름 맞추기·이름 고치기 뒤에도 메이팅 목록·알둥지에 옛 이름이 남았습니다) */
  relabel(id, name) {
    let n = 0;
    const evs = this.getEvents().map(e => {
      const d = e.data;
      if (!d) return e;
      let x = d;
      if (d.partnerId === id && d.partnerName !== name) x = { ...x, partnerName: name };
      if (d.sireId === id && d.sireName !== name) x = { ...x, sireName: name };
      if (x === d) return e;
      n++;
      return { ...e, data: x };
    });
    if (n) this.saveEvents(evs);
    return n;
  },
  /* 예전에 이름이 바뀌어 옛 이름이 남은 기록을 한꺼번에 맞춥니다 (앱 열 때·동기화 뒤 — 다를 때만 저장) */
  relabelAll() {
    const nm = {};
    const inds = this.getIndividuals();
    inds.forEach(i => { if (i && i.id && i.name) nm[i.id] = i.name; });
    let n = 0;
    const evs = this.getEvents().map(e => {
      const d = e.data;
      if (!d) return e;
      if (e.type === 'mating' && d.partnerId) {             // v1.9.65 수컷 쪽에 붙은 메이팅 → 암컷 쪽으로
        const mom = matingMother(e.individualId, d.partnerId, inds);
        if (mom) { n++; return { ...e, individualId: mom.id, data: { ...d, partnerId: e.individualId, partnerName: nm[e.individualId] || d.partnerName } }; }
      }
      let x = d;
      if (d.partnerId && nm[d.partnerId] && d.partnerName && d.partnerName !== nm[d.partnerId]) x = { ...x, partnerName: nm[d.partnerId] };
      if (d.sireId && nm[d.sireId] && d.sireName && d.sireName !== nm[d.sireId]) x = { ...x, sireName: nm[d.sireId] };
      if (x === d) return e;
      n++;
      return { ...e, data: x };
    });
    if (n) this.saveEvents(evs);
    return n;
  },
  /* v1.9.15 — 부화 기록의 마릿수·날짜를 고치면 알별 기록도 같이 맞춥니다(EGG 한 곳에서).
     어디서 고치든(프로필 연필·캘린더·대화) 이 자리를 지나므로 여기서 한 번만 합니다.
     EGG 가 스스로 부화 기록을 고칠 때는 { eggSync: false } 로 두 번 맞추지 않게 합니다. */
  updateEvent(id, patch, opt) {
    const before = this.getEvents().find(e => e.id === id);
    const ok = this.saveEvents(this.getEvents().map(e => e.id === id ? { ...e, ...patch } : e));
    if (before && before.type === 'hatching' && !(opt && opt.eggSync === false)) {
      try { EGG.afterHatchEdit(before, { ...before, ...patch }); } catch (e) {}
    }
    return ok;
  },

  /* ── 분양 확정 — 상태·분양가·분양 기록을 한 번에 맞춥니다 ──
     엑셀 분양리스트가 읽는 형식(분양처: OOO)에 맞춰 적습니다. */
  recordSale(id, opt) {
    const o = opt || {};
    const d = o.date || todayStr();
    const won = Number(o.won || 0);
    const free = !won && !!o.free;                 // 무료 분양 — '아직 안 적음'과 구분합니다
    /* v1.9.13 — 입양자 이름·연락처를 개체에 따로 둡니다(adopterName·adopterPhone).
       분양 창은 두 값을 늘 넘기고(빈 값 = 지움), 대화처럼 buyer 만 넘기는 길은 이름만 채우고 연락처는 그대로 둡니다. */
    const hasAdopter = o.adopterName !== undefined || o.adopterPhone !== undefined;
    const buyer = String((hasAdopter ? o.adopterName : o.buyer) || '').trim();
    const patch = { status: 'sold', keep: false, salePrice: won ? String(won) : '', saleFree: free };
    if (hasAdopter) { patch.adopterName = buyer; patch.adopterPhone = formatPhone(o.adopterPhone || ''); }
    else if (buyer) patch.adopterName = buyer;
    this.updateIndividual(id, patch);
    const evs = this.getEvents();
    const idx = evs.findIndex(e => e.individualId === id && e.type === 'distribution');
    if (idx >= 0) {
      const cur = evs[idx];
      const prevNotes = (cur.data && cur.data.notes) || '';
      const rest = prevNotes.split('·').map(s => s.trim()).filter(s => s && !/^분양처\s*:/.test(s));
      const notes = [buyer ? '분양처: ' + buyer : '', ...rest].filter(Boolean).join(' · ');
      evs[idx] = { ...cur, date: d, data: { ...(cur.data || {}), price: won ? String(won) : '', free, notes } };
      this.saveEvents(evs);
    } else {
      this.addEvent({ individualId: id, type: 'distribution', date: d,
        data: { price: won ? String(won) : '', free, notes: buyer ? '분양처: ' + buyer : '' } });
    }
    return { won, free, buyer, date: d };
  },

  /* ── 알 하나하나의 기록 ──
     산란 한 건 안에 알이 여러 개일 때, 알마다 겉보기 상태와 결과를 따로 남깁니다. */
  setEggUnits(layingId, units) {
    const ev = this.getEvents().find(e => e.id === layingId);
    if (!ev) return null;
    const clean = (units || []).map(u => ({
      look: u.look || '', status: u.status || 'pending',
      reason: u.reason || '', note: u.note || '', date: u.date || '',
    }));
    const data = { ...(ev.data || {}), eggUnits: clean };
    // 알이 전부 무정란이면 예전 방식(메모의 '무정')과도 맞춰 둡니다 — 옛 화면에서도 같게 보이도록
    const allInf = clean.length > 0 && clean.every(u => u.status === 'infertile');
    const notes = String(data.notes || '');
    if (allInf && !/무정/.test(notes)) data.notes = (notes ? notes + ' · ' : '') + '무정';
    if (!allInf && /무정/.test(notes)) {
      data.notes = notes.split('·').map(x => x.trim()).filter(x => x && !/^무정/.test(x)).join(' · ');
    }
    this.updateEvent(layingId, { data });
    return clean;
  },

  /* ── KEEP 표시 ──
     켜면 내놓은 상태(분양가능·예약중)는 보유중으로 되돌립니다.
     이미 분양완료로 나간 아이는 건드리지 않습니다. */
  setKeep(id, on) {
    const cur = this.getIndividuals().find(x => x.id === id);
    const patch = { keep: !!on };
    if (on && cur && (cur.status === 'available' || cur.status === 'reserved')) patch.status = 'own';
    this.updateIndividual(id, patch);
    return patch;
  },
  /* ── 동배(같은 클러치) 묶기 ──
     앱에서 태어난 아이는 부모 기록(sireId·damId)으로 형제를 저절로 압니다.
     하지만 데려온 아이는 부모를 모르니 "크영이랑 크공이는 동배야" 한마디로 같은 표를 붙여둡니다.
     한쪽에 이미 표가 있으면 그 표를 단 아이들까지 한 무리로 합칩니다. */
  linkClutch(ids) {
    const list = this.getIndividuals();
    const want = list.filter(i => ids.indexOf(i.id) >= 0);
    if (want.length < 2) return { linked: 0, group: '' };
    const olds = [...new Set(want.map(i => i.clutchGroup).filter(Boolean))];
    const group = olds[0] || ('cl' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
    const target = new Set(ids);
    list.forEach(i => { if (i.clutchGroup && olds.indexOf(i.clutchGroup) >= 0) target.add(i.id); });
    this.saveIndividuals(list.map(i => target.has(i.id) ? { ...i, clutchGroup: group } : i));
    return { linked: target.size, group };
  },
  unlinkClutch(id) { this.updateIndividual(id, { clutchGroup: '' }); },

  /* 부화일 옮기기 — 부화 기록과 그날 태어난 베이비들의 생일을 한 번에 맞춥니다.
     (같은 알에서 나온 형제는 같은 날이 맞으므로 통째로 움직입니다) */
  moveHatchDate(damId, oldDate, newDate) {
    if (!oldDate || !newDate || oldDate === newDate) return { events: 0, babies: 0 };
    let events = 0, babies = 0;
    this.saveEvents(this.getEvents().map(e => {
      if (e.type === 'hatching' && e.individualId === damId && e.date === oldDate) { events++; return { ...e, date: newDate }; }
      return e;
    }));
    this.saveIndividuals(this.getIndividuals().map(i => {
      if (i.damId === damId && i.hatchDate === oldDate) { babies++; return { ...i, hatchDate: newDate }; }
      return i;
    }));
    return { events, babies };
  },
  deleteEvent(id, opt) {
    const before = this.getEvents().find(e => e.id === id);
    /* v1.9.15 — 부화 기록을 지우면 그만큼 '부화'였던 알을 대기로 돌립니다 */
    if (before && before.type === 'hatching' && !(opt && opt.eggSync === false)) {
      try { EGG.beforeHatchGone(before); } catch (e) {}
    }
    let list = this.getEvents().filter(e => e.id !== id);
    /* 산란 기록을 지우면 거기 묶여 있던 부화 기록의 연결만 풉니다(부화 기록은 남고, 다른 알둥지에 다시 붙을 수 있게) */
    if (before && before.type === 'laying' && list.some(e => e.type === 'hatching' && e.data && e.data.layingId === id)) {
      list = list.map(e => (e.type === 'hatching' && e.data && e.data.layingId === id)
        ? { ...e, data: { ...e.data, layingId: undefined } } : e);
    }
    this.saveEvents(list);
  },
  getSettings() {
    try { return JSON.parse(localStorage.getItem('cg_settings') || '{}'); } catch { return {}; }
  },
  getReadReminderIds() {
    try { return JSON.parse(localStorage.getItem(DEMO.key('cg_read_reminders')) || '[]'); } catch { return []; }
  },
  markRemindersRead(ids) {
    const merged = [...new Set([...this.getReadReminderIds(), ...ids])];
    // 부화 예정은 저장하지 않고 계산해서 만들므로(id가 'H:'로 시작) 그것도 읽음 목록에 남깁니다
    const valid = new Set(allAlerts().map(r => r.id));
    STORE.set(DEMO.key('cg_read_reminders'), JSON.stringify(merged.filter(id => valid.has(id))));
  },
  saveSettings(s) {
    let prev = {};
    try { prev = this.getSettings(); } catch { prev = {}; }
    let same = false;
    try { same = JSON.stringify({ ...prev, _updatedAt: 0, _ft: 0 }) === JSON.stringify({ ...s, _updatedAt: 0, _ft: 0 }); } catch { same = false; }
    const t = now();
    const next = same ? { ...s, _updatedAt: prev._updatedAt || t, ...(prev._ft ? { _ft: prev._ft } : {}) } : { ...s, _updatedAt: t, _ft: stampFields(prev, s, t) };   // v1.9.57 칸마다 시각
    STORE.set('cg_settings', JSON.stringify(next));
    if (typeof SYNC !== 'undefined' && !same) { SYNC.markDirty('cg_settings', ['main']); SYNC.touch(); }
  },
  _rawSettings(s) { STORE.set('cg_settings', JSON.stringify(s)); },
  deleteIndividual(id) {
    this.saveIndividuals(this.getIndividuals().filter(i => i.id !== id));
    this.saveEvents(this.getEvents().filter(e => e.individualId !== id));
  },

  /* ── 같은 이름 개체 찾기 (기기별로 따로 만들어진 같은 아이) ── */
  findDuplicateNames() {
    const map = new Map();
    this.getIndividuals().forEach(i => {
      const k = (i.name || '').trim();
      if (!k) return;
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(i);
    });
    return [...map.entries()]
      .filter(([, v]) => v.length > 1)
      .map(([name, items]) => ({ name, items }));
  },

  /* ── 개체 병합 ──
     keepId 로 dropId 를 흡수합니다. 기록·사진·알림은 하나도 버리지 않고 전부 옮깁니다.
     profileFrom 으로 성별·모프·출생일 같은 "프로필"을 어느 쪽 것으로 할지만 고릅니다.
     빈 값이면 반대쪽 값으로 채웁니다(고른 쪽이 비었다고 정보가 사라지지 않게). */
  mergeIndividuals(keepId, dropId, profileFrom = 'keep') {
    if (!keepId || !dropId || keepId === dropId) return null;
    const list = this.getIndividuals();
    const keep = list.find(i => i.id === keepId);
    const drop = list.find(i => i.id === dropId);
    if (!keep || !drop) return null;

    const PROFILE = ['gender', 'morph', 'spots', 'hatchDate', 'status', 'salePrice',
                     'avatar', 'avatarRef', 'isExternal', 'isFromCreGunseol', 'adopted', 'favorite', 'keep', 'babyNotes', 'shareCode',
                     'adopterName', 'adopterPhone'];
    const src = profileFrom === 'drop' ? drop : keep;
    const alt = profileFrom === 'drop' ? keep : drop;
    const blank = v => v === undefined || v === null || v === '' || v === 'unknown' || v === false;
    const merged = { ...keep };
    PROFILE.forEach(k => { merged[k] = blank(src[k]) ? (blank(alt[k]) ? src[k] : alt[k]) : src[k]; });
    merged.sireId = keep.sireId || drop.sireId || null;
    merged.damId  = keep.damId  || drop.damId  || null;

    // 기록 이동 + 메이팅 파트너 참조 정정
    const events = this.getEvents().map(e => {
      let x = e;
      if (x.individualId === dropId) x = { ...x, individualId: keepId };
      if (x.data && x.data.partnerId === dropId) x = { ...x, data: { ...x.data, partnerId: keepId, ...(x.data.partnerName ? { partnerName: merged.name } : {}) } };
      // v1.9.58 산란 기록의 아빠 연결도 옮깁니다 (예전엔 합친 뒤 알둥지 아빠가 끊겼습니다)
      if (x.data && x.data.sireId === dropId) x = { ...x, data: { ...x.data, sireId: keepId, ...(x.data.sireName ? { sireName: merged.name } : {}) } };
      return x;
    });
    // 개체 교체 + 자식들의 부모 참조 정정
    const inds = list.filter(i => i.id !== dropId).map(i => {
      let x = i.id === keepId ? merged : i;
      if (x.sireId === dropId) x = { ...x, sireId: keepId };
      if (x.damId === dropId) x = { ...x, damId: keepId };
      return x;
    });
    const rems = this.getReminders().map(r =>
      r.individualId === dropId ? { ...r, individualId: keepId, geckoName: merged.name } : r);

    this.saveIndividuals(inds);
    this.saveEvents(events);
    this.saveReminders(rems);
    return merged;
  }
};

const uuid = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
const now = () => new Date().toISOString();

/* ══════════════════════════════════════════
   색상 테마 — 설정에서 고르면 CSS 변수만 갈아끼웁니다.
   화면 코드는 전부 var(--accent) 같은 변수만 쓰기 때문에 앱 전체 색이 한 번에 바뀝니다.
   고른 값은 cg_settings.theme 에 저장돼 서버 동기화로 다른 기기에도 따라갑니다.
   ══════════════════════════════════════════ */
/* v1.9.44 연하늘·연핑크·핫핑크·화이트 (대표님 2026-11-03) — 칸 이름이 같아 짧게 적습니다.
   c = [bg, bg2, bg3, card, border, accent, accent2, accent-soft, accent-dim, accent-edge, text, text2, text3] · sh = 그림자 색(rgb) */
const tv = (c, sh) => ({
  '--bg':c[0], '--bg2':c[1], '--bg3':c[2], '--card':c[3], '--border':c[4],
  '--accent':c[5], '--accent2':c[6], '--accent-soft':c[7], '--accent-dim':c[8],
  '--accent-edge':c[9], '--accent-shadow':`rgba(${sh},.25)`, '--on-accent':'#FFFFFF',
  '--text':c[10], '--text2':c[11], '--text3':c[12],
  '--danger':'#B3362B', '--warning':'#C87F2F', '--gold':'#A9812E', '--gold-soft':'#F5EBD6', '--gold-edge':'#E2D2AC',
  '--shadow':'0 2px 10px rgba(40,30,35,.07)',
});
const THEMES = [
  {
    key: 'burgundy', label: '버건디', hint: '크레건설 기본',
    vars: {
      '--bg':'#FAF6EF', '--bg2':'#F3EDE2', '--bg3':'#F0E9DC', '--card':'#FFFDF8', '--border':'#E4DACA',
      '--accent':'#8E3B45', '--accent2':'#7C2D3A', '--accent-soft':'#F4E3E1', '--accent-dim':'#A85560',
      '--accent-edge':'#E5C6C4', '--accent-shadow':'rgba(142,59,69,.25)', '--on-accent':'#FFF6EE',
      '--text':'#3B2F2A', '--text2':'#6B5A4E', '--text3':'#A08D7C',
      '--danger':'#B3362B', '--warning':'#C87F2F', '--gold':'#A9812E', '--gold-soft':'#F5EBD6', '--gold-edge':'#E2D2AC',
      '--shadow':'0 2px 10px rgba(59,47,42,.07)',
    },
  },
  {
    key: 'green', label: '그린', hint: '크레스티드 그린',
    vars: {
      '--bg':'#F7F9F3', '--bg2':'#EDF2E6', '--bg3':'#E8EFE0', '--card':'#FDFEFB', '--border':'#D8E2CB',
      '--accent':'#3F6B44', '--accent2':'#2F5535', '--accent-soft':'#E3EFDF', '--accent-dim':'#5C8A61',
      '--accent-edge':'#C6DCC3', '--accent-shadow':'rgba(63,107,68,.25)', '--on-accent':'#F6FBF3',
      '--text':'#2C332B', '--text2':'#55604F', '--text3':'#8C9887',
      '--danger':'#B3362B', '--warning':'#C87F2F', '--gold':'#8C7A24', '--gold-soft':'#F1F0D6', '--gold-edge':'#DCDCAC',
      '--shadow':'0 2px 10px rgba(44,51,43,.07)',
    },
  },
  {
    key: 'brown', label: '브라운', hint: '따뜻한 우드',
    vars: {
      '--bg':'#FBF6F0', '--bg2':'#F2E9DE', '--bg3':'#EEE3D5', '--card':'#FFFCF7', '--border':'#E2D3BF',
      '--accent':'#8A5A2B', '--accent2':'#6E441E', '--accent-soft':'#F3E5D3', '--accent-dim':'#A87843',
      '--accent-edge':'#E0C9A9', '--accent-shadow':'rgba(138,90,43,.25)', '--on-accent':'#FFF8EF',
      '--text':'#3A2E24', '--text2':'#6A5A48', '--text3':'#A08F78',
      '--danger':'#B3362B', '--warning':'#C87F2F', '--gold':'#A9812E', '--gold-soft':'#F5EBD6', '--gold-edge':'#E2D2AC',
      '--shadow':'0 2px 10px rgba(58,46,36,.07)',
    },
  },
  {
    key: 'blue', label: '블루', hint: '차분한 코발트',
    vars: {
      '--bg':'#F5F8FC', '--bg2':'#E9F0F8', '--bg3':'#E2EBF5', '--card':'#FCFDFF', '--border':'#D2DFEE',
      '--accent':'#33608F', '--accent2':'#254A70', '--accent-soft':'#E0EAF6', '--accent-dim':'#5182B3',
      '--accent-edge':'#C3D6EA', '--accent-shadow':'rgba(51,96,143,.25)', '--on-accent':'#F6FAFF',
      '--text':'#26313D', '--text2':'#4E5D6E', '--text3':'#8494A4',
      '--danger':'#B3362B', '--warning':'#C87F2F', '--gold':'#8A7526', '--gold-soft':'#F2EEDA', '--gold-edge':'#DDD3AE',
      '--shadow':'0 2px 10px rgba(38,49,61,.08)',
    },
  },
  { key: 'sky', label: '연하늘', hint: '맑은 하늘색',
    vars: tv(['#F5FAFE','#E8F3FB','#E0EEF9','#FCFEFF','#CFE3F2','#3478A8','#245E88','#E1EFFA','#5E9CC8','#C2DDF1','#22323F','#4A6070','#8399A8'], '52,120,168') },
  { key: 'pink', label: '연핑크', hint: '부드러운 분홍',
    vars: tv(['#FFF7F9','#FCEDF1','#F9E5EB','#FFFCFD','#F1D5DE','#B85273','#983B59','#FBE3EA','#D17D97','#F0C6D3','#3D2A30','#6E5259','#A88C94'], '184,82,115') },
  { key: 'hotpink', label: '핫핑크', hint: '선명한 분홍',
    vars: tv(['#FFF6FA','#FDE8F1','#FBDFEB','#FFFCFE','#F5CFE0','#D01F69','#AD1557','#FDE1EE','#E2558F','#F6BCD5','#3A2230','#6B4A5B','#A58597'], '208,31,105') },
  { key: 'white', label: '화이트', hint: '깔끔한 흰색',
    vars: tv(['#FFFFFF','#F6F6F6','#F0F0F0','#FFFFFF','#E3E3E3','#3A3A3C','#1F1F21','#F0F0F2','#6B6B70','#D9D9DC','#222222','#555555','#999999'], '0,0,0') },
  {
    key: 'charcoal', label: '차콜', hint: '어두운 화면',
    vars: {
      '--bg':'#1D1A19', '--bg2':'#262220', '--bg3':'#2F2A27', '--card':'#272220', '--border':'#3C3532',
      '--accent':'#C4707A', '--accent2':'#E8AAB1', '--accent-soft':'#3A2A2C', '--accent-dim':'#A8626B',
      '--accent-edge':'#4E393C', '--accent-shadow':'rgba(0,0,0,.45)', '--on-accent':'#1D1A19',
      '--text':'#EFE7DF', '--text2':'#C3B7AC', '--text3':'#8D8079',
      '--danger':'#E2695C', '--warning':'#D9A25B', '--gold':'#D9BC72', '--gold-soft':'#3A3226', '--gold-edge':'#54492F',
      '--shadow':'0 2px 10px rgba(0,0,0,.35)',
    },
  },
];
const THEME_DEFAULT = 'burgundy';
const themeOf = (key) => THEMES.find(t => t.key === key) || THEMES[0];
function currentThemeKey() {
  try { return (DB.getSettings() || {}).theme || THEME_DEFAULT; } catch { return THEME_DEFAULT; }
}
function applyTheme(key) {
  const t = themeOf(key);
  const root = document.documentElement;
  Object.keys(t.vars).forEach(k => root.style.setProperty(k, t.vars[k]));
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', t.vars['--bg2']);
  root.style.colorScheme = key === 'charcoal' ? 'dark' : 'light';
}

/* ══════════════════════════════════════════
   v1.9.2 예시로 구경하기 — 처음 온 사람에게 앱이 하는 일을 먼저 보여 줍니다

   ★ 예시는 따로 된 칸(cg_demo:…)에만 삽니다. 진짜 기록 칸·서버와는 절대 섞이지 않습니다.
     구경하는 동안은 서버 동기화가 꺼지고, 적어 본 것도 예시 칸에만 들어갑니다.
     "내 것으로 시작"을 누르거나 로그인하면 예시 칸을 통째로 지우고 빈 앱으로 다시 엽니다.
   ★ 처음 온 기기 = 방문 번호도, 기록도, 로그인도 없는 기기. 한 번 보여 주면 다시 저절로 켜지지 않습니다.
   ══════════════════════════════════════════ */
const DEMO_KEYS = ['cg_individuals', 'cg_events', 'cg_reminders', 'cg_read_reminders'];
const DEMO = {
  on() { try { return localStorage.getItem('cg_demo') === '1'; } catch (e) { return false; } },
  key(k) { return DEMO_KEYS.indexOf(k) >= 0 && this.on() ? 'cg_demo:' + k : k; },
  fresh() {
    try {
      if (this.on() || localStorage.getItem('cg_demo_seen') || localStorage.getItem('cg_visit_no')) return false;
      if (SYNC.loggedIn()) return false;
      return !DB.getIndividuals().length && !DB.getEvents().length;
    } catch (e) { return false; }
  },
  start() {
    const d = window.CREG_WELCOME.demoData(todayStr());
    const ok = STORE.set('cg_demo:cg_individuals', JSON.stringify(d.inds))
      && STORE.set('cg_demo:cg_events', JSON.stringify(d.events));
    STORE.set('cg_demo_seen', '1');
    if (ok) { STORE.set('cg_demo', '1'); STORE.set('cg_tut', '0'); }   // 연습과 함께 튜토리얼을 처음부터
    return ok;
  },
  clear() { DEMO_KEYS.forEach(k => STORE.drop('cg_demo:' + k)); STORE.drop('cg_demo'); STORE.drop('cg_tut'); },
  // 다시 열기 — go 를 주면 그 화면으로 (예: 가져오기)
  reopen(go) { try { location.replace(location.pathname + (go ? '?go=' + go : '')); } catch (e) {} },
  exit(go) {
    this.clear();
    // v1.9.21 연습을 끝냈는데 내 아이가 아직 없으면 '첫 등록'으로 이어 갑니다
    try { if (!DB.getIndividuals().length) { STORE.set('cg_onb', '1'); go = ''; } } catch (e) {}
    this.reopen(go);
  },
  again() { loadWelcome().then(() => { if (this.start()) this.reopen(); }).catch(() => {}); },
};


/* ══════════════════════════════════════════
   서버 동기화 (Supabase REST 직접 호출 · 외부 라이브러리 없음)

   설계 요약
   - 로컬 우선(local-first): 서버가 없거나 인터넷이 끊겨도 앱은 그대로 동작
   - 저장 시 DB.save 가 updatedAt·툼스톤을 자동 기록 → 변경분만 서버에 올림
   - 한 번의 동기화 = ① 올리기(push) → ② 내려받기(pull) 순서
     올린 뒤에 내려받으므로 "내 최신 수정"이 서버 옛 데이터에 덮이지 않음
   - 서버 updated_at 은 DB 트리거가 서버 시각으로 강제 → 폰·PC 시계 오차 무관
   ══════════════════════════════════════════ */
const SYNC_KINDS = [
  { kind: 'individual', store: 'cg_individuals' },
  { kind: 'event',      store: 'cg_events' },
  { kind: 'reminder',   store: 'cg_reminders' },
];
const STORE_OF_KIND = SYNC_KINDS.reduce((a, k) => (a[k.kind] = k.store, a), {});
const KIND_OF_STORE = SYNC_KINDS.reduce((a, k) => (a[k.store] = k.kind, a), { cg_settings: 'settings' });

/* 서버 접속 정보 — 사용자가 입력할 필요 없이 앱에 내장합니다.
   publishable key 는 공개돼도 안전한 키입니다(행 수준 보안 RLS 로 본인 데이터만 접근 가능).
   ⚠️ service_role(sb_secret_) 키는 절대 여기 넣지 마세요. */
const SERVER = {
  url: 'https://yginjnqwwvsvhysboiqv.supabase.co',
  key: 'sb_publishable_FXQ8f-T6LdImrKUWFvW8jw_6_1IJ7AI',
};

/* ══════════════════════════════════════════
   익명 방문 집계 — "몇 명이 열어봤고, 어디서 멈췄나"

   왜 필요했나: 2026-09-23 기준으로 서버에 남는 건 "가입한 사람"뿐이라,
   인스타 쇼츠를 600명이 봐도 앱을 열어보고 그냥 나간 사람이 몇 명인지 알 길이 없었습니다.
   광고를 해도 효과가 있었는지 판단할 근거가 없다는 뜻입니다.

   ★ 개인을 알아볼 수 있는 것은 **하나도** 보내지 않습니다.
     안 보내는 것: 이름·이메일·아이피·브라우저 문자열·기기 고유번호 — 전부 안 보냅니다.
     보내는 것: 단계 / 기기 종류(아이폰·안드로이드·PC) / 홈 화면으로 열었는지 /
                이 기기의 몇 번째 방문인지 / 앱 버전. 이것뿐입니다.
   ★ 그래서 "이 사람이 누구인지"는 서버도 모릅니다. 세는 것만 됩니다.
   ★ 넣기만 되고 아무도 못 읽습니다 (표에 읽기 정책을 만들지 않았습니다).

   단계 네 가지 — 어디서 빠지는지 보려고 나눴습니다
     open   : 앱을 열었다 (같은 기기에서 30분 안에 다시 열면 한 번으로 봅니다)
     record : 기록을 한 건이라도 적었다 (기기당 한 번)
     signup : 서버 동기화를 연결했다 (기기당 한 번)
     push   : 폰 알림을 켰다 (기기당 한 번)
   ══════════════════════════════════════════ */
const OWNER_UID = 'fa66ca69-3637-47b9-9cd3-58eac56c91d1';   // 대표님 계정 — 본인 방문은 세지 않습니다 (v1.9.1: 58aac 로 한 글자 틀려 있던 것을 서버 값과 대조해 고침)

/* v1.9.71 시험 환경 — 내 컴퓨터 주소(localhost 등)·파일로 연 것·자동 조종 브라우저(navigator.webdriver).
   11/20 방문 410회 중 401회가 이런 시험이었습니다. 실제 서비스 주소에서 사람이 연 것만 셉니다 */
const TRACK_DEV = () => {
  try {
    if (typeof navigator !== 'undefined' && navigator.webdriver) return true;
    if (typeof location === 'undefined') return false;
    return location.protocol === 'file:' || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])$|\.local$/.test(location.hostname || '');
  } catch (e) { return false; }
};
const TRACK = {
  off() {
    try {
      if (localStorage.getItem('cg_track_off') === '1') return true;   // 이 기기는 빼기
      if (SYNC.userId() === OWNER_UID) return true;                     // 대표님 기기
      if (TRACK_DEV()) return true;                                     // v1.9.71 내 컴퓨터에서 띄운 시험판·자동 테스트 브라우저는 안 셈
    } catch (e) {}
    return false;
  },
  setOff(v) { try { v ? STORE.set('cg_track_off', '1') : STORE.drop('cg_track_off'); } catch (e) {} },
  isOff() { try { return localStorage.getItem('cg_track_off') === '1'; } catch (e) { return false; } },

  device() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    if (/iPad|iPhone|iPod/.test(ua)) return 'ios';
    if (/Android/.test(ua)) return 'android';
    return 'pc';
  },
  standalone() {
    try {
      return (navigator.standalone === true)
        || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
    } catch (e) { return false; }
  },

  // 이 기기의 몇 번째 방문인지 — 숫자 하나일 뿐, 누구인지는 모릅니다
  bump() {
    let n = 0;
    try { n = parseInt(localStorage.getItem('cg_visit_no') || '0', 10) || 0; } catch (e) {}
    n += 1;
    try { STORE.set('cg_visit_no', String(n)); } catch (e) {}
    return n;
  },
  // 단계는 기기당 한 번만 보냅니다
  once(step) {
    try {
      const k = 'cg_step_' + step;
      if (localStorage.getItem(k)) return false;
      STORE.set(k, '1');
      return true;
    } catch (e) { return false; }
  },

  /* 보내기 — 실패해도 앱은 아무 영향 없습니다. 기다리지도 않습니다. */
  send(step, visitNo) {
    if (this.off()) return;
    try {
      fetch(SERVER.url.replace(/\/+$/, '') + '/rest/v1/cg_visits', {
        method: 'POST',
        keepalive: true,
        headers: { apikey: SERVER.key, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
        body: JSON.stringify({
          step,
          device: this.device(),
          standalone: this.standalone(),
          visit_no: visitNo || 0,
          app: APP_VERSION,
        }),
      }).catch(() => {});
    } catch (e) {}
  },

  open() {
    if (this.off()) return;
    try {
      const last = Number(localStorage.getItem('cg_visit_at') || 0);
      if (Date.now() - last < 30 * 60 * 1000) return;   // 30분 안에 다시 열면 한 번으로
      STORE.set('cg_visit_at', String(Date.now()));
    } catch (e) {}
    this.send('open', this.bump());
  },
  step(name) { if (!this.off() && this.once(name)) this.send(name, 0); },
};

/* ══════════════════════════════════════════
   버전 확인 — 새 버전 알림 · 옛 버전 안전장치

   version.json 하나로 두 가지를 합니다.
     app      : 지금 올라가 있는 앱 버전. 내 것과 다르면 "새 버전이 있어요" 안내
     minSchema: 서버에 올려도 되는 최소 데이터 모양 버전.
                내 것이 이보다 낮으면 push를 멈춥니다.
                → 옛 버전이 새 필드를 모른 채 남의 기록을 덮어쓰는 사고를 막습니다.

   인터넷이 없거나 파일을 못 받으면 아무 것도 막지 않습니다(앱은 그대로 씁니다).
   ══════════════════════════════════════════ */
/* ★ 화면에 보이는 버전은 대표님이 정합니다. 숫자가 올라가기만 하는 값이 아닙니다.
   2026-09-10 에 1.7 → 1.0 으로 되돌렸습니다(그 전에도 5.4 → 1.0 이 있었습니다).
   그래서 이 값으로 새것/헌것을 따지면 안 됩니다 — hasUpdate() 도 크기가 아니라
   "다르면 새것"으로만 봅니다. 반대로 서비스워커 캐시 이름(creg-vNN)은 계속 올라가기만
   합니다. 옛 캐시를 다시 쓰면 폰에 남은 헌 파일을 새것으로 착각하기 때문입니다. */
const APP_VERSION = '1.9.78';
const APP_PATCHED = '2026-12-20';   // 최근 업데이트 날짜 — 배포할 때 APP_VERSION 과 함께 고칩니다
const SCHEMA_VERSION = 1;          // 데이터 모양 버전. 모양을 바꾸는 패치에서만 올립니다
const VERSION_URL = './version.json';
const VERSION_CHECK_MS = 30 * 60 * 1000;

const VER = {
  latest: null,
  checkedAt: 0,
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { this.listeners.forEach(fn => { try { fn(); } catch {} }); },

  // 서버가 요구하는 최소 모양보다 낮은가 → 올리기 중단
  blocked() {
    const m = this.latest && Number(this.latest.minSchema);
    return !!(m && m > SCHEMA_VERSION);
  },
  // 새 버전이 올라와 있는가 → 안내 막대
  hasUpdate() {
    const a = this.latest && this.latest.app;
    return !!(a && String(a) !== APP_VERSION);
  },
  note() { return (this.latest && this.latest.note) || ''; },

  async check() {
    if (typeof fetch !== 'function') return null;
    try {
      const res = await fetch(VERSION_URL + '?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || typeof j !== 'object') return null;
      let before = '';
      try { before = JSON.stringify(this.latest); } catch {}
      this.latest = j;
      this.checkedAt = Date.now();
      let after = '';
      try { after = JSON.stringify(j); } catch {}
      if (after !== before) this.emit();
      return j;
    } catch { return null; }
  },

  // 새 버전 받기 — 캐시를 비우고 다시 엽니다
  async refresh() {
    try {
      if (typeof caches !== 'undefined' && caches.keys) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch {}
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) await reg.update();
      }
    } catch {}
    try { location.reload(); } catch {}
  },
};

/* ══════════════════════════════════════════
   v1.9.61 새 버전 자동 적용 — 아무 말 없이 (대표님 결정 2026-11-09)

   왜: 앱은 폰에 저장해 둔 지난번 파일로 먼저 열리고 새 파일은 뒤에서 받습니다.
       그래서 새 버전은 "다음번에 켤 때" 보였고, 이틀에 한 번 켜는 분은 며칠씩 늦었습니다
       (11-09 방문 기록 실측: 쓰는 분들이 늘 한두 버전 뒤).

   지키는 것 네 가지
     ① 켜는 순간에만 — 켠 뒤 WINDOW_MS 안, 아직 아무것도 누르지 않았고, 홈 화면이고,
        열린 창(시트·팝업·튜토리얼·앱 받기)·입력 중인 칸이 없을 때만.
        30분 넘게 쉬었다 돌아오면 다시 켠 것으로 봅니다.
        대화창에 쌓아 둔 '저장 전' 내용은 메모리에만 있어서, 쓰는 도중엔 절대 바꾸지 않습니다.
     ② 파일을 지우지 않습니다 — [새로고침] 버튼(VER.refresh)은 캐시를 먼저 비우지만,
        여기서는 새 서비스워커가 새 파일을 다 받았고 그 파일이 정말 새 버전인지
        (app.min.js 안에 새 버전 번호가 있는지) 확인된 뒤에만 다시 엽니다.
        인터넷이 끊기거나 받다가 실패하면 지금 버전 그대로 씁니다.
     ③ 같은 버전은 한 번만 — 다시 열었는데도 옛것이면(GitHub CDN 10분 지연 등) 더 하지 않고
        안내 막대로 넘깁니다. 새로고침이 끝없이 반복되지 않게.
     ④ 못 올린 기록(cg_dirty)·데이터는 폰 저장소에 있어서 다시 열어도 그대로입니다.
   알리는 말은 없습니다. 바꾸는 동안에는 안내 막대도 숨기고, 실패하면 막대가 그대로 뜹니다.
   ══════════════════════════════════════════ */
const AUTO_UPD = {
  KEY: 'cg_auto_upd',              // 마지막으로 자동 적용을 시도한 버전
  WINDOW_MS: 10 * 1000,            // 켠 뒤 이 안에 새 버전을 알아챘을 때만
  RESUME_MS: 30 * 60 * 1000,       // 이만큼 쉬었다 돌아오면 다시 켠 것으로 봅니다
  WAIT_MS: 25 * 1000,              // 새 파일 받기를 기다리는 한도
  startedAt: Date.now(),
  touched: false,                  // 켠 뒤 화면을 누르거나 글자를 쳤는가
  hiddenAt: 0,
  busy: false,
  sessionTried: '',                // 이번에 켠 동안 이미 해 본 버전 (실패해도 다시 안 함)

  tried(v) { try { return localStorage.getItem(this.KEY) === String(v); } catch (e) { return true; } },
  markTried(v) { try { STORE.set(this.KEY, String(v)); } catch (e) {} },

  // 열린 창이나 입력 중인 칸이 있는가 — 모르면 "있다"로 봅니다
  overlayOpen() {
    try {
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName || '')) return true;
      if (document.querySelector('.pe-bg, .pe-sheet, .tut, .gate, [role="dialog"]')) return true;
      const list = document.querySelectorAll('[style*="z-index"]');
      for (let i = 0; i < list.length; i++) {
        const st = list[i].style || {};
        if (st.position === 'fixed' && (parseInt(st.zIndex, 10) || 0) >= 100) return true;
      }
      return false;
    } catch (e) { return true; }
  },

  // 지금 다시 열어도 아무것도 잃지 않는 순간인가
  safe(screenName, late) {
    if (this.touched) return false;
    if (!late && Date.now() - this.startedAt > this.WINDOW_MS) return false;
    if (screenName !== 'home') return false;
    try { if (DEMO.on()) return false; } catch (e) { return false; }
    try { if (/^\d+$/.test(localStorage.getItem('cg_onb') || '')) return false; } catch (e) { return false; }
    try { if (new URLSearchParams(location.search).get('adopt')) return false; } catch (e) {}
    if (this.overlayOpen()) return false;
    return true;
  },

  // 폰에 저장된 app.min.js 가 정말 새 버전인가
  async hasFiles(target) {
    try {
      if (typeof caches === 'undefined' || !caches.match) return false;
      const r = await caches.match('./app.min.js');
      if (!r) return false;
      const txt = await r.text();
      return txt.includes('"' + target + '"') || txt.includes("'" + target + "'");
    } catch (e) { return false; }
  },

  // 새 서비스워커가 새 파일을 다 받을 때까지 기다립니다 (캐시는 지우지 않습니다)
  async ready(target) {
    const sw = typeof navigator !== 'undefined' && navigator.serviceWorker;
    if (!sw || !sw.getRegistration) return false;
    let reg = null;
    try { reg = await sw.getRegistration(); } catch (e) { return false; }
    if (!reg) return false;
    try { await reg.update(); } catch (e) { return false; }   // 인터넷이 끊겼으면 여기서 멈춤
    const w = reg.installing || reg.waiting;
    if (w && w.state !== 'activated') {
      const ok = await new Promise(res => {
        const t = setTimeout(() => res(false), this.WAIT_MS);
        const done = v => { clearTimeout(t); res(v); };
        try {
          w.addEventListener('statechange', () => {
            if (w.state === 'activated') done(true);
            else if (w.state === 'redundant') done(false);
          });
        } catch (e) { done(false); }
      });
      if (!ok) return false;
    }
    return this.hasFiles(target);
  },

  async run(getScreen) {
    if (this.busy) return false;
    const target = VER.latest && VER.latest.app ? String(VER.latest.app) : '';
    if (!target || !(VER.hasUpdate() || VER.blocked())) return false;
    if (this.sessionTried === target || this.tried(target)) return false;
    const screenNow = () => { try { return getScreen(); } catch (e) { return ''; } };
    if (!this.safe(screenNow())) return false;
    this.sessionTried = target;
    this.busy = true; VER.emit();                       // 바꾸는 동안 안내 막대 숨김
    let ok = false;
    try { ok = await this.ready(target); } catch (e) { ok = false; }
    if (ok && this.safe(screenNow(), true)) {           // 받는 사이 손대셨으면 그만둡니다
      this.markTried(target);
      try { location.reload(); return true; } catch (e) {}
    }
    this.busy = false; VER.emit();                      // 못 바꿨으면 안내 막대가 그대로 뜸
    return false;
  },
};
try {
  const markTouched = () => { AUTO_UPD.touched = true; };
  ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(t => window.addEventListener(t, markTouched, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { AUTO_UPD.hiddenAt = Date.now(); return; }
    if (AUTO_UPD.hiddenAt && Date.now() - AUTO_UPD.hiddenAt >= AUTO_UPD.RESUME_MS) {
      AUTO_UPD.startedAt = Date.now(); AUTO_UPD.touched = false; AUTO_UPD.sessionTried = '';
    }
    AUTO_UPD.hiddenAt = 0;
  });
} catch (e) {}

const SYNC = {
  listeners: new Set(),
  running: false,
  timer: null,

  /* ── 저장소 ── */
  cfg()  { return SERVER; },
  ses()  { try { return JSON.parse(localStorage.getItem('cg_sync_session') || 'null'); } catch { return null; } },
  st()   { try { return JSON.parse(localStorage.getItem('cg_sync_state') || '{}'); } catch { return {}; } },
  saveCfg(c) { STORE.set('cg_sync_cfg', JSON.stringify(c)); this.emit(); },
  saveSes(s) { s ? STORE.set('cg_sync_session', JSON.stringify(s)) : STORE.drop('cg_sync_session'); this.emit(); },
  saveSt(patch) { STORE.set('cg_sync_state', JSON.stringify({ ...this.st(), ...patch })); this.emit(); },

  configured() { const c = this.cfg(); return !!(c.url && c.key); },
  loggedIn()   { const s = this.ses(); return !!(s && s.access_token); },
  active()     { return this.configured() && this.loggedIn() && !DEMO.on(); },

  /* ── 상태 변경 알림 (UI 갱신용) ── */
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit(dataChanged) { this.listeners.forEach(fn => { try { fn(!!dataChanged); } catch {} }); },

  /* ── 아직 서버에 못 올린 변경 목록 (정확한 증분 전송용) ──
     시각 비교 대신 "무엇이 바뀌었는지"를 직접 들고 갑니다.
     → 같은 밀리초 저장 누락도 없고, 이미 올린 옛 값이 다시 올라가 최신본을 덮는 사고도 없습니다. */
  dirty() { try { return JSON.parse(localStorage.getItem('cg_dirty') || '[]'); } catch { return []; } },
  markDirty(store, ids) {
    const kind = KIND_OF_STORE[store];
    if (!kind) return;
    const set = new Set(this.dirty());
    ids.forEach(id => set.add(kind + '|' + id));
    STORE.set('cg_dirty', JSON.stringify([...set]));
  },
  clearDirty(keys) {
    const done = new Set(keys);
    STORE.set('cg_dirty', JSON.stringify(this.dirty().filter(k => !done.has(k))));
  },
  markAllDirty() {
    const keys = this.localRecords().map(r => r.kind + '|' + r.id);
    STORE.set('cg_dirty', JSON.stringify(keys));
  },

  /* ── 삭제 표식 ── */
  tombstones() { try { return JSON.parse(localStorage.getItem('cg_tombstones') || '[]'); } catch { return []; } },
  addTombstones(store, ids) {
    const kind = KIND_OF_STORE[store];
    if (!kind) return;
    const t = now();
    const list = this.tombstones();
    const seen = new Set(list.map(x => x.kind + '|' + x.id));
    ids.forEach(id => { if (!seen.has(kind + '|' + id)) list.push({ kind, id, at: t }); });
    STORE.set('cg_tombstones', JSON.stringify(list));
  },
  clearTombstones(done) {
    const gone = new Set(done.map(x => x.kind + '|' + x.id));
    STORE.set('cg_tombstones', JSON.stringify(this.tombstones().filter(x => !gone.has(x.kind + '|' + x.id))));
  },

  /* ── 저장이 일어나면 잠시 뒤 자동 동기화 ── */
  touch() {
    if (!this.active()) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.run('auto'), 2500);
  },

  /* ── HTTP 공통 ── */
  async api(path, opts = {}, withAuth = true) {
    const c = this.cfg();
    const s = this.ses();
    const headers = { apikey: c.key, 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (withAuth && s && s.access_token) headers.Authorization = 'Bearer ' + s.access_token;
    const res = await fetch(c.url.replace(/\/+$/, '') + path, { ...opts, headers });
    return res;
  },

  async parseErr(res) {
    let body = '';
    try { body = await res.text(); } catch {}
    try { const j = JSON.parse(body); return j.msg || j.message || j.error_description || j.error || body; } catch { return body || ('HTTP ' + res.status); }
  },

  /* ── 로그인 / 회원가입 / 비밀번호 재설정 ── */
  _store(d, email) {
    this.loginGeneration=(this.loginGeneration||0)+1;
    try { TRACK.step('signup'); } catch (e) {}   // 이 기기에서 처음 서버에 연결한 순간
    /* 예시로 구경하다가 로그인하면 — 예시는 지우고 내 기록으로 다시 엽니다 */
    const wasDemo = DEMO.on();
    if (wasDemo) DEMO.clear();
    if (wasDemo) setTimeout(() => { try { location.reload(); } catch (e) {} }, 700);
    this.saveSes({
      access_token: d.access_token,
      refresh_token: d.refresh_token,
      expires_at: Date.now() + (d.expires_in || 3600) * 1000,
      email: (d.user && d.user.email) || email,
      id: (d.user && d.user.id) || '',
    });
  },

  /* 내 사용자 id — 사진이 들어갈 폴더 이름으로 씁니다.
     예전에 로그인해 둔 분은 세션에 id 가 없어서, 토큰 안(sub)에서 꺼냅니다. */
  userId() {
    const s = this.ses();
    if (!s) return '';
    if (s.id) return s.id;
    const part = String(s.access_token || '').split('.')[1];
    if (!part) return '';
    try {
      const j = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
      return j.sub || '';
    } catch (e) { return ''; }
  },

  async signIn(email, password) {
    const res = await this.api('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: JSON.stringify({ email: (email || '').trim(), password: password || '' }),
    }, false);
    if (!res.ok) throw new Error(this.krErr(await this.parseErr(res)));
    this._store(await res.json(), email);
    return true;
  },

  // 회원가입. 이메일 확인이 켜져 있으면 세션 없이 돌아옵니다 → 메일 확인 안내
  async signUp(email, password) {
    const res = await this.api('/auth/v1/signup', {
      method: 'POST',
      body: JSON.stringify({
        email: (email || '').trim(), password: password || '',
        options: { email_redirect_to: location.origin + location.pathname },
      }),
    }, false);
    if (!res.ok) throw new Error(this.krErr(await this.parseErr(res)));
    const d = await res.json();
    if (d.access_token) { this._store(d, email); return { signedIn: true }; }
    return { signedIn: false, needsConfirm: true };
  },

  async resetPassword(email) {
    const back = encodeURIComponent(location.origin + location.pathname);
    const res = await this.api('/auth/v1/recover?redirect_to=' + back, {
      method: 'POST',
      body: JSON.stringify({ email: (email || '').trim() }),
    }, false);
    if (!res.ok) throw new Error(this.krErr(await this.parseErr(res)));
    return true;
  },

  // 서버 영문 오류를 알아볼 수 있는 말로
  krErr(msg) {
    const m = String(msg || '');
    if (/Invalid login credentials/i.test(m)) return '이메일이나 비밀번호가 맞지 않아요';
    if (/Email not confirmed/i.test(m)) return '메일함에서 인증 메일을 먼저 확인해주세요';
    if (/User already registered|already been registered/i.test(m)) return '이미 가입된 이메일이에요. 로그인해주세요';
    if (/Password should be at least/i.test(m)) return '비밀번호는 6자 이상이어야 해요';
    if (/Unable to validate email|invalid format/i.test(m)) return '이메일 형식이 올바르지 않아요';
    if (/rate limit|too many/i.test(m)) return '잠시 후 다시 시도해주세요 (요청이 많았어요)';
    if (/Failed to fetch|NetworkError/i.test(m)) return '인터넷 연결을 확인해주세요';
    return m;
  },

  async refresh() {
    const s = this.ses();
    if (!s || !s.refresh_token) throw new Error('로그인이 필요해요');
    if (this.renewal?.token===s.refresh_token) return this.renewal.promise;
    const account=this.userId();
    const controller=new AbortController();
    const renewal={token:s.refresh_token,controller};
    this.renewal=renewal;
    const timer=setTimeout(()=>controller.abort(),25000);
    const newerSession=()=>{
      const live=this.ses();
      return this.renewal===renewal && !!account && this.userId()===account && !!live?.access_token && !!live.refresh_token &&
        (live.refresh_token!==s.refresh_token || live.access_token!==s.access_token) && live.expires_at>Date.now()+60000;
    };
    const maySave=()=>{
      if (newerSession()) return false;
      const live=this.ses();
      if (controller.signal.aborted || this.renewal!==renewal || live?.refresh_token!==s.refresh_token || live.access_token!==s.access_token)
        throw new Error('로그인 상태가 바뀌었습니다.');
      return true;
    };
    renewal.promise=(async()=>{
      try {
        const res=await this.api('/auth/v1/token?grant_type=refresh_token',{
          method:'POST',body:JSON.stringify({refresh_token:s.refresh_token}),signal:controller.signal,
        },false);
        if (!maySave()) return;
        if (!res.ok) {
          if ([400,401,403].includes(res.status)) {
            this.saveSes(null);
            throw new Error('로그인이 만료됐어요. 다시 로그인해 주세요');
          }
          throw new Error('로그인을 갱신하지 못했습니다. 잠시 뒤 다시 시도해 주세요.');
        }
        const d=await res.json();
        if (!maySave()) return;
        this.saveSes({...s,access_token:d.access_token,refresh_token:d.refresh_token||s.refresh_token,expires_at:Date.now()+(d.expires_in||3600)*1000});
      } catch (error) {
        if (newerSession()) return;
        if (this.renewal===renewal && controller.signal.aborted) throw new Error('로그인 갱신 시간이 초과되었습니다. 잠시 뒤 다시 시도해 주세요.');
        throw error;
      } finally {
        clearTimeout(timer);
        if (this.renewal===renewal) this.renewal=null;
      }
    })();
    return renewal.promise;
  },

  async ensureSession() {
    const s = this.ses();
    if (!s) throw new Error('로그인이 필요해요');
    if (!s.expires_at || s.expires_at - Date.now() < 60000) await this.refresh();
  },

  signOut() {
    this.loginGeneration=(this.loginGeneration||0)+1;
    this.renewal?.controller.abort();
    this.renewal=null;
    this.saveSes(null);
    this.saveSt({ cursor: null, lastSyncAt: null, lastError: null });
  },

  /* ── 로컬 → 서버 (변경분만) ── */
  localRecords() {
    const out = [];
    SYNC_KINDS.forEach(({ kind, store }) => {
      DB.getAll(store).forEach(r => { if (r && r.id) out.push({ kind, id: String(r.id), data: r, updatedAt: r.updatedAt || '' }); });
    });
    const set = DB.getSettings();
    if (set && Object.keys(set).length) out.push({ kind: 'settings', id: 'main', data: set, updatedAt: set._updatedAt || '' });
    return out;
  },

  async push() {
    const wanted = new Set(this.dirty());
    const rows = this.localRecords()
      .filter(r => wanted.has(r.kind + '|' + r.id))
      .map(r => ({ kind: r.kind, id: r.id, data: r.data, deleted: false }));
    // 로컬에서 이미 사라진 dirty 항목은 툼스톤이 처리하므로 여기서 정리
    const sentKeys = rows.map(r => r.kind + '|' + r.id);
    const tombs = this.tombstones();
    tombs.forEach(t => rows.push({ kind: t.kind, id: String(t.id), data: {}, deleted: true }));

    for (let i = 0; i < rows.length; i += 20) {
      const chunk = rows.slice(i, i + 20);
      const res = await this.api('/rest/v1/cg_records?on_conflict=user_id,kind,id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(chunk),
      });
      if (!res.ok) throw new Error(await this.parseErr(res));
    }
    if (tombs.length) this.clearTombstones(tombs);
    /* v1.9.20 — 보내는 사이에 같은 기록을 또 고치셨으면(예: 알 개수 저장 직후 [문제] 누름) 그 표시는 남겨 둡니다.
       예전엔 보낸 목록을 통째로 지워서, 바로 뒤 pull 이 서버의 옛 값으로 방금 고친 것을 덮었습니다. */
    const nowRecs = new Map(this.localRecords().map(r => [r.kind + '|' + r.id, r]));
    const sentSig = new Map(rows.filter(r => !r.deleted).map(r => [r.kind + '|' + r.id, JSON.stringify(r.data)]));
    this.clearDirty([...wanted].filter(k => {
      const cur = nowRecs.get(k);
      if (!cur) return true;                                   // 지워진 기록은 툼스톤이 맡습니다
      if (!sentSig.has(k)) return true;
      return JSON.stringify(cur.data) === sentSig.get(k);       // 보낸 그대로일 때만 '올림 완료'
    }));
    this.saveSt({ pushedAt: now() });
    return sentKeys.length + tombs.length;
  },

  /* ── 서버 → 로컬 (커서 이후 변경분만) ── */
  async pull() {
    const cursor = this.st().cursor;
    const q = new URLSearchParams({ select: 'kind,id,data,deleted,updated_at', order: 'updated_at.asc', limit: '500' });
    if (cursor) q.set('updated_at', 'gt.' + cursor);
    let applied = 0, maxTs = cursor || null, page = 0;

    while (page < 40) {
      const qs = new URLSearchParams(q);
      if (maxTs) qs.set('updated_at', 'gt.' + maxTs);
      const res = await this.api('/rest/v1/cg_records?' + qs.toString(), { method: 'GET' });
      if (!res.ok) throw new Error(await this.parseErr(res));
      const rows = await res.json();
      if (!rows.length) break;
      applied += this.applyRemote(rows);
      maxTs = rows[rows.length - 1].updated_at;
      if (rows.length < 500) break;
      page++;
    }
    if (maxTs) this.saveSt({ cursor: maxTs });
    return applied;
  },

  applyRemote(rows) {
    const buckets = {};
    SYNC_KINDS.forEach(({ kind, store }) => { buckets[kind] = DB.getAll(store); });
    let settings = DB.getSettings();
    let changed = 0, settingsChanged = false;
    const dirty = new Set();
    const pending = new Set(this.dirty());
    const pushBack = [];   // v1.9.57 합친 결과가 서버 사본과 다르면 다시 올립니다
    const sameJ = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch (e) { return false; } };

    rows.forEach(row => {
      if (row.kind === 'settings') {
        if (row.deleted) return;
        const incoming = row.data || {};
        if (sameJ(settings, incoming)) return;
        /* v1.9.57 설정도 칸마다 합칩니다 (예전: 이 기기 것을 못 올렸으면 서버 것을 통째로 무시 → 올릴 때 다른 기기 칸을 덮음) */
        const merged = mergeFields(settings, incoming, pending.has('settings|main'));
        if (!sameJ(merged, settings)) { settings = merged; settingsChanged = true; changed++; }
        if (!sameJ(merged, incoming) && !pending.has('settings|main')) pushBack.push(['cg_settings', 'main']);
        return;
      }
      const list = buckets[row.kind];
      if (!list) return;
      const idx = list.findIndex(r => r && String(r.id) === String(row.id));
      if (row.deleted) {
        if (idx >= 0) { list.splice(idx, 1); dirty.add(row.kind); changed++; }
        return;
      }
      const incoming = row.data || {};
      if (!incoming.id) incoming.id = row.id;
      if (idx < 0) { list.push(incoming); dirty.add(row.kind); changed++; return; }
      if (sameJ(list[idx], incoming)) return;
      /* v1.9.57 칸마다 합칩니다 — 이 기기에서 고치고 아직 못 올린 칸도, 다른 기기가 고친 칸도 둘 다 남습니다
         (v1.9.20 은 못 올린 기록이면 서버 사본을 통째로 무시해서, 올릴 때 다른 기기에서 고친 칸을 옛 값으로 덮었습니다) */
      const merged = mergeFields(list[idx], incoming, pending.has(row.kind + '|' + row.id));
      if (!sameJ(merged, list[idx])) { list[idx] = merged; dirty.add(row.kind); changed++; }
      if (!sameJ(merged, incoming) && !pending.has(row.kind + '|' + row.id)) pushBack.push([STORE_OF_KIND[row.kind], row.id]);
    });

    // 서버가 개체를 지웠다면 그 개체의 기록도 함께 정리
    if (dirty.has('individual')) {
      const alive = new Set(buckets.individual.map(i => String(i.id)));
      const before = buckets.event.length;
      buckets.event = buckets.event.filter(e => !e.individualId || alive.has(String(e.individualId)));
      if (buckets.event.length !== before) dirty.add('event');
    }

    dirty.forEach(kind => DB._raw(STORE_OF_KIND[kind], buckets[kind]));
    if (settingsChanged) {
      DB._rawSettings(settings);
      // 다른 기기에서 바꾼 색상 테마도 바로 반영
      try { applyTheme(settings.theme || THEME_DEFAULT); } catch {}
    }
    if (pushBack.length) { pushBack.forEach(([st, id]) => this.markDirty(st, [id])); this.again = true; }
    return changed;
  },

  /* ── 한 번의 동기화 사이클 ── */
  async run(reason = 'manual') {
    if (this.running || !this.active()) return { skipped: true };
    const syncAccount=this.userId(), loginGeneration=this.loginGeneration;
    // 데이터 모양이 바뀐 새 버전이 나와 있으면, 옛 버전은 서버에 올리지 않습니다
    // (모르는 항목을 덮어써서 다른 기기의 기록을 지우는 것을 막습니다)
    if (VER.blocked()) {
      this.saveSt({ lastError: '앱 업데이트가 필요해요. 새 버전으로 열면 다시 올라갑니다' });
      return { blocked: true };
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.saveSt({ lastError: '오프라인 상태예요. 연결되면 자동으로 올려드릴게요' });
      return { skipped: true };
    }
    this.running = true;
    this.emit();
    try {
      await this.ensureSession();
      /* ★ 올리기 전에 폰에 남은 사진부터 서버로 보냅니다.
         순서가 반대면 base64 사진이 기록에 실린 채 서버로 올라갑니다. */
      try { await PHOTO.flush(null, PHOTO_PER_SYNC, PHOTO.era()); } catch (e) {}
      const sent = await this.push();
      const got = await this.pull();
      // 알림 일정표도 같이 올려둡니다 (실패해도 동기화는 성공으로 둡니다)
      try { await PUSH.syncPlan(); } catch (e) {}
      this.saveSt({ lastSyncAt: now(), lastError: null });
      this.running = false;
      this.emit(got > 0);
      if (this.again) { this.again = false; this.touch(); }   // v1.9.57 합친 칸을 서버에도 올려 둡니다
      return { sent, got };
    } catch (e) {
      this.running = false;
      if (this.loginGeneration===loginGeneration && (!this.loggedIn() || this.userId()===syncAccount))
        this.saveSt({ lastError: (e && e.message) || '동기화 실패' });
      this.emit();
      return { error: (e && e.message) || '동기화 실패' };
    }
  },

  /* ── 첫 연결: 서버가 비어 있으면 로컬 전체를 올림 ── */
  async firstSync() {
    this.saveSt({ cursor: null, pushedAt: null, lastError: null });
    this.markAllDirty();
    return this.run('first');
  },

  /* ── 이 기기 데이터를 서버 내용으로 완전히 맞추기 (새 기기용) ── */
  async pullReplace() {
    await this.ensureSession();
    const res = await this.api('/rest/v1/cg_records?select=kind,id,data,deleted&limit=10000', { method: 'GET' });
    if (!res.ok) throw new Error(await this.parseErr(res));
    const rows = await res.json();
    SYNC_KINDS.forEach(({ store }) => DB._raw(store, []));
    this.applyRemote(rows);
    STORE.set('cg_tombstones', '[]');
    STORE.set('cg_dirty', '[]');
    this.saveSt({ cursor: null, pushedAt: now(), lastSyncAt: now(), lastError: null });
    await this.pull();
    this.emit(true);
    return rows.filter(r => !r.deleted).length;
  },
};
const localISO = (d) => { const t = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return t.toISOString().slice(0, 10); };
const todayStr = () => localISO(new Date());
const daysUntil = (ds) => Math.ceil((new Date(ds) - new Date(todayStr())) / 86400000);
const fmtDate = (d) => d ? new Date(d).toLocaleDateString('ko-KR', { year:'numeric', month:'short', day:'numeric' }) : '-';
/* 자리가 좁은 카드용 — 올해 일은 연도를 빼고 "9월 5일" 로만 적습니다.
   ★ 자세히 보는 화면(프로필·상세)에서는 연도가 있는 fmtDate 를 그대로 씁니다. */
const fmtDateShort = (d) => {
  if (!d) return '-';
  const t = new Date(d);
  const sameYear = t.getFullYear() === new Date().getFullYear();
  return t.toLocaleDateString('ko-KR', sameYear ? { month:'short', day:'numeric' } : { year:'2-digit', month:'short', day:'numeric' });
};
const genderLabel = g => g === 'female' ? '♀ 암컷' : g === 'male' ? '♂ 수컷' : '미구분';
// 국제 통용 기호 — 사진을 넣어도 성별이 보이도록 이름 옆에도 함께 씁니다
const GENDER_MARK = { female: '♀', male: '♂', unknown: '미구분' };
const GENDER_COLOR = { female: '#D6455B', male: '#3B82F6', unknown: '#9A9189' };
const genderMark = g => GENDER_MARK[g] || GENDER_MARK.unknown;
const genderColor = g => GENDER_COLOR[g] || GENDER_COLOR.unknown;
// 이름 옆 성별 기호 (색 포함)
/* ★ 성별을 아직 모르는 아이는 물음표(?) 대신 "미구분" 이라고 적습니다.
   물음표가 줄줄이 늘어서면 화면이 물음표 밭이 됐습니다(v1.1). */
function GenderTag({ g, size = 13 }) {
  const known = g === 'female' || g === 'male';
  return known
    ? <span style={{ color: genderColor(g), fontWeight: 800, fontSize: size }}>{genderMark(g)}</span>
    : <span style={{ color: 'var(--text3)', fontWeight: 600, fontSize: Math.max(10, size - 3) }}>미구분</span>;
}
const genderEmoji = g => genderMark(g);

/* Photo placeholders and hatch illustrations now use the approved brand set. */
const DotGecko = ({size=22}) => <BrandIcon name="gecko" size={size}/>;
const DotEgg = ({size=16}) => <BrandIcon name="egg" size={size}/>;
function HatchIcon({size=20}) { return <BrandIcon name="hatch" size={size} alt="🐣"/>; }

const EVENT_TYPES = [
  { key: 'growth',       label: '성장',   emoji: '📏', color: '#8E3B45' },
  { key: 'mating',       label: '메이팅', emoji: '💞', color: '#C2607E' },
  { key: 'laying',       label: '산란',   emoji: '🥚', color: '#A9812E' },
  { key: 'hatching',     label: '해칭',   emoji: '🐣', color: '#4A6FA5' },
  { key: 'distribution', label: '분양',   emoji: '🤝', color: '#8A64A8' },
  { key: 'shed',         label: '탈피',   emoji: '🌿', color: '#6E8B74' },
  { key: 'feeding',      label: '먹이',   emoji: '🍽️', color: '#C87F2F' },
  { key: 'health',       label: '이상',   emoji: '⚠️', color: '#B3261E' },
  { key: 'condition',    label: '컨디션', emoji: '🌤️', color: '#5B8C7B' },
  { key: 'season',       label: '산란 시즌', emoji: '🌙', color: '#7A6E8C' },
  { key: 'env',          label: '온습도', emoji: '🌡️', color: '#3F7C8C' },
  { key: 'photo',        label: '사진',   emoji: '📷', color: '#8A8177' },
  { key: 'memo',         label: '메모',   emoji: '📝', color: '#A08D7C' },
];

const STATUS = {
  own:       { label: '🏠 보유중',   color: '#6B5A4E' },
  available: { label: '🏷️ 분양가능', color: '#2E7D46' },
  reserved:  { label: '📌 예약중',   color: '#C87F2F' },
  sold:      { label: '🤝 분양완료', color: '#8A64A8' },
  gone:      { label: '🌈 떠남',     color: '#6F6480' },
};

/* ══════════════════════════════════════════
   곁에 있는 아이 / 곁을 떠난 아이
   ★ "지금 내가 돌보는 아이인가"는 isHere() 한 곳에서만 판단합니다.
     v3.4의 알 판정(clutchRows), v4.8의 근친 판정(relationOf)과 같은 방식입니다.
     예전엔 `status !== 'sold'` 가 여덟 군데에 흩어져 있어서
     새 상태를 하나 더하면 어딘가에서 떠난 아이가 다시 튀어나왔습니다.

   ★★ 떠난 아이도 혈통에서는 절대 빠지지 않습니다.
     분양을 보내도, 무지개다리를 건너도, 그 아이 자식들의 근친 판정은 그 아이를 통합니다.
     그래서 지우지 않고 "여기 없음"으로만 표시합니다.
   ══════════════════════════════════════════ */
const AWAY_STATUS = ['sold', 'gone'];
const statusOf = (i) => (i && i.status) || 'own';
/* 지금 내 손에 있는 아이 — 목록·먹이·제안·짝 추천은 전부 이 기준을 씁니다 */
const isHere = (i) => !!i && !i.isExternal && AWAY_STATUS.indexOf(statusOf(i)) < 0;
/* 곁을 떠난 아이 (분양 갔거나 무지개다리를 건넜거나) */
const isAway = (i) => !!i && AWAY_STATUS.indexOf(statusOf(i)) >= 0;
/* 지금 어디 있는지 한마디 — 혈통 카드가 씁니다 */
function whereNow(i) {
  if (!i) return '';
  if (i.isExternal) return '외부';
  const st = statusOf(i);
  if (st === 'gone') return i.goneDate ? `떠남 ${fmtDate(i.goneDate)}` : '떠남';
  if (st === 'sold') return '분양';
  return '';
}

/* ══════════════════════════════════════════
   오늘 컨디션 — 한 번 눌러두는 기록
   ★ 지금까지는 "이상"이 생긴 뒤에야 기록이 시작됐습니다.
     좋을 때도 한 번씩 눌러둬야 나중에 "언제부터 처졌는지"를 볼 수 있습니다.
   ══════════════════════════════════════════ */

/* 폐사 기록이 남아 있는 날 — "작년 오늘"과 옛 데이터 정리에 씁니다 */
function lastDeathDate(id, evs) {
  const e = (evs || DB.getEvents())
    .filter(x => x.individualId === id && x.type === 'health' && x.data && x.data.issue === '폐사')
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return e ? e.date : '';
}

const CONDITIONS = [
  { level: 3, key: 'good', label: '좋아요',   emoji: '😊', color: '#2E7D46' },
  { level: 2, key: 'soso', label: '보통',     emoji: '😐', color: '#C87F2F' },
  { level: 1, key: 'down', label: '처져요',   emoji: '😟', color: '#B3362B' },
];
const conditionOf = (lv) => CONDITIONS.find(c => c.level === Number(lv)) || null;

/* 한 아이의 컨디션 기록 — 최근 것부터 */
function conditionLog(id, evs) {
  return (evs || DB.getEvents())
    .filter(e => e.individualId === id && e.type === 'condition' && e.data && e.data.level)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}
const conditionToday = (id, evs) => {
  const t = todayStr();
  return conditionLog(id, evs).find(e => e.date === t) || null;
};

/* 처지기 시작한 날 — "안 먹기 며칠 전부터 내려가 있었다"를 말하기 위한 계산.
   최근 기록부터 거슬러 올라가며 2 이하가 이어진 날수를 셉니다. */
function conditionDip(id, evs) {
  const log = conditionLog(id, evs);
  if (!log.length) return null;
  let run = 0, from = null;
  for (const e of log) {
    if (Number(e.data.level) <= 2) { run++; from = e.date; } else break;
  }
  if (run < 2) return null;                       // 하루 처진 건 그냥 그날 컨디션입니다
  return { days: -daysUntil(from), count: run, from };
}

/* 오늘 컨디션을 남깁니다 — 같은 날 두 번 누르면 덮어씁니다(하루 한 줄) */
function setConditionToday(id, level) {
  const t = todayStr();
  const old = conditionToday(id);
  if (old) { DB.updateEvent(old.id, { data: { ...(old.data || {}), level: Number(level) } }); return old.id; }
  const e = DB.addEvent({ individualId: id, type: 'condition', date: t, data: { level: Number(level) } });
  return e && e.id;
}

/* 만든 사람 문의 링크.
   여기에 주소를 박아두면 앱을 쓰는 모든 분에게 똑같이 보입니다.
   비워두면 설정에서 각자 넣은 주소를 씁니다(대표님 기기에만 보임). */
const CONTACT = { insta: 'https://www.instagram.com/cre_construct', blog: '', chat: 'https://open.kakao.com/o/sZ7wQNSd' };
const CONTACT_FIELDS = [
  ['insta', '📸 인스타그램', 'https://instagram.com/...'],
  ['blog',  '📝 블로그',     'https://blog.naver.com/...'],
  ['chat',  '💬 문의·건의 오픈채팅', 'https://open.kakao.com/...'],
];
/* 실제로 보여줄 주소 — 코드에 박힌 것이 먼저, 없으면 설정에 적어둔 것 */
function contactLinks(settings) {
  const mine = (settings || {}).contact || {};
  return CONTACT_FIELDS.map(([k, label]) => {
    let url = (CONTACT[k] || mine[k] || '').trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    return { key: k, label, url };
  }).filter(x => x.url);
}

/* 하루에 하나면 충분한 기록 — 같은 날 두 번 적으면 덮어씁니다 */
const ONE_PER_DAY = ['feeding', 'shed'];

/* v1.9.27 — 먹이에 섞어 주는 첨가제(유산균·칼슘·해치랩). 대표님 요청.
   저장은 급여 기록 data.supplements 에 key 배열로만 둡니다(['calcium','probiotic']). 없으면 칸 자체를 안 만듭니다.
   ★ 화면·대화·공유 글자는 전부 suppText() 한 곳에서 뽑습니다.
   femaleOnly — 해치랩은 암컷용이라 '전부 먹었어요'·✅ 로 찍을 때 암컷에게만 붙습니다. */
const SUPPLEMENTS = [
  { key: 'probiotic', label: '유산균', re: /유산균|프로바이오/ },
  { key: 'calcium',   label: '칼슘',   re: /칼슘/ },
  { key: 'hatchlab',  label: '해치랩', re: /해치\s*랩|hatch\s*lab/i, femaleOnly: true },
];
/* 순서는 늘 SUPPLEMENTS 순서 · 모르는 key 는 버립니다. sel 을 주면 그 조건에 맞는 것만 */
const suppPick = (arr, sel) => SUPPLEMENTS.filter(x => (arr || []).indexOf(x.key) >= 0 && (!sel || sel(x)));
const suppNorm = (arr) => suppPick(arr).map(x => x.key);
/* "＋유산균·칼슘" — 없으면 빈 글자 */
const suppText = (d, lead = ' ＋') => { const l = suppPick(d && d.supplements).map(x => x.label); return l.length ? lead + l.join('·') : ''; };
/* 이 아이에게 실제로 붙일 첨가제 — 암컷용은 암컷에게만 */
const suppFor = (ind, keys) => suppPick(keys, x => !x.femaleOnly || ind.gender === 'female').map(x => x.key);
/* 급여 data 에 첨가제를 얹습니다 — 비면 칸을 지웁니다(옛 기록과 모양이 같게) */
const withSupp = (data, keys) => {
  const { supplements, ...out } = data;
  const k = suppNorm(keys);
  return k.length ? { ...out, supplements: k } : out;
};

/* v1.9.75 "영양제 언제 줬더라?" — 대표님 2026-12-02 (눈꽃알 영상)
   밥 주기 카드에 첨가제마다 마지막으로 먹은 날. 준 적 있는 것만, 암컷용은 암컷만.
   SUPP_WARN_DAYS 일 넘게 안 줬으면 빨간 글자 */
const SUPP_WARN_DAYS = 30;
const suppAgo = (d) => d <= 0 ? '오늘' : d === 1 ? '어제' : d + '일 전';
function suppLast(ind, byKey, today) {
  if (!byKey) return [];
  return SUPPLEMENTS.filter(x => (!x.femaleOnly || ind.gender === 'female') && byKey[x.key])
    .map(x => { const d = Math.max(0, Math.floor((new Date(today) - new Date(byKey[x.key])) / 86400000));
      return { key: x.key, label: x.label, days: d, warn: d > SUPP_WARN_DAYS }; });
}

/* 분양 상태 중 "내놓은" 상태 — KEEP과 함께 둘 수 없는 것들 */
const SALE_STATUS = ['available', 'reserved', 'sold'];

/* 분양가 입력 해석 — 기본은 만원, "원"이라고 쓰면 원 그대로.
   "15" "15만" "15만원" → 150000 / "150000원" "150,000원" → 150000 */
function parseMoney(text) {
  const s = String(text == null ? '' : text).replace(/,/g, '').replace(/\s/g, '');
  if (!s) return null;
  const m = s.match(/^(\d+(?:\.\d+)?)(만원|만|원)?$/);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!isFinite(n) || n < 0) return null;
  const unit = m[2];
  if (unit === '원') return Math.round(n);          // 원이라고 밝힌 경우만 원
  return Math.round(n * 10000);                     // 그 밖엔 만원
}
const wonText = w => (w || w === 0) ? Number(w).toLocaleString() + '원' : '';

/* 분양완료인데 분양가를 아직 안 적은 아이들 — 무료로 보낸 아이는 뺍니다 */
function soldMissingPrice(individuals) {
  const list = individuals || DB.getIndividuals();
  return list.filter(i => (i.status || 'own') === 'sold' && !i.isExternal
    && !salePriceOf(i) && !saleIsFree(i));
}
/* 무료로 보낸 아이인지 — 개체 표시 → 분양 기록 순으로 봅니다 */
function saleIsFree(ind) {
  if (!ind) return false;
  if (ind.saleFree) return true;
  return DB.getEventsFor(ind.id).some(e => e.type === 'distribution' && e.data && e.data.free
    && !Number(e.data.price || 0));
}
/* 화면에 보여줄 분양가 글자 — 값이 있으면 금액, 무료면 '무료', 아직 안 적었으면 빈 글자 */
function salePriceLabel(ind) {
  const w = salePriceOf(ind);
  if (w > 0) return wonText(w);
  return saleIsFree(ind) ? '무료' : '';
}
// 개체에 붙은 분양가(원). 개체 필드 → 분양 기록 순으로 찾습니다
function salePriceOf(ind) {
  if (!ind) return 0;
  const own = Number(ind.salePrice || 0);
  if (own > 0) return own;
  const ev = DB.getEventsFor(ind.id).filter(e => e.type === 'distribution' && e.data && Number(e.data.price) > 0)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  return ev ? Number(ev.data.price) : 0;
}

/* ── v1.9.13 입양자(데려간 사람) ──
   이름은 개체의 adopterName → 예전 분양 기록의 '분양처: OOO' 순으로 찾습니다.
   연락처는 목록 카드에서는 가운데를 가리고(010-****-5678), 전체 번호는 프로필(상세)에서만 보입니다.
   ★ 공유 한 장(publicSnapshot)은 필드를 골라 담으므로 입양자 정보는 나가지 않습니다. */
function phoneDigits(s) { return String(s || '').replace(/\D/g, ''); }
function phoneParts(s) {
  const d = phoneDigits(s);
  if (d.length < 9 || d.length > 11) return null;
  const head = d.startsWith('02') ? 2 : 3;
  const mid = d.slice(head, d.length - 4);
  if (mid.length < 3 || mid.length > 4) return null;
  return [d.slice(0, head), mid, d.slice(-4)];
}
function formatPhone(s) {
  const p = phoneParts(s);
  return p ? p.join('-') : String(s || '').trim();
}
function maskPhone(s) {
  const p = phoneParts(s);
  if (p) return [p[0], '*'.repeat(p[1].length), p[2]].join('-');
  const d = phoneDigits(s);
  return d.length >= 4 ? '****-' + d.slice(-4) : (d ? '****' : '');
}
function adopterOf(ind) {
  if (!ind) return { name: '', phone: '' };
  const name = String(ind.adopterName || '').trim() || saleInfo(ind).buyer;
  return { name, phone: formatPhone(ind.adopterPhone || '') };
}
/* 목록 카드 한 줄 — "입양자: 이름 · 010-****-1234" / 없으면 "입양자 미등록" */
function adopterLine(ind) {
  const a = adopterOf(ind);
  const parts = [a.name, a.phone ? maskPhone(a.phone) : ''].filter(Boolean);
  return parts.length ? '입양자: ' + parts.join(' · ') : '입양자 미등록';
}
/* 분양완료 카드의 분양가 한 줄 — 금액 / 무료 / 미입력 */
function soldPriceLine(ind) {
  const w = salePriceOf(ind);
  if (w > 0) return '분양가 ' + wonText(w);
  return saleIsFree(ind) ? '분양가 무료' : '분양가 미입력';
}

/* ── v1.9.14 가계부 [무지개다리] 칸 ──
   대표님: '떠남'·'폐사'는 말이 세다 → 가계부 칸에서는 '무지개다리'로 부릅니다.
   이 칸에는 실종·탈출로 빠진 아이도 함께 들어가므로, 그 아이는 '실종'으로 따로 적습니다.
   (저장값 status:'gone'·goneReason:'폐사' 와 '이상이 있어요'의 버튼 글자는 그대로입니다) */
const isMissingReason = (r) => /실종|탈출/.test(String(r || ''));
function goneDayOf(ind) { return (ind && (ind.goneDate || lastDeathDate(ind.id))) || ''; }
function goneBadge(ind) { return isMissingReason(ind && ind.goneReason) ? '실종' : '🌈 무지개다리'; }
function goneDayLine(ind) {
  const d = goneDayOf(ind);
  if (isMissingReason(ind && ind.goneReason)) return d ? `${fmtDate(d)} 실종` : '실종 · 날짜 미기록';
  return d ? `🌈 ${fmtDate(d)} 무지개다리` : '🌈 무지개다리 · 날짜 미기록';
}

/* ── 알 하나하나(클러치 안의 개별 알) ──
   겉보기 상태는 산란 직후 불빛을 비춰 보고 적습니다. 결과는 알마다 따로 남습니다. */
const EGG_LOOKS = ['정상', '크기 작음', '껍질 얇음', '금 갔음', '함몰', '곰팡이'];
const EGG_PROBLEMS = ['곰팡이', '함몰·건조', '깨짐', '중도 폐사', '기타'];
const EGG_STATE = {
  pending:   { label: '대기',   color: 'var(--accent2)' },
  hatched:   { label: '부화',   color: '#2E7D46' },
  infertile: { label: '무정란', color: '#8A8177' },
  problem:   { label: '문제',   color: '#C87F2F' },
};

/* 산란 기록 하나를 알 개수만큼의 줄로 펴 줍니다.
   ★ 저장된 게 없으면 그 자리에서 만들어 냅니다(예전 기록도 그대로 보이게):
     - 부화한 클러치면 부화 마릿수만큼 '부화', 나머지는 '대기'
     - '무정' 표시가 있으면 전부 '무정란'
   손대기 전에는 저장하지 않으므로 옛 기록이 마음대로 바뀌지 않습니다. */
/* ★ 한 클러치에서 알이 하루이틀 차이로 따로 나오는 일이 흔합니다.
     그래서 부화 기록은 산란 하나에 **여러 건** 붙을 수 있습니다 (opt.hatches).
     먼저 나온 기록부터 알을 하나씩 채우고, 알마다 그 날짜를 적어둡니다. */
function eggUnitsOf(ev, opt) {
  const o = opt || {};
  const d = (ev && ev.data) || {};
  const n = Math.max(1, parseInt(d.eggCount || 0, 10) || 1);
  const saved = Array.isArray(d.eggUnits) ? d.eggUnits : null;
  const out = [];
  const hs = (Array.isArray(o.hatches) && o.hatches.length) ? o.hatches : (o.hatched ? [o.hatched] : []);
  // 부화한 알 자리마다 "언제 나왔는지"를 깔아둡니다
  const hatchDates = [];
  hs.forEach(h => {
    // 마릿수를 안 적어둔 옛 기록은, 그 기록 하나뿐일 때만 알 전체가 나온 것으로 봅니다
    const c = Math.max(1, parseInt((h.data && h.data.count) || 0, 10) || (hs.length === 1 ? n : 1));
    for (let k = 0; k < c; k++) hatchDates.push(h.date);
  });
  for (let i = 0; i < n; i++) {
    if (saved && saved[i]) { out.push({ look: '', status: 'pending', reason: '', note: '', date: '', ...saved[i] }); continue; }
    let status = 'pending', date = '';
    if (o.infertile) status = 'infertile';
    else if (i < hatchDates.length) { status = 'hatched'; date = hatchDates[i]; }
    out.push({ look: '', status, reason: '', note: '', date });
  }
  /* v1.9.15 — 부화 기록이 말하는 마릿수보다 '부화' 알이 적으면, 남은 대기 알을 부화로 맞춰 보여줍니다.
     (제보 2026-10-03: 해칭 기록을 2마리로 고쳐도 알별 기록은 1개 대기로 남아 있었습니다.
      알별로 한 번 손댄 기록은 저장된 값만 보고 부화 기록을 다시 보지 않았기 때문입니다.)
     ★ 늘리기만 합니다. 줄이는 건 기록을 고치거나 지울 때 EGG 가 저장값까지 맞춥니다. */
  if (saved && !o.infertile) {
    const used = out.filter(u => u.status === 'hatched').map(u => u.date);
    const left = hatchDates.slice();
    used.forEach(d => { const k = left.indexOf(d); if (k >= 0) left.splice(k, 1); else left.pop(); });
    let need = hatchDates.length - used.length;
    for (let i = 0; i < out.length && need > 0; i++) {
      if (out[i].status !== 'pending') continue;
      out[i] = { ...out[i], status: 'hatched', date: left.shift() || hatchDates[hatchDates.length - 1] || '' };
      need--;
    }
  }
  return out;
}

/* 개체 이상 기록 — 대화·프로필 어느 쪽에서 적어도 같은 항목을 씁니다 */
/* 해칭 베이비 이름 규칙 — 두 가지뿐입니다.
   ★ v1.5에서 'off'(자동 등록 안 함)를 없앴습니다.
     '물어보기'와 하는 일이 같아서 고를 이유가 없었습니다.
     예전에 'off'로 저장해 두신 분은 '물어보기'로 봅니다. */
const BABY_NAMING = [
  ['combo', '부모 이름 조합 — 크순이×크한이 → 순한1호, 순한2호'],
  ['ask',   '해칭 때마다 이름 물어보기'],
];
const BABY_NAMING_DEFAULT = 'combo';
const babyNamingMode = (settings) => {
  const v = (settings || DB.getSettings() || {}).babyNaming;
  return v === 'ask' || v === 'off' ? 'ask' : BABY_NAMING_DEFAULT;
};

const HEALTH_ISSUES = ['거식', '탈피부전', '꼬리 자절', '외상', '설사', '에그바인딩', '폐사', '실종·탈출', '기타'];

/* ★ 이 이상을 적으면 목록에서도 조용히 빠집니다 (곁을 떠난 것).
   v1.5부터 "🌈 곁을 떠났어요" 버튼을 따로 두지 않습니다 —
   죽은 걸 큰 버튼으로 자랑하듯 띄울 일이 아니고, 분양은 어차피 '분양완료'가 처리합니다.
   판단은 여기 한 곳에서만 합니다. */
const GONE_ISSUES = ['폐사', '실종·탈출'];
const isGoneIssue = (issue) => GONE_ISSUES.indexOf(String(issue || '').trim()) >= 0;

/* ── 가계부 ──
   수입은 분양 기록에서 저절로 생깁니다(두 번 적지 않게).
   지출과 분양 외 수입만 직접 적습니다. */
const EXPENSE_CATS = ['사료·먹이', '용품', '개체 구입', '전기·난방', '택배·포장', '병원', '기타'];
const INCOME_CATS = ['분양', '용품 판매', '기타'];

/* 가계부에 올릴 줄 만들기 —
   ★ 분양 수입은 분양 기록에서 그대로 가져옵니다. 따로 또 적지 않습니다(두 번 적히지 않게).
   분양가를 아직 안 적은 건은 넣지 않고, 무료 분양은 0원 수입으로 남깁니다. */
function ledgerRows(events, individuals) {
  const evs = events || DB.getEvents();
  const inds = individuals || DB.getIndividuals();
  const byId = {}; inds.forEach(i => { byId[i.id] = i; });
  const rows = [];
  evs.forEach(e => {
    if (e.type === 'distribution') {
      const won = Number((e.data && e.data.price) || 0);
      const free = !!(e.data && e.data.free);
      if (!won && !free) return;
      const nm = (byId[e.individualId] || {}).name || '개체';
      rows.push({ id: 'S:' + e.id, date: e.date, flow: 'in', category: '분양', amount: won,
                  label: nm + ' 분양' + (free ? ' (무료)' : ''), auto: true,
                  indId: e.individualId, ref: e.id });
    } else if (e.type === 'memo') {
      /* 엑셀에서 가져온 "입양가 30만원" 메모 = 그 아이를 데려오는 데 쓴 돈.
         날짜가 없어서(시트에 입양일이 없었음) '이전 기록'으로 따로 묶습니다 —
         월별·연별 칸은 흔들지 않고, 전체 합계와 개체 손익에는 들어갑니다. */
      const n0 = (e.data && e.data.notes) || '';
      const mm = n0.match(/입양가\s*([\d.]+)\s*만\s*원/);
      if (!mm) return;
      const won2 = Math.round(parseFloat(mm[1]) * 10000);
      if (!won2) return;
      const nm2 = (byId[e.individualId] || {}).name || '개체';
      const src = (n0.match(/입양처\s*:\s*([^·]+)/) || [])[1];
      /* v1.8 — 엑셀 가져오기에서 입양일까지 알려준 메모(dated)는 그 날짜 그대로 달·해 칸에 넣습니다 */
      rows.push({ id: 'B:' + e.id, date: e.date, flow: 'out', category: '개체 구입', amount: won2,
                  label: nm2 + ' 입양' + (src ? ' · ' + src.trim() : ''), auto: true, opening: !(e.data && e.data.dated),
                  indId: e.individualId, ref: e.id });
    } else if (e.type === 'ledger') {
      const d = e.data || {};
      rows.push({ id: e.id, date: e.date, flow: d.flow === 'in' ? 'in' : 'out',
                  category: d.category || '기타', amount: Number(d.amount || 0),
                  label: d.notes || '', auto: false, indId: d.indId || null, ref: e.id });
    }
  });
  rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return rows;
}

/* ══ 대화로 가계부 적기·물어보기 ══
   돈 이야기는 개체가 아니라 가계부로 갑니다.
   ⚠️ 분양 이야기는 여기서 잡지 않습니다 — 분양가를 적으면 수입이 자동으로 생기므로 두 번 적히면 안 됩니다. */
const LEDGER_OUT = /샀|구입|구매|주문|결제|지출|썼어|썼다|썼고|쓴\s*돈|냈어|냈다|납부|지불|들었어|나갔어|데려왔|들여왔|영입|입양했/;
const LEDGER_IN  = /팔았|팔림|판매|입금|받았어|벌었|수입\s*(생겼|났|들어)|들어왔어/;
const LEDGER_CAT = [
  [/사료|먹이|판게아|레파시|슈퍼푸드|슈푸|슬러리|CGD|귀뚜라미|귀뚤|밀웜|슈퍼웜|두비아|레드런|충식/i, '사료·먹이'],
  [/개체|입양|분양\s*받|데려왔|영입|들여왔/, '개체 구입'],
  [/전기|난방|히터|온조기|보온|전기세|전기요금|관리비/, '전기·난방'],
  [/택배|포장|배송|운송|퀵|박스|아이스팩|핫팩/, '택배·포장'],
  [/병원|진료|수의사|약값|치료/, '병원'],
  [/용품|사육장|케이지|렉|바닥재|은신처|핀셋|먹이컵|온습도계|분무기|화분|유목/, '용품'],
];
function extractLedger(text) {
  const t = String(text || '');
  if (/분양/.test(t) && !/분양\s*받|분양\s*샵|분양가/.test(t)) return null;   // 분양 수입은 자동 생성
  const isOut = LEDGER_OUT.test(t), isIn = LEDGER_IN.test(t);
  if (!isOut && !isIn) return null;
  // 금액 — "3만원" / "30000원" / "3만"
  let won = 0;
  let m = t.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
  if (m) won = Math.round(parseFloat(m[1]) * 10000);
  else if ((m = t.match(/(\d[\d,]*)\s*원/))) won = parseInt(m[1].replace(/,/g, ''), 10);
  if (!won || !isFinite(won)) return null;
  const flow = isOut && !isIn ? 'out' : isIn && !isOut ? 'in' : 'out';
  let category = flow === 'in' ? '기타' : '기타';
  if (flow === 'out') {
    const hit = LEDGER_CAT.find(([re]) => re.test(t));
    if (hit) category = hit[1];
  } else if (/용품|물건|중고/.test(t)) category = '용품 판매';
  const notes = t.replace(/\s+/g, ' ').trim().slice(0, 40);
  return { date: explicitDate(t) || todayStr(), data: { flow, category, amount: won, notes, indId: null } };
}

/* v1.9.63 "초초 몇 마리야?" · "초초 관련 몇 마리" · "모프별 몇 마리" · "암컷 몇 마리" (대표님 2026-11-13)
   이름 없이 마릿수를 물으면 곁에 있는 아이(분양·떠난 아이 빼고)를 셉니다.
   모프 말은 등록된 아이들의 모프 글자에 '들어 있는지'로 봅니다 — "초초"면 헷초초·50헷초초릴리까지 다 잡고, 모프별로 나눠 보여드립니다. */
const HERD_COUNT_RE = /몇\s*마리|마릿수|몇\s*개체|몇\s*명/;
const HERD_STOP = new Set(['나','내','난','너','우리','저','제','지금','현재','총','전체','전부','다','모두','합쳐서','통틀어','키우는','키우고','가진','가지고','갖고','있는','있어','있니','있지','있나','있음','있냐','있어요','있을까','있는지','있었지','돼','되','야','이야','관련','관련된','개체','아이','친구','모프','중','중에','에서','알려','알려줘','보여줘','세어줘','세줘','줘','암컷','수컷','숫컷','암놈','수놈','숫놈','미구분','성별','각각','따로','별로','모프별','무슨','어떤','뭐','혹시','그럼','그러면','요즘','곁에','남은','살아있는','기준','몇','마리']);
const herdNorm = (x) => String(x || '').replace(/\s+/g, '').toLowerCase().replace(/het/g, '헷');
function herdTokenClean(w) {
  let t = String(w || '').replace(/[^가-힣A-Za-z0-9%]/g, '');
  for (let k = 0; k < 4; k++) {
    const n = t.replace(/(?:이랑|랑|하고|이나|들이|들은|들|인애들|인애|인|애들|애|이는|는|은|이가|가|을|를|도|만|관련된|관련|계열|짜리|들어간|섞인|모프)$/, '');
    if (n === t || !n) break;
    t = n;
  }
  return t;
}
function answerHerdQuery(text, all) {
  const t = String(text || '').trim();
  if (!HERD_COUNT_RE.test(t)) return null;
  // 새끼·부화·산란·분양은 그쪽 물음이 따로 있습니다
  if (/새끼|자식|애기|아기|베이비|해츨링|나왔|태어|부화|해칭|산란|낳|알\s*(?:몇|개)|분양|판매|팔았|팔린|예약|메이팅|붙였|교배/.test(t)) return null;
  const inds = all || DB.getIndividuals();
  if (findNamesInText(t, inds).length) return null;            // 이름이 있으면 그 아이 물음
  const gender = /암컷|암놈/.test(t) ? 'female' : /수컷|숫컷|수놈|숫놈/.test(t) ? 'male' : /미구분/.test(t) ? 'unknown' : null;
  const home = inds.filter(i => !isAway(i));
  const morphPool = [...new Set(inds.map(i => herdNorm(i.morph)).filter(Boolean))];
  const known = (w) => w.length >= 2 && (morphPool.some(m => m.includes(w)) || MORPH_WORDS.some(m => herdNorm(m) === w));
  const rest = t.replace(/[?？!！.,~]/g, ' ').replace(/몇\s*마리[가-힣]*|마릿수[가-힣]*|몇\s*개체[가-힣]*|몇\s*명[가-힣]*/g, ' ');
  const keys = [], unknown = [];
  rest.split(/\s+/).forEach(w => {
    const c = herdTokenClean(w);
    if (!c || HERD_STOP.has(c) || HERD_STOP.has(w)) return;
    const n = herdNorm(c);
    if (known(n)) { if (!keys.includes(n)) keys.push(n); }
    else if (n.length >= 2 && !/^\d+$/.test(n)) unknown.push(c);
  });
  const byMorphAsk = /모프\s*별|무슨\s*모프|어떤\s*모프|모프\s*(?:가|는|들)?\s*(?:각각|별로|몇)/.test(t);
  const gLine = (l) => {
    const f = l.filter(i => i.gender === 'female').length, m = l.filter(i => i.gender === 'male').length, u = l.length - f - m;
    return [f && `암 ${f}`, m && `수 ${m}`, u && `미구분 ${u}`].filter(Boolean).join(' · ');
  };
  const groupLines = (l, withNames) => {
    const g = {};
    l.forEach(i => { const k = (i.morph || '').trim() || '모프 미입력'; (g[k] = g[k] || []).push(i); });
    const none = (k) => k === '모프 미입력' ? 1 : 0;
    return Object.entries(g).sort((a, b) => none(a[0]) - none(b[0]) || b[1].length - a[1].length || a[0].localeCompare(b[0], 'ko'))
      .map(([k, v]) => `· ${k} ${v.length}마리` + (withNames ? ` — ${v.map(i => i.name).sort((a, b) => a.localeCompare(b, 'ko')).join(', ')}` : ''));
  };
  const gWord = gender === 'female' ? '암컷 ' : gender === 'male' ? '수컷 ' : gender === 'unknown' ? '미구분 ' : '';
  const pickG = (l) => gender ? l.filter(i => (gender === 'unknown' ? (i.gender !== 'female' && i.gender !== 'male') : i.gender === gender)) : l;
  const awayNote = (l) => l.length ? `\n(분양 간·떠난 아이 ${l.length}마리는 뺐어요)` : '';

  if (!keys.length && unknown.length) {
    const top = [...new Set(home.map(i => (i.morph || '').trim()).filter(Boolean))].slice(0, 6);
    return `'${unknown.join(' ')}' 들어간 모프는 등록된 아이 중에 없어요 🦎` + (top.length ? `\n지금 있는 모프: ${top.join(' · ')}${top.length >= 6 ? ' …' : ''}` : '');
  }
  if (!keys.length) {
    const l = pickG(home);
    if (!l.length) return `${gWord ? gWord.trim() + '는' : '곁에 있는 아이는'} 아직 없어요 🦎`;
    const head = `🦎 지금 곁에 있는 ${gWord}아이는 ${l.length}마리예요.` + (gender ? '' : `\n${gLine(l)}`);
    return byMorphAsk ? `${head}\n\n모프별로는요\n${groupLines(l, false).join('\n')}` : `${head}\n모프별로 보시려면 "모프별 몇 마리야?"라고 물어보세요.`;
  }
  const each = keys.length >= 2 && /각각|따로|별로/.test(t);
  const hit = (i, ks) => ks.every(k => herdNorm(i.morph).includes(k));
  const label = (ks) => ks.join('·');
  const one = (ks) => {
    const l = pickG(home.filter(i => hit(i, ks)));
    const away = pickG(inds.filter(i => isAway(i) && hit(i, ks)));
    if (!l.length) return `${label(ks)} 들어간 ${gWord}아이는 지금 곁에 없어요 🦎${awayNote(away)}`;
    const lines = groupLines(l, l.length <= 12);
    return `🦎 ${label(ks)} 들어간 ${gWord}아이는 ${l.length}마리예요.` + (gender ? '' : ` (${gLine(l)})`)
      + (lines.length > 1 || l.length <= 12 ? `\n${lines.join('\n')}` : '') + awayNote(away);
  };
  return each ? keys.map(k => one([k])).join('\n\n') : one(keys);
}

/* "이번 달 얼마 썼어?" 같은 물음에 답합니다 */
function answerLedgerQuery(text) {
  const t = String(text || '');
  const money = /얼마|수입|지출|순익|수익|가계부|벌었|썼|쓴\s*돈|남았/.test(t);
  if (!money) return null;
  const asks = /얼마|알려\s*줘|보여\s*줘|알려줄래|보여줄래|되지|돼|\?|？/.test(t) || /가계부/.test(t);
  if (!asks) return null;
  const rows = ledgerRows();
  if (!rows.length) return '아직 가계부에 적힌 게 없어요 💰\n"사료 3만원 샀어"처럼 말씀하시면 바로 담아둘게요.';
  const live = rows.filter(r => !r.opening);   // 날짜가 없는 이전 기록(입양가)은 달·해 계산에서 뺍니다
  const now = todayStr();
  const thisMonth = monthKeyOf(now), thisYear = yearKeyOf(now);
  const d = new Date(now); d.setMonth(d.getMonth() - 1);
  const lastMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  let label, sel;
  if (/전체|총|누적|지금까지|다\s*합|통틀어/.test(t)) { label = '전체 기간'; sel = rows; }
  else if (/작년|지난해/.test(t)) { const y = String(Number(thisYear) - 1); label = `${y}년`; sel = live.filter(r => yearKeyOf(r.date) === y); }
  else if (/올해|금년|올\s*한\s*해/.test(t)) { label = `${thisYear}년`; sel = live.filter(r => yearKeyOf(r.date) === thisYear); }
  else if (/지난\s*달|저번\s*달|전달/.test(t)) { label = `${Number(lastMonth.slice(5))}월`; sel = live.filter(r => monthKeyOf(r.date) === lastMonth); }
  else { label = `${Number(thisMonth.slice(5))}월`; sel = live.filter(r => monthKeyOf(r.date) === thisMonth); }
  const g = ledgerSum(sel);
  if (!g.count) return `${label}에는 오간 돈이 없어요 💰`;
  const only = /지출|썼|쓴\s*돈|나갔/.test(t) && !/수입|벌|순익|수익/.test(t) ? 'out'
             : /수입|벌|들어왔/.test(t) && !/지출|썼|쓴\s*돈/.test(t) ? 'in'
             : /순익|수익|남았|남은/.test(t) ? 'net' : 'all';
  if (only === 'out') {
    const top = {};
    sel.filter(r => r.flow === 'out').forEach(r => { top[r.category] = (top[r.category] || 0) + r.amount; });
    const list = Object.entries(top).sort((a, b) => b[1] - a[1]).slice(0, 3)
      .map(([k, v]) => `${k} ${v.toLocaleString()}`).join(' · ');
    return `${label} 지출은 ${g.expense.toLocaleString()}원이에요 💸${list ? `\n${list}` : ''}`;
  }
  if (only === 'in') return `${label} 수입은 ${g.income.toLocaleString()}원이에요 💰`;
  if (only === 'net') return `${label} 순익은 ${g.net >= 0 ? '+' : ''}${g.net.toLocaleString()}원이에요${g.net >= 0 ? ' 🙂' : ' 😥'}\n수입 ${g.income.toLocaleString()} · 지출 ${g.expense.toLocaleString()}`;
  return `${label} 가계부예요 💰\n· 수입 ${g.income.toLocaleString()}원\n· 지출 ${g.expense.toLocaleString()}원\n· 남은 것 ${g.net >= 0 ? '+' : ''}${g.net.toLocaleString()}원`;
}
const monthKeyOf = iso => String(iso || '').slice(0, 7);
const yearKeyOf = iso => String(iso || '').slice(0, 4);
function ledgerSum(rows) {
  let income = 0, expense = 0;
  rows.forEach(r => { if (r.flow === 'in') income += r.amount; else expense += r.amount; });
  return { income, expense, net: income - expense, count: rows.length };
}
/* 이 아이에게 들어간 돈 — 엑셀에서 가져온 입양가 + 가계부에서 개체를 지정한 지출.
   판정을 한 곳(ledgerRows)에서만 하도록 그 결과를 그대로 씁니다. */
function costOfIndividual(id, events) {
  return ledgerRows(events).filter(r => r.flow === 'out' && r.indId === id)
    .reduce((a, r) => a + r.amount, 0);
}
/* 개체 손익 = 분양가 − 그 아이에게 쓴 돈. 분양 전이면 아직 계산하지 않습니다 */
function profitOfIndividual(ind, events) {
  if (!ind) return null;
  const sold = (ind.status || 'own') === 'sold';
  const cost = costOfIndividual(ind.id, events);
  const got = salePriceOf(ind);
  if (!sold && !cost) return null;
  return { sold, cost, got, net: got - cost };
}

/* 목록 정렬 — 지금까지는 등록순 고정이었습니다 */
const SORTS = {
  recent:   { label: '최근 기록순', fn: (a, b) => (lastTouch(b) || '').localeCompare(lastTouch(a) || '') },
  name:     { label: '이름순',     fn: (a, b) => (a.name || '').localeCompare(b.name || '', 'ko') },
  young:    { label: '어린 순',    fn: (a, b) => (b.hatchDate || '0').localeCompare(a.hatchDate || '0') },
  added:    { label: '등록순',     fn: () => 0 },
};
const SORT_DEFAULT = 'added';
function lastTouch(ind) {
  const evs = DB.getEventsFor(ind.id);
  let best = '';
  evs.forEach(e => { const d = e.date || ''; if (d > best) best = d; });
  return best || ind.hatchDate || '';
}
// 정렬 적용 — 즐겨찾기·KEEP은 항상 위로 올립니다
function sortList(list, key, pinTop) {
  const s = SORTS[key] || SORTS[SORT_DEFAULT];
  const rank = i => (pinTop === false ? 0 : ((i.favorite ? -2 : 0) + (i.keep ? -1 : 0)));
  return [...list].map((v, i) => [v, i]).sort((x, y) => {
    const r = rank(x[0]) - rank(y[0]);
    if (r) return r;
    const c = s.fn(x[0], y[0]);
    if (c) return c;
    return x[1] - y[1];              // 같으면 원래 순서 유지
  }).map(p => p[0]);
}

/* 캘린더에 띄울 종류 — 날짜가 의미 있는 "일정"만.
   메모·사진·성장(무게)·탈피는 개체 프로필의 활동 기록에서 봅니다. */
const CALENDAR_TYPES = ['mating', 'laying', 'hatching', 'feeding', 'health'];

// 예정일 자동 계산 기준 (일)
const LAYING_AFTER_MATING = 30;   // 메이팅 → 산란 예정
const LAYING_INTERVAL = 30;       // 산란 → 다음 산란 (보통 3~5주 간격)

/* 인큐베이팅 온도 → 부화까지 걸리는 날수
   크레스티드 게코는 22~26°C에서 60~90일. 온도가 낮을수록 길어집니다.
   22°C=90일 · 24°C=75일 · 26°C=60일 (1도당 약 7.5일)
   28°C를 넘으면 알이 상할 수 있어 상한을 둡니다. */
const INCUBATE_MIN = 18, INCUBATE_MAX = 28, INCUBATE_DEFAULT = 24;
function hatchDays(temp) {
  const t = Math.min(INCUBATE_MAX, Math.max(INCUBATE_MIN, Number(temp) || INCUBATE_DEFAULT));
  return Math.min(130, Math.max(50, Math.round(90 - (t - 22) * 7.5)));
}
function incubateTemp() {
  const v = Number((DB.getSettings() || {}).incubateTemp);
  return v >= INCUBATE_MIN && v <= INCUBATE_MAX ? v : INCUBATE_DEFAULT;
}
const hatchDaysNow = () => hatchDays(incubateTemp());
// 산란일 + 부화일수 = 부화 예정일 (온도로만 계산한 기본값 — 학습값은 clutchRows 가 씁니다)
const hatchETA = (layDate) => localISO(new Date(new Date(layDate).getTime() + hatchDaysNow() * 86400000));
const addDaysISO = (iso, n) => localISO(new Date(new Date(iso).getTime() + n * 86400000));

/* ══ 부화 기간 학습 (v1.9) ══
   "무조건 75일"이 아니라, 우리 집 인큐에서 실제로 며칠 만에 나왔는지를 보고 예정일을 잡습니다.
     ① 그 엄마의 알이 실제로 부화한 기록이 2번 이상 → 그 엄마 평균
     ② 아니면 우리 집 전체 부화 기록이 2번 이상 → 우리 집 평균
     ③ 그것도 없으면 → 인큐 온도로 계산(24°C 75일)
   ★ "평균"은 중앙값입니다 — 한 번 늦게 나온 알에 예정일이 끌려가지 않게.
   ★ v1.9.32 (대표님 2026-10-21) 온도를 바꿔도 배운 것을 버리지 않습니다.
     기록마다 "그때 온도 계산보다 며칠 빠르게/늦게 나왔나(off)"를 배워, 지금 온도 계산에 그 차이를 더합니다.
     예) 24°C 계산 75일인데 실제 70일(-5) → 26°C 로 바꾸면 60-5 = 55일.
     그때 온도는 incubateTempLog(바꿀 때마다 적음)로 압니다. 기록 전 옛날 온도를 모르는 알은 셈에서 뺍니다.
   ★ 산란→부화 40~130일만 셉니다. 그 밖은 잘못 이어진 기록으로 봅니다.
   산란 예정일의 layingForecasts 와 같은 방식입니다. */
const HATCH_LEARN_MIN = 2;
/* 그날 인큐 온도 — 모르면 null (학습에서 뺍니다) */
function incubateTempOn(day) {
  const s = DB.getSettings() || {};
  let hit = null;
  (Array.isArray(s.incubateTempLog) ? s.incubateTempLog : []).forEach(x => {
    if ((x.from || '') <= day && (!hit || (x.from || '') >= (hit.from || ''))) hit = x;
  });
  if (hit) return Number(hit.temp) || INCUBATE_DEFAULT;
  return !s.incubateTempAt || day >= s.incubateTempAt ? incubateTemp() : null;
}
/* 온도 바꾸기 — 설정 화면·대화 둘 다 여기로. 바꾸기 전 온도를 잃지 않게 기록에 남깁니다 */
function tempPatch(s, v) {
  const t = todayStr();
  let log = Array.isArray(s.incubateTempLog) ? s.incubateTempLog.slice() : [];
  if (!log.length) log.push({ from: s.incubateTempAt || '', temp: incubateTemp() });
  log = log.filter(x => x.from !== t).concat({ from: t, temp: Number(v) }).slice(-30);
  return { incubateTemp: Number(v), incubateTempAt: t, incubateTempLog: log };
}
function hatchLearn(samples) {
  const cur = incubateTemp(), base = hatchDaysNow();
  const ok = samples.map(x => { const t = incubateTempOn(x.lay); return t == null ? null : { ...x, off: x.days - hatchDays(t), adj: t !== cur }; })
    .filter(x => x && x.days >= 40 && x.days <= 130);
  const mid = (arr) => {
    const a = [...arr].sort((x, y) => x - y), m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
  };
  const fit = (l) => Math.min(130, Math.max(40, base + mid(l.map(x => x.off))));
  const tag = (l) => l.some(x => x.adj) ? ` (${cur}°C로 맞춤)` : '';
  const byMom = {};
  ok.forEach(x => { (byMom[x.mom] = byMom[x.mom] || []).push(x); });
  const plan = (momId, momName) => {
    const own = byMom[momId] || [];
    if (own.length >= HATCH_LEARN_MIN) return { days: fit(own), basis: `${momName} 실제 부화 ${own.length}회 평균${tag(own)}`, learned: 'mom', n: own.length };
    if (ok.length >= HATCH_LEARN_MIN) return { days: fit(ok), basis: `우리 집 실제 부화 ${ok.length}회 평균${tag(ok)}`, learned: 'home', n: ok.length };
    return { days: base, basis: `인큐 ${cur}°C 기준`, learned: '', n: 0 };
  };
  plan.home = ok.length >= HATCH_LEARN_MIN ? { days: fit(ok), n: ok.length } : null;
  return plan;
}

/* ── 알(클러치) 목록을 한 곳에서 계산합니다 ──
   산란 기록마다 엄마·아빠·이 짝의 몇 차 산란인지·부화 예정일·상태를 붙여 돌려줍니다.
   ★ 부화 예정일은 저장하지 않고 "늘 지금 온도로" 다시 계산합니다.
     그래서 설정에서 인큐 온도를 바꾸면 산란기록·알림·캘린더가 한꺼번에 따라 바뀝니다.
   결과는 산란일 오래된 순입니다(몇 차인지 세려면 이 순서여야 합니다). */
/* v1.9.49 이름으로만 적힌 아빠(엑셀 가져오기 등)를 등록된 수컷과 잇습니다 — 같은 이름이 딱 하나일 때만(대표님 2026-11-03 제보 "안1호")
   ★ 아빠를 찾는 곳마다 아이디만 보던 것이 같은 종류의 오류를 냈습니다. 찾는 곳은 전부 이 함수를 거칩니다. */
function sireByName(name, inds) {
  const n = String(name || '').trim();
  if (!n) return null;
  const hit = (inds || DB.getIndividuals()).filter(i => i.name === n && i.gender !== 'female');
  return hit.length === 1 ? hit[0] : null;
}
function clutchRows(individuals, events) {
  const inds = individuals || DB.getIndividuals();
  const evs = events || DB.getEvents();
  const byId = {}; inds.forEach(i => { byId[i.id] = i; });
  const matings = evs.filter(e => e.type === 'mating').sort((a, b) => (a.date < b.date ? 1 : -1));
  const hatchings = evs.filter(e => e.type === 'hatching');
  const lays = evs.filter(e => e.type === 'laying').sort((a, b) => (a.date > b.date ? 1 : -1));

  /* ── 부화 기록·아기를 산란에 "하나씩만" 배정합니다 ──
     예전에는 같은 부화 기록이 1차·2차에 동시에 붙어서
     같은 아기가 두 번 나오고 뒤쪽 클러치는 비어 보였습니다. */
  /* ★ 산란 하나에 부화 기록이 **여러 건** 붙습니다 (알이 하루이틀 차이로 나오니까요).
     hatchList[산란id] = [부화기록, …] 이 판단의 원본이고, hatchOf 는 그 중 첫 건입니다. */
  const usedH = new Set(), hatchList = {}, hatchOf = {};
  const addH = (layId, h) => { (hatchList[layId] = hatchList[layId] || []).push(h); usedH.add(h.id); };
  // (1) layingId로 직접 연결된 것이 최우선 — 같은 알에 여러 번 붙어도 전부 가져갑니다
  lays.forEach(e => {
    hatchings.forEach(x => {
      if (x.data && x.data.layingId === e.id && !usedH.has(x.id)) addH(e.id, x);
    });
  });
  // (2) 연결이 없는 예전 기록은 오래된 산란부터 가장 이른 부화를 가져갑니다 (한 건만)
  lays.forEach(e => {
    if ((hatchList[e.id] || []).length) return;
    const eta = hatchETA(e.date);
    const cand = hatchings
      .filter(h => !usedH.has(h.id) && !(h.data && h.data.layingId)
        && h.individualId === e.individualId && h.date >= e.date
        && Math.abs((new Date(h.date) - new Date(eta)) / 86400000) <= 45)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    if (cand[0]) addH(e.id, cand[0]);
  });
  Object.keys(hatchList).forEach(k => {
    hatchList[k].sort((a, b) => (a.date < b.date ? -1 : 1));
    hatchOf[k] = hatchList[k][0];
  });

  const usedB = new Set(), babiesOf = {};
  const kidsOfMom = {};
  inds.forEach(i => {
    if (!i.damId || !i.hatchDate) return;
    (kidsOfMom[i.damId] = kidsOfMom[i.damId] || []).push(i);
  });
  Object.values(kidsOfMom).forEach(list => list.sort((a, b) => (a.createdAt || '') < (b.createdAt || '') ? -1 : 1));
  const hatchSamples = [];   // v1.9 — 실제로 며칠 만에 나왔는지 (부화 기간 학습)
  lays.forEach(e => {
    const kids = kidsOfMom[e.individualId] || [];
    const hs = hatchList[e.id] || [];
    let days = hs.map(h => h.date);   // ★ 나눠 나온 날이 여러 날일 수 있습니다
    if (!days.length) {
      // 부화 기록은 없는데 아기만 등록된 경우 — 예정일 근처에 태어난 아이를 찾아 붙입니다
      const eta = hatchETA(e.date);
      const near = kids.filter(i => !usedB.has(i.id) && i.hatchDate >= e.date
        && Math.abs((new Date(i.hatchDate) - new Date(eta)) / 86400000) <= 45)
        .sort((a, b) => (a.hatchDate < b.hatchDate ? -1 : 1));
      days = near.length ? [near[0].hatchDate] : [];
    }
    if (!days.length) { babiesOf[e.id] = []; return; }
    {
      const first = [...days].sort()[0];
      hatchSamples.push({ mom: e.individualId, lay: e.date, days: Math.round((new Date(first) - new Date(e.date)) / 86400000) });
    }
    let list = kids.filter(i => !usedB.has(i.id) && days.indexOf(i.hatchDate) >= 0)
      .sort((a, b) => (a.hatchDate < b.hatchDate ? -1 : 1));
    const cap = hs.reduce((a, h) => a + (parseInt((h.data && h.data.count) || 0, 10) || 0), 0);
    if (cap > 0 && list.length > cap) list = list.slice(0, cap);
    list.forEach(i => usedB.add(i.id));
    babiesOf[e.id] = list;
  });

  const seq = {};
  const hatchPlan = hatchLearn(hatchSamples);
  clutchRows.home = hatchPlan.home;   // 설정 화면의 "우리 집 실제 부화 평균" 표시용 (마지막 계산값)
  clutchRows.plan = hatchPlan;        // v1.9.32 저장 확인 화면의 "산란일 +N일"용
  return lays.map(e => {
    const mom = byId[e.individualId] || null;
    const momName = mom ? mom.name : '(삭제된 개체)';
    const m = matings.find(x => x.individualId === e.individualId && x.date <= e.date);
    const dadId0 = (e.data && e.data.sireId) || (m && m.data && m.data.partnerId) || null;
    const dadTxt = (e.data && e.data.sireName) || (m && m.data && m.data.partnerName) || '';
    const dad = byId[dadId0] || (!dadId0 && dadTxt ? sireByName(dadTxt, inds) : null);
    const dadId = dad ? dad.id : dadId0;
    const dadName = (dad && dad.name) || dadTxt || null;
    const pairKey = e.individualId + '|' + (dadName || '?');
    seq[pairKey] = (seq[pairKey] || 0) + 1;
    const nth = seq[pairKey];
    const pairName = momName + (dadName ? ' × ' + dadName : '');
    const notes = (e.data && e.data.notes) || '';
    // v1.9.30 알 개수는 숫자로 — 대화로 적은 건 글자("2")로 들어와, 더하면 12+"2" → "122" 처럼 이어 붙던 것
    const eggs = parseInt(e.data && e.data.eggCount, 10) || 0;
    const hp = hatchPlan(e.individualId, momName);
    const etaISO = addDaysISO(e.date, hp.days);
    const d = daysUntil(etaISO);
    const infertile = /무정/.test(notes);
    const hatched = hatchOf[e.id] || null;
    const hatches = hatchList[e.id] || [];
    const babies = babiesOf[e.id] || [];
    /* 알 하나하나의 결과도 여기서 한 번만 정합니다 (화면마다 답이 달라지지 않도록) */
    const units = eggUnitsOf(e, { hatched, hatches, infertile });
    const nProblem = units.filter(u => u.status === 'problem').length;
    const nPending = units.filter(u => u.status === 'pending').length;
    const allDone = nPending === 0;
    let state = `D-${d}`, tone = d <= 7 ? '#B3261E' : 'var(--accent2)';
    if (infertile) { state = '무정'; tone = '#8A8177'; }
    else if (hatched && nPending === 0) { state = '부화완료'; tone = '#2E7D46'; }
    else if (hatched && nPending > 0) { state = `일부부화 (${nPending}개 대기)`; tone = '#C87F2F'; }
    else if (allDone && nProblem) { state = '문제'; tone = '#C87F2F'; }
    else if (allDone) { state = '종료'; tone = '#8A8177'; }
    else if (d < -14) { state = '경과'; tone = '#8A8177'; }
    else if (d < 0) { state = `지연 ${-d}일`; tone = '#C87F2F'; }
    else if (d === 0) { state = '오늘 예정'; tone = '#B3261E'; }
    const waiting = !infertile && !allDone && d >= -14;
    return { e, mom, momName, dad, dadId, dadName, pairKey, pairName, nth,
             eggs, notes, etaISO, expISO: etaISO, hatchDays: hp.days, hatchBasis: hp.basis, hatchLearned: hp.learned,
             d, state, tone, infertile, hatched, hatches, babies, waiting,
             units, nProblem, nPending, allDone };
  });
}

/* ── 산란 주기 학습 ──
   암컷마다 산란 간격이 다르므로, 그 아이가 실제로 낳은 간격을 보고 다음을 추정합니다.
   기록이 없으면 다른 암컷들의 평균을, 그것도 없으면 기본값(30일)을 씁니다. */
const median = (arr) => {
  if (!arr.length) return null;
  const a = [...arr].sort((x, y) => x - y);
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};
function layingGaps(layDates) {
  const ds = [...layDates].sort();
  const gaps = [];
  for (let i = 1; i < ds.length; i++) {
    const g = Math.round((new Date(ds[i]) - new Date(ds[i - 1])) / 86400000);
    if (g >= 14 && g <= 90) gaps.push(g);   // 휴지기를 건너뛴 간격은 평균에서 뺍니다
  }
  return gaps;
}
/* v1.9.50 아이별 산란 리듬 — 겨울(10~4월)과 봄·여름 간격을 따로 셉니다 (간격이 끝난 날 기준) */
const isWinterDay = (d) => { const m = +String(d || '').slice(5, 7); return m >= 10 || m <= 4; };
function layingGapsW(layDates, w) {
  const ds = [...layDates].sort(), out = [];
  for (let i = 1; i < ds.length; i++) {
    const g = Math.round((new Date(ds[i]) - new Date(ds[i - 1])) / 86400000);
    if (g >= 14 && g <= 90 && isWinterDay(ds[i]) === w) out.push(g);
  }
  return out;
}
/* 암컷별 다음 산란 예정 — 저장하지 않고 매번 계산합니다(기록이 쌓이면 저절로 정확해집니다) */
/* ══════════════════════════════════════════
   산란 시즌 — 언제 끝났는지 적어두는 자리
   ★ 지금까지 "이번 시즌은 여기까지"를 적을 곳이 없어서,
     예정일이 한참 지나도 계속 예정일로 남아 있었습니다.

   ★★ 시즌을 닫아도 계산은 멈추지 않습니다.
     layingForecasts() 는 그대로 계산하고 seasonEnded 표시만 붙입니다.
     보여줄지 말지는 화면이 정합니다(혹시 모르니 값은 늘 갖고 있게).
   ══════════════════════════════════════════ */

/* 산란 예정일이 지난 뒤 알리는 구간.
   ★ 예정일은 어차피 추정이라 며칠은 어긋납니다. 그 며칠만 알려드리고,
     그 뒤로는 조용히 있다가, 정말 늦었다 싶을 때 한 번 여쭤봅니다.
       0~5일  : 알립니다 (오차 범위)
       6~13일 : 아무 말도 안 합니다
       14일~  : "시즌이 끝났는지" 여쭤봅니다 */
const LAY_GRACE     = 5;         // 예정일에서 이만큼까지는 오차로 보고 그대로 알립니다
const LAY_LATE_WARN = 14;        // 예정일에서 이만큼 지나면 "확인해 주세요"
/* v1.9.44 겨울철(10월~4월 예정일)은 산란이 느려지니 3주까지 기다렸다 여쭙니다 (대표님 2026-11-03) */
const LAY_LATE_WARN_WINTER = 21;
const layWarnDays = (eta) => { const m = +String(eta || '').slice(5, 7); return m >= 10 || m <= 4 ? LAY_LATE_WARN_WINTER : LAY_LATE_WARN; };
/* v1.9.50 대화 명령 — 무게체크명령 · 기록점검명령 · 분양준비명령 · 명령어 · v1.9.51 근친점검명령 · 월간보고명령 (extras.min.js, 모프누락명령과 같은 방식) */
const CMD_RUN = [[/무게\s*체크\s*명령/, 'weightCheck'], [/기록\s*점검\s*명령/, 'healthCheck'], [/분양\s*준비\s*명령|킵\s*체크\s*명령|KEEP\s*체크\s*명령/i, 'saleReady'],
  [/근친\s*점검\s*명령/, 'kinCheck'], [/월간\s*보고\s*명령/, 'monthReport'],
  [/^(명령어|명령\s*목록|명령어?\s*(알려|뭐|목록|보여))/, 'cmdHelp']];
const LAY_GIVE_UP   = 365;       // 마지막 기록에서 이만큼 지나면 계산 자체를 접습니다
const SEASON_SNOOZE = { ok: 7, trouble: 3, bad: 3 };   // 답한 뒤 며칠 쉬어갈지

/* 확인 화면에서 고르는 것들 — ends 가 true 면 예정일 표시를 멈춥니다 */
const SEASON_RESULTS = [
  { key: 'ended',   emoji: '🌙', label: '이번 시즌은 끝난 것 같아요', ends: true,  issue: '' },
  { key: 'ok',      emoji: '🙂', label: '상태는 나쁘지 않아요',       ends: false, issue: '' },
  { key: 'trouble', emoji: '🚨', label: '에그바인딩 같아요',          ends: false, issue: '에그바인딩' },
  { key: 'bad',     emoji: '⚠️', label: '상태가 아주 나빠요',          ends: false, issue: '기타' },
];
const seasonResultOf = (k) => SEASON_RESULTS.find(r => r.key === k) || null;

/* 이 아이의 산란 시즌 상태 — 판단은 여기 한 곳에서만 합니다.
   ★ 시즌을 닫은 뒤에 산란이 또 있으면 저절로 다시 열립니다(사람이 안 눌러도 되게). */
function seasonState(id, evs) {
  const all = evs || DB.getEvents();
  const mine = all.filter(e => e.individualId === id);
  const last = mine.filter(e => e.type === 'season')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))[0];
  if (!last) return { ended: false, checked: null, result: null, snoozeLeft: 0 };

  /* 같은 날에 "시즌 끝"을 눌렀다가 그날 알을 낳는 일도 있습니다.
     날짜가 같으면 적힌 순서(createdAt)로 어느 쪽이 나중인지 가립니다. */
  const after = (e) => e.date > last.date
    || (e.date === last.date && String(e.createdAt || '') >= String(last.createdAt || ''));
  /* 같은 날 같은 순간이면 산란 쪽을 나중으로 봅니다 —
     예정일을 숨겼다가 놓치는 것보다, 한 번 더 보여주는 쪽이 안전합니다. */
  const laidAfter = mine.some(e => e.type === 'laying' && after(e));
  const key = (last.data && last.data.result) || '';
  const r = seasonResultOf(key);
  const ended = !!(r && r.ends) && !laidAfter;
  const since = -daysUntil(last.date);
  const snooze = SEASON_SNOOZE[key] || 0;
  return {
    ended,
    checked: last.date,
    result: key,
    snoozeLeft: (!ended && !laidAfter && snooze > since) ? (snooze - since) : 0,
  };
}

/* 확인 결과를 남깁니다 — 몸 상태가 걸리는 답은 이상 기록도 함께 남깁니다 */
function recordSeasonCheck(id, key, when) {
  const r = seasonResultOf(key);
  if (!r) return null;
  const date = when || todayStr();
  const e = DB.addEvent({ individualId: id, type: 'season', date, data: { result: key } });
  if (r.issue) {
    DB.addEvent({ individualId: id, type: 'health', date, data: { issue: r.issue, notes: '산란 예정일 확인 중 기록' } });
  }
  return e;
}

/* 시즌을 다시 엽니다 (잘못 눌렀거나 새 시즌이 시작됐을 때) */
function reopenSeason(id) {
  const evs = DB.getEvents();
  const mine = evs.filter(e => e.individualId === id && e.type === 'season');
  if (!mine.length) return 0;
  DB.saveEvents(evs.filter(e => !(e.individualId === id && e.type === 'season')));
  return mine.length;
}

/* v1.9.44 산란 체크표에 올라올 아이 — 예정일 3일 전부터 낳을 때까지 (화면은 extras 의 LayCheck)
   ★ 체크는 따로 저장하지 않습니다. 낳았다고 누르면 산란 기록이 생기고, 그러면 예정이 다음 차수로 넘어가 저절로 빠집니다. */
const LAYCHK_AHEAD = 3;
const layDueList = (inds, evs) => layingForecasts(inds, evs).filter(f => !f.seasonEnded && f.late >= -LAYCHK_AHEAD);
/* v1.9.65 대표님 2026-11-20 "크밀이랑 크금이 메이팅했어 — 저장은 됐는데 산란 예정이 안 떠요"
   대화에서 수컷 이름을 먼저 말하면 메이팅이 수컷(크밀이) 쪽에 저장됐고, 산란 예정은 암컷 기록만 봐서 빠졌습니다.
   메이팅은 늘 '알을 낳을 쪽(암컷)'에 둡니다. 수컷 쪽에 붙은 메이팅은 상대 암컷 쪽으로 옮겨 적습니다. */
function matingMother(ownerId, partnerId, inds) {
  const L = inds || DB.getIndividuals();
  const o = L.find(i => i.id === ownerId), p = partnerId ? L.find(i => i.id === partnerId) : null;
  if (!o || !p) return null;
  if (o.gender === 'female') return null;                       // 이미 암컷 쪽
  if (p.gender === 'female' || (o.gender === 'male' && p.gender !== 'male')) return p;   // 상대가 암컷(또는 수컷의 상대인 미구분)
  return null;
}
function layingForecasts(individuals, events) {
  const inds = individuals || DB.getIndividuals();
  const evs = events || DB.getEvents();
  const byId = {}; inds.forEach(i => { byId[i.id] = i; });
  const rows = clutchRows(inds, evs);
  const laysBy = {}, matesBy = {};
  evs.forEach(e => {
    if (e.type === 'laying') (laysBy[e.individualId] = laysBy[e.individualId] || []).push(e);
    if (e.type === 'mating') (matesBy[e.individualId] = matesBy[e.individualId] || []).push(e);
  });
  // 전체 평균(다른 암컷들의 간격) — 처음 낳는 아이에게 씁니다
  const allGaps = [];
  Object.values(laysBy).forEach(ls => allGaps.push(...layingGaps(ls.map(e => e.date))));
  const herdAvg = median(allGaps);
  const herdW = { true: [], false: [] };
  Object.values(laysBy).forEach(ls => [true, false].forEach(w => herdW[w].push(...layingGapsW(ls.map(e => e.date), w))));

  const out = [];
  inds.forEach(i => {
    if (!isHere(i)) return;
    const ls = (laysBy[i.id] || []).slice().sort((a, b) => (a.date > b.date ? 1 : -1));
    const ms = (matesBy[i.id] || []).slice().sort((a, b) => (a.date > b.date ? 1 : -1));
    if (!ls.length && !ms.length) return;
    if (i.gender === 'male') return;                       // 수컷은 제외 (미구분은 기록이 있으면 포함)
    let base, interval, basis;
    const own = layingGaps(ls.map(e => e.date));
    if (ls.length) {
      base = ls[ls.length - 1].date;
      /* v1.9.50 다음 예정이 겨울이면 겨울 간격, 봄·여름이면 그 간격을 먼저 씁니다 (대표님 2026-11-04 "아이별 산란 리듬") */
      const w = isWinterDay(addDaysISO(base, own.length ? median(own) : (herdAvg || LAYING_INTERVAL)));
      const ownW = layingGapsW(ls.map(e => e.date), w), sw = w ? '겨울' : '봄·여름';
      if (ownW.length >= 2) { interval = median(ownW); basis = `본인 ${sw} 간격 ${ownW.length}번 평균`; }
      else if (own.length) { interval = median(own); basis = `본인 ${own.length + 1}회 기록 평균`; }
      else if (herdW[w].length >= 3) { interval = median(herdW[w]); basis = `다른 아이들 ${sw} 평균`; }
      else if (herdAvg) { interval = herdAvg; basis = '다른 아이들 평균'; }
      else { interval = LAYING_INTERVAL; basis = '기본값'; }
    } else {
      base = ms[ms.length - 1].date;
      interval = LAYING_AFTER_MATING; basis = '메이팅 기준';
    }
    const eta = localISO(new Date(new Date(base).getTime() + interval * 86400000));
    /* 예전엔 21일이 지나면 접었습니다. 그러면 "많이 늦었어요"라고 말할 새도 없이 사라집니다.
       이제는 마지막 기록에서 1년이 지날 때까지 들고 있다가, 확인을 받으면 그때 정리합니다. */
    if (-daysUntil(base) > LAY_GIVE_UP) return;
    const lastMate = ms.length ? ms[ms.length - 1] : null;
    const lastLayD = ls.length ? (ls[ls.length - 1].data || {}) : {};
    /* v1.9 — 메이팅 기록 없이 산란에만 아빠를 적은 경우(엑셀 가져오기 등)도 같은 짝으로 셉니다.
       예전엔 여기서 짝을 못 찾아 4번 낳은 아이가 "1차 산란 예정"으로 나왔습니다. */
    const dadName = (lastMate && lastMate.data && lastMate.data.partnerName)
      || ((byId[(lastMate && lastMate.data && lastMate.data.partnerId)] || {}).name)
      || ((byId[lastLayD.sireId] || {}).name) || lastLayD.sireName || null;
    const dadId = (lastMate && lastMate.data && lastMate.data.partnerId) || lastLayD.sireId || ((sireByName(dadName, inds) || {}).id) || null;
    const pairKey = i.id + '|' + (dadName || '?');
    const nth = rows.filter(r => r.pairKey === pairKey).length + 1;
    const late = -daysUntil(eta);
    const warn = layWarnDays(eta);
    const ss = seasonState(i.id, evs);
    out.push({
      indId: i.id, name: i.name, pairName: i.name + (dadName ? ' × ' + dadName : ''), dadId, dadName,
      eta, interval, basis, count: ls.length, nth, lastLay: ls.length ? ls[ls.length - 1].date : null,
      late,                                   // 예정일에서 며칠 지났나 (음수면 아직 안 옴)
      overdue: late >= warn,                  // 확인해 달라고 할 때가 됐나 (겨울 21일 · 그 밖 14일)
      quiet: late > LAY_GRACE && late < warn,   // 조용히 있을 구간 (계산은 계속합니다)
      seasonEnded: ss.ended,                  // ★ 계산은 했지만 화면에는 안 보일 아이
      snoozeLeft: ss.snoozeLeft,              // 방금 확인해서 잠시 쉬는 중
      season: ss,
    });
  });
  return out;
}


/* ══════════════════════════════════════════
   비서의 말 — 화면에 나가는 문장은 전부 여기서 만듭니다.
   ★ 문구를 화면마다 흩어 두면 말투가 반드시 어긋납니다.
     알 판정을 clutchRows 한 곳에 모은 것과 같은 이유입니다.
   ══════════════════════════════════════════ */

const KIDS = '애깅이들';                       // 아이들을 부르는 말
/* 호칭 — 한 줄에 들어가게 네 가지만 둡니다.
   ★ v1.6에서 '님'과 '안 부름'을 뺐습니다. 안 부르는 경우는 없고,
     '님'은 다른 셋과 겹칩니다. 예전에 그 둘을 골라두신 분은 기본값으로 봅니다. */
const CALL_OPTIONS = [
  ['breeder', '브리더님'], ['boss', '대표님'], ['sajang', '사장님'], ['custom', '직접 입력'],
];
const TONE_OPTIONS = [
  ['polite', '정중히'], ['friendly', '친근히'], ['short', '짧게'],
];
const CALL_DEFAULT = 'breeder';
const TONE_DEFAULT = 'polite';

function voicePrefs() {
  const s = DB.getSettings() || {};
  return {
    call: s.callName || CALL_DEFAULT,
    custom: String(s.callCustom || '').trim(),
    tone: s.tone || TONE_DEFAULT,
  };
}
/* 부를 호칭 — 늘 무언가로는 부릅니다 (안 부르는 경우 없음) */
const callLabel = (k) => (CALL_OPTIONS.find(c => c[0] === k) || [])[1] || '';
function callName() {
  const v = voicePrefs();
  if (v.call === 'custom') return v.custom || callLabel(CALL_DEFAULT);
  // 예전 설정('님'·'안 부름')은 목록에 없으니 기본 호칭으로 돌려놓습니다
  return callLabel(v.call) || callLabel(CALL_DEFAULT);
}
const toneNow = () => voicePrefs().tone;

/* 말투 세 갈래를 한 자리에서 고릅니다.
   ★ 문장마다 삼항을 흩어 두면 "정중히"와 "친근히"가 결국 같은 말이 됩니다.
     세 개를 나란히 적게 해서 차이를 눈으로 확인하며 쓰기 위한 장치입니다. */
const say = (polite, friendly, short) => {
  const t = toneNow();
  return t === 'friendly' ? friendly : t === 'short' ? short : polite;
};
/* 한 문장이 길면 의미 단위로 줄을 나눕니다 (화면은 pre-line 으로 그립니다) */
const twoLine = (head, tail) => `${head}\n${tail}`;

/* 저장 칸이 모자랄 때 드리는 말씀 — STORE 가 이 두 마디만 씁니다 */
const STORE_MSG = {
  full: () => say('저장 공간이 가득 찼어요.\n설정에서 사진을 좀 정리해 주세요 🗂️',
                  '저장 공간이 꽉 찼어요!\n설정에서 사진 좀 정리해 주세요 🗂️',
                  '저장 공간 가득'),
  photoDropped: () => say('공간이 모자라 사진은 못 넣었어요.\n기록은 저장했습니다.',
                          '공간이 모자라서 사진은 못 넣었어요!\n기록은 저장했어요',
                          '공간 부족 · 사진 빼고 저장'),
  near: (pct) => say(`저장 공간을 ${pct}% 썼어요.\n사진을 좀 정리해 두시면 좋겠어요.`,
                     `저장 공간 ${pct}% 썼어요!\n사진 좀 정리해 두시면 좋아요`,
                     `저장 공간 ${pct}%`),
};

/* 날짜 수는 숫자로 씁니다.
   ★ "사흘·아흐레·열흘" 같은 세는 말은 못 알아듣는 분이 많아 v4.9에서 숫자로 되돌렸습니다.
     다시 세는 말로 바꾸지 마세요. */
const dayWord = (n) => `${Math.abs(Math.round(Number(n) || 0))}일`;
const WEEKDAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

/* 앞으로 올 날을 사람 말로 — "모레", "이번 주 토요일", "9월 18일 금요일" */
function whenWord(iso) {
  if (!iso) return '';
  const d = daysUntil(iso);
  const near = { '0': '오늘', '1': '내일', '2': '모레', '-1': '어제' };
  if (near[String(d)]) return near[String(d)];
  const wd = WEEKDAY_KO[new Date(iso).getDay()] + '요일';
  if (d > 0) {
    const toSat = 6 - new Date(todayStr()).getDay();   // 이번 주 토요일까지 남은 날
    if (d <= toSat) return '이번 주 ' + wd;
    if (d <= toSat + 7) return '다음 주 ' + wd;
  }
  return `${fmtDate(iso)} ${wd}`;
}
/* 지나간 날을 사람 말로 — "사흘 전" */
function agoWord(iso) {
  if (!iso) return '';
  const d = -daysUntil(iso);
  if (d <= 0) return '오늘';
  if (d === 1) return '어제';
  return `${d}일 전`;
}

/* 받침이 있으면 '이에요/이', 없으면 '예요/가' — 말이 어색해지지 않게 */
function hasJong(word) {
  const w = String(word || '').trim();
  if (!w) return false;
  const c = w.charCodeAt(w.length - 1);
  if (c < 0xAC00 || c > 0xD7A3) return false;
  return (c - 0xAC00) % 28 !== 0;
}
/* ── 조사 한 벌 ──
   ★ "크은이(이)군요" 처럼 괄호로 얼버무리지 않습니다.
     한국어는 받침만 보면 규칙이 정해져 있으니 앱 어디서든 이 함수들만 씁니다.
     새 문장을 쓸 때 "(은)는" 같은 걸 손으로 적지 마세요. */
const josa = (w, withJong, withoutJong) => `${w}${hasJong(w) ? withJong : withoutJong}`;
const iyeyo  = (w) => josa(w, '이에요', '예요');       // 크안이이에요 / 크나예요
const iga    = (w) => josa(w, '이', '가');             // 크안이가 / 크나가
const eunneun = (w) => josa(w, '은', '는');            // 크안이은 → 크안이는
const eulreul = (w) => josa(w, '을', '를');
const gwawa  = (w) => josa(w, '과', '와');
const igunyo = (w) => josa(w, '이군요', '군요');       // 한울이군요 / 크은이군요
/* '으로'는 받침 ㄹ 일 때만 예외로 '로'를 씁니다 (서울로, 연필로) */
function euroWord(w) {
  const t = String(w || '').trim();
  if (!t) return t;
  const c = t.charCodeAt(t.length - 1);
  if (c < 0xAC00 || c > 0xD7A3) return t + '로';
  const jong = (c - 0xAC00) % 28;
  return t + (jong === 0 || jong === 8 ? '로' : '으로');   // 8 = ㄹ
}

/* "3일이나" — 강조할 때 붙이는 조사. 하루짜리는 강조하지 않습니다. */
const naWord = (n) => {
  const k = Math.abs(Math.round(Number(n) || 0));
  return k >= 2 ? `${k}일이나` : `${k}일`;
};

/* 시간대 인사 — 문장부호 없이 알맹이만 */
function greetCore() {
  const t = toneNow();
  if (t === 'short') return '';
  const h = new Date().getHours();
  const call = callName();
  if (t === 'friendly') {
    const base = h >= 5 && h < 11 ? '좋은 아침이에요'
      : h >= 11 && h < 18 ? '안녕하세요'
      : h >= 18 && h < 22 ? '좋은 저녁이에요'
      : '아직 안 주무셨네요';
    return call ? `${call}, ${base}` : base;
  }
  const base = h >= 5 && h < 11 ? '좋은 아침입니다'
    : h >= 11 && h < 18 ? '안녕하세요'
    : h >= 18 && h < 22 ? '좋은 저녁입니다'
    : '늦은 시간까지 고생 많으십니다';
  return call ? `${base}, ${call}` : base;
}
/* 문장부호까지 붙인 완성된 인사 한 줄 */
const GREET_EMOJI = () => {
  const h = new Date().getHours();
  return h >= 5 && h < 11 ? ' ☀️' : h >= 11 && h < 18 ? ' 😊' : ' 🌙';
};
function greetLine() {
  const c = greetCore();
  if (!c) return '';
  // 이모지는 문장부호 뒤에 — "안녕하세요 😊!" 처럼 어색해지지 않게
  return toneNow() === 'friendly' ? c + '!' + GREET_EMOJI() : c + '.';
}

/* ── 오늘 상황을 한 덩어리로 ──
   브리핑·홈 인사·대화 인사가 모두 이 결과를 씁니다(같은 날 같은 말이 나오도록). */
function todaySituation() {
  const fp = feedPlan();
  const alerts = allAlerts();
  const due = alerts.filter(r => daysUntil(r.date) <= 0);
  return {
    fp,
    feedDue: !!(fp.due && fp.remaining.length),
    feedLate: Math.max(0, -fp.dLeft),
    feedDone: !!(fp.doneToday.size && !fp.remaining.length),
    lay: due.filter(r => r.type === 'laying_expected'),
    hatch: due.filter(r => r.type === 'hatching_expected'),
    etc: due.filter(r => r.type !== 'laying_expected' && r.type !== 'hatching_expected'),
    worried: fp.worried,
    next: alerts.filter(r => daysUntil(r.date) > 0)[0] || null,
  };
}

/* ══════════════════════════════════════════
   공개 기록 — 이 아이를 어떻게 키웠는지 한 장으로
   ★ 무엇이 나가는지는 publicSnapshot() 한 곳에서만 정합니다.
     돈 이야기(입양가·분양가·가계부)는 절대 담기지 않습니다.
     화면을 늘리더라도 이 함수를 거치지 않고 내보내지 마세요.
   ══════════════════════════════════════════ */

/* 공유 코드는 여기서만 만듭니다 */
const newShareCode = () => Math.random().toString(36).slice(2, 8).toUpperCase();

const PUBLIC_TABLE = 'cg_public';
const PUBLIC_PAGE  = 'g.html';          // 주소는 한 번 정하면 바꾸지 않습니다
const PUBLIC_PHOTOS = 6;                // 사진은 최근 이만큼만 (한 줄이 너무 무거워지지 않게)

/* 내보내는 기록 — 이 목록에 없는 종류는 나가지 않습니다 */
const PUBLIC_KINDS = ['growth', 'shed', 'feeding', 'health', 'photo'];
/* 절대 나가지 않는 기록 — 실수로 위에 추가되면 테스트가 잡습니다 */
const PUBLIC_NEVER = ['ledger', 'distribution', 'memo'];
const PUBLIC_V = 2;                      // 공유 한 장의 모양 — 바뀌면 열려 있는 링크도 새로 올립니다

/* 브리딩 이력 — 암컷은 낳은 것, 수컷은 아빠로 이어진 것 */
function publicBreeding(gecko, list, evs) {
  const rows = clutchRows(list, evs);
  const male = gecko.gender === 'male';
  const mineRows = rows.filter(r => male ? r.dadId === gecko.id : r.e.individualId === gecko.id);
  const matingEvs = evs.filter(e => e.type === 'mating' && (e.individualId === gecko.id || (e.data && e.data.partnerId === gecko.id)));
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const mates = [];
  const addMate = (n) => { n = String(n || '').trim(); if (n && n !== gecko.name && mates.indexOf(n) < 0) mates.push(n); };
  mineRows.forEach(r => addMate(male ? r.momName : r.dadName));
  matingEvs.forEach(e => addMate(e.individualId === gecko.id
    ? ((byId[e.data && e.data.partnerId] || {}).name || (e.data && e.data.partnerName))
    : (byId[e.individualId] || {}).name));
  const hatchedOf = (r) => Math.max(r.units.filter(u => u.status === 'hatched').length, r.babies.length);
  const kids = list.filter(i => i.id !== gecko.id && (i.damId === gecko.id || i.sireId === gecko.id))
    .sort((a, b) => ((a.hatchDate || a.createdAt || '') < (b.hatchDate || b.createdAt || '') ? -1 : 1))
    .slice(0, 40)
    .map(i => ({ name: i.name || '', morph: String(i.morph || '').trim(), gender: i.gender || 'unknown', hatchDate: i.hatchDate || '' }));
  const clutches = mineRows.length;
  if (!clutches && !matingEvs.length && !kids.length) return null;
  const word = (r) => r.infertile ? '무정'
    : r.waiting ? '품는 중'
    : hatchedOf(r) ? `${hatchedOf(r)}마리 부화` : '종료';
  return {
    clutches,
    eggs: mineRows.reduce((a, r) => a + (parseInt(r.eggs, 10) || 0), 0),
    eggsUnknown: mineRows.filter(r => !(parseInt(r.eggs, 10) > 0)).length,   // v1.9.18 알 개수를 안 적은 산란 수
    hatched: mineRows.reduce((a, r) => a + hatchedOf(r), 0),
    matings: matingEvs.length,
    mates: mates.slice(0, 8),
    first: mineRows.length ? mineRows[0].e.date : '',
    recent: mineRows.slice(-6).reverse().map(r => ({
      date: r.e.date, mate: (male ? r.momName : r.dadName) || '', eggs: parseInt(r.eggs, 10) || null, result: word(r),   // null = 안 적음 ("0개"로 보이지 않게)
    })),
    kids,
  };
}

/* 한눈에 — 먹이는 줄줄이 늘어놓지 않고 요약 한 줄로 */
function publicSummary(mine, allDates) {
  const t = todayStr();
  const d30 = addDaysISO(t, -30);
  const feeds = mine.filter(e => e.type === 'feeding');
  const f30 = feeds.filter(e => e.date >= d30);
  const foods = {};
  f30.forEach(e => { const f = String((e.data && e.data.foodType) || '').trim(); if (f) foods[f] = (foods[f] || 0) + 1; });
  const food = Object.keys(foods).sort((a, b) => foods[b] - foods[a]).slice(0, 2);
  /* v1.9.27 — 최근 30일 첨가제 횟수(먹은 날만). 이름과 횟수만 나갑니다 */
  const supp30 = SUPPLEMENTS.map(x => ({ label: x.label,
    n: f30.filter(e => e.data && e.data.ate !== false && (e.data.supplements || []).indexOf(x.key) >= 0).length }))
    .filter(x => x.n > 0);
  const sheds = mine.filter(e => e.type === 'shed').sort((a, b) => (a.date < b.date ? 1 : -1));
  const lastFeed = feeds.map(e => e.date).sort().pop() || '';
  const all = (allDates || mine.map(e => e.date)).filter(Boolean).sort();   // 날짜만 봅니다(내용은 안 나감)
  return {
    feed30: f30.length,
    refused30: f30.filter(e => e.data && e.data.ate === false).length,
    food,
    supp30,
    lastFeed,
    feeds: feeds.length,
    sheds: sheds.length,
    lastShed: sheds.length ? sheds[0].date : '',
    since: all[0] || '',
  };
}

function publicUrl(code) {
  const path = String(location.pathname || '/').replace(/[^/]*$/, '');
  return `${location.origin}${path}${PUBLIC_PAGE}?c=${encodeURIComponent(code || '')}`;
}

/* v1.9.73 대화로 성장 카드 열기 — 띄어쓰기·말투 여럿 */
const RE_GROWTH_CARD = /성장\s*(?:기록\s*)?(?:카드|이미지|사진\s*(?:카드|한\s*장|모아|정리|만들|뽑|보내))|자라\s*온\s*(?:모습|사진|과정)|자란\s*(?:모습|사진|과정)\s*(?:카드|한\s*장|모아|정리|만들|뽑|보내|보여)|크는\s*(?:모습|과정)\s*(?:카드|한\s*장|모아|정리|만들|보내)/;
/* ══ v1.9.72 성장 기록 — 사진을 성장 순서로 (대표님 2026-11-30) ══
   기본 4장을 앱이 성장 간격대로 고르고, 2장까지 더 넣어 최대 6장 · 최소 2장.
   공유 페이지(링크)와 성장 카드가 같은 사진을 씁니다. 공유에 나갈 수 있는 기록(PUBLIC_KINDS)의 사진만 씁니다 */
const GROWTH_MIN = 2, GROWTH_DEFAULT = 4, GROWTH_MAX = 6;
function growthPhotos(gecko, allEvs) {
  const evs = (allEvs || DB.getEvents()).filter(e => e && e.individualId === gecko.id);
  const ws = evs.filter(e => e.type === 'growth' && e.data && Number(e.data.weight) > 0 && e.date).map(e => ({ d: e.date, g: Number(e.data.weight) }));
  const seen = {}, out = [];
  evs.filter(e => PUBLIC_KINDS.indexOf(e.type) >= 0 && e.date && e.data && typeof e.data.photo === 'string' && e.data.photo)
    .forEach(e => { if (seen[e.data.photo]) return; seen[e.data.photo] = 1; out.push({ key: e.id, date: e.date, src: e.data.photo }); });
  out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return out.map(p => {
    const age = gecko.hatchDate && p.date >= gecko.hatchDate ? daysBetween(gecko.hatchDate, p.date) : null;
    let g = null, best = 15;   // 그 무렵 = 앞뒤 14일 안의 가장 가까운 몸무게
    ws.forEach(x => { const dd = Math.abs(daysBetween(x.d, p.date)); if (dd < best) { best = dd; g = x.g; } });
    return { ...p, age, g };
  });
}
/* 처음부터 지금까지 고르게 n장 (날짜 간격 기준) */
function growthAutoPick(list, n) {
  const want = Math.min(n || GROWTH_DEFAULT, list.length);
  if (list.length <= want) return list.map(p => p.key);
  const t = (d) => new Date(d).getTime(), a = t(list[0].date), b = t(list[list.length - 1].date);
  const used = {}, keys = [];
  for (let i = 0; i < want; i++) {
    const target = want === 1 ? b : a + (b - a) * i / (want - 1);
    let bi = -1, bd = Infinity;
    list.forEach((p, j) => { if (used[j]) return; const d = Math.abs(t(p.date) - target); if (d < bd) { bd = d; bi = j; } });
    if (bi >= 0) { used[bi] = 1; keys.push(list[bi].key); }
  }
  return list.filter(p => keys.indexOf(p.key) >= 0).map(p => p.key);
}
/* 이 아이의 고른 사진 — 저장해 둔 게 2장 이상 살아 있으면 그것, 아니면 자동 4장 */
function growthPicksOf(gecko, list) {
  const L = list || growthPhotos(gecko);
  const saved = (gecko.growthPicks || []).filter(k => L.some(p => p.key === k)).slice(0, GROWTH_MAX);
  return saved.length >= GROWTH_MIN ? L.filter(p => saved.indexOf(p.key) >= 0).map(p => p.key) : growthAutoPick(L, GROWTH_DEFAULT);
}

/* 새 주인에게 건네는 한 장 — 여기 담기는 것이 전부입니다 */
function publicSnapshot(gecko, allInds, allEvs) {
  const list = allInds || DB.getIndividuals();
  const evs  = allEvs  || DB.getEvents();
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const nameOf = (id) => (byId[id] ? byId[id].name : '');

  const mine = evs.filter(e => e.individualId === gecko.id && PUBLIC_KINDS.indexOf(e.type) >= 0);
  const asc = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0);

  const weights = mine.filter(e => e.type === 'growth' && e.data && e.data.weight)
    .sort(asc).map(e => ({ date: e.date, g: Number(e.data.weight) }));

  /* v1.9.12 — 먹이는 요약(summary)으로만 냅니다. 16줄씩 '먹이 · 슈푸'가 늘어서 정작 볼 게 없었습니다 */
  const logs = mine.filter(e => e.type !== 'growth' && e.type !== 'photo' && e.type !== 'feeding')
    .sort((a, b) => -asc(a, b))
    .slice(0, 40)
    .map(e => ({
      date: e.date, type: e.type,
      note: e.type === 'feeding'
        ? [(e.data && e.data.foodType) || '', (e.data && e.data.ate) === false ? '안 먹음' : ''].filter(Boolean).join(' · ')
        : String((e.data && (e.data.issue || e.data.notes)) || '').slice(0, 60),
    }));

  /* v1.9.72 — 최근 6장이 아니라 성장 순서로 고른 사진(브리더가 고른 것, 없으면 고르게 4장) · 생후 일수·그 무렵 몸무게 함께 */
  const gp = growthPhotos(gecko, evs), gk = growthPicksOf(gecko, gp);
  const photos = gp.filter(p => gk.indexOf(p.key) >= 0).slice(0, PUBLIC_PHOTOS)
    .map(p => ({ date: p.date, src: p.src, age: p.age, g: p.g }));

  const sibs = littermatesOf(gecko, list).map(x => x.name).filter(Boolean);

  return {
    v: PUBLIC_V,
    name: gecko.name || '',
    gender: gecko.gender || 'unknown',
    morph: String(gecko.morph || '').trim(),
    hatchDate: gecko.hatchDate || '',
    avatar: avatarSrc(gecko, evs) || '',
    sire: nameOf(gecko.sireId) || (gecko.adoptFrom && gecko.adoptFrom.sire ? gecko.adoptFrom.sire.name : ''),   // v1.9.21 입양으로 받은 아이는 받을 때 적힌 부모 이름
    dam: nameOf(gecko.damId) || (gecko.adoptFrom && gecko.adoptFrom.dam ? gecko.adoptFrom.dam.name : ''),
    litter: sibs,
    fromUs: isMine(gecko),   // v1.9.56 앱의 MY 배지와 같은 판정
    summary: publicSummary(mine, evs.filter(e => e.individualId === gecko.id).map(e => e.date)),
    breeding: publicBreeding(gecko, list, evs),
    weights,
    logs,
    photos,
    breeder: String(((DB.getSettings() || {}).breederName) || '').trim(),
    sharedAt: todayStr(),
  };
}

/* v1.9.12 — 올린 한 장과 지금 기록이 다른지 (다르면 프로필을 열 때 바로 새로 올립니다) */
function publicSig(gecko) {
  const txt = JSON.stringify({ ...publicSnapshot(gecko), sharedAt: '' });
  let h = 5381;
  for (let i = 0; i < txt.length; i++) h = ((h << 5) + h + txt.charCodeAt(i)) | 0;
  return PUBLIC_V + ':' + (h >>> 0).toString(36) + ':' + txt.length;
}

/* 서버에 올리고 내리는 자리 — 실패하면 사람 말로 돌려줍니다 */
const PUB = {
  ready() { return SYNC.active(); },

  async put(gecko) {
    if (!this.ready()) throw new Error('먼저 설정에서 서버 연결(로그인)을 해주세요');
    await SYNC.ensureSession();
    const code = gecko.shareCode;
    if (!code) throw new Error('공유 코드가 없어요');
    const res = await SYNC.api(`/rest/v1/${PUBLIC_TABLE}?on_conflict=code`, {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify([{ code, data: publicSnapshot(gecko), updated_at: now() }]),
    });
    if (!res.ok) throw new Error(await this.err(res));
    return publicUrl(code);
  },

  async remove(code) {
    if (!code) return true;
    if (!this.ready()) throw new Error('먼저 설정에서 서버 연결(로그인)을 해주세요');
    await SYNC.ensureSession();
    const res = await SYNC.api(`/rest/v1/${PUBLIC_TABLE}?code=eq.${encodeURIComponent(code)}`, { method: 'DELETE' });
    if (!res.ok) throw new Error(await this.err(res));
    return true;
  },

  async err(res) {
    const raw = await SYNC.parseErr(res);
    if (/relation .* does not exist|Could not find the table/i.test(raw))
      return '서버에 공개용 표가 아직 없어요. supabase_public.sql 을 한 번 실행해 주세요';
    return SYNC.krErr(raw);
  },
};

/* ══════════════════════════════════════════
   작년 오늘 — 같은 날짜에 있었던 일
   ★ 브리핑 맨 위는 v5.2에서 "오늘의 제안"에 준 자리입니다.
     권할 것이 없는 날에만 나옵니다. 두 개를 같이 띄우면 그때 없앤 중복이 되돌아옵니다.
   ══════════════════════════════════════════ */

const MEMORY_KINDS = {          // 무엇이 더 기억할 만한가 (작은 숫자가 먼저)
  hatching: 1, laying: 2, distribution: 3, mating: 4, growth: 5, shed: 6, photo: 7,
};

function onThisDay(individuals, events) {
  const list = individuals || DB.getIndividuals();
  const evs = events || DB.getEvents();
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const today = todayStr();
  const md = today.slice(5);                                  // MM-DD
  const thisYear = Number(today.slice(0, 4));

  // ① 떠난 아이의 그날 — 1년, 2년…
  const gone = list.filter(i => statusOf(i) === 'gone' && String(i.goneDate || '').slice(5) === md
                                && Number(String(i.goneDate).slice(0, 4)) < thisYear);
  if (gone.length) {
    const g = gone[0];
    const yrs = thisYear - Number(String(g.goneDate).slice(0, 4));
    return {
      kind: 'gone', indId: g.id, years: yrs,
      text: say(`${yrs}년 전 오늘, ${eunneun(g.name)} 우리 곁을 떠났어요 🌈`,
                `${yrs}년 전 오늘이 ${g.name} 떠난 날이에요 🌈`,
                `${g.name} 기일 · ${yrs}년`),
    };
  }

  // ② 그날 있었던 기록 중 가장 기억할 만한 것
  const past = evs.filter(e => String(e.date || '').slice(5) === md
                               && Number(String(e.date).slice(0, 4)) < thisYear
                               && MEMORY_KINDS[e.type]);
  if (!past.length) return null;
  past.sort((a, b) => (Number(String(b.date).slice(0, 4)) - Number(String(a.date).slice(0, 4)))
                      || (MEMORY_KINDS[a.type] - MEMORY_KINDS[b.type]));
  const e = past[0];
  const yrs = thisYear - Number(String(e.date).slice(0, 4));
  const nm = (byId[e.individualId] || {}).name || '';
  if (!nm) return null;
  const ago = `${yrs}년 전 오늘`;
  const d = e.data || {};
  let what = '';
  if (e.type === 'hatching')          what = say(`${nm} 알에서 ${d.count || ''}${d.count ? '마리가 ' : ''}부화했어요 🐣`, `${nm} 알에서 애기가 나왔어요! 🐣`, `${nm} 해칭`);
  else if (e.type === 'laying')       what = say(`${iga(nm)} 알 ${d.eggCount || ''}${d.eggCount ? '개를 ' : ''}낳았어요 🥚`, `${nm} 산란한 날이에요! 🥚`, `${nm} 산란`);
  else if (e.type === 'distribution') what = say(`${eunneun(nm)} 새 집으로 갔어요 🤝`, `${nm} 분양 간 날이에요 🤝`, `${nm} 분양`);
  else if (e.type === 'mating')       what = say(`${iga(nm)} 메이팅을 했어요 💞`, `${nm} 메이팅한 날이에요 💞`, `${nm} 메이팅`);
  else if (e.type === 'growth')       what = say(`${nm} 몸무게가 ${d.weight}그램이었어요 📏`, `${nm}, 그땐 ${d.weight}그램이었어요 📏`, `${nm} ${d.weight}g`);
  else if (e.type === 'shed')         what = say(`${iga(nm)} 탈피를 했어요 🌿`, `${nm} 탈피한 날이에요 🌿`, `${nm} 탈피`);
  else                                what = say(`${nm} 사진을 남겼어요 📷`, `${nm} 사진 찍은 날이에요 📷`, `${nm} 사진`);
  return {
    kind: e.type, indId: e.individualId, years: yrs,
    text: toneNow() === 'short' ? `${yrs}년 전 · ${what}` : `${ago},\n${what}`,
  };
}

/* 브리핑 맨 위 문장들 — 인사 + 오늘의 제안
   ★ 할 일은 바로 아래 카드가 말합니다. 여기서 또 나열하면 같은 말이 두 번 됩니다.
     (대표님 지적: 크동이 산란 하나가 네 자리에서 나왔습니다) */
function briefLines() {
  const lines = [];
  const hi = greetLine();
  if (hi) lines.push(hi);

  const n = todayNudge();
  if (n) { lines.push(n.text); return lines; }

  // 권할 것이 없으면 옛날 이야기를 한 줄 (자리는 하나뿐입니다)
  const mem = onThisDay();
  if (mem) { lines.push(mem.text); return lines; }

  // 권할 것도, 옛날 이야기도, 할 일도 없는 날에만 한마디
  const s = todaySituation();
  const busy = s.feedDue || s.lay.length || s.hatch.length || s.etc.length || s.worried.length;
  if (!busy) lines.push(say('오늘은 특별히 챙기실 일이 없어요 🌿', '오늘은 한가해요! 좀 쉬셔도 돼요 🌿', '오늘 할 일 없음'));
  return lines;
}

/* 말투 견본 — 오늘 할 일이 없는 날에도 세 말투의 차이를 눈으로 볼 수 있게
   고정된 예문을 씁니다(설정 화면 미리보기 전용). */
function voiceSample() {
  const call = callName();
  return [
    say(call ? `안녕하세요, ${call}.` : '안녕하세요.', call ? `${call}, 안녕하세요! 😊` : '안녕하세요! 😊', ''),
    say(`오늘은 ${KIDS} 밥 먹이는 날이에요.`, `오늘 ${KIDS} 밥 주는 날이에요! 🦗`, '오늘 밥 주는 날'),
    say('크안이의 2차 산란 예정일이\n3일 지났어요.', '크안이 2차 산란 예정일이\n3일이나 지났어요!', '크안이 2차 산란 예정 · 3일 지남'),
    say('크범이가 9일째 밥을 안 먹고 있어요.', '크범이, 9일째 밥을 안 먹네요 😢', '크범이 9일째 안 먹음'),
  ].filter(Boolean);
}

/* ══════════════════════════════════════════
   오늘의 제안 — 비워진 기록을 하나씩 짚어드립니다
   ★ 같은 일을 여러 자리에서 되풀이하지 않기 위해,
     브리핑 맨 위는 "할 일 요약"이 아니라 "오늘 해두면 좋을 일" 자리입니다.
     (할 일은 바로 아래 카드가 이미 말합니다)
   ══════════════════════════════════════════ */

const MATE_AGE = 400;      // 이 나이가 넘은 암컷에게만 "짝을 골라볼까요" 를 여쭤봅니다
const NUDGE_KEEP = 5;      // 최근 이만큼은 같은 종류를 다시 권하지 않습니다
const NUDGE_BUSY = 3;      // 오늘 할 일이 이보다 많으면 제안은 내일로 미룹니다

/* 며칠 지났나 (없으면 null) */
const daysAgo = (iso) => (iso ? -daysUntil(iso) : null);

function nudgeLog() {
  const s = DB.getSettings() || {};
  return Array.isArray(s.nudgeLog) ? s.nudgeLog : [];
}
/* 오늘 무엇을 권했는지 하루에 한 번만 적어둡니다 (같은 날엔 같은 제안이 보이도록) */
function recordNudge(n) {
  if (!n) return;
  const log = nudgeLog();
  const today = todayStr();
  if (log.length && log[0].date === today) return;
  const next = [{ date: today, key: n.key, indId: n.indId || null }, ...log].slice(0, NUDGE_KEEP);
  DB.saveSettings({ ...(DB.getSettings() || {}), nudgeLog: next });
}

/* 지금 권할 만한 것들 — 기록에 실제로 빈칸이 있을 때만 후보가 됩니다 */
function nudgeCandidates(individuals, events) {
  const inds = (individuals || DB.getIndividuals()).filter(isHere);
  const evs = events || DB.getEvents();
  const out = [];
  const mine = {};
  evs.forEach(e => { if (e.individualId) (mine[e.individualId] = mine[e.individualId] || []).push(e); });
  const lastDate = (id, type) => (mine[id] || []).reduce((a, e) => (e.type === type && (!a || e.date > a)) ? e.date : a, null);
  const countOf = (id, type) => (mine[id] || []).filter(e => e.type === type).length;
  const ageOf = (i) => daysAgo(i.hatchDate);
  const hasMale = inds.some(i => i.gender === 'male');

  inds.forEach(i => {
    const nm = i.name;

    // ① 배란(포란) 확인 — 때를 놓치면 의미가 없어서 가장 먼저 봅니다
    if (i.gender === 'female') {
      const m = lastDate(i.id, 'mating');
      const l = lastDate(i.id, 'laying');
      const d = daysAgo(m);
      if (m && d >= 20 && d <= 40 && (!l || l < m)) out.push({
        key: 'ovul', prio: 1, indId: i.id, weight: d, emoji: '🥚', go: 'profile',
        text: say(`${nm} 메이팅한 지 ${d}일 됐어요.\n배가 불러왔는지 한번 봐주세요.`,
                  `${nm} 메이팅한 지 ${d}일 됐어요!\n배가 불러왔는지 봐주실래요?`,
                  `${nm} 배란 확인 · 메이팅 ${d}일`),
      });
    }

    // ② 성별 확인 — 8개월쯤 되면 볼 수 있습니다
    const age = ageOf(i);
    if ((i.gender || 'unknown') === 'unknown' && age !== null && age >= 240) out.push({
      key: 'gender', prio: 2, indId: i.id, weight: age, emoji: '⚥', go: 'profile',
      text: say(`${iga(nm)} 태어난 지 ${Math.floor(age / 30)}개월이 됐어요.\n이제 성별을 볼 수 있을 때예요.`,
                `${iga(nm)} 벌써 ${Math.floor(age / 30)}개월이에요!\n이제 성별이 보일 거예요.`,
                `${nm} 성별 미구분 · ${Math.floor(age / 30)}개월`),
    });

    // ③ 모프 — 아직 모르겠다고 표시한 아이는 빼고
    if (!String(i.morph || '').trim() && !i.morphUnknown && age !== null && age >= 90) out.push({
      key: 'morph', prio: 3, indId: i.id, weight: age, emoji: '🧬', go: 'profile',
      text: say(`${nm} 모프가 아직 비어 있어요.\n이제 좀 보이시나요?`,
                `${nm} 모프가 아직 비어 있네요!\n이제 좀 보이세요?`,
                `${nm} 모프 미기재`),
    });

    // ④ 사진 한 장도 없는 아이
    if (!avatarSrc(i, evs) && countOf(i.id, 'photo') === 0) out.push({
      key: 'photo', prio: 4, indId: i.id, weight: daysAgo(i.createdAt) || 0, emoji: '📷', go: 'chat',
      text: say(`${eunneun(nm)} 아직 사진이 한 장도 없어요.\n오늘 한 장 남겨두실래요?`,
                `${nm} 사진이 하나도 없네요!\n오늘 한 장 찍어주실래요? 📷`,
                `${nm} 사진 없음`),
    });

    // ⑤ 몸무게 — 두 달 넘게 안 쟀거나 한 번도 없을 때
    const w = lastDate(i.id, 'growth');
    const wd = daysAgo(w);
    if (!w || wd >= 60) out.push({
      key: 'weight', prio: 5, indId: i.id, weight: wd === null ? 999 : wd, emoji: '📏', go: 'chat',
      text: w
        ? say(`${nm} 몸무게를 잰 지 ${wd}일 됐어요.\n오늘 한번 올려볼까요?`,
              `${nm} 몸무게 잰 지 ${wd}일이나 됐어요!\n오늘 한번 재볼까요?`,
              `${nm} 몸무게 ${wd}일째 안 잼`)
        : say(`${eunneun(nm)} 아직 몸무게 기록이 없어요.\n한번 재서 적어둘까요?`,
              `${nm} 몸무게가 아직 없네요!\n한번 재볼까요?`,
              `${nm} 몸무게 기록 없음`),
    });

    // ⑦ 우리 집 아이인데 부모가 안 적혀 있음
    if (isMine(i) && !i.sireId && !i.damId) out.push({
      key: 'lineage', prio: 7, indId: i.id, weight: age || 0, emoji: '👪', go: 'profile',
      text: say(`${nm} 부모가 아직 안 적혀 있어요.\n누구 아이인가요?`,
                `${nm} 부모가 아직 비어 있네요!\n누구 아이예요?`,
                `${nm} 혈통 미기재`),
    });

    /* ⑧ 다 큰 암컷인데 메이팅 기록이 아예 없음 (붙일 수컷이 있을 때만)
       ★ v1.6 — 수컷에게는 여쭤보지 않습니다. 수컷 하나가 여러 암컷을 보므로
         "아직 안 했네요"가 재촉일 뿐입니다. 산란을 하는 쪽은 암컷입니다.
       ★ 나이도 300일 → 400일로 올렸습니다. 300일은 아직 이릅니다. */
    if (i.gender === 'female' && hasMale && age !== null && age >= MATE_AGE
        && countOf(i.id, 'mating') === 0) out.push({
      key: 'mate', prio: 8, indId: i.id, weight: age, emoji: '💞', go: 'chat',
      text: say(`${eunneun(nm)} 아직 메이팅 기록이 없어요.\n짝을 골라볼까요?`,
                `${nm} 아직 메이팅을 안 했네요!\n짝을 골라볼까요?`,
                `${nm} 메이팅 기록 없음`),
    });

    // ⑨ 탈피를 석 달 넘게 안 적음 (한 번은 적어본 아이만)
    const sh = lastDate(i.id, 'shed');
    const sd = daysAgo(sh);
    if (sh && sd >= 90) out.push({
      key: 'shed', prio: 9, indId: i.id, weight: sd, emoji: '🌿', go: 'chat',
      text: say(`${nm} 탈피를 적어둔 지 ${sd}일 됐어요.\n요즘은 어떤가요?`,
                `${nm} 탈피 적은 지 ${sd}일이나 됐어요!\n요즘은 어때요?`,
                `${nm} 탈피 ${sd}일째 미기록`),
    });
  });

  // ⑩ 이번 달 가계부가 비어 있음 (개체와 상관없는 제안)
  {
    const today = todayStr();
    const day = parseInt(today.slice(8, 10), 10);
    const mk = today.slice(0, 7);
    const spent = ledgerRows(evs, individuals || DB.getIndividuals())
      .filter(r => r.flow === 'out' && !r.opening && String(r.date || '').slice(0, 7) === mk).length;
    if (day >= 5 && spent === 0) out.push({
      key: 'ledger', prio: 10, indId: null, weight: day, emoji: '💰', go: 'ledger',
      text: say('이번 달 가계부가 아직 비어 있어요.\n먹이값이라도 적어둘까요?',
                '이번 달 가계부가 아직 비었어요!\n먹이값이라도 적어둘까요?',
                '이번 달 지출 기록 없음'),
    });
  }

  // 때가 있는 것부터, 같은 급이면 오래 방치된 것부터
  /* ⑥ 이미 보냈는데 받은 돈이 안 적힌 아이
     ★ "분양가능"은 보낼 생각이라고 표시해 둔 것뿐입니다 — 값을 지금 정할 일이 아닙니다.
       돈은 실제로 오간 뒤에 적는 것이라, 분양완료인데 빈 아이만 여쭤봅니다.
     ★ 이 아이들은 이미 곁을 떠났으므로 위의 반복문(isHere) 밖에서 따로 봅니다. */
  soldMissingPrice(individuals).forEach(i => {
    const nm = i.name;
    out.push({
      key: 'price', prio: 6, indId: i.id, weight: 0, emoji: '🏷️', go: 'profile',
      text: say(`${eunneun(nm)} 분양을 보냈는데 받은 돈이 안 적혀 있어요.\n얼마에 보내셨나요?`,
                `${nm} 분양 보냈는데 얼마 받았는지 안 적혀 있어요!\n얼마였나요?`,
                `${nm} 분양가 미기재`),
    });
  });

  /* ⑪ v1.9.18 알 개수 빈칸 — 초창기엔 알 개수를 따로 적지 않아서, 공유 기록에 "알 0개 · 1마리 부화"처럼 나왔습니다
     (대표님 발견 2026-10-04). 이미 부화한 산란이라도 몇 개였는지 적게 합니다. 최근 산란부터. */
  {
    const holes = clutchRows(individuals || DB.getIndividuals(), evs).filter(r => !(parseInt(r.e.data && r.e.data.eggCount, 10) > 0));
    holes.slice().reverse().forEach((r, k) => {
      if (k > 0) return;                         // 하루에 하나만 권하면 되므로 가장 최근 것 하나만 후보로
      const nm = r.momName;
      const more = holes.length > 1 ? ` (빈 곳 ${holes.length}개)` : '';
      out.push({
        key: 'eggs', prio: 0, indId: r.e.individualId, layingId: r.e.id, weight: holes.length, emoji: '🥚', go: 'clutch',
        text: say(`${nm} ${r.nth}차(${fmtDateShort(r.e.date)} 산란) 알 개수가 비어 있어요${more}.\n몇 개였는지 적어두면 공유 기록에도 바르게 나와요.`,
                  `${nm} ${r.nth}차 알이 몇 개였는지 비어 있어요${more}!\n적어두면 공유 기록에도 바르게 나와요.`,
                  `${nm} ${r.nth}차 알 개수 미기재${more}`),
      });
    });
  }

  return out.sort((a, b) => a.prio - b.prio || b.weight - a.weight);
}

/* 오늘 권할 것 하나 — 없으면 null */
function todayNudge(individuals, events) {
  const s = todaySituation();
  const busy = s.lay.length + s.hatch.length + s.etc.length + s.worried.length + (s.feedDue ? 1 : 0);
  if (busy > NUDGE_BUSY) return null;           // 급한 일이 밀려 있으면 비켜줍니다

  const cands = nudgeCandidates(individuals, events);
  if (!cands.length) return null;

  const log = nudgeLog();
  const today = todayStr();
  const mine = log.find(x => x.date === today);
  if (mine) {                                    // 오늘 이미 정한 게 있으면 그대로 (껐다 켜도 안 바뀌게)
    const same = cands.find(c => c.key === mine.key && (c.indId || null) === (mine.indId || null));
    if (same) return same;
  }
  const recentKeys = log.map(x => x.key);
  const lastInd = log[0] ? log[0].indId : null;
  /* v1.9.18 — 알 개수 빈칸은 빈칸이 남아 있는 동안 매일 권합니다(돌려 막지 않음 — 채우면 저절로 사라집니다) */
  const eggs = cands.find(c => c.key === 'eggs');
  if (eggs) return eggs;
  const fresh = cands.filter(c => recentKeys.indexOf(c.key) < 0 && (!lastInd || c.indId !== lastInd));
  return fresh[0] || cands.filter(c => recentKeys.indexOf(c.key) < 0)[0] || cands[0];
}

/* 제안을 눌렀을 때 갈 곳 — 한 곳에서만 정합니다 */
function nudgeAction(n, navigate) {
  if (!n || !navigate) return null;
  const ind = n.indId ? DB.getIndividuals().find(i => i.id === n.indId) : null;
  if (n.go === 'ledger') return { label: '가계부', go: () => navigate('ledger') };
  if (n.go === 'clutch' && n.layingId) return { label: '알 개수 적기', go: () => navigate('clutch', { layingId: n.layingId, editEggs: true }) };
  if (n.go === 'chat') return { label: '기록하기', go: () => navigate('chat', ind ? { presetGecko: ind } : {}) };
  if (ind) return { label: '프로필', go: () => navigate('profile', { gecko: ind }) };
  return null;
}

/* 홈 제목 아래 한 줄 — 인사만.
   ★ 오늘 할 일은 브리핑 탭에서 봅니다. 여기서도 말하면 같은 말이 한 번 더 됩니다. */
function homeLine() {
  if (toneNow() === 'short') return '💬 대화로 등록부터 기록까지';
  return greetLine();
}

/* 대화 화면 첫 인사 — 인사와 사용법만.
   ★ 오늘 할 일은 여기서 말하지 않습니다(브리핑 카드가 이미 말합니다). */
function chatHello() {
  const help = '이름만 알려주셔도 되고, "크한이 12그램"처럼 한 번에 말씀하셔도 제가 알아서 정리해둘게요.\n적어둔 걸 물어보셔도 돼요 🔍\n예) "크인이 생일 언제야?" · "크범이 다음 산란 언제쯤?" · "이번 달 얼마 썼어?"';
  if (toneNow() === 'short') {
    return `안녕하세요! 오늘은 어떤 아이 이야기인가요? 🦎\n\n${help}`;
  }
  return `${greetLine()}\n\n어떤 아이 이야기부터 해볼까요? 🦎\n${help}`;
}

/* 예정 카드 가운데 줄 */
function alertLine(r) {
  const t = toneNow();
  if (t === 'short') return (r.message || '') + (r.detail ? ` · ${r.detail}` : '');
  const tail = r.detail ? '\n' + r.detail : '';       // 날짜·부연은 아랫줄로 내립니다
  /* ★ 언제인지는 카드 아랫줄이 이미 말합니다("다음 주 화요일 · 2026년 9월 15일").
     여기서 또 말하면 같은 말이 두 줄 연속으로 나옵니다. 그래서 문장에는 넣지 않습니다. */
  if (r.type === 'hatching_expected') {
    return say(`${r.nth}차 알이 부화할 예정이에요`,
               `${r.nth}차 알에서 아기가 태어날 것 같아요 🐣`, '') + tail;
  }
  if (r.type === 'laying_expected') {
    return say(`${r.nth}차 산란이 예상돼요`,
               `${r.nth}차 산란할 것 같아요 🥚`, '') + tail;
  }
  return r.message || '';
}

/* ══════════════════════════════════════════
   혈연 — 붙이면 안 되는 짝을 앱이 먼저 알아봅니다
   ★ 판정은 여기 한 곳에서만 합니다. 화면마다 따로 세면 결론이 갈립니다.
     (알 판정을 clutchRows 한 곳에 모은 것과 같은 이유입니다)
   ══════════════════════════════════════════ */

const parentsOf = (i) => [i && i.sireId, i && i.damId].filter(Boolean);
/* v1.9.64 대표님 2026-11-13 "코타가 아빠인 애가 크얌이·크단이 2마리 — 엄마는 달라도 아빠가 같으니 교배하면 안 돼요"
   ★ 같은 부모인지는 '등록된 그 아이(id)'로만 봅니다. 이름으로 맞추지 않습니다.
     대표님: "외부 개체에는 동명이크레가 자주 있어요" — 다른 집 코타를 우리 코타로 치면 남남이 반동배로 묶입니다.
     그래서 이름이 같은 부모를 이을 때는 대화에서 먼저 '같은 아이인지' 여쭙니다(parentAsk). */
const parentKey = (id) => 'i:' + id;
/* 이름이 같은 부모에 바로 이어도 되는가 — 내 아이끼리면 바로, 데려온·외부 아이가 한쪽이라도 끼면 먼저 여쭙니다 */
function parentNeedsAsk(child, parent) {
  if (!child || !parent) return false;
  const childFromOut = !!(child.isExternal || child.adopted || child.adoptFrom || child.cgOff);
  return childFromOut || !!(parent.isExternal || parent.adopted || parent.adoptFrom);
}
/* 다른 코타면 '코타(들인 곳)' → 그래도 겹치면 '코타2', '코타3' … */
function uniqueParentName(base, child, all) {
  const taken = new Set((all || DB.getIndividuals()).map(i => i.name));
  const from = child && child.adoptFrom ? String(child.adoptFrom).trim().slice(0, 12) : '';
  if (from && !taken.has(`${base}(${from})`)) return `${base}(${from})`;
  for (let n = 2; n < 100; n++) if (!taken.has(`${base}${n}`)) return `${base}${n}`;
  return `${base}_${Date.now() % 1000}`;
}
const parentKeysOf = (i) => parentsOf(i).map(parentKey);

/* 형제(동배·반동배) 목록 — 같은 클러치 표를 달았거나, 부모를 하나라도 공유하면 형제 */
function sibIdsOf(id, byId, list) {
  const x = byId[id];
  if (!x) return [];
  const px = parentKeysOf(x, byId);
  return list.filter(y => y.id !== id && (
    (x.clutchGroup && y.clutchGroup === x.clutchGroup) ||
    (px.length > 0 && parentKeysOf(y, byId).some(p => px.indexOf(p) >= 0))
  )).map(y => y.id);
}

/* 같은 클러치(동배) 아이들 — 프로필 혈통 카드가 씁니다 */
function littermatesOf(gecko, all) {
  const list = all || DB.getIndividuals();
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const px = parentKeysOf(gecko, byId);
  return list.filter(y => y.id !== gecko.id && (
    (gecko.clutchGroup && y.clutchGroup === gecko.clutchGroup) ||
    (px.length === 2 && parentKeysOf(y, byId).length === 2 && px.every(p => parentKeysOf(y, byId).indexOf(p) >= 0))
  ));
}

/* v1.9.64 반동배 — 아빠나 엄마 한쪽만 같은 아이들. 동배처럼 붙이면 안 됩니다.
   돌려주는 값: [{ role: 'sire'|'dam', parent: 그 부모, list: [아이들] }] */
function halfSibsOf(gecko, all) {
  const list = all || DB.getIndividuals();
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const litter = new Set(littermatesOf(gecko, list).map(i => i.id));
  const out = [];
  [['sire', gecko.sireId], ['dam', gecko.damId]].forEach(([role, pid]) => {
    if (!pid) return;
    const k = parentKey(pid);
    const l = list.filter(y => y.id !== gecko.id && !litter.has(y.id) && parentKeysOf(y, byId).indexOf(k) >= 0);
    if (l.length) out.push({ role, parent: byId[pid] || null, list: l.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko')) });
  });
  return out;
}

/* 두 아이가 어떤 사이인가 — 없으면 null(남남) */
function relationOf(a, b, all) {
  if (!a || !b || a.id === b.id) return null;
  const list = all || DB.getIndividuals();
  const byId = {}; list.forEach(i => { byId[i.id] = i; });
  const pa = parentsOf(a), pb = parentsOf(b);

  if (pb.indexOf(a.id) >= 0) return { kind: 'parent', level: 'danger', label: `${a.name}는 ${b.name}의 부모예요` };
  if (pa.indexOf(b.id) >= 0) return { kind: 'parent', level: 'danger', label: `${b.name}는 ${a.name}의 부모예요` };

  if (a.clutchGroup && a.clutchGroup === b.clutchGroup)
    return { kind: 'litter', level: 'danger', label: '둘은 같은 클러치에서 나온 동배예요' };

  const ka = parentKeysOf(a, byId), kb = parentKeysOf(b, byId);
  const shared = pa.filter((x, n) => kb.indexOf(ka[n]) >= 0);   // 같은 id의 부모만 같은 부모 (이름이 같아도 다른 장이면 남남)
  if (shared.length >= 2) return { kind: 'litter', level: 'danger', label: '아빠·엄마가 모두 같은 동배예요' };
  if (shared.length === 1) {
    const p = byId[shared[0]];
    return { kind: 'half', level: 'danger', label: `${p ? p.name : '부모 한쪽'}${p ? '가' : ''} 같은 반동배예요(동배나 다름없어요)` };   // v1.9.40 대표님: 아빠만 같아도 교배 불가
  }

  const grandOf = (x) => parentsOf(x).reduce((acc, id) => acc.concat(parentsOf(byId[id])), []);
  if (grandOf(b).indexOf(a.id) >= 0) return { kind: 'grand', level: 'caution', label: `${a.name}는 ${b.name}의 조부모예요` };
  if (grandOf(a).indexOf(b.id) >= 0) return { kind: 'grand', level: 'caution', label: `${b.name}는 ${a.name}의 조부모예요` };

  const sibA = sibIdsOf(a.id, byId, list), sibB = sibIdsOf(b.id, byId, list);
  if (sibA.some(id => pb.indexOf(id) >= 0)) return { kind: 'uncle', level: 'caution', label: `${a.name}는 ${b.name}의 삼촌·이모뻘이에요` };
  if (sibB.some(id => pa.indexOf(id) >= 0)) return { kind: 'uncle', level: 'caution', label: `${b.name}는 ${a.name}의 삼촌·이모뻘이에요` };

  if (pa.some(x => pb.some(y => sibIdsOf(x, byId, list).indexOf(y) >= 0)))
    return { kind: 'cousin', level: 'caution', label: '사촌뻘이에요' };

  return null;
}

/* 붙이기 전에 한마디 — 화면이든 대화든 이 문장을 씁니다 */
function mateWarning(a, b, all) {
  const r = relationOf(a, b, all);
  if (!r) return null;
  return {
    ...r,
    text: r.level === 'danger'
      ? `⛔ ${r.label}.\n너무 가까운 사이라 메이팅은 피해 주세요.`
      : `⚠️ ${r.label}.\n가까운 사이니 붙이시려면 한 번 더 생각해 보시는 게 좋아요.`,
  };
}

/* ══════════════════════════════════════════
   모프 — 확률로 말할 수 있는 것만 확률로 말합니다
   ★ 크레스티드 게코는 무늬·색 대부분이 여러 유전자가 겹친 결과(다인자)라
     확률로 딱 잘라 말할 수 없습니다. 단일 유전자로 알려진 것만 계산하고
     나머지는 "경향"이라고 솔직하게 말합니다. 지어내지 않습니다.
   ══════════════════════════════════════════ */

/* 릴리화이트 — 불완전우성. 슈퍼(양쪽 다 릴리)는 부화하지 못하거나 곧 죽습니다 */
const LILY_WORDS  = ['릴리화이트', '릴리 화이트', '릴리', 'lilywhite', 'lily white', 'lily', 'lw'];
/* 카푸치노 — 불완전우성. 슈퍼는 멜라니스틱(살아납니다) */
const CAPP_WORDS  = ['슈퍼카푸치노', '슈퍼 카푸치노', '멜라니스틱', '카푸치노', '카푸', 'cappuccino', 'melanistic'];
/* 세이블 — 불완전우성. 슈퍼 세이블도 살아납니다 */
const SABLE_WORDS = ['슈퍼세이블', '슈퍼 세이블', '세이블', 'sable'];
/* 프라푸치노 = 카푸치노 + 릴리화이트 콤보 (서로 다른 자리입니다) */
const FRAP_WORDS  = ['프라푸치노', 'frappuccino'];
/* 아잔틱 — 열성. 보인자는 "100헷아잔틱"·"50헷아잔틱"처럼 모프에 적어 둡니다 */
const AXAN_WORDS  = ['아잔틱', '악산틱', '액산틱', 'axanthic'];
/* v1.9.68 초초도 열성입니다 (예전엔 무늬 쪽에 있었습니다) */
const CHOCO_WORDS = ['초초', 'choco'];
/* 여러 유전자가 함께 작용하는 무늬·색 — 확률 계산이 되지 않습니다 */
const POLY_TRAITS = ['할리퀸', '핀스트라이프', '핀스', '달마시안', '브린들', '타이거', '플레임',
  '익스트림', '엑스트림', '크림시클', '트라이컬러', '바이컬러', '팬텀', '솔리드백', '크라운'];

/* ══ v1.9.68 열성 유전자 — 부모 모프로 아기의 헷을 붙입니다 ══
   "100헷초초"·"50% 헷 아잔틱"·"헷100 초초"·"초초헷" 을 읽고, 보이는 것(그냥 "초초")과 나눕니다.
   표기는 취미에서 쓰는 단계(100·66·50·25)로만 붙입니다 — 57헷·40헷 같은 말은 안 씁니다. */
const RECESSIVE_GENES = [
  { key: 'axan', label: '아잔틱', words: AXAN_WORDS },
  { key: 'choco', label: '초초', words: CHOCO_WORDS },
];
const HET_STEPS = [100, 66, 50, 25];
const HET_PRE_RE = /(?:(\d{1,3})\s*%?\s*)?(포스|poss\s*)?(?:헷|het)\s*(?:(\d{1,3})\s*%?)?\s*$/i;
/* 모프 한 줄에서 그 유전자 상태 — null(안 적힘) · { vis: true } · { het: 1~100 }
   v1.9.76 "초초 100헷"·"초초50헷"·"초초(헷)"·"초초 보인자"·"50%초초헷"·"헷초초50%" 처럼 숫자·헷이 뒤에 붙은 것도 헷으로 읽습니다
   (예전엔 보이는 초초로 읽어 50헷이어야 할 아기가 100헷으로 붙었습니다 — 크안이×크울이) */
const HET_WORD = '(?:헷|het|보인자)';
const HET_POST_RE = new RegExp('^\\s*[\\(\\[]?\\s*(?:(\\d{1,3})\\s*%?\\s*)?(포스|poss\\s*)?' + HET_WORD + '\\s*(\\d{1,3})?\\s*%?\\s*[\\)\\]]?', 'i');
function recState(morph, gene) {
  const t = String(morph || '').toLowerCase().replace(/\s+/g, ' ');
  if (!t.trim()) return null;
  const others = RECESSIVE_GENES.filter(g => g !== gene).flatMap(g => g.words.map(w => w.toLowerCase()));
  let best = null;
  for (const w0 of gene.words) {
    const w = w0.toLowerCase();
    let i = t.indexOf(w);
    while (i >= 0) {
      const before = t.slice(Math.max(0, i - 14), i), after = t.slice(i + w.length);
      const m = before.match(HET_PRE_RE);
      let a = after.match(HET_POST_RE);
      if (a) {   // 뒤에 붙은 헷이 다음 유전자 앞말이면("아잔틱 헷 초초") 이 유전자 것이 아닙니다
        const rest = after.slice(a[0].length);
        const end = /\s$/.test(a[0]) || /^(?:$|[,，、/·\s])/.test(rest);
        const nextGene = others.some(o => rest.replace(/^\s*(?:\d{1,3}\s*%?\s*)?/, '').startsWith(o));
        if (!end || nextGene) a = null;
      }
      let het = null;
      if (m) {
        het = (m[1] || m[3]) ? Number(m[1] || m[3]) : (m[2] ? 50 : 100);
        const n2 = !(m[1] || m[3]) && after.match(/^\s*(\d{1,3})\s*%/);   // "헷초초50%"
        if (n2) het = Number(n2[1]);
      } else if (a) {
        const pre = before.match(/(\d{1,3})\s*%\s*$|(\d{1,3})$/);   // "50%초초헷"
        het = (a[1] || a[3]) ? Number(a[1] || a[3]) : a[2] ? 50 : pre ? Number(pre[1] || pre[2]) : 100;
      }
      if (het === null) return { vis: true };
      het = Math.max(1, Math.min(100, het));
      if (!best || het > best.het) best = { het };
      i = t.indexOf(w, i + w.length);
    }
  }
  return best;
}
/* ══ v1.9.77 확실히 못 읽은 헷은 붙이지 않고 물어봅니다 (대표님 2026-12-11) ══
   "헷"·"보인자"·"?" 가 유전자 옆에 있는데 보이는 것으로 읽혔거나, 물음표가 붙은 경우 — 조용히 틀린 값을 넣지 않습니다. */
const HET_ASK_KEY = 'cg_het_ask', HET_ASK_SKIP = 'cg_het_ask_skip';
function recAmbiguous(morph, gene) {
  const t = String(morph || '').toLowerCase().replace(/\s+/g, ' ');
  if (!t.trim() || !gene.words.some(w => t.indexOf(w.toLowerCase()) >= 0)) return false;
  const st = recState(morph, gene);
  const others = RECESSIVE_GENES.filter(g => g !== gene).flatMap(g => g.words.map(w => w.toLowerCase()));
  const oth = others.map(o => o.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const hetW = /헷|het|보인|포스|poss/;
  for (const w0 of gene.words) {
    const w = w0.toLowerCase();
    let i = t.indexOf(w);
    while (i >= 0) {
      let before = t.slice(Math.max(0, i - 8), i), after = t.slice(i + w.length, i + w.length + 9);
      if (oth) {   // 옆 유전자에 붙은 헷은 빼고 봅니다 ("아잔틱 헷초초"의 헷은 초초 것)
        after = after.replace(new RegExp('(?:\\d{1,3}\\s*%?\\s*)?(?:포스|poss)?\\s*(?:헷|het|보인자?)\\s*(?:\\d{1,3}\\s*%?\\s*)?(?:' + oth + ').*$'), '');
        before = before.replace(new RegExp('^.*(?:' + oth + ')\\s*(?:\\d{1,3}\\s*%?\\s*)?(?:헷|het|보인자?)\\s*(?:\\d{1,3}\\s*%?)?'), '');
      }
      const near = before + ' ' + after;
      if (/[?？]/.test(near)) return true;
      if (st && st.vis && hetW.test(near)) return true;
      i = t.indexOf(w, i + w.length);
    }
  }
  return false;
}
const hetAskList = () => { try { return JSON.parse(localStorage.getItem(HET_ASK_KEY) || '[]'); } catch (e) { return []; } };
const hetSkipList = () => { try { return JSON.parse(localStorage.getItem(HET_ASK_SKIP) || '[]'); } catch (e) { return []; } };
function hetQueue(id, key) {
  if (!id) return;
  const l = hetAskList();
  if (l.some(x => x.id === id && x.gene === key)) return;
  l.push({ id, gene: key }); STORE.set(HET_ASK_KEY, JSON.stringify(l.slice(-30)));
  try { window.dispatchEvent(new Event('cg-het-ask')); } catch (e) {}
}
const hetSkipped = (id, key) => !!id && hetSkipList().indexOf(id + '|' + key) >= 0;
/* 부모 한쪽의 모프를 그 유전자 기준으로 — 물어봐야 하면 'ask', "아니에요"라고 했으면 '' */
function recMorphFor(p, g) {
  const mo = p && p.morph;
  if (!mo) return mo;
  if (hetSkipped(p.id, g.key)) return '';
  if (recAmbiguous(mo, g)) return 'ask';
  return mo;
}
/* 대답대로 모프 칸을 맞춥니다 — vis: "초초" · 100/66/50/25: "100헷초초" · 0: 그 유전자 말을 지움 */
function morphWithRecAnswer(morph, gene, ans) {
  const words = gene.words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const re = new RegExp('[\\(\\[]?\\s*(?:\\d{1,3}\\s*%?\\s*)?(?:포스|poss)?\\s*(?:헷|het|보인자?)?\\s*(?:\\d{1,3}\\s*%?\\s*)?(?:' + words
    + ')\\s*(?:[\\(\\[]\\s*)?(?:\\d{1,3}\\s*%?\\s*)?(?:(?:헷|het|보인자?)(?:임|일걸|일듯|인듯|같음|같아요|추정|예상)?)?\\s*(?:\\d{1,3}\\s*%?)?\\s*[?？]?\\s*[\\)\\]]?\\s*[?？]?', 'gi');
  const rest = String(morph || '').replace(re, ' ').replace(/\s+/g, ' ').trim();
  const tag = ans === 'vis' ? gene.label : ans ? ans + '헷' + gene.label : '';
  return [rest, tag].filter(Boolean).join(' ');
}
/* 그 부모가 아기에게 열성 한 짝을 줄 확률 (보임 = 1 · 100헷 = 1/2 · 50헷 = 1/4 · 모름 = 0) */
function recPass(morph, gene) {
  const s = recState(morph, gene);
  return !s ? 0 : s.vis ? 1 : (s.het === 66 || s.het === 67 ? 200 / 3 : s.het) / 200;   // 66헷 = 2/3
}
/* 안 보이는 아이가 헷일 확률(0~1) → 쓰는 단계로 내림 (100·66·50·25, 25 밑은 안 붙임) */
function snapHet(h) {
  const p = h * 100 + 1e-6;
  return HET_STEPS.find(x => p >= x) || 0;
}
/* 엄마·아빠 모프로 아기에게 붙일 말 — [{ gene, tag, vis, pVis, het }] */
function inheritRecessive(sire, dam) {
  const out = [];
  RECESSIVE_GENES.forEach(g => {
    const m1 = recMorphFor(sire, g), m2 = recMorphFor(dam, g);   // v1.9.77 확실히 못 읽으면 붙이지 않고 물어봅니다
    if (m1 === 'ask' || m2 === 'ask') { if (m1 === 'ask') hetQueue(sire.id, g.key); if (m2 === 'ask') hetQueue(dam.id, g.key); return; }
    const q1 = recPass(m1, g), q2 = recPass(m2, g);
    if (!q1 && !q2) return;
    const pVis = q1 * q2;
    if (pVis >= 0.999) { out.push({ gene: g, tag: g.label, vis: true, pVis: 1, het: 0 }); return; }
    const pHet = q1 * (1 - q2) + q2 * (1 - q1);
    const het = snapHet(pHet / (1 - pVis));
    if (het) out.push({ gene: g, tag: het + '헷' + g.label, vis: false, pVis, het });
  });
  return out;
}
/* 헷 표기만 뺀 모프 ("릴리 66헷초초" → "릴리") — 모프가 비었는지 볼 때 씁니다 */
const HET_TAG_RE = new RegExp('(?:\\d{1,3}\\s*%?\\s*)?(?:포스|poss\\s*)?(?:헷|het)\\s*(?:\\d{1,3}\\s*%?\\s*)?(?:'
  + RECESSIVE_GENES.map(g => g.words.join('|')).join('|') + ')', 'gi');
function morphSansHet(morph) {
  return String(morph || '').replace(HET_TAG_RE, ' ').replace(/\s+/g, ' ').trim();
}
/* 새로 말한 모프에 예전 헷 표기를 이어 붙입니다 — 새 모프가 그 유전자를 말하면 새 것만 */
function mergeHetTags(next, prev) {
  const n = String(next || '').trim();
  const keep = [];
  String(prev || '').replace(HET_TAG_RE, (tag) => {
    const g = RECESSIVE_GENES.find(x => recState(tag, x));
    if (g && !recState(n, g) && keep.indexOf(tag.trim()) < 0) keep.push(tag.replace(/\s+/g, '').trim());
    return tag;
  });
  return [n, ...keep].filter(Boolean).join(' ');
}
/* 아기 모프에 부모 기준 헷을 붙인 값 — 바꿀 게 없으면 원래 값 그대로 */
function morphWithInherited(morph, sire, dam) {
  const cur = String(morph || '').trim();
  const add = inheritRecessive(sire, dam).filter(x => !recState(cur, x.gene)).map(x => x.tag);
  return add.length ? [cur, ...add].filter(Boolean).join(' ') : cur;
}
/* 새로 등록하는 아기 — sireId·damId 로 부모를 찾아 모프에 헷을 붙입니다 (모프 칸은 비어 있어도 '모름' 그대로) */
function babyWithHet(baby, all) {
  const list = all || DB.getIndividuals();
  const sire = baby.sireId ? list.find(i => i.id === baby.sireId) : null;
  const dam = baby.damId ? list.find(i => i.id === baby.damId) : null;
  if (!sire && !dam) return baby;
  const morph = morphWithInherited(baby.morph, sire, dam);
  return morph === String(baby.morph || '').trim() ? baby : { ...baby, morph, morphUnknown: !morphSansHet(morph) };
}
/* 이미 태어난 아이들 한꺼번에 — 부모가 등록된 아이만, 손주까지 퍼지도록 몇 번 돕니다. 돌려주는 값: 바꾼 [{id,name,from,to}] */
function backfillInheritedHet() {
  const changed = {};
  for (let pass = 0; pass < 6; pass++) {
    const all = DB.getIndividuals();
    const byId = {}; all.forEach(i => { byId[i.id] = i; });
    let n = 0;
    const next = all.map(i => {
      if (!i || (!i.sireId && !i.damId)) return i;
      const sire = byId[i.sireId], dam = byId[i.damId];
      if (!sire && !dam) return i;
      const to = morphWithInherited(i.morph, sire, dam);
      if (to === String(i.morph || '').trim()) return i;
      n++;
      if (!changed[i.id]) changed[i.id] = { id: i.id, name: i.name, from: i.morph || '' };
      changed[i.id].to = to;
      return { ...i, morph: to, morphUnknown: morphSansHet(to) ? false : !!(i.morphUnknown || !String(i.morph || '').trim()) };
    });
    if (!n) break;
    DB.saveIndividuals(next);
  }
  return Object.values(changed);
}
const HET_FILL_KEY = 'cg_het_fill_v1';
/* 한 번만 — 동기화를 쓰면 처음 받아온 뒤에 (다른 기기 최신 모프를 덮지 않도록) */
function runHetBackfillOnce() {
  try {
    if (localStorage.getItem(HET_FILL_KEY)) return null;
    const ch = backfillInheritedHet();
    STORE.set(HET_FILL_KEY, JSON.stringify({ at: new Date().toISOString(), n: ch.length }));
    if (ch.length) STORE.set('cg_het_fill_log', JSON.stringify(ch.slice(0, 500)));   // 무엇을 바꿨는지 (되돌릴 때 참고)
    return ch;
  } catch (e) { return null; }
}

/* ══ v1.9.76 잘못 읽힌 헷 바로잡기 (한 번만) ══
   v1.9.68~75는 "초초 100헷"·"초초(헷)"처럼 헷이 뒤에 붙은 부모를 '보이는 초초'로 읽어,
   아기에게 50헷 대신 100헷(손주는 25헷 대신 50헷)을 붙였습니다.
   예전 방식으로 붙었을 표기가 아기 모프에 그대로 있을 때만 새 계산으로 바꿉니다 — 대표님이 직접 고친 건 건드리지 않습니다. */
function recStateV168(morph, gene) {
  const t = String(morph || '').toLowerCase().replace(/\s+/g, ' ');
  if (!t.trim()) return null;
  let best = null;
  for (const w0 of gene.words) {
    const w = w0.toLowerCase();
    let i = t.indexOf(w);
    while (i >= 0) {
      const m = t.slice(Math.max(0, i - 14), i).match(HET_PRE_RE);
      const a = t.slice(i + w.length).match(/^\s*(?:헷|het)\s*(\d{1,3})?\s*%?\s*(?=$|[,，、/·])/i);
      let het = null;
      if (m) het = (m[1] || m[3]) ? Number(m[1] || m[3]) : (m[2] ? 50 : 100);
      else if (a) het = a[1] ? Number(a[1]) : 100;
      if (het === null) return { vis: true };
      het = Math.max(1, Math.min(100, het));
      if (!best || het > best.het) best = { het };
      i = t.indexOf(w, i + w.length);
    }
  }
  return best;
}
function recTagWith(read, sireMorph, damMorph, g) {
  const pass = (mo) => { const st = read(mo, g); return !st ? 0 : st.vis ? 1 : (st.het === 66 || st.het === 67 ? 200 / 3 : st.het) / 200; };
  const q1 = pass(sireMorph), q2 = pass(damMorph);
  if (!q1 && !q2) return '';
  const pVis = q1 * q2;
  if (pVis >= 0.999) return g.label;
  const het = snapHet((q1 * (1 - q2) + q2 * (1 - q1)) / (1 - pVis));
  return het ? het + '헷' + g.label : '';
}
function fixMisreadHet() {
  const orig = DB.getIndividuals();
  const byId = {}; orig.forEach(i => { byId[i.id] = i; });
  const now = {}; orig.forEach(i => { now[i.id] = String(i.morph || ''); });
  const changed = {};
  for (let pass = 0; pass < 6; pass++) {
    let n = 0;
    orig.forEach(i => {
      if (!i || (!i.sireId && !i.damId)) return;
      const s0 = byId[i.sireId], d0 = byId[i.damId];
      if (!s0 && !d0) return;
      RECESSIVE_GENES.forEach(g => {
        const oldTag = recTagWith(recStateV168, s0 && s0.morph, d0 && d0.morph, g);
        if (!oldTag || oldTag === g.label) return;
        const ms = s0 ? recMorphFor({ id: s0.id, morph: now[s0.id] }, g) : '', md = d0 ? recMorphFor({ id: d0.id, morph: now[d0.id] }, g) : '';
        let newTag;
        if (ms === 'ask' || md === 'ask') {   // v1.9.77 확실히 못 읽는 부모 — 붙은 헷을 떼고 물어봅니다
          if (ms === 'ask') hetQueue(s0.id, g.key); if (md === 'ask') hetQueue(d0.id, g.key);
          newTag = '';
        } else newTag = recTagWith(recState, ms, md, g);
        if (newTag === oldTag) return;
        const cur = now[i.id];
        const toks = cur.split(/\s+/);
        const k = toks.indexOf(oldTag);
        if (k < 0) return;
        if (newTag) toks[k] = newTag; else toks.splice(k, 1);
        const to = toks.filter(Boolean).join(' ');
        if (to === cur) return;
        now[i.id] = to; n++;
        if (!changed[i.id]) changed[i.id] = { id: i.id, name: i.name, from: String(i.morph || '') };
        changed[i.id].to = to;
      });
    });
    if (!n) break;
  }
  const ids = Object.keys(changed);
  if (ids.length) DB.saveIndividuals(DB.getIndividuals().map(i => changed[i.id]
    ? { ...i, morph: changed[i.id].to, morphUnknown: morphSansHet(changed[i.id].to) ? false : !!i.morphUnknown } : i));
  return Object.values(changed);
}
const HET_FIX_KEY = 'cg_het_fix_v177';   // v1.9.77 물어볼 부모까지 — 한 번 더 돕니다 (이미 고친 아이는 그대로)
function runHetFixOnce() {
  try {
    if (localStorage.getItem(HET_FIX_KEY)) return null;
    const ch = fixMisreadHet();
    STORE.set(HET_FIX_KEY, JSON.stringify({ at: new Date().toISOString(), n: ch.length }));
    if (ch.length) STORE.set('cg_het_fix_log', JSON.stringify(ch.slice(0, 500)));
    return ch;
  } catch (e) { return null; }
}

const hasWord = (txt, words) => words.some(w => txt.indexOf(w) >= 0);

/* 겉모습에서 유전자형을 읽습니다 — 보이는 것만 알 수 있습니다.
   자리마다 짝의 개수(0·1·2)로 셉니다. 릴리는 슈퍼가 살지 못하므로 보이면 늘 1입니다. */
function readGenes(gecko) {
  const raw = (gecko && gecko.morph) || '';
  const t = String(raw).toLowerCase().replace(/\s+/g, ' ');
  const frap = hasWord(t, FRAP_WORDS);
  const superCapp = /슈퍼\s*카푸치노|멜라니스틱/.test(t);
  const superSable = /슈퍼\s*세이블/.test(t);
  return {
    lw: (frap || hasWord(t, LILY_WORDS)) ? 1 : 0,
    capp: superCapp ? 2 : (frap || hasWord(t, CAPP_WORDS)) ? 1 : 0,
    sable: superSable ? 2 : hasWord(t, SABLE_WORDS) ? 1 : 0,
    axan: !!(recState(raw, RECESSIVE_GENES[0]) || {}).vis,   // 보이는 아잔틱 = 열성 두 짝 (v1.9.68 "100헷아잔틱"은 보이는 게 아님)
    poly: POLY_TRAITS.filter(w => t.indexOf(w.toLowerCase()) >= 0),
    raw,
  };
}

/* 불완전우성 한 자리 — 부모가 가진 짝 수(0·1·2)로 자식 비율을 냅니다.
   돌려주는 값은 [일반%, 헤테로(보이는 모프)%, 슈퍼%] */
function incDomSplit(a, b) {
  const g = (n) => (n === 2 ? [0, 1] : n === 1 ? [0.5, 0.5] : [1, 0]);  // [정상 정자·난자, 모프 정자·난자]
  const [a0, a1] = g(a), [b0, b1] = g(b);
  return [a0 * b0, a0 * b1 + a1 * b0, a1 * b1];
}
const pct = (x) => Math.round(x * 100);

/* 두 아이를 붙이면 나올 수 있는 것 */
function morphForecast(a, b) {
  const ga = readGenes(a), gb = readGenes(b);
  const sure = [];      // 확률로 말할 수 있는 것
  const notes = [];     // 꼭 알려드려야 하는 것

  // ① 릴리화이트 — 슈퍼는 살지 못합니다
  let pLily = 0;
  if (ga.lw || gb.lw) {
    const [, het, sup] = incDomSplit(ga.lw, gb.lw);
    if (sup > 0) {
      pLily = het / (1 - sup);                       // 살아남은 아이들 중 비율
      sure.push(`릴리화이트 — 살아남은 아이 중 ${pct(pLily)}%`);
      notes.push(`릴리끼리 붙이면 알 ${pct(sup)}%가 슈퍼 릴리가 되어\n부화하지 못하거나 며칠 안에 죽어요.\n한쪽만 릴리로 붙이시길 권해드려요.`);
    } else {
      pLily = het;
      sure.push(`릴리화이트 — ${pct(het)}%`);
    }
  }

  // ② 카푸치노 (불완전우성, 슈퍼 = 멜라니스틱)
  let pCapp = 0;
  if (ga.capp || gb.capp) {
    const [, het, sup] = incDomSplit(ga.capp, gb.capp);
    pCapp = het;
    if (het) sure.push(`카푸치노 — ${pct(het)}%`);
    if (sup) sure.push(`슈퍼 카푸치노(멜라니스틱) — ${pct(sup)}%`);
  }

  // ③ 세이블 (불완전우성)
  if (ga.sable || gb.sable) {
    const [, het, sup] = incDomSplit(ga.sable, gb.sable);
    if (het) sure.push(`세이블 — ${pct(het)}%`);
    if (sup) sure.push(`슈퍼 세이블 — ${pct(sup)}%`);
    if (ga.capp || gb.capp) {
      notes.push('카푸치노와 세이블이 같은 자리의 유전자인지는\n아직 브리더들 사이에서도 결론이 안 났어요.\n여기 확률은 서로 다른 자리라고 보고 계산한 값이라,\n실제와 다를 수 있어요.');
    }
  }

  // ④ 프라푸치노 = 카푸치노 + 릴리화이트 (서로 다른 자리라 곱해서 계산)
  if (pCapp > 0 && pLily > 0) {
    sure.push(`프라푸치노(카푸치노+릴리) — ${pct(pCapp * pLily)}%`);
  }

  // ⑤ 열성(아잔틱·초초) — v1.9.68 헷까지 셈. 기록이 없는 쪽은 일반으로 봅니다
  RECESSIVE_GENES.forEach(g => {
    const ma = recMorphFor(a, g), mb = recMorphFor(b, g);
    if (ma === 'ask' || mb === 'ask') {   // v1.9.77
      const who = ma === 'ask' ? a : b;
      notes.push(`${who.name || '한쪽'} 모프 "${who.morph}"에서 ${eulreul(g.label)} 보이는 건지 헷인지 확실히 못 읽었어요.\n모프에 "${g.label}"(보임) 또는 "100헷${g.label}"처럼 적어 주시면 계산해 드릴게요.`);
      return;
    }
    const qa = recPass(ma, g), qb = recPass(mb, g);
    if (!qa && !qb) return;
    const pVis = qa * qb, pHet = qa * (1 - qb) + qb * (1 - qa);
    if (pVis >= 0.999) { sure.push(`${g.label} — 전부 (100%)`); return; }
    if (pVis > 0) sure.push(`${g.label} — ${pct(pVis)}%`);
    const het = snapHet(pHet / (1 - pVis));
    if (het) sure.push(`${pVis > 0 ? `${g.label} 안 나온 아이` : '베이비'}는 ${het}헷${g.label}`);
    if (!qa || !qb) notes.push(`${eunneun(g.label)} 열성이에요.\n${(!qa ? a : b).name || '상대'} 쪽은 ${g.label} 기록이 없어 일반으로 보고 계산했어요.\n헷이면 모프에 "100헷${g.label}"처럼 적어 주세요.`);
  });

  // ⑥ 무늬·색 — 확률이 아니라 경향입니다
  const bothPoly = ga.poly.filter(w => gb.poly.indexOf(w) >= 0);
  const anyPoly = [...new Set([...ga.poly, ...gb.poly])];
  const trend = [];
  if (bothPoly.length) {
    const w = bothPoly.join('·');
    trend.push(`둘 다 ${w}${hasJong(w) ? '이지만' : '지만'}, 무늬는 여러 유전자가 함께 작용해서 부모를 닮는다는 보장이 없어요`);
  } else if (anyPoly.length) {
    trend.push(`${anyPoly.join('·')} 쪽 느낌이 섞여 나올 수 있어요`);
  }
  if (trend.length) trend.push('좋은 무늬가 나올 가능성이 조금 올라가는 정도로 봐주세요.\n확률로 계산되는 형질은 아니에요.');

  return { sure, notes, trend, ga, gb };
}

/* 대화로 답할 문장 — "크한이랑 크룡이 붙이면 뭐 나와?" */
function morphAnswer(a, b) {
  const f = morphForecast(a, b);
  const L = [`${a.name} × ${b.name}, 이렇게 볼 수 있어요 🧬`];
  const w = mateWarning(a, b);
  if (w) L.push('', w.text);
  if (!(a.morph || '').trim() && !(b.morph || '').trim()) {
    L.push('', '두 아이 모프가 아직 안 적혀 있어요. "크한이 모프는 릴리화이트야"처럼 알려주시면 계산해드릴게요.');
    return L.join('\n');
  }
  L.push('', `· ${a.name} ${(a.morph || '').trim() || '모프 미기재'}`, `· ${b.name} ${(b.morph || '').trim() || '모프 미기재'}`);
  if (f.sure.length) L.push('', '확률로 말할 수 있는 것', ...f.sure.map(x => '· ' + x));
  else L.push('', '확률로 계산할 수 있는 유전자(릴리화이트·카푸치노·세이블·아잔틱·초초)는 없어요.');
  if (f.trend.length) L.push('', '무늬는 확률로 못 말해요', ...f.trend.map(x => '· ' + x));
  if (f.notes.length) L.push('', '알아두실 점', ...f.notes.map(x => '· ' + x));
  L.push('', '확률은 알 하나하나에 매번 새로 적용돼요.\n네 개 낳는다고 정확히 그 비율로 나오지는 않습니다.');
  return L.join('\n');
}

/* ══ 짝 추천 — 붙여도 되는 아이부터 골라 드립니다 ══ */
const SAFE_FEMALE_G = 35;   // 암컷은 이 정도는 돼야 산란이 안전하다고 봅니다

function lastWeightOf(id, evs) {
  const g = (evs || DB.getEvents())
    .filter(e => e.individualId === id && e.type === 'growth' && e.data && e.data.weight)
    .sort((x, y) => (x.date < y.date ? 1 : -1))[0];
  return g ? Number(g.data.weight) : null;
}

function mateSuggestions(target, all, evs) {
  const list = all || DB.getIndividuals();
  const events = evs || DB.getEvents();
  if (!target || !target.gender || target.gender === 'unknown') return { error: 'gender' };
  const want = target.gender === 'male' ? 'female' : 'male';
  // ⚠️ 예전엔 `!i.external` 이라 오타로 외부 개체가 짝 후보에 섞였습니다. isHere 로 한 번에 거릅니다
  const pool = list.filter(i => i.id !== target.id && i.gender === want && isHere(i));
  if (!pool.length) return { error: 'empty', want };

  const rows = pool.map(i => {
    const rel = relationOf(target, i, list);
    const wt = lastWeightOf(i.id, events);
    const fem = i.gender === 'female' ? i : target;
    const femW = fem.id === i.id ? wt : lastWeightOf(target.id, events);
    const f = morphForecast(target, i);
    const flags = [];
    if (femW != null && femW < SAFE_FEMALE_G) flags.push(`${fem.name} ${femW}g — 암컷은 ${SAFE_FEMALE_G}g은 넘겨서\n붙이시는 게 안전해요`);
    if (readGenes(target).lw && readGenes(i).lw) flags.push('릴리끼리라 알 4개 중 1개는 부화하지 못해요');
    return {
      ind: i, rel, flags, f,
      score: (rel ? (rel.level === 'danger' ? -100 : -20) : 0) + (flags.length ? -10 : 0) + (f.sure.length ? 5 : 0),
    };
  }).sort((x, y) => y.score - x.score);

  return { rows, ok: rows.filter(r => !r.rel || r.rel.level !== 'danger') };
}

function mateAnswer(target) {
  const r = mateSuggestions(target);
  if (r.error === 'gender') return `${target.name}는 성별이 아직 미구분이에요. "${target.name} 수컷이야"처럼 알려주시면 짝을 골라드릴게요 🦎`;
  if (r.error === 'empty') return `짝이 될 ${r.want === 'male' ? '수컷' : '암컷'}이 아직 없어요.`;
  const L = [`${target.name}랑 붙일 만한 아이예요 💞`];
  const good = r.ok.slice(0, 3);
  if (!good.length) {
    L.push('', '지금 있는 아이들과는 전부 너무 가까운 사이예요.\n밖에서 짝을 찾으시는 게 좋겠어요.');
  } else {
    good.forEach((g, n) => {
      const bits = [];
      if (g.rel) bits.push(g.rel.label);
      if (g.f.sure.length) bits.push('나올 수 있는 것 — ' + g.f.sure.join(', '));
      if (g.flags.length) bits.push(...g.flags);
      if (!g.rel && !g.flags.length) bits.push('혈연이 겹치지 않아요');
      L.push('', `${n + 1}. ${genderEmoji(g.ind.gender)} ${g.ind.name}${(g.ind.morph || '').trim() ? ' · ' + g.ind.morph.trim() : ''}`,
        ...bits.map(b => '   · ' + b));
    });
  }
  const bad = r.rows.filter(x => x.rel && x.rel.level === 'danger');
  if (bad.length) L.push('', `붙이면 안 되는 아이 — ${bad.map(x => x.ind.name).join(', ')} (${bad[0].rel.kind === 'parent' ? '부모·자식' : '동배'} 관계)`);
  const ex = good[0] ? `"${target.name}랑 ${good[0].ind.name} 붙이면 뭐 나와?"` : '"○○랑 ○○ 붙이면 뭐 나와?"';
  L.push('', `${ex}라고 물어보시면 자세한 모프 계산도 해드려요 🧬`);
  return L.join('\n');
}

/* 화면에 띄울 알림 = 사용자가 직접 만든 알림 + 계산으로 만든 부화·산란 예정
   예정일은 저장하지 않습니다(온도·기록이 바뀌면 바로 따라오게). */
function allAlerts() {
  const stored = DB.getReminders().filter(r => r.type !== 'hatching_expected' && r.type !== 'laying_expected');
  const hatch = clutchRows().filter(r => r.waiting).map(r => ({
    id: 'H:' + r.e.id,
    individualId: r.e.individualId,
    geckoName: r.pairName,
    type: 'hatching_expected',
    date: r.etaISO,
    nth: r.nth,
    message: `${r.nth}차 부화 예정 · ${fmtDate(r.e.date)} 산란`,
    detail: `${fmtDate(r.e.date)} 산란`,
    layingId: r.e.id,
    derived: true,
  }));
  /* ★ 계산은 layingForecasts 가 전부 해둡니다.
     여기서는 "지금 보여줄 것"만 고릅니다 — 시즌을 닫았거나 방금 확인한 아이는 뺍니다. */
  const lay = layingForecasts().filter(f => !f.seasonEnded && !f.snoozeLeft && !f.quiet).map(f => ({
    id: 'L:' + f.indId,
    individualId: f.indId,
    geckoName: f.pairName,
    momName: f.name,
    type: 'laying_expected',
    date: f.eta,
    nth: f.nth,
    message: f.count
      ? `${f.nth}차 산란 예정 · 약 ${f.interval}일 간격 (${f.basis})`
      : `${f.nth}차 산란 예정 · 메이팅 +${f.interval}일`,
    detail: f.count ? `약 ${f.interval}일 간격 · ${f.basis}` : `메이팅 +${f.interval}일`,
    late: f.late,
    overdue: f.overdue,                     // 2주 넘게 지났으면 경고로 그립니다
    derived: true,
  }));
  return [...stored, ...hatch, ...lay].sort((a, b) => (a.date > b.date ? 1 : -1));
}

// 예전 버전이 저장해 둔 '부화·산란 예정' 알림은 이제 계산으로 대체되므로 한 번만 정리합니다
/* 예전에 얼굴(대표사진)로 통째 복사해 둔 사진을 "가리키기"로 바꿉니다.
   ★ 기록에 똑같은 사진이 있는 아이만 바꿉니다. 짝이 없는 사진은 그대로 둡니다 —
     가리킬 곳이 없는데 지우면 그 아이 얼굴이 사라지니까요.
   한 번 돌고 나면 avatar 가 비어 있어 다음부터는 아무 일도 하지 않습니다. */
function dedupeAvatars() {
  const inds = DB.getIndividuals();
  const evs = DB.getEvents();
  let changed = 0;
  const next = inds.map(i => {
    if (!i.avatar || i.avatarRef) return i;
    const hit = evs.find(e => e.individualId === i.id && e.data && e.data.photo === i.avatar);
    if (!hit) return i;
    changed++;
    return { ...i, avatarRef: hit.id, avatar: '' };
  });
  if (changed) DB.saveIndividuals(next);
  return changed;
}

function purgeStoredHatchReminders() {
  const rs = DB.getReminders();
  const next = rs.filter(r => r.type !== 'hatching_expected' && r.type !== 'laying_expected');
  if (next.length !== rs.length) DB.saveReminders(next);
  return rs.length - next.length;
}

/* ── 밥 주는 날 관리 ──
   보통 개체별로 따로 주지 않고 "오늘 한 바퀴 돈다"에 가깝습니다.
   그래서 마지막으로 밥을 준 날 + 설정한 간격 = 다음 급여일로 잡고, 그날 한 번에 체크합니다. */
const FEED_INTERVAL_DEFAULT = 3;   // 며칠에 한 번 주는지
const FEED_WARN_DEFAULT = 7;       // 며칠째 안 먹으면 걱정하는지
const FEED_GAPS = [1, 2, 3, 4, 5, 7];

/* 밥 주는 방식 두 가지 (v1.6)
   ★ 일수 간격으로 주는 분도 있고, "화·금" 처럼 요일을 정해두고 주는 분도 있습니다.
     둘 중 무엇이든 결과는 "다음에 줄 날(nextDay)" 하나로 모입니다 —
     캘린더도 브리핑도 밥주기 화면도 그 하나만 봅니다. */
const feedMode = (s) => ((s || DB.getSettings() || {}).feedMode === 'days' ? 'days' : 'gap');
const feedDays = (s) => {
  const v = (s || DB.getSettings() || {}).feedDays;
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map(Number).filter(n => n >= 0 && n <= 6))].sort((a, b) => a - b);
};
const feedDaysLabel = (days) => (days || []).map(n => WEEKDAY_KO[n]).join('·');

/* 오늘(또는 준 날) 이후로 처음 오는 지정 요일 — 오늘이 그 요일이면 오늘입니다 */
function nextFeedDay(days, fromISO) {
  if (!days || !days.length) return null;
  const base = new Date(fromISO || todayStr());
  for (let k = 0; k <= 7; k++) {
    const d = new Date(base.getTime() + k * 86400000);
    if (days.indexOf(d.getDay()) >= 0) return localISO(d);
  }
  return null;
}

const feedInterval = () => {
  const v = Number((DB.getSettings() || {}).feedInterval);
  return v >= 1 && v <= 14 ? v : FEED_INTERVAL_DEFAULT;
};
const feedWarn = () => {
  const v = Number((DB.getSettings() || {}).feedWarn);
  return v >= 3 && v <= 30 ? v : FEED_WARN_DEFAULT;
};
// 먹은 것으로 치는 기록인가 (안 먹음·건너뜀은 제외)
const isAte = (e) => !(e.data && (e.data.ate === false || e.data.skipped));

/* ══ v1.9.78 밥 박자 (대표님 2026-12-20) ══
   "살다 보면 밥을 늦게 주거나 일찍 줄 수도 있지. 그치만 3일 간격을 계속 유지하고 싶을 수 있고,
    일정이 아닌 날 밥을 줬다면 오늘을 기점으로 다시 간격을 딸지 묻고, 그러자 하면 캘린더 일정을 쫙 바꿔 줘"
   · feedAnchor = 박자의 기준일. 밥 주는 날 = 기준일 + 간격×k
   · 기준일이 없으면 예전처럼 "마지막으로 준 날 + 간격" (기존 사용자는 처음 제때 준 날 조용히 박자가 잡힙니다)
   · 일정 아닌 날 오늘 밥을 적으면 한 번 묻습니다 — 네: 오늘이 새 기준일 / 아니요: 원래 박자 그대로 */
const FEED_ASK_KEY = 'cg_feed_ask';
const feedAnchor = () => {
  const v = (DB.getSettings() || {}).feedAnchor;
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
};
function feedNextOnRhythm(anchorISO, interval, lastRound, today) {
  if (!anchorISO) return lastRound ? addDaysISO(lastRound, interval) : today;
  const start = lastRound && lastRound >= anchorISO ? lastRound : addDaysISO(anchorISO, -1);
  const gap = daysBetween(anchorISO, start);
  const k = gap < 0 ? 0 : Math.floor(gap / interval) + 1;
  return addDaysISO(anchorISO, k * interval);
}
const feedOnRhythm = (anchorISO, interval, d) => {
  const g = daysBetween(anchorISO, d);
  return ((g % interval) + interval) % interval === 0;
};
/* 오늘 밥 기록이 들어오기 직전에 부릅니다 — 박자에 맞으면 조용히 박자를 잡고, 아니면 물어볼 거리를 남깁니다 */
function feedRhythmCheck(added) {
  try {
    if (DEMO.on() || feedMode() !== 'gap') return;
    const today = todayStr();
    if (!(added || []).some(e => e && e.type === 'feeding' && e.date === today)) return;
    const set = DB.getSettings() || {};
    if (set.feedAskDay === today) return;   // 오늘은 이미 정했어요
    const evs = DB.getEvents().filter(e => e.type === 'feeding');
    if (evs.some(e => e.date === today)) return;   // 오늘 두 번째 기록부터는 묻지 않습니다
    const interval = feedInterval();
    const anchorISO = feedAnchor();
    const last = evs.reduce((a, e) => (!a || e.date > a) ? e.date : a, null);
    const planned = feedNextOnRhythm(anchorISO, interval, last, today);
    const on = anchorISO ? feedOnRhythm(anchorISO, interval, today) : (!last || planned === today);
    if (on) {
      if (!anchorISO) DB.saveSettings({ ...set, feedAnchor: today, feedAskDay: today });
      return;
    }
    STORE.set(FEED_ASK_KEY, JSON.stringify({ day: today, planned, interval }));
    setTimeout(() => { try { window.dispatchEvent(new Event('cg-feed-ask')); } catch (e) {} }, 0);
  } catch (e) {}
}
const feedAskPending = () => {
  try {
    const q = JSON.parse(localStorage.getItem(FEED_ASK_KEY) || 'null');
    if (!q || q.day !== todayStr() || feedMode() !== 'gap') return null;
    if ((DB.getSettings() || {}).feedAskDay === q.day) return null;
    return q;
  } catch (e) { return null; }
};
/* 대답 — yes: 오늘부터 다시 간격 / no: 원래 박자 (기준일이 없던 분은 원래 예정일을 기준일로) */
function feedAskAnswer(yes) {
  const q = feedAskPending();
  STORE.drop(FEED_ASK_KEY);
  if (!q) return null;
  const set = DB.getSettings() || {};
  const anchorISO = yes ? q.day : (feedAnchor() || q.planned);
  DB.saveSettings({ ...set, feedAnchor: anchorISO, feedAskDay: q.day });
  return feedPlan();
}

function feedPlan(individuals, events) {
  const inds = (individuals || DB.getIndividuals()).filter(isHere);
  const evs = (events || DB.getEvents()).filter(e => e.type === 'feeding');
  const today = todayStr();
  const lastRound = evs.reduce((a, e) => (!a || e.date > a) ? e.date : a, null);
  const mode = feedMode();
  const days = feedDays();
  const byDays = mode === 'days' && days.length > 0;
  const interval = feedInterval();
  /* 고정 요일이면 "오늘부터 처음 오는 그 요일", 간격이면 "마지막으로 준 날 + 간격"
     v1.9.78 박자(feedAnchor)가 있으면 "박자 위에서 마지막으로 준 날 다음 칸" — 일정 아닌 날 줘도 박자를 지킵니다 */
  const nextDay = byDays
    ? nextFeedDay(days, today)
    : feedNextOnRhythm(feedAnchor(), interval, lastRound, today);
  const dLeft = daysUntil(nextDay);
  const planLabel = byDays ? `${feedDaysLabel(days)} 고정` : `${interval}일 간격`;

  const ateBy = {}, seenBy = {}, suppBy = {};
  evs.forEach(e => {
    if (!seenBy[e.individualId] || seenBy[e.individualId] < e.date) seenBy[e.individualId] = e.date;
    if (!isAte(e)) return;
    if (!ateBy[e.individualId] || ateBy[e.individualId] < e.date) ateBy[e.individualId] = e.date;
    /* v1.9.75 — 첨가제마다 마지막으로 먹은 날 (먹은 기록만) */
    (e.data && e.data.supplements || []).forEach(k => {
      const m = suppBy[e.individualId] || (suppBy[e.individualId] = {});
      if (!m[k] || m[k] < e.date) m[k] = e.date;
    });
  });
  const doneToday = new Set(evs.filter(e => e.date === today).map(e => e.individualId));
  const daysSinceAte = (id) => ateBy[id] ? Math.floor((new Date(today) - new Date(ateBy[id])) / 86400000) : null;
  const worried = inds
    .map(i => ({ ind: i, last: ateBy[i.id] || null, days: daysSinceAte(i.id) }))
    .filter(x => x.days !== null && x.days >= feedWarn())
    .sort((a, b) => b.days - a.days);

  return { inds, evs, lastRound, nextDay, dLeft, due: dLeft <= 0, interval,
           mode, days, byDays, planLabel,
           ateBy, seenBy, suppBy, doneToday, worried, remaining: inds.filter(i => !doneToday.has(i.id)) };
}

/* 캘린더가 앞으로 며칠치를 미리 찍어둘지 — 대표님 확정: 석 달(2026-09-11).
   ★ 이 숫자 하나만 고치면 캘린더가 보여주는 범위가 바뀝니다. */
const CALENDAR_AHEAD_DAYS = 92;

/* 앞으로 줄 날들 — 캘린더가 석 달치를 미리 찍는 데 씁니다.
   ★ 간격이든 고정 요일이든 여기 하나만 부릅니다. 날짜 계산을 화면에서 다시 하지 마세요. */
function feedSchedule(untilISO, plan) {
  const fp = plan || feedPlan();
  const out = [];
  let d = fp.nextDay, guard = 0;
  // 매일 주는 분도 석 달이면 92번이라 넉넉히 잡습니다
  while (d && d <= untilISO && guard++ < 200) {
    out.push(d);
    const tomorrow = localISO(new Date(new Date(d).getTime() + 86400000));
    d = fp.byDays
      ? nextFeedDay(fp.days, tomorrow)
      : (fp.interval > 0 ? localISO(new Date(new Date(d).getTime() + fp.interval * 86400000)) : null);
  }
  return out;
}

/* ══════════════════════════════════════════
   폰 밖으로 나가는 알림 (웹 푸시) — v1.5

   앱을 켜지 않아도 잠금화면에 뜨는 그 알림입니다.

   ★ 무엇을 언제 보낼지는 "여기 한 곳"에서만 정합니다 (pushPlan).
     서버는 규칙을 모릅니다 — 앱이 만들어 올린 일정표에서 오늘 날짜 줄만 꺼내 보냅니다.
     부화 예정일·밥 주는 날 계산이 두 군데로 갈라지지 않게 하기 위해서입니다.

   보내는 것은 대표님이 고르신 세 가지뿐입니다 (2026-09-13 확정, 2026-11-03 산란 추가).
     ① 부화 예정 — 3일 전과 당일
     ② 밥 주는 날 — 그날 아침
     ③ 산란 예정 — 3일 전과 당일, 10~4월 예정일은 3일 뒤에도 (v1.9.44~45)
   매일 아침 8시에 그날 몫을 묶어서 한 통으로 보냅니다.

   제약 (지키지 않으면 알림이 안 옵니다)
     · 아이폰은 홈 화면에 추가한 뒤에만 받을 수 있습니다 (iOS 16.4+)
     · 서버 동기화(로그인)가 켜져 있어야 합니다 — 누구에게 보낼지 알아야 하니까요
     · 권한 요청은 반드시 사용자가 버튼을 누른 직후에만 뜹니다
   ══════════════════════════════════════════ */
const PUSH_AHEAD = 3;          // 부화·산란 예정 며칠 전에 미리 알릴지
const PUSH_PLAN_MAX = 400;     // 일정표 한 사람당 최대 줄 수

/* 서버가 준 공개키(base64url)를 브라우저가 원하는 바이트 배열로 */
function urlB64ToBytes(s) {
  const t = (s || '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - (t.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/* 오늘부터 석 달치 알림 일정표 — 서버는 이 표만 봅니다 */
function pushPlan(individuals, events) {
  const today = todayStr();
  const until = localISO(new Date(Date.now() + CALENDAR_AHEAD_DAYS * 86400000));
  const out = [];

  // ① 부화 예정 — 사흘 전 한 번, 당일 한 번
  clutchRows(individuals, events).forEach(r => {
    if (!r.waiting || !r.etaISO || r.etaISO > until) return;
    const eggs = (r.units || []).length;
    const body = `${fmtDateShort(r.e.date)} 산란${eggs ? ` · 알 ${eggs}개` : ''}`;
    const pre = localISO(new Date(new Date(r.etaISO).getTime() - PUSH_AHEAD * 86400000));
    if (pre >= today) out.push({ d: pre, k: 'hatch', t: `${r.pairName} ${r.nth}차 알, 3일 뒤가 부화 예정이에요 🐣`, b: body });
    if (r.etaISO >= today) out.push({ d: r.etaISO, k: 'hatch', t: `${r.pairName} ${r.nth}차 알이 나올 때가 됐어요 🐣`, b: body });
  });

  /* ③ v1.9.44 산란 예정 — 3일 전 한 번, 당일 한 번 (대표님 2026-11-03, 9월에 뺐던 것을 다시 넣음)
     눌러서 들어오면 산란 체크표가 열립니다. 시즌을 닫은 아이는 보내지 않습니다. */
  layingForecasts(individuals, events).forEach(f => {
    if (f.seasonEnded || f.eta > until) return;
    const t0 = `${f.pairName} ${f.nth}차`, b = `${fmtDateShort(f.eta)} 산란 예정 · 낳으면 산란 체크표에서 눌러 주세요`;
    const pre = addDaysISO(f.eta, -PUSH_AHEAD);
    if (pre >= today) out.push({ d: pre, k: 'lay', t: `${t0} 산란 예정이 3일 뒤예요 🥚`, b });
    if (f.eta >= today) out.push({ d: f.eta, k: 'lay', t: `${t0} 오늘이 산란 예정일이에요 🥚`, b });
    /* 10~4월(겨울철 예정일)은 3일 뒤에도 한 번 더 — 아직 안 낳았으면 그때도 예정이 그대로라 이 줄이 남습니다 (대표님 2026-11-03) */
    const post = addDaysISO(f.eta, PUSH_AHEAD);
    if (layWarnDays(f.eta) === LAY_LATE_WARN_WINTER && post >= today && post <= until)
      out.push({ d: post, k: 'lay', t: `${t0} 산란 예정일이 3일 지났어요 🥚`, b: `${fmtDateShort(f.eta)} 예정 · 아직이면 겨울이라 늦을 수 있어요. 낳았으면 체크표에서 눌러 주세요` });
  });

  // ② 밥 주는 날 — 고정 요일이든 며칠 간격이든 feedSchedule 한 곳에서 나옵니다
  const fp = feedPlan(individuals, events);
  feedSchedule(until, fp).forEach(d => {
    if (d < today) return;
    out.push({ d, k: 'feed', t: '오늘은 밥 주는 날이에요 🍽️', b: fp.planLabel || '' });
  });

  return out.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0)).slice(0, PUSH_PLAN_MAX);
}

const PUSH = {
  listeners: new Set(),
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); },
  emit() { this.listeners.forEach(fn => { try { fn(); } catch (e) {} }); },

  /* ── 이 기기가 할 수 있는가 ── */
  supported() {
    return typeof navigator !== 'undefined' && 'serviceWorker' in navigator
      && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
  },
  isIOS() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) || '';
    return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof document !== 'undefined' && 'ontouchend' in document);
  },
  standalone() {
    try {
      return (typeof navigator !== 'undefined' && navigator.standalone === true)
        || (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches);
    } catch (e) { return false; }
  },

  /* 지금 상태 한 낱말로 — 화면은 이것만 보고 그립니다 */
  state() {
    if (!this.supported()) return 'unsupported';
    if (this.isIOS() && !this.standalone()) return 'need-install';
    if (!SYNC.active()) return 'need-login';
    if (typeof Notification !== 'undefined' && Notification.permission === 'denied') return 'denied';
    return this.isOn() ? 'on' : 'off';
  },

  isOn() { try { return localStorage.getItem('cg_push_on') === '1'; } catch (e) { return false; } },
  setOn(v) { v ? STORE.set('cg_push_on', '1') : STORE.drop('cg_push_on'); this.emit(); },

  prefs() {
    const s = DB.getSettings() || {};
    return { hatch: s.pushHatch !== false, feed: s.pushFeed !== false, lay: s.pushLay !== false };
  },

  /* ── 서버에서 공개키 받아오기 ──
     앱에 박아두지 않는 이유: 대표님이 나중에 열쇠를 바꾸셔도 앱을 다시 배포하지 않아도 됩니다. */
  async vapidKey() {
    let cached = '';
    try { cached = localStorage.getItem('cg_push_key') || ''; } catch (e) {}
    if (cached) return cached;
    const res = await SYNC.api('/functions/v1/push/key', { method: 'GET' });
    if (!res.ok) throw new Error('서버에 알림 설정이 아직 안 돼 있어요');
    const j = await res.json();
    if (!j || !j.key) throw new Error('서버에 알림 설정이 아직 안 돼 있어요');
    STORE.set('cg_push_key', j.key);
    return j.key;
  },

  async subscription() {
    if (!this.supported()) return null;
    try {
      const reg = await navigator.serviceWorker.ready;
      return await reg.pushManager.getSubscription();
    } catch (e) { return null; }
  },

  /* 앱을 켤 때 실제 상태와 맞춰둡니다 (폰 설정에서 껐을 수도 있으니) */
  async refresh() {
    if (!this.supported()) return false;
    const sub = await this.subscription();
    const real = !!sub && (typeof Notification === 'undefined' || Notification.permission === 'granted');
    if (real !== this.isOn()) this.setOn(real);
    return real;
  },

  async saveSub(sub) {
    const j = sub.toJSON();
    const p = this.prefs();
    const res = await SYNC.api('/rest/v1/cg_push_subs', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({
        endpoint: j.endpoint,
        user_id: SYNC.userId(),
        p256dh: (j.keys && j.keys.p256dh) || '',
        auth: (j.keys && j.keys.auth) || '',
        hatch: p.hatch, feed: p.feed, lay: p.lay,
        label: this.isIOS() ? '아이폰' : '안드로이드/PC',
      }),
    });
    if (!res.ok) throw new Error(await SYNC.parseErr(res));
  },

  /* ── 켜기 ── 반드시 버튼을 누른 그 순간에 불러야 합니다 */
  async enable() {
    if (!this.supported()) throw new Error('이 브라우저는 알림을 지원하지 않아요');
    if (this.isIOS() && !this.standalone()) throw new Error('아이폰은 홈 화면에 추가한 뒤에 켤 수 있어요');
    if (!SYNC.active()) throw new Error('먼저 서버 동기화를 연결해주세요');

    const key = await this.vapidKey();
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      throw new Error(perm === 'denied'
        ? '알림이 차단됐어요. 폰 설정에서 이 앱의 알림을 켜주세요'
        : '알림 허용을 취소하셨어요');
    }

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    // 열쇠가 바뀌었으면 옛 구독은 버리고 새로 맺습니다
    let used = '';
    try { used = localStorage.getItem('cg_push_used') || ''; } catch (e) {}
    if (sub && used && used !== key) { try { await sub.unsubscribe(); } catch (e) {} sub = null; }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToBytes(key) });

    await this.saveSub(sub);
    STORE.set('cg_push_used', key);
    this.setOn(true);
    try { TRACK.step('push'); } catch (e) {}
    await this.syncPlan();
    return true;
  },

  /* ── 끄기 ── 서버 목록에서도 지웁니다 */
  async disable() {
    const sub = await this.subscription();
    if (sub) {
      try {
        await SYNC.api('/rest/v1/cg_push_subs?endpoint=eq.' + encodeURIComponent(sub.endpoint), { method: 'DELETE' });
      } catch (e) {}
      try { await sub.unsubscribe(); } catch (e) {}
    }
    this.setOn(false);
    return true;
  },

  /* 받을 종류 바꾸기 — 이 기기 것만 바뀝니다 */
  async savePrefs(patch) {
    const s = { ...(DB.getSettings() || {}), ...patch };
    DB.saveSettings(s);
    this.emit();
    const sub = await this.subscription();
    if (!sub || !SYNC.active()) return;
    const p = this.prefs();
    try {
      await SYNC.api('/rest/v1/cg_push_subs?endpoint=eq.' + encodeURIComponent(sub.endpoint), {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ hatch: p.hatch, feed: p.feed, lay: p.lay }),
      });
    } catch (e) {}
  },

  /* 시험 한 통 — 제대로 오는지 대표님이 직접 확인하실 수 있게 */
  async test() {
    const res = await SYNC.api('/functions/v1/push/test', { method: 'POST', body: '{}' });
    if (!res.ok) throw new Error(await SYNC.parseErr(res));
    return res.json();
  },

  /* ── 일정표 올리기 ──
     동기화가 끝날 때마다 다시 올립니다. 서버에 표가 없거나 아직 준비 전이면 조용히 넘어갑니다
     — 알림 때문에 기록 동기화가 실패하면 안 되니까요. */
  async syncPlan() {
    if (!this.isOn() || !SYNC.active()) return false;
    const uid = SYNC.userId();
    if (!uid) return false;
    try {
      const res = await SYNC.api('/rest/v1/cg_push_plan', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify({ user_id: uid, plan: pushPlan() }),
      });
      return res.ok;
    } catch (e) { return false; }
  },
};

/* 크레건설 출생(CG) 판정 — 우리 기록으로 부모를 아는 아이는 우리 집에서 나온 아이입니다.
   직접 등록한 아이는 프로필에서 손으로 켜고 끌 수 있습니다. */
/* 우리 집에서 나온 아이 표시 — 화면에는 MY 로 나옵니다.
   (저장 필드 이름 isFromCreGunseol/cgOff 는 기존 데이터 호환 때문에 그대로 둡니다) */
/* v1.9.55 대표님 2026-11-07 "데려온 애가 어떻게 MY겠어" — 데려왔다고 한 아이(adopted)는 부모를 알아도 저절로 MY 가 되지 않습니다.
   프로필에서 MY 를 직접 켜면(isFromCreGunseol=true) 그게 우선입니다. */
const isMine = (i) => !!i && !i.cgOff && !i.isExternal && (i.isFromCreGunseol === true || (!i.adopted && !i.adoptFrom && !!(i.sireId || i.damId)));   // v1.9.56 외부 개체·공유로 받은 아이도 MY 아님
/* 데려온 아이 표시 — 입양처·입양가를 적거나 "데려왔어"라고 하면 붙입니다 */
function markAdopted(indId) {
  const g = DB.getIndividuals().find(i => i.id === indId);
  if (!g || (g.adopted && g.isFromCreGunseol !== true)) return false;
  DB.updateIndividual(indId, { adopted: true, isFromCreGunseol: false });
  return true;
}
/* 예전에 입양처·입양가를 적어 둔 아이에게 한 번만 붙입니다 (MY 를 직접 켠 아이는 건드리지 않음) */
function markAdoptedFromMemos() {
  /* v1.9.57 한 번만 하던 것을 열 때마다 — 다른 기기의 입양 메모가 나중에 동기화로 들어와도 빠지지 않게 */
  const inds = DB.getIndividuals(), byId = {};
  inds.forEach(i => { byId[i.id] = i; });
  const ids = new Set();
  DB.getEvents().forEach(e => { if (e.type === 'memo' && /입양처\s*:|입양가/.test((e.data && e.data.notes) || '')) ids.add(e.individualId); });
  let n = 0;
  ids.forEach(id => { const g = byId[id]; if (g && !g.adopted && g.isFromCreGunseol !== true) { DB.updateIndividual(id, { adopted: true }); n++; } });
  return n;
}

// 필터 칩 색
const CHIP_ON  = { background: 'var(--accent)', color: 'var(--on-accent)', border: '1px solid var(--accent)' };
const CHIP_OFF = { background: 'var(--bg2)', color: 'var(--text2)', border: '1px solid var(--border)' };

// 공유 기능: 서버(Supabase) 연동 전까지 UI 숨김 (shareCode 데이터는 유지)
const SHOW_SHARE = false;

// 예정일 대비 실제일 차이 문구
function diffPhrase(diffDays) {
  if (diffDays === 0) return '예정일과 정확히 일치';
  return diffDays > 0 ? `예정보다 ${diffDays}일 늦음` : `예정보다 ${-diffDays}일 빠름`;
}
// 개체의 특정 예정 알림 중 실제일과 가장 가까운 것 찾기 (60일 이내)
/* v1.9.32 산란이 예정보다 며칠 빠르고 늦었나 — 화면과 같은 예정일(그 아이 평균)과 비교합니다 */
function layExpected(id, date, data) {
  const fc = layingForecasts().find(f => f.indId === id);
  if (fc && Math.abs(daysBetween(fc.eta, date)) <= 60) { data.expectedDate = fc.eta; data.diffDays = daysBetween(fc.eta, date); }
}
const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
function layPlusDays(pending) {
  let p = null; try { clutchRows(); p = clutchRows.plan; } catch (e) {}
  const ds = [...new Set(pending.filter(f => f.type === 'laying').map(f => {
    const m = DB.getIndividuals().find(i => i.id === f.targetId);
    return p ? p(f.targetId, m ? m.name : '').days : hatchDaysNow();
  }))];
  return ds.join('·') || hatchDaysNow();
}

const nameCore = (n) => {
  // v1.9.15 "세이블헷(렙타일갤러리)"처럼 괄호·기호가 붙은 남의 집 아이 이름은 괄호를 떼고 봅니다 ("로)1호"가 되던 것)
  let s = (n || '').replace(/\([^)]*\)|（[^）]*）|\[[^\]]*\]/g, '').replace(/[^가-힣A-Za-z0-9]/g, '').trim();
  if (s.length > 1 && s.endsWith('이')) s = s.slice(0, -1);
  return s.length ? s[s.length - 1] : '';
};
/* v1.9.47 대화로 담은 부화의 아빠·아기 이름·아기별 모프 — 확인 화면 미리보기와 저장이 같은 답을 씁니다 (대표님 2026-11-03 제보)
   ★ 아빠는 "그 알둥지(클러치)의 아빠"가 먼저입니다. 예전엔 아이디로 적힌 아빠만 찾아서,
     이름으로만 적힌 아빠(엑셀 가져오기·남의 아이)면 아빠 없이 "안1호"가 됐습니다(형제는 "안울1호"). */
function hatchBabyPlan(f, all) {
  all = all || DB.getIndividuals();
  const d = f.data || {}, mom = all.find(i => i.id === f.targetId);
  const row = d.layingId ? clutchRows().find(c => c.e.id === d.layingId) : null;
  const evs = DB.getEventsFor(f.targetId).sort((a, b) => (b.date > a.date ? 1 : -1));
  const lay = evs.find(e => e.type === 'laying' && e.data && (e.data.sireId || e.data.sireName));
  const mate = evs.find(e => e.type === 'mating' && e.data && (e.data.partnerId || e.data.partnerName));
  let dadId = d.sireId || (row && row.dadId) || (lay && lay.data.sireId) || (mate && mate.data.partnerId) || null;
  const dadName = (row && row.dadName) || (lay && lay.data.sireName) || (mate && mate.data.partnerName) || '';
  if (!all.some(i => i.id === dadId)) dadId = null;
  if (!dadId && dadName) { const hit = sireByName(dadName, all); if (hit) dadId = hit.id; }
  const dad = all.find(i => i.id === dadId);
  const count = parseInt(d.count || '0', 10) || (d.babyNames || []).length;
  const names = d.babyNames && d.babyNames.length ? d.babyNames : makeBabyNames(mom ? mom.name : '', dad ? dad.name : dadName, count, all.map(i => i.name));
  const morphOf = (k) => String((Array.isArray(d.morphs) ? d.morphs[k] : d.morph) || '').trim();
  return { dadId, count, names: names.slice(0, count), morphOf };
}
function makeBabyNames(momName, dadName, count, existingNames) {
  const base = (nameCore(momName) + nameCore(dadName)) || '베이비';
  const names = [];
  let n = 1;
  for (let i = 0; i < count; i++) {
    while (existingNames.includes(`${base}${n}호`) || names.includes(`${base}${n}호`)) n++;
    names.push(`${base}${n}호`);
    n++;
  }
  return names;
}

const MAIN_FIELD = { growth: ['weight', '몸무게(g)'], laying: ['eggCount', '알 개수'], hatching: ['count', '마릿수'], distribution: ['price', '분양가(원)'], health: ['issue', '증상'], env: ['temp', '온도(°C)'] };
const mainKeyOf = ev => (MAIN_FIELD[ev.type] || [null])[0];
const mainLabelOf = ev => (MAIN_FIELD[ev.type] || [null, ''])[1];
const mainValOf = ev => { const k = mainKeyOf(ev); return k ? (ev.data && ev.data[k]) || '' : ''; };

/* 대표사진(얼굴)을 찾아오는 유일한 곳.
   순서: 가리켜 둔 기록(avatarRef) → 옛 방식으로 통째 넣어 둔 사진(avatar) → 첫 사진
   ★ v1.2부터 얼굴은 사진을 복사하지 않고 "몇 번 기록"이라고 가리키기만 합니다.
     avatar 필드는 예전에 저장된 것을 계속 보여드리기 위해 남겨 둔 자리입니다 — 새로 쓰지 마세요.
   (예전엔 최근 사진이라 새 사진을 올릴 때마다 얼굴이 바뀌었습니다) */
function avatarSrc(gecko, allEvents) {
  if (!gecko) return null;
  let cache = allEvents;
  const mine = () => (cache || (cache = DB.getEvents())).filter(e => e.individualId === gecko.id);
  if (gecko.avatarRef) {
    const hit = mine().find(e => e.id === gecko.avatarRef);
    if (hit && hit.data && hit.data.photo) return hit.data.photo;
  }
  if (gecko.avatar) return gecko.avatar;
  const p = mine()
    .filter(e => e.type === 'photo' && e.data && e.data.photo)
    .sort((a, b) => (a.date + (a.createdAt || '')) < (b.date + (b.createdAt || '')) ? -1 : 1)[0];
  return p ? p.data.photo : null;
}

/* ══════════════════════════════════════════
   한 줄/대화 해석 엔진 (내장 규칙, 오프라인)
   ══════════════════════════════════════════ */
const escapeReg = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// 문장에서 등록된 개체 이름 찾기 (긴 이름 우선, 등장 순서대로)
/* v1.9.40 "마인이야" → 마인이 — 등록된 이름 + 끝말로 읽습니다(예전엔 "이야"를 잘라 "마인"을 찾았습니다) */
function nameFromWord(w, list) {
  if (!w) return null;
  let best = null;
  for (const i of list) if (i.name && w.startsWith(i.name) && /^(이?에요|이?예요|입니다|이?야|이?고|이다|이?래|임|요|이?랑|하고|인데|)$/.test(w.slice(i.name.length)) && (!best || i.name.length > best.name.length)) best = i;
  return best;
}
function findNamesInText(text, individuals) {
  const found = [];
  const sorted = [...individuals].sort((a, b) => b.name.length - a.name.length);
  /* v1.9.67 "크온이2 12그램"이 크온이 기록으로 들어갔습니다 — 이름 바로 뒤에 숫자(·호)가 붙어 다른 이름이면 건너뜁니다.
     "크온이12그램"처럼 숫자 뒤에 단위가 오면 그대로 크온이입니다 */
  const numberedAfter = (rest) => /^\d+\s*호?(?![\d.]*\s*(?:그램|그람|g|G|kg|개|마리|도|%|일|월|번|차|살|원|만|cm))/.test(rest);
  for (const ind of sorted) {
    if (!ind.name) continue;
    let i = text.indexOf(ind.name);
    while (i !== -1 && !/\d$/.test(ind.name) && numberedAfter(text.slice(i + ind.name.length))) i = text.indexOf(ind.name, i + 1);
    if (i !== -1 && !found.some(f => f.ind.id === ind.id)) found.push({ ind, idx: i });
  }
  return found.sort((a, b) => a.idx - b.idx).map(f => f.ind);
}

// 메이팅 상대(파트너) 이름 추출 — 미등록 개체도 인식
// "크한이랑 크룡이가 메이팅" 처럼 동반(랑/와/과/하고) 또는 주격(가/이가) 조사로 이어진
// 이름을 모두 뽑고 대상(excludeName)을 제외한다. 탐욕적 매칭으로 끝의 '이'를 이름에 남긴다.
const PARTNER_STOPWORDS = ['오늘','어제','그제','그저께','내일','모레','방금','아까','우리','둘','모두','서로','다시','오늘은','메이팅','교배','합사'];
function extractPartnerNames(text, excludeName) {
  const out = [];
  const re = /([가-힣]{2,10})(?:이랑|랑|이와|와|과|하고|이하고|이가|가|은|는)(?=\s|$|[,.!?~])/g;
  let m;
  while ((m = re.exec(text))) {
    const n = m[1];
    if (!n || n === excludeName || out.includes(n)) continue;
    if (PARTNER_STOPWORDS.includes(n)) continue;
    if (MORPH_WORDS.includes(n) || CRICKET_RE.test(n) || SUPU_RE.test(n)) continue;
    out.push(n);
  }
  return out;
}

/* ── 상대 날짜 ──
   "어제"만 알던 것을 내일·모레·3일 전·지난주·지난달까지 넓혔습니다.
   ⚠️ "이번 주"·"이번 달"은 하루가 아니라 기간이라 일부러 넣지 않았습니다(가계부 질문과도 겹칩니다). */
const shiftDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
const shiftMonths = (n) => { const d = new Date(); d.setMonth(d.getMonth() + n); return localISO(d); };
const REL_DAY = [
  [/그끄저께|그끄제/, -3], [/그저께|그제|엊그제/, -2], [/어제|어저께/, -1],
  [/내일/, 1], [/모레/, 2], [/글피/, 3], [/오늘/, 0],
];
function relDate(text) {
  let m = text.match(/(\d+)\s*일\s*(?:전|앞)/);   if (m) return shiftDays(-parseInt(m[1], 10));
  m = text.match(/(\d+)\s*일\s*(?:뒤|후)/);        if (m) return shiftDays(parseInt(m[1], 10));
  m = text.match(/(\d+)\s*주\s*(?:전|앞)/);        if (m) return shiftDays(-7 * parseInt(m[1], 10));
  m = text.match(/(\d+)\s*주\s*(?:뒤|후)/);        if (m) return shiftDays(7 * parseInt(m[1], 10));
  if (/지지난\s*주/.test(text)) return shiftDays(-14);
  if (/(?:지난|저번)\s*주/.test(text)) return shiftDays(-7);
  if (/(?:다음|담)\s*주/.test(text)) return shiftDays(7);
  if (/(?:지난|저번)\s*달|지난달|저번달/.test(text)) return shiftMonths(-1);
  if (/(?:다음|담)\s*달|다음달/.test(text)) return shiftMonths(1);
  for (const [re, n] of REL_DAY) if (re.test(text)) return shiftDays(n);
  return null;
}
/* ── 날짜 읽기 (v1.9.6 — 연도까지) ──
   제보(2026-09-28): "마시 해칭일 25년 12월 11일"을 2026-12-11 로 읽고 "아직 오지 않은 날짜"만 되풀이했습니다.
   예전엔 "12월 11일"만 보고 무조건 올해를 붙였습니다. 이제 알아듣는 것:
     2025-12-11 · 2025.12.11 · 25.12.11 · 20251211 · 251211 · 25년 12월 11일 · 2025년 12월 11일
     작년·재작년·올해·내년 12월 11일 · 24년·23년… 지난 해 전부
   ★ 연도를 말하지 않은 "12월 11일"이 한 달 넘게 앞날이면 작년으로 봅니다 —
     생일·지난 기록은 과거 일이라서요. 가까운 앞날(한 달 안)은 그대로 둡니다(예정일일 수 있음). */
const YEAR_REL = [[/재작년|지지난\s*해/, -2], [/작년|지난\s*해|전년/, -1], [/올해|금년|이번\s*해/, 0], [/내년|다음\s*해|명년/, 1]];
function ymdISO(y, mo, d) {
  y = parseInt(y, 10); mo = parseInt(mo, 10); d = parseInt(d, 10);
  if (!(y >= 1990 && y <= 2100 && mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
  const t = new Date(y, mo - 1, d);
  if (t.getMonth() !== mo - 1) return null;   // 2월 30일 같은 없는 날
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}
const fullYear = (y) => { const n = parseInt(y, 10); return n < 100 ? 2000 + n : n; };
function absDate(text) {
  const s = String(text || '');
  const nowY = new Date().getFullYear();
  let m;
  // 2025-12-11 · 2025.12.11 · 2025/12/11
  if ((m = s.match(/(\d{4})\s*[-./]\s*(\d{1,2})\s*[-./]\s*(\d{1,2})/))) return ymdISO(m[1], m[2], m[3]);
  // 25년 12월 11일 · 2025년 12월 11일 · '25년 12월 11일
  if ((m = s.match(/(\d{4}|\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일?/))) return ymdISO(fullYear(m[1]), m[2], m[3]);
  // 25.12.11 · 25-12-11 · 25/12/11 (몸무게 12.5 같은 두 토막은 건드리지 않습니다)
  if ((m = s.match(/(?:^|[^\d.])(\d{2})\s*[./-]\s*(\d{1,2})\s*[./-]\s*(\d{1,2})(?![\d.])/))) return ymdISO(fullYear(m[1]), m[2], m[3]);
  // 20251211
  if ((m = s.match(/(?:^|\D)((?:19|20)\d{2})(\d{2})(\d{2})(?!\d)/))) return ymdISO(m[1], m[2], m[3]);
  // 251211 — 돈·무게·개수가 아닌 여섯 자리이고, 올해보다 앞선 해일 때만
  if ((m = s.match(/(?:^|\D)(\d{2})(\d{2})(\d{2})(?!\d|\s*(?:원|만|천|g\b|그램|개|마리|알|%))/))) {
    const y = 2000 + parseInt(m[1], 10);
    if (y <= nowY) { const iso = ymdISO(y, m[2], m[3]); if (iso) return iso; }
  }
  // 12월 11일 — 작년·재작년 같은 말이 있으면 그 해로, 없으면 올해(한 달 넘게 앞이면 작년)
  if ((m = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/))) {
    const rel = YEAR_REL.find(([re]) => re.test(s));
    if (rel) return ymdISO(nowY + rel[1], m[1], m[2]);
    const iso = ymdISO(nowY, m[1], m[2]);
    if (iso && iso > shiftDays(31)) return ymdISO(nowY - 1, m[1], m[2]);
    return iso;
  }
  return null;
}
// 날짜 해석: 위 absDate → 어제/내일/3일 전… → 기본 오늘
function parseKDate(text) {
  return absDate(text) || relDate(text) || todayStr();
}
// 날짜를 "말했는지" — 말하지 않았으면 null (오늘로 채우지 않음)
const prevYearISO = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/); return m ? ymdISO(+m[1] - 1, m[2], m[3]) : null; };

/* ── 한글로 쓴 개수 ──
   "두 마리"·"세 개"도 숫자로 알아듣습니다. */
const KNUM = { 한:1, 하나:1, 두:2, 둘:2, 세:3, 셋:3, 서:3, 네:4, 넷:4, 너:4,
               다섯:5, 여섯:6, 일곱:7, 여덟:8, 아홉:9, 열:10, 열한:11, 열하나:11, 열두:12, 열둘:12 };
const KNUM_ALT = Object.keys(KNUM).sort((a, b) => b.length - a.length).join('|');
function countIn(text, unit) {
  const m = String(text).match(new RegExp('(\\d+)\\s*' + unit));
  if (m) return m[1];
  const k = String(text).match(new RegExp('(' + KNUM_ALT + ')\\s*' + unit));
  return k ? String(KNUM[k[1]]) : '';
}

// 문장에서 기록(팩트) 추출 — 한 문장에 여러 개 가능
/* ── 같은 뜻을 사람마다 다르게 말합니다. 되도록 넓게 알아듣습니다 ── */
const RE_LAY   = /산란|알\s*낳|알낳|낳았|낳음|낳으[셨시]|낳더|알\s*깠|알깠|알\s*확인|알\s*나왔|알\s*발견|알\s*받[았아]|클러치|알\s*\d+\s*개|\d+\s*개\s*낳|알\s*(?:한|두|세|네|다섯|여섯)\s*개/;
const RE_HATCH = /해칭|헤칭|부화|태어났|태어난|태어나|깨어났|깨어남|깨났|껍질\s*(깨|뚫)|알에서\s*나|(알|새끼|베이비|애기|아기)\s*(에서\s*)?([\d한두세네]\s*마리\s*)?(나왔|나옴|나온)/;   // v1.9.37 "새끼 2마리 나왔어"도 부화
const RE_MATE  = /메이팅|교배|합사|짝짓기|붙였|붙여\s*놨|합방|짝\s*지어|올려\s*놨|올려놨/;
const RE_SHED  = /탈피|허물|각질\s*벗|껍질\s*벗/;
const RE_FEED  = /피딩|먹이|밥|먹였|먹었|먹임|먹여|급여|사료|줬어|줬음|줬고|줬다|주었|급식/;
const RE_NOFEED = /안\s*먹|못\s*먹|먹지\s*않|거식|남겼|안먹|입질\s*없/;
/* v1.9.67 '-어/아 줬어'(바꿔줬·갈아줬·옮겨줬·치워줬) — 줬 바로 앞 글자가 받침 없는 ㅏ·ㅐ·ㅓ·ㅔ·ㅕ·ㅘ·ㅙ·ㅝ 로 끝나면 '해 주다'입니다 */
function helperGive(text) {
  const re = /(\S)\s*(?:줬|주었)/g; let m;
  while ((m = re.exec(text))) {
    const c = m[1].charCodeAt(0) - 0xAC00;
    if (c < 0 || c > 11171 || c % 28) continue;
    if ([0, 1, 4, 5, 6, 9, 10, 14].includes(Math.floor((c % 588) / 28))) return true;
  }
  return false;
}
/* 그날 이미 먹이 종류가 적힌 급여가 있는지 */
const sameDayFoodType = (indId, d) => DB.getEvents().some(x => x.individualId === indId && x.type === 'feeding'
  && x.date === (d || todayStr()) && x.data && x.data.foodType);
/* 첨가제를 '줬다'는 말 — 섞어/타서/뿌려/넣어/더스팅 */
const RE_SUPP_GIVE = /섞|타서|탔|뿌|넣|더스팅|줌|줬|주었|급여|먹/;
/* 개체 이상 — 말한 그대로 항목을 잡습니다.
   ⚠️ '죽었'처럼 다른 뜻으로도 쓰는 말(귀뚜라미가 죽었어)은 일부러 넣지 않았습니다. */
/* 컨디션 말 — 이상(HEALTH_RULES)보다 뒤에서 봅니다. "거식"은 이상이지 컨디션이 아닙니다 */
const CONDITION_RULES = [
  [/컨디션\s*(좋|괜찮|양호)|쌩쌩|활발|기운\s*(좋|넘)|잘\s*지내/, 3],
  [/컨디션\s*(별로|안\s*좋|나쁘)|처져|축\s*늘어|기운\s*없|힘\s*없|시들/, 1],
  [/컨디션\s*(보통|그저|그냥)/, 2],
];

const HEALTH_RULES = [
  [/거식/, '거식'],
  [/탈피\s*부전|탈피부전|허물\s*(안|못)\s*벗|묵은\s*허물/, '탈피부전'],
  [/꼬리\s*(?:가|이|는|도)?\s*(자절|잘렸|잘림|끊|떨어|빠졌)|자절/, '꼬리 자절'],   // v1.9.67 "꼬리가 끊겼어"도
  [/다쳤|상처|물렸|찢어|피\s*났|화상/, '외상'],
  [/설사|묽은\s*변|변이\s*묽/, '설사'],
  [/에그\s*바인딩|알이?\s*(걸림|걸렸|걸린|막혔|막힌|안\s*나와|못\s*낳)|난막힘|산란\s*장애/, '에그바인딩'],
  [/폐사|무지개다리/, '폐사'],
  /* v1.9.67 "죽었어"만 말하면 메모로 담겼습니다. 다른 낱말 없이 그 아이 이야기일 때만(귀뚜라미가 죽었어는 아님) — 저장을 눌러야 남습니다 */
  [/^\s*(?:얘|걔|우리\s*애)?\s*(?:가|는)?\s*(?:죽었|죽음|죽어\s*있|하늘나라|별이\s*됐|숨\s*졌)/, '폐사'],
];

function extractFacts(text) {
  const facts = [];
  // "어제", "8월 15일" 처럼 날짜를 말하면 그날 기록으로 잡습니다 (없으면 오늘)
  const when = explicitDate(text);
  const push = (type, data) => facts.push(when ? { type, data, date: when } : { type, data });
  let m;

  // 몸무게: "12그램", "12.5g"
  m = text.match(/(\d+(?:\.\d+)?)\s*(?:그램|그람|g\b|G\b)/)
    || text.match(/(?:몸무게|무게|체중)\s*(?:은|는|이|가|:)?\s*(\d+(?:\.\d+)?)(?!\s*(?:개|마리|일|도|%|원|만|번|차|살|개월|월))/);   // v1.9.67 "무게 12"
  if (m) push('growth', { weight: m[1] });

  // 메이팅
  if (RE_MATE.test(text)) push('mating', {});

  // 산란 — "알 두 개"처럼 한글 숫자도 읽습니다
  if (RE_LAY.test(text)) {
    push('laying', { eggCount: countIn(text, '개') });
  }

  // 해칭/부화 — 산란과 함께 잡히지 않게 (알 낳은 말이면 부화가 아닙니다)
  if (RE_HATCH.test(text) && !/알\s*낳|알낳|산란/.test(text)) {
    push('hatching', { count: countIn(text, '마리') });
  }

  // 분양: "분양 15만원", "150,000원에 분양" (상태 변경 표현은 제외)
  if (/분양|입양\s*보|보냈|판매/.test(text) && !/분양\s*가능|분양\s*예정|분양\s*준비|분양\s*올|분양\s*(취소|내려|중단)/.test(text)) {
    let price = '';
    const man = text.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
    const won = text.match(/(\d[\d,]*)\s*원/);
    if (man) price = String(Math.round(parseFloat(man[1]) * 10000));
    else if (won) price = won[1].replace(/,/g, '');
    /* 분양처도 같이 잡습니다 — "홍길동한테 분양했어".
       공백을 허용하면 앞의 개체 이름까지 삼키므로 붙여 쓴 이름만 봅니다. */
    let buyer = '';
    const bm = text.match(/([가-힣A-Za-z0-9]{2,12})\s*(?:한테|에게|께)/);
    if (bm) buyer = bm[1];
    const bm2 = text.match(/분양처\s*[:은는]?\s*([^\s,·]{1,14})/);
    if (bm2) buyer = bm2[1];
    push('distribution', { price, buyer });
  }

  // 온도·습도 — "인큐 28도", "습도 70"
  {
    const tm = text.match(/(\d{1,2}(?:\.\d)?)\s*(?:도|℃)/);
    const hm = text.match(/습도\s*(\d{1,3})|(\d{1,3})\s*%/);
    const temp = tm ? tm[1] : '';
    const humid = hm ? (hm[1] || hm[2]) : '';
    if (temp || humid) push('env', { temp, humid });
  }

  // 탈피 — '탈피부전'은 탈피 완료가 아니라 이상 기록입니다
  if (RE_SHED.test(text) && !/부전/.test(text)) push('shed', {});

  // 개체 이상 — 거식·탈피부전·자절 같은 것을 따로 남깁니다
  HEALTH_RULES.forEach(([re, issue]) => { if (re.test(text)) push('health', { issue, notes: '' }); });

  // 오늘 컨디션 — "컨디션 좋아", "처져 있어", "쌩쌩해"
  const cond = CONDITION_RULES.find(([re]) => re.test(text));
  if (cond) push('condition', { level: cond[1] });

  // 먹이: 충식(귀뚜라미 계열)과 일반식(슈퍼푸드) 구분
  // v1.9.27 — "칼슘 섞어줌", "유산균 타서 줬어" 처럼 첨가제를 말하면 함께 적습니다.
  //   첨가제 낱말만으로는 먹이 기록을 만들지 않습니다("칼슘 부족한가?"는 급여가 아님) — 주는 말이 같이 있어야 합니다.
  const supps = SUPPLEMENTS.filter(x => x.re.test(text)).map(x => x.key);
  const suppGive = supps.length && RE_SUPP_GIVE.test(text);
  /* v1.9.67 "물 줬어" · "은신처 바꿔줬어" · "약 먹였어"가 먹이 기록으로 잡혀 "밥 먹었군요!"를 물었습니다.
     물·분무, '-어/아 줬어'(바꿔줬·갈아줬·옮겨줬), 약은 먹이가 아닙니다 (먹이 낱말이 같이 있으면 먹이로 봅니다) */
  const foodWord = /밥|먹이|피딩|급여|사료|슈푸|판게아|레파시|귀뚜|귀뚤|밀웜|두비아|충식/.test(text) || CRICKET_RE.test(text) || SUPU_RE.test(text);
  const notFeed = !foodWord && (/(^|\s)(물|분무|미스팅)\s*(?:을|를|좀)?\s*(?:줬|주었|뿌|했)/.test(text)
    || (!supps.length && helperGive(text) && !/먹여|먹였|먹임/.test(text))   // "바꿔줬어"·"갈아줬어" (단 "칼슘 넣어줬어"·"먹여줬어"는 급여)
    || /은신처|사육장|케이지|바닥재|물그릇|조명|히터|매트|화분|유목|청소/.test(text)
    || /(^|\s)약\s*(?:을|좀)?\s*(?:먹|줬|발라|넣)/.test(text));
  const feedTrigger = !notFeed && (RE_FEED.test(text) || CRICKET_RE.test(text) || SUPU_RE.test(text) || suppGive);
  if (feedTrigger) {
    const foodType = CRICKET_RE.test(text) ? '충식' : SUPU_RE.test(text) ? '슈푸' : '';
    // 안 먹었다는 말도 기록으로 남깁니다 — 며칠째 안 먹는지 세는 데 씁니다
    if (RE_NOFEED.test(text)) push('feeding', withSupp({ ate: false, foodType, notes: '안 먹음' }, supps));
    else push('feeding', withSupp({ foodType, notes: text }, supps));
  }

  return facts;
}


/* ── 알 사진이라고 말하기 ──
   "알 사진" · "이거 알이야" · "알 사진이야" */
const RE_EGGPHOTO = /알\s*사진|^\s*(?:이거|이건|이게|그거|그건|저거)?\s*알\s*(?:이야|이에요|예요|입니다|임|맞아|맞아요)/;

/* ── 말로 취소하기 ──
   "방금 거 취소" · "그거 지워줘" · "전부 지워" */
const RE_UNDO     = /^(?:방금|아까|마지막|그거|그건|이거|이건|저거)?\s*(?:거|것|건)?\s*(?:좀\s*)?(?:취소|지워|삭제|빼)(?:줘|주세요|해줘|해|해주세요|자|고)?\s*[.!~]?$/;
const RE_UNDO_ALL = /^(?:전부|다|모두|싹)\s*(?:취소|지워|삭제)/;

/* ── 알 하나만 콕 집어 말하기 ──
   "알 하나는 곰팡이야" · "2번 알 무정란이야" · "알 다 무정란이야"
   index: 숫자면 그 알(1부터), 0이면 남은 것 중 첫 알, null이면 남은 알 전부 */
const EGG_FIX_WORDS = [
  /* v1.9.15 — 대기로 돌리기. '안 나왔'에 '나왔'이 들어 있어 부화보다 먼저 봅니다 */
  [/대기|되돌|도로\s*(?:품|돌)|아직\s*안|안\s*나왔|안\s*깼|부화\s*취소|해칭\s*취소|부화\s*아니/, 'pending', ''],
  [/곰팡이|곰팽이/,              'problem',   '곰팡이'],
  [/함몰|쭈그|말랐|건조|쪼그/,    'problem',   '함몰·건조'],
  [/깨졌|깨짐|금\s*갔|터졌|깨서/, 'problem',   '깨짐'],
  [/중도\s*폐사|사산|썩었|폐사/,  'problem',   '중도 폐사'],
  [/무정/,                       'infertile', ''],
  [/부화했|해칭했|나왔|부화로|해칭으로|부화\s*상태|부화\s*완료|부화\s*됐|부화됐|깨어났|깨어\s*났/, 'hatched', ''],
];
function extractEggFix(text) {
  const t = String(text || '');
  if (!/알/.test(t)) return null;
  if (RE_LAY.test(t) && !/무정|곰팡이|함몰|깨/.test(t)) return null;   // "알 2개 낳았어"는 산란 기록
  const hit = EGG_FIX_WORDS.find(([re]) => re.test(t));
  if (!hit) return null;
  let index = null;
  let m = t.match(/(\d+)\s*번(?:째)?\s*알/) || t.match(/알\s*(\d+)\s*번/);
  if (m) index = parseInt(m[1], 10);
  if (index === null) {
    const k = t.match(new RegExp('알\\s*(' + KNUM_ALT + '|\\d+)\\s*(?:개|번|째)'));
    if (k) index = /^\d+$/.test(k[1]) ? parseInt(k[1], 10) : KNUM[k[1]];
  }
  if (index === null && /하나|한\s*개|한개|한\s*알/.test(t)) index = 0;
  const all = /전부|모두|다\s|둘\s*다|싹/.test(t);
  if (all) index = null;
  /* 알을 콕 집어 말했는지 — "2번 알", "알 하나", "알 전부"
     ★ 그냥 "알 해칭했어"는 알별 수정이 아니라 보통의 부화 기록입니다.
       (v4.8에서 이걸 구분 못 해 해칭이 엉뚱한 클러치에 붙었습니다) */
  // v1.9.15 대기로 돌리기는 알을 콕 집었을 때만 ("알 아직 안 나왔어"는 그냥 기다리는 중이라는 말)
  if (hit[1] === 'pending' && index === null && !all) return null;
  return { index, status: hit[1], reason: hit[2], explicitEgg: index !== null || all };
}

/* ══ v1.9.15 산란·알을 말로 고치기 ══
   제보(2026-10-03)의 네 가지를 대화로도 됩니다.
     "크롱은 크순이 6월 21일 낳은 알에서 나왔어"   → 따로 등록한 아이를 그 산란과 잇기
     "미로 해칭 2마리로 고쳐줘"                    → 부화 기록 마릿수 고치기(알별 기록이 따라옴)
     "크순 메이팅 5월 1일로 고쳐줘"                → 메이팅 날짜 고치기
     "크순 산란일 6월 20일로 바꿔줘" · "크순 1차 알 3개로 고쳐줘" → 산란 고치기
   (알 하나 대기·부화는 extractEggFix → EGG.set 길로 갑니다)
   ★ 화면과 같은 EGG·DB 함수만 부릅니다 — 말로 하든 눌러서 하든 결과가 같아야 합니다. */
const DATE_TOKEN = /\d{4}\s*[-./]\s*\d{1,2}\s*[-./]\s*\d{1,2}|(?:\d{4}|\d{2})\s*년\s*\d{1,2}\s*월\s*\d{1,2}\s*일?|(?:^|[^\d.])\d{2}\s*[./]\s*\d{1,2}\s*[./]\s*\d{1,2}(?![\d.])|(?:재작년|작년|올해|내년)?\s*\d{1,2}\s*월\s*\d{1,2}\s*일|그저께|그제|어제|오늘|\d+\s*일\s*전/g;
function datesIn(text) {
  return (String(text || '').match(DATE_TOKEN) || []).map(t => absDate(t) || relDate(t)).filter(Boolean);
}
const RE_FIXWORD = /고쳐|고치|바꿔|바꾸|수정|정정|변경|잘못|아니라|아니고|였어|이었어|였어요|이었어요|맞아/;
const nthIn = (text) => { const m = String(text).match(/(\d+)\s*차/); return m ? parseInt(m[1], 10) : null; };
/* 이 아이의 산란 중 말에 맞는 것 — "1차" 또는 산란 날짜. 못 고르면 후보를 그대로 돌려줍니다 */
function pickClutch(rows, text, dates) {
  let c = rows;
  const n = nthIn(text);
  if (n) c = c.filter(r => r.nth === n);
  const byDate = c.filter(r => (dates || []).indexOf(r.e.date) >= 0);
  if (byDate.length) c = byDate;
  return c;
}
/* ══════════════════════════════════════════
   v1.9.17 대화 ↔ 화면 기능 전수 연동
   제보(2026-10-03): "크범이 공유하고 싶어"가 메모로 담겼습니다.
   화면 기능은 늘었는데 대화 엔진이 따라가지 못해, 버튼으로만 되는 일이 많았습니다.
   전수 실측(40문장)에서 못 하던 것을 여기 한 곳에 모읍니다 — 공유·즐겨찾기·KEEP·MY·목록 복귀·
   산란 시즌·개체 삭제/합치기·기록 고치기/지우기·대표사진·입양자 연락처·해칭 옮기기·가계부 지우기·
   알림 등록/목록·설정(인큐 온도·밥 간격/요일·걱정 시작일·베이비 이름·호칭·말투·브리더 이름·테마)·
   엑셀/백업·화면 열기.
   ★ 화면 버튼이 부르는 것과 같은 함수만 부릅니다(DB.setKeep·recordSeasonCheck·PUB·EGG·moveHatchTo …).
   ★ 지우기·합치기는 말만으로 하지 않고 버튼으로 한 번 더 여쭙니다.
   ══════════════════════════════════════════ */
const THEME_WORDS = [[/핫\s*핑크|진한\s*(?:핑크|분홍)/, 'hotpink'], [/연\s*핑크|핑크|분홍/, 'pink'], [/하늘|연\s*파랑|연\s*블루|스카이/, 'sky'],
  [/화이트|흰\s*색|하얀|흰\s*화면/, 'white'], [/버건디|와인|빨강|빨간|기본\s*색/, 'burgundy'], [/그린|초록|녹색/, 'green'], [/브라운|갈색|우드/, 'brown'],
  [/블루|파랑|파란|코발트/, 'blue'], [/차콜|다크|어둡|어두운|검정|검은|블랙/, 'charcoal']];
const EV_WORDS = [[/몸무게|무게|체중/, 'growth'], [/밥|먹이|피딩|급여/, 'feeding'], [/탈피/, 'shed'], [/메모/, 'memo'], [/사진/, 'photo'],
  [/이상\s*기록|증상/, 'health'], [/온습도|습도/, 'env'], [/컨디션/, 'condition'], [/산란/, 'laying'], [/메이팅|교배/, 'mating'],
  [/해칭|부화/, 'hatching']];
const RE_DEL = /지워|지우|삭제|없애|빼\s*줘|빼줘/;
const RE_OFF = /해제|풀어|풀기|빼|취소|끄|꺼|떼|그만|없애/;
const RE_GO = /열어|보여\s*줘|보여줘|가자|이동|가\s*줘|켜\s*줘|들어가|띄워/;
/* "다음주 화요일" · "이번 주 금요일" · "토요일" → 날짜 (지난 요일이면 다음 주) */
function weekdayDate(text) {
  const m = String(text || '').match(/(다다음\s*주|다음\s*주|담주|이번\s*주)?\s*([월화수목금토일])요일/);
  if (!m) return null;
  const want = WEEKDAY_KO.indexOf(m[2]);
  const base = new Date(todayStr());
  const mon = new Date(base.getTime() - ((base.getDay() + 6) % 7) * 86400000);
  const w = !m[1] ? 0 : /다다음/.test(m[1]) ? 2 : /다음|담/.test(m[1]) ? 1 : 0;
  let d = new Date(mon.getTime() + (w * 7 + (want + 6) % 7) * 86400000);
  if (!m[1] && localISO(d) < todayStr()) d = new Date(d.getTime() + 7 * 86400000);
  return localISO(d);
}
const amountIn = (t) => {
  let m = String(t).match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
  if (m) return Math.round(parseFloat(m[1]) * 10000);
  m = String(t).match(/(\d[\d,]*)\s*원/);
  return m ? parseInt(m[1].replace(/,/g, ''), 10) : 0;
};
const evWordOf = (t) => { const h = EV_WORDS.find(([re]) => re.test(t)); return h ? h[1] : null; };

function planAppChat(text, target, names) {
  const t = String(text || '').trim();
  const s = DB.getSettings() || {};
  const two = (names || []).filter((n, i, a) => a.findIndex(x => x.id === n.id) === i);

  /* ── 설정 (누구 얘기가 아니어도 됩니다) ── */
  // 인큐 온도
  if (/인큐|부화\s*온도|품는\s*온도/.test(t)) {
    const m = t.match(/(\d+(?:\.\d+)?)\s*(?:도|°|℃)/);
    if (m) return { kind: 'set', what: 'incubate', value: parseFloat(m[1]) };
    if (/몇|얼마|뭐|알려/.test(t)) return { kind: 'say', text: `🌡️ 인큐 온도는 ${incubateTemp()}°C로 적혀 있어요 (온도 기준 ${hatchDaysNow()}일).\n"인큐 온도 25도로 바꿔줘"처럼 말씀하시면 바꿔드려요.` };
  }
  // 걱정 시작일 — "5일 안 먹으면 알려줘"
  {
    const m = t.match(/(\d+)\s*일\s*(?:째|이상|동안|넘게)?\s*(?:안|못)\s*먹으면/);
    if (m) return { kind: 'set', what: 'feedWarn', value: parseInt(m[1], 10) };
  }
  // 밥 주는 간격·요일
  if (/밥|먹이|급여|피딩/.test(t) && /마다|간격|에\s*한\s*번|에\s*한번|매일|요일|주기/.test(t) && !/먹었|줬|먹음|안\s*먹/.test(t)) {
    const flat = t.replace(/([월화수목금토일])요일/g, ' $1 ');
    const days = [...flat.matchAll(/(?:^|[\s,·/])([월화수목금토일])(?=[\s,·/]|에|마다|$)/g)].map(x => WEEKDAY_KO.indexOf(x[1]));
    if (/요일/.test(t) && days.length) return { kind: 'set', what: 'feedDays', value: [...new Set(days)].sort((a, b) => a - b) };
    if (/매일|하루에\s*한/.test(t)) return { kind: 'set', what: 'feedInterval', value: 1 };
    const k = t.match(new RegExp('(\\d+|' + KNUM_ALT + ')\\s*일\\s*(?:마다|에\\s*한\\s*번|에\\s*한번|간격)'));
    if (k) return { kind: 'set', what: 'feedInterval', value: /^\d+$/.test(k[1]) ? parseInt(k[1], 10) : KNUM[k[1]] };
    if (/이틀/.test(t)) return { kind: 'set', what: 'feedInterval', value: 2 };
    if (/사흘/.test(t)) return { kind: 'set', what: 'feedInterval', value: 3 };
  }
  // 해칭 베이비 이름 규칙
  if (/(베이비|아기|해칭|새끼)\s*이름/.test(t) && /규칙|방식|으로|로\s*(?:해|바꿔)|물어|조합/.test(t)) {
    if (/물어|묻|직접/.test(t)) return { kind: 'set', what: 'babyNaming', value: 'ask' };
    if (/조합|자동|부모/.test(t)) return { kind: 'set', what: 'babyNaming', value: 'combo' };
  }
  // 호칭 — "형님이라고 불러줘"
  {
    const m = t.match(/(?:^|\s)([가-힣A-Za-z]{1,8}?)\s*(?:이라고|라고|으로|로)\s*(?:불러|부르)/);
    if (m && !two.length && !/애칭|별명|이름은|이름을/.test(t)) return { kind: 'set', what: 'call', value: m[1].replace(/^(?:나를|날|저를|절)\s*/, '') };
  }
  // 말투
  if (/말투|말씨|존댓말|반말/.test(t)) {
    if (/정중|존댓|공손|예의/.test(t)) return { kind: 'set', what: 'tone', value: 'polite' };
    if (/친근|편하게|다정|부드럽/.test(t)) return { kind: 'set', what: 'tone', value: 'friendly' };
    if (/짧게|간단|짧은/.test(t)) return { kind: 'set', what: 'tone', value: 'short' };
  }
  // 브리더 이름 (공유 기록에 찍히는 이름)
  if (/브리더\s*(?:이름|명)|농장\s*이름|브랜드\s*이름|샵\s*이름|가게\s*이름/.test(t)) {
    const m = t.match(/(?:이름|명)\s*(?:은|는|을|를|이|가)?\s*["'“]?([가-힣A-Za-z0-9_ .&-]{1,24}?)["'”]?\s*(?:으로|로|이야|야|예요|이에요|입니다|해\s*줘|해줘|바꿔|고쳐|$)/);
    const v = m && m[1].trim();
    if (v && !/^(뭐|뭔|무엇|어떻게)/.test(v)) return { kind: 'set', what: 'breeder', value: v };
    return { kind: 'say', text: `브리더 이름은 지금 ${s.breederName ? `"${s.breederName}"` : '비어 있어요'}.\n"브리더 이름 OO로 해줘"라고 말씀하시면 공유 기록 한 장에 찍혀요.` };
  }
  // 테마
  if (/테마|다크\s*모드|다크모드|(?:화면|앱)\s*(?:색|색상|색깔)|화면\s*어둡게/.test(t)) {
    const h = THEME_WORDS.find(([re]) => re.test(t));
    if (h) return { kind: 'set', what: 'theme', value: h[1] };
    return { kind: 'say', text: `고를 수 있는 색은 ${THEMES.map(x => x.label).join(' · ')}예요. "그린 테마로 바꿔줘"처럼 말씀해 주세요.` };
  }
  // 엑셀 · 백업
  if (/엑셀/.test(t) && /내려|다운|받|뽑|만들|저장|보내|줘/.test(t) && !/가져|올려|불러/.test(t)) return { kind: 'export', what: 'excel' };
  if (/엑셀|가져오기/.test(t) && /가져|올려|불러/.test(t)) return { kind: 'go', name: 'import', label: '📥 가져오기 화면 열기', text: '쓰던 엑셀·메모는 가져오기 화면에서 올리시면 나눠 읽어요.' };
  if (/백업/.test(t)) {
    if (/어떻게|방법|\?|뭐야/.test(t)) return { kind: 'go', name: 'settings', label: '⚙️ 설정 열기', text: '"백업해줘"라고 하시면 바로 백업 파일을 내려받아요. 설정 › 데이터에서도 할 수 있어요.' };
    if (/복원|불러|가져|되돌/.test(t)) return { kind: 'go', name: 'settings', label: '⚙️ 설정 열기', text: '백업 복원은 설정 › 데이터 › 백업 복원에서 파일을 고르시면 돼요.' };
    return { kind: 'export', what: 'backup' };
  }
  // 알림 목록
  if (/(알림|일정|예정|할\s*일|스케줄)/.test(t) && /(목록|뭐\s*있|뭐야|보여|알려|있어|언제|정리)/.test(t) && !/(해\s*줘|해줘|설정|등록|맞춰|걸어)\s*$/.test(t)
      && !/(산란|부화|해칭)\s*예정/.test(t)) return { kind: 'alerts', who: target && two.length ? target : null };
  // 알림 등록 — "다음주 화요일 크범이 병원 알림 해줘"
  if (/알림|알려\s*줘|알려줘|리마인드|잊지\s*않게|챙겨\s*줘/.test(t) && !/안\s*먹으면|몇|언제|뭐|는지|인지|했나/.test(t)) {
    const d = weekdayDate(t) || explicitDate(t);
    if (d && d >= todayStr()) {
      let msg = t.replace(DATE_TOKEN, ' ').replace(/(다다음\s*주|다음\s*주|담주|이번\s*주)?\s*[월화수목금토일]요일/g, ' ')
        .replace(/(내일|모레|글피)/g, ' ')
        .replace(/(알림|리마인드)\s*(?:좀|을|를)?\s*(?:해\s*줘|해줘|설정해\s*줘|맞춰\s*줘|걸어\s*줘|등록해\s*줘|줘)?|알려\s*줘|알려줘|잊지\s*않게|챙겨\s*줘|에\s*$/g, ' ');
      if (target && two.length) msg = msg.split(target.name).join(' ');
      msg = msg.replace(/\s+/g, ' ').replace(/^[\s,에]+|[\s,에]+$/g, '').trim();
      return { kind: 'remind', date: d, who: two.length ? target : null, msg: msg || '알림' };
    }
  }
  // 화면 열기
  if (RE_GO.test(t) && !two.length) {
    const SCREENS = [[/캘린더|달력/, 'calendar', '📅 캘린더'], [/설정/, 'settings', '⚙️ 설정'], [/가계부/, 'ledger', '💰 가계부'],
      [/브리핑|알림\s*(?:화면|탭)/, 'reminders', '📋 브리핑'], [/밥\s*주기|급여\s*(?:화면|탭)|피딩\s*(?:화면|탭)/, 'feeding', '🍽️ 밥 주기'],
      [/산란\s*(?:기록|탭|목록)/, 'home:laying', '🥚 산란 탭'], [/해칭\s*(?:기록|탭|목록)/, 'home:hatch', '🐣 해칭 탭'],
      [/메이팅\s*(?:기록|탭|목록)/, 'home:mating', '💞 메이팅 탭'], [/가져오기/, 'import', '📥 가져오기']];
    const h = SCREENS.find(([re]) => re.test(t));
    if (h) return { kind: 'go', name: h[1], label: h[2] + ' 열기', text: h[1] === 'ledger' ? (answerLedgerQuery('이번 달 얼마 썼어') || '') : '' };
  }

  /* ── 가계부 지우기·고치기 (돈 이야기를 새 지출로 담기 전에) ── */
  if (/지출|수입|가계부|썼|샀|사료값|용품값|원\b|만원/.test(t) && (RE_DEL.test(t) || /고쳐|수정|잘못/.test(t))) {
    const won = amountIn(t);
    if (won) {
      const cat = (LEDGER_CAT.find(([re]) => re.test(t)) || [])[1];
      let list = DB.getEvents().filter(e => e.type === 'ledger' && Number((e.data && e.data.amount) || 0) === won);
      if (cat && list.some(e => e.data.category === cat)) list = list.filter(e => e.data.category === cat);
      list.sort((a, b) => (a.date < b.date ? 1 : -1));
      if (/고쳐|수정|잘못/.test(t) && !RE_DEL.test(t)) return { kind: 'go', name: 'ledger', label: '💰 가계부 열기', text: '가계부 항목은 가계부 탭에서 눌러 고치실 수 있어요.' };
      return { kind: 'delLedger', list: list.slice(0, 4), won };
    }
  }

  /* v1.9.73 성장 카드 — "성장카드 만들어줘" · "크솔이 성장 기록 카드" · "자라온 사진 보내줘" (분양 카드보다 먼저: "카드 만들어"가 겹침) */
  if (RE_GROWTH_CARD.test(t)) return { kind: 'growth', g: target ? (DB.getIndividuals().find(i => i.id === target.id) || target) : null };
  if (!target) return null;
  const g = DB.getIndividuals().find(i => i.id === target.id) || target;

  /* v1.9.21 분양 카드 · 입양 보내기 · 시즌 노트 — 화면과 같은 기능을 대화로도(v1.9.17 원칙) */
  if (/분양\s*카드|카드\s*(?:만들|뽑|이미지|로\s*만들)|분양\s*(?:이미지|홍보\s*사진)/.test(t)) return { kind: 'card', g };
  if (/입양\s*(?:보내|링크|넘겨|보낼)|(?:새\s*주인|입양자|분양자)\s*(?:한테|에게|께)\s*(?:기록|넘겨|보내)|기록\s*(?:을\s*)?(?:넘겨|이어\s*받게)/.test(t)) return { kind: 'adoptSend', g };
  if (/시즌\s*(?:노트|정리|결산|요약)|이번\s*시즌\s*(?:어땠|정리)/.test(t) && !/닫|끝났|열어/.test(t)) return { kind: 'note', g, year: (t.match(/(20\d\d)/) || [])[1] || '' };
  if (/다음\s*시즌|내년\s*(?:시즌|에는|엔)/.test(t)) {
    const dir = /쉬|휴식|휴지/.test(t) ? 'rest' : /은퇴/.test(t) ? 'retire' : /바꿔|바꿀|다른\s*(?:수컷|암컷|짝)|교체/.test(t) ? 'change' : /같은\s*짝|계속|그대로|또\s*붙/.test(t) ? 'keep' : '';
    if (dir) return { kind: 'noteDir', g, dir };
  }
  {
    const TR = [[/색\s*(?:이|은|감)?\s*(?:진하|진해|짙|찐하|찐해)/, '색 진함'], [/패턴\s*(?:이|은)?\s*(?:좋|예쁘|이쁘|예뻐|이뻐)/, '패턴 좋음'],
      [/크레스트\s*(?:가|는)?\s*(?:풍성|좋|진하|많|빵빵)/, '크레스트 풍성'], [/체형\s*(?:이|은)?\s*(?:좋|예쁘|이쁘|예뻐)/, '체형 좋음'],
      [/(?:성장|크는\s*(?:게|속도))\s*(?:이|가)?\s*(?:빠르|빨라|빠름|빠른)/, '성장 빠름'], [/(?:성장|크는\s*(?:게|속도))\s*(?:이|가)?\s*(?:느리|느려|느림|더뎌|더디)/, '성장 느림']];
    const hit = TR.find(([re]) => re.test(t));
    if (hit && !/\d+\s*(?:g|그램|cm)/i.test(t)) return { kind: 'trait', g, tag: hit[1], on: !(RE_OFF.test(t) || /아니|아냐|빼|지워/.test(t)) };
  }
  // 공유 — "크범이 공유하고 싶어" · "공유 링크 줘" · "공유 꺼줘" · "새 주소로"
  if (/공유|링크|기록\s*(?:한\s*장|보내)|분양\s*(?:카드|페이지)/.test(t) && !/가계부/.test(t)) {
    if (/새\s*주소|주소\s*(?:바꿔|새로)|링크\s*(?:바꿔|새로)|새\s*링크/.test(t)) return { kind: 'share', op: 'rotate', g };
    if (/미리\s*보기|미리보기|어떻게\s*보여|보이는\s*화면/.test(t)) return { kind: 'share', op: 'preview', g };
    if (RE_OFF.test(t) || /안\s*할래|막아|닫아/.test(t)) return { kind: 'share', op: 'off', g };
    return { kind: 'share', op: 'on', g };
  }
  // 즐겨찾기
  if (/즐겨\s*찾기|즐찾|별\s*표시|별표/.test(t)) return { kind: 'flag', what: 'favorite', on: !RE_OFF.test(t), g };
  // KEEP
  if (/\bkeep\b|킵|안\s*팔|안\s*보낼|소장할|내\s*새끼로\s*남/i.test(t)) return { kind: 'flag', what: 'keep', on: !RE_OFF.test(t) && !/다시\s*팔|내놓/.test(t), g };
  // v1.9.42 외부 개체 — "마인이 외부 개체야" · "남의 아이야" · "다시 내 아이야"(외부일 때만)
  if (/외부\s*(?:개체|아이|애)|남의\s*(?:아이|애|개체)|내\s*(?:아이|애|개체)\s*(?:가\s*)?아니|빌려\s*온|빌린\s*(?:아이|애|수컷|암컷)/.test(t)) return { kind: 'flag', what: 'ext', on: !RE_OFF.test(t), g };
  if (g.isExternal && /(?:다시\s*)?(?:내|우리)\s*(?:아이|애|개체)(?:야|예요|이야|로|에요|임)/.test(t)) return { kind: 'flag', what: 'ext', on: false, g };
  // MY (우리 집에서 나온 아이)
  if (/\bmy\b|마이\s*표시|우리\s*집\s*(?:에서\s*)?(?:나온|태어난|출신|해칭)|직접\s*(?:해칭|뽑)|내가\s*(?:뽑은|해칭한|부화시킨)/i.test(t))
    return { kind: 'flag', what: 'mine', on: !(RE_OFF.test(t) || /아니|아냐|데려온|입양한|외부/.test(t)), g };
  // 목록으로 되돌리기 (떠남·분양완료 → 보유중)
  if (/다시\s*(?:목록|보유|데려|우리\s*집)|목록으로\s*(?:돌려|복귀|되돌)|되돌려\s*놔|돌아왔|살아\s*있|살아있|파양|반품/.test(t)
      ) {
    if (statusOf(g) === 'gone' || statusOf(g) === 'sold') return { kind: 'back', g };
    if (/목록|보유/.test(t)) return { kind: 'say', text: `${eunneun(g.name)} 이미 보유중 목록에 있어요 🙂` };
  }
  // 산란 시즌
  if (/시즌/.test(t)) {
    if (/다시|시작|열어|재개|안\s*끝/.test(t)) return { kind: 'season', op: 'open', g };
    if (/끝|종료|마감|닫|쉬|휴식|마무리/.test(t)) return { kind: 'season', op: 'end', g };
  }
  // 대표사진
  if (/대표\s*사진|프사|얼굴\s*사진|대표\s*얼굴/.test(t)) return { kind: 'avatar', g };
  // 입양자 연락처·이름
  {
    const ph = t.match(/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/);
    if (ph && /연락처|전화|번호|폰|입양자|분양\s*받/.test(t)) return { kind: 'adopter', g, phone: ph[0] };
    const nm = t.match(/(?:입양자|입양하신\s*분|데려간\s*분|분양\s*받은\s*분)\s*(?:은|는|이|가)?\s*([가-힣A-Za-z0-9]{2,12})(?:\s*(?:이야|야|예요|이에요|님|씨))?/);
    if (nm && !/연락처|전화|번호/.test(nm[1])) return { kind: 'adopter', g, name: nm[1].replace(/(이야|야|예요|이에요|님|씨)$/, '') };
  }
  // 합치기 — "크범이랑 크순이 같은 애야 합쳐줘"
  if (two.length >= 2 && /합쳐|합치|병합|같은\s*(?:애|아이|개체|녀석)|중복/.test(t)) return { kind: 'merge', a: two[0], b: two[1] };
  // 해칭 기록 옮기기 — "1차 해칭 2차로 옮겨줘"
  if (/해칭|부화/.test(t) && /옮겨|옮기|차로|알둥지/.test(t)) {
    const ns = [...t.matchAll(/(\d+)\s*차/g)].map(x => parseInt(x[1], 10));
    if (ns.length >= 2) return { kind: 'moveHatch', g, from: ns[0], to: ns[ns.length - 1] };
  }
  // 기록 고치기 — 몸무게
  if (/몸무게|무게|체중/.test(t) && /고쳐|아니고|아니라|잘못|수정|바꿔|정정/.test(t)) {
    const m = t.match(/(\d+(?:\.\d+)?)\s*(?:g|그램|그람|키로)?(?:\s*(?:으로|로|이야|야))?\s*(?:고쳐|바꿔|수정|정정|$)/) || t.match(/(\d+(?:\.\d+)?)\s*(?:g|그램|그람)/g);
    const nums = [...t.matchAll(/(\d+(?:\.\d+)?)\s*(?:g|그램|그람)/g)].map(x => x[1]);
    const to = nums.length ? nums[nums.length - 1] : (m && m[1]);
    if (to) {
      const d = explicitDate(t);
      const ws = DB.getEventsFor(g.id).filter(e => e.type === 'growth').sort((a, b) => (a.date < b.date ? 1 : -1));
      const ev = (d && ws.find(e => e.date === d)) || (nums.length > 1 && ws.find(e => String(e.data && e.data.weight) === nums[0])) || ws[0];
      if (ev) return { kind: 'fixWeight', g, ev, to };
    }
  }
  // 기록 지우기 — "크범이 어제 밥 준 거 지워줘"
  if (RE_DEL.test(t)) {
    const type = evWordOf(t);
    if (type) {
      const d = explicitDate(t) || weekdayDate(t);
      let list = DB.getEventsFor(g.id).filter(e => e.type === type).sort((a, b) => (a.date < b.date ? 1 : -1));
      if (d) list = list.filter(e => e.date === d);
      return { kind: 'delEvent', g, type, list: list.slice(0, 3), when: d };
    }
    // 개체 지우기 — 이름만 있고 무슨 기록인지 없으면
    if (!/알림|공유|링크|즐겨|킵|표시|사진|가계부|지출|수입/.test(t) && two.length === 1) return { kind: 'delInd', g };
  }
  return null;
}

function planBreedChat(text, target, names) {
  const t = String(text || '');
  const dates = datesIn(t);
  const rowsAll = () => clutchRows();
  // ① 따로 등록한 아이를 산란과 잇기 — 이름 둘 + "알에서/산란에서 … 나왔/태어/부화"
  const uniq = (names || []).filter((n, i, a) => a.findIndex(x => x.id === n.id) === i);
  if (uniq.length >= 2 && /(?:알|산란|클러치|차)\s*(?:에서|서|출신)/.test(t) && /나왔|태어|부화|해칭|깨어|출신/.test(t)) {
    const rows = rowsAll();
    const hasLay = (g) => rows.some(r => r.e.individualId === g.id);
    const moms = uniq.filter(hasLay);
    if (!moms.length) return { kind: 'say', text: `${uniq.map(g => g.name).join('·')} 중에 산란 기록이 있는 아이가 없어요 🥚\n엄마의 산란을 먼저 적어 주세요. 예) "${uniq[1].name} 6월 21일 알 2개 낳았어"` };
    const mom = moms.find(g => g.gender === 'female') || moms[moms.length - 1];
    const baby = uniq.find(g => g.id !== mom.id);
    const mine = rows.filter(r => r.e.individualId === mom.id);
    let cand = pickClutch(mine, t, dates);
    if (cand.length > 1) { const w = cand.filter(r => r.nPending > 0 || EGG.roomDates(r).length); if (w.length) cand = w; }
    const layDates = cand.length === 1 ? [cand[0].e.date] : [];
    const hatchDate = dates.find(d => layDates.indexOf(d) < 0 && mine.every(r => r.e.date !== d)) || '';
    return { kind: 'link', baby, mom, rows: cand, hatchDate };
  }
  if (!target || !RE_FIXWORD.test(t)) return null;
  // ② 부화 기록 마릿수 고치기 — "미로 해칭 2마리로 고쳐줘"
  const cnt = countIn(t, '마리');
  if (/해칭|부화/.test(t) && cnt) {
    const hs = DB.getEventsFor(target.id).filter(e => e.type === 'hatching').sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!hs.length) return { kind: 'say', text: `${eunneun(target.name)} 아직 부화 기록이 없어요 🐣` };
    const h = hs.find(e => dates.indexOf(e.date) >= 0) || hs[0];
    return { kind: 'hatchFix', hatch: h, count: parseInt(cnt, 10), target };
  }
  // ③ 메이팅 날짜 고치기 — "크순 메이팅 5월 1일로 고쳐줘" (날짜가 둘이면 앞이 옛 날짜)
  if (/메이팅|교배|합사/.test(t) && dates.length) {
    const ms = DB.getEvents().filter(e => e.type === 'mating' && (e.individualId === target.id || (e.data && e.data.partnerId === target.id)))
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    if (!ms.length) return { kind: 'say', text: `${eunneun(target.name)} 아직 메이팅 기록이 없어요 💞` };
    const other = (names || []).find(n => n.id !== target.id);
    const pool = other ? ms.filter(e => e.individualId === other.id || (e.data && e.data.partnerId === other.id)) : ms;
    const m = (dates.length > 1 && pool.find(e => e.date === dates[0])) || pool[0] || ms[0];
    return { kind: 'mateFix', ev: m, to: dates[dates.length - 1], target };
  }
  // ④ 산란 고치기 — 산란일 / 알 개수
  const layWord = /산란|낳은|알/.test(t);
  if (layWord) {
    const mine = rowsAll().filter(r => r.e.individualId === target.id);
    if (!mine.length) return null;
    const eggN = (() => { const m = t.match(new RegExp('알\\s*(' + KNUM_ALT + '|\\d+)\\s*개')); return m ? (/^\d+$/.test(m[1]) ? parseInt(m[1], 10) : KNUM[m[1]]) : null; })();
    if (/산란\s*일|산란\s*날|낳은\s*날|산란\s*날짜/.test(t) && dates.length) {
      const to = dates[dates.length - 1];
      let cand = pickClutch(mine, t, dates.length > 1 ? [dates[0]] : []);
      if (!nthIn(t) && dates.length < 2) cand = [mine[mine.length - 1]];
      return { kind: 'layFix', field: 'date', rows: cand, to, target };
    }
    if (eggN) {
      let cand = pickClutch(mine, t, dates);
      if (!nthIn(t) && !dates.length) cand = [mine[mine.length - 1]];
      return { kind: 'layFix', field: 'eggCount', rows: cand, to: eggN, target };
    }
  }
  return null;
}
/* 고른 산란에 아이 잇기 — 화면의 '이미 등록된 아이 잇기'와 같은 순서(빈 부화 자리 → 남은 알) */
function linkBabyToClutch(layingId, babyId, hatchDate) {
  const row = EGG.row(layingId);
  const baby = DB.getIndividuals().find(i => i.id === babyId);
  if (!row || !baby) return { ok: false, why: '기록을 찾지 못했어요' };
  if (row.babies.some(b => b.id === babyId)) return { ok: true, row, already: true, date: baby.hatchDate };
  const room = EGG.roomDates(row);
  const want = hatchDate || baby.hatchDate || '';
  if (room.length) {
    const d = room.indexOf(want) >= 0 ? want : room[0];
    EGG.linkBaby(row, babyId, d);
    return { ok: true, row, date: d, moved: !!baby.hatchDate && baby.hatchDate !== d };
  }
  const k = row.units.findIndex(u => u.status === 'pending');
  if (k < 0) return { ok: false, why: `${row.nth}차 알은 남은 알이 없어요. 알 개수를 먼저 늘려 주세요` };
  const ok = want && want >= row.e.date && want <= todayStr();
  const d = ok ? want : todayStr();
  const r = EGG.set(layingId, k, 'hatched', { date: d, babyId });
  if (!r.ok) return r;
  return { ok: true, row: r.row, date: d, egg: k + 1, guessed: !ok };
}

/* 지금 품고 있는(결과가 안 난) 클러치들 — 오래된 순.
   ★ 알별 기록·부화 기록은 "가장 최근 산란"이 아니라 "지금 품고 있는 알"에 붙어야 합니다. */
function waitingClutches(individualId, rows) {
  return (rows || clutchRows())
    .filter(r => r.e.individualId === individualId && r.waiting);
}
const CRICKET_RE = /귀뚜라미|귀뚜리|귀뚤이|귀뚤|뚤이|냉뚜리|냉뚤|생뚤|밀웜|슈퍼웜|충식|두비아|레드런/;
const SUPU_RE = /슈퍼푸드|슈푸|슬러리|판게아|레파시|CGD|일반식/;

// 모프 인식: "모프는 초초야" + 유명 모프 단어 직접 언급
const MORPH_WORDS = ['초초','릴리화이트','릴리','할리퀸','핀스트라이프','핀스','달마시안','팬텀','세이블','카푸치노','프라푸치노','아잔틱','바이컬러','타이거','브린들','플레임','트라이컬러','크림시클','엑스트림','슈퍼달마시안','헷100','솔리드백'];
function extractMorph(text) {
  const m = text.match(/모프(?:는|가|:)?\s*([가-힣A-Za-z0-9 ]+?)(?:야|이야|이에요|예요|입니다|임|이고|고|래|,|\.|!|$)/);
  if (m && m[1].trim() && !/^(뭐|뭔|무엇|머)/.test(m[1].trim())) return m[1].trim();
  for (const w of MORPH_WORDS) {
    if (!text.includes(w)) continue;
    /* v1.9.67 "헷초초야"가 "초초"로 잡혀 모프를 초초로 바꾸자고 물었습니다 — 앞의 헷·50헷·100헷까지 같이 읽습니다 */
    const hm = text.match(new RegExp('((?:\\d{2,3}\\s*%?\\s*)?(?:헷|het)\\s*)' + w, 'i'));
    return hm ? hm[1].replace(/\s+/g, '') + w : w;
  }
  return null;
}

// 감성/맥락 감지
const AFFECTION_RE = /특별|메인\s*개체|소중|아끼|예쁘|이쁘|귀엽|사랑|최고|보물|자랑|애정/;
const HEALTH_RE = /아프|아파|병원|설사|무름|입마름|MBD|칼슘|식욕\s*부진|기운이?\s*없|안\s*먹|먹지\s*않|거식|토했|토를|상처|다쳤|꼬리\s*빠|절뚝/;
const QUESTION_RE = /[?？]\s*$|어떻게\s|추천해|뭐가\s*좋|누가\s*좋|어떤\s*게\s*좋|해도\s*될까|괜찮을까/;

/* ── 프로필 정정 감지 ──
   "부화일이 8월 6일이야" 처럼 이미 저장된 값과 다른 정보가 들어오면,
   말없이 덮어쓰지 않고 뭐가 맞는지 여쭤봅니다. */
const PROFILE_LABEL = { hatchDate: '부화일(생일)', gender: '성별', morph: '모프', name: '이름' };
function profileText(field, v) {
  if (field === 'hatchDate') return fmtDate(v);
  if (field === 'gender') return genderLabel(v);
  return v;
}
// 문장에 '날짜가 분명히 적혀 있을 때만' 돌려줍니다.
// (parseKDate는 없으면 오늘을 주기 때문에, 그대로 쓰면 엉뚱한 날로 고쳐질 수 있습니다)
function explicitDate(text) {
  return absDate(text) || relDate(text);
}
function detectProfileClaim(text) {
  const birthWord = /(부화일|해칭일|생일|출생일|태어난\s*날|\d\s*일생|\d\s*년생)/.test(text);
  const bornVerb = /태어(났|나)/.test(text);
  // "어제 3마리 태어났어"는 그 아이의 생일이 아니라 부화 기록입니다
  const hasCount = !!countIn(text, '마리');
  if (birthWord || (bornVerb && !hasCount)) {
    const dv = explicitDate(text);
    if (dv) return { field: 'hatchDate', value: dv };
  }
  const gc = genderClaim(text);
  if (gc) return { field: 'gender', value: gc.value, change: gc.change };
  const nm = detectNameClaim(text);
  if (nm) return { field: 'name', value: nm };
  return null;
}

/* ── 성별 말 알아듣기 (v1.9.9) ──
   예전엔 "크범이 암컷이야"처럼 끝맺는 말만 알아듣고,
   "크범이 암컷" · "크범이 암컷으로 바꿔줘" · "하늘이 암컷 릴리화이트"는 메모로 흘려보냈습니다.
   이제 성별 낱말이 따로 서 있으면 알아듣습니다. 다만 아래는 성별 선언이 아닙니다.
   - 메이팅·합사 문장("수컷이랑 합사"), 짝 추천
   - 묻는 말("암컷이야?", "암컷인지 모르겠어", "암컷 몇 마리")
   - 마릿수("암컷 2마리"), 부정("암컷 아니야")
   돌려주는 값: { value: 'male'|'female', phrase: 지울 말 조각, change: "바꿔줘"처럼 고치라는 말이 있었는지 } */
const GENDER_WORD = { 암컷: 'female', 암놈: 'female', 수컷: 'male', 숫컷: 'male', 수놈: 'male', 숫놈: 'male' };
const GENDER_CHANGE_RE = /(?:으로|로)?\s*(?:바꿔|바꾸|변경|고쳐|고치|수정|정정|해\s*줘|해줘|등록|기록|적어|저장|설정|체크|표시)[가-힣]*/;
function genderClaim(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (RE_MATE.test(s) || /짝|페어|추천/.test(s)) return null;
  if (/[?？]\s*$/.test(s) || /인지|이니|이냐|일까|맞나|맞니|몇|어떻게\s*알|구분\s*법|구별/.test(s)) return null;
  const hits = [];
  // ① 성별 낱말이 따로 서 있거나, 끝맺는 말·"으로"가 붙은 경우
  const re = /(^|[\s,.(·/])(암컷|암놈|수컷|숫컷|수놈|숫놈)(이야|이에요|예요|입니다|이래|이다|이었어|이었|였어|였|이네|이고|인데|이라서|이라|임|맞아|맞음|맞습니다|확정|판정|판별|같아|같음|인\s*것\s*같[가-힣]*|인\s*듯[가-힣]*|으로|로)?(?=$|[\s,.!~)·/ㅎㅋ]|[가-힣])/g;
  let m;
  while ((m = re.exec(s))) {
    const word = m[2], tail = m[3] || '';
    const after = s.slice(m.index + m[0].length);
    // 낱말 뒤에 조사가 이어지면(암컷이랑·암컷한테·암컷들) 성별 선언이 아닙니다 — 끝맺는 말이 붙은 경우만 인정
    if (!tail && /^[가-힣]/.test(after)) continue;
    if (/^\s*(?:이|가)?\s*아니/.test(after)) continue;                         // "암컷 아니야"
    if (/^\s*(?:\d|한\s*마리|두\s*마리|세\s*마리|네\s*마리|마리)/.test(after)) continue;   // "암컷 2마리"
    let phrase = m[0].replace(/^[\s,.(·/]/, '') ;
    let change = false;
    if (tail === '으로' || tail === '로' || !tail) {
      const cm = after.match(new RegExp('^\\s*' + GENDER_CHANGE_RE.source));
      if (cm) { phrase += cm[0]; change = /바꿔|바꾸|변경|고쳐|고치|수정|정정/.test(cm[0]); }
    }
    hits.push({ value: GENDER_WORD[word], phrase, change });
  }
  // ② "성별 암" · "성별은 수컷" · "성별: 암"
  const sm = s.match(/성별\s*(?:은|는|이|:)?\s*(암|수|숫)(컷|놈)?(?![가-힣])/);
  if (sm) hits.push({ value: sm[1] === '암' ? 'female' : 'male', phrase: sm[0], change: false });
  if (!hits.length) return null;
  const vals = [...new Set(hits.map(h => h.value))];
  if (vals.length > 1) return null;                                          // 암컷·수컷이 섞이면 어느 쪽인지 모릅니다
  // "수컷 아니고 암컷이야" — 반대 성별을 부정하며 고쳐 말하는 것도 '고쳐 달라'는 뜻입니다
  const neg = [...s.matchAll(/(암컷|암놈|수컷|숫컷|수놈|숫놈)\s*(?:이|가)?\s*아니(?:고|라|라고|야|에요|예요|요)?/g)]
    .filter(n => GENDER_WORD[n[1]] !== vals[0]).map(n => n[0]);
  const change = hits.some(h => h.change) || neg.length > 0 || /바꿔|바꾸|변경|고쳐|수정|정정/.test(s);
  const extra = [...neg, ...(s.match(/성별\s*(?:은|는|이|을|를|:)?/g) || [])];
  return { value: vals[0], phrase: hits[0].phrase, phrases: [...hits.map(h => h.phrase), ...extra], change };
}

/* ── 입양처·입양가 말 알아듣기 (v1.9.10) ──
   "크한이 새벽피딩에서 데려왔어" · "30만원에 데려왔어" · "입양처는 리키마루" · "선물로 데려왔어"
   예전엔 가게 이름 속 '피딩'을 먹이로 읽고, 금액은 가계부에만 따로 적어서 연필 창의 입양가 칸이 비었습니다.
   이제 연필 창과 같은 자리(메모 속 "입양처: OO · 입양가 30만원")에 적습니다 — 가계부 '개체 구입'도 이 한 줄로만 셉니다.
   · strong: 데려왔다·입양했다처럼 아이를 들인 말 → 지금 대화 중인 아이에게 붙여도 됩니다
   · weak  : 샀다·구입 → 용품·먹이 이야기일 수 있어서, 문장에 아이 이름이 있고 물건 낱말이 없을 때만(부르는 쪽에서 확인)
   돌려주는 값: { source, price(만원 글자, 없으면 ''), strong, weak } */
const ADOPT_STRONG = /데려왔|데려옴|데려온|데리고\s*왔|입양\s*(?:했|함|해\s*왔|받|왔|온)|들여왔|들여옴|영입|분양\s*받(?:았|음|은)/;
const ADOPT_WEAK = /샀어|샀다|샀음|샀고|구입|구매/;
const ADOPT_NOT_SOURCE = /^(오늘|어제|그제|그저께|지난주|저번주|저번에|예전에|집|여기|거기|저기|어디|어디서|샵|가게|매장|분양샵|업체|브리더|사람|분|지인|친구|인터넷|온라인)$/;
function adoptClaim(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/[?？]\s*$/.test(s) || /어디서|어디에서|얼마에|얼마였|얼마야|언제\s*데려/.test(s)) return null;
  if (/분양\s*(?:했|함|보냈|갔|완료|해\s*줬)/.test(s) && !/분양\s*받/.test(s)) return null;   // 보낸 쪽은 분양 기록입니다
  const strong = ADOPT_STRONG.test(s);
  const weak = !strong && ADOPT_WEAK.test(s);
  const kw = /입양처|입양가/.test(s);
  if (!strong && !weak && !kw) return null;
  const clean = (w) => String(w || '').replace(/["'“”‘’]/g, '').replace(/(이야|이에요|예요|입니다|이고|이며|야|임|이라고|라고|으로|로|에서|이랑|랑)$/, '').trim();
  let source = '';
  let m = s.match(/입양처(?:는|은|가|이|:)?\s*["'“”‘’]?([^\s,·"'“”‘’]+)/);
  if (m) source = clean(m[1]);
  if (!source) {
    // "새벽피딩에서 (30만원에) 데려왔어" — '에서' 바로 앞 낱말이 데려온 곳
    m = s.match(/([^\s,·"'“”‘’]+)\s*에서(?=[\s\S]*(?:데려|데리고|입양|들여|영입|분양\s*받|샀|구입|구매|왔))/);
    if (m) source = clean(m[1]);
  }
  if (source && (ADOPT_NOT_SOURCE.test(source) || /^\d/.test(source))) source = '';
  let price = '';
  if (strong || weak || /입양가/.test(s)) {
    if ((m = s.match(/(\d+(?:\.\d+)?)\s*만\s*원?/))) price = String(parseFloat(m[1]));
    else if ((m = s.match(/(\d[\d,]{3,})\s*원/))) { const won = parseInt(m[1].replace(/,/g, ''), 10); if (won) price = String(Math.round(won / 1000) / 10); }
    else if ((m = s.match(/입양가(?:는|은|가|:)?\s*(\d+(?:\.\d+)?)(?!\s*[\d,]*\s*원)/)) && parseFloat(m[1]) <= 5000) price = String(parseFloat(m[1]));
    else if (/무료|공짜|무상|선물|그냥\s*받/.test(s)) price = '0';
  }
  if (!source && price === '') return null;
  return { source, price, strong: strong || kw, weak };
}
/* 물건·먹이 이야기인지 — '샀어'가 아이 입양이 아닐 때를 가려냅니다 */
const SUPPLY_WORDS = /사료|먹이|판게아|레파시|슈퍼푸드|슈푸|귀뚜라미|귀뚤|밀웜|두비아|용품|사육장|케이지|렉|바닥재|은신처|핀셋|먹이컵|온습도계|분무기|화분|유목|히터|온조기|택배|박스|약/;

/* ── 점 말 알아듣기 (v1.9.10) ──
   "꼬리점 2개" · "등점 1개 꼬리점 3개" · "무점이야" · "점 없어" · "점박이" → 연필 창의 '점' 칸
   점심·점검·지점·점수처럼 '점'이 들어간 다른 낱말, 알에 생긴 점("알에 점 생겼어")은 건드리지 않습니다. */
const SPOT_PART = '(도살|꼬리|등|옆구리|옆|머리|얼굴|다리|몸통|배|목|눈|엉덩이|골반|측면|턱|볼)';   // v1.9.67 도살점
const SPOT_KNUM = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10 };
function spotsClaim(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/[?？]\s*$/.test(s) || /몇\s*개|있어\?|있나|있니|인지/.test(s)) return null;
  if (/(^|\s)(무점|노점)(?:이야|이에요|입니다|이다|임|이고|이라|이|은|는|으로|이네)?(?=$|[\s,.!~])/.test(s) || /(^|\s)점\s*(?:이|은|는|도)?\s*(?:없|하나도\s*없)/.test(s)) return { value: '무점' };
  const out = [];
  if (/(^|\s)점박이/.test(s)) out.push('점박이');
  const re = new RegExp('(^|\\s)' + SPOT_PART + '?\\s?(반점|점박이|점)(?:이|은|는|도|:)?(?=\\s|$|[0-9]|[한두세네다여일아열하둘셋넷]|있|많|조금|약간|살짝)', 'g');
  let m;
  while ((m = re.exec(s))) {
    const part = m[2] || '', word = m[3];
    const after = s.slice(m.index + m[0].length);
    if (word === '점박이') { out.push('점박이'); continue; }
    const cm = after.match(/^\s*(\d+|한|하나|두|둘|세|셋|네|넷|다섯|여섯|일곱|여덟|아홉|열|여러)\s*개/);
    const hm = after.match(/^\s*(있|많|조금|약간|살짝)/);
    const label = part ? part + '점' : (word === '반점' ? '반점' : '점');
    if (cm) { const n = /^\d+$/.test(cm[1]) ? cm[1] : (SPOT_KNUM[cm[1]] || cm[1]); out.push(n === '여러' ? `${label} 여러 개` : `${label} ${n}개`); }
    else if (hm) out.push(hm[1] === '많' ? `${label} 많음` : hm[1] === '있' ? `${label} 있음` : `${label} 조금`);
    else if (part) out.push(label);                                       // "꼬리점" 만 말해도 알아듣습니다
  }
  if (!out.length) return null;
  return { value: [...new Set(out)].join(' · ') };
}

/* 이름을 바꾸겠다는 말 알아듣기
   "이름이 마동5호야" / "이름 마동5호로 바꿔줘" / "마동5호로 이름 변경" / "이름을 마동5호라고 해줘"
   → 새 이름만 뽑아냅니다. 이름이라는 낱말이 없으면 건드리지 않습니다(엉뚱한 걸 이름으로 잡지 않게). */
function detectNameClaim(text) {
  const s = String(text || '').trim();
  if (!/이름|개명|명칭/.test(s)) return null;
  if (/이름(이|은)?\s*(뭐|무엇|어떻게|모)/.test(s)) return null;        // 물어보는 말은 제외
  // 이름에 띄어쓰기가 들어갈 수 있어서(마동 5호) 공백도 허용하고, 앞뒤를 다듬습니다
  const V = '([^"\'“”‘’]{1,20}?)';
  const pats = [
    new RegExp('이름(?:은|이|을)?\\s*["\'“”‘’]?' + V + '["\'“”‘’]?\\s*(?:로|으로)\\s*(?:바꿔|변경|고쳐|수정|해줘|해|바꾸)'),
    new RegExp('^\\s*["\'“”‘’]?' + V + '["\'“”‘’]?\\s*(?:로|으로)\\s*이름\\s*(?:바꿔|변경|고쳐|수정)'),
    new RegExp('이름(?:은|이)\\s*["\'“”‘’]?' + V + '["\'“”‘’]?\\s*(?:이야|이에요|예요|입니다|이다|임|야)\\s*$'),
    new RegExp('이름(?:을|은|이)?\\s*["\'“”‘’]?' + V + '["\'“”‘’]?\\s*(?:라고|이라고)\\s*(?:불러|해줘|해)'),
  ];
  for (const p of pats) {
    const m = s.match(p);
    if (m && m[1]) {
      const v = m[1].replace(/[.,!?]+$/, '').trim();
      if (v && !/^(뭐|무엇|어떻게|그거|이거)$/.test(v)) return v;
    }
  }
  return null;
}

/* 이름 바꾸기 — 같은 이름이 이미 있으면 막습니다(누구 기록인지 헷갈리지 않게) */
function renameCheck(id, newName, individuals) {
  const nm = String(newName || '').trim();
  if (!nm) return { ok: false, reason: '이름을 입력해 주세요' };
  if (nm.length > 20) return { ok: false, reason: '이름이 너무 길어요 (20자까지)' };
  const list = individuals || DB.getIndividuals();
  const cur = list.find(i => i.id === id);
  if (!cur) return { ok: false, reason: '개체를 찾을 수 없어요' };
  if (cur.name === nm) return { ok: false, reason: '지금 이름과 같아요', same: true };
  if (list.some(i => i.id !== id && i.name === nm)) return { ok: false, reason: `"${nm}"는 이미 있는 이름이에요`, dup: true };
  return { ok: true, from: cur.name, to: nm };
}

/* 무엇을 할지 정하는 판단부 (화면과 분리 — 그대로 테스트합니다)
   null        → 평소대로 진행
   future      → 아직 오지 않은 날짜
   ask         → 기존 값과 달라서 여쭤봄
   apply       → 비어 있던 칸이라 바로 채움 */
function planProfileFix(cur, text, individuals, morph) {
  const claim = detectProfileClaim(text) || (morph ? { field: 'morph', value: morph } : null);
  if (!claim || !cur) return null;
  if (claim.field === 'hatchDate' && claim.value > todayStr()) return { kind: 'future', value: claim.value };
  if (claim.field === 'name') {
    const chk = renameCheck(cur.id, claim.value, individuals);
    if (!chk.ok) return chk.same ? null : { kind: 'nameBad', reason: chk.reason, to: claim.value };
    return { kind: 'ask', field: 'name', from: chk.from, to: chk.to, sibs: 1 };
  }
  // 성별 '미구분'은 아직 안 정한 상태라 "다른 값"으로 보지 않습니다
  const from = (claim.field === 'gender' && cur.gender === 'unknown') ? '' : (cur[claim.field] || '');
  if (claim.field === 'morph') {   // v1.9.68 헷 표기만 있던 칸은 빈 칸처럼 — 헷은 이어 붙입니다
    if (!morphSansHet(from)) return null;
    const to = mergeHetTags(claim.value, from);
    if (to === from) return null;
    return { kind: 'ask', field: 'morph', from, to, sibs: 1 };
  }
  if (from === claim.value) return null;
  if (!from) return claim.field === 'hatchDate' ? { kind: 'apply', field: 'hatchDate', from: '', to: claim.value } : null;
  /* v1.9.9 — "암컷으로 바꿔줘"처럼 고쳐 달라고 분명히 말씀하시면 되묻지 않고 바로 고칩니다 */
  if (claim.field === 'gender' && claim.change) return { kind: 'apply', field: 'gender', from, to: claim.value };
  const sibs = claim.field === 'hatchDate' && cur.damId
    ? (individuals || []).filter(x => x.damId === cur.damId && x.hatchDate === from).length : 1;
  return { kind: 'ask', field: claim.field, from, to: claim.value, sibs };
}

/* ── 형제 이름 규칙 맞추기 ──
   같은 부모에서 나온 아이들은 보통 같은 접두어 + 호수로 짓습니다(마동 1호, 마동 2호 …).
   해칭할 때 다른 이름으로 지어진 아이를 찾아, 형제들이 쓰는 접두어와 빈 번호로 바꿔 제안합니다.
   ("동인 1호·2호" → "마동 5호·6호" 같은 경우) */
const NAME_NO_RE = /^(.*?)\s*(\d+)\s*호$/;
function splitBabyName(name) {
  const m = String(name || '').match(NAME_NO_RE);
  if (!m) return null;
  const prefix = m[1].trim();
  if (!prefix) return null;
  return { prefix, no: parseInt(m[2], 10) };
}
/* v1.9.36 말 속의 "빛산5호"·"빛산 5호"가 아직 없는 이름이고, 같은 앞부분을 쓰는 형제들(엄마가 있는 아이)이 있으면
   { 형제들 엄마(가장 많이 겹치는), 이름(형제들 띄어쓰기에 맞춤) } — 없으면 null */
function sibParentOf(text, list) {
  const m = String(text).match(/([가-힣A-Za-z]{1,10})\s*(\d{1,3})\s*호/), k = (x) => x.replace(/\s/g, '');
  if (!m) return null;
  const c = {}; let sp = 0, n = 0;
  list.forEach(i => { const q = splitBabyName(i.name); if (q && i.damId && k(q.prefix) === m[1]) { const key = i.damId + '|' + (i.sireId || ''); c[key] = (c[key] || 0) + 1; n++; if (/\s\d+\s*호$/.test(i.name)) sp++; } });
  const [dam, sire] = (Object.keys(c).sort((a, b) => c[b] - c[a])[0] || '').split('|');
  const mom = list.find(i => i.id === dam), name = m[1] + (sp * 2 > n ? ' ' : '') + Number(m[2]) + '호';
  return mom && !list.some(i => k(i.name) === k(name)) ? { mom, dad: list.find(i => i.id === sire), name } : null;
}
function nameFixPlan(individuals) {
  const list = individuals || DB.getIndividuals();
  const groups = {};
  list.forEach(i => {
    if (!i.damId && !i.sireId) return;
    const key = (i.sireId || '?') + '|' + (i.damId || '?');
    (groups[key] = groups[key] || []).push(i);
  });
  const out = [];
  Object.values(groups).forEach(kids => {
    const parsed = kids.map(i => ({ i, p: splitBabyName(i.name) })).filter(x => x.p);
    if (parsed.length < 2) return;
    // 형제들이 가장 많이 쓰는 접두어를 기준으로 삼습니다
    const cnt = {};
    parsed.forEach(x => { cnt[x.p.prefix] = (cnt[x.p.prefix] || 0) + 1; });
    /* v1.9.47 수가 같으면 먼저 태어난 형제들의 이름이 기준입니다 — 예전엔 가나다순이라 새로 잘못 지어진 "안1호" 쪽으로 기존 "안울1호"를 바꾸자고 했습니다 */
    const first = {};
    parsed.forEach(x => { const h = x.i.hatchDate || '9999'; if (!first[x.p.prefix] || h < first[x.p.prefix]) first[x.p.prefix] = h; });
    const ranked = Object.entries(cnt).sort((a, b) => b[1] - a[1] || first[a[0]].localeCompare(first[b[0]]) || a[0].localeCompare(b[0]));
    const main = ranked[0][0];
    const sp = parsed.filter(x => x.p.prefix === main && /\s\d+\s*호$/.test(x.i.name)).length * 2 > ranked[0][1] ? ' ' : '';
    if (ranked[0][1] < 2) return;                       // 기준이라 할 만큼 많지 않으면 건드리지 않습니다
    const odd = parsed.filter(x => x.p.prefix !== main)
      .sort((a, b) => (a.i.hatchDate || '').localeCompare(b.i.hatchDate || '') || a.p.no - b.p.no);
    if (!odd.length) return;
    const used = new Set(parsed.filter(x => x.p.prefix === main).map(x => x.p.no));
    const taken = new Set(list.map(i => i.name));
    let next = 1;
    odd.forEach(x => {
      while (used.has(next) || taken.has(`${main} ${next}호`) || taken.has(`${main}${next}호`)) next++;
      const to = `${main}${sp}${next}호`;
      used.add(next); taken.add(to);
      out.push({ id: x.i.id, from: x.i.name, to, prefix: main });
    });
  });
  return out;
}
function applyNameFixes(plans) {
  let done = 0;
  (plans || []).forEach(p => {
    const chk = renameCheck(p.id, p.to);
    if (chk.ok) { DB.updateIndividual(p.id, { name: p.to }); done++; }
  });
  return done;
}

/* 실제로 고치는 실행부 — 부화일은 부화 기록·형제 생일까지 함께 옮깁니다 */
function commitProfileFix(t, field, from, to) {
  if (field !== 'hatchDate') { DB.updateIndividual(t.id, { [field]: to }); return { moved: 1 }; }
  let moved = 0;
  if (from) { moved = DB.moveHatchDate(t.damId, from, to).babies; }
  if (!moved) { DB.updateIndividual(t.id, { hatchDate: to }); moved = 1; }
  return { moved };
}

// 응답 문구 다양화
const OPENERS = ['기록함에 담았어요 ✅', '잘 적어뒀어요 ✍️', '차곡차곡 담아뒀어요 📥', '기록해뒀어요 🙂'];
const pickOpener = () => OPENERS[Math.floor(Math.random() * OPENERS.length)];

// 메모 성격에 따른 따뜻한 응답 (없으면 null → 기본 응답)
function memoReply(name, text) {
  if (HEALTH_RE.test(text)) {
    return `저런, 걱정되시겠어요 😢 말씀하신 증상은 ${name} 기록에 잘 남겨둘게요.\n상태가 계속되면 파충류 진료가 가능한 병원에 보여주시는 걸 추천드려요.`;
  }
  if (AFFECTION_RE.test(text)) {
    return `${name}를 정말 아끼시는 마음이 느껴져요 🦎\n이 말씀은 ${name} 기록에 소중히 남겨둘게요.`;
  }
  return null;
}

// 비속어 필터: 개체 이름으로 쓸 수 없는 표현
const PROFANITY_RE = /병신|븅신|빙신|씨발|시발|씨빨|시빨|씹|좆|존나|졸라|지랄|섹스|자지|보지|니미|니애미|애미|엠창|개새끼|새꺄|미친놈|미친년|또라이|호로|후장|걸레|창녀|창놈|병자|ㅅㅂ|ㅆㅂ|ㅄ|ㅂㅅ|ㅈㄹ|ㄲㅈ|fuck|shit|sex/i;
const isBadName = (n) => PROFANITY_RE.test((n || '').replace(/\s/g, ''));
const BAD_NAME_MSG = '귀여운 아이들에게 비속어는 좋은 선택이 아닌 것 같아요 🙂\n예쁜 이름으로 다시 알려주시겠어요?';

// "이름은/이름이 ○○이야" 명시 선언 패턴에서 이름 추출
/* 대화 중 주인 정정·대상 전환 문장 인식
   "사진은 밤울2호야" → 방금 담은 사진의 주인을 바꿈
   "이건 크순이 거야"  → 방금 담은 기록의 주인을 바꿈
   "이제 크순이 얘기할게" → 대상만 전환 (기록은 그대로) */
// "크순이야" 는 이름이 "크순이"일 수도 "크순"일 수도 있습니다.
// 여기서는 후보를 순서대로 내놓고, 실제 등록된 이름과 대조해 고릅니다.
// (게코 이름은 대부분 '이'로 끝나므로 '크순이'를 먼저 시도합니다)
function rtNameCandidates(raw) {
  let s = (raw || '').trim().replace(/[.!~?]+$/, '');
  s = s.replace(/\s*(?:거|꺼|것)(?:야|예요|이에요|입니다|임)?$/, '');   // "크범이 거야"
  s = s.replace(/\s*(?:기록|사진)$/, '');
  s = s.trim();
  if (/\s/.test(s) || s.length > 14) return { cands: [], explicit: false };
  const out = [];
  let explicit = false;
  const m = s.match(/^(.+?)(이야|이에요|예요|입니다|이다|임|야|이라고|라고)$/);
  if (m) {
    explicit = true;
    if (m[2] === '이야') out.push(m[1] + '이');
    out.push(m[1]);
  }
  out.push(s);
  const cands = [...new Set(out)].filter(x => /^[가-힣A-Za-z0-9]{1,12}$/.test(x));
  return { cands, explicit };
}

/* 대화 중 주인 정정·대상 전환 문장 인식
   "사진은 밤울2호야" → 방금 담은 사진의 주인을 바꿈
   "이건 크순이 거야"  → 방금 담은 기록의 주인을 바꿈
   "이제 크순이 얘기할게" → 대상만 전환 (기록은 그대로) */
function extractRetarget(text) {
  const t = (text || '').trim().replace(/[\s]+$/, '');
  const shots = [
    [/^(?:이|그|저|방금|아까)?\s*사진(?:은|는|이|가)?\s+(.+)$/, 'photo'],
    [/^(.+?)\s*사진(?:이야|이에요|예요|야|임)$/, 'photo'],
    [/^(?:이건|이거|이것|그건|그거|저건|방금\s*건|방금거|아까\s*건)(?:은|는)?\s+(.+)$/, 'last'],
  ];
  for (const [re, scope] of shots) {
    const m = t.match(re);
    if (!m) continue;
    const { cands, explicit } = rtNameCandidates(m[1]);
    if (!cands.length) continue;
    // 서술 어미가 없으면(예: "사진 찍었어") 등록된 이름일 때만 인정
    const known = DB.getIndividuals().map(i => i.name);
    const hit = cands.find(c => known.includes(c));
    if (!explicit && !hit) continue;
    return { name: hit || cands[0], scope };
  }
  const sw = t.match(/^(?:이제|지금부터|다음은|이번엔)\s*(.+?)\s*(?:얘기|이야기|차례)/);
  if (sw) {
    const { cands } = rtNameCandidates(sw[1]);
    if (cands.length) {
      const known = DB.getIndividuals().map(i => i.name);
      return { name: cands.find(c => known.includes(c)) || cands[0], scope: 'switch' };
    }
  }
  return null;
}

function extractNameDecl(text) {
  const m = text.match(/이름(?:은|이|:)?\s*([가-힣A-Za-z0-9]{1,10}?)(?:이야|이에요|예요|입니다|이래|라고\s*해|라고|이다|임|야|고)?[\s.!?~]*$/);
  if (m && /^(바꿀|바꿔|바꾸|변경|수정|고칠|고쳐|뭐|무엇|모르)/.test(m[1])) return null;   // v1.9.67 "이름 바꿀래"는 이름이 아닙니다
  return m ? m[1] : null;
}

// 미등록 새 이름 후보 추측: 첫 단어에서 조사 제거
/* 이 낱말로 시작하면 새 개체 이름이 아닙니다.
   ★ 애기·아기·베이비·새끼·해츨링은 2026-09-11에 넣었습니다 —
     "애기 태어났어"의 "애기"가 새 아이 이름으로 등록될 뻔했습니다. */
const KEYWORD_START = /^(오늘|어제|그제|그저께|저장|사진|메모|모프|알|메이팅|교배|합사|산란|해칭|부화|분양|탈피|먹이|피딩|밥|귀뚜라미|외부|이름|몸무게|무게|체중|성별|나이|상태|기록|얘|걔|암컷|수컷|파트너|상대|아빠|엄마|아비|어미|애기|애깅|아기|베이비|새끼|해츨링|해츨)/;
/* v1.9.67 대표님 2026-11-20 "비슷하게 못 알아먹을 말 찾아봐" — 대화 101문장을 실제 화면에서 돌려 보니
   "방금 밥 먹었어" · "꼬리 끊겼어" · "컨디션 좋아" · "습도 70" · "헷초초야" · "거식중이야"처럼
   첫 낱말이 이름이 아닌데도 "처음 보는 이름이네요"를 31번 물었습니다. 이런 낱말은 이름 후보에서 뺍니다. */
const NOT_NAME_WORDS = new Set(('방금 방금전 아까 좀전 좀전에 아까전 지난주 지난달 저번주 저번달 이번주 이번달 요즘 요새 최근 새벽 아침 점심 저녁 밤 낮 '
  + '내일 모레 엊그제 며칠전 일주일전 엄청 완전 진짜 정말 너무 되게 겁나 살짝 약간 조금 좀 많이 드디어 갑자기 계속 자꾸 또 다시 이제 벌써 아직 '
  + '꼬리 꼬리끝 눈 눈이 입 코 등 배 다리 발 발가락 발톱 손 머리 얼굴 피부 몸 몸통 턱 목 옆구리 혀 크레스트 볏 '
  + '컨디션 기운 활력 습도 온도 온습도 인큐 인큐베이터 물 분무 미스팅 은신처 칼슘 비타민 영양제 유산균 약 연고 병원 '
  + '사육장 케이지 바닥재 무지개다리 축 똥 변 배변 소변 허물 껍질 상처 피 혹 붓기 지금 다들 전부 모두').split(' '));
const NOT_NAME_TAIL = /(같아|같애|같음|인듯|인\s*것\s*같|이야|중이야|중|해|했어|했다|했음|어|없어|있어|김|함|래|요|임|됨|짐|남음)$/;
const NOT_NAME_TAIL_STRONG = /(했어|했다|했음|었어|았어|었다|았다|없어|있어|같아|같애|인듯|중이야|끊김|빠짐|줬어|줬다|줬음)$/;   // 대화 중인 아이가 없어도 이름이 아닌 끝말
function notNameWord(raw, hasTarget) {
  const w = String(raw || '').replace(/[.,!?~]+$/, '');
  const bare = w.replace(/(에서|에는|에도|이가|이는|이도|에|가|는|은|이|도|를|을|랑|이랑)$/, '');
  if (NOT_NAME_WORDS.has(w) || NOT_NAME_WORDS.has(bare)) return true;
  // "헷초초야"·"릴리화이트야"·"초초같아" — 모프 낱말 + 말끝만. "팬텀이"·"릴리2"처럼 이름일 수 있는 건 막지 않습니다
  const MTAIL = /^(?:야|이야|같아|같애|같음|인듯|인\s*것\s*같아|임|이고|에요|예요|이에요|입니다|이네|네)$/;
  if (MORPH_WORDS.some(m => w.startsWith(m) && MTAIL.test(w.slice(m.length)))) return true;
  if (/^(?:\d{2,3}%?)?헷/.test(w) && MORPH_WORDS.some(m => w.includes(m))) return true;
  if (NOT_NAME_TAIL_STRONG.test(w)) return true;                              // "죽었어"·"기운없어"
  if (hasTarget && NOT_NAME_TAIL.test(w)) return true;                       // "거식중이야"·"활발해"·"기운없어"·"꼬리끊김"
  return false;
}
function guessNewName(text, individuals, hasTarget) {
  const first = text.trim().split(/\s+/)[0];
  if (!first) return null;
  if (notNameWord(first, hasTarget)) return null;
  const cleaned = first.replace(/(한테|에게|이랑|께서|랑|의|가|은|는|도|를|을)$/, '') || first;
  if (/^\d+$/.test(cleaned)) return null;                      // 순수 숫자만 거부 ("범림1호" 등 숫자 포함 이름은 허용)
  if (/^\d/.test(cleaned)) return null;                        // 숫자로 시작("12그램" 등)도 거부
  if (KEYWORD_START.test(cleaned)) return null;
  if (MORPH_WORDS.includes(cleaned)) return null;
  if (CRICKET_RE.test(cleaned) || SUPU_RE.test(cleaned)) return null;
  if (cleaned.length < 1 || cleaned.length > 10) return null;
  // "크민이의"처럼 기존 개체명이 앞부분에 붙은 경우 → 새 이름 아님
  if (individuals && individuals.some(i => i.name && (cleaned === i.name || (cleaned.startsWith(i.name) && !/^\d+\s*호?$/.test(cleaned.slice(i.name.length)))))) return null;   // v1.9.67 "크온이2"는 새 이름
  return cleaned;
}

// 담긴 기록 한 줄 요약
function factLabel(f) {
  if (f.type === 'ledger') {
    const d0 = f.data || {};
    return `${d0.flow === 'in' ? '💰 수입' : '💸 지출'} · ${d0.category || '기타'}${d0.amount ? ' ' + wonText(d0.amount) : ''}`;
  }
  const t = EVENT_TYPES.find(e => e.key === f.type) || {};
  let d = '';
  switch (f.type) {
    case 'growth':       d = f.data.weight + 'g'; break;
    case 'mating':       d = f.data.partnerName ? '파트너 ' + f.data.partnerName : ''; break;
    case 'laying':       d = f.data.eggCount ? '알 ' + f.data.eggCount + '개' : ''; break;
    case 'hatching':     d = f.data.count ? f.data.count + '마리' : ''; break;
    case 'distribution': d = f.data.price ? Number(f.data.price).toLocaleString() + '원' : ''; break;
    case 'feeding':      d = (f.data.foodType === '충식' ? '🦗 충식' : f.data.foodType === '슈푸' ? '🥣 슈푸' : '') + suppText(f.data, f.data.foodType ? ' ＋' : ''); break;
    case 'health':       d = f.data.issue || ''; break;
    case 'eggphoto':     return '🥚 알 사진';
    case 'env':          d = [f.data.temp ? f.data.temp + '°C' : '', f.data.humid ? '습도 ' + f.data.humid + '%' : ''].filter(Boolean).join(' · '); break;
    case 'memo':         d = (f.data.notes || '').slice(0, 18); break;
    case 'photo':        d = '1장'; break;
    default: break;
  }
  return `${t.emoji || ''} ${t.label || f.type}${d ? ' · ' + d : ''}`;
}

function answerQuery(target, text) {
  if (/할까|좋을까|추천|어떻게\s*(해|하)/.test(text)) return null;
  const explicit = /(언제|몇\s*(개|마리|살|그램|번)?|얼마|뭐야|뭐지|뭐였|무엇|누구야|누구지|누구랑\s*했|알려\s*줘|알려줄래|보여\s*줘|보여줄래)/.test(text);
  const tailQ = /[?？]\s*$/.test(text) && /최근|마지막|산란|몸무게|무게|메이팅|탈피|밥|먹이|기록|모프|성별|해칭|부화|분양|생일|출생|나이|혈통|엄마|아빠|동배|형제/.test(text);
  // "크한이 생일?", "크한이 밥"처럼 이름 + 핵심 단어만 말해도 조회로 알아듣습니다.
  const compactText = text
    .replace(new RegExp(escapeReg(target.name) + '(?:이|가|은|는)?', 'g'), '')
    .replace(/[?？!！.,\s]/g, '');
  const compactQ = /^(생일|부화일|출생일|나이|밥|먹이|피딩|최근기록|기록|몸무게|무게|산란|메이팅|탈피|해칭|부화|모프|성별|분양|분양가|혈통|엄마|아빠|동배|형제)$/.test(compactText);
  if (!explicit && !tailQ && !compactQ) return null;
  /* v1.9.35 "크빛이 새끼 몇 마리야" (대표님 2026-10-24) — 엄마·아빠 어느 쪽이든 셉니다.
     곁에 있는 아이 / 분양 간 아이 / 떠난 아이로 나눠 이름까지. 예전엔 혈통 전체가 나오거나 "애기"는 메모로 담겼습니다 */
  if (/새끼|자식|애기|아기|베이비|해츨링/.test(text) && /몇|얼마나/.test(text)) {
    const k = DB.getIndividuals().filter(i => i.id !== target.id && (i.sireId === target.id || i.damId === target.id));
    if (!k.length) return `${target.name} 새끼는 아직 기록이 없어요.\n부화를 기록하면 엄마·아빠가 저절로 이어져요.`;
    return `${target.name} 새끼는 모두 ${k.length}마리예요.` + [['곁에 있는 아이', k.filter(i => !isAway(i))], ['분양 간 아이', k.filter(i => statusOf(i) === 'sold')], ['떠난 아이', k.filter(i => statusOf(i) === 'gone')]]
      .filter(x => x[1].length).map(([a, l]) => `\n· ${a} ${l.length}마리: ${l.map(i => i.name).join(', ')}`).join('');
  }

  const evs = DB.getEventsFor(target.id).sort((a, b) =>
    (b.date + (b.createdAt || '')) > (a.date + (a.createdAt || '')) ? 1 : -1);
  const last = t => evs.find(e => e.type === t);
  const ago = e => {
    const d = Math.floor((new Date(todayStr()) - new Date(e.date)) / 86400000);
    return d === 0 ? '오늘' : d === 1 ? '어제' : `${d}일 전`;
  };
  const none = (what, emoji) => `${target.name}는 아직 ${what} 기록이 없어요 ${emoji}`;
  const inDays = (iso) => {
    const d = daysUntil(iso);
    return d > 0 ? `${d}일 뒤` : d === 0 ? '오늘' : `${-d}일 지남`;
  };

  /* ── 앞으로의 예정 (다음 산란 / 해칭 예정) ── */
  const asksNext = /(다음|담|언제쯤|예정|예상)/.test(text);

  if (asksNext && /산란|알/.test(text)) {
    const e = last('laying');
    const m = last('mating');
    // v1.9.32 브리핑·캘린더와 같은 값 — layingForecasts(그 아이 평균 → 다른 아이들 평균 → 30일)
    const fc = layingForecasts().find(f => f.indId === target.id);
    if (e) {
      const iv = fc && fc.count ? fc.interval : LAYING_INTERVAL;
      const eta = fc && fc.count ? fc.eta : addDaysISO(e.date, iv);
      return `${target.name}의 다음 산란은 ${fmtDate(eta)}쯤으로 보여요 🥚 (${inDays(eta)})\n`
        + `마지막 산란 ${fmtDate(e.date)} 기준\n약 ${iv}일 간격(${fc && fc.count ? fc.basis : '기본값'})으로 잡은 예상이에요.`;
    }
    if (m) {
      const eta = localISO(new Date(new Date(m.date).getTime() + LAYING_AFTER_MATING * 86400000));
      return `${target.name}는 아직 산란 기록이 없어요.\n메이팅(${fmtDate(m.date)}) 기준으로는 ${fmtDate(eta)}쯤 예상돼요 🥚 (${inDays(eta)})`;
    }
    return none('산란', '🥚');
  }

  if (asksNext && /해칭|부화/.test(text)) {
    /* 부화 대기 판정은 clutchRows 한 곳에서만 합니다.
       무정란·문제로 정리한 알까지 여기서 다시 세지 않도록(화면마다 답이 달라지지 않게). */
    const rows = clutchRows().filter(r => r.e.individualId === target.id);
    if (!rows.length) return none('산란', '🥚');
    const pending = rows.filter(r => r.waiting).sort((a, b) => a.d - b.d);
    if (!pending.length) return `${target.name}의 알은 부화 예정일이 모두 지났어요.\n산란기록 탭에서 확인해보세요 🐣`;
    const x = pending[0];
    return `${target.name}의 알은 ${fmtDate(x.etaISO)}쯤 부화 예정이에요 🐣 (${inDays(x.etaISO)})\n`
      + `${fmtDate(x.e.date)} 산란 · ${x.hatchBasis} ${x.hatchDays}일`
      + (pending.length > 1 ? `\n부화 대기 중인 알 묶음이 ${pending.length}개 있어요.` : '');
  }

  if (/산란|알\s*(낳|난|났|몇)/.test(text)) {
    const e = last('laying');
    if (!e) return none('산란', '🥚');
    const total = evs.filter(x => x.type === 'laying').length;
    return `${target.name}의 가장 최근 산란은 ${fmtDate(e.date)} (${ago(e)})이에요 🥚${e.data?.eggCount ? ` · 알 ${e.data.eggCount}개` : ''}${total > 1 ? `\n지금까지 총 ${total}번 산란했어요.` : ''}`;
  }
  if (/몸무게|무게|체중|그램|살쪘|말랐/.test(text)) {
    const gs = evs.filter(x => x.type === 'growth' && x.data?.weight);
    if (!gs.length) return none('몸무게', '📏');
    const cur = gs[0], prev = gs[1];
    let diff = '';
    if (prev) {
      const d = (parseFloat(cur.data.weight) - parseFloat(prev.data.weight)).toFixed(1).replace(/\.0$/, '');
      diff = `\n지난 기록(${fmtDate(prev.date)} · ${prev.data.weight}g)보다 ${d > 0 ? '+' + d : d}g이에요.`;
    }
    return `${target.name}의 최근 몸무게는 ${cur.data.weight}g이에요 📏 (${fmtDate(cur.date)}, ${ago(cur)})${diff}`;
  }
  if (/메이팅|교배|합사/.test(text)) {
    const e = last('mating');
    if (!e) return none('메이팅', '💞');
    return `${target.name}의 마지막 메이팅은 ${fmtDate(e.date)} (${ago(e)})이에요 💞${e.data?.partnerName ? ` · 파트너: ${e.data.partnerName}` : ''}`;
  }
  if (/탈피/.test(text)) {
    const e = last('shed');
    if (!e) return none('탈피', '🌿');
    return `${target.name}의 마지막 탈피는 ${fmtDate(e.date)} (${ago(e)})이에요 🌿`;
  }
  if (/밥|먹이|피딩|충식|슈푸/.test(text)) {
    const e = last('feeding');
    if (!e) return none('먹이', '🍽️');
    const ft = e.data?.foodType === '충식' ? ' · 🦗 충식' : e.data?.foodType === '슈푸' ? ' · 🥣 슈푸' : '';
    return `${target.name}가 마지막으로 밥 먹은 건 ${fmtDate(e.date)} (${ago(e)})이에요 🍽️${ft}${suppText(e.data)}`;
  }
  if (/해칭|부화/.test(text)) {
    const e = last('hatching');
    if (!e) return none('해칭', '🐣');
    return `${target.name}의 해칭 기록: ${fmtDate(e.date)} (${ago(e)}) 🐣${e.data?.count ? ` · ${e.data.count}마리` : ''}`;
  }
  if (/분양/.test(text)) {
    const e = last('distribution');
    if (!e) return none('분양', '🤝');
    return `분양 기록: ${fmtDate(e.date)} 🤝${e.data?.price ? ` · ${Number(e.data.price).toLocaleString()}원` : ''}`;
  }
  if (/모프/.test(text)) {
    return target.morph ? `${target.name}의 모프는 ${target.morph}예요 ✨` : `${target.name}의 모프는 아직 등록 전이에요. "모프는 ○○야"라고 알려주시면 적어둘게요.`;
  }
  if (/성별|암컷인지|수컷인지/.test(text)) {
    return `${target.name}의 성별은 ${euroWord(genderLabel(target.gender))} 기록돼 있어요.`;
  }
  if (/생일|출생|부화일|몇\s*살|나이|태어/.test(text)) {
    if (!target.hatchDate) {
      return `${target.name}의 생일(부화일)은 아직 등록 전이에요 🎂\n"${target.name} 2025년 7월 14일에 태어났어"처럼 알려주시면 적어둘게요.`;
    }
    return `${target.name}의 생일은 ${fmtDate(target.hatchDate)}이에요 🎂 (${ageText(target.hatchDate)})`;
  }
  if (/혈통|부모|아빠|엄마|아비|어미|자식|새끼|동배|형제|자매|남매/.test(text)) {
    const all = DB.getIndividuals();
    const sire = all.find(i => i.id === target.sireId);
    const dam = all.find(i => i.id === target.damId);
    const kids = all.filter(i => i.sireId === target.id || i.damId === target.id);
    const lm = littermatesOf(target, all).filter(x => statusOf(x) !== 'gone');   // v1.9.69 떠난 아이는 붙일 수 없으니 빼고
    return `${target.name}의 혈통이에요 🧬\n부(아빠): ${sire ? sire.name : '미등록'}\n모(엄마): ${dam ? dam.name : '미등록'}\n`
      + (lm.length ? `동배(같은 클러치): ${lm.map(x => x.name).join(', ')} — 서로 붙이면 안 돼요\n` : '')
      + (kids.length ? `자식 ${kids.length}마리: ${kids.map(k => k.name).join(', ')}` : '자식 기록은 아직 없어요.');
  }
  if (/분양가|가격|얼마|값/.test(text)) {
    const st = STATUS[target.status || 'own'] || STATUS.own;
    const price = salePriceOf(target) ? wonText(salePriceOf(target)) : '가격 미등록';
    return `${target.name}는 지금 ${st.label} 상태예요 · ${price}`;
  }
  if (/사진|이미지/.test(text)) {
    const photos = evs.filter(e => e.type === 'photo').length;
    return photos ? `${target.name}의 사진은 ${photos}장 있어요 📷\n프로필에서 볼 수 있어요.`
                  : `${target.name}의 사진은 아직 없어요 📷\n대화창의 📷 버튼으로 올려주시면 기록에 붙여둘게요.`;
  }
  if (/기록|근황|요약|히스토리|어때|정보|알려|보여|프로필|상태/.test(text)) {
    return recordSummary(target);
  }
  return null;
}

// 나이 표현: 1년 2개월째 / 45일째
function ageText(iso) {
  const days = Math.floor((new Date(todayStr()) - new Date(iso)) / 86400000);
  if (days < 0) return '아직 오지 않은 날짜';
  if (days < 60) return `${days}일째`;
  const m = Math.floor(days / 30);
  return m < 12 ? `${m}개월째` : `${Math.floor(m / 12)}년 ${m % 12}개월째`;
}

/* 이 아이에 대해 앱이 알고 있는 것을 한 번에 읽어줍니다.
   질문을 정확히 못 알아들었을 때도 "모르겠어요" 대신 이 요약을 보여줍니다. */
function recordSummary(target) {
  const all = DB.getIndividuals();
  const evs = DB.getEventsFor(target.id).sort((a, b) =>
    (b.date + (b.createdAt || '')) > (a.date + (a.createdAt || '')) ? 1 : -1);
  const last = t => evs.find(e => e.type === t);
  const st = STATUS[target.status || 'own'] || STATUS.own;
  const sire = all.find(i => i.id === target.sireId);
  const dam = all.find(i => i.id === target.damId);
  const w = evs.find(e => e.type === 'growth' && e.data && e.data.weight);
  const feed = last('feeding');
  const lay = last('laying');
  const mate = last('mating');
  const shed = last('shed');

  const L = [];
  L.push(`· 성별 ${genderLabel(target.gender)} · 모프 ${target.morph || '미등록'}`);
  L.push(`· 생일 ${target.hatchDate ? `${fmtDate(target.hatchDate)} (${ageText(target.hatchDate)})` : '미등록'}`);
  L.push(`· 상태 ${st.label}${target.salePrice ? ` · ${Number(target.salePrice).toLocaleString()}원` : ''}`);
  if (sire || dam) L.push(`· 혈통 부 ${sire ? sire.name : '미등록'} · 모 ${dam ? dam.name : '미등록'}`);
  { const lm = littermatesOf(target, all); if (lm.length) L.push(`· 동배 ${lm.map(x => x.name).join(', ')}`); }
  if (w) L.push(`· 몸무게 ${w.data.weight}g (${fmtDate(w.date)})`);
  if (feed) L.push(`· 마지막 밥 ${fmtDate(feed.date)}${feed.data && feed.data.foodType ? ` · ${feed.data.foodType}` : ''}${suppText(feed.data)}`);
  if (shed) L.push(`· 마지막 탈피 ${fmtDate(shed.date)}`);
  if (mate) L.push(`· 마지막 메이팅 ${fmtDate(mate.date)}${mate.data && mate.data.partnerName ? ` · ${mate.data.partnerName}` : ''}`);
  if (lay) {
    const total = evs.filter(e => e.type === 'laying').length;
    L.push(`· 산란 총 ${total}회 · 최근 ${fmtDate(lay.date)}${lay.data && lay.data.eggCount ? ` · 알 ${lay.data.eggCount}개` : ''}`);
  }

  const recent = evs.slice(0, 3).map(e => {
    const t = EVENT_TYPES.find(x => x.key === e.type) || {};
    return `· ${fmtDate(e.date)} ${t.emoji || ''} ${formatEventDetail(e)}`;
  });

  return `${target.name}에 대해 제가 아는 건 이래요 📋\n${L.join('\n')}\n\n`
    + (evs.length
        ? `최근 기록 (총 ${evs.length}건)\n${recent.join('\n')}`
        : '아직 남긴 기록은 없어요. 오늘부터 하나씩 남겨볼까요? 🙂');
}

// 사진 압축 (localStorage 용량 보호)
/* ══════════════════════════════════════════
   사진(PHOTO) — 사진이 서버로 나가고 들어오는 유일한 곳
   ──────────────────────────────────────────
   ★ 버킷 이름과 올리기·지우기는 여기 말고 어디서도 부르지 않습니다
     (계약 테스트가 막습니다).

   기록에 담기는 건 사진이 아니라 주소 한 줄입니다.
     예전 : data:image/jpeg;base64,……         → 30KB 를 폰 칸에서 먹음
     지금 : https://…/gecko-photos/내아이디/….jpg → 약 90바이트

   ★ 못 올리는 상황(신호 없음·로그인 안 함)에서는 예전처럼 폰에 담아 둡니다.
     그 사진은 다음 동기화 때 저절로 올라갑니다.
     인터넷이 없다고 기록이 안 남는 일은 없습니다 — 이 앱의 성질이니까요.
   ══════════════════════════════════════════ */
const PHOTO_BUCKET   = 'gecko-photos';
const PHOTO_MAX      = 700;    // 긴 쪽 픽셀 (v1.2까지 500 — 폰 칸을 아끼려고 깎았던 값)
const PHOTO_Q        = 0.65;   // 품질     (v1.2까지 0.55)
const PHOTO_PER_SYNC = 12;     // 동기화 한 번에 올릴 장수 (한꺼번에 다 올리면 오래 걸립니다)

const isPhotoLocal = (v) => typeof v === 'string' && v.slice(0, 11) === 'data:image/';
const isPhotoUrl   = (v) => typeof v === 'string' && v.slice(0, 8) === 'https://';

/* 글자로 된 사진을 진짜 파일 덩어리로 (올리려면 필요합니다) */
function photoBlob(dataUrl) {
  try {
    const comma = dataUrl.indexOf(',');
    const bin = atob(dataUrl.slice(comma + 1));
    const buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return new Blob([buf], { type: 'image/jpeg' });
  } catch (e) { return null; }
}

const PHOTO = {
  ready() {
    if (!SYNC.active()) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return !!SYNC.userId();
  },
  base() { return String(SERVER.url || '').replace(/\/+$/, ''); },
  urlOf(path) { return this.base() + '/storage/v1/object/public/' + PHOTO_BUCKET + '/' + path; },
  pathOf(url) {
    const mark = '/storage/v1/object/public/' + PHOTO_BUCKET + '/';
    const i = String(url || '').indexOf(mark);
    return i < 0 ? '' : url.slice(i + mark.length);
  },

  /* 한 장을 서버로. 성공하면 주소, 실패하면 null —
     부르는 쪽은 null 을 받으면 예전처럼 폰에 담습니다. */
  async put(dataUrl) {
    if (!isPhotoLocal(dataUrl) || !this.ready()) return null;
    const blob = photoBlob(dataUrl);
    if (!blob) return null;
    try {
      await SYNC.ensureSession();
      const ses = SYNC.ses();
      const path = SYNC.userId() + '/' + uuid() + '.jpg';
      const res = await fetch(this.base() + '/storage/v1/object/' + PHOTO_BUCKET + '/' + path, {
        method: 'POST',
        headers: {
          apikey: SERVER.key,
          Authorization: 'Bearer ' + ses.access_token,
          'Content-Type': 'image/jpeg',
          'x-upsert': 'false',
        },
        body: blob,
      });
      if (!res.ok) return null;
      return this.urlOf(path);
    } catch (e) { return null; }
  },

  /* 서버에서 지우기 — 실패해도 조용히 넘어갑니다(기록 삭제를 막으면 안 되니까요).
     ※ 지운 직후 잠깐은 주소로 사진이 계속 보일 수 있습니다. 파일은 진짜 지워졌고,
       중간 캐시(CDN)에 남아 있는 사본이 잠시 보이는 것입니다. 시간이 지나면 사라집니다. */
  async remove(url) {
    const path = this.pathOf(url);
    if (!path || !this.ready()) return false;
    try {
      await SYNC.ensureSession();
      const res = await SYNC.api('/storage/v1/object/' + PHOTO_BUCKET + '/' + path, { method: 'DELETE' });
      return res.ok;
    } catch (e) { return false; }
  },

  /* 이 앱이 사진을 서버에 두기 시작한 시각. 처음 켤 때 한 번 찍어 둡니다.
     ★ 이 시각보다 나중에 찍은 사진만 저절로 올라갑니다.
       그 전부터 폰에 있던 사진은 대표님이 [옮기기]를 누르셔야 올라갑니다 —
       옮기고 나면 사진을 볼 때 인터넷이 필요해지니까, 말 없이 바꾸면 안 됩니다. */
  era() {
    const set = DB.getSettings() || {};
    if (set.photoEra) return set.photoEra;
    const t = now();
    DB.saveSettings({ ...set, photoEra: t });
    return t;
  },

  /* 아직 폰 안에 글자로 남아 있는 사진들.
     since 를 주면 그 시각 이후에 생긴 것만 (= 저절로 올려도 되는 것만) 셉니다. */
  pending(since) {
    const after = (x) => !since || String(x && x.createdAt || '') >= String(since);
    const evs = DB.getEvents().filter(e => e && e.data && isPhotoLocal(e.data.photo) && after(e));
    const inds = since ? [] : DB.getIndividuals().filter(i => i && isPhotoLocal(i.avatar));
    return { events: evs, inds, count: evs.length + inds.length };
  },

  /* 폰에 남은 사진을 서버로 옮깁니다.
     한 장이라도 실패하면 그 자리에서 멈춥니다 — 신호가 끊긴 것이니
     계속 두드려 봐야 소용이 없고, 다음 기회에 이어서 하면 됩니다. */
  async flush(onStep, max, since) {
    if (!this.ready()) return { done: 0, left: this.pending(since).count };
    const p = this.pending(since);
    const jobs = [];
    p.events.forEach(e => jobs.push({ kind: 'event', id: e.id, src: e.data.photo }));
    p.inds.forEach(i => jobs.push({ kind: 'ind', id: i.id, src: i.avatar }));
    const todo = max ? jobs.slice(0, max) : jobs;
    let done = 0;
    for (let i = 0; i < todo.length; i++) {
      const job = todo[i];
      const url = await this.put(job.src);
      if (!url) break;
      if (job.kind === 'event') {
        const all = DB.getEvents();
        const hit = all.find(e => e.id === job.id);
        if (hit) { hit.data = { ...hit.data, photo: url }; DB.saveEvents(all); }
      } else {
        DB.updateIndividual(job.id, { avatar: url });
      }
      done++;
      if (onStep) { try { onStep(done, todo.length); } catch (e) {} }
    }
    return { done, left: this.pending(since).count };
  },
};

/* 사진 한 장을 줄입니다. ★ 이 함수는 takePhoto 만 부릅니다 —
   화면에서 직접 부르면 서버로 올라가지 않고 폰 칸만 먹습니다. */
function compressImage(file, cb) {
  const img = new Image();
  img.onload = () => {
    const max = PHOTO_MAX;
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(img.src);
    cb(c.toDataURL('image/jpeg', PHOTO_Q));
  };
  img.src = URL.createObjectURL(file);
}

/* 사진 한 장 받기 — 줄이고, 되면 서버로 올려 주소를 돌려줍니다.
   못 올리면 예전처럼 글자로 돌려주고, 나중에 저절로 올라갑니다.
   ★ 화면은 이것만 부릅니다. 무엇이 돌아오든 <img src> 에 그대로 넣으면 됩니다. */
function takePhoto(file, cb) {
  compressImage(file, (dataUrl) => {
    if (!PHOTO.ready()) return cb(dataUrl);
    PHOTO.put(dataUrl).then(url => cb(url || dataUrl)).catch(() => cb(dataUrl));
  });
}

/* ══════════════════════════════════════════
   Toast
   ══════════════════════════════════════════ */
function useToast() {
  const [toast, setToast] = useState(null);
  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2000);
  }, []);
  return [toast, showToast];
}

/* ══════════════════════════════════════════
   앱 루트
   ══════════════════════════════════════════ */
/* 설정으로 가는 톱니 버튼 — 대화 화면을 뺀 모든 탭이 이 하나를 같이 씁니다.
   ★ 모양을 바꾸려면 여기만 고치면 네 화면이 한꺼번에 바뀝니다. */
function GearBtn({ navigate }) {
  return (
    <button onClick={() => navigate('settings')} aria-label="설정" data-testid="gear-btn"
      style={{background:'var(--bg3)', border:'1px solid var(--border)', borderRadius:10, padding:'9px 10px',
              cursor:'pointer', display:'flex', alignItems:'center', color:'var(--text2)', flexShrink:0}}>
      <BrandIcon name="settings" size={19}/>
    </button>
  );
}

/* 하단 탭에 있는 화면들 — 설정은 v3.8부터 탭이 아니라 홈 오른쪽 위 ⚙️ 로 들어갑니다 */
const TAB_SCREENS = ['home', 'calendar', 'reminders', 'ledger'];

function App() {
  const [screen, setScreen] = useState({ name: 'home', props: {} });
  const [tab, setTab] = useState('home');
  const screenNameRef = useRef('home');    // v1.9.61 자동 적용이 지금 화면을 알 수 있게
  screenNameRef.current = screen.name;
  const [toast, showToast] = useToast();
  const [individuals, setIndividuals] = useState(() => DB.getIndividuals());
  const [remVer, setRemVer] = useState(0);
  const [storeMsg, setStoreMsg] = useState('');   // 저장 칸이 모자랄 때 띄우는 안내
  const [pushAsk, setPushAsk] = useState(false);   // v1.9.71 첫 기록 뒤 알림 권유
  useEffect(() => {
    let tm = null;
    const f = () => { clearTimeout(tm); tm = setTimeout(() => { if (pushNudgeDue()) setPushAsk(true); }, 2500); };
    window.addEventListener('cg-push-nudge', f);
    if (PUSH.standalone() && (() => { try { return localStorage.getItem(PUSH_NUDGE_KEY) === 'later-ios'; } catch (e) { return false; } })()) f();   // 아이폰: 홈 화면 앱으로 처음 열었을 때
    return () => { window.removeEventListener('cg-push-nudge', f); clearTimeout(tm); };
  }, []);
  const [hetMsg, setHetMsg] = useState('');       // v1.9.68 이미 태어난 아이들에 헷을 붙였을 때 한 번
  const hetDone = (ch) => {
    if (!ch || !ch.length) return;
    setIndividuals(DB.getIndividuals());
    const ex = ch.slice(0, 2).map(c => `${c.name} → ${c.to}`).join('\n');
    setHetMsg(`🧬 부모 모프 기준으로 ${ch.length}마리에 헷을 붙였어요\n${ex}${ch.length > 2 ? '\n…' : ''}`);
  };
  /* v1.9.77 모프를 확실히 못 읽은 부모 — 한 번 물어보고 모프 칸을 맞춥니다 */
  const pickHetAsk = () => {
    const all = DB.getIndividuals();
    for (const q of hetAskList()) {
      const p = all.find(i => i.id === q.id), g = RECESSIVE_GENES.find(x => x.key === q.gene);
      if (p && g && !hetSkipped(p.id, g.key) && recAmbiguous(p.morph, g)) return { p, g };
    }
    return null;
  };
  const [hetAsk, setHetAsk] = useState(() => pickHetAsk());
  useEffect(() => {
    const f = () => setHetAsk(pickHetAsk());
    window.addEventListener('cg-het-ask', f);
    return () => window.removeEventListener('cg-het-ask', f);
  }, []);
  /* v1.9.78 일정 아닌 날 밥 — 오늘부터 다시 간격을 딸지 한 번 묻습니다 */
  const [feedAsk, setFeedAsk] = useState(() => feedAskPending());
  useEffect(() => {
    const f = () => setFeedAsk(feedAskPending());
    window.addEventListener('cg-feed-ask', f);
    return () => window.removeEventListener('cg-feed-ask', f);
  }, []);
  const answerFeedAsk = (yes) => {
    const fp = feedAskAnswer(yes);
    setFeedAsk(null);
    if (!fp) return;
    const nxt = fp.nextDay ? `${fmtDateShort(fp.nextDay)}(${WEEKDAY_KO[new Date(fp.nextDay).getDay()]})` : '';
    setHetMsg(yes
      ? `🍽️ 오늘부터 다시 ${fp.interval}일 간격으로 맞췄어요\n다음 밥은 ${nxt} — 캘린더·알림도 바꿨어요`
      : `🍽️ 원래 ${fp.interval}일 박자 그대로 갈게요\n다음 밥은 ${nxt}`);
    setRemVer(v => v + 1);
  };
  const answerHetAsk = (ans) => {
    const q = hetAsk; if (!q) return;
    const { p, g } = q;
    STORE.set(HET_ASK_KEY, JSON.stringify(hetAskList().filter(x => !(x.id === p.id && x.gene === g.key))));
    if (ans === 'no') {
      STORE.set(HET_ASK_SKIP, JSON.stringify([...hetSkipList(), p.id + '|' + g.key].slice(-200)));
    } else {
      DB.updateIndividual(p.id, { morph: morphWithRecAnswer(p.morph, g, ans) });
    }
    const ch = backfillInheritedHet();   // 미뤄 둔 아기 헷을 이제 붙입니다
    setIndividuals(DB.getIndividuals());
    const fixed = ans === 'no' ? `${eunneun(p.name)} ${g.label} 없이 볼게요` : `${p.name} 모프를 ${euroWord(morphWithRecAnswer(p.morph, g, ans))} 맞췄어요`;
    const ex = ch.slice(0, 2).map(c => `${c.name} → ${c.to}`).join('\n');
    setHetMsg(`🧬 ${fixed}${ch.length ? `\n아기 ${ch.length}마리에 헷을 붙였어요\n${ex}${ch.length > 2 ? '\n…' : ''}` : ''}`);
    setHetAsk(pickHetAsk());
  };
  const hetFixDone = (ch) => {   // v1.9.76
    if (!ch || !ch.length) return;
    setIndividuals(DB.getIndividuals());
    const ex = ch.slice(0, 2).map(c => `${c.name}: ${c.from} → ${c.to || '헷 뗌 (부모 모프를 여쭤볼게요)'}`).join('\n');
    setHetMsg(`🧬 부모 모프를 다시 읽어 ${ch.length}마리 헷을 바로잡았어요\n${ex}${ch.length > 2 ? '\n…' : ''}`);
  };

  const refreshIndividuals = () => setIndividuals(DB.getIndividuals());
  const refreshReminders = () => setRemVer(v => v + 1);

  /* 알림을 눌러서 들어온 경우 그 화면으로 보내드립니다.
     앱이 꺼져 있었으면 주소에 ?go=… 가 붙어 오고, 켜져 있었으면 서비스워커가 말을 걸어옵니다. */
  useEffect(() => {
    const GO_OK = ['reminders', 'feeding', 'calendar', 'home', 'import', 'chat'];
    const go = (name) => { if (name === 'laying') navigate('home', { view: 'laying' }); else if (GO_OK.includes(name)) navigate(name); };
    try {
      const q = new URLSearchParams(location.search).get('go');
      if (q) {
        go(q);
        history.replaceState({}, '', location.pathname);
      }
    } catch (e) {}
    const onMsg = (ev) => { if (ev && ev.data && ev.data.type === 'go') go(ev.data.screen); };
    try { navigator.serviceWorker.addEventListener('message', onMsg); } catch (e) {}
    return () => { try { navigator.serviceWorker.removeEventListener('message', onMsg); } catch (e) {} };
  }, []);

  // 몇 명이 열어봤는지 익명으로 한 줄 남깁니다 (개인 정보는 하나도 안 보냅니다)
  useEffect(() => { try { TRACK.open(); } catch (e) {} }, []);

  // 예전 버전이 저장해 둔 '부화 예정' 알림 정리 (이제 산란기록에서 매번 계산합니다)
  useEffect(() => {
    if (purgeStoredHatchReminders()) setRemVer(v => v + 1);
    if (dedupeAvatars()) refreshIndividuals();   // 얼굴로 복사해 둔 사진 한 벌로 줄이기 (한 번만)
    if (markAdoptedFromMemos()) refreshIndividuals();   // v1.9.55 입양처·입양가가 적힌 아이 = 데려온 아이
    try { if (DB.relabelAll()) setRemVer(v => v + 1); } catch (e) {}   // v1.9.58 바뀐 이름을 기록 속 짝·아빠 이름에도
    if (!SYNC.active() && !DEMO.on()) { hetDone(runHetBackfillOnce()); hetFixDone(runHetFixOnce()); }   // v1.9.68 (동기화를 쓰면 처음 받아온 뒤에) · v1.9.76 헷 바로잡기
    PHOTO.era();                                // 사진을 서버에 두기 시작한 시각 (한 번만)
  }, []);

  /* 저장 칸이 모자라면 화면 맨 위에 붙여 알려드립니다.
     ★ 여기가 없던 v1.1까지는 저장 실패가 아무 소리 없이 지나갔습니다. */
  useEffect(() => {
    STORE.listen((msg) => setStoreMsg(msg));
    return () => STORE.listen(null);
  }, []);

  // 서버 동기화: 앱을 켤 때 / 다시 앱으로 돌아올 때 / 인터넷이 다시 연결될 때
  useEffect(() => {
    if (!SYNC.active()) return;
    SYNC.run('start');
    const off = SYNC.on((dataChanged) => {
      if (dataChanged) { markAdoptedFromMemos(); try { DB.relabelAll(); } catch (e) {} setIndividuals(DB.getIndividuals()); setRemVer(v => v + 1); }   // v1.9.57 다른 기기에서 온 입양 메모도
      try { const st = SYNC.st() || {}; if (!SYNC.running && !DEMO.on() && st.lastSyncAt && !st.lastError) { hetDone(runHetBackfillOnce()); hetFixDone(runHetFixOnce()); } } catch (e) {}   // v1.9.68 · v1.9.76
    });
    const onVisible = () => { if (document.visibilityState === 'visible') SYNC.run('resume'); };
    const onOnline = () => SYNC.run('online');
    // 앱을 켜둔 채 가만히 있어도 다른 기기 변경이 들어오도록 1분마다 확인
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') SYNC.run('poll');
    }, 60000);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => { off(); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnline); };
  }, []);

  /* 새 버전 확인 — 켤 때 / 앱으로 돌아올 때 / 30분마다.
     새 버전이 올라와 있으면 안내 막대를 띄우고, 데이터 모양이 바뀐 경우엔 올리기를 멈춥니다. */
  const [, bumpVer] = useState(0);
  useEffect(() => {
    const off = VER.on(() => bumpVer(v => v + 1));
    // v1.9.61 켤 때·오래 쉬었다 돌아올 때 새 버전이면 아무 말 없이 바꿉니다 (조건은 AUTO_UPD)
    const auto = () => { try { AUTO_UPD.run(() => screenNameRef.current); } catch (e) {} };
    VER.check().then(auto);
    const onVisible = () => { if (document.visibilityState === 'visible') VER.check().then(auto); };
    const onOnlineV = () => VER.check();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') VER.check(); }, VERSION_CHECK_MS);
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnlineV);
    return () => { off(); clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onOnlineV); };
  }, []);

  /* 화면 이동 기록 — 안드로이드 뒤로가기(◁)로 앱이 꺼지지 않고 이전 화면으로 가게 합니다.
     화면을 옮길 때마다 브라우저 방문기록에 한 칸을 쌓고, 뒤로가기가 오면 한 칸 되돌립니다.
     홈에서 한 번 더 누르면 그때는 정상적으로 앱이 닫힙니다. */
  /* v1.9.21 처음 시작(내 아이 1마리 등록) — cg_onb 가 숫자면 진행 중 */
  const onbNow = () => { try { return /^\d+$/.test(localStorage.getItem('cg_onb') || ''); } catch (e) { return false; } };
  const [onb, setOnb] = useState(onbNow);
  useEffect(() => {
    const f = () => setOnb(onbNow());
    window.addEventListener('cg-onb', f);
    return () => window.removeEventListener('cg-onb', f);
  }, []);
  /* v1.9.21 입양 링크로 들어온 분 — 받기 화면을 맨 앞에 */
  const [bdayPop, setBdayPop] = useState(bdayPopList);   // v1.9.28 생일 팝업
  const [adoptCode, setAdoptCode] = useState(() => { try { return new URLSearchParams(location.search).get('adopt') || ''; } catch (e) { return ''; } });
  const stackRef = useRef([{ name: 'home', props: {} }]);
  const navigate = (name, props = {}) => {
    stackRef.current.push({ name, props });
    try { window.history.pushState({ cgDepth: stackRef.current.length }, ''); } catch {}
    setScreen({ name, props });
    if (TAB_SCREENS.includes(name)) setTab(name);
  };

  useEffect(() => {
    const onPop = () => {
      if (stackRef.current.length <= 1) return;   // 홈이면 그대로 두어 앱이 닫히게
      stackRef.current.pop();
      const prev = stackRef.current[stackRef.current.length - 1] || { name: 'home', props: {} };
      setScreen(prev);
      if (TAB_SCREENS.includes(prev.name)) setTab(prev.name);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // 배지: 오늘 해야 할 일 — 당일이거나 이미 날짜가 지난 것 중 아직 확인하지 않은 것
  // (지난 일정도 배지에 넣습니다. 예전엔 D-1·당일만 세어서 3일 지난 부화 확인이 조용히 묻혔습니다)
  const readIds = DB.getReadReminderIds();
  const badgeCount = allAlerts().filter(r =>
    daysUntil(r.date) <= 0 && !readIds.includes(r.id)).length;

  return (
    <div className="app">
      {/* 새 버전 안내 — 모양이 바뀐 경우(hard)는 화면에 계속 붙어 있습니다 */}
      {AUTO_UPD.busy ? null : VER.blocked() ? (
        <div className="updbar hard">
          <span>업데이트가 필요해요. 지금은 기록이 서버에 올라가지 않습니다.</span>
          <button onClick={() => VER.refresh()}>지금 업데이트</button>
        </div>
      ) : VER.hasUpdate() ? (
        <div className="updbar">
          {/* 무엇을 바꿨는지는 적지 않습니다(대표님 결정 2026-09-25) — 한 줄로만 알립니다 */}
          <span>새로운 버전이 올라왔습니다</span>
          <button onClick={() => VER.refresh()}>새로고침</button>
        </div>
      ) : null}

      {/* 저장 칸 안내 — 기록이 조용히 사라지지 않도록 (v1.2) */}
      {storeMsg ? (
        <div className="updbar hard" style={{whiteSpace:'pre-line'}} data-testid="store-bar">
          <span>{storeMsg}</span>
          <button onClick={() => { setStoreMsg(''); navigate('settings'); }}>정리하기</button>
        </div>
      ) : null}

      {pushAsk && <Extra part="PushNudgeSheet" showToast={showToast} onClose={() => setPushAsk(false)} />}
      {feedAsk && !hetMsg ? (
        <div className="hetask" data-testid="feed-ask">
          <div className="hetask-q">🍽️ 오늘은 밥 주는 날이 아니었어요 <span style={{opacity:.75}}>(예정 {fmtDateShort(feedAsk.planned)})</span><br/>오늘부터 다시 {feedAsk.interval}일 간격으로 맞출까요?</div>
          <div className="hetask-b">
            <button onClick={() => answerFeedAsk(true)}>네, 오늘부터</button>
            <button className="no" onClick={() => answerFeedAsk(false)}>아니요, 원래대로</button>
          </div>
        </div>
      ) : null}
      {hetAsk && !hetMsg && !feedAsk ? (
        <div className="hetask" data-testid="het-ask">
          <div className="hetask-q">🧬 <b>{hetAsk.p.name}</b> 모프 「{hetAsk.p.morph}」<br/>{hetAsk.g.label}, 어떻게 볼까요?</div>
          <div className="hetask-b">
            <button onClick={() => answerHetAsk('vis')}>보이는 {hetAsk.g.label}</button>
            {[100, 66, 50].map(n => <button key={n} onClick={() => answerHetAsk(n)}>{n}헷</button>)}
            <button className="no" onClick={() => answerHetAsk('no')}>아니에요</button>
          </div>
        </div>
      ) : null}
      {hetMsg ? (
        <div className="updbar" style={{whiteSpace:'pre-line'}} data-testid="het-bar">
          <span>{hetMsg}</span>
          <button onClick={() => setHetMsg('')}>확인</button>
        </div>
      ) : null}

      {/* v1.9.2 예시로 구경하는 중 — 어느 화면에서든 보이게 */}
      {DEMO.on() ? (
        <div className="updbar demobar" data-testid="demo-bar">
          <span>지금은 연습 중이에요</span>
          <button onClick={() => DEMO.exit()}>내 것으로 시작</button>
        </div>
      ) : null}
      {DEMO.on() && <Welcome part="Tutorial" />}
      {adoptCode && !DEMO.on() && <Extra part="AdoptReceive" code={adoptCode} navigate={navigate} refreshIndividuals={refreshIndividuals}
        onDone={() => { setAdoptCode(''); if (!DB.getIndividuals().length) { STORE.set('cg_onb', '0'); setOnb(true); } }} />}
      {onb && !adoptCode && !DEMO.on() && <Welcome part="Onboard" navigate={navigate} refreshIndividuals={refreshIndividuals}
        onClose={() => { setOnb(false); refreshIndividuals(); }} />}
      {screen.name === 'home' && needsOpenHint() && <Welcome part="OpenHint" />}
      {needsOpenHint() && <Welcome part="InstallGate" />}
      {screen.name === 'home' && bdayPop && !onb && !adoptCode && !DEMO.on() && !needsOpenHint() && <Extra part="BirthdayPopup" list={bdayPop} navigate={navigate} showToast={showToast} onClose={() => setBdayPop(null)} />}

      {screen.name === 'home' && (
        <HomeScreen key={screen.props.view || 'own'} {...screen.props} individuals={individuals} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'feeding' && (
        <FeedingScreen navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'clutch' && (
        <ClutchScreen {...screen.props} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'chat' && (
        <SmartChatScreen {...screen.props} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'profile' && (
        <ProfileScreen key={screen.props.gecko && screen.props.gecko.id} {...screen.props} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} individuals={individuals} />
      )}
      {screen.name === 'calendar' && (
        <CalendarScreen navigate={navigate} individuals={individuals} showToast={showToast} onRemindersChanged={refreshReminders} />
      )}
      {screen.name === 'reminders' && (
        <RemindersScreen navigate={navigate} onChanged={refreshReminders} />
      )}
      {screen.name === 'ledger' && (
        <LedgerScreen individuals={individuals} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'import' && (
        <ImportHost navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'settings' && (
        <SettingsScreen navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      )}
      {screen.name === 'crevalue' && <CrevalueHost {...screen.props} navigate={navigate} />}

      {/* 하단 탭바 */}
      {[...TAB_SCREENS, 'settings'].includes(screen.name) && (
        <div className="tabbar">
          <button data-tut="home" className={`tab-btn ${tab==='home'?'active':''}`} onClick={() => navigate('home')}>
            <BrandIcon name="home" size={22}/>
            홈
          </button>
          <button data-tut="calendar" className={`tab-btn ${tab==='calendar'?'active':''}`} onClick={() => navigate('calendar')}>
            <BrandIcon name="calendar" size={22}/>
            캘린더
          </button>
          {/* 가운데 대화 버튼 — 예전 우하단 ＋ 자리를 대신합니다 */}
          <button data-tut="chat" className="tab-btn tab-chat" onClick={() => navigate('chat')} aria-label="대화로 기록하기">
            <BrandIcon name="chat" size={25}/>
            대화
          </button>
          <button data-tut="reminders" className={`tab-btn ${tab==='reminders'?'active':''}`} onClick={() => navigate('reminders')} style={{position:'relative'}}>
            <BrandIcon name="briefing" size={22}/>
            브리핑
            {badgeCount > 0 && <span className="notif-badge">{badgeCount}</span>}
          </button>
          <button className={`tab-btn ${tab==='ledger'?'active':''}`} onClick={() => navigate('ledger')}>
            <BrandIcon name="ledger" size={22}/>
            가계부
          </button>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}

/* ══════════════════════════════════════════
   홈 화면
   ══════════════════════════════════════════ */
/* ══════════════════════════════════════════
   v1.9.2 처음 온 사람 안내

   OpenHint — 인스타·카톡 같은 앱 안의 브라우저로 열었으면 밖(크롬·사파리)으로 나가라고,
              밖이지만 설치 전이면 홈 화면에 설치하라고 알려 드립니다.
     ★ 앱 안의 브라우저는 저장 칸이 따로라, 거기서 적은 기록은 크롬·사파리에서 안 보입니다.
     ★ 설치 안내는 닫으면 이 기기에선 다시 안 뜹니다. 앱 안 안내는 이번에만 닫힙니다.
   DemoGuide — 예시로 구경할 때 홈 맨 위에서 어디를 눌러 보면 되는지 짚어 드립니다.
   ══════════════════════════════════════════ */
// 안드로이드 크롬이 주는 "설치" 기회(window.CG_INSTALL_EVT) — 안내의 설치 버튼이 씁니다. 일찍 오므로 여기서 받아 둡니다
try {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); window.CG_INSTALL_EVT = e;
    try { window.dispatchEvent(new Event('cg-install')); } catch (x) {}
  });
} catch (e) {}

/* 안내 화면 두 개는 welcome.min.js 에 따로 있습니다(첫 화면 크기 한도 때문).
   필요한 사람에게만 불러옵니다 — 설치 전 폰, 또는 예시로 구경하는 중. */
/* v1.9.21 실험 기능(분양 카드 · 입양 보내기) — 대표님 폰에서만 먼저 켭니다.
   주소에 ?labs=1 을 붙여 한 번 열면 이 기기에서 켜지고, ?labs=0 이면 꺼집니다.
   ★ 입양 '받기'는 누구나 됩니다(받는 분은 일반 사용자이므로). 켜고 끄는 건 '보내기'와 '카드'뿐입니다. */
const LABS = {
  on() { try { return localStorage.getItem('cg_labs') === '1'; } catch (e) { return false; } },
  boot() {
    try {
      const v = new URLSearchParams(location.search).get('labs');
      if (v === '1') STORE.set('cg_labs', '1');
      if (v === '0') STORE.drop('cg_labs');
    } catch (e) {}
  },
};
LABS.boot();
function loadScriptOnce(src, key) {
  if (window[key]) return Promise.resolve(window[key]);
  loadScriptOnce.p = loadScriptOnce.p || {};
  if (loadScriptOnce.p[src]) return loadScriptOnce.p[src];
  loadScriptOnce.p[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => (window[key] ? res(window[key]) : rej(new Error(key)));
    s.onerror = () => { loadScriptOnce.p[src] = null; rej(new Error(key)); };
    document.head.appendChild(s);
  });
  return loadScriptOnce.p[src];
}
/* v1.9.21 시즌 노트 · 분양 카드 · 입양 화면은 extras.min.js 에 따로 있습니다(첫 화면 크기 한도) */
const loadExtras = () => loadScriptOnce('./extras.min.js', 'CREG_EXTRAS');
// CREVALUE stays lazy-loaded and outside the existing animal/sync data stores.
const canUseCrevalue = () => !DEMO.on() && SYNC.userId() === OWNER_UID;
const CREVALUE_BRIDGE = {
  isOwner: canUseCrevalue,
  async ensure() {
    if (!canUseCrevalue()) throw new Error('대표님 전용 기능입니다.');
    await SYNC.ensureSession();
  },
  token: () => SYNC.ses()?.access_token || '',
  animals: () => DB.getIndividuals().map(g => {
    const sale = DB.getEvents().find(e => e.individualId === g.id && e.type === 'distribution');
    return { id:g.id, name:g.name, morph:g.morph, gender:g.gender, hatchDate:g.hatchDate, weight:lastWeightOf(g.id, DB.getEvents()), sireId:g.sireId, damId:g.damId, salePrice:g.salePrice, saleStatus:g.status, soldAt:sale?.date, finalPrice:sale?.data?.price };
  }),
  photos: id => DB.getEvents().filter(e => e.individualId === id && e.data?.photo).map(e => e.data.photo).reverse(),
  async list(kind, summary = false) {
    await this.ensure();
    if (!['crevalue', 'crevalue_market', 'crevalue_feedback'].includes(kind)) throw new Error('기록 종류 오류');
    const fields = summary ? 'id,name:data->name,status:data->status,createdAt:data->createdAt,animalId:data->animalId,result:data->result,error:data->error,morphs:data->morphs,blindMode:data->blindMode' : 'id,data';
    const rows = [];
    for(let offset=0;;offset+=500) {
      const q = new URLSearchParams({ kind:'eq.'+kind, deleted:'eq.false', select:fields, order:'id.asc', limit:'500', offset:String(offset) });
      const res = await SYNC.api('/rest/v1/cg_records?' + q);
      if (!res.ok) throw new Error('평가 기록을 읽지 못했습니다. (' + res.status + ')');
      const batch = await res.json(); rows.push(...batch); if(batch.length<500) break;
    }
    return summary ? rows : rows.map(r => ({ ...r.data, id: r.id }));
  },
  async get(kind, id) {
    await this.ensure();
    if (!['crevalue', 'crevalue_market', 'crevalue_feedback'].includes(kind)) throw new Error('기록 종류 오류');
    const q = new URLSearchParams({ kind: 'eq.' + kind, id: 'eq.' + id, deleted: 'eq.false', select: 'id,data', limit: '1' });
    const res = await SYNC.api('/rest/v1/cg_records?' + q);
    if (!res.ok) throw new Error('사진 기록을 읽지 못했습니다.');
    const rows = await res.json(); return rows[0]?.data || null;
  },
  async save(kind, data, deleted = false) {
    await this.ensure();
    if (!['crevalue', 'crevalue_market', 'crevalue_feedback'].includes(kind)) throw new Error('기록 종류 오류');
    const res = await SYNC.api('/rest/v1/cg_records?on_conflict=user_id,kind,id', {
      method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ user_id: OWNER_UID, kind, id: data.id, data, deleted }),
    });
    if (!res.ok) throw new Error('서버 저장에 실패했습니다. (' + res.status + ')');
  },
  remove(kind, data) { return this.save(kind, { ...data, deletedAt: now() }, true); },
  async saveMany(kind, rows) {
    await this.ensure();
    if(kind!=='crevalue_market'||!Array.isArray(rows)||!rows.length||rows.length>5000) throw new Error('거래는 한 번에 1~5,000건 저장할 수 있습니다.');
    const res = await SYNC.api('/rest/v1/cg_records?on_conflict=user_id,kind,id', { method:'POST', headers:{Prefer:'resolution=merge-duplicates,return=minimal'}, body:JSON.stringify(rows.map(data=>({user_id:OWNER_UID,kind,id:data.id,data,deleted:false}))) });
    if(!res.ok) throw new Error('거래 일괄 저장 실패: 반영 여부를 확인하고 다시 시도해 주세요. ('+res.status+')');
  },
};
function CrevalueHost(props) {
  const [mod, setMod] = useState(() => window.CREG_VALUE || null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!canUseCrevalue()) return;
    loadScriptOnce('./crevalue.min.js', 'CREG_VALUE').then(setMod).catch(() => setError('크레밸류를 불러오지 못했습니다. 새로고침해 주세요.'));
  }, []);
  if (!canUseCrevalue()) return <div className="screen" style={{padding:24}}>대표님 전용 기능입니다.<button className="btn btn-secondary" onClick={() => props.navigate('home')}>홈으로</button></div>;
  return mod ? <mod.Screen {...props} bridge={CREVALUE_BRIDGE} /> : <div className="screen" style={{padding:24}} role="status">{error || '크레밸류를 불러오고 있습니다…'}</div>;
}
/* v1.9.33 의견 한 줄(extras.min.js FeedbackCard) — 홈에서 딱 한 번. 3번째 방문부터(아이가 있으면 2번째부터).
   대표님 기기·빼둔 기기·예시 구경 중엔 안 뜹니다. 보내거나 [안 보낼게요]를 누르면 cg_fb 가 남아 다시 안 뜹니다 */
const fbDue = (n) => { try { if (DEMO.on() || TRACK.off() || localStorage.getItem('cg_fb')) return false; const v = +localStorage.getItem('cg_visit_no') || 0; return v >= 3 || (n > 0 && v > 1); } catch (e) { return false; } };
/* v1.9.71 첫 기록 뒤 알림 권유 (대표님 2026-11-27 — 가입 0·알림 0, 들어왔다 나가면 다시 부를 길이 없음)
   뭔가 적으면 잠깐 뒤 한 번만 "부화일 다가오면 폰으로 알려 드릴까요?" — 계정이 없으면 그 자리에서 가입부터.
   [나중에] 누르면 다시 안 묻습니다(설정 → 폰 알림에 늘 있음). 아이폰이 아직 홈 화면 앱이 아니면, 홈 화면 앱으로 열었을 때 한 번 더 */
const PUSH_NUDGE_KEY = 'cg_push_nudge';
function pushNudgeDue() {
  try {
    if (DEMO.on()) return false;
    if (!TRACK.standalone() && TRACK.device() !== 'pc') return false;   // v1.9.74 폰 브라우저에선 '앱 받기'(InstallGate)가 먼저 — 알림은 앱에서
    const v = localStorage.getItem(PUSH_NUDGE_KEY);
    if (v === 'done') return false;
    const st = PUSH.state();
    if (v === 'later-ios' && st === 'need-install') return false;
    return st === 'need-install' || st === 'need-login' || st === 'off';
  } catch (e) { return false; }
}
function pushNudgeArm() { try { if (pushNudgeDue()) window.dispatchEvent(new Event('cg-push-nudge')); } catch (e) {} }
function Extra({ part, ...props }) {
  const [mod, setMod] = useState(() => window.CREG_EXTRAS || null);
  useEffect(() => { if (!mod) loadExtras().then(setMod).catch(() => {}); }, []);
  const C = mod && mod[part];
  return C ? <C {...props} /> : null;
}
/* v1.9.28 아기들 생일 — 부화일(생일)과 오늘의 달·날이 같은 아이. 부화한 해는 빼고 1살부터 셉니다.
   곁에 있는 아이만(분양 간 아이·무지개다리 건넌 아이·남의 아이는 빼요). 2월 29일생은 평년엔 2월 28일에. */
const birthdaysToday = (list, today) => {
  const t = today || todayStr(), y = +t.slice(0, 4), md = t.slice(5, 10), leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  return (list || DB.getIndividuals()).filter(g => isHere(g) && /^\d{4}-\d\d-\d\d/.test(g.hatchDate || '') && +g.hatchDate.slice(0, 4) < y
    && (g.hatchDate.slice(5, 10) === md || (!leap && md === '02-28' && g.hatchDate.slice(5, 10) === '02-29')))
    .map(g => ({ g, age: y - +g.hatchDate.slice(0, 4) }));
};
const bdayLine = (b) => '🎂 오늘은 ' + b.map(x => x.g.name + ' ' + x.age + '살').join(' · ') + ' 생일이에요!';
/* 홈 팝업은 하루 한 번 — 끄셨거나(설정·팝업 체크) 오늘 이미 보셨으면 안 띄웁니다 */
const bdayPopList = () => { try { if ((DB.getSettings() || {}).bdayPopupOff || localStorage.getItem('cg_bday_seen') === todayStr()) return null; const b = birthdaysToday(); return b.length ? b : null; } catch (e) { return null; } };
/* 브리딩 기록(산란·메이팅·자식)이 있는 아이인지 — 시즌 노트 버튼을 보일지 */
const hasBreeding = (g) => !!g && DB.getEvents().some(e => (e.type === 'laying' && e.individualId === g.id) || (e.type === 'mating' && (e.individualId === g.id || (e.data && e.data.partnerId === g.id))));
function loadWelcome() {
  if (window.CREG_WELCOME) return Promise.resolve(window.CREG_WELCOME);
  if (loadWelcome.p) return loadWelcome.p;
  loadWelcome.p = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = './welcome.min.js';
    s.onload = () => (window.CREG_WELCOME ? res(window.CREG_WELCOME) : rej(new Error('welcome')));
    s.onerror = () => { loadWelcome.p = null; rej(new Error('welcome')); };
    document.head.appendChild(s);
  });
  return loadWelcome.p;
}
function Welcome({ part, ...props }) {
  const [mod, setMod] = useState(() => window.CREG_WELCOME || null);
  useEffect(() => { if (!mod) loadWelcome().then(setMod).catch(() => {}); }, []);
  const C = mod && mod[part];
  return C ? <C {...props} /> : null;
}
const needsOpenHint = () => {
  try { return !TRACK.standalone() && TRACK.device() !== 'pc'; } catch (e) { return false; }   // 앱 안 브라우저도 폰에서만 뜹니다
};

function HomeScreen({ individuals, navigate, showToast, refreshIndividuals, view: initialView }) {
  const [search, setSearch] = useState('');
  const [addOpen, setAddOpen] = useState(false);   // v1.9.22 개체 직접 추가
  const [fb, setFb] = useState(() => fbDue(individuals.length));   // v1.9.33 의견 한 줄 — 감사 문구를 보여주는 동안은 닫기 전까지 그대로
  // 분양은 v3.8부터 가계부 탭으로 옮겼습니다 (옛 링크로 들어오면 축양으로 보냅니다)
  const [view, setView] = useState(initialView === 'sale' ? 'own' : (initialView || 'own')); // own | mating | laying | hatch
  const layDueN = individuals.length ? layDueList(individuals).length : 0;   // v1.9.44 산란 체크표에 올라온 아이 수
  const hatchDueN = individuals.length ? clutchRows(individuals).filter(r => r.waiting && r.nPending > 0 && r.d <= LAYCHK_AHEAD).length : 0;   // v1.9.46 해칭 체크표
  const [favOnly, setFavOnly] = useState(false);
  const [keepOnly, setKeepOnly] = useState(false);
  // 정렬은 골라둔 것을 기억합니다
  const [sortKey, setSortKey] = useState(() => (DB.getSettings().listSort || SORT_DEFAULT));
  const [sortOpen, setSortOpen] = useState(false);
  const pickSort = (k) => { setSortKey(k); setSortOpen(false); DB.saveSettings({ ...DB.getSettings(), listSort: k }); };
  const activeInds = useMemo(
    () => individuals.filter(isHere),
    [individuals],
  );
  const namePlans = useMemo(() => nameFixPlan(individuals), [individuals]);
  const stats = useMemo(() => ({
    total: activeInds.length,
    fav: activeInds.filter(i => i.favorite).length,
    keep: activeInds.filter(i => i.keep).length,
    sold: individuals.filter(i => statusOf(i) === 'sold').length,
    gone: individuals.filter(i => statusOf(i) === 'gone').length,
  }), [activeInds, individuals]);
  const bySearch = list => list.filter(i =>
    i.name.toLowerCase().includes(search.toLowerCase()) ||
    (i.morph || '').toLowerCase().includes(search.toLowerCase())
  );
  // 고른 기준으로 정렬 (즐겨찾기·KEEP은 항상 위) + 필터
  const ownList = useMemo(() => {
    let list = sortList(bySearch(activeInds), sortKey);
    if (favOnly) list = list.filter(i => i.favorite);
    if (keepOnly) list = list.filter(i => i.keep);
    return list;
  }, [activeInds, search, sortKey, favOnly, keepOnly]);
  const toggleFav = (g) => { DB.updateIndividual(g.id, { favorite: !g.favorite }); refreshIndividuals(); };

  return (
    <>
      <div className="screen">
        <div className="header">
          <div className="header-row">
            <div style={{display:'flex', alignItems:'center', gap:9, minWidth:0}}>
              <img src="./icon-192.png" alt="브리딩비서" width="34" height="34"
                style={{display:'block', flexShrink:0, imageRendering:'auto'}} />
              <div style={{minWidth:0}}>
                <h1>브리딩비서</h1>
                <div className="header-sub" data-testid="home-line" style={{whiteSpace:'pre-line', lineHeight:1.55}}>{homeLine()}</div>
              </div>
            </div>
            {/* 설정은 v3.8부터 여기(예전 CG 배지 자리)로 올라왔습니다. 그 자리의 탭은 가계부가 씁니다 */}
            <div style={{display:'flex', alignItems:'center', gap:7, flexShrink:0}}>
              {canUseCrevalue() && <button className="chip-btn" data-testid="crevalue-open" onClick={() => navigate('crevalue')}>크레밸류</button>}
              <GearBtn navigate={navigate} />
            </div>
          </div>
        </div>

        {/* v1.9.22 검색란을 반으로 나눠 [개체 추가] — 대화 없이 직접 등록 */}
        {individuals.length > 0 && (
          <div style={{padding:'12px 16px 0', display:'flex', gap:8}}>
            <input
              className="input brand-search"
              style={{flex:1, minWidth:0}}
              placeholder="이름·모프 검색"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
            {/* v1.9.23 대표님: 잘 안 보이던 + 대신 크한이(전신, 배경 없음)를 글자 옆에 */}
            <button className="btn btn-primary" data-testid="home-add" style={{flex:1, width:'auto', minWidth:0, padding:'0 8px 0 12px', whiteSpace:'nowrap',
                display:'flex', alignItems:'center', justifyContent:'center', gap:6, overflow:'visible'}}
              onClick={() => setAddOpen(true)}>
              <span>개체 추가</span>
              <img src="./assets/brand/khan-full.webp" alt="" width="38" height="40" style={{height:40, width:'auto', flexShrink:0, filter:'drop-shadow(0 0 1.5px rgba(255,246,238,.9))'}} />
            </button>
          </div>
        )}
        {addOpen && <Extra part="AddGeckoSheet" navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} onClose={() => setAddOpen(false)} />}

        {individuals.length > 0 && (
          <div className="taprow" style={{padding:'6px 16px 0', fontSize:13, color:'var(--text3)'}}>
            <span><b style={{fontSize:16, color:'var(--accent2)'}}>{stats.total}</b> 마리</span>
            <span style={{color:'var(--border)'}}>|</span>
            <button onClick={() => { setView('own'); setKeepOnly(false); setFavOnly(f => !f); }}
              style={{background:'none', border:'none', padding:0, cursor:'pointer', fontSize:13,
                      color: favOnly ? 'var(--accent2)' : 'var(--text3)', fontWeight: favOnly ? 700 : 400}}>
              ⭐ {stats.fav} {favOnly ? '· 해제' : '즐겨찾기'}
            </button>
            <button onClick={() => { setView('own'); setFavOnly(false); setKeepOnly(k => !k); }}
              style={{background:'none', border:'none', padding:0, cursor:'pointer', fontSize:13,
                      color: keepOnly ? 'var(--accent2)' : 'var(--text3)', fontWeight: keepOnly ? 700 : 400}}>
              🔒 {stats.keep} {keepOnly ? '· 해제' : 'KEEP'}
            </button>
            {/* 정렬 기준 — 지금까지는 등록순 고정이었습니다 */}
            <div style={{marginLeft:'auto', position:'relative'}}>
              <button onClick={() => setSortOpen(o => !o)}
                style={{background:'none', border:'none', padding:'8px 2px', cursor:'pointer', fontSize:12.5, color:'var(--text3)',
                        minHeight:34, display:'inline-flex', alignItems:'center'}}>
                ↕ {(SORTS[sortKey] || SORTS[SORT_DEFAULT]).label}
              </button>
              {sortOpen && (
                <div className="card" style={{position:'absolute', right:0, top:34, zIndex:40, margin:0, padding:6, minWidth:124}}>
                  {Object.entries(SORTS).map(([k, s]) => (
                    <button key={k} onClick={() => pickSort(k)}
                      style={{display:'block', width:'100%', textAlign:'left', background: sortKey === k ? 'var(--accent-soft)' : 'none',
                              border:'none', padding:'8px 10px', borderRadius:8, cursor:'pointer', fontSize:13,
                              color: sortKey === k ? 'var(--accent2)' : 'var(--text2)', fontWeight: sortKey === k ? 700 : 400}}>
                      {s.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {individuals.length > 0 && (
          <div className="chip-row" style={{padding:'10px 16px 2px', marginTop:0}}>
            {[['own','🏠 축양'],['hatch','🐣 해칭'],['laying','🥚 산란'],['mating','💞 메이팅']].map(([k, l]) => (
              <button key={k} className="chip-btn" data-testid={'hv-' + k}
                style={{flexShrink:0, whiteSpace:'nowrap', ...(view === k ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                onClick={() => setView(k)}>{l}{(k === 'laying' ? layDueN : k === 'hatch' ? hatchDueN : 0) > 0 && <span className="lc-badge">{k === 'laying' ? layDueN : hatchDueN}</span>}</button>
            ))}
          </div>
        )}

        {view === 'own' && namePlans.length > 0 && (
          <div style={{margin:'10px 16px 0', padding:'9px 12px', borderRadius:10, background:'var(--accent-soft)',
                       border:'1px solid var(--accent-edge)', fontSize:12.5}}>
            <div style={{color:'var(--accent2)', marginBottom:6}}>
              형제와 이름 규칙이 다른 아이 <b>{namePlans.length}마리</b>
            </div>
            <div style={{color:'var(--text3)', fontSize:11.5, lineHeight:1.6, marginBottom:8}}>
              {namePlans.slice(0, 4).map(p => `${p.from} → ${p.to}`).join(' · ')}
              {namePlans.length > 4 ? ` 외 ${namePlans.length - 4}건` : ''}
            </div>
            <button className="btn btn-primary btn-sm" style={{width:'auto', padding:'6px 12px'}}
              onClick={() => {
                const n = applyNameFixes(namePlans);
                refreshIndividuals();
                showToast(n ? `✏️ ${n}마리 이름을 맞췄어요` : '바꿀 수 있는 이름이 없어요');
              }}>이름 맞추기</button>
          </div>
        )}

        {view === 'own' && DEMO.on() && <Welcome part="DemoGuide" navigate={navigate} />}
        {view === 'own' && fb && <Extra part="FeedbackCard" onClose={() => setFb(false)} />}
        {view === 'own' && (
          <>
            {ownList.length === 0 && (
              <div className="empty">
                <div className="empty-icon">{favOnly ? '⭐' : <DotGecko size={46} />}</div>
                <p>{favOnly ? '즐겨찾기한 아이가 없어요.\n개체 카드의 ☆ 를 눌러 즐겨찾기에 추가해보세요.' : (individuals.length === 0 ? '아직 등록된 개체가 없어요.\n아래 💬 대화 버튼을 누르고 말씀해보세요.\n예) "크한이 12그램"' : '검색 결과가 없어요.')}</p>
                {!favOnly && individuals.length === 0 && !DEMO.on() && (() => {
                  const first = () => { STORE.set('cg_onb', '1'); try { window.dispatchEvent(new Event('cg-onb')); } catch (e) {} };
                  return (
                    <>
                      {/* v1.9.26 '클릭!' 픽셀 글씨 — 첫 등록하기가 버튼이라는 걸 바로 알게 */}
                      <img src="./assets/brand/click-pixel.png" alt="" aria-hidden="true" className="click-px" data-testid="home-first-click" width="98" height="78" onClick={first} />
                      <button className="btn btn-primary" data-testid="home-first" style={{maxWidth:280, marginBottom:8}} onClick={first}>
                        🦎 우리 아이 첫 등록하기
                      </button>
                    </>
                  );
                })()}
                {!favOnly && individuals.length === 0 && (
                  <button className="btn btn-secondary" data-testid="home-import" style={{maxWidth:280}} onClick={() => navigate('import')}>
                    📥 쓰던 엑셀이 있으면 한 번에 가져오기
                  </button>
                )}
                {!favOnly && individuals.length === 0 && !SYNC.loggedIn() && (
                  <button className="btn btn-secondary" data-testid="home-demo" style={{maxWidth:280, marginTop:8}} onClick={() => DEMO.again()}>
                    🦎 사용법 배우기 (1분)
                  </button>
                )}
              </div>
            )}
            <div className="section-title" style={{display: ownList.length ? 'block' : 'none'}}>{favOnly ? '⭐ 즐겨찾기' : '내 개체'}</div>
            {ownList.map(gecko => (
              <GeckoCard key={gecko.id} gecko={gecko} onClick={() => navigate('profile', { gecko })} onToggleFav={toggleFav} />
            ))}
          </>
        )}

        {view === 'mating' && <MatingView individuals={individuals} navigate={navigate} showToast={showToast} />}
        {view === 'laying' && <LayingView individuals={individuals} navigate={navigate} showToast={showToast} />}
        {view === 'hatch' && <Extra part="HatchCheck" navigate={navigate} showToast={showToast} onSaved={refreshIndividuals} />}
        {view === 'hatch' && <HatchView individuals={individuals} refreshIndividuals={refreshIndividuals} showToast={showToast} navigate={navigate} />}

        <div style={{height: 16}} />
      </div>

    </>
  );
}


/* ── 메이팅기록 뷰: 수컷×암컷 페어별 산란 차수 (건별 수정·삭제 지원) ── */
function MatingView({ individuals, navigate, showToast }) {
  const [open, setOpen] = useState(null);
  const [ver, setVer] = useState(0);
  const [editingId, setEditingId] = useState(null);
  const [editVals, setEditVals] = useState({});
  const [confirmDel, setConfirmDel] = useState(null);
  const [addOpen, setAddOpen] = useState(false);     // v1.9.15 메이팅 직접 적기
  const refresh = () => setVer(v => v + 1);
  const addBtn = (
    <>
      <button className="btn btn-secondary" data-testid="mate-add" style={{margin:'0 0 10px'}} onClick={() => setAddOpen(true)}>＋ 메이팅 기록하기</button>
      {addOpen && <BreedSheet kind="mating" showToast={showToast} onClose={() => setAddOpen(false)}
        onSaved={(m) => { setAddOpen(false); refresh(); showToast && showToast(m); }} />}
    </>
  );
  const byId = {};
  individuals.forEach(i => { byId[i.id] = i; });
  const evs = DB.getEvents();
  // 부화 여부·상태는 clutchRows 한 곳에서만 정합니다 (화면마다 답이 다르지 않도록)
  const crMap = {};
  clutchRows(individuals, evs).forEach(r => { crMap[r.e.id] = r; });
  const clutchRowOf = id => crMap[id] || null;
  const pairs = {};
  const orderPair = (aId, aName, bId, bName) => {
    const a = byId[aId], b = byId[bId];
    let male = { id: aId, name: aName }, female = { id: bId, name: bName };
    if ((a && a.gender === 'female') || (b && b.gender === 'male')) {
      male = { id: bId, name: bName }; female = { id: aId, name: aName };
    }
    return { k: male.name + '|' + female.name, male, female };
  };
  const mateIndex = [];   // 산란 귀속에 쓸 메이팅 색인
  evs.filter(e => e.type === 'mating').forEach(e => {
    const tName = (byId[e.individualId] || {}).name || '?';
    const pName = ((byId[e.data && e.data.partnerId] || {}).name) || (e.data && e.data.partnerName) || '?';   // v1.9.59 이어진 아이면 지금 이름
    const { k, male, female } = orderPair(e.individualId, tName, e.data && e.data.partnerId, pName);
    (pairs[k] = pairs[k] || { male, female, matings: [], layings: [] }).matings.push(e);
    mateIndex.push({ k, male, female, date: e.date, otherId: e.individualId, otherName: tName });
  });
  mateIndex.sort((a, b) => (a.date < b.date ? 1 : -1));   // 최신순

  /* 산란을 어느 페어에 붙일지 —
     기록에 아빠 이름(sireName)이 박혀 있는 경우는 드뭅니다(엑셀에서 가져온 기록엔 아예 없음).
     그래서 "이 암컷의 메이팅 중, 산란일 이전의 가장 최근 것"으로 귀속합니다.
     산란기록 탭·엑셀 내보내기와 같은 규칙이라 어느 화면에서 봐도 숫자가 맞습니다. */
  evs.filter(e => e.type === 'laying').forEach(e => {
    const momName = (byId[e.individualId] || {}).name || '?';
    const before = mateIndex.filter(m => m.date <= e.date);
    const mate = before.find(m => (m.female.id ? m.female.id === e.individualId : m.female.name === momName))
              || before.find(m => m.male.id === e.individualId || m.otherId === e.individualId);
    let k, male, female = { id: e.individualId, name: momName };
    if (mate) {
      k = mate.k; male = mate.male; female = mate.female;
    } else if (e.data && e.data.sireName) {          // 메이팅 기록 없이 아빠만 적힌 경우
      k = e.data.sireName + '|' + momName;
      male = { id: e.data.sireId, name: e.data.sireName };
    } else {                                          // 아빠를 모르는 산란도 버리지 않고 보여줍니다
      k = '(부 미상)|' + momName;
      male = { id: null, name: '부 미상' };
    }
    if (!pairs[k]) pairs[k] = { male, female, matings: [], layings: [] };
    pairs[k].layings.push(e);
  });
  /* v1.9.59 가장 최근에 메이팅한 짝이 맨 위 (메이팅이 없으면 마지막 산란일로) */
  const lastOf = (p) => [...p.matings, ...p.layings].reduce((a, e) => (e.date > a ? e.date : a), '');
  const lastMate = (p) => p.matings.reduce((a, e) => (e.date > a ? e.date : a), '');
  const list = Object.entries(pairs).sort(([, a], [, b]) => (lastMate(b) || lastOf(b)).localeCompare(lastMate(a) || lastOf(a)));
  if (!list.length) {
    return (
      <div className="empty" style={{padding:'40px 20px'}}>
        <div className="empty-icon" style={{fontSize:36}}>💞</div>
        <p>아직 메이팅 기록이 없어요.{'\n'}아래 버튼으로 바로 적거나, 💬 대화에서 "크한이 크봉이랑 메이팅했어"처럼 말씀해보세요.</p>
        <div style={{maxWidth:280, margin:'0 auto'}}>{addBtn}</div>
      </div>
    );
  }
  return (
    <div style={{paddingTop:10}}>
      <div style={{padding:'0 16px'}}>{addBtn}</div>
      {list.map(([k, p]) => {
        const lays = [...p.layings].sort((a, b) => a.date > b.date ? 1 : -1);
        const mates = [...p.matings].sort((a, b) => a.date > b.date ? 1 : -1);
        return (
          <div className="card" key={k}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', cursor:'pointer'}}
              onClick={() => { setOpen(open === k ? null : k); setEditingId(null); setConfirmDel(null); }}>
              <div style={{fontSize:15, fontWeight:700}}>
                <span style={{cursor:'pointer'}} onClick={e => { e.stopPropagation(); if (byId[p.male.id]) navigate('profile', { gecko: byId[p.male.id] }); }}>
                  <GenderTag g={(byId[p.male.id] || {}).gender || 'male'} size={15} /> {p.male.name}
                </span>
                {' × '}
                <span style={{cursor:'pointer'}} onClick={e => { e.stopPropagation(); if (byId[p.female.id]) navigate('profile', { gecko: byId[p.female.id] }); }}>
                  <GenderTag g={(byId[p.female.id] || {}).gender || 'female'} size={15} /> {p.female.name}
                </span>
              </div>
              <div style={{fontSize:12, color:'var(--text3)'}}>메이팅 {mates.length}회 · 산란 {lays.length}회 {open === k ? '▲' : '▼'}</div>
            </div>
            {/* 혈연이 겹치는 페어는 눈에 띄게 짚어드립니다 */}
            {(() => {
              const w = mateWarning(byId[p.male.id], byId[p.female.id], individuals);
              if (!w) return null;
              return (
                <div style={{marginTop:8, fontSize:12, lineHeight:1.5,
                  color: w.level === 'danger' ? 'var(--danger)' : 'var(--warning)'}}>{w.text}</div>
              );
            })()}
            {open === k && (
              <div style={{marginTop:10, borderTop:'1px solid var(--border)', paddingTop:10}}>
                {mates.map((m, i) => {
                  const isEditing = editingId === m.id;
                  return (
                    <div key={m.id} style={{padding:'5px 0', borderBottom:'1px dashed var(--border)'}}>
                      <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', fontSize:13}}>
                        <span style={{color:'var(--text)'}}>💞 {i + 1}회 메이팅</span>
                        <span style={{display:'flex', alignItems:'center', gap:10, color:'var(--text3)'}}>
                          {fmtDate(m.date)}{m.data && m.data.partnerName ? ` · ${m.data.partnerName}` : ''}
                          <button onClick={() => {
                            setConfirmDel(null);
                            if (isEditing) { setEditingId(null); return; }
                            setEditVals({ date: m.date, partnerId: (m.data && m.data.partnerId) || '' });
                            setEditingId(m.id);
                          }} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>✏️</button>
                          <button onClick={() => { setEditingId(null); setConfirmDel(confirmDel === m.id ? null : m.id); }} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>🗑️</button>
                        </span>
                      </div>
                      {confirmDel === m.id && (
                        <div style={{display:'flex', gap:6, marginTop:6, alignItems:'center'}}>
                          <span style={{fontSize:12, color:'var(--danger)', flex:1}}>이 메이팅 기록을 삭제할까요?</span>
                          <button className="btn btn-danger btn-sm" style={{width:'auto'}} onClick={() => { DB.deleteEvent(m.id); setConfirmDel(null); refresh(); showToast && showToast('메이팅 기록 삭제 완료'); }}>삭제</button>
                          <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setConfirmDel(null)}>취소</button>
                        </div>
                      )}
                      {isEditing && (
                        <div style={{marginTop:6, display:'flex', flexDirection:'column', gap:6}}>
                          <input type="date" className="input" style={{padding:'8px 10px', fontSize:13}} value={editVals.date || ''} onChange={e => setEditVals(v => ({ ...v, date: e.target.value }))} />
                          <select className="input" style={{padding:'8px 10px', fontSize:13}} value={editVals.partnerId} onChange={e => setEditVals(v => ({ ...v, partnerId: e.target.value }))}>
                            <option value="">파트너 선택</option>
                            {individuals.filter(x => x.id !== m.individualId).map(x => (
                              <option key={x.id} value={x.id}>{genderEmoji(x.gender)} {x.name}</option>
                            ))}
                          </select>
                          <div style={{display:'flex', gap:6}}>
                            <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => {
                              const partner = individuals.find(x => x.id === editVals.partnerId);
                              const data = { ...(m.data || {}) };
                              if (partner) { data.partnerId = partner.id; data.partnerName = partner.name; }
                              DB.updateEvent(m.id, { date: editVals.date || m.date, data });
                              setEditingId(null); refresh(); showToast && showToast('메이팅 기록 수정 완료');
                            }}>저장</button>
                            <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setEditingId(null)}>취소</button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {lays.length === 0 ? (
                  <div style={{fontSize:12, color:'var(--text3)', paddingTop:5}}>아직 산란 기록이 없어요.</div>
                ) : lays.map((l, i) => {
                  // 상태는 clutchRows가 정한 것을 그대로 씁니다.
                  // (예전엔 여기서 따로 판정해서 목록과 상세 화면의 답이 달랐습니다)
                  const cr = clutchRowOf(l.id);
                  const state = { t: cr ? cr.state.replace('D-', '부화 D-') : '-', c: cr ? cr.tone : 'var(--text3)' };
                  return (
                    <div key={l.id}
                      onClick={() => navigate('clutch', { layingId: l.id })}
                      style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, fontSize:13, padding:'6px 0', cursor:'pointer',
                              borderBottom: i < lays.length - 1 ? '1px dashed var(--border)' : 'none'}}>
                      <span style={{color:'var(--text)', whiteSpace:'nowrap'}}><DotEgg /> {i + 1}차</span>
                      <span style={{color:'var(--text3)', flex:1, textAlign:'right', minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>
                        {fmtDate(l.date)}{l.data.eggCount ? ` · ${l.data.eggCount}개` : ''}{l.data.notes ? ` · ${l.data.notes.slice(0, 10)}` : ''}
                      </span>
                      <span style={{color:state.c, fontWeight:700, whiteSpace:'nowrap', fontSize:12}}>{state.t}</span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* ── 산란기록 뷰: 클러치(알 묶음) 일정 중심 ──
   메이팅기록이 "누가 누구랑"이라면, 여기는 "알이 언제 부화하나"를 봅니다.
   부화 임박한 것부터 위로 올라옵니다. ── */
function LayingView({ individuals, navigate, showToast }) {
  const [momFilter, setMomFilter] = useState('all');   // 암컷별로 골라 보기
  const [addOpen, setAddOpen] = useState(false);       // v1.9.15 산란 직접 적기
  const [, setVer] = useState(0);
  const all = clutchRows(individuals, DB.getEvents());
  const chk = <Extra part="LayCheck" navigate={navigate} showToast={showToast} onSaved={() => setVer(v => v + 1)} />;   // v1.9.44 산란 체크표
  const addBtn = (
    <>
      <button className="btn btn-secondary" data-testid="lay-add" style={{margin:'0 0 10px'}} onClick={() => setAddOpen(true)}>＋ 산란 기록하기</button>
      {addOpen && <BreedSheet kind="laying" presetMomId={momFilter !== 'all' ? momFilter : ''} showToast={showToast}
        onClose={() => setAddOpen(false)} onSaved={(m) => { setAddOpen(false); setVer(v => v + 1); showToast && showToast(m); }} />}
    </>
  );

  // 암컷 목록 (산란 기록이 있는 아이만, 산란 많은 순)
  const momList = [];
  const momCnt = {};
  all.forEach(r => {
    if (!r.mom) return;
    momCnt[r.mom.id] = (momCnt[r.mom.id] || 0) + 1;
    if (!momList.some(m => m.id === r.mom.id)) momList.push(r.mom);
  });
  momList.sort((a, b) => (momCnt[b.id] - momCnt[a.id]) || (a.name > b.name ? 1 : -1));

  const rows = all.filter(r => momFilter === 'all' || (r.mom && r.mom.id === momFilter));

  // 부화 대기 중인 것부터 임박순 → 나머지는 최신 산란순
  rows.sort((a, b) => {
    if (a.waiting !== b.waiting) return a.waiting ? -1 : 1;
    if (a.waiting) return a.d - b.d;
    return a.e.date < b.e.date ? 1 : -1;
  });

  /* v1.9.60 대표님 2026-11-09 "차수는 아래 있으니 합쳐서 — 인큐 속 알 갯수 · 7일 내 부화 이렇게만"
     둘 다 '알 개수'로 셉니다. 이미 나온 알·문제 알은 빼고 아직 인큐에 있는 알만 (nPending) */
  const pendOf = (r) => Number(r.nPending) || 0;
  const eggSum = rows.filter(r => r.waiting).reduce((s, r) => s + pendOf(r), 0);
  const soon = rows.filter(r => r.waiting && r.d >= 0 && r.d <= 7).reduce((s, r) => s + pendOf(r), 0);

  if (!all.length) return (
    <>{layDueList(individuals).length > 0 && <div style={{padding:'0 16px'}}>{chk}</div>}
    <div className="empty" style={{padding:'40px 20px'}}>
      <div className="empty-icon">🥚</div>
      <p>{'아직 산란 기록이 없어요.\n아래 버튼으로 바로 적거나, 💬 대화에서 "크범이 알 낳았어" 처럼 말씀해보세요.'}</p>
      <div style={{maxWidth:280, margin:'0 auto'}}>{addBtn}</div>
    </div></>
  );

  return (
    <div style={{padding:'0 16px'}}>
      {chk}
      {/* 암컷별로 골라 보기 — "크밤이 산란만" 같은 식으로 */}
      {momList.length > 1 && (
        <div style={{display:'flex', gap:6, overflowX:'auto', padding:'2px 0 10px', WebkitOverflowScrolling:'touch'}}>
          <button className="filter-chip" style={momFilter === 'all' ? CHIP_ON : CHIP_OFF}
            onClick={() => setMomFilter('all')}>전체 {all.length}</button>
          {momList.map(m => (
            <button key={m.id} className="filter-chip" style={momFilter === m.id ? CHIP_ON : CHIP_OFF}
              onClick={() => setMomFilter(momFilter === m.id ? 'all' : m.id)}>
              {genderMark(m.gender)} {m.name} {momCnt[m.id]}
            </button>
          ))}
        </div>
      )}

      {addBtn}
      <div className="card" style={{margin:'0 0 12px', display:'flex', justifyContent:'space-around', textAlign:'center'}}>
        <div data-testid="incu-eggs">
          <div style={{fontSize:20, fontWeight:800, color:'var(--accent2)'}}>{eggSum}</div>
          <div style={{fontSize:11, color:'var(--text3)'}}>인큐 속 알</div>
        </div>
        <div>
          <div style={{fontSize:20, fontWeight:800, color: soon ? '#B3261E' : 'var(--text3)'}}>{soon}</div>
          <div style={{fontSize:11, color:'var(--text3)'}}>7일 내 부화</div>
        </div>
      </div>

      {rows.map(r => (
        <div className="card" key={r.e.id} style={{margin:'0 0 8px', cursor:'pointer'}}
          onClick={() => navigate('clutch', { layingId: r.e.id })}>
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:8}}>
            <div style={{minWidth:0}}>
              <div style={{fontSize:14, fontWeight:700, display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
                <span className="nth-chip">{r.nth}차</span>
                <span>🥚 {r.momName}
                  {r.dadName && <span style={{fontSize:12, fontWeight:500, color:'var(--text3)'}}> × {r.dadName}</span>}
                </span>
              </div>
              <div style={{fontSize:12, color:'var(--text3)', marginTop:3}}>
                {fmtDate(r.e.date)} 산란
                {r.eggs ? ` · 알 ${r.eggs}개` : ''}
                {r.notes ? ` · ${r.notes}` : ''}
              </div>
              <div style={{fontSize:11, color:'var(--text3)', marginTop:2}}>
                부화 예정 {fmtDate(r.expISO)}
              </div>
            </div>
            <span style={{fontSize:12, fontWeight:700, color:r.tone, whiteSpace:'nowrap'}}>{r.state}</span>
          </div>
        </div>
      ))}
      {!rows.length && (
        <div className="card" style={{textAlign:'center', color:'var(--text3)', fontSize:13, padding:'18px 12px'}}>
          이 아이의 산란 기록이 없어요.
        </div>
      )}
      <div style={{fontSize:11, color:'var(--text3)', textAlign:'center', padding:'6px 0 0'}}>
        "N차"는 그 엄마 × 아빠 짝의 몇 번째 산란인지예요
      </div>
      <div style={{fontSize:11, color:'var(--text3)', textAlign:'center', padding:'2px 0 2px'}}>
        {rows.some(r => r.hatchLearned)
          ? <>부화 예정일은 실제 부화 기록으로 계산해요 · {rows.find(r => r.hatchLearned).hatchBasis} {rows.find(r => r.hatchLearned).hatchDays}일</>
          : <>부화 예정일은 인큐 {incubateTemp()}°C 기준 산란일 +{hatchDaysNow()}일 · 부화 기록이 2번 쌓이면 우리 집 기록으로 바꿔 계산해요</>}
      </div>
    </div>
  );
}

/* ── 부화 기록을 다른 알둥지로 옮기기 ──
   ★ 잘못 붙는 일은 반드시 생깁니다(고를 때 잘못 누르거나, 앱이 잘못 짚거나).
     그때 앱 안에서 고칠 길이 없으면 기록이 영영 틀어진 채로 남습니다.
     옮기는 일은 여기 한 곳에서만 합니다 — 알 표시까지 같이 맞춰줘야 하니까요. */
function moveHatchTo(hatchId, toLayingId) {
  const evs = DB.getEvents();
  const h = evs.find(e => e.id === hatchId);
  const to = evs.find(e => e.id === toLayingId);
  if (!h || !to || to.type !== 'laying') return false;
  const fromId = h.data && h.data.layingId;
  const n = Math.max(1, parseInt((h.data && h.data.count) || 0, 10) || 1);

  /* ① 떠나는 알둥지: 이 기록 때문에 '부화'로 적혀 있던 알을 도로 대기로 돌립니다.
        (손으로 적어둔 알 상태가 있을 때만 해당합니다 — 없으면 저절로 다시 계산됩니다) */
  if (fromId && fromId !== toLayingId) {
    const from = evs.find(e => e.id === fromId);
    const saved = from && from.data && Array.isArray(from.data.eggUnits) ? from.data.eggUnits : null;
    if (saved) {
      let left = n;
      DB.setEggUnits(fromId, saved.map(u =>
        (u.status === 'hatched' && u.date === h.date && left-- > 0)
          ? { ...u, status: 'pending', date: '' } : u));
    }
  }

  // ② 기록을 새 알둥지로 옮기고, 예정일 대비 며칠이었는지도 다시 적습니다
  const toRow = clutchRows().find(r => r.e.id === toLayingId);
  const eta = (toRow && toRow.etaISO) || hatchETA(to.date);
  DB.updateEvent(hatchId, { data: { ...(h.data || {}), layingId: toLayingId, expectedDate: eta,
    diffDays: Math.round((new Date(h.date) - new Date(eta)) / 86400000) } });

  // ③ 받는 알둥지에 손으로 적어둔 알 상태가 있으면 그만큼 '부화'로 맞춥니다
  const savedTo = to.data && Array.isArray(to.data.eggUnits) ? to.data.eggUnits : null;
  if (savedTo) {
    let left = n;
    DB.setEggUnits(toLayingId, savedTo.map(u =>
      (u.status === 'pending' && left-- > 0) ? { ...u, status: 'hatched', date: h.date } : u));
  }
  return true;
}

/* ══════════════════════════════════════════
   v1.9.15 알 상태를 바꾸는 단 한 곳 — 화면(알별 기록)·대화가 같이 씁니다
   제보(2026-10-03): ① '되돌리기'로 대기가 된 알을 다시 부화로 만들 길이 없음
                    ② 해칭 기록을 2마리로 고쳐도 알별 기록에 1개 대기가 남음
                    ④ 따로 등록한 아이를 그 산란 기록과 이을 길이 없음
   ★ 원칙: '부화' 알의 수 = 그 알둥지 부화 기록 마릿수의 합.
     알을 부화로 바꾸면 부화 기록이 한 마리 늘고, 대기로 돌리면 한 마리 줄어듭니다.
     부화 기록을 고치거나 지우면(DB.updateEvent·deleteEvent) 알별 기록이 따라옵니다.
   ══════════════════════════════════════════ */
const hatchCountOf = (h, nHatches, nEggs) =>
  Math.max(1, parseInt((h && h.data && h.data.count) || 0, 10) || (nHatches === 1 ? (nEggs || 1) : 1));
const EGG = {
  row(layingId) { return clutchRows().find(r => r.e.id === layingId) || null; },
  rowOfHatch(hatch) {
    const rows = clutchRows();
    return rows.find(r => r.hatches.some(h => h.id === hatch.id))
      || (hatch.data && hatch.data.layingId ? rows.find(r => r.e.id === hatch.data.layingId) : null) || null;
  },
  recTotal(row) { return row.hatches.reduce((a, h) => a + hatchCountOf(h, row.hatches.length, row.units.length), 0); },
  /* 부화 알 k개를 대기로 — 그 날짜에 나온 알부터, 뒤에서부터 */
  demote(units, k, date) {
    const out = units.map(u => ({ ...u }));
    const pick = (pred) => { for (let i = out.length - 1; i >= 0 && k > 0; i--) if (out[i].status === 'hatched' && pred(out[i])) { out[i] = { ...out[i], status: 'pending', date: '' }; k--; } };
    pick(u => u.date === date); pick(() => true);
    return out;
  },
  /* 부화 기록 하나를 한 마리 줄입니다 (0이 되면 지웁니다) */
  dropOne(row, date) {
    const h = row.hatches.find(x => x.date === date) || row.hatches[row.hatches.length - 1];
    if (!h) return '';
    const c = hatchCountOf(h, row.hatches.length, row.units.length);
    if (c <= 1) { DB.deleteEvent(h.id, { eggSync: false }); return '부화 기록도 지웠어요'; }
    DB.updateEvent(h.id, { data: { ...(h.data || {}), layingId: row.e.id, count: String(c - 1) } }, { eggSync: false });
    return `부화 기록을 ${c - 1}마리로 고쳤어요`;
  },
  /* 부화 기록에 한 마리 더 (그날 기록이 있으면 거기에, 없으면 새로) */
  addOne(row, date, morph) {
    const h = row.hatches.find(x => x.date === date);
    if (h) {
      const c = hatchCountOf(h, row.hatches.length, row.units.length);
      DB.updateEvent(h.id, { data: { ...(h.data || {}), layingId: row.e.id, count: String(c + 1) } }, { eggSync: false });
      return;
    }
    const eta = row.etaISO;
    DB.addEvent({ individualId: row.e.individualId, type: 'hatching', date,
      data: { count: 1, layingId: row.e.id, morph: morph || '', expectedDate: eta,
              diffDays: Math.round((new Date(date) - new Date(eta)) / 86400000) } });
  },
  /* 이미 등록된 아이를 이 알둥지에서 나온 아이로 잇습니다 */
  linkBaby(row, babyId, date) {
    const kid = DB.getIndividuals().find(i => i.id === babyId);
    if (!kid) return null;
    const patch = { damId: row.e.individualId, hatchDate: date };
    if (row.dadId && DB.getIndividuals().some(i => i.id === row.dadId)) patch.sireId = row.dadId;
    DB.updateIndividual(babyId, patch);
    try {   // v1.9.68 이어 붙인 부모 기준 헷
      const k2 = DB.getIndividuals().find(i => i.id === babyId);
      const w = k2 && babyWithHet(k2);
      if (w && w !== k2) DB.updateIndividual(babyId, { morph: w.morph, morphUnknown: w.morphUnknown });
    } catch (e) {}
    return kid.name;
  },
  newBaby(row, date, name, morph) {
    const all = DB.getIndividuals();
    const nm = (name || '').trim() || makeBabyNames(row.momName, row.dadName || '', 1, all.map(i => i.name))[0];
    DB.addIndividual(babyWithHet({   // v1.9.68 부모 기준 헷
      name: nm, gender: 'unknown', morph: morph || '', morphUnknown: !morph, hatchDate: date,
      isFromCreGunseol: true, status: 'own', sireId: (row.dad && row.dad.id) || null, damId: row.e.individualId,
      shareCode: newShareCode(),
    }, all));
    return nm;
  },
  /* 알 i 의 상태를 바꿉니다.
     opt: { date, reason, morph, babyId(이미 등록된 아이 잇기), newBaby(true), babyName } */
  set(layingId, i, status, opt) {
    const o = opt || {};
    const row = EGG.row(layingId);
    if (!row || !row.units[i]) return { ok: false, why: '그 알을 찾지 못했어요' };
    const u = row.units[i];
    const units = row.units.map(x => ({ ...x }));
    const notes = [];
    let baby = '';
    if (status === 'hatched') {
      const date = o.date || u.date || todayStr();
      if (date < row.e.date) return { ok: false, why: '부화일이 산란일보다 빠를 수 없어요' };
      if (date > todayStr()) return { ok: false, why: '아직 오지 않은 날짜예요' };
      if (o.babyName && DB.getIndividuals().some(x => x.name === o.babyName.trim())) return { ok: false, why: `"${o.babyName.trim()}"는 이미 있는 이름이에요` };
      units[i] = { ...u, status: 'hatched', reason: '', date };
      DB.setEggUnits(layingId, units);
      const was = u.status === 'hatched';
      if (was && u.date && u.date !== date) { EGG.dropOne(row, u.date); }
      if (!was || (u.date && u.date !== date)) {
        const fresh = EGG.row(layingId);
        const hatchedNow = units.filter(x => x.status === 'hatched').length;
        if (fresh && EGG.recTotal(fresh) < hatchedNow) EGG.addOne(fresh, date, o.morph);
      }
      const r2 = EGG.row(layingId) || row;
      if (o.babyId) baby = EGG.linkBaby(r2, o.babyId, date) || '';
      else if (o.newBaby) baby = EGG.newBaby(r2, date, o.babyName, o.morph);
      return { ok: true, row: r2, date, baby, linked: !!o.babyId };
    }
    units[i] = { ...u, status, reason: status === 'problem' ? (o.reason || '') : '', date: '' };
    DB.setEggUnits(layingId, units);
    if (u.status === 'hatched') {
      const hatchedNow = units.filter(x => x.status === 'hatched').length;
      if (EGG.recTotal(row) > hatchedNow) { const m = EGG.dropOne(row, u.date); if (m) notes.push(m); }
    }
    const after = EGG.row(layingId) || row;
    /* v1.9.16 — 부화를 거두면 그때 함께 등록된 아기가 남습니다(제보: "별산이는 입력 안 했는데 생겼어").
       이 알둥지 아기 목록에서 빠진 아이를 돌려줘서, 화면·대화가 "같이 지울까요?"를 여쭙게 합니다.
       ★ 여기서는 지우지 않습니다 — 지우는 건 사람이 고른 뒤에만. */
    let orphans = [];
    if (u.status === 'hatched' && u.date) {
      // 그날 나온 아기 수가 그날 남은 부화 기록 마릿수보다 많으면, 넘치는 만큼(나중에 등록된 아이부터)
      const left = after.hatches.filter(h => h.date === u.date)
        .reduce((a, h) => a + hatchCountOf(h, after.hatches.length, after.units.length), 0);
      const same = DB.getIndividuals().filter(b => b.damId === row.e.individualId && b.hatchDate === u.date)
        .sort((a, b) => ((b.createdAt || '') > (a.createdAt || '') ? 1 : -1));
      orphans = same.slice(0, Math.max(0, same.length - left))
        .map(b => ({ id: b.id, name: b.name, logs: DB.getEventsFor(b.id).length }));
    }
    return { ok: true, row: after, note: notes.join(' · '), orphans };
  },
  /* 거둔 부화의 아기 지우기 — 사람이 [같이 지우기]를 고른 뒤에만 부릅니다 */
  dropBabies(ids) {
    const names = [];
    (ids || []).forEach(id => { const b = DB.getIndividuals().find(i => i.id === id); if (b) { names.push(b.name); DB.deleteIndividual(id); } });
    return names;
  },
  /* 부화한 자리는 있는데 아기가 덜 이어진 경우 — 알 상태는 그대로 두고 아이만 잇습니다 */
  roomDates(row) {
    const dates = [];
    row.hatches.forEach(h => {
      const c = hatchCountOf(h, row.hatches.length, row.units.length);
      const have = row.babies.filter(b => b.hatchDate === h.date).length;
      for (let k = have; k < c; k++) dates.push(h.date);
    });
    return [...new Set(dates)];
  },
  /* DB.updateEvent 가 부릅니다 — 부화 기록의 마릿수·날짜를 고친 뒤 */
  afterHatchEdit(before, after) {
    const row = EGG.rowOfHatch(after);
    if (!row || !Array.isArray(row.e.data && row.e.data.eggUnits)) return;   // 손댄 적 없는 알은 저절로 맞습니다
    const nb = parseInt((before.data && before.data.count) || 0, 10) || 0;
    const na = parseInt((after.data && after.data.count) || 0, 10) || 0;
    let units = row.units.map(u => ({ ...u }));
    let changed = false;
    if (nb && na && na < nb) { units = EGG.demote(units, nb - na, before.date); changed = true; }
    if (before.date !== after.date) {
      let k = na || nb || units.length;
      units = units.map(u => (u.status === 'hatched' && u.date === before.date && k-- > 0) ? { ...u, date: after.date } : u);
      changed = true;
    }
    if (changed) DB.setEggUnits(row.e.id, units);
  },
  /* DB.deleteEvent 가 지우기 직전에 부릅니다 */
  beforeHatchGone(ev) {
    const row = EGG.rowOfHatch(ev);
    if (!row || !Array.isArray(row.e.data && row.e.data.eggUnits)) return;
    const k = hatchCountOf(ev, row.hatches.length, row.units.length);
    DB.setEggUnits(row.e.id, EGG.demote(row.units, k, ev.date));
  },
};

/* ── v1.9.15 산란·메이팅을 버튼으로 바로 적기 (대화 저장과 같은 뒷일을 합니다) ── */
function recordLaying(o) {
  const date = o.date || todayStr();
  const data = { eggCount: parseInt(o.eggCount || 0, 10) || undefined, notes: (o.notes || '').trim() };
  if (o.sireId) { const s = DB.getIndividuals().find(i => i.id === o.sireId); data.sireId = o.sireId; data.sireName = s ? s.name : ''; }
  else if ((o.sireName || '').trim()) { data.sireName = o.sireName.trim(); const s = sireByName(data.sireName); if (s) data.sireId = s.id; }
  else {
    const mate = DB.getEventsFor(o.momId)
      .filter(e => e.type === 'mating' && e.date <= date && e.data && e.data.partnerId)
      .sort((a, b) => b.date > a.date ? 1 : -1)[0];
    if (mate) { data.sireId = mate.data.partnerId; data.sireName = mate.data.partnerName; }
  }
  layExpected(o.momId, date, data);
  return DB.addEvent({ individualId: o.momId, type: 'laying', date, data });
}
function recordMating(o) {
  const date = o.date || todayStr();
  const all = DB.getIndividuals();
  const p = o.partnerId ? all.find(i => i.id === o.partnerId) : null;
  const data = { partnerId: p ? p.id : undefined, partnerName: p ? p.name : (o.partnerName || '').trim() };
  // 산란 예정은 저장하지 않고 layingForecasts 가 메이팅 +30일로 계산합니다
  const mom = p ? matingMother(o.femaleId, p.id, all) : null;
  if (mom) { const me = all.find(i => i.id === o.femaleId); return DB.addEvent({ individualId: mom.id, type: 'mating', date, data: { partnerId: me.id, partnerName: me.name } }); }
  return DB.addEvent({ individualId: o.femaleId, type: 'mating', date, data });
}

/* ── v1.9.15 메이팅·산란을 버튼으로 적고 고치는 창 ──
   제보(2026-10-03): 산란 탭도 축양 탭의 개체 화면처럼 대화 없이 직접 등록·수정하고 싶다.
   kind: 'mating'(새로) · 'laying'(새로, 또는 ev 를 주면 고치기) */
const byKo = (a, b) => (a.name || '').localeCompare(b.name || '', 'ko');
function BreedSheet({ kind, ev, presetMomId, onClose, onSaved, showToast }) {
  const all = DB.getIndividuals();
  const d0 = (ev && ev.data) || {};
  /* v1.9.59 대표님 2026-11-07 "숫자리엔 숫만, 암자리엔 암만, 미구분은 메이팅이랑 거리가 머니 빼" —
     성별이 정해진 아이만, 곁을 떠난 아이(분양·무지개다리)는 빼고. 고치는 기록에 이미 골라 둔 아이는 그대로 보입니다 */
  const keepIds = new Set([ev && ev.individualId, presetMomId, d0.sireId].filter(Boolean));
  const pickable = (g) => all.filter(i => keepIds.has(i.id) || (i.gender === g && !isAway(i))).sort(byKo);
  const females = pickable('female');
  const males = pickable('male');
  const [momId, setMomId] = useState((ev && ev.individualId) || presetMomId || '');
  const [date, setDate] = useState((ev && ev.date) || todayStr());
  const [eggs, setEggs] = useState(d0.eggCount ? String(d0.eggCount) : (ev ? '' : '2'));
  const [sire, setSire] = useState(d0.sireId && all.some(i => i.id === d0.sireId) ? d0.sireId : (d0.sireName ? '__text' : (kind === 'mating' ? '' : 'auto')));
  const [sireText, setSireText] = useState(d0.sireId && all.some(i => i.id === d0.sireId) ? '' : (d0.sireName || ''));
  const [notes, setNotes] = useState(d0.notes || '');
  const [delAsk, setDelAsk] = useState(false);
  const [err, setErr] = useState('');
  const isLay = kind === 'laying';
  // 아빠를 비워 두면 산란일 이전의 마지막 메이팅 상대로 봅니다(대화로 적을 때와 같은 규칙)
  const autoMate = isLay && momId ? DB.getEventsFor(momId).filter(e => e.type === 'mating' && e.date <= date)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0] : null;
  const autoName = autoMate && autoMate.data ? (autoMate.data.partnerName || '') : '';
  const fail = (m) => { setErr(m); showToast && showToast('⚠️ ' + m); };
  const save = () => {
    if (!momId) return fail(isLay ? '엄마를 골라 주세요' : '암컷을 골라 주세요');
    if (!date) return fail('날짜를 골라 주세요');
    if (date > todayStr()) return fail('아직 오지 않은 날짜예요');
    if (!isLay) {
      if (sire === '__text' ? !sireText.trim() : !sire) return fail('수컷을 골라 주세요');
      if (sire === momId) return fail('같은 아이끼리는 메이팅할 수 없어요');
      const p = all.find(i => i.id === sire);
      recordMating({ femaleId: momId, partnerId: sire === '__text' ? '' : sire, partnerName: sire === '__text' ? sireText : '', date });
      onSaved(`💞 ${(all.find(i => i.id === momId) || {}).name} × ${p ? p.name : sireText.trim()} · ${fmtDate(date)} 메이팅 기록`);
      return;
    }
    const n = parseInt(eggs || '0', 10) || 0;
    if (eggs && (n < 1 || n > 20)) return fail('알 개수는 1~20개로 적어 주세요');
    const sireOpt = sire === '__text' ? { sireName: sireText } : (sire && sire !== 'auto' ? { sireId: sire } : {});
    if (!ev) {
      recordLaying({ momId, date, eggCount: n, notes, ...sireOpt });
      onSaved(`🥚 ${(all.find(i => i.id === momId) || {}).name} · ${fmtDate(date)} 알 ${n || '?'}개 산란 기록`);
      return;
    }
    const data = { ...d0, eggCount: n || undefined, notes: notes.trim() };
    delete data.sireId; delete data.sireName;
    if (sire === '__text' && sireText.trim()) data.sireName = sireText.trim();
    else if (sire && sire !== 'auto' && sire !== '__text') { const p = all.find(i => i.id === sire); data.sireId = sire; data.sireName = p ? p.name : ''; }
    DB.updateEvent(ev.id, { date, individualId: momId, data });
    onSaved('✏️ 산란 정보를 고쳤어요');
  };
  const del = () => { DB.deleteEvent(ev.id); onSaved('🗑️ 산란 기록을 지웠어요', true); };
  const opt = (list) => list.map(i => <option key={i.id} value={i.id}>{i.name}</option>);   // v1.9.59 이미 성별로 나눴으니 (암)(수) 표시는 뺍니다
  return (
    <div className="pe-bg" onClick={onClose} data-testid={isLay ? 'lay-sheet' : 'mate-sheet'}>
      <div className="pe-sheet" onClick={e => e.stopPropagation()}>
        <div className="pe-head"><b>{isLay ? (ev ? '산란 정보 수정' : '산란 기록하기') : '메이팅 기록하기'}</b><button onClick={onClose} aria-label="닫기">×</button></div>
        <div className="pe-body">
          <label className="pe-row"><span>{isLay ? '엄마' : '암컷'}</span>
            <select className="input" value={momId} onChange={e => setMomId(e.target.value)} data-testid="bs-mom">
              <option value="">골라 주세요</option>{opt(females)}
            </select>
          </label>
          <label className="pe-row"><span>{isLay ? '산란일' : '메이팅일'}</span>
            <input className="input" type="date" value={date} max={todayStr()} onChange={e => setDate(e.target.value)} data-testid="bs-date" />
          </label>
          {isLay && (
            <label className="pe-row"><span>알 개수</span>
              <input className="input" type="number" min="1" max="20" inputMode="numeric" value={eggs} placeholder="예: 2" onChange={e => setEggs(e.target.value)} data-testid="bs-eggs" />
            </label>
          )}
          <label className="pe-row"><span>{isLay ? '아빠' : '수컷'}</span>
            <select className="input" value={sire} onChange={e => setSire(e.target.value)} data-testid="bs-sire">
              {isLay ? <option value="auto">{autoName ? `메이팅 기록대로 (${autoName})` : '모름 / 메이팅 기록대로'}</option> : <option value="">골라 주세요</option>}
              {opt(males.filter(i => i.id !== momId))}
              <option value="__text">✍️ 목록에 없어요 (이름만 적기)</option>
            </select>
          </label>
          {sire === '__text' && (
            <label className="pe-row"><span></span>
              <input className="input" value={sireText} maxLength={30} placeholder="예: 세이블헷(렙타일갤러리)" onChange={e => setSireText(e.target.value)} data-testid="bs-sire-text" />
            </label>
          )}
          {isLay && (
            <label className="pe-row"><span>메모</span>
              <input className="input" value={notes} placeholder="선택" onChange={e => setNotes(e.target.value)} />
            </label>
          )}
          {(() => {   /* v1.9.64 고른 두 아이가 가까운 사이면 저장 전에 바로 알려 드립니다 (반동배 포함) */
            const f = all.find(i => i.id === momId), m = sire && sire !== 'auto' && sire !== '__text' ? all.find(i => i.id === sire) : null;
            const w = f && m ? mateWarning(f, m, all) : null;
            return w ? <div data-testid="bs-kin" style={{fontSize:12, lineHeight:1.6, whiteSpace:'pre-line', color: w.level === 'danger' ? 'var(--danger)' : 'var(--text2)', background: w.level === 'danger' ? 'rgba(179,38,30,.07)' : 'var(--bg2)', borderRadius:10, padding:'8px 10px', margin:'4px 0 2px'}}>{w.text}</div> : null;
          })()}
          {err && <div style={{fontSize:12, color:'var(--danger)', margin:'2px 2px 0'}}>{err}</div>}
          {isLay && ev && (delAsk ? (
            <div style={{display:'flex', gap:6, alignItems:'center', marginTop:6}}>
              <span style={{flex:1, fontSize:12, color:'var(--danger)'}}>이 산란 기록을 지울까요? 알별 기록도 함께 사라져요.</span>
              <button className="btn btn-danger btn-sm" style={{width:'auto'}} onClick={del} data-testid="bs-del-yes">지우기</button>
              <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setDelAsk(false)}>취소</button>
            </div>
          ) : (
            <button className="btn btn-secondary btn-sm" style={{marginTop:6, color:'var(--danger)'}} onClick={() => setDelAsk(true)} data-testid="bs-del">🗑️ 이 산란 기록 지우기</button>
          ))}
        </div>
        <div className="pe-foot">
          <button className="btn btn-secondary" onClick={onClose}>취소</button>
          <button className="btn btn-primary" onClick={save} data-testid="bs-save">저장</button>
        </div>
      </div>
    </div>
  );
}

/* ── v1.9.15 알 하나를 부화로 적는 창 — 아기는 새로 등록하거나, 이미 등록된 아이를 잇습니다 ──
   egg: 몇 번째 알(0부터) · room: 알은 그대로 두고 비어 있는 부화 자리에 아이만 잇기 */
function EggHatchSheet({ layingId, egg, room, onClose, onDone, showToast }) {
  const row = EGG.row(layingId);
  const inds = DB.getIndividuals();
  const hatchDays = row ? [...new Set(row.hatches.map(h => h.date))].sort() : [];
  const roomDays = row && room ? EGG.roomDates(row) : [];
  const cur = row && egg != null ? row.units[egg] : null;
  const [mode, setMode] = useState(room ? 'link' : 'new');
  const [date, setDate] = useState(() => (room ? roomDays[0] : (cur && cur.status === 'hatched' && cur.date) || hatchDays[hatchDays.length - 1]) || todayStr());
  const [babyId, setBabyId] = useState('');
  const [name, setName] = useState('');
  const [morph, setMorph] = useState('');
  const [err, setErr] = useState('');
  if (!row) return null;
  const cands = inds.filter(i => i.id !== row.e.individualId && i.id !== row.dadId && !row.babies.some(b => b.id === i.id))
    .sort((a, b) => ((a.damId ? 1 : 0) - (b.damId ? 1 : 0)) || byKo(a, b));
  const autoName = makeBabyNames(row.momName, row.dadName || '', 1, inds.map(i => i.name))[0];
  const pickBaby = (id) => {
    setBabyId(id);
    const k = inds.find(i => i.id === id);
    if (!k || !k.hatchDate) return;
    if (room ? roomDays.indexOf(k.hatchDate) >= 0 : (k.hatchDate >= row.e.date && k.hatchDate <= todayStr())) setDate(k.hatchDate);
  };
  const fail = (m) => { setErr(m); showToast && showToast('⚠️ ' + m); };
  const save = () => {
    if (mode === 'link' && !babyId) return fail('이을 아이를 골라 주세요');
    if (room) {
      const nm = EGG.linkBaby(row, babyId, date);
      return onDone(`🔗 ${eulreul(nm)} ${row.nth}차 알에서 나온 아이로 이었어요`);
    }
    if (mode === 'new' && name.trim() && isBadName(name.trim())) return fail('그 이름은 쓸 수 없어요');
    const r = EGG.set(layingId, egg, 'hatched', {
      date, morph: morph.trim(), babyId: mode === 'link' ? babyId : undefined,
      newBaby: mode === 'new', babyName: mode === 'new' ? name.trim() : '',
    });
    if (!r.ok) return fail(r.why);
    onDone(`🐣 알 ${egg + 1} 부화 · ${fmtDate(r.date)}` + (r.baby ? (r.linked ? ` · ${r.baby} 연결` : ` · ${r.baby} 등록`) : ''));
  };
  const dayChips = [...hatchDays.map(d => [d, `${fmtDateShort(d)} (같이 나온 날)`]),
    [todayStr(), '오늘'], [localISO(new Date(Date.now() - 86400000)), '어제']]
    .filter(([d], k, arr) => d >= row.e.date && d <= todayStr() && arr.findIndex(x => x[0] === d) === k)
    .filter(([d]) => !room || roomDays.indexOf(d) >= 0);
  const M = room ? [['link', '이미 등록된 아이']] : [['new', '새로 등록'], ['link', '이미 등록된 아이'], ['later', '나중에']];
  return (
    <div className="pe-bg" onClick={onClose} data-testid="egg-sheet">
      <div className="pe-sheet" onClick={e => e.stopPropagation()}>
        <div className="pe-head"><b>{room ? `${row.nth}차 알에서 나온 아이 잇기` : `알 ${egg + 1} 부화`}</b><button onClick={onClose} aria-label="닫기">×</button></div>
        <div className="pe-body">
          <div style={{fontSize:12, color:'var(--text3)', margin:'0 2px 8px'}}>{row.pairName} · {fmtDate(row.e.date)} 산란</div>
          <label className="pe-row"><span>부화한 날</span>
            {room && roomDays.length <= 1
              ? <b style={{fontSize:14}}>{fmtDate(date)}</b>
              : <input className="input" type="date" value={date} min={row.e.date} max={todayStr()} onChange={e => setDate(e.target.value)} data-testid="es-date" />}
          </label>
          {dayChips.length > 1 && (
            <div style={{display:'flex', gap:5, flexWrap:'wrap', margin:'-2px 0 10px'}}>
              {dayChips.map(([d, l]) => (
                <button key={d} className="chip-btn" style={{fontSize:11.5, padding:'5px 10px', ...(date === d ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                  onClick={() => setDate(d)}>{l}</button>
              ))}
            </div>
          )}
          <div className="pe-row"><span>아기</span>
            <div className="pe-seg">{M.map(([k, l]) => <button key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)} data-testid={'es-mode-' + k}>{l}</button>)}</div>
          </div>
          {mode === 'new' && (
            <>
              <label className="pe-row"><span>이름</span><input className="input" value={name} maxLength={20} placeholder={`비우면 ${autoName}`} onChange={e => setName(e.target.value)} data-testid="es-name" /></label>
              <label className="pe-row"><span>모프</span><input className="input" value={morph} placeholder="선택 — 모르면 비워 두세요" onChange={e => setMorph(e.target.value)} /></label>
            </>
          )}
          {mode === 'link' && (
            <label className="pe-row"><span>아이</span>
              <select className="input" value={babyId} onChange={e => pickBaby(e.target.value)} data-testid="es-baby">
                <option value="">골라 주세요</option>
                {cands.map(i => <option key={i.id} value={i.id}>{i.name}{i.hatchDate ? ` · ${fmtDateShort(i.hatchDate)}생` : ''}{i.damId ? ' · 부모 있음' : ''}</option>)}
              </select>
            </label>
          )}
          {mode === 'link' && babyId && (
            <div style={{fontSize:11.5, color:'var(--text3)', margin:'0 2px'}}>
              엄마 {row.momName}{row.dad ? ` · 아빠 ${row.dad.name}` : ''}로 잇고, 생일을 {fmtDate(date)}로 맞춰요.
            </div>
          )}
          {mode === 'later' && <div style={{fontSize:11.5, color:'var(--text3)', margin:'0 2px'}}>알만 부화로 적어요. 아기는 나중에 이 화면에서 이을 수 있어요.</div>}
          {err && <div style={{fontSize:12, color:'var(--danger)', margin:'6px 2px 0'}}>{err}</div>}
        </div>
        <div className="pe-foot">
          <button className="btn btn-secondary" onClick={onClose}>취소</button>
          <button className="btn btn-primary" onClick={save} data-testid="es-save">저장</button>
        </div>
      </div>
    </div>
  );
}

/* ── 클러치(알) 상세 — 알 묶음을 개체처럼 들여다보는 화면 ──
   알 사진 · 부/모 · 산란일 · 해칭 예정일, 그리고 [해칭했어요] 한 번으로 베이비 등록까지. ── */
function ClutchScreen({ layingId, navigate, showToast, refreshIndividuals, back, editEggs }) {
  // v1.9.6 프로필의 산란 기록에서 왔으면 그 프로필로 돌아갑니다
  const goBack = () => back ? navigate(back.name, back.props || {}) : navigate('home', { view: 'laying' });
  const [ver, setVer] = useState(0);
  const [hatchOpen, setHatchOpen] = useState(false);
  const [hatchEgg, setHatchEgg] = useState(null);   // v1.9.6 알마다 [부화] — 어느 알에서 나왔는지
  const [count, setCount] = useState('');
  const [hDate, setHDate] = useState(todayStr());   // 부화한 날 — 오늘 확인했다고 오늘로 잡지 않습니다
  const [dateEdit, setDateEdit] = useState(false);  // 이미 적은 부화일 고치기
  const [dateVal, setDateVal] = useState('');
  const [eggEdit, setEggEdit] = useState(!!editEggs);   // v1.9.18 오늘의 제안 [알 개수 적기]로 오면 바로 열림
  const [eggVal, setEggVal] = useState('');
  const [morph, setMorph] = useState('');           // 부화한 아이들 모프
  const [morphUnknown, setMorphUnknown] = useState(false);
  const [openEgg, setOpenEgg] = useState(null);     // 펼쳐 본 알 (몇 번째)
  const [probFor, setProbFor] = useState(null);     // 문제 사유를 고르는 중 (-1 = 남은 알 전부)
  const [moveFor, setMoveFor] = useState(null);     // 다른 알둥지로 옮길 부화 기록
  const [eggSheet, setEggSheet] = useState(null);   // v1.9.15 알 부화·아기 잇기 창 — { egg: i } 또는 { room: true }
  const [layEdit, setLayEdit] = useState(false);    // v1.9.15 산란 정보(산란일·알 개수·아빠·메모) 고치기
  const [orphanAsk, setOrphanAsk] = useState(null); // v1.9.16 부화를 거둔 뒤 남은 아기 — 같이 지울지 여쭙니다
  const [restAsk, setRestAsk] = useState(0);        // v1.9.18 알 개수를 채운 뒤 남은 알(부화 안 한 것) 수
  const fileRef = useRef(null);
  const bump = () => { setVer(v => v + 1); refreshIndividuals(); };

  const ev = DB.getEvents().find(e => e.id === layingId);
  if (!ev) return (
    <div className="screen"><div className="header"><button className="back-btn" onClick={goBack}>‹ {back ? '뒤로' : '산란기록'}</button></div>
      <div className="empty"><div className="empty-icon">🥚</div><p>기록을 찾을 수 없어요.</p></div></div>
  );

  const inds = DB.getIndividuals();
  const mom = inds.find(i => i.id === ev.individualId);
  const evs = DB.getEvents();
  const allRows = clutchRows(inds, evs);
  const row = allRows.find(r => r.e.id === layingId) || null;   // 몇 차 산란인지 등
  const hatchesHere = (row && row.hatches) || [];
  // 옮길 수 있는 곳 = 같은 엄마의 다른 산란 기록
  const otherClutches = allRows.filter(r => r.e.individualId === ev.individualId && r.e.id !== layingId);
  const mate = evs.filter(e => e.type === 'mating' && e.individualId === ev.individualId && e.date <= ev.date)
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const dadId0 = (ev.data && ev.data.sireId) || (mate && mate.data && mate.data.partnerId) || null;
  const dad = inds.find(i => i.id === dadId0) || (!dadId0 ? sireByName((ev.data && ev.data.sireName) || (mate && mate.data && mate.data.partnerName), inds) : null);
  const dadId = dad ? dad.id : dadId0;
  // v1.9.15 산란 기록에 직접 적힌 아빠 이름(sireName)도 봅니다 — 등록 안 된 남의 집 수컷이면 이것뿐입니다
  const dadName = (dad && dad.name) || (ev.data && ev.data.sireName) || (mate && mate.data && mate.data.partnerName) || '';

  const eggs = ev.data && ev.data.eggCount;
  const notes = (ev.data && ev.data.notes) || '';
  const photo = ev.data && ev.data.photo;
  const expISO = (row && row.etaISO) || hatchETA(ev.date);   // v1.9 — 학습한 부화 기간을 그대로
  const d = daysUntil(expISO);
  // 무정 여부도 clutchRows가 정한 것을 씁니다 (판정 사본을 두지 않습니다)
  const infertile = row ? row.infertile : false;
  // 부화 기록·아기는 clutchRows에서 "한 클러치에 하나씩만" 배정한 결과를 그대로 씁니다.
  // (예전엔 여기서 따로 찾느라 같은 아기가 1차·2차에 겹쳐 나왔습니다)
  const hatched = row ? row.hatched : null;
  const babies = row ? row.babies : [];

  /* 알 하나하나 — clutchRows가 정한 것을 그대로 씁니다 (목록과 답이 달라지지 않게) */
  const units = row ? row.units : eggUnitsOf(ev, { hatched, infertile });
  const nProblem = units.filter(u => u.status === 'problem').length;
  const nPending = units.filter(u => u.status === 'pending').length;
  const allDone = nPending === 0;
  const setUnits = (next, msg) => { DB.setEggUnits(ev.id, next); setProbFor(null); bump(); if (msg) showToast(msg); };
  const setUnit = (i, up, msg) => setUnits(units.map((u, k) => k === i ? { ...u, ...up } : u), msg);
  /* v1.9.15 — 알 상태는 EGG 한 곳에서 바꿉니다(부화 기록 마릿수까지 같이 맞춰집니다) */
  const eggTo = (i, status, opt, msg) => {
    const r = EGG.set(ev.id, i, status, opt);
    setProbFor(null);
    if (!r.ok) return showToast('⚠️ ' + r.why);
    bump(); showToast(msg + (r.note ? ' · ' + r.note : ''));
    if (r.orphans && r.orphans.length) setOrphanAsk(r.orphans);
  };
  const pickEggStatus = (i, k) => {
    const u = units[i];
    if (k === 'hatched') { setEggSheet({ egg: i }); return; }
    if (k === 'problem') { setProbFor(i); return; }
    if (u.status === k) return;
    if (k === 'pending') eggTo(i, 'pending', null, `알 ${i + 1}을 대기로 돌렸어요`);
    else eggTo(i, 'infertile', null, `알 ${i + 1}은 무정란으로 적었어요`);
  };

  let state = `부화까지 D-${d}`, tone = d <= 7 ? '#B3261E' : 'var(--accent2)';
  if (infertile) { state = '무정란'; tone = '#8A8177'; }
  else if (hatched && nPending === 0) { state = '부화 완료'; tone = '#2E7D46'; }
  else if (hatched && nPending > 0) { state = `일부 부화 (${nPending}개 대기)`; tone = '#C87F2F'; }
  else if (allDone && nProblem) { state = '문제로 종료'; tone = '#C87F2F'; }
  else if (allDone) { state = '종료'; tone = '#8A8177'; }
  else if (d < 0) { state = `예정일 ${-d}일 지남`; tone = '#C87F2F'; }
  else if (d === 0) { state = '오늘이 예정일'; tone = '#B3261E'; }

  const patch = (p) => { DB.updateEvent(ev.id, { data: { ...(ev.data || {}), ...p } }); bump(); };

  const onPhoto = (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    takePhoto(f, (src) => { patch({ photo: src }); showToast('📷 알 사진을 넣었어요'); });
  };

  const doHatch = () => {
    const n = parseInt(count || eggs || 1, 10);
    if (!n || n < 1) return showToast('⚠️ 몇 마리 나왔는지 알려주세요');
    const date = hDate || todayStr();
    if (date < ev.date) return showToast('⚠️ 부화일이 산란일보다 빠를 수 없어요');
    if (date > todayStr()) return showToast('⚠️ 아직 오지 않은 날짜예요');
    const all = DB.getIndividuals();
    const mo = morphUnknown ? '' : morph.trim();
    let made = 0;
    {
      const names = makeBabyNames(mom ? mom.name : '', dadName, n, all.map(i => i.name));
      const parts = mo.split(/\s*[,，、/]\s*/).filter(Boolean);   // v1.9.49 "릴리, 할리퀸"처럼 마릿수만큼 나뉘면 아기별로
      names.slice(0, n).forEach((nm, k) => {
        const m1 = n > 1 && parts.length === n ? parts[k] : mo;
        DB.addIndividual(babyWithHet({   // v1.9.68 부모 기준 헷
          name: nm, gender: 'unknown', morph: m1, morphUnknown: !m1, hatchDate: date,
          isFromCreGunseol: true, status: 'own', sireId: dadId, damId: ev.individualId,
          shareCode: newShareCode(),
        }, all));
        made++;
      });
    }
    DB.addEvent({ individualId: ev.individualId, type: 'hatching', date, data: { count: n, layingId: ev.id, morph: mo } });
    // 부화한 만큼 알을 '부화'로 표시합니다 (남은 알은 그대로 대기)
    let left = n;
    // 알마다 [부화]로 고른 알이 있으면 그 알부터 부화로 적습니다
    const first = (hatchEgg != null && units[hatchEgg] && units[hatchEgg].status === 'pending') ? hatchEgg : -1;
    if (first >= 0) left--;
    DB.setEggUnits(ev.id, units.map((u, k) => (k === first) ? { ...u, status: 'hatched', date }
      : (u.status === 'pending' && k !== first && left-- > 0) ? { ...u, status: 'hatched', date } : u));
    // 이 클러치는 부화 완료로 표시
    // (부화 예정 알림은 저장하지 않고 계산으로 만들기 때문에 따로 지울 게 없습니다)
    bump();
    showToast(made ? `🐣 ${n}마리 부화 · 베이비 ${made}마리 등록` : `🐣 ${n}마리 부화 기록`);
    navigate('home', { view: 'hatch' });
  };

  const Parent = ({ label, g, name }) => (
    <button onClick={() => g && navigate('profile', { gecko: g })}
      style={{flex:1, background:'var(--bg3)', border:'1px solid var(--border)', borderRadius:10, padding:'10px 8px',
              cursor: g ? 'pointer' : 'default', textAlign:'center'}}>
      <div style={{fontSize:11, color:'var(--text3)'}}>{label}</div>
      <div style={{fontSize:14, fontWeight:700, marginTop:2}}>
        {name ? `${g ? genderEmoji(g.gender) + ' ' : ''}${name}` : '—'}
      </div>
      {g && g.morph && <div style={{fontSize:11, color:'var(--text3)', marginTop:2}}>{g.morph}</div>}
    </button>
  );

  return (
    <div className="screen">
      <div className="header">
        <div className="header-row">
          <button className="back-btn" onClick={goBack}>‹ {back ? '뒤로' : '산란기록'}</button>
          <span style={{fontSize:13, fontWeight:700, color:tone}}>{state}</span>
        </div>
      </div>

      {eggSheet && <EggHatchSheet layingId={ev.id} egg={eggSheet.egg} room={!!eggSheet.room} showToast={showToast}
        onClose={() => setEggSheet(null)} onDone={(m) => { setEggSheet(null); bump(); showToast(m); }} />}
      {orphanAsk && (
        <div className="pe-bg" onClick={() => setOrphanAsk(null)} data-testid="orphan-ask">
          <div className="pe-sheet" onClick={e => e.stopPropagation()}>
            <div className="pe-head"><b>같이 등록된 아기도 지울까요?</b><button onClick={() => setOrphanAsk(null)} aria-label="닫기">×</button></div>
            <div className="pe-body" style={{fontSize:13, lineHeight:1.65}}>
              부화로 적을 때 함께 등록된 아이가 남아 있어요.
              <div style={{margin:'10px 0', display:'flex', flexDirection:'column', gap:6}}>
                {orphanAsk.map(b => (
                  <div key={b.id} style={{padding:'9px 12px', borderRadius:10, background:'var(--bg3)', border:'1px solid var(--border)'}}>
                    <b>{b.name}</b>
                    <span style={{color: b.logs ? 'var(--danger)' : 'var(--text3)', fontSize:12}}> · {b.logs ? `이 아이 기록 ${b.logs}건도 함께 지워져요` : '적은 기록 없음'}</span>
                  </div>
                ))}
              </div>
              <div style={{fontSize:11.5, color:'var(--text3)'}}>실제로 나온 아이라면 남겨 두세요. 지우면 되돌릴 수 없어요.</div>
            </div>
            <div className="pe-foot">
              <button className="btn btn-secondary" onClick={() => setOrphanAsk(null)} data-testid="orphan-keep">남겨두기</button>
              <button className="btn btn-danger" data-testid="orphan-del" onClick={() => {
                const n = EGG.dropBabies(orphanAsk.map(b => b.id));
                setOrphanAsk(null); bump();
                showToast(n.length ? `🗑️ ${n.join(', ')} 지웠어요` : '지울 아이가 없어요');
              }}>🗑️ 같이 지우기</button>
            </div>
          </div>
        </div>
      )}
      {layEdit && <BreedSheet kind="laying" ev={ev} showToast={showToast} onClose={() => setLayEdit(false)}
        onSaved={(m, gone) => { setLayEdit(false); showToast(m); if (gone) { refreshIndividuals(); goBack(); } else bump(); }} />}
      <div style={{padding:16}}>
        <div className="card" style={{margin:'0 0 12px', textAlign:'center'}}>
          <button onClick={() => fileRef.current && fileRef.current.click()} title="알 사진"
            style={{width:'100%', height:170, borderRadius:12, border:'1px solid var(--border)', cursor:'pointer',
                    background: photo ? `url(${photo}) center/cover` : 'var(--bg3)',
                    display:'flex', alignItems:'center', justifyContent:'center', flexDirection:'column', gap:6}}>
            {!photo && <><span style={{fontSize:46}}>🥚</span><span style={{fontSize:12, color:'var(--text3)'}}>눌러서 알 사진 넣기</span></>}
          </button>
          <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={onPhoto} />

          <div style={{fontSize:19, fontWeight:800, marginTop:12, display:'flex', alignItems:'center', justifyContent:'center', gap:8}}>
            {row && <span className="nth-chip" style={{fontSize:12}}>{row.nth}차</span>}
            <span>{eggs ? `알 ${eggs}개` : '알 (개수 미기록)'}</span>
          </div>
          <div style={{fontSize:13, color:'var(--text3)', marginTop:2}}>
            {row ? `${row.pairName} · ` : ''}{fmtDate(ev.date)} 산란
          </div>
          {notes && <div style={{fontSize:12, color:'var(--accent2)', marginTop:4}}>{notes}</div>}

          {eggEdit ? (() => {
            /* v1.9.18 — 이미 부화한 산란이라도 몇 개였는지 적습니다. 부화한 수보다 적게는 못 적게 합니다 */
            const hatchedN = units.filter(u => u.status === 'hatched').length;
            const saveEggs = (v) => {
              const n = parseInt(v || '0', 10) || 0;
              if (!n) return showToast('⚠️ 알 개수를 적어 주세요');
              if (n > 20) return showToast('⚠️ 20개까지 적을 수 있어요');
              if (n < hatchedN) return showToast(`⚠️ 이미 ${hatchedN}마리가 부화해서 ${hatchedN}개 이상이어야 해요`);
              patch({ eggCount: n }); setEggEdit(false); showToast(`🥚 알 ${n}개로 적었어요`);
              // 이미 부화가 있던 산란이면, 나머지 알은 어떻게 됐는지 바로 여쭙니다(안 그러면 '대기'로 남습니다)
              if (hatchedN && n > hatchedN) setRestAsk(n - hatchedN);
            };
            return (
              <div style={{marginTop:10}} data-testid="egg-count-edit">
                {!eggs && <div style={{fontSize:12, color:'var(--accent2)', marginBottom:7, lineHeight:1.5}}>
                  이 산란은 알 개수가 비어 있어요. 몇 개였는지 적어두면 공유 기록에도 바르게 나와요.
                  {hatchedN ? ` (부화 ${hatchedN}마리)` : ''}
                </div>}
                <div style={{display:'flex', gap:6, marginBottom:6}}>
                  {[1, 2, 3].map(k => (
                    <button key={k} className="btn btn-secondary btn-sm" style={{flex:1}} disabled={k < hatchedN}
                      data-testid={'egg-count-' + k} onClick={() => saveEggs(k)}>{k}개</button>
                  ))}
                </div>
                <div style={{display:'flex', gap:6}}>
                  <input className="input" type="number" min={Math.max(1, hatchedN)} max="20" placeholder="직접 입력" value={eggVal} autoFocus
                    onChange={e => setEggVal(e.target.value)} style={{padding:'8px 10px', fontSize:13}} />
                  <button className="btn btn-primary btn-sm" style={{width:'auto'}} onClick={() => saveEggs(eggVal)}>저장</button>
                  <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setEggEdit(false)}>취소</button>
                </div>
              </div>
            );
          })() : restAsk > 0 ? (
            <div style={{marginTop:10}} data-testid="egg-rest-ask">
              <div style={{fontSize:12.5, color:'var(--text2)', marginBottom:7}}>부화하지 않은 나머지 알 <b>{restAsk}개</b>는 어떻게 됐나요?</div>
              <div style={{display:'flex', gap:6}}>
                {[['infertile', '무정란'], ['problem', '⚠️ 문제'], ['pending', '아직 품는 중']].map(([k, l]) => (
                  <button key={k} className="btn btn-secondary btn-sm" style={{flex:1}} data-testid={'egg-rest-' + k} onClick={() => {
                    const fresh = EGG.row(ev.id);
                    if (fresh && k !== 'pending') DB.setEggUnits(ev.id, fresh.units.map(u => u.status === 'pending' ? { ...u, status: k, reason: k === 'problem' ? '기타' : '' } : u));
                    setRestAsk(0); bump();
                    showToast(k === 'pending' ? '네, 품는 중으로 둘게요' : `남은 알 ${restAsk}개를 ${k === 'infertile' ? '무정란' : '문제'}으로 적었어요`);
                  }}>{l}</button>
                ))}
              </div>
            </div>
          ) : (
            <div style={{display:'flex', gap:6, marginTop:10}}>
              <button className="btn btn-secondary btn-sm" style={{flex:1}}
                onClick={() => { setEggVal(eggs ? String(eggs) : ''); setEggEdit(true); }}>알 개수 {eggs ? '수정' : '입력'}</button>
              <button className="btn btn-secondary btn-sm" style={{flex:1}} data-testid="lay-edit"
                onClick={() => setLayEdit(true)}>✏️ 산란 정보 수정</button>
            </div>
          )}
        </div>

        <div className="card" style={{margin:'0 0 12px'}}>
          <div style={{fontSize:12, fontWeight:700, color:'var(--text2)', marginBottom:8}}>🧬 부모</div>
          <div style={{display:'flex', gap:8}}>
            <Parent label="아빠" g={dad} name={dadName} />
            <Parent label="엄마" g={mom} name={mom ? mom.name : ''} />
          </div>
        </div>

        {/* ── 알 하나하나 ──
            밖(홈·산란기록)에서는 산란 한 건이지만, 여기서는 알마다 따로 적을 수 있습니다.
            한 알은 정상, 다른 알은 곰팡이 — 같은 경우를 그대로 남기기 위한 칸입니다. */}
        <div className="card" style={{margin:'0 0 12px'}}>
          <div style={{display:'flex', alignItems:'baseline', gap:6, marginBottom:8}}>
            <span style={{fontSize:12, fontWeight:700, color:'var(--text2)'}}><DotEgg size={15} /> 알별 기록</span>
            <span style={{fontSize:11, color:'var(--text3)'}}>알마다 상태를 따로 적을 수 있어요</span>
          </div>
          {units.map((u, i) => {
            const st = EGG_STATE[u.status] || EGG_STATE.pending;
            const open = openEgg === i;
            const memo = [u.look, u.reason, u.note].filter(Boolean).join(' · ');
            return (
              <div key={i} style={{border:'1px solid var(--border)', borderRadius:10, padding:'9px 10px', marginBottom:6, background:'var(--bg3)'}}>
                <div style={{display:'flex', alignItems:'center', gap:8, cursor:'pointer'}}
                  onClick={() => { setOpenEgg(open ? null : i); setProbFor(null); }}>
                  <span style={{fontSize:13, fontWeight:700, flexShrink:0}}><DotEgg size={15} /> {i + 1}</span>
                  <span className="badge" style={{fontSize:10, flexShrink:0, background:'var(--bg2)', color:st.color, border:'1px solid var(--border)'}}>{st.label}</span>
                  <span style={{flex:1, minWidth:0, fontSize:11.5, color:'var(--text3)', textAlign:'right', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>
                    {memo || (open ? '' : '눌러서 적기')}
                  </span>
                  <span style={{fontSize:11, color:'var(--text3)', flexShrink:0}}>{open ? '▲' : '▼'}</span>
                </div>

                {open && (
                  <div style={{marginTop:9}}>
                    <div style={{fontSize:11, color:'var(--text3)', marginBottom:5}}>겉보기 상태</div>
                    <div style={{display:'flex', flexWrap:'wrap', gap:5, marginBottom:9}}>
                      {EGG_LOOKS.map(L => (
                        <button key={L} className="chip-btn"
                          style={{fontSize:11.5, padding:'5px 10px', ...(u.look === L ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                          onClick={() => setUnit(i, { look: u.look === L ? '' : L })}>{L}</button>
                      ))}
                    </div>
                    <input className="input" style={{padding:'8px 10px', fontSize:12.5}} placeholder="메모 (선택)"
                      defaultValue={u.note}
                      onBlur={e => { if (e.target.value !== u.note) setUnit(i, { note: e.target.value }); }} />

                    {probFor === i ? (
                      <div style={{marginTop:9}}>
                        <div style={{fontSize:11, color:'var(--text3)', marginBottom:5}}>어떤 문제였나요?</div>
                        <div style={{display:'flex', flexWrap:'wrap', gap:5}}>
                          {EGG_PROBLEMS.map(R => (
                            <button key={R} className="chip-btn" style={{fontSize:11.5, padding:'5px 10px'}}
                              onClick={() => eggTo(i, 'problem', { reason: R }, `알 ${i + 1} · ${R}으로 적었어요`)}>{R}</button>
                          ))}
                        </div>
                        <button className="btn btn-secondary btn-sm" style={{marginTop:7}} onClick={() => setProbFor(null)}>취소</button>
                      </div>
                    ) : (
                      /* v1.9.15 — 어느 상태에서든 네 가지 중 하나로 바로 바꿉니다.
                         (예전엔 대기 → 결과는 되는데, 결과 → '되돌리기'로 대기가 된 알을 다시 부화로 만들 길이 없었습니다) */
                      <div style={{marginTop:9}}>
                        <div style={{fontSize:11, color:'var(--text3)', marginBottom:5}}>상태 바꾸기</div>
                        <div style={{display:'flex', gap:5}} data-testid={'egg-status-' + i}>
                          {[['pending', '대기'], ['hatched', '🐣 부화'], ['infertile', '무정란'], ['problem', '⚠️ 문제']].map(([k, l]) => {
                            const on = u.status === k;
                            const c = (EGG_STATE[k] || EGG_STATE.pending).color;
                            return (
                              <button key={k} className={'btn btn-sm ' + (k === 'hatched' && !on && u.status === 'pending' ? 'btn-primary' : 'btn-secondary')}
                                data-testid={k === 'hatched' ? 'egg-hatch-' + i : 'egg-' + k + '-' + i}
                                style={{flex:1, padding:'7px 0', fontSize:12, ...(on ? {borderColor:c, color:c, fontWeight:800, background:'var(--bg2)'} : {})}}
                                onClick={() => pickEggStatus(i, k)}>{l}</button>
                            );
                          })}
                        </div>
                        {u.status !== 'pending' && (
                          <div style={{fontSize:11.5, color:st.color, fontWeight:700, marginTop:6}}>
                            지금: {st.label}{u.reason ? ` · ${u.reason}` : ''}{u.date ? ` · ${fmtDate(u.date)}` : ''}
                            {u.status === 'hatched' && <span style={{color:'var(--text3)', fontWeight:500}}> — 날짜·아기를 바꾸려면 🐣 부화를 다시 누르세요</span>}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {units.length === 1 && (
            <div style={{fontSize:11, color:'var(--text3)', marginTop:2}}>
              알 개수를 고치면 그만큼 줄이 늘어납니다.
            </div>
          )}
        </div>

        <div className="card" style={{margin:'0 0 12px'}}>
          <div className="confirm-row"><span className="confirm-key">산란일</span><span className="confirm-val">{fmtDate(ev.date)}</span></div>
          <div className="confirm-row"><span className="confirm-key">해칭 예정일</span><span className="confirm-val">{fmtDate(expISO)}</span></div>
          <div className="confirm-row"><span className="confirm-key">상태</span><span className="confirm-val" style={{color:tone, fontWeight:700}}>{state}</span></div>
        </div>

        {hatched ? (
          <div className="card" style={{margin:'0 0 12px'}}>
            <div style={{fontSize:12, fontWeight:700, color:'var(--text2)', marginBottom:8}}><HatchIcon size={14}/> 부화한 아이들</div>

            {/* 부화일 수정 — 날짜를 잘못 적었을 때 여기서 바로 고칩니다 */}
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:8, marginBottom:8}}>
              <span style={{fontSize:13, color:'var(--text3)'}}>부화일</span>
              {dateEdit ? (
                <div style={{display:'flex', gap:6, flex:1, justifyContent:'flex-end'}}>
                  <input className="input" type="date" style={{padding:'6px 8px', fontSize:13, width:'auto'}}
                    value={dateVal} min={ev.date} max={todayStr()} onChange={e => setDateVal(e.target.value)} />
                  <button className="btn btn-primary btn-sm" style={{width:'auto'}} onClick={() => {
                    if (!dateVal) return showToast('⚠️ 날짜를 골라주세요');
                    if (dateVal < ev.date) return showToast('⚠️ 부화일이 산란일보다 빠를 수 없어요');
                    if (dateVal > todayStr()) return showToast('⚠️ 아직 오지 않은 날짜예요');
                    const r = DB.moveHatchDate(ev.individualId, hatched.date, dateVal);
                    setDateEdit(false); bump();
                    showToast(r.babies ? `📅 ${fmtDate(dateVal)}로 옮겼어요 · 베이비 ${r.babies}마리 생일도 함께` : `📅 ${fmtDate(dateVal)}로 옮겼어요`);
                  }}>저장</button>
                  <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setDateEdit(false)}>취소</button>
                </div>
              ) : (
                <span style={{display:'flex', alignItems:'center', gap:8}}>
                  <span style={{fontSize:13, fontWeight:700}}>{fmtDate(hatched.date)}</span>
                  <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'4px 10px', fontSize:12}}
                    onClick={() => { setDateVal(hatched.date); setDateEdit(true); }}>수정</button>
                </span>
              )}
            </div>

            {babies.length ? babies.map(b => (
              <button key={b.id} className="option-btn" style={{textAlign:'left', width:'100%', marginBottom:6}}
                onClick={() => navigate('profile', { gecko: b })}>{genderEmoji(b.gender)} {b.name}{b.morph ? ` · ${b.morph}` : ''}</button>
            )) : <div style={{fontSize:12, color:'var(--text3)'}}>{(hatched.data && hatched.data.count) || 0}마리</div>}
            {/* v1.9.15 따로 등록해 둔 아이를 이 알둥지에서 나온 아이로 잇기 */}
            <button className="btn btn-secondary btn-sm" style={{marginTop:4}} data-testid="link-baby"
              onClick={() => {
                const r0 = EGG.row(ev.id);
                if (r0 && EGG.roomDates(r0).length) return setEggSheet({ room: true });
                const k = units.findIndex(u => u.status === 'pending');
                if (k >= 0) return setEggSheet({ egg: k });
                showToast('⚠️ 남은 알이 없어요 — 알 개수를 먼저 늘려 주세요');
              }}>🔗 이미 등록된 아이 잇기</button>
            <button className="btn btn-secondary btn-sm" style={{marginTop:4}} onClick={() => navigate('home', { view: 'hatch' })}>해칭기록으로 이동</button>
          </div>
        ) : hatchOpen ? (
          <div className="card" style={{margin:'0 0 12px'}} data-testid="hatch-form">
            <div style={{fontSize:13, fontWeight:700, marginBottom:8}}><HatchIcon size={14}/> {hatchEgg != null ? `알 ${hatchEgg + 1}에서 나왔군요! 언제 나왔나요?` : '언제, 몇 마리 나왔나요?'}</div>
            <div style={{fontSize:11, color:'var(--text3)', margin:'0 2px 4px'}}>부화한 날</div>
            <input className="input" type="date" value={hDate} min={ev.date} max={todayStr()}
              onChange={e => setHDate(e.target.value)} />
            <div style={{display:'flex', gap:6, margin:'6px 0 10px'}}>
              {[0, -1, -2, -3].map(k => {
                const dv = localISO(new Date(new Date(todayStr()).getTime() + k * 86400000));
                if (dv < ev.date) return null;
                return (
                  <button key={k} className="btn btn-secondary btn-sm" style={{flex:1, padding:'6px 0', fontSize:12,
                    borderColor: hDate === dv ? 'var(--accent)' : 'var(--border)', color: hDate === dv ? 'var(--accent)' : undefined}}
                    onClick={() => setHDate(dv)}>{k === 0 ? '오늘' : k === -1 ? '어제' : `${-k}일 전`}</button>
                );
              })}
            </div>
            <div style={{fontSize:11, color:'var(--text3)', margin:'0 2px 4px'}}>몇 마리</div>
            <input className="input" type="number" min="1" placeholder={eggs ? `기본 ${eggs}마리` : '마릿수'}
              value={count} onChange={e => setCount(e.target.value)} />

            {/* 모프 — 갓 나온 아이는 색이 안 잡혀 있으니 '아직 모르겠어요'를 눌러 비워둘 수 있습니다 */}
            <div style={{fontSize:11, color:'var(--text3)', margin:'8px 2px 4px'}}>모프</div>
            <input className="input" placeholder={parseInt(count || eggs || 1, 10) > 1 ? '같으면 하나 · 다르면 쉼표로 예) 릴리, 할리퀸' : '예) 릴리화이트'}
              value={morph} disabled={morphUnknown}
              style={morphUnknown ? {opacity:.5} : undefined}
              onChange={e => setMorph(e.target.value)} />
            <button className="btn btn-secondary btn-sm"
              style={{width:'auto', padding:'6px 12px', marginTop:6,
                      ...(morphUnknown ? {borderColor:'var(--accent)', color:'var(--accent)', fontWeight:700} : {})}}
              onClick={() => { setMorphUnknown(v => !v); setMorph(''); }}>
              {morphUnknown ? '✓ 아직 모르겠어요' : '아직 모르겠어요'}
            </button>
            <div style={{fontSize:11, color:'var(--text3)', margin:'8px 2px'}}>
              {hDate !== todayStr() ? `${fmtDate(hDate)}로 기록됩니다. ` : ''}
              베이비가 자동 등록되고 부모(아빠 {dadName || '미상'} · 엄마 {mom ? mom.name : '미상'})가 연결돼요.
            </div>
            <div style={{display:'flex', gap:6}}>
              <button className="btn btn-primary" style={{flex:1}} onClick={doHatch}>부화 기록하기</button>
              <button className="btn btn-secondary" style={{flex:1}} onClick={() => setHatchOpen(false)}>취소</button>
            </div>
          </div>
        ) : (
          <div style={{display:'flex', flexDirection:'column', gap:8}}>
            <button className="btn btn-primary" onClick={() => { setHatchEgg(null); setCount(eggs ? String(eggs) : ''); setHDate(todayStr()); setMorph(''); setMorphUnknown(false); setHatchOpen(true); }}><HatchIcon size={16}/> 해칭했어요</button>
            {nPending > 0 && (
              <button className="btn btn-secondary"
                onClick={() => setUnits(units.map(u => u.status === 'pending' ? { ...u, status: 'infertile' } : u), '무정란으로 표시했어요')}>
                무정란이었어요
              </button>
            )}
            {nPending > 0 && (probFor === -1 ? (
              <div className="card" style={{margin:0}}>
                <div style={{fontSize:12, color:'var(--text3)', marginBottom:6}}>어떤 문제였나요? <b>남은 알 {nPending}개</b>에 함께 적습니다.</div>
                <div style={{display:'flex', flexWrap:'wrap', gap:5}}>
                  {EGG_PROBLEMS.map(R => (
                    <button key={R} className="chip-btn" style={{fontSize:11.5, padding:'5px 10px'}}
                      onClick={() => setUnits(units.map(u => u.status === 'pending' ? { ...u, status: 'problem', reason: R } : u), `${euroWord(R)} 적었어요`)}>{R}</button>
                  ))}
                </div>
                <button className="btn btn-secondary btn-sm" style={{marginTop:8}} onClick={() => setProbFor(null)}>취소</button>
              </div>
            ) : (
              <button className="btn btn-secondary" onClick={() => setProbFor(-1)}>⚠️ 문제가 있었어요</button>
            ))}
            {allDone && (
              <div style={{fontSize:11.5, color:'var(--text3)', textAlign:'center'}}>
                알을 모두 정리했어요. 되돌리려면 위 알별 기록에서 눌러주세요.
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 이 알둥지에 붙어 있는 부화 기록 ──
          잘못 붙었을 때 여기서 다른 알둥지로 옮길 수 있습니다. */}
      {hatchesHere.length > 0 && (
        <div className="card" style={{margin:0}} data-testid="hatch-links">
          <div style={{fontSize:12, fontWeight:700, color:'var(--text2)', marginBottom:4}}>🐣 이 알둥지에서 나온 기록</div>
          <div style={{fontSize:11, color:'var(--text3)', marginBottom:10, lineHeight:1.6}}>
            다른 알둥지 것이 잘못 붙어 있으면 옮길 수 있어요.
          </div>
          <div style={{display:'flex', flexDirection:'column', gap:8}}>
            {hatchesHere.map(h => (
              <div key={h.id} style={{background:'var(--bg2)', border:'1px solid var(--border)', borderRadius:12, padding:'10px 12px'}}>
                <div style={{display:'flex', alignItems:'center', gap:8, flexWrap:'wrap'}}>
                  <b style={{fontSize:13}}>{fmtDateShort(h.date)}</b>
                  <span style={{fontSize:12, color:'var(--text3)'}}>{parseInt((h.data && h.data.count) || 1, 10) || 1}마리</span>
                  <span style={{flex:1}} />
                  <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'6px 10px', fontSize:11.5}}
                    data-testid={'move-' + h.id}
                    onClick={() => setMoveFor(moveFor === h.id ? null : h.id)}>
                    {moveFor === h.id ? '닫기' : '다른 알둥지로'}
                  </button>
                </div>
                {moveFor === h.id && (
                  <div style={{marginTop:10, display:'flex', flexDirection:'column', gap:6}}>
                    {otherClutches.length === 0 && (
                      <div style={{fontSize:11.5, color:'var(--text3)'}}>옮길 다른 산란 기록이 없어요.</div>
                    )}
                    {otherClutches.map(r => (
                      <button key={r.e.id} className="chip-btn" style={{textAlign:'left', fontSize:12, padding:'9px 11px'}}
                        data-testid={'move-to-' + r.e.id}
                        onClick={() => {
                          if (moveHatchTo(h.id, r.e.id)) {
                            setMoveFor(null); bump();
                            showToast(`🐣 ${r.nth}차 (${fmtDateShort(r.e.date)} 산란)로 옮겼어요`);
                          } else showToast('⚠️ 옮기지 못했어요');
                        }}>
                        {r.nth}차 · {fmtDateShort(r.e.date)} 산란 · 남은 알 {r.nPending}개
                      </button>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── 해칭기록 뷰: 베이비 목록 + 정보 수정 ── */
function HatchView({ individuals, refreshIndividuals, showToast, navigate }) {
  const [open, setOpen] = useState(null);
  const [vals, setVals] = useState({});
  const byId = {};
  individuals.forEach(i => { byId[i.id] = i; });
  const babies = individuals.filter(i => i.damId || i.sireId)
    .sort((a, b) => (b.hatchDate || '') > (a.hatchDate || '') ? 1 : -1);
  if (!babies.length) {
    return (
      <div className="empty" style={{padding:'40px 20px'}}>
        <div className="empty-icon" style={{fontSize:36, lineHeight:1}}><HatchIcon size={48}/></div>
        <p>아직 해칭 기록이 없어요.{'\n'}"2마리 부화했어"라고 기록하면 베이비가 자동 등록돼요.</p>
      </div>
    );
  }
  return (
    <div style={{paddingTop:10}}>
      {babies.map(b => (
        <div className="card" key={b.id}>
          <div style={{cursor:'pointer'}} onClick={() => {
            if (open === b.id) { setOpen(null); return; }
            setVals({ morph: b.morph || '', spots: b.spots || '', notes: b.babyNotes || '', hatchDate: b.hatchDate || '' });
            setOpen(b.id);
          }}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
              <div style={{fontSize:15, fontWeight:700}}><HatchIcon size={18}/> {b.name} {genderEmoji(b.gender)}</div>
              <div style={{fontSize:12, color:'var(--text3)'}}>{fmtDate(b.hatchDate)} {open === b.id ? '▲' : '▼'}</div>
            </div>
            <div style={{fontSize:12, color:'var(--text3)', marginTop:4}}>
              부{' '}
              {byId[b.sireId]
                ? <span style={{color:'var(--accent2)', cursor:'pointer', textDecoration:'underline'}} onClick={e => { e.stopPropagation(); navigate('profile', { gecko: byId[b.sireId] }); }}>{byId[b.sireId].name}</span>
                : '-'
              }
              {' · '}모{' '}
              {byId[b.damId]
                ? <span style={{color:'var(--accent2)', cursor:'pointer', textDecoration:'underline'}} onClick={e => { e.stopPropagation(); navigate('profile', { gecko: byId[b.damId] }); }}>{byId[b.damId].name}</span>
                : '-'
              }
              {' · '}{b.morph || '모프 미정'}{b.spots ? ` · 점: ${b.spots}` : ''}
            </div>
          </div>
          {open === b.id && (
            <div style={{marginTop:10, borderTop:'1px solid var(--border)', paddingTop:10, display:'flex', flexDirection:'column', gap:6}}>
              <div style={{fontSize:11, color:'var(--text3)', margin:'0 2px -2px'}}>부화일 (생일)</div>
              <input className="input" type="date" style={{padding:'8px 10px', fontSize:13}} max={todayStr()}
                value={vals.hatchDate} onChange={e => setVals(v => ({ ...v, hatchDate: e.target.value }))} />
              {vals.hatchDate && vals.hatchDate !== b.hatchDate && (() => {
                const sibs = individuals.filter(x => x.damId === b.damId && x.hatchDate === b.hatchDate).length;
                return (
                  <div style={{fontSize:11, color:'var(--accent2)', margin:'-2px 2px 2px'}}>
                    {fmtDate(vals.hatchDate)}로 옮깁니다{sibs > 1 ? ` · 같이 나온 ${sibs}마리와 부화 기록도 함께` : ''}
                  </div>
                );
              })()}
              <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder="모프 (예: 릴리화이트)" value={vals.morph} onChange={e => setVals(v => ({ ...v, morph: e.target.value }))} />
              <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder="점여부 (예: 꼬리점 2개 / 무점)" value={vals.spots} onChange={e => setVals(v => ({ ...v, spots: e.target.value }))} />
              <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder="특이사항" value={vals.notes} onChange={e => setVals(v => ({ ...v, notes: e.target.value }))} />
              <div style={{display:'flex', gap:6}}>
                <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => {
                  const nd = vals.hatchDate;
                  if (nd && nd > todayStr()) return showToast('⚠️ 아직 오지 않은 날짜예요');
                  DB.updateIndividual(b.id, { morph: vals.morph.trim(), spots: vals.spots.trim(), babyNotes: vals.notes.trim() });
                  let moved = null;
                  if (nd && nd !== b.hatchDate) {
                    const r = DB.moveHatchDate(b.damId, b.hatchDate, nd);
                    // 엄마 기록이 없는 아이(수동 등록 등)는 이 아이만 옮깁니다
                    if (!r.babies) DB.updateIndividual(b.id, { hatchDate: nd });
                    moved = r.babies || 1;
                  }
                  refreshIndividuals();
                  showToast(moved ? `📅 부화일을 ${fmtDate(nd)}로 옮겼어요 (${moved}마리)` : '베이비 정보 저장 완료');
                  setOpen(null);
                }}>저장</button>
                <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => navigate('profile', { gecko: b })}>프로필 보기</button>
              </div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/* 분양가 물어보기 — 분양완료로 바꿀 때와, 빠진 분양가를 채울 때 함께 씁니다 */
function SalePrompt({ gecko, onDone, onClose }) {
  const already = gecko ? salePriceOf(gecko) : 0;
  const [price, setPrice] = useState(already ? String(already / 10000) : '');
  /* v1.9.13 — 이미 적힌 입양자·분양일은 채워서 엽니다(분양가만 고치려다 지워지지 않게) */
  const prevAdopter = gecko ? adopterOf(gecko) : { name: '', phone: '' };
  const prevDate = gecko ? ((DB.getEventsFor(gecko.id).filter(e => e.type === 'distribution')
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0] || {}).date || '') : '';
  const [buyer, setBuyer] = useState(prevAdopter.name);
  const [phone, setPhone] = useState(prevAdopter.phone);
  const [date, setDate] = useState(prevDate || todayStr());
  if (!gecko) return null;
  const won = parseMoney(price);
  const phoneBad = !!phoneDigits(phone) && !phoneParts(phone);
  /* free=true 는 "무료로 보냈다"는 뜻입니다. 아직 안 적은 것과 구분해서 저장해야
     홈의 '분양가가 비어 있는 아이' 안내에 다시 잡히지 않습니다. */
  const save = (opt) => {
    const o = opt || {};
    const r = DB.recordSale(gecko.id, { won: o.free ? 0 : (won || 0), free: !!o.free,
      adopterName: buyer, adopterPhone: phone, date });
    onDone && onDone(r);
  };
  return (
    <div style={{position:'fixed', inset:0, background:'rgba(30,20,15,.72)', zIndex:210, display:'flex',
                 alignItems:'center', justifyContent:'center', padding:18}} onClick={onClose}>
      <div className="card" style={{margin:0, width:'100%', maxWidth:340, maxHeight:'88vh', overflowY:'auto'}} onClick={e => e.stopPropagation()}>
        <div style={{fontSize:15, fontWeight:800}}>🤝 {gecko.name} 분양</div>
        <div style={{fontSize:12, color:'var(--text3)', margin:'3px 0 12px'}}>얼마에 보내셨어요? 기록과 엑셀에 함께 남겨둘게요.</div>

        <div style={{fontSize:11.5, color:'var(--text3)', marginBottom:4}}>분양가 <b>(만원)</b></div>
        <input className="input" inputMode="decimal" placeholder="예) 15" value={price}
          onChange={e => setPrice(e.target.value)} autoFocus />
        <div style={{fontSize:11.5, minHeight:17, margin:'5px 2px 10px', color: won ? 'var(--accent2)' : 'var(--text3)'}}>
          {!price ? '"150000원" 처럼 원으로 적어도 됩니다'
            : won ? wonText(won) + ' 으로 적을게요'
                  : '숫자로 적어주세요 (예: 15 · 15만원 · 150000원)'}
        </div>

        <div style={{fontSize:11.5, color:'var(--text3)', marginBottom:4}}>입양자 이름 <span style={{opacity:.65}}>(선택)</span></div>
        <input className="input" data-testid="adopter-name" placeholder="예) 홍길동 · 파충류샵" value={buyer} onChange={e => setBuyer(e.target.value)} />

        <div style={{fontSize:11.5, color:'var(--text3)', margin:'10px 0 4px'}}>입양자 연락처 <span style={{opacity:.65}}>(선택)</span></div>
        <input className="input" data-testid="adopter-phone" type="tel" inputMode="tel" autoComplete="off" placeholder="예) 010-1234-5678"
          value={phone} onChange={e => setPhone(e.target.value)} onBlur={() => setPhone(formatPhone(phone))} />
        <div style={{fontSize:11, minHeight:15, margin:'4px 2px 0', color: phoneBad ? 'var(--danger)' : 'var(--text3)'}}>
          {phoneBad ? '번호를 다시 봐 주세요 (예: 010-1234-5678)' : '목록에서는 가운데 자리를 가려서 보여 드려요'}
        </div>

        <div style={{fontSize:11.5, color:'var(--text3)', margin:'10px 0 4px'}}>분양한 날</div>
        <input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} />

        <div style={{display:'flex', gap:6, marginTop:14}}>
          <button className="btn btn-primary btn-sm" style={{flex:1}} disabled={(!!price && !won) || phoneBad} onClick={() => save()}>저장</button>
          <button className="btn btn-secondary btn-sm" style={{flex:1}} disabled={phoneBad} onClick={() => save({ free: true })}>🎁 무료로 보냄</button>
        </div>
        <div style={{fontSize:11, color:'var(--text3)', margin:'7px 2px 0', lineHeight:1.5}}>
          무료로 보내셨으면 <b>무료로 보냄</b>을 눌러주세요. 목록에 <b>무료</b>로 적히고, 분양가를 채우라는 안내도 뜨지 않습니다.
        </div>
        <button className="btn btn-secondary btn-sm" style={{width:'100%', marginTop:8}} onClick={onClose}>나중에 적기</button>
      </div>
    </div>
  );
}


/* ══════════════════════════════════════════
   가계부 — [분양] · [수입지출]
   분양 목록은 v3.7까지 홈 칩에 있던 것을 그대로 옮겨온 것입니다.
   수입은 분양 기록에서 저절로 올라오고, 지출만 직접 적습니다.
   ══════════════════════════════════════════ */
function SaleSection({ individuals, navigate, showToast, refreshIndividuals }) {
  /* ★ 처음 열 때는 "내용이 있는 칸"으로 엽니다.
     예전엔 늘 분양가능으로 열려서, 내놓은 아이가 없으면 빈 화면부터 보였습니다. */
  const [saleFilter, setSaleFilter] = useState(() => {
    const has = (st) => individuals.some(i => (i.status || 'own') === st && !i.isExternal);
    return has('available') ? 'available' : has('reserved') ? 'reserved' : has('sold') ? 'sold' : 'available';
  });
  const [fillQueue, setFillQueue] = useState([]);      // 분양가 채우기 대기줄
  const [search, setSearch] = useState('');
  const sortKey = DB.getSettings().listSort || SORT_DEFAULT;
  const missingPrice = soldMissingPrice(individuals);
  const soldCount = individuals.filter(i => statusOf(i) === 'sold' && !i.isExternal).length;
  const availCount = individuals.filter(i => (i.status || 'own') === 'available' && !i.isExternal && !i.keep).length;
  const reservedCount = individuals.filter(i => (i.status || 'own') === 'reserved' && !i.isExternal).length;
  const goneCount = individuals.filter(i => statusOf(i) === 'gone' && !i.isExternal).length;
  const bySearch = list => list.filter(i =>
    i.name.toLowerCase().includes(search.toLowerCase()) ||
    (i.morph || '').toLowerCase().includes(search.toLowerCase()));
  // KEEP인 아이는 "분양가능" 목록에 올리지 않습니다 (실수로 내놓지 않게)
  const saleList = sortList(bySearch(individuals.filter(i =>
    (i.status || 'own') === saleFilter && !i.isExternal && !(saleFilter === 'available' && i.keep))), sortKey);
  const toggleFav = (g) => { DB.updateIndividual(g.id, { favorite: !g.favorite }); refreshIndividuals(); };
  return (
    <>
      <Extra part="SaleReady" navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
      <div style={{padding:'12px 16px 0'}}>
        <input className="input brand-search" placeholder=" 이름 또는 모프 검색" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {/* v1.9.14 — 좁은 화면(폴드 접힘 344px)에서 '무지개다리 1'이 두 줄로 찌그러져서, 칩은 줄바꿈 없이 다음 줄로 넘깁니다 */}
      <div style={{display:'flex', flexWrap:'wrap', gap:6, padding:'10px 16px 0'}}>
        {[['available',`분양가능${availCount ? ' ' + availCount : ''}`],['reserved',`예약중${reservedCount ? ' ' + reservedCount : ''}`],['sold',`분양완료${soldCount ? ' ' + soldCount : ''}`],
          ...(goneCount ? [['gone',`🌈 무지개다리 ${goneCount}`]] : [])].map(([k, l]) => (
          <button key={k} className="chip-btn" style={{fontSize:12, padding:'6px 11px', whiteSpace:'nowrap', ...(saleFilter === k ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
            onClick={() => setSaleFilter(k)}>{l}</button>
        ))}
      </div>

      {/* 분양가를 아직 안 적은 아이들 — 무료로 보낸 아이는 여기 잡히지 않습니다 */}
      {missingPrice.length > 0 && (
        <div style={{margin:'10px 16px 0', padding:'9px 12px', borderRadius:10, background:'var(--accent-soft)',
                     border:'1px solid var(--accent-edge)', display:'flex', alignItems:'center', gap:10, fontSize:12.5}}>
          <span style={{color:'var(--accent2)', flex:1}}>분양가를 아직 안 적은 아이 <b>{missingPrice.length}마리</b></span>
          <button className="btn btn-primary btn-sm" style={{width:'auto', padding:'6px 12px'}}
            onClick={() => setFillQueue(missingPrice.map(i => i.id))}>채우기</button>
        </div>
      )}

      <div style={{height:8}} />
      {saleFilter === 'gone' && saleList.length > 0 && (
        <div data-testid="gone-note" style={{fontSize:11.5, color:'var(--text3)', padding:'0 18px 8px', lineHeight:1.65}}>
          무지개다리를 건넜거나 잃어버린 아이들이에요. 목록·먹이·제안에서는 빠졌지만
          혈통에는 그대로 남아서 자식들의 근친 판정에 계속 쓰입니다.
        </div>
      )}
      {saleList.length === 0 ? (
        <div className="empty" style={{padding:'40px 20px'}}>
          <div className="empty-icon" style={{fontSize:36}}>🏷️</div>
          <p>이 상태의 아이가 없어요.{'\n'}프로필이나 대화에서 분양 상태를 바꿀 수 있어요.</p>
        </div>
      ) : saleList.map(gecko => (
        <div key={gecko.id}>
          {/* v1.9.13 — 분양완료 칸은 별·최근·먹이 대신 분양가·입양자를 카드 안에 보여 줍니다 */}
          {saleFilter === 'sold'
            ? <GeckoCard gecko={gecko} sold onClick={() => navigate('profile', { gecko })} />
            : saleFilter === 'gone'
            ? <GeckoCard gecko={gecko} gone onClick={() => navigate('profile', { gecko })} />
            : <GeckoCard gecko={gecko} onClick={() => navigate('profile', { gecko })} onToggleFav={toggleFav} />}
        </div>
      ))}

      {/* 빠진 분양가를 앞에서부터 하나씩 채웁니다 */}
      {fillQueue.length > 0 && (
        <SalePrompt key={fillQueue[0]}
          gecko={individuals.find(i => i.id === fillQueue[0])}
          onClose={() => setFillQueue([])}
          onDone={() => {
            const rest = fillQueue.slice(1);
            setFillQueue(rest);
            refreshIndividuals();
            if (!rest.length) showToast('🤝 분양가 정리 완료');
          }} />
      )}
    </>
  );
}

/* ── 수입지출 ── */
function MoneySection({ individuals, navigate, showToast, refreshIndividuals }) {
  const [ver, setVer] = useState(0);
  const [mk, setMk] = useState(() => monthKeyOf(todayStr()));
  const [form, setForm] = useState(null);            // {flow, category, amount, unit, date, notes, indId}
  const [confirmDel, setConfirmDel] = useState(null);
  const [openShow, setOpenShow] = useState(false);     // 이전 기록 펼치기
  const refresh = () => { setVer(v => v + 1); refreshIndividuals && refreshIndividuals(); };
  const evs = useMemo(() => DB.getEvents(), [ver, individuals]);
  const rows = useMemo(() => ledgerRows(evs, individuals), [evs, individuals]);
  /* 엑셀에서 가져온 입양가는 날짜가 없어서 '이전 기록'으로 따로 둡니다.
     달·해 칸은 이걸 빼고 계산하고, 전체 합계에는 넣습니다. */
  const openRows = rows.filter(r => r.opening);
  const liveRows = rows.filter(r => !r.opening);
  const monthRows = liveRows.filter(r => monthKeyOf(r.date) === mk);
  const yearRows = liveRows.filter(r => yearKeyOf(r.date) === mk.slice(0, 4));
  const m = ledgerSum(monthRows), y = ledgerSum(yearRows), all = ledgerSum(rows), op = ledgerSum(openRows);
  const firstDate = liveRows.length ? liveRows[liveRows.length - 1].date : '';
  const lastDate = liveRows.length ? liveRows[0].date : '';
  const byId = {}; individuals.forEach(i => { byId[i.id] = i; });
  const shiftMonth = (k) => {
    const [yy, mm] = mk.split('-').map(Number);
    const d = new Date(yy, mm - 1 + k, 1);
    setMk(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`);
  };
  const openForm = (flow) => setForm({
    flow, category: flow === 'out' ? EXPENSE_CATS[0] : INCOME_CATS[1],
    amount: '', unit: '원', date: todayStr(), notes: '', indId: '',
  });
  const amountOf = (f) => {
    const n = parseFloat(String(f.amount).replace(/,/g, ''));
    if (!isFinite(n) || n < 0) return null;
    return Math.round(n * (f.unit === '만원' ? 10000 : 1));
  };
  const saveForm = () => {
    const won = amountOf(form);
    if (won === null) return showToast('⚠️ 금액을 숫자로 적어주세요');
    DB.addEvent({
      individualId: null, type: 'ledger', date: form.date || todayStr(),
      data: { flow: form.flow, category: form.category, amount: won,
              notes: (form.notes || '').trim(), indId: form.indId || null },
    });
    setForm(null); refresh();
    showToast(form.flow === 'out' ? `💸 지출 ${wonText(won)} 기록` : `💰 수입 ${wonText(won)} 기록`);
  };
  const Money = ({ v, color }) => <b style={{color, fontSize:15}}>{Number(v).toLocaleString()}</b>;

  return (
    <div style={{padding:'12px 16px 0'}}>
      {/* 달 고르기 */}
      <div style={{display:'flex', alignItems:'center', justifyContent:'center', gap:14, marginBottom:10}}>
        <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'5px 12px'}} onClick={() => shiftMonth(-1)}>‹</button>
        <span style={{fontSize:15, fontWeight:800}}>{mk.slice(0, 4)}년 {Number(mk.slice(5, 7))}월</span>
        <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'5px 12px'}}
          disabled={mk >= monthKeyOf(todayStr())} onClick={() => shiftMonth(1)}>›</button>
      </div>

      <div className="card" style={{margin:'0 0 12px'}}>
        <div style={{display:'flex', textAlign:'center'}}>
          <div style={{flex:1}}>
            <div style={{fontSize:11, color:'var(--text3)'}}>수입</div>
            <div style={{marginTop:3}}><Money v={m.income} color="#2E7D46" /><span style={{fontSize:11, color:'var(--text3)'}}>원</span></div>
          </div>
          <div style={{flex:1, borderLeft:'1px solid var(--border)', borderRight:'1px solid var(--border)'}}>
            <div style={{fontSize:11, color:'var(--text3)'}}>지출</div>
            <div style={{marginTop:3}}><Money v={m.expense} color="var(--danger)" /><span style={{fontSize:11, color:'var(--text3)'}}>원</span></div>
          </div>
          <div style={{flex:1}}>
            <div style={{fontSize:11, color:'var(--text3)'}}>남은 것</div>
            <div style={{marginTop:3}}><Money v={m.net} color={m.net >= 0 ? 'var(--accent2)' : 'var(--danger)'} /><span style={{fontSize:11, color:'var(--text3)'}}>원</span></div>
          </div>
        </div>
        <div style={{fontSize:11.5, color:'var(--text3)', textAlign:'center', marginTop:9, paddingTop:9, borderTop:'1px solid var(--border)'}}>
          {mk.slice(0, 4)}년 누계 · 수입 {y.income.toLocaleString()} · 지출 {y.expense.toLocaleString()} ·{' '}
          <b style={{color: y.net >= 0 ? 'var(--accent2)' : 'var(--danger)'}}>{y.net.toLocaleString()}원</b>
        </div>
      </div>

      {form ? (
        <div className="card" style={{margin:'0 0 12px'}}>
          <div style={{fontSize:13, fontWeight:800, marginBottom:9}}>{form.flow === 'out' ? '💸 지출 적기' : '💰 수입 적기'}</div>

          <div style={{fontSize:11, color:'var(--text3)', marginBottom:5}}>항목</div>
          <div style={{display:'flex', flexWrap:'wrap', gap:5, marginBottom:10}}>
            {(form.flow === 'out' ? EXPENSE_CATS : INCOME_CATS).map(c => (
              <button key={c} className="chip-btn" style={{fontSize:11.5, padding:'5px 10px', ...(form.category === c ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                onClick={() => setForm(f => ({ ...f, category: c }))}>{c}</button>
            ))}
          </div>

          <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>금액</div>
          <div style={{display:'flex', gap:6}}>
            <input className="input" inputMode="decimal" placeholder="예) 30000" value={form.amount}
              onChange={e => setForm(f => ({ ...f, amount: e.target.value }))} autoFocus />
            {['원','만원'].map(u => (
              <button key={u} className="chip-btn" style={{fontSize:12, padding:'6px 11px', flexShrink:0, ...(form.unit === u ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                onClick={() => setForm(f => ({ ...f, unit: u }))}>{u}</button>
            ))}
          </div>
          <div style={{fontSize:11.5, minHeight:17, margin:'5px 2px 8px', color: amountOf(form) ? 'var(--accent2)' : 'var(--text3)'}}>
            {form.amount ? (amountOf(form) !== null ? wonText(amountOf(form)) + ' 으로 적을게요' : '숫자로 적어주세요') : ' '}
          </div>

          <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>날짜</div>
          <input className="input" type="date" value={form.date} onChange={e => setForm(f => ({ ...f, date: e.target.value }))} />

          <div style={{fontSize:11, color:'var(--text3)', margin:'10px 0 4px'}}>메모 <span style={{opacity:.65}}>(선택)</span></div>
          <input className="input" placeholder="예) 판게아 2봉" value={form.notes}
            onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />

          {form.flow === 'out' && (
            <>
              <div style={{fontSize:11, color:'var(--text3)', margin:'10px 0 4px'}}>
                어느 아이에게 쓴 돈인가요? <span style={{opacity:.65}}>(선택 · 개체 손익 계산에 씁니다)</span>
              </div>
              <select className="input" value={form.indId} onChange={e => setForm(f => ({ ...f, indId: e.target.value }))}>
                <option value="">— 특정 아이 아님 —</option>
                {individuals.filter(i => !i.isExternal).map(i => <option key={i.id} value={i.id}>{i.name}</option>)}
              </select>
            </>
          )}

          <div style={{display:'flex', gap:6, marginTop:13}}>
            <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={saveForm}>저장</button>
            <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setForm(null)}>취소</button>
          </div>
        </div>
      ) : (
        <div style={{display:'flex', gap:6, marginBottom:12}}>
          <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => openForm('out')}>＋ 지출</button>
          <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => openForm('in')}>＋ 수입</button>
        </div>
      )}

      {monthRows.length === 0 ? (
        <div className="empty" style={{padding:'34px 20px'}}>
          <div className="empty-icon" style={{fontSize:36}}>💰</div>
          <p>이 달에는 오간 돈이 없어요.{'\n'}분양가를 적으면 수입은 저절로 올라옵니다.</p>
        </div>
      ) : monthRows.map(r => {
        const isIn = r.flow === 'in';
        const ind = r.indId ? byId[r.indId] : null;
        return (
          <div key={r.id} className="card" style={{margin:'0 0 8px', padding:'11px 13px'}}>
            <div style={{display:'flex', alignItems:'center', gap:9}}>
              <span style={{fontSize:17}}>{isIn ? '💰' : '💸'}</span>
              <div style={{flex:1, minWidth:0}}>
                <div style={{fontSize:13.5, fontWeight:700, display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
                  <span>{r.category}</span>
                  {r.auto && <span className="badge" style={{fontSize:9.5, background:'var(--bg3)', color:'var(--text3)', border:'1px solid var(--border)'}}>자동</span>}
                </div>
                <div style={{fontSize:11.5, color:'var(--text3)', marginTop:2, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>
                  {fmtDate(r.date)}{r.label ? ' · ' + r.label : ''}{ind && !r.auto ? ' · ' + ind.name : ''}
                </div>
              </div>
              <div style={{fontSize:13.5, fontWeight:800, color: isIn ? '#2E7D46' : 'var(--danger)', flexShrink:0}}>
                {isIn ? '+' : '−'}{Number(r.amount).toLocaleString()}
              </div>
              {!r.auto && (
                <button onClick={() => setConfirmDel(confirmDel === r.id ? null : r.id)}
                  style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)', flexShrink:0}}>🗑️</button>
              )}
              {r.auto && ind && (
                <button onClick={() => navigate('profile', { gecko: ind })}
                  style={{background:'none', border:'none', cursor:'pointer', color:'var(--text3)', flexShrink:0}}>
                  <BrandIcon name="next" size={16}/>
                </button>
              )}
            </div>
            {confirmDel === r.id && (
              <div style={{marginTop:8}}>
                <div style={{fontSize:12, color:'var(--danger)', marginBottom:6}}>이 기록을 지울까요?</div>
                <div style={{display:'flex', gap:6}}>
                  <button className="btn btn-danger btn-sm" style={{flex:1}}
                    onClick={() => { DB.deleteEvent(r.ref); setConfirmDel(null); refresh(); showToast('가계부에서 지웠어요'); }}>삭제</button>
                  <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setConfirmDel(null)}>취소</button>
                </div>
              </div>
            )}
          </div>
        );
      })}

      {/* ── 전체 기간 합계 — 한눈에 얼마 벌고 얼마 썼는지 ── */}
      <div className="card" style={{margin:'14px 0 0', background:'var(--accent-soft)', border:'1px solid var(--accent-edge)'}}>
        <div style={{fontSize:12.5, fontWeight:800, color:'var(--accent2)', marginBottom:2}}>📊 전체 합계</div>
        <div style={{fontSize:11, color:'var(--text3)', marginBottom:10}}>
          {rows.length ? `기록 ${all.count}건${firstDate ? ` · ${fmtDate(firstDate)} ~ ${fmtDate(lastDate)}` : ''}` : '아직 기록이 없어요'}
          {op.count > 0 && ` · 이전 기록 ${op.count}건 포함`}
        </div>
        <div className="confirm-row">
          <span className="confirm-key">총 수입</span>
          <span className="confirm-val" style={{color:'#2E7D46', fontWeight:800}}>{all.income.toLocaleString()}원</span>
        </div>
        <div className="confirm-row">
          <span className="confirm-key">총 지출</span>
          <span className="confirm-val" style={{color:'var(--danger)', fontWeight:800}}>{all.expense.toLocaleString()}원</span>
        </div>
        <div className="confirm-row">
          <span className="confirm-key" style={{fontWeight:800}}>순익</span>
          <span className="confirm-val" style={{fontSize:16, fontWeight:800, color: all.net >= 0 ? 'var(--accent2)' : 'var(--danger)'}}>
            {all.net >= 0 ? '+' : ''}{all.net.toLocaleString()}원
          </span>
        </div>

        {/* 엑셀에서 가져온 입양가 — 날짜가 없어 달·해 칸에는 안 넣고 여기에 모아둡니다 */}
        {op.count > 0 && (
          <div style={{marginTop:10, paddingTop:10, borderTop:'1px solid var(--accent-edge)'}}>
            <button onClick={() => setOpenShow(v => !v)}
              style={{background:'none', border:'none', padding:0, cursor:'pointer', fontSize:11.5,
                      color:'var(--accent2)', fontWeight:700, textAlign:'left', width:'100%'}}>
              📦 이전 기록 · 입양가 {op.count}건 {op.expense.toLocaleString()}원 {openShow ? '▲' : '▼'}
            </button>
            <div style={{fontSize:11, color:'var(--text3)', marginTop:5, lineHeight:1.5}}>
              엑셀에서 가져온 아이들의 입양가예요. 산 날짜가 없어서 달·해 칸에는 넣지 않고 여기서만 셉니다.
            </div>
            {openShow && (
              <div style={{marginTop:8}}>
                {openRows.map(r => (
                  <div key={r.id} style={{display:'flex', alignItems:'center', gap:8, padding:'6px 0',
                                          borderTop:'1px solid var(--border)', fontSize:12}}>
                    <span style={{flex:1, minWidth:0, overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap'}}>{r.label}</span>
                    <span style={{color:'var(--danger)', fontWeight:700, flexShrink:0}}>−{r.amount.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <div style={{fontSize:11, color:'var(--text3)', lineHeight:1.6, margin:'12px 2px 0'}}>
        · 분양 수입은 <b>분양가를 적는 순간</b> 여기에 저절로 올라옵니다. 따로 또 적지 않으셔도 됩니다.<br />
        · 개체 구입비를 그 아이에게 연결해 두면, 프로필에서 <b>그 아이의 손익</b>이 보입니다.<br />
        · 대화로 "사료 3만원 샀어"처럼 말씀하셔도 여기에 들어옵니다.<br />
        · 메모에 <b>입양가 30만원</b>처럼 적힌 아이는 <b>개체 구입 지출</b>로 저절로 잡힙니다.
      </div>
      <div style={{height:16}} />
    </div>
  );
}

function LedgerScreen({ individuals, navigate, showToast, refreshIndividuals }) {
  const [seg, setSeg] = useState('sale');
  return (
    <div className="screen">
      <div className="header">
        <div className="header-row">
          <div style={{minWidth:0}}>
            <h1>가계부</h1>
            <div className="header-sub">🏷️ 분양과 오가는 돈을 한자리에서</div>
          </div>
          <GearBtn navigate={navigate} />
        </div>
      </div>

      <div style={{display:'flex', gap:6, padding:'12px 16px 0'}}>
        {[['sale','🏷️ 분양'],['money','💰 수입지출']].map(([k, l]) => (
          <button key={k} className="chip-btn" style={{flex:1, fontSize:13, padding:'8px 0', textAlign:'center',
            ...(seg === k ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
            onClick={() => setSeg(k)}>{l}</button>
        ))}
      </div>

      {seg === 'sale'
        ? <SaleSection individuals={individuals} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />
        : <MoneySection individuals={individuals} navigate={navigate} showToast={showToast} refreshIndividuals={refreshIndividuals} />}

      <div style={{height:16}} />
    </div>
  );
}

function GeckoCard({ gecko, onClick, onToggleFav, sold, gone }) {
  const events = DB.getEventsFor(gecko.id);
  const lastEvent = [...events].sort((a,b) => b.createdAt > a.createdAt ? 1 : -1)[0];
  const lastFeed = events.filter(e => e.type === 'feeding')
    .sort((a,b) => (b.date + (b.createdAt || '')) > (a.date + (a.createdAt || '')) ? 1 : -1)[0];
  const feedDays = lastFeed ? Math.floor((new Date(todayStr()) - new Date(lastFeed.date)) / 86400000) : null;
  const stKey = gecko.status || 'own';
  const st = STATUS[stKey] || STATUS.own;
  const av = avatarSrc(gecko, events);
  return (
    <div className="gecko-card" onClick={onClick}>
      <div className="gecko-avatar"
        style={av ? {backgroundImage:`url(${av})`, backgroundSize:'cover', backgroundPosition:'center'}
                  : null}>{av ? '' : <DotGecko size={26} />}</div>
      <div className="gecko-info">
        <div style={{display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
          <div className="gecko-name">{gecko.name} <GenderTag g={gecko.gender} size={14} /></div>
          {gecko.keep && <span className="badge badge-keep" style={{fontSize:10}}>KEEP</span>}
          {isMine(gecko) && <span className="badge badge-gold" style={{fontSize:10}}>MY</span>}
          {gecko.isExternal && <span className="badge badge-blue" style={{fontSize:10}}>외부</span>}
          {stKey !== 'own' && (
            <span className="badge" style={{fontSize:10, background:'var(--bg3)', color:st.color, border:'1px solid var(--border)'}}>{gone ? goneBadge(gecko) : st.label}</span>
          )}
        </div>
        {/* 모프 / 생일 / 최근기록을 한 줄씩 — 없는 항목도 칸은 그대로 비워 둡니다 */}
        <div className="gecko-line">
          <span className={`gender-dot ${gecko.gender}`}></span>
          {gecko.morph || (gecko.morphUnknown ? ' ' : '모프 미등록')}
        </div>
        {sold ? (
          /* v1.9.13 분양완료 카드 — 해칭일(있을 때만) · 분양가 · 입양자. 별·최근·먹이는 보이지 않습니다 */
          <>
            {gecko.hatchDate && <div className="gecko-line">🎂 {fmtDate(gecko.hatchDate)}</div>}
            <div className="gecko-line" data-testid="sold-price"
              style={{color: (salePriceOf(gecko) > 0 || saleIsFree(gecko)) ? 'var(--accent2)' : 'var(--text3)'}}>{soldPriceLine(gecko)}</div>
            <div className="gecko-line" data-testid="sold-adopter">{adopterLine(gecko)}</div>
          </>
        ) : gone ? (
          /* v1.9.14 무지개다리 카드 — 해칭일(있을 때만) · 떠난 날. 별·최근·먹이는 보이지 않습니다 */
          <>
            {gecko.hatchDate && <div className="gecko-line">🎂 {fmtDate(gecko.hatchDate)}</div>}
            <div className="gecko-line" data-testid="gone-day" style={{color:'var(--text2)'}}>{goneDayLine(gecko)}</div>
          </>
        ) : (<>
        <div className="gecko-line">
          {gecko.hatchDate ? `🎂 ${fmtDate(gecko.hatchDate)}` : ' '}
        </div>
        {/* ★ 이 줄에서 제일 중요한 건 밥 정보입니다. 좁은 화면(폴드 접힘 344px)에서
            "최근"이 자리를 다 먹고 밥 쪽이 통째로 잘려 나갔습니다. 이제 최근 쪽이 먼저 줄어듭니다. */}
        <div className="gecko-line" style={{display:'flex', gap:8}}>
          {lastEvent
            ? <span style={{minWidth:0, overflow:'hidden', textOverflow:'ellipsis'}}>최근: {EVENT_TYPES.find(e=>e.key===lastEvent.type)?.emoji} {fmtDateShort(lastEvent.date)}</span>
            : <span>{' '}</span>}
          {feedDays !== null && (
            <span style={{flexShrink:0, color: feedDays >= 3 ? 'var(--warning)' : 'var(--text3)', fontWeight: feedDays >= 3 ? 700 : 400}}>
              🍽️ {feedDays === 0 ? '오늘 먹음' : `${feedDays}일 전`}{feedDays >= 3 ? ' ⚠️' : ''}
            </span>
          )}
        </div>
        </>)}
      </div>
      {onToggleFav && !sold && !gone && (
        <button
          onClick={(e) => { e.stopPropagation(); onToggleFav(gecko); }}
          aria-label="즐겨찾기"
          style={{background:'none', border:'none', cursor:'pointer', fontSize:20, lineHeight:1, padding:'8px 7px',
                  minWidth:38, minHeight:38, display:'flex', alignItems:'center', justifyContent:'center',
                  color: gecko.favorite ? 'var(--gold)' : 'var(--text3)'}}>
          {gecko.favorite ? '⭐' : '☆'}
        </button>
      )}
      <BrandIcon name="next" size={16}/>
    </div>
  );
}

function WeightChart({ events, name }) {
  const gs = events.filter(e => e.type === 'growth' && e.data && e.data.weight)
    .sort((a, b) => (a.date + (a.createdAt || '')) > (b.date + (b.createdAt || '')) ? 1 : -1);
  /* v1.9.11 — 그래프가 있다는 걸 모르셨습니다. 몸무게가 두 번 미만이면 자리만 보여 드리고 적는 법을 알려 드립니다 */
  if (gs.length < 2) return (
    <div style={{padding:'0 16px 10px'}}>
      <div className="card" style={{margin:0, padding:'11px 14px'}} data-testid="weight-empty">
        <div style={{fontSize:13, fontWeight:700, color:'var(--text2)'}}>📈 몸무게 그래프</div>
        <div style={{fontSize:11.5, color:'var(--text3)', marginTop:4, lineHeight:1.6}}>
          {gs.length ? `지금 ${gs[0].data.weight}g 한 번 적혀 있어요. 한 번 더 재서 적으면 그래프가 그려져요.`
                     : `몸무게를 두 번 이상 적으면 여기에 그래프가 그려져요.`}
          <br/>예) "{name || '크한이'} 45g"
        </div>
      </div>
    </div>
  );
  const W = 340, H = 150, P = 30;
  const ws = gs.map(g => parseFloat(g.data.weight));
  const min = Math.min(...ws), max = Math.max(...ws);
  const span = (max - min) || 1;
  const x = i => P + (W - P * 2) * (i / (gs.length - 1));
  const y = w => H - P - (H - P * 2) * ((w - min) / span);
  const pts = ws.map((w, i) => `${x(i)},${y(w)}`).join(' ');
  const diff = ws[ws.length - 1] - ws[0];
  return (
    <div style={{padding:'0 16px 12px'}}>
      <div className="card" style={{margin:0}}>
        <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:6}}>
          <div style={{fontSize:13, fontWeight:700, color:'var(--text2)'}}>📈 몸무게 변화</div>
          <div style={{fontSize:12, color: diff >= 0 ? '#2E7D46' : 'var(--danger)', fontWeight:700}}>
            {diff >= 0 ? '+' : ''}{diff.toFixed(1).replace(/\.0$/, '')}g
          </div>
        </div>
        <svg viewBox={`0 0 ${W} ${H}`} style={{width:'100%', height:'auto', display:'block'}}>
          <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke="var(--border)" strokeWidth="1" />
          <polyline points={pts} fill="none" stroke="var(--accent)" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
          {ws.map((w, i) => (
            <g key={i}>
              <circle cx={x(i)} cy={y(w)} r="3.5" fill="var(--accent)" />
              {(gs.length <= 8 || i === 0 || i === gs.length - 1) && (
                <text x={x(i)} y={y(w) - 8} textAnchor="middle" fontSize="10" fill="var(--text2)">{w}g</text>
              )}
            </g>
          ))}
          <text x={x(0)} y={H - 8} textAnchor="start" fontSize="9" fill="var(--text3)">{gs[0].date.slice(5).replace('-', '/')}</text>
          <text x={x(gs.length - 1)} y={H - 8} textAnchor="end" fontSize="9" fill="var(--text3)">{gs[gs.length - 1].date.slice(5).replace('-', '/')}</text>
        </svg>
      </div>
    </div>
  );
}

/* ★ 혈통 칩에는 성별을 보이지 않습니다(v1.7). 아직 성별이 안 잡힌 아이가 물음표로 나와
   혈통 칸이 물음표 밭이 되는 걸 막기 위해서입니다. 성별은 각 아이 프로필에서 봅니다. */
function PedigreeCard({ gecko, navigate }) {
  const all = DB.getIndividuals();
  const sire = all.find(i => i.id === gecko.sireId);
  const dam = all.find(i => i.id === gecko.damId);
  const kids = all.filter(i => i.sireId === gecko.id || i.damId === gecko.id);
  /* v1.9.69 떠난(🌈) 형제는 어차피 붙일 수 없어 칩에서 뺍니다 — 근친 판정은 그대로 이 아이들을 통해 계속합니다 (대표님 2026-11-24) */
  const alive = (x) => statusOf(x) !== 'gone';
  const mates = littermatesOf(gecko, all).filter(alive);        // 같은 클러치에서 나온 아이들
  const halves = halfSibsOf(gecko, all).map(h => ({ ...h, list: h.list.filter(alive) })).filter(h => h.list.length);   // v1.9.64 한쪽 부모만 같은 아이들
  if (!sire && !dam && !kids.length && !mates.length && !halves.length) return null;
  return (
    <div style={{padding:'0 16px 12px'}}>
      <div className="card" style={{margin:0}}>
        <div style={{fontSize:13, fontWeight:700, color:'var(--text2)', marginBottom:8}}>🧬 혈통</div>
        {[sire, dam, ...mates, ...kids, ...halves.flatMap(h => h.list)].some(x => x && isAway(x)) && (
          <div style={{fontSize:11, color:'var(--text3)', marginBottom:8, lineHeight:1.6}}>
            분양 갔거나 떠난 아이도 혈통에는 그대로 남습니다.
            {'\n'}근친 판정은 이 아이들을 통해 계속 이루어져요.
          </div>
        )}
        {(sire || dam) && (
          <div style={{display:'flex', flexWrap:'wrap', gap:6}}>
            {sire && <button className="chip-btn" onClick={() => navigate('profile', { gecko: sire })}>부 {sire.name}{awayTag(sire)}</button>}
            {dam && <button className="chip-btn" onClick={() => navigate('profile', { gecko: dam })}>모 {dam.name}{awayTag(dam)}</button>}
          </div>
        )}
        {mates.length > 0 && (
          <div style={{marginTop: (sire || dam) ? 10 : 0}}>
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>
              동배 (같은 클러치) {mates.length}마리 — 서로 붙이면 안 돼요
            </div>
            <div style={{display:'flex', flexWrap:'wrap', gap:6}}>
              {mates.map(m => (
                <button key={m.id} className="chip-btn" onClick={() => navigate('profile', { gecko: m })}>{m.name}{awayTag(m)}</button>
              ))}
            </div>
          </div>
        )}
        {halves.map(h => (
          <div key={h.role} data-testid="half-sibs" style={{marginTop: (sire || dam || mates.length) ? 10 : 0}}>
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>
              반동배 ({h.role === 'sire' ? '아빠' : '엄마'}{h.parent ? ` ${h.parent.name}` : ''}{h.parent ? (/[가-힣]$/.test(h.parent.name) && ((h.parent.name.charCodeAt(h.parent.name.length - 1) - 0xAC00) % 28) ? '이' : '가') : '가'} 같아요) {h.list.length}마리 — 서로 붙이면 안 돼요
            </div>
            <div style={{display:'flex', flexWrap:'wrap', gap:6}}>
              {h.list.map(m => (
                <button key={m.id} className="chip-btn" onClick={() => navigate('profile', { gecko: m })}>{m.name}{awayTag(m)}</button>
              ))}
            </div>
          </div>
        ))}
        {kids.length > 0 && (
          <div style={{marginTop: (sire || dam || mates.length || halves.length) ? 10 : 0}}>
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>자식 {kids.length}마리</div>
            <div style={{display:'flex', flexWrap:'wrap', gap:6}}>
              {kids.map(k => (
                <button key={k.id} className="chip-btn" onClick={() => navigate('profile', { gecko: k })}>{k.name}{awayTag(k)}</button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}


/* 혈통 칩에 붙는 작은 꼬리표 — 지금 내 손에 없는 아이임을 알려줍니다 */
function awayTag(i) {
  const w = whereNow(i);
  if (!w) return '';
  const mark = statusOf(i) === 'gone' ? '🌈 ' : statusOf(i) === 'sold' ? '🤝 ' : '';
  return ` · ${mark}${w}`;
}

/* ══════════════════════════════════════════
   단일 💬 대화형 등록/기록 화면
   — 이름·기록을 한 문장으로 말하면 알아서 분배
   ══════════════════════════════════════════ */
function SmartChatScreen({ navigate, showToast, refreshIndividuals, presetGecko }) {
  const geckoRef = useRef(presetGecko || null);      // 현재 대화 대상
  const heldRef = useRef([]);                        // 대상 미정으로 보류된 기록
  const heldMorphRef = useRef(null);                 // 대상 미정 모프
  const heldGenderRef = useRef(null);               // 대상 미정 성별
  const heldExternalRef = useRef(false);             // 외부 개체 등록 플래그
  const heldProfileRef = useRef(null);               // v1.9.10 새 아이 등록 뒤에 적을 입양처·입양가·점
  const pendingNameRef = useRef(null);               // 새 이름 등록 확인 대기
  const hatchAskRef = useRef(null);                  // v1.9.19 부화 마릿수 답 대기 ("2마리"라고 적으셔도 됩니다)
  const layAskRef = useRef(null);                    // v1.9.19 알 개수 답 대기 (칩 대신 "2개"라고 적으셔도 됩니다)
  const mfRef = useRef(false);                       // v1.9.34 모프누락명령 진행 중 (extras.min.js morphFill)
  const cmdRef = useRef(null);                       // v1.9.50 무게체크명령 등 진행 중인 명령 이름
  const fuRef = useRef(false);                       // v1.9.39 이어 묻기 진행 중 (extras.min.js followUp)
  const pendingRetargetRef = useRef(null);           // 등록 후 옮길 기록 (주인 정정 대기)
  const pendingBabyRef = useRef(null);               // 해칭 베이비 이름 답변 대기
  const pendingRef = useRef([]);                     // 담긴 기록 (ref 미러)

  const [geckoName, setGeckoName] = useState(presetGecko ? presetGecko.name : null);
  const [messages, setMessages] = useState(() => [{
    role: 'bot',
    text: presetGecko
      ? `${presetGecko.name} 이야기 들려주세요 🦎\n"12그램" · "크순이랑 메이팅" · "알 2개 산란" · "모프는 초초야"처럼 편하게 말씀하시면 제가 알아서 정리할게요.\n궁금한 건 물어보셔도 돼요 — "생일 언제야?" · "최근 기록 보여줘"\n사진은 📷 버튼, 다 끝나면 "저장"이라고 해주세요.`
      : chatHello()
  }]);
  const [pending, setPending] = useState([]);
  const [input, setInput] = useState('');
  const [phase, setPhase] = useState('chat');        // 'chat' | 'confirm'
  const [layingReminder, setLayingReminder] = useState(true);
  const fileRef = useRef(null);
  const endRef = useRef(null);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages, phase]);

  const addMsg = (m) => setMessages(ms => [...ms, m]);
  const bot = (text, chips) => addMsg({ role: 'bot', text, chips });
  /* v1.9.6 — 못 알아들은 답은 missBot 으로. 두 번 연속이면 "직접 고칠게요" 탈출구를 붙입니다
     (제보: 대화로만 고치다 보니 같은 오류가 되풀이되면 빠져나갈 길이 없었음). 알아들으면 0 으로 되돌립니다. */
  const missRef = useRef(0);
  const missBot = (text, chips, who) => {
    missRef.current += 1;
    const t = who || geckoRef.current;
    const esc = missRef.current >= 2 && t && t.id;
    bot(esc ? text + '\n\n말로 잘 안 되면 직접 고치실 수도 있어요.' : text,
      [...(chips || []), ...(esc ? [{ label: '✏️ 직접 고칠게요', kind: 'go-edit', value: { id: t.id } }] : [])]);
  };
  const updatePending = (fn) => { pendingRef.current = fn(pendingRef.current); setPending(pendingRef.current); };

  const setTarget = (ind) => { geckoRef.current = ind; setGeckoName(ind ? ind.name : null); };

  /* ── 담기 + 요약 응답 ── */
  /* v1.9.39 이어 묻기 — 분양(얼마·누구) · 입양(얼마·어디서) · 부화(모프). 담아 둔 기록은 그 자리에서 채웁니다 */
  const fuCtx = () => ({ bot, refreshIndividuals, patch: (f, d) => { f.data = { ...f.data, ...d }; updatePending(l => [...l]); } });
  const follow = (job) => loadExtras().then(X => { fuRef.current = X.followUp(null, job, fuCtx()) === true; }).catch(() => {});
  const pushPending = (fs, target, extraLine) => {
    if (!fs.length) return;
    missRef.current = 0;
    updatePending(p => [...p, ...fs]);
    const lines = fs.map(f => '· ' + factLabel(f)).join('\n');
    const head = extraLine ? extraLine + '\n\n' : '';
    bot(`${head}${target.name} ${pickOpener()}\n${lines}\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.`, [
      { label: '💾 이제 저장할래', kind: 'save' },
    ]);
    if (fs.some(f => f.type === 'distribution' || f.type === 'hatching')) follow({ facts: fs });
  };

  /* ── 몇 마리 나왔는지 여쭤봅니다 ──
     마릿수를 알아야 베이비가 실제로 등록됩니다(예전엔 0마리로 담겨 해칭 목록이 비었습니다). */
  const askHatchCount = (fact, eggs, rest, target) => {
    if (rest && rest.length) pushPending(rest, target);
    /* 남은 알보다 많은 숫자는 보여드리지 않습니다 (알 2개짜리에 3마리를 고를 일은 없으니까요).
       다만 옛 기록처럼 알 개수를 모르는 경우가 있어 최소 2까지는 열어둡니다. */
    const max = Math.max(2, Math.min(4, eggs || 2));
    const chips = [];
    for (let n = 1; n <= max; n++) chips.push({ label: `🐣 ${n}마리`, kind: 'hatch-count', value: { fact, count: n } });
    chips.push({ label: '아직 안 나왔어요', kind: 'memo-skip' });
    hatchAskRef.current = { fact, max: Math.max(max, eggs || 0) };
    bot(`축하드려요! 🐣 몇 마리가 나왔나요?\n마릿수를 알려주시면 아기들을 바로 등록해둘게요.`, chips);
  };

  /* ── v1.9.19 알 몇 개 낳았는지 여쭙니다 (부화 마릿수를 묻는 askHatchCount 와 같은 모양) ── */
  const askLayCount = (fact, rest, target, head) => {
    if (rest && rest.length) pushPending(rest, target, head);
    const chips = [1, 2, 3].map(n => ({ label: `🥚 ${n}개`, kind: 'lay-count', value: { fact, count: n } }));
    chips.push({ label: '아직 몰라요', kind: 'lay-count', value: { fact, count: 0 } });
    layAskRef.current = fact;
    bot(`${target.name} 알을 낳았군요! 🥚 몇 개 낳았나요?\n개수를 적어두면 부화·공유 기록이 정확해져요.`, chips);
  };

  /* ── 알별 결과 적용 ── 한 곳에서만 고칩니다(직접 말했을 때·어느 산란인지 고르셨을 때 공용)
     v1.9.15 — 화면과 같은 EGG.set 을 씁니다. 부화로 바꾸면 부화 기록 마릿수도, 대기로 돌리면 그만큼 줄어듭니다. */
  const applyEggFix = (layingId, ef, hatchDate) => {
    const row = EGG.row(layingId);
    if (!row) { missBot('그 산란 기록을 못 찾았어요 🥚'); return; }
    const idx = [];
    if (ef.index >= 1) { if (row.units[ef.index - 1]) idx.push(ef.index - 1); }
    else if (ef.index === 0) { const i = row.units.findIndex(u => u.status === 'pending'); if (i >= 0) idx.push(i); }
    else row.units.forEach((u, i) => { if (u.status === 'pending' && ef.status !== 'pending') idx.push(i); });
    if (!idx.length) {
      bot(`고칠 알을 못 찾았어요 🥚\n${row.nth}차 산란에 알이 ${row.units.length}개 있어요. "2번 알"처럼 짚어주시겠어요?`);
      return;
    }
    const d = hatchDate || (row.hatches.length ? row.hatches[row.hatches.length - 1].date : '') || todayStr();
    const notes = [];
    const done = [];
    const orphans = [];
    for (const i of idx) {
      const r = EGG.set(layingId, i, ef.status, ef.status === 'hatched' ? { date: d } : { reason: ef.reason || '' });
      if (!r.ok) { bot('⚠️ ' + r.why); refreshIndividuals(); return; }
      if (r.note) notes.push(r.note);
      (r.orphans || []).forEach(b => { if (!orphans.some(x => x.id === b.id)) orphans.push(b); });
      done.push(i + 1);
    }
    refreshIndividuals();
    missRef.current = 0;
    const label = ef.status === 'infertile' ? '무정란' : ef.status === 'pending' ? '대기'
      : ef.status === 'hatched' ? '부화' : (ef.reason || '문제');
    const after = EGG.row(layingId) || row;
    const head = `🥚 ${row.pairName} ${row.nth}차 산란 · 알 ${done.join('·')}번을 ${euroWord(label)} 적었어요`
      + (ef.status === 'hatched' ? ` (${fmtDate(d)})` : '') + '.'
      + (notes.length ? '\n' + [...new Set(notes)].join(' · ') : '')
      + `\n지금 상태: ${after.state}`;
    if (ef.status === 'hatched') {
      bot(head + `\n\n아기도 등록할까요? 이미 등록된 아이라면 "크롱은 ${row.momName} ${row.nth}차 알에서 나왔어"처럼 말씀해 주세요.`, [
        { label: `🐣 아기 ${done.length}마리 등록`, kind: 'egg-baby-new', value: { layingId, date: d, n: done.length } },
        { label: '괜찮아요', kind: 'memo-skip' },
      ]);
      return;
    }
    /* v1.9.16 — 부화를 거뒀더니 그때 등록된 아기가 남으면, 같이 지울지 여쭙니다(말없이 지우지 않습니다) */
    if (orphans.length) {
      const nm = orphans.map(b => b.name).join(', ');
      const logs = orphans.reduce((a, b) => a + b.logs, 0);
      bot(head + `\n\n그때 함께 등록된 ${iga(nm)} 남아 있어요. 같이 지울까요?` + (logs ? `\n(그 아이 기록 ${logs}건도 함께 지워져요)` : ''), [
        { label: `🗑️ ${nm}도 지우기`, kind: 'drop-baby', value: { ids: orphans.map(b => b.id) } },
        { label: '남겨둘게요', kind: 'memo-skip' },
      ]);
      return;
    }
    bot(head + '\n산란기록 › 알 화면에서도 알마다 바로 바꿀 수 있어요.');
  };

  /* ── v1.9.15 산란·알을 말로 고치기 (planBreedChat 이 정한 것을 실행) ── */
  const doLinkBaby = (layingId, babyId, hatchDate) => {
    const r = linkBabyToClutch(layingId, babyId, hatchDate);
    if (!r.ok) { bot('⚠️ ' + r.why); return; }
    refreshIndividuals();
    missRef.current = 0;
    const b = DB.getIndividuals().find(i => i.id === babyId) || { name: '' };
    if (r.already) { bot(`${eunneun(b.name)} 이미 ${r.row.pairName} ${r.row.nth}차 알에서 나온 아이로 이어져 있어요 🙂`); return; }
    bot(`🔗 ${eulreul(b.name)} ${r.row.pairName} ${r.row.nth}차(${fmtDate(r.row.e.date)} 산란) 알에서 나온 아이로 이었어요.\n`
      + `엄마 ${r.row.momName}${r.row.dad ? ' · 아빠 ' + r.row.dad.name : ''} · 생일 ${fmtDate(r.date)}`
      + (r.egg ? `\n알 ${r.egg}번을 부화로 적었어요.` : '')
      + (r.guessed ? `\n생일을 몰라 오늘로 적었어요. 다르면 "${b.name} 생일 8월 20일"처럼 알려주세요.` : '')
      + (r.moved ? `\n생일을 그 알둥지 부화 기록 날짜(${fmtDate(r.date)})로 맞췄어요.` : ''));
  };
  const runBreed = (p) => {
    if (p.kind === 'say') { bot(p.text); return; }
    if (p.kind === 'link') {
      if (!p.rows.length) { missBot(`${p.mom.name}의 산란 기록 중에 맞는 걸 못 찾았어요 🥚\n"1차"나 산란 날짜(예: 6월 21일)로 짚어 주세요.`); return; }
      if (p.rows.length > 1) {
        bot(`${iga(p.baby.name)} ${p.mom.name}의 어느 알에서 나왔나요? 🥚`, p.rows.map(r => ({
          label: `${r.nth}차 · ${fmtDate(r.e.date)} 산란${r.dadName ? ' · ' + r.dadName : ''}`,
          kind: 'link-clutch', value: { layingId: r.e.id, babyId: p.baby.id, hatchDate: p.hatchDate } })));
        return;
      }
      doLinkBaby(p.rows[0].e.id, p.baby.id, p.hatchDate);
      return;
    }
    if (p.kind === 'hatchFix') {
      const h = p.hatch;
      const old = parseInt((h.data && h.data.count) || 0, 10) || 0;
      if (old === p.count) { bot(`${fmtDate(h.date)} 부화 기록은 이미 ${p.count}마리로 적혀 있어요 🙂`); return; }
      if (p.count < 1 || p.count > 20) { bot('마릿수는 1~20마리로 알려주세요 🙂'); return; }
      DB.updateEvent(h.id, { data: { ...(h.data || {}), count: String(p.count) } });
      refreshIndividuals();
      missRef.current = 0;
      const row = EGG.rowOfHatch(h);
      const fresh = row ? EGG.row(row.e.id) : null;
      const line = `🐣 ${p.target.name} ${fmtDate(h.date)} 부화 기록을 ${p.count}마리로 고쳤어요.`
        + (fresh ? `\n${fresh.nth}차 알별 기록도 맞췄어요 — 지금 ${fresh.state}` : '');
      const room = fresh ? EGG.roomDates(fresh).length : 0;
      if (p.count > old && fresh && room) {
        bot(line + `\n\n늘어난 아기도 등록할까요? 이미 등록된 아이라면 "크롱은 ${fresh.momName} ${fresh.nth}차 알에서 나왔어"처럼 말씀해 주세요.`, [
          { label: `🐣 아기 ${Math.min(room, p.count - old)}마리 등록`, kind: 'egg-baby-new', value: { layingId: fresh.e.id, date: h.date, n: Math.min(room, p.count - old) } },
          { label: '괜찮아요', kind: 'memo-skip' },
        ]);
        return;
      }
      bot(line);
      return;
    }
    if (p.kind === 'mateFix') {
      if (p.to > todayStr()) { bot(`${fmtDate(p.to)}은 아직 오지 않은 날짜예요 🙂`); return; }
      if (p.ev.date === p.to) { bot(`메이팅 날짜는 이미 ${fmtDate(p.to)}로 적혀 있어요 🙂`); return; }
      const from = p.ev.date;
      DB.updateEvent(p.ev.id, { date: p.to });
      refreshIndividuals();
      missRef.current = 0;
      bot(`💞 메이팅 날짜를 ${fmtDate(from)} → ${fmtDate(p.to)}로 고쳤어요${p.ev.data && p.ev.data.partnerName ? ` (상대 ${p.ev.data.partnerName})` : ''}.`);
      return;
    }
    if (p.kind === 'layFix') {
      if (p.rows.length !== 1) {
        bot(`어느 산란인지 "1차"처럼 짚어 주세요 🥚\n` + clutchRows().filter(r => r.e.individualId === p.target.id)
          .map(r => `· ${r.nth}차 ${fmtDate(r.e.date)} 산란 · 알 ${r.units.length}개`).join('\n'));
        return;
      }
      const row = p.rows[0];
      if (p.field === 'date') {
        if (p.to > todayStr()) { bot(`${fmtDate(p.to)}은 아직 오지 않은 날짜예요 🙂`); return; }
        DB.updateEvent(row.e.id, { date: p.to });
        bot(`🥚 ${row.pairName} ${row.nth}차 산란일을 ${fmtDate(row.e.date)} → ${fmtDate(p.to)}로 고쳤어요.\n부화 예정일도 따라 바뀌어요.`);
      } else {
        if (p.to < 1 || p.to > 20) { bot('알 개수는 1~20개로 알려주세요 🙂'); return; }
        DB.updateEvent(row.e.id, { data: { ...(row.e.data || {}), eggCount: p.to } });
        bot(`🥚 ${row.pairName} ${row.nth}차 알 개수를 ${row.units.length}개 → ${p.to}개로 고쳤어요.`);
      }
      refreshIndividuals();
      missRef.current = 0;
    }
  };

  /* ── v1.9.17 화면 기능을 말로 (planAppChat 이 정한 것을 실행) ── */
  const lastSavedRef = useRef([]);   // 방금 저장한 기록 id — "방금 저장한 거 지워줘"용
  const SET_OK = {
    incubate: (v) => (v >= INCUBATE_MIN && v <= INCUBATE_MAX) ? `🌡️ 인큐 온도를 ${v}°C로 바꿨어요 (온도 기준 ${hatchDays(v)}일). 배운 부화 기록은 그대로 두고 새 온도에 맞춰 예정일을 다시 잡아요.` : null,
    feedWarn: (v) => (v >= 3 && v <= 30) ? `⚠️ ${v}일째 안 먹으면 알려드릴게요.` : null,
    feedInterval: (v) => (v >= 1 && v <= 14) ? `🍽️ 밥은 ${v}일마다로 맞췄어요. 밥 주기·캘린더·브리핑이 이 간격을 따라요.` : null,
    feedDays: (v) => v.length ? `🍽️ 밥은 ${feedDaysLabel(v)}요일마다로 맞췄어요.` : null,
    babyNaming: (v) => v === 'ask' ? '🐣 해칭할 때마다 베이비 이름을 여쭤볼게요.' : '🐣 베이비 이름은 부모 이름 조합(예: 순한1호)으로 지을게요.',
    call: (v) => `네, 이제 "${v}"이라고 부를게요 🙂`,
    tone: (v) => ({ polite: '네, 정중한 말투로 할게요.', friendly: '좋아요, 이제 친근하게 말할게요 😊', short: '알겠습니다. 짧게 말씀드릴게요.' })[v],
    breeder: (v) => `🏷️ 브리더 이름을 "${v}"로 적었어요. 공유 기록 한 장에 찍혀요.`,
    theme: (v) => `🎨 ${themeOf(v).label} 테마로 바꿨어요.`,
  };
  const applySetting = (what, value) => {
    const cur = DB.getSettings() || {};
    const msg = SET_OK[what] && SET_OK[what](value);
    if (!msg) { bot(what === 'incubate' ? `인큐 온도는 ${INCUBATE_MIN}~${INCUBATE_MAX}°C 사이로 알려주세요 🙂` : what === 'feedWarn' ? '3~30일 사이로 알려주세요 🙂' : what === 'feedInterval' ? '1~14일 사이로 알려주세요 🙂' : '요일을 하나 이상 알려주세요 🙂'); return; }
    const patch = {
      incubate: tempPatch(cur, value), feedWarn: { feedWarn: value },
      feedInterval: { feedMode: 'gap', feedInterval: value, feedAnchor: null }, feedDays: { feedMode: 'days', feedDays: value },
      babyNaming: { babyNaming: value }, tone: { tone: value }, breeder: { breederName: value }, theme: { theme: value },
      call: ({ 브리더님: { callName: 'breeder' }, 대표님: { callName: 'boss' }, 사장님: { callName: 'sajang' } })[value] || { callName: 'custom', callCustom: value },
    }[what];
    DB.saveSettings({ ...cur, ...patch });
    if (what === 'theme') { try { applyTheme(value); } catch (e) {} }
    missRef.current = 0;
    bot(msg + '\n설정 화면에서도 같은 값으로 보여요.', [{ label: '⚙️ 설정 열기', kind: 'go', value: { name: 'settings' } }]);
  };
  const shareRun = async (op, g) => {
    if (op === 'preview') { bot(`👀 ${g.name} 공유 화면을 열어 드릴게요. 받는 사람 화면 미리 보기도 거기 있어요.`, [{ label: '🔗 공유 화면 열기', kind: 'go', value: { name: 'profile', geckoId: g.id, openShare: true } }]); return; }
    if (!PUB.ready()) {
      bot(`공유 링크를 만들려면 먼저 서버 연결(로그인)이 필요해요 🔐\n설정 › 서버 연결에서 로그인하신 뒤 "${g.name} 공유해줘"라고 다시 말씀해 주세요.`, [{ label: '⚙️ 설정 열기', kind: 'go', value: { name: 'settings' } }]);
      return;
    }
    const linkChips = (code) => [
      { label: '📋 링크 복사', kind: 'copy', value: { text: publicUrl(code) } },
      { label: '🔗 공유 화면 열기', kind: 'go', value: { name: 'profile', geckoId: g.id, openShare: true } },
    ];
    try {
      if (op === 'off') {
        if (!g.publicOn) { bot(`${eunneun(g.name)} 지금 공유하고 있지 않아요 🙂`); return; }
        await PUB.remove(g.shareCode);
        DB.updateIndividual(g.id, { publicOn: false, publicAt: '' });
        refreshIndividuals();
        bot(`🔒 ${g.name} 공유를 껐어요. 보내셨던 링크는 이제 안 열려요.`);
        return;
      }
      if (op === 'rotate') {
        const old = g.shareCode, code = newShareCode();
        await PUB.put({ ...g, shareCode: code });
        if (old && old !== code) { try { await PUB.remove(old); } catch (e) {} }
        DB.updateIndividual(g.id, { shareCode: code, publicOn: true, publicAt: todayStr(), publicSig: publicSig({ ...g, shareCode: code }) });
        refreshIndividuals();
        bot(`🔄 ${g.name} 공유 주소를 새로 바꿨어요. 옛 링크는 이제 안 열려요.\n${publicUrl(code)}`, linkChips(code));
        return;
      }
      if (g.publicOn && g.shareCode) {
        bot(`🔗 ${g.name}는 이미 공유 중이에요. 이 링크를 보내시면 돼요.\n${publicUrl(g.shareCode)}`, linkChips(g.shareCode));
        return;
      }
      const code = g.shareCode || newShareCode();
      bot(`🔗 ${g.name} 공유 링크를 만드는 중이에요…`);
      await PUB.put({ ...g, shareCode: code });
      DB.updateIndividual(g.id, { shareCode: code, publicOn: true, publicAt: todayStr(), publicSig: publicSig({ ...g, shareCode: code }) });
      refreshIndividuals();
      bot(`✅ ${g.name} 공유 링크가 만들어졌어요. 분양가·가계부는 담기지 않아요.\n${publicUrl(code)}`, linkChips(code));
    } catch (e) {
      bot('⚠️ ' + ((e && e.message) || '공유하지 못했어요') + '\n잠시 뒤 다시 말씀해 주시거나, 프로필의 [기록 공유하기]를 눌러 주세요.',
        [{ label: '🔗 공유 화면 열기', kind: 'go', value: { name: 'profile', geckoId: g.id, openShare: true } }]);
    }
  };
  const runApp = (p) => {
    missRef.current = 0;
    if (p.kind === 'say') { bot(p.text); return; }
    if (p.kind === 'set') { applySetting(p.what, p.value); return; }
    if (p.kind === 'go') {
      const [name, view] = p.name.split(':');
      bot((p.text ? p.text + '\n' : '') + '아래 버튼을 누르시면 바로 열려요.', [{ label: p.label, kind: 'go', value: { name, view } }]);
      return;
    }
    if (p.kind === 'export') {
      if (p.what === 'backup') {
        try {
          const data = { individuals: DB.getIndividuals(), events: DB.getEvents(), reminders: DB.getReminders(), settings: DB.getSettings(), exportedAt: now() };
          const a = document.createElement('a');
          a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
          a.download = `creg_backup_${todayStr()}.json`; a.click();
          bot(`📦 백업 파일을 내려받았어요 (개체 ${data.individuals.length}마리 · 기록 ${data.events.length}건).\n복원은 설정 › 데이터 › 백업 복원에서 해요.`);
        } catch (e) { bot('⚠️ 백업 파일을 만들지 못했어요. 설정 › 데이터에서 다시 해 주세요.', [{ label: '⚙️ 설정 열기', kind: 'go', value: { name: 'settings' } }]); }
        return;
      }
      bot('📊 엑셀 파일을 만드는 중이에요…');
      loadXLSX().then(XLSX => { XLSX.writeFile(buildWorkbook(XLSX), `크레건설_브리딩_${todayStr()}.xlsx`); bot('📊 엑셀 파일을 내려받았어요 (애기들 리스트 · 메이팅 · 해칭 · 분양 4시트).'); })
        .catch(e => bot('⚠️ ' + ((e && e.message) || '엑셀 만들기 실패'), [{ label: '⚙️ 설정 열기', kind: 'go', value: { name: 'settings' } }]));
      return;
    }
    if (p.kind === 'alerts') {
      const until = addDaysISO(todayStr(), 14);
      let list = allAlerts().filter(r => r.date >= todayStr() && r.date <= until);
      if (p.who) list = list.filter(r => r.individualId === p.who.id);
      const fp = (() => { try { return feedPlan(); } catch (e) { return null; } })();
      const lines = list.slice(0, 12).map(r => `· ${fmtDateShort(r.date)} ${r.geckoName ? r.geckoName + ' · ' : ''}${r.message}`);
      if (!p.who && fp && fp.nextDay) lines.unshift(`· ${fmtDateShort(fp.nextDay)} 🍽️ 밥 주는 날`);
      bot(lines.length ? `📋 앞으로 2주 일정이에요${p.who ? ` (${p.who.name})` : ''}\n${lines.join('\n')}${list.length > 12 ? `\n외 ${list.length - 12}건` : ''}` : '앞으로 2주 안에는 알림이 없어요 🙂',
        [{ label: '📋 브리핑 열기', kind: 'go', value: { name: 'reminders' } }]);
      return;
    }
    if (p.kind === 'remind') {
      if (p.date < todayStr()) { bot(`${fmtDate(p.date)}은 이미 지난 날이에요 🙂 앞날로 알려주세요.`); return; }
      const rs = DB.getReminders();
      rs.push({ id: uuid(), individualId: p.who ? p.who.id : null, geckoName: p.who ? p.who.name : '', type: 'custom', date: p.date, message: p.msg });
      DB.saveReminders(rs);
      bot(`🔔 ${fmtDate(p.date)} (${WEEKDAY_KO[new Date(p.date).getDay()]})${p.who ? ' ' + p.who.name : ''} · "${p.msg}" 알림을 걸어뒀어요.\n캘린더·브리핑에 보여요.`,
        [{ label: '📅 캘린더 열기', kind: 'go', value: { name: 'calendar' } }]);
      return;
    }
    if (p.kind === 'delLedger') {
      /* 아직 저장 안 한(담아둔) 것이면 담은 데서 뺍니다 */
      const pl = pendingRef.current.map((f, i) => ({ f, i })).filter(x => x.f.type === 'ledger' && Number(x.f.data && x.f.data.amount) === p.won);
      if (pl.length) {
        const k = pl[pl.length - 1].i;
        updatePending(list => list.filter((_, i) => i !== k));
        bot(`🧹 담아둔 ${wonText(p.won)} 지출을 뺐어요 (아직 저장 전이었어요).`);
        return;
      }
      if (!p.list.length) { bot(`가계부에서 ${wonText(p.won)}짜리 항목을 못 찾았어요 🙂`, [{ label: '💰 가계부 열기', kind: 'go', value: { name: 'ledger' } }]); return; }
      bot(`가계부에서 ${wonText(p.won)} 항목을 찾았어요. 어느 걸 지울까요?`, p.list.map(e => ({
        label: `🗑️ ${fmtDateShort(e.date)} · ${e.data.category} ${wonText(e.data.amount)}`, kind: 'app-do', value: { op: 'del-ev', id: e.id } }))
        .concat([{ label: '그만둘게요', kind: 'memo-skip' }]));
      return;
    }
    const g = p.g;
    if (p.kind === 'share') { shareRun(p.op, g); return; }
    // v1.9.21 분양 카드 · 입양 보내기 · 시즌 노트 · 자식 특징 — extras.min.js 의 같은 함수로
    if (['card', 'adoptSend', 'note', 'noteDir', 'trait', 'growth'].indexOf(p.kind) >= 0) {
      loadExtras().then(X => X.chat(p, { bot, refreshIndividuals })).catch(() => missBot('잠깐 연결이 안 됐어요. 한 번 더 말씀해 주세요 🙂'));
      return;
    }
    if (p.kind === 'flag') {
      if (p.what === 'favorite') {
        DB.updateIndividual(g.id, { favorite: p.on });
        bot(p.on ? `⭐ ${g.name} 즐겨찾기에 넣었어요.` : `${g.name} 즐겨찾기를 뺐어요.`);
      } else if (p.what === 'keep') {
        const r = DB.setKeep(g.id, p.on);
        bot(p.on ? `🔒 ${g.name} KEEP으로 표시했어요${r.status === 'own' && g.status !== 'own' ? ' (분양 목록에서도 내렸어요)' : ''}. 분양가능 목록에 안 올라가요.` : `${g.name} KEEP을 풀었어요.`);
      } else if (p.what === 'ext') {
        if (!!g.isExternal === p.on) bot(`${eunneun(g.name)} 이미 ${p.on ? '외부 개체' : '내 아이'}예요 🙂`);
        else { DB.updateIndividual(g.id, p.on ? { isExternal: true, isFromCreGunseol: false } : { isExternal: false }); bot(p.on ? `🔗 ${g.name}를 외부 개체로 바꿨어요.\n축양 목록·마릿수·짝 추천에서 빠지고, 혈통 연결과 근친 판정에만 쓰여요.\n되돌리려면 "${g.name} 다시 내 아이야"라고 해주세요.` : `🏠 ${g.name}를 다시 내 아이로 바꿨어요. 축양 목록에 다시 보여요.`); }
      } else {
        DB.updateIndividual(g.id, p.on ? { cgOff: false, isFromCreGunseol: true } : { cgOff: true, isFromCreGunseol: false });
        bot(p.on ? `🏷️ ${g.name}를 MY(우리 집에서 나온 아이)로 표시했어요.` : `${g.name} MY 표시를 뗐어요.`);
      }
      refreshIndividuals();
      return;
    }
    if (p.kind === 'back') {
      DB.updateIndividual(g.id, { status: 'own', goneDate: '', goneReason: '' });
      refreshIndividuals();
      bot(`🏠 ${g.name}를 다시 보유중 목록으로 돌려놨어요.`);
      return;
    }
    if (p.kind === 'season') {
      if (p.op === 'end') { recordSeasonCheck(g.id, 'ended'); bot(`🌙 ${g.name} 이번 산란 시즌을 닫아뒀어요. 산란 예정일 알림은 이제 안 떠요.\n다시 낳으면 저절로 열려요.\n시즌 노트도 정리해 둘까요?`, [{ label: '📒 시즌 노트 정리하기', kind: 'go', value: { name: 'profile', geckoId: g.id, openNote: true } }]); }
      else { const n = reopenSeason(g.id); bot(n ? `🌱 ${g.name} 산란 시즌을 다시 열었어요. 예정일 알림이 다시 떠요.` : `${eunneun(g.name)} 닫힌 시즌이 없어요 🙂`); }
      refreshIndividuals();
      return;
    }
    if (p.kind === 'avatar') {
      const cur = pendingRef.current;
      const pi = (() => { for (let i = cur.length - 1; i >= 0; i--) if (cur[i].type === 'photo' && cur[i].targetId === g.id) return i; return -1; })();
      if (pi >= 0) {
        updatePending(list => list.map((f, i) => i === pi ? { ...f, data: { ...f.data, makeAvatar: true } } : f));
        bot(`⭐ 방금 사진을 ${g.name} 대표사진으로 할게요. 저장하면 바뀌어요.`, [{ label: '💾 이제 저장할래', kind: 'save' }]);
        return;
      }
      const ph = DB.getEventsFor(g.id).filter(e => e.type === 'photo' && e.data && e.data.photo).sort((a, b) => (a.date < b.date ? 1 : -1));
      if (!ph.length) { bot(`${eunneun(g.name)} 아직 사진이 없어요 📷\n아래 📷 버튼으로 사진을 보내시면서 "대표사진"이라고 말씀해 주세요.`); return; }
      DB.updateIndividual(g.id, { avatarRef: ph[0].id, avatar: '' });
      refreshIndividuals();
      bot(`⭐ ${g.name} 대표사진을 가장 최근 사진(${fmtDate(ph[0].date)})으로 바꿨어요.\n다른 사진으로 하려면 프로필에서 사진을 눌러 [대표사진으로]를 고르세요.`,
        [{ label: `🦎 ${g.name} 프로필 열기`, kind: 'go', value: { name: 'profile', geckoId: g.id } }]);
      return;
    }
    if (p.kind === 'adopter') {
      if (p.phone) {
        const f = formatPhone(p.phone);
        DB.updateIndividual(g.id, { adopterPhone: f });
        bot(`📞 ${g.name} 입양자 연락처를 ${f}로 적었어요. 목록에서는 가운데 자리를 가려서 보여요.`);
      } else {
        DB.updateIndividual(g.id, { adopterName: p.name });
        bot(`🤝 ${g.name} 입양자를 ${p.name}님으로 적었어요.`);
      }
      refreshIndividuals();
      return;
    }
    if (p.kind === 'merge') {
      const ca = DB.getEventsFor(p.a.id).length, cb = DB.getEventsFor(p.b.id).length;
      bot(`${p.a.name}(기록 ${ca}건)와 ${p.b.name}(기록 ${cb}건)를 하나로 합칠까요?\n기록은 모두 남고, 고르신 이름으로 남아요. 되돌릴 수 없어요.`, [
        { label: `🔗 ${p.a.name}로 합치기`, kind: 'app-do', value: { op: 'merge', keepId: p.a.id, dropId: p.b.id } },
        { label: `🔗 ${p.b.name}로 합치기`, kind: 'app-do', value: { op: 'merge', keepId: p.b.id, dropId: p.a.id } },
        { label: '그만둘게요', kind: 'memo-skip' },
      ]);
      return;
    }
    if (p.kind === 'moveHatch') {
      const rows = clutchRows().filter(r => r.e.individualId === g.id);
      const from = rows.filter(r => r.nth === p.from && r.hatches.length);
      const to = rows.filter(r => r.nth === p.to);
      if (from.length !== 1 || to.length !== 1) { bot(`${g.name}의 ${p.from}차·${p.to}차를 하나로 못 짚었어요 🥚\n산란기록 › 알 화면의 [다른 알둥지로]에서 옮기실 수 있어요.`); return; }
      const h = from[0].hatches[from[0].hatches.length - 1];
      if (!moveHatchTo(h.id, to[0].e.id)) { bot('⚠️ 옮기지 못했어요'); return; }
      refreshIndividuals();
      bot(`🐣 ${g.name} ${fmtDate(h.date)} 부화 기록을 ${p.from}차 → ${p.to}차(${fmtDate(to[0].e.date)} 산란)로 옮겼어요. 알별 기록도 함께 맞췄어요.`);
      return;
    }
    if (p.kind === 'fixWeight') {
      const old = p.ev.data && p.ev.data.weight;
      DB.updateEvent(p.ev.id, { data: { ...(p.ev.data || {}), weight: String(p.to) } });
      refreshIndividuals();
      bot(`📏 ${g.name} ${fmtDate(p.ev.date)} 몸무게를 ${old}g → ${p.to}g으로 고쳤어요. 그래프도 따라 바뀌어요.`);
      return;
    }
    if (p.kind === 'delEvent') {
      const lbl = (EVENT_TYPES.find(x => x.key === p.type) || {}).label || '기록';
      const pe = pendingRef.current.map((f, i) => ({ f, i })).filter(x => x.f.type === p.type && x.f.targetId === g.id);
      if (pe.length) {
        const k = pe[pe.length - 1].i;
        updatePending(list => list.filter((_, i) => i !== k));
        bot(`🧹 담아둔 ${g.name} ${lbl} 기록을 뺐어요 (아직 저장 전이었어요).`);
        return;
      }
      if (!p.list.length) { bot(`${g.name}의 ${p.when ? fmtDate(p.when) + ' ' : ''}${lbl} 기록을 못 찾았어요 🙂`); return; }
      bot(`${g.name}의 ${lbl} 기록이에요. 어느 걸 지울까요? (되돌릴 수 없어요)`, p.list.map(e => ({
        label: `🗑️ ${fmtDateShort(e.date)} · ${String(formatEventDetail(e) || lbl).slice(0, 18)}`, kind: 'app-do', value: { op: 'del-ev', id: e.id } }))
        .concat([{ label: '그만둘게요', kind: 'memo-skip' }]));
      return;
    }
    if (p.kind === 'delInd') {
      const n = DB.getEventsFor(g.id).length;
      bot(`정말 ${g.name}를 지울까요? 이 아이 기록 ${n}건도 함께 지워지고 되돌릴 수 없어요.\n떠난 아이라면 지우지 말고 "무지개다리 건넜어"라고 남기시는 걸 권해요(혈통에 남아요).`, [
        { label: `🗑️ ${g.name} 지우기`, kind: 'app-do', value: { op: 'del-ind', id: g.id } },
        { label: '그만둘게요', kind: 'memo-skip' },
      ]);
    }
  };
  /* 지우기·합치기 — 버튼을 누르셨을 때만 */
  const appDo = (v) => {
    if (v.op === 'del-ev') {
      const e = DB.getEvents().find(x => x.id === v.id);
      if (!e) { bot('이미 지워졌어요 🙂'); return; }
      DB.deleteEvent(v.id); refreshIndividuals();
      bot(`🗑️ ${fmtDate(e.date)} ${(EVENT_TYPES.find(x => x.key === e.type) || { label: '가계부' }).label} 기록을 지웠어요.`);
    } else if (v.op === 'del-saved') {
      const evs = DB.getEvents(); let n = 0;
      v.ids.forEach(id => { if (evs.some(e => e.id === id)) { DB.deleteEvent(id); n++; } });
      refreshIndividuals();
      bot(n ? `🗑️ 방금 저장한 기록 ${n}건을 지웠어요.` : '이미 지워졌어요 🙂');
      lastSavedRef.current = [];
    } else if (v.op === 'del-ind') {
      const g = DB.getIndividuals().find(i => i.id === v.id);
      if (!g) { bot('이미 지워졌어요 🙂'); return; }
      DB.deleteIndividual(v.id); refreshIndividuals();
      if (geckoRef.current && geckoRef.current.id === v.id) setTarget(null);
      bot(`🗑️ ${g.name}를 지웠어요.`);
    } else if (v.op === 'merge') {
      const k = DB.getIndividuals().find(i => i.id === v.keepId), d = DB.getIndividuals().find(i => i.id === v.dropId);
      if (!k || !d) { bot('이미 합쳐졌거나 없는 아이예요 🙂'); return; }
      DB.mergeIndividuals(v.keepId, v.dropId, 'keep'); refreshIndividuals();
      setTarget(DB.getIndividuals().find(i => i.id === v.keepId) || null);
      bot(`🔗 ${d.name} → ${k.name} 하나로 합쳤어요. 기록은 모두 ${k.name}에게 옮겨졌어요.`);
    }
  };

  /* ── 담긴 기록의 주인 정정 ──
     대화 도중 다른 아이 얘기가 섞여도 그 기록만 옮길 수 있게 합니다. */
  const applyRetarget = (ind, scope) => {
    setTarget(ind);
    if (scope === 'switch') { bot(`네, 이제 ${ind.name} 얘기로 넘어갈게요 🦎`); return; }
    const cur = pendingRef.current;
    let idx = -1;
    if (scope === 'photo') {
      for (let i = cur.length - 1; i >= 0; i--) if (cur[i].type === 'photo') { idx = i; break; }
    }
    if (idx < 0) idx = cur.length - 1;
    if (idx < 0) { bot(`네, 이제 ${ind.name} 얘기로 할게요 🦎`); return; }
    const moved = cur[idx];
    updatePending(p => p.map((x, i) => i === idx ? { ...x, targetId: ind.id, targetName: ind.name } : x));
    bot(`알겠어요, 방금 "${factLabel(moved)}" ${ind.name} 기록으로 옮겼어요 ✅\n계속 말씀하세요.`, [
      { label: '💾 이제 저장할래', kind: 'save' },
    ]);
  };

  /* ── 모프 프로필 반영 ── */
  const applyMorph = (target, morph0) => {
    const before = DB.getIndividuals().find(i => i.id === target.id) || target;
    const morph = mergeHetTags(morph0, before.morph);   // v1.9.68 부모 기준 헷은 남겨 둡니다
    DB.updateIndividual(target.id, { morph });
    refreshIndividuals();
    if (geckoRef.current && geckoRef.current.id === target.id) geckoRef.current = { ...geckoRef.current, morph };
    const kept = morph !== String(morph0 || '').trim() ? morph.slice(String(morph0 || '').trim().length).trim() : '';
    return `모프가 ${morph0}군요! ✨ ${target.name} 프로필에 적어뒀어요.` + (kept ? `\n(부모 기준 ${kept}도 그대로 둘게요)` : '');
  };

  /* ── 프로필 값 고치기 (부화일·성별·모프) ── */
  const applyFix = (t, field, from, to) => {
    missRef.current = 0;
    const { moved } = commitProfileFix(t, field, from, to);
    refreshIndividuals();
    geckoRef.current = DB.getIndividuals().find(i => i.id === t.id) || { ...(geckoRef.current || t), [field]: to };
    if (field === 'hatchDate') {
      bot(`${t.name} 부화일을 ${fmtDate(to)}로 ${from ? '바꿨' : '적어뒀'}어요 🎂` +
        (moved > 1 ? `\n같이 나온 ${moved}마리와 부화 기록도 함께 옮겼어요.` : ''));
    } else {
      bot(`${t.name} ${eulreul(PROFILE_LABEL[field])} ${euroWord(profileText(field, to))} ${from ? '바꿨' : '적어뒀'}어요 ✅`);
    }
  };

  /* ── v1.9.10 입양처·입양가·점 — 연필 창과 같은 자리에 바로 적습니다 ── */
  const adoptText = (name, ac, before, after) => {
    const lines = [];
    if (ac.source) lines.push(`✅ ${name} 입양처: ${after.source}` + (before.source && before.source !== after.source ? ` (전: ${before.source})` : ''));
    if (ac.price !== '') lines.push(`✅ ${name} 입양가: ${after.price === '0' ? '무상(선물)' : after.price + '만원'}`
      + (before.price && before.price !== after.price ? ` (전: ${before.price === '0' ? '무상' : before.price + '만원'})` : '')
      + (after.price !== '0' ? `\n가계부 '개체 구입'에도 이 금액으로 잡혀요.` : ''));
    return lines.join('\n');
  };
  const applyAdopt = (who, ac) => {
    missRef.current = 0;
    const before = splitMemo(who.id);
    const after = { source: ac.source || before.source || '', price: ac.price !== '' ? ac.price : (before.price || '') };
    setAdoptMemo(who.id, after.source, after.price);
    refreshIndividuals();
    return adoptText(who.name, ac, before, after);
  };
  const applySpots = (who, value) => {
    missRef.current = 0;
    const prev = (DB.getIndividuals().find(i => i.id === who.id) || who).spots || '';
    DB.updateIndividual(who.id, { spots: value });
    refreshIndividuals();
    geckoRef.current = DB.getIndividuals().find(i => i.id === who.id) || geckoRef.current;
    return prev === value ? `${who.name} 점은 이미 '${value}'로 적혀 있어요 ✅`
      : `✅ ${who.name} 점: ${value}` + (prev ? ` (전: ${prev})` : '');
  };

  /* ── 새 개체 등록 ── */
  const doRegister = (name) => {
    if (isBadName(name)) { pendingNameRef.current = null; bot(BAD_NAME_MSG); return; }
    pendingNameRef.current = null;
    const detectedGender = heldGenderRef.current;
    heldGenderRef.current = null;
    const isExternal = heldExternalRef.current;
    heldExternalRef.current = false;
    const saved = DB.addIndividual({
      name, gender: detectedGender || 'unknown', morph: '', hatchDate: '', isFromCreGunseol: false,
      isExternal, sireId: null, damId: null,
      shareCode: newShareCode(),
    });
    refreshIndividuals();
    setTarget(saved);
    // 주인 정정 대기 중이었다면(예: "사진은 밤울2호야" → 등록) 그 기록을 새 개체로 옮기고 끝냅니다
    if (pendingRetargetRef.current) {
      const scope = pendingRetargetRef.current.scope;
      pendingRetargetRef.current = null;
      bot(`🦎 ${name}, 우리 식구가 됐어요!`);
      applyRetarget(saved, scope);
      return;
    }
    let morphLine = '';
    if (heldMorphRef.current) {
      morphLine = '\n' + applyMorph(saved, heldMorphRef.current);
      heldMorphRef.current = null;
    }
    if (heldProfileRef.current) {
      const hp = heldProfileRef.current;
      heldProfileRef.current = null;
      if (hp.spots) morphLine += '\n' + applySpots(saved, hp.spots);
      if (hp.adopt) morphLine += '\n' + applyAdopt(saved, hp.adopt);
      if (hp.adopt || hp.ask) markAdopted(saved.id);   // v1.9.56 처음 보는 이름 + "데려왔어" → 데려온 아이
      if (hp.ask) follow({ adopt: saved.id, date: hp.ask });   // v1.9.39 등록 뒤 얼마에·어디서
    }
    const extLine = isExternal ? '\n(외부 개체로 등록했어요 — 축양리스트엔 표시되지 않고, 혈통 연결에만 사용돼요)' : '';
    if (detectedGender) {
      bot(`🦎 ${name}, 우리 식구가 됐어요! 만나서 반가워요.${morphLine}\n${name}, ${genderLabel(detectedGender)}으로 기억할게요.${extLine} 이제 편하게 이야기해주세요 🙂`);
    } else {
      bot(`🦎 ${name}, 우리 식구가 됐어요! 만나서 반가워요.${morphLine}${extLine}\n성별을 알고 계시면 골라주세요. (나중에 말씀하셔도 돼요)`, [
        { label: '♀ 암컷', kind: 'gender', value: 'female' },
        { label: '♂ 수컷', kind: 'gender', value: 'male' },
        { label: '미구분이에요', kind: 'gender', value: 'unknown' },
      ]);
    }
    if (heldRef.current.length) {
      const flushed = heldRef.current.map(f => ({ ...f, targetId: saved.id, targetName: saved.name }));
      heldRef.current = [];
      pushPending(flushed, saved);
    }
  };

  /* ── 확인 화면 이동 ── */
  const goConfirm = () => {
    if (!pendingRef.current.length) {
      bot('아직 담긴 기록이 없어요. 먼저 기록할 내용을 말씀해주세요. 🙂');
      return;
    }
    setPhase('confirm');
  };

  /* ── 칩 버튼 처리 ── */
  const handleChip = (kind, value) => {
    if (kind === 'parent-same' || kind === 'parent-new') {   // v1.9.64 동명이크레 확인
      const v = value, all = DB.getIndividuals(), t = all.find(i => i.id === v.targetId);
      if (!t) return;
      let p = kind === 'parent-same' ? all.find(i => i.id === v.pid) : null;
      if (kind === 'parent-new') {
        const nm = uniqueParentName(v.name, t, all);
        p = DB.addIndividual({ name: nm, gender: v.role === 'sireId' ? 'male' : 'female', morph: '', hatchDate: '', isFromCreGunseol: false, isExternal: true, sireId: null, damId: null, shareCode: newShareCode(), ...(t.adoptFrom ? { adoptFrom: t.adoptFrom } : {}) });
      }
      if (!p) return;
      DB.updateIndividual(t.id, { [v.role]: p.id });
      refreshIndividuals(); setTarget(DB.getIndividuals().find(i => i.id === t.id) || t);
      bot(kind === 'parent-same'
        ? `🧬 ${t.name} ${v.role === 'sireId' ? '아빠' : '엄마'}를 기존 ${p.name}로 이었어요.\n같은 부모를 둔 아이들은 반동배로 묶여 붙이기 전에 알려 드려요.`
        : `🧬 다른 아이라서 '${p.name}'(외부)으로 따로 등록하고 ${t.name} ${v.role === 'sireId' ? '아빠' : '엄마'}로 이었어요.\n기존 ${v.name}와는 남남으로 봐요. 이름은 프로필에서 바꿀 수 있어요.`);
      return;
    }
    if (kind === 'ext-parent') {   // v1.9.42 혈통에 말한 없는 부모 → 등록하고 바로 연결
      const v = value, all = DB.getIndividuals(), t = all.find(i => i.id === v.targetId);
      if (!t) return;
      const p = all.find(i => i.name === v.name) || DB.addIndividual({ name: v.name, gender: v.role === 'sireId' ? 'male' : 'female', morph: '', hatchDate: '', isFromCreGunseol: false, isExternal: !v.mine, sireId: null, damId: null, shareCode: newShareCode() });
      DB.updateIndividual(t.id, { [v.role]: p.id });
      refreshIndividuals(); setTarget(DB.getIndividuals().find(i => i.id === t.id) || t);
      bot(`🧬 ${p.name}를 ${v.mine ? '내 아이' : '외부 개체'}로 등록하고 ${t.name} ${v.role === 'sireId' ? '아빠' : '엄마'}로 연결했어요.` + (v.mine ? '' : '\n축양 목록·마릿수에는 안 들어가고, 혈통과 근친 판정에만 쓰여요.'));
      return;
    }
    if (kind === 'register-yes') {
      if (pendingNameRef.current) doRegister(pendingNameRef.current);
    } else if (kind === 'register-no') {
      pendingNameRef.current = null;
      heldRef.current = [];
      heldMorphRef.current = null;
      heldGenderRef.current = null;
      heldExternalRef.current = false;
      bot('알겠습니다. 등록하려는 아이 이름을 다시 알려주세요. 🦎');
    } else if (kind === 'gender') {
      const g = geckoRef.current;
      if (!g) return;
      DB.updateIndividual(g.id, { gender: value });
      refreshIndividuals();
      geckoRef.current = { ...g, gender: value };
      bot(`${g.name}, ${genderLabel(value)}으로 기억할게요.\n이제 편하게 이야기해주세요 🙂`);
    } else if (kind === 'save') {
      goConfirm();
    } else if (kind === 'eggphoto') {
      markEggPhoto();
    } else if (kind === 'notegg') {
      bot('네, 아이 사진으로 둘게요 🦎');
    } else if (kind === 'feed-type' && value) {
      const f = { ...value.fact, data: { ...value.fact.data, foodType: value.foodType } };
      pushPending([f], { name: f.targetName });
    } else if (kind === 'memo-save' && value) {
      pushPending([{ type: 'memo', data: { notes: value.text }, date: value.date, targetId: value.targetId, targetName: value.targetName }], { name: value.targetName });
    } else if (kind === 'register-partner' && value) {
      if (isBadName(value.name)) { bot(BAD_NAME_MSG); return; }
      const existing = DB.getIndividuals().find(i => i.name === value.name);
      const partner = existing || DB.addIndividual({
        name: value.name, gender: 'unknown', morph: '', hatchDate: '', isFromCreGunseol: false,
        isExternal: false, sireId: null, damId: null,
        shareCode: newShareCode(),
      });
      refreshIndividuals();
      // 담긴 메이팅 기록에 파트너 연결
      updatePending(p => p.map(f => (f.type === 'mating' && f.data && f.data.partnerName === value.name && !f.data.partnerId)
        ? { ...f, data: { ...f.data, partnerId: partner.id } } : f));
      bot(`🦎 ${value.name}, 등록하고 파트너로 연결해뒀어요!\n저장하면 혈통에도 반영돼요.`);
    } else if (kind === 'fix' && value) {
      const t = DB.getIndividuals().find(i => i.id === value.targetId);
      if (t) applyFix(t, value.field, value.from, value.to);
    } else if (kind === 'date-retry') {
      bot('네, 연도까지 넣어서 다시 알려주세요 🙂\n예) "2025년 12월 11일" · "25.12.11" · "작년 12월 11일"');
    } else if (kind === 'go-edit' && value) {
      const t = DB.getIndividuals().find(i => i.id === value.id);
      if (!t) return;
      const n = pendingRef.current.length;
      if (n && !value.force) {
        bot(`담아둔 기록 ${n}건이 아직 저장 전이에요. 어떻게 할까요?`, [
          { label: '💾 저장하고 갈게요', kind: 'save' },
          { label: '저장 안 하고 갈게요', kind: 'go-edit', value: { id: t.id, force: true } },
        ]);
        return;
      }
      navigate('profile', { gecko: t, openEdit: true });
    } else if (kind === 'fix-no' && value) {
      bot(`네, ${eunneun(PROFILE_LABEL[value.field])} ${profileText(value.field, value.from)} 그대로 둘게요 🙂`);
    } else if (kind === 'egg-fix' && value) {
      applyEggFix(value.layingId, value.fix, value.date);
    } else if (kind === 'go' && value) {
      const n = pendingRef.current.length;
      if (n && !value.force) {
        bot(`담아둔 기록 ${n}건이 아직 저장 전이에요. 어떻게 할까요?`, [
          { label: '💾 저장하고 갈게요', kind: 'save' },
          { label: '저장 안 하고 갈게요', kind: 'go', value: { ...value, force: true } },
        ]);
        return;
      }
      if (value.name === 'profile') {
        const g = DB.getIndividuals().find(i => i.id === value.geckoId);
        if (g) navigate('profile', { gecko: g, openShare: !!value.openShare, openNote: !!value.openNote, noteYear: value.noteYear || '', openCard: !!value.openCard, openAdopt: !!value.openAdopt, openGrowth: !!value.openGrowth });
      } else if (value.name === 'home') navigate('home', { view: value.view || 'own' });
      else navigate(value.name);
    } else if (kind === 'copy' && value) {
      try { navigator.clipboard && navigator.clipboard.writeText(value.text); showToast('링크를 복사했어요 📋'); }
      catch (e) { showToast('복사하지 못했어요 — 링크를 길게 눌러 복사해 주세요'); }
    } else if (kind === 'app-do' && value) {
      appDo(value);
    } else if (kind === 'drop-baby' && value) {
      const n = EGG.dropBabies(value.ids);
      refreshIndividuals();
      bot(n.length ? `🗑️ ${n.join(', ')} 지웠어요.` : '이미 지워졌어요 🙂');
    } else if (kind === 'link-clutch' && value) {
      doLinkBaby(value.layingId, value.babyId, value.hatchDate);
    } else if (kind === 'egg-baby-new' && value) {
      const made = [];
      for (let k = 0; k < (value.n || 1); k++) {
        const row = EGG.row(value.layingId);
        if (!row || !EGG.roomDates(row).length) break;
        made.push(EGG.newBaby(row, value.date, '', ''));
      }
      refreshIndividuals();
      bot(made.length ? `🐣 ${made.join(', ')} 등록했어요. 이름은 프로필 연필(✏️)이나 "이름 바꿔줘"로 고칠 수 있어요.` : '더 이을 자리가 없어요 🙂');
    } else if (kind === 'hatch-clutch' && value) {
      const f = { ...value.fact, data: { ...value.fact.data, layingId: value.layingId } };
      const t = DB.getIndividuals().find(i => i.id === f.targetId) || { name: f.targetName };
      if (Number(f.data.count)) pushPending([...(value.rest || []), f], t);
      else askHatchCount(f, value.eggs, value.rest, t);
    } else if (kind === 'hatch-count' && value) {
      // 몇 마리 나왔는지 고르시면 그때 담습니다 (마릿수를 알아야 베이비가 등록됩니다)
      if (!hatchAskRef.current || hatchAskRef.current.fact !== value.fact) { bot('그 부화는 이미 담아뒀어요 🐣'); return; }
      hatchAskRef.current = null;
      const f = { ...value.fact, data: { ...value.fact.data, count: String(value.count) } };
      pushPending([f], { name: value.fact.targetName });
    } else if (kind === 'lay-count' && value) {
      // 고르시면 그때 담습니다. "아직 몰라요"면 개수 없이 담고, 나중에 오늘의 제안이 다시 여쭙니다
      // 이미 글로 답하셨거나 한 번 고르셨으면 두 번 담지 않습니다
      if (layAskRef.current !== value.fact) { bot('그 산란은 이미 담아뒀어요 🥚'); return; }
      layAskRef.current = null;
      const f = value.count ? { ...value.fact, data: { ...value.fact.data, eggCount: Number(value.count) } } : value.fact;
      pushPending([f], { name: value.fact.targetName });
    } else if (kind === 'reply' && value) {   // v1.9.47 이어 묻기의 [모름] 같은 대답 칩
      const cmdChip = cmdRef.current || mfRef.current || /모프\s*누락\s*명령/.test(value) || CMD_RUN.some(([re]) => re.test(value));   // v1.9.50 명령 칩
      if (!fuRef.current && !cmdChip) { bot('그 질문은 이미 지나갔어요 🙂'); return; }   // v1.9.49 지난 말풍선의 칩을 눌러도 엉뚱한 기록이 생기지 않게
      addMsg({ role: 'user', text: value });
      setTimeout(() => process(value), 120);
    } else if (kind === 'memo-skip') {
      hatchAskRef.current = null;
      bot('네, 기록 없이 넘어갈게요 🙂 다른 이야기 들려주세요.');
    }
  };

  /* ── 문장 해석 본체 ── */
  const process = (text) => {
    /* v1.9.50 새 명령을 치면 하던 명령은 내려놓습니다 (모프누락명령 ↔ 무게체크명령 등) */
    if (/모프\s*누락\s*명령/.test(text)) cmdRef.current = null; else if (CMD_RUN.some(([re]) => re.test(text))) mfRef.current = false;
    /* v1.9.34 모프누락명령 — 묻는 동안의 답은 전부 그쪽으로 (그만·취소·모름 포함) */
    if (mfRef.current || /모프\s*누락\s*명령/.test(text)) {
      loadExtras().then(X => { mfRef.current = X.morphFill(text, { bot, refreshIndividuals }); }).catch(() => missBot('잠깐 연결이 안 됐어요. 한 번 더 말씀해 주세요 🙂'));
      return;
    }
    /* v1.9.50 다른 명령들 — 묻는 동안의 답은 그 명령으로 */
    {
      const cmd = (CMD_RUN.find(([re]) => re.test(text)) || [])[1] || cmdRef.current;
      if (cmd) {
        loadExtras().then(X => { cmdRef.current = X[cmd](text, { bot, refreshIndividuals, navigate }) ? cmd : null; })
          .catch(() => missBot('잠깐 연결이 안 됐어요. 한 번 더 말씀해 주세요 🙂'));
        return;
      }
    }
    /* v1.9.39 이어 묻는 중이면 대답부터. 대답이 아니면('pass') 묻기를 멈추고 그 말을 평소대로 */
    if (fuRef.current && window.CREG_EXTRAS) {
      const r = window.CREG_EXTRAS.followUp(text, null, fuCtx());
      fuRef.current = r === true;
      if (r === false) setMessages(ms => [...ms]);   // 묻기가 끝났으면(모름 포함) 다시 그려 맨 아래 저장 칩이 뜨게
      if (r !== 'pass') return;
    }
    /* v1.9.19 알 개수를 여쭌 뒤 — "2개", "두 개요", "몰라" 같은 짧은 답을 받습니다.
       다른 말씀이면 산란은 개수 없이 담아두고, 새 문장을 그대로 해석합니다(기록이 사라지지 않게). */
    if (hatchAskRef.current) {
      const { fact: f, max } = hatchAskRef.current; hatchAskRef.current = null;
      const t = String(text).trim();
      const KN = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4 };
      const m = t.match(/^(\d{1,2})\s*(마리|명|개)?/) || t.match(/^(한|하나|두|둘|세|셋|네|넷)\s*(마리|명|개)/);
      const n = m ? (KN[m[1]] || parseInt(m[1], 10)) : 0;
      if (n > 0 && n <= Math.max(max || 2, 9) && t.length <= 14) {
        pushPending([{ ...f, data: { ...f.data, count: String(n) } }], { name: f.targetName });
        return;
      }
      if (/^(아직|안\s*나|아니|없어|0\s*마리)/.test(t)) { bot('네, 기록 없이 넘어갈게요 🙂 나오면 다시 말씀해주세요.'); return; }
      // 다른 말씀이면 새 문장으로 해석합니다 (마릿수 없는 부화는 아기가 등록되지 않아 담지 않습니다)
    }
    if (layAskRef.current) {
      const f = layAskRef.current; layAskRef.current = null;
      const t = String(text).trim();
      const KN = { 한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4 };
      const m = t.match(/^(\d{1,2})\s*(개|알)?/) || t.match(/^(한|하나|두|둘|세|셋|네|넷)\s*(개|알)/);
      const n = m ? (KN[m[1]] || parseInt(m[1], 10)) : 0;
      if (n > 0 && n <= 9 && t.length <= 14) {
        pushPending([{ ...f, data: { ...f.data, eggCount: Number(n) } }], { name: f.targetName });
        return;
      }
      if (/^(몰라|모르|아직|글쎄|나중|패스|건너)/.test(t)) { pushPending([f], { name: f.targetName }); return; }
      pushPending([f], { name: f.targetName });
    }
    // 1) 새 이름 등록 확인에 글로 답한 경우
    if (pendingNameRef.current) {
      if (/^(응|네|넵|예|어|그래|맞아|등록|ㅇㅇ|ㅇ)/.test(text)) { doRegister(pendingNameRef.current); return; }
      if (/^(아니|노|취소|ㄴㄴ|ㄴ)/.test(text)) {
        pendingNameRef.current = null; pendingRetargetRef.current = null; heldRef.current = []; heldMorphRef.current = null; heldGenderRef.current = null; heldExternalRef.current = false;
        bot('알겠습니다. 등록하려는 아이 이름을 다시 알려주세요. 🦎');
        return;
      }
      pendingNameRef.current = null; // 다른 문장이면 새로 해석
    }

    // 2) 저장 의도
    /* v1.9.17 — "크범이 예약됐어"가 저장으로 새던 것: 이름이나 기록 낱말이 있으면 저장 말이 아닙니다 */
    if (/(저장|기록해\s*줘|끝|완료|됐어)/.test(text) && text.replace(/\s/g, '').length <= 8
        && !findNamesInText(text, DB.getIndividuals()).length && !/예약|분양|부화|해칭|탈피|산란|메이팅|시즌/.test(text)) {
      goConfirm();
      return;
    }

    /* 2.2) 말로 취소 — "방금 거 취소" · "전부 지워"
       ⚠️ "분양 취소"는 상태 변경이므로 건드리지 않습니다. */
    if (!pendingNameRef.current && !/분양|예약|보유/.test(text)) {
      const tt = text.trim();
      if (RE_UNDO_ALL.test(tt)) {
        const n = pendingRef.current.length;
        updatePending(() => []);
        bot(n ? `담아둔 ${n}건을 모두 지웠어요 🧹` : '아직 담긴 기록이 없어요 🙂');
        return;
      }
      if (RE_UNDO.test(tt)) {
        const cur = pendingRef.current;
        if (!cur.length) {
          /* v1.9.17 — 저장한 뒤에 "방금 거 취소"라고 하시면, 방금 저장한 기록을 지울지 여쭙니다 */
          const ids = lastSavedRef.current.filter(id => DB.getEvents().some(e => e.id === id));
          if (ids.length) {
            bot(`방금 저장한 기록 ${ids.length}건을 지울까요?`, [
              { label: `🗑️ ${ids.length}건 지우기`, kind: 'app-do', value: { op: 'del-saved', ids } },
              { label: '그대로 둘게요', kind: 'memo-skip' },
            ]);
            return;
          }
          bot('아직 담긴 기록이 없어요 🙂'); return;
        }
        const last = cur[cur.length - 1];
        updatePending(p => p.slice(0, -1));
        bot(`"${factLabel(last)}" 지웠어요 🧹` + (cur.length > 1 ? `\n남은 건 ${cur.length - 1}건이에요.` : ''));
        return;
      }
    }

    /* 2.3) 알 사진이라고 알려주는 말 — "알 사진" · "이거 알이야" */
    if (RE_EGGPHOTO.test(text.trim())) { markEggPhoto(); return; }

    // 2.5) 해칭 베이비 이름 답변 대기 중
    if (pendingBabyRef.current) {
      const hf = pendingBabyRef.current;
      pendingBabyRef.current = null;
      if (!/자동|아무|몰라|나중|알아서/.test(text)) {
        const babyNames = text.split(/[,，]/).map(s => s.trim()).filter(Boolean);
        if (babyNames.some(isBadName)) { pendingBabyRef.current = hf; bot(BAD_NAME_MSG); return; }
        if (babyNames.length) {
          hf.data.babyNames = babyNames;
          bot(`좋아요! ${babyNames.join(', ')} — 저장할 때 이 이름으로 등록할게요 🐣`);
          return;
        }
      }
      bot('네, 자동 이름으로 등록할게요 🙂 계속 말씀해주세요.');
      return;
    }

    /* 2.8) v1.9.17 화면 기능을 말로 — 공유·즐겨찾기·KEEP·MY·설정·알림·지우기·합치기 …
       ★ 가계부(2.95)·새 이름 감지(3.5)보다 먼저 봅니다 — "인큐 온도 24도"가 새 개체로, "지출 지워줘"가 새 지출로 새지 않게. */
    {
      const inds0 = DB.getIndividuals();
      const names0 = findNamesInText(text, inds0);
      const t0 = names0[0] || geckoRef.current;
      const ap = planAppChat(text, t0, names0);
      if (ap) { if (names0[0]) setTarget(names0[0]); runApp(ap); return; }
    }

    // 2.9) 주인 정정 / 대상 전환 — "사진은 밤울2호야", "이건 크순이 거야", "이제 크순이 얘기할게"
    const rt = extractRetarget(text);
    if (rt) {
      const all = DB.getIndividuals();
      const strip = s => (s || '').replace(/이$/, '');
      const found = all.find(i => i.name === rt.name) || all.find(i => strip(i.name) === strip(rt.name));
      if (found) { applyRetarget(found, rt.scope); return; }
      if (isBadName(rt.name)) { bot(BAD_NAME_MSG); return; }
      pendingRetargetRef.current = rt;
      pendingNameRef.current = rt.name;
      bot(`${eunneun(rt.name)} 처음 보는 이름이네요.\n새로 등록하고 그 기록을 옮길까요?`, [
        { label: '🦎 네, 등록해주세요', kind: 'register-yes' },
        { label: '아니요, 다시 입력할게요', kind: 'register-no' },
      ]);
      return;
    }

    /* 2.94) 입양처·입양가 (v1.9.10) — 가계부·먹이 규칙보다 먼저 봅니다.
       "새벽피딩에서 데려왔어"의 '피딩'을 먹이로, "30만원에 데려왔어"를 가계부 따로 적기로 새지 않게. */
    const adoptC = adoptClaim(text);
    if (adoptC) {
      const nm0 = findNamesInText(text, DB.getIndividuals());
      const okWeak = !adoptC.weak || (nm0.length && !SUPPLY_WORDS.test(text));
      const who = okWeak ? (nm0[0] || (adoptC.strong ? geckoRef.current : null)) : null;
      if (who) { setTarget(who); bot(applyAdopt(who, adoptC)); follow({ adopt: who.id, date: parseKDate(text) }); return; }
    }
    /* v1.9.39 "크윤이 입양했어"처럼 값 없이 데려온 말만 — 얼마에·어디서를 여쭙니다 */
    const adoptSaid = ADOPT_STRONG.test(text) && !/[?？]\s*$/.test(text);
    if (adoptSaid && !adoptC) {
      const who = findNamesInText(text, DB.getIndividuals())[0];
      if (who) { markAdopted(who.id); refreshIndividuals(); setTarget(who); follow({ adopt: who.id, date: parseKDate(text) }); return; }
    }
    // 처음 보는 이름이면 등록한 뒤에 적습니다 (그동안 가계부·먹이로 새지 않게)
    const adoptHeld = adoptC && adoptC.strong ? adoptC : null;

    // 2.945) v1.9.63 "초초 몇 마리야?" — 이름 없이 마릿수를 물으면 모프·성별로 세어 드립니다
    const hq = answerHerdQuery(text);
    if (hq) { bot(hq); return; }

    // 2.95) 가계부 — 돈 이야기는 개체가 아니라 가계부로 보냅니다
    const lq = answerLedgerQuery(text);
    if (lq) { bot(lq); return; }
    const led = adoptHeld ? null : extractLedger(text);
    if (led) {
      updatePending(p => [...p, { type: 'ledger', data: led.data, date: led.date, targetId: null, targetName: '💰 가계부' }]);
      bot(`${led.data.flow === 'out' ? '💸 지출' : '💰 수입'} · ${led.data.category} ${wonText(led.data.amount)} 담아뒀어요.\n`
        + `가계부 탭에서 항목·개체 연결은 나중에 고칠 수 있어요.\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.`, [
        { label: '💾 이제 저장할래', kind: 'save' },
      ]);
      return;
    }

    // 3) 해석
    const inds = DB.getIndividuals();
    const names = findNamesInText(text, inds);
    const spotsC = spotsClaim(text);
    const factText = adoptHeld && adoptHeld.source ? text.split(adoptHeld.source).join(' ') : text;
    const facts = spotsC ? [] : extractFacts(factText);
    const morph = extractMorph(text);
    const date = parseKDate(text);

    const prevTarget = geckoRef.current;   // v1.9.40 "얘 아빠가 마인이야"의 "얘"
    let target = geckoRef.current;
    if (names.length) { target = names[0]; setTarget(names[0]); }
    /* v1.9.41 "아빠마인이" · "엄마는 크동이야" — 부모 이름만 말하면 그 부모가 대상이 되지 않게(예전: 마인이 혈통 조회로 새고 저장 안 됨) */
    if (names.length && !QUESTION_RE.test(text) && !/누구|뭐|몰라/.test(text)) {
      const pw = [/(?:아빠|아비)(?:는|가|:)?\s*([가-힣A-Za-z0-9]+)/, /(?:엄마|어미)(?:는|가|:)?\s*([가-힣A-Za-z0-9]+)/].map(re => { const m = text.match(re); return m && nameFromWord(m[1], inds); }).filter(Boolean);
      if (pw.length && names.every(n => pw.some(p => p.id === n.id))) {
        if (!prevTarget || pw.some(p => p.id === prevTarget.id)) { setTarget(prevTarget); bot('어느 아이의 부모인지 이름과 함께 알려주세요 🙂\n예) "크얌이 아빠는 마인이야"'); return; }
        target = inds.find(i => i.id === prevTarget.id) || prevTarget; setTarget(target);
      }
    }

    /* 3.02) v1.9.15 산란·알을 말로 고치기 — 잇기("크롱은 크순 1차 알에서 나왔어")·부화 마릿수·메이팅/산란 날짜·알 개수.
       ★ 여러 아이 담기(3.1)·동배 묶기(3.05)보다 먼저 봅니다 — 이름이 둘이라 거기로 새면 '2마리 해칭'으로 잘못 담깁니다. */
    {
      const bp = planBreedChat(text, target, names);
      if (bp) { runBreed(bp); return; }
    }

    /* 3.05) 동배 묶기 · 짝 추천 · 모프 계산 — 혈연을 다루는 말들
       ★ 순서가 중요합니다. 이 검사는
         · "여러 아이 한 번에"(3.1)보다 앞 — "크온이랑 크심이 클러치야"가 산란 기록으로 새지 않게
         · 질문 답변(3.45)보다 앞      — "누구랑 붙일까?"의 "누구"를 새 이름으로 오해하지 않게 */
    {
      const twoOrMore = names.filter((n, i2) => names.findIndex(x => x.id === n.id) === i2);
      // (가) "크영이 동배 취소" — 묶기보다 먼저 봅니다 ("동배"가 들어 있어 순서가 중요)
      if (/동배\s*(취소|해제|아니|풀어)|동배\s*표시\s*(취소|해제|지워)/.test(text) && target) {
        DB.unlinkClutch(target.id); refreshIndividuals();
        bot(`${target.name}의 동배 표시를 풀었어요.`);
        return;
      }
      // (나) "크영이랑 크공이는 동배야" — 데려온 아이들의 형제 관계를 직접 묶습니다
      if (/동배|한\s*배|같은\s*배|클러치|남매|형제|자매|같은\s*알/.test(text) && !/붙|메이팅|교배/.test(text)) {
        let group = twoOrMore;
        if (group.length === 1 && target && group[0].id !== target.id) group = [target, group[0]];
        if (group.length >= 2) {
          const r = DB.linkClutch(group.map(g => g.id));
          refreshIndividuals();
          const fresh = DB.getIndividuals();
          const fam = fresh.filter(i => i.clutchGroup && i.clutchGroup === r.group);
          bot(`${fam.map(i => i.name).join(' · ')} — ${fam.length}마리를 같은 클러치(동배)로 묶었어요 🧬\n`
            + '프로필 혈통에 동배로 표시되고, 서로 메이팅하려 하면 제가 먼저 말씀드릴게요.\n'
            + '잘못 묶였으면 "크영이 동배 취소"라고 말씀해 주세요.');
          return;
        }
        if (group.length < 2) {
          bot('어느 아이들이 동배인지 두 마리 이상 알려주세요 🙂\n예) "크영이랑 크공이는 동배야"');
          return;
        }
      }
      // (다) "크한이랑 크룡이 붙이면 뭐 나와?" — 모프 계산
      if (twoOrMore.length >= 2 && /(붙이|메이팅|교배|합사)/.test(text) && /(뭐|무슨|어떤|모프|나와|나올|나오|확률|어때|괜찮)/.test(text)) {
        bot(morphAnswer(twoOrMore[0], twoOrMore[1]));
        return;
      }
      // (라) "크한이 짝 추천" · "크한이랑 누구 붙이면 좋을까?"
      if (/(짝|파트너|메이팅|교배|합사)/.test(text) && /(추천|누구|누굴|어떤\s*애|골라|좋을까|어울)/.test(text)) {
        const who = twoOrMore[0] || target;
        if (!who) { bot('어느 아이의 짝을 찾아드릴까요? 이름을 알려주세요 🦎'); return; }
        bot(mateAnswer(who));
        return;
      }
      // (마) "크한이랑 크룡이 무슨 사이야?"
      if (twoOrMore.length >= 2 && /(사이|관계|촌수|혈연|근친)/.test(text)) {
        const r = relationOf(twoOrMore[0], twoOrMore[1]);
        bot(r ? mateWarning(twoOrMore[0], twoOrMore[1]).text
              : `${twoOrMore[0].name}랑 ${twoOrMore[1].name}는 기록상 혈연이 겹치지 않아요.\n붙이셔도 괜찮습니다 🙂`);
        return;
      }
    }

    /* 3.1) 여러 아이에게 같은 기록 — "크한이랑 크범이 밥 줬어"
       예전엔 둘째 이름을 메이팅 상대로 오해했습니다.
       메이팅·혈통·프로필 정정 문장은 예전 길로 그대로 보냅니다. */
    if (names.length >= 2 && facts.length && !RE_MATE.test(text) && !morph
        && !/아빠|아비|엄마|어미/.test(text) && !detectProfileClaim(text)) {
      const all = [];
      names.forEach(g => facts.forEach(f => all.push({ ...f, targetId: g.id, targetName: g.name })));
      updatePending(p => [...p, ...all]);
      bot(`${names.map(g => g.name).join(' · ')} — ${names.length}마리에 같이 담았어요 🦎\n`
        + facts.map(f => '· ' + factLabel(f)).join('\n')
        + '\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.', [
        { label: '💾 이제 저장할래', kind: 'save' },
      ]);
      return;
    }

    // 메이팅 파트너: 등록 개체 → "상대/파트너 ○○" → 문장 속 다른 이름(미등록 포함)
    const mating = facts.find(f => f.type === 'mating');
    let unregPartner = null;                            // 미등록 파트너 이름 (등록 유도용)
    let mateWarnLine = '';                              // 너무 가까운 사이면 담기 전에 알려드립니다
    if (mating) {
      const partner = names.find(n => target && n.id !== target.id);
      if (partner) { mating.data.partnerId = partner.id; mating.data.partnerName = partner.name; }
      else {
        const pm = text.match(/(?:상대|파트너)(?:는|은)?\s*([가-힣A-Za-z0-9]+)/);
        if (pm) {
          const pn = pm[1].replace(/(이랑|랑|이야|이고|이에요|예요|야|고|임)$/, '');
          mating.data.partnerName = pn; unregPartner = pn;
        } else {
          const others = extractPartnerNames(text, target ? target.name : '');
          if (others.length) { mating.data.partnerName = others[0]; unregPartner = others[0]; }
        }
      }
      // 상대를 알아냈으면 혈연부터 짚어드립니다 (막지는 않고 알려만 드립니다)
      if (mating.data.partnerId && target) {
        const w = mateWarning(target, inds.find(i => i.id === mating.data.partnerId), inds);
        if (w) mateWarnLine = w.text;
      }
    }

    // 3.4) "이름은/이름이 ○○야" 명시 선언 → 최우선 인식
    const decl = !names.length ? extractNameDecl(text) : null;
    if (decl) {
      if (isBadName(decl)) { bot(BAD_NAME_MSG); return; }
      const existing = inds.find(i => i.name === decl);
      if (existing) { setTarget(existing); target = existing; }
    }

    /* 3.45) 물어보는 말이면 기록에서 먼저 답을 찾습니다.
       이 검사를 새 이름 감지보다 먼저 두는 이유:
       "다음 산란 언제쯤?" 같은 질문의 "다음"을 새 개체 이름으로 오해하는 걸 막기 위해서입니다. */
    if (target) {
      const qa0 = answerQuery(target, text);
      if (qa0) { bot(qa0); return; }
    }

    // 3.5) 새 주체(미등록) 감지 — 보수적으로:
    //  - 문장에서 기존 개체명을 찾았으면 새 등록을 묻지 않음
    //  - 단독 이름이거나, 기록할 내용(무게·모프·성별 등)이 함께 있을 때만 등록 확인
    //  - 물음표로 끝나는 질문은 이름 선언이 아니므로 등록을 묻지 않음
    let newSubject = null;
    const looksLikeQuestion = QUESTION_RE.test(text);
    if (decl && !inds.some(i => i.name === decl)) {
      newSubject = decl;
    } else if (!names.length && !looksLikeQuestion) {
      const singleWord = text.trim().split(/\s+/).length === 1;
      const genderAssert = !!genderClaim(text);
      /* v1.9.66 대표님 2026-11-20 "점이 많아를 더럽게 못 알아먹어" — 크온이와 이야기하던 중 "점이많아"·"점이 많아"를
         새 이름("점이많아"·"점이")으로 잡아 등록을 물었습니다. 점 이야기로 알아들은 말의 낱말은 이름 후보가 아닙니다 */
      const c0 = guessNewName(text, inds, !!target);
      const c = c0 && spotsC && /점/.test(c0) ? null : c0;
      const profileSaid = !!(adoptHeld || spotsC || adoptSaid);
      if (c && isBadName(c) && (singleWord || facts.length || morph || genderAssert || profileSaid)) {
        bot(BAD_NAME_MSG);
        return;
      }
      if (!target) {
        if (c && (singleWord || facts.length || morph || genderAssert || profileSaid)) newSubject = c;
      } else if (!mating) {
        if (c && c !== target.name && (facts.length || morph || genderAssert || profileSaid)) newSubject = c;
      }
    }

    /* v1.9.36 "빛산5호 태어났어" (대표님 2026-10-25) — 처음 보는 "○○N호"여도 이름 앞부분이 같은 형제(빛산1~4호)가 있으면
       새 등록을 묻지 않고 그 형제들 엄마의 해칭 1마리(이름은 형제들 띄어쓰기에 맞춰)로 담습니다. 어느 알인지·저장은 평소 해칭과 같습니다 */
    const sibHatch = !names.length && facts.find(f => f.type === 'hatching');
    const sib = sibHatch && sibParentOf(text, inds);
    if (sib) {
      sibHatch.data = { ...sibHatch.data, count: '1', babyNames: [sib.name], sireId: sib.dad && sib.dad.id };
      bot(`🐣 ${eunneun(sib.name)} 형제들처럼 ${sib.mom.name}(엄마)${sib.dad ? ' × ' + sib.dad.name + '(아빠)' : ''} 아이로 담아요.`);
      target = sib.mom; setTarget(sib.mom); newSubject = null;
    }
    /* v1.9.37 아빠 이름으로 부화를 말하면("크산이 새끼 2마리 나왔어" — 크산이는 수컷) 그 아빠의 알을 품은 엄마에게 붙입니다.
       예전엔 아빠가 엄마로 저장되고(아빠 칸은 비고) 아기 이름도 "산1호"처럼 지어졌습니다 */
    const dadHatch = target && target.gender === 'male' && facts.find(f => f.type === 'hatching');
    if (dadHatch) {
      dadHatch.data = { ...dadHatch.data, sireId: target.id };
      const rows = clutchRows().filter(r => r.waiting && r.dadId === target.id), moms = [...new Set(rows.map(r => r.e.individualId))];
      if (!moms.length) { bot(`${eunneun(target.name)} 수컷이라 알을 품은 엄마가 필요해요 🙂\n"엄마 이름 새끼 2마리 나왔어"처럼 알려주세요.`); return; }
      if (moms.length > 1) {
        bot(`${target.name} 짝 중에 알을 품은 엄마가 여럿이에요. 어느 알에서 나왔나요? 🐣`, rows.map(r => ({ label: `${r.pairName} ${r.nth}차 (${fmtDate(r.e.date)} 산란)`, kind: 'hatch-clutch',
          value: { layingId: r.e.id, nth: r.nth, eggs: r.units.length, fact: { ...dadHatch, date, targetId: r.e.individualId, targetName: r.momName }, rest: [] } })));
        return;
      }
      const mom = inds.find(i => i.id === moms[0]);
      bot(`🐣 ${eunneun(target.name)} 아빠라서 ${mom.name}(엄마) 알로 담을게요.`);
      target = mom; setTarget(mom);
    }
    // 4) 새 개체 등록 플로우
    if (newSubject) {
      pendingNameRef.current = newSubject;
      heldRef.current = [...heldRef.current, ...facts.map(f => ({ ...f, date }))];
      if (morph) heldMorphRef.current = morph;
      heldProfileRef.current = (adoptHeld || spotsC || adoptSaid) ? { adopt: adoptHeld, spots: spotsC && spotsC.value, ask: adoptSaid && (date || todayStr()) } : null;
      // 성별 미리 캡처 (메이팅 문장 제외)
      if (!mating) {
        const gc = genderClaim(text);
        if (gc) heldGenderRef.current = gc.value;
      }
      // 외부 개체 캡처: "마인이 외부 개체야"
      if (/외부/.test(text)) heldExternalRef.current = true;
      bot(`${eunneun(newSubject)} 처음 보는 이름이네요.\n새 개체로 등록할까요?`, [
        { label: '🦎 네, 등록해주세요', kind: 'register-yes' },
        { label: '아니요, 다시 입력할게요', kind: 'register-no' },
      ]);
      return;
    }
    if (!target) {
      /* ★ "알에서 태어났어"처럼 **누구인지 말씀 안 하시고 부화만** 말씀하신 경우.
         예전엔 "누구인가요?" 하고 물어서, 다음에 말씀하신 이름을 **새 개체로 등록**해버렸습니다
         (2026-09-11 대표님 제보: "빛산2호"가 새 아이로 등록될 뻔했습니다).
         이제는 지금 품고 있는 알을 늘어놓고, 고르시면 그 산란 기록을 부화로 바꿉니다.
         고른 뒤 마릿수를 묻는 길(hatch-clutch → hatch-count)은 대상이 있을 때와 똑같이 씁니다. */
      const hatchOnly = facts.find(f => f.type === 'hatching');
      if (hatchOnly && !morph) {
        const alive = clutchRows().filter(r => r.waiting);
        if (!alive.length) {
          bot('지금 품고 있는 알이 없어요 🥚\n산란을 먼저 적어주시면 부화도 이어서 적어드릴게요.\n예) "크빛이 알 2개 낳았어"');
          return;
        }
        const inds2 = DB.getIndividuals();
        bot(alive.length === 1
            ? '축하드려요! 🐣 이 알에서 나온 게 맞을까요?'
            : `지금 품고 있는 알이 ${alive.length}개 있어요.\n어느 알에서 나왔나요? 🐣`,
          alive.map(r => {
            const mom = inds2.find(i => i.id === r.e.individualId);
            const f = { ...hatchOnly, date, targetId: r.e.individualId, targetName: (mom && mom.name) || r.momName };
            return {
              label: `${r.pairName} ${r.nth}차 (${fmtDate(r.e.date)} 산란)`,
              kind: 'hatch-clutch',
              value: { layingId: r.e.id, nth: r.nth, eggs: r.units.length, fact: f, rest: [] },
            };
          }));
        return;
      }
      bot('등록하려는 아이가 누구인가요? 이름을 알려주세요. 🦎');
      return;
    }

    // 5) 보류돼 있던 기록(사진 등)에 대상 확정
    if (heldRef.current.length) {
      const flushed = heldRef.current.map(f => ({ ...f, targetId: target.id, targetName: target.name }));
      heldRef.current = [];
      pushPending(flushed, target);
    }

    // (질문 답변은 3.45에서 이미 처리했습니다 — 보류 기록이 대상에 붙은 뒤 한 번 더 확인)
    const qa = answerQuery(target, text);
    if (qa) { bot(qa); return; }

    /* 5.52) 점 (v1.9.10) — "꼬리점 2개" · "무점이야" → 연필 창의 '점' 칸 */
    /* v1.9.67 "이름 바꿀래"처럼 새 이름 없이 바꾸고 싶다고만 하면 — 새 이름을 여쭙니다 (예전엔 '바꿀래'를 새 개체로 등록하려 했습니다) */
    if (target && /이름/.test(text) && /(바꿀래|바꾸고\s*싶|바꿔\s*줘|바꿔줘|바꿀까|변경|고칠래|고쳐\s*줘)/.test(text) && !detectNameClaim(text)) {
      bot(`${target.name}의 새 이름을 알려주세요 ✏️\n예) "이름 ${target.name}2로 바꿔줘"`); return;
    }
    if (spotsC) { bot(applySpots(target, spotsC.value)); return; }

    /* 5.54) 이미 적힌 값과 다른 정보가 들어온 경우 — 말없이 덮어쓰지 않고 여쭤봅니다.
       "고쳐줘"라는 말이 없어도 됩니다. 값이 같거나 아직 비어 있으면 평소대로 흘려보냅니다. */
    if (!sib) {   // v1.9.36 형제 이름으로 해칭을 담았으면 "어제 태어났어"를 엄마 생일로 읽지 않습니다
      const cur = DB.getIndividuals().find(i => i.id === target.id) || target;
      const plan = planProfileFix(cur, text, DB.getIndividuals(), morph);
      if (plan && plan.kind === 'future') {
        /* v1.9.6 — 막다른 답 대신 "혹시 작년인가요?"를 여쭤보고 버튼으로 바로 고칩니다 */
        const prev = prevYearISO(plan.value);
        const fromNow = (cur && cur.hatchDate) || '';
        missBot(`${fmtDate(plan.value)}은 아직 오지 않은 날짜예요 🙂` + (prev ? `\n혹시 ${fmtDate(prev)}인가요?` : '\n연도까지 넣어서 다시 알려주시겠어요?\n예) "2025년 12월 11일"'),
          prev ? [
            { label: `✅ 네, ${fmtDate(prev)}`, kind: 'fix', value: { field: 'hatchDate', from: fromNow, to: prev, targetId: cur.id } },
            { label: '다시 쓸게요', kind: 'date-retry' },
          ] : [], cur);
        return;
      }
      if (plan && plan.kind === 'nameBad') {
        bot(`${plan.reason} 🙂 다른 이름으로 알려주시겠어요?`);
        return;
      }
      if (plan && plan.kind === 'apply') { applyFix(cur, plan.field, plan.from, plan.to); return; }
      if (plan && plan.kind === 'ask') {
        bot(`잠깐만요 — 지금 ${cur.name}의 ${eunneun(PROFILE_LABEL[plan.field])} ` +
          `${euroWord(profileText(plan.field, plan.from))} 적혀 있어요.\n` +
          `${euroWord(profileText(plan.field, plan.to))} 고칠까요?` +
          (plan.sibs > 1 ? `\n(고치면 같이 나온 ${plan.sibs}마리와 부화 기록도 함께 옮겨져요)` : ''), [
            { label: `✅ 네, ${profileText(plan.field, plan.to)}`, kind: 'fix',
              value: { field: plan.field, from: plan.from, to: plan.to, targetId: cur.id } },
            { label: `아니요, ${profileText(plan.field, plan.from)} 그대로`, kind: 'fix-no',
              value: { field: plan.field, from: plan.from } },
          ]);
        return;
      }
    }

    // 5.55) 혈통
    /* v1.9.40 "마동이들이랑 아빠가 같아" · "엄마도 같아" → 형제들의 부모를 그대로 잇습니다(extras sibParents) */
    if (/(랑|하고|와|과)\s*(다\s*)?(아빠|아비|엄마|어미|부모|엄빠)\S*\s*(같|동일)|^(근데\s*)?(아빠|엄마|부모|엄빠)(도|가|는)?\s*(다\s*)?(같|동일)/.test(text)) {
      loadExtras().then(X => { if (!X.sibParents(text, { names, prev: prevTarget, bot, setTarget, refreshIndividuals })) bot('누구랑 같은지 이름을 알려주세요 🙂\n예) "마동1호랑 아빠가 같아"'); }).catch(() => {});
      return;
    }
    const sireM = text.match(/(?:아빠|아비)(?:는|가|:)?\s*([가-힣A-Za-z0-9]+)/);
    const damM = text.match(/(?:엄마|어미)(?:는|가|:)?\s*([가-힣A-Za-z0-9]+)/);
    if (sireM || damM) {
      const clean = w => (w || '').replace(/(이에요|입니다|이야|이고|예요|이다|야|고|임)$/, '');
      const sP = sireM && nameFromWord(sireM[1], inds), dP = damM && nameFromWord(damM[1], inds);
      const sw = sP ? sP.name : clean(sireM && sireM[1]);
      const dw = dP ? dP.name : clean(damM && damM[1]);
      // 부/모로 언급된 이름을 제외한 나머지를 혈통 대상(주체)으로 재결정
      // (예: "크범이 아들 크범5호 어미는 크범이야" → 크범이가 앞에 나와도 대상은 크범5호)
      const parentNames = [sw, dw].filter(Boolean);
      const subjectCandidates = names.filter(n => !parentNames.includes(n.name));
      if (subjectCandidates.length) { target = subjectCandidates[0]; setTarget(subjectCandidates[0]); }
      else if (prevTarget && !parentNames.includes(prevTarget.name)) { target = inds.find(i => i.id === prevTarget.id) || prevTarget; setTarget(target); }
      if (!target || parentNames.includes(target.name)) { setTarget(prevTarget); bot('어느 아이의 부모인지 이름과 함께 알려주세요 🙂\n예) "크얌이 아빠는 마인이야"'); return; }
      if (/누구|뭐|몰라/.test(sw + dw)) {
        const fresh0 = DB.getIndividuals();
        const sire = fresh0.find(i => i.id === target.sireId);
        const dam = fresh0.find(i => i.id === target.damId);
        bot(`${target.name}의 혈통이에요 🧬\n부(아빠): ${sire ? sire.name : '미등록'}\n모(엄마): ${dam ? dam.name : '미등록'}`);
        return;
      }
      const lines = [], chips = [];
      const fresh = DB.getIndividuals();
      /* v1.9.42 없는 이름이면 버튼 한 번으로 등록+연결 — "크뿡이야"는 크뿡이(이름 끝 '이'를 남깁니다) */
      const nn = (raw) => (raw || '').replace(/(에요|예요|입니다|이다|야|고|임|요|래|랑)$/, '');
      [['sireId', sw, sireM, '부(아빠)'], ['damId', dw, damM, '모(엄마)']].forEach(([role, w, m, lab]) => {
        if (!w) return;
        const p = fresh.find(i => i.name === w);
        /* v1.9.64 동명이크레 — 데려온 아이·외부 아이의 부모를, 이름이 같은 외부 개체에 바로 잇지 않고 먼저 여쭙니다 */
        if (p && target[role] !== p.id && parentNeedsAsk(target, p)) {
          const kidsOfP = fresh.filter(i => i.sireId === p.id || i.damId === p.id).map(i => i.name);
          lines.push(`${lab} — 이미 등록된 ${p.name}${p.adoptFrom ? `(${p.adoptFrom})` : p.isExternal ? '(외부)' : ''}가 있어요.`
            + (kidsOfP.length ? `\n지금 ${p.name}의 자식으로 이어진 아이: ${kidsOfP.slice(0, 6).join(', ')}${kidsOfP.length > 6 ? ' …' : ''}` : '')
            + `\n${target.name}의 ${role === 'sireId' ? '아빠' : '엄마'}가 이 ${p.name}와 같은 아이인가요? 이름만 같은 다른 아이면 혈통이 엉켜요.`);
          chips.push({ label: `✅ 같은 ${p.name}예요`, kind: 'parent-same', value: { pid: p.id, role, targetId: target.id } },
            { label: `🆕 다른 ${p.name}예요 (따로 등록)`, kind: 'parent-new', value: { name: p.name, role, targetId: target.id } });
          return;
        }
        if (p) { DB.updateIndividual(target.id, { [role]: p.id }); lines.push(`${lab} ${p.name} 🧬 연결 완료`); return; }
        const n = nn(m[1]);
        if (!n || isBadName(n)) { lines.push(`"${w}"는 아직 없는 아이예요. 먼저 등록해주시면 연결해드릴게요.`); return; }
        lines.push(`${lab} "${n}"는 아직 없는 아이예요.\n남의 아이면 [외부 개체로]를 눌러주세요. 등록하고 바로 연결해요.`);
        chips.push({ label: `🔗 ${n} 외부 개체로 등록·연결`, kind: 'ext-parent', value: { name: n, role, targetId: target.id } },
          { label: `🦎 ${n} 내 아이로 등록·연결`, kind: 'ext-parent', value: { name: n, role, targetId: target.id, mine: true } });
      });
      refreshIndividuals();
      geckoRef.current = DB.getIndividuals().find(i => i.id === target.id) || target;
      bot(`${target.name} 혈통 정보예요.\n${lines.join('\n')}\n프로필에서 가계도로 확인할 수 있어요.`, chips.length ? chips.concat([{ label: '아니요, 다시 쓸게요', kind: 'memo-skip' }]) : undefined);
      return;
    }

    /* 5.555) 알 하나만 콕 집어 말하기 — "알 하나는 곰팡이야" · "2번 알 무정란이야"
       알별 기록은 저장된 산란 기록 위에서 바로 고칩니다(담아두지 않습니다). */
    {
      const ef = extractEggFix(text);
      /* 알을 콕 집지 않은 "해칭했어"는 알별 수정이 아니라 보통의 부화 기록입니다.
         (v4.8에서 이걸 구분 못 해 해칭이 엉뚱한 클러치에 붙고 베이비도 안 생겼습니다) */
      if (ef && target && (ef.status !== 'hatched' || ef.explicitEgg)) {
        const rows = clutchRows().filter(r => r.e.individualId === target.id);
        if (!rows.length) { bot(`${target.name}는 아직 산란 기록이 없어요 🥚`); return; }
        /* v1.9.15 "1차"·산란 날짜로 짚으셨으면 그 산란에 — 부화일은 산란일이 아닌 다른 날짜가 있으면 그날 */
        const dts = datesIn(text);
        const hDate = dts.find(d => rows.every(r => r.e.date !== d)) || '';
        if (nthIn(text) || dts.some(d => rows.some(r => r.e.date === d))) {
          const pk = pickClutch(rows, text, dts);
          if (pk.length === 1) { applyEggFix(pk[0].e.id, ef, hDate); return; }
          if (pk.length > 1) {
            bot(`${target.name}의 어느 산란인가요? 🥚`, pk.map(r => ({
              label: `${r.nth}차 · ${fmtDate(r.e.date)} 산란${r.dadName ? ' · ' + r.dadName : ''}`,
              kind: 'egg-fix', value: { layingId: r.e.id, fix: ef, date: hDate } })));
            return;
          }
        }
        /* 지금 품고 있는 알 중에서 고릅니다. 여러 개면 말없이 찍지 않고 여쭤봅니다.
           대기로 돌리기는 이미 결과가 난 알이 있는 산란에서 찾습니다. */
        const alive = ef.status === 'pending'
          ? rows.filter(r => r.units.some(u => u.status !== 'pending')).slice(-3)
          : rows.filter(r => r.waiting);
        if (alive.length > 1) {
          bot(`${target.name}는 지금 품고 있는 알이 ${alive.length}개예요.\n어느 산란인가요? 🥚`,
            alive.map(r => ({
              label: `${r.nth}차 (${fmtDate(r.e.date)} 산란 · ${r.d >= 0 ? whenWord(r.etaISO) : dayWord(-r.d) + ' 지남'})`,
              kind: 'egg-fix', value: { layingId: r.e.id, fix: ef, date: hDate },
            })));
          return;
        }
        applyEggFix((alive[0] || rows[rows.length - 1]).e.id, ef, hDate);
        return;
      }
    }

    // 5.56) 분양 상태 변경
    if (/분양\s*가능/.test(text)) {
      const pm2 = text.match(/(\d+(?:\.\d+)?)\s*만\s*원?/);
      const patch = { status: 'available' };
      if (pm2) patch.salePrice = String(Math.round(parseFloat(pm2[1]) * 10000));
      DB.updateIndividual(target.id, patch);
      refreshIndividuals();
      bot(`${target.name}, 분양가능으로 올려뒀어요 🏷️${patch.salePrice ? ` · ${Number(patch.salePrice).toLocaleString()}원` : ''}\n가계부 탭 › 분양에서 볼 수 있어요.`);
      return;
    }
    if (/예약(?:됐|중|으로|잡혔)/.test(text) && /분양|예약/.test(text) && !/병원|부화|해칭/.test(text)) {
      DB.updateIndividual(target.id, { status: 'reserved' });
      refreshIndividuals();
      bot(`${target.name}, 예약중으로 바꿔뒀어요 📌`);
      return;
    }
    if (/분양\s*(취소|내려|중단)|보유(중)?으?로/.test(text)) {
      DB.updateIndividual(target.id, { status: 'own' });
      refreshIndividuals();
      bot(`${target.name}, 다시 보유중으로 돌려뒀어요 🏠`);
      return;
    }

    if (/((할까|좋을까|될까|괜찮을까)(요)?\s*[?？]?\s*$)|추천해|추천\s*좀/.test(text)) {
      bot(`좋은 질문이에요! 다만 지금 제 머리는 기록 정리 전용이라, 판단이 필요한 상담은 아직 어려워요 🙏\n(적어둔 기록은 얼마든지 찾아드려요 — "${target.name} 기록 보여줘"처럼요)\n이 내용을 ${target.name} 메모로 남겨둘까요?`, [
        { label: '📝 메모로 남기기', kind: 'memo-save', value: { text, date, targetId: target.id, targetName: target.name } },
        { label: '괜찮아요', kind: 'memo-skip' },
      ]);
      return;
    }

    // 6) 모프 → 프로필에 즉시 반영
    let morphLine = null;
    if (morph) morphLine = applyMorph(target, morph);

    // 7) 성별 언급 → 프로필 반영 ("수컷이야" 등 단정 표현만, 메이팅 문장 제외)
    let genderPhrases = [];
    if (!mating) {
      const gc = genderClaim(text);
      if (gc) {
        genderPhrases = gc.phrases;
        const gv = gc.value;
        const was = (DB.getIndividuals().find(i => i.id === target.id) || target).gender;
        DB.updateIndividual(target.id, { gender: gv });
        refreshIndividuals();
        geckoRef.current = { ...geckoRef.current, gender: gv };
        missRef.current = 0;
        morphLine = (morphLine ? morphLine + '\n' : '') + (was === gv
          ? `${target.name}는 이미 ${euroWord(genderLabel(gv))} 적혀 있어요 ✅`
          : `${target.name}, ${euroWord(genderLabel(gv))} 적어뒀어요 ✅`);
      }
    }

    // 8) 기록 분배
    if (!facts.length) {
      const leftover = text
        .replace(new RegExp(escapeReg(target.name), 'g'), '')
        .replace(morph ? new RegExp('모프(는|가)?\\s*' + escapeReg(morph) + '(야|이야|이에요|예요|입니다|임)?', 'g') : /$^/, '')
        .replace(genderPhrases.length ? new RegExp(genderPhrases.map(escapeReg).join('|'), 'g') : /$^/, '')
        .replace(/[\s,.!?~은는이가도야]/g, '');

      if (leftover.length < 2) {
        // 이름/모프만 말한 경우
        if (morphLine) {
          bot(`${morphLine}\n다른 이야기도 들려주세요. 몸무게·메이팅·산란·탈피·사진 뭐든 좋아요 🙂`);
        } else {
          // 사용법 예시는 대화 첫 인사에서 한 번만 보여드립니다 (매번 나오면 길어서 읽히지 않습니다)
          bot(`${igunyo(target.name)}! 무슨 이야기인가요? 🦎`);
        }
        return;
      }

      // 질문형 문장 → 먼저 기록에서 답을 찾아 읽어주고, 그래도 모르면 메모 여부를 여쭤봅니다
      if (QUESTION_RE.test(text) && !HEALTH_RE.test(text)) {
        const fresh = DB.getIndividuals().find(i => i.id === target.id) || target;
        missBot(`${recordSummary(fresh)}\n\n혹시 찾으시던 내용이 아니면, 이 질문을 메모로 남겨둘까요?`, [
          { label: '📝 메모로 남기기', kind: 'memo-save', value: { text, date, targetId: target.id, targetName: target.name } },
          { label: '괜찮아요', kind: 'memo-skip' },
        ], target);
        return;
      }

      /* v1.9.67 "메모해줘 다리가 약해" · "다리가 약해 메모해줘" → 그 내용을 메모로 (예전엔 '못 알아들었어요') */
      const memoCmd = text.match(/^\s*메모\s*(?:좀\s*)?(?:해\s*줘|해\s*주세요|해|로|남겨\s*줘|:)?\s*[,:]?\s*(.+)$/)
        || text.match(/^(.+?)\s*(?:이?라고\s*)?메모\s*(?:좀\s*)?(?:해\s*줘|해\s*주세요|해|남겨\s*줘|남겨)\s*[.!~]*$/);
      if (memoCmd && memoCmd[1] && memoCmd[1].trim().length > 1) {
        const note = memoCmd[1].trim();
        updatePending(p => [...p, { type: 'memo', data: { notes: note }, date, targetId: target.id, targetName: target.name }]);
        bot(`${target.name} 메모로 담았어요 📝\n· ${note}\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.`, [{ label: '💾 이제 저장할래', kind: 'save' }]);
        return;
      }
      // 감성/건강 메모 → 따뜻한 응답과 함께 담기
      const warm = memoReply(target.name, text);
      updatePending(p => [...p, { type: 'memo', data: { notes: text }, date, targetId: target.id, targetName: target.name }]);
      if (warm) {
        bot(`${morphLine ? morphLine + '\n' : ''}${warm}\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.`, [
          { label: '💾 이제 저장할래', kind: 'save' },
        ]);
      } else if (/싶어|싶은데|해\s*줘|해줘|해\s*주세요|할래|하고\s*싶|어떻게|방법|가능해|돼\?|되나|켜\s*줘|꺼\s*줘|바꿔\s*줘|만들어\s*줘/.test(text)) {
        /* v1.9.17 — 뭔가 해 달라는 말을 못 알아들었을 때, 말없이 메모로 담지 않습니다
           (제보: "크범이 공유하고 싶어"가 메모로 담김). 무엇을 할 수 있는지 보여드리고 메모는 고르시게. */
        missBot(`죄송해요, "${text}"는 제가 아직 못 알아들었어요 🙏\n`
          + `말로 할 수 있는 일 예) "${target.name} 공유해줘" · "즐겨찾기 해줘" · "KEEP 해줘" · "대표사진 바꿔줘" · `
          + `"다음주 화요일 병원 알림 해줘" · "인큐 온도 24도로" · "밥 3일마다" · "설정 열어줘"\n메모로 남겨둘까요?`, [
          { label: '📝 메모로 남기기', kind: 'memo-save', value: { text, date, targetId: target.id, targetName: target.name } },
          { label: '괜찮아요', kind: 'memo-skip' },
        ], target);
        return;
      } else {
        // 기록으로 못 알아듣고 메모로 담은 경우 — '못 알아들음'으로 셉니다
        missBot(`${morphLine ? morphLine + '\n' : ''}${target.name} ${pickOpener()}\n· ${factLabel({ type: 'memo', data: { notes: text } })}\n\n계속 말씀하셔도 되고, 끝나면 저장을 눌러주세요.`, [
          { label: '💾 이제 저장할래', kind: 'save' },
        ], target);
      }
      return;
    }

    const withTarget = f => ({ ...f, date, targetId: target.id, targetName: target.name });
    const unknownFeed = facts.find(f => f.type === 'feeding' && !f.data.foodType && f.data.ate !== false   // v1.9.67 "밥을 안먹어"에 "밥 먹었군요!"를 묻던 것
      && !(f.data.supplements && sameDayFoodType(target.id, f.date || date)));
    if (unknownFeed) {
      const rest = facts.filter(f => f !== unknownFeed);
      const head0 = [mateWarnLine, morphLine].filter(Boolean).join('\n');
      if (rest.length) pushPending(rest.map(withTarget), target, head0);
      else if (head0) bot(head0);
      const feedFact = withTarget(unknownFeed);
      bot(`${target.name} 밥 먹었군요! 🍽️ 어떤 먹이였나요?`, [
        { label: '🦗 충식 (귀뚜라미 등)', kind: 'feed-type', value: { fact: feedFact, foodType: '충식' } },
        { label: '🥣 슈퍼푸드 (슈푸)', kind: 'feed-type', value: { fact: feedFact, foodType: '슈푸' } },
        { label: '그냥 저장할게요', kind: 'feed-type', value: { fact: feedFact, foodType: '' } },
      ]);
      return;
    }

    let mapped = facts.map(withTarget);

    /* 부화 기록은 "지금 품고 있는 알"에 붙입니다.
       ★ 어느 클러치인지 적어두지 않으면 나중에 날짜만 보고 짐작하게 되어 엉뚱한 산란에 붙습니다. */
    const hatchFact = mapped.find(f => f.type === 'hatching');
    if (hatchFact && !hatchFact.data.layingId) {
      const alive = waitingClutches(target.id);
      if (alive.length > 1) {
        bot(`${target.name}는 지금 품고 있는 알이 ${alive.length}개예요.\n어느 알이 부화했나요? 🐣`,
          alive.map(r => ({
            /* 남은 알 개수까지 보여드립니다 — 이미 한 마리 나온 클러치를 구분하시라고 */
            label: `${r.nth}차 (${fmtDate(r.e.date)} 산란 · ${r.d >= 0 ? whenWord(r.etaISO) : dayWord(-r.d) + ' 지남'}${r.nPending < r.units.length ? ` · 남은 알 ${r.nPending}개` : ''})`,
            kind: 'hatch-clutch',
            value: { layingId: r.e.id, nth: r.nth, eggs: r.nPending || r.units.length, fact: hatchFact, rest: mapped.filter(f => f !== hatchFact) },
          })));
        return;
      }
      if (alive.length === 1) {
        hatchFact.data = { ...hatchFact.data, layingId: alive[0].e.id };
        if (!Number(hatchFact.data.count)) {
          askHatchCount(hatchFact, alive[0].nPending || alive[0].units.length, mapped.filter(f => f !== hatchFact), target);
          return;
        }
      } else if (!Number(hatchFact.data.count)) {
        askHatchCount(hatchFact, 2, mapped.filter(f => f !== hatchFact), target);
        return;
      }
    }

    /* v1.9.19 — 산란을 말씀하셨는데 알 개수가 없으면 몇 개인지 여쭙니다
       (대표님 지시 2026-10-04: 초창기 산란은 개수가 비어서 공유 기록에 "알 0개"로 나왔습니다) */
    const layFact = mapped.find(f => f.type === 'laying');
    if (layFact && !(parseInt(layFact.data && layFact.data.eggCount, 10) > 0)) {
      askLayCount(layFact, mapped.filter(f => f !== layFact), target, [mateWarnLine, morphLine].filter(Boolean).join('\n'));
      return;
    }

    pushPending(mapped, target, [mateWarnLine, morphLine].filter(Boolean).join('\n'));

    // 미등록 파트너 → 새 개체로 등록해 혈통 연결 유도
    if (unregPartner && !inds.some(i => i.name === unregPartner)) {
      bot(`파트너 "${unregPartner}"도 새로 등록해서 혈통에 연결해둘까요? 🧬`, [
        { label: `🦎 ${unregPartner} 등록`, kind: 'register-partner', value: { name: unregPartner } },
        { label: '아니요, 이름만 남길게요', kind: 'memo-skip' },
      ]);
    }

    const hf = mapped.find(f => f.type === 'hatching');
    if (hf && babyNamingMode() === 'ask' && !hf.data.babyNames) {
      pendingBabyRef.current = hf;
      bot(`아기들 이름을 지어줄까요? 쉼표로 알려주세요 🐣\n예) 순한1호, 순한2호\n"자동으로"라고 하시면 제가 규칙대로 지어둘게요.`);
    }
  };

  const send = () => {
    const text = input.trim();
    if (!text) return;
    addMsg({ role: 'user', text });
    setInput('');
    setTimeout(() => process(text), 120);
  };

  /* ── 사진 첨부 ── */
  const onPhotoPick = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    takePhoto(file, (dataUrl) => {
      addMsg({ role: 'user', photo: dataUrl });
      const g = geckoRef.current;
      const fact = { type: 'photo', data: { photo: dataUrl }, date: todayStr() };
      if (g) {
        pushPending([{ ...fact, targetId: g.id, targetName: g.name }], g);
        // 최근에 산란을 적었다면 알 사진일 수 있으니 한 번 여쭤봅니다
        if (eggLikely(g.id)) {
          bot(`${g.name}는 최근에 산란 기록이 있어요 🥚\n이 사진, 알 사진인가요?`, [
            { label: '🥚 알 사진이에요', kind: 'eggphoto' },
            { label: '🦎 아이 사진이에요', kind: 'notegg' },
          ]);
        }
      } else {
        heldRef.current.push(fact);
        bot('예쁜 사진이네요! 담아뒀어요. 어느 아이의 사진인가요? 🦎');
      }
    });
  };

  /* 최근(120일 안)에 산란을 적었는지 — 담긴 기록도 함께 봅니다 */
  const eggLikely = (indId) => {
    if (pendingRef.current.some(f => f.type === 'laying' && f.targetId === indId)) return true;
    return DB.getEvents().some(e => e.type === 'laying' && e.individualId === indId
      && daysUntil(e.date) >= -120);
  };

  /* 방금 담은 사진을 '알 사진'으로 바꿉니다 */
  const markEggPhoto = () => {
    const cur = pendingRef.current;
    let idx = -1;
    for (let i = cur.length - 1; i >= 0; i--) if (cur[i].type === 'photo') { idx = i; break; }
    if (idx < 0) {
      bot('아직 담긴 사진이 없어요 📷\n왼쪽 카메라로 알 사진을 먼저 보내주세요.');
      return;
    }
    updatePending(p => p.map((x, i) => i === idx ? { ...x, type: 'eggphoto' } : x));
    bot('🥚 알 사진으로 바꿨어요. 저장하면 산란 기록에 붙습니다.', [
      { label: '💾 이제 저장할래', kind: 'save' },
    ]);
  };

  /* ── 최종 저장 ── */
  const doSave = () => {
    const list = pendingRef.current;
    if (!list.length) { setPhase('chat'); return; }
    const beforeIds = new Set(DB.getEvents().map(e => e.id));   // v1.9.17 "방금 저장한 거 지워줘"용
    let reminderMsg = '';
    let babyMsg = '';
    list.forEach(f => {
      // 가계부는 개체가 없는 기록입니다 (individualId 를 비워 개체 타임라인에 안 섞이게)
      if (f.type === 'ledger') {
        DB.addEvent({ individualId: null, type: 'ledger', date: f.date || todayStr(), data: f.data || {} });
        return;
      }
      // 알 사진은 개체가 아니라 산란 기록에 붙습니다 — 아래 두 번째 차례에서 처리
      if (f.type === 'eggphoto') return;
      if (f.type === 'laying' && !f.data.sireId) {
        const mate = DB.getEventsFor(f.targetId)
          .filter(e => e.type === 'mating' && e.date <= (f.date || todayStr()) && e.data && e.data.partnerId)
          .sort((a, b) => b.date > a.date ? 1 : -1)[0];
        if (mate) { f.data.sireId = mate.data.partnerId; f.data.sireName = mate.data.partnerName; }
      }
      // 예정일 대비 실제일 차이 기록 — 산란은 저장된 예정 알림, 해칭은 그 알의 계산된 예정일과 비교
      if (f.type === 'laying') {
        layExpected(f.targetId, f.date || todayStr(), f.data);
      }
      if (f.type === 'hatching') {
        const actual = f.date || todayStr();
        const rows = clutchRows();
        /* ★ 두 가지를 반드시 지킵니다.
           ① 대표님이 어느 알인지 고르셨으면 그대로 둡니다 — 추측이 사람의 선택을 덮으면 안 됩니다
              (2026-09-23 사고: 고르신 3차를 덮고 예정일이 한 달이나 먼 4차에 붙었습니다)
           ② 후보는 "아직 안 끝난 알"입니다. 먼저 한 마리가 나왔다고 그 클러치를 빼면
              같은 클러치의 둘째가 영영 못 붙습니다. */
        const chosen = f.data.layingId ? rows.find(c => c.e.id === f.data.layingId) : null;
        const cand = chosen || rows
          .filter(c => c.e.individualId === f.targetId && !c.infertile && !c.allDone)
          .sort((a, b) => Math.abs(new Date(a.etaISO) - new Date(actual)) - Math.abs(new Date(b.etaISO) - new Date(actual)))[0];
        if (cand) {
          f.data.layingId = cand.e.id;
          f.data.expectedDate = cand.etaISO;
          f.data.diffDays = Math.round((new Date(actual) - new Date(cand.etaISO)) / 86400000);
        }
      }
      // 급여·탈피처럼 하루에 한 번이면 충분한 기록은 같은 날 두 번 쌓지 않고 바꿔 끼웁니다
      // (자정 넘겨 체크한 뒤 "어제 먹였어"라고 다시 말하면 두 개가 남던 문제)
      const fDate = f.date || todayStr();
      if (ONE_PER_DAY.includes(f.type)) {
        const dup = DB.getEvents().find(e => e.individualId === f.targetId && e.type === f.type && e.date === fDate);
        /* v1.9.27 — 밥 주기 화면에서 '슈푸 먹음'을 찍은 뒤 "칼슘도 넣었어"라고 하면
           먹이 종류는 살리고 첨가제는 합칩니다(그냥 바꿔 끼우면 슈푸가 지워집니다) */
        if (dup && f.type === 'feeding' && dup.data && !dup.data.skipped) {
          const pd = dup.data;
          f.data = withSupp({ ...f.data, foodType: f.data.foodType || pd.foodType || '' },
            [...(pd.supplements || []), ...(f.data.supplements || [])]);
        }
        if (dup) DB.deleteEvent(dup.id);
      }
      /* 분양은 상태·분양가·분양처를 한 번에 맞춥니다 (분양가 입력창과 같은 길) */
      if (f.type === 'distribution') {
        DB.recordSale(f.targetId, {
          won: Number(f.data.price || 0), free: !f.data.price && !!f.data.free,
          buyer: f.data.buyer || '', date: fDate,
        });
        return;
      }
      /* v1.9.17 "이 사진 대표사진으로" — 사진 기록을 남긴 뒤 얼굴로 가리킵니다(표시용 칸은 기록에 남기지 않습니다) */
      const { makeAvatar, ...fdata } = f.data || {};
      if (f.type === 'mating' && fdata.partnerId) {          // v1.9.65 메이팅은 암컷 쪽에 둡니다
        const mom = matingMother(f.targetId, fdata.partnerId);
        if (mom) { const me = DB.getIndividuals().find(i => i.id === f.targetId); fdata.partnerId = f.targetId; fdata.partnerName = me ? me.name : fdata.partnerName; f.targetId = mom.id; }
      }
      const savedEv = DB.addEvent({ individualId: f.targetId, type: f.type, date: fDate, data: fdata });
      if (makeAvatar && savedEv && f.type === 'photo') DB.updateIndividual(f.targetId, { avatarRef: savedEv.id, avatar: '' });
      // 산란에 겉보기 상태를 적었으면 알마다 같은 상태로 채워 둡니다 (나중에 알별로 고칠 수 있습니다)
      if (f.type === 'laying' && f.data && f.data.eggLook) {
        const lay = DB.getEvents().filter(e => e.individualId === f.targetId && e.type === 'laying' && e.date === fDate)
          .sort((a, b) => (a.createdAt || '') < (b.createdAt || '') ? 1 : -1)[0];
        if (lay) DB.setEggUnits(lay.id, eggUnitsOf(lay, {}).map(u => ({ ...u, look: f.data.eggLook })));
      }

      // 메이팅 → 산란 예정 알림 자동 생성 (암컷 기준)
      if (f.type === 'mating') {
        const all = DB.getIndividuals();
        const t = all.find(i => i.id === f.targetId);
        const p = f.data.partnerId ? all.find(i => i.id === f.data.partnerId) : null;
        const fem = (t && t.gender === 'female') ? t : (p && p.gender === 'female') ? p : t;
        if (fem) reminderMsg = ' · 🔔 산란 예정 알림 설정';   // 예정일은 layingForecasts 가 계산(저장 안 함)
      }
      if (f.type === 'hatching') {
        const { dadId, count, names, morphOf } = hatchBabyPlan(f);   // v1.9.47 그 알둥지의 아빠 · 아기마다 모프
        if (count > 0) {
          names.forEach((nm, k) => {
            const mo = morphOf(k);
            DB.addIndividual(babyWithHet({   // v1.9.68 부모 기준 헷
              name: nm, gender: 'unknown', morph: mo, morphUnknown: !mo, hatchDate: f.date || todayStr(),
              isFromCreGunseol: true, status: 'own',
              sireId: dadId, damId: f.targetId,
              shareCode: newShareCode(),
            }));
          });
          babyMsg = ` · 🐣 베이비 ${Math.min(count, names.length)}마리 등록`;
        }
      }
      // 부화 예정 알림은 따로 저장하지 않습니다.
      // 산란 기록만 있으면 알림·캘린더가 "지금 인큐 온도"로 매번 다시 계산합니다(온도 바꾸면 전부 따라 바뀜).
      if (f.type === 'laying' && layingReminder) {
        reminderMsg = ' · 🔔 부화 예정 알림 자동';
      }
    });

    /* 알 사진 붙이기 — 산란 기록이 다 저장된 뒤에 해야 이번에 적은 산란에도 붙습니다 */
    let eggPhotoMsg = '';
    list.filter(f => f.type === 'eggphoto').forEach(f => {
      const lay = DB.getEvents()
        .filter(e => e.type === 'laying' && e.individualId === f.targetId)
        .sort((a, b) => (a.date + (a.createdAt || '')) < (b.date + (b.createdAt || '')) ? 1 : -1)[0];
      if (lay) {
        DB.updateEvent(lay.id, { data: { ...(lay.data || {}), photo: f.data.photo } });
        eggPhotoMsg = ' · 🥚 알 사진 붙임';
      } else {
        DB.addEvent({ individualId: f.targetId, type: 'photo', date: f.date || todayStr(), data: f.data });
      }
    });
    refreshIndividuals();
    lastSavedRef.current = DB.getEvents().filter(e => !beforeIds.has(e.id)).map(e => e.id);
    showToast(`✅ ${list.length}건 저장 완료!${reminderMsg}${babyMsg}${eggPhotoMsg}`);
    navigate('home');
  };

  const removePending = (f) => updatePending(p => p.filter(x => x !== f));
  // 담긴 기록의 주인 바꾸기 — 대화 중에 다른 아이 얘기가 섞였을 때 저장 전에 바로잡습니다
  const [retarget, setRetarget] = useState(null);
  const retargetTo = (f, indId) => {
    const ind = DB.getIndividuals().find(i => i.id === indId);
    if (!ind) return;
    updatePending(p => p.map(x => x === f ? { ...x, targetId: ind.id, targetName: ind.name } : x));
    setRetarget(null);
    showToast(`🦎 ${euroWord(ind.name)} 옮겼어요`);
  };

  // 확인 화면: 개체별 그룹
  const grouped = {};
  pending.forEach(f => { (grouped[f.targetName] = grouped[f.targetName] || []).push(f); });

  return (
    <div style={{display:'flex', flexDirection:'column', flex:1, minHeight:0}}>
      <div className="header">
        <div className="header-row">
          <button className="back-btn" onClick={() => navigate('home')}>
            <BrandIcon name="back" size={18}/>
            홈
          </button>
          <span style={{fontSize:14, color:'var(--text3)'}}>
            {geckoName ? `🦎 ${geckoName}` : '✨ 무엇이든 기록'}
          </span>
        </div>
      </div>

      {phase === 'chat' && (
        <>
          <div className="chat-wrap" style={{flex:1, overflowY:'auto'}}>
            {/* '💾 이제 저장할래'는 항상 대화 맨 아래에만 둡니다 — 지난 말풍선의 저장 칩은 숨김
                (제보 2026-11-01: 부화 뒤 모프를 이어 묻고 답하면, 저장 칩이 위쪽 '기록해뒀어요' 말풍선에 남아 아래엔 안 떴음) */}
            {messages.map((m, i) => (
              <div key={i} style={{display:'flex', flexDirection:'column', gap:6}}>
                {m.role === 'bot' ? (
                  <>
                    <div className="chat-q">{m.text}</div>
                    {m.chips && m.chips.some(c => c.kind !== 'save' || i === messages.length - 1) && (
                      <div className="chip-row" style={{marginTop:0}}>
                        {m.chips.filter(c => c.kind !== 'save' || i === messages.length - 1).map((c, j) => (
                          <button key={j} className="chip-btn" onClick={() => handleChip(c.kind, c.value)}>{c.label}</button>
                        ))}
                      </div>
                    )}
                  </>
                ) : m.photo ? (
                  <img src={m.photo} alt="첨부 사진" style={{alignSelf:'flex-end', maxWidth:160, borderRadius:12, border:'1px solid var(--accent-dim)'}} />
                ) : (
                  <div className="chat-a">{m.text}</div>
                )}
              </div>
            ))}
            {/* 담긴 기록이 있고, 지금 이어 묻는 중이 아니고(fuRef — 답을 받은 같은 차례에 바뀌므로 그리기 전에 맞춰져 있습니다),
                마지막 말풍선에 고를 칩이 없으면 → 맨 아래에 저장 칩 */}
            {pending.length > 0 && !fuRef.current && !(messages.length && messages[messages.length - 1].role === 'bot' && (messages[messages.length - 1].chips || []).length) && (
              <div className="chip-row" style={{marginTop:0, flexShrink:0}}>
                <button className="chip-btn" onClick={() => handleChip('save')}>💾 이제 저장할래</button>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {pending.length > 0 && (
            <div className="pending-bar" onClick={goConfirm}>
              <span className="badge badge-green">📥 담긴 기록 {pending.length}건 — 눌러서 저장하기</span>
            </div>
          )}

          <div data-tut="chat-bar" style={{padding:'10px 16px', paddingBottom:'calc(12px + var(--safe-bottom))', borderTop:'1px solid var(--border)', background:'var(--bg2)', display:'flex', gap:8}}>
            <button className="send-btn" style={{background:'var(--card)', color:'var(--text2)', border:'1px solid var(--border)'}} onClick={() => fileRef.current && fileRef.current.click()}>📷</button>
            <textarea
              className="input"
              rows={1}
              style={{flex:1, minHeight:0, height:46, resize:'none', lineHeight:'20px', paddingTop:12, paddingBottom:12, overflow:'hidden'}}
              placeholder='예: 크한이 12그램'
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
              name="cgChat"
              enterKeyHint="send"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
            />
            <button className="send-btn" onClick={send}>→</button>
            <input ref={fileRef} type="file" accept="image/*" style={{display:'none'}} onChange={onPhotoPick} />
          </div>
        </>
      )}

      {phase === 'confirm' && (
        <div style={{padding:16, flex:1, overflowY:'auto'}}>
          <div style={{fontSize:17, fontWeight:700, marginBottom:14}}>💾 이렇게 저장할까요?</div>

          {Object.entries(grouped).map(([name, fs]) => (
            <div className="card" key={name} style={{margin:'0 0 12px'}}>
              <div style={{fontSize:15, fontWeight:700, marginBottom:4}}>🦎 {name}</div>
              <div className="confirm-list">
                {fs.map((f, i) => (
                  <div key={i}>
                    <div className="confirm-row">
                      <span className="confirm-key">{factLabel(f)}</span>
                      <span className="confirm-val">
                        {fmtDate(f.date)}
                        {f.targetId && <button title="주인 바꾸기" onClick={() => setRetarget(retarget === f ? null : f)}
                          style={{background:'none', border:'none', color: retarget === f ? 'var(--accent2)' : 'var(--text3)', cursor:'pointer', fontSize:14}}>🦎</button>}
                        <button onClick={() => removePending(f)} style={{background:'none', border:'none', color:'var(--text3)', cursor:'pointer', fontSize:15}}>✕</button>
                      </span>
                    </div>
                    {retarget === f && (
                      <div style={{padding:'4px 0 10px'}}>
                        <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>이 기록의 주인을 누구로 할까요?</div>
                        <select className="input" style={{padding:'8px 10px', fontSize:13}}
                          value={f.targetId || ''} onChange={e => retargetTo(f, e.target.value)}>
                          {DB.getIndividuals().map(g => (
                            <option key={g.id} value={g.id}>{g.name}{g.morph ? ` (${g.morph})` : ''}</option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          ))}

          {pending.some(f => f.type === 'laying') && (
            <label style={{display:'flex', alignItems:'center', gap:8, fontSize:13, color:'var(--text2)', margin:'0 4px 14px', cursor:'pointer'}}>
              <input type="checkbox" checked={layingReminder} onChange={e => setLayingReminder(e.target.checked)} />
              🔔 부화 예정 알림 자동 설정 (산란일 +{layPlusDays(pending)}일)
            </label>
          )}

          {/* 산란을 적었으면 알 겉보기 상태를 여기서 함께 남깁니다 (불빛 비춰 보고 바로 적을 수 있게) */}
          {pending.filter(f => f.type === 'laying').map((f, i) => (
            <div key={'lk' + i} style={{margin:'0 4px 14px'}}>
              <div style={{fontSize:12, color:'var(--text2)', marginBottom:6}}>🥚 알 상태는 어떤가요? <span style={{color:'var(--text3)'}}>(선택)</span></div>
              <div style={{display:'flex', flexWrap:'wrap', gap:5}}>
                {EGG_LOOKS.map(L => (
                  <button key={L} className="chip-btn" style={{fontSize:11.5, padding:'5px 10px', ...((f.data.eggLook || '') === L ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                    onClick={() => updatePending(p => p.map(x => x === f ? { ...x, data: { ...x.data, eggLook: (x.data.eggLook === L ? '' : L) } } : x))}>{L}</button>
                ))}
              </div>
            </div>
          ))}

          {/* 부화를 적었으면 모프를 함께 물어봅니다 — 모르면 비워두면 됩니다 */}
          {pending.filter(f => f.type === 'hatching').map((f, i) => (
            <div key={'hm' + i} style={{margin:'0 4px 14px'}}>
              <div style={{fontSize:12, color:'var(--text2)', marginBottom:6}}>🐣 나온 아이들 모프는요? <span style={{color:'var(--text3)'}}>(모르면 비워두세요)</span></div>
              {(() => {   /* v1.9.47 아기마다 한 칸 — 이름도 미리 보여 드립니다 */
                const pl = hatchBabyPlan(f), n = Math.max(1, pl.names.length || 1);
                const put = (k, v) => updatePending(p => p.map(x => x !== f ? x : { ...x, data: { ...x.data, morph: '',
                  morphs: Array.from({ length: n }, (_, j) => (j === k ? v : pl.morphOf(j))) } }));
                return Array.from({ length: n }, (_, k) => (
                  <div key={k} className="pe-row" style={{marginBottom:6}}>
                    <span style={{width:'auto', minWidth:64, fontSize:12.5}}>{pl.names[k] || '아기'}</span>
                    <input className="input" data-testid={'hm-' + k} placeholder={k ? '모프 (다르면 적어 주세요)' : '모프 · 예) 릴리화이트'}
                      value={pl.morphOf(k)} onChange={e => put(k, e.target.value)} />
                  </div>
                ));
              })()}
              <div style={{fontSize:11, color:'var(--text3)', marginTop:5}}>
                비워두면 <b>아직 모르겠어요</b>로 남고, 홈 목록에는 모프 줄이 뜨지 않습니다.
              </div>
            </div>
          ))}

          <div style={{display:'flex', flexDirection:'column', gap:8}}>
            <button data-tut="save-final" className="btn btn-primary" onClick={doSave}>✅ 기록마무리하기 ({pending.length}건)</button>
            <button className="btn btn-secondary" onClick={() => setPhase('chat')}>← 더 기록하기</button>
          </div>
        </div>
      )}
    </div>
  );
}

/* ══════════════════════════════════════════
   개체 프로필
   ══════════════════════════════════════════ */
/* 활동 기록을 나누는 기준 — 밥 기록만 따로 모읍니다.
   ★ 여기 말고 다른 곳에서 나누지 마세요. 한 칸에 없는 기록은 반대 칸에 반드시 들어갑니다. */
const LOG_TABS = [
  ['feed', '🍽️ 피딩', (e) => e.type === 'feeding'],
  ['etc',  '📋 활동', (e) => e.type !== 'feeding'],
];

/* ══════════════════════════════════════════
   v1.9.6 기본 정보 한 번에 고치기 — 이름 옆 연필(✏️)을 누르면 뜹니다
   제보(2026-09-28): "이름만 직접 수정이 되고, 해칭일 등은 대화로만 고쳐야 해서 오류가 반복되면 막힌다"
   이름·성별·모프·해칭일·점·부/모·입양처·입양가를 한 창에서.
   ★ 해칭일을 옮기면 같이 나온 형제·부화 기록도 함께 옮길지 고릅니다(대화의 고치기와 같은 commitProfileFix).
   ★ 입양처·입양가는 메모 글 속 한 조각("입양처: OO · 입양가 30만원")으로 둡니다 — 가계부·엑셀 내보내기가 그 글을 읽습니다.
   ══════════════════════════════════════════ */
function setAdoptMemo(indId, source, price) {
  const isAdopt = (p) => /^입양처\s*:/.test(p) || /^입양가/.test(p);
  const rest = (n) => String(n || '').split('·').map(x => x.trim()).filter(p => p && !isAdopt(p)).join(' · ');
  const parts = [];
  if (source || price !== '') markAdopted(indId);   // v1.9.55 데려온 아이 → MY 아님
  if (source) parts.push('입양처: ' + source);
  if (price !== '') parts.push(Number(price) === 0 ? '입양가 0 (무상/선물)' : `입양가 ${price}만원`);
  let host = null;
  DB.getEventsFor(indId).filter(e => e.type === 'memo' && /입양처\s*:|입양가/.test((e.data && e.data.notes) || '')).forEach(e => {
    if (!host) { host = e; return; }
    const r = rest(e.data.notes);
    if (r) DB.updateEvent(e.id, { data: { ...e.data, notes: r } }); else DB.deleteEvent(e.id);
  });
  if (host) {
    const notes = [...parts, rest(host.data.notes)].filter(Boolean).join(' · ');
    if (notes) DB.updateEvent(host.id, { data: { ...host.data, notes } }); else DB.deleteEvent(host.id);
  } else if (parts.length) {
    DB.addEvent({ individualId: indId, type: 'memo', date: todayStr(), data: { notes: parts.join(' · ') } });
  }
}

/* v1.9.12 공유 한 장 미리 보기 — 받는 사람이 여는 g.html 을 그대로 띄우고, 서버 대신 지금 기록을 건네줍니다.
   (로그인 전이라도, 링크를 만들기 전이라도 볼 수 있습니다) */
function PublicPreview({ gecko, onClose }) {
  const ref = useRef(null);
  useEffect(() => {
    const onMsg = (e) => {
      if (e.origin !== location.origin || !e.data || !e.data.cgPreviewReady) return;
      try { ref.current && ref.current.contentWindow.postMessage({ cgPreview: publicSnapshot(gecko) }, location.origin); } catch (err) {}
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [gecko.id]);
  return (
    <div data-testid="public-preview-sheet" style={{position:'fixed', inset:0, zIndex:300, background:'var(--bg)', display:'flex', flexDirection:'column'}}>
      <div style={{display:'flex', alignItems:'center', justifyContent:'space-between', padding:'calc(env(safe-area-inset-top) + 10px) 14px 10px', borderBottom:'1px solid var(--border)'}}>
        <div style={{fontSize:14, fontWeight:800}}>👀 받는 사람에게 보이는 화면</div>
        <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={onClose}>닫기</button>
      </div>
      <iframe ref={ref} title="공유 미리 보기" src={PUBLIC_PAGE + '?preview=1'} style={{flex:1, width:'100%', border:0, background:'var(--bg)'}} />
    </div>
  );
}

function ProfileEditSheet({ gecko, onClose, onSaved, onMerged, showToast }) {
  const all = DB.getIndividuals();
  const memo = splitMemo(gecko.id);
  const [v, setV] = useState({
    name: gecko.name || '', gender: gecko.gender || 'unknown', morph: gecko.morph || '', hatchDate: gecko.hatchDate || '',
    spots: gecko.spots || '', sireId: gecko.sireId || '', damId: gecko.damId || '', source: memo.source || '', price: memo.price || '',
  });
  const [moveSibs, setMoveSibs] = useState(true);
  /* v1.9.15 — 이미 있는 이름으로 바꾸려 하면 조용히 막히던 것(제보: "n호 아이 이름이 저장 안 돼요").
     실제로는 같은 이름이 있어서 막혔는데, 안내가 이 창 뒤에 깔려 안 보였습니다.
     이제 창 안에 바로 적고, 같은 아이라면 하나로 합칠 수 있게 합니다. */
  const [err, setErr] = useState('');
  const [dup, setDup] = useState(null);
  const put = (k, val) => { setV(x => ({ ...x, [k]: val })); if (k === 'name') { setDup(null); setErr(''); } };
  const others = all.filter(i => i.id !== gecko.id).sort((a, b) => (a.name || '').localeCompare(b.name || '', 'ko'));
  const sibs = gecko.damId && gecko.hatchDate ? all.filter(x => x.damId === gecko.damId && x.hatchDate === gecko.hatchDate).length : 1;
  const dateMoved = (v.hatchDate || '') !== (gecko.hatchDate || '');
  const save = () => {
    const nm = v.name.trim();
    const fail = (m) => { setErr(m); showToast('⚠️ ' + m); };
    if (nm !== gecko.name) {
      const chk = renameCheck(gecko.id, nm, all);
      if (!chk.ok) {
        if (chk.dup) { setDup(all.find(i => i.id !== gecko.id && i.name === nm) || null); setErr(''); return; }
        return fail(chk.reason);
      }
    }
    if (v.hatchDate && v.hatchDate > todayStr()) return fail('아직 오지 않은 날짜예요');
    if (v.sireId && v.sireId === v.damId) return fail('아빠와 엄마를 같은 아이로 고를 수 없어요');
    const price = String(v.price || '').replace(/,/g, '').trim();
    if (price && !/^\d+(\.\d+)?$/.test(price)) return fail('입양가는 숫자(만원)로 적어 주세요');
    const up = {};
    if (nm !== gecko.name) up.name = nm;
    if (v.gender !== (gecko.gender || 'unknown')) up.gender = v.gender;
    if (v.morph.trim() !== (gecko.morph || '')) up.morph = v.morph.trim();
    if (v.spots.trim() !== (gecko.spots || '')) up.spots = v.spots.trim();
    if ((v.sireId || null) !== (gecko.sireId || null)) up.sireId = v.sireId || null;
    if ((v.damId || null) !== (gecko.damId || null)) up.damId = v.damId || null;
    if (Object.keys(up).length) DB.updateIndividual(gecko.id, up);
    if (dateMoved) {
      const cur = DB.getIndividuals().find(i => i.id === gecko.id) || gecko;
      if (v.hatchDate && gecko.hatchDate && moveSibs) commitProfileFix(cur, 'hatchDate', gecko.hatchDate, v.hatchDate);
      else DB.updateIndividual(gecko.id, { hatchDate: v.hatchDate || '' });
    }
    if (v.source.trim() !== (memo.source || '') || price !== String(memo.price || '')) setAdoptMemo(gecko.id, v.source.trim(), price);
    onSaved && onSaved();
    showToast('✅ 기본 정보를 고쳤어요');
    onClose();
  };
  const G = [['female', '암컷'], ['male', '수컷'], ['unknown', '미구분']];
  const pick = (k, label, list) => (
    <label className="pe-row"><span>{label}</span>
      <select className="input" value={v[k]} onChange={e => put(k, e.target.value)}>
        <option value="">모름 / 없음</option>
        {list.map(i => <option key={i.id} value={i.id}>{i.name}{i.gender === 'female' ? ' (암)' : i.gender === 'male' ? ' (수)' : ''}</option>)}
      </select>
    </label>
  );
  return (
    <div className="pe-bg" onClick={onClose} data-testid="profile-edit">
      <div className="pe-sheet" onClick={e => e.stopPropagation()}>
        <div className="pe-head"><b>기본 정보 수정</b><button onClick={onClose} aria-label="닫기">×</button></div>
        <div className="pe-body">
          <label className="pe-row"><span>이름</span><input className="input" value={v.name} maxLength={20} onChange={e => put('name', e.target.value)} data-testid="pe-name" /></label>
          <div className="pe-row"><span>성별</span>
            <div className="pe-seg">{G.map(([k, l]) => <button key={k} className={v.gender === k ? 'on' : ''} onClick={() => put('gender', k)} data-testid={'pe-g-' + k}>{l}</button>)}</div>
          </div>
          <label className="pe-row"><span>모프</span><input className="input" value={v.morph} placeholder="예: 릴리화이트" onChange={e => put('morph', e.target.value)} /></label>
          <label className="pe-row"><span>해칭일</span><input className="input" type="date" value={v.hatchDate} max={todayStr()} onChange={e => put('hatchDate', e.target.value)} data-testid="pe-hatch" /></label>
          {dateMoved && gecko.hatchDate && v.hatchDate && sibs > 1 && (
            <label className="pe-check"><input type="checkbox" checked={moveSibs} onChange={e => setMoveSibs(e.target.checked)} />
              같이 나온 {sibs}마리와 부화 기록도 함께 옮기기</label>
          )}
          <label className="pe-row"><span>점</span><input className="input" value={v.spots} placeholder="예: 꼬리점 2개 / 무점" onChange={e => put('spots', e.target.value)} /></label>
          {/* v1.9.59 아빠 자리엔 수컷만, 엄마 자리엔 암컷만 (이미 골라 둔 아이는 그대로) */}
          {pick('sireId', '아빠', others.filter(i => i.gender === 'male' || i.id === gecko.sireId))}
          {pick('damId', '엄마', others.filter(i => i.gender === 'female' || i.id === gecko.damId))}
          <label className="pe-row"><span>입양처</span><input className="input" value={v.source} placeholder="데려온 곳" onChange={e => put('source', e.target.value)} /></label>
          <label className="pe-row"><span>입양가</span><div className="pe-unit"><input className="input" inputMode="decimal" value={v.price} placeholder="예: 30" onChange={e => put('price', e.target.value)} data-testid="pe-price" /><em>만원</em></div></label>
        </div>
        {err && <div style={{fontSize:12, color:'var(--danger)', padding:'0 18px 8px'}} data-testid="pe-err">{err}</div>}
        {dup && (
          <div data-testid="pe-dup" style={{margin:'0 16px 10px', padding:'10px 12px', borderRadius:12, background:'var(--accent-soft)', border:'1px solid var(--accent-edge)', fontSize:12.5, lineHeight:1.55}}>
            <b>"{dup.name}"</b>는 이미 있는 이름이에요{dup.hatchDate ? ` (${fmtDate(dup.hatchDate)}생)` : ''}.<br />
            같은 아이라면 <b>{dup.name}</b> 하나로 합칠 수 있어요. 두 쪽 기록은 모두 남고,
            {gecko.damId ? ` ${gecko.name}의 부모·생일(부화 기록)을 이어받아요.` : ' 빈 칸은 서로 채워요.'}
            <div style={{display:'flex', gap:6, marginTop:8}}>
              <button className="btn btn-primary btn-sm" style={{flex:1}} data-testid="pe-merge" onClick={() => {
                const keep = dup;
                DB.mergeIndividuals(keep.id, gecko.id, 'keep');
                if (gecko.damId && gecko.hatchDate) DB.updateIndividual(keep.id, { hatchDate: gecko.hatchDate });
                showToast(`🔗 ${gecko.name} → ${keep.name} 하나로 합쳤어요`);
                onMerged && onMerged(keep.id);
              }}>🔗 {dup.name}로 합치기</button>
              <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => { setDup(null); put('name', gecko.name); }}>다른 이름 쓸게요</button>
            </div>
          </div>
        )}
        <div className="pe-foot">
          <button className="btn btn-secondary" onClick={onClose}>취소</button>
          <button className="btn btn-primary" onClick={save} data-testid="pe-save">저장</button>
        </div>
      </div>
    </div>
  );
}

function ProfileScreen({ gecko: initialGecko, navigate, showToast, refreshIndividuals, individuals, openEdit, openShare, openNote, noteYear, openCard, openAdopt, openGrowth }) {
  const [gecko, setGecko] = useState(() => DB.getIndividuals().find(i => i.id === initialGecko.id) || initialGecko);
  const [events, setEvents] = useState(() => DB.getEventsFor(initialGecko.id).filter(e => e.type !== 'ledger'));
  const [showShare, setShowShare] = useState(false);
  const [pubBusy, setPubBusy] = useState(false);       // 공개 기록 올리는 중
  const [shareOpen, setShareOpen] = useState(!!openShare);   // v1.9.9 기록 공유하기 펼침 · v1.9.17 대화의 [공유 화면 열기]로 오면 펼친 채로
  const [pubPreview, setPubPreview] = useState(false); // v1.9.12 공유 한 장 미리 보기
  const [seasonAsk, setSeasonAsk] = useState(false);   // 산란 시즌 확인 열기
  const [noteOpen, setNoteOpen] = useState(!!openNote);   // v1.9.21 시즌 노트
  const [cardOpen, setCardOpen] = useState(!!openCard && LABS.on());   // v1.9.21 분양 카드(실험)
  const [growthOpen, setGrowthOpen] = useState(!!openGrowth);   // v1.9.72 성장 기록 카드 (v1.9.73 대화에서 바로 열기)
  const [adoptOpen, setAdoptOpen] = useState(!!openAdopt && LABS.on()); // v1.9.21 입양 보내기(실험)
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [editVals, setEditVals] = useState({});
  const [confirmDelEvent, setConfirmDelEvent] = useState(null);
  const [photoView, setPhotoView] = useState(null); // {src, date}
  const [salePrompt, setSalePrompt] = useState(false);   // 분양가 물어보기
  const [keepAsk, setKeepAsk] = useState(null);          // KEEP인데 분양 상태로 바꾸려 할 때
  const [nameEdit, setNameEdit] = useState(false);       // 이름 수정 (v1.9.6부터 연필은 기본 정보 수정 창을 엽니다)
  const [infoEdit, setInfoEdit] = useState(!!openEdit);  // 기본 정보 수정 창 — 대화의 "직접 고칠게요"로 오면 바로 열림
  const [nameVal, setNameVal] = useState('');
  const [healthOpen, setHealthOpen] = useState(false);   // 이상 기록
  const [logOpen, setLogOpen] = useState('');            // 활동 기록 — 열려 있는 칸('feed' 또는 'etc')
  const [hIssue, setHIssue] = useState('');
  const [hNote, setHNote] = useState('');
  const [hWhen, setHWhen] = useState(todayStr());
  const eventPhotoRef = useRef(null);
  const avatarFileRef = useRef(null);

  // 최근 것이 위로 — 피딩·활동 두 칸이 이 목록 하나를 나눠 씁니다
  const sortedEvents = useMemo(() => [...events].sort((a,b) => b.date > a.date ? 1 : -1), [events]);

  // 프로필 원형 사진 탭 → 대표사진 지정 (사진 기록으로도 남겨서 나중에 다시 고를 수 있게)
  const onAvatarPick = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    takePhoto(file, (src) => {
      // 사진은 기록에 한 벌만 두고, 얼굴은 그 기록을 가리킵니다 (같은 사진 두 벌 금지)
      const ev = DB.addEvent({ individualId: gecko.id, type: 'photo', date: todayStr(), data: { photo: src } });
      if (!ev) return refreshLocal();
      DB.updateIndividual(gecko.id, { avatarRef: ev.id, avatar: '' });
      refreshLocal();
      showToast('📷 대표사진을 바꿨어요');
    });
  };

  const onEventPhoto = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    takePhoto(file, (url) => setEditVals(v => ({ ...v, photo: url })));
  };

  const refreshLocal = () => {
    setGecko(DB.getIndividuals().find(i => i.id === gecko.id) || gecko);
    setEvents(DB.getEventsFor(gecko.id).filter(e => e.type !== 'ledger'));
    refreshIndividuals();
  };

  /* ── 기록 공개 ──
     공개 중이면 최신 기록으로 다시 올립니다.
     링크를 연 사람이 몇 달 전 기록을 보고 있으면 안 되니까요.
     v1.9.12 — 하루 한 번이 아니라 '올린 것과 지금 기록이 다르면' 올립니다(방금 적은 것도 바로 반영). */
  useEffect(() => {
    if (!gecko.publicOn || !PUB.ready()) return;
    const sig = publicSig(gecko);
    if (gecko.publicSig === sig) return;
    PUB.put(gecko)
      .then(() => { DB.updateIndividual(gecko.id, { publicAt: todayStr(), publicSig: sig }); refreshLocal(); })
      .catch(() => {});                                  // 조용히 실패 — 다음에 열 때 다시 해봅니다
  }, [gecko.id]);

  const togglePublic = async () => {
    if (pubBusy) return;
    setPubBusy(true);
    try {
      if (gecko.publicOn) {
        await PUB.remove(gecko.shareCode);
        DB.updateIndividual(gecko.id, { publicOn: false, publicAt: '' });
        showToast('공유를 껐어요. 링크는 이제 안 열립니다');
      } else {
        const code = gecko.shareCode || newShareCode();
        await PUB.put({ ...gecko, shareCode: code });
        DB.updateIndividual(gecko.id, { shareCode: code, publicOn: true, publicAt: todayStr(), publicSig: publicSig(gecko) });
        showToast('링크가 만들어졌어요 🔗');
      }
      refreshLocal();
    } catch (e) { showToast((e && e.message) || '올리지 못했어요'); }
    setPubBusy(false);
  };

  const rotatePublic = async () => {
    if (pubBusy) return;
    setPubBusy(true);
    try {
      const old = gecko.shareCode;
      const code = newShareCode();
      await PUB.put({ ...gecko, shareCode: code });
      if (old && old !== code) await PUB.remove(old);
      DB.updateIndividual(gecko.id, { shareCode: code, publicOn: true, publicAt: todayStr() });
      showToast('새 주소로 바꿨어요. 옛 링크는 이제 안 열려요');
      refreshLocal();
    } catch (e) { showToast((e && e.message) || '바꾸지 못했어요'); }
    setPubBusy(false);
  };

  // 이름 바꾸기 — 같은 이름이 이미 있으면 막습니다
  const saveName = () => {
    const chk = renameCheck(gecko.id, nameVal);
    if (!chk.ok) { setNameEdit(false); return showToast(chk.same ? '이름이 그대로예요' : '⚠️ ' + chk.reason); }
    DB.updateIndividual(gecko.id, { name: chk.to });
    setNameEdit(false); refreshLocal();
    showToast(`✏️ ${chk.from} → ${chk.to}`);
  };

  const handleDelete = () => {
    DB.deleteIndividual(gecko.id);
    refreshIndividuals();
    showToast('삭제 완료');
    navigate('home');
  };

  const lastWeight = events.filter(e => e.type === 'growth' && e.data?.weight).sort((a,b) => b.date > a.date ? 1 : -1)[0];
  const age = gecko.hatchDate ? Math.floor((Date.now() - new Date(gecko.hatchDate)) / (1000*60*60*24)) : null;

  return (
    <div className="screen">
      {infoEdit && <ProfileEditSheet gecko={gecko} showToast={showToast} onClose={() => setInfoEdit(false)}
        onSaved={() => { refreshLocal(); refreshIndividuals && refreshIndividuals(); }}
        onMerged={(id) => { setInfoEdit(false); refreshIndividuals && refreshIndividuals(); const k = DB.getIndividuals().find(i => i.id === id); if (k) navigate('profile', { gecko: k }); }} />}
      <div className="header">
        <div className="header-row">
          <button className="back-btn" onClick={() => { refreshIndividuals(); navigate('home'); }}>
            <BrandIcon name="back" size={18}/>
            목록
          </button>
          {SHOW_SHARE && (
            <button className="back-btn" onClick={() => setShowShare(s => !s)}>
              <BrandIcon name="link" size={18}/>
              공유
            </button>
          )}
        </div>
      </div>

      {/* 헤더 카드 */}
      <div style={{padding:'16px 16px 0'}}>
        <div className="card">
          <div style={{display:'flex', alignItems:'center', gap:14}}>
            {(() => { const av = avatarSrc(gecko, events); return (
              <button onClick={() => avatarFileRef.current && avatarFileRef.current.click()}
                title="사진 바꾸기"
                style={{width:64, height:64, borderRadius:'50%', flexShrink:0, border:'2px solid var(--border)', padding:0, cursor:'pointer',
                        background: av ? `url(${av}) center/cover` : 'var(--bg3)', position:'relative',
                        display:'flex', alignItems:'center', justifyContent:'center', fontSize:34}}>
                {av ? '' : <DotGecko size={40} />}
                <span style={{position:'absolute', right:-2, bottom:-2, width:22, height:22, borderRadius:'50%',
                              background:'var(--accent)', color:'#fff', fontSize:11, lineHeight:'22px',
                              border:'2px solid var(--card)'}}>📷</span>
              </button>
            ); })()}
            <input ref={avatarFileRef} type="file" accept="image/*" capture={undefined}
              style={{display:'none'}} onChange={onAvatarPick} />
            <div style={{flex:1}}>
              <div style={{display:'flex', alignItems:'center', gap:8, flexWrap:'wrap'}}>
                {nameEdit ? (
                  <div style={{display:'flex', gap:6, alignItems:'center', width:'100%'}}>
                    <input className="input" style={{padding:'8px 10px', fontSize:16, fontWeight:700}}
                      value={nameVal} autoFocus maxLength={20}
                      onChange={e => setNameVal(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') saveName(); }} />
                    <button className="btn btn-primary btn-sm" style={{width:'auto'}} onClick={saveName}>저장</button>
                    <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setNameEdit(false)}>취소</button>
                  </div>
                ) : (
                  <>
                    <div style={{fontSize:22, fontWeight:800}}>{gecko.name} <GenderTag g={gecko.gender} size={20} /></div>
                    <button onClick={() => setInfoEdit(true)} aria-label="기본 정보 수정" data-testid="profile-pencil"
                      style={{background:'none', border:'none', cursor:'pointer', fontSize:15, lineHeight:1, padding:0, color:'var(--text3)'}}>✏️</button>
                  </>
                )}
                <button onClick={() => { DB.updateIndividual(gecko.id, { favorite: !gecko.favorite }); refreshLocal(); showToast(gecko.favorite ? '즐겨찾기 해제' : '⭐ 즐겨찾기 추가'); }}
                  aria-label="즐겨찾기" style={{background:'none', border:'none', cursor:'pointer', fontSize:22, lineHeight:1, padding:0, color: gecko.favorite ? 'var(--gold)' : 'var(--text3)'}}>
                  {gecko.favorite ? '⭐' : '☆'}
                </button>
                {/* KEEP — 내가 데리고 갈 아이. 켜면 분양 상태에서 빠집니다 */}
                <button className="badge badge-keep"
                  style={{cursor:'pointer', opacity: gecko.keep ? 1 : .4, filter: gecko.keep ? 'none' : 'grayscale(1)'}}
                  onClick={() => {
                    const on = !gecko.keep;
                    const p = DB.setKeep(gecko.id, on);
                    refreshLocal();
                    showToast(on
                      ? (p.status === 'own' ? 'KEEP · 분양 상태를 보유중으로 되돌렸어요' : 'KEEP 표시했어요')
                      : 'KEEP 해제');
                  }}>KEEP</button>
                {/* 우리 집에서 나온 아이 표시 — 눌러서 켜고 끕니다 */}
                <button className="badge badge-gold"
                  style={{cursor:'pointer', opacity: isMine(gecko) ? 1 : .4,
                          filter: isMine(gecko) ? 'none' : 'grayscale(1)'}}
                  onClick={() => {
                    const on = isMine(gecko);
                    DB.updateIndividual(gecko.id, on
                      ? { cgOff: true, isFromCreGunseol: false }
                      : { cgOff: false, isFromCreGunseol: true });
                    refreshLocal(); refreshIndividuals && refreshIndividuals();
                    showToast(on ? 'MY 표시를 뗐어요' : '🏷️ MY로 표시했어요 (우리 집에서 나온 아이)');
                  }}>
                  {isMine(gecko) ? 'MY' : 'MY 아님'}
                </button>
                {/* v1.9.42 외부 개체(남의 아이) — 켜면 목록·마릿수·짝 추천에서 빠지고 혈통에만 쓰입니다 */}
                <button className="badge badge-blue" data-testid="ext-toggle"
                  style={{cursor:'pointer', opacity: gecko.isExternal ? 1 : .4, filter: gecko.isExternal ? 'none' : 'grayscale(1)'}}
                  onClick={() => {
                    const on = !gecko.isExternal;
                    DB.updateIndividual(gecko.id, on ? { isExternal: true, isFromCreGunseol: false } : { isExternal: false });
                    refreshLocal(); refreshIndividuals && refreshIndividuals();
                    showToast(on ? '🔗 외부 개체로 바꿨어요 · 목록·마릿수에서 빠지고 혈통에만 쓰여요' : '🏠 다시 내 아이로 바꿨어요');
                  }}>{gecko.isExternal ? '외부 개체' : '외부 아님'}</button>
              </div>
              <div style={{fontSize:13, color:'var(--text3)', marginTop:4}}>
                {genderLabel(gecko.gender)}
                {gecko.morph ? ` · ${gecko.morph}` : ''}
              </div>
              {gecko.hatchDate && (
                <div style={{fontSize:12, color:'var(--text3)', marginTop:2}}>
                  {fmtDate(gecko.hatchDate)} 출생 ({age}일)
                </div>
              )}
              {/* v1.9.21 입양으로 받은 아이 — 어디서 왔는지 */}
              {gecko.adoptFrom && (
                <div style={{fontSize:12, color:'var(--accent2)', marginTop:3, lineHeight:1.5}} data-testid="adopt-from">
                  🎁 {gecko.adoptFrom.breeder ? gecko.adoptFrom.breeder + '에서 ' : ''}입양{gecko.adoptFrom.at ? ` (${fmtDateShort(gecko.adoptFrom.at)})` : ''}
                  {gecko.adoptFrom.parents ? <span style={{color:'var(--text3)'}}> · {gecko.adoptFrom.parents}</span> : null}
                </div>
              )}
            </div>
          </div>

          {/* 빠른 통계 */}
          <div style={{display:'flex', gap:10, marginTop:14}}>
            {lastWeight && (
              <div style={{flex:1, background:'var(--bg3)', borderRadius:8, padding:'8px 10px', border:'1px solid var(--border)'}}>
                <div style={{fontSize:16, fontWeight:700, color:'var(--accent2)'}}>{lastWeight.data.weight}g</div>
                <div style={{fontSize:10, color:'var(--text3)'}}>최근 몸무게</div>
              </div>
            )}
            <div style={{flex:1, background:'var(--bg3)', borderRadius:8, padding:'8px 10px', border:'1px solid var(--border)'}}>
              <div style={{fontSize:16, fontWeight:700, color:'var(--accent2)'}}>{events.length}</div>
              <div style={{fontSize:10, color:'var(--text3)'}}>기록 수</div>
            </div>
          </div>
        </div>
      </div>

      {/* ── 산란 시즌 ──
          예정일이 2주(10~4월은 3주) 넘게 지나면 한 번 물어보고, 답한 내용에 따라 예정일 표시를 멈춥니다.
          ★ v1.5 — 시즌을 닫은 뒤에는 여기에 아무것도 띄우지 않습니다.
            닫는 그 순간에 한 번 알려드리는 것으로 끝입니다(토스트).
            백그라운드 계산은 계속하지만 그것도 굳이 보여드리지 않습니다.
            다시 산란을 적으시면 저절로 시즌이 열리고 예정일이 캘린더에 돌아옵니다. */}
      {(() => {
        const fc = layingForecasts(DB.getIndividuals(), DB.getEvents()).find(f => f.indId === gecko.id);
        if (!fc) return null;
        const ss = fc.season || { ended: false };

        if (ss.ended) return null;
        if (!fc.overdue) return null;
        if (fc.snoozeLeft && !seasonAsk) return (
          <div style={{padding:'0 16px 10px'}}>
            <div className="card" style={{margin:0, background:'var(--bg3)'}}>
              <div style={{fontSize:12.5, color:'var(--text2)', lineHeight:1.65}}>
                🌙 {fmtDate(ss.checked)}에 확인하셨어요. {fc.snoozeLeft}일 뒤에 다시 여쭤볼게요.
              </div>
              <button className="btn btn-ghost btn-sm" style={{marginTop:9}} onClick={() => setSeasonAsk(true)}>
                지금 다시 확인하기
              </button>
            </div>
          </div>
        );

        return (
          <div style={{padding:'0 16px 10px'}}>
            <div className="card" data-testid="season-card"
              style={{margin:0, background:'var(--accent-soft)', border:'1px solid var(--accent-edge)'}}>
              <div style={{fontSize:13.5, fontWeight:800, color:'var(--accent2)'}}>
                🚨 산란 예정일이 {dayWord(fc.late)}이나 지났어요
              </div>
              <div style={{fontSize:11.5, color:'var(--text2)', marginTop:5, lineHeight:1.65, whiteSpace:'pre-line'}}>
                {`${fmtDate(fc.eta)} 예정이었어요.\n지금 어떤 상태인지 알려주시면 그에 맞게 정리해 드릴게요.`}
              </div>
              <div style={{display:'flex', flexDirection:'column', gap:5, marginTop:11}}>
                {SEASON_RESULTS.map(r => (
                  <button key={r.key} className="chip-btn" data-testid={`season-${r.key}`}
                    style={{textAlign:'left', padding:'10px 12px', fontSize:12.5}}
                    onClick={() => {
                      recordSeasonCheck(gecko.id, r.key);
                      setSeasonAsk(false); refreshLocal();
                      showToast(r.ends ? '🌙 시즌을 닫아뒀어요. 예정일은 이제 안 뜹니다'
                        : r.issue ? `⚠️ ${r.issue}로 이상 기록도 함께 남겼어요`
                        : '알겠어요. 며칠 뒤에 다시 여쭤볼게요');
                      if (r.ends) setNoteOpen(true);   // v1.9.21 시즌을 닫으면 노트 정리로 이어 갑니다
                    }}>
                    {r.emoji} {r.label}
                  </button>
                ))}
              </div>
              <div style={{fontSize:11, color:'var(--text3)', marginTop:9, lineHeight:1.6}}>
                에그바인딩이 의심되면 되도록 빨리 병원에 데려가 주세요.
              </div>
            </div>
          </div>
        );
      })()}

      <WeightChart events={events} name={gecko.name} />

      {/* ── 활동 기록 ──
          v1.9.11 — 대표님 요청으로 [기록하기] 버튼 위로 올렸습니다(아래에 있으니 찾기·보기 어렵다).
          몸무게 그래프도 함께 올립니다.
          밥 기록이 하루에도 여러 줄씩 쌓여 나머지 기록이 저 아래로 밀려났습니다(v1.7).
          그래서 🍽️ 피딩 / 📋 활동 두 칸으로 나누고, 누른 칸만 펼칩니다.
          ★ 나누는 기준은 아래 LOG_TABS 한 곳에서만 정합니다. */}
      <div className="section-title">활동 기록 {events.length > 0 ? `(${events.length})` : ''}</div>

      {events.length === 0 ? (
        <div className="empty" style={{padding:'30px 20px'}}>
          <div className="empty-icon" style={{fontSize:36}}>📋</div>
          <p>아직 기록이 없어요. 아래 버튼으로 첫 기록을 남겨보세요.</p>
        </div>
      ) : (
        LOG_TABS.map(([tabKey, tabLabel, mine]) => {
          const list = sortedEvents.filter(e => mine(e));
          const open = logOpen === tabKey;
          return (
        <div key={tabKey} style={{padding:'0 16px 8px'}}>
          <button data-testid={'log-tab-' + tabKey} aria-expanded={open}
            onClick={() => setLogOpen(open ? '' : tabKey)}
            style={{width:'100%', display:'flex', alignItems:'center', justifyContent:'space-between', gap:8,
                    background:'var(--bg3)', border:'1px solid var(--border)', borderRadius:12,
                    padding:'12px 14px', cursor:'pointer', color:'var(--text)', fontSize:13.5, fontWeight:800}}>
            <span>{tabLabel} <span style={{color:'var(--text3)', fontWeight:600}}>({list.length})</span></span>
            <BrandIcon name="next" size={14} style={{transform:open?'rotate(-90deg)':'rotate(90deg)',transition:'transform .15s'}}/>
          </button>

          {open && (list.length === 0 ? (
            <div style={{fontSize:12.5, color:'var(--text3)', padding:'12px 4px'}}>아직 기록이 없어요.</div>
          ) : (
            <div className="timeline" style={{padding:0}}>
          {list.map(ev => {
            const t = EVENT_TYPES.find(e => e.key === ev.type);
            const isEditing = editingId === ev.id;
            return (
              <div key={ev.id} className="timeline-item">
                <div className="timeline-dot" style={{background: t?.color || 'var(--text3)'}} />
                <div className="timeline-content">
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
                    <div className="timeline-type">{t?.emoji} {t?.label}</div>
                    <div style={{display:'flex', gap:12}}>
                      <button onClick={() => {
                        setConfirmDelEvent(null);
                        if (isEditing) { setEditingId(null); return; }
                        setEditVals({ date: ev.date, main: mainValOf(ev), notes: (ev.data && ev.data.notes) || '', photo: (ev.data && ev.data.photo) || '' });
                        setEditingId(ev.id);
                      }} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>✏️</button>
                      <button onClick={() => { setEditingId(null); setConfirmDelEvent(ev.id); }} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>🗑️</button>
                    </div>
                  </div>

                  {confirmDelEvent === ev.id ? (
                    <div style={{marginTop:6}}>
                      <div style={{fontSize:12, color:'var(--danger)', marginBottom:6}}>이 기록을 삭제할까요?</div>
                      <div style={{display:'flex', gap:6}}>
                        <button className="btn btn-danger btn-sm" style={{flex:1}} onClick={() => { DB.deleteEvent(ev.id); setConfirmDelEvent(null); refreshLocal(); showToast('기록 삭제 완료'); }}>삭제</button>
                        <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setConfirmDelEvent(null)}>취소</button>
                      </div>
                    </div>
                  ) : isEditing ? (
                    <div style={{marginTop:6, display:'flex', flexDirection:'column', gap:6}}>
                      <input type="date" className="input" style={{padding:'8px 10px', fontSize:13}} value={editVals.date || ''} onChange={e => setEditVals(v => ({ ...v, date: e.target.value }))} />
                      {mainKeyOf(ev) && (
                        <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder={mainLabelOf(ev)} value={editVals.main} onChange={e => setEditVals(v => ({ ...v, main: e.target.value }))} />
                      )}
                      <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder="메모" value={editVals.notes} onChange={e => setEditVals(v => ({ ...v, notes: e.target.value }))} />
                      <div style={{display:'flex', alignItems:'center', gap:8, flexWrap:'wrap'}}>
                        {editVals.photo ? (
                          <>
                            <img src={editVals.photo} alt="첨부" style={{width:52, height:52, borderRadius:8, objectFit:'cover', border:'1px solid var(--border)'}} />
                            <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => eventPhotoRef.current && eventPhotoRef.current.click()}>사진 변경</button>
                            <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setEditVals(v => ({ ...v, photo: '' }))}>제거</button>
                          </>
                        ) : (
                          <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => eventPhotoRef.current && eventPhotoRef.current.click()}>📷 사진 첨부</button>
                        )}
                      </div>
                      <div style={{display:'flex', gap:6}}>
                        <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => {
                          const data = { ...(ev.data || {}), notes: editVals.notes };
                          const mk = mainKeyOf(ev);
                          if (mk) data[mk] = editVals.main;
                          if (editVals.photo) data.photo = editVals.photo; else delete data.photo;
                          DB.updateEvent(ev.id, { date: editVals.date || ev.date, data });
                          setEditingId(null); refreshLocal(); showToast('수정 완료');
                        }}>저장</button>
                        <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setEditingId(null)}>취소</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* v1.9.6 산란 기록을 누르면 알 화면으로 — 알마다 부화·무정·문제를 고릅니다 */}
                      <div className="timeline-detail" onClick={ev.type === 'laying' ? () => navigate('clutch', { layingId: ev.id, back: { name: 'profile', props: { gecko } } }) : undefined}
                        style={ev.type === 'laying' ? { cursor: 'pointer' } : undefined} data-testid={ev.type === 'laying' ? 'tl-laying' : undefined}>
                        {formatEventDetail(ev)}{ev.type === 'laying' && <span className="tl-egg"> · 알 보기 ›</span>}
                      </div>
                      {ev.data?.photo && (
                        <img src={ev.data.photo} alt="기록 사진" style={{maxWidth:150, borderRadius:8, marginTop:6, display:'block', border:'1px solid var(--border)', cursor:'pointer'}}
                          onClick={() => setPhotoView({ src: ev.data.photo, date: ev.date, id: ev.id })} />
                      )}
                      {ev.data?.notes && ev.type !== 'feeding' && ev.type !== 'memo' && (
                        <div style={{fontSize:12, color:'var(--text3)', marginTop:2}}>{ev.data.notes}</div>
                      )}
                      <div className="timeline-date">{fmtDate(ev.date)}</div>
                    </>
                  )}
                </div>
              </div>
            );
          })}
            </div>
          ))}
        </div>
          );
        })
      )}

      {/* 기록 추가 → 동일한 대화형 화면으로 */}
      {canUseCrevalue() && <div style={{padding:'8px 16px'}}><button className="btn btn-secondary" data-testid="crevalue-animal" onClick={() => navigate('crevalue', { gecko })}>AI 퀄리티 분석 · 크레밸류</button></div>}
      <div style={{padding:'8px 16px 10px'}}>
        <button className="btn btn-primary" onClick={() => navigate('chat', { presetGecko: gecko })}>
          💬 {gecko.name} 기록하기
        </button>
      </div>

      {/* v1.9.21 시즌 노트 — 브리딩 기록이 있는 아이만 */}
      {hasBreeding(gecko) && (
        <div style={{padding:'0 16px 10px'}}>
          <button className="btn btn-secondary" data-testid="season-note-open" onClick={() => setNoteOpen(true)}>📒 시즌 노트</button>
        </div>
      )}
      {/* v1.9.72 성장 기록 카드 — 사진 2~6장을 성장 순서로 */}
      <div style={{padding:'0 16px 10px'}}>
        <button className="btn btn-secondary" data-testid="growth-open" onClick={() => setGrowthOpen(true)}>📸 성장 기록 카드</button>
      </div>
      {growthOpen && <Extra part="GrowthCardSheet" gecko={DB.getIndividuals().find(i => i.id === gecko.id) || gecko} showToast={showToast} onClose={() => setGrowthOpen(false)}
        onPicksSaved={() => { refreshIndividuals(); setGecko(DB.getIndividuals().find(i => i.id === gecko.id) || gecko); }} />}
      {LABS.on() && !gecko.isExternal && (
        <div style={{padding:'0 16px 10px', display:'flex', gap:6}}>
          <button className="btn btn-secondary" style={{flex:1}} data-testid="card-open" onClick={() => setCardOpen(true)}>🖼 분양 카드</button>
          <button className="btn btn-secondary" style={{flex:1}} data-testid="adopt-open" onClick={() => setAdoptOpen(true)}>🎁 입양 보내기</button>
        </div>
      )}
      {adoptOpen && <Extra part="AdoptSendSheet" gecko={gecko} showToast={showToast} navigate={navigate} onClose={() => setAdoptOpen(false)}
        refresh={() => { refreshIndividuals(); refreshLocal(); }} />}
      {cardOpen && <Extra part="SaleCardSheet" gecko={gecko} showToast={showToast} onClose={() => setCardOpen(false)}
        onMakeShare={() => { togglePublic(); }} />}
      {noteOpen && <Extra part="SeasonNoteSheet" gecko={gecko} year={noteYear} navigate={navigate} showToast={showToast}
        refreshIndividuals={() => { refreshIndividuals(); setGecko(DB.getIndividuals().find(i => i.id === gecko.id) || gecko); }}
        onClose={() => setNoteOpen(false)} />}

      {/* ── 기록 공유하기 (v1.9.9) ──
          위아래 버튼과 같은 모양의 버튼 하나. 누르면 링크를 만들고(처음이면) 바로 아래에 펼칩니다.
          앱 안에서 거래하지 않습니다. 담기는 내용은 publicSnapshot() 한 곳에서만 정합니다(분양가·가계부는 나가지 않습니다). */}
      <div style={{padding:'0 16px 10px'}} data-testid="public-card">
        {shareOpen ? (
          <div className="card" style={{margin:0}}>
            <div style={{fontSize:13, fontWeight:800, marginBottom:8}}>🔗 기록 공유하기</div>
            {/* v1.9.12 — 무엇이 담기는지, 무엇을 채우면 좋은지 한눈에. 올리기 전에도 미리 볼 수 있습니다 */}
            {(() => {
              const snap = publicSnapshot(gecko);
              const br = snap.breeding;
              const has = [
                snap.summary && snap.summary.feeds ? '먹이 요약' : '',
                snap.weights.length >= 2 ? `몸무게 그래프(${snap.weights.length}번)` : '',
                br ? `브리딩 이력${br.clutches ? ` · 산란 ${br.clutches}번` : ''}${br.kids.length ? ` · 자식 ${br.kids.length}마리` : ''}` : '',
                (snap.sire || snap.dam || snap.litter.length) ? '혈통' : '',
                snap.photos.length ? `사진 ${snap.photos.length}장` : '',
              ].filter(Boolean);
              const want = [
                !snap.photos.length ? '사진' : '',
                snap.weights.length < 2 ? '몸무게(두 번 이상)' : '',
              ].filter(Boolean);
              return (
                <div data-testid="public-contents" style={{fontSize:12, color:'var(--text2)', lineHeight:1.7, marginBottom:9}}>
                  <div>담기는 것: {has.length ? has.join(' · ') : '아직 기본 정보뿐이에요'}</div>
                  {want.length > 0 && <div style={{color:'var(--text3)'}}>더 채우면 좋아요: {want.join(' · ')}</div>}
                </div>
              );
            })()}
            <button className="btn btn-secondary btn-sm" data-testid="public-preview" style={{width:'100%', marginBottom:8}}
              onClick={() => setPubPreview(true)}>👀 받는 사람 화면 미리 보기</button>
            {gecko.publicOn ? (
              <>
                <div className="share-code" data-testid="public-url"
                  style={{fontSize:11.5, wordBreak:'break-all', lineHeight:1.55, textAlign:'left', padding:'9px 11px', letterSpacing:0, fontWeight:600}}>
                  {publicUrl(gecko.shareCode)}
                </div>
                <div style={{display:'flex', gap:6, marginTop:8}}>
                  <button className="btn btn-primary btn-sm" style={{flex:1}} data-testid="public-copy" onClick={() => {
                    navigator.clipboard?.writeText(publicUrl(gecko.shareCode));
                    showToast('링크를 복사했어요 📋');
                  }}>📋 링크 복사</button>
                  <button className="btn btn-secondary btn-sm" style={{flex:1}} disabled={pubBusy} onClick={rotatePublic}>
                    🔄 새 주소로
                  </button>
                </div>
              </>
            ) : (
              <div style={{fontSize:12, color:'var(--text3)', padding:'4px 0'}}>{pubBusy ? '링크를 만드는 중이에요…' : '링크가 아직 없어요'}</div>
            )}
            <div style={{display:'flex', gap:6, marginTop:8}}>
              <button className="btn btn-ghost btn-sm" style={{flex:1}} data-testid="public-toggle" disabled={pubBusy} onClick={togglePublic}>
                {pubBusy ? '잠깐만요…' : gecko.publicOn ? '공유 끄기' : '링크 만들기'}
              </button>
              <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setShareOpen(false)}>닫기</button>
            </div>
          </div>
        ) : (
          <button className="btn btn-secondary" data-testid="public-open" onClick={() => {
            setShareOpen(true);
            if (!gecko.publicOn) togglePublic();
          }}>
            🔗 기록 공유하기
          </button>
        )}
      </div>

      {pubPreview && <PublicPreview gecko={gecko} onClose={() => setPubPreview(false)} />}

      {/* ── 이상이 있어요 ──
          거식·탈피부전 같은 것을 눌러서 바로 남깁니다. 대화로 말해도 같은 기록이 됩니다. */}
      <div style={{padding:'0 16px 10px'}}>
        {healthOpen ? (
          <div className="card" style={{margin:0}}>
            <div style={{fontSize:13, fontWeight:800, marginBottom:8}}>⚠️ 어떤 이상이 있나요?</div>
            <div style={{display:'flex', flexWrap:'wrap', gap:5, marginBottom:10}}>
              {HEALTH_ISSUES.map(it => (
                <button key={it} className="chip-btn" style={{fontSize:12, padding:'6px 11px', ...(hIssue === it ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                  onClick={() => setHIssue(it)}>{it}</button>
              ))}
            </div>
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>언제</div>
            <input className="input" type="date" value={hWhen} max={todayStr()} onChange={e => setHWhen(e.target.value)} />
            <div style={{fontSize:11, color:'var(--text3)', margin:'10px 0 4px'}}>메모 <span style={{opacity:.65}}>(선택)</span></div>
            <input className="input" placeholder="예) 사흘째 안 먹음 · 병원 다녀옴" value={hNote} onChange={e => setHNote(e.target.value)} />
            <div style={{display:'flex', gap:6, marginTop:12}}>
              <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => {
                if (!hIssue) return showToast('⚠️ 어떤 이상인지 골라주세요');
                DB.addEvent({ individualId: gecko.id, type: 'health', date: hWhen || todayStr(),
                              data: { issue: hIssue, notes: hNote.trim() } });
                setHealthOpen(false); setHIssue(''); setHNote(''); setHWhen(todayStr());
                refreshLocal(); showToast('⚠️ 이상 기록을 남겼어요');
              }}>기록하기</button>
              <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setHealthOpen(false)}>취소</button>
            </div>
          </div>
        ) : (
          <button className="btn btn-secondary" onClick={() => { setHealthOpen(true); setHWhen(todayStr()); }}>
            ⚠️ 이상이 있어요
          </button>
        )}
      </div>

      <div style={{padding:'0 16px 4px'}}>
        <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>
          분양 상태{salePriceLabel(gecko) ? ` · 분양가 ${salePriceLabel(gecko)}` : ''}
          {gecko.status === 'sold' && !salePriceLabel(gecko) && (
            <button onClick={() => setSalePrompt(true)}
              style={{background:'none', border:'none', padding:'0 0 0 6px', cursor:'pointer', fontSize:11, color:'var(--accent2)', fontWeight:700, textDecoration:'underline'}}>
              분양가 적기
            </button>
          )}
        </div>
        {/* v1.9.13 — 입양자 전체 번호는 여기(상세)에서만 보입니다 */}
        {gecko.status === 'sold' && (() => {
          const a = adopterOf(gecko);
          return (
            <div data-testid="adopter-detail" style={{fontSize:12, color:'var(--text2)', marginBottom:6, display:'flex', alignItems:'center', gap:6, flexWrap:'wrap'}}>
              {a.name || a.phone ? (
                <span style={{minWidth:0}}>
                  입양자: {a.name || '이름 미등록'}
                  {a.phone && <> · <a href={`tel:${phoneDigits(a.phone)}`} style={{color:'var(--accent2)', fontWeight:700}}>{a.phone}</a></>}
                </span>
              ) : <span style={{color:'var(--text3)'}}>입양자 미등록</span>}
              <button onClick={() => setSalePrompt(true)}
                style={{background:'none', border:'none', padding:0, cursor:'pointer', fontSize:11, color:'var(--accent2)', fontWeight:700, textDecoration:'underline'}}>
                {a.name || a.phone ? '고치기' : '입양자 적기'}
              </button>
            </div>
          );
        })()}
        {(() => {
          // 개체 손익 — 가계부에서 이 아이에게 연결한 지출과 분양가를 견줍니다
          const pr = profitOfIndividual(gecko, DB.getEvents());
          if (!pr) return null;
          return (
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:6}}>
              {pr.cost ? `들인 돈 ${wonText(pr.cost)}` : '들인 돈 없음'}
              {pr.sold ? ` · 받은 돈 ${salePriceLabel(gecko) || '미기록'}` : ''}
              {pr.sold && (pr.got || pr.cost) ? (
                <b style={{color: pr.net >= 0 ? 'var(--accent2)' : 'var(--danger)'}}>
                  {` · 손익 ${pr.net >= 0 ? '+' : ''}${Number(pr.net).toLocaleString()}원`}
                </b>
              ) : ''}
            </div>
          );
        })()}
        <div data-testid="status-grid" style={{display:'grid', gridTemplateColumns:'repeat(4,minmax(0,1fr))', gap:5, paddingBottom:8}}>
          {Object.entries(STATUS).filter(([k]) => k !== 'gone').map(([k, s]) => (
            <button key={k} className="chip-btn" style={{whiteSpace:'nowrap', minWidth:0, width:'100%', padding:'7px 2px', fontSize:'clamp(9px,2.8vw,12px)', ...((gecko.status || 'own') === k ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
              onClick={() => {
                if ((gecko.status || 'own') === k) { if (k === 'sold') setSalePrompt(true); return; }
                // KEEP인 아이를 내놓으려 하면 한 번 물어봅니다 (실수 방지)
                if (gecko.keep && SALE_STATUS.includes(k)) { setKeepAsk(k); return; }
                if (k === 'sold') { setSalePrompt(true); return; }
                DB.updateIndividual(gecko.id, { status: k }); refreshLocal(); showToast(`${s.label} 변경 완료`);
              }}>
              {s.label}
            </button>
          ))}
        </div>

        {/* ── 곁을 떠난 아이 ──
            ★ v1.5부터 여기에 "🌈 곁을 떠났어요" 버튼을 두지 않습니다.
              폐사·실종은 위의 [⚠️ 이상이 있어요]에서 적으면 저절로 정리됩니다.
              아래 칸은 이미 떠난 아이일 때만, 되돌릴 수 있게 조용히 보여줍니다. */}
        {statusOf(gecko) === 'gone' && (
          <div className="card" data-testid="gone-card"
            style={{margin:'0 0 8px', padding:'10px 12px', background:'var(--bg3)'}}>
            <div style={{display:'flex', alignItems:'center', gap:8, flexWrap:'wrap'}}>
              <span style={{fontSize:12, color:'var(--text3)', flex:1, minWidth:0}}>
                {gecko.goneDate ? `${fmtDate(gecko.goneDate)} 이후 목록에서 빠져 있어요` : '목록에서 빠져 있어요'}
                {gecko.goneReason ? ` · ${gecko.goneReason}` : ''}
              </span>
              <button className="btn btn-ghost btn-sm" style={{width:'auto', padding:'5px 10px', fontSize:11.5}}
                onClick={() => {
                  DB.updateIndividual(gecko.id, { status: 'own', goneDate: '', goneReason: '' });
                  refreshLocal(); showToast('다시 목록으로 돌려놨어요');
                }}>되돌리기</button>
            </div>
          </div>
        )}
      </div>

      <PedigreeCard gecko={gecko} navigate={navigate} />

      {/* 삭제 */}
      <div style={{padding:'20px 16px 16px'}}>
        {!confirmDelete ? (
          <button className="btn btn-danger btn-sm" onClick={() => setConfirmDelete(true)}>🗑️ 개체 삭제</button>
        ) : (
          <div>
            <div style={{fontSize:13, color:'var(--danger)', marginBottom:8}}>{gecko.name}를 정말 삭제할까요? 모든 기록이 사라져요.</div>
            <div style={{display:'flex', gap:8}}>
              <button className="btn btn-danger" onClick={handleDelete} style={{flex:1}}>삭제</button>
              <button className="btn btn-secondary" onClick={() => setConfirmDelete(false)} style={{flex:1}}>취소</button>
            </div>
          </div>
        )}
      </div>

      <input ref={eventPhotoRef} type="file" accept="image/*" style={{display:'none'}} onChange={onEventPhoto} />

      {/* 사진 크게 보기 + 다운로드 + 대표사진 */}
      {salePrompt && (
        <SalePrompt gecko={gecko} onClose={() => setSalePrompt(false)}
          onDone={(r) => {
            setSalePrompt(false); refreshLocal();
            showToast(r.won ? `🤝 분양완료 · ${wonText(r.won)}` : '🤝 분양완료로 바꿨어요');
          }} />
      )}

      {keepAsk && (
        <div style={{position:'fixed', inset:0, background:'rgba(30,20,15,.72)', zIndex:210, display:'flex',
                     alignItems:'center', justifyContent:'center', padding:18}} onClick={() => setKeepAsk(null)}>
          <div className="card" style={{margin:0, width:'100%', maxWidth:320}} onClick={e => e.stopPropagation()}>
            <div style={{fontSize:14, fontWeight:800, marginBottom:6}}>이 아이는 KEEP이에요</div>
            <div style={{fontSize:12.5, color:'var(--text2)', lineHeight:1.6, marginBottom:14}}>
              {gecko.name}는 데리고 계실 아이로 표시돼 있어요.<br/>
              {(STATUS[keepAsk] || STATUS.own).label} 로 바꾸면 KEEP이 풀립니다.
            </div>
            <div style={{display:'flex', gap:6}}>
              <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => {
                const k = keepAsk; setKeepAsk(null);
                if (k === 'sold') { DB.updateIndividual(gecko.id, { keep: false }); refreshLocal(); setSalePrompt(true); return; }
                DB.updateIndividual(gecko.id, { status: k, keep: false }); refreshLocal();
                showToast(`${(STATUS[k] || STATUS.own).label} 변경 완료 · KEEP 해제`);
              }}>KEEP 풀고 바꾸기</button>
              <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setKeepAsk(null)}>그대로 두기</button>
            </div>
          </div>
        </div>
      )}

      {photoView && (
        <div style={{position:'fixed', inset:0, background:'rgba(30,20,15,.88)', zIndex:200, display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', gap:14, padding:20}} onClick={() => setPhotoView(null)}>
          <img src={photoView.src} alt="사진 크게 보기" style={{maxWidth:'92%', maxHeight:'68%', borderRadius:12}} onClick={e => e.stopPropagation()} />
          <div style={{display:'flex', gap:8, flexWrap:'wrap', justifyContent:'center'}} onClick={e => e.stopPropagation()}>
            <a className="btn btn-primary btn-sm" style={{width:'auto', textDecoration:'none'}} href={photoView.src} download={`${gecko.name}_${photoView.date}.jpg`}>⬇ 다운로드</a>
            <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => { DB.updateIndividual(gecko.id, { avatarRef: photoView.id, avatar: '' }); refreshLocal(); showToast('⭐ 대표사진 설정 완료'); setPhotoView(null); }}>⭐ 대표사진으로</button>
            <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setPhotoView(null)}>닫기</button>
          </div>
        </div>
      )}
    </div>
  );
}

function formatEventDetail(ev) {
  const d = ev.data || {};
  switch (ev.type) {
    case 'growth':       return d.weight ? `${d.weight}g` : '성장 기록';
    case 'mating':       return d.partnerName ? `파트너: ${d.partnerName}` : '메이팅 기록';
    case 'laying': {
      const base = d.eggCount ? `알 ${d.eggCount}개 산란${d.sireName ? ' (부: ' + d.sireName + ')' : ''}` : '산란 기록';
      return d.diffDays !== undefined ? `${base} · 🎯 ${diffPhrase(d.diffDays)}` : base;
    }
    case 'hatching': {
      const base = d.count ? `${d.count}마리 부화` : '해칭 기록';
      return d.diffDays !== undefined ? `${base} · 🎯 ${diffPhrase(d.diffDays)}` : base;
    }
    case 'distribution': return d.price ? `${Number(d.price).toLocaleString()}원에 분양` : (d.free ? '무료로 분양' : '분양 기록');
    case 'health':       return `${d.issue || '이상'}${d.notes ? ' · ' + d.notes : ''}`;
    case 'env':          return [d.temp ? `${d.temp}°C` : '', d.humid ? `습도 ${d.humid}%` : ''].filter(Boolean).join(' · ') || '온습도 기록';
    case 'shed':         return '탈피 완료';
    case 'condition': {
      const c = conditionOf(d.level);
      return c ? `${c.emoji} 컨디션 ${c.label}` : '컨디션 기록';
    }
    case 'season': {
      const r = seasonResultOf(d.result);
      return r ? `${r.emoji} ${r.label}` : '산란 시즌 확인';
    }
    case 'feeding': {
      if (d.skipped) return '⏭️ 오늘은 안 줌';
      const f = d.foodType ? `${d.foodType === '충식' ? '🦗 충식' : '🥣 슈푸(일반식)'}` : '먹이';
      const sp = suppText(d);
      if (d.ate === false) return `🚫 ${f}${sp} 안 먹음`;
      return d.foodType ? `${f}${sp} 급여` : sp ? `먹이${sp} 급여` : (d.notes || '먹이 급여');
    }
    case 'photo':        return '사진 기록';
    case 'memo':         return d.notes || '메모';
    default:             return '';
  }
}

/* ══════════════════════════════════════════
   캘린더 화면
   ══════════════════════════════════════════ */
function CalendarScreen({ navigate, individuals, showToast, onRemindersChanged }) {
  const [cur, setCur] = useState(() => { const d = new Date(); return { y: d.getFullYear(), m: d.getMonth() }; });
  const [ver, setVer] = useState(0);                 // 데이터 변경 시 리렌더
  const [selected, setSelected] = useState(null);    // 선택된 날짜 'YYYY-MM-DD'
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ indId: '', type: 'growth', main: '', notes: '' });
  const [editingEv, setEditingEv] = useState(null);  // 수정 중인 이벤트 id
  const [editVals, setEditVals] = useState({});
  const [confirmDel, setConfirmDel] = useState(null); // {kind, id}
  const refresh = () => setVer(v => v + 1);
  const closePanels = () => { setAdding(false); setEditingEv(null); setConfirmDel(null); };
  const byId = {};
  individuals.forEach(i => { byId[i.id] = i; });

  /* 먹인 날은 먹인 종류 그대로 한 글자만 — 예전엔 🍽️🥩 두 개가 붙어 눈에 거슬렸습니다 */
  const fedEmoji = (e) => ((e && e.data && e.data.foodType) === '슈푸' ? '🥣' : '🦗');
  const CALENDAR_FED_EMOJI = '🦗';
  const CALENDAR_FEED_PLAN_EMOJI = '🍽️';

  // 이 달의 항목 수집: 예정(리마인더·다음 먹이일) + 실제 일정
  const items = {}; // 'YYYY-MM-DD' -> [{emoji, label, detail, name, planned, reminder?, event?}]
  const add = (ds, it) => { (items[ds] = items[ds] || []).push(it); };
  allAlerts().forEach(r => {
    const base = r.type === 'laying_expected'
      ? { emoji: '🥚', label: r.nth ? `${r.nth}차 산란 예정` : '산란 예정', detail: '' }
      : r.type === 'hatching_expected'
        ? { emoji: '🐣', label: r.nth ? `${r.nth}차 부화 예정` : '부화 예정', detail: r.detail || '' }
        : { emoji: '🔔', label: '알림', detail: r.message || '' };
    add(r.date, { ...base, name: r.geckoName || '', planned: true, reminder: r });
  });
  const calendarEvents = DB.getEvents();
  const fp = feedPlan(individuals, calendarEvents);
  /* 먹이 예정은 다음 한 번만이 아니라 **석 달치**를 미리 찍어 둡니다(CALENDAR_AHEAD_DAYS).
     달력을 넘겨봐도 언제 줘야 하는지 한눈에 보이게. (저장하지 않고 그때그때 계산합니다)
     ★ 기준은 오늘입니다. 예전엔 "다음 급여일 +31일"이라 급여일이 멀면 범위가 밀렸습니다. */
  if (fp.inds.length && fp.nextDay) {
    const last = localISO(new Date(new Date(todayStr()).getTime() + CALENDAR_AHEAD_DAYS * 86400000));
    feedSchedule(last, fp).forEach(d => {
      add(d, {
        emoji: CALENDAR_FEED_PLAN_EMOJI, label: '먹이 예정', detail: `전체 ${fp.inds.length}마리 · ${fp.planLabel}`,
        name: '', planned: true, feed: true,
      });
    });
  }
  // 캘린더에는 "일정"만 — 개체별 메모·사진·무게 같은 기록은 각 개체 프로필에서 봅니다
  // 산란·해칭은 알림과 같은 양식("엄마 × 아빠 · N차")으로 맞춥니다
  const cRows = clutchRows(individuals, calendarEvents);
  const byLaying = {}; cRows.forEach(r => { byLaying[r.e.id] = r; });
  /* v1.9.38 한 클러치에서 날을 달리해 나온 부화(25일 1마리 · 26일 1마리)도 전부 "엄마 × 아빠 · N차 부화"로 — 예전엔 첫 부화만 짝 이름이 붙었습니다 */
  const byHatchEv = {}; cRows.forEach(r => (r.hatches || []).forEach(h => { byHatchEv[h.id] = r; }));
  calendarEvents.forEach(e => {
    if (!CALENDAR_TYPES.includes(e.type)) return;
    const t = EVENT_TYPES.find(x => x.key === e.type) || {};
    let name = (byId[e.individualId] || {}).name || '';
    let label = t.label || e.type;
    let detail = '';
    if (e.type === 'laying' && byLaying[e.id]) {
      name = byLaying[e.id].pairName; label = `${byLaying[e.id].nth}차 산란`;
      const d = e.data || {};
      detail = [d.eggCount ? `알 ${d.eggCount}개` : '', d.diffDays !== undefined ? `🎯 ${diffPhrase(d.diffDays)}` : ''].filter(Boolean).join(' · ');
    } else if (e.type === 'hatching' && byHatchEv[e.id]) {
      name = byHatchEv[e.id].pairName; label = `${byHatchEv[e.id].nth}차 부화`;
      const d = e.data || {};
      detail = [d.count ? `${d.count}마리` : '', d.diffDays !== undefined ? `🎯 ${diffPhrase(d.diffDays)}` : ''].filter(Boolean).join(' · ');
    } else if (e.type === 'mating') {
      const p = (e.data && e.data.partnerName) || (byId[e.data && e.data.partnerId] || {}).name;
      if (p) name = `${name} × ${p}`;
    } else {
      label = formatEventDetail(e) || label;
      /* 줄 맨 앞에 이미 🦗 / 🥣 가 붙습니다.
         라벨에 또 넣으면 "🦗 크한이 · 🦗 충식 급여" 처럼 이모지가 겹쳐 어지러워집니다. */
      if (e.type === 'feeding') label = label.replace(/[🦗🥣]\s*/g, '');
    }
    const emoji = e.type === 'feeding' ? fedEmoji(e) : (t.emoji || '📌');
    add(e.date, { emoji, label, detail, name, event: e });
  });

  /* 먹이 줄은 "크한이 충식 급여" 처럼 한 덩어리로 읽히게 가운뎃점을 뺍니다.
     (나머지 일정은 "크안이 × 크울이 · 2차 산란 · 알 2개" 처럼 · 로 끊는 게 읽기 좋습니다) */
  const itemText = (it) => {
    const isFeed = it.feed || (it.event && it.event.type === 'feeding');
    // 먹이 줄은 "크한이 충식 급여" 로 붙이고, 부연(전체 4마리 …)만 · 로 끊습니다
    const head = [it.name, it.label].filter(Boolean).join(isFeed ? ' ' : ' · ');
    return [head, it.detail].filter(Boolean).join(' · ');
  };
  const openCalendarItem = (it) => {
    closePanels();
    const r = it.reminder;
    const ev = it.event;
    if (it.feed || (ev && ev.type === 'feeding')) return navigate('feeding');
    if (r && r.type === 'hatching_expected' && r.layingId) {
      return navigate('clutch', { layingId: r.layingId });
    }
    if (r && r.type === 'laying_expected') return navigate('home', { view: 'laying' });
    if (ev && ev.type === 'laying') return navigate('clutch', { layingId: ev.id });
    if (ev && ev.type === 'hatching') {
      const row = byHatchEv[ev.id];
      return row ? navigate('clutch', { layingId: row.e.id }) : navigate('home', { view: 'hatch' });
    }
    if (ev && ev.type === 'mating') return navigate('home', { view: 'mating' });
    const ind = byId[(ev && ev.individualId) || (r && r.individualId)];
    if (ind) return navigate('profile', { gecko: ind });
    return navigate('reminders');
  };

  const startDow = new Date(cur.y, cur.m, 1).getDay();
  const daysInMonth = new Date(cur.y, cur.m + 1, 0).getDate();
  const pad = n => String(n).padStart(2, '0');
  const dstr = d => `${cur.y}-${pad(cur.m + 1)}-${pad(d)}`;
  const today = todayStr();
  const prev = () => { setCur(c => { const m = c.m - 1; return m < 0 ? { y: c.y - 1, m: 11 } : { y: c.y, m }; }); setSelected(null); closePanels(); };
  const next = () => { setCur(c => { const m = c.m + 1; return m > 11 ? { y: c.y + 1, m: 0 } : { y: c.y, m }; }); setSelected(null); closePanels(); };

  const cells = [];
  for (let i = 0; i < startDow; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);

  const monthItems = Object.entries(items)
    .filter(([ds]) => ds.startsWith(`${cur.y}-${pad(cur.m + 1)}`))
    .sort((a, b) => a[0] > b[0] ? 1 : -1);

  /* ── 선택 날짜 항목 삭제/수정/추가 ── */
  const deleteReminder = (id) => {
    DB.saveReminders(DB.getReminders().filter(r => r.id !== id));
    setConfirmDel(null); refresh(); onRemindersChanged && onRemindersChanged();
    showToast('예정 삭제 완료');
  };
  const deleteEvent = (id) => {
    DB.deleteEvent(id);
    setConfirmDel(null); refresh();
    showToast('기록 삭제 완료');
  };
  const startEdit = (ev) => {
    setConfirmDel(null); setAdding(false);
    setEditVals({ date: ev.date, main: mainValOf(ev), notes: (ev.data && ev.data.notes) || '' });
    setEditingEv(ev.id);
  };
  const saveEdit = (ev) => {
    const data = { ...(ev.data || {}), notes: editVals.notes };
    const mk = mainKeyOf(ev);
    if (mk) data[mk] = editVals.main;
    DB.updateEvent(ev.id, { date: editVals.date || ev.date, data });
    setEditingEv(null); refresh();
    showToast('수정 완료');
  };
  const saveNew = () => {
    if (!selected) return;
    if (form.type === 'reminder') {
      if (!form.notes.trim() && !form.indId) { showToast('알림 내용을 입력해주세요'); return; }
      const g = byId[form.indId];
      const rs = DB.getReminders();
      rs.push({ id: uuid(), individualId: form.indId || null, geckoName: g ? g.name : '', type: 'custom', date: selected, message: form.notes.trim() || '알림' });
      DB.saveReminders(rs);
      onRemindersChanged && onRemindersChanged();
    } else {
      if (!form.indId) { showToast('개체를 선택해주세요'); return; }
      const mk = (MAIN_FIELD[form.type] || [null])[0];
      const data = { notes: form.notes.trim() };
      if (mk && form.main.trim()) data[mk] = form.main.trim();
      DB.addEvent({ individualId: form.indId, type: form.type, date: selected, data });
    }
    setAdding(false);
    setForm({ indId: '', type: 'growth', main: '', notes: '' });
    refresh();
    showToast('✅ 추가 완료');
  };

  const selItems = selected ? (items[selected] || []) : [];
  const selMainLabel = (MAIN_FIELD[form.type] || [null, ''])[1];

  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  return (
    <div className="screen">
      <div className="header">
        <div className="header-row">
          <h1>📅 캘린더</h1>
          <GearBtn navigate={navigate} />
        </div>
      </div>
      <div style={{padding:'12px 16px'}}>
        <div className="card" data-tut="cal" style={{margin:0}}>
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:10}}>
            <button className="chip-btn" style={{padding:'6px 13px'}} onClick={prev}>‹</button>
            <div style={{fontSize:16, fontWeight:800}}>{cur.y}년 {cur.m + 1}월</div>
            <button className="chip-btn" style={{padding:'6px 13px'}} onClick={next}>›</button>
          </div>
          <div style={{display:'grid', gridTemplateColumns:'repeat(7,1fr)', gap:2, textAlign:'center'}}>
            {WD.map((w, i) => (
              <div key={w} style={{fontSize:11, fontWeight:700, padding:'4px 0', color: i === 0 ? '#C2607E' : i === 6 ? '#4A6FA5' : 'var(--text3)'}}>{w}</div>
            ))}
            {cells.map((d, i) => {
              if (d === null) return <div key={'e' + i} />;
              const ds = dstr(d);
              const its = items[ds] || [];
              const isToday = ds === today;
              const isSel = ds === selected;
              return (
                <div key={ds}
                  onClick={() => { setSelected(isSel ? null : ds); closePanels(); }}
                  style={{minHeight:46, borderRadius:8, padding:'3px 1px', cursor:'pointer',
                    border: isSel ? '2px solid var(--accent)' : isToday ? '1.5px solid var(--accent-dim)' : '1px solid transparent',
                    background: isSel ? 'var(--accent-soft)' : its.length ? 'var(--bg3)' : 'transparent'}}>
                  <div style={{fontSize:11, fontWeight: (isToday || isSel) ? 800 : 500, color: (isToday || isSel) ? 'var(--accent2)' : 'var(--text2)'}}>{d}</div>
                  <div style={{display:'flex', flexWrap:'wrap', justifyContent:'center', gap:1, lineHeight:1}}>
                    {its.slice(0, 3).map((it, j) => (
                      <span key={j} style={{fontSize:10, opacity: it.planned ? 0.55 : 1}}>{it.planned && it.emoji === CALENDAR_FEED_PLAN_EMOJI ? <BrandIcon name="feedingPlan" size={14}/> : it.emoji}</span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div style={{fontSize:12, color:'var(--text3)', margin:'8px 4px 4px', lineHeight:1.7}}>
          💞 메이팅 · 🥚 산란 · 🐣 해칭<br/>
          🦗 충식 먹인 날 · 🥣 슈푸 먹인 날 · {CALENDAR_FEED_PLAN_EMOJI} 먹이 예정(흐리게)<br/>
          날짜를 누르면 그날 일정을 보고 고칠 수 있어요<br/>
          메모·사진·몸무게는 각 개체 프로필에서 볼 수 있어요
        </div>

        {/* ── 선택된 날짜 패널 ── */}
        {selected && (
          <div className="card" style={{margin:'10px 0 0', border:'1.5px solid var(--accent-dim)'}}>
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', marginBottom:8}}>
              <div style={{fontSize:14, fontWeight:800, color:'var(--accent2)'}}>📌 {fmtDate(selected)}</div>
              <button onClick={() => { setSelected(null); closePanels(); }} style={{background:'none', border:'none', color:'var(--text3)', cursor:'pointer', fontSize:16}}>✕</button>
            </div>

            {selItems.length === 0 && !adding && (
              <div style={{fontSize:13, color:'var(--text3)', marginBottom:8}}>이 날짜에는 아직 예정·기록이 없어요.</div>
            )}

            {selItems.map((it, j) => {
              const ev = it.event;
              const isEditing = ev && editingEv === ev.id;
              const delKey = it.reminder ? 'r' + it.reminder.id : 'e' + (ev && ev.id);
              return (
                <div key={j} style={{borderBottom:'1px solid var(--border)', padding:'7px 0'}}>
                  <div style={{display:'flex', justifyContent:'space-between', alignItems:'center'}}>
                    <button data-testid="calendar-item-open" onClick={() => openCalendarItem(it)}
                      style={{background:'none', border:'none', padding:0, minWidth:0, flex:1, cursor:'pointer', textAlign:'left',
                              fontSize:13, color:'var(--text2)', display:'flex', alignItems:'center', gap:5}}>
                      <span style={{minWidth:0, flex:1}}>{it.planned && it.emoji === CALENDAR_FEED_PLAN_EMOJI ? <BrandIcon name="feedingPlan" size={14}/> : it.emoji} {itemText(it)}</span>
                      <span aria-hidden="true" style={{color:'var(--accent2)', fontSize:17}}>›</span>
                    </button>
                    <div style={{display:'flex', gap:10, flexShrink:0}}>
                      {ev && <button onClick={() => isEditing ? setEditingEv(null) : startEdit(ev)} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>✏️</button>}
                      {/* 부화 예정은 산란기록에서 계산한 것이라 따로 지우지 않습니다 */}
                      {(ev || (it.reminder && !it.reminder.derived)) && (
                        <button onClick={() => { setEditingEv(null); setAdding(false); setConfirmDel(confirmDel === delKey ? null : delKey); }} style={{background:'none', border:'none', cursor:'pointer', fontSize:13, color:'var(--text3)'}}>🗑️</button>
                      )}
                    </div>
                  </div>

                  {confirmDel === delKey && (
                    <div style={{display:'flex', gap:6, marginTop:6, alignItems:'center'}}>
                      <span style={{fontSize:12, color:'var(--danger)', flex:1}}>삭제할까요?</span>
                      <button className="btn btn-danger btn-sm" style={{width:'auto'}} onClick={() => it.reminder ? deleteReminder(it.reminder.id) : deleteEvent(ev.id)}>삭제</button>
                      <button className="btn btn-secondary btn-sm" style={{width:'auto'}} onClick={() => setConfirmDel(null)}>취소</button>
                    </div>
                  )}

                  {isEditing && (
                    <div style={{marginTop:6, display:'flex', flexDirection:'column', gap:6}}>
                      <input type="date" className="input" style={{padding:'8px 10px', fontSize:13}} value={editVals.date || ''} onChange={e => setEditVals(v => ({ ...v, date: e.target.value }))} />
                      {mainKeyOf(ev) && (
                        <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder={mainLabelOf(ev)} value={editVals.main} onChange={e => setEditVals(v => ({ ...v, main: e.target.value }))} />
                      )}
                      <input className="input" style={{padding:'8px 10px', fontSize:13}} placeholder="메모" value={editVals.notes} onChange={e => setEditVals(v => ({ ...v, notes: e.target.value }))} />
                      <div style={{display:'flex', gap:6}}>
                        <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={() => saveEdit(ev)}>저장</button>
                        <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setEditingEv(null)}>취소</button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* ── 이 날짜에 추가 ── */}
            {adding ? (
              <div style={{marginTop:10, display:'flex', flexDirection:'column', gap:6}}>
                <select className="input" style={{padding:'10px 12px', fontSize:14}} value={form.type} onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
                  {EVENT_TYPES.map(t => <option key={t.key} value={t.key}>{t.emoji} {t.label}</option>)}
                  <option value="reminder">🔔 알림 (직접 추가)</option>
                </select>
                <select className="input" style={{padding:'10px 12px', fontSize:14}} value={form.indId} onChange={e => setForm(f => ({ ...f, indId: e.target.value }))}>
                  <option value="">{form.type === 'reminder' ? '개체 선택 (선택사항)' : '개체 선택'}</option>
                  {individuals.filter(i => !i.isExternal).map(i => <option key={i.id} value={i.id}>{genderEmoji(i.gender)} {i.name}</option>)}
                </select>
                {form.type !== 'reminder' && selMainLabel && (
                  <input className="input" style={{padding:'10px 12px', fontSize:14}} placeholder={selMainLabel} value={form.main} onChange={e => setForm(f => ({ ...f, main: e.target.value }))} />
                )}
                <input className="input" style={{padding:'10px 12px', fontSize:14}} placeholder={form.type === 'reminder' ? '알림 내용 (예: 온도 점검)' : '메모 (선택)'} value={form.notes} onChange={e => setForm(f => ({ ...f, notes: e.target.value }))} />
                <div style={{display:'flex', gap:6}}>
                  <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={saveNew}>추가</button>
                  <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setAdding(false)}>취소</button>
                </div>
              </div>
            ) : (
              <button className="btn btn-ghost btn-sm" style={{marginTop:10}} onClick={() => { setAdding(true); setEditingEv(null); setConfirmDel(null); }}>＋ 이 날짜에 기록·알림 추가</button>
            )}
          </div>
        )}

        {monthItems.length === 0 ? (
          <div className="empty" style={{padding:'30px 20px'}}>
            <div className="empty-icon" style={{fontSize:36}}>📅</div>
            <p>이 달 예정·기록이 없어요.{'\n'}날짜를 눌러 직접 추가하거나,{'\n'}메이팅·산란을 기록하면 예정일이 자동 표시돼요.</p>
          </div>
        ) : monthItems.map(([ds, its]) => {
          const dleft = Math.ceil((new Date(ds) - new Date(today)) / 86400000);
          return (
            <div className="card" key={ds} style={{margin:'8px 0 0', padding:'10px 14px'}}>
              <button onClick={() => { setSelected(ds); closePanels(); }}
                style={{display:'flex', width:'100%', justifyContent:'space-between', alignItems:'center', marginBottom:4,
                        background:'none', border:'none', padding:0, cursor:'pointer', textAlign:'left'}}>
                <div style={{fontSize:12, fontWeight:700, color:'var(--accent2)'}}>{fmtDate(ds)}</div>
                <div style={{fontSize:11, color: dleft === 0 ? 'var(--accent)' : 'var(--text3)'}}>
                  {dleft === 0 ? '오늘' : dleft > 0 ? `D-${dleft}` : `${-dleft}일 전`} · 날짜 관리
                </div>
              </button>
              {its.map((it, j) => (
                <button key={j} data-testid="calendar-month-item" onClick={() => openCalendarItem(it)}
                  style={{display:'flex', width:'100%', alignItems:'center', gap:6, background:'none', border:'none',
                          fontSize:13, color:'var(--text2)', padding:'4px 0', cursor:'pointer', textAlign:'left'}}>
                  <span style={{minWidth:0, flex:1}}>{it.planned && it.emoji === CALENDAR_FEED_PLAN_EMOJI ? <BrandIcon name="feedingPlan" size={14}/> : it.emoji} {itemText(it)}</span>
                  <span aria-hidden="true" style={{color:'var(--accent2)', fontSize:17}}>›</span>
                </button>
              ))}
            </div>
          );
        })}
        <div style={{height:16}} />
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   브리핑 화면 (예전 이름: 알림)
   ══════════════════════════════════════════ */
const WEEK_WINDOW = 7;   // 예정일은 1주일 전부터 화면에 띄웁니다

/* 오늘 실제로 손이 가야 하는 일들을 뽑아냅니다.
   D-day 나열이 아니라 "지금 하러 가는 버튼"이 되도록 만듭니다. */
function buildTodo(reminders, navigateTo) {
  const inds = DB.getIndividuals();
  const byId = {}; inds.forEach(i => { byId[i.id] = i; });
  const evs = DB.getEvents();
  const todo = [];

  // ① 부화·산란 예정일이 오늘이거나 지난 것 → 확인하러 가기
  reminders.filter(r => daysUntil(r.date) <= 0).forEach(r => {
    const late = -daysUntil(r.date);
    const hatch = r.type === 'hatching_expected';
    if (!hatch && r.type !== 'laying_expected') {
      todo.push({ id: r.id, emoji: '🔔', title: r.geckoName || '알림', sub: r.message || '',
        late, action: null });
      return;
    }
    // 부화 예정이면 그 알(클러치) 화면으로 바로 보냅니다
    const lay = hatch
      ? (r.layingId ? { id: r.layingId }
        : [...evs].filter(e => e.type === 'laying' && e.individualId === r.individualId && e.date <= r.date)
            .sort((a, b) => (a.date < b.date ? 1 : -1))[0])
      : null;
    const t0 = toneNow();
    const nm = hatch ? (r.geckoName || '') : (r.momName || r.geckoName || '');
    const nth = r.nth ? `${r.nth}차 ` : '';
    // 한 줄이 길면 읽기 어려워서 "누구의 무엇이" / "어떻게 됐어요" 로 끊습니다
    const title = late > 0
      ? (hatch
          ? say(twoLine(`${nm}의 ${nth}알이 예정일보다`, `${dayWord(late)} 지났어요`),
                twoLine(`${nm} ${nth}알, 예정일보다`, `${naWord(late)} 지났어요!`),
                `${r.geckoName || ''} ${nth}부화 예정`)
          : say(twoLine(`${nm}의 ${nth}산란 예정일이`, `${dayWord(late)} 지났어요`),
                twoLine(`${nm} ${nth}산란 예정일이`, `${naWord(late)} 지났어요!`),
                `${r.geckoName || ''} ${nth}산란 예정`))
      : (hatch
          ? say(twoLine(`${nm}의 ${nth}알이`, '부화할 때가 됐어요'),
                twoLine(`${nm} ${nth}알,`, '이제 나올 때가 됐어요! 🐣'),
                `${r.geckoName || ''} ${nth}부화 예정`)
          : say(twoLine(`${nm}의 ${nth}산란 예정일이`, '오늘이에요'),
                twoLine(`${nm} ${nth}산란,`, '오늘이 예정일이에요! 🥚'),
                `${r.geckoName || ''} ${nth}산란 예정`));
    /* ── 2주 넘게 지난 산란 예정은 "예정"이 아니라 "확인해 주세요"입니다 ── */
    if (!hatch && r.overdue) {
      const ind0 = byId[r.individualId];
      todo.push({
        id: r.id, emoji: '🚨', late,
        title: say(twoLine(`${nm}의 ${nth}산란 예정일이`, `${dayWord(late)}이나 지났어요`),
                   twoLine(`${nm} ${nth}산란 예정일이`, `${dayWord(late)}이나 지났어요!`),
                   `${r.momName || r.geckoName || ''} ${nth}산란 ${late}일 지남`),
        sub: say('시즌이 끝났는지, 몸에 무리가 없는지\n한번 확인해 주세요',
                 '시즌이 끝난 걸까요? 몸은 괜찮은지\n한번 확인해 주실래요?',
                 '산란 시즌 확인 필요'),
        hideLate: true, hideToday: true,
        action: ind0 ? { label: '확인하기', go: () => navigateTo('profile', { gecko: ind0 }) } : null,
      });
      return;
    }

    todo.push({
      id: r.id,
      emoji: hatch ? '🐣' : '🥚',
      title,
      sub: t0 === 'short'
        ? (r.message || '')
        : hatch
          ? (r.detail ? twoLine(r.detail, say('알을 한번 살펴봐 주세요', '알 한번 봐주세요!', '')) : say('알을 한번 살펴봐 주세요', '알 한번 봐주세요!', ''))
          : say('둥지 한번 살펴봐 주세요', '둥지 한번 봐주실래요?', ''),
      late,
      // 제목이 이미 "사흘 지났어요 / 오늘이에요" 라고 말하므로 배지는 겹칩니다
      hideLate: t0 !== 'short', hideToday: t0 !== 'short',
      action: hatch && lay ? { label: '알 보기', go: () => navigateTo('clutch', { layingId: lay.id }) }
        : byId[r.individualId] ? { label: '기록하기', go: () => navigateTo('profile', { gecko: byId[r.individualId] }) } : null,
    });
  });

  // ② 밥 주는 날 — 개체별이 아니라 "오늘 한 바퀴 돈다" 기준
  const fp = feedPlan(inds, evs);
  if (fp.due && fp.remaining.length) {
    todo.push({
      id: 'feed', emoji: '🦗', pinned: true,
      title: fp.dLeft === 0
        ? say(twoLine(`오늘은 ${KIDS}`, '밥 먹이는 날이에요'),
              twoLine(`오늘은 ${KIDS}`, '밥 주는 날이에요! 🦗'),
              '오늘 밥 주는 날')
        : say(twoLine('밥 주는 날이', `${dayWord(-fp.dLeft)} 지났어요`),
              twoLine('밥 주는 날이', `${naWord(-fp.dLeft)} 지났어요!`),
              `밥 주는 날 ${-fp.dLeft}일 지남`),
      sub: say(
        twoLine(`${fp.inds.length}마리 중 ${fp.remaining.length}마리가 아직이에요`,
                fp.lastRound ? `지난번은 ${agoWord(fp.lastRound)}` : '첫 급여예요'),
        twoLine(`${fp.remaining.length}마리 남았어요`,
                fp.lastRound ? `지난번은 ${iyeyo(agoWord(fp.lastRound))}` : '첫 급여네요'),
        `${fp.inds.length}마리 중 ${fp.remaining.length}마리 남음` +
          (fp.lastRound ? ` · 지난 급여 ${fmtDate(fp.lastRound)}` : ' · 첫 급여 기록')),
      late: Math.max(0, -fp.dLeft), hideLate: toneNow() !== 'short',
      action: { label: '밥 주기', go: () => navigateTo('feeding') },
    });
  } else if (!fp.doneToday.size && fp.inds.length) {
    // 밥 주는 날이 아니어도 언제든 들어갈 수 있게 (지난 날짜로 적을 때 여기로 들어옵니다)
    todo.push({
      id: 'feed-open', emoji: '🦗', pinned: false,
      title: say('밥은 언제든 적어둘 수 있어요', '밥 기록은 아무 때나 괜찮아요', '밥 주기 기록'),
      sub: say(
        twoLine((fp.lastRound ? `지난번은 ${agoWord(fp.lastRound)} · ` : '') +
                (fp.dLeft > 0 ? `다음은 ${iyeyo(whenWord(fp.nextDay))}` : '오늘 주셔도 괜찮아요'),
                '날짜를 골라 적을 수 있어요'),
        twoLine((fp.lastRound ? `지난번은 ${agoWord(fp.lastRound)} · ` : '') +
                (fp.dLeft > 0 ? `다음은 ${iyeyo(whenWord(fp.nextDay))}` : '오늘 줘도 돼요'),
                '날짜 골라서 적어도 돼요'),
        (fp.lastRound ? `지난 급여 ${fmtDate(fp.lastRound)} · ` : '') +
          (fp.dLeft > 0 ? `다음은 ${fp.dLeft}일 뒤` : '오늘 줘도 됩니다') + ' · 날짜 골라 적기'),
      late: -1,
      action: { label: '밥 주기', go: () => navigateTo('feeding') },
    });
  } else if (fp.doneToday.size && !fp.remaining.length) {
    // 오늘 한 바퀴 다 돌았으면 확인 문구로 바꿔줍니다
    todo.push({
      id: 'feed-done', emoji: '✅',
      title: say(`오늘 ${KIDS} 밥은 다 주셨어요`, `오늘 ${KIDS} 밥 다 줬어요! 👏`, '오늘 밥 다 줬어요'),
      sub: say(
        twoLine(`${fp.inds.length}마리 전부 확인했어요`, `다음은 ${iyeyo(whenWord(fp.nextDay))}`),
        twoLine(`${fp.inds.length}마리 다 확인했어요`, `다음은 ${iyeyo(whenWord(fp.nextDay))}`),
        `${fp.inds.length}마리 전부 확인 완료 · 다음 급여는 ${fmtDate(fp.nextDay)}`),
      late: 0, hideToday: toneNow() !== 'short',
      action: { label: '다시 보기', go: () => navigateTo('feeding') },
    });
  }

  // ③ 며칠째 안 먹는 아이 — 위험해지기 전에 짚어줍니다
  fp.worried.slice(0, 5).forEach(w => {
    todo.push({
      id: 'noeat:' + w.ind.id, emoji: '⚠️',
      title: say(
        twoLine(`${iga(w.ind.name)} ${dayWord(w.days)}째`, '밥을 안 먹고 있어요'),
        twoLine(`${w.ind.name}, ${dayWord(w.days)}째`, '밥을 안 먹네요 😢'),
        `${w.ind.name} ${w.days}일째 안 먹어요`),
      sub: say(
        twoLine(`마지막으로 먹은 건 ${iyeyo(agoWord(w.last))}`, '계속되면 병원을 생각해보셔야 할 것 같아요'),
        twoLine(`마지막으로 먹은 게 ${iyeyo(agoWord(w.last))}`, '계속되면 병원 한번 가보는 게 좋겠어요'),
        `마지막 섭취 ${fmtDate(w.last)} · 계속되면 병원 진료를 생각해보세요`),
      late: w.days, hideLate: toneNow() !== 'short',
      action: { label: '프로필', go: () => navigateTo('profile', { gecko: w.ind }) },
    });
  });

  // 밥 주는 날은 늘 맨 위에
  return todo.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.late - a.late);
}

/* ══════════════════════════════════════════
   밥 주기 화면 — 오늘 한 바퀴 돌면서 한 마리씩 체크
   ══════════════════════════════════════════ */
function FeedingScreen({ navigate, showToast, refreshIndividuals }) {
  const [ver, setVer] = useState(0);
  const [search, setSearch] = useState('');            // 53마리 중 한 마리 찾기
  const [foodType, setFoodType] = useState(() => (DB.getSettings() || {}).lastFoodType || '슈푸');
  /* v1.9.27 — 이번에 섞어 준 첨가제. 늘 넣는 게 아니라서 화면을 열 때마다 비어서 시작합니다 */
  const [supps, setSupps] = useState([]);
  const toggleSupp = (k) => setSupps(a => (a.indexOf(k) >= 0 ? a.filter(x => x !== k) : [...a, k]));
  const bump = () => { setVer(v => v + 1); refreshIndividuals && refreshIndividuals(); };
  const fp = useMemo(() => feedPlan(), [ver]);
  // 밥 준 날 — 자정을 넘겨 체크하는 일이 많아서 날짜를 고를 수 있게 합니다
  const [today, setToday] = useState(todayStr());

  // 그날 이미 찍은 기록 (다시 누르면 바꿔 끼웁니다)
  const todayBy = {};
  fp.evs.filter(e => e.date === today).forEach(e => { todayBy[e.individualId] = e; });

  const mark = (ind, kind) => {
    const prev = todayBy[ind.id];
    if (prev) DB.deleteEvent(prev.id);
    const data = kind === 'ate' ? withSupp({ ate: true, foodType }, suppFor(ind, supps))
      : kind === 'left' ? withSupp({ ate: false, foodType, notes: '안 먹음' }, suppFor(ind, supps))
      : { skipped: true, notes: '건너뜀' };
    DB.addEvent({ individualId: ind.id, type: 'feeding', date: today, data });
    bump();
  };
  const undo = (ind) => { const prev = todayBy[ind.id]; if (prev) { DB.deleteEvent(prev.id); bump(); } };
  /* 찍은 뒤 한 마리만 첨가제를 고칠 때 (예: 이 아이만 칼슘 뺐어요) */
  const toggleOne = (ind, k) => {
    const prev = todayBy[ind.id];
    if (!prev || !prev.data || prev.data.skipped) return;
    const cur = prev.data.supplements || [];
    DB.updateEvent(prev.id, { data: withSupp(prev.data, cur.indexOf(k) >= 0 ? cur.filter(x => x !== k) : [...cur, k]) });
    bump();
  };

  const allAte = () => {
    const additions = fp.inds
      .filter(i => !todayBy[i.id])
      .map(i => ({ individualId: i.id, type: 'feeding', date: today, data: withSupp({ ate: true, foodType }, suppFor(i, supps)) }));
    DB.addEvents(additions);
    const n = additions.length;
    DB.saveSettings({ ...DB.getSettings(), lastFoodType: foodType });
    bump();
    const sp = suppText({ supplements: supps });
    showToast(n ? `🦗 ${n}마리 급여 기록 완료${sp}` : '이미 다 체크했어요');
  };

  const doneCnt = fp.inds.filter(i => todayBy[i.id]).length;
  const q = search.trim().toLowerCase();
  const shown = q ? fp.inds.filter(i =>
    (i.name || '').toLowerCase().includes(q) || (i.morph || '').toLowerCase().includes(q)) : fp.inds;
  const tomorrow = localISO(new Date(new Date(today).getTime() + 86400000));
  const nextAfter = fp.byDays
    ? nextFeedDay(fp.days, tomorrow)
    : localISO(new Date(new Date(today).getTime() + fp.interval * 86400000));
  const kindOf = (ind) => {
    const e = todayBy[ind.id];
    if (!e) return null;
    if (e.data && e.data.skipped) return 'skip';
    if (e.data && e.data.ate === false) return 'left';
    return 'ate';
  };

  return (
    <div className="screen">
      <div className="header">
        <div className="header-row">
          <button className="back-btn" onClick={() => navigate('reminders')}>‹ 브리핑</button>
          <span style={{fontSize:13, fontWeight:700, color:'var(--accent2)'}}>{doneCnt} / {fp.inds.length}</span>
        </div>
      </div>

      <div style={{padding:'12px 16px 0'}}>
        <div className="card" style={{margin:'0 0 12px'}}>
          <div style={{fontSize:15, fontWeight:800}}>🦗 {today === todayStr() ? '오늘' : fmtDate(today)} 밥 주기</div>
          <div style={{fontSize:12, color:'var(--text3)', marginTop:4}}>
            {fp.lastRound ? `지난 급여 ${fmtDate(fp.lastRound)} · ` : ''}{fp.planLabel}
            {nextAfter ? ` · 다음은 ${fmtDate(nextAfter)}` : ''}
          </div>
          {/* 밥 준 날 — 자정 넘겨 체크했을 때 어제로 돌려놓을 수 있습니다 */}
          <div style={{display:'flex', alignItems:'center', gap:8, marginTop:10}}>
            <span style={{fontSize:12, color:'var(--text3)', whiteSpace:'nowrap'}}>밥 준 날</span>
            <input className="input" type="date" style={{padding:'7px 9px', fontSize:13}}
              max={todayStr()} value={today} onChange={e => setToday(e.target.value || todayStr())} />
            {today !== todayStr() && (
              <button className="btn btn-secondary btn-sm" style={{width:'auto', whiteSpace:'nowrap'}}
                onClick={() => setToday(todayStr())}>오늘로</button>
            )}
          </div>
          {today !== todayStr() && (
            <div style={{fontSize:11.5, color:'var(--accent2)', marginTop:6}}>
              {fmtDate(today)}에 준 것으로 기록됩니다
            </div>
          )}
          <div style={{display:'flex', gap:6, marginTop:10}}>
            {['슈푸', '충식'].map(t => (
              <button key={t} className="filter-chip" style={foodType === t ? CHIP_ON : CHIP_OFF}
                onClick={() => setFoodType(t)}>{t}</button>
            ))}
          </div>
          {/* v1.9.27 — 섞어 준 것 (여러 개 고를 수 있어요). 고른 뒤 ✅·전부 먹었어요를 누르면 같이 적힙니다 */}
          <div style={{display:'flex', alignItems:'center', flexWrap:'wrap', gap:6, marginTop:8}}>
            <span style={{fontSize:12, color:'var(--text3)'}}>섞어 준 것</span>
            {SUPPLEMENTS.map(x => {
              const on = supps.indexOf(x.key) >= 0;
              return (
                <button key={x.key} className="filter-chip" aria-pressed={on}
                  style={on ? CHIP_ON : CHIP_OFF} onClick={() => toggleSupp(x.key)}>
                  {on ? '✓ ' : ''}{x.label}{x.femaleOnly ? ' (암컷)' : ''}
                </button>
              );
            })}
          </div>

          <button className="btn btn-primary btn-sm" style={{marginTop:10}} onClick={allAte}>
            남은 {fp.inds.length - doneCnt}마리 전부 "먹었어요"로
          </button>
          {/* 한 마리만 따로 챙길 때 (예: 크한이는 충식) 찾기 쉽도록 */}
          <input className="input brand-search" style={{marginTop:10, padding:'9px 11px', fontSize:13}}
            placeholder="이름 또는 모프로 찾기" value={search}
            onChange={e => setSearch(e.target.value)} />
          {search && (
            <div style={{fontSize:11.5, color:'var(--text3)', marginTop:6, display:'flex', alignItems:'center', gap:8}}>
              <span>"{search}" · {shown.length}마리</span>
              <button onClick={() => setSearch('')}
                style={{background:'none', border:'none', padding:0, cursor:'pointer', fontSize:11.5, color:'var(--accent2)', fontWeight:700}}>
                전체 보기
              </button>
            </div>
          )}
        </div>
      </div>

      <div style={{padding:'0 16px 20px'}}>
        {search && shown.length === 0 && (
          <div className="empty" style={{padding:'34px 20px'}}>
            <div className="empty-icon" style={{fontSize:36}}>🔍</div>
            <p>찾는 아이가 없어요.</p>
          </div>
        )}
        {shown.map(i => {
          const k = kindOf(i);
          const since = fp.ateBy[i.id] ? Math.floor((new Date(today) - new Date(fp.ateBy[i.id])) / 86400000) : null;
          const warn = since !== null && since >= feedWarn();
          return (
            <div className="card" key={i.id} style={{margin:'0 0 8px', padding:'10px 12px',
              borderLeft: k === 'ate' ? '3px solid #2E7D46' : k === 'left' ? '3px solid #C87F2F'
                : k === 'skip' ? '3px solid var(--text3)' : warn ? '3px solid var(--danger)' : '3px solid transparent'}}>
              <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:8}}>
                <div style={{minWidth:0, flex:1}}>
                  <div style={{fontSize:14, fontWeight:700}}>
                    <GenderTag g={i.gender} size={13} /> {i.name}
                    {warn && <span style={{fontSize:11, color:'var(--danger)', marginLeft:6}}>{since}일째 안 먹음</span>}
                  </div>
                  <div style={{fontSize:11, color:'var(--text3)', marginTop:2}}>
                    {fp.ateBy[i.id] ? `마지막 섭취 ${fmtDate(fp.ateBy[i.id])}` : '섭취 기록 없음'}
                  </div>
                  {(() => { const sl = suppLast(i, fp.suppBy[i.id], today); return sl.length ? (
                    <div style={{fontSize:11, color:'var(--text3)', marginTop:2}} data-testid="supp-last">
                      {sl.map((x, n) => <span key={x.key}>{n ? ' · ' : ''}<span style={x.warn ? {color:'var(--danger)', fontWeight:700} : null}>{x.label} {suppAgo(x.days)}</span></span>)}
                    </div>) : null; })()}
                  {(k === 'ate' || k === 'left') && (
                    <div style={{display:'flex', flexWrap:'wrap', gap:4, marginTop:6}}>
                      {SUPPLEMENTS.filter(x => !x.femaleOnly || i.gender === 'female').map(x => {
                        const on = (todayBy[i.id].data.supplements || []).indexOf(x.key) >= 0;
                        return (
                          <button key={x.key} className="filter-chip" aria-pressed={on} onClick={() => toggleOne(i, x.key)}
                            style={{...(on ? CHIP_ON : CHIP_OFF), fontSize:11, padding:'3px 8px'}}>
                            {on ? '✓ ' : '＋'}{x.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
                {k ? (
                  <button className="btn btn-secondary btn-sm" style={{width:'auto', whiteSpace:'nowrap'}} onClick={() => undo(i)}>
                    {k === 'ate' ? '✅ 먹음' : k === 'left' ? '🚫 안 먹음' : '⏭️ 건너뜀'} 취소
                  </button>
                ) : (
                  <div style={{display:'flex', gap:4, flexShrink:0}}>
                    <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'6px 8px', fontSize:12}} onClick={() => mark(i, 'ate')}>✅</button>
                    <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'6px 8px', fontSize:12}} onClick={() => mark(i, 'left')}>🚫</button>
                    <button className="btn btn-secondary btn-sm" style={{width:'auto', padding:'6px 8px', fontSize:12}} onClick={() => mark(i, 'skip')}>⏭️</button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
        <div style={{fontSize:11, color:'var(--text3)', textAlign:'center', padding:'8px 0'}}>
          ✅ 먹었어요 · 🚫 안 먹었어요 · ⏭️ 오늘은 안 줬어요
        </div>

        <div style={{fontSize:11, color:'var(--text3)', textAlign:'center'}}>
          {feedWarn()}일 넘게 안 먹은 아이는 브리핑에서 따로 알려드려요<br/>
          (설정에서 조절할 수 있어요)
        </div>
      </div>
    </div>
  );
}

function RemindersScreen({ navigate, onChanged }) {
  const [all, setAll] = useState(() => allAlerts());
  const todo = useMemo(() => buildTodo(all, navigate), [all, navigate]);
  const brief = useMemo(() => briefLines(), [all]);
  const bdays = useMemo(() => birthdaysToday(), []);
  const nudge = useMemo(() => todayNudge(), [all]);
  const nudgeGo = nudgeAction(nudge, navigate);
  const thisWeek = all.filter(r => { const d = daysUntil(r.date); return d > 0 && d <= WEEK_WINDOW; });
  const later = all.filter(r => daysUntil(r.date) > WEEK_WINDOW);
  const past = all.filter(r => daysUntil(r.date) < 0);
  const [showLater, setShowLater] = useState(false);
  const [showPast, setShowPast] = useState(false);

  // 오늘 권한 것을 하루에 한 번만 적어둡니다 (껐다 켜도 같은 제안이 보이도록)
  useEffect(() => { recordNudge(nudge); }, []);

  // 화면을 열면 임박 알림은 읽음 처리 → 배지 제거
  useEffect(() => {
    const imminent = all.filter(r => daysUntil(r.date) <= 0);
    if (imminent.length) {
      DB.markRemindersRead(imminent.map(r => r.id));
      onChanged && onChanged();
    }
  }, []);

  const deleteReminder = (id) => {
    DB.saveReminders(DB.getReminders().filter(r => r.id !== id));
    setAll(allAlerts());
    onChanged && onChanged();
  };

  return (
    <div className="screen">
      <div className="header">
        <div className="header-row">
          <h1>📝 브리핑</h1>
          <GearBtn navigate={navigate} />
        </div>
      </div>

      {/* v1.9.28 생일 — 브리핑 맨 위에, 그날 하루만 */}
      {bdays.length > 0 && <div className="card" data-testid="bday-brief" style={{background:'var(--gold-soft)', border:'1px solid var(--gold-edge)', fontSize:15, fontWeight:800, lineHeight:1.55}}>{bdayLine(bdays)}</div>}
      {/* 오늘의 브리핑 — 카드를 늘어놓기 전에 하루를 먼저 정리해 드립니다 */}
      {brief.length > 0 && (
        <div className="card" data-testid="today-brief"
          style={{background:'var(--accent-soft)', border:'1px solid var(--accent-edge)'}}>
          {brief.map((line, i) => (
            <div key={i} style={{
              fontSize: i === 0 ? 15 : 14.5,
              fontWeight: i === 0 ? 800 : 500,
              color: i === 0 ? 'var(--accent2)' : 'var(--text)',
              lineHeight: 1.65,
              marginTop: i === 0 ? 0 : 3,
              whiteSpace: 'pre-line',
            }}>{line}</div>
          ))}
          {nudgeGo && (
            <button className="btn btn-secondary btn-sm" data-testid="nudge-go"
              style={{width:'auto', marginTop:10, whiteSpace:'nowrap'}}
              onClick={nudgeGo.go}>{nudge.emoji} {nudgeGo.label}</button>
          )}
        </div>
      )}

      <div className="section-title">✅ 오늘 할 일</div>
      {todo.length === 0 ? (
        <div className="card" style={{textAlign:'center', color:'var(--text3)', fontSize:13, padding:'18px 12px'}}>
          {toneNow() === 'short' ? '오늘 급한 일은 없어요 🌿' : '오늘은 특별히 챙기실 일이 없어요. 편히 쉬세요 🌿'}
        </div>
      ) : todo.map(t => (
        <div className="card" key={t.id} style={{borderLeft:`3px solid ${t.late > 0 ? 'var(--danger)' : 'var(--accent2)'}`}}>
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'center', gap:10}}>
            <div style={{minWidth:0, flex:1}}>
              <div style={{fontSize:15, fontWeight:700, whiteSpace:'pre-line', lineHeight:1.4}}>
                {t.emoji} {t.title}
                {t.late > 0 && !t.hideLate && <span style={{fontSize:11, color:'var(--danger)', marginLeft:6}}>{t.late}일 지남</span>}
                {t.late === 0 && t.id !== 'feed' && !t.hideToday && <span style={{fontSize:11, color:'var(--accent2)', marginLeft:6}}>오늘</span>}
              </div>
              <div style={{fontSize:12, color:'var(--text3)', marginTop:4, whiteSpace:'pre-line', overflow:'hidden', display:'-webkit-box', WebkitLineClamp:3, WebkitBoxOrient:'vertical', lineHeight:1.5}}>{t.sub}</div>
            </div>
            {t.action && (
              <button className="btn btn-secondary btn-sm" style={{width:'auto', whiteSpace:'nowrap'}}
                onClick={t.action.go}>{t.action.label}</button>
            )}
          </div>
        </div>
      ))}

      {thisWeek.length > 0 && (
        <>
          <div className="section-title">📅 이번 주 예정 (1주일 이내)</div>
          {thisWeek.map(r => <ReminderCard key={r.id} r={r} onDelete={deleteReminder} />)}
        </>
      )}

      {later.length > 0 && (
        <>
          <div className="section-title" style={{cursor:'pointer'}} onClick={() => setShowLater(v => !v)}>
            🗓️ 나중 일정 {later.length}건 {showLater ? '▲' : '▼'}
          </div>
          {showLater && later.map(r => <ReminderCard key={r.id} r={r} onDelete={deleteReminder} />)}
        </>
      )}

      {past.length > 0 && (
        <>
          <div className="section-title" style={{color:'var(--text3)', cursor:'pointer'}} onClick={() => setShowPast(v => !v)}>
            지난 일정 {past.length}건 {showPast ? '▲' : '▼'}
          </div>
          {showPast && past.map(r => <ReminderCard key={r.id} r={r} onDelete={deleteReminder} past />)}
        </>
      )}
    </div>
  );
}

const REMINDER_EMOJI = { laying_expected: '🥚', hatching_expected: '🐣' };
function ReminderCard({ r, onDelete, past }) {
  const daysLeft = Math.ceil((new Date(r.date) - new Date(todayStr())) / (1000*60*60*24));
  return (
    <div className="card" style={{opacity: past ? .6 : 1}}>
      <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-start'}}>
        <div>
          <div style={{fontSize:15, fontWeight:700}}>{REMINDER_EMOJI[r.type] || '🔔'} {r.geckoName}</div>
          <div style={{fontSize:13, color:'var(--text3)', marginTop:2, whiteSpace:'pre-line', lineHeight:1.5}}>{alertLine(r)}</div>
          <div style={{fontSize:12, color: past ? 'var(--text3)' : daysLeft <= 7 ? 'var(--warning)' : 'var(--accent2)', marginTop:4}}>
            {past ? `${agoWord(r.date)} (지났어요)` : daysLeft === 0 ? '오늘이에요' : (/\d월/.test(whenWord(r.date)) ? `${whenWord(r.date)} · D-${daysLeft}` : `${whenWord(r.date)} · ${fmtDate(r.date)}`)}
          </div>
        </div>
        {/* 계산으로 만든 부화 예정은 지울 대상이 아니라 산란기록 자체가 원본입니다 */}
        {!r.derived && (
          <button onClick={() => onDelete(r.id)} style={{background:'none', border:'none', color:'var(--text3)', cursor:'pointer', fontSize:16}}>✕</button>
        )}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════
   엑셀 내보내기 — 대표님 원본 「(주)크레건설 메인」 시트와 같은 모양으로
   시트 이름·제목행·4행 헤더·B열부터 시작까지 원본 그대로 맞춥니다.
   데이터가 있는 4시트만 넣습니다: 애기들 리스트 · 메이팅기록 · 해칭기록 · 분양리스트
   엑셀 도구(SheetJS)는 버튼을 누를 때만 불러옵니다(앱 시작 속도에 영향 없음).
   ══════════════════════════════════════════ */
function loadXLSX() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
    s.onload = () => (window.XLSX ? res(window.XLSX) : rej(new Error('엑셀 도구 로드 실패')));
    s.onerror = () => rej(new Error('엑셀 도구를 못 불러왔어요 (인터넷 확인)'));
    document.head.appendChild(s);
  });
}

/* ══ 엑셀·표 가져오기 (v1.8) ══
   무거운 해석기(importer.min.js)는 누를 때만 불러옵니다 — 첫 화면 크기에 안 들어갑니다.
   화면·엔진 전부 그 파일 안에 있고, 여기는 불러와서 띄우기만 합니다. */
function loadImporter() {
  if (window.CREG_IMPORT) return Promise.resolve(window.CREG_IMPORT);
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = './importer.min.js';
    s.onload = () => (window.CREG_IMPORT ? res(window.CREG_IMPORT) : rej(new Error('가져오기 도구를 못 불러왔어요')));
    s.onerror = () => rej(new Error('가져오기 도구를 못 불러왔어요 (인터넷 확인)'));
    document.head.appendChild(s);
  });
}
function ImportHost(props) {
  const [mod, setMod] = useState(() => window.CREG_IMPORT || null);
  const [err, setErr] = useState('');
  const demo = DEMO.on();
  useEffect(() => { if (!mod && !demo) loadImporter().then(m => setMod(m)).catch(e => setErr(e.message)); }, []);
  // 예시 구경 중에는 가져오지 않습니다 — 예시를 지우고 빈 앱에서 가져오기로 바로 갑니다
  if (demo) return (
    <div className="screen">
      <div className="header"><div className="header-row">
        <button className="back-btn" onClick={() => props.navigate('settings')}>‹ 뒤로</button>
        <h1 style={{fontSize:16}}>📥 엑셀·표 가져오기</h1>
      </div></div>
      <div className="empty" data-testid="import-demo">
        <p>지금은 예시 아이들을 보고 계세요.{'\n'}예시를 지우고 내 기록을 가져올까요?</p>
        <button className="btn btn-primary" style={{maxWidth:280}} onClick={() => DEMO.exit('import')}>예시 지우고 가져오기</button>
      </div>
    </div>
  );
  if (mod) return <mod.Screen {...props} />;
  return (
    <div className="screen">
      <div className="header"><div className="header-row">
        <button className="back-btn" onClick={() => props.navigate('settings')}>‹ 뒤로</button>
        <h1 style={{fontSize:16}}>📥 엑셀·표 가져오기</h1>
      </div></div>
      <div className="empty"><p>{err || '불러오는 중…'}</p></div>
    </div>
  );
}

// 2025-05-11 → 25.05.11
const xlDate = (iso) => {
  if (!iso) return '';
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[1].slice(2)}.${m[2]}.${m[3]}` : String(iso);
};
const xlGender = (g) => (g === 'female' ? '암' : g === 'male' ? '숫' : '미구분');

// 메모 한 줄을 원본 엑셀의 각 칸으로 되돌립니다. 없는 항목은 빈칸으로 둡니다.
function splitMemo(indId) {
  const out = { feat: '', source: '', blood: '', price: '', birthRaw: '', note: '' };
  const etc = [];
  DB.getEventsFor(indId).filter(e => e.type === 'memo').forEach(e => {
    String((e.data && e.data.notes) || '').split('·').map(s => s.trim()).filter(Boolean).forEach(p => {
      let m;
      if ((m = p.match(/^모프\s*특징\s*:\s*(.+)$/))) { out.feat = out.feat || m[1]; }
      else if ((m = p.match(/^입양처\s*:\s*(.+)$/))) { out.source = out.source || m[1]; }
      else if ((m = p.match(/^혈통\s*:\s*(.+)$/))) { out.blood = out.blood || m[1]; }
      else if ((m = p.match(/^입양가\s*([\d.]+)\s*만원$/))) { out.price = out.price || m[1]; }
      else if (/^입양가\s*0\b/.test(p)) { out.price = out.price || '0'; }
      else if ((m = p.match(/^출생\s+(\S+)/))) { out.birthRaw = out.birthRaw || m[1]; }
      else if (/^분양처\s*:/.test(p)) { /* 분양리스트에서 따로 처리 */ }
      else etc.push(p);
    });
  });
  out.note = etc.join(' · ');
  return out;
}

// 분양 기록에서 입양자·분양가(만원) 뽑기
function saleInfo(ind) {
  const ev = DB.getEventsFor(ind.id).filter(e => e.type === 'distribution')
    .sort((a, b) => (a.date < b.date ? 1 : -1))[0];
  const notes = (ev && ev.data && ev.data.notes) || '';
  const buyer = (notes.match(/분양처\s*:\s*([^·]+)/) || [])[1];
  const won = ev && ev.data ? Number(ev.data.price || 0) : Number(ind.salePrice || 0);
  const rest = notes.split('·').map(s => s.trim()).filter(s => s && !/^분양처\s*:/.test(s)).join(' · ');
  const free = !won && (!!(ev && ev.data && ev.data.free) || !!ind.saleFree);
  return { buyer: String(ind.adopterName || '').trim() || (buyer || '').trim(), man: won ? String(won / 10000) : (ev ? '0' : ''),
           note: [free ? '무료 분양' : '', rest].filter(Boolean).join(' · ') };
}

function buildWorkbook(XLSX) {
  const inds = DB.getIndividuals();
  const nameOf = id => { const i = inds.find(x => x.id === id); return i ? i.name : ''; };
  const wb = XLSX.utils.book_new();
  const add = (title, aoa, widths) => {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    if (widths) ws['!cols'] = widths.map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, title);
  };
  const blank = n => new Array(n).fill('');

  /* ── 1. 애기들 리스트 (축양) ── */
  const own = inds.filter(isHere);
  const a1 = [['', '크레건설 축양리스트'], [], [],
    ['', '넘버', '이름', '생년원일', '성별', '모프', '모프 특징사항', '점여부', '입양처', '부/모', '입양가', '특이사항']];
  let priceSum = 0;
  own.forEach((i, n) => {
    const m = splitMemo(i.id);
    if (m.price) priceSum += parseFloat(m.price) || 0;
    // KEEP은 원본 양식을 건드리지 않도록 특이사항 칸 앞에 적습니다
    const note = [i.keep ? 'KEEP' : '', m.note].filter(Boolean).join(' · ');
    a1.push(['', n + 1, i.name, xlDate(i.hatchDate) || m.birthRaw, xlGender(i.gender), i.morph || '',
             m.feat, i.spots || '', m.source, m.blood, m.price, note]);
  });
  // 원본과 같은 자리(O4·P4·Q4)에 합계
  a1[3][14] = '분양가 합'; a1[3][15] = priceSum ? Math.round(priceSum * 100) / 100 : ''; a1[3][16] = '만원';
  add('애기들 리스트', a1, [3, 6, 10, 10, 7, 16, 14, 9, 14, 14, 8, 24]);

  /* ── 2. 메이팅기록 (페어별 N차 산란) ── */
  const evs = DB.getEvents();
  const matings = evs.filter(e => e.type === 'mating').sort((a, b) => (a.date < b.date ? -1 : 1));
  const layings = evs.filter(e => e.type === 'laying').sort((a, b) => (a.date < b.date ? -1 : 1));
  const a2 = [['', '', '', '', '크레건설'], [], [],
    ['', '넘버', '메이팅 날짜', '수컷', '암컷',
     ...Array.from({ length: 12 }, (_, k) => `${k + 1}차 산란확인일`), '특이사항']];
  matings.forEach((m, n) => {
    const femId = m.individualId;
    // 이 메이팅 이후 ~ 같은 암컷의 다음 메이팅 이전에 나온 산란만 이 줄에 붙입니다
    const next = matings.find(x => x.individualId === femId && x.date > m.date);
    const mine = layings.filter(l => l.individualId === femId && l.date >= m.date && (!next || l.date < next.date));
    const cells = mine.slice(0, 12).map(l => {
      const eg = l.data && l.data.eggCount;
      const nt = (l.data && l.data.notes) || '';
      const tag = eg ? `(${eg}개)` : nt ? `(${nt})` : '';
      return xlDate(l.date) + tag;
    });
    a2.push(['', n + 1, xlDate(m.date), (m.data && m.data.partnerName) || nameOf(m.data && m.data.partnerId),
             nameOf(femId), ...cells, ...blank(12 - cells.length), '']);
  });
  add('메이팅기록', a2, [3, 6, 12, 14, 14, ...new Array(12).fill(15), 20]);

  /* ── 3. 해칭기록 (부·모가 연결된 개체) ── */
  const babies = inds.filter(i => (i.sireId || i.damId) && isMine(i))   // v1.9.56 데려온 아이는 해칭기록에서 뺌
    .sort((a, b) => ((a.hatchDate || '') < (b.hatchDate || '') ? -1 : 1));
  const a3 = [['', '', '', '', '', '크레건설'], [], [],
    ['', '넘버', '이름', '생년원일', '부', '모', '모프', '점여부', '분양자', '분양가', '특이사항']];
  babies.forEach((b, n) => {
    const m = splitMemo(b.id);
    const s = b.status === 'sold' ? saleInfo(b) : { buyer: '', man: '', note: '' };
    a3.push(['', n + 1, b.name, xlDate(b.hatchDate) || m.birthRaw, nameOf(b.sireId), nameOf(b.damId),
             b.morph || '', b.spots || '', s.buyer, s.man, [m.note, s.note].filter(Boolean).join(' · ')]);
  });
  add('해칭기록', a3, [3, 6, 12, 10, 12, 12, 16, 9, 14, 8, 22]);

  /* ── 4. 분양리스트 ── */
  const soldDate = i => { const e = DB.getEventsFor(i.id).filter(x => x.type === 'distribution')[0]; return (e && e.date) || ''; };
  const sold = inds.filter(i => i.status === 'sold').sort((a, b) => (soldDate(a) < soldDate(b) ? -1 : soldDate(a) > soldDate(b) ? 1 : a.name.localeCompare(b.name)));
  const a6 = [['', '', '', '', '크레건설 분양리스트'], [], [],
    ['', '넘버', '이름', '생년원일', '성별', '모프', '점여부', '입양자', '분양가', '특이사항']];
  let saleSum = 0;
  sold.forEach((i, n) => {
    const m = splitMemo(i.id), s = saleInfo(i);
    saleSum += parseFloat(s.man || 0) || 0;
    a6.push(['', n + 1, i.name, xlDate(i.hatchDate) || m.birthRaw, xlGender(i.gender), i.morph || '',
             i.spots || '', s.buyer, s.man, s.note]);
  });
  // 원본과 같은 자리(M4·N4·O4)에 합계
  a6[3][12] = '분양가 합'; a6[3][13] = saleSum ? Math.round(saleSum * 100) / 100 : ''; a6[3][14] = '만원';
  add('분양리스트', a6, [3, 6, 12, 10, 8, 16, 9, 16, 8, 22]);

  /* ── 5. 가계부 ── */
  const lrows = ledgerRows(DB.getEvents(), inds);
  const a7 = [['', '', '', '크레건설 가계부'], [], [],
    ['', '날짜', '구분', '항목', '내용', '개체', '금액(원)']];
  let inSum = 0, outSum = 0;
  [...lrows].reverse().forEach(r => {
    if (r.flow === 'in') inSum += r.amount; else outSum += r.amount;
    a7.push(['', r.date, r.flow === 'in' ? '수입' : '지출', r.category, r.label || '',
             r.indId ? nameOf(r.indId) : '', r.amount]);
  });
  a7.push([]);
  a7.push(['', '', '합계', '수입', inSum, '지출', outSum, '남은 것', inSum - outSum]);
  add('가계부', a7, [3, 12, 7, 14, 24, 12, 12]);

  return wb;
}

/* ══════════════════════════════════════════
   설정 · 중복 개체 정리 카드
   같은 이름이 두 개 이상일 때만 나타납니다.
   고르는 건 "프로필"뿐이고, 기록·사진은 어느 쪽을 골라도 전부 합쳐집니다.
   ══════════════════════════════════════════ */
/* 중복 개체 정리 카드는 extras.min.js 로 옮겼습니다(v1.9.28 — 첫 화면 크기 한도). 같은 이름이 있을 때만 불러옵니다 */

/* ══════════════════════════════════════════
   설정 · 익명 방문 집계 안내

   숫자를 보여주는 화면은 없습니다(대표님 확정) — 무엇을 세는지 밝히고,
   원하시면 이 기기는 빼는 스위치만 둡니다.
   ══════════════════════════════════════════ */
/* v1.9.35 익명 방문 집계 카드(TrackCard)는 extras.min.js 로 옮겼습니다 — 첫 화면 크기 한도. 설정에서 <Extra part="TrackCard"> 로 부릅니다 */

/* ══════════════════════════════════════════
   설정 · 폰 알림 카드

   상태는 PUSH.state() 한 곳이 정합니다. 여기서는 그 낱말에 맞는 안내만 그립니다.
   ══════════════════════════════════════════ */
/* v1.9.40 폰 알림 카드(PushCard)는 extras.min.js 로 옮겼습니다 — 첫 화면 크기 한도. 설정에서 <Extra part="PushCard"> 로 부릅니다. */

/* ══════════════════════════════════════════
   설정 · 서버 동기화 카드
   ══════════════════════════════════════════ */
/* v1.9.42 서버 동기화 카드(SyncCard)는 extras.min.js 로 옮겼습니다 — 첫 화면 크기 한도. 설정에서 <Extra part="SyncCard"> 로 부릅니다. */

/* v1.9.37 저장 공간 카드(StorageCard)는 extras.min.js 로 옮겼습니다 — 첫 화면 크기 한도. 설정에서 <Extra part="StorageCard"> 로 부릅니다.
   위쪽 '저장 칸이 거의 찼어요' 막대(store-bar)는 그대로 여기 있습니다 */

function SettingsScreen({ navigate, showToast, refreshIndividuals }) {
  const [settings, setSettings] = useState(() => DB.getSettings());
  const setNaming = (v) => {
    const s = { ...settings, babyNaming: v };
    DB.saveSettings(s);
    setSettings(s);
    showToast('설정 저장 완료');
  };
  const setTemp = (v) => {
    // v1.9.32 — 바꾼 날과 그 전 온도를 적어둡니다. 배운 부화 기록은 버리지 않고 새 온도에 맞춰 다시 계산합니다
    const s = { ...settings, ...tempPatch(settings, v) };
    DB.saveSettings(s);
    setSettings(s);
  };
  const setFeed = (patch) => {
    const s = { ...settings, ...patch };
    DB.saveSettings(s);
    setSettings(s);
  };
  const setVoice = (patch) => {
    const s = { ...settings, ...patch };
    DB.saveSettings(s);
    setSettings(s);
  };
  const setTheme = (key) => {
    const s = { ...settings, theme: key };
    DB.saveSettings(s);
    setSettings(s);
    applyTheme(key);
    showToast(`🎨 ${themeOf(key).label} 테마 적용`);
  };
  const [linkEdit, setLinkEdit] = useState(false);     // 문의 링크 넣기 열림 여부
  const importRef = useRef(null);
  const [importData, setImportData] = useState(null);
  const onImportPick = (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const d = JSON.parse(reader.result);
        if (!Array.isArray(d.individuals) || !Array.isArray(d.events)) throw new Error('bad');
        setImportData(d);
      } catch (err) {
        showToast('⚠️ 올바른 백업 파일이 아니에요');
      }
    };
    reader.readAsText(file);
  };
  const doImport = () => {
    if (!importData) return;
    DB.saveIndividuals(importData.individuals);
    DB.saveEvents(importData.events);
    DB.saveReminders(importData.reminders || []);
    if (importData.settings) { DB.saveSettings(importData.settings); applyTheme(importData.settings.theme || THEME_DEFAULT); }
    setImportData(null);
    refreshIndividuals();
    showToast('✅ 백업 복원 완료!');
  };
  const [xlBusy, setXlBusy] = useState(false);
  const exportExcel = async () => {
    setXlBusy(true);
    try {
      const XLSX = await loadXLSX();
      const wb = buildWorkbook(XLSX);
      XLSX.writeFile(wb, `크레건설_브리딩_${todayStr()}.xlsx`);
      showToast('📊 엑셀 파일 다운로드');
    } catch (e) {
      showToast('⚠️ ' + ((e && e.message) || '엑셀 만들기 실패'));
    }
    setXlBusy(false);
  };

  const exportData = () => {
    const data = {
      individuals: DB.getIndividuals(),
      events: DB.getEvents(),
      reminders: DB.getReminders(),
      settings: DB.getSettings(),
      exportedAt: now(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `creg_backup_${todayStr()}.json`;
    a.click();
    showToast('📦 백업 파일 다운로드');
  };

  return (
    <div className="screen">
      {/* 프로필·산란기록에는 있는 뒤로가기가 설정에만 없었습니다 */}
      <div className="header">
        <div className="header-row">
          <button className="back-btn" onClick={() => navigate('home')}>‹ 뒤로</button>
          <h1 style={{fontSize:16}}>⚙️ 설정</h1>
        </div>
      </div>
      <div style={{padding:'16px', display:'flex', flexDirection:'column', gap:12}}>
        {/* 비서 말투 — 알림·홈·대화에서 부르는 말과 말투를 고릅니다 */}
        <div className="card" style={{margin:0}} data-testid="voice-card">
          <div style={{fontSize:13, fontWeight:700, marginBottom:4, color:'var(--text2)'}}>🗣️ 비서 말투</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10, lineHeight:1.6}}>
            브리핑·홈 화면·대화에서 어떻게 부르고 어떤 말투로 말할지 고릅니다.
          </div>

          <div style={{fontSize:11.5, color:'var(--text3)', marginBottom:5}}>뭐라고 불러드릴까요?</div>
          <div style={{display:'flex', flexWrap:'wrap', gap:5, marginBottom:8}}>
            {CALL_OPTIONS.map(([k, label]) => {
              const on = (settings.callName || CALL_DEFAULT) === k;
              return (
                <button key={k} className="chip-btn"
                  style={{fontSize:12, padding:'6px 11px', ...(on ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                  onClick={() => setVoice({ callName: k })}>{label}</button>
              );
            })}
          </div>
          {(settings.callName || CALL_DEFAULT) === 'custom' && (
            <input className="input" style={{padding:'9px 11px', fontSize:13, marginBottom:8}}
              placeholder="예) 원장님 · 형님 · 이름" value={settings.callCustom || ''}
              onChange={e => setVoice({ callCustom: e.target.value })} />
          )}

          <div style={{fontSize:11.5, color:'var(--text3)', margin:'10px 0 5px'}}>말투</div>
          <div style={{display:'flex', gap:5, marginBottom:10}}>
            {TONE_OPTIONS.map(([k, label]) => {
              const on = (settings.tone || TONE_DEFAULT) === k;
              return (
                <button key={k} className="chip-btn"
                  style={{flex:1, fontSize:12.5, padding:'8px 0', textAlign:'center', ...(on ? {background:'var(--accent-soft)', fontWeight:700} : {})}}
                  onClick={() => setVoice({ tone: k })}>{label}</button>
              );
            })}
          </div>
          <div style={{fontSize:11, color:'var(--text3)', lineHeight:1.6, marginBottom:10}}>
            <b>정중히</b>는 차분한 존댓말, <b>친근히</b>는 가볍고 다정한 말투예요.{' '}
            <b>짧게</b>는 예전처럼 항목 이름만 보여드려요.
          </div>

          <div style={{padding:'11px 12px', borderRadius:10, background:'var(--accent-soft)',
                       border:'1px solid var(--accent-edge)', fontSize:13, lineHeight:1.7}}>
            <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>이렇게 말해요</div>
            {voiceSample().map((l, i) => (
              <div key={i} style={{color: i === 0 ? 'var(--accent2)' : 'var(--text)', fontWeight: i === 0 ? 700 : 400, whiteSpace:'pre-line'}}>{l}</div>
            ))}
          </div>

          {/* 브리더 이름 — 공개 기록 한 장에 찍히는 이름입니다.
              ★ 자주 고치는 값이라 설정 맨 위로 올려두었습니다(v1.5). 비워두면 안 나옵니다. */}
          <div style={{marginTop:14, paddingTop:12, borderTop:'1px solid var(--border)'}}>
            <div style={{fontSize:11.5, color:'var(--text3)', marginBottom:5}}>🏷️ 브리더 이름 <span style={{opacity:.75}}>(공유 기록에 표시)</span></div>
            <input className="input" style={{padding:'9px 11px', fontSize:13}} placeholder="예: 크레건설"
              data-testid="breeder-name"
              value={settings.breederName || ''}
              onChange={e => {
                const next = { ...settings, breederName: e.target.value };
                DB.saveSettings(next); setSettings(next);
              }} />
          </div>
        </div>

        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:4, color:'var(--text2)'}}>🎨 색상 테마</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10, lineHeight:1.6}}>
            앱 전체 색을 바꿉니다.<br/>
            고른 색은 이 기기에 저장되고, 서버 동기화를 켜두셨다면 다른 기기에도 따라가요.
          </div>
          <div style={{display:'flex', flexDirection:'column', gap:8}}>
            {THEMES.map(t => {
              const on = (settings.theme || THEME_DEFAULT) === t.key;
              return (
                <button key={t.key} onClick={() => setTheme(t.key)}
                  style={{display:'flex', alignItems:'center', gap:12, width:'100%', cursor:'pointer', textAlign:'left',
                          padding:'10px 12px', borderRadius:12, background: on ? 'var(--accent-soft)' : 'var(--bg3)',
                          border: `1px solid ${on ? 'var(--accent-dim)' : 'var(--border)'}`}}>
                  <span style={{display:'flex', flexShrink:0}}>
                    {['--accent', '--accent-dim', '--bg2', '--card'].map((v, i) => (
                      <span key={v} style={{width:18, height:18, borderRadius:'50%', background:t.vars[v],
                        border:'1px solid rgba(0,0,0,.12)', marginLeft: i ? -6 : 0}} />
                    ))}
                  </span>
                  <span style={{flex:1, minWidth:0}}>
                    <span style={{display:'block', fontSize:14, fontWeight:700, color: on ? 'var(--accent2)' : 'var(--text)'}}>{t.label}</span>
                    <span style={{display:'block', fontSize:11, color:'var(--text3)', marginTop:1}}>{t.hint}</span>
                  </span>
                  <span style={{fontSize:15, color:'var(--accent2)', width:16, textAlign:'right'}}>{on ? '✓' : ''}</span>
                </button>
              );
            })}
          </div>
        </div>
        <label className="card" data-testid="bday-set" style={{margin:0, display:'flex', alignItems:'center', gap:10, cursor:'pointer', fontSize:13, fontWeight:700, color:'var(--text2)'}}>
          <input type="checkbox" checked={!settings.bdayPopupOff} onChange={e => { const n = { ...settings, bdayPopupOff: !e.target.checked }; DB.saveSettings(n); setSettings(n); }} />
          🎂 아이 생일날 홈에 축하 팝업 띄우기
        </label>
        {DB.findDuplicateNames().length > 0 && <Extra part="DupMergeCard" showToast={showToast} refreshIndividuals={refreshIndividuals} />}
        <Extra part="SyncCard" showToast={showToast} refreshIndividuals={refreshIndividuals} />
        <Extra part="PushCard" showToast={showToast} />
        <Extra part="TrackCard" showToast={showToast} />
        {canUseCrevalue() && <Extra part="FeedbackInbox" />}
        <Extra part="StorageCard" showToast={showToast} />
        <Extra part="HealthCard" showToast={showToast} refreshIndividuals={refreshIndividuals} />
        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:12, color:'var(--text2)'}}>데이터</div>
          <div style={{display:'flex', flexDirection:'column', gap:8}}>
            <button className="btn btn-primary" data-testid="open-import" onClick={() => navigate('import')}>📥 쓰던 엑셀·메모 가져오기</button>
            <div style={{fontSize:11, color:'var(--text3)', margin:'-2px 2px 4px', lineHeight:1.5}}>
              양식 상관없이 올리면 개체·산란·해칭·분양·무게·가계부로 나눠 읽어요
            </div>
            <button className="btn btn-secondary" disabled={xlBusy} onClick={exportExcel}>
              {xlBusy ? '엑셀 만드는 중…' : '📊 엑셀로 내려받기 (원본 양식)'}
            </button>
            <div style={{fontSize:11, color:'var(--text3)', margin:'-2px 2px 4px', lineHeight:1.5}}>
              애기들 리스트 · 메이팅기록 · 해칭기록 · 분양리스트 4시트
            </div>
            <button className="btn btn-secondary" onClick={exportData}>📦 데이터 백업 (JSON)</button>
            <div style={{fontSize:11, color:'var(--text3)', margin:'-2px 2px 4px', lineHeight:1.5}}>
              서버로 옮긴 사진은 백업 파일에 주소만 들어가요 (사진은 서버에 있어요)
            </div>
            {importData ? (
              <div style={{background:'var(--bg3)', borderRadius:10, padding:12}}>
                <div style={{fontSize:13, color:'var(--text2)', marginBottom:8}}>
                  개체 {importData.individuals.length}마리 · 기록 {importData.events.length}건을 복원할까요?{'\n'}지금 데이터는 백업 내용으로 교체돼요.
                </div>
                <div style={{display:'flex', gap:6}}>
                  <button className="btn btn-primary btn-sm" style={{flex:1}} onClick={doImport}>복원하기</button>
                  <button className="btn btn-secondary btn-sm" style={{flex:1}} onClick={() => setImportData(null)}>취소</button>
                </div>
              </div>
            ) : (
              <button className="btn btn-secondary" onClick={() => importRef.current && importRef.current.click()}>📥 백업 복원 (가져오기)</button>
            )}
            <input ref={importRef} type="file" accept=".json,application/json" style={{display:'none'}} onChange={onImportPick} />
          </div>
        </div>
        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:4, color:'var(--text2)'}}>🌡️ 인큐베이팅 온도</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10, lineHeight:1.6}}>
            알을 몇 도로 품고 계신가요? 이 온도로 <b>부화 예정일</b>을 계산해요.<br/>
            낮을수록 오래 걸립니다 (22°C 90일 · 24°C 75일 · 26°C 60일)
          </div>
          {(() => { try { clutchRows(); } catch (e) {} const h = clutchRows.home; return h ? (
            <div style={{fontSize:12, color:'var(--accent2)', margin:'-4px 0 10px', lineHeight:1.6}} data-testid="hatch-learned">
              📊 우리 집 실제 부화 {h.n}회 평균 <b>{h.days}일</b> — 부화 예정일은 이 기록을 먼저 써요<br/>
              <span style={{color:'var(--text3)'}}>한 엄마가 2번 이상 부화하면 그 아이 평균으로 · 온도를 바꿔도 배운 기록은 그대로, 새 온도에 맞춰 다시 계산해요</span>
            </div>) : (
            <div style={{fontSize:12, color:'var(--text3)', margin:'-4px 0 10px', lineHeight:1.6}} data-testid="hatch-learned">
              부화 기록이 2번 쌓이면 이 온도 대신 우리 집 실제 부화 기간으로 계산해요
            </div>); })()}
          <div style={{display:'flex', alignItems:'center', gap:10}}>
            <input type="range" min={INCUBATE_MIN} max={INCUBATE_MAX} step="0.5"
              value={settings.incubateTemp || INCUBATE_DEFAULT}
              onChange={e => setTemp(e.target.value)}
              style={{flex:1, accentColor:'var(--accent)'}} />
            <div style={{minWidth:96, textAlign:'right'}}>
              <div style={{fontSize:18, fontWeight:800, color:'var(--accent2)'}}>{settings.incubateTemp || INCUBATE_DEFAULT}°C</div>
              <div style={{fontSize:11, color:'var(--text3)'}}>온도 기준 {hatchDays(settings.incubateTemp || INCUBATE_DEFAULT)}일</div>
            </div>
          </div>
          {(settings.incubateTemp || INCUBATE_DEFAULT) >= 27 && (
            <div style={{fontSize:11, color:'#B3261E', marginTop:8}}>⚠️ 28°C를 넘으면 알이 상할 수 있어요</div>
          )}
        </div>

        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:4, color:'var(--text2)'}}>🦗 밥 주는 간격</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10, lineHeight:1.6}}>
            며칠에 한 번 주시나요?
          </div>
          {/* 일수 간격 · 고정 요일 — 둘 중 하나로 정합니다 (v1.6) */}
          <div style={{display:'flex', gap:6, flexWrap:'wrap'}}>
            {FEED_GAPS.map(n => (
              <button key={n} className="filter-chip"
                style={(feedMode(settings) === 'gap' && (settings.feedInterval || FEED_INTERVAL_DEFAULT) === n) ? CHIP_ON : CHIP_OFF}
                onClick={() => setFeed({ feedMode: 'gap', feedInterval: n, feedAnchor: null })}>{n}일</button>
            ))}
            <button className="filter-chip" data-testid="feed-mode-days"
              style={feedMode(settings) === 'days' ? CHIP_ON : CHIP_OFF}
              onClick={() => setFeed({ feedMode: 'days' })}>📅 고정 요일</button>
          </div>

          {feedMode(settings) === 'days' && (
            <div style={{marginTop:10}} data-testid="feed-days">
              <div style={{fontSize:11.5, color:'var(--text3)', marginBottom:6}}>
                무슨 요일에 주시나요? <span style={{opacity:.75}}>(여러 개 고를 수 있어요)</span>
              </div>
              <div style={{display:'flex', gap:5}}>
                {WEEKDAY_KO.map((w, n) => {
                  const on = feedDays(settings).indexOf(n) >= 0;
                  return (
                    <button key={n} className="filter-chip"
                      style={{flex:1, padding:'9px 0', textAlign:'center', ...(on ? CHIP_ON : CHIP_OFF)}}
                      onClick={() => {
                        const cur = feedDays(settings);
                        const next = on ? cur.filter(x => x !== n) : [...cur, n].sort((a, b) => a - b);
                        setFeed({ feedMode: 'days', feedDays: next });
                      }}>{w}</button>
                  );
                })}
              </div>
              <div style={{fontSize:11.5, color: feedDays(settings).length ? 'var(--accent2)' : 'var(--danger)', marginTop:7}}>
                {feedDays(settings).length
                  ? `${feedDaysLabel(feedDays(settings))}요일마다 알려드릴게요`
                  : '요일을 하나 이상 골라주세요 (안 고르면 일수 간격으로 돕니다)'}
              </div>
            </div>
          )}
          <div style={{fontSize:13, fontWeight:700, margin:'16px 0 4px', color:'var(--text2)'}}>⚠️ 걱정 시작일</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10}}>
            며칠째 안 먹으면 알려드릴까요?
          </div>
          <div style={{display:'flex', gap:6, flexWrap:'wrap'}}>
            {[5, 7, 10, 14, 21].map(n => (
              <button key={n} className="filter-chip"
                style={(settings.feedWarn || FEED_WARN_DEFAULT) === n ? CHIP_ON : CHIP_OFF}
                onClick={() => setFeed({ feedWarn: n })}>{n}일</button>
            ))}
          </div>
        </div>

        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:4, color:'var(--text2)'}}>🐣 해칭 베이비 이름 규칙</div>
          <div style={{fontSize:12, color:'var(--text3)', marginBottom:10}}>해칭 기록 시 베이비를 자동 등록하는 방식이에요</div>
          <div style={{display:'flex', flexDirection:'column', gap:6}}>
            {BABY_NAMING.map(([k, l]) => (
              <button key={k} className={`option-btn ${babyNamingMode(settings) === k ? 'selected' : ''}`} style={{textAlign:'left'}} onClick={() => setNaming(k)}>{l}</button>
            ))}
          </div>
        </div>
        {/* 앱 정보 — 버전과 최근 업데이트 날짜만.
            ★ 기능 목록은 여기 두지 않습니다. 진행 상황은 프로젝트 카드에만 적습니다(v1.5). */}
        <div className="card" style={{margin:0}} data-testid="app-info">
          <div style={{fontSize:13, fontWeight:700, marginBottom:6, color:'var(--text2)'}}>앱 정보</div>
          <div style={{display:'flex', justifyContent:'space-between', alignItems:'baseline', gap:10}}>
            <span style={{fontSize:14, fontWeight:700}}>브리딩비서</span>
            <span style={{fontSize:14, fontWeight:800, color:'var(--accent2)', fontVariantNumeric:'tabular-nums'}}>v{APP_VERSION}</span>
          </div>
          <div style={{fontSize:12, color:'var(--text3)', marginTop:5}}>
            최근 업데이트 {fmtDate(APP_PATCHED)}
          </div>
        </div>
        <div className="card" style={{margin:0}}>
          <div style={{fontSize:13, fontWeight:700, marginBottom:6, color:'var(--accent2)'}}>Powered by cre_construct · CC</div>
          <div style={{fontSize:12, color:'var(--text3)'}}>크레스티드 게코 전문 브리더</div>

          {/* 문의 창구 — 눌러서 바로 이동합니다 */}
          {contactLinks(settings).length > 0 && (
            <div style={{display:'flex', flexDirection:'column', gap:6, marginTop:12}}>
              {contactLinks(settings).map(l => (
                <a key={l.key} href={l.url} target="_blank" rel="noopener noreferrer"
                  className="btn btn-secondary btn-sm"
                  style={{display:'flex', alignItems:'center', justifyContent:'center', textDecoration:'none'}}>
                  {l.label}
                </a>
              ))}
            </div>
          )}

          <button className="btn btn-secondary btn-sm" style={{marginTop:12}}
            onClick={() => setLinkEdit(v => !v)}>
            {linkEdit ? '닫기' : '🔗 문의 링크 넣기'}
          </button>

          {linkEdit && (
            <div style={{marginTop:10}}>
              <div style={{fontSize:11, color:'var(--text3)', lineHeight:1.6, marginBottom:8}}>
                주소를 넣어두면 위에 버튼으로 뜹니다. 비워두면 그 줄은 안 보입니다.
              </div>
              {CONTACT_FIELDS.map(([k, label, ph]) => (
                <div key={k} style={{marginBottom:8}}>
                  <div style={{fontSize:11, color:'var(--text3)', marginBottom:4}}>{label}</div>
                  <input className="input" style={{padding:'9px 11px', fontSize:12.5}} placeholder={ph}
                    value={(settings.contact || {})[k] || ''}
                    onChange={e => {
                      const next = { ...settings, contact: { ...(settings.contact || {}), [k]: e.target.value } };
                      DB.saveSettings(next); setSettings(next);
                    }} />
                </div>
              ))}
              <div style={{fontSize:11, color:'var(--text3)'}}>적는 즉시 저장됩니다.</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* 키보드가 올라와도 입력줄이 가려지지 않도록, 실제 보이는 높이를 --vh 에 계속 반영합니다.
   (안드로이드 크롬은 키보드가 떠도 dvh 가 줄지 않아 아래쪽이 덮입니다) */
(function keepViewportHeight() {
  const vv = window.visualViewport;
  const apply = () => {
    const h = vv ? vv.height : window.innerHeight;
    document.documentElement.style.setProperty('--vh', h + 'px');
    /* v1.9.7 아이폰은 키보드가 내려간 뒤에도 창이 밀린 채로 남아, 아래 탭바가 화면 밖으로 사라지곤 합니다.
       이 앱은 창이 아니라 .screen 칸만 스크롤하므로, 입력 중이 아니면 창을 늘 맨 위로 되돌립니다. */
    const typing = /INPUT|TEXTAREA|SELECT/.test((document.activeElement && document.activeElement.tagName) || '');
    if (!typing && window.scrollY) window.scrollTo(0, 0);
  };
  document.addEventListener('focusout', () => setTimeout(apply, 120));
  apply();
  if (vv) {
    vv.addEventListener('resize', apply);
    vv.addEventListener('scroll', apply);
  }
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', () => setTimeout(apply, 200));
})();

// 저장해 둔 색상 테마를 첫 화면이 그려지기 전에 입힙니다 (색이 바뀌며 깜빡이지 않도록)
applyTheme(currentThemeKey());

// v1.9.2 처음 온 기기면 예시 아이들을 먼저 깔고 그립니다 (예시를 못 받아오면 그냥 빈 앱으로)
const bootRender = () => ReactDOM.createRoot(document.getElementById('root')).render(<App />);
let firstVisit = false;
try { firstVisit = DEMO.fresh(); } catch (e) {}
/* v1.9.21 — 처음 온 기기는 예시 대신 '내 아이 1마리 등록'으로 시작합니다. 입양 링크로 온 분은 받기 화면이 먼저입니다 */
const adoptLink = (() => { try { return new URLSearchParams(location.search).get('adopt') || ''; } catch (e) { return ''; } })();
if (firstVisit && !adoptLink) { STORE.set('cg_onb', '0'); STORE.set('cg_demo_seen', '1'); loadWelcome().then(bootRender, bootRender); }
else bootRender();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
