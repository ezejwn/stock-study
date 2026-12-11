import { findCorp } from "../../lib/dart.mjs";
import { getBusiness, rawBusiness } from "../../lib/business.mjs";
import { json, errorJson } from "../../lib/util.mjs";

// 사업 아이템 (사업보고서 '사업의 내용' 요약)
// 저장된 결과가 있으면 바로 답하고, 없으면 백그라운드 함수에 읽기를 맡긴 뒤 { pending: true } 로 답함
export default async (req) => {
  try {
    const url = new URL(req.url);
    const code = (url.searchParams.get("code") || "").trim();
    const corp = await findCorp(code);
    if (!corp) return errorJson("종목을 찾을 수 없습니다.", 404);
    if (url.searchParams.get("raw")) {
      // 디버그: 저장된 '사업의 내용' 원문 (파서 개선용)
      const raw = await rawBusiness(corp.corp);
      return new Response(raw || "", { status: raw ? 200 : 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    }
    const startJob = async (report) => {
      const qs = new URLSearchParams({ rcept: report.rceptNo, title: report.title, date: report.date });
      const res = await fetch(`${url.origin}/.netlify/functions/business-fetch-background?${qs}`, { method: "POST", signal: AbortSignal.timeout(3000) });
      return res.status === 202;
    };
    const data = await getBusiness(corp.corp, { startJob });
    const ok = data.summary || data.products.length || data.productsText;
    return json({ code, ...data }, { cacheSeconds: ok && !data.stale ? 7 * 24 * 3600 : 0 });
  } catch (e) {
    return errorJson(e.name === "AbortError" ? "DART 응답이 늦습니다. 잠시 후 다시 시도하세요." : e.message, e.status || 500);
  }
};

export const config = { path: "/api/business" };
