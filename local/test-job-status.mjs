import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import * as matcher from './resume-matcher.mjs';
const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/\ninit\(\);\s*$/,'');
function fixture(){
 const nodes=new Map();
 const document={
  querySelector(selector){
   if(!nodes.has(selector)){
    const classes=new Set();
    nodes.set(selector,{
     textContent:'',
     querySelector:()=>null,
     classList:{toggle(c,on){if(on)classes.add(c);else classes.delete(c);},contains:c=>classes.has(c)}
    });
   }
   return nodes.get(selector);
  },
  querySelectorAll:()=>[]
 };
 const context=vm.createContext({...matcher,document,structuredClone,console,setInterval:()=>0});
 vm.runInContext(source,context);
 return {nodes,run:code=>vm.runInContext(code,context)};
}
test('Плашка и остановка видны только владельцу генерации, включая поздние ответы',()=>{
 const f=fixture();f.run("selected='s1';activeJob={studentId:'s1',kind:'resume'};showJob('В работе',false,'s1');");
 assert.equal(f.nodes.get('#jobStatus').textContent,'В работе');assert.equal(f.nodes.get('#cancel').classList.contains('hidden'),false);
 f.run("selected='s2';renderJobStatus();showJob('Поздний ответ',false,'s1');");
 assert.equal(f.nodes.get('#jobStatus').classList.contains('hidden'),true);assert.equal(f.nodes.get('#cancel').classList.contains('hidden'),true);
 f.run("selected='s1';renderJobStatus();");assert.equal(f.nodes.get('#jobStatus').textContent,'Поздний ответ');
});
test('Завершение и ошибка остаются у своего ученика; восстановленное задание тоже имеет владельца',()=>{
 const f=fixture();f.run("selected='s2';activeJob={studentId:'s1',kind:'legend'};renderJobStatus();");assert.equal(f.nodes.get('#jobStatus').classList.contains('hidden'),true);
 f.run("showJob('Ошибка',true,'s1');activeJob=null;selected='s1';renderJobStatus();");assert.equal(f.nodes.get('#jobStatus').classList.contains('error'),true);assert.equal(f.nodes.get('#cancel').classList.contains('hidden'),true);
 f.run("selected='s2';renderJobStatus();");assert.equal(f.nodes.get('#jobStatus').textContent,'');assert.equal(f.nodes.get('#jobStatus').classList.contains('hidden'),true);
});

test('При параллельной генерации статус и отмена относятся к выбранной анкете',()=>{
 const f=fixture();
 f.run(`
  generationBatch={running:true,tasks:[
   {studentId:'s1',phase:'generating',job:{id:'resume-1',kind:'resume'}},
   {studentId:'s2',phase:'generating',job:{id:'legend-2',kind:'legend'}},
   {studentId:'s3',phase:'publishing',job:null}
  ]};
  selected='s1';
  showJob('Готовим резюме',false,'s1');
  showJob('Готовим легенду',false,'s2');
  showJob('Публикуем карту',false,'s3');
 `);
 const status=f.nodes.get('#jobStatus'),cancel=f.nodes.get('#cancel');
 assert.equal(status.textContent,'Готовим резюме');
 assert.equal(cancel.classList.contains('hidden'),false);
 assert.equal(cancel.disabled,false);

 f.run("selected='s2';renderJobStatus();showJob('Поздний ответ',false,'s1');");
 assert.equal(status.textContent,'Готовим легенду');
 assert.equal(cancel.classList.contains('hidden'),false);
 assert.equal(cancel.disabled,false);

 f.run("selected='s3';renderJobStatus();");
 assert.equal(status.textContent,'Публикуем карту');
 assert.equal(cancel.disabled,true);

 f.run("selected='s4';renderJobStatus();");
 assert.equal(status.classList.contains('hidden'),true);
 assert.equal(cancel.classList.contains('hidden'),true);
});

test('Загрузка мэтчера отбрасывается при переходе к другой вкладке или анкете',async()=>{
 for(const navigate of ["resultView='legend'","selected='s2'"]){
  const f=fixture();
  f.run(`
   students=[{id:'s1'},{id:'s2'}];selected='s1';resultView='matcher';
   renderReadiness=()=>{};
   renderMatcher=()=>{throw new Error('Вкладка мэтча не должна перерисовываться');};
   let completeUpload;
   api=()=>new Promise(resolve=>{completeUpload=resolve;});
   const loading=loadMatcherFile({name:'resume.pdf',size:100});
   ${navigate};renderResultMode();
   completeUpload({text:'Резюме первого ученика',pages:1});
  `);
  await f.run('loading');
  assert.equal(f.run('matcherState.source'),'auto');
  assert.equal(f.run('matcherUpload'),null);
 }
});

test('Поздний результат мэтчера не перезаписывает новый файл и ручной текст',async()=>{
 const f=fixture();
 f.run(`
  selected='s1';resultView='matcher';let paints=0;
  renderMatcher=()=>{paints++;};toast=()=>{};
  const pending=new Map();
  api=(_,options)=>new Promise(resolve=>pending.set(options.body.name,resolve));
  const first=loadMatcherFile({name:'first.pdf',size:100});
  const second=loadMatcherFile({name:'second.pdf',size:100});
  pending.get('second.pdf')({text:'Второй файл',pages:1});
 `);
 await f.run('second');
 f.run("pending.get('first.pdf')({text:'Первый файл',pages:1});");
 await f.run('first');
 assert.equal(f.run('matcherState.text'),'Второй файл');

 f.run(`
  const third=loadMatcherFile({name:'third.pdf',size:100});
  setMatcherSource('custom','Ручная правка');
  pending.get('third.pdf')({text:'Третий файл',pages:1});
 `);
 await f.run('third');
 assert.equal(f.run('matcherState.text'),'Ручная правка');
 assert.equal(f.run('paints'),1);
});

test('У аналитика сохраняется мэтч навыков, а внешний файл проверяется по своей должности',()=>{
 const f=fixture();
 f.run(`
  students=[{id:'s1',title:'Аналитик 1С',result:{resume_text:'СКД'}}];selected='s1';
  $('#matcherText').value='СКД';
  updateMatcherResults();
 `);
 assert.doesNotMatch(f.nodes.get('#matcherResults').innerHTML,/Чек-лист/);
 assert.match(f.nodes.get('#matcherResults').innerHTML,/Навыки: совпало 1 из/);
 assert.match(f.nodes.get('#matcherResults').innerHTML,/<progress class="matcher-bar" max="100" value="13"/);

 f.run(`
  setMatcherSource('file','Программист 1С\\nСКД','external.pdf');
  $('#matcherText').value=matcherState.text;
  updateMatcherResults();
 `);
 assert.match(f.nodes.get('#matcherResults').innerHTML,/Чек-лист hh.ru/);
});
