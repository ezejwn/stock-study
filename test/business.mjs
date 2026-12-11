// 사업의 내용 파싱 검증: node test/business.mjs
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { parseBusiness } from "../lib/business.mjs";

const a = parseBusiness(readFileSync(new URL("./fixtures/report.xml", import.meta.url), "utf8"));
console.log("요약:", a.summary);
console.log("제품:", a.products);
assert.match(a.summary, /^당사는 본사를 거점으로/);
assert.ok(!/작성기준일|참고하시기/.test(a.summary), "상투 문구 제외");
assert.equal(a.products[0].name, "DX 부문 · TV, 모니터, 냉장고, 세탁기, 에어컨, 스마트폰 등");
assert.equal(a.products[0].ratio, 52.3);
assert.ok(!a.products.some((p) => /합|기타/.test(p.name)), "합계·음수 제외");

const b = parseBusiness(readFileSync(new URL("./fixtures/report-merged.xml", import.meta.url), "utf8"));
console.log("요약:", b.summary);
console.log("제품:", b.products);
assert.match(b.summary, /^당사는 스마트폰/);
assert.deepEqual(b.products.map((p) => p.ratio), [62.5, 25, 12.5]);
assert.ok(b.products[1].name.includes("PU폼"), "병합 셀 행도 품목 인식");
console.log("사업 내용 파싱 통과");

// 실제 사업보고서 형식: 두 줄 제목 + ROWSPAN + "매출액(비율)" 칸 (라온시큐어 2025)
const r = parseBusiness(readFileSync(new URL("./fixtures/report-raon.xml", import.meta.url), "utf8"));
console.log("라온:", r.summary.slice(0, 40), r.products.map((p) => `${p.name} ${p.ratio}`).join(", "));
assert.match(r.summary, /^당사는 2012년 설립된/, "소제목 '가. 회사의 개요…'는 빼고 시작");
assert.deepEqual(r.products.slice(0, 3).map((p) => p.ratio), [26.2, 25.9, 13.4], "최근 연도 비율, 부문 소계·합계·음수 제외");
assert.equal(r.products[0].name, "모바일 보안");
assert.equal(r.products[0].group, "솔루션사업");
assert.ok(!r.products.some((p) => /계$/.test(p.name)));

// "매출액(비율)" 한 칸에 "97,146,675(100%)" (SK하이닉스 2025)
const h = parseBusiness(readFileSync(new URL("./fixtures/report-hynix.xml", import.meta.url), "utf8"));
console.log("하이닉스:", h.products);
assert.equal(h.products.length, 1);
assert.equal(h.products[0].ratio, 100);
assert.match(h.products[0].name, /^반도체 부문 · DRAM/);
console.log("실제 형식 파싱 통과");
