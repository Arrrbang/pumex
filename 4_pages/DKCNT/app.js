'use strict';
const NS='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const parse=xml=>{const doc=new DOMParser().parseFromString(xml,'application/xml');if(doc.getElementsByTagName('parsererror').length)throw new Error('엑셀 내부 파일을 읽을 수 없습니다.');return doc;};
const elements=(node,name)=>Array.from(node.getElementsByTagNameNS(NS,name));
const child=(node,name)=>Array.from(node.children).find(e=>e.localName===name);
const columnIndex=s=>[...s.toUpperCase()].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
const colName=n=>{let s='';while(n){n--;s=String.fromCharCode(65+n%26)+s;n=Math.floor(n/26);}return s;};
function rangeParts(ref){const m=/^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/i.exec(ref);if(!m)throw new Error(`병합 범위를 읽을 수 없습니다: ${ref}`);return [columnIndex(m[1]),+m[2],columnIndex(m[3]||m[1]),+(m[4]||m[2])];}
function getCellMap(sheet){const map=new Map();for(const row of elements(sheet,'row'))for(const c of Array.from(row.children))if(c.localName==='c'&&c.hasAttribute('r'))map.set(c.getAttribute('r').toUpperCase(),c);return map;}
function cellValue(c,shared){if(!c)return '';const t=c.getAttribute('t'),v=child(c,'v');if(t==='inlineStr')return elements(c,'t').map(e=>e.textContent).join('');if(t==='s')return shared[Number(v?.textContent)]??'';if(t==='str')return v?.textContent??'';if(t==='e')throw new Error(`${c.getAttribute('r')}에 오류가 있습니다.`);if(!v){if(child(c,'f'))throw new Error(`${c.getAttribute('r')}의 수식 결과가 없습니다. 엑셀에서 다시 저장해 주세요.`);return '';}return v.textContent;}
function toMoney(value,ref){if(value==='')return 0;const s=String(value).trim();if(!/^[+-]?(?:\d+(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?)$/.test(s))throw new Error(`${ref}에 숫자가 아닌 금액이 있습니다.`);const n=Number(s.replace(/,/g,''));if(!Number.isFinite(n))throw new Error(`${ref}의 금액을 확인해 주세요.`);return n;}
function createCell(doc,row,map,address,value){
 let c=map.get(address);if(c && (child(c,'f')||String(child(c,'v')?.textContent||'').trim()||String(child(c,'is')?.textContent||'').trim()))throw new Error(`${address}에 기존 값이 있어 덮어쓸 수 없습니다.`);
 if(c)for(const node of Array.from(c.children))if(['v','is'].includes(node.localName))c.removeChild(node);
 if(!c){c=doc.createElementNS(NS,'c');c.setAttribute('r',address);const desired=columnIndex(address.match(/^[A-Z]+/)[0]);const after=Array.from(row.children).find(e=>e.localName==='c'&&columnIndex(e.getAttribute('r').match(/^[A-Z]+/i)[0])>desired);row.insertBefore(c,after||null);map.set(address,c);}
 if(typeof value==='number'){c.removeAttribute('t');const v=doc.createElementNS(NS,'v');v.textContent=String(value);c.appendChild(v);}
 else {c.setAttribute('t','inlineStr');const is=doc.createElementNS(NS,'is'),t=doc.createElementNS(NS,'t');t.textContent=value;is.appendChild(t);c.appendChild(is);}
}
function prepareRows(sheetXml,sharedXml){
 const source=parse(sheetXml), shared=sharedXml?elements(parse(sharedXml),'si').map(si=>elements(si,'t').map(x=>x.textContent).join('')):[];
 const map=getCellMap(source), data=elements(source,'sheetData')[0];if(!data)throw new Error('시트 데이터를 찾지 못했습니다.');
 const rows=new Map(Array.from(data.children).filter(x=>x.localName==='row').map(x=>[Number(x.getAttribute('r')),x]));
 const mergeNode=elements(source,'mergeCells')[0],ranges=mergeNode?Array.from(mergeNode.children).map(x=>rangeParts(x.getAttribute('ref'))):[];
 const hMerged=new Map();for(const [c1,r1,c2,r2] of ranges)if(c1===8&&c2===8&&r2>r1){const val=cellValue(map.get(`H${r1}`),shared);for(let r=r1;r<=r2;r++)hMerged.set(r,val);}
 let endRow=12;const groups=new Map();for(let r=12;rows.has(r);r++){
  endRow=r;
  const seq=String(cellValue(map.get(`A${r}`),shared)).trim();if(!/^[+-]?\d+(?:\.\d+)?$/.test(seq))break;
  const key=String(hMerged.get(r)??cellValue(map.get(`H${r}`),shared)).trim();if(!key)throw new Error(`${r}행의 컨테이너 번호(H열)가 비어 있습니다.`);
  const amounts=['N','O','P'].map(c=>toMoney(cellValue(map.get(`${c}${r}`),shared),`${c}${r}`));
  if(!groups.has(key))groups.set(key,[]);groups.get(key).push({r,key,amounts});endRow=r+1;
 }
 if(!groups.size)throw new Error('12행부터 변환할 데이터가 없습니다. A열 번호를 확인해 주세요.');
 if(!rows.has(11))throw new Error('11행의 제목을 찾지 못했습니다.');
 const footer=rows.get(endRow);if(!footer)throw new Error(`거래명세서의 ${endRow}행에서 합계 행을 찾을 수 없습니다.`);
 const sourceTotals=['N','O','P'].map(col=>{const c=map.get(`${col}${endRow}`);const value=cellValue(c,shared);if(value===''||c?.getAttribute('t')==='s'||c?.getAttribute('t')==='str'||c?.getAttribute('t')==='inlineStr')throw new Error(`거래명세서 ${col}${endRow}의 합계가 숫자가 아닙니다.`);return toMoney(value,`${col}${endRow}`);});
 return {source,rows,groups,ranges,map,shared,endRow,sourceTotals};
}
// 입력용 시트에는 원본 셀의 값과 서식을 복사합니다. 원본 시트는 수정하지 않습니다.
function buildInputSheet(sheetXml,sharedXml,sourceSheetName){
 const {source,rows,groups,ranges,map:sourceMap,shared,endRow,sourceTotals}=prepareRows(sheetXml,sharedXml);
 const doc=document.implementation.createDocument(NS,'worksheet',null),root=doc.documentElement;
 const width=child(source.documentElement,'cols');const format=child(source.documentElement,'sheetFormatPr');
 if(format)root.appendChild(doc.importNode(format,true));if(width)root.appendChild(doc.importNode(width,true));
 const data=doc.createElementNS(NS,'sheetData');root.appendChild(data);const merges=[];
 function copyRow(original,target,skip,clear=[]){
  const row=doc.importNode(rows.get(original),true);row.setAttribute('r',String(target));
  for(const c of Array.from(row.children)){
   if(c.localName!=='c')continue;const ref=c.getAttribute('r'),match=/^([A-Z]+)\d+$/i.exec(ref);if(!match){row.removeChild(c);continue;}
   const col=columnIndex(match[1]);if(col>16||skip.includes(col)){row.removeChild(c);continue;}
   c.setAttribute('r',`${match[1].toUpperCase()}${target}`);
   if(clear.includes(col)){for(const el of Array.from(c.children))if(['v','is','f'].includes(el.localName))c.removeChild(el);c.removeAttribute('t');continue;}
   const formula=child(c,'f');if(formula){if(!child(c,'v'))throw new Error(`${ref}의 수식 결과가 없습니다. 엑셀에서 계산 후 저장해 주세요.`);c.removeChild(formula);}
  }
  data.appendChild(row);
  for(const [a,b,c,d] of ranges)if(b===original&&d===original&&c<=16&&!Array.from({length:c-a+1},(_,i)=>a+i).some(col=>skip.includes(col)||clear.includes(col)))merges.push(`${colName(a)}${target}:${colName(c)}${target}`);
  return row;
 }
 copyRow(11,1,[]);let target=2;
 const sourceTargets=[],grandTotals=[0,0,0];
 for(const [key,group] of groups){
  const first=target,totals=[0,0,0];
  const previous=new Set();
  for(const item of group){const c=sourceMap.get(`E${item.r}`);if(c&&child(c,'f'))throw new Error(`E${item.r}에 기존 수식이 있습니다. 원본 값을 확인해 주세요.`);const value=String(cellValue(c,shared)).trim();if(value)previous.add(value);}
  if(previous.size>1)throw new Error(`${key}의 기존 E열 값이 서로 달라 병합할 수 없습니다.`);
  for(const item of group){sourceTargets.push({sourceRow:item.r,targetRow:first});const row=copyRow(item.r,target,[],[5,8,14,15,16]);
   if(target===first){const map=getCellMap(doc);createCell(doc,row,map,`H${target}`,key);}
   item.amounts.forEach((n,i)=>{totals[i]+=n;grandTotals[i]+=n;});target++;
  }
  const firstRow=Array.from(data.children).find(x=>Number(x.getAttribute('r'))===first),map=getCellMap(doc);
  const existingValue=[...previous][0];if(existingValue)createCell(doc,firstRow,map,`E${first}`,existingValue);
  for(let i=0;i<3;i++)createCell(doc,firstRow,map,`${colName(14+i)}${first}`,totals[i]);
  if(target-first>1)for(const col of ['E','H','N','O','P'])merges.push(`${col}${first}:${col}${target-1}`);
 }
 // 합계는 병합된 그룹의 첫 셀만 포함해 SUM으로 계산합니다.
 const totalRow=doc.createElementNS(NS,'row');totalRow.setAttribute('r',String(target));data.appendChild(totalRow);
 const quoted="'"+sourceSheetName.replace(/'/g,"''")+"'",map=getCellMap(doc);
 function formulaCell(address,formula,cached,isText=false){
  createCell(doc,totalRow,map,address,isText?'':cached);
  const c=map.get(address);for(const node of Array.from(c.children))if(['v','is'].includes(node.localName))c.removeChild(node);
  if(isText)c.setAttribute('t','str');else c.removeAttribute('t');
  const f=doc.createElementNS(NS,'f');f.textContent=formula;const v=doc.createElementNS(NS,'v');v.textContent=String(cached);c.appendChild(f);c.appendChild(v);
 }
 for(let i=0;i<3;i++){const col=colName(14+i);formulaCell(`${col}${target}`,`SUM(${col}2:${col}${target-1})`,grandTotals[i]);}
 const checks=['N','O','P'].map(col=>`AND(ISNUMBER(${quoted}!${col}${endRow}),${col}${target}=${quoted}!${col}${endRow})`).join(',');
 const matches=grandTotals.every((n,i)=>Math.abs(n-sourceTotals[i])<1e-9);
 formulaCell(`A${target}`,`IF(AND(${checks}),"합계 금액 일치","합계 금액 불일치")`,matches?'합계 금액 일치':'합계 금액 불일치',true);
 merges.push(`A${target}:M${target}`);
 // 거래명세서의 데이터 바로 다음 합계 행 서식을 복사합니다.
 for(let index=2;index<=13;index++){
  const col=colName(index),original=sourceMap.get(`${col}${endRow}`);if(!original?.hasAttribute('s'))continue;
  const address=`${col}${target}`;createCell(doc,totalRow,map,address,'');const dest=map.get(address);
  for(const node of Array.from(dest.children))dest.removeChild(node);dest.removeAttribute('t');dest.setAttribute('s',original.getAttribute('s'));
 }
 for(const col of ['A','N','O','P']){
  const original=sourceMap.get(`${col}${endRow}`),dest=map.get(`${col}${target}`);
  if(original?.hasAttribute('s'))dest.setAttribute('s',original.getAttribute('s'));
 }
 const sourceFooter=rows.get(endRow);if(sourceFooter?.hasAttribute('ht')){totalRow.setAttribute('ht',sourceFooter.getAttribute('ht'));totalRow.setAttribute('customHeight','1');}

 if(merges.length){const node=doc.createElementNS(NS,'mergeCells');node.setAttribute('count',String(merges.length));for(const ref of merges){const e=doc.createElementNS(NS,'mergeCell');e.setAttribute('ref',ref);node.appendChild(e);}root.appendChild(node);}
 return {xml:new XMLSerializer().serializeToString(doc),count:groups.size,sourceTargets,totalRow:target};
}
function linkSourceSheet(sheetXml,sourceTargets,sheetName){
 const doc=parse(sheetXml),map=getCellMap(doc),rows=new Map(elements(doc,'row').map(row=>[Number(row.getAttribute('r')),row]));
 const merges=elements(doc,'mergeCell').map(x=>rangeParts(x.getAttribute('ref')));
 const quoted="'"+sheetName.replace(/'/g,"''")+"'";
 for(const {sourceRow,targetRow} of sourceTargets){
  if(merges.some(([a,b,c,d])=>a<=5&&c>=5&&b<=sourceRow&&sourceRow<=d))throw new Error(`E${sourceRow}에 병합 셀이 있어 연결할 수 없습니다.`);
  const row=rows.get(sourceRow),address=`E${sourceRow}`;let cell=map.get(address);
  if(!cell){cell=doc.createElementNS(NS,'c');cell.setAttribute('r',address);const after=Array.from(row.children).find(e=>e.localName==='c'&&columnIndex(e.getAttribute('r').match(/^[A-Z]+/i)[0])>5);row.insertBefore(cell,after||null);map.set(address,cell);}
  for(const el of Array.from(cell.children))if(['f','v','is'].includes(el.localName))cell.removeChild(el);
  cell.setAttribute('t','str');const formula=doc.createElementNS(NS,'f'),value=doc.createElementNS(NS,'v');
  const ref=`${quoted}!E${targetRow}`;formula.textContent=`IF(${ref}="","",${ref})`;value.textContent='';cell.appendChild(formula);cell.appendChild(value);
 }
 return new XMLSerializer().serializeToString(doc);
}
function disableNewSheetWrap(sheetXml,stylesXml,totalRow){
 const sh=parse(sheetXml),styles=parse(stylesXml),xfs=elements(styles,'cellXfs')[0];if(!xfs)return {sheetXml,stylesXml};
 const originals=Array.from(xfs.children).filter(e=>e.localName==='xf'),mapping=new Map();
 for(const c of elements(sh,'c')){
  const old=Number(c.getAttribute('s')||0);if(!originals[old])continue;
  const address=c.getAttribute('r'),isLabel=address===`A${totalRow}`,isAmount=['N','O','P'].some(col=>address===`${col}${totalRow}`),key=`${old}:${isLabel?'label':isAmount?'amount':'normal'}`;
  if(!mapping.has(key)){const xf=originals[old].cloneNode(true);let align=child(xf,'alignment');if(!align){align=styles.createElementNS(NS,'alignment');xf.appendChild(align);}align.setAttribute('wrapText','0');if(isLabel)align.setAttribute('horizontal','center');xf.setAttribute('applyAlignment','1');if(isAmount){xf.setAttribute('numFmtId','3');xf.setAttribute('applyNumberFormat','1');}mapping.set(key,xfs.children.length);xfs.appendChild(xf);}
  c.setAttribute('s',String(mapping.get(key)));
 }
 xfs.setAttribute('count',String(xfs.children.length));const serial=new XMLSerializer();return {sheetXml:serial.serializeToString(sh),stylesXml:serial.serializeToString(styles)};
}
async function convertWorkbook(file){
 if(!window.JSZip)throw new Error('엑셀 처리 기능을 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
 const zip=await JSZip.loadAsync(await file.arrayBuffer());const get=async p=>{const f=zip.file(p);if(!f)throw new Error(`엑셀 내부 파일이 없습니다: ${p}`);return f.async('string');};
 const wb=parse(await get('xl/workbook.xml')),rels=parse(await get('xl/_rels/workbook.xml.rels')),types=parse(await get('[Content_Types].xml'));
 const sheets=elements(wb,'sheet'),relationships=Array.from(rels.documentElement.children);if(!sheets.length)throw new Error('엑셀에서 시트를 찾지 못했습니다.');
 const shared=zip.file('xl/sharedStrings.xml')?await get('xl/sharedStrings.xml'):null;
 const ordered=[...sheets.filter(x=>x.getAttribute('name')==='거래명세서'),...sheets.filter(x=>x.getAttribute('name')!=='거래명세서')];
 let sheet=null,path=null,sourceXml=null;
 for(const candidate of ordered){
  const id=candidate.getAttributeNS(REL,'id')||candidate.getAttribute('r:id'),rel=relationships.find(x=>x.getAttribute('Id')===id);if(!rel||!(rel.getAttribute('Type')||'').endsWith('/worksheet'))continue;
  let p=rel.getAttribute('Target');if(!p)continue;p=p.startsWith('/')?p.slice(1):'xl/'+p;const parts=[];for(const part of p.split('/')){if(part==='..')parts.pop();else if(part!=='.'&&part)parts.push(part);}p=parts.join('/');
  if(!zip.file(p))continue;const xml=await get(p),doc=parse(xml),cells=getCellMap(doc);
  const a12=String(cellValue(cells.get('A12'),shared)).trim(),h12=String(cellValue(cells.get('H12'),shared)).trim();
  if(/^[+-]?\d+(?:\.\d+)?$/.test(a12)&&h12&&cells.has('N11')&&cells.has('O11')&&cells.has('P11')){sheet=candidate;path=p;sourceXml=xml;break;}
 }
 if(!sheet)throw new Error('12행부터 명세서 데이터가 있는 시트를 찾지 못했습니다.');
 const existing=new Set(sheets.map(s=>s.getAttribute('name')));let name='입력용',k=2;while(existing.has(name))name=`입력용 ${k++}`;
 const result=buildInputSheet(sourceXml,shared,sheet.getAttribute('name'));
 zip.file(path,linkSourceSheet(sourceXml,result.sourceTargets,name));
 if(zip.file('xl/styles.xml')){const updated=disableNewSheetWrap(result.xml,await get('xl/styles.xml'),result.totalRow);result.xml=updated.sheetXml;zip.file('xl/styles.xml',updated.stylesXml);}
 let n=1;while(zip.file(`xl/worksheets/dkcnt-input-${n}.xml`))n++;const filename=`worksheets/dkcnt-input-${n}.xml`;zip.file('xl/'+filename,result.xml);
 const ids=new Set(relationships.map(r=>r.getAttribute('Id')));let i=1;while(ids.has(`rId${i}`))i++;const rid=`rId${i}`;
 const relEl=rels.createElementNS(rels.documentElement.namespaceURI,'Relationship');relEl.setAttribute('Id',rid);relEl.setAttribute('Type','http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet');relEl.setAttribute('Target',filename);rels.documentElement.appendChild(relEl);
 const newSheet=wb.createElementNS(NS,'sheet');newSheet.setAttribute('name',name);newSheet.setAttribute('sheetId',String(Math.max(0,...sheets.map(s=>Number(s.getAttribute('sheetId'))||0))+1));newSheet.setAttributeNS(REL,'r:id',rid);elements(wb,'sheets')[0].appendChild(newSheet);
 const override=types.createElementNS(types.documentElement.namespaceURI,'Override');override.setAttribute('PartName','/xl/'+filename);override.setAttribute('ContentType','application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml');types.documentElement.appendChild(override);
 let calc=elements(wb,'calcPr')[0];if(!calc){calc=wb.createElementNS(NS,'calcPr');wb.documentElement.appendChild(calc);}calc.setAttribute('calcMode','auto');calc.setAttribute('fullCalcOnLoad','1');calc.setAttribute('forceFullCalc','1');
 for(const rel of Array.from(rels.documentElement.children))if((rel.getAttribute('Type')||'').endsWith('/calcChain')){let target=rel.getAttribute('Target');zip.remove(target.startsWith('/')?target.slice(1):'xl/'+target);rels.documentElement.removeChild(rel);}
 for(const el of Array.from(types.documentElement.children))if((el.getAttribute('PartName')||'')==='/xl/calcChain.xml')types.documentElement.removeChild(el);
 const serial=new XMLSerializer();zip.file('xl/workbook.xml',serial.serializeToString(wb));zip.file('xl/_rels/workbook.xml.rels',serial.serializeToString(rels));zip.file('[Content_Types].xml',serial.serializeToString(types));
 return {blob:await zip.generateAsync({type:'blob',mimeType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}),count:result.count};
}
if(typeof document!=='undefined'&&document.getElementById('file')){
 const fileInput=document.getElementById('file'),zone=document.getElementById('dropzone'),choose=document.getElementById('choose'),button=document.getElementById('convert'),status=document.getElementById('status'),info=document.getElementById('fileinfo');let selected=null;
 const show=(s,error=false)=>{status.textContent=s;status.classList.toggle('error',error);};
 function setFile(f){if(!f)return;if(!/\.xlsx$/i.test(f.name)){selected=null;info.hidden=true;button.disabled=true;show('xlsx 형식의 엑셀 파일을 선택해 주세요.',true);return;}selected=f;info.hidden=false;document.getElementById('filename').textContent=f.name;document.getElementById('filesize').textContent=`${(f.size/1024).toFixed(1)} KB`;button.disabled=false;show('');}
 choose.addEventListener('click',e=>{e.stopPropagation();fileInput.click();});zone.addEventListener('click',()=>fileInput.click());zone.addEventListener('keydown',e=>{if(e.target===zone&&(e.key==='Enter'||e.key===' ')){e.preventDefault();fileInput.click();}});fileInput.addEventListener('change',()=>setFile(fileInput.files[0]));
 for(const event of ['dragenter','dragover'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.add('drag');});for(const event of ['dragleave','drop'])zone.addEventListener(event,e=>{e.preventDefault();zone.classList.remove('drag');});zone.addEventListener('drop',e=>setFile(e.dataTransfer.files[0]));
 document.getElementById('remove').addEventListener('click',()=>{selected=null;fileInput.value='';info.hidden=true;button.disabled=true;show('');});
 button.addEventListener('click',async()=>{if(!selected)return;button.disabled=true;show('엑셀을 변환하고 있습니다...');try{const result=await convertWorkbook(selected),url=URL.createObjectURL(result.blob),a=document.createElement('a');a.href=url;a.download=selected.name.replace(/\.xlsx$/i,'')+'_변환.xlsx';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);show(`${result.count}개 컨테이너의 금액을 정리했어요.`);}catch(e){console.error(e);show(e.message||'엑셀 변환에 실패했습니다.',true);}finally{button.disabled=!selected;}});
}
