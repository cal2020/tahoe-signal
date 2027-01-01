// Official Caltrans document encodings: CSV may quote commas, quotes and
// newlines; TXT uses the publisher's high-byte separator. A malformed row
// cannot silently disappear from an otherwise successful station inventory.
function csvRows(input){
 const s=input.replace(/^\uFEFF/,''),rows=[];
 let row=[],field='',state='start';
 function fieldEnd(){row.push(field);field='';state='start'}
 function rowEnd(){fieldEnd();rows.push(row);row=[]}
 for(let i=0;i<s.length;i++){
  const c=s[i];
  if(state==='quoted'){
   if(c==='"'){if(s[i+1]==='"'){field+='"';i++}else state='closed'}else field+=c;
  }else if(c===',')fieldEnd();
  else if(c==='\n'||c==='\r'){if(c==='\r'){if(s[i+1]!=='\n')throw Error('Invalid RWIS CSV newline');i++}rowEnd()}
  else if(state==='closed')throw Error('Invalid RWIS CSV quote ending');
  else if(c==='"'){if(state!=='start')throw Error('Invalid RWIS CSV quote');state='quoted'}
  else{field+=c;state='plain'}
  if(rows.length>1000||row.length>1000)throw Error('RWIS listing exceeds bounds');
 }
 if(state==='quoted')throw Error('Unterminated RWIS CSV quote');
 if(row.length||state!=='start')rowEnd();
 return rows;
}
export function readRwisDelimited(text,required,txt=false){
 const raw=String(text).replace(/^\uFEFF/,'');
 if(raw.length>2*1024*1024)throw Error('RWIS listing exceeds bounds');
 const matrix=txt?raw.replace(/(?:\r?\n)+$/,'').split(/\r?\n/).map(s=>s.split(/[\u00ff\ufffd]/)):csvRows(raw);
 const [header,...rows]=matrix,keys=header?.map(s=>s.trim());
 if(!keys||new Set(keys).size!==keys.length||!required.every(k=>keys.includes(k))||!rows.length||rows.length>1000||keys.length>1000)throw Error('Invalid RWIS listing header or count');
 if(rows.some(row=>row.length!==keys.length))throw Error('Incomplete or extra RWIS listing row');
 return rows.map(row=>Object.fromEntries(keys.map((k,i)=>[k,row[i].trim()])));
}
