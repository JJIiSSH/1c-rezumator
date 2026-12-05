import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const source=readFileSync(new URL('./public/app.js',import.meta.url),'utf8').replace(/^import .*;\n/gm,'').replace(/\ninit\(\);\s*$/,'');
function fixture(){const nodes=new Map();const document={querySelector(selector){if(!nodes.has(selector)){const classes=new Set();nodes.set(selector,{textContent:'',classList:{toggle(c,on){if(on)classes.add(c);else classes.delete(c);},contains:c=>classes.has(c)}});}return nodes.get(selector);},querySelectorAll:()=>[]};const context=vm.createContext({document,structuredClone,console,setInterval:()=>0});vm.runInContext(source,context);return{nodes,run:code=>vm.runInContext(code,context)};}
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
