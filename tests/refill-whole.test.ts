import { describe, expect, it } from "vitest";
import { BASE_RATES_CSV } from "@/lib/base-rates";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { calcSheets, computeSpec } from "@/lib/methoddoc/calc";
import { benefitModels, pvbLines, withFormulas } from "@/lib/methoddoc/formulas";
import { flatRates, rateTable } from "@/lib/methoddoc/spec";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";

/**
 * 리필종신보험 — 강의 「보장별」 순서: 사망 150%, 주요암 진단 시 100%(1년 미만 50%)를 먼저 주고 진단 뒤 사망하면 남은 사망보험금 + 리필 50%.
 * 발생자수 d = lx(2) × 주요암 발생률 → ③ 일시금 C^{(발생)} · ④ 진단 뒤 사망 C^{(사망)} = C^{(발생)}·A0(첫해는 덜 준 50% 를 더해 1)
 * + 함께 묶는 급부 ① 일반 사망 0.5·lx(1)·q · ② 주요암 미발생 사망 lx(2)·q·( 1 − R/2 ). 탈퇴는 앱 규칙(겹치는 몫 절반).
 * 위험률은 가상 값이고, 여기서는 앱의 식이 따로 센 값과 같은지와 그 보험료를 고정한다.
 */
const spec0 = yamlToSpec(SAMPLES.find((s) => s.id === "refillWhole")!.yaml).spec;
const spec = attachTables(spec0, sampleSheet(spec0.rates, BASE_RATES_CSV));
const flat = flatRates(spec);    // 2차원 위험률 qd → 경과마다의 열 qd0 … qd19
const contract = { sex: "M" as const, age: 40, payYears: 20, freq: 12, sumAssured: 1e8 };

/** 강의 식을 앱과 따로 — 표의 값으로 바로 센다 (l 은 100,000 명 기준) */
function direct(age: number, sex: "M" | "F") {
  const r = (id: string, a: number) => { const tb = rateTable(flat.rates.find((x) => x.id === id)!, sex)!; return tb.values[tb.ages.indexOf(a)] ?? 0; };
  const v = 1 / 1.0285, n = 110 - age + 1;
  const qd = (s: number, k: number) => (s <= 19 ? r(`qd${s}`, k) : r("q", k + s));   // 경과 20년부터 일반 사망률(그때 나이)
  /** 진단 나이 x+t, 진단 뒤 사망보험금 1원의 진단 시점 현가 — 보험기간(t + s < n) 안의 사망만 */
  const after = (t: number) => {
    let sum = 0, live = 1;
    for (let s = 0; t + s < n; s++) { sum += live * qd(s, age + t) * v ** (s + 0.5); live *= 1 - qd(s, age + t); }
    return sum;
  };
  let l1 = 1e5, l2 = 1e5;
  const R = (t: number) => (t === 0 ? 0.75 : 1) * r("ca", age + t) * (1 - r("pb", age + t) - r("pt", age + t) - r("pk", age + t) - r("pc", age + t));
  const sum = { parts: 0, flow: 0 };
  for (let t = 0; t < n; t++) {
    const q = r("q", age + t), Rt = R(t), half = v ** (t + 0.5), S = t === 0 ? 0.5 : 1;
    const c1 = l1 * q * half, c2 = l2 * q * (1 - Rt / 2) * half;  // ① · ② 함께 묶는 급부
    const c3 = l2 * Rt * (t === 0 ? v ** 0.625 : half);          // ③ 발생자의 현가
    const c4 = c3 * after(t);                                      // ④ 진단 뒤 사망
    sum.parts += 0.5 * c1 + c2;
    sum.flow += S * c3 + (0.5 + (1 - S)) * c4;                     // 첫해 진단자는 덜 준 50% 를 진단 뒤 사망 때(⑤)
    l1 *= 1 - q; l2 *= 1 - Math.min(1, q + Rt - (q * Rt) / 2);     // 사망과 주요암 — 같은 해 겹치는 몫 절반
  }
  /** t 년도 초 주요암이 없는 한 사람의 장래 보험금 현가 — 일반 사망 몫 ① 도 그 사람의 사망만(준비금 V_t 의 보험금 쪽) */
  const future = (t0: number) => {
    let L1 = 1, L2 = 1, pv = 0;
    for (let t = t0; t < n; t++) {
      const q = r("q", age + t), Rt = R(t), half = v ** (t - t0 + 0.5), S = t === 0 ? 0.5 : 1, c3 = L2 * Rt * (t === 0 ? v ** 0.625 : half);
      pv += 0.5 * L1 * q * half + L2 * q * (1 - Rt / 2) * half + S * c3 + (0.5 + (1 - S)) * c3 * after(t);
      L1 *= 1 - q; L2 *= 1 - Math.min(1, q + Rt - (q * Rt) / 2);
    }
    return pv;
  };
  return { pvb: sum.parts + sum.flow, ...sum, after, future };
}

describe("리필종신보험", () => {
  it("보험금의 현가가 강의 식을 따로 센 값과 같다", () => {
    const d = direct(40, "M"), b = computeSpec(spec, contract).benefits[0];
    expect(b.pvb / 1e5).toBeCloseTo(d.pvb / 1e5, 12);
    expect([b.n, b.m]).toEqual([71, 20]);                                       // 종신(110세 표 끝) · 20년납
  });
  it("함께 묶는 급부를 빼면 발생자수에서 나온 몫(③ · ④)만 남는다", () => {
    const d = direct(40, "M"), b = computeSpec({ ...spec, benefits: [{ ...spec.benefits[0], parts: undefined }] }, contract).benefits[0];
    expect(b.pvb / 1e5).toBeCloseTo(d.flow / 1e5, 12);
  });
  it("10만원당 보험료 (가상 위험률)", () => {
    const at = (sex: "M" | "F", age: number, payYears: number, freq: number) => computeSpec(spec, { sex, age, payYears, freq, sumAssured: 1e8 });
    expect([at("M", 40, 20, 12), at("F", 40, 20, 12), at("M", 40, 10, 12), at("M", 50, 15, 12), at("M", 40, 20, 1)].map((r) => [r.benefits[0].per100k, r.errors]))
      .toEqual([[420, []], [343, []], [716, []], [666, []], [4962, []]]);       // 남 40세 20년납 월납 — 가입금액 1억 → 월 420,000원
    expect(computeSpec(spec, contract).benefits[0].premium).toBe(420000);
  });
  it("경고 없이 표를 세운다 — 발생자수 · 진단 뒤 사망보험금 현가 A0 · 함께 묶는 급부", () => {
    const sh = calcSheets(spec, contract).sheets[0];
    expect(sh.warnings).toEqual([]);
    const syms = sh.cols.map((c) => c.sym);
    for (const s of ["l^{(1)}", "l^{(2)}", "R^{(2)}", "d", "C^{(발생)}", "C^{(사망)}", "C^{(일반사망)}", "C^{(미발생사망)}", "A0"]) expect(syms).toContain(s);
    const d = direct(40, "M"), A0 = sh.cols.find((c) => c.sym === "A0")!.values;
    for (const t of [0, 10, 30]) expect(A0[t]).toBeCloseTo(d.after(t), 12);
  });
  it("마. 보장의 보장별 누계(사망보장 · 일시금 · 발생후 사망)를 더하면 보험금 식의 M — 가입 때 값의 합이 PVB", () => {
    const sh = calcSheets(spec, contract).sheets[0], col = (s: string) => sh.cols.find((c) => c.sym === s)!.values;
    const [S, Cb, Cd, C1, C2, M, l, l1] = ["S", "C^{(발생)}", "C^{(사망)}", "C^{(일반사망)}", "C^{(미발생사망)}", "M", "l", "l^{(1)}"].map(col);
    const sum = (f: (u: number) => number, t: number) => { let a = 0; for (let u = t; u < 71; u++) a += f(u); return a; };
    for (const t of [0, 1, 10, 40]) {
      const death = 0.5 * (l[t] / l1[t]) * sum((u) => C1[u], t) + sum((u) => C2[u], t);
      const lump = sum((u) => S[u] * Cb[u], t), after = sum((u) => (0.5 + 1 - S[u]) * Cd[u], t);
      expect((death + lump + after) / M[t], `t=${t}`).toBeCloseTo(1, 12);
    }
    const doc = pvbLines(withFormulas(spec), benefitModels(withFormulas(spec)));
    expect(doc.at(-1)).toBe("PVB = 1·( M^{(사망보장)}_x + M^{(일시금)}_x + M^{(발생후사망)}_x )");
  });
  it("준비금의 보험금 쪽 M_{x+t}/D_{x+t} = t 년도 초 미발생자 한 사람의 장래 보험금 현가 — 이미 진단받은 사람의 일반 사망(①)은 지지 않는다", () => {
    const sh = calcSheets(spec, contract).sheets[0], col = (s: string) => sh.cols.find((c) => c.sym === s)!.values;
    const M = col("M"), D = col("D"), V = col("V"), d = direct(40, "M");
    for (const t of [0, 10, 40, 60, 70]) expect(M[t] / D[t], `t=${t}`).toBeCloseTo(d.future(t), 12);
    expect(Math.max(...V)).toBeLessThan(1.51);                                  // 예전에는 l^{(1)}/l^{(2)} 만큼 부풀어 70년차 3.8
  });
});

