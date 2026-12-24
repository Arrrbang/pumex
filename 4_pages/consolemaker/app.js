(()=>{
const $ = id=>document.getElementById(id);
const safe = value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const fmt = date=>date ? date.slice(5).replace('-','/') : '미정';
const koreaToday = ()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
function workLabel(item) {
  return item.packed ? fmt(item.packed)+' 포장 · '+fmt(item.date)+'부터 적재 가능' : fmt(item.date);
}
const sample = [
  ['조동현','LA',34,27,'A',26,28,29],
  ['최욱','LA',30,28,'','','','',1],
  ['김민수','CHICAGO',40,30,'A',28,31,32],
  ['박지윤','NY',52,25,'B',24,27,29],
  ['한서진','LA',49,30,'B',27,31,32],
  ['신규 오더','LA',30,27],
  ['이수현','LA',32,27],
  ['정우진','CHICAGO',22,28],
  ['윤서연','NY',10,26]
];
let rows=[],base=[],waiting=[],answer,settings,conflicts=[];
function selected() {
  const inputs = $('orders').querySelectorAll('input');
  return waiting.filter((row,index)=>inputs[index].checked);
}

function demo() {
  const date = n=>n ? shift('2026-12-01',n-1) : '';
  rows = sample.map(([name,port,cbm,d,lane,start,end,due,master],i)=>({
    id:String(i+1),name,port,cbm,date:date(d),last:date(d),lane:lane?'밥테일 '+lane:'',
    start:date(start),end:date(end),due:date(due),etd:date(due ? due+5 : 0),
    masters:master?[String(master)]:[],houses:[],waiting:!lane&&!master
  }));
  $('source').textContent='예시 데이터';
  $('from').value='2026-12-21';
  $('to').value='2027-01-05';
  refresh();
  $('orders').querySelector('input').checked=true;
  run();
}

function refresh() {
  const from=$('from').value, to=$('to').value;
  const within = (start,end)=>start<=to && end>=from;
  const valid = r=>r.date && r.last && r.cbm>0;
  const review=[];
  if (!from || !to || from>to) {
    $('message').textContent='조회 기간을 확인하세요.';
    $('run').disabled=true;
    return;
  }
  const today=koreaToday();
  const visible=rows.filter(r=>!r.test && r.date>=from && r.date<=to);
  const pending=visible.filter(r=>r.waiting).length;
  const byId=new Map(rows.map(r=>[r.id,r.name]));
  $('counts').textContent='포장일 기준　CONSOLE '+(visible.length-pending)+'건　·　콘솔대기 / 바로선적 '+pending+'건';
  $('raw').innerHTML=visible.sort((a,b)=>a.date.localeCompare(b.date)).map(r=>{
    const cells=[r.waiting?'콘솔대기':'CONSOLE',r.name,r.port,r.cbm,r.date,r.lane,
      [r.start,r.end].filter(Boolean).join(' ~ '),r.due,r.etd,r.masters.map(id=>byId.get(id)||'연결 확인').join(', ')];
    return '<tr>'+cells.map(c=>'<td>'+safe(c??'–')+'</td>').join('')+'</tr>';
  }).join('');
  base=groupOrders(rows).filter(b=>{
    if (b.end && b.end<today) return false;
    if (!within(b.start || first(b) || b.etd || from,b.end || last(b) || b.etd || to)
        && !b.items.some(r=>within(r.date,r.last))) return false;
    if (!b.missing && b.start<=b.end && b.start && b.end && b.due && lanes.includes(b.lane) && b.port && b.items.every(valid)) return true;
    review.push(b.items.map(r=>r.name).join(', ')+' · '+(b.lane||'교체정보 없음')+' · '+[
      b.missing && '연결 확인', !b.start && '입고일 없음', !b.end && '반출일 없음',
      !b.due && '서류마감 없음', !b.port && 'POE 없음', !b.items.every(valid) && '포장일 또는 CBM 누락'
    ].filter(Boolean).join(', '));
    return false;
  });
  waiting=rows.filter(r=>{
    if (!r.waiting || r.date && !within(r.date,r.last) && !(r.date<today && within(today,today))) return false;
    if (valid(r) && r.port && !r.masters.length && !r.houses.length) return true;
    review.push(r.name+' · 대기 오더의 날짜, POE, CBM 또는 관계 확인');
    return false;
  });
  $('reviewTitle').textContent='계산 제외 · 확인 필요 '+review.length+'건';
  $('review').innerHTML=review.map(s=>'<div>'+safe(s)+'</div>').join('');
  $('orders').innerHTML=waiting.map(r=>'<label><input type="checkbox"><span><b>'+safe(r.name)+(r.test?' (테스트)':'')+'</b><em>'+safe(r.port)+' · '+workLabel(availableOrder(r,today))+' · '+r.cbm+' CBM</em></span></label>').join('') || '<p>해당 기간 대기 건이 없습니다.</p>';
  $('ports').innerHTML=[...new Set(rows.map(r=>r.port))].map(p=>'<option value="'+safe(p)+'"></option>').join('');
  invalidate();
}

function invalidate() {
  answer=null;
  conflicts=[];
  for (const b of base) {
    const reasons=[];
    if (last(b)>b.end) reasons.push('반출일 이후 포장');
    if (b.end>b.due) reasons.push('서류마감일 이후 반출');
    const overlaps=base.filter(other=>other!==b && other.lane===b.lane &&
      other.end>=koreaToday() && b.end>=koreaToday() && b.start<other.end && other.start<b.end);
    if (overlaps.length) {
      reasons.push('같은 라인 점유 겹침 ('+overlaps.map(other=>other.items[0].name+
        ' '+fmt(other.start)+'~'+fmt(other.end)).join(', ')+')');
    }
    b.warning=reasons.join(' · ');
    if (b.warning) conflicts.push(b);
  }
  const messages=[];
  if (conflicts.length) messages.push('기존 배치 조건 충돌 '+conflicts.length+'대');
  if ($('review').children.length) messages.push('하단 계산 제외 목록 확인 필요');
  $('message').textContent=messages.join(' · ');
  $('run').textContent='선택 '+selected().length+'건 추천 계산';
  $('run').disabled=!selected().length;
  draw(false);
}

function draw(recommended) {
  const boxes=recommended ? answer.boxes : base;
  $('current').classList.toggle('active',!recommended);
  $('suggest').classList.toggle('active',recommended);
  $('suggest').disabled=!answer;
  $('board').innerHTML=lanes.map(lane=>{
    const chain=boxes.filter(b=>b.lane===lane);
    const cards=chain.map((b,i)=>{
      const label=lane.at(-1)+(i+1);
      const items=b.items.map(r=>{
        const value=safe(r.name)+' · '+fmt(r.date)+(r.last!==r.date?'~'+fmt(r.last):'')+' · '+r.cbm+(r.date<b.start?' <em>입고 '+gap(r.date,b.start)+'일 전 포장</em>':'');
        return recommended && (r.waiting || settings.owner.get(r.id)?.id!==b.id)
          ? '<mark>＋ '+value+'</mark>' : '<div>'+value+'</div>';
      }).join('');
      const limit=b.due || b.end;
      return '<article class="'+(b.fresh?'fresh':'')+'"><b>'+label+'　'+safe(b.port)+(b.fresh?' · 신규 부킹':'')+'</b>'+
        ((!recommended || answer.partial) && b.warning?'<div class="note">'+safe(b.warning)+'</div>':'')+
        '<em>입고 '+fmt(b.start)+' → 반출 '+fmt(b.end)+'</em><hr>'+items+
        '<progress max="68" value="'+volume(b)+'"></progress><b>'+volume(b)+(volume(b)>68?' CBM · 기존 확정':' / 68 CBM')+'</b>'+
        '<em>서류마감 '+fmt(limit)+(b.fresh?' 이후 필요 (당일 포함)':'')+' · ETD '+fmt(b.etd)+'</em></article>';
    }).join('');
    return '<h3>'+lane+'</h3><div class="track">'+(cards||'<p>배정된 컨테이너 없음</p>')+'</div>';
  }).join('');
  $('result').innerHTML=recommended ? describe() : '';
}

function containerLabels(boxes) {
  const labels=new Map();
  for (const lane of lanes) {
    boxes.filter(box=>box.lane===lane).forEach((box,index)=>{
      labels.set(box.id,lane.at(-1)+(index+1));
    });
  }
  return labels;
}

function describe() {
  const before=containerLabels(base);
  const after=containerLabels(answer.boxes);
  const destination=new Map();
  for (const box of answer.boxes) {
    for (const item of box.items) destination.set(item.id,box);
  }

  function customer(item,box,isBefore) {
    const other=isBefore ? destination.get(item.id) : settings.owner.get(item.id);
    const line=safe(item.name)+' · '+item.cbm+' CBM';
    if (other?.id===box.id) return '<div>'+line+'</div>';
    let status;
    if (isBefore) status=other ? '추천 '+after.get(other.id)+'로 이동' : '대기 / 타업체 검토';
    else status=other ? '기존 '+before.get(other.id)+'에서 이동' : '신규 배정';
    return '<div class="'+(isBefore?'removed':'added')+'">'+line+' · '+status+'</div>';
  }

  function panel(box,isBefore) {
    if (!box) return '<div><b>변경 전</b><p>기존 부킹 없음</p></div>';
    const title=isBefore ? '변경 전 · '+before.get(box.id) : '추천 · '+after.get(box.id);
    const people=box.items.map(item=>customer(item,box,isBefore)).join('');
    return '<div><b>'+title+'　'+volume(box)+' CBM</b>'+
      '<em>입고 '+fmt(box.start)+' → 반출 '+fmt(box.end)+' · ETD '+fmt(box.etd)+'</em>'+people+'</div>';
  }

  const cards=[];
  for (const box of answer.boxes) {
    const old=settings.original.get(box.id);
    const scheduleChanged=old && (old.start!==box.start || old.end!==box.end);
    const cargoChanged=!old || old.items.length!==box.items.length ||
      box.items.some(item=>settings.owner.get(item.id)?.id!==box.id);
    if (!scheduleChanged && !cargoChanged) continue;
    const tag=!old ? '신규 부킹' : !cargoChanged ? '일정 변경' :
      scheduleChanged ? '화물 · 일정 변경' : '화물 변경';
    const title='밥테일 '+after.get(box.id)+' · '+safe(box.port);
    const difference=old ? volume(old)+' → '+volume(box)+' CBM' : volume(box)+' CBM';
    const handling = box.alternative
      ? '<div class="note"><b>알맞은 스케줄이 없어 차선책으로 추천했습니다.</b>'+
        box.items.map(item=>{
          const packingDay=item.packed || item.date;
          const instruction=packingDay<box.start ? '창고 하역 후 재적재 필요'
            : packingDay===box.start ? '입고 후 당일 적재 가능' : '포장 당일 적재 가능';
          return '<div>'+safe(item.name)+' · '+fmt(packingDay)+' 포장 · '+instruction+'</div>';
        }).join('')+'</div>' : '';
    cards.push('<details class="comparison"'+(cargoChanged || answer.insertion?' open':'')+'>'+
      '<summary>'+title+'　'+tag+'　'+difference+'</summary>'+
      '<div class="comparison-grid">'+panel(old,true)+panel(box,false)+'</div>'+
      (!old?'<p>신규 부킹의 서류마감과 출항 일정 확인 필요</p>':'')+
      (box===answer.insertion && volume(box)<settings.bookingMinimum
        ? '<p>자체 신규 부킹 기준 '+settings.bookingMinimum+' CBM 미만 · 진행 여부 확인 필요</p>' : '')+
      handling+(box.alternative && volume(box)<=30 ? '<p>소량 화물로 타업체 콘솔 추천</p>' : '')+'</details>');
  }
  const pending=(answer.pending||[]).map(r=>'<div class="note">'+safe(r.name)+' · 기존 충돌 해결 후 재계산 필요</div>').join('');
  const outside=answer.outside.map(r=>'<div>'+safe(r.name)+' · '+safe(r.port)+' · '+r.cbm+' CBM · '+workLabel(r)+'</div>').join('');
  const gapNotice=answer.entryGap
    ? '<div class="note">'+fmt(shift(answer.insertion.start,-1))+' 기존 반출 → '+fmt(answer.insertion.start)+' 신규 반입 · 하루 차이로 별도 반입 비용 확인 필요</div>' : '';
  return '<h3>추천 내역 · 변경 '+cards.length+'대</h3>'+gapNotice+cards.join('')+pending+
    (outside?'<div class="note"><b>다음 콘솔 대기 또는 타업체 콘솔 추천 · 수용 여부 확인</b>'+outside+'</div>':'');
}

function run() {
  invalidate();
  try {
    if (['days','minimum','bookingMinimum'].some(key=>!$(key).value || !$(key).checkValidity())) throw Error('계산 기준을 확인하세요.');
    const today=koreaToday();
    settings={today,days:Number($('days').value),minimum:Number($('minimum').value),
      bookingMinimum:Number($('bookingMinimum').value),
      holidays:new Set($('holidays').value.split(',').map(s=>s.trim()))};
    const active=base.filter(b=>b.end>=today).map(b=>({
      ...b,items:b.items.map(r=>availableOrder(r,today))
    }));
    const orders=selected().map(r=>availableOrder(r,today));
    try {
      if (active.some(box=>box.warning)) throw new ExistingScheduleConflict();
      answer=optimize(active,orders,settings);
    } catch(error) {
      if (!(error instanceof ExistingScheduleConflict)) throw error;
      answer=partialPlan(active,orders);
      const affected=active.filter(box=>box.warning);
      $('message').textContent='기존 일정 충돌로 부분 검토 · '+(affected.length
        ? affected.map(box=>box.items[0].name+' '+box.lane+' '+fmt(box.start)+'~'+fmt(box.end)).join(' / ')
        : '밥테일 교체 순서와 마감 확인 필요');
    }
    appendAlternativeBookings(answer,orders,today);
    $('message').textContent += ' 추천 기준일 '+today+' · 반출일이 지난 컨테이너 제외';
    draw(true);
  } catch(e) { $('message').textContent=e.message; }
}

async function loadOrders() {
  $('load').disabled=true;
  $('source').textContent='노션 조회 중';
  rows=[];
  refresh();
  $('demo').disabled=true;
  try {
    const token=localStorage.getItem('token');
    if (!token) throw Error('PUMEX에 로그인한 브라우저에서 배포된 페이지를 열어 주세요.');
    const data=new Map();
    let cursor='';
    do {
      $('message').textContent='노션 오더 조회 중 · '+data.size+'건';
      const url='https://notion-api-hub.vercel.app/api/consolemaker/orders?cursor='+encodeURIComponent(cursor);
      let response;
      for (let attempt=0;attempt<4;attempt++) {
        response=await fetch(url,{headers:{Authorization:'Bearer '+token}});
        if (response.status!==429) break;
        await new Promise(resolve=>setTimeout(resolve,1000*(attempt+1)));
      }
      if (!response.ok) throw Error(response.status===401?'다시 로그인해 주세요.':'오더 조회 실패 · HTTP '+response.status);
      const page=await response.json();
      page.rows.forEach(r=>data.set(r.id,r));
      cursor=page.cursor;
    } while (cursor);
    rows=[...data.values()];
    $('source').textContent='Notion · '+rows.length+'건';

    refresh();
  } catch(e) {
    $('source').textContent='노션 조회 실패';
    $('message').textContent=e.message;
  }
  finally { $('load').disabled=false; $('demo').disabled=false; }
}

$('all').onclick=()=>{
  const check=selected().length!==waiting.length;
  $('orders').querySelectorAll('input').forEach(input=>input.checked=check);
  invalidate();
};
$('form').onsubmit=e=>{
  e.preventDefault();
  const data=Object.fromEntries(new FormData(e.target));
  if ((data.date<$('from').value || data.date>$('to').value) && !(data.date<koreaToday() && $('from').value<=koreaToday() && koreaToday()<=$('to').value)) {
    $('message').textContent='조회 기간 안의 작업일을 선택하세요.';
    return;
  }
  const chosen=selected();
  rows.push({...data,test:true,port:data.port.trim(),cbm:Number(data.cbm),id:'test-'+Date.now(),last:data.date,waiting:true,masters:[],houses:[]});
  refresh();
  $('orders').querySelectorAll('input').forEach((input,i)=>input.checked=chosen.includes(waiting[i])||i===waiting.length-1);
  invalidate();
  e.target.reset();
};
$('orders').onchange=invalidate;
for (const key of ['minimum','bookingMinimum','days','holidays']) $(key).oninput=invalidate;
$('from').onchange=$('to').onchange=refresh;
$('current').onclick=()=>draw(false);
$('suggest').onclick=()=>draw(true);
$('demo').onclick=demo;
$('load').onclick=()=>{
  if ($('source').textContent==='예시 데이터') currentMonth();
  return loadOrders();
};
$('run').onclick=run;

function partialPlan(boxes,orders) {
  const fixed=boxes.map(b=>({...b,items:[...b.items]}));
  const pending=[];
  for (const r of [...orders].sort((a,b)=>b.cbm-a.cbm || a.id.localeCompare(b.id))) {
    const candidates=fixed.filter(b=>!b.warning && b.port===r.port &&
      b.end>=r.last && (!r.due || b.end<=r.due) && volume(b)+r.cbm<=68);
    candidates.sort((a,b)=>Math.max(0,gap(r.date,a.start))-Math.max(0,gap(r.date,b.start)) || Math.abs(65-volume(a)-r.cbm)-Math.abs(65-volume(b)-r.cbm));
    if (candidates.length) candidates[0].items.push(r);
    else pending.push(r);
  }
  const pendingVolumeByPort=new Map();
  for (const order of pending) {
    pendingVolumeByPort.set(order.port,(pendingVolumeByPort.get(order.port) || 0)+order.cbm);
  }
  const isSmall=order=>pendingVolumeByPort.get(order.port)<settings.bookingMinimum;
  return {boxes:fixed,outside:pending.filter(isSmall),pending:pending.filter(order=>!isSmall(order)),partial:true};
}

function appendAlternativeBookings(plan,orders,today) {
  const unassigned=new Set([...plan.outside,...(plan.pending || [])].map(order=>order.id));
  const alternatives=[];
  for (const order of orders.filter(order=>unassigned.has(order.id))
    .sort((a,b)=>a.date.localeCompare(b.date))) {
    const existing=alternatives.find(box=>box.port===order.port && volume(box)+order.cbm<=68 &&
      plan.boxes.filter(other=>other.lane===box.lane).at(-1)===box &&
      [order,...box.items].every(item=>!item.due || [box.end,order.last].sort().at(-1)<=item.due));
    if (existing) {
      existing.items.push(order);
      existing.end=[existing.end,order.last].sort().at(-1);
      existing.due=existing.items.map(item=>item.due).filter(Boolean).sort()[0];
      unassigned.delete(order.id);
      continue;
    }
    if (order.cbm>68) continue;
    const slots=lanes.map(lane=>{
      const tail=plan.boxes.filter(box=>box.lane===lane).map(box=>box.end).sort().at(-1);
      return {lane,start:tail || order.date};
    }).map(slot=>({...slot,start:slot.start>today ? slot.start : today}));
    slots.sort((a,b)=>a.start.localeCompare(b.start));
    const slot=slots[0];
    const end=slot.start>order.last ? slot.start : order.last;
    if (order.due && end>order.due) continue;
    const box={...slot,id:'alternative-'+order.id,port:order.port,items:[order],
      end,due:order.due,fresh:true,alternative:true};
    plan.boxes.push(box);
    alternatives.push(box);
    unassigned.delete(order.id);
  }
  plan.outside=plan.outside.filter(order=>unassigned.has(order.id));
  if (plan.pending) plan.pending=plan.pending.filter(order=>unassigned.has(order.id));
}

function currentMonth() {
  const today=koreaToday();
  $('from').value=today.slice(0,8)+'01';
  $('to').value=shift(shift($('from').value,32).slice(0,8)+'01',-1);
}
currentMonth();
$('run').disabled=true;
$('suggest').disabled=true;
window.PumexAuthReady.then(user=>{
  if (user) return loadOrders();
}).catch(()=>{
  $('source').textContent='로그인 확인 실패';
  $('message').textContent='PASS 로그인 상태를 확인하세요.';
});

})();
