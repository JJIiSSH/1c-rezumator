import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSheet,mergeDriveRows,sheetId,extractCandidateName} from './drive-import.mjs';
import {inputSignature} from './engine.mjs';
const defaults={name:'',telegram:'',resume:'',project:'',age:'',urgent:false,resumeReady:false,jobs:[],result:null};
const row=(fields={})=>({key:'student1',timestamp:'1',row:2,fields:{telegram:'@student1',...fields}});
test('fills blanks, retains manual values, generated resume and ready flag',()=>{
 const original={...defaults,id:'s1',telegram:'@Student1',resumeReady:true,project:'Ручной текст',result:{resume_text:'Готовое резюме'}};
 const {students:[s],report}=mergeDriveRows([original],[row({age:'24',project:'Из таблицы'})],defaults,'2026-09-12');
 assert.equal(s.age,'24');assert.equal(s.project,'Ручной текст');assert.equal(s.resumeReady,true);assert.deepEqual(s.result,original.result);assert.equal(report.created,0);assert.ok(s.driveImport.history.some(h=>h.field==='project'&&h.status==='conflict'&&h.hadResume));
});
test('repeat import is idempotent; source changes update only untouched fields; empty cells never erase',()=>{
 let result=mergeDriveRows([],[row({project:'A',tasks:'one'})],defaults);assert.equal(result.report.created,1);
 let s=result.students[0];s.tasks='manual';
 result=mergeDriveRows([s],[row({project:'B',tasks:'two'})],defaults);s=result.students[0];
 assert.equal(s.project,'B');assert.equal(s.tasks,'manual');assert.equal(result.report.conflicts,1);
 const history=s.driveImport.history.length;
 result=mergeDriveRows([s],[row({project:'B',tasks:'two'})],defaults);assert.equal(result.students[0].driveImport.history.length,history);assert.equal(result.report.updated,0);
 result=mergeDriveRows(result.students,[row()],defaults);assert.equal(result.students[0].project,'B');
});
test('matches changed Telegram by saved submission timestamp, refuses ambiguous students',()=>{
 const old=mergeDriveRows([],[row()],defaults).students;
 const changed={...row({telegram:'@student2'}),key:'student2'};
 assert.equal(mergeDriveRows(old,[changed],defaults).students.length,1);
 assert.throws(()=>mergeDriveRows([{...defaults,id:'a',telegram:'@student1'},{...defaults,id:'b',telegram:'@STUDENT1'}],[row()],defaults),/несколько/);
});
test('source metadata never invalidates resume signature',()=>{
 const s={...defaults,id:'a'};assert.equal(inputSignature(s),inputSignature({...s,driveImport:{sheetId,history:[{foo:'bar'}]}}));
});
test('parses actual Russian headings, booleans, age, missing values and repeated responses',()=>{
 const headers=['Отметка времени','Telegram','Мне нужно резюме, как можно скорее','Где вы сейчас живете?','Ваше резюме в формате pdf','Напишите ваш возраст','Напишите ваш ник на github','Опишите коротко','Напишите, какими бекенд задачами','Напишите самые интересные или сложные задачи'];
 const result=parseSheet([headers,['1','Student1','Нет, могу подождать','РФ','','24 года','Нет проектов','нету','',''],['2','@student2','Да, очень','СНГ','','25','user2','Проект','','']]);
 assert.equal(result.rows[0].fields.age,'24');assert.equal(result.rows[0].fields.urgent,false);assert.equal(result.rows[1].fields.urgent,true);assert.equal(result.rows[0].fields.github,undefined);assert.equal(result.rows[0].fields.project,undefined);
 assert.throws(()=>parseSheet([['different']]),/заголовок/);
});

test('revised course form imports Russian Telegram heading and only available fields',()=>{
 const headers=['Отметка времени','Напишите свой ник в телеграмме','Какая у вас цель на курс?','Какими критериями должна обладать компания?','Какая минимальная зарплата вас устроит?','Какая зарплата идеальна?','Напишите, какими бекенд задачами занимались вы или ваши коллеги?','Напишите самые интересные или сложные бекенд задачки на проекте'];
 const parsed=parseSheet([headers,['new',' @Tov2104 ','Работа','Удалёнка','100000','200000','Отчёты','Обмен'],['next','@forze707']]);
 assert.equal(parsed.rows.length,2);assert.equal(parsed.rows[0].fields.tasks,'Отчёты');assert.equal(parsed.rows[0].fields.complex,'Обмен');assert.deepEqual(parsed.rows[1].fields,{telegram:'@forze707'});assert.equal(parsed.rows[0].fields.urgent,undefined);assert(parsed.warnings.some(w=>w.includes('Сохранённые значения')));
 const original={...defaults,id:'existing',telegram:'@tov2104',age:'28',resume:'PDF text',pdfName:'original.pdf',urgent:true,legend:{legend_text:'Готовая легенда'},resumeReady:true,result:{resume_text:'Готовое резюме'},driveImport:{sheetId,values:{age:'28',tasks:'До импорта'}}};
 const merged=mergeDriveRows([original],parsed.rows,defaults);const stored=merged.students.find(s=>s.id==='existing');
 for(const key of ['age','resume','pdfName','urgent','legend','resumeReady','result'])assert.deepEqual(stored[key],original[key]);assert.equal(merged.report.created,1);assert.equal(stored.tasks,'Отчёты');
 const repeated=mergeDriveRows(merged.students,parsed.rows,defaults);assert.equal(repeated.report.created,0);assert.equal(repeated.report.updated,0);
 assert.throws(()=>parseSheet([['Отметка времени','Какая цель?'],['time','Работа']]),/заголовок Telegram/);
});

test('imports Telegram links without a scheme and matches existing handles',()=>{
 const parsed=parseSheet([
  ['Отметка времени','Напишите свой ник в телеграмме','Где вы сейчас живете?'],
  ['1','t.me/SampleCandidate99','РФ'],
 ]);
 assert.equal(parsed.rows.length,1);
 assert.equal(parsed.rows[0].fields.telegram,'@samplecandidate99');

 const fresh=mergeDriveRows([],parsed.rows,defaults);
 assert.equal(fresh.report.created,1);
 assert.equal(fresh.students[0].telegram,'@samplecandidate99');

 const original={...defaults,id:'existing',telegram:'@samplecandidate99',resumeReady:true,result:{resume_text:'Готовое резюме'}};
 const merged=mergeDriveRows([original],parsed.rows,defaults);
 assert.equal(merged.report.created,0);
 assert.equal(merged.students.length,1);
 const [stored]=merged.students;
 assert.equal(stored.id,original.id);
 assert.equal(stored.location,'РФ');
 assert.equal(stored.resumeReady,true);
 assert.deepEqual(stored.result,original.result);
});

test('recognizes source names without turning headings into names',()=>{
 assert.equal(extractCandidateName('Обновлено 17 августа 2025\nИгорь Гаврилов\n49 лет'),'Игорь Гаврилов');
 assert.equal(extractCandidateName('Маршалoва Ксения Вадимoвна\nЖенщина'),'Маршалова Ксения Вадимовна');
 assert.equal(extractCandidateName('Опыт Работы\nПрофессиональные Навыки'),'');
});
