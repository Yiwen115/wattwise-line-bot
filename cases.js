'use strict';
// 《電費失竊案：宿舍能源偵探》單次完整破案制案件資料
// 三幕一次完成，原七案素材拆成線索、事件卡與隱藏劇情，不要求隔天登入通關
// 證據、嫌疑對象數據與真兇都由這份遊戲資料控制，AI偵探搭檔只依已揭露證據追問，不自行編造證據
// 耗電量一律用 kWh = W × h ÷ 1000 計算，案件數字是遊戲情境數據，不是參與者實測

const SUSPECTS = ['冷氣', '熱水器', '電腦', '待機怪獸'];
const SUSPECT_APPLIANCE = { '冷氣': '冷氣', '熱水器': '電熱水器', '電腦': '電腦主機', '待機怪獸': '待機設備合計' };
const SEARCH_TYPES = [
  { id: 'nameplate', label: '查銘牌', desc: '看四名嫌疑對象的功率' },
  { id: 'usage', label: '查使用紀錄', desc: '看每天實際運轉或插電時數' },
  { id: 'meter', label: '查電表', desc: '看哪個時段用電異常' },
  { id: 'testimony', label: '問室友證詞', desc: '聽說法，留意互相矛盾的地方' },
  { id: 'hidden', label: '找隱藏線索', desc: '找被忽略的設定、定時器與小燈' },
];
const SEARCH_LABEL = Object.fromEntries(SEARCH_TYPES.map(x => [x.id, x.label]));
const SEARCH_COST = { nameplate: 1, usage: 1, meter: 2, testimony: 1, hidden: 1 };
const ACTIONS = {
  '冷氣': ['冷氣調高1度加電風扇', '睡前設定時關機', '開冷氣前先關門窗'],
  '熱水器': ['洗澡前再開熱水器', '洗完澡就關熱水器', '縮短洗澡時間5分鐘'],
  '電腦': ['不用時讓電腦睡眠', '關掉沒在用的螢幕', '設定自動睡眠10分鐘'],
  '待機怪獸': ['睡前延長線一鍵斷電', '充電完就拔充電器', '關掉主機休息模式'],
};

// suspects 數據，watts 功率，hours 情境期間內的運轉或插電時數，note 揭露時附帶的狀態
const CAMPAIGN_CASES = [
  {
    day: 1, id: 'day1', name: '消失的電費', culprit: '熱水器',
    story: '電費暴增68%！誰偷電？',
    conflict: '瓦數最大的不一定最耗電，要把功率乘上時數一起看',
    suspects: {
      '冷氣': { watts: 1200, hours: 4, note: '溫度設定偏低，但每天只開4小時' },
      '熱水器': { watts: 3000, hours: 2, note: '加熱運轉累計2小時' },
      '電腦': { watts: 300, hours: 10, note: '長時間開著寫報告' },
      '待機怪獸': { watts: 35, hours: 24, note: '充電器、電視與主機待機合計' },
    },
    meter: '洗澡前後，電表跳最快',
    testimony: '有人說謊，熱水器加熱燈一直亮',
    hidden: '熱水器沒人關，加熱燈一直亮',
    supplement: '沒人洗澡，熱水器也在加熱',
    supporting: ['usage', 'meter', 'hidden'],
  },
  {
    day: 2, id: 'day2', name: '凌晨的異常電流', culprit: '待機怪獸',
    story: '凌晨3點，電表還在轉，誰沒睡？',
    conflict: '單台待機很小，整晚加很多台就要算進帳',
    suspects: {
      '冷氣': { watts: 1200, hours: 0.5, note: '睡前定時，凌晨已關機，只剩短暫運轉' },
      '熱水器': { watts: 3000, hours: 0.1, note: '凌晨只短暫補熱一次' },
      '電腦': { watts: 80, hours: 8, note: '睡眠模式整晚沒關' },
      '待機怪獸': { watts: 90, hours: 10, note: '電視、主機、充電器與路由器待機合計，整晚插著' },
    },
    meter: '整晚用電沒歸零',
    testimony: '都說關了，小紅燈還亮著',
    hidden: '延長線後藏一排待機設備',
    supplement: '待機合計90W，整晚沒降',
    supporting: ['meter', 'hidden', 'usage'],
  },
  {
    day: 3, id: 'day3', name: '誰偷開了冷氣', culprit: '冷氣',
    story: '沒人在，房間像冰庫，舒服嗎？',
    conflict: '舒適不是把溫度調到最低，開多久和門窗有沒有關一樣重要',
    suspects: {
      '冷氣': { watts: 1200, hours: 9, note: '22度長時間運轉，門窗還沒關好' },
      '熱水器': { watts: 3000, hours: 1, note: '晚上洗澡時才加熱' },
      '電腦': { watts: 300, hours: 6, note: '下午開著下載檔案' },
      '待機怪獸': { watts: 35, hours: 24, note: '待機合計整天插著' },
    },
    meter: '下午沒人，用電最高',
    testimony: '有人說關了，下午卻很涼',
    hidden: '窗沒關緊，冷風一直漏',
    supplement: '下午沒人，冷氣一直開',
    supporting: ['usage', 'meter', 'testimony'],
  },
  {
    day: 4, id: 'day4', name: '熱水器的秘密', culprit: '熱水器',
    story: '熱水器整天加熱，有效嗎？',
    conflict: '保溫不是免費的，功率大的設備待命一整天，累積起來很可觀',
    suspects: {
      '冷氣': { watts: 1200, hours: 5, note: '晚上開5小時' },
      '熱水器': { watts: 3000, hours: 3, note: '保溫反覆加熱，運轉累計3小時' },
      '電腦': { watts: 300, hours: 8, note: '整天開著上課' },
      '待機怪獸': { watts: 40, hours: 24, note: '待機合計整天插著' },
    },
    meter: '沒人洗澡，電表一直跳',
    testimony: '有人半夜聽到加熱聲',
    hidden: '保溫開整天，一直補熱',
    supplement: '沒人用水，加熱燈亮多次',
    supporting: ['meter', 'hidden', 'usage'],
  },
  {
    day: 5, id: 'day5', name: '待機怪獸繁殖', culprit: '待機怪獸',
    story: '小紅燈十幾顆，誰在偷吃？',
    conflict: '容易被忽略的隱性耗電，數量一多就不再是小事',
    suspects: {
      '冷氣': { watts: 1200, hours: 1, note: '這天天氣涼，只開1小時' },
      '熱水器': { watts: 3000, hours: 0.4, note: '快速洗澡，加熱時間短' },
      '電腦': { watts: 300, hours: 5, note: '晚上用5小時' },
      '待機怪獸': { watts: 90, hours: 24, note: '主機、螢幕、電視、充電器與路由器待機合計，整天插著' },
    },
    meter: '沒人在，用電也降不下來',
    testimony: '主機燈號怪怪的，沒真關機',
    hidden: '主機休息模式，充電器沒拔',
    supplement: '待機設備多了6台',
    supporting: ['hidden', 'usage', 'meter'],
  },
  {
    day: 6, id: 'day6', name: '室友證詞不一致', culprit: '電腦',
    story: '四種說法，誰在說謊？',
    conflict: '多設備、多線索交叉推理，證詞要跟紀錄對照，不能只聽聲音最大的人',
    suspects: {
      '冷氣': { watts: 1200, hours: 4, note: '晚上開4小時' },
      '熱水器': { watts: 3000, hours: 1, note: '洗澡加熱1小時' },
      '電腦': { watts: 450, hours: 14, note: '上課、剪片、掛機，整天沒關' },
      '待機怪獸': { watts: 40, hours: 24, note: '待機合計整天插著' },
    },
    meter: '用電從早高到深夜',
    testimony: '半夜風扇還在轉，螢幕亮整晚',
    hidden: '電腦沒睡眠，整晚沒休息',
    supplement: '電腦開機時間比說的長很多',
    supporting: ['usage', 'testimony', 'meter'],
  },
  {
    day: 7, id: 'day7', name: '最終能源審判', culprit: '冷氣',
    story: '最後審判，選你的改善策略',
    conflict: '綜合前六天資料做判斷，方案要兼顧耗電、舒適與能不能持續',
    suspects: {
      '冷氣': { watts: 1200, hours: 8, note: '整晚開8小時，溫度偏低' },
      '熱水器': { watts: 3000, hours: 2, note: '加熱累計2小時' },
      '電腦': { watts: 450, hours: 10, note: '整天使用10小時' },
      '待機怪獸': { watts: 60, hours: 24, note: '待機合計整天插著' },
    },
    meter: '夜間用電最高',
    testimony: '大家怕熱，方案要做得到',
    hidden: '冷氣開最久，門窗還沒關',
    supplement: '6天累計，冷氣度數最高',
    supporting: ['usage', 'meter', 'hidden'],
  },
];


// 單次完整破案制三幕，目標10至15分鐘一次完成
const ACTS = [
  { act: 1, name: '電費失竊案', task: '押注、5點搜證、AI矛盾推理、正式指認' },
  { act: 2, name: '真兇的反擊', task: '新證據挑戰判斷，交叉驗證後再確認' },
  { act: 3, name: '能源最終審判', task: '選改善策略，自動計算並完成能源分析' },
];
// 原Day2至Day7素材拆成的事件卡，第二幕交叉驗證用
const EVENT_CARDS = [
  { id: 'midnight', label: '查凌晨紀錄', text: '凌晨3點電表還轉，待機沒睡', source: '凌晨的異常電流' },
  { id: 'standby_lights', label: '看小紅燈', text: '小紅燈十幾顆，待機在偷吃', source: '待機怪獸繁殖' },
  { id: 'testimony_clash', label: '對室友證詞', text: '證詞對不上，紀錄說了算', source: '室友證詞不一致' },
  { id: 'comfort_clash', label: '問怕熱室友', text: '室友怕熱，方案不能太硬', source: '誰偷開了冷氣' },
  { id: 'heating_secret', label: '查加熱燈', text: '沒人洗澡，加熱燈一直亮', source: '熱水器的秘密' },
];
const DECISION_FACTORS = [0.5, 0.7, 1];

function suspectKwh(caseData, suspect) {
  const d = caseData.suspects[suspect];
  if (!d) return null;
  return Math.round(d.watts * d.hours / 1000 * 1000) / 1000;
}
function ranking(caseData) {
  return SUSPECTS.map(name => ({ name, watts: caseData.suspects[name].watts, hours: caseData.suspects[name].hours, kwh: suspectKwh(caseData, name) }))
    .sort((a, b) => b.kwh - a.kwh);
}
function evidenceText(caseData, searchId) {
  if (searchId === 'nameplate') return SUSPECTS.map(n => `${n}${caseData.suspects[n].watts}W`).join('、');
  if (searchId === 'usage') return SUSPECTS.map(n => `${n}${caseData.suspects[n].hours}h`).join('、');
  if (searchId === 'meter') return caseData.meter;
  if (searchId === 'testimony') return caseData.testimony;
  if (searchId === 'hidden') return caseData.hidden;
  if (searchId === 'supplement') return caseData.supplement;
  return '';
}
function caseByDay(day) { return CAMPAIGN_CASES.find(c => c.day === Number(day)) || null; }

module.exports = { SUSPECTS, SUSPECT_APPLIANCE, SEARCH_TYPES, SEARCH_LABEL, SEARCH_COST, ACTIONS, CAMPAIGN_CASES, ACTS, EVENT_CARDS, DECISION_FACTORS, suspectKwh, ranking, evidenceText, caseByDay };
