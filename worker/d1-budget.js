// One counter is shared by every phase of a monitor invocation. Statements in
// a D1 batch are unwrapped so the whole atomic batch costs exactly one call.
export function budgetD1(db,limit=40){
 if(db.__d1Budget)return db;
 const budget={used:0,limit,rowsRead:0,rowsWritten:0,measured:true},original=new WeakMap();
 const charge=()=>{if(budget.used>=budget.limit)throw Error('D1 invocation work budget exhausted');budget.used++};
 const observe=value=>{for(const result of Array.isArray(value)?value:[value]){const meta=result?.meta;if(!Number.isFinite(meta?.rows_read)||!Number.isFinite(meta?.rows_written)){budget.measured=false;continue}budget.rowsRead+=meta.rows_read;budget.rowsWritten+=meta.rows_written}return value};
 const measure=async operation=>{try{return observe(await operation())}catch(error){budget.measured=false;throw error}};
 const wrap=statement=>{const result={};original.set(result,statement);result.bind=(...args)=>wrap(statement.bind(...args));for(const method of ['run','first','all','raw'])if(typeof statement[method]==='function')result[method]=async(...args)=>{charge();if(method==='first'&&typeof statement.all==='function'){const data=await measure(()=>statement.all()),row=data.results?.[0]||null;return args.length?row?.[args[0]]??null:row}return measure(()=>statement[method](...args))};return result};
 return {__d1Budget:budget,prepare:query=>wrap(db.prepare(query)),batch:async statements=>{charge();return measure(()=>db.batch(statements.map(s=>original.get(s)||s)))},...(typeof db.exec==='function'?{exec:async query=>{charge();return measure(()=>db.exec(query))}}:{})};
}
export function d1Remaining(db){return db.__d1Budget?db.__d1Budget.limit-db.__d1Budget.used:Infinity}
export function d1CanSpend(db,calls,reserve=0){return d1Remaining(db)>=calls+reserve}
