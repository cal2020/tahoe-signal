import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import vm from 'node:vm';

const html=readFileSync('app.html','utf8'),code=html.slice(html.indexOf('const parkingRules='),html.indexOf('// Plan a day. Days are Pacific'));
const {parkingRules,parkingFor}=vm.runInNewContext(code+';({parkingRules,parkingFor})');

// Objects from another vm context have their own prototypes, so compare plain copies.
const plain=value=>JSON.parse(JSON.stringify(value));
const ask=(area,base,day,people=2)=>plain(parkingFor(area,base,day,people));

// Everything below is typed again from the resort facts, not copied from the block.
const lodges=[
  // area, lodge, December 24, December 25, December 26
  ['heavenly','ca','reserve','open','reserve'],
  ['heavenly','stage','open','open','open'],
  ['heavenly','boulder','open','open','open'],
  ['heavenly','village','paid','paid','paid'],
  // Kirkwood's date list skips December 25, but its page also counts holidays as peak days.
  ['kirkwood','village','reserve','check','reserve'],
  ['kirkwood','timber','reserve','check','reserve'],
  ['palisades','valley','reserve','reserve','reserve'],
  ['palisades','alpine','reserve','reserve','reserve'],
  ['alpine','valley','reserve','reserve','reserve'],
  ['alpine','alpine','reserve','reserve','reserve'],
  ['northstar','village','reserve','reserve','reserve'],
  ['northstar','ritz','check','check','check'],
  ['rose','main','open','open','open'],
  ['rose','winters','open','open','open'],
];
const everyDayState={'heavenly stage':'open','heavenly boulder':'open','heavenly village':'paid','northstar ritz':'check','rose main':'open','rose winters':'open'};
const dated=lodges.filter(([area,base])=>!everyDayState[`${area} ${base}`]);

const palisades={
  last:'2027-04-11',dayAfter:'2027-04-12',until:'1:00 PM',price:30,
  label:'parkpalisadestahoe.com',url:'https://www.parkpalisadestahoe.com/',
  source:'https://www.palisadestahoe.com/mountain-information/parking-and-road-conditions/parking-program',
};
const facts={
  heavenly:{
    last:'2027-04-04',dayAfter:'2027-04-05',until:'11:30 AM',price:20,
    label:'ParkHeavenly.com',url:'https://www.parkheavenly.com/',
    source:'https://www.skiheavenly.com/explore-the-resort/about-the-resort/getting-here-and-parking.aspx',
  },
  kirkwood:{
    last:'2027-04-30',dayAfter:'2027-05-01',until:'11:30 AM',price:20,
    label:'ParkKirkwood.com',url:'https://www.parkkirkwood.com/',
    source:'https://www.kirkwood.com/explore-the-resort/about-the-resort/getting-here',
  },
  palisades,
  alpine:palisades,
  northstar:{
    // The page gives both 11:30 AM and 1 PM. Only the later one is safe for a driver.
    last:'2027-04-11',dayAfter:'2027-04-12',until:'1:00 PM',price:20,
    label:'parknorthstar.com',url:'https://www.parknorthstar.com/',
    source:'https://www.northstarcalifornia.com/explore-the-resort/about-the-resort/getting-here.aspx',
  },
  rose:{source:'https://skirose.com/snow_report/snow-report'},
};

// Dates the resorts print, typed day by day without ranges.
const palisadesPrinted={
  '2026-12':'5 6 12 13 19 20 21 22 23 24 25 26 27 28 29 30 31',
  '2027-01':'1 2 3 9 10 16 17 18 23 24 30 31',
  '2027-02':'6 7 13 14 15 16 17 18 19 20 21 27 28',
  '2027-03':'6 7 13 14 20 21 27 28',
  '2027-04':'3 4 10 11',
};
const printed={
  heavenly:{
    '2026-12':'12 13 19 20 21 22 23 24 26 27 28 29 30 31',
    '2027-01':'1 2 3 9 10 16 17 18 23 24 30 31',
    '2027-02':'6 7 13 14 15 19 20 21 27 28',
    '2027-03':'6 7 13 14 20 21 27 28',
    '2027-04':'3 4',
  },
  kirkwood:{ // besides every Saturday and Sunday
    '2026-12':'21 22 23 24 26 27 28 29 30 31',
    '2027-01':'1 2 3 18',
    '2027-02':'15 19',
  },
  palisades:palisadesPrinted,
  alpine:palisadesPrinted,
  northstar:{
    '2026-12':'12 13 19 20 21 22 23 24 25 26 27 28 29 30 31',
    '2027-01':'1 2 3 9 10 16 17 18 23 24 30 31',
    '2027-02':'6 7 13 14 15 16 17 18 19 20 21 27 28',
    '2027-03':'6 7 13 14 20 21 27 28',
    '2027-04':'3 4 10 11',
  },
};
// All reservation days. Only Kirkwood differs from its printed dates, because of the weekend rule.
const reserved={
  ...printed,
  kirkwood:{
    '2026-12':'5 6 12 13 19 20 21 22 23 24 26 27 28 29 30 31',
    '2027-01':'1 2 3 9 10 16 17 18 23 24 30 31',
    '2027-02':'6 7 13 14 15 19 20 21 27 28',
    '2027-03':'6 7 13 14 20 21 27 28',
    '2027-04':'3 4 10 11 17 18 24 25',
  },
};
const needsReservation=(area,day)=>(reserved[area][day.slice(0,7)]??'').split(' ').includes(String(Number(day.slice(8))));

const allDays=[];
for(let time=Date.UTC(2026,10,1);time<=Date.UTC(2027,5,30);time+=864e5)allDays.push(new Date(time).toISOString().slice(0,10));

const malformed=['','2026-13-40',null,'2027-02-30',undefined,'2027-02-29','2026-12-00','2027-1-02','2026-12-26 ',' 2026-12-26','2026-12-26T09:00','12/26/2026','today',20261226,NaN,{},[],['2026-12-26']];

test('the data has exactly the lodges in the facts',()=>{
  const inData=Object.entries(parkingRules).flatMap(([area,resort])=>Object.keys(resort.lodges).map(base=>`${area} ${base}`));
  assert.deepEqual(inData.sort(),lodges.map(([area,base])=>`${area} ${base}`).sort());
});

test('December 24, 25 and 26 are right at every lodge of every resort',()=>{
  for(const [area,base,...states] of lodges)for(const people of [2,4]){
    const got=['2026-12-24','2026-12-25','2026-12-26'].map(day=>ask(area,base,day,people).state);
    assert.deepEqual(got,states,`${area} ${base} with ${people} people`);
  }
});

test('ordinary weekdays need no reservation and weekends do',()=>{
  for(const [area,base] of dated){
    const got=['2027-03-05','2027-03-06','2027-03-07','2027-03-08'].map(day=>ask(area,base,day).state);
    assert.deepEqual(got,['open','reserve','reserve','open'],`${area} ${base}, Friday to Monday`);
  }
  const midweekHoliday=dated.map(([area,base])=>[area,ask(area,base,'2027-02-17').state]);
  for(const [area,state] of midweekHoliday)assert.equal(state,area==='heavenly'||area==='kirkwood'?'open':'reserve',`${area} on Wednesday of holiday week`);
});

test('3 people pay and 4 people do not, but both must reserve',()=>{
  for(const [area,base] of dated){
    const three=ask(area,base,'2026-12-26',3),four=ask(area,base,'2026-12-26',4);
    assert.deepEqual([three.state,four.state],['reserve','reserve'],`${area} ${base}`);
    assert.deepEqual([three.price,four.price],[facts[area].price,0],`${area} ${base}`);
    assert.match(three.text,new RegExp(`\\$${facts[area].price}\\b`));
    assert.match(four.text,/free .*4 or more people/);
    assert.doesNotMatch(four.text,/\$/);
    for(const people of [1,2])assert.deepEqual(ask(area,base,'2026-12-26',people),three);
    for(const people of [5,12])assert.deepEqual(ask(area,base,'2026-12-26',people),four);
    assert.deepEqual(ask(area,base,'2027-03-09',3),ask(area,base,'2027-03-09',4),'group size does not matter on a free day');
  }
});

test('a missing or odd group size is never told that parking is free',()=>{
  for(const [area,base] of dated)for(const people of [undefined,null,0,-1,NaN,'','many']){
    assert.deepEqual(plain(parkingFor(area,base,'2026-12-26',people)),ask(area,base,'2026-12-26',3),`${area} ${base} with ${people}`);
  }
});

test('the first and last listed days have a rule and the days outside do not',()=>{
  const firstDay={heavenly:'open',kirkwood:'reserve',palisades:'reserve',alpine:'reserve',northstar:'open'};
  const lastDay={heavenly:'reserve',kirkwood:'open',palisades:'reserve',alpine:'reserve',northstar:'reserve'};
  for(const [area,base] of dated){
    const got=['2026-12-04','2026-12-05',facts[area].last,facts[area].dayAfter].map(day=>ask(area,base,day).state);
    assert.deepEqual(got,['check',firstDay[area],lastDay[area],'check'],`${area} ${base}`);
  }
  assert.deepEqual(['2026-12-11','2026-12-12','2026-12-13','2026-12-14'].map(day=>ask('heavenly','ca',day).state),['open','reserve','reserve','open']);
  assert.deepEqual(['2027-04-24','2027-04-25','2027-04-26'].map(day=>ask('kirkwood','timber',day).state),['reserve','reserve','open']);
});

test('a malformed day asks the driver to check, unless the rule is the same every day',()=>{
  for(const day of malformed)for(const [area,base] of lodges){
    const got=ask(area,base,day),name=`${area} ${base} on ${JSON.stringify(day)}`;
    assert.equal(got.state,everyDayState[`${area} ${base}`]??'check',name);
    if(got.state==='check')assert.deepEqual([got.badge,got.until,got.price,got.booking],['Check first',null,null,null],name);
  }
});

test('an unknown area or lodge gives null',()=>{
  const unknown=[['sugarbowl','main'],['heavenly','alpine'],['palisades','village'],['rose','valley'],['Heavenly','ca'],['heavenly',''],['heavenly',undefined],['',''],[null,null],[undefined,undefined],['constructor','name'],['__proto__','toString'],['heavenly','constructor'],['heavenly','__proto__']];
  for(const [area,base] of unknown)for(const day of ['2026-12-26',''])assert.equal(parkingFor(area,base,day,2),null,`${area} ${base}`);
});

test('every printed date list matches the list typed here',()=>{
  const expand=text=>text.split(' ').flatMap(span=>{
    const [,from,to=from]=/^(\d{1,2})(?:-(\d{1,2}))?$/.exec(span)??assert.fail(`unreadable dates: ${text}`);
    assert.ok(Number(from)<=Number(to),`dates run backwards: ${text}`);
    return Array.from({length:to-from+1},(_,i)=>Number(from)+i);
  }).join(' ');
  const inData=Object.fromEntries(Object.entries(parkingRules).filter(([,resort])=>resort.dates).map(([area,resort])=>
    [area,Object.fromEntries(Object.entries(resort.dates).map(([month,text])=>[month,expand(text)]))]));
  assert.deepEqual(plain(inData),printed);
});

test('the state is right on every day from November to June',()=>{
  for(const [area,base] of lodges)for(const day of allDays){
    const listed=day>='2026-12-05'&&day<=facts[area].last;
    const expected=day>'2027-05-31'?'check':everyDayState[`${area} ${base}`]??(!listed?'check':area==='kirkwood'&&day==='2026-12-25'?'check':needsReservation(area,day)?'reserve':'open');
    assert.equal(ask(area,base,day).state,expected,`${area} ${base} on ${day}`);
  }
});

test('every answer has the agreed fields, and only a reservation day has a time and a booking link',()=>{
  const badges={open:'No reservation',reserve:'Reserve first',paid:'Paid',check:'Check first'};
  for(const [area,base] of lodges)for(const day of [...allDays,...malformed])for(const people of [2,4]){
    const got=ask(area,base,day,people),fact=facts[area],name=`${area} ${base} on ${day}`;
    assert.deepEqual(Object.keys(got),['state','badge','text','details','until','price','booking','source','checked'],name);
    assert.equal(got.badge,badges[got.state],name);
    assert.equal(got.until,got.state==='reserve'?fact.until:null,name);
    assert.deepEqual(got.booking,got.state==='reserve'?{label:fact.label,url:fact.url}:null,name);
    assert.equal(got.price,{open:0,paid:null,check:null,reserve:people===4?0:fact.price}[got.state],name);
    assert.deepEqual([got.source,got.checked],[fact.source,'2026-12-24'],name);
  }
});

test('every sentence is short and plain, and the first one says what to do',()=>{
  const sentences=text=>text.split(/(?<=\.)\s+/);
  for(const [area,base] of lodges)for(const day of [...allDays,''])for(const people of [2,4]){
    const {state,text,details,until,booking}=ask(area,base,day,people);
    assert.match(text,/^(Reserve|Use|Check|Ask|Just show up|Come early)\b/,text);
    assert.ok(sentences(text).length<=2,text);
    assert.equal(new Set(details).size,details.length,'no repeated detail');
    for(const detail of details)assert.equal(sentences(detail).length,1,detail);
    for(const sentence of [...sentences(text),...details]){
      assert.match(sentence,/^[A-Z][ -~]*[^ .]\.$/,sentence);
      assert.doesNotMatch(sentence,/!|--| - |\+|guarante|undefined|null|NaN|\bobject\b/i,sentence);
      assert.ok(sentence.split(' ').length<=24,`too long: ${sentence}`);
    }
    if(state!=='reserve')continue;
    assert.ok(sentences(text)[0].includes(booking.label)&&sentences(text)[0].endsWith(`arrive before ${until}.`),text);
    assert.ok(details.some(detail=>detail.startsWith(`From ${until} `)),`${area} ${base} says when parking becomes free`);
  }
});

test('the details carry the facts a driver needs at each lodge',()=>{
  const details=(area,base,day,people=2)=>ask(area,base,day,people).details.join(' ');
  const expected=[
    [details('heavenly','ca','2026-12-26'),/Stagecoach Lodge and Boulder Lodge are free every day/,/8 AM that day for a refund/],
    [details('heavenly','ca','2026-12-25'),/December 25 is not a reservation day/],
    [details('heavenly','stage','2026-12-26'),/no street parking/],
    [details('heavenly','boulder','2026-12-26'),/no street parking/,/Kingsbury shuttle links Boulder, Stagecoach/],
    [details('heavenly','village','2026-12-26'),/day parking only/,/not Heavenly/,/Christmas and New Year's Eve.*\$50 a day/,/height limit of 7 ft 11 in, .*tall truck/],
    [details('kirkwood','village','2026-12-26'),/Village lot is .*paid at all times/,/Lower Chair 7.*Kirkwood Inn.*north of Loop Rd.*reservation/,/8 AM that day/],
    [details('kirkwood','village','2027-01-05'),/Village lot is .*paid at all times/],
    [details('kirkwood','timber','2026-12-26'),/Lower Chair 7 is free but still needs a reservation/,/Chair 9 is for drop-off only/,/8 AM that day/],
    [details('kirkwood','timber','2027-01-05'),/Chair 9 is for drop-off only/],
    [details('palisades','valley','2026-12-25'),/only at Olympic Valley.*Alpine Lodge needs its own/,/Tuesdays at noon and 7 PM/,/9 AM/,/\$100 or more/,/Trailers and campers are not allowed/],
    [details('palisades','alpine','2026-12-25'),/only at Alpine Lodge.*Olympic Valley needs its own/],
    [details('palisades','valley','2027-03-09'),/Trailers and campers are not allowed/],
    [details('northstar','village','2026-12-26'),/Castle Peak.*free shuttle/,/1:00 PM.*11:30 AM/,/Preferred lot .*\$50/,/8 AM/],
    [details('northstar','village','2027-03-09'),/Village View is full.*Castle Peak.*free shuttle/,/Preferred lot .*\$25/],
    [details('northstar','ritz','2026-12-26'),/public lots are at The Village/],
  ];
  for(const [text,...patterns] of expected)for(const pattern of patterns)assert.match(text,pattern);
  assert.match(ask('heavenly','stage','2026-12-26').text,/^Come early\. .*limited/);
  assert.match(ask('heavenly','village','2026-12-26').text,/1 Bellamy Ct.*\$1\.25 per 20 minutes, up to \$25 a day, and double on holidays/);
  assert.match(ask('northstar','ritz','2026-12-26').text,/Ritz-Carlton.*valet/);
  assert.match(ask('northstar','village','2026-12-26').text,/^Reserve Village View /);
  assert.match(ask('palisades','valley','2026-12-26',4).text,/carpool/);
  // A free reservation has no refund, and the free lots only matter to people who would pay.
  assert.doesNotMatch(details('heavenly','ca','2026-12-26',4),/refund/);
  assert.doesNotMatch(details('kirkwood','village','2026-12-26',4),/Lower Chair 7/);
  // Part of the Northstar page leaves April open, so every April answer has to say so.
  for(const day of allDays){
    const {state,details}=ask('northstar','village',day);
    assert.equal(details.some(detail=>/April/.test(detail)),day.startsWith('2027-04')&&state!=='check',day);
  }
});

test('changing an answer does not change the next one',()=>{
  for(const [area,base] of lodges){
    const before=ask(area,base,'2026-12-26'),answer=parkingFor(area,base,'2026-12-26',2);
    answer.details.push('changed');
    if(answer.booking)answer.booking.url='changed';
    assert.deepEqual(ask(area,base,'2026-12-26'),before,`${area} ${base}`);
  }
});

test('the time zone of the phone does not matter',()=>{
  const before=process.env.TZ;
  try{
    for(const zone of ['Pacific/Kiritimati','UTC','America/Los_Angeles','Pacific/Pago_Pago']){
      process.env.TZ=zone;
      assert.deepEqual(['2027-03-13','2027-03-14','2027-03-15'].map(day=>ask('kirkwood','village',day).state),['reserve','reserve','open'],zone);
    }
  }finally{
    if(before===undefined)delete process.env.TZ;else process.env.TZ=before;
  }
});

test('the block can be pasted into a page with other scripts',()=>{
  const names=[...code.matchAll(/^(?:const|let|var|class|(?:async )?function\*?)\s+([\w$]+)/gm)].map(([,name])=>name);
  assert.ok(names.includes('parkingRules')&&names.includes('parkingFor'));
  for(const name of names)assert.match(name,/^parking/);
  assert.doesNotMatch(code,/^\s*(import|export)\b|\b(document|window|require|fetch|localStorage)\b|<\/script|<!--/m);
  assert.match(code,/^[\n -~]*$/,'plain characters only');
  // Strict mode turns a forgotten declaration into an error.
  const strict=vm.runInNewContext('"use strict";'+code+';({parkingFor})');
  for(const [area,base] of lodges)for(const day of ['2026-12-25','2026-12-26','2027-04-10',''])assert.deepEqual(plain(strict.parkingFor(area,base,day,2)),ask(area,base,day));
});
