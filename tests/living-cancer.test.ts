import { describe, expect, it } from "vitest";
import { BASE_RATES_CSV } from "@/lib/base-rates";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { calcSheets, computeSpec } from "@/lib/methoddoc/calc";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";

/**
 * 생활비암보험 — 암 종류별 유지자 여섯(lx(3) ~ lx(8))을 한 보험금 식이 함께 쓰고, 신계약비는 연납 영업보험료의 100%(α_G),
 * 보험기간은 가입 조건의 "N년만기"(전기납). 같은 조건 · 식으로 회사 엑셀(보험료산출 — 사내 위험률)과 끝자리까지 같은 것을
 * 이 PC 에서 확인했다(사내 값이라 저장소에는 없다). 여기서는 가상 위험률로 낸 값을 고정한다.
 */
const spec0 = yamlToSpec(SAMPLES.find((s) => s.id === "livingCancer")!.yaml).spec;
const spec = attachTables(spec0, sampleSheet(spec0.rates, BASE_RATES_CSV));
const at = (payYears: number, freq: number) => computeSpec(spec, { sex: "M", age: 40, payYears, freq, sumAssured: 1e8 });

describe("생활비암보험", () => {
  it("보험기간 = 가입 조건의 N년만기 (전기납)", () => {
    expect([5, 10, 15, 20, 30].map((y) => [at(y, 12).benefits[0].n, at(y, 12).benefits[0].m])).toEqual([[15, 15], [10, 10], [15, 15], [20, 20], [15, 15]]);   // 후보에 없는 5 · 30년납 → 가운데 후보(15년)의 전기납
  });
  it("10만원당 보험료 (가상 위험률)", () => {
    expect([at(15, 1), at(15, 12), at(20, 12)].map((r) => [r.benefits[0].per100k, r.errors])).toEqual([[1073, []], [91, []], [77, []]]);   // 연납 15년 · 월납 15년(가입금액 1억 → 월 91,000원) · 월납 20년
  });
  it("10만원당 보험료는 G × 100,000 을 한 번만 반올림한다 — 여섯째 자리 반올림을 거치지 않는다(회사 엑셀과 같게, 조건의 식으로 덧씌움)", () => {
    let differs = 0;
    for (const sex of ["M", "F"] as const) for (const age of [20, 30, 40, 50, 60]) for (const payYears of [10, 15, 20]) for (const freq of [1, 12]) {
      const b = computeSpec(spec, { sex, age, payYears, freq, sumAssured: 1e5 }).benefits[0];
      expect(b.per100k, `${sex} ${age}세 ${payYears}년 k=${freq}`).toBe(Math.round(b.gross * 1e5));
      if (Math.round(b.gross6 * 1e5) !== b.per100k) differs++;
    }
    expect(differs).toBeGreaterThan(0);                           // 두 규칙이 갈리는 점이 있어야 이 시험이 뜻이 있다
  });
  it("암 종류별 유지자를 보험금 식이 가져다 쓰고, 경고 없이 표를 세운다", () => {
    const sh = calcSheets(spec, { sex: "M", age: 40, payYears: 15, freq: 12, sumAssured: 1e8 }).sheets[0];
    expect(sh.warnings).toEqual([]);
    for (const k of [3, 4, 5, 6, 7, 8]) expect(sh.cols.map((c) => c.sym)).toContain(`l^{(${k})}`);
    expect(sh.inputs.find((x) => x.sym === "α_G")?.value).toBe(1);
    const V = sh.cols.find((c) => c.sym === "V")!.values;
    expect(V[15]).toBeCloseTo(0.1, 12);                           // 만기 — 가입금액의 10% 환급
  });
});

describe("위험률 표 이름 맞추기", () => {
  it("이름이 꼭 맞는 열이 있으면 부분 일치 열을 잇지 않는다 — 공개 표의 암발생률 열이 일반암 발생률에 붙지 않는다", () => {
    const sh = sampleSheet(spec0.rates, BASE_RATES_CSV)!;
    expect(sh.sheet.head.filter((h) => h.startsWith("암발생률"))).toEqual([]);
    const cancer = yamlToSpec(SAMPLES.find((s) => s.id === "wholeCancer")!.yaml).spec;
    expect(sampleSheet(cancer.rates, BASE_RATES_CSV)!.sheet.head.filter((h) => h.includes("암"))).toEqual(["암발생률(남)", "암발생률(여)"]);
  });
});
