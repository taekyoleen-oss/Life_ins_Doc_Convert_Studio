import { describe, expect, it } from "vitest";
import { BASE_RATES_CSV } from "@/lib/base-rates";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { calcSheets, computeSpec } from "@/lib/methoddoc/calc";
import { rateTable } from "@/lib/methoddoc/spec";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";

/**
 * 리필종신보험 — 강의 「CI선지급형 종신보험 산출방법」의 사용자 설계: 사망 150%, 주요암 진단 시 100%(1년 미만 50%)를 먼저 주고
 * 진단 뒤 사망하면 남은 사망보험금 + 리필 50%. 급부 현가 = ① 0.5·C̄ + ② C̄(1) + ③ C̄(C)(첫해 0.5) + ④ 0.5·C̄(D,C)(첫해 1).
 * 위험률은 가상 값이고, 여기서는 앱의 식이 따로 센 값과 같은지와 그 보험료를 고정한다.
 */
const spec0 = yamlToSpec(SAMPLES.find((s) => s.id === "refillWhole")!.yaml).spec;
const spec = attachTables(spec0, sampleSheet(spec0.rates, BASE_RATES_CSV));
const contract = { sex: "M" as const, age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };

/** 강의 식을 앱과 따로 — 표의 값으로 바로 센다 (l 은 100,000 명 기준) */
function direct(age: number, sex: "M" | "F", payYears: number) {
  const r = (id: string, a: number) => { const tb = rateTable(spec.rates.find((x) => x.id === id)!, sex)!; return tb.values[tb.ages.indexOf(a)] ?? 0; };
  const v = 1 / 1.0285, n = 110 - age + 1;
  const qd = (s: number, k: number) => (s < 19 ? r(`qd${s}`, k) : r("qd19", k + s - 19));
  const after = (k: number) => {                                   // Ā[k] — 진단 나이 k, 진단 뒤 사망보험금 1원의 진단 시점 현가
    let sum = 0, live = 1;
    for (let s = 0; live > 0 && (s < 19 ? k : k + s - 19) <= 110; s++) { sum += live * qd(s, k) * v ** (s + 0.5); live *= 1 - qd(s, k); }
    return sum;
  };
  let l1 = 1e5, l2 = 1e5, pvb = 0, nStar = 0;
  const R = (t: number) => (t === 0 ? 0.75 : 1) * r("ca", age + t) * (1 - r("pb", age + t) - r("pt", age + t) - r("pk", age + t) - r("pc", age + t));
  const terms = { one: 0, two: 0, three: 0, four: 0, five: 0 };
  for (let t = 0; t < n; t++) {
    const q = r("q", age + t), Rt = R(t), half = v ** (t + 0.5);
    const c1 = l1 * q * half, c2 = l2 * q * (1 - Rt / 2) * half;
    const c3 = l2 * Rt * (1 - q / 2) * (t === 0 ? v ** 0.625 : half), c4 = c3 * after(age + t);
    terms.one += 0.5 * c1; terms.two += c2; terms.three += (t === 0 ? 0.5 : 1) * c3; terms.four += 0.5 * c4; if (t === 0) terms.five += 0.5 * c4;
    pvb += 0.5 * c1 + c2 + (t === 0 ? 0.5 : 1) * c3 + (t === 0 ? 1 : 0.5) * c4;
    if (t < payYears) nStar += l2 * v ** t;
    l1 *= 1 - q; l2 *= (1 - q) * (1 - Rt);                         // 강의의 탈퇴 규칙 — 사망과 주요암이 서로 독립 (1 − q)(1 − R)
  }
  return { pvb, nStar, terms, after };
}

describe("리필종신보험", () => {
  it("보험금의 현가가 강의 식을 따로 센 값과 같다 (다섯 항)", () => {
    const d = direct(40, "M", 20), b = computeSpec(spec, contract).benefits[0];
    expect(b.pvb / 1e5).toBeCloseTo(d.pvb / 1e5, 12);
    const t = d.terms;
    expect(t.one + t.two + t.three + t.four + t.five).toBeCloseTo(d.pvb, 6);   // ① + ② + ③ + ④ + ⑤
    expect([b.n, b.m]).toEqual([71, 20]);                                       // 종신(110세 표 끝) · 20년납
  });
  it("10만원당 보험료 (가상 위험률)", () => {
    const at = (sex: "M" | "F", age: number, payYears: number, freq: number) => computeSpec(spec, { sex, age, payYears, freq, sumAssured: 1e8 });
    expect([at("M", 40, 20, 12), at("F", 40, 20, 12), at("M", 40, 10, 12), at("M", 50, 15, 12), at("M", 40, 20, 1)].map((r) => [r.benefits[0].per100k, r.errors]))
      .toEqual([[418, []], [335, []], [714, []], [664, []], [4944, []]]);       // 남 40세 20년납 월납 — 가입금액 1억 → 월 418,000원
    expect(computeSpec(spec, contract).benefits[0].premium).toBe(418000);
  });
  it("경고 없이 표를 세운다 — 진단 뒤 사망보험금 현가 A0 ~ A19 · 다섯 항의 급부 현가", () => {
    const sh = calcSheets(spec, contract).sheets[0];
    expect(sh.warnings).toEqual([]);
    const syms = sh.cols.map((c) => c.sym);
    for (const s of ["l^{(1)}", "l^{(2)}", "R^{(2)}", "C^{(사망)}", "C^{(미발생)}", "C^{(진단)}", "C^{(리필)}", "A0", "A19", "qd0", "qd19"]) expect(syms).toContain(s);
    const d = direct(40, "M", 20), A0 = sh.cols.find((c) => c.sym === "A0")!.values;
    for (const t of [0, 10, 30]) expect(A0[t]).toBeCloseTo(d.after(40 + t), 12);
  });
});
