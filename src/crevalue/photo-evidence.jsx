import { SIDES, canLabelSide, commonSide, createPhotoWorkshop, hasOriginal, readComparisonPhoto, regionFromCorners, releaseComparisonPhoto, verifyWorkshopOwner } from './photo-workshop.js';
const {useState, useEffect, useRef} = React;
const sideName = side => side === '좌측' ? '왼쪽 옆구리' : '오른쪽 옆구리';
const initialBox = {x:.2, y:.25, width:.6, height:.5};

function Authorized({bridge, children}) {
  const [attempt, setAttempt] = useState(0), [state, setState] = useState({});
  useEffect(() => {
    const controller = new AbortController();
    let workshop;
    setState({});
    verifyWorkshopOwner(bridge, controller.signal).then(() => {
      if (controller.signal.aborted) return;
      workshop = createPhotoWorkshop(bridge);
      setState({workshop});
    }).catch(error => { if (!controller.signal.aborted) setState({error:error.message}); });
    return () => { controller.abort(); workshop?.dispose(); };
  }, [bridge, attempt]);
  if (state.error) return <p role="alert">{state.error} <button type="button" className="btn btn-secondary" onClick={() => setAttempt(attempt + 1)}>다시 연결</button></p>;
  if (!state.workshop) return <p role="status">대표님 계정을 확인하고 있습니다.</p>;
  return children(state.workshop);
}

export function PhotoSection({title, bridge, children}) {
  const [open, setOpen] = useState(false);
  return <details className="cv-evidence" onToggle={event => {
    if (event.target === event.currentTarget) setOpen(event.currentTarget.open);
  }}>
    <summary>{title}</summary>
    {open && <Authorized bridge={bridge}>{children}</Authorized>}
  </details>;
}

function usePhoto(workshop, photo, beforeResult) {
  const [state, setState] = useState({});
  const [retryFor, setRetryFor] = useState(null);
  const onResult=useRef(beforeResult);
  onResult.current=beforeResult;
  useEffect(() => {
    if (!photo) return;
    const controller = new AbortController();
    setState(prior=>({photo, result:prior.photo===photo ? prior.result : null, pending:true}));
    workshop.analyze(photo, controller.signal).then(result => {
      if (!controller.signal.aborted) {onResult.current?.(result);setState({photo, result});}
    }).catch(error => { if (!controller.signal.aborted) setState(prior=>({photo, result:prior.photo===photo ? prior.result : null, error:error.message})); });
    return () => controller.abort();
  }, [workshop, photo, retryFor]);
  const displayed=state.photo===photo ? state : {};
  const canRetry=!!(displayed.error || displayed.result?.provisional) && !displayed.pending;
  return {...displayed, retried:retryFor?.photo===photo, retry:canRetry ? ()=>setRetryFor({photo}) : undefined};
}

function boxStyle(box) {
  return {left:box.x*100+'%', top:box.y*100+'%', width:box.width*100+'%', height:box.height*100+'%'};
}

function Original({photo, box, label, point, onPoint}) {
  function pick(event) {
    if (!onPoint || event.button!==0 || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    onPoint([(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height]);
  }
  return <div className={'cv-original'+(onPoint?' cv-picking':'')} onPointerUp={onPoint ? pick : undefined}>
    <img src={photo.dataUrl} alt={label+' 원본 사진'}/>
    {box && <span aria-hidden="true" className="cv-frame" style={boxStyle(box)}/>}
    {point && <span aria-hidden="true" className="cv-marker" style={{left:point[0]*100+'%',top:point[1]*100+'%'}}/>}
  </div>;
}

function Crop({photo, box, label}) {
  const [ratio,setRatio]=useState(null), [error,setError]=useState(false);
  const aspect=ratio ? ratio*box.width/box.height : 1;
  const frame={aspectRatio:String(aspect),width:'min(100%, '+62*aspect+'vh, '+640*aspect+'px)'};
  const position={width:100/box.width+'%',left:-100*box.x/box.width+'%',top:-100*box.y/box.height+'%'};
  return <>{error && <p role="alert">원본 사진을 읽지 못했습니다.</p>}
    <div role="img" aria-label={label+' 원본 옆구리 확대'} className="cv-source-crop" style={frame}>
      <img src={photo.dataUrl} alt="" style={position} onLoad={e=>{const img=e.currentTarget;setRatio(img.naturalWidth/img.naturalHeight);}} onError={()=>setError(true)}/>
    </div></>;
}

function RegionEditor({photo, label, initial, onSave, onCancel}) {
  const [draft, setDraft] = useState(initial || initialBox), [point, setPoint] = useState(null);
  const [changed, setChanged] = useState(false), [message, setMessage] = useState('');
  const left = draft.x, top = draft.y, right = left+draft.width, bottom = top+draft.height;
  function pick(next) {
    if (!point) { setPoint(next); setMessage('반대쪽 모서리를 선택해 주세요.'); return; }
    const box = regionFromCorners(point, next);
    setPoint(null);
    if (!box) { setMessage('두 모서리를 조금 더 떨어뜨려 선택해 주세요.'); return; }
    setDraft(box); setChanged(true); setMessage('');
  }
  function moveEdge(change,value) {
    setDraft(change(value)); setChanged(true); setPoint(null); setMessage('');
  }
  function keyEdge(event,change,value,min,max) {
    const increments={ArrowLeft:-.01,ArrowDown:-.01,ArrowRight:.01,ArrowUp:.01,PageDown:-.1,PageUp:.1};
    const next=event.key==='Home' ? min : event.key==='End' ? max : value+increments[event.key];
    if (!Number.isFinite(next)) return;
    event.preventDefault();
    moveEdge(change,Math.max(min,Math.min(max,next)));
  }
  const edges = [
    ['왼쪽', left, 0, Math.max(0,right-.02), v=>({...draft,x:v,width:right-v})],
    ['위', top, 0, Math.max(0,bottom-.02), v=>({...draft,y:v,height:bottom-v})],
    ['오른쪽', right, Math.min(1,left+.02), 1, v=>({...draft,width:v-left})],
    ['아래', bottom, Math.min(1,top+.02), 1, v=>({...draft,height:v-top})],
  ];
  return <div className="cv-region-edit">
    <p>보이는 옆구리의 두 모서리를 찍거나 아래 슬라이더로 테두리를 맞춰 주세요.</p>
    <Original photo={photo} label={label} box={draft} point={point} onPoint={pick}/>
    {message && <p role="status">{message}</p>}
    <div className="cv-edges">{edges.map(([name, value, min, max, change]) =>
      <label key={name}>{name}<input type="range" aria-label={label+' '+name+' 경계'} min={min*100} max={max*100} step="any" value={value*100}
        onKeyDown={event=>keyEdge(event,change,value,min,max)} onChange={event=>moveEdge(change,Number(event.target.value)/100)}/></label>)}</div>
    <button className="btn btn-primary" type="button" disabled={!changed || !!point} onClick={()=>onSave(draft)}>이 영역으로 보기</button>
    <button className="btn btn-secondary" type="button" onClick={onCancel}>취소</button>
  </div>;
}

function FlankPhoto({workshop, photo, label, zoom, onZoom, regions}) {
  const manualButton=useRef(null), retryButton=useRef(null);
  const {result, error, retry, retried, pending} = usePhoto(workshop, photo, found=>{
    if (!found.region && !found.provisional && retryButton.current && document.activeElement===retryButton.current)
      manualButton.current?.focus({preventScroll:true});
  });
  const [manual,setManual] = useState(()=>regions.get(photo) || null), [editing,setEditing] = useState(false);
  function updateManual(value) {
    if (value) {regions.set(photo,value);onZoom();} else regions.delete(photo);
    setManual(value); setEditing(false);
  }
  const box = manual || result?.region;
  const needsManual=!!(retried && result && !result.region && !pending && !retry);
  if (editing) return <RegionEditor photo={photo} label={label} initial={box} onCancel={()=>setEditing(false)} onSave={updateManual}/>;
  return <>
    <div className="cv-evidence-image">{zoom && box ? <Crop photo={photo} box={box} label={label}/> : <Original photo={photo} box={box} label={label}/>}</div>
    <p className="cv-muted" role="status">{manual ? '직접 지정한 옆구리' : result?.region ? '자동으로 찾은 옆구리 후보' : pending ? '원본에서 옆구리를 찾고 있습니다.' :
      error || result ? '자동 확인이 어렵습니다. 원본에서 보이는 옆구리를 지정해 주세요.' : '원본에서 옆구리를 찾고 있습니다.'}</p>
    {error && <p className="cv-muted">{error}</p>}
    {!needsManual && (error || result?.provisional || (retried && (pending || result))) && <button ref={retryButton} type="button" className="btn btn-secondary" aria-disabled={!retry} onClick={retry}>{retried && result?.region && !pending && !retry?'자동 확인 완료':'자동 확인 다시 시도'}</button>}
    <button ref={manualButton} type="button" className="btn btn-secondary" onClick={()=>setEditing(true)}>옆구리 직접 지정</button>
    {manual && <button type="button" className="btn btn-secondary" onClick={()=>updateManual(null)}>직접 지정 해제</button>}
  </>;
}

function PairColumn({workshop, photos, label, side, zoom, onZoom, upload}) {
  const [chosen,setChosen] = useState({}), [confirmed,setConfirmed] = useState({});
  const regions = useRef(new WeakMap());
  const eligible = photos.map((photo, index)=>({photo,index})).filter(({photo})=>
    hasOriginal(photo) &&
    (photo.angle===side || (canLabelSide(photo.angle) && (!confirmed[photo.id] || confirmed[photo.id]===side))));
  const entry = eligible.find(v=>v.photo.id===chosen[side]) || eligible.find(v=>v.photo.angle===side) || eligible[0];
  const photo = entry?.photo;
  return <section aria-label={label} className="cv-evidence-col"><h4>{label}</h4>{upload}
    {eligible.length>1 && <label>원본 사진<select className="input" value={photo.id} onChange={e=>setChosen({...chosen,[side]:e.target.value})}>{eligible.map(({photo:p,index})=><option key={p.id} value={p.id}>{index+1}번 · {p.angle||'미지정'}</option>)}</select></label>}
    {photo ? <><p className="cv-muted">사진 {entry.index+1} · {photo.fired && photo.fired!=='미확인' ? photo.fired : '발색 미확인'}</p>
      {photo.angle===side || confirmed[photo.id]===side ? <FlankPhoto key={photo.id} regions={regions.current} {...{workshop,photo,label,zoom,onZoom}}/> :
        <><Original photo={photo} label={label}/><p>촬영한 쪽이 기록되지 않았습니다.</p><button type="button" className="btn btn-secondary" onClick={()=>setConfirmed({...confirmed,[photo.id]:side})}>{sideName(side)} 사진으로 확인</button></>}
      {confirmed[photo.id] && <button type="button" className="btn btn-secondary" onClick={()=>{regions.current.delete(photo);setConfirmed({...confirmed,[photo.id]:null});}}>촬영 방향 다시 지정</button>}
    </> : <p className="cv-muted">{sideName(side)} 사진이 없습니다.</p>}
  </section>;
}

export function WallPair({workshop, left=[], right=[], quick=false}) {
  const [side,setSide] = useState(()=>commonSide(left.filter(hasOriginal),right.filter(hasOriginal))), [zoom,setZoom] = useState(true);
  const [uploads,setUploads] = useState([{},{}]), [errors,setErrors] = useState([{},{}]);
  const pending = useRef(new Map()), picked = useRef(new Map());
  useEffect(()=>()=>{
    for (const controller of pending.current.values()) controller.abort();
    pending.current.clear();
    for (const photo of picked.current.values()) releaseComparisonPhoto(photo);
    picked.current.clear();
  },[]);
  async function load(file, index) {
    if (!file) return;
    const key = index+side, controller = new AbortController();
    pending.current.get(key)?.abort();
    pending.current.set(key,controller);
    const setSideError = message => setErrors(values=>values.map((item,i)=>i===index?{...item,[side]:message}:item));
    setSideError('사진을 준비하고 있습니다.');
    try {
      const photo = await readComparisonPhoto(file,side,controller.signal);
      if (controller.signal.aborted) {releaseComparisonPhoto(photo);return;}
      const previous = picked.current.get(key);
      picked.current.set(key,photo);
      setUploads(values=>values.map((item,i)=>i===index?{...item,[side]:photo}:item));
      if (previous) releaseComparisonPhoto(previous);
      setSideError('');
    } catch (error) { if(!controller.signal.aborted) setSideError('사진을 불러오지 못했습니다. '+error.message); }
    finally { if(pending.current.get(key)===controller) pending.current.delete(key); }
  }
  return <div className="cv-wall">
    {quick && <p>두 아이의 같은 쪽 옆구리가 나온 사진을 한 장씩 선택해 주세요. 사진은 이 기기에서만 비교합니다.</p>}
    <div className="cv-evidence-toolbar">
      <div role="group" aria-label="비교할 옆구리">{SIDES.map(s=><button type="button" key={s} aria-pressed={side===s} onClick={()=>setSide(s)}>{sideName(s)}</button>)}</div>
      <div role="group" aria-label="사진 보기 방식">{[[true,'옆구리 확대'],[false,'원본 보기']].map(([v,name])=><button type="button" key={name} aria-pressed={zoom===v} onClick={()=>setZoom(v)}>{name}</button>)}</div>
    </div>
    <div className="cv-evidence-pair">{[left,right].map((list,i)=>{
      const label=i===0?'아이 A':'아이 B';
      const upload=quick && <><label className="cv-upload-label">{uploads[i][side]?'사진 교체':'사진 선택'}<input type="file" accept="image/jpeg,image/png,image/webp" aria-label={label+' '+sideName(side)+' 사진 선택'} onChange={event=>{const file=event.target.files[0];event.target.value='';void load(file,i);}}/></label>{errors[i][side]&&<p role="status">{errors[i][side]}</p>}</>;
      return <PairColumn key={i} workshop={workshop} photos={quick ? Object.values(uploads[i]) : list} onZoom={()=>setZoom(true)} {...{label,side,zoom,upload}}/>;
    })}</div>
  </div>;
}

export function SavedPortrait({bridge, job, workshop}) {
  const [saved, setSaved] = useState(null), [error,setError] = useState('');
  const hasPhotos = !!job.photos?.some(hasOriginal);
  useEffect(() => {
    let active = true;
    if (!hasPhotos) {
      bridge.get('crevalue',job.id).then(value=>{if(active)setSaved(value || {photos:[]});})
        .catch(()=>{if(active)setError('저장된 원본을 불러오지 못했습니다. 다시 열어 주세요.');});
    }
    return ()=>{active=false;};
  }, [bridge,job.id,hasPhotos]);
  const photos = hasPhotos ? job.photos : saved?.photos;
  if (!photos) return <p role="status">{error || (saved?'이 기록에 원본 사진이 없습니다.':'저장된 원본을 불러오고 있습니다.')}</p>;
  return <ResultPortrait workshop={workshop} photos={photos} preferred={job.result?.traits?.find(t=>t.id==='wall')?.photoIds}/>;
}

function ResultPortrait({workshop, photos, preferred=[]}) {
  const available = photos.filter(hasOriginal);
  const [chosen,setChosen] = useState('');
  const photo = available.find(p=>p.id===chosen) || available.find(p=>preferred.includes(p.id)) || available[0];
  const {result,error,retry,retried,pending} = usePhoto(workshop,photo);
  if (!photo) return <p>이 평가에 저장된 원본 사진이 없습니다.</p>;
  return <div className="cv-portrait">
    {available.length>1 && <label>캐릭터에 쓸 사진<select className="input" value={photo.id} onChange={e=>setChosen(e.target.value)}>{available.map((p,i)=><option key={p.id} value={p.id}>사진 {i+1} · {p.angle||'미지정'}</option>)}</select></label>}
    <div><img src={photo.dataUrl} alt="캐릭터에 사용한 원본 사진"/>{result && <img src={result.avatar} alt="이 아이의 무늬를 옮긴 크레 캐릭터"/>}</div>
    <p role="status" className="cv-muted">{error || (pending?'사진 무늬로 캐릭터를 만들고 있습니다.':result?.provisional?'변환이 중단되어 미리보기를 표시합니다.':result?'캐릭터에는 사진 속 무늬를 옮겼습니다. 외형 평가는 평가 사진을 사용합니다.':'사진을 준비하고 있습니다.')}</p>
    {(error || result?.provisional || (retried && (pending || result?.avatar))) && <button type="button" className="btn btn-secondary" aria-disabled={!retry} onClick={retry}>{retried && result?.avatar && !pending && !retry ? '캐릭터 생성 완료' : '캐릭터 다시 만들기'}</button>}
  </div>;
}
