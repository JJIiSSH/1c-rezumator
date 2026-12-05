import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import {inputSignature,legendSignature} from './engine.mjs';
import {same,studentChanges} from './state-sync.mjs';
import {batchLegendEligible,batchResumeEligible,batchPackageStage,hasCandidateData,studentsMissingPackage,studentsMissingResume,studentsWithoutReadyLegend,studentsWithoutReadyResume,notionEntryPreventsDuplicate,studentsPendingNotion} from './batch-operations.mjs';

const student=(id,extra={})=>({id,jobs:[],name:'Ученик '+id,result:null,...extra});

test('Массовая генерация выбирает только заполненные анкеты без резюме',()=>{
 const blank={id:'blank',jobs:[],name:'',telegram:'',resume:'',project:'',tasks:'',complex:''};
 const existing=student('ready',{result:{resume_text:'Готовое резюме'}});
 const missing=student('missing');
 assert.equal(hasCandidateData(blank),false);
 assert.deepEqual(studentsMissingResume([blank,existing,missing]).map(s=>s.id),['missing']);
});

test('Генерация без галочки включает прежние черновики и пропускает отмеченных готовыми',()=>{
 const students=[
  student('draft',{resumeReady:false,result:{resume_text:'Старый черновик'}}),
  student('missing',{resumeReady:false}),
  student('ready',{resumeReady:true,result:{resume_text:'Проверенное резюме'}}),
  student('empty',{name:'',telegram:'',resume:'',project:'',tasks:'',complex:''})
 ];
 assert.deepEqual(studentsWithoutReadyResume(students).map(s=>s.id),['draft','missing']);
 assert.deepEqual(studentsMissingResume(students).map(s=>s.id),['missing']);
 students[0].resumeReady=true;
 assert.equal(batchResumeEligible(students[0],'not_ready'),false);
 assert.equal(batchResumeEligible(students[0],'missing'),false);
});

test('Массовый экспорт Notion пропускает существующие и неопределённые страницы',()=>{
 const students=[student('new',{result:{resume_text:'Новое'}}),student('done',{result:{resume_text:'Есть'}}),student('uncertain',{result:{resume_text:'Неясно'}}),student('error',{result:{resume_text:'Повторить'}}),student('empty')];
 const entries={done:{pageId:'page-1',status:'done'},uncertain:{status:'uncertain'},error:{status:'error'}};
 assert.equal(notionEntryPreventsDuplicate(entries.done),true);
 assert.equal(notionEntryPreventsDuplicate(entries.uncertain),true);
 assert.equal(notionEntryPreventsDuplicate(entries.error),false);
 assert.deepEqual(studentsPendingNotion(students,entries).map(s=>s.id),['new','error']);
});

test('Комплект достраивает отсутствующие тексты независимо от галочек готовности',()=>{
 const blank=student('blank',{name:''});
 const onlyResume=student('only-resume',{result:{resume_text:'Резюме'},legendReady:true});
 const onlyLegend=student('only-legend',{legend:{legend_text:'Рассказ'}});
 const full=student('full',{result:{resume_text:'Резюме'},legend:{legend_text:'Рассказ'},legendReady:false});
 assert.deepEqual(studentsMissingPackage([blank,onlyResume,full,onlyLegend]).map(s=>s.id),['only-resume','only-legend']);
 assert.equal(batchPackageStage(onlyResume),'legend');
 assert.equal(batchPackageStage(onlyLegend),'resume');
 assert.equal(batchPackageStage(full),null);
});

test('Очередь легенд требует резюме, включает старые легенды без галочки и пропускает готовые',async()=>{
 const {studentsWithoutReadyLegend,batchLegendEligible}=await import('./batch-operations.mjs');
 const values=[student('no-resume'),student('blank',{result:{resume_text:'  '}}),student('new',{result:{resume_text:'Резюме'}}),student('old',{result:{resume_text:'Резюме'},legend:{legend_text:'Прежняя легенда'},legendReady:false}),student('ready',{result:{resume_text:'Резюме'},legendReady:true})];
 assert.deepEqual(studentsWithoutReadyLegend(values).map(s=>s.id),['new','old']);
 assert.equal(batchLegendEligible(null),false);values[3].legendReady=true;assert.equal(batchLegendEligible(values[3]),false);
});

test('Генерация публикует карту только после подтверждённой легенды в Notion',async()=>{
 const source=await readFile(new URL('./public/app.js',import.meta.url),'utf8');
 const functions=source.slice(source.indexOf('async function publishGeneratedLegendMap('),source.indexOf('async function startNotionBatch('));
 for(const scenario of ['done','notion_error','map_error','map_start_error']){
  const calls=[],messages=[],noop=()=>{},url='https://excalidraw.com/#json=scene-id,AAAAAAAAAAAAAAAAAAAAAA';let mapPolls=0;
  const context={autoNotionStudentId:null,notionEntries:{},notionContainer:null,notionWorkspaceName:'',legendMapEntries:{},renderNotion:noop,renderLegendMap:noop,showJob:(text,error,id)=>messages.push({text,id}),delay:async()=>{},safeLegendMapUrl:url=>url?.startsWith('https://excalidraw.com/#json=')?url:null,
   waitNotionEntry:async id=>{calls.push('notion:confirmed:'+id);return {status:scenario==='notion_error'?'update_error':'done',message:'Notion недоступен'};},
   api:async(route,options)=>{
    calls.push(route+':'+(options?.method||'GET'));
    if(route==='/api/notion/status')return {busy:false,entries:{},workspace:{name:'Test'}};
    if(options?.body)assert.equal(JSON.parse(options.body).studentId,'target');
    if(route==='/api/notion/legend')return {status:'updating'};
    if(options?.method==='POST'){
     if(scenario==='map_start_error')throw Error('Excalidraw занят');
     return {status:'running',studentId:'target',pageId:'page'};
    }
    mapPolls++;return {entries:{target:{status:mapPolls===1?'running':scenario==='map_error'?'error':'done',pageId:'page',url,message:'Карта не создана'}}};
   }};
  vm.createContext(context);
  if(scenario==='done'){
   await vm.runInContext(functions+'\npublishGeneratedLegend("target")',context);
   assert.equal(context.legendMapEntries.target.status,'done');assert.equal(context.legendMapEntries.target.url,url);
   assert.deepEqual(calls,['/api/notion/status:GET','/api/notion/legend:POST','notion:confirmed:target','/api/legend/maps:POST','/api/legend/maps:GET','/api/legend/maps:GET']);
  }else{
   await assert.rejects(vm.runInContext(functions+'\npublishGeneratedLegend("target")',context),error=>scenario==='notion_error'?error.message==='Notion недоступен'&&!error.stage:error.stage==='map');
   if(scenario==='notion_error')assert.equal(calls.some(c=>c.includes('/api/legend/maps')),false);
  }
  assert.equal(context.autoNotionStudentId,null);assert.ok(messages.every(m=>m.id==='target'));
 }
});

async function batchHarness(values){
 const source=await readFile(new URL('./public/app.js',import.meta.url),'utf8');
 const scheduler=source.slice(source.indexOf('function saveGenerationBatch(){'),source.indexOf('const delay=ms=>'));
 const jobs=new Map(),starts=[],cancellations=[],publications=[],timers=[];
 const noop=()=>{},elements=new Map(),storage=new Map();
 const ctx={
  students:structuredClone(values),savedStudents:structuredClone(values),generationLimit:3,
  activeJob:null,generationBatch:null,notionBatch:null,generationStarting:false,saving:false,
  generationSettings:{provider:'openai'},currentRulesVersion:'',currentLegendRulesVersion:'',
  batchSaveQueue:Promise.resolve(),batchPublicationQueue:Promise.resolve(),notionEntries:{},
  batchLegendEligible,batchResumeEligible,batchPackageStage,studentsMissingPackage,studentsMissingResume,
  studentsWithoutReadyLegend,studentsWithoutReadyResume,studentsPendingNotion,studentChanges,
  structuredClone,signature:inputSignature,legendSignature,same,crypto:{randomUUID},
  providerName:()=> 'ChatGPT',showJob:noop,toast:noop,renderReadiness:noop,renderStudents:noop,
  renderResult:noop,renderNotion:noop,renderJobStatus:noop,replaceLocalState:next=>{ctx.students=next;},
  current:()=>ctx.students[0],sessionStorage:{getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,value),removeItem:key=>storage.delete(key)},
  $:name=>{if(!elements.has(name))elements.set(name,{classList:{toggle:noop,add:noop,remove:noop}});return elements.get(name);},
  delay:async()=>{},scheduleSave:noop,
  save:async()=>{ctx.savedStudents=structuredClone(ctx.students);},
  setTimeout:(fn)=>{timers.push(fn);return timers.length;},clearTimeout:noop,
  publishGeneratedLegend:async id=>{publications.push(id);},
  api:async(url,options)=>{
   if(url==='/api/state')return structuredClone(ctx.savedStudents);
   if(url==='/api/state/changes'){
    for(const {id,fields} of JSON.parse(options.body)){
     const saved=ctx.savedStudents.find(item=>item.id===id);
     for(const [field,{value}] of Object.entries(fields))saved[field]=value;
    }
    return {students:structuredClone(ctx.savedStudents),conflicts:[]};
   }
   if(url==='/api/generate'||url==='/api/legend/generate'){
    const input=JSON.parse(options.body),kind=url.includes('legend')?'legend':'resume';
    const job={id:kind+'-'+input.id,kind,studentId:input.id,status:'running'};
    starts.push({kind,input});jobs.set(job.id,job);
    return job;
   }
   const id=url.split('/').at(-1),job=jobs.get(id);
   assert(job,'Unexpected API request: '+url);
   if(options?.method==='DELETE'){cancellations.push(id);job.status='cancelled';}
   return job;
  }
 };
 vm.createContext(ctx);
 vm.runInContext(scheduler,ctx);
 async function tick(){
  const scheduled=timers.splice(0);
  for(const fn of scheduled)fn();
  await new Promise(resolve=>setImmediate(resolve));
 }
 return {ctx,jobs,starts,cancellations,publications,tick,timers};
}

test('Комплект запускает до трёх разных учеников и передаёт сохранённое резюме в легенду',async()=>{
 const {ctx,jobs,starts,publications,tick}=await batchHarness([
  student('a'),student('b',{result:{resume_text:'Ручное резюме Б'}}),student('c'),student('d'),
  student('done',{result:{resume_text:'Есть'},legend:{legend_text:'Есть'}})
 ]);
 await ctx.startGenerationBatch('missing','package');
 assert.deepEqual(starts.map(({kind,input})=>[kind,input.id]),[['resume','a'],['legend','b'],['resume','c']]);
 assert.equal(starts[1].input.result.resume_text,'Ручное резюме Б');
 Object.assign(jobs.get('resume-a'),{status:'done',result:{resume_text:'Сохранённое резюме А'}});
 await tick();
 assert.equal(starts[3]?.input.result.resume_text,'Сохранённое резюме А');
 assert.equal(starts[3]?.kind,'legend');
 assert.equal(ctx.savedStudents[0].result.resume_text,'Сохранённое резюме А');
 assert.equal(starts.some(({input})=>input.id==='d'),false);
 Object.assign(jobs.get('legend-b'),{status:'done',result:{legend_text:'Рассказ Б'}});
 await tick();
 assert.deepEqual(publications,['b']);
 assert.equal(ctx.savedStudents[1].legendReady,true);
 assert.equal(starts[4]?.input.id,'d');
 assert.equal(starts.some(({input})=>input.id==='done'),false);
});

test('Остановка очереди отменяет все активные задания и сохраняет предыдущий результат',async()=>{
 const original={resume_text:'Ручной текст'};
 const {ctx,starts,cancellations,tick}=await batchHarness([student('a',{result:original}),student('b'),student('c'),student('d')]);
 await ctx.startGenerationBatch('not_ready','resume');
 await ctx.stopGenerationBatch();
 await tick();
 assert.deepEqual(cancellations.toSorted(),['resume-a','resume-b','resume-c']);
 assert.equal(starts.length,3);
 assert.equal(ctx.generationBatch.running,false);
 assert.deepEqual(ctx.savedStudents[0].result,original);
});

test('При ограничении модели очередь сохраняет готовые результаты и перестаёт запускать новых учеников',async()=>{
 const {ctx,jobs,starts,tick}=await batchHarness([student('a'),student('b'),student('c'),student('d')]);
 await ctx.startGenerationBatch();
 Object.assign(jobs.get('resume-a'),{status:'error',errorCode:'GENERATION_RATE_LIMIT',message:'Лимит частоты'});
 Object.assign(jobs.get('resume-b'),{status:'done',result:{resume_text:'Готовое Б'}});
 Object.assign(jobs.get('resume-c'),{status:'done',result:{resume_text:'Готовое В'}});
 await tick();
 assert.equal(ctx.generationBatch.running,false);
 assert.equal(ctx.generationBatch.completed,2);
 assert.equal(ctx.generationBatch.failed,1);
 assert.equal(ctx.savedStudents[1].result.resume_text,'Готовое Б');
 assert.equal(ctx.savedStudents[2].result.resume_text,'Готовое В');
 assert.equal(starts.length,3);
 assert.match(ctx.generationBatch.message,/Лимит частоты/);
});


test('Публикации идут последовательно, пока освободившиеся места занимают следующие ученики',async()=>{
 const {ctx,jobs,starts,tick}=await batchHarness(['a','b','c','d','e'].map(id=>student(id,{result:{resume_text:'Готовое резюме'}})));
 const publicationStarts=[];
 let finishFirstPublication;
 const firstPublication=new Promise(resolve=>{finishFirstPublication=resolve;});
 ctx.publishGeneratedLegend=async id=>{
  publicationStarts.push(id);
  if(id==='a')await firstPublication;
 };
 await ctx.startGenerationBatch('missing','package');
 for(const id of ['a','b'])Object.assign(jobs.get('legend-'+id),{status:'done',result:{legend_text:'Легенда '+id}});
 await tick();
 assert.deepEqual(publicationStarts,['a']);
 assert.deepEqual(starts.map(({input})=>input.id),['a','b','c','d','e']);
 finishFirstPublication();
 await tick();
 assert.deepEqual(publicationStarts,['a','b']);
 assert.equal(ctx.generationBatch.completed,2);
});

test('Перезагрузка вкладки продолжает опрос заданий без повторного запуска',async()=>{
 const {ctx,jobs,starts,tick,timers}=await batchHarness(['a','b','c','d'].map(id=>student(id)));
 await ctx.startGenerationBatch();
 timers.length=0;
 ctx.generationBatch=null;
 Object.assign(jobs.get('resume-b'),{status:'done',result:{resume_text:'Готовое Б'}});
 ctx.restoreGenerationJobs();
 await tick();
 assert.deepEqual(starts.map(({input})=>input.id),['a','b','c','d']);
 assert.equal(ctx.savedStudents[1].result.resume_text,'Готовое Б');
 assert.equal(ctx.generationBatch.completed,1);
});
