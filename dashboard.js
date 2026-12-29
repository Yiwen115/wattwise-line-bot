'use strict';
// 教師儀表板資料接口，純函式，輸入 sessions Map 或陣列，輸出彙總 JSON 與 CSV
// 度數分實測與估算，單次三幕破案，現實行動回報自願，沒回報不宣稱實際節電
const { pendingTask } = require('./game');
const { summarizeLedger } = require('./energy');
const { buildTwin, verifyEffect } = require('./upgrade');

function round2(n) { return n == null ? null : Math.round(n * 100) / 100; }
function sessionRow(key, s) {
  const sum = s.entries && s.entries.length ? summarizeLedger(s.entries) : null;
  const twin = buildTwin(s.entries || [], s.habitCounts || {}, s.experiment ? s.experiment.checkins : []);
  const meter = (s.meterReadings && s.meterReadings.length >= 2) ? {
    baselineKwh: s.meterReadings[0].kwh, followupKwh: s.meterReadings[s.meterReadings.length - 1].kwh,
    days: Math.max(0, (new Date(s.meterReadings[s.meterReadings.length - 1].at) - new Date(s.meterReadings[0].at)) / 86400000),
  } : null;
  const verification = verifyEffect({ baselineEntries: s.entries || [], verifyEntries: s.verifyEntries || [], checkins: s.experiment ? s.experiment.checkins : [], preScore: s.experiment ? s.experiment.preScore : null, postScore: s.experiment ? s.experiment.postScore : null, meter });
  const scenarioResults = s.scenarioResults || [];
  const exp = s.experiment || null;
  const checkins = exp ? exp.checkins : [];
  return {
    id: key, classCode: s.classCode || null, group: s.group, role: s.role, mode: s.mode, state: s.state,
    pendingTask: pendingTask(s), caseId: s.caseId, prediction: s.prediction, predictionReason: s.predictionReason || null,
    culprit: s.culprit, tiedTop: s.tiedTop || [],
    voteHit: s.prediction && s.tiedTop && s.tiedTop.length ? s.tiedTop.includes(s.prediction) : null,
    campaignDay: s.act || null, act: s.act || null, eventCards: s.eventCards || [], decision: s.decision || null, voluntaryAction: s.voluntaryAction || null, followup: s.followup || null, gameCompleted: !!s.gameCompleted,
    investigationPoints: s.caseRun ? s.caseRun.points : null,
    evidenceCollected: s.caseRun ? s.caseRun.evidence : [],
    evidenceCount: s.caseRun ? s.caseRun.evidence.length : 0,
    aiQuestionCount: s.caseRun ? s.caseRun.aiQuestions.length : 0,
    betRevisions: s.caseRun ? s.caseRun.revisions : [],
    accused: s.caseRun && s.caseRun.accusation ? s.caseRun.accusation.suspect
      : (s.campaign && s.campaign.results.length ? s.campaign.results[s.campaign.results.length - 1].accused : null),
    accusationEvidence: s.caseRun && s.caseRun.accusation ? s.caseRun.accusation.evidence : [],
    accusationCalc: s.caseRun && s.caseRun.accusation && s.caseRun.accusation.calc ? s.caseRun.accusation.calc.text : null,
    accusationReason: s.caseRun && s.caseRun.accusation ? s.caseRun.accusation.reason : null,
    reasoningScore: s.caseRun && s.caseRun.score != null ? s.caseRun.score
      : (s.campaign && s.campaign.results.length ? s.campaign.results[s.campaign.results.length - 1].score : null),
    verdict: s.caseRun && s.caseRun.verdict ? s.caseRun.verdict
      : (s.campaign && s.campaign.results.length ? (s.campaign.results[s.campaign.results.length - 1].solved ? 'solved' : 'unsolved') : null),
    attempts: s.caseRun ? s.caseRun.attempts : 0,
    escapes: s.campaign ? s.campaign.escapes : 0,
    caseResults: s.campaign ? s.campaign.results : [],
    solvedCount: s.campaign ? s.campaign.results.filter(r => r.solved).length : 0,
    reasoningLog: s.reasoningLog || [],
    action: s.voluntaryAction || (s.caseRun ? s.caseRun.action : null),
    actionVerification: s.followup || (s.caseRun ? s.caseRun.verification : null),
    entries: s.entries || [], entryCount: (s.entries || []).length,
    totalDailyKwh: sum ? round2(sum.totalDailyKwh) : null,
    monthlyKwh: sum ? round2(sum.monthlyKwh) : null,
    standbyDailyKwh: sum ? round2(sum.standbyDailyKwh) : null,
    standbyShare: sum ? sum.standbyShare : null,
    measuredCount: sum ? sum.measuredCount : 0, estimatedCount: sum ? sum.estimatedCount : 0,
    verifyDailyKwh: s.verifySummary ? round2(s.verifySummary.totalDailyKwh) : null,
    estimatedSavedDailyKwh: sum && s.verifySummary ? round2(sum.totalDailyKwh - s.verifySummary.totalDailyKwh) : null,
    causes: s.causes || [], cannotJudge: !!s.cannotJudge, answers: s.answers || [],
    commitment: s.commitment, coachAdvice: s.coachAdvice || null, habitCounts: s.habitCounts || {},
    fragments: (s.fragments || []).length, completedCases: s.completedCases || [],
    experiment: exp ? {
      startDate: exp.startDate, day: exp.day, checkinCount: checkins.length,
      doneCount: checkins.filter(c => c.done).length,
      doneRate: checkins.length ? round2(checkins.filter(c => c.done).length / checkins.length) : null,
      preScore: exp.preScore, postScore: exp.postScore,
      scoreGain: exp.preScore != null && exp.postScore != null ? exp.postScore - exp.preScore : null,
      simulatedDays: exp.simulatedDays || 0, checkins,
    } : null,
    comfort: s.comfort || null, replayWillingness: s.replayWillingness || null,
    twinArchetype: twin.archetype, twinConfidence: twin.confidence, twinNextAction: twin.nextBestAction,
    scenarioCount: scenarioResults.length, scenarioScore: scenarioResults.reduce((a, r) => a + (r.score || 0), 0), scenarioResults,
    selectedStrategy: s.selectedStrategy ? s.selectedStrategy.name : null,
    verifyVerdict: verification.verdict, evidenceGrade: verification.evidenceGrade,
    meterReadingCount: (s.meterReadings || []).length, meterDailyKwh: verification.meterDailyKwh,
    manualTakeover: !!s.manualTakeover, takeoverReason: s.takeoverReason || null, failureReason: s.failureReason || null,
    ending: s.ending || null, startedAt: s.startedAt || null, completedAt: s.completedAt || null,
    completed: s.state === 'done', audit: s.audit || [], updatedAt: s.updatedAt || null,
  };
}
function buildDashboard(sessions, classCode) {
  let entries = sessions instanceof Map ? [...sessions.entries()] : sessions.map((s, i) => [String(i), s]);
  if (classCode) entries = entries.filter(([, s]) => s.classCode === classCode);
  const rows = entries.map(([k, s]) => sessionRow(k, s));
  const observed = rows.filter(r => r.totalDailyKwh != null);
  const started = rows.filter(r => r.group);
  const completed = rows.filter(r => r.completed);
  const expRows = rows.filter(r => r.experiment);
  const gainRows = expRows.filter(r => r.experiment.scoreGain != null);
  const replayRows = rows.filter(r => r.replayWillingness);
  const caseCount = {}, causeCount = {}, culpritCount = {}, comfortCount = {}, replayCount = {}, twinCount = {}, verdictCount = {};
  for (const r of rows) {
    if (r.caseId) caseCount[r.caseId] = (caseCount[r.caseId] || 0) + 1;
    if (r.culprit) culpritCount[r.culprit] = (culpritCount[r.culprit] || 0) + 1;
    for (const c of r.causes) causeCount[c] = (causeCount[c] || 0) + 1;
    if (r.cannotJudge) causeCount['證據不足無法判定'] = (causeCount['證據不足無法判定'] || 0) + 1;
    if (r.comfort) comfortCount[r.comfort] = (comfortCount[r.comfort] || 0) + 1;
    if (r.replayWillingness) replayCount[r.replayWillingness] = (replayCount[r.replayWillingness] || 0) + 1;
    if (r.twinArchetype) twinCount[r.twinArchetype] = (twinCount[r.twinArchetype] || 0) + 1;
    if (r.verifyVerdict) verdictCount[r.verifyVerdict] = (verdictCount[r.verifyVerdict] || 0) + 1;
  }
  return {
    generatedAt: new Date().toISOString(), classCode: classCode || null,
    summary: {
      sessions: rows.length, startedGroups: started.length, completedGroups: completed.length,
      completionRate: started.length ? round2(completed.length / started.length) : null,
      observedGroups: observed.length,
      avgDailyKwh: observed.length ? round2(observed.reduce((a, r) => a + r.totalDailyKwh, 0) / observed.length) : null,
      avgStandbyShare: observed.length ? round2(observed.reduce((a, r) => a + (r.standbyShare || 0), 0) / observed.length) : null,
      cannotJudgeGroups: rows.filter(r => r.cannotJudge).length,
      experimentGroups: expRows.length,
      avgCheckinDoneRate: expRows.length ? round2(expRows.reduce((a, r) => a + (r.experiment.doneRate || 0), 0) / expRows.length) : null,
      avgScoreGain: gainRows.length ? round2(gainRows.reduce((a, r) => a + r.experiment.scoreGain, 0) / gainRows.length) : null,
      replayWillingnessRate: replayRows.length ? round2(replayRows.filter(r => r.replayWillingness === '想再玩一次').length / replayRows.length) : null,
      paperModeSessions: rows.filter(r => r.mode === 'paper').length,
      avgScenarioScore: rows.filter(r => r.scenarioCount).length ? round2(rows.filter(r => r.scenarioCount).reduce((a, r) => a + r.scenarioScore / r.scenarioCount, 0) / rows.filter(r => r.scenarioCount).length) : null,
      meterVerifiedGroups: rows.filter(r => String(r.evidenceGrade).startsWith('A')).length,
      avgSolvedCases: rows.length ? round2(rows.reduce((a, r) => a + r.solvedCount, 0) / rows.length) : null,
      totalEscapes: rows.reduce((a, r) => a + r.escapes, 0),
      avgReasoningScore: rows.filter(r => r.reasoningScore != null).length
        ? round2(rows.filter(r => r.reasoningScore != null).reduce((a, r) => a + r.reasoningScore, 0) / rows.filter(r => r.reasoningScore != null).length) : null,
      note: '單次三幕破案，策略度數是模擬估算，現實行動沒自願回報不宣稱實際節電，自我回報估算不是實測',
    },
    caseCount, causeCount, culpritCount, comfortCount, replayCount, twinCount, verdictCount,
    misconceptions: rows.filter(r => r.voteHit === false).map(r => ({ group: r.group, prediction: r.prediction, culprit: r.culprit })),
    rows,
  };
}
function csvCell(v) {
  if (v == null) return '';
  const text = Array.isArray(v) ? v.join('；') : String(v);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}
function toCSV(sessions, classCode) {
  const { rows } = buildDashboard(sessions, classCode);
  const header = ['場次加入碼', '組別', '角色', '模式', '狀態', '未完成任務', '案件', '押注嫌疑犯', '押注理由', '真兇', '押注猜中',
    '目前幕數', '調查點剩餘', '證據數', '已收集證據', 'AI搭檔追問次數', '改押注次數', '正式指認', '指認證據', '耗電計算', '推理理由', '推理分數', '破案判定', '指認次數', '逃脫次數', '已破案件數', '自願現實行動', '自願回報做到', '自願回報估算度數',
    '電器筆數', '一天估算度數', '一個月估算度數', '待機一天度數', '待機佔比', '實測筆數', '估算筆數',
    '驗證一天度數', '估算省下度數', '多重原因', '證據不足', '選定策略', '測試開始日期', '目前幕數', '自願回報次數', '做到次數', '做到率',
    '前測分數', '後測分數', '進步分數', '模擬估算標記', '舒適度', '第二次意願', '結局', '失敗原因', '是否完成', '數位孿生類型', '孿生信心', '情境推理題數', '情境推理分數', '選定策略', '驗證結論', '證據等級', '電表記錄次數'];
  const lines = rows.map(r => [
    r.classCode, r.group, r.role, r.mode, r.state, r.pendingTask, r.caseId, r.prediction, r.predictionReason, r.culprit,
    r.voteHit == null ? '' : r.voteHit ? '是' : '否',
    r.campaignDay, r.investigationPoints, r.evidenceCount, r.evidenceCollected, r.aiQuestionCount, r.betRevisions.length,
    r.accused, r.accusationEvidence, r.accusationCalc, r.accusationReason, r.reasoningScore, r.verdict, r.attempts, r.escapes, r.solvedCount,
    r.action, r.actionVerification ? (r.actionVerification.done ? '是' : '否') : '', r.actionVerification ? r.actionVerification.afterKwh : '',
    r.entryCount, r.totalDailyKwh, r.monthlyKwh, r.standbyDailyKwh, r.standbyShare,
    r.measuredCount, r.estimatedCount, r.verifyDailyKwh, r.estimatedSavedDailyKwh, r.causes, r.cannotJudge ? '是' : '否', r.commitment,
    r.experiment && r.experiment.startDate, r.experiment && r.experiment.day, r.experiment && r.experiment.checkinCount,
    r.experiment && r.experiment.doneCount, r.experiment && r.experiment.doneRate,
    r.experiment && r.experiment.preScore, r.experiment && r.experiment.postScore, r.experiment && r.experiment.scoreGain,
    r.experiment && r.experiment.simulatedDays, r.comfort, r.replayWillingness, r.ending, r.failureReason, r.completed ? '是' : '否', r.twinArchetype, r.twinConfidence, r.scenarioCount, r.scenarioScore, r.selectedStrategy, r.verifyVerdict, r.evidenceGrade, r.meterReadingCount,
  ].map(csvCell).join(','));
  return '\uFEFF' + [header.join(','), ...lines].join('\n') + '\n';
}
module.exports = { buildDashboard, toCSV };
