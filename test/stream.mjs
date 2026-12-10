import { zipSync, strToU8 } from "fflate";
import { readFileSync } from "node:fs";
process.env.DART_API_KEY = "k";
const xml = readFileSync("test/fixtures/report.xml", "utf8")
  .replace("</BODY>", `<SECTION-1><TITLE>III. 재무에 관한 사항</TITLE><P>${"무작위숫자".repeat(300000)}${Math.random()}</P></SECTION-1></BODY>`);
// 압축이 잘 안 되도록 난수 데이터 추가
const noise = Array.from({ length: 400000 }, () => Math.random().toString(36).slice(2)).join("");
const zip = zipSync({ "20260310000999.xml": strToU8(xml.replace("</DOCUMENT>", `<X>${noise}</X></DOCUMENT>`)) });
let sent = 0;
globalThis.fetch = async () => new Response(new ReadableStream({
  pull(c) { if (sent >= zip.length) return c.close(); const chunk = zip.slice(sent, sent + 16384); sent += chunk.length; c.enqueue(chunk); },
}));
const { streamBusinessXml, parseBusiness } = await import("../lib/business.mjs");
const t = await streamBusinessXml("20260310000999", Date.now() + 5000);
const b = parseBusiness(t);
console.log(`zip ${(zip.length / 1e6).toFixed(1)}MB 중 ${(sent / 1e6).toFixed(2)}MB만 읽고 중단 · 제품 ${b.products.length}개`);
if (sent > zip.length * 0.5 || b.products.length !== 4) process.exit(1);

// 첨부파일(감사보고서)이 본문보다 앞에 있는 zip도 끝까지 읽어서 본문을 찾아야 함
{
  const att = Array.from({ length: 200000 }, () => Math.random().toString(36).slice(2)).join("");
  const zip2 = zipSync({ "20260310000999_00760.xml": strToU8(`<?xml version="1.0" encoding="utf-8"?><X>${att}</X>`), "20260310000999.xml": strToU8(xml) });
  let sent2 = 0;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(c) { if (sent2 >= zip2.length) return c.close(); const chunk = zip2.slice(sent2, sent2 + 16384); sent2 += chunk.length; c.enqueue(chunk); },
  }));
  const b2 = parseBusiness(await streamBusinessXml("20260310000999", Date.now() + 5000));
  console.log(`첨부가 앞에 있는 zip: 제품 ${b2.products.length}개`);
  if (b2.products.length !== 4) process.exit(1);
}

// 시간 안에 못 읽으면 받은 양·파일 이름이 담긴 오류
{
  const zip3 = zipSync({ "20260310000999_00760.xml": strToU8(Array.from({ length: 200000 }, () => Math.random().toString(36)).join("")) });
  let s3 = 0;
  globalThis.fetch = async (u, o) => new Response(new ReadableStream({
    async pull(c) { if (o?.signal?.aborted) return c.error(Object.assign(new Error("a"), { name: "AbortError" })); await new Promise((r) => setTimeout(r, 50)); if (s3 >= zip3.length) return c.close(); c.enqueue(zip3.slice(s3, s3 += 8192)); },
  }));
  const msg = await streamBusinessXml("20260310000999", Date.now() + 1000).then(() => "성공?", (e) => e.message);
  console.log("오류 메시지:", msg);
  if (!/받은 양/.test(msg)) process.exit(1);
}
