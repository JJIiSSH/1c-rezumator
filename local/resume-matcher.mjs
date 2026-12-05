export const MATCHER_PRESETS=[
 {
  id:'1c-base',
  label:'1С Базовый',
  tags:['1С:Предприятие 8.3','СКД','Управляемые формы','БСП','Запросы','Расширения','Обмен данными','Git']
 },
 {
  id:'1c-erp',
  label:'1С:ERP и интеграции',
  tags:['1С:ERP 2.5 / ERP 2.5','HTTP-сервисы','REST API','JSON','XML','КД 3 / Конвертация данных','БСП','СКД','RabbitMQ']
 },
 {
  id:'1c-trade',
  label:'Торговля и склад',
  tags:['УТ 11 / Управление торговлей','БП 3.0','Розница','Маркетплейсы / Ozon / Wildberries','HTTP-сервисы','СКД','БСП','Обмен данными']
 },
 {
  id:'1c-accounting',
  label:'Бухгалтерия',
  tags:['БП 3.0 / Бухгалтерия предприятия','ЭДО / Диадок','Регламентированная отчетность','СКД','Запросы','Обмен данными','БСП']
 }
];

const CONFIGURATION_NAMES=new Map([
 ['erp 2.5','1С:ERP Управление предприятием 2.5'],
 ['бп 3.0','Бухгалтерия предприятия 3.0']
]);

export function normalizeForMatch(value){
 return String(value??'')
  .toLocaleLowerCase('ru')
  .replace(/ё/g,'е')
  .replace(/[–—−]/g,'-')
  .replace(/\s+/g,' ')
  .trim();
}

function escapeRegex(value){
 return value.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
}

export function parseTags(input){
 const raw=Array.isArray(input)?input:String(input??'').split(/[,;\n]+/);
 const seen=new Set();
 const result=[];
 for(const item of raw){
  const label=String(item??'').replace(/\s+/g,' ').trim();
  if(!label)continue;
  const key=normalizeForMatch(label);
  if(!key||seen.has(key))continue;
  seen.add(key);
  result.push(label);
 }
 return result;
}

function tagVariants(tag){
 const variants=tag
  .split(/\s*[/|]\s*/)
  .map(part=>part.trim())
  .filter(Boolean);
 const fullNames=variants.map(variant=>CONFIGURATION_NAMES.get(normalizeForMatch(variant).replace(/^1[сc]:/,''))).filter(Boolean);
 return fullNames.length?parseTags([...variants,...fullNames]):variants;
}

function buildVariantRegex(variant){
 const normalized=normalizeForMatch(variant);
 if(!normalized)return null;
 // Match flexible whitespace and dash variants inside multi-word/hyphenated skills.
 const pattern=escapeRegex(normalized)
  .replace(/ /g,'\\s+')
  .replace(/-/g,'[-–—−]');
 const startsWord=/^[\p{L}\p{N}]/u.test(normalized);
 const endsWord=/[\p{L}\p{N}]$/u.test(normalized);
 const prefix=startsWord?'(?<![\\p{L}\\p{N}])':'';
 const suffix=endsWord?'(?![\\p{L}\\p{N}])':'';
 return new RegExp(`${prefix}${pattern}${suffix}`,'giu');
}

function normalizeTextKeepingLength(text){
 // Preserves character indices 1:1 with the original string for accurate highlighting.
 return String(text??'')
  .replace(/[Ёё]/g,c=>c==='Ё'?'Е':'е')
  .replace(/[–—−]/g,'-');
}

export function matchResume(text,tagsInput){
 const source=String(text??'');
 const tags=parseTags(tagsInput);
 const searchable=normalizeTextKeepingLength(source);
 const matched=[];
 const missing=[];

 for(const tag of tags){
  const variants=tagVariants(tag);
  const ranges=[];
  for(const variant of variants){
   const re=buildVariantRegex(variant);
   if(!re)continue;
   let m;
   while((m=re.exec(searchable))!==null){
    if(!m[0].length){re.lastIndex++;continue;}
    ranges.push({start:m.index,end:m.index+m[0].length,value:source.slice(m.index,m.index+m[0].length)});
   }
  }
  if(ranges.length){
   ranges.sort((a,b)=>a.start-b.start||b.end-a.end);
   const unique=[];
   for(const r of ranges){
    const prev=unique.at(-1);
    if(!prev||r.start>=prev.end)unique.push(r);
   }
   matched.push({tag,variants,count:unique.length,matches:unique});
  }else{
   missing.push({tag,variants});
  }
 }

 const totalCount=tags.length;
 const matchedCount=matched.length;
 const score=totalCount?Math.round((matchedCount/totalCount)*100):0;
 return {score,matchedCount,totalCount,matched,missing};
}

function escapeHtml(value){
 return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

export function highlightResumeHtml(text,matched){
 const source=String(text??'');
 if(!source)return '';
 const ranges=[];
 for(const item of matched||[]){
  for(const m of item.matches||[]){
   if(Number.isInteger(m.start)&&Number.isInteger(m.end)&&m.end>m.start){
    ranges.push({start:m.start,end:m.end});
   }
  }
 }
 if(!ranges.length)return escapeHtml(source);
 ranges.sort((a,b)=>a.start-b.start||b.end-a.end);
 const merged=[];
 for(const r of ranges){
  const prev=merged.at(-1);
  if(!prev||r.start>prev.end)merged.push({...r});
  else if(r.end>prev.end)prev.end=r.end;
 }
 let html='';
 let cursor=0;
 for(const r of merged){
  html+=escapeHtml(source.slice(cursor,r.start));
  html+=`<mark class="match-hit">${escapeHtml(source.slice(r.start,r.end))}</mark>`;
  cursor=r.end;
 }
 html+=escapeHtml(source.slice(cursor));
 return html;
}

function extractHeaderBlock(text){
 const idx=text.search(/Опыт работы/i);
 return idx>0?text.slice(0,idx):text.slice(0,2500);
}

function extractExperienceBlock(text){
 const start=text.search(/Опыт работы/i);
 if(start<0)return '';
 const rest=text.slice(start);
 const end=rest.search(/\n\s*(?:Образование|Ключевые навыки|Навыки|Дополнительная информация|Обо мне)(?![\p{L}\p{N}])/iu);
 return end>0?rest.slice(0,end):rest;
}

function extractAboutBlock(text){
 const m=text.match(/^[ \t]*Обо мне(?![\p{L}\p{N}])[ \t]*:?[ \t]*([\s\S]*)/imu);
 if(!m)return '';
 const end=m[1].search(/^[ \t]*(?:Опыт работы|Образование|Ключевые навыки|Навыки|Дополнительная информация|Рекомендации|Портфолио|Знание языков)(?=[ \t]*(?:[:—–-]|\r?$))/imu);
 return (end<0?m[1]:m[1].slice(0,end))
  .replace(/[^\n]*Резюме обновлено[^\n]*/gi,'')
  .replace(/\s+/g,' ')
  .trim();
}

function parseExperienceMonths(text){
 const m=text.match(/Опыт работы\s*[:—–-]\s*(?:(\d+)\s*(?:год[а]?|лет))?\s*(?:(\d+)\s*месяц(?:а|ев)?)?/i);
 if(!m||(!m[1]&&!m[2]))return null;
 return (Number(m[1]||0)*12)+Number(m[2]||0);
}

function isAnalystTitle(title){
 return /(?<![\p{L}\p{N}])(?:аналитик(?:-консультант)?[\s-]*1[сc]|1[сc][\s-]*аналитик)(?![\p{L}\p{N}])/iu.test(title);
}

export function auditHhResume(text,{title}={}){
 const source=String(text??'').trim();
 const header=extractHeaderBlock(source);
 const titleMatch=header.match(/^[ \t]*Желаемая должность(?: и зарплата)?[ \t]*:?[ \t]*(?:\r?\n\s*)?([^\r\n]+)/im);
 const targetTitle=titleMatch?.[1].trim()||header.split(/\r?\n/).find(isAnalystTitle)||title||'';
 if(!source||isAnalystTitle(targetTitle))return {score:0,passedCount:0,totalCount:0,checks:[]};

 const experience=extractExperienceBlock(source);
 const about=extractAboutBlock(source);
 const checks=[];

 // 1. Город проживания: Москва
 const cityMatch=header.match(/Проживает:\s*([^\n]+)/i)||header.match(/^[ \t]*(Москва)[ \t]*\r?$/im);
 const city=cityMatch?cityMatch[1].trim():'';
 const isMoscow=/москва/i.test(city);
 checks.push({
  id:'city',
  label:'Город проживания: Москва',
  status:isMoscow?'ok':'fail',
  detail:isMoscow?'Указана Москва.':city?`Указан город «${city}» вместо Москвы.`:'Не найдена строка «Проживает: Москва».',
  fix:'Поставить город проживания «Москва».'
 });

 // 2. Готовность к переезду
 const readiness=header.match(/готовность\s+к\s+переезду\s+и\s+командировкам\s*:\s*(да|нет)(?![\p{L}\p{N}])/iu)?.[1].toLowerCase();
 const notReloc=readiness==='нет'||/не\s+готов[а]?\s+к\s+переезду/i.test(header);
 const readyReloc=readiness==='да'||/готов[а]?\s+к\s+переезду/i.test(header);
 checks.push({
  id:'relocation',
  label:'Готовность к переезду',
  status:readyReloc&&!notReloc?'ok':'fail',
  detail:notReloc?'В шапке стоит «Не готов(а) к переезду».':readyReloc?'В шапке указана готовность к переезду.':'Не найдена отметка о готовности к переезду в шапке.',
  fix:'В шапке убрать «Не готов(а) к переезду» и указать готовность к переезду (нужные города / регионы).'
 });

 // 3. Готовность к командировкам
 const notTrips=readiness==='нет'||/не\s+готов[а]?\s+к\s+командировкам/i.test(header);
 const readyTrips=readiness==='да'||/готов[а]?\s+к\s+командировкам/i.test(header);
 checks.push({
  id:'trips',
  label:'Готовность к командировкам',
  status:readyTrips&&!notTrips?'ok':'fail',
  detail:notTrips?'В шапке стоит «не готов(а) к командировкам».':readyTrips?'Указана готовность к командировкам.':'Не найдена отметка о командировках в шапке.',
  fix:'В шапке указать готовность к командировкам.'
 });

 // 4. Блок «Обо мне»
 const hasAbout=about.length>=40;
 checks.push({
  id:'about',
  label:'Блок «Обо мне» заполнен',
  status:hasAbout?'ok':'fail',
  detail:hasAbout?`Заполнен (${about.length} симв.).`:about.length?'Блок «Обо мне» слишком короткий.':'Блок «Обо мне» отсутствует или пуст.',
  fix:'Заполнить блок «Обо мне» (2–4 строки по делу: роль, конфигурации, задачи и контакты для связи).'
 });

 // 5. Telegram и контакты
 const hasTg=/(?<![\p{L}\p{N}_.%+@-])(?:(?:telegram|тг|tg)(?:\s*[:–—-]\s*|\s+)@?[a-z0-9_]{3,}|(?:https?:\/\/)?t\.me\/[a-z0-9_]{3,}|@[a-z0-9_]{4,})(?![\p{L}\p{N}_@-]|\.[\p{L}\p{N}]|:\/\/)/iu.test(source);
 checks.push({
  id:'telegram',
  label:'Указан Telegram',
  status:hasTg?'ok':'fail',
  detail:hasTg?'Telegram найден в резюме.':'Telegram не найден в контактах или блоке «Обо мне».',
  fix:'Добавить Telegram в контакты и продублировать его в блоке «Обо мне».'
 });

 // 6. Желаемая должность 1С и отсутствие зарплаты
 const titleBlockMatch=header.match(/Желаемая должность и зарплата([\s\S]{0,220})/i);
 const titleBlock=titleBlockMatch?titleBlockMatch[1]:header.slice(0,600);
 const has1cTitle=/(?:программист\s*1[сc]|разработчик\s*1[сc]|1[сc]\s*(?:программист|разработчик))/i.test(titleBlock);
 const hasSalary=/(?:₽|руб\.?|\d{2,3}\s?\d{3}\s*(?:₽|руб|р\.))/i.test(titleBlock);
 checks.push({
  id:'title_salary',
  label:'Должность 1С без зарплаты',
  status:has1cTitle&&!hasSalary?'ok':'fail',
  detail:!has1cTitle?'Желаемая должность не соответствует «Программист 1С» / «Разработчик 1С».':hasSalary?'В шапке указана желаемая зарплата — её нужно убрать.':'Целевая должность 1С указана, зарплаты в шапке нет.',
  fix:!has1cTitle?'Указать желаемую должность «Программист 1С».':'Убрать сумму желаемой зарплаты из шапки резюме.'
 });

 // 7. Специализация
 const hasSpec=/программист,\s*разработчик/i.test(header);
 const hasOtherSpec=/Специализации:[\s\S]{0,160}[—–-]\s*Другое/i.test(header);
 checks.push({
  id:'specialization',
  label:'Специализация «Программист, разработчик»',
  status:hasSpec&&!hasOtherSpec?'ok':'fail',
  detail:hasOtherSpec?'В специализациях осталась лишняя строка «Другое».':hasSpec?'Указана специализация «Программист, разработчик».':'Не найдена специализация «Программист, разработчик».',
  fix:'Оставить специализацию «Программист, разработчик» и убрать «Другое».'
 });

 // 8. Формат работы (удалёнка + не только удалёнка)
 const hasRemote=/удал[её]н/i.test(header);
 const hasOfficeOrHybrid=/полный день|гибкий график|гибрид|на месте работодателя/i.test(header);
 checks.push({
  id:'schedule',
  label:'Формат работы (удалёнка + офис/гибрид)',
  status:hasRemote&&hasOfficeOrHybrid?'ok':'fail',
  detail:hasRemote&&hasOfficeOrHybrid?'Указаны удалённый формат и полный день / гибрид.':!hasRemote?'Не указан удалённый формат работы.':'Указана только удалёнка — стоит добавить полный день / гибрид / на месте работодателя.',
  fix:'В формате работы указать удалённо вместе с полным днём / гибридом / на месте работодателя.'
 });

 // 9. Опыт работы 4+ года и текущее место
 const months=parseExperienceMonths(source);
 const hasCurrentJob=/(?:по\s+)?настоящее\s+время/i.test(experience||source);
 const enoughMonths=months!==null&&months>=48;
 checks.push({
  id:'experience',
  label:'Стаж от 4 лет и открытое последнее место',
  status:enoughMonths&&hasCurrentJob?'ok':'fail',
  detail:months===null?'Не удалось прочитать общий стаж («Опыт работы: ...»).':!enoughMonths?`Суммарный стаж ${Math.floor(months/12)} г. ${months%12} мес. (меньше 4 лет).`:!hasCurrentJob?'Последнее место работы закрыто (нет «настоящее время»).':`Стаж ${Math.floor(months/12)} г. ${months%12} мес., последнее место открыто.`,
  fix:!enoughMonths?'Проверить общий стаж в опыте работы (целевой диапазон 4–4,5 года).':'Сделать последнее место работы открытым («по настоящее время»).'
 });

 // 10. Строка «Стек:» в опыте
 const stackMatches=(experience||source).match(/Стек\s*:/gi)||[];
 checks.push({
  id:'stack',
  label:'Строка «Стек:» в местах работы',
  status:stackMatches.length>=2?'ok':stackMatches.length===1?'warn':'fail',
  detail:stackMatches.length>=2?`Найдено блоков «Стек:» — ${stackMatches.length}.`:stackMatches.length===1?'Найден только 1 блок «Стек:» — проверь второе место работы.':'В описании опыта нет строки «Стек: ...».',
  fix:'Добавить строку «Стек: ...» в конце каждого места работы.'
 });

 // 11. 1С:ERP 2.5
 const hasErp25=/ERP[\s\S]{0,45}?2\.5/i.test(experience||source);
 checks.push({
  id:'erp25',
  label:'1С:ERP 2.5 в опыте работы',
  status:hasErp25?'ok':'fail',
  detail:hasErp25?'Упомянута конфигурация 1С:ERP 2.5.':'В опыте работы не найдена конфигурация 1С:ERP 2.5.',
  fix:'Убедиться, что на последнем месте работы указана конфигурация 1С:ERP Управление предприятием 2.5.'
 });

 // 12. Нет лишних полей hh.ru и стоп-слов
 const flags=[];
 if(/Самозанятость\s*:/i.test(header))flags.push('Самозанятость');
 if(/Медкнижка\s*:/i.test(header))flags.push('Медкнижка');
 if(/(?<![\p{L}\p{N}])(?:Junior|Начинающий\s+разработчик|Учебный\s+проект)(?![\p{L}\p{N}])/iu.test(source))flags.push('Junior / Начинающий / Учебный проект');
 if(/(?<![\p{L}\p{N}])Kafka(?![\p{L}\p{N}])/iu.test(source))flags.push('Kafka');
 if(experience&&/(?<![\p{L}\p{N}])(?:ЗУП|Зарплата и управление персоналом)(?![\p{L}\p{N}])/iu.test(experience))flags.push('ЗУП в опыте');
 checks.push({
  id:'clean',
  label:'Нет лишних полей и стоп-слов',
  status:flags.length?'fail':'ok',
  detail:flags.length?`Найдено: ${flags.join(', ')}.`:'Лишних полей (самозанятость/медкнижка) и стоп-слов нет.',
  fix:flags.length?`Убрать из резюме: ${flags.join(', ')}.`:''
 });

 const totalCount=checks.length;
 const passedCount=checks.filter(c=>c.status==='ok').length;
 const score=totalCount?Math.round((passedCount/totalCount)*100):0;
 return {score,passedCount,totalCount,checks};
}

export function formatAuditFeedback(audit){
 const issues=(audit?.checks||[]).filter(c=>c.status!=='ok'&&c.fix);
 if(!issues.length)return 'По чек-листу hh.ru всё ок — замечаний нет.';
 return 'Что поправить в резюме:\n'+issues.map((c,i)=>`${i+1}. ${c.fix}`).join('\n');
}
