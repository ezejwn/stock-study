// 사업 아이템: DART 사업보고서 "II. 사업의 내용"에서
//   - 사업의 개요 (요약 몇 문장)
//   - 주요 제품·서비스와 매출 비중 (표)
// 를 뽑아냄. 사업보고서는 1년에 한 번 바뀌므로 Netlify Blobs에 저장해 재사용.
import { unzipSync, Unzip, UnzipInflate } from "fflate";
import { fetchWithTimeout, requireEnv, yyyymmdd } from "./util.mjs";

const BASE = "https://opendart.fss.or.kr/api";

async function blobStore() {
  try {
    const { getStore } = await import("@netlify/blobs");
    return getStore("business-cache");
  } catch {
    return null;
  }
}

// ---------- XML → 텍스트 ----------
const ENT = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&nbsp;": " ", "&cr;": " " };
export function xmlText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z#0-9]+;/gi, (m) => ENT[m.toLowerCase()] ?? (m.startsWith("&#") ? String.fromCharCode(parseInt(m.slice(2), 10)) : " "))
    .replace(/\s+/g, " ")
    .trim();
}

function decode(bytes) {
  const head = new TextDecoder("latin1").decode(bytes.slice(0, 1200));
  const enc = /(encoding|charset)=["']?(euc-kr|ks_c_5601|cp949)/i.test(head) ? "euc-kr" : "utf-8";
  try { return new TextDecoder(enc).decode(bytes); } catch { return new TextDecoder("utf-8").decode(bytes); }
}

// TITLE 태그 기준으로 소제목 구간을 잘라냄
export function sectionAfter(xml, titleRe) {
  const titles = [...xml.matchAll(/<TITLE[^>]*>([\s\S]*?)<\/TITLE>/gi)];
  const i = titles.findIndex((t) => titleRe.test(xmlText(t[1])));
  if (i < 0) return null;
  const start = titles[i].index + titles[i][0].length;
  const end = i + 1 < titles.length ? titles[i + 1].index : xml.length;
  return xml.slice(start, end);
}

// 사업의 개요 → 핵심 문장 몇 개
export function summarize(sectionXml, maxChars = 300) {
  if (!sectionXml) return null;
  const text = xmlText(sectionXml.replace(/<TABLE[\s\S]*?<\/TABLE>/gi, " "));
  const sentences = text
    .split(/(?<=다\.|니다\.|음\.|함\.)\s+/)
    .map((x) => x.replace(/^(\(?[가-하0-9]{1,2}[).]\s*|[-·•○■□▶▷※]\s*)+/, "").trim())
    .filter((x) => x.length >= 15)
    .filter((x) => !/참고하시기|기재하였|기재하지|작성기준|공시서류|본 보고서|사업보고서|연결대상|종속회사 현황|\(단위/.test(x));
  const out = [];
  let len = 0;
  for (const s of sentences) {
    if (len + s.length > maxChars && out.length) break;
    out.push(s);
    len += s.length;
    if (out.length >= 3) break;
  }
  return out.length ? out.join(" ") : null;
}

// 표 → 행 배열
export function parseTables(sectionXml) {
  if (!sectionXml) return [];
  return [...sectionXml.matchAll(/<TABLE[\s\S]*?<\/TABLE>/gi)].map((t) =>
    [...t[0].matchAll(/<TR[^>]*>([\s\S]*?)<\/TR>/gi)].map((r) =>
      [...r[1].matchAll(/<(TD|TH|TE|TU)[^>]*>([\s\S]*?)<\/\1>/gi)].map((c) => xmlText(c[2]))));
}

// 주요 제품 표에서 [이름, 비중%] 뽑기
export function extractProducts(sectionXml) {
  const tables = parseTables(sectionXml);
  for (const rows of tables) {
    if (rows.length < 2) continue;
    const ns = (c) => String(c || "").replace(/\s/g, "");
    const hi = rows.findIndex((r) => r.some((c) => /비중|비율|구성비/.test(ns(c))));
    if (hi < 0) continue;
    const header = rows[hi].map(ns);
    const ratioCol = header.findIndex((c) => /비중|비율|구성비/.test(c));
    let nameCols = header.map((c, i) => (/(주요)?(제품|품목|상품|서비스|사업부문|부문|구분)/.test(c) && !/유형|금액|매출액/.test(c) && i !== ratioCol ? i : -1)).filter((i) => i >= 0);
    if (!nameCols.length) nameCols = [0];
    const useCol = header.findIndex((c, i) => /용도|설명|특징|주요상표|적용/.test(c) && i !== ratioCol && !nameCols.includes(i));
    const items = [];
    let lastGroup = "";
    for (const r of rows.slice(hi + 1)) {
      if (r.some((c) => /^(합계|총계|계|소계|총합계)$/.test(ns(c)))) continue; // 합계 행
      // 병합 셀 때문에 열 수가 헤더보다 적을 수 있어 비율은 뒤에서부터 찾음
      const shift = header.length - r.length;
      const ratioCell = r[ratioCol - shift] ?? r[ratioCol];
      const ratio = parseFloat(String(ratioCell || "").replace(/[,%\s]/g, ""));
      const names = nameCols.map((i) => r[i - (i >= shift ? shift : 0)] ?? r[i])
        .filter((x) => x && !/^[\d.,%\s-]+$/.test(x) && !/^(제품|상품|용역|서비스|기타매출)$/.test(x.replace(/\s/g, "")));
      let name = [...new Set(names)].join(" · ").trim();
      if (!name) name = lastGroup;
      if (!name || /^(합\s*계|총\s*계|계|소\s*계|기타\s*조정|내부거래|연결조정)/.test(name)) continue;
      lastGroup = names[0] || lastGroup;
      if (!Number.isFinite(ratio) || ratio <= 0 || ratio > 100) continue;
      if (name.length > 60) name = name.slice(0, 58) + "…";
      let use = useCol >= 0 ? (r[useCol - (useCol >= shift ? shift : 0)] ?? r[useCol]) : "";
      if (!use || /^[-\d.,%\s]+$/.test(use) || use === name) use = "";
      if (use.length > 50) use = use.slice(0, 48) + "…";
      items.push({ name, ratio: Math.round(ratio * 10) / 10, ...(use ? { use } : {}) });
    }
    if (items.length) {
      const dedup = [];
      for (const it of items) if (!dedup.some((d) => d.name === it.name)) dedup.push(it);
      return dedup.sort((a, b) => b.ratio - a.ratio).slice(0, 6);
    }
  }
  return [];
}

// 주요 제품 섹션 첫 문장 (표가 없을 때 대체)
export function productsText(sectionXml) {
  if (!sectionXml) return null;
  return summarize(sectionXml, 200);
}

// 파서 규칙을 바꾸면 숫자를 올림 → 저장된 원문으로 다시 파싱 (원문이 없으면 다시 받음)
export const PARSER_VERSION = 2;

// 원문에서 'II. 사업의 내용' 구간만 잘라냄 (다시 파싱할 수 있게 저장해 둠)
export function businessSection(xml) {
  const t = [...xml.matchAll(/<TITLE[^>]*>([\s\S]*?)<\/TITLE>/gi)].find((m) => /사업의\s*내용/.test(xmlText(m[1])));
  if (!t) return null;
  const rest = xml.slice(t.index);
  const next = rest.slice(t[0].length).search(/<TITLE[^>]*>\s*III\.\s/i);
  return next >= 0 ? rest.slice(0, t[0].length + next) : rest.slice(0, 3e6);
}

export function parseBusiness(xml) {
  // "II. 사업의 내용" 제목 이후만 봄 (목차·요약재무 등에서 같은 단어가 나오는 것 방지)
  const t = [...xml.matchAll(/<TITLE[^>]*>([\s\S]*?)<\/TITLE>/gi)].find((m) => /사업의\s*내용/.test(xmlText(m[1])));
  const body = t ? xml.slice(t.index) : xml;
  const overview = sectionAfter(body, /^\s*(1\.|가\.)?\s*사업의\s*개요/);
  const products = sectionAfter(body, /주요\s*(제품|상품|서비스)/);
  return {
    summary: summarize(overview),
    products: extractProducts(products),
    productsText: productsText(products),
  };
}

// ---------- 1) 네이버 증권 기업개요 (짧은 사업 소개) ----------
const UA = { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" };

export function parseNaverSummary(html) {
  const m = html.match(/<div[^>]*id=["']summary_info["'][^>]*>([\s\S]*?)<\/div>/i);
  if (!m) return null;
  const lines = [...m[1].matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)].map((x) => xmlText(x[1])).filter((x) => x.length > 5);
  const pick = lines.length ? lines : [xmlText(m[1].replace(/<h\d[\s\S]*?<\/h\d>/gi, ""))].filter(Boolean);
  return pick.length ? pick.slice(0, 4) : null;
}

async function naverSummary(code) {
  const res = await fetchWithTimeout(`https://finance.naver.com/item/main.naver?code=${code}`, { headers: UA }, 5000);
  if (!res.ok) throw new Error(`네이버 증권 HTTP ${res.status}`);
  const lines = parseNaverSummary(decode(new Uint8Array(await res.arrayBuffer())));
  if (!lines) throw new Error("네이버 증권에 기업개요 없음");
  return lines;
}

// ---------- 2) DART 사업보고서: 필요한 소제목만 뷰어로 받기 ----------
async function latestAnnualReport(corp) {
  const key = requireEnv("DART_API_KEY");
  const qs = new URLSearchParams({
    crtfc_key: key, corp_code: corp, bgn_de: yyyymmdd(new Date(Date.now() - 800 * 864e5)), end_de: yyyymmdd(new Date()),
    pblntf_detail_ty: "A001", page_count: "10", last_reprt_at: "Y",
  });
  const res = await fetchWithTimeout(`${BASE}/list.json?${qs}`, {}, 4000);
  const d = await res.json();
  const r = (d.list || []).find((x) => /사업보고서/.test(x.report_nm));
  return r ? { rceptNo: r.rcept_no, title: r.report_nm.replace(/\s+/g, " ").trim(), date: r.rcept_dt } : null;
}

// main.do 페이지의 목차 정보(node['text'], dcmNo, eleId, offset, length, dtd)를 읽음
export function parseToc(html) {
  const nodes = [];
  const re = /(node\d+)\s*=\s*\{\};([\s\S]*?)(?=node\d+\s*=\s*\{\};|<\/script>|$)/g;
  let m;
  while ((m = re.exec(html))) {
    const body = m[2];
    const get = (k) => (body.match(new RegExp(`\\['${k}'\\]\\s*=\\s*["']([^"']*)["']`)) || [])[1];
    const text = get("text");
    if (text && get("dcmNo")) nodes.push({ text: xmlText(text), rcpNo: get("rcpNo"), dcmNo: get("dcmNo"), eleId: get("eleId"), offset: get("offset"), length: get("length"), dtd: get("dtd") || "dart4.xsd" });
  }
  return nodes;
}

async function dartSection(node, ms = 5000) {
  const qs = new URLSearchParams({ rcpNo: node.rcpNo, dcmNo: node.dcmNo, eleId: node.eleId, offset: node.offset, length: node.length, dtd: node.dtd });
  const res = await fetchWithTimeout(`https://dart.fss.or.kr/report/viewer.do?${qs}`, { headers: UA }, ms);
  if (!res.ok) throw new Error(`DART 뷰어 HTTP ${res.status}`);
  return decode(new Uint8Array(await res.arrayBuffer()));
}

async function dartViewerBusiness(report, ms = 4000) {
  const res = await fetchWithTimeout(`https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${report.rceptNo}`, { headers: UA }, ms);
  if (!res.ok) throw new Error(`DART 원문 HTTP ${res.status}`);
  const toc = parseToc(decode(new Uint8Array(await res.arrayBuffer())));
  if (!toc.length) throw new Error("DART 목차를 읽지 못함");
  const ov = toc.find((n) => /사업의\s*개요/.test(n.text));
  const pr = toc.find((n) => /주요\s*(제품|상품|서비스)/.test(n.text));
  const whole = toc.find((n) => /사업의\s*내용/.test(n.text));
  const [ovHtml, prHtml] = await Promise.all([
    ov ? dartSection(ov, ms).catch(() => null) : null,
    pr ? dartSection(pr, ms).catch(() => null) : null,
  ]);
  if (ovHtml || prHtml) {
    return { summary: summarize(ovHtml), products: extractProducts(prHtml), productsText: productsText(prHtml) };
  }
  if (whole) return parseBusiness(await dartSection(whole, ms));
  throw new Error("DART 목차에 '사업의 내용' 없음");
}

// ---------- 3) 최후 수단: 사업보고서 원문 전체(zip) ----------
async function reportXml(rceptNo) {
  const key = requireEnv("DART_API_KEY");
  const res = await fetchWithTimeout(`${BASE}/document.xml?crtfc_key=${key}&rcept_no=${rceptNo}`, {}, 6000);
  const buf = new Uint8Array(await res.arrayBuffer());
  let files;
  try { files = unzipSync(buf); } catch { throw new Error(`DART 원문 다운로드 실패: ${new TextDecoder().decode(buf.slice(0, 200))}`); }
  const names = Object.keys(files);
  const main = names.find((n) => n.startsWith(rceptNo)) || names.sort((a, b) => files[b].length - files[a].length)[0];
  return decode(files[main]);
}

// ---------- 1순위: 원문(zip)을 받으면서 읽다가 '사업의 내용'이 끝나면 바로 중단 ----------
// 대형사 원문은 수 MB라 통째로 받으면 Netlify 10초 제한에 걸림 → 앞부분만 읽음
export async function streamBusinessXml(rceptNo, deadline) {
  const key = requireEnv("DART_API_KEY");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(1000, deadline - Date.now()));
  let text = "", picked = false, finished = false, decoder = null, firstBytes = null, bytes = 0;
  const seen = [];
  try {
    const res = await fetch(`${BASE}/document.xml?crtfc_key=${key}&rcept_no=${rceptNo}`, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`DART 원문 HTTP ${res.status}`);
    const reader = res.body.getReader();
    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    const isMain = (n) => n.startsWith(rceptNo) && !/_\d+\.xml$/i.test(n.slice(rceptNo.length));
    unzip.onfile = (file) => {
      seen.push(file.name);
      if (picked || !isMain(file.name)) return; // 본문만 풂 (첨부 감사보고서 등은 건너뜀)
      picked = true;
      file.ondata = (err, chunk, final) => {
        if (err) { finished = true; return; }
        if (!decoder) {
          firstBytes = new TextDecoder("latin1").decode(chunk.slice(0, 400));
          decoder = new TextDecoder(/encoding=["']?(euc-kr|ks_c_5601|cp949)/i.test(firstBytes) ? "euc-kr" : "utf-8");
        }
        text += decoder.decode(chunk, { stream: !final });
        const at = text.search(/사업의\s*내용\s*<\/TITLE>/i);
        // 'II. 사업의 내용' 다음 대단원(III.)이 나오면 충분
        if (at >= 0 && /<TITLE[^>]*>\s*III\.\s/i.test(text.slice(at))) finished = true;
        if (final || text.length > 8e6) finished = true;
      };
      file.start();
    };
    let first = true;
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) { unzip.push(new Uint8Array(0), true); break; }
      // 키 오류 등으로 zip이 아닌 응답이 오면 바로 알림 — 맨 첫 조각만 검사
      // (예전엔 본문 파일을 찾기 전의 모든 조각을 검사해서, 첨부파일이 앞에 있는 정상 zip도 오류로 끊겼음)
      if (first) {
        first = false;
        if (value[0] !== 0x50 || value[1] !== 0x4b) throw new Error(`DART 원문 응답 오류: ${new TextDecoder().decode(value.slice(0, 150))}`);
      }
      bytes += value.length;
      unzip.push(value);
    }
    reader.cancel().catch(() => {});
    if (!picked) throw new Error("원문에서 본문 파일을 찾지 못함");
    return text;
  } catch (e) {
    // 원인 파악용: 어떤 파일까지 봤는지, 몇 MB 받았는지 덧붙임
    const why = e?.name === "AbortError" ? "시간 초과" : String(e?.message || e);
    throw new Error(`${why} (받은 양 ${(bytes / 1e6).toFixed(1)}MB, 본문 ${picked ? `찾음, 읽은 글자 ${text.length}` : "못 찾음"}, 파일: ${seen.slice(0, 6).join(", ") || "없음"})`);
  } finally {
    clearTimeout(timer);
  }
}

const errMsg = (e) => (e?.name === "AbortError" ? "시간 초과" : String(e?.message || e));
const hasData = (d) => d && (d.summary || d.products?.length || d.productsText);

// ---------- 결과 저장 ----------
// Netlify 서버(미국)에서 DART 원문을 받는 속도가 매우 느려(초당 수십 KB) 10초 안에 못 끝나는 경우가 많음.
// → 화면 요청(/api/business)은 기다리지 않고 바로 답하고, 실제 읽기는 백그라운드 함수(최대 15분)가 해서 저장.
const JOB_STALE_MS = 15 * 60 * 1000; // 이 시간 지나도 결과가 없으면 다시 시도
const FAIL_RETRY_MS = 60 * 60 * 1000; // 실패하면 1시간 동안은 다시 받지 않음 (매번 기다리지 않게)

export function publicReport(report) {
  return report ? { ...report, url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${report.rceptNo}` } : null;
}
function result(dart, report, errors = {}, extra = {}) {
  return {
    overview: [],
    summary: dart?.summary || null,
    products: dart?.products || [],
    productsText: dart?.productsText || null,
    report: publicReport(report),
    errors: hasData(dart) ? {} : errors,
    ...extra,
  };
}

// 백그라운드 함수에서 호출: 시간 넉넉히 원문을 끝까지 읽고 저장
export async function fetchAndStoreBusiness(report, budgetMs = 13 * 60 * 1000) {
  const store = await blobStore();
  const deadline = Date.now() + budgetMs;
  const errors = {};
  let dart = null, raw = null;
  try {
    raw = businessSection(await streamBusinessXml(report.rceptNo, deadline - Math.min(60000, budgetMs * 0.25)));
    dart = raw ? parseBusiness(raw) : null;
    if (!hasData(dart)) errors.dartDocument = "원문에서 '사업의 내용'을 찾지 못함";
  } catch (e) { errors.dartDocument = errMsg(e); }
  if (!hasData(dart) && deadline - Date.now() > 1000) {
    try { dart = await dartViewerBusiness(report, Math.min(25000, deadline - Date.now())); } catch (e) { errors.dartViewer = errMsg(e); }
  }
  if (store) {
    try {
      if (raw) await store.set(`raw-${report.rceptNo}`, raw);
      if (hasData(dart)) await store.setJSON(`r-${report.rceptNo}`, { ...dart, v: PARSER_VERSION });
      else await store.setJSON(`fail-${report.rceptNo}`, { at: Date.now(), errors });
      await store.delete(`job-${report.rceptNo}`);
    } catch { /* 무시 */ }
  }
  return { dart, errors };
}

// 디버그용: 저장된 원문 구간 (?raw=1)
export async function rawBusiness(corp) {
  const store = await blobStore();
  const report = await latestAnnualReport(corp);
  if (!store || !report) return null;
  return store.get(`raw-${report.rceptNo}`);
}

// 화면 요청: 저장된 결과가 있으면 바로, 없으면 백그라운드 작업을 걸고 pending으로 답함
// startJob(report) → true면 백그라운드 시작됨, false면 백그라운드 함수를 못 씀
export async function getBusiness(corp, { startJob } = {}) {
  const store = await blobStore();
  const errors = {};
  const report = await latestAnnualReport(corp).catch((e) => { errors.reportList = errMsg(e); return null; });
  if (!report) {
    if (!errors.reportList) errors.reportList = "최근 2년 안에 제출된 사업보고서가 없음";
    return result(null, null, errors);
  }
  const key = report.rceptNo;
  const kick = async () => {
    if (!startJob) return false;
    try {
      const job = await store.get(`job-${key}`, { type: "json" });
      if (job && Date.now() - job.at < JOB_STALE_MS) return true;
      if (await startJob(report)) { await store.setJSON(`job-${key}`, { at: Date.now() }); return true; }
    } catch { /* 무시 */ }
    return false;
  };
  if (store) {
    try {
      let dart = await store.get(`r-${key}`, { type: "json" });
      if (hasData(dart) && dart.v !== PARSER_VERSION) {
        // 예전 규칙으로 만든 결과 → 저장된 원문으로 다시 파싱, 원문이 없으면 뒤에서 다시 받음 (그동안은 예전 결과 표시)
        const raw = await store.get(`raw-${key}`);
        const again = raw ? parseBusiness(raw) : null;
        if (hasData(again)) {
          dart = { ...again, v: PARSER_VERSION };
          await store.setJSON(`r-${key}`, dart);
        } else {
          await kick();
          return result(dart, report, {}, { stale: true });
        }
      }
      if (hasData(dart)) return result(dart, report);
      const fail = await store.get(`fail-${key}`, { type: "json" });
      if (fail && Date.now() - fail.at < FAIL_RETRY_MS) return result(null, report, fail.errors);
      const job = await store.get(`job-${key}`, { type: "json" });
      if (job && Date.now() - job.at < JOB_STALE_MS) return result(null, report, {}, { pending: true, since: job.at });
    } catch { /* 저장소 오류면 아래로 */ }
    if (await kick()) return result(null, report, {}, { pending: true, since: Date.now() });
  }
  // 백그라운드를 못 쓰면 예전처럼 8초 안에서 시도
  const { dart, errors: e2 } = await fetchAndStoreBusiness(report, 8500).catch((e) => ({ dart: null, errors: { dartDocument: errMsg(e) } }));
  return result(dart, report, e2);
}

export { latestAnnualReport };
