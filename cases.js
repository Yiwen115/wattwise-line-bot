'use strict';
// 《電費失竊案：宿舍能源偵探》案件資料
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
    story: '宿舍收到一張異常高額的電費帳單，所有室友都說自己沒有浪費電，電表數字卻持續上升，匿名委託寫著，找出偷走宿舍電費的真正兇手，你只有有限的調查機會',
    conflict: '瓦數最大的不一定最耗電，要把功率乘上時數一起看',
    suspects: {
      '冷氣': { watts: 1200, hours: 4, note: '溫度設定偏低，但每天只開4小時' },
      '熱水器': { watts: 3000, hours: 2, note: '加熱運轉累計2小時' },
      '電腦': { watts: 300, hours: 10, note: '長時間開著寫報告' },
      '待機怪獸': { watts: 35, hours: 24, note: '充電器、電視與主機待機合計' },
    },
    meter: '電表在洗澡前後兩個時段跳得最快，深夜反而平穩',
    testimony: '室友甲說冷氣整晚沒關，室友乙說自己只洗10分鐘，室友丙說熱水器好像一直亮著加熱燈，三句話至少有一句對不上紀錄',
    hidden: '浴室外的熱水器開關沒有定時，洗完澡也沒人關，加熱燈反覆亮起',
    supplement: '隔天補到管理員紀錄，熱水器加熱燈在沒人洗澡時也亮了好幾次',
    supporting: ['usage', 'meter', 'hidden'],
  },
  {
    day: 2, id: 'day2', name: '凌晨的異常電流', culprit: '待機怪獸',
    story: '凌晨三點大家都睡了，電表還在慢慢轉，房間裡一排小紅燈亮著，今晚的耗電不是來自大電器，而是躲在延長線後面的東西',
    conflict: '單台待機很小，整晚加很多台就要算進帳',
    suspects: {
      '冷氣': { watts: 1200, hours: 0.5, note: '睡前定時，凌晨已關機，只剩短暫運轉' },
      '熱水器': { watts: 3000, hours: 0.1, note: '凌晨只短暫補熱一次' },
      '電腦': { watts: 80, hours: 8, note: '睡眠模式整晚沒關' },
      '待機怪獸': { watts: 90, hours: 10, note: '電視、主機、充電器與路由器待機合計，整晚插著' },
    },
    meter: '凌晨0點到6點用電沒有歸零，曲線平穩不像大電器啟動，像很多小設備一起吃電',
    testimony: '室友說電視關了、主機也關了，但沒人說得出延長線開關在哪，路由器的小燈整晚亮著',
    hidden: '延長線後面藏著沒拔的充電器，遊戲主機開著休息模式，電視待機燈也還亮著',
    supplement: '隔天補到夜間插座量測紀錄，待機合計接近90瓦，整晚沒有降下來',
    supporting: ['meter', 'hidden', 'usage'],
  },
  {
    day: 3, id: 'day3', name: '誰偷開了冷氣', culprit: '冷氣',
    story: '沒人在宿舍的下午，房間卻涼得像冰庫，遙控器停在22度，門縫一直吹出冷風，有人把冷氣開著就出門了',
    conflict: '舒適不是把溫度調到最低，開多久和門窗有沒有關一樣重要',
    suspects: {
      '冷氣': { watts: 1200, hours: 9, note: '22度長時間運轉，門窗還沒關好' },
      '熱水器': { watts: 3000, hours: 1, note: '晚上洗澡時才加熱' },
      '電腦': { watts: 300, hours: 6, note: '下午開著下載檔案' },
      '待機怪獸': { watts: 35, hours: 24, note: '待機合計整天插著' },
    },
    meter: '下午沒人時段用電最高，晚上回宿舍後反而下降',
    testimony: '室友甲說出門前有關冷氣，室友乙說下午回來拿東西時房間很涼，兩句話兜不起來',
    hidden: '冷氣濾網積灰，出風口下方窗戶沒關緊，冷風一直漏出去',
    supplement: '隔天補到門禁紀錄，下午確實沒人在房間，冷氣卻整段時間都在運轉',
    supporting: ['usage', 'meter', 'testimony'],
  },
  {
    day: 4, id: 'day4', name: '熱水器的秘密', culprit: '熱水器',
    story: '熱水器整天待命，隨時有熱水很方便，但帳單不這麼想，保溫和加熱的差別，藏在沒人洗澡的時段裡',
    conflict: '保溫不是免費的，功率大的設備待命一整天，累積起來很可觀',
    suspects: {
      '冷氣': { watts: 1200, hours: 5, note: '晚上開5小時' },
      '熱水器': { watts: 3000, hours: 3, note: '保溫反覆加熱，運轉累計3小時' },
      '電腦': { watts: 300, hours: 8, note: '整天開著上課' },
      '待機怪獸': { watts: 40, hours: 24, note: '待機合計整天插著' },
    },
    meter: '白天沒人洗澡時，電表每隔一段時間就跳一截，像有大功率設備反覆啟動',
    testimony: '室友說熱水器只是保溫不耗電，另一位說半夜聽過加熱聲，保溫到底有沒有在加熱，證詞互相矛盾',
    hidden: '熱水器沒有定時功能，保溫設定開整天，沒人洗澡也在補熱',
    supplement: '隔天補到加熱燈紀錄，沒人用水時加熱燈亮了多次，累計時間對得上使用紀錄',
    supporting: ['meter', 'hidden', 'usage'],
  },
  {
    day: 5, id: 'day5', name: '待機怪獸繁殖', culprit: '待機怪獸',
    story: '這週宿舍多了新主機、新螢幕和一堆充電器，小紅燈從三顆變成十幾顆，待機怪獸悄悄繁殖，帳單也跟著長大',
    conflict: '容易被忽略的隱性耗電，數量一多就不再是小事',
    suspects: {
      '冷氣': { watts: 1200, hours: 1, note: '這天天氣涼，只開1小時' },
      '熱水器': { watts: 3000, hours: 0.4, note: '快速洗澡，加熱時間短' },
      '電腦': { watts: 300, hours: 5, note: '晚上用5小時' },
      '待機怪獸': { watts: 90, hours: 24, note: '主機、螢幕、電視、充電器與路由器待機合計，整天插著' },
    },
    meter: '整天用電底線被墊高，連沒人在的時段也降不下來',
    testimony: '室友說新設備都有關機，另一位說主機燈號跟平常不一樣，關機和休息模式被混為一談',
    hidden: '兩台主機開著休息模式，三個充電器沒在充還插著，螢幕待機燈整排亮著',
    supplement: '隔天補到插座盤點，待機設備比上週多了六台，合計功率對得上銘牌紀錄',
    supporting: ['hidden', 'usage', 'meter'],
  },
  {
    day: 6, id: 'day6', name: '室友證詞不一致', culprit: '電腦',
    story: '四位室友四種說法，有人說冷氣最耗電，有人怪熱水器，但紀錄顯示，真正整天沒休息的，是那台從早開到晚的電腦',
    conflict: '多設備、多線索交叉推理，證詞要跟紀錄對照，不能只聽聲音最大的人',
    suspects: {
      '冷氣': { watts: 1200, hours: 4, note: '晚上開4小時' },
      '熱水器': { watts: 3000, hours: 1, note: '洗澡加熱1小時' },
      '電腦': { watts: 450, hours: 14, note: '上課、剪片、掛機，整天沒關' },
      '待機怪獸': { watts: 40, hours: 24, note: '待機合計整天插著' },
    },
    meter: '用電高峰從早上延續到深夜，不像洗澡或睡前冷氣的短時段，比較像長時間運轉的設備',
    testimony: '室友甲說電腦只開一下下，室友乙說半夜還聽到風扇聲，室友丙說螢幕整晚亮著，證詞和紀錄對不上的地方最關鍵',
    hidden: '電腦螢幕沒有睡眠設定，主機風扇整晚運轉，下載清單排到天亮',
    supplement: '隔天補到電腦使用紀錄，開機時間和螢幕亮著的時間都比證詞說的長得多',
    supporting: ['usage', 'testimony', 'meter'],
  },
  {
    day: 7, id: 'day7', name: '最終能源審判', culprit: '冷氣',
    story: '最後一天，宿舍要交出一份能源改善方案，前六天的證據全部攤在桌上，你要指出最大的耗電來源，並提出做得到、也不犧牲舒適的方案',
    conflict: '綜合前六天資料做判斷，方案要兼顧耗電、舒適與能不能持續',
    suspects: {
      '冷氣': { watts: 1200, hours: 8, note: '整晚開8小時，溫度偏低' },
      '熱水器': { watts: 3000, hours: 2, note: '加熱累計2小時' },
      '電腦': { watts: 450, hours: 10, note: '整天使用10小時' },
      '待機怪獸': { watts: 60, hours: 24, note: '待機合計整天插著' },
    },
    meter: '夜間時段用電最高，洗澡時段次之，白天長時間運轉的設備排第三',
    testimony: '室友們同意改善，但怕熱、怕沒熱水、怕電腦工作被打斷，方案不能只挑最省的，要挑做得下去的',
    hidden: '前六天證據顯示，冷氣時數最長又遇上門窗沒關，改善空間最大，待機怪獸則是最容易先處理的',
    supplement: '隔天補到前六天彙整表，冷氣累計度數最高，熱水器次之，改善優先順序很清楚',
    supporting: ['usage', 'meter', 'hidden'],
  },
];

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
  if (searchId === 'nameplate') {
    return '銘牌紀錄，' + SUSPECTS.map(n => `${n}${caseData.suspects[n].watts}瓦`).join('，') + '，瓦數只是功率，還要乘上時數才知道度數';
  }
  if (searchId === 'usage') {
    return '使用紀錄，' + SUSPECTS.map(n => `${n}${caseData.suspects[n].hours}小時，${caseData.suspects[n].note}`).join('；');
  }
  if (searchId === 'meter') return `電表紀錄，${caseData.meter}`;
  if (searchId === 'testimony') return `室友證詞，${caseData.testimony}`;
  if (searchId === 'hidden') return `隱藏線索，${caseData.hidden}`;
  if (searchId === 'supplement') return `補充證據，${caseData.supplement}`;
  return '';
}
function caseByDay(day) { return CAMPAIGN_CASES.find(c => c.day === Number(day)) || null; }

module.exports = { SUSPECTS, SUSPECT_APPLIANCE, SEARCH_TYPES, SEARCH_LABEL, ACTIONS, CAMPAIGN_CASES, suspectKwh, ranking, evidenceText, caseByDay };
