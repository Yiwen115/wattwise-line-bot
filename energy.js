'use strict';
// WATTWISE 能源計算純函式，不碰網路，可單獨測試
// 原則，銘牌功率優先，典型功率只是估計，實測度數和估算度數分開標
// 碳排只在有排放係數、來源與年份時才算，沒有就只寫度數，不亂套係數

const APPLIANCES = {
  '冷氣': { typicalW: 1200, rangeW: [800, 2500], standbyW: 5, tip: '先看溫度設定、門窗有沒有關好、濾網是不是很久沒清' },
  '冰箱': { typicalW: 150, rangeW: [80, 250], standbyW: 0, tip: '冰箱整天插著，要看門有沒有關緊、不要塞太滿' },
  '電熱水器': { typicalW: 3000, rangeW: [2000, 6000], standbyW: 0, tip: '功率很大，開多久比開幾次更重要' },
  '除濕機': { typicalW: 300, rangeW: [200, 500], standbyW: 2, tip: '看濕度設定和一天開幾小時' },
  '電腦主機': { typicalW: 300, rangeW: [150, 600], standbyW: 5, tip: '待機和睡眠不一樣，長時間不用可以關機或拔插頭' },
  '筆電': { typicalW: 65, rangeW: [45, 120], standbyW: 2, tip: '充電器一直插著也會有一點待機耗電' },
  '遊戲主機': { typicalW: 200, rangeW: [100, 350], standbyW: 10, tip: '休息模式不是完全關機，要看設定' },
  '電視': { typicalW: 120, rangeW: [60, 250], standbyW: 3, tip: '關螢幕不一定等於完全斷電' },
  '洗衣機': { typicalW: 500, rangeW: [300, 800], standbyW: 2, tip: '看一週洗幾次和水溫設定' },
  '烘衣機': { typicalW: 2500, rangeW: [1500, 3500], standbyW: 2, tip: '功率大又開得久，是隱藏大戶' },
  '電暖器': { typicalW: 1200, rangeW: [800, 2000], standbyW: 1, tip: '先看開幾小時，不要整晚無人還開著，也要注意安全距離' },
  '吹風機': { typicalW: 1200, rangeW: [800, 1800], standbyW: 0, tip: '功率大但時間短，要一起算才準' },
  '微波爐': { typicalW: 1200, rangeW: [800, 1500], standbyW: 2, tip: '功率大但時間短，待機時鐘也會吃一點電' },
  '電鍋': { typicalW: 800, rangeW: [500, 1200], standbyW: 3, tip: '保溫開整天，累積起來也不少' },
  '路由器': { typicalW: 10, rangeW: [5, 20], standbyW: 10, tip: '整天開著，單台不大，多台加起來要算' },
  '充電器': { typicalW: 5, rangeW: [2, 20], standbyW: 1, tip: '沒在充還插著，單個很小，數量多才有感' },
  '電風扇': { typicalW: 50, rangeW: [30, 80], standbyW: 1, tip: '搭配冷氣可以讓體感舒服一點，但效果要實測才算' },
  '照明': { typicalW: 40, rangeW: [10, 100], standbyW: 0, tip: '看燈的種類、數量和開燈時數' },
};
const APPLIANCE_NAMES = Object.keys(APPLIANCES);
const ALIASES = { '空調': '冷氣', '熱水器': '電熱水器', '電腦': '電腦主機', '主機': '遊戲主機', 'wifi': '路由器', 'WiFi': '路由器', '燈': '照明', '風扇': '電風扇' };

function normalizeAppliance(name) {
  if (!name) return null;
  const t = String(name).trim();
  if (APPLIANCES[t]) return t;
  if (ALIASES[t]) return ALIASES[t];
  for (const n of APPLIANCE_NAMES) if (t.includes(n)) return n;
  for (const [a, n] of Object.entries(ALIASES)) if (t.includes(a)) return n;
  return t;
}
function round(n, d = 3) { return n == null ? null : Math.round(n * 10 ** d) / 10 ** d; }

// 一筆電器紀錄，watts 沒填就用典型值估計並標記，measuredKwhPerDay 有填就以實測為準
function calcEntry(input) {
  const appliance = normalizeAppliance(input.appliance) || '未命名電器';
  const catalog = APPLIANCES[appliance] || null;
  const quantity = Math.max(1, Math.min(100, Number(input.quantity) || 1));
  const hoursPerDay = Number(input.hoursPerDay);
  const warnings = [];
  let watts = input.watts == null || input.watts === '' ? null : Number(input.watts);
  let wattsSource = 'nameplate';
  if (watts == null || Number.isNaN(watts)) {
    watts = catalog ? catalog.typicalW : null;
    wattsSource = catalog ? 'typical_estimate' : 'unknown';
    if (catalog) warnings.push(`${appliance}功率用典型值${watts}瓦估計，實際要看銘牌，範圍約${catalog.rangeW[0]}到${catalog.rangeW[1]}瓦`);
  }
  let standbyW = input.standbyW == null || input.standbyW === '' ? null : Number(input.standbyW);
  let standbySource = 'input';
  if (input.hasStandby && (standbyW == null || Number.isNaN(standbyW))) {
    standbyW = catalog ? catalog.standbyW : 0;
    standbySource = 'typical_estimate';
    if (catalog) warnings.push(`${appliance}待機功率用典型值${standbyW}瓦估計，實際要看銘牌或實測`);
  }
  if (!input.hasStandby) { standbyW = 0; standbySource = 'none'; }
  const standbyHours = input.hasStandby
    ? (input.standbyHours == null ? Math.max(0, 24 - (hoursPerDay || 0)) : Number(input.standbyHours))
    : 0;
  if (input.hasStandby && input.standbyHours == null) warnings.push('待機時數用24小時扣掉使用時數估計，不是實測');
  const measured = input.measuredKwhPerDay == null || input.measuredKwhPerDay === '' ? null : Number(input.measuredKwhPerDay);
  const estimatedActiveKwh = watts != null && Number.isFinite(hoursPerDay) ? watts * quantity * hoursPerDay / 1000 : null;
  const standbyKwh = standbyW != null ? standbyW * quantity * standbyHours / 1000 : 0;
  const dailyKwh = measured != null && Number.isFinite(measured) ? measured : (estimatedActiveKwh == null ? null : estimatedActiveKwh + standbyKwh);
  return {
    appliance, quantity, watts, wattsSource, hoursPerDay: Number.isFinite(hoursPerDay) ? hoursPerDay : null,
    hasStandby: !!input.hasStandby, standbyW, standbySource, standbyHours: round(standbyHours, 2),
    activeKwhPerDay: round(estimatedActiveKwh), standbyKwhPerDay: round(standbyKwh),
    dailyKwh: round(dailyKwh), monthlyKwh: dailyKwh == null ? null : round(dailyKwh * 30, 2),
    measuredKwhPerDay: measured, dataLabel: measured != null ? '實測' : '估算',
    tip: catalog ? catalog.tip : '先看銘牌功率和使用時數，兩個一起算才準',
    warnings,
  };
}

function summarizeLedger(entries) {
  const list = (entries || []).filter(e => e && e.dailyKwh != null);
  const totalDailyKwh = round(list.reduce((a, e) => a + e.dailyKwh, 0));
  const standbyDailyKwh = round(list.reduce((a, e) => a + (e.standbyKwhPerDay || 0), 0));
  const ranking = list.slice().sort((a, b) => b.dailyKwh - a.dailyKwh)
    .map(e => ({ appliance: e.appliance, dailyKwh: e.dailyKwh, share: totalDailyKwh > 0 ? round(e.dailyKwh / totalDailyKwh, 4) : null, dataLabel: e.dataLabel }));
  const top = ranking[0] || null;
  const tiedTop = top ? ranking.filter(r => Math.abs(r.dailyKwh - top.dailyKwh) < 1e-9).map(r => r.appliance) : [];
  return {
    entryCount: list.length, totalDailyKwh, monthlyKwh: totalDailyKwh == null ? null : round(totalDailyKwh * 30, 2),
    standbyDailyKwh, standbyShare: totalDailyKwh > 0 ? round(standbyDailyKwh / totalDailyKwh, 4) : null,
    ranking, topAppliance: top ? top.appliance : null, tiedTop,
    measuredCount: list.filter(e => e.dataLabel === '實測').length,
    estimatedCount: list.filter(e => e.dataLabel !== '實測').length,
  };
}

// 碳排，係數、來源、年份缺一不可，缺了就回 null 並說明，不假裝精確
function carbonFromKwh(kwh, factor, source, year) {
  if (kwh == null || factor == null || !source || !year) {
    return { kgCo2e: null, note: '還沒有排放係數來源與年份，只寫度數，不換算碳排' };
  }
  return { kgCo2e: round(kwh * Number(factor), 3), factor: Number(factor), source, year, note: `用${source}的${year}年係數估算，不是實測碳排` };
}

// 情境試算，改善比例是使用者或示範假設，不是保證效果，要實際執行後再記錄驗證
function savingsScenario(entries, assumptions = {}) {
  const base = summarizeLedger(entries);
  const reduceTopHoursRate = Math.max(0, Math.min(0.9, Number(assumptions.reduceTopHoursRate) || 0));
  const cutStandbyRate = Math.max(0, Math.min(1, Number(assumptions.cutStandbyRate) || 0));
  const topEntry = (entries || []).find(e => e.appliance === base.topAppliance);
  const topActive = topEntry ? (topEntry.activeKwhPerDay || 0) : 0;
  const savedDailyKwh = round(topActive * reduceTopHoursRate + (base.standbyDailyKwh || 0) * cutStandbyRate);
  return {
    label: '情境試算，改善比例是假設，不是保證效果',
    baseDailyKwh: base.totalDailyKwh, savedDailyKwh,
    scenarioDailyKwh: base.totalDailyKwh == null ? null : round(base.totalDailyKwh - savedDailyKwh),
    savedMonthlyKwh: savedDailyKwh == null ? null : round(savedDailyKwh * 30, 2),
    assumptions: { reduceTopHoursRate, cutStandbyRate, topAppliance: base.topAppliance },
  };
}

// AI教練，目前是可解釋規則版，依帳本與重複習慣給個人化建議，還沒接真 AI 模型
const HABIT_CHALLENGES = {
  '冷氣開整晚': ['睡前設定定時關機', '溫度調高1度加電風扇', '先開強冷再調回舒適溫度'],
  '門窗沒關': ['開冷氣前先關門窗', '門縫貼隔熱條再觀察', '進出隨手關門一週'],
  '待機不拔': ['睡前拔掉不用插頭', '用有開關的延長線一鍵斷電', '充電完就拔充電器'],
  '忘記關燈': ['離開房間關燈打卡', '只開需要的燈', '白天先開窗簾不用燈'],
  '電熱水器一直開': ['洗澡前再開熱水器', '縮短洗澡時間5分鐘', '記錄熱水器開多久再調整'],
  '冰箱門常開': ['先想好拿什麼再開冰箱', '檢查冰箱門有沒有關緊', '熱食放涼再冰'],
  '長時間用電腦': ['不用時讓電腦睡眠', '關掉沒在用的螢幕', '設定自動睡眠10分鐘'],
};
function coachFor(entries, habitCounts = {}) {
  const summary = summarizeLedger(entries);
  const repeated = Object.entries(habitCounts).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]);
  const advice = [];
  if (repeated.length) advice.push(`你已經${repeated[0][1]}次提到${repeated[0][0]}，這是你的決策模式，先改這一個最有感`);
  if (summary.topAppliance) {
    const top = summary.ranking[0];
    advice.push(`帳本裡${summary.topAppliance}一天約${top.dailyKwh}度，佔${Math.round((top.share || 0) * 100)}%，先查它的使用時數和設定`);
  }
  if (summary.standbyShare != null && summary.standbyShare >= 0.1) {
    advice.push(`待機一天約${summary.standbyDailyKwh}度，佔${Math.round(summary.standbyShare * 100)}%，睡前斷電值得試一週`);
  }
  if (!advice.length) advice.push('先記錄3樣最常用電器，教練才看得出你的模式，不要一次改全部');
  let challengeOptions = [];
  if (repeated.length && HABIT_CHALLENGES[repeated[0][0]]) challengeOptions = HABIT_CHALLENGES[repeated[0][0]].slice();
  else if (summary.topAppliance === '冷氣') challengeOptions = HABIT_CHALLENGES['冷氣開整晚'].slice();
  else if (summary.standbyShare >= 0.1) challengeOptions = HABIT_CHALLENGES['待機不拔'].slice();
  else if (summary.topAppliance === '電熱水器') challengeOptions = HABIT_CHALLENGES['電熱水器一直開'].slice();
  else challengeOptions = ['睡前檢查不用電器有沒有關', '記錄一週最耗電電器使用時數', '離開房間關燈關風扇'];
  return {
    advice, challengeOptions, summary,
    note: 'AI教練目前是可解釋規則版，依你的帳本和重複習慣給建議，還沒接真 AI 模型，建議要實際執行後再驗證',
  };
}

// 7天挑戰計畫，七個連續案件，一天一案，破案後選現實行動，隔天驗證
const CAMPAIGN_PHASES = [
  { days: 'Day1', name: '消失的電費', task: '先押注嫌疑犯，用調查點搜證，正式指認後選現實行動' },
  { days: 'Day2', name: '凌晨的異常電流', task: '追查夜間耗電來源，驗證前一天行動' },
  { days: 'Day3', name: '誰偷開了冷氣', task: '查使用時間與舒適度衝突，驗證前一天行動' },
  { days: 'Day4', name: '熱水器的秘密', task: '分清保溫與加熱的耗電差異，驗證前一天行動' },
  { days: 'Day5', name: '待機怪獸繁殖', task: '盤點隱性待機耗電，驗證前一天行動' },
  { days: 'Day6', name: '室友證詞不一致', task: '多設備多線索交叉推理，驗證前一天行動' },
  { days: 'Day7', name: '最終能源審判', task: '綜合前六天證據指認最大來源，提出宿舍能源改善方案並做後測' },
];
function experimentPlan(startDate) {
  return { startDate: startDate || null, totalDays: 7, phases: CAMPAIGN_PHASES };
}
function phaseForDay(day) {
  const phase = CAMPAIGN_PHASES[Math.max(1, Math.min(7, Number(day) || 1)) - 1];
  return phase.name;
}

module.exports = { APPLIANCES, APPLIANCE_NAMES, HABIT_CHALLENGES, normalizeAppliance, calcEntry, summarizeLedger, carbonFromKwh, savingsScenario, coachFor, experimentPlan, phaseForDay, round };
