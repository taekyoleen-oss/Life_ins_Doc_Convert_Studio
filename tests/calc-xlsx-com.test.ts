// 실제 Excel(COM) 확인용 — .xlsm 과 「고칠 칸 · 그 계약의 엔진 기대값 · evalBook 값」 JSON · 작업 목록을 .xlcom/ 에 쓴다.
// XLSX_COM=1 일 때만 돈다 — 차례는 scripts/check-calc-xlsx-follow.ps1 머리말.
import { it } from "vitest";
import { writeFileSync, mkdirSync } from "node:fs";
import { calcSheets, sheetsByUnit, type CalcContract } from "@/lib/methoddoc/calc";
import { calcBook, unitMeta } from "@/lib/methoddoc/calc-xlsx";
import { calcXlsm } from "@/lib/methoddoc/calc-vba";
import { evalBook } from "@/lib/methoddoc/xlsx-eval";
import type { XCell, XName, XSheet } from "@/lib/methoddoc/xlsx";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

const OUT = ".xlcom";
const sample = (id: string) => { const sp = yamlToSpec(SAMPLES.find((s) => s.id === id)!.yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const M = (age: number, payYears: number, more: Partial<CalcContract> = {}): CalcContract => ({ sex: "M", age, payYears, freq: 12, sumAssured: 1e8, ...more });
const S = (age: number, payYears: number, more: Partial<CalcContract> = {}) => M(age, payYears, { basePremium: 300000, termYears: payYears, ...more });
type More = { end?: Record<number, number>; i?: number; iStd?: number };

const colIndex = (L: string) => [...L].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const at = (ref: string) => { const m = /^\$?([A-Z]+)\$?(\d+)$/.exec(ref)!; return { c: colIndex(m[1]), r: Number(m[2]) - 1 }; };
const isF = (x: XCell | undefined) => typeof x === "object" && x !== null && "f" in x;

/** 「조건」 장에 써넣을 칸 목록 (장 · A1 · 값) — tests/calc-xlsx-follow.test.ts edited() 와 같은 칸 */
function editsFor(book: { sheets: XSheet[]; names: XName[] }, c: CalcContract, more: More) {
  const cond = book.sheets[0], E: { sheet: string; ref: string; value: number | string }[] = [];
  const nm = (n: string) => book.names.find((x) => x.name === n);
  const put = (x: XName | undefined, v: number | string) => { if (x) E.push({ sheet: x.sheet, ref: x.ref.replace(/\$/g, ""), value: v }); };
  put(nm("x_age"), c.age);
  const sc = at(nm("sex_col")!.ref), sexIn = /IF\(\$?([A-Z]+)\$?(\d+)=/.exec((cond.rows[sc.r]![sc.c] as { f: string }).f)!;
  E.push({ sheet: cond.name, ref: `${sexIn[1]}${sexIn[2]}`, value: c.sex === "F" ? "여" : "남" });
  put(nm("k_freq"), c.freq);
  const py = nm("pay_years")!;
  if (!isF(cond.rows[at(py.ref).r]?.[at(py.ref).c])) put(py, c.payYears);
  if (c.basePremium !== undefined) put(nm("base_premium"), c.basePremium);
  for (const [n, v] of [["i_rate", more.i], ["i_std", more.iStd]] as const) if (v !== undefined) for (const x of book.names.filter((y) => y.name === n)) put(x, v);
  if (more.end) {
    const head = cond.rows.findIndex((row) => row?.some((x) => typeof x === "object" && x !== null && "s" in x && x.s.startsWith("만기 나이")));
    const col = cond.rows[head]!.findIndex((x) => typeof x === "object" && x !== null && "s" in x && x.s.startsWith("만기 나이"));
    for (const [k, age] of Object.entries(more.end)) E.push({ sheet: cond.name, ref: `${String.fromCharCode(65 + col)}${at(nm(`n_${k}`)!.ref).r + 1}`, value: age });
  }
  put(nm("term_years"), c.termYears ?? c.payYears);
  return E;
}
function applyEdits(book: { sheets: XSheet[] }, E: ReturnType<typeof editsFor>): XSheet[] {
  return book.sheets.map((s) => {
    const mine = E.filter((e) => e.sheet === s.name);
    if (!mine.length) return s;
    const t = { ...s, rows: s.rows.map((r) => (r ? [...r] : r)) };
    for (const e of mine) { const { c, r } = at(e.ref); (t.rows[r] ??= [])[c] = e.value; }
    return t;
  });
}

type Case = [string, CalcContract, More?, string?];
const BASE: Record<string, CalcContract> = { wholeCancer: M(40, 20), whole: M(40, 20), cancerPlan: M(40, 20), cancer: M(40, 20), livingCancer: M(40, 15, { termYears: 15 }), refillWhole: M(40, 20), savings: S(40, 10) };
const CASES: Record<string, Case[]> = {
  wholeCancer: [["50세 여 15년납", M(50, 15, { sex: "F" })], ["30세 연납", M(30, 20, { freq: 1 })], ["45세 10년납 3개월납", M(45, 10, { freq: 4 })], ["암 만기 80 · i 2% · i_std 3%", M(40, 20), { end: { 2: 80 }, i: 0.02, iStd: 0.03 }]],
  whole: [["30세 여 10년납", M(30, 10, { sex: "F" })], ["55세 20년납 i 4%", M(55, 20), { i: 0.04 }], ["15세 30년납 연납", M(15, 30, { freq: 1 })]],
  cancerPlan: [["30세 여 10년납", M(30, 10, { sex: "F" })], ["55세 20년납", M(55, 20)], ["특약 만기 80 · i 3%", M(40, 20), { end: { 2: 80 }, i: 0.03 }]],
  cancer: [["30세 여 10년납", M(30, 10, { sex: "F" })], ["55세 연납", M(55, 20, { freq: 1 })], ["15세 30년납", M(15, 30)]],
  livingCancer: [["10년 만기", M(40, 10, { termYears: 10 })], ["30세 여 20년 만기", M(30, 20, { sex: "F", termYears: 20 })], ["50세 15년 i 3%", M(50, 15, { termYears: 15 }), { i: 0.03 }], ["연납 · 만기 50", M(40, 15, { termYears: 15, freq: 1 }), { end: { 1: 50 } }]],
  refillWhole: [["50세 15년납", M(50, 15)], ["여 40세", M(40, 20, { sex: "F" })], ["30세 여 10년납 i 3%", M(30, 10, { sex: "F" }), { i: 0.03 }], ["60세 10년납 연납", M(60, 10, { freq: 1 })], ["만기 90", M(40, 20), { end: { 1: 90 } }]],
  savings: [["5년", S(40, 5)], ["30세 여 15년 20만원", S(30, 15, { sex: "F", basePremium: 200000 })], ["i 3%", S(40, 10), { i: 0.03 }]],
};
const FRAME_OUT_CASE: Record<string, CalcContract> = { wholeCancer: M(5, 20), refillWhole: M(5, 20), livingCancer: M(40, 25, { termYears: 25 }) };

it.skipIf(!process.env.XLSX_COM)("make", () => {
  mkdirSync(OUT, { recursive: true });
  const manifest: unknown[] = [], jobs: string[] = [];
  for (const [id, base] of Object.entries(BASE)) {
    const spec = sample(id), calc0 = calcSheets(spec, base);
    const { bytes } = calcXlsm(spec, base, calc0);
    const file = `${OUT}/${id}.xlsm`;
    writeFileSync(file, bytes);
    const book = calcBook(spec, calc0);
    const all: Case[] = [["내려받은 그대로", base], ...CASES[id]];
    const cases = all.map(([label, c, more = {}]) => {
      const ids = sheetsByUnit(calcSheets(spec, c)).flatMap((u) => u.sheets.filter((s) => !s.error)).map((s) => s.id);
      const end = Object.fromEntries(Object.entries(more.end ?? {}).map(([k, a]) => [ids[Number(k) - 1], a]));
      const sp = { ...spec, benefits: spec.benefits.map((b) => (end[b.id] !== undefined ? { ...b, endAge: end[b.id] } : b)),
        basis: { ...spec.basis, ...(more.i !== undefined ? { interest: more.i } : {}), ...(more.iStd !== undefined ? { standardInterest: more.iStd } : {}) } };
      const E = editsFor(book, c, more), sheets = applyEdits(book, E), out = evalBook(sheets, book.names), calc = calcSheets(sp, c);
      const units = sheetsByUnit(calc).map((u) => u.sheets.filter((s) => !s.error)).filter((x) => x.length);
      const checks: unknown[] = [], vba: unknown[] = [];
      units.forEach((ss, ui) => {
        const si = 2 + ui, meta = unitMeta(sheets[si])!;
        ss.forEach((s, bi) => {
          const vc = meta.resultCol + 1 + bi;
          const eng = (k: string) => (k === "n" ? s.n : k === "m" ? s.m : k === "prem" ? s.premium : k === "S_amt" ? s.amount : k === "S_mult" ? s.multiple : k === "G_10만" ? s.per100k : k === "α_P" ? undefined : s.scalars.find((x) => x.sym === k)?.value);
          for (const [k, row] of Object.entries(meta.rowOf)) {
            const e = eng(k);
            if (e === undefined || !Number.isFinite(e)) continue;
            checks.push({ sheet: sheets[si].name, r: row, c: vc + 1, want: e, ev: out[si][row - 1]?.[vc] ?? "", key: `${s.name}·${k}` });
          }
          for (const [sym, col] of Object.entries(meta.cols[bi])) {
            const ec = s.cols.find((x) => x.sym === sym);
            if (!ec || ec.kind !== "series") continue;
            for (let t = 0; t <= s.n; t++) {
              if (t === s.n && /^C/.test(sym)) continue;
              checks.push({ sheet: sheets[si].name, r: 3 + t, c: col + 1, want: ec.values[t] ?? 0, ev: out[si][2 + t]?.[col] ?? "", key: `${s.name}·${sym}` });
            }
          }
          const ser = (sym: string) => s.cols.find((x) => x.sym === sym)?.values.slice(0, s.n + 1);
          const sc = (sym: string) => s.scalars.find((x) => x.sym === sym)?.value;
          vba.push({ name: s.name, n: s.n, Nstar: sc("N*"), PVB: sc("PVB"), P: sc("P"), per100k: s.per100k, prem: s.premium, mult: s.savings ? c.basePremium : s.amount, V: ser("V"), W: ser("W") });
        });
      });
      return { label, contract: c, more, edits: E, checks, vba, savings: !!spec.savings };
    });
    // 틀 밖
    let frameOut: unknown = null;
    if (FRAME_OUT_CASE[id]) {
      const c = FRAME_OUT_CASE[id], E = editsFor(book, c, {}), sheets = applyEdits(book, E), out = evalBook(sheets, book.names);
      const meta = unitMeta(sheets[2])!;
      const fr = sheets[0].rows.findIndex((row) => { const x = row?.[0]; return typeof x === "object" && x !== null && "s" in x && x.s.startsWith("틀 확인"); });
      frameOut = { contract: c, edits: E, frameCell: { r: fr + 1, c: 2 }, evFrame: out[0][fr]?.[1], resultSheet: sheets[2].name, resultCol: meta.resultCol + 2, rows: Object.values(meta.rowOf),
        evResults: Object.values(meta.rowOf).map((r) => out[2][r - 1]?.[meta.resultCol + 1]) };
    }
    manifest.push({ id, file, T: book.T, bytes: bytes.length, cases, frameOut });
    const job = (name: string, E: ReturnType<typeof editsFor>) => E.map((e) => [file, `${id}#${name}`, e.sheet, e.ref, typeof e.value === "number" ? "n" : "s", e.value].join(String.fromCharCode(9)));
    jobs.push(...cases.flatMap((c, i) => job(String(i), c.edits)));
    if (FRAME_OUT_CASE[id]) jobs.push(...job("frame", editsFor(book, FRAME_OUT_CASE[id], {})));
  }
  writeFileSync(`${OUT}/manifest.json`, JSON.stringify(manifest));
  writeFileSync(`${OUT}/jobs.tsv`, jobs.join(String.fromCharCode(10)));
}, 600000);
