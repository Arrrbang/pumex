const dayMs = 86400000;
const shift = (date,n) => new Date(Date.parse(date)+n*dayMs).toISOString().slice(0,10);
const gap = (a,b) => Math.round((Date.parse(b)-Date.parse(a))/dayMs);
const volume = box => Math.round(box.items.reduce((sum,r)=>sum+r.cbm,0)*100)/100;
const first = box => box.items.map(r=>r.date).sort()[0];
const last = box => box.items.map(r=>r.last).sort().at(-1);
const span = box => gap(first(box),last(box));
const lanes = ['밥테일 A','밥테일 B'];

function groupOrders(rows) {
  const byId = new Map(rows.map(r=>[r.id,r]));
  const boxes = new Map();
  for (const row of rows.filter(r=>!r.waiting)) {
    const parent = row.masters[0] || row.id;
    if (!boxes.has(parent)) {
      const master = byId.get(parent) || row;
      boxes.set(parent,{...master,id:parent,items:[],missing:!byId.has(parent)});
    }
    boxes.get(parent).items.push(row);
  }
  for (const box of boxes.values()) {
    box.missing ||= box.incomplete || box.houses.some(id=>!box.items.some(r=>r.id===id))
      || box.items.some(r=>r.masters.length>1 || r.port && r.port!==box.port);
  }
  return [...boxes.values()].sort((a,b)=>a.start.localeCompare(b.start)||a.end.localeCompare(b.end));
}

// Only the original load (or a subset of it) may retain an existing overage.
function allowedLoad(box,settings) {
  return volume(box)<=68 || box.items.every(item=>settings.owner.get(item.id)?.id===box.id);
}

function availableOrder(item,today) {
  if (!item.date || item.date>=today) return item;
  return {...item,packed:item.date,date:today,last:item.last<today ? today : item.last};
}

function schedule(boxes,settings) {
  const result = [];
  for (const lane of lanes) {
    const chain = boxes.filter(b=>b.lane===lane).map(b=>({...b}));
    // Earliest exchange dates include all prior work in the same lane.
    const earliest=[];
    let ready=settings.today;
    for (const [index,box] of chain.entries()) {
      const original=settings.original.get(box.id);
      if (index && original?.start<settings.today) return null;
      if (!allowedLoad(box,settings)) return null;
      const finish=last(box);
      if (finish>ready) ready=finish;
      earliest.push(ready);
    }

    // Only customers who can still load directly constrain the exchange.
    // Pass later constraints back to avoid forcing an extra unload downstream.
    const latest=[];
    let limit='9999-12-31';
    for (let i=chain.length-1;i>=0;i--) {
      const next=chain[i+1];
      if (chain[i].due && chain[i].due<limit) limit=chain[i].due;
      if (next) {
        for (const item of next.items) {
          if (!item.packed && item.date>=earliest[i] && item.date<limit) limit=item.date;
        }
      }
      if (earliest[i]>limit) return null;
      latest[i]=limit;
    }

    for (const [index,b] of chain.entries()) {
      const next=chain[index+1];
      const original=settings.original.get(b.id);
      const nextOriginal=settings.original.get(next?.id);
      if (!index) b.start=original?.start<first(b) ? original.start : first(b);
      const lower=b.start>earliest[index] ? b.start : earliest[index];
      const upper=latest[index];
      const existing=[original?.end,nextOriginal?.start].filter(day=>day>=lower && day<=upper);
      // Preserve an existing exchange. When rescheduling, prefer one day
      // after the last job if direct loading and the cutoff allow it.
      const buffer=next && lower===last(b) && lower<upper ? shift(lower,1) : lower;
      b.end=existing.find(day=>day>=buffer) || existing[0] || buffer;
      if (next) next.start = b.end;
      result.push(b);
    }
  }
  return result;
}

function compare(a,b) {
  for (let i=0;i<a.score.length;i++) {
    if (a.score[i]!==b.score[i]) return a.score[i]-b.score[i];
  }
  return 0;
}

function assess(boxes,outside,settings) {
  const plan = schedule(boxes,settings);
  if (!plan) return null;
  let earlyCount=0, earlyDays=0, nonWorkingChanges=0;
  let excessDays=0, moves=0, tightExchanges=0;
  let protectedMoves=0, delayed=0, unknown=0, changed=0, distance=0, spread=0, unused=0;
  const fresh = plan.filter(b=>b.fresh);
  for (const [index,b] of plan.entries()) {
    const original = settings.original.get(b.id);
    if (b.end===last(b) && plan[index+1]?.lane===b.lane) tightExchanges++;
    if (original) {
      distance += Math.abs(gap(original.start,b.start))+Math.abs(gap(original.end,b.end));
      if (original.start!==b.start || original.end!==b.end) changed++;
    }
    if (original?.end!==b.end && ([0,6].includes(new Date(b.end).getUTCDay()) || settings.holidays.has(b.end))) nonWorkingChanges++;
    for (const item of b.items) {
      if (!item.packed && item.date<b.start) {
        earlyCount++;
        earlyDays+=gap(item.date,b.start);
      }
      const source = settings.owner.get(item.id);
      if (!source || source.id===b.id) continue;
      moves++;
      if (source.protected) protectedMoves++;
      if (!b.etd || !source.etd) unknown++;
      else delayed += Math.max(0,gap(source.etd,b.etd));
    }
    excessDays += Math.max(0,span(b)-settings.days);
    spread += span(b);
    unused += Math.abs(65-volume(b));
  }
  // A provisional booking can still gain cargo from later orders.
  const light = fresh.filter(b=>volume(b)<settings.bookingMinimum).reduce((n,b)=>n+b.items.length,0);
  let deferred=0;
  for (const item of outside) {
    const owner=settings.owner.get(item.id);
    if (!owner) continue;
    deferred++;
    if (owner.protected) protectedMoves++;
  }
  // Compare waiting counts first. A cross-lane exchange must improve the
  // excessive packing gaps before displacing an existing booking.
  const score = [outside.length+light,earlyCount,
    fresh.length,excessDays,deferred,delayed,unknown,protectedMoves,spread,moves,
    changed,tightExchanges,earlyDays,nonWorkingChanges,distance,unused];
  return {boxes:plan,outside,score};
}

function insertBeforeBookedContainer(base,order) {
  if (order.packed || order.cbm>68) return null;
  const canConsolidate = base.some(box=>!box.warning && box.port===order.port &&
    box.start<=order.date && order.last<=box.end &&
    (!order.due || box.end<=order.due) && volume(box)+order.cbm<=68);
  if (canConsolidate) return null;

  const candidates=[];
  for (const lane of lanes) {
    const chain=base.filter(box=>box.lane===lane);
    for (let i=1;i<chain.length;i++) {
      const previous=chain[i-1];
      const next=chain[i];
      const exchange=first(next);
      const entryGap=gap(previous.end,order.date);
      if (previous.warning || next.warning || previous.end!==next.start ||
          entryGap<0 || entryGap>1 || order.last>=exchange || exchange>=next.end ||
          (order.due && exchange>order.due)) continue;
      const fresh={id:'new-'+order.id,port:order.port,lane,items:[order],fresh:true,
        start:order.date,end:exchange,due:order.due,etd:order.etd};
      const boxes=[...base];
      boxes.splice(boxes.indexOf(next),1,fresh,{...next,start:exchange});
      candidates.push({boxes,outside:[],insertion:fresh,entryGap,days:gap(order.date,exchange)});
    }
  }
  candidates.sort((a,b)=>a.entryGap-b.entryGap || a.days-b.days);
  return candidates[0] || null;
}

class ExistingScheduleConflict extends Error {}

function optimize(base,selected,settings) {
  settings.original = new Map(base.map(b=>[b.id,b]));
  settings.owner = new Map();
  for (const b of base) {
    b.protected = volume(b)>68 || volume(b)>=settings.minimum && span(b)<=settings.days
      && b.end>=last(b) && b.end<=b.due;
    b.items.forEach(r=>settings.owner.set(r.id,b));
  }
  if (selected.length===1) {
    const insertion=insertBeforeBookedContainer(base,selected[0]);
    if (insertion) return insertion;
  }
  const initial = assess(base,[],settings);
  if (!initial) throw new ExistingScheduleConflict('기존 작업일·용량·마감이 충돌합니다.');
  let beam = [initial];
  const queue = [...selected].sort((a,b)=>a.date.localeCompare(b.date)||b.cbm-a.cbm||a.id.localeCompare(b.id));
  const remaining = new Map();
  for (const order of queue) {
    remaining.set(order.port,(remaining.get(order.port) || 0)+order.cbm);
  }
  for (const order of queue) {
    remaining.set(order.port,remaining.get(order.port)-order.cbm);
    const choices = [];
    function add(boxes,outside) {
      // A fully replaced booking also needs the minimum load. Otherwise a
      // small order could take over a slot by moving all its cargo to a new one.
      // Allow later same-port orders to finish a provisional group.
      for (const box of boxes) {
        if (!box.fresh && box.items.some(r=>settings.owner.get(r.id)?.id===box.id)) continue;
        const possible = volume(box)+(remaining.get(box.port) || 0);
        if (possible+0.000001<settings.bookingMinimum) return;
      }
      const candidate = assess(boxes,outside,settings);
      if (candidate) choices.push(candidate);
    }
    function insert(boxes,item,outside) {
      for (const lane of lanes) {
        const chain = boxes.filter(b=>b.lane===lane);
        const other = boxes.filter(b=>b.lane!==lane);
        for (let i=0;i<=chain.length;i++) {
          const fresh = {id:'new-'+item.id,port:item.port,lane,items:[item],fresh:true};
          add([...other,...chain.slice(0,i),fresh,...chain.slice(i)],outside);
        }
      }
    }
    for (const state of beam) {
      const {boxes,outside} = state;
      add(boxes,[...outside,order]);
      insert(boxes,order,outside);
      for (const box of boxes) {
        if (box.port!==order.port) continue;
        const replace = items=>boxes.map(b=>b===box ? {...b,items} : b);
        if (volume(box)+order.cbm<=68.00001) add(replace([...box.items,order]),outside);
        // Master IDs identify booking slots. Cargo can move independently.
        for (const item of box.items) {
          if (box.fresh || item.waiting) continue;
          if (volume(box)-item.cbm+order.cbm>68.00001) continue;
          const revised = replace([...box.items.filter(r=>r!==item),order]);
          insert(revised,item,outside);
          if (item.date>=order.date) add(revised,[...outside,item]);
          for (const target of revised) {
            if (target.id===box.id || target.port!==order.port || target.fresh) continue;
            const place = items=>revised.map(b=>b===target ? {...b,items} : b);
            if (volume(target)+item.cbm<=68.00001) add(place([...target.items,item]),outside);
            for (const tail of target.items) {
              if (tail.waiting || tail.date<item.date || tail.date<order.date) continue;
              if (volume(target)-tail.cbm+item.cbm>68.00001) continue;
              const pair = [...target.items.filter(r=>r!==tail),item];
              add(place(pair),[...outside,tail]);
            }
          }
        }
      }
    }
    choices.sort(compare);
    beam = choices.slice(0,60);
    // Retain a valid fallback if provisional bookings compete for the same cargo.
    const complete = choices.find(plan=>plan.boxes.every(b=>b.items.some(r=>settings.owner.get(r.id)?.id===b.id) || volume(b)>=settings.bookingMinimum));
    if (complete && !beam.includes(complete)) beam.push(complete);
  }
  const best=beam[0];
  for (const box of best.boxes) {
    box.items=[...box.items].sort((a,b)=>a.date.localeCompare(b.date));
  }
  return best;
}
