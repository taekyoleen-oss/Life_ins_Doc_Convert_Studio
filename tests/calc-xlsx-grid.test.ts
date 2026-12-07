import { describe, expect, it } from "vitest";
import { calcSheets, sheetsByUnit, type CalcContract } from "@/lib/methoddoc/calc";
import { calcBook, unitMeta, workbookResults } from "@/lib/methoddoc/calc-xlsx";
import { evalBook } from "@/lib/methoddoc/xlsx-eval";
import type { XCell, XName, XSheet } from "@/lib/methoddoc/xlsx";
import type { AfterSpec, MethodSpec } from "@/lib/methoddoc/spec";
import { withFormulas } from "@/lib/methoddoc/formulas";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 엑셀 — 발생후 보장의 2차원 계산(「발생후k」 장, calc-xlsx-grid.ts): a^{(생존)} · A0 가 값이 아니라 수식이다.
 * 고정 값(생활비암 423 · 리필 420 · 여 343 · 10년납 716 · 50세 15년납 666 · 연납 4,962)이 그대로이고,
 * 「조건」의 이율을 고쳐도 엔진(그 이율로 센 calcSheets)과 같다. 식을 덧씌운 보장은 값 + 낡음 표시로 물러선다.
 */
const sample = (id: string) => { const sp = yamlToSpec(SAMPLES.find((s) => s.id === id)!.yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const M = (age: number, payYears: number, more: Partial<CalcContract> = {}): CalcContract => ({ sex: "M", age, payYears, freq: 12, sumAssured: 1e8, ...more });
const colIndex = (L: string) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const at = (ref: string) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref)!; return { c: colIndex(m[1]), r: Number(m[2]) - 1 }; };
const nameRef = (names: XName[], n: string) => names.find((x) => x.name === n)?.ref;
/** 「조건」의 이율 칸만 고친 장 목록 */
function withRate(book: { sheets: XSheet[]; names: XName[] }, i: number): XSheet[] {
  const cond: XSheet = { ...book.sheets[0], rows: book.sheets[0].rows.map((r) => (r ? [...r] : r)) };
  const { c, r } = at(nameRef(book.names, "i_rate")!);
  (cond.rows[r] ??= [] as XCell[])[c] = i;
  return [cond, ...book.sheets.slice(1)];
}
/** 결과 칸 · 한 해 한 줄의 열이 엔진과 다른 곳, 그리고 오류 칸 */
function diff(spec: MethodSpec, sheets: XSheet[], names: XName[], c: CalcContract) {
  const calc = calcSheets(spec, c), out = evalBook(sheets, names), bad: string[] = [];
  const near = (x: number, e: number) => Math.abs(x - e) <= 1e-9 * Math.max(1, Math.abs(e));
  sheetsByUnit(calc).map((u) => u.sheets.filter((s) => !s.error)).filter((x) => x.length).forEach((ss, ui) => {
    const si = 2 + ui, meta = unitMeta(sheets[si])!;
    ss.forEach((s, bi) => {
      for (const [sym, col] of Object.entries(meta.cols[bi])) {
        const ec = s.cols.find((x) => x.sym === sym);
        if (!ec || ec.kind !== "series") continue;
        for (let t = 0; t <= s.n; t++) {
          if (t === s.n && /^(C|M|S|d)/.test(sym)) continue;
          const e = ec.values[t] ?? 0, x = Number(out[si][2 + t]?.[col]);
          if (!near(x, e)) { bad.push(`${s.name}·${sym}[t=${t}] 엑셀 ${out[si][2 + t]?.[col]} 엔진 ${e}`); break; }
        }
      }
    });
  });
  const errs = out.flatMap((sh, si) => sh.flatMap((row, r) => row.map((x, cc) => (x.startsWith("#") ? `${sheets[si].name}!${r + 1}:${cc + 1} ${x}` : "")).filter(Boolean)));
  const wr = workbookResults(calc, out);
  return { bad: [...bad, ...(wr.problems ?? [])], errs, values: wr.values };
}
const gridFormulas = (sheets: XSheet[]) => sheets.filter((s) => s.name.startsWith("발생후")).reduce((n, s) => n + s.rows.flat().filter((x) => x && typeof x === "object" && "f" in x).length, 0);

describe("발생후 격자 장 — 고정 값 · 수식", () => {
  const cases: [string, CalcContract, number][] = [
    ["livingCancer", M(40, 15, { termYears: 15 }), 423],
    ["refillWhole", M(40, 20), 420],
    ["refillWhole", M(40, 20, { sex: "F" }), 343],
    ["refillWhole", M(40, 10), 716],
    ["refillWhole", M(50, 15), 666],
  ];
  it.each(cases)("%s %o → 10만원당 %d, 값 열 없음 · 오류 칸 0", (id, c, want) => {
    const spec = sample(id), book = calcBook(spec, calcSheets(spec, c));
    expect(book.stale).toEqual([]);
    expect(book.sheets.map((s) => s.name)).toContain("발생후1");
    expect(gridFormulas(book.sheets)).toBeGreaterThan(0);
    const r = diff(spec, book.sheets, book.names, c);
    expect({ bad: r.bad.slice(0, 5), errs: r.errs.slice(0, 5) }).toEqual({ bad: [], errs: [] });
    expect(r.values["b1.G_10만"]).toBe(want);
  }, 120000);
  it("리필 연납 4,962", () => {
    const spec = sample("refillWhole"), c = M(40, 20, { freq: 1 }), book = calcBook(spec, calcSheets(spec, c));
    expect(diff(spec, book.sheets, book.names, c).values["b1.G_10만"]).toBe(4962);
  }, 120000);
  it.each([["livingCancer", M(40, 15, { termYears: 15 })], ["refillWhole", M(40, 20)]] as const)("%s — 「조건」 이율을 고치면 그 이율의 엔진과 같다", (id, c) => {
    const spec = sample(id), book = calcBook(spec, calcSheets(spec, c));
    const i = spec.basis.interest! + 0.005;
    const r = diff({ ...spec, basis: { ...spec.basis, interest: i } }, withRate(book, i), book.names, c);
    expect({ bad: r.bad.slice(0, 5), errs: r.errs.slice(0, 5) }).toEqual({ bad: [], errs: [] });
  }, 120000);
});

describe("발생후 보장의 갈래 — 맡거나, 값으로 물러선다", () => {
  const spec = sample("livingCancer"), C = M(40, 15, { termYears: 15 });
  const rates = spec.benefits[0].after!.rateIds;   // 2차원 qd 하나 — 계산 입구에서 경과마다로 편다
  const with_ = (after: AfterSpec): MethodSpec => ({ ...spec, benefits: [{ ...spec.benefits[0], after, maturity: undefined }] });
  const cases: [string, AfterSpec][] = [
    ["매년 — 확정 3년 + 생존 7년", { live: { ratio: 0.2, fixed: 3, years: 7, freq: "year" }, rateIds: rates }],
    ["생존보장 종국 열까지 — 확정 2년 + 생존 12년", { live: { ratio: 0.1, fixed: 2, years: 12 }, rateIds: rates }],
    ["사망보장 보험기간", { death: { multiple: 1 }, rateIds: rates }],
    ["사망보장 발생 뒤 3년", { death: { multiple: 2, years: 3 }, rateIds: rates }],
    ["사망보장 발생 뒤 12년 (종국 열)", { death: { multiple: 1, years: 12 }, rateIds: rates }],
    ["생존 + 사망 함께", { live: { ratio: 0.05, fixed: 3, years: 7 }, death: { multiple: 0.5 }, rateIds: rates }],
  ];
  it.each(cases)("%s — 수식으로 맡고, 이율을 고쳐도 엔진과 같다", (_n, af) => {
    const sp = with_(af), book = calcBook(sp, calcSheets(sp, C));
    expect(book.stale).toEqual([]);
    const r = diff(sp, book.sheets, book.names, C);
    expect({ bad: r.bad.slice(0, 5), errs: r.errs.slice(0, 5) }).toEqual({ bad: [], errs: [] });
    const i = sp.basis.interest! - 0.01, r2 = diff({ ...sp, basis: { ...sp.basis, interest: i } }, withRate(book, i), book.names, C);
    expect({ bad: r2.bad.slice(0, 5), errs: r2.errs.slice(0, 5) }).toEqual({ bad: [], errs: [] });
  }, 120000);
  it("리필 — 함께 묶는 급부를 빼도 A0 는 수식", () => {
    const sp0 = sample("refillWhole"), sp = { ...sp0, benefits: [{ ...sp0.benefits[0], parts: undefined }] }, c = M(40, 20);
    const book = calcBook(sp, calcSheets(sp, c));
    expect(book.stale).toEqual([]);
    expect(diff(sp, book.sheets, book.names, c).bad.slice(0, 5)).toEqual([]);
  }, 120000);
  it("A0 식을 덧씌우면 맡지 않는다 — 값 + 낡음 표시, 내려받은 그대로는 엔진과 같다", () => {
    const sp0 = sample("refillWhole"), c = M(40, 20);
    const A0 = calcSheets(sp0, c).sheets[0].cols.find((x) => x.sym === "A0")!.formula;
    // 같은 뜻의 식을 다른 글로(배수 1·) — afterLines 와 글이 달라 덧씌운 식으로 본다
    const spec2 = overrideFormula(sp0, A0, A0.replace("= Σ", "= 1·Σ"));
    const book = calcBook(spec2, calcSheets(spec2, c));
    expect(book.stale).toContain("값 열: A0");
    expect(book.sheets.some((s) => s.name.startsWith("발생후"))).toBe(false);
    expect(diff(spec2, book.sheets, book.names, c).bad.slice(0, 5)).toEqual([]);
  }, 120000);
});

/** 보험금 식 덩이에서 한 줄을 바꿔 덧씌운 조건 */
function overrideFormula(spec: MethodSpec, from: string, to: string): MethodSpec {
  const f = withFormulas(spec).formulas.find((x) => x.text.includes(from))!;
  return { ...spec, formulas: [...(spec.formulas ?? []), { section: f.section, label: f.label, text: f.text.replace(from, to) }] };
}
