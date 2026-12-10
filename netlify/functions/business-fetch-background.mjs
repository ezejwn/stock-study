import { fetchAndStoreBusiness } from "../../lib/business.mjs";

// 백그라운드 함수 (최대 15분): DART 사업보고서 원문을 끝까지 읽고 Netlify Blobs에 저장.
// /api/business 가 호출함. 이름 끝의 -background 때문에 Netlify가 바로 202로 답하고 뒤에서 실행.
export default async (req) => {
  const u = new URL(req.url);
  const rceptNo = u.searchParams.get("rcept") || "";
  if (!/^\d{14}$/.test(rceptNo)) return;
  await fetchAndStoreBusiness({ rceptNo, title: u.searchParams.get("title") || "", date: u.searchParams.get("date") || "" });
};
