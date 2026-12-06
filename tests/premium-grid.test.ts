import { describe, expect, it } from "vitest";
import { computeSpec } from "@/lib/methoddoc/calc";
import { checkPoint, parseAges, parsePays, parseTerms, pointOf, premiumAt, productChoices } from "@/lib/methoddoc/premium-grid";
import { yamlToSpec } from "@/lib/conditions/yaml";
import { SAMPLES } from "@/lib/samples";
import { attachTables, sampleSheet } from "@/lib/sheet";
import { BASE_RATES_CSV } from "@/lib/base-rates";

const sample = (id: string) => { const sp = yamlToSpec(SAMPLES.find((s) => s.id === id)!.yaml).spec; return attachTables(sp, sampleSheet(sp.rates, BASE_RATES_CSV)); };
const base = { age: 40, sex: "M" as const, payYears: 20, freq: 12, sumAssured: 1e8 };

describe("조건별 보험료 (산출 흐름 창의 대표연령 · 조건별 탭)", () => {
  it("종신보험 — 대표 계약 한 점은 산출 조건 줄과 같은 값(남 40세 20년납 10만원당 250)", () => {
    const sp = sample("whole");
    const p = pointOf(sp, base);
    expect(p.term).toEqual({ endAge: 110 });
    expect(premiumAt(sp, base, p)).toEqual({ per100k: 250, premium: 250000 });
    expect(premiumAt(sp, base, p).per100k).toBe(computeSpec(sp, base).benefits[0].per100k);
  });

  it("가입 조건 표 — 후보와 조합 검사(30년납은 50세까지 · 25년납 · 70세는 없다)", () => {
    const sp = sample("whole");
    expect(productChoices(sp)).toEqual({ terms: [{ endAge: 110 }], pays: [10, 15, 20, 30], ages: [15, 65] });
    expect(checkPoint(sp, { sex: "M", age: 45, term: { endAge: 110 }, pay: 30 })).toBeUndefined();
    expect(checkPoint(sp, { sex: "M", age: 55, term: { endAge: 110 }, pay: 30 })).toMatch(/가입나이 범위 밖/);
    expect(checkPoint(sp, { sex: "M", age: 40, term: { endAge: 110 }, pay: 25 })).toMatch(/납입기간/);
    expect(premiumAt(sp, base, { sex: "M", age: 70, term: { endAge: 110 }, pay: 20 }).reason).toBeTruthy();
    // 만기 나이를 바꾼 사본 — 100세 만기는 가입 조건에 없다
    expect(checkPoint(sp, { sex: "M", age: 40, term: { endAge: 100 }, pay: 20 })).toMatch(/보험기간/);
  });

  it("N년 만기 상품(생활비암) — 보험기간 · 전기납 후보, 산출 조건 줄과 같은 값", () => {
    const sp = sample("livingCancer");
    expect(productChoices(sp).terms).toEqual([{ years: 10 }, { years: 15 }, { years: 20 }]);
    expect(productChoices(sp).pays).toEqual(["full"]);
    for (const y of [10, 15, 20]) {
      const r = premiumAt(sp, base, { sex: "M", age: 40, term: { years: y }, pay: "full" });
      expect(r.per100k).toBe(computeSpec(sp, { ...base, payYears: y }).benefits.reduce((s, b) => s + b.per100k, 0));
    }
    expect(premiumAt(sp, base, { sex: "M", age: 40, term: { years: 15 }, pay: "full" }).per100k).toBe(423);
    expect(checkPoint(sp, { sex: "M", age: 40, term: { years: 15 }, pay: 10 })).toMatch(/납입기간/);
  });

  it("쉼표 목록 읽기", () => {
    expect(parseTerms("10, 15년, 100세, 종신, 가", true)).toEqual({ list: [{ years: 10 }, { years: 15 }, { endAge: 100 }, { endAge: 110 }], bad: ["가"] });
    expect(parseTerms("100", false).list).toEqual([{ endAge: 100 }]);
    expect(parsePays("전기납, 10, 20년납").list).toEqual(["full", 10, 20]);
    expect(parseAges("20~23, 30, 30").list).toEqual([20, 21, 22, 23, 30]);
  });
});
