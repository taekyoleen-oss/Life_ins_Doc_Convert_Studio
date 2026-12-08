import { describe, expect, it } from "vitest";
import { calcSheets, sheetsByUnit, type CalcContract } from "@/lib/methoddoc/calc";
import { calcBook, FRAME_OK, FRAME_OUT, unitMeta, workbookResults } from "@/lib/methoddoc/calc-xlsx";
import { evalBook } from "@/lib/methoddoc/xlsx-eval";
import type { XCell, XName, XSheet } from "@/lib/methoddoc/xlsx";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 내려받은 엑셀이 「조건」을 따라오는가 — 「조건」의 입력 칸(가입나이 · 성별 · 납입주기 · 납입기간 · 보험기간)만 고치고
 * 앱 안 계산기(evalBook)로 다시 센 값이 앱 엔진(calcSheets)이 그 계약으로 낸 값과 같아야 한다.
 * 결과 칸(n · m · N* · PVB · P · G · 10만원당 · 보험료 …) 전부와 한 해 한 줄의 열 전부(t = 0 ~ n — t = n 줄의 C 계열은 엔진이 세지 않아 뺀다).
 * 2차원 계산(발생후 보장)이 있는 상품(생활비암 · 리필종신)도 그 열이 「발생후k」 장의 수식이라 함께 따라온다.
 */
const sample = (id: string) => { const sp = yamlToSpec(SAMPLES.find((s) => s.id === id)!.yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const M = (age: number, payYears: number, more: Partial<CalcContract> = {}): CalcContract => ({ sex: "M", age, payYears, freq: 12, sumAssured: 1e8, ...more });
const S = (age: number, payYears: number, more: Partial<CalcContract> = {}) => M(age, payYears, { basePremium: 300000, ...more });

const colIndex = (L: string) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const at = (ref: string) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref)!; return { c: colIndex(m[1]), r: Number(m[2]) - 1 }; };
const clone = (s: XSheet): XSheet => ({ ...s, rows: s.rows.map((r) => (r ? [...r] : r)) });
const put = (s: XSheet, ref: string, v: XCell) => { const { c, r } = at(ref); (s.rows[r] ??= [])[c] = v; };
const nameRef = (names: XName[], n: string) => names.find((x) => x.name === n)?.ref;

type More = { end?: Record<number, number>; i?: number; iStd?: number };
const isF = (s: XSheet, ref: string) => { const { c, r } = at(ref); const x = s.rows[r]?.[c]; return typeof x === "object" && x !== null && "f" in x; };
/** 「조건」 입력 칸만 c 로 고친 장 목록 — more: 보장 표 차례 k 의 만기 나이 · 이율 · 표준이율 */
function edited(book: { sheets: XSheet[]; names: XName[] }, c: CalcContract, more: More = {}): XSheet[] {
  const cond = clone(book.sheets[0]);
  put(cond, nameRef(book.names, "x_age")!, c.age);
  const sc = at(nameRef(book.names, "sex_col")!), sexIn = /IF\(\$?([A-Z]+)\$?(\d+)=/.exec((cond.rows[sc.r]![sc.c] as { f: string }).f)!;
  put(cond, `${sexIn[1]}${sexIn[2]}`, c.sex === "F" ? "여" : "남");
  if (nameRef(book.names, "k_freq")) put(cond, nameRef(book.names, "k_freq")!, c.freq);
  if (!isF(cond, nameRef(book.names, "pay_years")!)) put(cond, nameRef(book.names, "pay_years")!, c.payYears);   // 적립형은 =term_years 수식 칸
  if (c.basePremium !== undefined && nameRef(book.names, "base_premium")) put(cond, nameRef(book.names, "base_premium")!, c.basePremium);
  for (const [nm, v] of [["i_rate", more.i], ["i_std", more.iStd]] as const) if (v !== undefined) for (const x of book.names.filter((y) => y.name === nm)) put(cond, x.ref, v);
  if (more.end) {
    const head = cond.rows.findIndex((row) => row?.some((x) => typeof x === "object" && x !== null && "s" in x && x.s.startsWith("만기 나이")));
    const col = cond.rows[head]!.findIndex((x) => typeof x === "object" && x !== null && "s" in x && x.s.startsWith("만기 나이"));
    for (const [k, age] of Object.entries(more.end)) put(cond, `${String.fromCharCode(65 + col)}${at(nameRef(book.names, `n_${k}`)!).r + 1}`, age);
  }
  if (nameRef(book.names, "term_years")) put(cond, nameRef(book.names, "term_years")!, c.termYears ?? c.payYears);
  return [cond, ...book.sheets.slice(1)];
}
const condText = (out: string[][][], sheets: XSheet[], label: string) => { const r = sheets[0].rows.findIndex((row) => { const x = row?.[0]; return typeof x === "object" && x !== null && "s" in x && x.s.startsWith(label); }); return r < 0 ? undefined : out[0][r]?.[1]; };

/** 엔진과 엑셀(evalBook) 값의 차이 — 처음 다른 곳들 */
function diff(spec: ReturnType<typeof sample>, sheets: XSheet[], names: XName[], c: CalcContract) {
  const calc = calcSheets(spec, c);
  const units = sheetsByUnit(calc).map((u) => u.sheets.filter((s) => !s.error)).filter((x) => x.length);
  const out = evalBook(sheets, names);
  const bad: string[] = [];
  const near = (x: number, e: number) => Math.abs(x - e) <= 1e-9 * Math.max(1, Math.abs(e));
  units.forEach((ss, ui) => {
    const si = 2 + ui, meta = unitMeta(sheets[si])!;
    const num = (r: number, col: number) => { const x = out[si][r]?.[col] ?? ""; return x === "" || x.startsWith("#") ? NaN : Number(x); };
    ss.forEach((s, bi) => {
      const vc = meta.resultCol + 1 + bi;
      const eng = (k: string) => (k === "n" ? s.n : k === "m" ? s.m : k === "prem" ? s.premium : k === "S_amt" ? s.amount : k === "S_mult" ? s.multiple : k === "G_10만" ? s.per100k : k === "α_P" ? undefined : s.scalars.find((x) => x.sym === k)?.value);
      for (const [k, row] of Object.entries(meta.rowOf)) {
        const e = eng(k);
        if (e === undefined || !Number.isFinite(e)) continue;
        const x = num(row - 1, vc);
        if (!near(x, e)) bad.push(`${sheets[si].name}·${s.name}·${k} 엑셀 ${out[si][row - 1]?.[vc]} 엔진 ${e}`);
      }
      for (const [sym, col] of Object.entries(meta.cols[bi])) {
        const ec = s.cols.find((x) => x.sym === sym);
        if (!ec || ec.kind !== "series") continue;
        for (let t = 0; t <= s.n; t++) {
          if (t === s.n && /^C/.test(sym)) continue;   // t = n 줄의 C 계열(C · C^{(…)}) — 보장이 끝나 엑셀은 0, 엔진은 합에 넣지 않는 값
          const e = ec.values[t] ?? 0, x = num(2 + t, col);
          if (!near(x, e)) { bad.push(`${s.name}·${sym}[t=${t}] 엑셀 ${out[si][2 + t]?.[col]} 엔진 ${e}`); break; }
        }
      }
    });
  });
  const errs = out.flatMap((sh, si) => sh.flatMap((row, r) => row.map((x, cc) => (x.startsWith("#") ? `${sheets[si].name}!${r + 1}:${cc + 1} ${x}` : "")).filter(Boolean)));
  return { bad, errs, out, calc };
}

const FOLLOW: [string, CalcContract, CalcContract[]][] = [
  ["wholeCancer", M(40, 20), [M(30, 20), M(50, 15, { sex: "F" }), M(15, 30), M(65, 10), M(40, 20, { freq: 1 }), M(45, 10, { freq: 4 })]],
  ["whole", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20), M(15, 30)]],
  ["cancer", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20), M(15, 30)]],
  ["twoMajor", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20)]],
  ["hospital", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20)]],
  ["surgery", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20)]],
  ["support", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20)]],
  ["cancerPlan", M(40, 20), [M(30, 10, { sex: "F" }), M(55, 20), M(15, 30)]],
  ["savings", S(40, 10), [S(40, 5), S(40, 15), S(30, 10, { sex: "F" })]],
  // 2차원 계산(발생후 보장 — a^{(생존)} · A0)은 「발생후k」 장의 수식이라 함께 따라온다(calc-xlsx-grid.ts)
  ["livingCancer", M(40, 15, { termYears: 15 }), [M(40, 10, { termYears: 10 }), M(40, 20, { termYears: 20 }), M(30, 15, { sex: "F", termYears: 15 })]],
  ["refillWhole", M(40, 20), [M(50, 15), M(40, 20, { sex: "F" }), M(40, 10), M(40, 20, { freq: 1 }), M(15, 20), M(60, 10)]],
];

describe("엑셀이 「조건」을 따라온다 — 입력 칸만 고쳐 다시 센 값 = 엔진", () => {
  for (const [id, base, edits] of FOLLOW) {
    it(id, () => {
      const spec = sample(id);
      const book = calcBook(spec, calcSheets(spec, base));
      expect(book.stale).toEqual([]);   // 값으로 남은 칸이 없다 — 그래서 무엇을 고쳐도 따라온다
      for (const c of [base, ...edits]) {
        const sheets = edited(book, c);
        const r = diff(spec, sheets, book.names, c);
        expect(JSON.stringify({ c, bad: r.bad.slice(0, 5), errs: r.errs.slice(0, 5) })).toBe(JSON.stringify({ c, bad: [], errs: [] }));
        expect(condText(r.out, sheets, "틀 확인")).toBe(FRAME_OK);
        // 앱 비교 표가 읽는 값도 같고, 계약이 바뀐 것을 알린다
        const wr = workbookResults(r.calc, r.out);
        expect(wr.problems ?? []).toEqual([]);
      }
    }, 120000);
  }
});

/** 보장 표 차례 k(1부터) → 보장 id — calc-xlsx 의 n_k 와 같은 차례 */
const idsOf = (spec: ReturnType<typeof sample>, c: CalcContract) => sheetsByUnit(calcSheets(spec, c)).flatMap((u) => u.sheets.filter((s) => !s.error)).map((s) => s.id);
const MORE: [string, CalcContract, More][] = [
  ["wholeCancer", M(40, 20), { end: { 2: 80 } }],
  ["wholeCancer", M(40, 20), { end: { 1: 80, 2: 100 } }],
  ["wholeCancer", M(50, 15, { sex: "F" }), { end: { 2: 60 } }],
  ["wholeCancer", M(40, 20), { i: 0.04 }],
  ["wholeCancer", M(40, 20), { i: 0.02, iStd: 0.03 }],
  ["cancerPlan", M(40, 20), { end: { 2: 80 }, i: 0.03 }],
  ["twoMajor", M(40, 20), { end: { 1: 100 } }],
  ["support", M(40, 20), { iStd: 0.04 }],
  ["refillWhole", M(40, 20), { end: { 1: 90 } }],
  ["livingCancer", M(40, 15, { termYears: 15 }), { end: { 1: 50 } }],
  ["savings", S(40, 10), { i: 0.03 }],
];

describe("만기 나이 · 이율 · 표준이율을 고쳐도 따라온다 — 그렇게 바꾼 조건의 엔진과 같다", () => {
  for (const [id, c, more] of MORE) {
    it(`${id} ${JSON.stringify(more)}`, () => {
      const spec = sample(id), book = calcBook(spec, calcSheets(spec, c)), ids = idsOf(spec, c);
      const end = Object.fromEntries(Object.entries(more.end ?? {}).map(([k, a]) => [ids[Number(k) - 1], a]));
      const sp = { ...spec, benefits: spec.benefits.map((b) => (end[b.id] !== undefined ? { ...b, endAge: end[b.id] } : b)),
        basis: { ...spec.basis, ...(more.i !== undefined ? { interest: more.i } : {}), ...(more.iStd !== undefined ? { standardInterest: more.iStd } : {}) } };
      const sheets = edited(book, c, more), r = diff(sp, sheets, book.names, c);
      expect(JSON.stringify({ bad: r.bad.slice(0, 5), errs: r.errs.slice(0, 5) })).toBe(JSON.stringify({ bad: [], errs: [] }));
    }, 120000);
  }
});

describe("적립형 「조건」 — 납입기간은 보험기간을 따르는 수식, 보장금액은 기본보험료 × 배수", () => {
  it("savings", () => {
    const spec = sample("savings"), c = S(40, 10), book = calcBook(spec, calcSheets(spec, c));
    const cond = book.sheets[0], pay = at(nameRef(book.names, "pay_years")!), won = at(nameRef(book.names, "S_won")!);
    expect(cond.rows[pay.r]![pay.c]).toMatchObject({ f: "term_years" });
    expect(cond.rows[won.r]![won.c]).toMatchObject({ f: "5*base_premium" });
    const sheets = edited(book, S(40, 15, { basePremium: 200000 })), out = evalBook(sheets, book.names);
    expect([Number(out[0][pay.r][pay.c]), Number(out[0][won.r][won.c])]).toEqual([15, 1000000]);
  });
});

describe("틀 · 수식 모양", () => {
  const spec = sample("wholeCancer"), base = M(40, 20), calc = calcSheets(spec, base);

  it("짧은 틀(이 계약의 n) — 앱 안 비교용, 상품 틀과 같은 결과", () => {
    const long = calcBook(spec, calc), short = calcBook(spec, calc, { frame: "contract" });
    expect([long.T, short.T]).toEqual([96, 71]);
    const a = workbookResults(calc, evalBook(long.sheets, long.names)).values, b = workbookResults(calc, evalBook(short.sheets, short.names)).values;
    expect(b).toEqual(a);
    // 고정 값 — 10만원당 261 · 163, 월 342,500원
    expect([a["b1.G_10만"], a["b2.G_10만"], a["합계.prem"]]).toEqual([261, 163, 342500]);
  });

  it("틀 밖 — 짧은 틀에서 가입나이를 낮추면 알림과 n 칸 #DIV/0!", () => {
    const short = calcBook(spec, calc, { frame: "contract" });
    const sheets = edited(short, M(30, 20)), out = evalBook(sheets, short.names);
    expect(condText(out, sheets, "틀 확인")).toBe(FRAME_OUT);
    const meta = unitMeta(sheets[2])!;
    expect(out[2][meta.rowOf.n - 1][meta.resultCol + 1]).toMatch(/^#DIV\/0/);
  });

  it("쓰는 함수 — 엑셀 2016 · evalBook 이 같게 세는 것만", () => {
    const ALLOWED = new Set(["IF", "IFERROR", "INDEX", "MATCH", "MIN", "MAX", "SUM", "SUMPRODUCT", "ROUND", "ROUNDDOWN"]);
    const used = new Set<string>(), bad: string[] = [];
    for (const id of SAMPLES.map((s) => s.id)) {
      const sp = sample(id), c = id === "savings" ? S(40, 10) : id === "livingCancer" ? M(40, 15, { termYears: 15 }) : base;
      const b = calcBook(sp, calcSheets(sp, c));
      for (const s of b.sheets) for (const row of s.rows) for (const x of row ?? []) {
        if (!x || typeof x !== "object" || !("f" in x)) continue;
        const f = x.f.replace(/"[^"]*"/g, '""').replace(/'[^']*'!/g, "S!");
        for (const m of f.matchAll(/([A-Z][A-Z0-9.]*)\(/g)) used.add(m[1]);
        if (/&|<>|%|\bTRUE\b|\bFALSE\b|\$?[A-Z]+:\$?[A-Z]+\b(?!\$?\d)/.test(f)) bad.push(`${id} ${s.name}: ${x.f.slice(0, 80)}`);
      }
    }
    expect([...used].filter((u) => !ALLOWED.has(u))).toEqual([]);
    expect(bad.slice(0, 5)).toEqual([]);
  }, 120000);
});
