'use strict';
// WATTWISE AI節電偵探，純狀態機，不碰網路，可單獨測試
// 沿用 meal-carbon 架構，劇情案件、線索碎片、投票預測、證據推理、承諾挑戰、驗證結局
// 誠實邊界，功率典型值是估計，照片不下載不保存也不宣稱辨識，AI教練是規則版，碳排沒係數來源不換算
const { APPLIANCES, APPLIANCE_NAMES, normalizeAppliance, calcEntry, summarizeLedger, coachFor, experimentPlan, phaseForDay, savingsScenario } = require('./energy');
const { buildTwin, SCENARIOS, evaluateScenario, strategyEngine, verifyEffect } = require('./upgrade');

const ROLES = {
  '宿舍長': { clue: '你知道宿舍電費是大家一起分，沒人覺得是自己用的', secret: '秘密任務，只能暗示不能直說，你懷疑有人整晚開冷氣又開窗', hint: '我只說一句，晚上走廊的門縫一直吹出冷風' },
  '電器獵人': { clue: '你會看銘牌功率，知道瓦數大不一定最耗電，還要看開多久', secret: '秘密任務，只能暗示不能直說，你盯上整天插著的待機電器', hint: '我只說一句，有些電器關了，燈還亮著' },
  '數據分析員': { clue: '你會把瓦數乘時數換成度數，不用感覺猜', secret: '秘密任務，只能暗示不能直說，你覺得大家低估待機和高估吹風機', hint: '我只說一句，功率大但只開5分鐘，不一定是大戶' },
  '節能工程師': { clue: '你知道冷氣效率跟溫度、門窗、濾網都有關', secret: '秘密任務，只能暗示不能直說，你懷疑濾網很久沒清', hint: '我只說一句，冷氣吹不冷，可能不是溫度不夠低' },
  '室友代表': { clue: '你知道大家真正的生活習慣，誰晚睡、誰怕熱', secret: '秘密任務，只能暗示不能直說，你知道有人洗澡洗很久', hint: '我只說一句，浴室的熱氣每天都冒很久' },
};
const CASES = {
  case1: {
    id: 'case1', name: '案件一，宿舍電費為什麼暴增', short: '宿舍電費暴增',
    story: '月底電費單寄來，比上個月多了一大截，室友互相看，沒人承認，瓦特怪獸在電表旁邊留了一串腳印',
    suspects: ['冷氣', '電熱水器', '待機電力', '冰箱'],
    clues: ['電表晚上轉得比白天快', '有人洗澡時熱水器一直開著', '冷氣遙控器停在很低的溫度', '插座上整排充電器和主機待機燈'],
    causes: ['冷氣開整晚', '門窗沒關', '電熱水器一直開', '待機不拔', '冰箱門常開'],
  },
  case2: {
    id: 'case2', name: '案件二，待機電力吸血鬼', short: '待機電力',
    story: '半夜大家都睡了，電表還在慢慢轉，房間裡一排小紅燈，瓦特怪獸躲在延長線後面偷笑',
    suspects: ['路由器', '電視', '充電器', '遊戲主機'],
    clues: ['路由器整天沒關過', '電視關了還有待機燈', '充電器沒在充還插著', '遊戲主機開著休息模式'],
    causes: ['待機不拔', '長時間用電腦', '忘記關燈'],
  },
  case3: {
    id: 'case3', name: '案件三，冷氣怎麼開才省', short: '冷氣效率',
    story: '冷氣開整晚還是不涼，電費卻一直漲，瓦特怪獸坐在冷氣出風口，濾網上全是灰',
    suspects: ['溫度太低', '門窗沒關', '濾網太髒', '沒搭配電風扇'],
    clues: ['遙控器溫度調到最低還是熱', '門縫一直有冷風漏出去', '濾網打開全是灰', '電風扇放在角落沒開'],
    causes: ['冷氣開整晚', '門窗沒關'],
  },
};
const CASE_BUTTONS = ['案件一宿舍電費暴增', '案件二待機電力', '案件三冷氣效率'];
const HABITS = ['冷氣開整晚', '門窗沒關', '待機不拔', '忘記關燈', '電熱水器一直開', '冰箱門常開', '長時間用電腦'];
const COMFORT = ['很舒服', '剛剛好', '有點不舒服', '很不舒服'];
const REPLAY = ['想再玩一次', '普通', '不想再玩'];
const QUIZ = [
  { q: '1000瓦的電器開2小時，用了幾度電', options: ['0.2度', '2度', '20度'], answer: '2度', why: '度數等於瓦數乘小時除以1000，1000乘2除以1000等於2度' },
  { q: '電視關機但待機燈還亮著，代表什麼', options: ['完全不耗電', '還在吃一點待機電', '正在幫忙省電'], answer: '還在吃一點待機電', why: '待機單台很小，整天加很多台就要算進帳本' },
  { q: '冷氣開著但門窗沒關，最可能發生什麼', options: ['更省電', '冷氣一直補冷風更耗電', '跟電費無關'], answer: '冷氣一直補冷風更耗電', why: '冷風漏出去，冷氣要一直運轉補回來' },
];
const classSessions = new Map();
const FRAGMENT_TOTAL = 6;

function newSession() {
  return {
    state: 'idle', step: null, mode: 'line', group: null, role: null, classCode: null, isTeacher: false,
    caseId: null, prediction: null, predictionReason: null, entries: [], draft: null, photoTaken: false,
    summary: null, culprit: null, tiedTop: [], answers: [], causes: [], cannotJudge: false, answerRound: 0,
    coachAdvice: null, challengeOptions: null, commitment: null, habitCounts: {}, fragments: [], badges: [],
    completedCases: [], experiment: null, quiz: null, comfort: null, replayWillingness: null,
    manualTakeover: false, takeoverReason: null, awaitingTakeoverReason: false, failureReason: null,
    audit: [], startedAt: null, completedAt: null, ending: null, searches: 0, updatedAt: null,
    verifySummary: null, verifying: false,
    scenario: null, scenarioResults: [], selectedStrategy: null, meterReadings: [],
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
function addFragment(s, id, text) {
  if (!s.fragments.some(f => f.id === id)) s.fragments.push({ id, text });
  return s.fragments.length;
}
function fragmentsText(s) {
  const list = s.fragments.map(f => f.text).join('\n');
  return `線索碎片 ${s.fragments.length}/${FRAGMENT_TOTAL}${list ? '\n' + list : '，還沒收集到，開始解謎就會拿到第一片'}`;
}
function monsterText(s) {
  if (!s.summary || s.summary.totalDailyKwh == null) return '瓦特怪獸躲在電表後面，記錄電器後才會現身';
  const hp = Math.max(5, Math.min(100, Math.round(s.summary.totalDailyKwh * 10)));
  const filled = Math.round(hp / 10);
  return `瓦特怪獸血條 ${'█'.repeat(filled)}${'░'.repeat(10 - filled)} HP${hp}，血條是帳本一天估算度數換算的，不是實測`;
}
function help() {
  return '歡迎來到WATTWISE AI節電偵探，不用拆電器、不用碰電線，拍照只拍電器外觀不拍人，機器人不保存照片\n' +
    '玩法，1點開始解謎選組別角色和案件，2先投票猜誰是耗電真兇，3一步一步記錄電器，瓦數不知道就用估計會標明，4看能源帳本和AI教練挑戰，5加入7天挑戰每天打卡驗證\n' +
    '圖文選單六格，開始解謎、記錄電器、我的線索、能源帳本、7天挑戰、使用說明\n' +
    '升級功能，打我的數位孿生看個人用電輪廓，打情境推理練決策，打策略引擎看三種方案，打成效驗證看證據等級，記錄電表加數字存實測\n' +
    '教師打建立場次拿加入碼，學生打加入場次加六位數字，沒手機可以紙本代輸入\n' +
    '誠實說明，典型功率是估計不是實測，AI教練目前是規則版，碳排沒有係數來源不換算';
}
function pendingTask(s) {
  if (s.manualTakeover) return '教師接手中，等結束接手';
  switch (s.state) {
    case 'idle': return '還沒開始，點開始解謎';
    case 'choose_group': return '選組別';
    case 'choose_role': return '選角色';
    case 'choose_case': return '選案件';
    case 'predict': return '投票猜耗電真兇';
    case 'record': return `記錄電器，目前第${s.entries.length + 1}樣，步驟${s.step || '選電器'}`;
    case 'interrogate': return `AI追問第${s.answerRound}/3輪`;
    case 'choose_commitment': return '選AI教練挑戰承諾';
    case 'experiment_offer': return '決定要不要加入7天挑戰';
    case 'quiz': return `${s.quiz && s.quiz.kind === 'post' ? '後測' : '前測'}第${(s.quiz ? s.quiz.index : 0) + 1}題`;
    case 'checkin': return `7天挑戰第${s.experiment ? s.experiment.day : '?'}天打卡`;
    case 'checkin_comfort': return '回答今天舒適度';
    case 'verify_offer': return '決定再記錄一次驗證或完成挑戰';
    case 'replay': return '回答第二次意願';
    case 'scenario': return `情境推理第${s.scenario ? s.scenario.index + 1 : 1}/3題`;
    case 'done': return '已結案，可以重新開始或選下一個案件';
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
    `最耗電是${sum.tiedTop.join('和')}，實測${sum.measuredCount}筆，估算${sum.estimatedCount}筆，估算不是實測，碳排沒有係數來源不換算\n${monsterText(s)}`;
}
function cluesText(s) {
  const c = s.caseId ? CASES[s.caseId] : null;
  return [
    s.group ? `組別${s.group}` : '還沒選組別',
    s.role ? `角色${s.role}，${ROLES[s.role].clue}` : '還沒選角色',
    s.role ? ROLES[s.role].secret : '',
    c ? `${c.name}\n線索，${c.clues.join('，')}` : '還沒選案件',
    s.prediction ? `你的預測，${s.prediction}${s.predictionReason ? '，理由' + s.predictionReason : ''}` : '還沒投票預測',
    fragmentsText(s),
    `未完成任務，${pendingTask(s)}`,
  ].filter(Boolean).join('\n');
}
function coachText(s) {
  const coach = coachFor(s.entries, s.habitCounts);
  s.coachAdvice = coach.advice; s.challengeOptions = coach.challengeOptions;
  const twin = buildTwin(s.entries, s.habitCounts, s.experiment ? s.experiment.checkins : []);
  return `AI教練\n${coach.advice.join('\n')}\n數位孿生，${twin.archetype}，下一步${twin.nextBestAction}\n挑戰選項，${coach.challengeOptions.join('，')}\n打策略引擎看三種方案比較\n${coach.note}`;
}
function experimentText(s) {
  const plan = experimentPlan(s.experiment && s.experiment.startDate);
  const head = s.experiment
    ? `7天挑戰進行中，開始日期${s.experiment.startDate}，今天是第${s.experiment.day}天，${phaseForDay(s.experiment.day)}，已打卡${s.experiment.checkins.length}次，前測${s.experiment.preScore == null ? '還沒做' : s.experiment.preScore + '分'}，後測${s.experiment.postScore == null ? '還沒做' : s.experiment.postScore + '分'}`
    : '7天挑戰還沒加入，先完成案件和承諾挑戰再加入';
  return `${head}\n${plan.phases.map(p => `${p.days}，${p.name}，${p.task}`).join('\n')}\n每天打卡一次，示範時可以打模擬下一天，會標明是模擬不是真的過了一天`;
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
  return `成效驗證，證據等級${v.evidenceGrade}\n結論，${v.verdict}\n基準一天約${fmt(v.baselineDailyKwh)}度，驗證一天約${fmt(v.verifyDailyKwh)}度，估算省${fmt(v.estimatedSavedDailyKwh)}度${v.estimatedSavedPct == null ? '' : '，約' + Math.round(v.estimatedSavedPct * 100) + '%'}${v.meterDailyKwh == null ? '' : `\n電表實測平均一天${fmt(v.meterDailyKwh)}度`}\n做到率${v.doneRate == null ? '還沒打卡' : Math.round(v.doneRate * 100) + '%'}，前後測進步${v.scoreGain == null ? '還沒完成' : v.scoreGain + '分'}${per ? '\n' + per : ''}\n干擾因素，${v.confounders.join('，')}\n下一步，${v.nextStep}\n${v.note}`;
}
function startScenario(s) {
  if (['record', 'quiz', 'checkin_comfort'].includes(s.state)) {
    return msg(`先完成目前步驟，${pendingTask(s)}，情境推理不會打斷記錄`, ['繼續解謎', '目前進度']);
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
function today() { return new Date().toISOString().slice(0, 10); }

function startRecord(s, verifying = false) {
  s.state = 'record'; s.step = 'appliance'; s.draft = {}; s.verifying = verifying;
  if (verifying) s.entries = s.entries; // 驗證時新帳本另外存，見 finishRecord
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
  if (s.verifying) {
    s.verifySummary = sum;
    s.state = 'verify_offer'; s.step = null;
    const base = s.summary;
    const diff = base && base.totalDailyKwh != null && sum.totalDailyKwh != null ? Math.round((base.totalDailyKwh - sum.totalDailyKwh) * 1000) / 1000 : null;
    return msg(`驗證帳本一天約${fmt(sum.totalDailyKwh)}度，基準一天約${base ? fmt(base.totalDailyKwh) : '未算'}度，${diff == null ? '還不能比較' : diff > 0 ? `估算少了${fmt(diff)}度` : diff < 0 ? `估算多了${fmt(-diff)}度` : '估算沒有變'}\n這是估算比較，不是電表實測，季節和生活作息不同也會影響\n點完成挑戰做結案`,
      ['完成挑戰', '能源帳本', 'AI教練']);
  }
  s.summary = sum; s.culprit = sum.topAppliance; s.tiedTop = sum.tiedTop;
  addFragment(s, 'ledger', `碎片，能源帳本，最耗電是${sum.tiedTop.join('和')}`);
  s.state = 'interrogate'; s.answerRound = 1; s.step = null;
  const hit = s.prediction && (sum.tiedTop.includes(s.prediction) || (s.prediction === '待機電力' && sum.standbyShare >= 0.1));
  const c = CASES[s.caseId];
  return msg(
    `${ledgerText(s)}\n真兇公布，帳本最耗電是${sum.tiedTop.join('和')}，你猜${s.prediction || '還沒猜'}，${hit ? '猜中了' : '跟預測不一樣，這就是證據的價值'}\n` +
    `AI追問第1/3輪，${c ? c.story : ''}\n為什麼結果跟預測${hit ? '一樣' : '不一樣'}，選一個原因或自由打一句，證據不足可以選無法判定`,
    [...(c ? c.causes : HABITS).slice(0, 5), '證據不足無法判定']);
}
function interrogateNext(s, answer) {
  s.answers.push(answer);
  if (answer.includes('無法判定')) s.cannotJudge = true;
  if (HABITS.includes(answer)) s.habitCounts[answer] = (s.habitCounts[answer] || 0) + 1;
  if (s.answerRound === 1) {
    s.answerRound = 2;
    return msg(`你剛說${answer}，嫌疑犯的表情變了\nAI追問第2/3輪，拿證據支持你的說法，帳本度數、待機佔比、使用時數，哪一個最能證明，證據不足可以選無法判定`,
      ['帳本度數證據', '待機佔比證據', '使用時數證據', '銘牌功率證據', '證據不足無法判定']);
  }
  if (s.answerRound === 2) {
    s.answerRound = 3; s.causes = [];
    const c = CASES[s.caseId];
    return msg(`證據收到，${answer}\nAI追問第3/3輪，真兇可能不只一個，選1到3個原因，選完點選好了，也要想舒適和安全，不能為了省電熱到生病或整晚不通風`,
      [...(c ? c.causes : HABITS), '證據不足無法判定', '選好了']);
  }
  return null;
}
function finishInterrogate(s) {
  addFragment(s, 'reasoning', `碎片，推理證詞，原因${s.causes.join('和') || '證據不足無法判定'}`);
  for (const cause of s.causes) s.habitCounts[cause] = (s.habitCounts[cause] || 0) + 1;
  s.state = 'choose_commitment';
  const coach = coachFor(s.entries, s.habitCounts);
  s.coachAdvice = coach.advice; s.challengeOptions = coach.challengeOptions;
  return msg(`決策大廳，多重真兇是${s.causes.join('和') || '證據不足，案件繼續調查，不硬指認'}\n${coachText(s)}\n選一個挑戰當承諾，接受挑戰就是承諾卡`,
    coach.challengeOptions);
}
function startQuiz(s, kind) {
  s.state = 'quiz'; s.quiz = { kind, index: 0, score: 0 };
  const q = QUIZ[0];
  return msg(`${kind === 'post' ? '後測' : '前測'}第1/${QUIZ.length}題，${q.q}`, q.options);
}
function finishExperiment(s) {
  s.state = 'replay';
  const exp = s.experiment;
  const gain = exp && exp.preScore != null && exp.postScore != null ? exp.postScore - exp.preScore : null;
  return msg(`7天挑戰完成，打卡${exp ? exp.checkins.length : 0}次，做到挑戰${exp ? exp.checkins.filter(c => c.done).length : 0}次，前測${exp ? exp.preScore : '未做'}分，後測${exp ? exp.postScore : '未做'}分，${gain == null ? '還不能算進步' : gain > 0 ? `進步${gain}分` : gain < 0 ? `退步${-gain}分，要看是不是題目或狀態影響` : '分數一樣，要看行為有沒有改變'}\n舒適度紀錄，${exp ? exp.checkins.map(c => c.comfort).filter(Boolean).join('，') : '無'}\n最後問，你想再玩一次嗎`,
    REPLAY);
}
function endingText(s) {
  const exp = s.experiment;
  const doneRate = exp && exp.checkins.length ? exp.checkins.filter(c => c.done).length / exp.checkins.length : null;
  const uncomfortable = exp && exp.checkins.some(c => c.comfort === '很不舒服');
  let ending;
  if (s.cannotJudge && !s.causes.length) ending = '證據不足，案件繼續調查';
  else if (uncomfortable) ending = '有省到但太不舒服，方案要調整';
  else if (doneRate != null && doneRate >= 0.7) ending = '瓦特怪獸被擊退，低耗能宿舍誕生';
  else if (doneRate != null) ending = '找到問題但執行不穩，下一輪繼續';
  else ending = '案件破了，挑戰等你執行';
  s.ending = ending; s.completedAt = new Date().toISOString(); s.state = 'done';
  if (s.caseId && !s.completedCases.includes(s.caseId)) s.completedCases.push(s.caseId);
  addFragment(s, 'commitment', `碎片，承諾卡，${s.commitment || '還沒承諾'}`);
  const twin = buildTwin(s.entries, s.habitCounts, exp ? exp.checkins : []);
  const scenScore = (s.scenarioResults || []).reduce((a, r) => a + r.score, 0);
  return `結案卡，${CASES[s.caseId] ? CASES[s.caseId].name : 'WATTWISE案件'}\n結局，${ending}\n數位孿生${twin.archetype}，情境推理${(s.scenarioResults || []).length}題共${scenScore}分，選定策略${s.selectedStrategy ? s.selectedStrategy.name : '未選'}\n預測${s.prediction || '未猜'}，真兇${s.tiedTop.join('和') || s.culprit || '未公布'}，多重原因${s.causes.join('和') || '證據不足無法判定'}\n承諾，${s.commitment || '未選'}\n${ledgerText(s)}\n線索碎片${s.fragments.length}/${FRAGMENT_TOTAL}，完成案件${s.completedCases.length}/3\n可以截圖分享，點選下一個案件繼續，或重新開始`;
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
    return msg(`目前進度，${pendingTask(s)}${s.group ? `，${s.group}` : ''}${s.role ? `，${s.role}` : ''}${s.caseId ? `，${CASES[s.caseId].short}` : ''}\n${fragmentsText(s)}`,
      ['開始解謎', '我的線索', '能源帳本', '7天挑戰']);
  }
  if (text === '我的線索') return msg(cluesText(s), ['開始解謎', '能源帳本', 'AI教練']);
  if (text === '能源帳本') return msg(ledgerText(s), ['記錄電器', 'AI教練', '7天挑戰']);
  if (text === 'AI教練') return msg(coachText(s), s.challengeOptions || ['記錄電器', '開始解謎']);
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
    addFragment(s, 'commitment', `碎片，承諾卡，${s.commitment}`);
    if (s.state === 'choose_commitment') {
      s.state = 'experiment_offer';
      return msg(`已選${plan.name}當承諾，${plan.desc}，估算一天省約${plan.savedDailyKwh}度，這是假設區間不是保證\n下一步加入7天挑戰驗證，要加入嗎`, ['加入7天挑戰', '先不加入', '成效驗證']);
    }
    return msg(`已選${plan.name}，做${plan.actions.join('和')}，估算一天省約${plan.savedDailyKwh}度，一個月約${plan.savedMonthlyKwh}度，這是假設不是保證，執行後打成效驗證`, ['7天挑戰', '成效驗證', '我的數位孿生']);
  }
  if (text === '7天挑戰' || text === '14天實驗') { // 舊選單相容
    if (s.experiment && s.state === 'checkin') return msg(`${experimentText(s)}\n今天第${s.experiment.day}天，${phaseForDay(s.experiment.day)}，挑戰${s.commitment}，今天有做到嗎`, ['有做到', '沒做到', '今天休息']);
    return msg(experimentText(s), s.experiment ? ['每日打卡', '能源帳本', 'AI教練'] : ['開始解謎', '記錄電器']);
  }
  if (text === '搜查現場' || text === '搜查') {
    s.searches++;
    const spots = ['電表旁邊，晚上轉速比白天快，腳印往宿舍房間去', '延長線後面，一排待機燈還亮著', '冷氣濾網打開，灰厚到看不見網格', '浴室門口，熱氣和水聲持續很久', '冰箱門縫，冷氣一直漏出來'];
    return msg(`搜查現場，${spots[(s.searches - 1) % spots.length]}\n這是探索線索，不推進主線也不跳關`, ['我的線索', '繼續解謎']);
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
  if (text === '重新開始') {
    const keep = { classCode: s.classCode, isTeacher: s.isTeacher, mode: s.mode, completedCases: s.completedCases, habitCounts: s.habitCounts, entries: s.entries, summary: s.summary, scenarioResults: s.scenarioResults, selectedStrategy: s.selectedStrategy, meterReadings: s.meterReadings };
    Object.assign(s, newSession(), keep);
    touch(s, 'restart');
    return msg('重新開始，帳本和完成案件保留，點開始解謎選下一個案件', ['開始解謎', '能源帳本']);
  }
  if (text === '選下一個案件' || text === '下一個案件') {
    s.state = 'choose_case'; s.prediction = null; s.causes = []; s.cannotJudge = false; s.commitment = null;
    return msg(`選下一個案件，已完成${s.completedCases.length}/3`, CASE_BUTTONS);
  }
  // 跳關擋下
  if (text === '記錄電器' && !s.caseId) return msg('還不能跳關，先點開始解謎選組別、角色和案件，再記錄電器', ['開始解謎']);
  if (text === '每日打卡' && !s.experiment) return msg('還不能打卡，先完成案件、選承諾挑戰，再加入7天挑戰', ['開始解謎', '7天挑戰']);
  if (text === '開始解謎') {
    if (s.state !== 'idle' && s.state !== 'done' && s.group) {
      return msg(`進度有記住，不會重置，${s.group}${s.role ? '，' + s.role : ''}，未完成任務，${pendingTask(s)}`, ['繼續解謎', '我的線索', '能源帳本']);
    }
    s.startedAt = s.startedAt || new Date().toISOString();
    addFragment(s, 'opening', '碎片，電費單，金額比上個月多了一大截');
    s.state = 'choose_group';
    return msg('案件開場，月底電費單暴增，瓦特怪獸在電表旁留了一串腳印，你拿到第一片線索碎片\n先選組別，個人玩也可以', ['第1組', '第2組', '第3組', '第4組', '第5組', '第6組', '個人']);
  }
  if (s.state === 'choose_group') {
    if (!/^(第[1-6]組|個人)$/.test(text)) return msg('選組別，點按鈕或打第1組到第6組，個人玩打個人', ['第1組', '第2組', '第3組', '個人']);
    s.group = text; s.state = 'choose_role'; touch(s, 'choose_group');
    return msg(`${s.group}，選你的角色，每個角色有不同線索和秘密任務`, Object.keys(ROLES));
  }
  if (s.state === 'choose_role') {
    if (!ROLES[text]) return msg('選角色，點按鈕就好', Object.keys(ROLES));
    s.role = text; s.state = 'choose_case'; touch(s, 'choose_role');
    addFragment(s, 'role', `碎片，角色證詞，${ROLES[text].hint}`);
    return msg(`你是${text}，${ROLES[text].clue}\n${ROLES[text].secret}\n選案件`, CASE_BUTTONS);
  }
  const caseByButton = { '案件一宿舍電費暴增': 'case1', '案件二待機電力': 'case2', '案件三冷氣效率': 'case3', '案件一': 'case1', '案件二': 'case2', '案件三': 'case3' };
  if (s.state === 'choose_case' || caseByButton[text]) {
    const id = caseByButton[text];
    if (!id) return msg('選案件，點按鈕就好', CASE_BUTTONS);
    if (!s.group) return msg('還不能跳關，先點開始解謎選組別和角色', ['開始解謎']);
    s.caseId = id; s.state = 'predict'; s.prediction = null; s.causes = []; s.cannotJudge = false; touch(s, 'choose_case');
    const c = CASES[id];
    return msg(`${c.name}\n${c.story}\n線索，${c.clues.join('，')}\n先投票，你覺得誰是耗電真兇，可以點按鈕，也可以自由打，例冷氣，因為開整晚`, c.suspects);
  }
  if (s.state === 'predict') {
    const c = CASES[s.caseId];
    const suspect = c.suspects.find(x => text.includes(x)) || (text.includes('待機') ? '待機電力' : null);
    if (!suspect) return msg(`投票猜真兇，選一個，${c.suspects.join('，')}，也可以打嫌疑犯加理由`, c.suspects);
    s.prediction = suspect;
    const reasonMatch = text.split(/[,，]/).slice(1).join('，').trim();
    s.predictionReason = reasonMatch || null;
    addFragment(s, 'prediction', `碎片，預測指認，你猜${suspect}`);
    touch(s, 'predict');
    const out = startRecord(s);
    out[0].text = `你投${suspect}${s.predictionReason ? '，理由' + s.predictionReason : ''}，記住了，現在用證據驗證，不要用感覺\n` + out[0].text;
    return out;
  }
  if (text === '記錄電器' && s.caseId && s.state !== 'record') {
    if (!s.prediction) return msg('還不能跳關，先投票猜真兇，再記錄電器', ['繼續解謎']);
    return startRecord(s);
  }
  if (s.state === 'record') {
    if (text === '取消記錄') { s.state = s.entries.length ? 'choose_commitment' : 'predict'; s.step = null; return msg('取消記錄，進度保留，點繼續解謎', ['繼續解謎', '能源帳本']); }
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
      if (w > 6000) s.draft.warning = `功率${w}瓦偏大，已記錄，結案時會標明要核對銘牌`;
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
  if (s.state === 'interrogate') {
    if (s.answerRound === 3) {
      if (text === '選好了') {
        if (!s.causes.length && !s.cannotJudge) return msg('先選1到3個原因，或選證據不足無法判定', [...CASES[s.caseId].causes, '證據不足無法判定', '選好了']);
        return finishInterrogate(s);
      }
      if (text.includes('無法判定')) { s.cannotJudge = true; s.answers.push(text); return finishInterrogate(s); }
      if (CASES[s.caseId].causes.includes(text) || HABITS.includes(text)) {
        if (!s.causes.includes(text) && s.causes.length < 3) s.causes.push(text);
        return msg(`已選${s.causes.join('和')}，還可以再選，最多3個，選完點選好了`, [...CASES[s.caseId].causes, '證據不足無法判定', '選好了']);
      }
      // 自由打一句當原因
      if (text.length >= 2) { s.causes.push(text.slice(0, 30)); s.answers.push(text); return msg(`你剛說${text}，已記進偵探筆記，選完點選好了`, [...CASES[s.caseId].causes, '選好了']); }
      return msg('選1到3個原因，選完點選好了', [...CASES[s.caseId].causes, '選好了']);
    }
    const out = interrogateNext(s, text);
    if (out) return out;
  }
  if (s.state === 'choose_commitment') {
    const options = s.challengeOptions || coachFor(s.entries, s.habitCounts).challengeOptions;
    if (!options.includes(text) && text.length < 4) return msg('選一個AI教練挑戰當承諾，點按鈕就好', options);
    s.commitment = text; touch(s, 'commitment');
    addFragment(s, 'commitment', `碎片，承諾卡，${text}`);
    s.state = 'experiment_offer';
    return msg(`承諾卡定案，${text}\n下一步加入7天挑戰驗證有沒有真的改變，第1天前測與基準記錄，第2到6天行動挑戰每天打卡，第7天後測驗證\n要加入嗎`,
      ['加入7天挑戰', '先不加入', '7天挑戰']);
  }
  if (s.state === 'experiment_offer') {
    if (text === '先不加入') { s.state = 'replay'; return msg('先不加入也可以，案件先結案，最後問，你想再玩一次嗎', REPLAY); }
    if (['加入7天挑戰', '7天挑戰', '加入14天實驗', '14天實驗'].includes(text)) { // 舊指令相容
      s.experiment = { startDate: today(), day: 1, checkins: [], preScore: null, postScore: null, simulatedDays: 0 };
      touch(s, 'join_experiment');
      const out = startQuiz(s, 'pre');
      out[0].text = `加入7天挑戰，開始日期${s.experiment.startDate}，先做前測，答錯沒關係，這是基準\n` + out[0].text;
      return out;
    }
    return msg('要加入7天挑戰嗎，點按鈕就好', ['加入7天挑戰', '先不加入']);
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
      s.experiment.preScore = score; s.state = 'checkin';
      return msg(`${correct ? '答對了' : '這題答錯'}，${q.why}\n前測完成，${score}/${QUIZ.length}分\n第1天，前測與基準記錄，照平常生活，挑戰是${s.commitment}，今天有做到嗎`,
        ['有做到', '沒做到', '今天休息']);
    }
    s.experiment.postScore = score; s.state = 'verify_offer';
    return msg(`${correct ? '答對了' : '這題答錯'}，${q.why}\n後測完成，${score}/${QUIZ.length}分，前測${s.experiment.preScore}分\n可以再記錄一次電器驗證估算度數，或直接完成挑戰`,
      ['再記錄一次驗證', '完成挑戰']);
  }
  if (text === '每日打卡' && s.experiment) {
    if (s.state !== 'checkin') return msg(`現在不是打卡步驟，未完成任務，${pendingTask(s)}`, ['繼續解謎', '7天挑戰']);
    return msg(`第${s.experiment.day}天，${phaseForDay(s.experiment.day)}，挑戰${s.commitment}，今天有做到嗎`, ['有做到', '沒做到', '今天休息']);
  }
  if (s.state === 'checkin') {
    if (text === '模擬下一天') {
      return msg('模擬下一天是示範用，先完成今天打卡，選有做到、沒做到或今天休息，打卡後會標明模擬推進', ['有做到', '沒做到', '今天休息']);
    }
    if (!['有做到', '沒做到', '今天休息'].includes(text)) return msg(`第${s.experiment.day}天打卡，今天有做到挑戰嗎`, ['有做到', '沒做到', '今天休息']);
    s.pendingCheckin = { day: s.experiment.day, phase: phaseForDay(s.experiment.day), done: text === '有做到', rest: text === '今天休息', date: today() };
    s.state = 'checkin_comfort';
    return msg('今天舒適度如何，省電不能犧牲健康和安全，太熱不舒服要老實說', COMFORT);
  }
  if (s.state === 'checkin_comfort') {
    if (!COMFORT.includes(text)) return msg('選今天舒適度，點按鈕就好', COMFORT);
    const c = { ...s.pendingCheckin, comfort: text };
    s.experiment.checkins.push(c); s.pendingCheckin = null; s.comfort = text; touch(s, 'checkin');
    if (s.experiment.day >= 7) {
      const out = startQuiz(s, 'post');
      out[0].text = `第7天打卡完成，舒適度${text}，做後測驗證\n` + out[0].text;
      return out;
    }
    s.experiment.day++; s.experiment.simulatedDays++;
    s.state = 'checkin';
    return msg(`打卡完成，舒適度${text}，下一天是第${s.experiment.day}天，${phaseForDay(s.experiment.day)}\n真實挑戰一天打卡一次，示範或課堂試玩可以接著打卡，系統會標明模擬推進${s.experiment.simulatedDays}天，不是真的過了這麼多天\n第${s.experiment.day}天挑戰${s.commitment}，有做到嗎`,
      ['有做到', '沒做到', '今天休息', '7天挑戰']);
  }
  if (s.state === 'verify_offer') {
    if (text === '再記錄一次驗證') { s.verifyEntries = []; return startRecord(s, true); }
    if (text === '完成挑戰' || text === '完成實驗') return finishExperiment(s); // 舊指令相容
    return msg('再記錄一次驗證，或完成挑戰', ['再記錄一次驗證', '完成挑戰']);
  }
  if (s.state === 'replay') {
    if (!REPLAY.includes(text)) return msg('你想再玩一次嗎，點按鈕就好', REPLAY);
    s.replayWillingness = text; touch(s, 'replay');
    return msg(endingText(s), ['選下一個案件', '重新開始', '能源帳本', 'AI教練']);
  }
  if (s.state === 'done') {
    return msg(`已結案，${s.ending || ''}，選下一個案件或重新開始`, ['選下一個案件', '重新開始', '能源帳本']);
  }
  return msg(`我還沒聽懂，未完成任務，${pendingTask(s)}，打使用說明看玩法`, ['開始解謎', '使用說明', '目前進度']);
}

module.exports = { newSession, handle, handlePhoto, help, pendingTask, ledgerText, cluesText, coachText, experimentText, twinText, strategyText, verifyText, CASES, ROLES, QUIZ, HABITS, COMFORT, REPLAY };
