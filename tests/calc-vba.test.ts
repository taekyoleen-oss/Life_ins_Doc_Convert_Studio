import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calcVba, calcXlsm, vbaBytes, vbaNum } from "@/lib/methoddoc/calc-vba";
import { calcSheets, computeSavings, SAVINGS_SCENARIOS, yearRows } from "@/lib/methoddoc/calc";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { flatRates, rateTable, type MethodSpec } from "@/lib/methoddoc/spec";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 보험료 계산 → 엑셀 VBA 모듈. 엑셀 없이 확인하려고 VBA 를 VBScript 로 바꿔(형 이름 · 범위 · 수 뒤의 # 를 뗀다)
 * Windows 의 cscript 로 돌리고, 앱(calcSheets)과 같은 10만원당 · 보험료 · N* · PVB · 준비금인지 본다.
 */
const contract = { sex: "M" as const, age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };
const specOf = (yaml: string) => { const sp = yamlToSpec(yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const CSCRIPT = "C:/Windows/System32/cscript.exe";

/** VBA → VBScript: 엑셀 전용(시트 읽기 · 쓰기 · MsgBox)을 빼고 형 · 범위 · # 를 뗀다.
 *  「위험률」 장 대신 LoadRates 가 읽는 열(`PfLoadCol tb_X, "<id> " & sx`)을 같은 값으로 채운다 */
function toVbs(vba: string, sp: MethodSpec): string {
  let s = vba.replace(/\r\n/g, "\n").replace(/^Attribute .*\n/m, "");
  const loads = [...s.matchAll(/PfLoadCol (\w+), "(\S+) " & sx/g)].map((m) => {
    const t = rateTable(flatRates(sp).rates.find((r) => r.id === m[2])!, contract.sex)!;   // 2차원 위험률은 경과마다의 열(qd0 …)로 편다
    return [`ReDim ${m[1]}(${Math.max(...t.ages)})`, ...t.ages.map((a, k) => `${m[1]}(${a}) = ${vbaNum(t.values[k])}`)].join("\n");
  });
  for (const p of ["LifeCalc_Run", "LifeCalc_Write", "PfSheet", "PfName", "PfSame", "PfReadBook", "PfNum", "PfLoadCol", "LoadRates"]) s = s.replace(new RegExp(`(Public|Private) (Sub|Function) ${p}\\b[\\s\\S]*?\\nEnd (Sub|Function)\\n`), "");
  s += `Sub PfReadBook()\nEnd Sub\nSub LoadRates()\n${loads.join("\n")}\nEnd Sub\n`;   // 엑셀 장을 읽는 부분 — VBScript 에는 장이 없다
  return s.replace(/ As (Double|Long|Variant|String|Boolean|Integer|Worksheet)\b/g, "")
    .replace(/(\(|, )[01] To /g, "$1")
    .replace(/^(\s*)Next \w+$/gm, "$1Next")
    .replace(/(\d)#/g, "$1");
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
    const sheets = calc.sheets.filter((s) => !s.error);
    const drive = sp.savings
      ? `LifeCalc_Compute\nDim i, t\nFor i = 1 To PF_K\nFor t = 0 To rsN(i)\nWScript.Echo "W " & i & " " & t & " " & PfRoundHU(rsW(i, t) * base_premium, 0)\nNext\nNext\n`
      : `LifeCalc_Compute\nDim i, t\nFor i = 1 To PF_K\nWScript.Echo "R " & i & " " & rsPer100k(i) & " " & rsPrem(i) & " " & rsNstar(i) & " " & rsPVB(i)\nFor t = 0 To rsN(i)\nWScript.Echo "V " & i & " " & t & " " & rsV(i, t)\nNext\nNext\n`;
    const dir = mkdtempSync(join(tmpdir(), "calc-vba-"));
    const file = join(dir, "calc.vbs");
    writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${toVbs(vba.text, sp)}\n${drive}`.replace(/\n/g, "\r\n"), "utf16le")]));
    const r = spawnSync(CSCRIPT, ["//nologo", file], { encoding: "utf8" });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const rows = r.stdout.split(/\r?\n/).filter(Boolean).map((l) => l.split(" "));
    const close = (a: number, b: number, tol: number) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThanOrEqual(tol * Math.max(1, Math.abs(b)));
    if (sp.savings) {
      SAVINGS_SCENARIOS.forEach((sc, k) => {
        const got = rows.filter((x) => x[0] === "W" && Number(x[1]) === k + 1).map((x) => Number(x[3]));
        expect(got, sc.id).toEqual(computeSavings(sp, contract, sc.id).rows.map((x) => x.w));
      });
      return;
    }
    sheets.forEach((s, k) => {
      const row = rows.find((x) => x[0] === "R" && Number(x[1]) === k + 1)!;
      expect(Number(row[2]), `${s.name} 10만원당`).toBe(s.per100k);
      expect(Number(row[3]), `${s.name} 보험료`).toBe(s.premium);
      close(Number(row[4]), s.scalars.find((x) => x.sym === "N*")!.value, 1e-12);
      close(Number(row[5]), s.scalars.find((x) => x.sym === "PVB")!.value, 1e-12);
      const V = s.cols.find((c) => c.sym === "V");
      if (V) for (const x of rows.filter((x) => x[0] === "V" && Number(x[1]) === k + 1)) close(Number(x[3]), V.values[Number(x[2])], 1e-9);
    });
  }, 60_000);
});
