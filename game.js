'use strict';
// WATTWISE《電費失竊案》快打版，每則回覆硬上限60字、最多3行，msg()統一截斷
// 開始直接進案件，押注→5點搜證→全按鈕指認，計算系統自動秀，理由按鈕選
// 證據與真兇由cases.js控制，AI搭檔規則版，kWh=W×h÷1000，照片不保存不辨識
const { APPLIANCES, APPLIANCE_NAMES, normalizeAppliance, calcEntry, summarizeLedger, coachFor, savingsScenario } = require('./energy');
const { buildTwin, SCENARIOS, evaluateScenario, strategyEngine, verifyEffect } = require('./upgrade');
const { SUSPECTS, SEARCH_TYPES, SEARCH_LABEL, SEARCH_COST, ACTIONS, CAMPAIGN_CASES, suspectKwh, ranking, evidenceText, caseByDay } = require('./cases');

const ROLES = {
  '宿舍長': { clue: '你知道宿舍電費是大家一起分，沒人覺得是自己用的', secret: '秘密任務，只能暗示不能直說，你懷疑有人整晚開冷氣又開窗', hint: '我只說一句，晚上走廊的門縫一直吹出冷風' },
  '電器獵人': { clue: '你會看銘牌功率，知道瓦數大不一定最耗電，還要看開多久', secret: '秘密任務，只能暗示不能直說，你盯上整天插著的待機電器', hint: '我只說一句，有些電器關了，燈還亮著' },
  '數據分析員': { clue: '你會把瓦數乘時數換成度數，不用感覺猜', secret: '秘密任務，只能暗示不能直說，你覺得大家低估待機和高估吹風機', hint: '我只說一句，功率大但只開5分鐘，不一定是大戶' },
  '節能工程師': { clue: '你知道冷氣效率跟溫度、門窗、濾網都有關', secret: '秘密任務，只能暗示不能直說，你懷疑濾網很久沒清', hint: '我只說一句，冷氣吹不冷，可能不是溫度不夠低' },
  '室友代表': { clue: '你知道大家真正的生活習慣，誰晚睡、誰怕熱', secret: '秘密任務，只能暗示不能直說，你知道有人洗澡洗很久', hint: '我只說一句，浴室的熱氣每天都冒很久' },
};
// 相容舊匯出名稱，CASES 以 day1 到 day7 為鍵
const CASES = Object.fromEntries(CAMPAIGN_CASES.map(c => [c.id, c]));
const HABITS = ['冷氣開整晚', '門窗沒關', '待機不拔', '忘記關燈', '電熱水器一直開', '冰箱門常開', '長時間用電腦'];
const COMFORT = ['很舒服', '剛剛好', '有點不舒服', '很不舒服'];
const REPLAY = ['想再玩一次', '普通', '不想再玩'];
const QUIZ = [
  { q: '1000瓦的電器開2小時，用了幾度電', options: ['0.2度', '2度', '20度'], answer: '2度', why: '1000×2÷1000=2度' },
  { q: '電視關機但待機燈還亮著，代表什麼', options: ['完全不耗電', '還在吃一點待機電', '正在幫忙省電'], answer: '還在吃一點待機電', why: '待機整天累積' },
  { q: '冷氣開著但門窗沒關，最可能發生什麼', options: ['更省電', '冷氣一直補冷風更耗電', '跟電費無關'], answer: '冷氣一直補冷風更耗電', why: '冷風漏光更耗電' },
];
const classSessions = new Map();
const INVESTIGATION_POINTS = 5;
const REASONS = ['度數最高', '時段對得上', '證詞有矛盾', '待機累積最多'];

function newSession() {
  return {
    state: 'idle', step: null, mode: 'line', group: null, role: null, classCode: null, isTeacher: false,
    caseId: null, prediction: null, predictionReason: null, entries: [], draft: null, photoTaken: false,
    summary: null, culprit: null, tiedTop: [], answers: [], causes: [], cannotJudge: false, answerRound: 0,
    coachAdvice: null, challengeOptions: null, commitment: null, habitCounts: {}, fragments: [], badges: [],
    completedCases: [], experiment: null, quiz: null, comfort: null, replayWillingness: null,
    manualTakeover: false, takeoverReason: null, awaitingTakeoverReason: false, failureReason: null,
    audit: [], startedAt: null, completedAt: null, ending: null, searches: 0, updatedAt: null,
    verifySummary: null, verifying: false, verifyEntries: [],
    scenario: null, scenarioResults: [], selectedStrategy: null, meterReadings: [],
    campaign: null, caseRun: null, reasoningLog: [], joinChallenge: false, pendingFinal: false,
    returnState: null, pendingCheckin: null,
  };
}
function qr(items) { return items.map(t => ({ type: 'action', action: { type: 'message', label: String(t).slice(0, 20), text: String(t) } })); }
function shortText(text) {
  let t = String(text).split('\n').filter(x => x.trim()).slice(0, 3).join('\n');
  if ([...t].length > 60) t = [...t].slice(0, 59).join('') + '…';
  return t;
}
function msg(text, items) {
  const m = { type: 'text', text: shortText(text) };
  if (items && items.length) m.quickReply = { items: qr(items.slice(0, 13)) };
  return [m];
}
function touch(s, action) {
  s.updatedAt = new Date().toISOString();
  if (action) s.audit.push({ at: s.updatedAt, action, mode: s.mode, group: s.group, role: s.role, caseId: s.caseId });
}
function fmt(n, d = 2) { return n == null ? '未算' : Number(n).toFixed(d); }
function today() { return new Date().toISOString().slice(0, 10); }
function logReasoning(s, text) {
  s.reasoningLog.push({ at: new Date().toISOString(), day: s.caseRun ? s.caseRun.day : null, text });
}
function currentCase(s) { return s.caseRun ? caseByDay(s.caseRun.day) : null; }

function help() {
  return '電費暴增，抓兇手！\n押注→搜證→指認→明天驗證\nAI搭檔是規則版';
}
function pendingTask(s) {
  if (s.manualTakeover) return '教師接手中，等結束接手';
  const c = currentCase(s);
  switch (s.state) {
    case 'idle': return '還沒開始，點開始解謎';
    case 'bet': return `Day${c.day}先押注嫌疑犯`;
    case 'investigate': return `Day${c.day}搜證，剩${s.caseRun.points}點`;
    case 'revise_bet': return '改押注嫌疑犯';
    case 'accuse_suspect': return '正式指認，選兇手';
    case 'accuse_evidence': return '正式指認，選支持證據';
    case 'accuse_calc': return '選理由';
    case 'accuse_reason': return '選理由';
    case 'escaped': return '真兇暫時逃脫，等隔天補充證據';
    case 'choose_action': return '選現實行動';
    case 'action_pending': return '行動執行中，等隔天驗證';
    case 'verify_action': return '隔天驗證，行動有沒有做到';
    case 'verify_comfort': return '隔天驗證，回答舒適度';
    case 'verify_hours': return '隔天驗證，記錄實際使用時數';
    case 'record': return '記錄電器中';
    case 'quiz': return `${s.quiz && s.quiz.kind === 'post' ? '後測' : '前測'}第${(s.quiz ? s.quiz.index : 0) + 1}題`;
    case 'replay': return '回答第二次意願';
    case 'scenario': return `情境推理第${s.scenario ? s.scenario.index + 1 : 1}/3題`;
    case 'done': return '七日案件已結案，可以重新開始';
    default: return s.state;
  }
}
function ledgerText(s) {
  if (!s.entries.length) return '帳本是空的\n先記錄電器';
  const sum = summarizeLedger(s.entries);
  return `一天約${fmt(sum.totalDailyKwh)}度\n最耗電：${sum.tiedTop.join('和')}\n估算不是實測`;
}
function evidenceBagText(s) {
  const c = currentCase(s);
  if (!c || !s.caseRun) return '證物袋是空的\n點開始解謎';
  const r = s.caseRun;
  const got = r.evidence.map(id => id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]).join('、') || '還沒搜證';
  return `證物袋 Day${c.day}\n押注${r.bet || '未押'}，剩${r.points}點\n${got}`;
}
function cluesText(s) { return evidenceBagText(s); }
function reasoningText(s) {
  if (!s.reasoningLog.length) return '還沒開始推理';
  const last = s.reasoningLog.slice(-2).map(x => x.text).join('\n');
  return `推理紀錄\n${last}`;
}
function campaignText(s) {
  const marks = CAMPAIGN_CASES.map(c => {
    const r = s.campaign && s.campaign.results.find(x => x.day === c.day);
    return `D${c.day}${r ? (r.solved ? '✓' : '✗') : (s.caseRun && s.caseRun.day === c.day && s.state !== 'done' ? '…' : '·')}`;
  }).join(' ');
  return `7天案件\n${marks}${s.ending ? '\n' + s.ending : ''}`;
}
function coachText(s) {
  const coach = coachFor(s.entries, s.habitCounts);
  s.coachAdvice = coach.advice; s.challengeOptions = coach.challengeOptions;
  return `AI教練（規則版）\n${coach.advice[0] || '先記錄電器'}`;
}
function experimentText(s) {
  if (!s.campaign) return '7天挑戰\n點開始解謎';
  return `${campaignText(s)}\n${pendingTask(s)}`;
}
function twinText(s) {
  const t = buildTwin(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  s.twin = t;
  return t.ready ? `你是${t.archetype}\n下一步：${t.nextBestAction}` : '資料不夠\n先記錄3樣電器';
}
function strategyText(s) {
  const r = strategyEngine(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  s.strategyResult = r;
  if (!r.ready) return '先記錄電器';
  return `選方案（估算）\n${r.plans.map(pl => pl.name).join('、')}`;
}
function meterForVerify(s) {
  const m = s.meterReadings || [];
  if (m.length < 2) return null;
  const first = m[0], last = m[m.length - 1];
  const days = (new Date(last.at) - new Date(first.at)) / 86400000;
  return { baselineKwh: first.kwh, followupKwh: last.kwh, days: Math.round(days * 100) / 100 };
}
function verifyText(s) {
  const v = verifyEffect({
    baselineEntries: s.entries, verifyEntries: s.verifyEntries || [],
    checkins: s.experiment ? s.experiment.checkins : [],
    preScore: s.experiment ? s.experiment.preScore : null, postScore: s.experiment ? s.experiment.postScore : null,
    meter: meterForVerify(s),
  });
  s.verification = v;
  return `證據等級${v.evidenceGrade}\n${v.verdict}`;
}
function startScenario(s) {
  if (['record', 'quiz', 'verify_comfort', 'accuse_calc', 'accuse_reason'].includes(s.state)) {
    return msg(`先完成：${pendingTask(s)}`, ['繼續解謎']);
  }
  const start = (s.scenarioResults.length) % SCENARIOS.length;
  s.scenario = { index: 0, start, returnState: s.state, score: 0 };
  s.state = 'scenario';
  const sc = SCENARIOS[start];
  return msg(`${sc.title}\n${sc.question}`, sc.options.map(o => o.label));
}
function parseNumber(text) {
  const m = String(text).match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}
function parseSuspect(text) {
  const t = String(text || '');
  if (t.includes('待機')) return '待機怪獸';
  return SUSPECTS.find(x => t.includes(x)) || null;
}

// ---------- 七日案件流程 ----------
function ensureCampaign(s) {
  if (!s.campaign) s.campaign = { results: [], escapes: 0, startedAt: new Date().toISOString() };
  return s.campaign;
}
function startCaseDay(s, day) {
  const c = caseByDay(day);
  ensureCampaign(s);
  s.caseId = c.id; s.culprit = null; s.tiedTop = []; s.cannotJudge = false;
  s.caseRun = {
    day: c.day, bet: null, initialBet: null, betReason: null, points: INVESTIGATION_POINTS,
    evidence: [], aiQuestions: [], revisions: [], accusation: null,
    verdict: null, score: null, escaped: false, supplementUsed: false, attempts: 0,
    action: null, verification: null,
  };
  s.state = 'bet'; touch(s, 'start_case');
  logReasoning(s, `接下Day${c.day} ${c.name}`);
  return msg(`Day${c.day} ${c.name}\n${c.story}\n先押注👇`, SUSPECTS);
}
function investigateButtons(s) {
  const r = s.caseRun;
  const searches = SEARCH_TYPES.filter(x => !r.evidence.includes(x.id)).map(x => x.label);
  return [...searches, 'AI偵探搭檔', '正式指認', '改押注', '我的線索'];
}
function investigatePrompt(s, head) {
  const r = s.caseRun;
  const tail = `剩${r.points}點，查哪裡？`;
  return msg(head ? `${head}\n${tail}` : tail, investigateButtons(s));
}
// AI偵探搭檔，可解釋規則版，只用已揭露證據與案件資料裡的數據追問，不編造新證據
function aiPartnerQuestion(s) {
  const c = currentCase(s); const r = s.caseRun;
  if (!c || !r) return '先開始解謎';
  const has = id => r.evidence.includes(id);
  let q;
  if (r.evidence.length < 2) q = '先查2項，我再追問';
  else if (has('nameplate') && !has('usage')) q = '瓦數大≠最耗電，查開幾小時';
  else if (has('usage') && !has('nameplate')) q = '有時數了，瓦數呢？查銘牌';
  else if (has('nameplate') && has('usage')) {
    const rank = ranking(c); const top = rank[0];
    const bet = rank.find(x => x.name === r.bet);
    q = top.name !== r.bet
      ? `${r.bet}${bet.kwh}度，${top.name}${top.kwh}度，對不上！改押注？`
      : `${r.bet}度數最高，時段證詞對得上嗎？`;
  }
  else if (has('testimony') && !has('usage')) q = '證詞會說謊，查使用紀錄';
  else if (has('meter') && !has('hidden')) q = '異常時段誰在運轉？找隱藏線索';
  else q = `押注${r.bet}，證據夠指認了嗎？`;
  r.aiQuestions.push(q);
  logReasoning(s, `搭檔追問，${q}`);
  return `搭檔：${q}（規則版）`;
}
function revealedRanking(s) {
  const c = currentCase(s); const r = s.caseRun;
  const hasW = r.evidence.includes('nameplate'), hasH = r.evidence.includes('usage');
  if (hasW && hasH) return ranking(c)[0].name;
  if (hasW) return SUSPECTS.slice().sort((a, b) => c.suspects[b].watts - c.suspects[a].watts)[0];
  if (hasH) return SUSPECTS.slice().sort((a, b) => c.suspects[b].hours - c.suspects[a].hours)[0];
  return null;
}
function doSearch(s, searchId) {
  const c = currentCase(s); const r = s.caseRun;
  const cost = SEARCH_COST[searchId] || 1;
  if (r.evidence.includes(searchId)) return investigatePrompt(s, '查過了，不扣點');
  if (r.points < cost) return msg('調查點不夠\n指認吧', ['AI偵探搭檔', '正式指認', '我的線索']);
  const beforeTop = revealedRanking(s);
  r.points -= cost; s.searches++;
  r.evidence.push(searchId); touch(s, 'search_' + searchId);
  logReasoning(s, `${SEARCH_LABEL[searchId]}，${evidenceText(c, searchId)}`);
  const afterTop = revealedRanking(s);
  let head = evidenceText(c, searchId);
  if (afterTop && r.evidence.includes('nameplate') && r.evidence.includes('usage') && ['nameplate', 'usage'].includes(searchId)) {
    head += `\n排序變了，${afterTop}衝第一！`;
  }
  return investigatePrompt(s, head);
}
function startAccusation(s) {
  const r = s.caseRun;
  if (r.evidence.length < 2) return investigatePrompt(s, '證據太少，先查2處');
  s.state = 'accuse_suspect';
  r.accusation = { suspect: null, evidence: [], calc: null, reason: null };
  return msg('正式指認\n兇手是誰？', SUSPECTS);
}
function accusationEvidenceButtons(s) {
  const r = s.caseRun;
  return [...r.evidence.map(id => id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]), '選好了'];
}
function scoreAccusation(s) {
  const c = currentCase(s); const r = s.caseRun; const acc = r.accusation;
  const collectedScore = Math.round(Math.min(r.evidence.length, 4) / 4 * 40);
  const supportingPicked = acc.evidence.filter(id => c.supporting.includes(id) || id === 'supplement').length;
  const evidenceScore = Math.min(30, supportingPicked * 15);
  const calcScore = acc.calc && acc.calc.correct ? 15 : 0;
  const top = ranking(c)[0].name;
  let reasonScore = 0;
  if (acc.reason === '度數最高' && acc.suspect === top) reasonScore = 15;
  else if (acc.reason === '時段對得上' && acc.evidence.includes('meter')) reasonScore = 15;
  else if (acc.reason === '證詞有矛盾' && acc.evidence.includes('testimony')) reasonScore = 15;
  else if (acc.reason === '待機累積最多' && acc.suspect === '待機怪獸') reasonScore = 15;
  else if (acc.reason && acc.reason.length >= 4) reasonScore = 5;
  return { total: collectedScore + evidenceScore + calcScore + reasonScore, collectedScore, evidenceScore, calcScore, reasonScore, supportingPicked };
}
function judgeAccusation(s) {
  const c = currentCase(s); const r = s.caseRun; const acc = r.accusation;
  r.attempts++;
  const score = scoreAccusation(s);
  r.score = score.total;
  const correct = acc.suspect === c.culprit;
  logReasoning(s, `正式指認${acc.suspect}，證據${acc.evidence.map(id => id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]).join('和')}，計算${acc.calc.text}，理由${acc.reason}，推理${score.total}分`);
  if (correct && score.total >= 50) {
    r.verdict = 'solved'; s.culprit = c.culprit; s.tiedTop = [c.culprit]; s.prediction = r.bet;
    touch(s, 'case_solved');
    const rank = ranking(c);
    s.state = 'choose_action';
    return msg(`抓到了！${c.culprit}${suspectKwh(c, c.culprit)}度最高\n推理${score.total}分，選明天行動👇`, ACTIONS[c.culprit]);
  }
  if (!r.supplementUsed) {
    r.verdict = correct ? 'insufficient_evidence' : 'escaped';
    r.escaped = true; s.campaign.escapes++; touch(s, 'culprit_escaped');
    s.state = 'escaped';
    return msg(correct ? '方向對，證據不夠\n真兇逃了，明天補證據' : '抓錯了！真兇逃了😱\n明天補證據再追',
      ['隔天補充證據', '推理紀錄']);
  }
  // 第二次仍未破案，揭曉真兇，留下未破案紀錄，仍要選行動學習
  r.verdict = 'unsolved'; s.culprit = c.culprit; s.tiedTop = [c.culprit]; s.cannotJudge = true;
  touch(s, 'case_unsolved');
  const rank = ranking(c);
  s.state = 'choose_action';
  return msg(`又逃了…真兇是${c.culprit}\n選明天行動👇`, ACTIONS[c.culprit]);
}
function completeCase(s) {
  const c = currentCase(s); const r = s.caseRun;
  const result = {
    day: c.day, caseId: c.id, name: c.name, bet: r.initialBet || r.bet, finalBet: r.bet, accused: r.accusation ? r.accusation.suspect : null,
    culprit: c.culprit, solved: r.verdict === 'solved', score: r.score || 0,
    evidenceCount: r.evidence.length, attempts: r.attempts, action: r.action, verification: r.verification,
  };
  s.campaign.results = s.campaign.results.filter(x => x.day !== c.day);
  s.campaign.results.push(result);
  if (!s.completedCases.includes(c.id)) s.completedCases.push(c.id);
  logReasoning(s, `Day${c.day}結案，${result.solved ? '破案' : '未破案'}，行動${r.action}，隔天驗證${r.verification ? (r.verification.done ? '有做到' : '沒做到') + '，舒適度' + r.verification.comfort + '，估算' + r.verification.afterKwh + '度' : '未驗證'}`);
  const v = r.verification;
  const caseEnding = result.solved ? '破案✓' : '未破案';
  if (c.day >= 7) {
    if (s.experiment && s.experiment.postScore == null) {
      s.pendingFinal = true;
      const out = startQuiz(s, 'post');
      out[0].text = shortText(`Day7結案，${caseEnding}\n` + out[0].text);
      return out;
    }
    s.state = 'replay';
    return msg(`${finalEndingText(s)}\n再玩一次嗎？`, REPLAY);
  }
  const next = caseByDay(c.day + 1);
  const out = startCaseDay(s, c.day + 1);
  out[0].text = shortText(`Day${c.day}${caseEnding} ${result.score}分\nDay${next.day} ${next.name}\n${next.story}`);
  return out;
}
function finalEndingText(s) {
  const results = s.campaign ? s.campaign.results : [];
  const solved = results.filter(r => r.solved).length;
  const avgScore = results.length ? Math.round(results.reduce((a, r) => a + r.score, 0) / results.length) : 0;
  const verifications = results.map(r => r.verification).filter(Boolean);
  const doneRate = verifications.length ? verifications.filter(v => v.done).length / verifications.length : 0;
  const uncomfortable = verifications.some(v => v.comfort === '很不舒服');
  let ending;
  if (solved >= 6 && avgScore >= 70 && doneRate >= 0.7 && !uncomfortable) ending = '完美結案，低耗能宿舍誕生';
  else if (solved >= 5 && uncomfortable) ending = '舒適度警報，方案要調整';
  else if (solved >= 4) ending = '真兇落網，方案成立';
  else if (solved >= 2) ending = '抓到部分真兇';
  else ending = '真兇多次逃脫';
  s.ending = ending;
  return `破案${solved}/7，推理${avgScore}分\n結局：${ending}`;
}

// ---------- 個人能源帳本記錄 ----------
function startRecord(s, verifying = false) {
  if (!verifying && ['bet', 'investigate', 'escaped', 'choose_action', 'action_pending'].includes(s.state)) s.returnState = s.state;
  s.state = 'record'; s.step = 'appliance'; s.draft = {}; s.verifying = verifying;
  return msg('記錄電器\n選一樣👇',
    ['冷氣', '電熱水器', '冰箱', '電腦主機', '遊戲主機', '電視', '除濕機', '路由器', '電鍋', '照明', '其他電器']);
}
function askWatts(s) {
  s.step = 'watts';
  const cat = APPLIANCES[s.draft.appliance];
  return msg(`${s.draft.appliance}幾瓦？${cat ? `約${cat.typicalW}W` : ''}\n不知道點估計`,
    ['不知道用估計', '上一步', '取消記錄']);
}
function askHours(s) {
  s.step = 'hours';
  return msg(`${s.draft.appliance}一天開幾小時？`, ['1', '4', '8', '12', '24', '上一步', '取消記錄']);
}
function askStandby(s) {
  s.step = 'standby';
  return msg('不用時還插著嗎？', ['有待機', '沒有待機', '不知道待機', '上一步', '取消記錄']);
}
function askMore(s) {
  s.step = 'more';
  const sum = summarizeLedger(s.verifying ? s.verifyEntries : s.entries);
  return msg(`一天約${fmt(sum.totalDailyKwh)}度\n再記一樣？`,
    ['再記錄一樣', '完成記錄', '能源帳本']);
}
function finishRecord(s) {
  const entries = s.verifying ? s.verifyEntries : s.entries;
  if (!entries.length) return startRecord(s, s.verifying);
  const sum = summarizeLedger(entries);
  s.summary = sum;
  if (s.verifying) {
    s.verifySummary = sum; s.state = 'idle'; s.step = null;
    const base = summarizeLedger(s.entries);
    const diff = base.totalDailyKwh != null && sum.totalDailyKwh != null ? Math.round((base.totalDailyKwh - sum.totalDailyKwh) * 1000) / 1000 : null;
    return msg(`估算${diff == null ? '還不能比' : diff > 0 ? '少' + fmt(diff) + '度' : diff < 0 ? '多' + fmt(-diff) + '度' : '沒變'}\n不是實測`,
      ['成效驗證', '能源帳本']);
  }
  const back = s.returnState;
  s.returnState = null; s.step = null;
  if (back === 'investigate') { s.state = 'investigate'; return investigatePrompt(s, ledgerText(s).split('\n')[0]); }
  if (back) { s.state = back; return msg(ledgerText(s), ['繼續解謎']); }
  s.state = 'idle';
  return msg(ledgerText(s), ['開始解謎', 'AI教練', '7天挑戰']);
}
function startQuiz(s, kind) {
  s.state = 'quiz'; s.quiz = { kind, index: 0, score: 0 };
  const q = QUIZ[0];
  return msg(`${kind === 'post' ? '後測' : '前測'}第1/${QUIZ.length}題，${q.q}`, q.options);
}
function handlePhoto(s) {
  touch(s, 'photo');
  s.photoTaken = true;
  if (s.state === 'record' && s.step === 'appliance') {
    return msg('照片收到，不保存不辨識\n是哪樣電器？',
      ['冷氣', '電熱水器', '冰箱', '電腦主機', '遊戲主機', '電視', '路由器', '其他電器']);
  }
  return msg('照片收到，不保存', ['開始解謎', '記錄電器']);
}

function handle(s, raw, rng = Math.random) {
  const text = String(raw || '').trim();
  touch(s);
  if (!text) return msg(help(), ['開始解謎', '使用說明']);
  // 教師接手，暫停自動流程
  if (s.awaitingTakeoverReason) {
    s.awaitingTakeoverReason = false; s.manualTakeover = true; s.takeoverReason = text; touch(s, 'manual_takeover');
    return msg('教師接手中', ['結束接手']);
  }
  if (text === '結束接手') { s.manualTakeover = false; touch(s, 'end_takeover'); return msg(`繼續：${pendingTask(s)}`, ['繼續解謎']); }
  if (s.manualTakeover && !['目前進度', '使用說明', '說明'].includes(text)) {
    return msg('教師接手中', ['結束接手']);
  }
  if (text === '教師接手' || text === '人工接手') { s.awaitingTakeoverReason = true; return msg('打接手原因', []); }
  if (/^(失敗原因|未改善原因)/.test(text)) {
    s.failureReason = text.replace(/^(失敗原因|未改善原因)[:：]?\s*/, '') || '未說明'; touch(s, 'failure_reason');
    return msg('已記錄', ['目前進度']);
  }
  // 場次
  if (text === '建立場次' || text === '教師建立場次') {
    const code = String(Math.floor(100000 + rng() * 900000));
    classSessions.set(code, { createdAt: new Date().toISOString() });
    s.classCode = code; s.isTeacher = true; touch(s, 'create_class');
    return msg(`加入碼${code}\n學生打加入場次${code}`, ['開始解謎']);
  }
  const joinMatch = text.match(/^加入場次\s*(\d{6})$/);
  if (joinMatch) {
    if (!classSessions.has(joinMatch[1])) return msg('加入碼不對', []);
    s.classCode = joinMatch[1]; touch(s, 'join_class');
    return msg('加入成功', ['開始解謎']);
  }
  if (text === '紙本代輸入' || text === '代輸入模式') { s.mode = 'paper'; touch(s, 'paper_mode'); return msg('紙本代輸入中', ['開始解謎', '結束代輸入']); }
  if (text === '結束代輸入' || text === 'LINE模式') { s.mode = 'line'; return msg('LINE模式', ['繼續解謎']); }
  if (['使用說明', '說明'].includes(text)) return msg(help(), ['開始解謎', '記錄電器', '能源帳本', '7天挑戰']);
  if (text === '目前進度' || text === '繼續解謎') {
    const buttons = s.state === 'investigate' ? investigateButtons(s)
      : s.state === 'bet' ? SUSPECTS
      : s.state === 'escaped' ? ['隔天補充證據', '推理紀錄']
      : s.state === 'action_pending' ? ['隔天驗證', '推理紀錄']
      : ['開始解謎', '我的線索', '能源帳本', '7天挑戰'];
    return msg(pendingTask(s), buttons);
  }
  if (['我的線索', '證物袋', '證據袋'].includes(text)) return msg(cluesText(s), s.state === 'investigate' ? investigateButtons(s) : ['開始解謎', '能源帳本', '推理紀錄']);
  if (text === '推理紀錄') return msg(reasoningText(s), ['繼續解謎', '我的線索', '案件列表']);
  if (['案件列表', '七日案件', '7日案件'].includes(text)) return msg(campaignText(s), ['開始解謎', '7天挑戰', '推理紀錄']);
  if (text === '能源帳本') return msg(ledgerText(s), ['記錄電器', 'AI教練', '7天挑戰']);
  if (text === 'AI教練') return msg(coachText(s), s.challengeOptions || ['記錄電器', '開始解謎']);
  if (['AI偵探搭檔', '偵探搭檔', '問搭檔'].includes(text)) {
    if (!s.caseRun || !['investigate', 'bet', 'escaped'].includes(s.state)) return msg('先開始解謎', ['開始解謎']);
    return msg(aiPartnerQuestion(s), s.state === 'investigate' ? investigateButtons(s) : ['繼續解謎', '推理紀錄']);
  }
  if (['我的數位孿生', '能源數位孿生', '數位孿生', '個人能源數位孿生'].includes(text)) return msg(twinText(s), ['策略引擎', '情境推理', '能源帳本']);
  if (['情境推理', '情境挑戰', '節能推理'].includes(text)) return startScenario(s);
  if (['策略引擎', '節能策略', 'AI策略'].includes(text)) return msg(strategyText(s), ['選保守方案', '選積極方案', '選舒適方案', 'AI教練']);
  if (['成效驗證', '驗證成效', '驗證結果'].includes(text)) return msg(verifyText(s), ['記錄電表', '7天挑戰', '能源帳本']);
  if (text === '記錄電表') return msg('打：記錄電表1234.5', ['成效驗證']);
  const meterMatch = text.match(/^記錄電表\s*(\d+(?:\.\d+)?)$/);
  if (meterMatch) {
    const kwh = Number(meterMatch[1]);
    const prev = s.meterReadings[s.meterReadings.length - 1];
    if (prev && kwh < prev.kwh) return msg('度數比上次小，核對再打', []);
    s.meterReadings.push({ kwh, at: new Date().toISOString() }); touch(s, 'meter_reading');
    return msg(`已記${kwh}度`, ['成效驗證']);
  }
  const measuredMatch = text.match(/^實測(.+?)每天\s*(\d+(?:\.\d+)?)\s*度$/);
  if (measuredMatch) {
    const name = normalizeAppliance(measuredMatch[1]);
    const entry = s.entries.find(e => e.appliance === name);
    if (!entry) return msg('帳本還沒這台', ['記錄電器']);
    entry.measuredKwhPerDay = Number(measuredMatch[2]); entry.dailyKwh = entry.measuredKwhPerDay;
    entry.monthlyKwh = Math.round(entry.dailyKwh * 30 * 100) / 100; entry.dataLabel = '實測';
    s.summary = summarizeLedger(s.entries); touch(s, 'measured_entry');
    return msg(`${name}實測${entry.dailyKwh}度/天`, ['成效驗證']);
  }
  const planMatch = text.match(/^選(保守|積極|舒適)方案$/);
  if (planMatch) {
    const r = strategyEngine(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
    if (!r.ready) return msg('先記錄電器', ['記錄電器']);
    const plan = r.plans.find(pl => pl.name.startsWith(planMatch[1]));
    s.selectedStrategy = plan; s.commitment = `${plan.name}，${plan.actions.join('和')}`; touch(s, 'select_strategy');
    return msg(`選${plan.name}，估省${plan.savedDailyKwh}度/天`, ['7天挑戰', '成效驗證']);
  }
  if (text === '電器圖鑑') {
    const lines = APPLIANCE_NAMES.slice(0, 4).map(n => `${n}約${APPLIANCES[n].typicalW}W`).join('、');
    return msg(`估計不是實測\n${lines}`, ['記錄電器']);
  }
  if (text === '說出暗示句') {
    return msg('點開始解謎', ['開始解謎']);
  }
  if (text === '情境試算' || text === '省電試算') {
    const sc = savingsScenario(s.entries, { reduceTopHoursRate: 0.2, cutStandbyRate: 0.5 });
    return msg(`假設試算\n估省${fmt(sc.savedDailyKwh)}度/天`, ['AI教練']);
  }
  if (text === '搜查現場' || text === '搜查') {
    if (s.state === 'investigate') return investigatePrompt(s, '查哪裡？');
    return msg('先開始解謎', ['開始解謎']);
  }
  if (text === '重新開始') {
    const keep = { classCode: s.classCode, isTeacher: s.isTeacher, mode: s.mode, habitCounts: s.habitCounts, entries: s.entries, summary: s.summary, scenarioResults: s.scenarioResults, selectedStrategy: s.selectedStrategy, meterReadings: s.meterReadings };
    Object.assign(s, newSession(), keep);
    touch(s, 'restart');
    return startCaseDay(s, 1);
  }
  if (['7天挑戰', '14天實驗', '加入7天挑戰', '加入14天實驗'].includes(text)) {
    if (s.state === 'action_pending') return msg('明天回來驗證', ['隔天驗證']);
    if (s.campaign && s.state !== 'idle' && s.state !== 'done') return msg(experimentText(s), ['繼續解謎']);
    if (s.state === 'done') return msg(finalEndingText(s), ['重新開始']);
    s.joinChallenge = true; s.startedAt = s.startedAt || new Date().toISOString();
    if (!s.experiment) {
      s.experiment = { startDate: today(), day: 1, checkins: [], preScore: null, postScore: null, simulatedDays: 0 };
      touch(s, 'join_experiment');
      return startQuiz(s, 'pre');
    }
    return msg(experimentText(s), ['繼續解謎']);
  }
  if (text === '開始解謎') {
    if (s.state !== 'idle' && s.state !== 'done' && s.caseRun) return msg(pendingTask(s), ['繼續解謎', '我的線索']);
    if (s.state === 'done') return msg(finalEndingText(s), ['重新開始']);
    s.startedAt = s.startedAt || new Date().toISOString();
    return startCaseDay(s, 1);
  }
  // 直接跳到已解鎖案件，Day1 到 Day7 或舊案件按鈕
  const dayMatch = text.match(/^(?:Day|DAY|第)\s*([1-7])(?:天|天案件)?$/) || text.match(/^案件([一二三])/) ;
  const oldCaseDay = { '一': 1, '二': 2, '三': 3 };
  if (dayMatch) {
    const day = oldCaseDay[dayMatch[1]] || Number(dayMatch[1]);
    const unlocked = (s.campaign ? s.campaign.results.length : 0) + 1;
    if (day > unlocked && !(s.caseRun && s.caseRun.day === day)) {
      return msg(`Day${day}未解鎖`, ['繼續解謎']);
    }
    if (s.caseRun && s.caseRun.day === day && s.state !== 'done') return msg(pendingTask(s), ['繼續解謎']);
    return startCaseDay(s, day);
  }
  if (text === '選下一個案件' || text === '下一個案件') {
    const nextDay = Math.min(7, (s.campaign ? s.campaign.results.length : 0) + 1);
    if (!s.campaign) return msg('先開始解謎', ['開始解謎']);
    return startCaseDay(s, nextDay);
  }
  // 押注
  if (s.state === 'bet') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('誰偷電？押注👇', SUSPECTS);
    const r = s.caseRun;
    r.bet = suspect; r.initialBet = suspect;
    const reasonMatch = text.split(/[,，]/).slice(1).join('，').trim();
    r.betReason = reasonMatch || null;
    s.prediction = suspect; s.predictionReason = r.betReason;
    touch(s, 'bet');
    logReasoning(s, `押注${suspect}${r.betReason ? '，理由' + r.betReason : ''}`);
    s.state = 'investigate';
    const d = currentCase(s).suspects[suspect];
    const defense = suspect === '待機怪獸' ? '我這麼小隻！' : `我只開${d.hours}小時！`;
    return investigatePrompt(s, `押注${suspect}！${suspect}：${defense}`);
  }
  if (s.state === 'revise_bet') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('改押誰？', SUSPECTS);
    const r = s.caseRun;
    r.revisions.push({ from: r.bet, to: suspect, at: new Date().toISOString() });
    logReasoning(s, `改押注，從${r.bet}改成${suspect}`);
    r.bet = suspect; s.prediction = suspect; touch(s, 'revise_bet');
    s.state = 'investigate';
    return investigatePrompt(s, `改押${suspect}！`);
  }
  if (text === '改押注' && s.state === 'investigate') {
    s.state = 'revise_bet';
    return msg(`押注${s.caseRun.bet}，改押誰？`, SUSPECTS);
  }
  const reviseMatch = text.match(/^改押注\s*(.+)$/);
  if (reviseMatch && s.state === 'investigate') {
    const suspect = parseSuspect(reviseMatch[1]);
    if (suspect) {
      const r = s.caseRun;
      r.revisions.push({ from: r.bet, to: suspect, at: new Date().toISOString() });
      logReasoning(s, `改押注，從${r.bet}改成${suspect}`);
      r.bet = suspect; s.prediction = suspect; touch(s, 'revise_bet');
      return investigatePrompt(s, `改押${suspect}！`);
    }
  }
  // 搜證
  if (s.state === 'investigate') {
    const search = SEARCH_TYPES.find(x => text === x.label || text === x.label.replace(/^(查|問|找)/, ''));
    if (search) return doSearch(s, search.id);
    if (text === '正式指認' || text === '指認') return startAccusation(s);
    if (text === '記錄電器') return startRecord(s);
    if (text === '每日打卡') return investigatePrompt(s, '先破案');
    return investigatePrompt(s, '查哪裡？');
  }
  // 正式指認，全按鈕，計算系統自動秀
  if (s.state === 'accuse_suspect') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('兇手是誰？', SUSPECTS);
    s.caseRun.accusation.suspect = suspect; s.state = 'accuse_evidence';
    return msg(`指認${suspect}\n選證據👇`, accusationEvidenceButtons(s));
  }
  if (s.state === 'accuse_evidence') {
    const r = s.caseRun; const acc = r.accusation;
    if (text === '選好了') {
      if (!acc.evidence.length) return msg('先選1份證據', accusationEvidenceButtons(s));
      const c = currentCase(s); const d = c.suspects[acc.suspect];
      const kwh = suspectKwh(c, acc.suspect);
      acc.calc = { text: `${d.watts}W×${d.hours}h÷1000=${kwh}度`, watts: d.watts, hours: d.hours, kwh, correct: true };
      s.state = 'accuse_reason';
      return msg(`${acc.suspect} ${d.watts}W×${d.hours}h÷1000=${kwh}度\n為什麼是它？`, REASONS);
    }
    const picked = SEARCH_TYPES.find(x => text === x.label) || (text === '補充證據' ? { id: 'supplement' } : null);
    if (!picked || !r.evidence.includes(picked.id)) return msg('選已查到的證據', accusationEvidenceButtons(s));
    if (!acc.evidence.includes(picked.id) && acc.evidence.length < 3) acc.evidence.push(picked.id);
    return msg(`已選${acc.evidence.length}份，再選或選好了`, accusationEvidenceButtons(s));
  }
  if (s.state === 'accuse_reason') {
    if (!REASONS.includes(text) && text.length < 4) return msg('為什麼是它？', REASONS);
    s.caseRun.accusation.reason = text.slice(0, 30);
    return judgeAccusation(s);
  }
  if (s.state === 'escaped') {
    if (['隔天補充證據', '補充證據', '追查真兇', '模擬下一天'].includes(text)) {
      const c = currentCase(s); const r = s.caseRun;
      r.supplementUsed = true; r.escaped = false; r.points += 2;
      if (!r.evidence.includes('supplement')) r.evidence.push('supplement');
      if (s.experiment) s.experiment.simulatedDays++;
      touch(s, 'supplement_evidence');
      logReasoning(s, `補充證據，${c.supplement}`);
      s.state = 'investigate';
      return investigatePrompt(s, c.supplement);
    }
    return msg('真兇逃了', ['隔天補充證據']);
  }
  if (s.state === 'choose_action') {
    const c = currentCase(s); const options = ACTIONS[c.culprit];
    const reserved = ['隔天驗證', '每日打卡', '模擬下一天', '正式指認', 'AI偵探搭檔', '推理紀錄', '案件列表', '開始解謎', '7天挑戰'];
    if (!options.includes(text) && (text.length < 4 || reserved.includes(text))) return msg('選明天行動👇', options);
    s.caseRun.action = text; s.commitment = text; s.causes = [text]; touch(s, 'choose_action');
    logReasoning(s, `行動，${text}`);
    s.state = 'action_pending';
    return msg(`好，明天做：${text}`, ['隔天驗證']);
  }
  if (s.state === 'action_pending') {
    if (['隔天驗證', '每日打卡', '模擬下一天', '驗證行動'].includes(text)) {
      if (s.experiment) s.experiment.simulatedDays++;
      s.state = 'verify_action';
      return msg('隔天了，有做到嗎？', ['有做到', '沒做到', '今天休息']);
    }
    return msg('明天回來驗證', ['隔天驗證']);
  }
  if (s.state === 'verify_action') {
    if (!['有做到', '沒做到', '今天休息'].includes(text)) return msg('有做到嗎？', ['有做到', '沒做到', '今天休息']);
    s.pendingCheckin = { done: text === '有做到', rest: text === '今天休息' };
    s.state = 'verify_comfort';
    return msg('舒服嗎？', COMFORT);
  }
  if (s.state === 'verify_comfort') {
    if (!COMFORT.includes(text)) return msg('舒服嗎？', COMFORT);
    s.pendingCheckin.comfort = text; s.comfort = text;
    s.state = 'verify_hours';
    const c = currentCase(s); const h = c.suspects[c.culprit].hours;
    const opts = [...new Set([0, Math.round(h / 2 * 10) / 10, h])].map(x => `${x}小時`);
    return msg(`${c.culprit}今天開幾小時？`, opts);
  }
  if (s.state === 'verify_hours') {
    const hours = parseNumber(text);
    if (hours == null || hours < 0 || hours > 24) return msg('選幾小時👇', ['0小時', '1小時', '2小時', '4小時']);
    const c = currentCase(s); const r = s.caseRun;
    const watts = c.suspects[c.culprit].watts;
    const afterKwh = Math.round(watts * hours / 1000 * 1000) / 1000;
    const baselineKwh = suspectKwh(c, c.culprit);
    r.verification = {
      done: s.pendingCheckin.done, rest: s.pendingCheckin.rest, comfort: s.pendingCheckin.comfort,
      hours, watts, baselineKwh, afterKwh, diffKwh: Math.round((baselineKwh - afterKwh) * 1000) / 1000,
      date: today(),
    };
    if (s.experiment) {
      s.experiment.checkins.push({ day: c.day, phase: `Day${c.day} ${c.name}`, done: r.verification.done, rest: r.verification.rest, comfort: r.verification.comfort, date: today() });
      s.experiment.day = Math.min(7, c.day + 1);
    }
    s.pendingCheckin = null; touch(s, 'verify_action');
    const v = r.verification;
    const head = `估算${v.diffKwh > 0 ? '少' + v.diffKwh + '度' : v.diffKwh < 0 ? '多' + (-v.diffKwh) + '度' : '沒變'}，`;
    const out = completeCase(s);
    out[0].text = shortText(head + out[0].text);
    return out;
  }
  // 個人帳本記錄
  if (text === '記錄電器' && s.state !== 'record') return startRecord(s);
  if (text === '每日打卡' && !s.campaign) return msg('先開始解謎', ['開始解謎']);
  if (s.state === 'record') {
    if (text === '取消記錄') {
      const back = s.returnState || 'idle'; s.returnState = null; s.state = back; s.step = null;
      return msg('取消了', ['繼續解謎']);
    }
    if (text === '上一步') {
      if (s.step === 'watts') return startRecord(s, s.verifying);
      if (s.step === 'hours') return askWatts(s);
      if (s.step === 'standby') return askHours(s);
      if (s.step === 'more') return askStandby(s);
      return startRecord(s, s.verifying);
    }
    if (s.step === 'appliance') {
      if (text === '其他電器') return msg('打電器名稱', APPLIANCE_NAMES.slice(0, 4));
      const name = normalizeAppliance(text);
      if (!name || text.length > 20) return msg('選電器👇', ['冷氣', '電熱水器', '冰箱', '電腦主機', '電視', '路由器']);
      s.draft = { appliance: name };
      return askWatts(s);
    }
    if (s.step === 'watts') {
      if (text === '不知道用估計') { s.draft.watts = null; return askHours(s); }
      const w = parseNumber(text);
      if (w == null || w <= 0) return msg('幾瓦？例1200', ['不知道用估計']);
      if (w > 20000) return msg('瓦數異常大，再打一次', ['不知道用估計']);
      s.draft.watts = w;
      return askHours(s);
    }
    if (s.step === 'hours') {
      const h = parseNumber(text);
      if (h == null || h < 0 || h > 24) return msg('一天開幾小時？', ['1', '4', '8', '12', '24']);
      s.draft.hoursPerDay = h;
      return askStandby(s);
    }
    if (s.step === 'standby') {
      if (!['有待機', '沒有待機', '不知道待機'].includes(text)) return msg('不用時還插著嗎？', ['有待機', '沒有待機', '不知道待機']);
      s.draft.hasStandby = text === '有待機';
      if (text === '不知道待機') { s.draft.hasStandby = true; s.draft.standbyUnknown = true; }
      const entry = calcEntry(s.draft);
      const list = s.verifying ? (s.verifyEntries = s.verifyEntries || []) : s.entries;
      list.push(entry); touch(s, 'record_appliance');
      const out = askMore(s);
      out[0].text = shortText(`${entry.appliance} ${fmt(entry.dailyKwh)}度/天\n` + out[0].text);
      return out;
    }
    if (s.step === 'more') {
      if (text === '再記錄一樣') return startRecord(s, s.verifying);
      if (text === '完成記錄') return finishRecord(s);
      if (text === '能源帳本') return msg(ledgerText(s), ['再記錄一樣', '完成記錄']);
      return msg('再記一樣？', ['再記錄一樣', '完成記錄']);
    }
  }
  if (s.state === 'scenario' && s.scenario) {
    const sc = SCENARIOS[(s.scenario.start + s.scenario.index) % SCENARIOS.length];
    const result = evaluateScenario(sc.id, text);
    if (!result.matched) return msg(sc.question, sc.options.map(o => o.label));
    s.scenarioResults.push({ scenarioId: sc.id, title: sc.title, choice: result.choice.label, score: result.score, estKwh: result.choice.estKwh, reasoningScore: result.reasoning.score, at: new Date().toISOString() });
    s.scenario.score += result.score; s.scenario.index++; touch(s, 'scenario_answer');
    if (s.scenario.index >= 3) {
      const total = s.scenario.score; const back = s.scenario.returnState || 'idle';
      s.scenario = null; s.state = back === 'scenario' ? 'idle' : back;
return msg(`情境推理${total}/6分`, ['繼續解謎']);
    }
    const next = SCENARIOS[(s.scenario.start + s.scenario.index) % SCENARIOS.length];
    return msg(`${next.title}\n${next.question}`, next.options.map(o => o.label));
  }
  if (s.state === 'quiz' && s.quiz) {
    const q = QUIZ[s.quiz.index];
    if (!q.options.includes(text)) return msg(q.q, q.options);
    const correct = text === q.answer;
    if (correct) s.quiz.score++;
    s.quiz.index++;
    if (s.quiz.index < QUIZ.length) {
      const nq = QUIZ[s.quiz.index];
      return msg(`${correct ? '答對✓' : '答錯✗'} ${q.why}\n${nq.q}`, nq.options);
    }
    const score = s.quiz.score; const kind = s.quiz.kind; s.quiz = null;
    if (kind === 'pre') {
      s.experiment.preScore = score;
      const out = startCaseDay(s, 1);
      out[0].text = shortText(`前測${score}/${QUIZ.length}分\n` + out[0].text);
      return out;
    }
    s.experiment.postScore = score; s.pendingFinal = false; s.state = 'replay';
    return msg(`後測${score}/${QUIZ.length}分\n${finalEndingText(s)}\n再玩一次嗎？`, REPLAY);
  }
  if (s.state === 'replay') {
    if (!REPLAY.includes(text)) return msg('再玩一次嗎？', REPLAY);
    s.replayWillingness = text; s.completedAt = new Date().toISOString(); s.state = 'done'; touch(s, 'replay');
    return msg(finalEndingText(s), ['重新開始', '記錄電器']);
  }
  if (s.state === 'done') {
    return msg('已結案', ['重新開始']);
  }
  return msg('聽不懂，點按鈕👇', ['開始解謎', '使用說明']);
}

module.exports = {
  newSession, handle, handlePhoto, help, pendingTask, ledgerText, cluesText, evidenceBagText,
  reasoningText, campaignText, coachText, experimentText, twinText, strategyText, verifyText,
  aiPartnerQuestion, CASES, CAMPAIGN_CASES, SUSPECTS, SEARCH_TYPES, ROLES, QUIZ, HABITS, COMFORT, REPLAY,
  INVESTIGATION_POINTS, REASONS, shortText,
};
