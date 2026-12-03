import { describe, expect, it } from "vitest";
import { writeFileSync } from "node:fs";
import { BASE_RATES_CSV } from "@/lib/base-rates";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { calcSheets, computeSpec } from "@/lib/methoddoc/calc";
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
    for (const s of ["l^{(1)}", "l^{(2)}", "R^{(1)}", "R^{(2)}", "qd0", "qd8", "p5", "p9", "a"]) expect(syms).toContain(s);
    expect(sh.scalars.find((x) => x.sym === "h")?.value).toBeCloseTo(11.824877106182962, 12);   // 월 생활비 1년분의 연초 현가(단리)
    expect(sh.cols.find((c) => c.sym === "S")!.values.slice(0, 3)).toEqual([0.375, 0.5, 1]);    // 90일 면책 · 2년 50% 삭감
    expect(sh.cols.find((c) => c.sym === "V")!.values[15]).toBeCloseTo(0.3, 12);                 // 만기 — 건강관리자금 30%
  });
});

// 자유설계보험의 "산출방법서 식 그대로 계산" 시험 픽스처 — [내보내기 → 자유설계보험으로 보내기] 와 같은 모양(가상 위험률). FLEX_FIXTURE=1 일 때만 쓴다
it.runIf(process.env.FLEX_FIXTURE)("자유설계보험 픽스처", () => {
  writeFileSync("../flexible_insurance/tests/fixtures/studio-living-cancer.methodspec.json", JSON.stringify(spec, null, 2));
});

describe("위험률 표 이름 맞추기", () => {
  it("이름이 꼭 맞는 열이 있으면 부분 일치 열을 잇지 않는다 — 주요암 발생후 사망률에 공개 표의 사망률 열이 붙지 않는다", () => {
    const sh = sampleSheet(spec0.rates, BASE_RATES_CSV)!;
    expect(sh.sheet.head.filter((h) => /^사망률/.test(h))).toEqual([]);
    expect(sh.sheet.head.filter((h) => h.startsWith("주요암 발생후 사망률"))).toHaveLength(18);   // 경과 0 ~ 8년 × 남·여
    const cancer = yamlToSpec(SAMPLES.find((s) => s.id === "wholeCancer")!.yaml).spec;
    expect(sampleSheet(cancer.rates, BASE_RATES_CSV)!.sheet.head.filter((h) => h.includes("암"))).toEqual(["암발생률(남)", "암발생률(여)"]);
  });
});
