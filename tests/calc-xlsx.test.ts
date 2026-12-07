import { describe, expect, it } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { calcSheets } from "@/lib/methoddoc/calc";
import { calcWorkbook } from "@/lib/methoddoc/calc-xlsx";
import { calcXlsm } from "@/lib/methoddoc/calc-vba";
import { unzip } from "@/lib/methoddoc/extract";
import { jsonToSpec, yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 보험료 계산 → 엑셀. 장은 「조건」(계약·기초율 · 엑셀 이름 · 보장 표) → 「위험률」(연령 × 남·여) → 계약 단위(주계약·특약)마다 한 장.
 * 단위 장은 왼쪽에서 오른쪽으로 위험률 → 현가율 → 담보마다 유지자·보험금 → 보험료 계산 결과, 한 열 띄우고 준비금·환급금.
 * 계약·기초율과 위험률 표만 값이고 나머지는 모두 엑셀 수식이다 — 내려받은 파일만으로 산출 과정을 따라가고 값을 바꿔 다시 계산할 수 있게.
 * 엑셀이 실제로 같은 값을 내는지는 scripts/check-calc-xlsx.ps1 (Excel COM) 로 따로 확인한다(차이 0).
 */
const spec = jsonToSpec(readFileSync("samples/09_종신보험(암진단포함)_MethodSpec.json", "utf8"));
const contract = { sex: "M" as const, age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };
const book = calcWorkbook(spec, contract);
// 엑셀로 다시 계산해 보는 파일 — scripts/check-calc-xlsx.ps1 (Excel COM) 이 앱·엔진 값과 맞대어 본다
if (process.env.XLSX_UPDATE) writeFileSync("samples/09_종신보험(암진단포함)_보험료계산.xlsx", book);
const files = await unzip(book);
const text = (name: string) => new TextDecoder().decode(files.get(name)!);
const cond = text("xl/worksheets/sheet1.xml"), rates = text("xl/worksheets/sheet2.xml"), main = text("xl/worksheets/sheet3.xml");

const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
/** 그 칸의 알맹이 — <f>…</f> 면 식, <v>…</v> 면 값, 글이면 s */
const cell = (xml: string, ref: string) => {
  const m = new RegExp(`<c r="${ref}"[^>]*>(.*?)</c>`).exec(xml);
  if (!m) return null;
  const f = /<f>(.*?)<\/f>/.exec(m[1]), v = /<v>(.*?)<\/v>/.exec(m[1]), s = /<t[^>]*>(.*?)<\/t>/.exec(m[1]);
  return f ? { f: unesc(f[1]) } : v ? { v: Number(v[1]) } : s ? { s: unesc(s[1]) } : null;
};
/** 2행(열 머리)의 [열, 글] — A(t) · B(연령) 는 뺀다 */
const head = [...main.matchAll(/<c r="([A-Z]+)2"[^>]*><is><t[^>]*>(.*?)<\/t>/g)].map((m) => [m[1], unesc(m[2])] as const).filter(([c]) => c !== "A" && c !== "B");
const colOf = (label: string, nth = 0) => head.filter(([, t]) => t.startsWith(label))[nth][0];
const next = (c: string, k = 1) => { let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; n += k; let s = ""; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; };

describe("보험료 계산 → 엑셀 수식", () => {
  it("파일 모양 — 장은 조건 · 위험률 · 주계약, 엑셀 이름은 「조건」 칸, 2행 머리에 메모", () => {
    const wb = text("xl/workbook.xml");
    expect([...wb.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual(["조건", "위험률", "주계약", "주계약 (표준이율)"]);   // 표준이율이 있으면 같은 식을 표준이율로 센 장(α^표준 · V^표준)
    expect(wb).toContain(`<definedName name="x_age">'조건'!$B$6</definedName>`);
    expect(wb).toContain(`<definedName name="sum_assured">'조건'!$B$9</definedName>`);
    expect(wb).toMatch(/<definedName name="per100k_0">'주계약'!\$[A-Z]+\$\d+<\/definedName>/);   // VBA 가 엑셀 값과 견주는 칸
    expect(wb).toContain('<calcPr fullCalcOnLoad="1"/>');     // 열 때 다시 계산한다
    expect(files.has("xl/comments3.xml")).toBe(true);
    const notes = text("xl/comments3.xml");
    expect(notes).toMatch(/<comment ref="C2"[\s\S]*?「위험률」 장 q 열/);                         // 위험률 열은 어디서 오는지
    expect(notes).toMatch(/<comment ref="H2"[\s\S]*?식: Q\^\{\(1\)\}_\{x\+t\} = min\( 1, q_\{x\+t\} \+ r80_\{x\+t\}/);   // 합성은 그 식
  });

  it("「조건」 — 항목 · 값 · 엑셀 이름 · 비고, 현가율과 성별 열만 식, 아래에 보장 표", () => {
    expect([cell(cond, "A4")?.s, cell(cond, "B4")?.s, cell(cond, "C4")?.s]).toEqual(["항목", "값", "엑셀 이름"]);
    expect(cell(cond, "A6")?.s).toContain("가입나이 x");
    expect(cell(cond, "B6")).toEqual({ v: 40 });
    expect(cell(cond, "C6")?.s).toBe("x_age");
    expect(cell(cond, "B7")?.s).toBe("남");
    expect(cell(cond, "B8")).toEqual({ f: 'IF(B7="여",2,1)' });
    expect(cell(cond, "B9")).toEqual({ v: 1e8 });
    expect(cell(cond, "B10")).toEqual({ v: 12 });
    expect(cell(cond, "B12")).toEqual({ v: 0.025 });
    expect(cell(cond, "B13")).toEqual({ f: "1/(1+B12)" });
    expect(cell(cond, "B14")).toEqual({ v: 0.0325 });
    expect(cell(cond, "C16")?.s).toBe("alphaS");
    // 보장 표 — 계약 단위 · 보장 · n · m(가입나이 · 만기 나이 · 납입기간에서 나오는 수식, 이름 n_1 · m_1) · 배수 · 만기 나이(입력)
    expect([cell(cond, "B25")?.s, cell(cond, "C25"), cell(cond, "D25"), cell(cond, "E25")]).toEqual(["사망·80% 이상 장해", { f: "MAX(1,IF($H$25>=110,$H$25+1-x_age,$H$25-x_age))" }, { f: "MIN(pay_years,n_1)" }, { v: 1 }]);
    expect([cell(cond, "B26")?.s, cell(cond, "C26"), cell(cond, "E26"), cell(cond, "H26")]).toEqual(["암 진단", { f: "MAX(1,IF($H$26>=110,$H$26+1-x_age,$H$26-x_age))" }, { v: 0.5 }, { v: 100 }]);
    const wb = text("xl/workbook.xml");
    expect(wb).toContain(`<definedName name="n_1">'조건'!$C$25</definedName>`);
    // 보장 표 아래 — 납입기간 입력 · 틀 확인
    const pay = Number(/<definedName name="pay_years">'조건'!\$B\$(\d+)<\/definedName>/.exec(wb)![1]);
    expect(pay).toBeGreaterThan(26);
    expect(cell(cond, `B${pay}`)).toEqual({ v: 20 });
    expect(cell(cond, `B${pay + 1}`)?.f).toBe('IF(MAX(n_1,n_2)>96,"틀 밖 — 줄이 모자랍니다. 앱에서 다시 내려받으세요","틀 안")');
  });

  it("「위험률」 — 3행 이름(남/여) · 4행 열쇠(기호 남/여, VBA 가 찾는다) · 5행부터 연령별 값", () => {
    expect([cell(rates, "A3")?.s, cell(rates, "B3")?.s, cell(rates, "C3")?.s]).toEqual(["연령", "사망률 (남)", "사망률 (여)"]);
    expect([cell(rates, "B4")?.s, cell(rates, "C4")?.s, cell(rates, "F4")?.s]).toEqual(["q 남", "q 여", "rc 남"]);
    expect(cell(rates, "A5")).toEqual({ v: 0 });
    expect(cell(rates, "A46")).toEqual({ v: 41 });
    expect(cell(rates, "B46")).toEqual({ v: 0.0009773 });     // 사망률 41세 남
  });

  it("단위 장 — 위험률은 「위험률」에서 찾아 오고, 현가율·유지자 lx·기수·준비금·환급금은 모두 수식", () => {
    expect([cell(main, "A2")?.s, cell(main, "A3"), cell(main, "B3")]).toEqual(["t", { v: 0 }, { f: "x_age+A3" }]);
    expect(head.map(([, t]) => t).slice(0, 6)).toEqual(["q 사망률", "r80 80% 이상 장해율", "rc 암발생률", "v^t 현가율", "v^{t+½} 현가율", "Q^{(1)} 사망·80% 이상 장해 결합"]);
    expect(cell(main, "C3")).toEqual({ f: "IFERROR(INDEX('위험률'!$B$5:$C$115,MATCH($B3,'위험률'!$A$5:$A$115,0),sex_col),0)" });
    expect(cell(main, "F3")).toEqual({ f: "v_disc^(A3)" });
    expect(cell(main, "G3")).toEqual({ f: "v_disc^(A3+0.5)" });
    expect(cell(main, "H1")?.s).toContain("담보 1: 사망·80% 이상 장해 (대상자수 lx(1)");
    const Q1 = colOf("Q^{(1)} "), l1 = colOf("l^{(1)} "), D1 = colOf("D^{(1)} "), N1 = colOf("N^{(1)} ");
    const l = colOf("l "), d = colOf("d "), D = colOf("D "), N = colOf("N "), M = colOf("M "), V = colOf("V "), V100k = colOf("V^{10만}"), W = colOf("W "), R = colOf("환급률");
    expect(cell(main, `${Q1}3`)?.f).toBe("MIN(1,((C3+D3)-((C3*D3)/2)))");    // Q⁽¹⁾ = min(1, q + r − q·r/2)
    expect(cell(main, `${l1}3`)).toEqual({ v: 100000 });                  // 기준 인원은 값
    expect(cell(main, `${l1}4`)?.f).toMatch(new RegExp(`^IF\\(\\$A4>\\$[A-Z]+\\$3,0,\\(${l1}3\\*\\(1-${Q1}3\\)\\)\\)$`));   // 만기(n) 뒤 줄은 0    // l⁽¹⁾_{x+t+1} = l⁽¹⁾_{x+t} × (1 − Q⁽¹⁾_{x+t})
    expect(cell(main, `${D1}3`)).toEqual({ f: `(${l1}3*F3)` });            // D⁽¹⁾ = l⁽¹⁾·v^t
    expect(cell(main, `${N1}3`)?.f).toBe(`SUM(${D1}3:${D1}$99)`);   // 틀의 끝 줄까지(상품 틀 T = 96 → 3~99행, 만기 뒤 줄은 0)           // N⁽¹⁾ = Σ_{u≥t} D⁽¹⁾ (n = 71 → 3~74행)
    // [납입] 유지자 lx(3) — 질병(장해 D · 암 E)을 곱으로 묶은 R⁽³⁾, 사망(C 열)과는 겹치는 부분 절반인 Q⁽³⁾
    const R3 = colOf("R^{(3)} "), Q3 = colOf("Q^{(3)} "), l3 = colOf("l^{(3)} ");
    expect(cell(main, `${R3}3`)?.f).toBe("(1-((1-D3)*(1-E3)))");
    expect(cell(main, `${Q3}3`)?.f).toBe(`MIN(1,((C3+${R3}3)-((C3*${R3}3)/2)))`);
    expect(cell(main, `${l3}4`)?.f).toContain(`(${l3}3*(1-${Q3}3))`);
    // 보험금은 앞의 유지자 lx 를 가져다 쓴다 — 이 담보의 l · D · N 은 lx(1) 의 칸
    expect(cell(main, `${l}3`)).toEqual({ f: `${l1}3` });
    expect(cell(main, `${D}3`)).toEqual({ f: `${D1}3` });
    expect(cell(main, `${N}3`)).toEqual({ f: `${N1}3` });
    expect(cell(main, `${d}3`)?.f).toBe(`(${l1}3*${Q1}3)`);                // 지급자수 d = l⁽¹⁾ × Q⁽¹⁾
    expect(cell(main, `${M}3`)?.f).toMatch(/^SUMPRODUCT\(/);                // M = Σ S·C
    // 준비금 V: 0 으로 나누면 0 (D_{x+n} = 0) · 10만원당은 ROUND · 환급금은 MAX(V − 해약공제, 0) · 환급률은 납입누계로
    expect(cell(main, `${V}3`)?.f).toMatch(new RegExp(`^IF\\(${D}3=0,0,\\(\\(${M}3\\+\\(betaPrime`));
    expect(cell(main, `${V100k}3`)?.f).toBe(`ROUND((${V}3*100000),0)`);
    expect(cell(main, `${colOf("W^{표준}")}3`)?.f).toMatch(/^MAX\(/);
    expect(cell(main, `${W}3`)?.f).toBe(`${colOf("W^{표준}")}3`);           // 표준형은 W = W^표준
    expect(cell(main, `${R}3`)?.f).toMatch(/^IF\(.*=0,0,/);
    // 둘째 담보(암 진단)의 구역 — 같은 위험률 열(사망률 C · 암발생률 E)을 쓴다
    const Q2 = colOf("Q^{(2)} ");
    expect(cell(main, `${Q2}3`)?.f).toBe("MIN(1,((C3+E3)-((C3*E3)/2)))");
    expect(cell(main, `${Q2}99`)).not.toBeNull();   // 줄은 상품 틀(가장 어린 15세 종신 → 96년)까지                           // 100세 만기 → n = 60 → 3~63행
    expect(cell(main, `${Q2}100`)).toBeNull();
  });

  it("차례 — 보험료 계산 결과가 준비금보다 왼쪽, 그 사이 한 열을 비운다", () => {
    const res = head.find(([, t]) => t === "항목")![0], firstV = colOf("V ");
    const at = (c: string) => { let n = 0; for (const ch of c) n = n * 26 + ch.charCodeAt(0) - 64; return n; };
    expect(at(colOf("M ", 1))).toBeLessThan(at(res));                       // 마지막 담보의 M 다음에 결과
    expect(at(firstV)).toBeGreaterThan(at(res));
    const sumCol = head.find(([, t]) => t === "합계")![0];
    expect(cell(main, `${next(sumCol)}2`)).toBeNull();                       // 빈 열
    expect(next(sumCol, 2)).toBe(firstV);
    expect(cell(main, `${firstV}1`)?.s).toContain("준비금 · 환급금");
  });

  it("결과 — 담보마다 n · m · 배수는 「조건」 보장 표를 가리키고, N* · PVB · P · G · G₁ · 10만원당 · 담보 보험료 · P_β 가 수식, 합계", () => {
    const L = head.find(([, t]) => t === "항목")![0], r0 = 3;
    const v1 = next(L), v2 = next(L, 2), sum = next(L, 3);
    const lab = (d: number) => cell(main, `${L}${r0 + d}`)?.s ?? "";
    expect([lab(0), lab(1), lab(2), lab(3)]).toEqual(["보장기간 n (년)", "납입기간 m (년)", "보장금액 배수", "보장금액 (원) = 가입금액 × 배수"]);
    expect([cell(main, `${v1}2`)?.s, cell(main, `${v2}2`)?.s, cell(main, `${sum}2`)?.s]).toEqual(["사망·80% 이상 장해", "암 진단", "합계"]);
    expect(cell(main, `${v1}${r0}`)).toEqual({ f: "IF(n_1>96,1/0,n_1)" });   // 틀(96)을 넘으면 #DIV/0!
    expect(cell(main, `${v2}${r0}`)).toEqual({ f: "IF(n_2>96,1/0,n_2)" });
    expect(cell(main, `${v2}${r0 + 2}`)).toEqual({ f: "'조건'!$E$26" });
    expect(cell(main, `${v2}${r0 + 3}`)?.f).toBe(`sum_assured*$${v2}$${r0 + 2}`);
    const rowOf = (label: string) => Number([...main.matchAll(new RegExp(`<c r="${L}(\\d+)"[^>]*><is><t[^>]*>${label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "g"))][0][1]);
    const at = (v: string, label: string) => cell(main, `${v}${rowOf(label)}`);
    expect(at(v1, "N* 연납")?.f).toMatch(/^\(k_freq\*\(\(/);                      // N* — 납입자수 현가·누계 칸
    expect(at(v1, "P 순보험료")?.f).toBe(`($${v1}$${rowOf("PVB 보험금")}/$${v1}$${rowOf("N* 연납")})`);   // P = PVB / N*
    expect(at(v1, "G 영업보험료")?.f).toContain("alphaS");
    expect(at(v1, "G₁ 1원당")?.f).toBe(`ROUND($${v1}$${rowOf("G 영업보험료")},6)`);
    expect(at(v1, "10만원당 보험료")?.f).toBe(`ROUND(($${v1}$${rowOf("G₁ 1원당")}*100000),0)`);
    expect(at(v1, "담보 보험료")?.f).toBe(`ROUNDDOWN($${v1}$${rowOf("10만원당 보험료")}*$${v1}$${rowOf("보장금액 (원)")}/100000,-1)`);   // 10원 미만 버림
    expect(at(v1, "P_β 준비금")?.f).toMatch(/^\(\(\$/);
    expect(at(v1, "α^공제")?.f).toMatch(/^MIN\(/);
    expect(at(sum, "담보 보험료")?.f).toBe(`SUM(${v1}${rowOf("담보 보험료")}:${v2}${rowOf("담보 보험료")})`);
    expect(text("xl/workbook.xml")).toContain(`<definedName name="per100k_0">'주계약'!$${sum}$${rowOf("10만원당 보험료")}</definedName>`);
    // 앱이 낸 값(엑셀이 다시 계산하면 같아야 한다 — scripts/check-calc-xlsx.ps1)
    const got = calcSheets(spec, contract);
    expect([got.per100k, got.premium]).toEqual([424, 342500]);
  });

  it("생활비암 — 식을 적은 합성은 머리에 (조정), 2차원 발생후 사망률로 센 a^{(생존)} 은 「발생후1」 장을 가리키는 수식", async () => {
    const s0 = yamlToSpec(SAMPLES.find((s) => s.id === "livingCancer")!.yaml).spec;
    const sp = attachTables(s0, sampleSheet(s0.rates, BASE_RATES_CSV));
    const fs = await unzip(calcWorkbook(sp, { ...contract, payYears: 15 }));
    const sh = new TextDecoder().decode(fs.get("xl/worksheets/sheet3.xml")!);
    expect(sh).toMatch(/<c r="[A-Z]+2"[^>]*><is><t[^>]*>R\^\{\(2\)\} [^<]*\(조정\)<\/t>/);
    // 진단 나이 × 경과의 격자(l^{(발생후)})는 「발생후1」 장에 깔고 이 열은 그 장의 칸을 가리킨다(calc-xlsx-grid.ts)
    expect(sh).toMatch(/<c r="([A-Z]+)2"[^>]*><is><t[^>]*>a\^\{\(생존\)\}/);
    expect(new TextDecoder().decode(fs.get("xl/comments3.xml")!)).toContain("(조정)");
  });

  it(".xlsm — 같은 장에 VBA 프로젝트(vbaProject.bin)를 붙인 매크로 통합 문서", async () => {
    const { bytes, warnings } = calcXlsm(spec, contract);
    expect(warnings).toEqual([]);
    const fs = await unzip(bytes);
    expect(fs.has("xl/vbaProject.bin")).toBe(true);
    const ct = new TextDecoder().decode(fs.get("[Content_Types].xml")!);
    expect(ct).toContain("application/vnd.ms-excel.sheet.macroEnabled.main+xml");
    expect(new TextDecoder().decode(fs.get("xl/workbook.xml")!)).toMatch(/<sheet name="조건"[\s\S]*<sheet name="위험률"[\s\S]*<sheet name="주계약"/);
  });
});
