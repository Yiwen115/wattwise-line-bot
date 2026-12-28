'use strict';
// WATTWISE AI節電偵探 LINE webhook，零相依套件，Node 18 以上，Render 免費方案可用
// 狀態存在記憶體，服務重啟會清空，這是原型限制，不是永久資料庫
const http = require('http');
const crypto = require('crypto');
const { newSession, handle, handlePhoto } = require('./game');
const { buildDashboard, toCSV } = require('./dashboard');

const PORT = process.env.PORT || 3000;
const CHANNEL_SECRET = process.env.LINE_CHANNEL_SECRET || '';
const CHANNEL_ACCESS_TOKEN = process.env.LINE_CHANNEL_ACCESS_TOKEN || '';
const TEACHER_TOKEN = process.env.TEACHER_TOKEN || '';
const sessions = new Map();

function verifySignature(body, signature) {
  if (!CHANNEL_SECRET) return false;
  const hash = crypto.createHmac('sha256', CHANNEL_SECRET).update(body).digest('base64');
  const a = Buffer.from(hash), b = Buffer.from(signature || '');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function reply(replyToken, messages) {
  const res = await fetch('https://api.line.me/v2/bot/message/reply', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CHANNEL_ACCESS_TOKEN}` },
    body: JSON.stringify({ replyToken, messages }),
  });
  if (!res.ok) console.error('LINE reply failed', res.status);
}
function sessionKey(event) {
  const src = event.source || {};
  return src.groupId || src.roomId || src.userId || 'unknown';
}
function teacherAuthorized(req, url) {
  if (!TEACHER_TOKEN) return false;
  const given = req.headers['x-teacher-token'] || url.searchParams.get('token') || '';
  const a = Buffer.from(given), b = Buffer.from(TEACHER_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, service: 'wattwise-line-bot', version: 'v1' }));
  }
  if (req.method === 'GET' && url.pathname.startsWith('/api/teacher/')) {
    if (!TEACHER_TOKEN) { res.writeHead(503, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'TEACHER_TOKEN not configured' })); }
    if (!teacherAuthorized(req, url)) { res.writeHead(401, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    if (url.pathname === '/api/teacher/dashboard') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      return res.end(JSON.stringify(buildDashboard(sessions, url.searchParams.get('code') || undefined)));
    }
    if (url.pathname === '/api/teacher/export.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="wattwise-export.csv"' });
      return res.end(toCSV(sessions, url.searchParams.get('code') || undefined));
    }
    res.writeHead(404); return res.end();
  }
  if (req.method !== 'POST' || req.url !== '/webhook') { res.writeHead(404); return res.end(); }
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    const body = Buffer.concat(chunks);
    if (!verifySignature(body, req.headers['x-line-signature'])) { res.writeHead(401); return res.end(); }
    res.writeHead(200); res.end();
    let payload;
    try { payload = JSON.parse(body.toString('utf8')); } catch { return; }
    for (const event of payload.events || []) {
      try {
        const key = sessionKey(event);
        if (!sessions.has(key)) sessions.set(key, newSession());
        const s = sessions.get(key);
        if (event.type === 'follow' || event.type === 'join') {
          await reply(event.replyToken, handle(s, '使用說明'));
        } else if (event.type === 'message' && event.message.type === 'image') {
          const isGroup = event.source && (event.source.type === 'group' || event.source.type === 'room');
          const inPhotoStep = s.state === 'record' && s.step === 'appliance';
          if (!isGroup || inPhotoStep) await reply(event.replyToken, handlePhoto(s));
        } else if (event.type === 'message' && event.message.type === 'text') {
          const text = event.message.text.trim();
          const commands = ['開始解謎', '記錄電器', '我的線索', '能源帳本', '7天挑戰', '14天實驗', '每日打卡', 'AI教練', '使用說明', '說明',
            '重新開始', '繼續解謎', '目前進度', '紙本代輸入', '代輸入模式', '結束代輸入', 'LINE模式',
            '建立場次', '教師建立場次', '教師接手', '人工接手', '結束接手', '搜查現場', '搜查', '電器圖鑑',
            '說出暗示句', '情境試算', '省電試算', '選下一個案件', '下一個案件', '案件一', '案件二', '案件三',
            '案件一宿舍電費暴增', '案件二待機電力', '案件三冷氣效率', '加入7天挑戰', '加入14天實驗', '完成挑戰', '完成實驗', '模擬下一天'];
          const inFlow = s.state !== 'idle' && s.state !== 'done';
          const mentioned = !!(event.message.mention && event.message.mention.mentionees && event.message.mention.mentionees.some(m => m.isSelf));
          const isGroup = event.source && (event.source.type === 'group' || event.source.type === 'room');
          if (isGroup && !commands.includes(text) && !/^(加入場次|失敗原因|未改善原因)/.test(text) && !inFlow && !mentioned) continue;
          const clean = text.replace(/^@\S+\s*/, '');
          await reply(event.replyToken, handle(s, clean));
        }
      } catch (e) { console.error('event error', e.message); }
    }
  });
});
server.listen(PORT, () => console.log(`wattwise-line-bot listening on ${PORT}`));
