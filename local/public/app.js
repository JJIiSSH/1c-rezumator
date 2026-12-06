import {same,studentChanges,keepPendingEdits} from '/state-sync.mjs';
import {completeness,normalizeResumeText,inputSignature,legendSignature,studentStatus} from '/engine.mjs';
import {legendHtml} from '/legend-format.mjs';
import {batchResumeEligible,batchLegendEligible,batchPackageStage,studentsMissingPackage,studentsMissingResume,studentsWithoutReadyResume,studentsWithoutReadyLegend,studentsPendingNotion,notionEntryPreventsDuplicate} from '/batch-operations.mjs';
import {MATCHER_PRESETS,parseTags,matchResume,highlightResumeHtml,auditHhResume,formatAuditFeedback} from '/resume-matcher.mjs';
const $=s=>document.querySelector(s);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let students=[],selected='',tab='questionnaire',token='',currentRulesVersion='',currentLegendRulesVersion='',resultView='resume',generationStarting=false,connected=false,activeJob=null,saveTimer=null,toastTimer=null;
let notionEntries={},notionContainer=null,notionTimer=null,notionWorkspaceName='',generationBatch=null,notionBatch=null,autoNotionStudentId=null;
const jobMessages=new Map();
let generationLimit=3;
let batchSaveQueue=Promise.resolve(),batchPublicationQueue=Promise.resolve();
let startingStudentId=null;
let savedStudents=[],saving=false,syncing=false,statePoll=null,loaded=false;
const blank={name:'',telegram:'',age:'',github:'',location:'РФ',urgent:false,resumeReady:false,legendReady:false,sourceUrl:'',project:'',configurations:'',tasks:'',complex:'',resume:'',pdfName:'',title:'Программист 1С',track:'Универсальный профиль',targetExperienceYears:'',notes:'',showAge:false,showGithub:true,fillMetrics:true,metrics:[],jobs:[],result:null,resultSignature:'',legend:null,legendSignature:'',legendNotes:''};
function current(){return students.find(s=>s.id===selected);}
function signature(s){return inputSignature(s);}
function toast(text){$('#toast').textContent=text;$('#toast').classList.remove('hidden');clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').classList.add('hidden'),4500);}
async function api(url,opts={}){
 let r=await fetch(url,{...opts,headers:{'x-rezumator-token':token,...opts.headers}});
 if(r.status===403){token=(await(await fetch('/api/session')).json()).token;r=await fetch(url,{...opts,headers:{'x-rezumator-token':token,...opts.headers}});}
 let d;try{d=await r.json();}catch{throw new Error('Локальный сервер недоступен. Перезапустите 1с-резюматор.');}
 if(!r.ok){const e=new Error(d.error||'Не удалось выполнить запрос');e.status=r.status;e.code=d.code||d.errorCode;throw e;}return d;
}
function replaceLocalState(next){
 const oldCurrent=structuredClone(current());
 students=next.map(remote=>{const local=students.find(s=>s.id===remote.id);if(!local)return remote;for(const [k,v]of Object.entries(remote))if(!same(local[k],v))local[k]=v;return local;});
 if(!current())selected=students[0]?.id||'';
 if(!current())return;
 renderStudents();
 if(same(oldCurrent,current()))return;
 const focused=document.activeElement;
 const selector=focused?.id?'#'+CSS.escape(focused.id):focused?.dataset.field?'[data-field="'+CSS.escape(focused.dataset.field)+'"]':focused?.dataset.job!==undefined?'[data-job="'+focused.dataset.job+'"][data-key="'+CSS.escape(focused.dataset.key)+'"]':focused?.dataset.metric!==undefined?'[data-metric="'+focused.dataset.metric+'"][data-key="'+CSS.escape(focused.dataset.key)+'"]':null;
 const cursor={start:focused?.selectionStart,end:focused?.selectionEnd,scroll:focused?.scrollTop};
 render();
 const restored=selector?$(selector):null;if(restored){restored.focus({preventScroll:true});if(cursor.start!=null&&restored.setSelectionRange)restored.setSelectionRange(cursor.start,cursor.end);restored.scrollTop=cursor.scroll||0;}
}
async function save({generationJobId}={}){
 clearTimeout(saveTimer);saveTimer=null;if(saving||!loaded)return;
 const sent=structuredClone(students),changes=studentChanges(savedStudents,sent);if(!changes.length)return;
 saving=true;$('#saveStatus').textContent='Сохраняем…';
 try{
  const headers={'Content-Type':'application/json'};
  if(generationJobId)headers['x-rezumator-generation-job']=generationJobId;
  const response=await api('/api/state/changes',{method:'POST',body:JSON.stringify(changes),headers});
  const next=keepPendingEdits(sent,students,response.students);savedStudents=structuredClone(response.students);replaceLocalState(next);
  $('#saveStatus').textContent='Сохранено на компьютере';
  if(studentChanges(savedStudents,students).length)scheduleSave();
 }catch(e){
  $('#saveStatus').textContent='Не сохранено';
  if(generationJobId)return e;
  toast(e.message);
 }finally{saving=false;}
}
function scheduleSave(){clearTimeout(saveTimer);$('#saveStatus').textContent='Есть изменения';saveTimer=setTimeout(save,600);}
async function syncState(){
 if(!loaded||syncing||saving||studentChanges(savedStudents,students).length)return;
 syncing=true;const start=structuredClone(savedStudents);
 try{
  const remote=await api('/api/state');
  // Ignore an old read that overtook a save or new local edit.
  if(saving||!same(start,savedStudents)||studentChanges(savedStudents,students).length)return;
  if(!same(remote,savedStudents)){savedStudents=structuredClone(remote);replaceLocalState(remote);$('#saveStatus').textContent='Обновлено из другого окна';}
 }catch(e){$('#saveStatus').textContent='Нет связи с сервером';}finally{syncing=false;}
}
function startStateSync(){clearInterval(statePoll);statePoll=setInterval(syncState,2000);window.addEventListener('focus',syncState);document.addEventListener('visibilitychange',()=>{if(!document.hidden)syncState();});}
function input(key,label,placeholder='',type='text'){const s=current();return `<label class="field"><span>${label}</span><input data-field="${key}" type="${type}" value="${escape(s[key])}" placeholder="${placeholder}" ${key==='age'?'min="14" max="100"':''}></label>`;}
function textarea(key,label,placeholder='',hint=''){return `<label class="field"><span>${label}</span><textarea data-field="${key}" placeholder="${placeholder}">${escape(current()[key])}</textarea>${hint?`<small>${hint}</small>`:''}</label>`;}
function checkbox(key,label){return `<label class="check-label"><input data-field="${key}" type="checkbox" ${current()[key]?'checked':''}>${label}</label>`;}
const configurationGroups=[
 [
  "Торговля и малый бизнес",
  [
   [
    "УТ 11.5",
    "Управление торговлей — 11.5"
   ],
   [
    "УТ 11.4",
    "Управление торговлей — 11.4"
   ],
   [
    "УТ 10.3",
    "Управление торговлей — 10.3"
   ],
   [
    "УНФ 3.0",
    "Управление нашей фирмой — 3.0"
   ],
   [
    "УНФ 1.6",
    "Управление нашей фирмой — 1.6"
   ],
   [
    "Розница 3.0",
    "Розница — 3.0"
   ],
   [
    "Розница 2.3",
    "Розница — 2.3"
   ]
  ]
 ],
 [
  "Бухгалтерия",
  [
   [
    "БП 3.0",
    "Бухгалтерия предприятия — 3.0"
   ],
   [
    "БП 2.0",
    "Бухгалтерия предприятия — 2.0"
   ],
   [
    "БП КОРП 3.0",
    "Бухгалтерия предприятия КОРП — 3.0"
   ],
   [
    "БП КОРП 2.0",
    "Бухгалтерия предприятия КОРП — 2.0"
   ]
  ]
 ],
 [
  "Зарплата и кадры",
  [
   [
    "ЗУП 3.1",
    "Зарплата и управление персоналом — 3.1"
   ],
   [
    "ЗУП 2.5",
    "Зарплата и управление персоналом — 2.5"
   ],
   [
    "ЗУП КОРП 3.1",
    "Зарплата и управление персоналом КОРП — 3.1"
   ],
   [
    "ЗУП КОРП 2.5",
    "Зарплата и управление персоналом КОРП — 2.5"
   ]
  ]
 ],
 [
  "ERP и производство",
  [
   [
    "ERP 2.5",
    "ERP Управление предприятием — 2.5"
   ],
   [
    "ERP 2.4",
    "ERP Управление предприятием — 2.4"
   ],
   [
    "КА 2.5",
    "Комплексная автоматизация — 2.5"
   ],
   [
    "КА 2.4",
    "Комплексная автоматизация — 2.4"
   ],
   [
    "УПП 1.3",
    "Управление производственным предприятием — 1.3"
   ]
  ]
 ],
 [
  "Управление холдингом",
  [
   [
    "Управление холдингом 3.3",
    "Управление холдингом — 3.3"
   ],
   [
    "Управление холдингом 3.2",
    "Управление холдингом — 3.2"
   ],
   [
    "ERP. Управление холдингом 3.2",
    "ERP. Управление холдингом — 3.2"
   ]
  ]
 ],
 [
  "Документооборот",
  [
   [
    "Документооборот 3.0",
    "Документооборот — 3.0 (вариант не указан)"
   ],
   [
    "Документооборот 2.1",
    "Документооборот — 2.1 (вариант не указан)"
   ],
   [
    "Документооборот КОРП 3.0",
    "Документооборот КОРП — 3.0"
   ],
   [
    "Документооборот КОРП 2.1",
    "Документооборот КОРП — 2.1"
   ],
   [
    "Документооборот ПРОФ 3.0",
    "Документооборот ПРОФ — 3.0"
   ],
   [
    "Документооборот ПРОФ 2.1",
    "Документооборот ПРОФ — 2.1"
   ]
  ]
 ],
 [
  "Государственные учреждения",
  [
   [
    "БГУ 2.0",
    "Бухгалтерия государственного учреждения — 2.0"
   ],
   [
    "БГУ КОРП 2.0",
    "Бухгалтерия государственного учреждения КОРП — 2.0"
   ],
   [
    "ЗКГУ 3.1",
    "Зарплата и кадры государственного учреждения — 3.1"
   ],
   [
    "Документооборот государственного учреждения 3.0",
    "Документооборот государственного учреждения — 3.0"
   ],
   [
    "Документооборот государственного учреждения 2.1",
    "Документооборот государственного учреждения — 2.1"
   ]
  ]
 ],
 [
  "CRM, склад и транспорт",
  [
   [
    "1С:CRM ПРОФ 3.1",
    "CRM ПРОФ — 3.1"
   ],
   [
    "1С:CRM КОРП 3.1",
    "CRM КОРП — 3.1"
   ],
   [
    "Управление торговлей и взаимоотношениями с клиентами (CRM) 3.1",
    "Управление торговлей и CRM — 3.1"
   ],
   [
    "1С:WMS Логистика. Управление складом 5.0",
    "WMS Логистика. Управление складом — 5.0"
   ],
   [
    "Управление автотранспортом Стандарт 2.2",
    "Управление автотранспортом Стандарт — 2.2"
   ]
  ]
 ],
 [
  "Собственные решения",
  [
   [
    "Самописная конфигурация 1С",
    "Самописная конфигурация 1С"
   ]
  ]
 ]
];
const configurationOptions=configurationGroups.flatMap(([,options])=>options);
function configurationPicker(){return `<div class="configuration-picker"><label class="field" for="configurationPreset"><span>Конфигурации 1С · выбор из списка</span></label><div class="configuration-picker-row"><select id="configurationPreset" aria-describedby="configurationHint"><option value="">Выбери конфигурацию и версию</option>${configurationGroups.map(([group,options])=>`<optgroup label="${escape(group)}">${options.map(([value,label])=>`<option value="${escape(value)}">${escape(label)}</option>`).join('')}</optgroup>`).join('')}</select><button type="button" class="secondary-button" id="addConfiguration" disabled>Добавить</button></div><p id="configurationHint">В списке ${configurationOptions.length} варианта по направлениям, включая прежние редакции для прошлых мест работы. Можно добавить несколько. Свой вариант или точный релиз впиши ниже; пустое поле подберём по контексту.</p>${textarea('configurations','Выбранные конфигурации и дополнения','Например: УТ 11.5; БП 3.0','Здесь можно изменить или удалить выбранное. Всё сохранится в анкете и попадёт в промпт.')}</div>`;}
const metricPresets=[
 ['Количество пользователей','Например: 100 пользователей'],
 ['Объём информационной базы','Например: 200 ГБ'],
 ['Объём загрузки данных','Например: 50 000 строк'],
 ['Количество баз в обмене','Например: 8 баз'],
 ['Количество интеграций','Например: 4 интеграции'],
 ['Количество перенесённых объектов','Например: 30 объектов'],
 ['Время загрузки данных','Например: с 25 до 10 минут'],
 ['Время формирования отчёта','Например: с 4 до 1 минуты'],
 ['Ускорение формирования отчёта','Например: в 3 раза'],
 ['Время подготовки управленческой отчётности','Например: с 4 часов до 30 минут'],
 ['Сокращение обращений в поддержку','Например: на 25%'],
 ['Количество доработок, перенесённых в расширения','Например: 20 доработок'],
 ['Количество подразделений с разграничением доступа','Например: 6 подразделений'],
 ['Количество подключённых маркетплейсов','Например: 2 маркетплейса'],
 ['Сокращение ручных операций','Например: на 30%'],
 ['Количество документов в день','Например: 2 000 документов в день']
];
function metricsEditor(){const s=current();return `<section class="metrics-editor"><div class="section-title"><div><h3>Метрики</h3><p>Масштаб работы и результаты в цифрах.</p></div></div>${checkbox('fillMetrics','Заполнять метрики')}<p class="metrics-hint">${s.fillMetrics!==false?'Готовые значения используем как указано. Пустые дополним правдоподобными цифрами и отметим их в «Что изменено». Если список пуст, предложим метрики сами.':'Метрики не попадут в новое резюме. Введённые значения сохранятся; даты и версии конфигураций останутся.'}</p><fieldset class="metrics-fields" ${s.fillMetrics===false?'disabled':''}><legend class="visually-hidden">Список метрик</legend><div class="configuration-picker-row"><select id="metricPreset" aria-label="Выбрать метрику"><option value="">Своя метрика</option>${metricPresets.map(([label])=>`<option value="${escape(label)}">${escape(label)}</option>`).join('')}</select><button type="button" class="secondary-button" id="addMetric">Добавить</button></div><div>${(s.metrics||[]).map((m,i)=>metricCard(m,i)).join('')}</div></fieldset></section>`;}
function metricCard(m,i){const hint=metricPresets.find(([label])=>label===m.label)?.[1]||'Например: 100; 30%; с 20 до 8 минут';return `<div class="metric-card"><div class="job-card-head"><strong>Метрика ${i+1}</strong><button type="button" class="danger-link" data-remove-metric="${i}" aria-label="Удалить метрику ${i+1}">Убрать</button></div><label class="field"><span>Что измеряем</span><input data-metric="${i}" data-key="label" value="${escape(m.label)}" maxlength="500" placeholder="Выбери вариант выше или напиши свою метрику"></label><label class="field"><span>Значение</span><input data-metric="${i}" data-key="value" value="${escape(m.value)}" maxlength="500" placeholder="${escape(hint)}"><small>Число с единицей измерения или значения до и после. Можно оставить пустым.</small></label><label class="field"><span>Место работы или задача · необязательно</span><input data-metric="${i}" data-key="context" value="${escape(m.context)}" maxlength="500" placeholder="Например: последний работодатель, загрузка прайс-листов"></label></div>`;}
let driveTimer=null,driveBusy=false;
function renderDriveHistory(s){
 const d=s.driveImport;if(!d)return '';
 const history=d.history||[],pending=history.filter(h=>!h.reviewedAt);
 const format=v=>typeof v==='boolean'?(v?'Да':'Нет'):String(v||'Не заполнено');
 return `<section class="drive-history"><strong>Данные из Google Drive</strong><p>Проверено: ${escape(new Date(d.lastImportedAt).toLocaleString('ru'))}. <a href="${escape(d.url)}" target="_blank" rel="noopener noreferrer">Открыть таблицу</a></p>${s.result?.resume_text&&pending.length?'<p class="drive-alert">После создания резюме найдены дополнения или расхождения. Проверь их перед обновлением резюме.</p>':''}${(d.warnings||[]).map(w=>`<p class="drive-alert">${escape(w)}</p>`).join('')}${history.length?`<details ${pending.length?'open':''}><summary>Изменения и расхождения · ${pending.length} не проверено</summary>${[...history].reverse().map(h=>`<article class="drive-change"><strong>${escape(h.label)}</strong><small>${escape(new Date(h.at).toLocaleString('ru'))} · ${h.status==='conflict'?'Сохранено ваше значение':h.status==='accepted'?'Подставлено вручную':'Обновлено из источника'}${h.reviewedAt?' · Проверено':''}</small><details><summary>Сравнить значения</summary><div class="drive-values"><b>Было в анкете</b><pre>${escape(format(h.before))}</pre><b>Из Google Drive</b><pre>${escape(format(h.value))}</pre></div></details>${h.status==='conflict'&&!h.reviewedAt?`<button class="secondary-button" data-drive-accept="${escape(h.id)}">Подставить из таблицы</button>`:''}</article>`).join('')}</details>${pending.length?'<button class="text-button" id="reviewDriveChanges">Отметить изменения проверенными</button>':''}`:'<p>Исходные данные загружены. Новые изменения появятся здесь.</p>'}</section>`;
}
function bindDriveHistory(s){
 $('#formContent').querySelectorAll('[data-drive-accept]').forEach(b=>b.onclick=()=>{
  const h=s.driveImport.history.find(h=>h.id===b.dataset.driveAccept);if(!h)return;
  h.before=s[h.field]??'';s[h.field]=h.value;h.status='accepted';h.reviewedAt=new Date().toISOString();scheduleSave();render();
 });
 if($('#reviewDriveChanges'))$('#reviewDriveChanges').onclick=()=>{for(const h of s.driveImport.history)h.reviewedAt||=new Date().toISOString();scheduleSave();renderForm();};
}
async function refreshDrive(){
 try{
  const r=await api('/api/drive/status');driveBusy=r.status==='running';
  $('#importDrive').disabled=driveBusy;$('#importDrive').textContent=driveBusy?'Загружаем из Google Drive…':'Загрузить из Google Drive';
  $('#driveStatus').textContent=r.message+(r.warnings?.length?` Проблем с файлами/строками: ${r.warnings.length}. Подробности в анкетах.`:'');
  if(r.status==='done')await syncState();
  clearTimeout(driveTimer);if(driveBusy)driveTimer=setTimeout(refreshDrive,2000);
 }catch(e){$('#driveStatus').textContent=e.message;clearTimeout(driveTimer);if(driveBusy)driveTimer=setTimeout(refreshDrive,4000);}
}
if($('#importDrive'))$('#importDrive').onclick=async()=>{
 if(driveBusy)return;
 await save();if(saving||studentChanges(savedStudents,students).length){toast('Сначала дождитесь сохранения полей анкеты.');return;}
 driveBusy=true;$('#importDrive').disabled=true;
 try{await api('/api/drive/import',{method:'POST'});await refreshDrive();}catch(e){driveBusy=false;$('#importDrive').disabled=false;$('#driveStatus').textContent=e.message;}
};

function saveGenerationBatch(){
 if(generationBatch?.running)sessionStorage.setItem('rezumator:generation-batch',JSON.stringify(generationBatch));
 else sessionStorage.removeItem('rezumator:generation-batch');
}
function activeBatchTasks(batch){
 return batch.tasks.filter(task=>task.phase!=='publishing').length;
}
function renderBatchControls(){
 const generate=$('#generateMissing'),generateNotReady=$('#generateNotReady'),generateLegends=$('#generateLegends'),generatePackages=$('#generatePackages'),stop=$('#stopGenerationBatch'),notion=$('#exportAllNotion'),status=$('#batchStatus');
 if(!generate||!generateNotReady||!generateLegends||!stop||!notion||!status)return;
 const missing=studentsMissingResume(students).length,notReady=studentsWithoutReadyResume(students).length,legends=studentsWithoutReadyLegend(students).length,pending=studentsPendingNotion(students,notionEntries).length;
 const packages=studentsMissingPackage(students).length;
 generate.textContent=`Сгенерировать всем без резюме · ${missing}`;
 generateNotReady.textContent=`Сгенерировать без галочки «Готово» · ${notReady}`;
 generateLegends.textContent=`Сгенерировать легенды всем без галочки «Легенда готова» · ${legends}`;
 if(generatePackages)generatePackages.textContent=`Создать недостающие резюме и легенды · ${packages}`;
 const busy=Boolean(activeJob||generationStarting||generationBatch?.running||notionBatch?.running);
 generate.disabled=busy||!missing;
 generateNotReady.disabled=busy||!notReady;
 generateLegends.disabled=busy||!legends;
 if(generatePackages)generatePackages.disabled=busy||!packages;
 stop.classList.toggle('hidden',!generationBatch?.running);
 stop.disabled=Boolean(generationBatch?.userStopped);
 if(generationBatch?.running){
  const batch=generationBatch;
  const activeButton=batch.kind==='package'?generatePackages:batch.kind==='legend'?generateLegends:batch.mode==='not_ready'?generateNotReady:generate;
  if(activeButton)activeButton.textContent=`Генерация · ${batch.completed}/${batch.total}`;
 }
 if(notionBatch?.running){notion.textContent=`Добавляем в Notion · ${notionBatch.completed+notionBatch.failed+1}/${notionBatch.total}`;notion.disabled=true;}
 else{notion.textContent=`Добавить готовые в Notion · ${pending}`;notion.disabled=busy||!pending;}
 status.textContent=generationBatch?.message||notionBatch?.message||'';
}
function updateBatchProgress(batch){
 const notices=[];
 if(batch.failed)notices.push(`Ошибок генерации: ${batch.failed}.`);
 if(batch.skipped)notices.push(`Пропущено: ${batch.skipped}.`);
 if(batch.notionFailed)notices.push(`Ошибок Notion: ${batch.notionFailed}.`);
 if(batch.mapFailed)notices.push(`Ошибок Excalidraw: ${batch.mapFailed}.`);
 if(batch.tasks.length===0&&(batch.stopping||!batch.queue.length)){
  batch.running=false;
  const remaining=batch.queue.length+batch.cancelled;
  batch.message=batch.stopping?`Очередь остановлена. ${batch.stopReason} Осталось: ${remaining}.`:'Массовая генерация завершена.';
  batch.message+=` Готово: ${batch.completed} из ${batch.total}. ${notices.join(' ')}`.trimEnd();
  toast(batch.message);
 }else{
  const generating=activeBatchTasks(batch);
  const publishing=batch.tasks.length-generating;
  batch.message=[
   batch.stopping?batch.stopReason:'',`Готово: ${batch.completed} из ${batch.total}.`,
   `В работе: ${generating}. В очереди: ${batch.queue.length}.`,
   publishing?`Ожидают публикацию или публикуются: ${publishing}.`:'',...notices
  ].filter(Boolean).join(' ');
 }
 saveGenerationBatch();
 renderBatchControls();
 renderReadiness();
}
function finishBatchTask(batch,task,outcome){
 if(!batch.tasks.includes(task))return;
 batch.tasks=batch.tasks.filter(item=>item!==task);
 batch[outcome]++;
 void startNextGenerationBatch();
}
function selectedBatchStage(batch,student){
 if(batch.kind==='package')return batchPackageStage(student);
 if(batch.kind==='legend')return batchLegendEligible(student)?'legend':null;
 return batchResumeEligible(student,batch.mode||'missing')?'resume':null;
}
function generationSignature(student,kind){
 return kind==='legend'?legendSignature(student):signature(student);
}
function generationOutput(student,kind){
 return kind==='legend'?student.legend:student.result;
}
function batchStoppedByProvider(code){
 return ['GENERATION_QUOTA','GENERATION_RATE_LIMIT','GENERATION_AUTH','GENERATION_ACCESS','GENERATION_SERVICE','GENERATION_CONNECTION'].includes(code);
}
function pauseBatch(batch,reason){
 batch.stopping=true;
 batch.stopReason=reason;
}
async function startNextGenerationBatch(){
 const batch=generationBatch;
 if(!batch?.running)return;
 if(batch.stopping||activeJob||generationStarting){updateBatchProgress(batch);return;}
 const started=[];
 while(batch.queue.length&&activeBatchTasks(batch)<generationLimit){
  const studentId=batch.queue.shift();
  const student=students.find(item=>item.id===studentId);
  if(!selectedBatchStage(batch,student)){batch.skipped++;continue;}
  const task={studentId,phase:'next',job:null};
  batch.tasks.push(task);
  started.push(startBatchTask(batch,task));
 }
 updateBatchProgress(batch);
 await Promise.all(started);
}
async function startBatchTask(batch,task){
 if(!batch.tasks.includes(task))return;
 if(batch.stopping||task.cancelRequested){finishBatchTask(batch,task,'cancelled');return;}
 const student=students.find(item=>item.id===task.studentId);
 const kind=selectedBatchStage(batch,student);
 if(!kind){
  finishBatchTask(batch,task,task.resumeSaved?'completed':'skipped');
  return;
 }
 const snapshot=structuredClone(student);
 task.phase='starting';
 task.requestId=crypto.randomUUID();
 task.job={kind,signature:generationSignature(snapshot,kind),beforeOutput:JSON.stringify(generationOutput(snapshot,kind)??null)};
 saveGenerationBatch();
 showJob(`Запускаем ${providerName(generationSettings?.provider)}…`,false,task.studentId);
 try{
  const job=await api(kind==='legend'?'/api/legend/generate':'/api/generate',{
   method:'POST',headers:{'x-rezumator-request-id':task.requestId},body:JSON.stringify(snapshot)
  });
  await attachBatchJob(task,job);
 }catch(error){
  if(task.cancelRequested&&error.status){finishBatchTask(batch,task,'cancelled');return;}
  if(error.code==='GENERATION_CAPACITY'||error.code==='GENERATION_STUDENT_BUSY'){
   task.phase='waiting';
   task.job=null;
   task.requestId=null;
   showJob(error.message,false,task.studentId);
   saveGenerationBatch();
   setTimeout(()=>void startBatchTask(batch,task),2000);
   return;
  }
  if(!error.status){
   // The POST may have reached the server. Recover this attempt by its request ID.
   setTimeout(()=>void recoverBatchStart(batch,task),1000);
   return;
  }
  pauseBatch(batch,error.message);
  showJob(error.message,true,task.studentId);
  finishBatchTask(batch,task,'failed');
 }
}
async function attachBatchJob(task,job){
 Object.assign(task.job,{id:job.id,provider:job.provider,providerName:job.providerName});
 task.phase='generating';
 saveGenerationBatch();
 if(task.cancelRequested)await cancelBatchTask(task);
 renderJobStatus();
 const batch=generationBatch;
 setTimeout(()=>void pollBatchTask(batch,task),1200);
}
async function recoverBatchStart(batch,task,misses=0){
 if(!batch.tasks.includes(task))return;
 try{
  const job=await api('/api/jobs?requestId='+encodeURIComponent(task.requestId));
  if(job.id){await attachBatchJob(task,job);return;}
  setTimeout(()=>void recoverBatchStart(batch,task),1000);
 }catch(error){
  if(error.status===403||(error.status===404&&misses>=2)){
   const message='Запуск задания не подтверждён. Проверьте анкету перед повторной генерацией.';
   showJob(message,true,task.studentId);
   pauseBatch(batch,message);
   finishBatchTask(batch,task,task.cancelRequested?'cancelled':'failed');
   return;
  }
  setTimeout(()=>void recoverBatchStart(batch,task,misses+(error.status===404?1:0)),2000);
 }
}
async function startGenerationBatch(mode='missing',kind='resume'){
 if(activeJob||generationStarting||generationBatch?.running||notionBatch?.running)return;
 await save();if(saving||studentChanges(savedStudents,students).length){toast('Сначала дождитесь сохранения анкет.');return;}
 if(activeJob||generationStarting||generationBatch?.running||notionBatch?.running)return;
 const eligible=kind==='package'?studentsMissingPackage(students):kind==='legend'?studentsWithoutReadyLegend(students):mode==='not_ready'?studentsWithoutReadyResume(students):studentsMissingResume(students);
 const queue=eligible.map(student=>student.id);
 if(!queue.length){
  const message=kind==='package'?'Нет анкет с недостающим резюме или легендой.':kind==='legend'?'Нет учеников с резюме без галочки «Легенда готова».':mode==='not_ready'?'У всех заполненных учеников есть галочка «Резюме готово».':'У всех заполненных учеников уже есть резюме.';
  toast(message);
  renderBatchControls();
  return;
 }
 generationBatch={running:true,kind,mode,queue,tasks:[],total:queue.length,completed:0,failed:0,skipped:0,cancelled:0,notionFailed:0,mapFailed:0};
 await startNextGenerationBatch();
}
async function cancelBatchTask(task){
 task.cancelRequested=true;
 saveGenerationBatch();
 const jobId=task.job?.id;
 if(!jobId||task.phase!=='generating')return;
 try{
  await api('/api/jobs/'+jobId,{method:'DELETE'});
  showJob('Останавливаем генерацию…',false,task.studentId);
 }catch(error){
  showJob(error.message,true,task.studentId);
  if(error.status!==404&&error.status!==403&&generationBatch?.tasks?.includes(task)){
   setTimeout(()=>void cancelBatchTask(task),2000);
  }
 }
}
async function stopGenerationBatch(){
 const batch=generationBatch;
 if(!batch?.running||batch.userStopped)return;
 batch.userStopped=true;
 pauseBatch(batch,'Остановка по запросу.');
 updateBatchProgress(batch);
 await Promise.all([...batch.tasks].map(cancelBatchTask));
}
async function pollBatchTask(batch,task){
 if(!batch.tasks.includes(task))return;
 const localJob=task.job;
 let job;
 try{job=await api('/api/jobs/'+localJob.id);}
 catch(error){
  if(error.status===404||error.status===403){
   showJob(error.message,true,task.studentId);
   finishBatchTask(batch,task,task.cancelRequested?'cancelled':'failed');
  }else{
   showJob('Связь с локальным сервером прервалась. Пробуем восстановить…',true,task.studentId);
   setTimeout(()=>void pollBatchTask(batch,task),4000);
  }
  return;
 }
 if(job.status==='running'){
  const name=job.providerName||localJob.providerName||providerName(localJob.provider);
  const message=localJob.kind==='legend'&&job.stage?`${name} готовит легенду · этап ${job.stage}/2`:`${name} готовит ${localJob.kind==='legend'?'легенду':'резюме'}…`;
  if(!task.cancelRequested)showJob(message,false,task.studentId);
  setTimeout(()=>void pollBatchTask(batch,task),2000);
  return;
 }
 if(task.cancelRequested||job.status==='cancelled'){
  showJob('Генерация остановлена.',false,task.studentId);
  finishBatchTask(batch,task,'cancelled');
  return;
 }
 if(job.status!=='done'){
  const message=localJob.kind==='legend'&&job.stage?`Этап ${job.stage}/2: ${job.message}`:job.message;
  if(batchStoppedByProvider(job.errorCode))pauseBatch(batch,job.message);
  showJob(message,true,task.studentId);
  finishBatchTask(batch,task,'failed');
  return;
 }

 task.phase='saving';
 saveGenerationBatch();
 const saved=batchSaveQueue.then(()=>commitBatchResult(task,job.result));
 batchSaveQueue=saved.catch(()=>{});
 try{await saved;}
 catch(error){
  showJob(error.message,true,task.studentId);
  finishBatchTask(batch,task,task.cancelRequested?'cancelled':'failed');
  return;
 }
 if(localJob.kind==='legend'){
  if(task.cancelRequested){finishBatchTask(batch,task,'completed');return;}
  queueBatchPublication(batch,task);
  return;
 }
 showJob('Резюме готово. Проверь текст и вопросы ученику.',false,task.studentId);
 if(batch.kind==='package'){
  task.resumeSaved=true;
  task.phase='next';
  task.job=null;
  task.requestId=null;
  saveGenerationBatch();
  await startBatchTask(batch,task);
 }else finishBatchTask(batch,task,'completed');
}
async function commitBatchResult(task,result){
 while(saving)await delay(50);
 if(task.cancelRequested)throw Error('Генерация остановлена.');
 const job=task.job,legend=job.kind==='legend';
 const outputKey=legend?'legend':'result';
 const signatureKey=legend?'legendSignature':'resultSignature';
 const student=students.find(item=>item.id===task.studentId);
 const stored=()=>savedStudents.find(item=>item.id===task.studentId);
 const matchesResult=value=>value&&same(value[outputKey],result)&&value[signatureKey]===job.signature&&(!legend||value.legendReady===true);
 if(matchesResult(student)&&matchesResult(stored()))return;
 const outputChanged=job.beforeOutput!==undefined&&JSON.stringify(student?.[outputKey]??null)!==job.beforeOutput;
 if(!student||outputChanged||generationSignature(student,job.kind)!==job.signature){
  throw Error('Анкета или материал изменились во время генерации. Результат не записан.');
 }
 const patch={[outputKey]:result,[signatureKey]:job.signature};
 if(legend)patch.legendReady=true;
 const previous=Object.fromEntries(Object.keys(patch).map(key=>[key,student[key]]));
 Object.assign(student,patch);
 const saveError=await save({generationJobId:job.id});
 if(!matchesResult(stored())||!matchesResult(students.find(item=>item.id===task.studentId))){
  // Discard only this attempted edit, preserving concurrent changes already received from the server.
  const local=students.find(item=>item.id===task.studentId);
  if(local){
   const remote=stored();
   for(const key of Object.keys(patch))if(same(local[key],patch[key]))local[key]=remote?remote[key]:previous[key];
  }
  throw saveError||Error('Новая версия не сохранилась. Проверьте изменения в анкете.');
 }
 if(legend)currentLegendRulesVersion=result.rules_version||currentLegendRulesVersion;
 else currentRulesVersion=result.rules_version||currentRulesVersion;
 renderStudents();
 renderReadiness();
 renderResult();
 const readyField=$('#formContent [data-field="legendReady"]');
 if(readyField)readyField.checked=current().legendReady===true;
}
function queueBatchPublication(batch,task){
 task.phase='publishing';
 task.job=null;
 task.requestId=null;
 showJob('Легенда сохранена. В очереди на публикацию.',false,task.studentId);
 saveGenerationBatch();
 batchPublicationQueue=batchPublicationQueue.then(async()=>{
  if(!batch.tasks.includes(task))return;
  if(task.cancelRequested){
   showJob('Легенда сохранена локально. Публикация остановлена.',false,task.studentId);
   finishBatchTask(batch,task,'completed');
   return;
  }
  if(task.publicationStarted){
   batch.notionFailed++;
   showJob('Легенда сохранена. Публикация прервана перезагрузкой вкладки. Проверьте страницу и карту в Notion.',true,task.studentId);
   finishBatchTask(batch,task,'completed');
   return;
  }
  task.publicationStarted=true;
  saveGenerationBatch();
  try{
   await publishGeneratedLegend(task.studentId);
   showJob('Легенда и карта готовы. Ссылка добавлена в Notion.',false,task.studentId);
  }catch(error){
   if(error.stage==='map'){
    batch.mapFailed++;
    showJob('Легенда отправлена в Notion, но карта не создана: '+error.message,true,task.studentId);
   }else{
    batch.notionFailed++;
    showJob('Легенда готова, но Notion не обновлён: '+error.message,true,task.studentId);
   }
  }
  finishBatchTask(batch,task,'completed');
 }).catch(error=>{
  batch.notionFailed++;
  showJob(error.message,true,task.studentId);
  finishBatchTask(batch,task,'completed');
 });
 // Sending one legend to Notion does not use a model slot.
 void startNextGenerationBatch();
}
function restoreGenerationJobs(){
 try{
  generationBatch=JSON.parse(sessionStorage.getItem('rezumator:generation-batch'));
  if(!generationBatch?.running)generationBatch=null;
 }catch{generationBatch=null;}
 try{activeJob=JSON.parse(sessionStorage.getItem('rezumator:job'));}
 catch{activeJob=null;}
 if(generationBatch){
  const batch=generationBatch;
  batch.tasks??=[];
  batch.skipped??=0;
  batch.cancelled??=0;
  batch.notionFailed??=0;
  batch.mapFailed??=0;
  if(activeJob?.batch){
   batch.tasks.push({studentId:activeJob.studentId,phase:'generating',job:activeJob});
   activeJob=null;
   sessionStorage.removeItem('rezumator:job');
  }else if(batch.currentId&&!batch.tasks.length){
   // Older tabs saved the shifted entry before receiving its server job ID.
   showJob('Запуск задания не подтверждён. Проверьте анкету перед повторной генерацией.',true,batch.currentId);
   batch.failed++;
   pauseBatch(batch,'Не удалось восстановить прежнее задание.');
  }
  delete batch.currentId;
  for(const task of [...batch.tasks]){
   if(task.phase==='publishing')queueBatchPublication(batch,task);
   else if(task.job?.id){
    task.phase='generating';
    if(task.cancelRequested)void cancelBatchTask(task);
    void pollBatchTask(batch,task);
   }else if(task.requestId)void recoverBatchStart(batch,task);
   else void startBatchTask(batch,task);
  }
  void startNextGenerationBatch();
 }
 renderBatchControls();
 renderReadiness();
 if(activeJob)void pollJob();
}

const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitNotionEntry(studentId){
 for(let i=0;i<240;i++){
  await delay(1500);const state=await api('/api/notion/status');notionEntries=state.entries;notionContainer=state.container||notionContainer;notionWorkspaceName=state.workspace?.name||notionWorkspaceName;renderNotion();renderBatchControls();
  const entry=notionEntries[studentId];if(entry&&!['creating','updating'].includes(entry.status))return entry;
 }
 throw new Error('Notion не завершил экспорт за 6 минут. Повтор не запущен, чтобы не создать дубль.');
}
async function publishGeneratedLegendMap(studentId){
 showJob('Легенда отправлена в Notion. Создаём карту Excalidraw…',false,studentId);
 const started=await api('/api/legend/maps',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({studentId})});
 legendMapEntries[studentId]=started;renderLegendMap();
 let entry=started;
 for(let i=0;i<240;i++){
  if(entry?.status==='done'){
   if(!safeLegendMapUrl(entry.url))throw Error('Не удалось подтвердить ссылку на карту Excalidraw.');
   return entry;
  }
  if(entry?.status==='error')throw Error(entry.message||'Не удалось создать карту Excalidraw.');
  await delay(1500);
  const state=await api('/api/legend/maps');legendMapEntries=state.entries;renderLegendMap();
  entry=legendMapEntries[studentId];
  if(entry?.pageId!==started.pageId)throw Error('Страница ученика изменилась во время создания карты. Проверьте Notion.');
  showJob(entry?.message||'Создаём карту Excalidraw…',false,studentId);
 }
 throw Error('Создание карты не завершилось за 6 минут. Проверьте её статус перед повторным запуском.');
}
async function publishGeneratedLegend(studentId){
 autoNotionStudentId=studentId;renderNotion();
 showJob('Легенда готова. Отправляем в Notion…',false,studentId);
 try{
  let available=false;
  for(let i=0;i<240;i++){
   const state=await api('/api/notion/status');notionEntries=state.entries;notionContainer=state.container||notionContainer;notionWorkspaceName=state.workspace?.name||notionWorkspaceName;
   if(!state.busy){available=true;break;}
   await delay(1500);
  }
  if(!available)throw Error('Notion занят другим экспортом. Легенда сохранена локально.');
  const entry=await api('/api/notion/legend',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({studentId})});
  notionEntries[studentId]=entry;renderNotion();
  const done=['creating','updating'].includes(entry.status)?await waitNotionEntry(studentId):entry;
  if(done.status!=='done')throw Error(done.message||'Не удалось отправить легенду в Notion.');
  try{await publishGeneratedLegendMap(studentId);}catch(error){error.stage='map';throw error;}
  return done;
 }finally{autoNotionStudentId=null;renderNotion();}
}

async function startNotionBatch(){
 if(notionBatch?.running||activeJob||generationStarting||generationBatch?.running)return;
 await save();if(saving||studentChanges(savedStudents,students).length){toast('Сначала дождитесь сохранения анкет.');return;}
 await refreshNotion();const queue=studentsPendingNotion(students,notionEntries).map(s=>s.id);
 if(!queue.length){toast('Все готовые резюме уже добавлены в Notion.');renderBatchControls();return;}
 notionBatch={running:true,total:queue.length,completed:0,failed:0,message:`В Notion будет добавлено: ${queue.length}`};renderBatchControls();
 for(const id of queue){
  const student=students.find(s=>s.id===id);if(!student?.result?.resume_text?.trim())continue;
  if(notionEntryPreventsDuplicate(notionEntries[id])){notionBatch.completed++;continue;}
  notionBatch.message=`Notion: ${student.name||student.telegram||'ученик'}`;renderBatchControls();
  try{
   const entry=await api('/api/notion/pages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(structuredClone(student))});notionEntries[id]=entry;
   const done=['creating','updating'].includes(entry.status)?await waitNotionEntry(id):entry;
   if(done.status==='done')notionBatch.completed++;else notionBatch.failed++;
  }catch(e){notionBatch.failed++;notionBatch.message=e.message;}
  renderBatchControls();
 }
 notionBatch.running=false;notionBatch.message=`Экспорт в Notion завершён: ${notionBatch.completed} создано${notionBatch.failed?`, ${notionBatch.failed} не удалось`:''}. Существующие страницы пропущены.`;renderBatchControls();renderNotion();toast(notionBatch.message);
}
if($('#generateMissing'))$('#generateMissing').onclick=()=>startGenerationBatch('missing');
if($('#generateNotReady'))$('#generateNotReady').onclick=()=>startGenerationBatch('not_ready');
if($('#generateLegends'))$('#generateLegends').onclick=()=>startGenerationBatch('not_ready','legend');
if($('#generatePackages'))$('#generatePackages').onclick=()=>startGenerationBatch('missing','package');
if($('#stopGenerationBatch'))$('#stopGenerationBatch').onclick=stopGenerationBatch;
if($('#exportAllNotion'))$('#exportAllNotion').onclick=startNotionBatch;

let generationSettings=null,modelCatalog=[],modelSaving=false,modelSettingsReady=false;
const providerName=provider=>provider==='anthropic'?'Claude':'ChatGPT';
function renderModelPicker(){
 const provider=$('#generationProvider'),model=$('#generationModel'),effort=$('#generationEffort');if(!model)return;
 const available=modelCatalog.find(m=>m.model===generationSettings?.model);
 provider.value=generationSettings?.provider||'openai';provider.disabled=modelSaving||!!loginPoll;
 model.innerHTML=modelCatalog.map(m=>`<option value="${escape(m.model)}" ${m.model===generationSettings?.model?'selected':''}>${escape(m.name)}</option>`).join('');
 if(!available&&generationSettings)model.insertAdjacentHTML('afterbegin',`<option selected disabled>${escape(generationSettings.model)} (недоступна)</option>`);
 effort.innerHTML=(available?.efforts||[]).map(e=>`<option value="${escape(e)}" ${e===generationSettings?.reasoning_effort?'selected':''}>${escape(e)}</option>`).join('');
 model.disabled=modelSaving||!modelCatalog.length;effort.disabled=modelSaving||!available;$('#refreshModels').disabled=modelSaving;
 modelSettingsReady=!!available&&available.efforts.includes(generationSettings?.reasoning_effort);
 if($('#generationSubscription'))$('#generationSubscription').textContent=`Через подписку ${providerName(generationSettings?.provider)} · без API-ключа`;
 if(current())renderReadiness();
}
async function loadModels(refresh=false,provider=generationSettings?.provider){
 try{const query=new URLSearchParams();if(refresh)query.set('refresh','1');if(provider)query.set('provider',provider);const r=await api('/api/models'+(query.size?'?'+query:''));modelCatalog=r.models;generationSettings=r.settings;renderModelPicker();$('#modelSettingsStatus').textContent=modelSettingsReady?'Для резюме и легенд':'Выберите доступную модель';}
 catch(e){$('#modelSettingsStatus').textContent=e.message;modelSettingsReady=false;if(current())renderReadiness();}
}
async function saveModelChoice(model,reasoning_effort,provider=generationSettings.provider){
 if(modelSaving)return;modelSaving=true;renderModelPicker();$('#modelSettingsStatus').textContent='Сохраняем…';
 try{generationSettings=await api('/api/generation-settings',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({settings:{provider,model,reasoning_effort},before:generationSettings})});$('#modelSettingsStatus').textContent=activeJob?'Сохранено для следующих генераций':'Выбор сохранён';await loadModels(false,provider);if($('#desktopAccount')&&!$('#desktopAccount').classList.contains('hidden'))showDesktopAccount(await api('/api/status'));}
 catch(e){$('#modelSettingsStatus').textContent=e.message;try{generationSettings=await api('/api/generation-settings');}catch{}}
 finally{modelSaving=false;renderModelPicker();}
}
async function selectGenerationProvider(provider){if(modelSaving||loginPoll||provider===generationSettings?.provider)return;const before=generationSettings;modelSaving=true;renderModelPicker();try{const r=await api('/api/models?provider='+encodeURIComponent(provider));modelCatalog=r.models;modelSaving=false;generationSettings=before;await saveModelChoice(r.settings.model,r.settings.reasoning_effort,r.settings.provider);}catch(error){modelSaving=false;renderModelPicker();$('#modelSettingsStatus').textContent=error.message;throw error;}}
if($('#generationModel')){
 $('#generationProvider').onchange=e=>void selectGenerationProvider(e.target.value).catch(()=>{});
 $('#generationModel').onchange=e=>{const m=modelCatalog.find(m=>m.model===e.target.value);if(m)saveModelChoice(m.model,m.efforts.includes(generationSettings?.reasoning_effort)?generationSettings.reasoning_effort:m.defaultEffort);};
 $('#generationEffort').onchange=e=>saveModelChoice(generationSettings.model,e.target.value);
 $('#refreshModels').onclick=()=>loadModels(true);
 setInterval(async()=>{if(!loaded||modelSaving||!generationSettings||document.hidden)return;try{const settings=await api('/api/generation-settings');if(!same(settings,generationSettings)){const changedProvider=settings.provider!==generationSettings.provider;generationSettings=settings;if(changedProvider)await loadModels(false,settings.provider);else renderModelPicker();$('#modelSettingsStatus').textContent='Обновлено из другого окна';if($('#desktopAccount')&&!$('#desktopAccount').classList.contains('hidden'))showDesktopAccount(await api('/api/status'));}}catch{}},5000);
}

function studentSearchWords(value){
 return String(value??'').normalize('NFKC').toLowerCase().replaceAll('ё','е').trim().split(/\s+/)
  .map(word=>word.replace(/^(?:https?:\/\/)?(?:www\.)?t\.me\/(@?[a-z0-9_]+)(?:[/?#].*)?$/,'$1').replace(/^@/,''))
  .filter(Boolean);
}
function renderStudentList(){
 const list=$('#students'),query=$('#studentSearch').value||'',words=studentSearchWords(query);
 const entries=students.map((student,index)=>({student,index})).filter(({student})=>{
  if(!words.length)return true;
  const searchable=studentSearchWords((student.name||'')+' '+(student.telegram||''));
  return words.every(word=>searchable.some(part=>part.includes(word)));
 });
 $('#studentCount').textContent=words.length?`${entries.length} из ${students.length}`:students.length;
 $('#clearStudentSearch').hidden=!query;
 list.innerHTML=entries.map(({student:s,index})=>{
  const status=studentStatus(s);
  const handle=words.length&&s.name&&s.telegram&&s.name!==s.telegram?`<small class="student-handle">${escape(s.telegram)}</small>`:'';
  return `<button type="button" class="student ${s.id===selected?'selected':''}" data-student="${escape(s.id)}" ${s.id===selected?'aria-current="true"':''}><span class="avatar">${String(index+1).padStart(2,'0')}</span><span class="student-info"><strong>${escape(s.name||s.telegram||'Новый ученик')}</strong>${handle}<small class="${status.className}">${status.label}</small>${s.legendReady||s.legend?.legend_text?.trim()?`<small class="${s.legendReady?'ready':''}">${s.legendReady?'Легенда готова':'Есть легенда'}</small>`:''}</span></button>`;
 }).join('')||(words.length?'<p class="student-list-empty">Ученики не найдены</p>':'');
 list.querySelectorAll('[data-student]').forEach(b=>b.onclick=()=>{selected=b.dataset.student;localStorage.setItem('rezumator:selected',selected);render();});
}
function renderStudents(){
 renderStudentList();
 renderBatchControls();
}
function renderForm(){const s=current();let html='';
 if(tab==='questionnaire')html=`<div class="section-title"><div><h3>Знакомимся с учеником</h3><p>Можно заполнить только то, что уже известно.</p></div><span class="pill">Анкета</span></div><div class="fields-grid">${input('name','Имя и фамилия','Как обращаться к ученику')}${input('telegram','Telegram','@username')}${input('age','Возраст','Необязательно','number')}${input('github','GitHub','Имя пользователя')}</div>${checkbox('urgent','Резюме нужно как можно скорее')}${checkbox('resumeReady','Резюме готово')}<p class="completion-hint">Отметь после своей проверки. До этого срочность остаётся видна в списке учеников.</p>${checkbox('legendReady','Легенда готова')}<p class="section-note">Ставится после успешной генерации. Сними галочку, чтобы включить ученика в массовую генерацию легенд.</p><hr><div class="section-title"><div><h3>Прежнее резюме</h3><p>Из PDF извлечём текст для генерации.</p></div></div><label class="upload" tabindex="0" id="uploadLabel">↑ <span id="uploadTitle">${escape(s.pdfName||'Загрузить PDF')}</span><small>До 15 МБ · файл с текстовым слоем</small><input id="pdfFile" type="file" accept="application/pdf,.pdf"></label>${/^https:\/\/drive\.google\.com\//.test(s.sourceUrl)?`<a class="source-link" href="${escape(s.sourceUrl)}" target="_blank" rel="noopener noreferrer">Открыть исходный PDF из анкеты ↗</a>`:''}<details class="source-text"><summary>Текст резюме ${s.resume?'· '+s.resume.length.toLocaleString('ru')+' символов':''}</summary><textarea data-field="resume" placeholder="Или вставьте текст резюме вручную">${escape(s.resume)}</textarea></details><hr>${textarea('project','О проекте','Сфера, назначение системы, пользователи, объём данных','Размер системы — контекст проекта, а не личное достижение.')}${configurationPicker()}${textarea('tasks','Что делал ученик','Задачи, технологии, конфигурации 1С','Можно описать опыт на любом стеке. Задачи для 1С достроим сами; личный опыт и задачи коллег лучше разделить.')}${textarea('complex','Сложные задачи и результаты','Что было сложно, как решили, что изменилось')}`;
 if(tab==='settings')html=`<div class="section-title"><div><h3>Правила для этого резюме</h3><p>Твои параметры подставятся в запрос автоматически.</p></div></div><div class="settings-fixed"><strong>Город: Москва</strong><span>Общее правило курса</span></div>${input('title','Желаемая должность','Программист 1С')}<label class="field"><span>На чём сделать акцент</span><select data-field="track">${['Универсальный профиль','Торговля и склад','ERP и производство','Бухгалтерия','ЗУП и кадровый учёт','Интеграции','Ведущий разработчик'].map(t=>`<option ${t===s.track?'selected':''}>${t}</option>`).join('')}</select></label><label class="field"><span>Желаемый стаж, лет · необязательно</span><input data-field="targetExperienceYears" type="number" min="0" max="60" step="any" value="${escape(s.targetExperienceYears??'')}" placeholder="По умолчанию: 4–4,5 года"><small>Например, 3,5 = 3 года 6 месяцев. Ненулевой указанный стаж важнее дат мест работы: периоды будут пересчитаны. Пустое поле или 0 использует стандартные 4–4,5 года. Последняя работа будет указана по настоящее время.</small></label>${checkbox('showAge','Добавить возраст в резюме')}${checkbox('showGithub','Добавить GitHub, если указан')}<hr><div class="section-title"><div><h3>Места работы</h3><p>Заданные здесь значения имеют приоритет над PDF.</p></div></div><div class="section-note">Компании можно не заполнять: возьмём их из прежнего резюме или предложим подходящие компании и проекты. Периоды подберём под желаемый стаж; предложения будут отмечены в проверке.</div><div id="jobCards">${s.jobs.map((j,i)=>jobCard(j,i)).join('')}</div><button class="secondary-button" id="addJob">＋ Добавить место работы</button><hr>${metricsEditor()}<hr>${textarea('notes','Указания для генерации','Например: акцент на интеграциях; подробнее раскрыть последний проект; сократить нерелевантный опыт','Формулировки и структуру Codex выберет сам.')}`;
 if(tab==='prompt')html=`<div class="section-title"><div><h3>Запрос уже собран</h3><p>Общие правила + настройки + данные ученика.</p></div></div><div class="section-note">Это именно тот запрос, который отправится в выбранную модель. Редактировать его вручную не требуется: меняй поля анкеты и настройки.</div><textarea id="promptText" class="prompt-area" readonly aria-label="Собранный промпт">Собираем…</textarea><button id="copyPrompt" class="secondary-button">Копировать промпт</button>`;
 $('#formContent').innerHTML=(tab==='questionnaire'?renderDriveHistory(s):'')+html;
 bindDriveHistory(s);
 $('#formContent').querySelectorAll('[data-field]').forEach(el=>el.addEventListener('input',()=>{s[el.dataset.field]=el.type==='checkbox'?el.checked:el.value;scheduleSave();renderReadiness();if(['name','telegram','urgent','resumeReady','legendReady'].includes(el.dataset.field)){renderStudents();$('#candidateHeading').textContent=s.name||s.telegram||'Новый ученик';}updateStale();if(el.dataset.field==='legendReady')$('#legendReady').checked=s.legendReady===true;if(el.dataset.field==='fillMetrics')renderForm();}));
 $('#formContent').querySelectorAll('[data-job]').forEach(el=>el.addEventListener('input',()=>{s.jobs[Number(el.dataset.job)][el.dataset.key]=el.type==='checkbox'?el.checked:el.value;if(el.dataset.key==='current'&&el.checked)s.jobs[Number(el.dataset.job)].end='';scheduleSave();renderReadiness();updateStale();if(el.dataset.key==='current')renderForm();}));
 $('#formContent').querySelectorAll('[data-remove-job]').forEach(el=>el.onclick=()=>{s.jobs.splice(Number(el.dataset.removeJob),1);scheduleSave();renderForm();renderReadiness();updateStale();});
 if($('#addJob'))$('#addJob').onclick=()=>{if(s.jobs.length>=20){toast('Максимум 20 мест работы');return;}s.jobs.push({company:'',role:'',start:'',end:'',current:false,tasks:''});scheduleSave();renderForm();};
 if($('#configurationPreset')){
  const preset=$('#configurationPreset'),add=$('#addConfiguration');
  preset.onchange=()=>{add.disabled=!preset.value;};
  add.onclick=()=>{
   const value=preset.value;if(!value)return;
   const field=$('#formContent [data-field="configurations"]');
   const entries=field.value.split(/[;,\n]/).map(v=>v.trim().toLocaleLowerCase('ru'));
   if(entries.includes(value.toLocaleLowerCase('ru'))){toast('Эта конфигурация уже добавлена');return;}
   field.value=field.value.trimEnd()+(field.value.trim()?'\n':'')+value;
   field.dispatchEvent(new Event('input',{bubbles:true}));
   preset.value='';add.disabled=true;preset.focus();toast('Добавлено: '+value);
  };
 }
 $('#formContent').querySelectorAll('[data-metric]').forEach(el=>el.addEventListener('input',()=>{s.metrics[Number(el.dataset.metric)][el.dataset.key]=el.value;scheduleSave();updateStale();}));
 $('#formContent').querySelectorAll('[data-remove-metric]').forEach(el=>el.onclick=()=>{s.metrics.splice(Number(el.dataset.removeMetric),1);scheduleSave();renderForm();updateStale();});
 if($('#addMetric'))$('#addMetric').onclick=()=>{s.metrics??=[];if(s.metrics.length>=20){toast('Максимум 20 метрик');return;}s.metrics.push({label:$('#metricPreset').value,value:'',context:''});scheduleSave();renderForm();updateStale();$('#formContent [data-metric="'+(s.metrics.length-1)+'"][data-key="'+(s.metrics.at(-1).label?'value':'label')+'"]').focus();};
 if($('#pdfFile'))$('#pdfFile').onchange=upload;
 if($('#uploadLabel'))$('#uploadLabel').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#pdfFile').click();}};
 if(tab==='prompt'){api('/api/prompt',{method:'POST',body:JSON.stringify(s)}).then(r=>{if(tab==='prompt'&&s.id===selected){$('#promptText').value=r.prompt;currentRulesVersion=r.rules_version||'';updateStale();}}).catch(e=>toast(e.message));$('#copyPrompt').onclick=()=>copy($('#promptText').value);}
}
function jobCard(j,i){const f=(key,label,type='text')=>`<label class="field"><span>${label}</span><input type="${type}" data-job="${i}" data-key="${key}" value="${escape(j[key])}" ${key==='end'&&j.current?'disabled':''}></label>`;return `<div class="job-card"><div class="job-card-head"><strong>Место работы ${i+1}</strong><button class="danger-link" data-remove-job="${i}">Убрать</button></div><div class="fields-grid">${f('company','Компания')}${f('role','Должность')}${f('start','Начало','month')}${f('end','Окончание','month')}</div><label class="check-label"><input data-job="${i}" data-key="current" type="checkbox" ${j.current?'checked':''}>Работает сейчас</label><label class="field"><span>Задачи и проект · необязательно</span><textarea data-job="${i}" data-key="tasks" placeholder="Можно оставить пустым — задачи для этой работы достроим из общего контекста">${escape(j.tasks)}</textarea></label></div>`;}
function renderReadiness(){const c=completeness(current()),n=c.filter(x=>x.ok).length;$('#readinessCount').textContent=`${n} / ${c.length}`;$('#readinessBar').value=n;$('#inputChecks').innerHTML=c.map(x=>`<div class="input-check ${x.ok?'ok':''}"><span class="check-symbol">${x.ok?'✓':'·'}</span><div>${x.label}${!x.ok?`<small>${x.hint}</small>${x.field?`<button class="check-action" data-jump-field="${x.field}">Указать конфигурации →</button>`:''}`:''}</div></div>`).join('');$('#inputChecks').querySelectorAll('[data-jump-field]').forEach(b=>b.onclick=()=>{tab='questionnaire';setTab();renderForm();const field=b.dataset.jumpField==='configurations'?$('#configurationPreset'):$('#formContent [data-field="'+b.dataset.jumpField+'"]');field?.scrollIntoView({behavior:'smooth',block:'center'});field?.focus({preventScroll:true});});$('#generate').disabled=!connected||!modelSettingsReady||modelSaving||!!activeJob||generationStarting||generationBatch?.running||notionBatch?.running||(resultView==='legend'&&!current().result?.resume_text?.trim());renderJobStatus();}
function updateStale(){updateLegendStale();const s=current(),el=$('#stale');if(!el)return;const oldRules=currentRulesVersion&&s.result?.rules_version!==currentRulesVersion;const changed=s.resultSignature!==signature(s);el.classList.toggle('hidden',!oldRules&&!changed);el.textContent=oldRules?'Правила генерации обновились. Это резюме создано по прежним правилам — сгенерируй новую версию.':'Исходные данные изменились. Сгенерируй новую версию, чтобы учесть правки.';}
function renderResultMode(){
 const legend=resultView==='legend',matcher=resultView==='matcher',s=current();
 if(matcherUpload&&(!matcher||matcherUpload.studentId!==selected))matcherUpload=null;
 $$('.result-tab').forEach(b=>{const on=b.dataset.resultView===resultView;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));});
 $('#resultHeading').textContent=matcher?'Проверка резюме по признакам':legend?'Легенда для собеседования':'Резюме и проверка';
 $('#resumeReadiness').classList.toggle('hidden',legend||matcher);$('#legendIntro').classList.toggle('hidden',!legend);
 $('.generate-area').classList.toggle('hidden',matcher);
 $('#generate').textContent=legend?'Сгенерировать легенду':'Сгенерировать резюме';
 $('#copyLegendRules').onclick=async()=>{try{const r=await api('/api/legend/rules');await copy(r.prompt);}catch(e){toast(e.message);}};
 $('#legendNotes').value=s.legendNotes||'';
 $('#legendReady').checked=s.legendReady===true;
 $('#legendReady').onchange=e=>{s.legendReady=e.target.checked;scheduleSave();renderStudents();renderForm();};
 $('#legendNotes').oninput=e=>{s.legendNotes=e.target.value;scheduleSave();updateLegendStale();};
 $('#legendSourceHint').textContent=s.result?.resume_text?.trim()?'Основа: текст в редакторе резюме, включая ручные правки.':'Сначала создай резюме во вкладке «Резюме».';
 renderReadiness();
}
function updateLegendStale(){
 const s=current(),el=$('#legendStale');if(!s||!el)return;
 const oldRules=currentLegendRulesVersion&&s.legend?.rules_version!==currentLegendRulesVersion;
 const changed=s.legendSignature!==legendSignature(s);
 el.classList.toggle('hidden',!oldRules&&!changed);
 el.textContent=oldRules?'Правила легенды обновились. Сгенерируй новую версию.':'Резюме, анкета или указания изменились. Обнови легенду, чтобы рассказ им соответствовал.';
}
function legendCards(plan){
 if(!plan)return '';
 const fields=[['problem','Проблема'],['standard_gap','Зачем доработка'],['own_contribution','Мой вклад'],['solution','Решение'],['data_example','Пример пути данных'],['verification','Проверка'],['result','Результат'],['limits','Ограничения']];
 return `<div class="result-details"><details><summary>Карточки кейсов при генерации · ${plan.cases.length}</summary><p>${escape(plan.profile)}</p>${plan.cases.map(c=>`<div class="audit-item"><strong>${escape(c.title)}</strong><p>${escape(plan.employers.find(e=>e.id===c.employer_id)?.company||'')}</p>${fields.map(([key,label])=>`<p><b>${label}:</b> ${escape(c[key])}</p>`).join('')}</div>`).join('')}<button type="button" id="downloadLegendCards" class="secondary-button">Скачать карточки JSON</button><small>Карточки отражают результат генерации. Ручные правки текста легенды не изменяют их автоматически.</small></details></div>`;
}
function renderLegend(){
 const s=current(),r=s.legend;$('#versionLabel').textContent=r?'Есть легенда':'Черновик';
 if(!r){$('#resultContent').innerHTML='<div class="empty-result"><div class="paper-icon"><i></i><i></i><i></i></div><h3>От резюме к рассказу</h3><p>Короткий рассказ, 3–4 опорных кейса, личный вклад, масштаб и 2–3 факапа только в тесте. Затем вопросы по этим кейсам.</p></div>';return;}
 const labels={present:'Есть',missing:'Не хватает',clarify:'Уточнить',not_applicable:'Не требуется'};
 $('#resultContent').innerHTML=`<div id="legendStale" class="stale hidden"></div><div class="result-actions"><button class="secondary-button" id="copyLegend">Копировать легенду</button><button class="secondary-button" id="downloadLegend">Скачать легенду TXT</button><button class="secondary-button" id="editLegend">Редактировать текст</button><button class="secondary-button" id="saveLegendStudent">Сохранить анкету</button></div><div class="notion-export" id="notionExport"></div><p class="result-summary">${escape(r.summary)}</p><article class="legend-reading" id="legendPreview" aria-label="Легенда для собеседования">${legendHtml(r.legend_text)}</article><textarea class="resume-output legend-output hidden" id="legendOutput" aria-label="Редактор легенды">${escape(r.legend_text)}</textarea>${legendCards(r.case_plan)}<div class="result-details"><details open><summary>Что дополнено · ${r.changes.length}</summary><ul>${r.changes.map(c=>`<li>${escape(c)}</li>`).join('')}</ul></details><details><summary>Проверка согласованности</summary>${r.checks.map(c=>`<div class="audit-item ${c.status}"><strong>${escape(c.label)}</strong><span class="tag">${labels[c.status]||'Уточнить'}</span><p>${escape(c.detail)}</p>${c.evidence?`<small>Основание: ${escape(c.evidence)}</small>`:''}</div>`).join('')}</details><details><summary>Что уточнить у ученика · ${r.questions.length}</summary><ul>${r.questions.map(q=>`<li>${escape(q)}</li>`).join('')}</ul></details></div>`;
 $('#legendOutput').oninput=e=>{r.legend_text=normalizeResumeText(e.target.value);scheduleSave();};
 $('#editLegend').onclick=()=>{const editing=$('#legendOutput').classList.contains('hidden');$('#legendOutput').classList.toggle('hidden',!editing);$('#legendPreview').classList.toggle('hidden',editing);$('#editLegend').textContent=editing?'Готово, показать оформление':'Редактировать текст';if(editing)$('#legendOutput').focus();else $('#legendPreview').innerHTML=legendHtml(r.legend_text);};
 if($('#downloadLegendCards'))$('#downloadLegendCards').onclick=()=>download(`${filename(s)}-кейсы.json`,JSON.stringify(r.case_plan,null,2),'application/json');
 $('#copyLegend').onclick=()=>copy(r.legend_text);
 $('#downloadLegend').onclick=()=>download(`${filename(s)}-легенда.txt`,r.legend_text,'text/plain;charset=utf-8');
 $('#saveLegendStudent').onclick=()=>download(`${filename(s)}.json`,JSON.stringify(s,null,2),'application/json');
 renderNotion();updateLegendStale();
}
let matcherTags=(()=>{try{const saved=JSON.parse(localStorage.getItem('rezumator:matcher-tags')||'null');return Array.isArray(saved)?parseTags(saved):[...MATCHER_PRESETS[0].tags];}catch{return [...MATCHER_PRESETS[0].tags];}})();
const matcherState={source:'auto',text:'',fileName:'',showHighlight:false};
let matcherUpload=null;
function saveMatcherTags(){try{localStorage.setItem('rezumator:matcher-tags',JSON.stringify(matcherTags));}catch{}}
function resolveMatcherText(){
 const s=current();
 if(matcherState.source==='custom'||matcherState.source==='file')return {text:matcherState.text,label:matcherState.source==='file'?`Файл: ${matcherState.fileName}`:'Свой текст'};
 const generated=s?.result?.resume_text;
 if(s?.resume?.trim()&&(matcherState.source==='source'||!generated?.trim()))return {text:s.resume,label:'Исходное резюме из анкеты',title:s.title};
 if(generated?.trim())return {text:generated,label:'Готовое резюме ученика',title:s.title};
 return {text:'',label:'Вставьте текст или загрузите файл'};
}
function setMatcherSource(source,text='',fileName=''){
 matcherUpload=null;
 Object.assign(matcherState,{source,text,fileName});
}
function matcherUploadLabel(){
 return matcherUpload?'Читаем файл…':matcherState.fileName||'Загрузить PDF для мэтча';
}
function updateMatcherUploadLabel(){
 const title=$('#matcherUploadTitle');
 if(title)title.textContent=matcherUploadLabel();
}
function matcherScoreTone(score,total){
 if(!total)return 'neutral';
 if(score>=75)return 'high';
 if(score>=40)return 'mid';
 return 'low';
}
function updateMatcherResults(){
 const container=$('#matcherResults');if(!container)return;
 const text=$('#matcherText')?.value??'';
 const audit=auditHhResume(text,{title:resolveMatcherText().title});
 const res=matchResume(text,matcherTags);
 const auditTone=matcherScoreTone(audit.score,audit.totalCount);
 const tagTone=matcherScoreTone(res.score,res.totalCount);
 const issuesCount=audit.checks.filter(c=>c.status!=='ok').length;
 $('#versionLabel').textContent=audit.totalCount?`Чек-лист ${audit.score}% · Теги ${res.totalCount?res.score+'%':'—'}`:(res.totalCount?`Теги ${res.score}%`:'Нет текста');
 const countEl=$('#matcherCharCount');
 if(countEl)countEl.textContent=text.trim()?`${text.length.toLocaleString('ru')} симв.`:'Пусто';
 const auditHtml=audit.totalCount?`<div class="matcher-audit">
  <div class="matcher-score-card ${auditTone}">
   <div class="matcher-score-head">
    <div><span class="matcher-score-value">${audit.score}%</span><span class="matcher-score-sub">Чек-лист hh.ru · ${audit.passedCount} из ${audit.totalCount}${issuesCount?` · правок: ${issuesCount}`:' · всё ок'}</span></div>
    <button type="button" class="secondary-button matcher-copy-fixes" id="matcherCopyFixes">${issuesCount?'Скопировать правки для ученика':'Скопировать итог'}</button>
   </div>
   <progress class="matcher-bar" max="100" value="${audit.score}" aria-hidden="true"></progress>
  </div>
  <div class="matcher-audit-list">${audit.checks.map(c=>`<div class="matcher-audit-row ${c.status}"><span class="matcher-audit-icon">${c.status==='ok'?'✓':c.status==='warn'?'!':'✕'}</span><div><strong>${escape(c.label)}</strong><small>${escape(c.detail)}</small></div></div>`).join('')}</div>
 </div>`:'';
 const tagsHtml=`<div class="matcher-score-card ${tagTone}"><div class="matcher-score-head"><div><span class="matcher-score-value">${res.totalCount?res.score+'%':'—'}</span><span class="matcher-score-sub">${res.totalCount?`Навыки: совпало ${res.matchedCount} из ${res.totalCount}`:'Добавьте навыки или выберите пресет'}</span></div></div><progress class="matcher-bar" max="100" value="${res.score}" aria-hidden="true"></progress></div>${res.totalCount?`<div class="matcher-groups"><div class="matcher-group"><h4>Найдено · ${res.matched.length}</h4><div class="matcher-chips">${res.matched.length?res.matched.map(item=>`<span class="matcher-chip hit">${escape(item.tag)}<b>×${item.count}</b></span>`).join(''):'<span class="matcher-empty">Пока нет совпадений</span>'}</div></div><div class="matcher-group"><h4>Не найдено · ${res.missing.length}</h4><div class="matcher-chips">${res.missing.length?res.missing.map(item=>`<span class="matcher-chip miss">${escape(item.tag)}</span>`).join(''):'<span class="matcher-empty">Все признаки найдены</span>'}</div></div></div>`:''}${text.trim()&&res.matched.length?`<details class="matcher-highlight" ${matcherState.showHighlight?'open':''}><summary>Подсветка совпадений в тексте</summary><pre class="matcher-preview">${highlightResumeHtml(text,res.matched)}</pre></details>`:''}`;
 container.innerHTML=auditHtml+tagsHtml;
 const copyFixes=$('#matcherCopyFixes');
 if(copyFixes)copyFixes.onclick=()=>copy(formatAuditFeedback(audit));
 const details=container.querySelector('.matcher-highlight');
 if(details)details.ontoggle=()=>{matcherState.showHighlight=details.open;};
}
async function loadMatcherFile(file){
 if(!file||resultView!=='matcher')return;
 if(file.size>15_000_000){
  matcherUpload=null;
  updateMatcherUploadLabel();
  toast('Файл должен быть меньше 15 МБ');
  return;
 }
 const upload={studentId:selected};
 matcherUpload=upload;
 updateMatcherUploadLabel();
 const lower=file.name.toLowerCase();
 let text='',meta='',error;
 try{
  if(lower.endsWith('.pdf')||file.type==='application/pdf'){
   const r=await api('/api/pdf',{method:'POST',headers:{'Content-Type':'application/pdf'},body:file});
   text=r.text;
   meta=r.pages?` · ${r.pages} стр.`:'';
  }else if(lower.endsWith('.docx')||file.type==='application/vnd.openxmlformats-officedocument.wordprocessingml.document'){
   const r=await api('/api/docx',{method:'POST',headers:{'Content-Type':'application/vnd.openxmlformats-officedocument.wordprocessingml.document'},body:file});
   text=r.text;
  }else if(lower.endsWith('.txt')||lower.endsWith('.md')||file.type==='text/plain'){
   text=(await file.text()).slice(0,120_000);
   if(!text.trim())throw new Error('Текстовый файл пуст.');
  }else{
   throw new Error('Поддерживаются файлы PDF, DOCX и TXT.');
  }
 }catch(err){
  error=err;
 }
 if(matcherUpload!==upload||selected!==upload.studentId||resultView!=='matcher')return;
 if(error){
  matcherUpload=null;
  updateMatcherUploadLabel();
  toast(error.message||'Не удалось прочитать файл');
  return;
 }
 setMatcherSource('file',text,file.name+meta);
 renderMatcher();
 toast(`Прочитан файл: ${file.name}${meta}`);
}
async function uploadMatcherFile(e){
 const file=e.target.files?.[0];
 e.target.value='';
 await loadMatcherFile(file);
}
function renderMatcher(){
 const s=current();
 const resolved=resolveMatcherText();
 const hasGenerated=Boolean(s?.result?.resume_text?.trim());
 const hasSource=Boolean(s?.resume?.trim());
 $('#resultContent').innerHTML=`<div class="matcher-panel">
  <div class="matcher-block">
   <div class="matcher-block-head"><strong>Признаки / навыки</strong><button type="button" class="danger-link" id="matcherClearTags" ${matcherTags.length?'':'disabled'}>Очистить список</button></div>
   <div class="matcher-presets">${MATCHER_PRESETS.map(p=>`<button type="button" class="matcher-preset" data-preset="${escape(p.id)}">+ ${escape(p.label)}</button>`).join('')}</div>
   <form id="matcherTagForm" class="matcher-tag-form"><input id="matcherTagInput" type="text" placeholder="Добавить навык (или список через запятую; синонимы через /)" autocomplete="off"><button type="submit" class="secondary-button">Добавить</button></form>
   <div class="matcher-tags" id="matcherTagList">${matcherTags.length?matcherTags.map((tag,i)=>`<span class="matcher-tag">${escape(tag)}<button type="button" data-remove-tag="${i}" aria-label="Удалить ${escape(tag)}">×</button></span>`).join(''):'<span class="matcher-empty">Список признаков пуст — добавьте теги или выберите пресет выше.</span>'}</div>
  </div>
  <div class="matcher-block">
   <div class="matcher-block-head"><strong>Резюме для проверки</strong><span class="matcher-meta"><span id="matcherSourceLabel">${escape(resolved.label)}</span> · <span id="matcherCharCount"></span></span></div>
   <label class="upload matcher-dropzone" tabindex="0" id="matcherDropzone">↑ <span id="matcherUploadTitle">${escape(matcherUploadLabel())}</span><small>Перетащите PDF сюда или нажмите для выбора · также поддерживаются DOCX и TXT (до 15 МБ)</small><input id="matcherFile" type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain"></label>
   <div class="matcher-sources">
    <button type="button" class="secondary-button" id="matcherUseGenerated" ${hasGenerated?'':'disabled'}>Из готового резюме</button>
    <button type="button" class="secondary-button" id="matcherUseSource" ${hasSource?'':'disabled'}>Из исходного резюме</button>
    <button type="button" class="text-button matcher-clear-text" id="matcherClearText">Очистить</button>
   </div>
   <textarea id="matcherText" class="matcher-textarea" placeholder="Или вставьте текст резюме вручную">${escape(resolved.text)}</textarea>
  </div>
  <div id="matcherResults"></div>
 </div>`;
 const addFromInput=()=>{
  const input=$('#matcherTagInput');
  const added=parseTags(input.value);
  if(!added.length)return;
  matcherTags=parseTags([...matcherTags,...added]);
  saveMatcherTags();
  input.value='';
  renderMatcher();
  $('#matcherTagInput')?.focus();
 };
 $('#matcherTagForm').onsubmit=e=>{e.preventDefault();addFromInput();};
 $('#matcherTagInput').onkeydown=e=>{if(e.key===','){e.preventDefault();addFromInput();}};
 $('#matcherClearTags').onclick=()=>{matcherTags=[];saveMatcherTags();renderMatcher();};
 $('#resultContent').querySelectorAll('[data-remove-tag]').forEach(btn=>btn.onclick=()=>{matcherTags.splice(Number(btn.dataset.removeTag),1);saveMatcherTags();renderMatcher();});
 $('#resultContent').querySelectorAll('[data-preset]').forEach(btn=>btn.onclick=()=>{const preset=MATCHER_PRESETS.find(p=>p.id===btn.dataset.preset);if(!preset)return;matcherTags=parseTags([...matcherTags,...preset.tags]);saveMatcherTags();renderMatcher();toast(`Добавлен пресет: ${preset.label}`);});
 $('#matcherUseGenerated').onclick=()=>{setMatcherSource('generated');renderMatcher();};
 $('#matcherUseSource').onclick=()=>{setMatcherSource('source');renderMatcher();};
 $('#matcherFile').onchange=uploadMatcherFile;
 const dropzone=$('#matcherDropzone');
 dropzone.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#matcherFile').click();}};
 dropzone.ondragover=e=>{e.preventDefault();dropzone.classList.add('dragover');};
 dropzone.ondragleave=()=>dropzone.classList.remove('dragover');
 dropzone.ondrop=e=>{e.preventDefault();dropzone.classList.remove('dragover');const file=e.dataTransfer?.files?.[0];if(file)void loadMatcherFile(file);};
 $('#matcherClearText').onclick=()=>{setMatcherSource('custom');renderMatcher();$('#matcherText')?.focus();};
 $('#matcherText').oninput=e=>{
  setMatcherSource('custom',e.target.value);
  updateMatcherUploadLabel();
  $('#matcherSourceLabel').textContent='Свой текст';
  updateMatcherResults();
 };
 updateMatcherResults();
}
function renderResult(){renderResultMode();if(resultView==='matcher'){renderMatcher();return;}if(resultView==='legend'){renderLegend();return;}const s=current(),r=s.result;$('#versionLabel').textContent=r?'Есть результат':'Черновик';if(!r){$('#resultContent').innerHTML='<div class="empty-result"><div class="paper-icon"><i></i><i></i><i></i></div><h3>Здесь появится резюме</h3><p>Заполни анкету или загрузи PDF. Мы соберём текст и покажем, какие сведения стоит дополнить.</p></div>';return;}
 const cleanResume=normalizeResumeText(r.resume_text);if(cleanResume!==r.resume_text){r.resume_text=cleanResume;scheduleSave();}
 const labels={present:'Есть',missing:'Не хватает',clarify:'Уточнить',not_applicable:'Не требуется'};
 $('#resultContent').innerHTML=`<div id="stale" class="stale hidden">Исходные данные изменились. Сгенерируй новую версию, чтобы учесть правки.</div><div class="result-actions"><button class="secondary-button" id="copyResume">Копировать</button><button class="secondary-button" id="downloadTxt">Скачать TXT</button><button class="secondary-button" id="printPdf">Скачать PDF</button><button class="secondary-button" id="downloadJson">Сохранить анкету</button></div><div class="notion-export" id="notionExport"></div><p class="result-summary">${escape(r.summary)}</p><textarea class="resume-output" id="resumeOutput" aria-label="Редактор готового резюме">${escape(r.resume_text)}</textarea><div class="result-details"><details open><summary>Проверка резюме · ${r.checks.filter(c=>c.status==='missing'||c.status==='clarify').length} уточнений</summary>${r.checks.map(c=>`<div class="audit-item ${c.status}"><strong>${escape(c.label)}</strong><span class="tag">${labels[c.status]||'Уточнить'}</span><p>${escape(c.detail)}</p>${c.evidence?`<small>Основание: ${escape(c.evidence)}</small>`:''}</div>`).join('')}</details><details ${r.questions.length?'open':''}><summary>Вопросы ученику · ${r.questions.length}</summary><ul>${r.questions.map(q=>`<li>${escape(q)}</li>`).join('')}</ul></details><details><summary>Что изменено</summary><ul>${r.changes.map(q=>`<li>${escape(q)}</li>`).join('')}</ul></details></div>`;
 $('#resumeOutput').oninput=e=>{r.resume_text=normalizeResumeText(e.target.value);scheduleSave();updateLegendStale();};
 $('#copyResume').onclick=()=>copy(r.resume_text);$('#downloadTxt').onclick=()=>download(`${filename(s)}.txt`,r.resume_text,'text/plain;charset=utf-8');$('#downloadJson').onclick=()=>download(`${filename(s)}.json`,JSON.stringify(s,null,2),'application/json');$('#printPdf').onclick=()=>exportPdf(s,r,$('#printPdf'));renderNotion();updateStale();
}
function safeNotionUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&['notion.so','www.notion.so','app.notion.com','www.notion.com'].includes(u.hostname)?u.href:null;}catch{return null;}}
let legendMapEntries={},legendMapTimer;
function safeLegendMapUrl(value){try{const u=new URL(value);return u.origin==='https://excalidraw.com'&&u.pathname==='/'&&/^#json=[a-zA-Z0-9_-]+,[a-zA-Z0-9_-]{22}$/.test(u.hash)?u.href:null;}catch{return null;}}
function renderLegendMap(){
 const container=$('#legendMap');if(!container)return;const s=current(),entry=legendMapEntries[s.id],url=safeLegendMapUrl(entry?.url),busy=entry?.status==='running';
 container.innerHTML=`<div class="result-actions"><button class="secondary-button" id="createLegendMap" ${busy||autoNotionStudentId?'disabled':''}>${busy?'Создаём карту…':url?'Обновить карту в Excalidraw':'Создать карту в Excalidraw'}</button>${url?`<a class="secondary-button" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Открыть карту легенды ↗</a>`:''}</div><small>После генерации создаётся автоматически из актуальной легенды Notion. Ссылка появится там же. После ручных правок карту можно обновить этой кнопкой.</small><p class="notion-status ${entry?.status==='error'?'error':''}" role="status">${escape(entry?.message||'')}</p>`;
 $('#createLegendMap').onclick=async()=>{const studentId=current().id;$('#createLegendMap').disabled=true;try{legendMapEntries[studentId]=await api('/api/legend/maps',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({studentId})});renderLegendMap();scheduleLegendMapPoll();}catch(e){toast(e.message);renderLegendMap();}};
}
function scheduleLegendMapPoll(){clearTimeout(legendMapTimer);legendMapTimer=setTimeout(refreshLegendMaps,2000);}
async function refreshLegendMaps(){try{const result=await api('/api/legend/maps');legendMapEntries=result.entries;renderLegendMap();if(Object.values(legendMapEntries).some(e=>e.status==='running'))scheduleLegendMapPoll();}catch{if(Object.values(legendMapEntries).some(e=>e.status==='running'))scheduleLegendMapPoll();}}
function renderNotion(){
 const container=$('#notionExport');if(!container)return;
 const s=current(),entry=notionEntries[s.id],url=safeNotionUrl(entry?.url),busy=['creating','updating'].includes(entry?.status),uncertain=entry?.status==='uncertain';
 const existing=Boolean(entry?.pageId&&url),batchBusy=Boolean(notionBatch?.running||autoNotionStudentId);
 const link=url?`<a class="secondary-button notion-link" href="${escape(url)}" target="_blank" rel="noopener noreferrer">Открыть резюме в NOTION ↗</a>`:'';
 const hubUrl=safeNotionUrl(entry?.hubUrl),hubLink=hubUrl?`<a class="secondary-button notion-link" href="${escape(hubUrl)}" target="_blank" rel="noopener noreferrer">Открыть страницу ученика ↗</a>`:'';
 const folderUrl=safeNotionUrl(notionContainer?.url),folderLink=folderUrl?`<a class="secondary-button notion-link" href="${escape(folderUrl)}" target="_blank" rel="noopener noreferrer">Открыть папку резюме ↗</a>`:'';
 container.innerHTML=`<div class="result-actions">${hubLink}${link}${folderLink}<button class="secondary-button" id="writeNotion" ${busy||uncertain||batchBusy?'disabled':''}>${autoNotionStudentId===s.id?'Отправляем легенду в Notion…':autoNotionStudentId?'Notion занят отправкой другой легенды…':batchBusy?'Идёт массовый экспорт…':busy?(existing?'Обновляем страницу…':'Создаём страницу…'):(existing?'Обновить страницу в NOTION':'Создать страницу в NOTION')}</button></div>${existing?'<label class="check-label"><input type="checkbox" id="replaceNotionLegend"> Заменить легенду в Notion текущей легендой резюматора</label>':''}<small>${existing?'Обновит резюме. Существующая легенда в Notion сохраняется, пока вы явно не выберете её замену. После новой генерации легенда и карта обновляются автоматически. Проверки остаются в резюматоре. Прежняя версия сохраняется на компьютере.':escape(notionWorkspaceName||'Ваше пространство Notion')+' · Папка «Резюме учеников» · Резюме и легенда, если она есть'}</small><div id="legendMap"></div><p class="notion-status ${entry?.status==='error'||entry?.status==='update_error'||uncertain?'error':''}" role="status">${escape(entry?.message||'')}</p>`;
 renderLegendMap();
 $('#writeNotion').onclick=async()=>{
  const snapshot=structuredClone(current());if(existing)snapshot.replaceNotionLegend=$('#replaceNotionLegend')?.checked===true;const button=$('#writeNotion');button.disabled=true;button.textContent='Подключаемся к Notion…';
  try{const entry=await api(existing?'/api/notion/pages/update':'/api/notion/pages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(snapshot)});notionEntries[snapshot.id]=entry;renderNotion();if(['creating','updating'].includes(entry.status))scheduleNotionPoll();}
  catch(e){toast(e.message);renderNotion();}
 };
}
function scheduleNotionPoll(){clearTimeout(notionTimer);notionTimer=setTimeout(refreshNotion,2000);}
async function refreshNotion(){
 await refreshLegendMaps();
 try{const state=await api('/api/notion/status');notionEntries=state.entries;notionContainer=state.container||null;notionWorkspaceName=state.workspace?.name||'';renderNotion();renderBatchControls();if(Object.values(notionEntries).some(e=>['creating','updating'].includes(e.status)))scheduleNotionPoll();}
 catch{if(Object.values(notionEntries).some(e=>['creating','updating'].includes(e.status)))scheduleNotionPoll();}
}
async function exportPdf(s,r,button){
 button.disabled=true;button.textContent='Создаём PDF…';
 try{
  const response=await fetch('/api/export/pdf',{method:'POST',headers:{'x-rezumator-token':token,'Content-Type':'application/json'},body:JSON.stringify({resume_text:normalizeResumeText(r.resume_text),name:filename(s),candidate:{name:s.name,title:s.title,telegram:s.telegram,github:s.github,age:s.age,showAge:s.showAge,showGithub:s.showGithub}})});
  if(!response.ok){let data;try{data=await response.json();}catch{}throw new Error(data?.error||'Не удалось создать PDF');}
  const blob=await response.blob();download(`${filename(s)}.pdf`,blob,'application/pdf');toast('PDF готов. Проверь загрузки браузера.');
 }catch(e){toast(e.message||'Не удалось скачать PDF');}
 finally{button.disabled=false;button.textContent='Скачать PDF';}
}
function filename(s){return '1с-резюматор-'+(s.name||s.telegram||s.id).replace(/[^а-яёa-z0-9_-]/gi,'_');}
function download(name,text,type){const url=URL.createObjectURL(new Blob([text],{type}));const a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
async function copy(t){try{await navigator.clipboard.writeText(t);toast('Скопировано');}catch{toast('Не удалось скопировать. Выделите текст и нажмите ⌘C.');}}
function render(){renderStudents();$('#candidateHeading').textContent=current().name||current().telegram||'Новый ученик';renderForm();renderReadiness();renderResult();}
async function upload(e){const file=e.target.files[0];if(!file)return;if(file.size>15000000){toast('PDF должен быть меньше 15 МБ');return;}const s=current();$('#uploadTitle').textContent='Извлекаем текст…';try{const r=await api('/api/pdf',{method:'POST',headers:{'Content-Type':'application/pdf'},body:file});s.resume=r.text;s.pdfName=file.name;scheduleSave();if(selected===s.id){renderForm();renderReadiness();updateStale();}toast(`PDF прочитан: ${r.pages} стр.`);}catch(err){toast(err.message);if(selected===s.id)renderForm();}}
function renderJobStatus(){
 const message=jobMessages.get(selected);
 const ownBatchTask=generationBatch?.tasks?.find(task=>task.studentId===selected);
 const ownJob=activeJob?.studentId===selected;
 const status=message||(ownBatchTask?{text:ownBatchTask.phase==='publishing'?'Публикуем легенду…':'Материал в обработке…',error:false}:null)||(ownJob?{text:activeJob.kind==='legend'?'Codex готовит легенду…':'Codex готовит резюме…',error:false}:null);
 $('#jobStatus').textContent=status?.text||'';
 $('#jobStatus').classList.toggle('hidden',!status);
 $('#jobStatus').classList.toggle('error',Boolean(status?.error));
 $('#cancel').classList.toggle('hidden',!ownJob&&!ownBatchTask);
 $('#cancel').disabled=Boolean(ownBatchTask&&(!ownBatchTask.job?.id||ownBatchTask.phase!=='generating'||ownBatchTask.cancelRequested));
}
function showJob(text,error=false,studentId=activeJob?.studentId||startingStudentId||selected){jobMessages.set(studentId,{text,error});renderJobStatus();}
async function pollJob(){
 if(!activeJob)return;const localJob=activeJob;
 try{
  const j=await api('/api/jobs/'+localJob.id);if(!activeJob||activeJob.id!==j.id)return;
  if(j.status==='running'){const name=j.providerName||localJob.providerName||providerName(localJob.provider);showJob(localJob.kind==='legend'?`${name} раскрывает проекты, личный вклад и нагрузки…`:`${name} готовит резюме и проверяет параметры…`,false,localJob.studentId);setTimeout(pollJob,2000);return;}
  let notionError=null,mapError=null;
  if(j.status==='done'){
   const s=students.find(x=>x.id===localJob.studentId);
   if(s){if(localJob.kind==='legend'){s.legend=j.result;s.legendSignature=localJob.signature;s.legendReady=true;currentLegendRulesVersion=j.result.rules_version||currentLegendRulesVersion;}else{s.result=j.result;s.resultSignature=localJob.signature;currentRulesVersion=j.result.rules_version||currentRulesVersion;}scheduleSave();if(localJob.kind==='legend')await save();
    if(localJob.kind==='legend')try{
     const stored=savedStudents.find(x=>x.id===s.id);
     if(!stored?.legendReady||!same(stored.legend,s.legend))throw Error('Сначала дождитесь сохранения новой легенды на компьютере.');
     await publishGeneratedLegend(s.id);
    }catch(e){if(e.stage==='map')mapError=e.message;else notionError=e.message;}
   }
   const message=localJob.kind==='legend'?(notionError?'Легенда готова, но Notion не обновлён: '+notionError:mapError?'Легенда готова и отправлена в Notion, но карта не создана: '+mapError:'Легенда и карта готовы. Ссылка добавлена в Notion. Проверь рассказ и предложенные детали.'):'Резюме готово. Проверь текст и вопросы ученику.';
   showJob(message,Boolean(notionError||mapError),localJob.studentId);toast(notionError||mapError?message:localJob.kind==='legend'?'Легенда и карта готовы в Notion':'Резюме готово');
  }else showJob(j.status==='error'&&localJob.kind==='legend'&&j.stage?`Этап ${j.stage}/2: ${j.message}`:j.message,j.status==='error',localJob.studentId);
  activeJob=null;sessionStorage.removeItem('rezumator:job');$('#cancel').classList.add('hidden');renderStudents();renderReadiness();renderResult();
  const readyField=$('#formContent [data-field="legendReady"]');if(readyField)readyField.checked=current().legendReady===true;
 }catch(e){if(e.status===404||e.status===403){showJob(e.message,true,localJob.studentId);activeJob=null;sessionStorage.removeItem('rezumator:job');$('#cancel').classList.add('hidden');renderReadiness();renderBatchControls();}else{showJob('Связь с локальным сервером прервалась. Пробуем восстановить…',true,localJob.studentId);setTimeout(pollJob,4000);}}
}
$('#generate').onclick=async()=>{
 if(activeJob||generationStarting||generationBatch?.running||notionBatch?.running)return;
 const s=structuredClone(current()),kind=resultView,name=providerName(generationSettings?.provider);generationStarting=true;startingStudentId=s.id;renderReadiness();showJob(kind==='legend'?'Готовим рассказ по резюме…':`Запускаем ${name}…`,false,s.id);
 try{
  const j=await api(kind==='legend'?'/api/legend/generate':'/api/generate',{method:'POST',body:JSON.stringify(s)});
  activeJob={id:j.id,studentId:s.id,kind,provider:j.provider,providerName:j.providerName,signature:kind==='legend'?legendSignature(s):signature(s)};
  sessionStorage.setItem('rezumator:job',JSON.stringify(activeJob));renderJobStatus();renderBatchControls();setTimeout(pollJob,1200);
 }catch(e){showJob(e.message,true,s.id);}finally{generationStarting=false;startingStudentId=null;renderReadiness();renderBatchControls();}
};
$('#cancel').onclick=async()=>{
 const task=generationBatch?.tasks?.find(item=>item.studentId===selected);
 if(task){await cancelBatchTask(task);return;}
 const job=activeJob;
 if(job&&job.studentId===selected)try{
  await api('/api/jobs/'+job.id,{method:'DELETE'});
  showJob('Останавливаем генерацию…',false,job.studentId);
 }catch(error){toast(error.message);}
};
const studentSearch=$('#studentSearch');
studentSearch.oninput=renderStudentList;
$('#clearStudentSearch').onclick=()=>{
 studentSearch.value='';
 renderStudentList();
 studentSearch.focus();
};
studentSearch.onkeydown=event=>{
 if(event.isComposing)return;
 if(event.key==='Escape'&&studentSearch.value){
  event.preventDefault();
  $('#clearStudentSearch').click();
 }else if((event.key==='Enter'||event.key==='ArrowDown')&&studentSearch.value.trim()){
  const first=$('#students').querySelector('[data-student]');
  if(!first)return;
  event.preventDefault();
  if(event.key==='Enter')first.click();
  else first.focus();
 }
};
$('#addStudent').onclick=()=>{const s={...structuredClone(blank),id:'s_'+crypto.randomUUID().replaceAll('-','')};students.push(s);selected=s.id;studentSearch.value='';tab='questionnaire';setTab();scheduleSave();render();};
function setTab(){$$('.tab').forEach(b=>{const on=b.dataset.tab===tab;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));});}
function $$(s){return [...document.querySelectorAll(s)];}
$$('.tab').forEach(b=>{b.onclick=()=>{tab=b.dataset.tab;setTab();renderForm();};b.onkeydown=e=>{const list=$$('.tab'),i=list.indexOf(b);let n;if(e.key==='ArrowRight')n=(i+1)%list.length;else if(e.key==='ArrowLeft')n=(i+list.length-1)%list.length;else if(e.key==='Home')n=0;else if(e.key==='End')n=list.length-1;else return;e.preventDefault();list[n].focus();list[n].click();};});
$$('.result-tab').forEach(b=>{
 b.onclick=()=>{resultView=b.dataset.resultView;renderResult();};
 b.onkeydown=e=>{const list=$$('.result-tab'),i=list.indexOf(b);let n;if(e.key==='ArrowRight')n=(i+1)%list.length;else if(e.key==='ArrowLeft')n=(i+list.length-1)%list.length;else if(e.key==='Home')n=0;else if(e.key==='End')n=list.length-1;else return;e.preventDefault();list[n].focus();list[n].click();};
});
async function init(){try{token=(await(await fetch('/api/session')).json()).token;students=(await api('/api/state')).map(s=>({...structuredClone(blank),...s}));savedStudents=structuredClone(students);loaded=true;startStateSync();if(!students.length)students=[{...structuredClone(blank),id:'s_new'}];selected=localStorage.getItem('rezumator:selected')||students[0].id;if(!students.some(s=>s.id===selected))selected=students[0].id;render();refreshNotion();refreshDrive();$('#saveStatus').textContent='Сохранение на компьютере';const status=await api('/api/status');connected=status.connected;if(status.desktop)initDesktopAccount(status);loadModels();currentRulesVersion=status.rules_version||'';currentLegendRulesVersion=status.legend_rules_version||'';updateStale();$('#account').textContent=status.message;$('#account').classList.toggle('connected',connected);renderReadiness();generationLimit=Number.isInteger(status.generation_limit)&&status.generation_limit>0?status.generation_limit:1;restoreGenerationJobs();}catch(e){toast(e.message);$('#saveStatus').textContent='Не удалось загрузить анкеты';}}

let loginPoll=null;
function showDesktopAccount(status){
 connected=status.connected;$('#account').textContent=status.message;$('#account').classList.toggle('connected',connected);
 const name=status.providerName||providerName(status.provider),isClaude=status.provider==='anthropic';
 $('#desktopAccountLabel').textContent=connected?`Подписка ${name} подключена`:`Подключите свою подписку ${name}`;
 $('#desktopAccountMessage').textContent=connected?(status.email||'Вход выполнен'):'Вход откроется в браузере. Анкеты хранятся на этом Mac.';
 $('#loginChatGPT').textContent=`Войти в ${name}`;
 $('#loginChatGPT').classList.toggle('hidden',connected);$('#logoutChatGPT').classList.toggle('hidden',!connected);
 if(!isClaude||connected)$('#claudeCodeForm').classList.add('hidden');
 if(current())renderReadiness();
}
function endLoginWait(){clearInterval(loginPoll);loginPoll=null;$('#cancelLogin').classList.add('hidden');$('#continueLogin').classList.add('hidden');$('#claudeCodeForm').classList.add('hidden');$('#claudeLoginCode').value='';$('#loginChatGPT').disabled=false;renderModelPicker();}
function initDesktopAccount(status){
 window.rezumatorBeforeClose=async()=>{
  const deadline=Date.now()+6000;
  while(saving&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,100));
  await save();
  return {saved:loaded&&!saving&&!studentChanges(savedStudents,students).length,busy:!!activeJob||generationStarting||generationBatch?.running||!!autoNotionStudentId||window.rezumatorConnectionsBusy||driveBusy||Object.values(notionEntries).some(e=>['creating','updating'].includes(e.status))};
 };
 $('#desktopAccount').classList.remove('hidden');showDesktopAccount(status);
 $('#loginChatGPT').onclick=async()=>{
  $('#loginChatGPT').disabled=true;
  try{
   const {authUrl,needsCode}=await api('/api/account/login',{method:'POST'});
   const link=$('#continueLogin');link.href=authUrl;link.classList.remove('hidden');link.click();
   $('#cancelLogin').classList.remove('hidden');$('#desktopAccountMessage').textContent='Завершите вход в открывшемся браузере.';
   $('#claudeCodeForm').classList.toggle('hidden',!needsCode);
   clearInterval(loginPoll);let reading=false;loginPoll=true;renderModelPicker();
   loginPoll=setInterval(async()=>{if(reading)return;reading=true;try{const status=await api('/api/status');if(status.connected){endLoginWait();showDesktopAccount(status);await loadModels(true);}}catch(e){$('#desktopAccountMessage').textContent=e.message;}finally{reading=false;}},2500);
  }catch(e){endLoginWait();$('#desktopAccountMessage').textContent=e.message;}
 };
 $('#cancelLogin').onclick=async()=>{try{await api('/api/account/cancel',{method:'POST'});endLoginWait();showDesktopAccount(await api('/api/status'));}catch(e){toast(e.message);}};
 $('#logoutChatGPT').onclick=async()=>{try{await api('/api/account/logout',{method:'POST'});endLoginWait();showDesktopAccount(await api('/api/status'));}catch(e){toast(e.message);}};
 $('#claudeCodeForm').onsubmit=async event=>{event.preventDefault();const code=$('#claudeLoginCode').value.trim();if(!code)return;try{await api('/api/account/code',{method:'POST',body:JSON.stringify({code})});$('#claudeCodeForm').classList.add('hidden');$('#desktopAccountMessage').textContent='Проверяем вход в Claude…';}catch(e){$('#desktopAccountMessage').textContent=e.message;}};
 void import('/connections-ui.mjs').then(({setupConnections})=>setupConnections({api,onNeedChatGPT:async()=>{await selectGenerationProvider('openai');$('#loginChatGPT').click();},onChanged:()=>{refreshDrive();refreshNotion();},onError:toast})).catch(e=>toast(e.message));
}

init();
