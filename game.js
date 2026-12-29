'use strict';
// WATTWISE《電費失竊案：宿舍能源偵探》LINE 狀態機，純函式不碰網路，可單獨測試
// 玩法，先押注嫌疑犯，用5點調查點自由搜證，AI偵探搭檔依已揭露證據的矛盾追問，
// 正式指認要選兇手、選證據、寫耗電計算、說推理理由，抓錯真兇暫時逃脫，隔天補充證據再追查，
// 破案後選現實行動，隔天驗證做到與否、舒適度與估算度數變化，7天是7個連續案件
// 誠實邊界，案件證據與真兇由 cases.js 遊戲資料控制，AI偵探搭檔是可解釋規則版、未接真模型，
// 不自行編造證據，耗電量一律 kWh = W × h ÷ 1000，案件數字是情境數據，
// 個人能源帳本的典型功率是估計，照片不下載不保存也不宣稱辨識，碳排沒係數來源不換算
const { APPLIANCES, APPLIANCE_NAMES, normalizeAppliance, calcEntry, summarizeLedger, coachFor, savingsScenario } = require('./energy');
const { buildTwin, SCENARIOS, evaluateScenario, strategyEngine, verifyEffect } = require('./upgrade');
const { SUSPECTS, SEARCH_TYPES, SEARCH_LABEL, ACTIONS, CAMPAIGN_CASES, suspectKwh, ranking, evidenceText, caseByDay } = require('./cases');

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
  { q: '1000瓦的電器開2小時，用了幾度電', options: ['0.2度', '2度', '20度'], answer: '2度', why: '度數等於瓦數乘小時除以1000，1000乘2除以1000等於2度' },
  { q: '電視關機但待機燈還亮著，代表什麼', options: ['完全不耗電', '還在吃一點待機電', '正在幫忙省電'], answer: '還在吃一點待機電', why: '待機單台很小，整天加很多台就要算進帳本' },
  { q: '冷氣開著但門窗沒關，最可能發生什麼', options: ['更省電', '冷氣一直補冷風更耗電', '跟電費無關'], answer: '冷氣一直補冷風更耗電', why: '冷風漏出去，冷氣要一直運轉補回來' },
];
const classSessions = new Map();
const INVESTIGATION_POINTS = 5;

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
function msg(text, items) {
  const m = { type: 'text', text };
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
  return '歡迎來到WATTWISE《電費失竊案：宿舍能源偵探》，宿舍電費異常暴增，四名嫌疑對象是冷氣、熱水器、電腦、待機怪獸，你要找出真正偷走電費的兇手\n' +
    '玩法，1先押注最懷疑的嫌疑犯，2用5點調查點自由搜證，查銘牌、查使用紀錄、查電表、問室友證詞、找隱藏線索，3打AI偵探搭檔，搭檔會依證據矛盾追問你，4正式指認要選兇手、選證據、寫耗電計算、說推理理由，抓錯真兇會暫時逃脫，隔天補充證據再追查，5破案後選一個現實行動，隔天驗證有沒有做到、舒不舒服、估算度數變多少\n' +
    '7天是7個連續案件，Day1消失的電費、Day2凌晨的異常電流、Day3誰偷開了冷氣、Day4熱水器的秘密、Day5待機怪獸繁殖、Day6室友證詞不一致、Day7最終能源審判\n' +
    '圖文選單六格，開始解謎、記錄電器、我的線索、能源帳本、7天挑戰、使用說明\n' +
    '隨時可以打推理紀錄看你的押注、搜證、改押注與指認過程，打案件列表看七日進度，打我的數位孿生、情境推理、策略引擎、成效驗證用個人帳本分析\n' +
    '誠實說明，案件證據由遊戲資料控制，AI偵探搭檔目前是可解釋規則版、未接真模型，只依已揭露證據追問，不編造證據，耗電量用瓦數乘時數除以1000計算，個人帳本典型功率是估計不是實測，照片只記有拍不保存，碳排沒有係數來源不換算';
}
function pendingTask(s) {
  if (s.manualTakeover) return '教師接手中，等結束接手';
  const c = currentCase(s);
  switch (s.state) {
    case 'idle': return '還沒開始，點開始解謎';
    case 'choose_group': return '選組別';
    case 'choose_role': return '選角色';
    case 'bet': return `Day${c.day}先押注嫌疑犯`;
    case 'investigate': return `Day${c.day}搜證中，剩${s.caseRun.points}點調查點，已收集${s.caseRun.evidence.length}份證據`;
    case 'revise_bet': return '改押注嫌疑犯';
    case 'accuse_suspect': return '正式指認，選兇手';
    case 'accuse_evidence': return '正式指認，選支持證據';
    case 'accuse_calc': return '正式指認，寫耗電計算';
    case 'accuse_reason': return '正式指認，說推理理由';
    case 'escaped': return '真兇暫時逃脫，等隔天補充證據';
    case 'choose_action': return '選現實行動';
    case 'action_pending': return '行動執行中，等隔天驗證';
    case 'verify_action': return '隔天驗證，行動有沒有做到';
    case 'verify_comfort': return '隔天驗證，回答舒適度';
    case 'verify_hours': return '隔天驗證，記錄實際使用時數';
    case 'record': return `記錄電器，目前第${s.entries.length + 1}樣，步驟${s.step || '選電器'}`;
    case 'quiz': return `${s.quiz && s.quiz.kind === 'post' ? '後測' : '前測'}第${(s.quiz ? s.quiz.index : 0) + 1}題`;
    case 'replay': return '回答第二次意願';
    case 'scenario': return `情境推理第${s.scenario ? s.scenario.index + 1 : 1}/3題`;
    case 'done': return '七日案件已結案，可以重新開始';
    default: return s.state;
  }
}
function ledgerText(s) {
  if (!s.entries.length) return '能源帳本還是空的，先記錄電器，一步一步來，不用記格式';
  const sum = summarizeLedger(s.entries);
  const lines = s.entries.map(e =>
    `${e.appliance}，${e.watts}瓦${e.wattsSource === 'typical_estimate' ? '估計' : ''}，一天${e.hoursPerDay}小時${e.hasStandby ? `，待機${e.standbyW}瓦` : ''}，一天約${fmt(e.dailyKwh)}度，${e.dataLabel}`);
  return `能源帳本\n${lines.join('\n')}\n合計一天約${fmt(sum.totalDailyKwh)}度，一個月約${fmt(sum.monthlyKwh)}度\n` +
    `待機一天約${fmt(sum.standbyDailyKwh)}度，佔${sum.standbyShare == null ? '未算' : Math.round(sum.standbyShare * 100) + '%'}\n` +
    `最耗電是${sum.tiedTop.join('和')}，實測${sum.measuredCount}筆，估算${sum.estimatedCount}筆，估算不是實測，碳排沒有係數來源不換算`;
}
function evidenceBagText(s) {
  const c = currentCase(s);
  if (!c || !s.caseRun) return '證物袋還是空的，點開始解謎接下委託，先押注再搜證';
  const r = s.caseRun;
  const lines = r.evidence.map(id => `${id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]}，${evidenceText(c, id)}`);
  return `證物袋，Day${c.day} ${c.name}\n押注，${r.bet || '還沒押注'}${r.betReason ? '，理由' + r.betReason : ''}\n調查點剩${r.points}點，已收集證據${r.evidence.length}份\n${lines.join('\n') || '還沒搜證，查銘牌、查使用紀錄、查電表、問室友證詞、找隱藏線索，每查一處用1點'}\n未完成任務，${pendingTask(s)}`;
}
function cluesText(s) {
  return [
    s.group ? `組別${s.group}` : '還沒選組別',
    s.role ? `角色${s.role}，${ROLES[s.role].clue}` : '還沒選角色',
    evidenceBagText(s),
  ].join('\n');
}
function reasoningText(s) {
  if (!s.reasoningLog.length) return '推理紀錄還是空的，開始解謎後，你的押注、搜證、改押注、指認與驗證都會記在這裡';
  return `推理紀錄\n${s.reasoningLog.map(x => `Day${x.day || '-'}，${x.text}`).join('\n')}`;
}
function campaignText(s) {
  const lines = CAMPAIGN_CASES.map(c => {
    const result = s.campaign && s.campaign.results.find(r => r.day === c.day);
    const mark = result ? (result.solved ? '已破案' : '未破案') : (s.caseRun && s.caseRun.day === c.day && s.state !== 'done' ? '調查中' : '未開始');
    return `Day${c.day} ${c.name}，${mark}${result ? `，指認${result.accused || '未指認'}，推理${result.score}分` : ''}`;
  });
  return `《電費失竊案：宿舍能源偵探》七日案件\n${lines.join('\n')}${s.ending ? `\n結局，${s.ending}` : ''}`;
}
function coachText(s) {
  const coach = coachFor(s.entries, s.habitCounts);
  s.coachAdvice = coach.advice; s.challengeOptions = coach.challengeOptions;
  const twin = buildTwin(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  return `AI教練\n${coach.advice.join('\n')}\n數位孿生，${twin.archetype}，下一步${twin.nextBestAction}\n挑戰選項，${coach.challengeOptions.join('，')}\n打策略引擎看三種方案比較\n${coach.note}`;
}
function experimentText(s) {
  if (!s.campaign) return `7天挑戰還沒開始，七個連續案件一天一案\n${campaignText(s)}\n點開始解謎或打加入7天挑戰`;
  const exp = s.experiment;
  const head = exp
    ? `7天挑戰進行中，開始日期${exp.startDate}，前測${exp.preScore == null ? '還沒做' : exp.preScore + '分'}，後測${exp.postScore == null ? '還沒做' : exp.postScore + '分'}，已驗證${exp.checkins.length}天`
    : '七日案件進行中';
  return `${head}\n${campaignText(s)}\n未完成任務，${pendingTask(s)}`;
}
function twinText(s) {
  const t = buildTwin(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  s.twin = t;
  if (!t.ready) return `個人能源數位孿生\n${t.archetypeDesc}\n下一步，${t.nextBestAction}\n${t.note}`;
  return `個人能源數位孿生，${t.archetype}，信心${t.confidence}\n${t.insights.join('\n')}\n盲區，${t.blindSpots.join('，') || '暫無'}\n下一步，${t.nextBestAction}\n${t.note}`;
}
function strategyText(s) {
  const r = strategyEngine(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  s.strategyResult = r;
  if (!r.ready) return `策略引擎\n${r.note}`;
  const lines = r.strategies.map((x, i) => `${i + 1}，${x.name}，${x.action}，估算一天省${x.savedRange[0]}到${x.savedRange[1]}度，依據${x.basis}，驗證方式，${x.verify}`);
  const plans = r.plans.map(pl => `${pl.name}，${pl.desc}，做${pl.actions.join('和')}，估算一天省約${pl.savedDailyKwh}度，一個月約${pl.savedMonthlyKwh}度`);
  return `策略引擎，依你的數位孿生${r.twin.archetype}排序\n${lines.join('\n')}\n三種方案\n${plans.join('\n')}\n${r.note}\n點選方案當承諾`;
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
  const per = v.perAppliance.slice(0, 3).map(x => `${x.appliance}基準${x.baselineDailyKwh}度驗證${x.verifyDailyKwh}度差${x.diffDailyKwh}度`).join('\n');
  return `成效驗證，證據等級${v.evidenceGrade}\n結論，${v.verdict}\n基準一天約${fmt(v.baselineDailyKwh)}度，驗證一天約${fmt(v.verifyDailyKwh)}度，估算省${fmt(v.estimatedSavedDailyKwh)}度${v.estimatedSavedPct == null ? '' : '，約' + Math.round(v.estimatedSavedPct * 100) + '%'}${v.meterDailyKwh == null ? '' : `\n電表實測平均一天${fmt(v.meterDailyKwh)}度`}\n做到率${v.doneRate == null ? '還沒驗證' : Math.round(v.doneRate * 100) + '%'}，前後測進步${v.scoreGain == null ? '還沒完成' : v.scoreGain + '分'}${per ? '\n' + per : ''}\n干擾因素，${v.confounders.join('，')}\n下一步，${v.nextStep}\n${v.note}`;
}
function startScenario(s) {
  if (['record', 'quiz', 'verify_comfort', 'accuse_calc', 'accuse_reason'].includes(s.state)) {
    return msg(`先完成目前步驟，${pendingTask(s)}，情境推理不會打斷案件`, ['繼續解謎', '目前進度']);
  }
  const start = (s.scenarioResults.length) % SCENARIOS.length;
  s.scenario = { index: 0, start, returnState: s.state, score: 0 };
  s.state = 'scenario';
  const sc = SCENARIOS[start];
  return msg(`情境推理開始，共3題，選完會解釋度數和舒適差異，理由打在選項後面也可以\n${sc.title}\n${sc.situation}\n${sc.question}`, sc.options.map(o => o.label));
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
  return msg(
    `Day${c.day} ${c.name}\n${c.story}\n四名嫌疑對象，冷氣、熱水器、電腦、待機怪獸\n先押注，你最懷疑誰，可以點按鈕，也可以打嫌疑犯加理由，例冷氣，因為開整晚\n押注之後有${INVESTIGATION_POINTS}點調查點自由搜證，押錯沒關係，證據會說話`,
    SUSPECTS);
}
function investigateButtons(s) {
  const r = s.caseRun;
  const searches = SEARCH_TYPES.filter(x => !r.evidence.includes(x.id)).map(x => x.label);
  return [...searches, 'AI偵探搭檔', '正式指認', '改押注', '我的線索'];
}
function investigatePrompt(s, head) {
  const c = currentCase(s); const r = s.caseRun;
  return msg(`${head ? head + '\n' : ''}Day${c.day} ${c.name}，押注${r.bet}，調查點剩${r.points}點，已收集證據${r.evidence.length}份\n自由搜證，每查一處用1點，查銘牌、查使用紀錄、查電表、問室友證詞、找隱藏線索，也可以打AI偵探搭檔聽追問，證據夠了就正式指認`,
    investigateButtons(s));
}
// AI偵探搭檔，可解釋規則版，只用已揭露證據與案件資料裡的數據追問，不編造新證據
function aiPartnerQuestion(s) {
  const c = currentCase(s); const r = s.caseRun;
  if (!c || !r) return '先開始解謎接下案件，搭檔才有證據可以跟你討論';
  const has = id => r.evidence.includes(id);
  let q;
  if (!r.evidence.length) {
    q = `你押注${r.bet}，但證物袋還是空的，先查一處再說，你想先看銘牌功率、使用紀錄，還是電表時段`;
  } else if (has('nameplate') && !has('usage')) {
    const topW = SUSPECTS.slice().sort((a, b) => c.suspects[b].watts - c.suspects[a].watts)[0];
    q = `銘牌上${topW}瓦數最大，但瓦數大不一定最耗電，你查過它每天開幾小時了嗎，功率要乘時數才是度數`;
  } else if (has('usage') && !has('nameplate')) {
    q = '你有使用時數了，但還沒看銘牌功率，時數長的設備瓦數可能很小，兩個要一起算，你要不要補查銘牌';
  } else if (has('nameplate') && has('usage')) {
    const rank = ranking(c);
    const betRank = rank.findIndex(x => x.name === r.bet);
    const top = rank[0];
    if (betRank > 0) {
      const bet = rank[betRank];
      q = `你押注${r.bet}，但證據算出來${r.bet}是${bet.watts}瓦乘${bet.hours}小時約${bet.kwh}度，${top.name}是${top.watts}瓦乘${top.hours}小時約${top.kwh}度，你的押注和計算對不上，你要改押注，還是再查電表或證詞找反證`;
    } else if (!has('meter') && !has('testimony')) {
      q = `計算指向${r.bet}，但你還沒查電表時段和室友證詞，數字對了，時段和說法也要對得上，才算證據完整`;
    } else {
      q = `目前證據指向${r.bet}，計算、時段和證詞開始兜得起來了，正式指認前想清楚，你選的證據能不能支持你的計算和理由`;
    }
  } else if (has('testimony') && !has('usage')) {
    q = '證詞裡有人說法矛盾，但證詞不能單獨定案，你查過使用紀錄了嗎，紀錄才能驗證誰說的是真的';
  } else if (has('meter') && !has('hidden')) {
    q = '電表時段有異常，但異常時段裡到底是哪台設備在運轉，還沒找到，你要不要找隱藏線索看看被忽略的設定';
  } else {
    q = `你已收集${r.evidence.length}份證據，押注${r.bet}，指認前檢查三件事，計算對不對、證據支不支持、理由有沒有提到矛盾在哪裡`;
  }
  r.aiQuestions.push(q);
  logReasoning(s, `AI偵探搭檔追問，${q}`);
  return `AI偵探搭檔，${q}\n搭檔目前是可解釋規則版，依你已揭露的證據追問，不編造新證據`;
}
function doSearch(s, searchId) {
  const c = currentCase(s); const r = s.caseRun;
  const label = SEARCH_LABEL[searchId];
  if (r.evidence.includes(searchId)) {
    return investigatePrompt(s, `${label}已經查過了，不重複扣點\n${evidenceText(c, searchId)}`);
  }
  if (r.points <= 0) {
    return msg(`調查點用完了，證物袋裡有${r.evidence.length}份證據，打AI偵探搭檔整理矛盾，或直接正式指認，證據不足抓錯的話，真兇會暫時逃脫，隔天補充證據再追查`,
      ['AI偵探搭檔', '正式指認', '我的線索', '推理紀錄']);
  }
  r.points--; s.searches++;
  r.evidence.push(searchId); touch(s, 'search_' + searchId);
  logReasoning(s, `${label}，${evidenceText(c, searchId)}`);
  let head = `${label}，用掉1點調查點，剩${r.points}點\n${evidenceText(c, searchId)}`;
  if (r.evidence.length === 3) head += `\n${aiPartnerQuestion(s)}`;
  return investigatePrompt(s, head);
}
function startAccusation(s) {
  const r = s.caseRun;
  if (r.evidence.length < 2) {
    return investigatePrompt(s, `證據只有${r.evidence.length}份，先至少搜證2處再指認，不然只是猜，調查點剩${r.points}點`);
  }
  s.state = 'accuse_suspect';
  r.accusation = { suspect: null, evidence: [], calc: null, reason: null };
  return msg(`正式指認，先選你認為的真正兇手，選完還要選支持證據、寫耗電計算、說推理理由，證據完整度會一起計分，不是猜對就過關`, SUSPECTS);
}
function accusationEvidenceButtons(s) {
  const r = s.caseRun;
  return [...r.evidence.map(id => id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]), '選好了'];
}
function scoreAccusation(s) {
  const c = currentCase(s); const r = s.caseRun; const acc = r.accusation;
  const collectedScore = Math.round(Math.min(r.evidence.length, 5) / 5 * 40);
  const supportingPicked = acc.evidence.filter(id => c.supporting.includes(id) || id === 'supplement').length;
  const evidenceScore = Math.min(30, supportingPicked * 15);
  const calcScore = acc.calc && acc.calc.correct ? 15 : 0;
  const reasonHits = ['瓦', '小時', '度', '電表', '證詞', '待機', '保溫', '矛盾', '證據', '時段'].filter(k => (acc.reason || '').includes(k)).length;
  const reasonScore = Math.min(15, reasonHits * 5);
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
    return msg(
      `真兇落網，${c.culprit}就是偷走電費的兇手，推理${score.total}分\n證據結算，${rank.map(x => `${x.name}${x.watts}瓦乘${x.hours}小時約${x.kwh}度`).join('，')}\n${c.conflict}\n破案還沒結束，選一個現實行動，明天驗證有沒有真的改變，行動要做得到，也不能犧牲舒適和安全`,
      ACTIONS[c.culprit]);
  }
  if (!r.supplementUsed) {
    r.verdict = correct ? 'insufficient_evidence' : 'escaped';
    r.escaped = true; s.campaign.escapes++; touch(s, 'culprit_escaped');
    s.state = 'escaped';
    const why = correct
      ? `你指認的方向對了，但證據完整度只有${score.total}分，證據撐不起指認，真兇趁機暫時逃脫`
      : `指認錯誤，你選的${acc.suspect}不是真兇，推理${score.total}分，真兇趁混亂暫時逃脫`;
    return msg(`${why}\n七天的努力不會被抹掉，隔天會有補充證據送到，還會多2點調查點，重新整理證據再追查一次\n真實挑戰請隔天再回來，示範試玩可以直接打隔天補充證據，會標明是模擬隔天`,
      ['隔天補充證據', '推理紀錄', '我的線索']);
  }
  // 第二次仍未破案，揭曉真兇，留下未破案紀錄，仍要選行動學習
  r.verdict = 'unsolved'; s.culprit = c.culprit; s.tiedTop = [c.culprit]; s.cannotJudge = true;
  touch(s, 'case_unsolved');
  const rank = ranking(c);
  s.state = 'choose_action';
  return msg(
    `真兇還是逃脫了，這一案未破案，推理${score.total}分\n揭曉證據結算，${rank.map(x => `${x.name}${x.watts}瓦乘${x.hours}小時約${x.kwh}度`).join('，')}，真正的大戶是${c.culprit}\n失敗也是研究資料，選一個現實行動，明天照樣驗證，下一案把證據查得更完整`,
    ACTIONS[c.culprit]);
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
  const caseEnding = result.solved && v && v.done && v.comfort !== '很不舒服' ? '真兇落網，行動也做到了'
    : result.solved && v && v.comfort === '很不舒服' ? '真兇落網，但舒適度亮紅燈，方案要調整'
    : result.solved ? '真兇落網，執行還不穩，下一案繼續'
    : '真兇逃脫，但證據和教訓都留下來了';
  if (c.day >= 7) {
    if (s.experiment && s.experiment.postScore == null) {
      s.pendingFinal = true;
      const out = startQuiz(s, 'post');
      out[0].text = `Day7結案，${caseEnding}\n七日案件全部完成，先做後測，再看最終結局\n` + out[0].text;
      return out;
    }
    s.state = 'replay';
    return msg(`Day7結案，${caseEnding}\n${finalEndingText(s)}\n最後問，你想再玩一次嗎`, REPLAY);
  }
  const next = caseByDay(c.day + 1);
  const out = startCaseDay(s, c.day + 1);
  out[0].text = `Day${c.day}結案，${caseEnding}，推理${result.score}分\n隔天新案件送到，Day${next.day} ${next.name}\n` + out[0].text;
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
  else if (solved >= 5 && uncomfortable) ending = '真兇大多落網，但舒適度警報，方案要重新平衡';
  else if (solved >= 4) ending = '真兇落網，宿舍能源改善方案成立';
  else if (solved >= 2) ending = '抓到部分真兇，證據鏈還要練得更完整';
  else ending = '真兇多次逃脫，但推理紀錄留下完整追查線索';
  s.ending = ending;
  return `最終能源審判，七案破案${solved}案，平均推理${avgScore}分，行動做到率${Math.round(doneRate * 100)}%，真兇逃脫${s.campaign ? s.campaign.escapes : 0}次\n結局，${ending}\n宿舍能源改善方案，依證據先處理累計度數最高的大戶，再用延長線斷待機，行動後隔天驗證度數與舒適度，估算改善不宣稱實測節電\n${campaignText(s)}`;
}

// ---------- 個人能源帳本記錄 ----------
function startRecord(s, verifying = false) {
  if (!verifying && ['bet', 'investigate', 'escaped', 'choose_action', 'action_pending'].includes(s.state)) s.returnState = s.state;
  s.state = 'record'; s.step = 'appliance'; s.draft = {}; s.verifying = verifying;
  return msg(
    `${verifying ? '驗證記錄，再記錄一次現在的電器用法，跟基準帳本比較' : '記錄電器，一步一步來，不用記格式'}\n第1步，選一樣最常用或最懷疑的電器，也可以直接打電器名稱，或傳電器照片，照片只記有拍不保存，拍完還是要你確認是哪一樣`,
    ['冷氣', '電熱水器', '冰箱', '電腦主機', '遊戲主機', '電視', '除濕機', '路由器', '電鍋', '照明', '其他電器']);
}
function askWatts(s) {
  s.step = 'watts';
  const cat = APPLIANCES[s.draft.appliance];
  return msg(`第2步，${s.draft.appliance}的功率幾瓦，看銘牌或說明書，不知道就點不知道用估計${cat ? `，典型約${cat.typicalW}瓦，範圍${cat.rangeW[0]}到${cat.rangeW[1]}瓦，估計會標明不是實測` : ''}`,
    ['不知道用估計', '上一步', '取消記錄']);
}
function askHours(s) {
  s.step = 'hours';
  return msg(`第3步，${s.draft.appliance}一天大約開幾小時，只回數字就好，例8，半小時打0.5`, ['1', '4', '8', '12', '24', '上一步', '取消記錄']);
}
function askStandby(s) {
  s.step = 'standby';
  return msg(`第4步，${s.draft.appliance}不用時還插著電嗎，待機燈還亮著就算有待機`, ['有待機', '沒有待機', '不知道待機', '上一步', '取消記錄']);
}
function askMore(s) {
  s.step = 'more';
  const sum = summarizeLedger(s.verifying ? s.verifyEntries : s.entries);
  return msg(`已記錄${(s.verifying ? s.verifyEntries : s.entries).length}樣，目前一天約${fmt(sum.totalDailyKwh)}度，最耗電是${sum.topAppliance}\n再記錄一樣會更準，建議至少3樣，也可以完成記錄看帳本`,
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
    return msg(`驗證帳本一天約${fmt(sum.totalDailyKwh)}度，基準一天約${fmt(base.totalDailyKwh)}度，${diff == null ? '還不能比較' : diff > 0 ? `估算少了${fmt(diff)}度` : diff < 0 ? `估算多了${fmt(-diff)}度` : '估算沒有變'}\n這是估算比較，不是電表實測，季節和生活作息不同也會影響\n打成效驗證看證據等級`,
      ['成效驗證', '能源帳本', 'AI教練']);
  }
  const back = s.returnState;
  s.returnState = null; s.step = null;
  if (back === 'investigate') { s.state = 'investigate'; return investigatePrompt(s, `${ledgerText(s)}\n回到案件搜證`); }
  if (back) { s.state = back; return msg(`${ledgerText(s)}\n回到案件，未完成任務，${pendingTask(s)}`, ['繼續解謎', '我的線索']); }
  s.state = 'idle';
  return msg(`${ledgerText(s)}\n打AI教練看個人化建議，或點開始解謎接下電費失竊案`, ['開始解謎', 'AI教練', '7天挑戰']);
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
    return msg('電器照片收到了，只記有拍，不下載不保存，也不宣稱辨識成功，請你確認照片裡是哪一樣電器',
      ['冷氣', '電熱水器', '冰箱', '電腦主機', '遊戲主機', '電視', '路由器', '其他電器']);
  }
  return msg('照片收到了，只記有拍，不下載不保存，只拍電器外觀不拍人，先點開始解謎或記錄電器', ['開始解謎', '記錄電器', '使用說明']);
}

function handle(s, raw, rng = Math.random) {
  const text = String(raw || '').trim();
  touch(s);
  if (!text) return msg(help(), ['開始解謎', '使用說明']);
  // 教師接手，暫停自動流程
  if (s.awaitingTakeoverReason) {
    s.awaitingTakeoverReason = false; s.manualTakeover = true; s.takeoverReason = text; touch(s, 'manual_takeover');
    return msg(`教師接手中，原因${text}，機器人暫停自動流程，打結束接手從原進度繼續`, ['結束接手', '目前進度']);
  }
  if (text === '結束接手') { s.manualTakeover = false; touch(s, 'end_takeover'); return msg(`接手結束，回到原進度，未完成任務，${pendingTask(s)}`, ['繼續解謎', '目前進度']); }
  if (s.manualTakeover && !['目前進度', '使用說明', '說明'].includes(text)) {
    return msg('教師接手中，機器人先安靜，打結束接手才繼續', ['結束接手', '目前進度']);
  }
  if (text === '教師接手' || text === '人工接手') { s.awaitingTakeoverReason = true; return msg('請打接手原因一句，例AI故障改老師帶', []); }
  if (/^(失敗原因|未改善原因)/.test(text)) {
    s.failureReason = text.replace(/^(失敗原因|未改善原因)[:：]?\s*/, '') || '未說明'; touch(s, 'failure_reason');
    return msg(`已記錄失敗原因，${s.failureReason}，失敗也是研究資料，會進教師儀表板`, ['目前進度', 'AI教練']);
  }
  // 場次
  if (text === '建立場次' || text === '教師建立場次') {
    const code = String(Math.floor(100000 + rng() * 900000));
    classSessions.set(code, { createdAt: new Date().toISOString() });
    s.classCode = code; s.isTeacher = true; touch(s, 'create_class');
    return msg(`場次建立好了，加入碼${code}，學生打加入場次${code}，教師儀表板帶這個加入碼只看本場`, ['開始解謎', '目前進度']);
  }
  const joinMatch = text.match(/^加入場次\s*(\d{6})$/);
  if (joinMatch) {
    if (!classSessions.has(joinMatch[1])) return msg('加入碼不對，請跟教師確認六位數字', ['使用說明']);
    s.classCode = joinMatch[1]; touch(s, 'join_class');
    return msg(`加入場次成功，加入碼${s.classCode}，點開始解謎`, ['開始解謎', '使用說明']);
  }
  if (text === '紙本代輸入' || text === '代輸入模式') { s.mode = 'paper'; touch(s, 'paper_mode'); return msg('紙本代輸入模式，沒手機的學生用紙本，組長或老師代為輸入，資料會標記代輸入，打結束代輸入回LINE模式', ['開始解謎', '結束代輸入']); }
  if (text === '結束代輸入' || text === 'LINE模式') { s.mode = 'line'; return msg('回到LINE模式', ['繼續解謎', '目前進度']); }
  if (['使用說明', '說明'].includes(text)) return msg(help(), ['開始解謎', '記錄電器', '能源帳本', '7天挑戰']);
  if (text === '目前進度' || text === '繼續解謎') {
    const buttons = s.state === 'investigate' ? investigateButtons(s)
      : s.state === 'bet' ? SUSPECTS
      : s.state === 'escaped' ? ['隔天補充證據', '推理紀錄']
      : s.state === 'action_pending' ? ['隔天驗證', '推理紀錄']
      : ['開始解謎', '我的線索', '能源帳本', '7天挑戰'];
    return msg(`目前進度，${pendingTask(s)}${s.group ? `，${s.group}` : ''}${s.role ? `，${s.role}` : ''}\n${campaignText(s)}`, buttons);
  }
  if (['我的線索', '證物袋', '證據袋'].includes(text)) return msg(cluesText(s), s.state === 'investigate' ? investigateButtons(s) : ['開始解謎', '能源帳本', '推理紀錄']);
  if (text === '推理紀錄') return msg(reasoningText(s), ['繼續解謎', '我的線索', '案件列表']);
  if (['案件列表', '七日案件', '7日案件'].includes(text)) return msg(campaignText(s), ['開始解謎', '7天挑戰', '推理紀錄']);
  if (text === '能源帳本') return msg(ledgerText(s), ['記錄電器', 'AI教練', '7天挑戰']);
  if (text === 'AI教練') return msg(coachText(s), s.challengeOptions || ['記錄電器', '開始解謎']);
  if (['AI偵探搭檔', '偵探搭檔', '問搭檔'].includes(text)) {
    if (!s.caseRun || !['investigate', 'bet', 'escaped'].includes(s.state)) return msg('先開始解謎接下案件，搜證後搭檔才能依證據追問', ['開始解謎', '使用說明']);
    return msg(aiPartnerQuestion(s), s.state === 'investigate' ? investigateButtons(s) : ['繼續解謎', '推理紀錄']);
  }
  if (['我的數位孿生', '能源數位孿生', '數位孿生', '個人能源數位孿生'].includes(text)) return msg(twinText(s), ['策略引擎', '情境推理', '能源帳本']);
  if (['情境推理', '情境挑戰', '節能推理'].includes(text)) return startScenario(s);
  if (['策略引擎', '節能策略', 'AI策略'].includes(text)) return msg(strategyText(s), ['選保守方案', '選積極方案', '選舒適方案', 'AI教練']);
  if (['成效驗證', '驗證成效', '驗證結果'].includes(text)) return msg(verifyText(s), ['記錄電表', '7天挑戰', '能源帳本']);
  if (text === '記錄電表') return msg('打記錄電表加電表累積度數，例記錄電表1234.5，隔一週再記一次，驗證等級才能升到A，只拍電表數字不拍人', ['成效驗證', '目前進度']);
  const meterMatch = text.match(/^記錄電表\s*(\d+(?:\.\d+)?)$/);
  if (meterMatch) {
    const kwh = Number(meterMatch[1]);
    const prev = s.meterReadings[s.meterReadings.length - 1];
    if (prev && kwh < prev.kwh) return msg(`電表度數${kwh}比上次${prev.kwh}小，可能是打錯或換電表，先不記錄，請核對再打`, ['成效驗證']);
    s.meterReadings.push({ kwh, at: new Date().toISOString() }); touch(s, 'meter_reading');
    return msg(`電表已記錄，累積${kwh}度，這是第${s.meterReadings.length}次，${s.meterReadings.length < 2 ? '隔一週再記一次才能算實測日均' : '打成效驗證看實測結果'}`, ['成效驗證', '目前進度']);
  }
  const measuredMatch = text.match(/^實測(.+?)每天\s*(\d+(?:\.\d+)?)\s*度$/);
  if (measuredMatch) {
    const name = normalizeAppliance(measuredMatch[1]);
    const entry = s.entries.find(e => e.appliance === name);
    if (!entry) return msg(`帳本裡還沒有${name}，先記錄電器再打實測${name}每天幾度`, ['記錄電器', '能源帳本']);
    entry.measuredKwhPerDay = Number(measuredMatch[2]); entry.dailyKwh = entry.measuredKwhPerDay;
    entry.monthlyKwh = Math.round(entry.dailyKwh * 30 * 100) / 100; entry.dataLabel = '實測';
    s.summary = summarizeLedger(s.entries); touch(s, 'measured_entry');
    return msg(`${name}已改成實測，每天${entry.dailyKwh}度，數位孿生信心會提高\n${ledgerText(s)}`, ['我的數位孿生', '成效驗證']);
  }
  const planMatch = text.match(/^選(保守|積極|舒適)方案$/);
  if (planMatch) {
    const r = strategyEngine(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
    if (!r.ready) return msg('先記錄電器，策略引擎才有依據', ['記錄電器', '開始解謎']);
    const plan = r.plans.find(pl => pl.name.startsWith(planMatch[1]));
    s.selectedStrategy = plan; s.commitment = `${plan.name}，${plan.actions.join('和')}`; touch(s, 'select_strategy');
    return msg(`已選${plan.name}，做${plan.actions.join('和')}，估算一天省約${plan.savedDailyKwh}度，一個月約${plan.savedMonthlyKwh}度，這是假設不是保證，執行後打成效驗證`, ['7天挑戰', '成效驗證', '我的數位孿生']);
  }
  if (text === '電器圖鑑') {
    const lines = APPLIANCE_NAMES.slice(0, 10).map(n => `${n}典型約${APPLIANCES[n].typicalW}瓦，範圍${APPLIANCES[n].rangeW[0]}到${APPLIANCES[n].rangeW[1]}瓦，${APPLIANCES[n].tip}`);
    return msg(`電器圖鑑，典型值是估計不是實測，實際看銘牌\n${lines.join('\n')}`, ['記錄電器', '開始解謎']);
  }
  if (text === '說出暗示句') {
    return msg(s.role ? `把這句說給組員聽，不能直接講秘密，${ROLES[s.role].hint}` : '先選角色才有暗示句，點開始解謎', ['開始解謎', '我的線索']);
  }
  if (text === '情境試算' || text === '省電試算') {
    const sc = savingsScenario(s.entries, { reduceTopHoursRate: 0.2, cutStandbyRate: 0.5 });
    return msg(`${sc.label}\n假設最耗電電器少開20%，待機砍半，一天約省${fmt(sc.savedDailyKwh)}度，一個月約省${fmt(sc.savedMonthlyKwh)}度，試算後要實際執行再記錄驗證`, ['AI教練', '7天挑戰']);
  }
  if (text === '搜查現場' || text === '搜查') {
    if (s.state === 'investigate') return msg('搜證要選一處查，每處用1點調查點，查銘牌、查使用紀錄、查電表、問室友證詞、找隱藏線索', investigateButtons(s));
    return msg('先開始解謎接下案件，押注後才能用調查點搜證', ['開始解謎', '使用說明']);
  }
  if (text === '重新開始') {
    const keep = { classCode: s.classCode, isTeacher: s.isTeacher, mode: s.mode, habitCounts: s.habitCounts, entries: s.entries, summary: s.summary, scenarioResults: s.scenarioResults, selectedStrategy: s.selectedStrategy, meterReadings: s.meterReadings, group: s.group, role: s.role };
    Object.assign(s, newSession(), keep);
    touch(s, 'restart');
    if (s.group && s.role) return startCaseDay(s, 1);
    s.state = 'choose_group';
    return msg('重新開始，個人能源帳本保留，先選組別', ['第1組', '第2組', '第3組', '第4組', '第5組', '第6組', '個人']);
  }
  // 7天挑戰入口
  if (['7天挑戰', '14天實驗', '加入7天挑戰', '加入14天實驗'].includes(text)) {
    if (s.state === 'action_pending') return msg(`行動執行中，${s.caseRun.action}，隔天回來驗證，示範試玩可以直接打隔天驗證，會標明是模擬隔天`, ['隔天驗證', '推理紀錄', '案件列表']);
    if (s.campaign && s.state !== 'idle' && s.state !== 'done') return msg(`${experimentText(s)}`, ['繼續解謎', '案件列表', '推理紀錄']);
    if (s.state === 'done') return msg(`${finalEndingText(s)}\n打重新開始再玩一輪`, ['重新開始', '推理紀錄']);
    s.joinChallenge = true;
    if (!s.group) {
      s.state = 'choose_group'; s.startedAt = s.startedAt || new Date().toISOString();
      return msg('加入7天挑戰，七個連續案件一天一案，先選組別，個人玩也可以', ['第1組', '第2組', '第3組', '第4組', '第5組', '第6組', '個人']);
    }
    if (!s.experiment) {
      s.experiment = { startDate: today(), day: 1, checkins: [], preScore: null, postScore: null, simulatedDays: 0 };
      touch(s, 'join_experiment');
      const out = startQuiz(s, 'pre');
      out[0].text = `加入7天挑戰，開始日期${s.experiment.startDate}，先做前測，答錯沒關係，這是基準\n` + out[0].text;
      return out;
    }
    return msg(experimentText(s), ['繼續解謎', '案件列表']);
  }
  if (text === '開始解謎') {
    if (s.state !== 'idle' && s.state !== 'done' && s.group) {
      return msg(`進度有記住，不會重置，${s.group}${s.role ? '，' + s.role : ''}，未完成任務，${pendingTask(s)}`, ['繼續解謎', '我的線索', '推理紀錄']);
    }
    if (s.state === 'done') return msg(`${finalEndingText(s)}\n打重新開始再玩一輪`, ['重新開始', '推理紀錄']);
    s.startedAt = s.startedAt || new Date().toISOString();
    s.state = 'choose_group';
    return msg('委託送到，宿舍電費異常暴增，匿名訊息寫著，找出偷走宿舍電費的真正兇手，你只有有限的調查機會\n先選組別，個人玩也可以', ['第1組', '第2組', '第3組', '第4組', '第5組', '第6組', '個人']);
  }
  if (s.state === 'choose_group') {
    if (!/^(第[1-6]組|個人)$/.test(text)) return msg('選組別，點按鈕或打第1組到第6組，個人玩打個人', ['第1組', '第2組', '第3組', '個人']);
    s.group = text; s.state = 'choose_role'; touch(s, 'choose_group');
    return msg(`${s.group}，選你的角色，每個角色有不同線索和秘密任務`, Object.keys(ROLES));
  }
  if (s.state === 'choose_role') {
    if (!ROLES[text]) return msg('選角色，點按鈕就好', Object.keys(ROLES));
    s.role = text; touch(s, 'choose_role');
    const head = `你是${text}，${ROLES[text].clue}\n${ROLES[text].secret}\n`;
    if (s.joinChallenge && !s.experiment) {
      s.experiment = { startDate: today(), day: 1, checkins: [], preScore: null, postScore: null, simulatedDays: 0 };
      touch(s, 'join_experiment');
      const out = startQuiz(s, 'pre');
      out[0].text = head + `加入7天挑戰，開始日期${s.experiment.startDate}，先做前測，答錯沒關係，這是基準\n` + out[0].text;
      return out;
    }
    const out = startCaseDay(s, 1);
    out[0].text = head + out[0].text;
    return out;
  }
  // 直接跳到已解鎖案件，Day1 到 Day7 或舊案件按鈕
  const dayMatch = text.match(/^(?:Day|DAY|第)\s*([1-7])(?:天|天案件)?$/) || text.match(/^案件([一二三])/) ;
  const oldCaseDay = { '一': 1, '二': 2, '三': 3 };
  if (dayMatch && s.group && s.role) {
    const day = oldCaseDay[dayMatch[1]] || Number(dayMatch[1]);
    const unlocked = (s.campaign ? s.campaign.results.length : 0) + 1;
    if (day > unlocked && !(s.caseRun && s.caseRun.day === day)) {
      return msg(`Day${day}還沒解鎖，先完成Day${unlocked}，七案要連續追查`, ['繼續解謎', '案件列表']);
    }
    if (s.caseRun && s.caseRun.day === day && s.state !== 'done') return msg(`已經在Day${day}調查中，未完成任務，${pendingTask(s)}`, ['繼續解謎', '我的線索']);
    return startCaseDay(s, day);
  }
  if (text === '選下一個案件' || text === '下一個案件') {
    const nextDay = Math.min(7, (s.campaign ? s.campaign.results.length : 0) + 1);
    if (!s.group) return msg('先點開始解謎選組別和角色', ['開始解謎']);
    return startCaseDay(s, nextDay);
  }
  // 押注
  if (s.state === 'bet') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('先押注最懷疑的嫌疑犯，冷氣、熱水器、電腦、待機怪獸，選一個，也可以打嫌疑犯加理由', SUSPECTS);
    const r = s.caseRun;
    r.bet = suspect; r.initialBet = suspect;
    const reasonMatch = text.split(/[,，]/).slice(1).join('，').trim();
    r.betReason = reasonMatch || null;
    s.prediction = suspect; s.predictionReason = r.betReason;
    touch(s, 'bet');
    logReasoning(s, `押注${suspect}${r.betReason ? '，理由' + r.betReason : ''}`);
    s.state = 'investigate';
    return investigatePrompt(s, `你押注${suspect}${r.betReason ? '，理由' + r.betReason : ''}，記住了，現在用證據驗證，不要用感覺`);
  }
  if (s.state === 'revise_bet') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('改押注選一個嫌疑犯，冷氣、熱水器、電腦、待機怪獸', SUSPECTS);
    const r = s.caseRun;
    r.revisions.push({ from: r.bet, to: suspect, at: new Date().toISOString() });
    logReasoning(s, `改押注，從${r.bet}改成${suspect}`);
    r.bet = suspect; s.prediction = suspect; touch(s, 'revise_bet');
    s.state = 'investigate';
    return investigatePrompt(s, `已改押注${suspect}，推理紀錄會留下你改變判斷的過程`);
  }
  if (text === '改押注' && s.state === 'investigate') {
    s.state = 'revise_bet';
    return msg(`目前押注${s.caseRun.bet}，要改押注誰，證據讓你改變判斷是好事，推理紀錄會記下來`, SUSPECTS);
  }
  const reviseMatch = text.match(/^改押注\s*(.+)$/);
  if (reviseMatch && s.state === 'investigate') {
    const suspect = parseSuspect(reviseMatch[1]);
    if (suspect) {
      const r = s.caseRun;
      r.revisions.push({ from: r.bet, to: suspect, at: new Date().toISOString() });
      logReasoning(s, `改押注，從${r.bet}改成${suspect}`);
      r.bet = suspect; s.prediction = suspect; touch(s, 'revise_bet');
      return investigatePrompt(s, `已改押注${suspect}`);
    }
  }
  // 搜證
  if (s.state === 'investigate') {
    const search = SEARCH_TYPES.find(x => text === x.label || text === x.label.replace(/^(查|問|找)/, ''));
    if (search) return doSearch(s, search.id);
    if (text === '正式指認' || text === '指認') return startAccusation(s);
    if (text === '記錄電器') return startRecord(s);
    if (text === '每日打卡') return msg('這一案還在調查，先破案選現實行動，隔天才能驗證打卡', investigateButtons(s));
    return investigatePrompt(s, '選一處搜證，或打AI偵探搭檔聽追問，證據夠了就正式指認');
  }
  // 正式指認
  if (s.state === 'accuse_suspect') {
    const suspect = parseSuspect(text);
    if (!suspect) return msg('正式指認選兇手，冷氣、熱水器、電腦、待機怪獸', SUSPECTS);
    s.caseRun.accusation.suspect = suspect; s.state = 'accuse_evidence';
    return msg(`你指認${suspect}，接著選支持你判斷的證據，選1到3份，選完點選好了，證據要真的支持指認才得分`, accusationEvidenceButtons(s));
  }
  if (s.state === 'accuse_evidence') {
    const r = s.caseRun; const acc = r.accusation;
    if (text === '選好了') {
      if (!acc.evidence.length) return msg('先選至少1份支持證據，選完點選好了', accusationEvidenceButtons(s));
      s.state = 'accuse_calc';
      const d = currentCase(s).suspects[acc.suspect];
      return msg(`證據選好了，接著寫耗電計算，公式是度數等於瓦數乘時數除以1000\n把${acc.suspect}的計算打出來，例${d.watts}瓦乘${d.hours}小時除以1000等於幾度，數字要自己算`, []);
    }
    const picked = SEARCH_TYPES.find(x => text === x.label) || (text === '補充證據' ? { id: 'supplement' } : null);
    if (!picked || !r.evidence.includes(picked.id)) return msg('選證物袋裡已收集的證據，點按鈕就好', accusationEvidenceButtons(s));
    if (!acc.evidence.includes(picked.id) && acc.evidence.length < 3) acc.evidence.push(picked.id);
    return msg(`已選${acc.evidence.map(id => id === 'supplement' ? '補充證據' : SEARCH_LABEL[id]).join('和')}，還可以再選，最多3份，選完點選好了`, accusationEvidenceButtons(s));
  }
  if (s.state === 'accuse_calc') {
    const c = currentCase(s); const acc = s.caseRun.accusation;
    const d = c.suspects[acc.suspect];
    const expected = suspectKwh(c, acc.suspect);
    const numbers = (text.match(/\d+(?:\.\d+)?/g) || []).map(Number);
    const hasWatts = numbers.some(n => Math.abs(n - d.watts) < 0.01);
    const hasHours = numbers.some(n => Math.abs(n - d.hours) < 0.01);
    const result = numbers.length ? numbers[numbers.length - 1] : null;
    const correct = hasWatts && hasHours && result != null && Math.abs(result - expected) <= 0.15;
    if (!correct) {
      return msg(`計算還對不上，${acc.suspect}是${d.watts}瓦、${d.hours}小時，公式是瓦數乘時數除以1000，把完整計算再打一次，例${d.watts}瓦乘${d.hours}小時除以1000等於幾度`, []);
    }
    acc.calc = { text, watts: d.watts, hours: d.hours, kwh: expected, correct: true };
    s.state = 'accuse_reason';
    return msg(`計算正確，${acc.suspect}${d.watts}瓦乘${d.hours}小時除以1000約${expected}度\n最後說推理理由一句，為什麼證據指向${acc.suspect}，提到瓦數、時數、電表時段或證詞矛盾會更完整`, []);
  }
  if (s.state === 'accuse_reason') {
    if (text.length < 4) return msg('推理理由再多說一點，為什麼證據指向這個兇手', []);
    s.caseRun.accusation.reason = text.slice(0, 120);
    return judgeAccusation(s);
  }
  // 抓錯逃脫，隔天補充證據
  if (s.state === 'escaped') {
    if (['隔天補充證據', '補充證據', '追查真兇', '模擬下一天'].includes(text)) {
      const c = currentCase(s); const r = s.caseRun;
      r.supplementUsed = true; r.escaped = false; r.points += 2;
      if (!r.evidence.includes('supplement')) r.evidence.push('supplement');
      if (s.experiment) s.experiment.simulatedDays++;
      touch(s, 'supplement_evidence');
      logReasoning(s, `隔天補充證據，${c.supplement}，調查點加2`);
      s.state = 'investigate';
      return investigatePrompt(s, `模擬隔天，補充證據送到，${c.supplement}\n調查點加2點，重新整理證據再追查，這次指認前先打AI偵探搭檔檢查矛盾`);
    }
    return msg('真兇暫時逃脫中，打隔天補充證據繼續追查，推理紀錄和證物袋都還在', ['隔天補充證據', '推理紀錄', '我的線索']);
  }
  // 現實行動
  if (s.state === 'choose_action') {
    const c = currentCase(s); const options = ACTIONS[c.culprit];
    const reserved = ['隔天驗證', '每日打卡', '模擬下一天', '正式指認', 'AI偵探搭檔', '推理紀錄', '案件列表', '開始解謎', '7天挑戰'];
    if (!options.includes(text) && (text.length < 4 || reserved.includes(text))) return msg('選一個現實行動，點按鈕就好，行動要做得到，也不能犧牲舒適和安全', options);
    s.caseRun.action = text; s.commitment = text; s.causes = [text]; touch(s, 'choose_action');
    logReasoning(s, `現實行動，${text}`);
    s.state = 'action_pending';
    return msg(`行動定案，${text}\n今天先實際執行，隔天回來驗證有沒有做到、舒不舒服、估算度數變多少\n真實挑戰請隔天再打隔天驗證，示範試玩可以直接打，會標明是模擬隔天`, ['隔天驗證', '推理紀錄', '案件列表']);
  }
  if (s.state === 'action_pending') {
    if (['隔天驗證', '每日打卡', '模擬下一天', '驗證行動'].includes(text)) {
      if (s.experiment) s.experiment.simulatedDays++;
      s.state = 'verify_action';
      return msg(`模擬隔天，驗證行動，${s.caseRun.action}，今天有做到嗎`, ['有做到', '沒做到', '今天休息']);
    }
    return msg(`行動執行中，${s.caseRun.action}，隔天打隔天驗證回報結果`, ['隔天驗證', '推理紀錄']);
  }
  if (s.state === 'verify_action') {
    if (!['有做到', '沒做到', '今天休息'].includes(text)) return msg(`隔天驗證，行動${s.caseRun.action}有做到嗎`, ['有做到', '沒做到', '今天休息']);
    s.pendingCheckin = { done: text === '有做到', rest: text === '今天休息' };
    s.state = 'verify_comfort';
    return msg('今天舒適度如何，省電不能犧牲健康和安全，太熱不舒服要老實說', COMFORT);
  }
  if (s.state === 'verify_comfort') {
    if (!COMFORT.includes(text)) return msg('選今天舒適度，點按鈕就好', COMFORT);
    s.pendingCheckin.comfort = text; s.comfort = text;
    s.state = 'verify_hours';
    const c = currentCase(s);
    return msg(`舒適度${text}，最後記錄，${c.culprit}今天實際運轉或插電幾小時，只回數字，例${c.suspects[c.culprit].hours}，系統會用瓦數乘時數除以1000估算度數變化`, []);
  }
  if (s.state === 'verify_hours') {
    const hours = parseNumber(text);
    if (hours == null || hours < 0 || hours > 24) return msg('實際時數要打0到24的數字，例4，半小時打0.5', []);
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
    const head = `隔天驗證完成，行動${v.done ? '有做到' : '沒做到'}，舒適度${v.comfort}，${c.culprit}${watts}瓦乘${hours}小時估算約${afterKwh}度，案件基準約${baselineKwh}度，估算${v.diffKwh > 0 ? '少了' + v.diffKwh + '度' : v.diffKwh < 0 ? '多了' + (-v.diffKwh) + '度' : '沒有變'}\n這是估算比較，不是電表實測，舒適度太差要調整方案\n`;
    const out = completeCase(s);
    out[0].text = head + out[0].text;
    return out;
  }
  // 個人帳本記錄
  if (text === '記錄電器' && s.state !== 'record') return startRecord(s);
  if (text === '每日打卡' && !s.campaign) return msg('還不能打卡，先點開始解謎接下案件，破案選現實行動後，隔天才能驗證打卡', ['開始解謎', '7天挑戰']);
  if (s.state === 'record') {
    if (text === '取消記錄') {
      const back = s.returnState || 'idle'; s.returnState = null; s.state = back; s.step = null;
      return msg(`取消記錄，進度保留，未完成任務，${pendingTask(s)}`, ['繼續解謎', '能源帳本']);
    }
    if (text === '上一步') {
      if (s.step === 'watts') return startRecord(s, s.verifying);
      if (s.step === 'hours') return askWatts(s);
      if (s.step === 'standby') return askHours(s);
      if (s.step === 'more') return askStandby(s);
      return startRecord(s, s.verifying);
    }
    if (s.step === 'appliance') {
      if (text === '其他電器') return msg('直接打電器名稱，例烘衣機、電暖器、吹風機', APPLIANCE_NAMES.slice(0, 8));
      const name = normalizeAppliance(text);
      if (!name || text.length > 20) return msg('選一樣電器，點按鈕或直接打名稱', ['冷氣', '電熱水器', '冰箱', '電腦主機', '電視', '路由器', '其他電器']);
      s.draft = { appliance: name };
      return askWatts(s);
    }
    if (s.step === 'watts') {
      if (text === '不知道用估計') { s.draft.watts = null; return askHours(s); }
      const w = parseNumber(text);
      if (w == null || w <= 0) return msg('功率要打正數瓦，例1200，不知道就點不知道用估計', ['不知道用估計', '上一步']);
      if (w > 20000) return msg(`功率${w}瓦異常大，是不是單位打錯，一般家電很少超過10000瓦，請重新輸入或點不知道用估計`, ['不知道用估計', '上一步']);
      s.draft.watts = w;
      return askHours(s);
    }
    if (s.step === 'hours') {
      const h = parseNumber(text);
      if (h == null || h < 0 || h > 24) return msg('一天開幾小時要打0到24的數字，例8，半小時打0.5', ['1', '4', '8', '12', '24', '上一步']);
      s.draft.hoursPerDay = h;
      return askStandby(s);
    }
    if (s.step === 'standby') {
      if (!['有待機', '沒有待機', '不知道待機'].includes(text)) return msg('不用時還插著電嗎，點按鈕就好', ['有待機', '沒有待機', '不知道待機', '上一步']);
      s.draft.hasStandby = text === '有待機';
      if (text === '不知道待機') { s.draft.hasStandby = true; s.draft.standbyUnknown = true; }
      const entry = calcEntry(s.draft);
      const list = s.verifying ? (s.verifyEntries = s.verifyEntries || []) : s.entries;
      list.push(entry); touch(s, 'record_appliance');
      const out = askMore(s);
      out[0].text = `${entry.appliance}記錄好了，一天約${fmt(entry.dailyKwh)}度，${entry.dataLabel}${entry.warnings.length ? '\n' + entry.warnings.join('\n') : ''}\n` + out[0].text;
      return out;
    }
    if (s.step === 'more') {
      if (text === '再記錄一樣') return startRecord(s, s.verifying);
      if (text === '完成記錄') return finishRecord(s);
      if (text === '能源帳本') return msg(ledgerText(s), ['再記錄一樣', '完成記錄']);
      return msg('再記錄一樣，或完成記錄看帳本', ['再記錄一樣', '完成記錄']);
    }
  }
  if (s.state === 'scenario' && s.scenario) {
    const sc = SCENARIOS[(s.scenario.start + s.scenario.index) % SCENARIOS.length];
    const result = evaluateScenario(sc.id, text);
    if (!result.matched) return msg(`選一個方案，${sc.question}`, sc.options.map(o => o.label));
    s.scenarioResults.push({ scenarioId: sc.id, title: sc.title, choice: result.choice.label, score: result.score, estKwh: result.choice.estKwh, reasoningScore: result.reasoning.score, at: new Date().toISOString() });
    s.scenario.score += result.score; s.scenario.index++; touch(s, 'scenario_answer');
    if (s.scenario.index >= 3) {
      const total = s.scenario.score; const back = s.scenario.returnState || 'idle';
      s.scenario = null; s.state = back === 'scenario' ? 'idle' : back;
      return msg(`${result.feedback}\n情境推理完成，3題共${total}/6分，${total >= 5 ? '決策兼顧省電和舒適' : total >= 3 ? '方向不錯，再注意舒適和證據' : '先看能源帳本再練一次'}\n回到原進度，${pendingTask(s)}`, ['策略引擎', '我的數位孿生', '繼續解謎']);
    }
    const next = SCENARIOS[(s.scenario.start + s.scenario.index) % SCENARIOS.length];
    return msg(`${result.feedback}\n情境推理第${s.scenario.index + 1}/3題\n${next.title}\n${next.situation}\n${next.question}`, next.options.map(o => o.label));
  }
  if (s.state === 'quiz' && s.quiz) {
    const q = QUIZ[s.quiz.index];
    if (!q.options.includes(text)) return msg(`選一個答案，${q.q}`, q.options);
    const correct = text === q.answer;
    if (correct) s.quiz.score++;
    s.quiz.index++;
    if (s.quiz.index < QUIZ.length) {
      const nq = QUIZ[s.quiz.index];
      return msg(`${correct ? '答對了' : '這題答錯'}，${q.why}\n${s.quiz.kind === 'post' ? '後測' : '前測'}第${s.quiz.index + 1}/${QUIZ.length}題，${nq.q}`, nq.options);
    }
    const score = s.quiz.score; const kind = s.quiz.kind; s.quiz = null;
    if (kind === 'pre') {
      s.experiment.preScore = score;
      const out = startCaseDay(s, 1);
      out[0].text = `${correct ? '答對了' : '這題答錯'}，${q.why}\n前測完成，${score}/${QUIZ.length}分，委託正式開始\n` + out[0].text;
      return out;
    }
    s.experiment.postScore = score; s.pendingFinal = false; s.state = 'replay';
    return msg(`${correct ? '答對了' : '這題答錯'}，${q.why}\n後測完成，${score}/${QUIZ.length}分，前測${s.experiment.preScore}分\n${finalEndingText(s)}\n最後問，你想再玩一次嗎`, REPLAY);
  }
  if (s.state === 'replay') {
    if (!REPLAY.includes(text)) return msg('你想再玩一次嗎，點按鈕就好', REPLAY);
    s.replayWillingness = text; s.completedAt = new Date().toISOString(); s.state = 'done'; touch(s, 'replay');
    return msg(`${finalEndingText(s)}\n${reasoningText(s)}\n可以截圖分享，打重新開始再玩一輪，或記錄電器建立自己的能源帳本`, ['重新開始', '記錄電器', '能源帳本']);
  }
  if (s.state === 'done') {
    return msg(`已結案，${s.ending || ''}，打重新開始再玩一輪`, ['重新開始', '推理紀錄', '能源帳本']);
  }
  return msg(`我還沒聽懂，未完成任務，${pendingTask(s)}，打使用說明看玩法`, ['開始解謎', '使用說明', '目前進度']);
}

module.exports = {
  newSession, handle, handlePhoto, help, pendingTask, ledgerText, cluesText, evidenceBagText,
  reasoningText, campaignText, coachText, experimentText, twinText, strategyText, verifyText,
  aiPartnerQuestion, CASES, CAMPAIGN_CASES, SUSPECTS, SEARCH_TYPES, ROLES, QUIZ, HABITS, COMFORT, REPLAY,
  INVESTIGATION_POINTS,
};
