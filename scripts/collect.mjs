// 개인정보 유출 사고 자동 수집기  (Node 20+, 외부 패키지 없음)
//  - 구글 뉴스 RSS에서 최근 보도 제목을 모아 기관명·규모·소재지·유형을 추출해 auto.json 으로 저장합니다.
//  - ANTHROPIC_API_KEY 가 있으면 Claude 로 추출 정확도를 높이고, 없으면 정규식 규칙만 사용합니다.
//  - 사용: node scripts/collect.mjs [--dry] [--fixture 파일.xml]
//  - 환경변수: OUT(저장 경로, 기본 auto.json) / DAYS(수집 기간, 기본 3) / CLAUDE_MODEL / ANTHROPIC_API_KEY
import { readFileSync, writeFileSync, existsSync } from 'node:fs';

const OUT = process.env.OUT || 'auto.json';
const DAYS = Number(process.env.DAYS || 3);
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5';
const DRY = process.argv.includes('--dry');
const FIX = process.argv.includes('--fixture') ? process.argv[process.argv.indexOf('--fixture') + 1] : null;
const QUERIES = ['개인정보 유출', '개인정보 유출 해킹', '고객정보 유출 공지', '회원정보 유출 해킹', '해킹 정보 유출 확인'];
const TYPES = ['ai', 'api', 'key', 'ran', 'mal', 'unk'];
const REGIONS = ['서울', '경기', '인천', '강원', '충북', '충남', '대전', '세종', '경북', '대구', '전북', '전남(나주)', '광주', '경남', '울산', '부산', '제주'];

// 기관명 → 소재지(본사 기준). 목록에 없으면 '미상'으로 두어 지도에는 표시하지 않습니다.
const REGION_MAP = {
  서울: ['신한', '국민은행', 'KB', '하나은행', '우리은행', '농협은행', '산업은행', '삼성', 'LG', 'SK', '현대카드', '롯데', '코웨이', '11번가', '쿠팡', '컬리', '무신사', '29CM', '티빙', '강남언니', '굿닥', 'LF', '웅진', '교원', '대한항공', '아시아나', '빗썸', '업비트', '한화', '미래에셋', '대신증권', '공소청', '검찰', '서울시', '서울대', '연세대', '고려대', '한양대', '경희대', '중앙대', '이화여대', '성균관대', '서강대', '한성대', '토스', '우아한형제들', '배달의민족', '당근', '야놀자', '신세계', 'GS', 'CJ', '올리브영', '할리스'],
  경기: ['NHN', 'SOOP', '네이버', '엔씨소프트', '넥슨', 'KT', '카카오게임즈'],
  세종: ['우정사업본부', '우체국', '행정안전부', '정부24'],
  '전남(나주)': ['한국전력', '한전'],
  부산: ['한국거래소', '예탁결제원', '부산', '부경대', '동의대'],
  대구: ['계명대', '경북대', '대구'],
  경북: ['영남대', '대구한의대', '경일대'],
  경남: ['인제대', '경남'],
  전북: ['전주대', '전북'],
  광주: ['전남대', '조선대', '광주'],
  대전: ['충남대', '카이스트', 'KAIST', '대전'],
  충북: ['충북대'], 강원: ['강원'], 제주: ['제주'], 인천: ['인천'], 울산: ['울산'],
};
const TYPE_RULES = [
  ['ran', /랜섬웨어/], ['mal', /악성코드|악성 코드/], ['key', /크리덴셜|계정 탈취|접속키|인증정보|무차별 (?:로그인|대입)/],
  ['api', /\bAPI\b|SQL|인젝션|취약점|대량 조회/], ['ai', /AI[^가-힣]{0,3}(?:해킹|공격|에이전트|도구)|인공지능 (?:해킹|공격)/],
];
const NOISE = /과징금|제재|소송|보상|대책|점검 결과|예방|세미나|토론|전망|칼럼|사설|논란|국감|법안|개정|처분|통계|캠페인|도입|출시|강화한다|MOU|협약/;

// "7만8000명", "1.4만명", "15만3,376명", "4천여건", "7,331계정" → 숫자
export function koNum(str) {
  const s = String(str).replace(/[,\s]/g, '');
  const re = /([\d.]+)(억|만|천|백)?/g; let m, sum = 0, any = false;
  while ((m = re.exec(s))) {
    const n = parseFloat(m[1]); if (!isFinite(n)) continue; any = true;
    sum += m[2] === '억' ? n * 1e8 : m[2] === '만' ? n * 1e4 : m[2] === '천' ? n * 1e3 : m[2] === '백' ? n * 100 : n;
  }
  return any ? Math.round(sum) : null;
}
export function pickCount(title) {
  const m = title.match(/(약\s*)?((?:[\d.,]+\s*(?:억|만|천|백)?\s*)+)(?:여\s*)?(명|건|계정)/);
  if (!m) return { v: null, u: '명' };
  const v = koNum(m[2]); return v ? { v, u: m[3] === '명' ? '명' : '건' } : { v: null, u: '명' };
}
export function pickOrg(title) {
  let t = title.replace(/^\s*(\[[^\]]*\]\s*)+/, '').replace(/\((종합|2보|1보)\)/g, '').trim();
  const head = t.split(/[,，·…‥“”"'‘’]|\s(?=해킹|뚫려|개인정보|고객|회원|이용자|정보|유출|판매자|공격)/)[0].trim();
  let org = head.replace(/(?<=.{2})도$/, '').trim();
  if (org.split(' ').length > 3) org = org.split(' ').slice(0, 2).join(' ');
  return org.length >= 2 && org.length <= 24 ? org : null;
}
export function pickRegion(org) {
  for (const [r, keys] of Object.entries(REGION_MAP)) if (keys.some((k) => org.includes(k))) return r;
  return '미상';
}
export function pickType(title) { for (const [t, re] of TYPE_RULES) if (re.test(title)) return t; return 'unk'; }
const nk = (n) => n.replace(/\([^)]*\)|주식회사|㈜|\s/g, '').toLowerCase();
const kst = (d) => new Date(d.getTime() + 9 * 3600e3).toISOString().slice(0, 10);

// ── RSS ──────────────────────────────────────────────────────────────
const dec = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").trim();
export function parseRss(xml) {
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, b]) => {
    const g = (t) => { const m = b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)); return m ? dec(m[1]) : ''; };
    let title = g('title'), outlet = g('source');
    const i = title.lastIndexOf(' - '); if (i > 0) { if (!outlet) outlet = title.slice(i + 3); title = title.slice(0, i); }
    return { title, outlet: outlet || '뉴스', link: g('link'), date: new Date(g('pubDate')) };
  }).filter((x) => x.title && !isNaN(x.date));
}
async function getText(url) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), 20000);
  try { const r = await fetch(url, { signal: c.signal, headers: { 'user-agent': 'incident-board-bot/1.0' } }); if (!r.ok) throw new Error(r.status); return await r.text(); }
  finally { clearTimeout(t); }
}
async function loadItems() {
  if (FIX) return parseRss(readFileSync(FIX, 'utf8'));
  const all = [];
  for (const q of QUERIES) {
    try { all.push(...parseRss(await getText(`https://news.google.com/rss/search?q=${encodeURIComponent(q + ` when:${DAYS}d`)}&hl=ko&gl=KR&ceid=KR:ko`))); }
    catch (e) { console.warn('RSS 실패:', q, e.message); }
  }
  return all;
}

// ── 추출 ─────────────────────────────────────────────────────────────
function ruleExtract(it) {
  if (!/유출/.test(it.title) || NOISE.test(it.title)) return null;
  const org = pickOrg(it.title); if (!org) return null;
  const { v, u } = pickCount(it.title);
  return { org, v, u, r: pickRegion(org), t: pickType(it.title) };
}
async function llmExtract(items) {
  const key = process.env.ANTHROPIC_API_KEY; if (!key || !items.length) return null;
  const list = items.map((x, i) => `${i}\t${x.title}`).join('\n');
  const prompt = `아래는 뉴스 제목 목록입니다(번호\\t제목). 각 제목이 '특정 기업·기관의 개인정보 유출 사고 발생·공지'를 알리는 보도인지 판단해 JSON 배열로만 답하세요.
규칙: 제목에 없는 사실은 추측하지 말고 null. 소송·보상·과징금·정책·분석 기사는 breach=false.
형식: [{"i":번호,"breach":true|false,"org":"기관명","count":숫자|null,"unit":"명"|"건","region":"${REGIONS.join('|')}|미상","type":"${TYPES.join('|')}"}]
region 은 해당 기관 본사 소재지를 알 때만, 모르면 "미상". type: ai(AI 에이전트 활용 명시)/api(API·웹 취약점)/key(계정·인증키 탈취)/ran(랜섬웨어)/mal(악성코드)/unk(불명).
${list}`;
  const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: MODEL, max_tokens: 4000, messages: [{ role: 'user', content: prompt }] }) });
  if (!r.ok) throw new Error('Claude API ' + r.status);
  const txt = (await r.json()).content?.map((c) => c.text || '').join('') || '';
  const arr = JSON.parse(txt.slice(txt.indexOf('['), txt.lastIndexOf(']') + 1));
  const map = new Map();
  for (const a of arr) if (a && a.breach === true && typeof a.org === 'string' && a.org.length >= 2 && Number.isInteger(a.i)) {
    map.set(a.i, { org: a.org.slice(0, 24), v: Number.isFinite(a.count) && a.count > 0 ? Math.round(a.count) : null, u: a.unit === '건' ? '건' : '명', r: REGIONS.includes(a.region) ? a.region : '미상', t: TYPES.includes(a.type) ? a.type : 'unk' });
  }
  return map;
}

async function main() {
  const since = Date.now() - DAYS * 864e5;
  const seen = new Set(); const items = [];
  for (const it of await loadItems()) { const k = it.title; if (!seen.has(k) && (FIX || it.date.getTime() >= since)) { seen.add(k); items.push(it); } }
  let llm = null;
  if (!FIX && process.env.ANTHROPIC_API_KEY) { try { llm = await llmExtract(items.filter((x) => /유출|해킹/.test(x.title))); } catch (e) { console.warn('Claude 추출 실패 → 규칙 방식 사용:', e.message); } }
  const found = [];
  items.forEach((it) => {
    const idx = items.indexOf(it);
    const e = llm ? (llm.get(items.filter((x) => /유출|해킹/.test(x.title)).indexOf(it)) || null) : ruleExtract(it);
    if (!e) return;
    found.push({ id: nk(e.org) + '|' + kst(it.date), d: kst(it.date), n: e.org, r: e.r, t: e.t, v: e.v, u: e.u, note: '', s: it.outlet.slice(0, 30), url: it.link, auto: 1, ts: it.date.getTime() });
  });
  // 기존 auto.json 과 합치고, 같은 기관의 7일 이내 중복은 최신 보도로 갱신
  const prev = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')).cases || []) : [];
  const all = [...prev.map((c) => ({ ...c, ts: c.ts || Date.parse(c.d) })), ...found].sort((a, b) => b.ts - a.ts);
  const kept = [];
  for (const c of all) {
    const dup = kept.find((k) => nk(k.n) === nk(c.n) && Math.abs(k.ts - c.ts) <= 7 * 864e5);
    if (dup) { if (dup.v == null && c.v != null) { dup.v = c.v; dup.u = c.u; } continue; }
    kept.push(c);
  }
  const cases = kept.filter((c) => c.d >= '2026-01-01').slice(0, 300).map(({ id, ...c }) => c); // ts(보도 시각)는 중복 판단을 안정시키려고 저장합니다
  // 내용이 그대로면 파일을 쓰지 않아 불필요한 커밋이 생기지 않게 한다
  if (JSON.stringify(prev.map(({ id, ...c }) => c)) === JSON.stringify(cases)) { console.log('변경 없음 — 파일을 쓰지 않습니다'); return; }
  const out = { updatedAt: new Date().toISOString(), source: llm ? 'google-news-rss + claude' : 'google-news-rss', cases };
  console.log(`수집 ${items.length}건 → 추출 ${found.length}건 → 누적 ${cases.length}건 (${llm ? 'Claude' : '규칙'} 방식)`);
  if (DRY) { console.log(JSON.stringify(cases.slice(0, 8), null, 1)); return; }
  writeFileSync(OUT, JSON.stringify(out, null, 1));
}
if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
