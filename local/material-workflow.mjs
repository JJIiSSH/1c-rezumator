import {assertReadyLegend} from './legend-content.mjs';
import {buildPrompt,buildLegendPlanPrompt,buildLegendReviewPrompt,parseResult,parseLegendResult} from './engine.mjs';
import {parseLegendPlan} from './legend-plan.mjs';
import {finalizeResumeChronology,resumePeriods} from './resume-chronology.mjs';

const excludedEmployer=/(?:^|[^\p{L}\p{N}])(?:техно[\s-]*снаб|софт[\s-]*баланс|кодерлайн|кондерлайн|инфо[\s-]*софт|подружка|снежная\s+королева)(?![\p{L}\p{N}])/iu;

function assertAllowedEmployers(text){
 const {lines,periods}=resumePeriods(text);
 for(const {line} of periods){
  // The company and role are the last two non-empty lines before the dates.
  const heading=lines.slice(0,line).filter(value=>value.trim()).slice(-2);
  if(heading.some(value=>excludedEmployer.test(value)))throw Error('Модель указала исключённого работодателя. Повторите генерацию.');
 }
}

export async function produceMaterial({student,rules,kind,run,onStage=()=>{},isCancelled=()=>false}){
 const ensureRunning=()=>{if(isCancelled())throw Error('Генерация остановлена');};
 if(kind!=='legend'){
  ensureRunning();const response=await run('resume',buildPrompt(student,rules));ensureRunning();
  const result=finalizeResumeChronology(parseResult(response.text),student);
  assertAllowedEmployers(result.resume_text);
  return {...result,...(response.usage?{usage:response.usage}:{})};
 }
 ensureRunning();onStage(1,'Этап 1/2: собираем профиль и карточки кейсов…');
 const draft=await run('legend-plan',buildLegendPlanPrompt(student,rules));ensureRunning();
 const plan=parseLegendPlan(draft.text);
 onStage(2,'Этап 2/2: проверяем кейсы и пишем рассказ…');
 const reviewed=await run('legend',buildLegendReviewPrompt(student,rules,plan));ensureRunning();
 const result=parseLegendResult(reviewed.text);
 assertReadyLegend(result.legend_text);
 if(!result.case_plan)throw Error('Модель не вернула проверенные карточки легенды. Повторите генерацию.');
 return {...result,generation_passes:2,...(draft.usage||reviewed.usage?{usage:{passes:[{stage:'plan',usage:draft.usage||null},{stage:'review',usage:reviewed.usage||null}]}}:{})};
}
