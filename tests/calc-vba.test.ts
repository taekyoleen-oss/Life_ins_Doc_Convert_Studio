import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calcVba, calcXlsm, vbaBytes, vbaNum } from "@/lib/methoddoc/calc-vba";
import { calcSheets, computeSavings, SAVINGS_SCENARIOS, sheetsByUnit, yearRows, type CalcContract, type CalcSheets } from "@/lib/methoddoc/calc";
import { calcBook } from "@/lib/methoddoc/calc-xlsx";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { flatRates, rateTable, type MethodSpec } from "@/lib/methoddoc/spec";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 보험료 계산 → 엑셀 VBA 모듈. 엑셀 없이 확인하려고 VBA 를 VBScript 로 바꿔(형 이름 · 범위 · 수 뒤의 # 를 뗀다)
 * Windows 의 cscript 로 돌리고, 앱(calcSheets)과 같은 10만원당 · 보험료 · N* · PVB · 준비금 · 환급금인지 본다.
 * 「조건」 장을 고친 경우도 — 다른 계약의 값을 PfNum 대역(「조건」 장의 이름 칸)에 넣고 그 계약의 앱 값과 견준다.
 */
const contract: CalcContract = { sex: "M", age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };
const specOf = (yaml: string) => { const sp = yamlToSpec(yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const CSCRIPT = "C:/Windows/System32/cscript.exe";

/** VBA → VBScript: 엑셀 전용(시트 읽기 · 쓰기 · MsgBox)을 빼고 형 · 범위 · # 를 뗀다.
 *  「위험률」 장 대신 LoadRates 가 읽는 열(`PfLoadCol tb_X, "<id> " & sx`)을 같은 값으로 채우고,
 *  「조건」 장 대신 PfNum 이 사전 pfBook(이름 → 값)을 읽는다(없는 이름은 내려받은 값 그대로) */
function toVbs(vba: string, sp: MethodSpec, sex: "M" | "F", book: Record<string, number> = {}): string {
  let s = vba.replace(/\r\n/g, "\n").replace(/^Attribute .*\n/m, "");
  const loads = [...s.matchAll(/PfLoadCol (\w+), "(\S+) " & sx/g)].map((m) => {
    const t = rateTable(flatRates(sp).rates.find((r) => r.id === m[2])!, sex)!;   // 2차원 위험률은 경과마다의 열(qd0 …)로 편다
    return [`ReDim ${m[1]}(${Math.max(...t.ages)})`, ...t.ages.map((a, k) => `${m[1]}(${a}) = ${vbaNum(t.values[k])}`)].join("\n");
  });
  for (const p of ["LifeCalc_Run", "LifeCalc_Write", "PfSheet", "PfName", "PfSame", "PfNum", "PfLoadCol", "LoadRates"]) s = s.replace(new RegExp(`(Public|Private) (Sub|Function) ${p}\\b[\\s\\S]*?\\nEnd (Sub|Function)\\n`), "");
  s += `Function PfNum(nm, d)\nIf pfBook.Exists(nm) Then PfNum = pfBook(nm) Else PfNum = d\nEnd Function\nSub LoadRates()\n${loads.join("\n")}\nEnd Sub\n`;
  s += `Dim pfBook\nSet pfBook = CreateObject("Scripting.Dictionary")\n${Object.entries(book).map(([k, v]) => `pfBook.Add "${k}", ${vbaNum(v)}`).join("\n")}\n`;
  return s.replace(/ As (Double|Long|Variant|String|Boolean|Integer|Worksheet)\b/g, "")
    .replace(/(\(|, )[01] To /g, "$1")
    .replace(/^(\s*)Next \w+$/gm, "$1Next")
    .replace(/(\d)#/g, "$1");
}

/** VBScript 를 돌려 줄마다 낱말 목록으로. cscript 는 실행 중 오류에도 0 으로 끝날 수 있어 글(stdout · stderr)도 돌려준다 */
function runVbs(code: string): { rows: string[][]; log: string } {
  const dir = mkdtempSync(join(tmpdir(), "calc-vba-"));
  const file = join(dir, "calc.vbs");
  writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(code.replace(/\n/g, "\r\n"), "utf16le")]));
  const r = spawnSync(CSCRIPT, ["//nologo", file]);
  const dec = (b: Buffer) => new TextDecoder("euc-kr").decode(b ?? Buffer.alloc(0));
  const out = dec(r.stdout), log = `${out}\n${dec(r.stderr)}`;
  return { rows: out.split(/\r?\n/).filter(Boolean).map((l) => l.split(" ")), log };
}

const DRIVE_SAV = `LifeCalc_Compute\nDim i, t\nFor i = 1 To PF_K\nFor t = 0 To rsN(i)\nWScript.Echo "W " & i & " " & t & " " & PfRoundHU(rsW(i, t) * base_premium, 0)\nNext\nNext\n`;
const DRIVE = `LifeCalc_Compute\nDim i, t\nFor i = 1 To PF_K\nWScript.Echo "R " & i & " " & rsPer100k(i) & " " & rsPrem(i) & " " & rsNstar(i) & " " & rsPVB(i) & " " & rsN(i)\nFor t = 0 To rsN(i)\nWScript.Echo "V " & i & " " & t & " " & rsV(i, t) & " " & rsW(i, t)\nNext\nNext\n`;

/** VBA 가 낸 값이 계약 c 의 앱 값(calc)과 같은지. base — VBA 를 내려받은 계산(Calc_i 의 차례) */
function sameAsApp(sp: MethodSpec, c: CalcContract, base: CalcSheets, calc: CalcSheets, rows: string[][], log: string, what: string) {
  const close = (a: number, b: number, tol: number, m: string) => expect(Math.abs(a - b), `${what} ${m}: ${a} vs ${b}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
  if (sp.savings) {
    SAVINGS_SCENARIOS.forEach((sc, k) => {
      const got = rows.filter((x) => x[0] === "W" && Number(x[1]) === k + 1).map((x) => Number(x[3]));
      expect(got, `${what} ${sc.id}\n${log}`).toEqual(computeSavings(sp, c, sc.id).rows.map((x) => x.w));
    });
    return;
  }
  base.sheets.filter((s) => !s.error).forEach((b, k) => {
    const s = calc.sheets.find((x) => x.id === b.id && !x.error)!;
    const row = rows.find((x) => x[0] === "R" && Number(x[1]) === k + 1);
    expect(row, `${what} ${b.name} 결과 줄이 없다 — 실행 중 오류\n${log}`).toBeDefined();
    expect(Number(row![2]), `${what} ${s.name} 10만원당`).toBe(s.per100k);
    expect(Number(row![3]), `${what} ${s.name} 보험료`).toBe(s.premium);
    close(Number(row![4]), s.scalars.find((x) => x.sym === "N*")!.value, 1e-12, `${s.name} N*`);
    close(Number(row![5]), s.scalars.find((x) => x.sym === "PVB")!.value, 1e-12, `${s.name} PVB`);
    expect(Number(row![6]), `${what} ${s.name} n`).toBe(s.n);
    const V = s.cols.find((c) => c.sym === "V"), W = s.cols.find((c) => c.sym === "W");
    const ys = rows.filter((x) => x[0] === "V" && Number(x[1]) === k + 1);
    expect(ys.length, `${what} ${s.name} 해마다 줄`).toBe(s.n + 1);
    for (const x of ys) {
      if (V) close(Number(x[3]), V.values[Number(x[2])], 1e-9, `${s.name} V_${x[2]}`);
      if (W) close(Number(x[4]), W.values[Number(x[2])], 1e-9, `${s.name} W_${x[2]}`);
    }
  });
}

/** 「조건」 장을 계약 c 로 고쳤을 때 그 장의 이름 칸 값 — 엑셀 수식이 낼 값(n_k · m_k · alphaP_k 는 c 의 앱 계산에서) */
function bookOf(sp: MethodSpec, base: CalcSheets, c: CalcContract): { calc: CalcSheets; book: Record<string, number> } {
  const calc = calcSheets(sp, c);
  const names = new Set(calcBook(sp, base).names.filter((x) => x.local === undefined).map((x) => x.name));
  const ok = (s: CalcSheets) => sheetsByUnit({ ...s, sheets: s.sheets.filter((x) => !x.error) }).flatMap((u) => u.sheets);
  const book: Record<string, number> = { x_age: c.age, sex_col: c.sex === "F" ? 2 : 1, pay_years: c.payYears, k_freq: c.freq, sum_assured: c.sumAssured ?? 1e8 };
  if (c.basePremium !== undefined) book.base_premium = c.basePremium;
  const first = ok(calc)[0];
  for (const it of first?.inputs ?? []) if (it.name && !it.perBenefit && typeof it.value === "number" && !(it.name in book)) book[it.name] = it.value;
  if (first) book.term_years = first.n;
  ok(base).forEach((b, j) => {
    const s = ok(calc).find((x) => x.id === b.id);
    if (!s) return;
    book[`n_${j + 1}`] = s.n; book[`m_${j + 1}`] = s.m;
    const ap = s.inputs.find((x) => x.name === "alphaP")?.value;
    if (typeof ap === "number") book[`alphaP_${j + 1}`] = ap;
  });
  return { calc, book: Object.fromEntries(Object.entries(book).filter(([k]) => names.has(k))) };
}

describe("보험료 계산 → VBA", () => {
  const spec = specOf(SAMPLES.find((s) => s.id === "wholeCancer")!.yaml);
  const { text, warnings } = calcVba(spec, contract);

  it("모듈 모양 — 머리 · Option Explicit · 단계 구역 · 줄 길이 · 옮기지 못한 기호 없음", () => {
    expect(warnings).toEqual([]);
    expect(text.startsWith('Attribute VB_Name = "LifeCalc"\r\n')).toBe(true);
    expect(text).toContain("\r\nOption Explicit\r\n");
    expect(text).toContain("Public Sub LifeCalc_Run()");
    expect(text).toContain("' === S01 유지자 ===");
    expect(text).toContain("' === M07 순보험료·영업보험료 ===");
    expect(text).toMatch(/s_l_1\(t \+ 1\) = \(s_l_1\(t\) \* \(1# - s_Q_1\(t\)\)\)/);   // l_{x+t+1} = l_{x+t} × ( 1 − Q_{x+t} )
    expect(text).toContain("Private Function PfRoundHU(");
    // 위험률은 「위험률」 장에서 한 번 읽어 모든 보장이 함께 쓴다 — 코드에 값을 적지 않는다
    expect(text).not.toMatch(/LoadRate_|tb_\w+\(\d+\) = /);
    expect(text.match(/^ {4}LoadRates\r?$/gm)?.length).toBe(1);
    expect(text).toMatch(/PfLoadCol tb_\w+, "\w+ " & sx/);
    expect(text.split("\r\n").every((l) => l.length < 1023)).toBe(true);
    expect(text).not.toMatch(/[—–−═]/);
    // n · m · α_P 는 「조건」 장의 담보별 칸에서 · 틀 T 를 넘으면 멈춘다 · 표준이율 값은 다시 계산한다(값으로 박지 않는다)
    expect(text).toContain('n_term = PfNum("n_1", 71#)');
    expect(text).toContain('m_pay = PfNum("m_2", 20#)');
    expect(text).toContain('alpha_P = PfNum("alphaP_1", 1#)');
    expect(text).toMatch(/Const PF_NMAX As Long = 96\b/);   // 상품 틀(가장 어린 가입나이의 종신) — calcBook 의 T 와 같다
    expect(text).toContain("If n_term > PF_NMAX Then Err.Raise");
    expect(text).toContain("i_rate = i_std: v_disc = 1# / (1# + i_rate)");
    expect(text).not.toMatch(/^\s*s_V_\w*\(\d+\) = |k_alpha\w* = [\d.]+ {3}' 앱이 계산한 값/m);
  });

  it("글자 — CP949 로 쓰고 되읽으면 같다 · 15자리가 넘는 수는 둘로 나눠 적는다", () => {
    expect(new TextDecoder("euc-kr").decode(vbaBytes(text))).toBe(text);
    expect(vbaNum(3)).toBe("3#");
    expect(vbaNum(0.0325)).toBe("0.0325");
    const v = 1 / 1.0325, s = vbaNum(v);
    expect(eval(s.replace(/E/g, "e"))).toBe(v);
  });

  it("보험료 산출 창의 연도별 값 — 보장마다 1원당 값 × 보장금액의 합(그래프 · 표)", () => {
    const calc = calcSheets(spec, contract), rows = yearRows(calc);
    expect(rows.length).toBe(Math.max(...calc.sheets.map((s) => s.n)) + 1);
    const t = 10, sum = (sym: string) => calc.sheets.reduce((a, s) => a + (s.cols.find((c) => c.sym === sym)?.values[t] ?? 0) * s.amount, 0);
    expect(rows[t]).toEqual({ t, age: 50, paid: sum("납입누계"), reserve: sum("V"), surrender: sum("W") });
    expect(rows[t].paid).toBeGreaterThan(rows[t].surrender);
    expect(rows.every((r, k) => k === 0 || r.paid >= rows[k - 1].paid)).toBe(true);   // 암 진단(100세)이 먼저 끝나도 납입누계는 줄지 않는다
  });

  it("내려받기 .xlsm — VBA 프로젝트가 든 매크로 통합 문서", () => {
    const { bytes, warnings } = calcXlsm(spec, contract);
    expect(warnings).toEqual([]);
    const txt = new TextDecoder("latin1").decode(bytes);
    expect(txt).toContain("xl/vbaProject.bin");
    expect(txt).toContain("macroEnabled");
  });

  it.skipIf(!existsSync(CSCRIPT)).each(SAMPLES.map((s) => [s.id, s.yaml] as const))("샘플 %s: VBA(VBScript 로)를 돌린 값이 앱과 같다", (_id, yaml) => {
    const sp = specOf(yaml);
    const calc = calcSheets(sp, contract);
    const vba = calcVba(sp, contract, calc);
    expect(vba.warnings).toEqual([]);
    const { rows, log } = runVbs(`${toVbs(vba.text, sp, contract.sex ?? "M")}\n${sp.savings ? DRIVE_SAV : DRIVE}`);
    sameAsApp(sp, contract, calc, calc, rows, log, "내려받은 계약");
  }, 60_000);

  /** 샘플마다 내려받는 기준 계약(생활비암 15년 만기 · 적립형 10년 월 30만원)과 「조건」 장에서 바꿔 볼 계약 */
  const BASE: Record<string, CalcContract> = { livingCancer: { ...contract, payYears: 15 }, savings: { ...contract, payYears: 10, basePremium: 300000 } };
  const variants = (b: CalcContract): [string, CalcContract][] => [
    ["나이 50", { ...b, age: 50 }], ["나이 30", { ...b, age: 30 }], [`납입 ${b.payYears === 10 ? 15 : 10}년`, { ...b, payYears: b.payYears === 10 ? 15 : 10 }], ["여자", { ...b, sex: "F" }],
  ];
  it.skipIf(!existsSync(CSCRIPT)).each(SAMPLES.map((s) => [s.id, s.yaml] as const))("샘플 %s: 「조건」 장을 다른 계약으로 고치면 VBA 가 그 계약의 앱 값을 낸다", (id, yaml) => {
    const sp = specOf(yaml), b = BASE[id] ?? contract;
    const base = calcSheets(sp, b);
    const { T } = calcBook(sp, base);
    const vba = calcVba(sp, b, base, { T });
    expect(vba.warnings).toEqual([]);
    for (const [what, c] of variants(b)) {
      const { calc, book } = bookOf(sp, base, c);
      if (calc.sheets.some((x) => x.error) || Math.max(...calc.sheets.map((x) => x.n)) > T) continue;   // 가입 조건 밖 · 틀 밖의 계약은 견주지 않는다
      const { rows, log } = runVbs(`${toVbs(vba.text, sp, c.sex ?? "M", book)}\n${sp.savings ? DRIVE_SAV : DRIVE}`);
      sameAsApp(sp, c, base, calc, rows, log, `${id} ${what}`);
    }
  }, 120_000);

  it.skipIf(!existsSync(CSCRIPT))("보장기간이 파일의 틀을 넘으면 멈추고 알린다", () => {
    const calc = calcSheets(spec, contract);
    const vba = calcVba(spec, contract, calc, { T: 80 });
    const { rows, log } = runVbs(`${toVbs(vba.text, spec, "M", { n_1: 85 })}\n${DRIVE}`);
    expect(rows.some((x) => x[0] === "R"), log).toBe(false);
    expect(log).toContain("틀(80년)을 넘습니다");
  }, 60_000);
});
