import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateRawSync} from 'node:zlib';
import {MATCHER_PRESETS,parseTags,matchResume,highlightResumeHtml,auditHhResume,formatAuditFeedback} from './resume-matcher.mjs';
import {extractDocxText} from './docx-extract.mjs';

function buildZip(files){
 const localParts=[];
 const centralParts=[];
 let offset=0;
 for(const {name,content,compress=true}of files){
  const nameBuf=Buffer.from(name,'utf8');
  const rawBuf=Buffer.from(content,'utf8');
  const dataBuf=compress?deflateRawSync(rawBuf):rawBuf;
  const method=compress?8:0;

  const local=Buffer.alloc(30+nameBuf.length);
  local.writeUInt32LE(0x04034b50,0);
  local.writeUInt16LE(20,4);
  local.writeUInt16LE(method,8);
  local.writeUInt32LE(dataBuf.length,18);
  local.writeUInt32LE(rawBuf.length,22);
  local.writeUInt16LE(nameBuf.length,26);
  nameBuf.copy(local,30);
  localParts.push(local,dataBuf);

  const central=Buffer.alloc(46+nameBuf.length);
  central.writeUInt32LE(0x02014b50,0);
  central.writeUInt16LE(20,4);
  central.writeUInt16LE(20,6);
  central.writeUInt16LE(method,10);
  central.writeUInt32LE(dataBuf.length,20);
  central.writeUInt32LE(rawBuf.length,24);
  central.writeUInt16LE(nameBuf.length,28);
  central.writeUInt32LE(offset,42);
  nameBuf.copy(central,46);
  centralParts.push(central);

  offset+=local.length+dataBuf.length;
 }
 const cdBuf=Buffer.concat(centralParts);
 const eocd=Buffer.alloc(22);
 eocd.writeUInt32LE(0x06054b50,0);
 eocd.writeUInt16LE(files.length,8);
 eocd.writeUInt16LE(files.length,10);
 eocd.writeUInt32LE(cdBuf.length,12);
 eocd.writeUInt32LE(offset,16);
 return Buffer.concat([...localParts,cdBuf,eocd]);
}

test('parseTags разделяет по запятым/переносам, очищает пробелы и убирает дубли с учётом ё',()=>{
 assert.deepEqual(parseTags('СКД, БСП;\nскд\nОтчётность, отчетность,  HTTP-сервисы '),['СКД','БСП','Отчётность','HTTP-сервисы']);
 assert.deepEqual(parseTags('   '),[]);
});

test('matchResume считает процент совпадений, учитывает границы слов, ё и синонимы через /',()=>{
 const resume='Опыт работы: Программист 1С.\nРазрабатывал отчеты на СКД, интеграции по REST API и 1С:ERP 2.5.\nУтром проверял обмены в ERP 2.5. Использовал БСП и запросы.';
 const res=matchResume(resume,['СКД','1С:ERP 2.5 / ERP 2.5','HTTP-сервисы / REST API','БСП','УТ','RabbitMQ']);
 assert.equal(res.totalCount,6);
 assert.equal(res.matchedCount,4);
 assert.equal(res.score,67);
 assert.deepEqual(res.matched.map(x=>x.tag),['СКД','1С:ERP 2.5 / ERP 2.5','HTTP-сервисы / REST API','БСП']);
 assert.equal(res.matched.find(x=>x.tag==='1С:ERP 2.5 / ERP 2.5').count,2);
 // "Утром" must NOT trigger a match for "УТ".
 assert.deepEqual(res.missing.map(x=>x.tag),['УТ','RabbitMQ']);
});

test('matchResume корректно обрабатывает пустой текст и пустой список тегов',()=>{
 assert.equal(matchResume('',['СКД','БСП']).score,0);
 assert.equal(matchResume('Любой текст',[]).score,0);
 assert.ok(MATCHER_PRESETS.length>=3);
});

test('highlightResumeHtml экранирует HTML и подсвечивает совпадения без пересечений',()=>{
 const text='Тег <script> и СКД + 1С:ERP 2.5';
 const res=matchResume(text,['СКД','1С:ERP 2.5','ERP 2.5']);
 const html=highlightResumeHtml(text,res.matched);
 assert.ok(html.includes('&lt;script&gt;'));
 assert.ok(!html.includes('<script>'));
 assert.ok(html.includes('<mark class="match-hit">СКД</mark>'));
 assert.ok(html.includes('<mark class="match-hit">1С:ERP 2.5</mark>'));
});

test('extractDocxText извлекает текст и абзацы из сжатого и несжатого DOCX',()=>{
 const xml='<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Иван Петров &amp; 1С:ERP 2.5</w:t></w:r></w:p><w:p><w:r><w:t>СКД</w:t><w:tab/><w:t>HTTP-сервисы</w:t><w:br/><w:t>БСП</w:t></w:r></w:p></w:body></w:document>';
 for(const compress of [true,false]){
  const buf=buildZip([{name:'word/document.xml',content:xml,compress}]);
  const text=extractDocxText(buf);
  assert.equal(text,'Иван Петров & 1С:ERP 2.5\nСКД\tHTTP-сервисы\nБСП');
 }
});

test('extractDocxText отклоняет невалидный файл и пустой документ',()=>{
 assert.throws(()=>extractDocxText(Buffer.from('not a zip')),/DOCX/);
 const emptyZip=buildZip([{name:'word/document.xml',content:'<w:document><w:body><w:p></w:p></w:body></w:document>'}]);
 assert.throws(()=>extractDocxText(emptyZip),/не найден текст/);
});

test('auditHhResume ловит типовые ошибки hh.ru PDF и подтверждает исправленный вариант',()=>{
 const badPdf=`Иван Иванов
+7 (999) 111-22-33
Проживает: Краснодар
Не готов к переезду, не готов к командировкам
Желаемая должность и зарплата
Специалист 1С 250 000 ₽
Специализации:
— Другое
Формат работы: удалённо
Самозанятость: Есть
Опыт работы — 2 года 6 месяцев
Январь 2023 — Январь 2025
Разработка на ЗУП и Kafka.`;
 const bad=auditHhResume(badPdf);
 assert.equal(bad.score,0);
 assert.ok(bad.checks.every(c=>c.status==='fail'));
 const feedback=formatAuditFeedback(bad);
 assert.match(feedback,/переезду/);
 assert.match(feedback,/Обо мне/);

 const goodPdf=`Иван Иванов
+7 (999) 111-22-33 • telegram: @ivan_1c
Проживает: Москва
Готов к переезду: Россия, готов к командировкам
Желаемая должность и зарплата
Программист 1С
Специализации:
— Программист, разработчик
Формат работы: на месте работодателя, удалённо, гибрид
Опыт работы — 4 года 3 месяца
Апрель 2024 — настоящее время
ООО Ромашка
Программист 1С
- Доработка 1С:ERP Управление предприятием 2.5 и СКД.
Стек: 1С:ERP Управление предприятием 2.5; СКД; HTTP-сервисы.
Январь 2022 — Март 2024
ПервыйБит
Программист 1С
- Обмены УТ и БП.
Стек: 1С:УТ 11.5; БП 3.0.
Дополнительная информация
Обо мне Программист 1С с опытом автоматизации торговли, закупок и интеграций на базе ERP 2.5 и УТ 11.5. Telegram: @ivan_1c.`;
 const good=auditHhResume(goodPdf);
 assert.equal(good.score,100);
 assert.equal(good.passedCount,good.totalCount);
 assert.match(formatAuditFeedback(good),/замечаний нет/);
});
