'use strict';
// WATTWISE 升級模組，純函式可單獨測試
// 個人能源數位孿生、情境推理、策略引擎、成效驗證
// 誠實邊界，孿生是依帳本與習慣推估的個人輪廓不是電表即時監測，策略省電量是假設區間不是保證
// 驗證分證據等級，估算改善不能宣稱實測節電，碳排不在這裡換算，沒係數來源只寫度數
const { summarizeLedger, round } = require('./energy');

function pct(n) { return n == null ? null : Math.round(n * 100); }

// ---------- 個人能源數位孿生 ----------
const ARCHETYPES = [
  { id: 'standby', name: '待機型', test: (sum) => sum.standbyShare != null && sum.standbyShare >= 0.15, desc: '不用時還在吃電的比例偏高，斷電習慣最值得先改' },
  { id: 'cooling', name: '空調型', test: (sum) => ['冷氣', '電暖器'].includes(sum.topAppliance), desc: '冷暖設備是最大戶，溫度設定、門窗和開多久決定電費' },
  { id: 'heating', name: '熱能型', test: (sum) => ['電熱水器', '烘衣機', '電鍋'].includes(sum.topAppliance), desc: '加熱類電器功率大，使用時間和保溫習慣是關鍵' },
  { id: 'screen', name: '螢幕工作型', test: (sum) => ['電腦主機', '遊戲主機', '電視', '筆電'].includes(sum.topAppliance), desc: '螢幕與主機長時間開著，睡眠設定和關機習慣最有感' },
  { id: 'lighting', name: '照明型', test: (sum) => sum.topAppliance === '照明', desc: '照明佔比最高，先看燈的種類、數量和開燈時數' },
];
function buildTwin(entries, habitCounts = {}, checkins = []) {
  const list = (entries || []).filter(e => e && e.dailyKwh != null);
  const sum = summarizeLedger(list);
  if (!list.length) {
    return {
      ready: false, archetype: '資料不足', archetypeDesc: '先記錄至少3樣電器，孿生才看得出你的用電輪廓',
      confidence: '低', insights: ['帳本是空的，現在任何判斷都是猜'], blindSpots: ['沒有電器、時數和待機資料'],
      nextBestAction: '記錄3樣最常用電器，瓦數看銘牌，不知道會標估計', summary: sum,
    };
  }
  const arch = ARCHETYPES.find(a => a.test(sum)) || { id: 'balanced', name: '均衡型', desc: '沒有單一壓倒性大戶，要從使用時數最長的電器下手' };
  const nameplateRatio = list.filter(e => e.wattsSource === 'nameplate').length / list.length;
  const measuredRatio = sum.measuredCount / list.length;
  const confidence = list.length >= 4 && (measuredRatio > 0 || nameplateRatio >= 0.75) ? '高'
    : list.length >= 3 && nameplateRatio >= 0.5 ? '中' : '低';
  const topHabit = Object.entries(habitCounts || {}).sort((a, b) => b[1] - a[1])[0] || null;
  const doneRate = checkins.length ? round(checkins.filter(c => c.done).length / checkins.length, 2) : null;
  const uncomfortable = checkins.filter(c => c.comfort === '很不舒服' || c.comfort === '有點不舒服').length;
  // 使用時段，有填才算，沒填老實說是盲區，不用推測補
  const bandMap = {};
  for (const e of list) if (e.timeBand) bandMap[e.timeBand] = round((bandMap[e.timeBand] || 0) + e.dailyKwh);
  const timeBands = Object.entries(bandMap).map(([band, kwh]) => ({ band, dailyKwh: kwh })).sort((a, b) => b.dailyKwh - a.dailyKwh);
  const insights = [
    `你是${arch.name}，${arch.desc}`,
    `一天約${sum.totalDailyKwh}度，一個月約${sum.monthlyKwh}度，最耗電是${sum.tiedTop.join('和')}，佔${pct(sum.ranking[0] && sum.ranking[0].share)}%`,
  ];
  if (sum.standbyShare != null && sum.standbyShare >= 0.05) insights.push(`待機一天約${sum.standbyDailyKwh}度，佔${pct(sum.standbyShare)}%，睡前斷電一週就能驗證`);
  if (topHabit && topHabit[1] >= 2) insights.push(`重複習慣是${topHabit[0]}，出現${topHabit[1]}次，這是你的決策模式，先改這一個`);
  if (doneRate != null) insights.push(`挑戰做到率${pct(doneRate)}%，${doneRate >= 0.7 ? '執行力穩，可以挑戰積極方案' : '執行不穩，策略要選低負擔的才做得下去'}`);
  if (uncomfortable) insights.push(`有${uncomfortable}次打卡覺得不舒服，策略不能再犧牲舒適和健康`);
  const blindSpots = [];
  if (sum.estimatedCount) blindSpots.push(`${sum.estimatedCount}筆功率是典型估計，不是銘牌也不是實測`);
  if (!timeBands.length) blindSpots.push('還沒有使用時段資料，看不出尖峰在白天還是晚上');
  if (!checkins.length) blindSpots.push('還沒有打卡紀錄，不知道建議你做不做得到');
  return {
    ready: true, archetype: arch.name, archetypeId: arch.id, archetypeDesc: arch.desc, confidence,
    totalDailyKwh: sum.totalDailyKwh, monthlyKwh: sum.monthlyKwh, topAppliance: sum.topAppliance, tiedTop: sum.tiedTop,
    topShare: sum.ranking[0] ? sum.ranking[0].share : null, standbyDailyKwh: sum.standbyDailyKwh, standbyShare: sum.standbyShare,
    ranking: sum.ranking, measuredRatio: round(measuredRatio, 2), nameplateRatio: round(nameplateRatio, 2),
    topHabit: topHabit ? { name: topHabit[0], count: topHabit[1] } : null, doneRate, uncomfortableCount: uncomfortable,
    timeBands, insights, blindSpots,
    nextBestAction: arch.id === 'standby' ? '睡前用有開關的延長線一鍵斷電，連續一週打卡'
      : arch.id === 'cooling' ? '冷氣調高1度加電風扇，門窗關好，記錄一週舒適度'
      : arch.id === 'heating' ? '加熱電器用完就關，不要整天保溫或待命'
      : `先查${sum.topAppliance}的使用時數，能不能少開1小時或改睡眠設定`,
    note: '數位孿生是依帳本、習慣和打卡推估的個人輪廓，不是電表即時監測，資料越實測判斷越準',
    summary: sum,
  };
}

// ---------- 情境推理 ----------
// 每個選項的度數是情境假設下的估算，用來比較決策差異，不是保證效果
const SCENARIOS = [
  {
    id: 'ac', title: '情境一，宿舍冷氣之夜', situation: '晚上11點，房間有點悶，冷氣1200瓦，室友想調到22度開整晚8小時',
    question: '你會怎麼選，選完說說理由也可以',
    options: [
      { label: '22度開整晚', score: 0, estKwh: 9.6, comfort: '很涼但可能太冷', explain: '1200瓦乘8小時約9.6度，溫度越低壓縮機越常運轉，門窗沒關還會更耗' },
      { label: '26度加電風扇', score: 2, estKwh: 5.2, comfort: '多數人可接受', explain: '情境假設冷氣運轉比例下降，約4.8度加電風扇50瓦8小時0.4度，體感靠風速補，效果要實測才算' },
      { label: '定時2小時關機', score: 1, estKwh: 2.4, comfort: '半夜可能熱醒', explain: '1200瓦乘2小時約2.4度最省，但熱醒影響睡眠，省電不能犧牲健康' },
    ],
  },
  {
    id: 'standby', title: '情境二，半夜的小紅燈', situation: '電視、主機、充電器、路由器待機合計約30瓦，整天插著',
    question: '待機電要怎麼處理',
    options: [
      { label: '全部不拔', score: 0, estKwh: 0.72, comfort: '最方便', explain: '30瓦乘24小時約0.72度一天，一個月約21.6度，單台小、加起來有感' },
      { label: '睡前延長線斷電', score: 2, estKwh: 0.24, comfort: '多一個動作', explain: '只留路由器10瓦整天約0.24度，其餘睡前一鍵斷電，路由器要不要斷看需求' },
      { label: '只拔充電器', score: 1, estKwh: 0.65, comfort: '幾乎無感', explain: '充電器待機約1瓦，拔了只省一點，大戶是主機休息模式和電視待機' },
    ],
  },
  {
    id: 'heater', title: '情境三，電熱水器的誘惑', situation: '電熱水器3000瓦，室友說整天開著隨時有熱水最方便',
    question: '你會怎麼選',
    options: [
      { label: '整天開著保溫', score: 0, estKwh: 6, comfort: '隨時有熱水', explain: '情境假設保溫間歇加熱一天約6度，功率大又長時間，是隱藏大戶' },
      { label: '洗澡前開洗完關', score: 2, estKwh: 1.5, comfort: '要等加熱', explain: '3000瓦開半小時約1.5度，先開再準備衣物，等待時間可以安排' },
      { label: '縮短洗澡5分鐘', score: 1, estKwh: 4, comfort: '洗得比較趕', explain: '有幫助但如果整天保溫，主因還在，兩個一起改才有效' },
    ],
  },
  {
    id: 'light', title: '情境四，深夜讀書燈', situation: '全室照明40瓦開整晚，實際只有一個人在書桌前讀書',
    question: '燈要怎麼開',
    options: [
      { label: '全室大燈整晚', score: 0, estKwh: 0.32, comfort: '房間全亮', explain: '40瓦乘8小時約0.32度，沒人在的區域也在耗電' },
      { label: '只開書桌檯燈', score: 2, estKwh: 0.08, comfort: '桌面夠亮', explain: '檯燈10瓦乘8小時約0.08度，光用在需要的地方' },
      { label: '關燈用手機光', score: 0, estKwh: 0, comfort: '傷眼睛', explain: '最省電但傷眼睛，省電不能犧牲健康，這題是陷阱' },
    ],
  },
  {
    id: 'fridge', title: '情境五，冰箱迷思', situation: '冰箱150瓦整天運轉，有人說塞越滿越省電，熱食直接冰也沒關係',
    question: '哪個說法最合理',
    options: [
      { label: '熱食直接冰常開門', score: 0, estKwh: 2.2, comfort: '最方便', explain: '熱食讓冰箱要多運轉降溫，常開門冷氣外漏，情境估算一天約2.2度' },
      { label: '放涼再冰少開門', score: 2, estKwh: 1.6, comfort: '多等一下', explain: '先想好拿什麼再開門，熱食放涼再冰，情境估算一天約1.6度，實際看冰箱效率' },
      { label: '塞滿冰箱最省電', score: 0, estKwh: 2, comfort: '找東西很難', explain: '塞太滿冷氣循環不良反而更耗，這是常見迷思' },
    ],
  },
];
function reasoningQuality(text) {
  const t = String(text || '');
  const hits = ['瓦', '小時', '度', '待機', '舒適', '安全', '健康', '證據', '帳本', '實測', '功率', '時數'].filter(k => t.includes(k));
  return { score: Math.min(2, hits.length), hits, note: hits.length >= 2 ? '理由有提到關鍵證據' : hits.length === 1 ? '理由提到一個關鍵點' : '理由還沒用到瓦數、時數或舒適證據' };
}
function evaluateScenario(scenarioId, choiceText) {
  const sc = SCENARIOS.find(x => x.id === scenarioId);
  if (!sc) return null;
  const opt = sc.options.find(o => String(choiceText).includes(o.label));
  if (!opt) return { scenario: sc, matched: false };
  const best = sc.options.slice().sort((a, b) => b.score - a.score)[0];
  const worst = sc.options.slice().sort((a, b) => a.score - b.score || b.estKwh - a.estKwh)[0];
  return {
    scenario: sc, matched: true, choice: opt, best, score: opt.score, maxScore: 2,
    savedVsWorstKwh: round(worst.estKwh - opt.estKwh), reasoning: reasoningQuality(choiceText),
    feedback: `${opt.score === 2 ? '這個決策兼顧省電和舒適' : opt.score === 1 ? '方向對，但還有更好的平衡' : '這個選擇要再想想'}，${opt.explain}\n情境估算一天約${opt.estKwh}度，比最耗的選項少約${round(worst.estKwh - opt.estKwh)}度，這是情境假設不是保證，實際要執行後記錄驗證`,
  };
}

// ---------- 策略引擎 ----------
function strategyEngine(entries, habitCounts = {}, checkins = []) {
  const twin = buildTwin(entries, habitCounts, checkins);
  const list = (entries || []).filter(e => e && e.dailyKwh != null);
  if (!list.length) return { ready: false, twin, strategies: [], plans: [], note: '先記錄電器，策略引擎才有依據，不用感覺亂推' };
  const sum = twin.summary;
  const adherence = twin.doneRate == null ? 0.6 : Math.max(0.3, twin.doneRate);
  const comfortSensitive = twin.uncomfortableCount > 0;
  const candidates = [];
  const topEntry = list.find(e => e.appliance === sum.topAppliance);
  if (topEntry && topEntry.activeKwhPerDay > 0) {
    candidates.push({
      id: 'top-hours', name: `${sum.topAppliance}少開一點`, action: `${sum.topAppliance}每天少開約1小時或調高設定，先試一週`,
      savedRange: [round(topEntry.activeKwhPerDay * 0.1), round(topEntry.activeKwhPerDay * 0.2)],
      effort: 2, comfortImpact: comfortSensitive ? '中' : '低', basis: `帳本最大戶一天約${topEntry.dailyKwh}度`,
      verify: '一週後再記錄一次使用時數，比較估算度數和舒適度',
    });
  }
  if (sum.standbyDailyKwh > 0.05) {
    candidates.push({
      id: 'standby-cut', name: '睡前斷待機', action: '睡前用有開關的延長線斷電，路由器等必要設備另外留',
      savedRange: [round(sum.standbyDailyKwh * 0.5), round(sum.standbyDailyKwh * 0.9)],
      effort: 1, comfortImpact: '低', basis: `待機一天約${sum.standbyDailyKwh}度，佔${pct(sum.standbyShare)}%`,
      verify: '打卡一週有沒有斷電，再記錄待機電器',
    });
  }
  if (twin.topHabit) {
    candidates.push({
      id: 'habit-fix', name: `改掉${twin.topHabit.name}`, action: `先只改${twin.topHabit.name}這一個重複習慣，連續打卡一週`,
      savedRange: [round(sum.totalDailyKwh * 0.03), round(sum.totalDailyKwh * 0.08)],
      effort: 2, comfortImpact: '低', basis: `這個習慣出現${twin.topHabit.count}次，是你的決策模式`,
      verify: '打卡做到率和舒適度一起看，不舒服就調整',
    });
  }
  candidates.push({
    id: 'measure-first', name: '先實測再決定', action: '用插座式電力計或電表記錄一週，先把估算變實測',
    savedRange: [0, 0], effort: 2, comfortImpact: '低', basis: `目前實測比例${pct(twin.measuredRatio)}%，證據越強策略越準`,
    verify: '記錄電表度數，之後成效驗證才有實測依據',
  });
  for (const c of candidates) {
    c.expectedSaved = round(((c.savedRange[0] + c.savedRange[1]) / 2) * adherence);
    c.score = round(c.expectedSaved * 10 - c.effort - (c.comfortImpact === '中' ? 1 : 0), 2);
    c.confidence = twin.confidence;
  }
  const strategies = candidates.sort((a, b) => b.score - a.score);
  const pick = (arr, end) => ({
    actions: arr.map(s => s.name), savedDailyKwh: round(arr.reduce((a, s) => a + s.savedRange[end], 0)),
    savedMonthlyKwh: round(arr.reduce((a, s) => a + s.savedRange[end], 0) * 30),
  });
  const plans = [
    { id: 'conservative', name: '保守方案', desc: '只做最容易的一項，先養成習慣', ...pick(strategies.filter(s => s.effort === 1).slice(0, 1).length ? strategies.filter(s => s.effort === 1).slice(0, 1) : strategies.slice(0, 1), 0) },
    { id: 'aggressive', name: '積極方案', desc: '前三項一起做，省最多但要堅持', ...pick(strategies.slice(0, 3), 1) },
    { id: 'comfort', name: '舒適優先方案', desc: '只選不影響舒適的策略', ...pick(strategies.filter(s => s.comfortImpact === '低').slice(0, 2), 0) },
  ];
  return {
    ready: true, twin, strategies, plans, adherenceAssumption: adherence,
    note: '策略省電量是依帳本推估的假設區間，已用做到率打折，不是保證效果，策略之間可能重疊不能直接相加宣稱，執行後要用成效驗證確認',
  };
}

// ---------- 成效驗證 ----------
function verifyEffect(input = {}) {
  const base = summarizeLedger(input.baselineEntries || []);
  const after = summarizeLedger(input.verifyEntries || []);
  const checkins = input.checkins || [];
  const doneRate = checkins.length ? round(checkins.filter(c => c.done).length / checkins.length, 2) : null;
  const uncomfortable = checkins.filter(c => c.comfort === '很不舒服').length;
  const meter = input.meter || null;
  let meterDailyDiff = null;
  if (meter && meter.baselineKwh != null && meter.followupKwh != null && meter.days > 0) {
    meterDailyDiff = round(((meter.followupKwh - meter.baselineKwh) / meter.days), 3);
  }
  const hasEstimate = base.totalDailyKwh != null && after.totalDailyKwh != null && (input.verifyEntries || []).length > 0;
  const estDiff = hasEstimate ? round(base.totalDailyKwh - after.totalDailyKwh) : null;
  const estPct = hasEstimate && base.totalDailyKwh > 0 ? round(estDiff / base.totalDailyKwh, 3) : null;
  const measuredRatio = base.entryCount ? round((base.measuredCount + after.measuredCount) / (base.entryCount + after.entryCount), 2) : 0;
  const evidenceGrade = meterDailyDiff != null ? 'A，電表實測'
    : measuredRatio >= 0.5 && hasEstimate ? 'B，部分實測'
    : hasEstimate ? 'C，估算比較' : 'D，證據不足';
  const perAppliance = [];
  if (hasEstimate) {
    const names = new Set([...(input.baselineEntries || []), ...(input.verifyEntries || [])].map(e => e.appliance));
    for (const n of names) {
      const b = (input.baselineEntries || []).filter(e => e.appliance === n).reduce((a, e) => a + (e.dailyKwh || 0), 0);
      const a2 = (input.verifyEntries || []).filter(e => e.appliance === n).reduce((a, e) => a + (e.dailyKwh || 0), 0);
      perAppliance.push({ appliance: n, baselineDailyKwh: round(b), verifyDailyKwh: round(a2), diffDailyKwh: round(b - a2) });
    }
    perAppliance.sort((x, y) => Math.abs(y.diffDailyKwh) - Math.abs(x.diffDailyKwh));
  }
  let verdict;
  if (uncomfortable > 0) verdict = '有不舒服紀錄，方案要調整，不能只看省電';
  else if (meterDailyDiff != null) verdict = meterDailyDiff < 0 ? '電表實測用電下降，有改善證據' : '電表實測沒有下降，要查原因';
  else if (!hasEstimate) verdict = '證據不足，先完成驗證記錄或記錄電表度數';
  else if (estDiff > 0) verdict = evidenceGrade.startsWith('B') ? '部分實測支持估算改善' : '估算改善，但還不是實測節電';
  else if (estDiff < 0) verdict = '估算沒有改善，失敗也是研究資料';
  else verdict = '估算沒有變化，要看行為和舒適度有沒有改變';
  const scoreGain = input.preScore != null && input.postScore != null ? input.postScore - input.preScore : null;
  return {
    verdict, evidenceGrade, baselineDailyKwh: base.totalDailyKwh, verifyDailyKwh: hasEstimate ? after.totalDailyKwh : null,
    estimatedSavedDailyKwh: estDiff, estimatedSavedPct: estPct, meterDailyKwh: meterDailyDiff,
    measuredRatio, doneRate, uncomfortableCount: uncomfortable, scoreGain, perAppliance,
    confounders: ['季節和氣溫不同會影響冷氣', '在家人數和作息不同會影響用電', '估算功率不是實測，典型值誤差會放大'],
    nextStep: meterDailyDiff == null ? '記錄電表度數隔一週再記一次，驗證等級才能升到A' : '把實測結果和舒適度一起寫進結案，不要只報省電',
    note: '估算改善不能宣稱實測節電，碳排要另外用有來源的排放係數估算',
  };
}

module.exports = { buildTwin, SCENARIOS, evaluateScenario, reasoningQuality, strategyEngine, verifyEffect };
