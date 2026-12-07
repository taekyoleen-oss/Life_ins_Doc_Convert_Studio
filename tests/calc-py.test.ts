import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { calcPython, pyName, pythonBundle, pythonScript, toPython } from "@/lib/methoddoc/calc-py";
import { unzip } from "@/lib/methoddoc/extract";
import { calcSheets, computeSavings, computeSpec, parseEquation, SAVINGS_SCENARIOS, type CalcContract } from "@/lib/methoddoc/calc";
import type { MethodSpec } from "@/lib/methoddoc/spec";
import { jsonToSpec, yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

/**
 * 보험료 계산 → 파이썬 셀. 산출방법서의 식을 그대로 옮긴 코드라, 파이썬이 돌려 낸 값이 앱의 값과 같아야 한다.
 * 이 PC 에 python 이 있으면 실제로 돌려 본다(없으면 코드 모양만).
 */
const spec = jsonToSpec(readFileSync("samples/09_종신보험(암진단포함)_MethodSpec.json", "utf8"));
const contract = { sex: "M" as const, age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };
const cells = calcPython(spec, contract);
const script = pythonScript(cells);
const py = (() => { const r = spawnSync("python", ["--version"], { encoding: "utf8" }); return r.status === 0 ? "python" : null; })();

describe("보험료 계산 → 파이썬", () => {
  it("기호 → 파이썬 이름 · 식 → 파이썬 식", () => {
    expect(["l′", "N*", "G_10만", "W^{표준}", "α_S", "q^{(1)}", "환급률"].map(pyName)).toEqual(["lp", "Nstar", "G_100k", "W_std", "alpha_S", "q_1", "refund_rate"]);
    const c = { series: new Set(["l", "Q", "D"]), scalars: new Set<string>(), known: new Set<string>() };
    expect(toPython(parseEquation("l_{x+t+1} = l_{x+t} × ( 1 − Q_{x+t} )").expr, c)).toBe("(l[t]*(1-Q[t]))");
    expect(toPython(parseEquation("N_{x+t} = Σ_{u≥t} D_{x+u}").expr, c)).toBe("sum(D[u] for u in range(t, n + 1))");
    expect(toPython(parseEquation("S_t = if( t = 0, 1 − 3/12, 1 )").expr, c)).toBe("(1 if (1 if t == 0 else 0) else 1)".replace("(1 if (1 if t == 0 else 0) else 1)", "((1-div(3, 12)) if (1 if t == 0 else 0) else 1)"));
    expect(toPython(parseEquation("G₁ = round₆( G )").expr, c)).toBe("rnd(G, 6)");
  });

  it("셀 — 계약·기초율 · 위험률 표 · 담보마다 조건/유지자/보험금/보장/납입기수/보험료/준비금 · 합계, 셀마다 모듈 id 와 머리 주석", () => {
    expect(cells.every((c) => c.module && c.code.includes("#   하는 일    :") && c.code.includes("#   산출방법서 :"))).toBe(true);
    expect(new Set(cells.map((c) => c.module)).size).toBe(cells.length);
    expect(script).toContain("# ▶ l_1 — 유지자수 lx(1)");
    expect(script).toContain('print("COMPARE", json.dumps(compare, ensure_ascii=False))');
    expect(cells.map((c) => c.title)).toEqual([
      "계약·기초율", "위험률 표",
      "담보 1. 사망·80% 이상 장해 — 조건과 위험률 계열", "담보 1. 사망·80% 이상 장해 — 유지자", "담보 1. 사망·80% 이상 장해 — 보험금", "담보 1. 사망·80% 이상 장해 — 보장 (보험금의 현가)", "담보 1. 사망·80% 이상 장해 — 납입기수", "담보 1. 사망·80% 이상 장해 — 보험료", "담보 1. 사망·80% 이상 장해 — 책임준비금·해지환급금",
      "담보 2. 암 진단 — 조건과 위험률 계열", "담보 2. 암 진단 — 유지자", "담보 2. 암 진단 — 보험금", "담보 2. 암 진단 — 보장 (보험금의 현가)", "담보 2. 암 진단 — 납입기수", "담보 2. 암 진단 — 보험료", "담보 2. 암 진단 — 책임준비금·해지환급금",
      "합계",
    ]);
    expect(script).toContain("# l^{(1)}_{x+t+1} = l^{(1)}_{x+t} × ( 1 − Q^{(1)}_{x+t} )");
    expect(script).toContain("l_1[t + 1] = (l_1[t]*(1-Q_1[t]))");
    expect(script).toContain("l[t] = l_1[t]");     // 보험금은 앞의 유지자 lx 를 가져다 쓴다
    expect(script).toContain("Nstar = ");
    expect(script).toContain("G1 = rnd(G, 6)");
    expect(script).toContain("def rnd(x, d=0):");     // .5 는 올린다 — 파이썬 round() 는 짝수로 간다
    expect(script).toContain("# V_t = [ M_{x+t}");
    expect(script).toContain('"사망률": {0: ');
  });

  it.skipIf(!py)("파이썬으로 실제로 돌리면 앱과 같은 10만원당·담보 보험료", () => {
    const dir = mkdtempSync(join(tmpdir(), "calc-py-"));
    const file = join(dir, "calc.py");
    writeFileSync(file, script);
    const r = spawnSync(py!, [file], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    expect(r.status, r.stderr).toBe(0);
    const line = r.stdout.split("\n").find((l) => l.startsWith("RESULT "));
    expect(line).toBeDefined();
    const got = JSON.parse(line!.slice(7)) as { name: string; per100k: number; premium: number }[];
    const want = computeSpec(spec, contract);
    expect(got.map((g) => [g.name, g.per100k, g.premium])).toEqual(want.benefits.map((b) => [b.name, b.per100k, b.premium]));
    // 준비금도 찍힌다
    expect(r.stdout).toContain("t, V(10만원당), W(10만원당), 환급률");
  }, 60000);

  // 파이썬 내려받기(.zip) — 스크립트가 같은 폴더의 조건.csv · 위험률.csv 를 읽는다. 조건.csv 의 성별을 바꾸면 여자 보험료가 나온다
  it.skipIf(!py)("파이썬 묶음 — 조건.csv · 위험률.csv 를 읽고, 성별을 바꾸면 그 보험료", async () => {
    const files = await unzip(pythonBundle(spec, contract, "종신"));
    expect([...files.keys()].sort()).toEqual(["읽어보기.txt", "위험률.csv", "조건.csv", "종신_일괄산출.py"].sort());
    const dir = mkdtempSync(join(tmpdir(), "calc-pyz-"));
    for (const [nm, b] of files) writeFileSync(join(dir, nm), b);
    const cond = new TextDecoder().decode(files.get("조건.csv")!);
    expect(cond).toContain("x,40,가입나이");
    expect(new TextDecoder().decode(files.get("위험률.csv")!)).toContain("사망률 (남),사망률 (여)");
    const run = () => {
      const r = spawnSync(py!, [join(dir, "종신_일괄산출.py")], { encoding: "utf8", cwd: tmpdir(), env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
      expect(r.status, r.stderr).toBe(0);
      return (JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7)) as { per100k: number; premium: number }[]).map((g) => [g.per100k, g.premium]);
    };
    expect(run()).toEqual(computeSpec(spec, contract).benefits.map((b) => [b.per100k, b.premium]));
    writeFileSync(join(dir, "조건.csv"), cond.replace("sex,남,", "sex,여,"));
    expect(run()).toEqual(computeSpec(spec, { ...contract, sex: "F" }).benefits.map((b) => [b.per100k, b.premium]));
  }, 60000);

  // 샘플마다 — 2대질병(납입자수 곱 결합 식) · 일당형 · 급부 위험률을 따로 적은 수술 · 확정연금 급부(납입지원)까지 파이썬이 같은 값을 낸다
  it.skipIf(!py).each(SAMPLES.map((s) => [s.id, s.yaml] as const))("샘플 %s: 파이썬으로 돌린 10만원당·담보 보험료가 앱과 같다", (_id, yaml) => {
    const sp = yamlToSpec(yaml).spec;
    const withRates = attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV));
    const dir = mkdtempSync(join(tmpdir(), "calc-py-"));
    const file = join(dir, "calc.py");
    writeFileSync(file, pythonScript(calcPython(withRates, contract)));
    const r = spawnSync(py!, [file], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    expect(r.status, r.stderr).toBe(0);
    const res = JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7));
    // 적립형 — 공시이율 예시마다 해마다 환급금(원)이 앱과 같다
    if (sp.savings) {
      for (const sc of SAVINGS_SCENARIOS) expect(res[sc.id], sc.id).toEqual(computeSavings(withRates, contract, sc.id).rows.map((x) => x.w));
      return;
    }
    const got = res as { name: string; per100k: number; premium: number }[];
    const want = computeSpec(withRates, contract);
    expect(want.errors).toEqual([]);
    expect(got.map((g) => [g.name, g.per100k, g.premium])).toEqual(want.benefits.map((b) => [b.name, b.per100k, b.premium]));
  }, 60000);
  // 파이썬 묶음의 조건.csv 만 다른 계약으로 고쳐 돌리면 그 계약의 엔진 값과 같다 — 가입나이 · 성별 · 납입기간 · 만기 나이/보험기간 · 이율
  // 보장성(표준이율 · 해지율 w) · 2차원 격자(리필종신 · 생활비암 N년 만기) · 적립형. 보험료와 해마다의 V · W(1원당)까지 견준다
  const sampleSpec = (id: string) => { const sp = yamlToSpec(SAMPLES.find((x) => x.id === id)!.yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
  const setCsv = (text: string, name: string, v: string | number) => {
    const re = new RegExp(`^${name},[^,\r\n]*,`, "m");
    expect(re.test(text), name).toBe(true);
    return text.replace(re, `${name},${v},`);
  };
  const close = (a: number[], b: number[], what: string) => {
    expect(a.length, what).toBe(b.length);
    a.forEach((x, k) => expect(Math.abs(x - b[k]), `${what}[${k}] ${x} ≠ ${b[k]}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(b[k]))));
  };
  type Edit = { id: string; edits: Record<string, string | number>; spec: (sp: MethodSpec) => MethodSpec; contract: CalcContract };
  const EDITS: Edit[] = [
    { id: "wholeCancer", edits: { x: 50, sex: "여", pay_years: 10, i: 0.03, end_age_2: 80 }, contract: { sex: "F", age: 50, payYears: 10, freq: 12, sumAssured: 1e8 },
      spec: (sp) => ({ ...sp, basis: { ...sp.basis, interest: 0.03 }, benefits: sp.benefits.map((b) => (b.id === "b2" ? { ...b, endAge: 80 } : b)) }) },
    { id: "cancer", edits: { x: 33, pay_years: 10, k: 1 }, contract: { sex: "M", age: 33, payYears: 10, freq: 1, sumAssured: 1e8 }, spec: (sp) => sp },
    { id: "refillWhole", edits: { x: 30, sex: "여", pay_years: 10 }, contract: { sex: "F", age: 30, payYears: 10, freq: 12, sumAssured: 1e8 }, spec: (sp) => sp },
    { id: "livingCancer", edits: { x: 50, term_years: 15, pay_years: 15, i: 0.03 }, contract: { sex: "M", age: 50, payYears: 15, freq: 12, sumAssured: 1e8 },
      spec: (sp) => ({ ...sp, basis: { ...sp.basis, interest: 0.03 } }) },
  ];
  it.skipIf(!py).each(EDITS.map((e) => [e.id, e] as const))("파이썬 묶음 %s — 조건.csv 의 나이 · 성별 · 기간 · 이율을 고치면 그 계약의 엔진 값", async (_id, e) => {
    const sp = sampleSpec(e.id);
    const files = await unzip(pythonBundle(sp, contract, "p"));
    const dir = mkdtempSync(join(tmpdir(), "calc-pye-"));
    for (const [nm, b] of files) writeFileSync(join(dir, nm), b);
    let cond = new TextDecoder().decode(files.get("조건.csv")!);
    for (const [k, v] of Object.entries(e.edits)) cond = setCsv(cond, k, v);
    writeFileSync(join(dir, "조건.csv"), cond);
    const r = spawnSync(py!, [join(dir, "p_일괄산출.py")], { encoding: "utf8", cwd: tmpdir(), env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    expect(r.status, r.stderr).toBe(0);
    const got = JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7)) as { id: string; n: number; m: number; per100k: number; premium: number; V?: number[]; W?: number[] }[];
    const want = calcSheets(e.spec(sp), e.contract);
    expect(got.map((g) => [g.id, g.n, g.m, g.per100k, g.premium])).toEqual(want.sheets.map((s) => [s.id, s.n, s.m, s.scalars.find((x) => x.sym === "G_10만")?.value, s.premium]));
    for (const s of want.sheets) {
      const g = got.find((x) => x.id === s.id)!;
      for (const sym of ["V", "W"]) close(g[sym as "V" | "W"] ?? [], s.cols.find((x) => x.sym === sym)!.values, `${s.id}.${sym}`);
    }
  }, 60000);

  it.skipIf(!py)("파이썬 묶음 적립형 — 조건.csv 의 나이 · 성별 · 보험기간 · 기본보험료를 고치면 그 계약의 환급금", async () => {
    const sp = sampleSpec("savings");
    const files = await unzip(pythonBundle(sp, contract, "s"));
    const dir = mkdtempSync(join(tmpdir(), "calc-pys-"));
    for (const [nm, b] of files) writeFileSync(join(dir, nm), b);
    let cond = new TextDecoder().decode(files.get("조건.csv")!);
    expect(cond).toContain("term_years,10,");
    for (const [k, v] of Object.entries({ x: 45, sex: "여", term_years: 5, G: 200000 })) cond = setCsv(cond, k, v);
    writeFileSync(join(dir, "조건.csv"), cond);
    const r = spawnSync(py!, [join(dir, "s_일괄산출.py")], { encoding: "utf8", cwd: tmpdir(), env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    expect(r.status, r.stderr).toBe(0);
    const res = JSON.parse(r.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7));
    const c2: CalcContract = { sex: "F", age: 45, payYears: 5, freq: 12, basePremium: 200000 };
    for (const sc of SAVINGS_SCENARIOS) expect(res[sc.id], sc.id).toEqual(computeSavings(sp, c2, sc.id).rows.map((x) => x.w));
  }, 60000);
});
