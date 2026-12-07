import { describe, expect, it } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BASE_RATES_CSV } from "@/lib/base-rates";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { calcSheets, computeSpec } from "@/lib/methoddoc/calc";
import { calcPython, pythonScript } from "@/lib/methoddoc/calc-py";
import { flatRates, rateTable, type AfterSpec, type MethodSpec } from "@/lib/methoddoc/spec";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";

/**
 * 생활비암보험 — 회사 산출방법서(갱신형 생활비 암)대로: 주요암 진단 시 매월 가입금액의 10% 를 10년(5년 확정 + 6 ~ 10년차는
 * 주요암 발생후 사망률로 살아 있을 때만), 50% 장해 · 암 납입면제(lx(1)), 주요암 미발생 유지자(lx(2)), 만기 건강관리자금 30%,
 * 보험기간은 가입 조건의 "N년만기"(전기납). 위험률은 가상 값이고, 여기서는 그 값으로 낸 보험료를 고정한다.
 */
const spec0 = yamlToSpec(SAMPLES.find((s) => s.id === "livingCancer")!.yaml).spec;
const spec = attachTables(spec0, sampleSheet(spec0.rates, BASE_RATES_CSV));
const at = (payYears: number, freq: number) => computeSpec(spec, { sex: "M", age: 40, payYears, freq, sumAssured: 1e8 });

describe("생활비암보험", () => {
  it("보험기간 = 가입 조건의 N년만기 (전기납)", () => {
    expect([5, 10, 15, 20, 30].map((y) => [at(y, 12).benefits[0].n, at(y, 12).benefits[0].m])).toEqual([[15, 15], [10, 10], [15, 15], [20, 20], [15, 15]]);   // 후보에 없는 5 · 30년납 → 가운데 후보(15년)의 전기납
  });
  it("10만원당 보험료 (가상 위험률)", () => {
    expect([at(15, 1), at(15, 12), at(20, 12), at(10, 12)].map((r) => [r.benefits[0].per100k, r.errors])).toEqual([[5000, []], [423, []], [417, []], [495, []]]);   // 연납 15년 · 월납 15년(가입금액 1억 → 월 423,000원) · 월납 20년 · 월납 10년
  });
  it("10만원당 보험료는 G × 100,000 을 한 번만 반올림한다 — 여섯째 자리 반올림을 거치지 않는다(산출방법서에 반올림 규칙이 없어 조건의 식으로 덧씌움)", () => {
    let differs = 0;
    for (const sex of ["M", "F"] as const) for (const age of [20, 30, 40, 50, 60]) for (const payYears of [10, 15, 20]) for (const freq of [1, 12]) {
      const b = computeSpec(spec, { sex, age, payYears, freq, sumAssured: 1e5 }).benefits[0];
      expect(b.per100k, `${sex} ${age}세 ${payYears}년 k=${freq}`).toBe(Math.round(b.gross * 1e5));
      if (Math.round(b.gross6 * 1e5) !== b.per100k) differs++;
    }
    expect(differs).toBeGreaterThan(0);                           // 두 규칙이 갈리는 점이 있어야 이 시험이 뜻이 있다
  });
  it("주요암 발생후 사망률로 6 ~ 10년차 생존 비율을 내고, 경고 없이 표를 세운다", () => {
    const sh = calcSheets(spec, { sex: "M", age: 40, payYears: 15, freq: 12, sumAssured: 1e8 }).sheets[0];
    expect(sh.warnings).toEqual([]);
    const syms = sh.cols.map((c) => c.sym);
    for (const s of ["l^{(1)}", "l^{(2)}", "R^{(1)}", "R^{(2)}", "a^{(생존)}", "C^{(발생)}", "C^{(생존)}"]) expect(syms).toContain(s);
    expect(sh.scalars.find((x) => x.sym === "h")?.value).toBeCloseTo(11.824877106182962, 12);   // 월 생활비 1년분의 연초 현가(단리)
    expect(sh.cols.find((c) => c.sym === "S")!.values.slice(0, 3)).toEqual([0.375, 0.5, 1]);    // 90일 면책 · 2년 50% 삭감
    expect(sh.cols.find((c) => c.sym === "V")!.values[15]).toBeCloseTo(0.3, 12);                 // 만기 — 건강관리자금 30%
  });
});

/**
 * 발생후 보장(B02 — 생존보장 확정 · 생존 / 사망보장 보험기간 · 발생 뒤 N년): 앱의 a(발생 시점 보장금액 1원의 현가)를 표에서 따로 센 값과 견준다.
 * 발생후 사망률은 경과 0 ~ 8년, 8년 뒤는 종국 — 진단 나이부터 나이를 따라 경과 8년 열을 읽는다.
 */
describe("발생후 보장", () => {
  const C = { sex: "M" as const, age: 40, payYears: 15, freq: 12, sumAssured: 1e8 };
  const with_ = (after: AfterSpec, maturity?: number): MethodSpec => ({ ...spec, benefits: [{ ...spec.benefits[0], after, maturity }] });
  const flat = flatRates(spec), RATES = flat.benefits[0].after!.rateIds;   // 2차원 qd → qd0 … qd8
  const r = (id: string, a: number) => { const tb = rateTable(flat.rates.find((x) => x.id === id)!, "M")!; return tb.values[tb.ages.indexOf(a)] ?? 0; };
  const v = 1 / 1.0325, n = 15, U = RATES.length - 1;
  const qd = (s: number, k: number) => (s <= U ? r(RATES[s], k) : r(RATES[U], k + s - U));
  const h = Array.from({ length: 12 }, (_, j) => 1 / (1 + (j / 12) * 0.0325)).reduce((a, b) => a + b);
  /** 진단 나이 k(보험 t 년째)의 a — 생존보장 · 사망보장(cover(s) = 경과 s 년 사망을 주는지) */
  const direct = (t: number, af: AfterSpec) => {
    const k = 40 + t;
    let a = 0, live = 1;
    const yr = af.live?.freq === "year" ? 1 : h;                   // 매년이면 해마다 한 번(발생 때 첫 회), 매월이면 월초 지급 1년분 h
    for (let s = 0; s < 60; s++) {
      if (af.live && s < af.live.fixed) a += af.live.ratio * yr * v ** s;
      else if (af.live && s < af.live.fixed + af.live.years) a += af.live.ratio * yr * live * v ** s;
      const cover = af.death && (af.death.years === undefined ? t + s < n : s < af.death.years);
      if (cover) a += af.death!.multiple * live * qd(s, k) * v ** (s + 0.5);
      live *= 1 - qd(s, k);
    }
    return a;
  };
  /** 발생 시점 현가 a = 생존보장 a^{(생존)} + 사망보장 배수 × A0 (강의 순서로 나눈 두 열) */
  const aCol = (sp: MethodSpec) => {
    const sh = calcSheets(sp, C).sheets[0];
    expect(sh.warnings).toEqual([]);
    const col = (s: string) => sh.cols.find((c) => c.sym === s)?.values;
    const live = col("a^{(생존)}"), A0 = col("A0"), k = sp.benefits[0].after!.death?.multiple ?? 0;
    return Array.from({ length: n }, (_, t) => (live?.[t] ?? 0) + k * (A0?.[t] ?? 0));
  };
  const cases: [string, AfterSpec, number[]][] = [
    ["생존보장 (샘플 그대로 — 확정 5년 + 생존 5년)", spec.benefits[0].after!, [0, 7, 14]],
    ["생존보장이 종국 열까지 — 확정 2년 + 생존 12년", { live: { ratio: 0.1, fixed: 2, years: 12 }, rateIds: RATES }, [0, 5, 10]],
    ["사망보장 보험기간", { death: { multiple: 1 }, rateIds: RATES }, [0, 3, 5, 6, 10, 14]],
    ["사망보장 발생 뒤 3년", { death: { multiple: 2, years: 3 }, rateIds: RATES }, [0, 9, 14]],
    ["사망보장 발생 뒤 9년 (마지막 열까지)", { death: { multiple: 1, years: 9 }, rateIds: RATES }, [0, 14]],
    ["사망보장 발생 뒤 12년 (종국 열)", { death: { multiple: 1, years: 12 }, rateIds: RATES }, [0, 6, 12]],
    ["생존 + 사망 함께", { live: { ratio: 0.05, fixed: 3, years: 7 }, death: { multiple: 0.5 }, rateIds: RATES }, [0, 8, 14]],
    ["생존보장 매년 — 확정 3년 + 생존 7년", { live: { ratio: 0.2, fixed: 3, years: 7, freq: "year" }, rateIds: RATES }, [0, 7, 14]],
  ];
  it.each(cases)("%s — a 가 따로 센 값과 같다", (_name, af, ts) => {
    const a = aCol(with_(af));
    for (const t of ts) expect(a[t], `t=${t}`).toBeCloseTo(direct(t, af), 12);
  });
  it("샘플의 10만원당은 그대로 — 발생후 보장 칸이 예전 덧씌운 식과 같은 식을 낸다", () => {
    expect(computeSpec(spec, C).benefits[0].per100k).toBe(423);
    expect(computeSpec(with_(spec.benefits[0].after!), C).benefits[0].per100k).toBeLessThan(423);   // 만기 건강관리자금을 빼면 싸진다
  });
  const py = (() => { const x = spawnSync("python", ["--version"], { encoding: "utf8" }); return x.status === 0 ? "python" : null; })();
  it.skipIf(!py).each(cases.slice(1))("%s — 파이썬으로 돌려도 같은 10만원당", (_name, af) => {
    const sp = with_(af, 0.3), file = join(mkdtempSync(join(tmpdir(), "after-py-")), "calc.py");
    writeFileSync(file, pythonScript(calcPython(sp, C)));
    const out = spawnSync(py!, [file], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    expect(out.status, out.stderr).toBe(0);
    const got = JSON.parse(out.stdout.split("\n").find((l) => l.startsWith("RESULT "))!.slice(7)) as { per100k: number; premium: number }[];
    const want = computeSpec(sp, C).benefits[0];
    expect([got[0].per100k, got[0].premium]).toEqual([want.per100k, want.premium]);
  }, 60000);
});

// 자유설계보험의 "산출방법서 식 그대로 계산" 시험 픽스처 — [내보내기 → 자유설계보험으로 보내기] 와 같은 모양(가상 위험률). FLEX_FIXTURE=1 일 때만 쓴다
it.runIf(process.env.FLEX_FIXTURE)("자유설계보험 픽스처", () => {
  writeFileSync("../flexible_insurance/tests/fixtures/studio-living-cancer.methodspec.json", JSON.stringify(spec, null, 2));
});

describe("위험률 표 이름 맞추기", () => {
  it("이름이 꼭 맞는 열이 있으면 부분 일치 열을 잇지 않는다 — 주요암 발생후 사망률에 공개 표의 사망률 열이 붙지 않는다", () => {
    const sh = sampleSheet(spec0.rates, BASE_RATES_CSV)!;
    expect(sh.sheet.head.filter((h) => /^사망률/.test(h))).toEqual([]);
    expect(sh.sheet.head.filter((h) => h.startsWith("주요암 발생후 사망률"))).toHaveLength(18);   // 경과 0 ~ 8년 × 남·여 — 2차원 위험률 하나의 열들
    const cancer = yamlToSpec(SAMPLES.find((s) => s.id === "wholeCancer")!.yaml).spec;
    expect(sampleSheet(cancer.rates, BASE_RATES_CSV)!.sheet.head.filter((h) => h.includes("암"))).toEqual(["암발생률(남)", "암발생률(여)"]);
  });
});
