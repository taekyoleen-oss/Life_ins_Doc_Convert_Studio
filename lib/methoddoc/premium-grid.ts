/**
 * 조건별 보험료 — 산출 흐름 창의 「대표연령 보험료」 · 「조건별 보험료」 탭이 쓴다.
 * **새 계산은 없다**: 계약 한 점(성별 · 나이 · 보험기간 · 납입기간)을 computeSpec · calcSheets 가 받는 모양(spec · CalcContract)으로 바꾸고,
 * 그 조합이 가입 조건 표(spec.product.terms)에 있는지만 본다.
 *
 * 보험기간은 두 가지로 적는다 — "N년 만기"(생활비암 · 저축처럼 가입 조건에 N년만기가 있는 상품 — `CalcContract.termYears`)와
 * 만기 나이("100세 만기" · 종신 110 — 담보의 `endAge` 를 바꾼 spec 사본). 만기 나이 상품에 "20년" 을 주면 만기 나이 = 가입나이 + 20 으로 본다
 * (종신 식은 `− M_{x+n}` 이 없어 termYears 로 자르면 틀린다).
 */
import { computeSpec, type CalcContract } from "./calc";
import { coverYears, MAIN_UNIT, unitOf, WHOLE_LIFE_AGE, yearTerm, yearTerms, type EntryRow, type MethodSpec, type Sex } from "./spec";
import { savingsTerm } from "./savings";

/** 보험기간 — N년 만기 또는 만기 나이(종신 = 110) */
export type Term = { years: number } | { endAge: number };
/** 납입기간 — 년 또는 전기납 */
export type Pay = number | "full";
export interface Point { sex: Sex; age: number; term: Term; pay: Pay }

export const termLabel = (t: Term) => ("years" in t ? `${t.years}년` : t.endAge >= WHOLE_LIFE_AGE ? "종신" : `${t.endAge}세`);
export const payLabel = (p: Pay) => (p === "full" ? "전기납" : `${p}년`);
const sameTerm = (a: Term, b: Term) => ("years" in a ? "years" in b && a.years === b.years : "endAge" in b && a.endAge === b.endAge);

/** 보험기간을 "N년 만기" 로 적는 상품인지 — 가입 조건에 N년만기가 있거나 적립형 */
export const yearKind = (spec: MethodSpec) => !!spec.savings || yearTerms(spec).length > 0;

/** 가입 조건 행의 보험기간 — "20년만기" · "100세만기" · "종신" */
export function termOfRow(text: string): Term | undefined {
  const y = /(\d+)\s*년\s*만기/.exec(text);
  if (y) return { years: Number(y[1]) };
  if (/종신/.test(text)) return { endAge: WHOLE_LIFE_AGE };
  const a = /(\d+)\s*세/.exec(text);
  return a ? { endAge: Number(a[1]) } : undefined;
}
/** 주계약의 가입 조건 행(구분이 비었거나 "주계약…") — 없으면 모든 행 */
function mainRows(spec: MethodSpec): EntryRow[] {
  const rows = spec.product?.terms ?? [];
  const main = rows.filter((r) => !r.label?.trim() || r.label.trim().startsWith(MAIN_UNIT));
  return main.length ? main : rows;
}
/** 주계약 담보의 만기 나이 — 만기 나이 상품에서 바꿀 기준 */
const mainEndAge = (spec: MethodSpec) => (spec.benefits.find((b) => unitOf(b) === MAIN_UNIT) ?? spec.benefits[0])?.endAge ?? WHOLE_LIFE_AGE;
/** 가입나이 칸 "만15세 ~ 65세" · "만15세 ~ (80-납입기간)세" → [하한, 상한] (못 읽으면 없음) */
export function ageRange(text: string | undefined, pay?: number): [number, number] | undefined {
  if (!text) return undefined;
  const [lo, hi = ""] = text.split(/[~∼〜]/);
  const l = /(\d+)/.exec(lo);
  if (!l) return undefined;
  const byPay = /\(\s*(\d+)\s*[-−]\s*납입기간\s*\)/.exec(hi);
  const h = byPay ? (pay === undefined ? undefined : Number(byPay[1]) - pay) : /(\d+)/.exec(hi) ? Number(/(\d+)/.exec(hi)![1]) : undefined;
  return h === undefined ? undefined : [Number(l[1]), h];
}
const payNums = (text: string) => [...text.matchAll(/(\d+)/g)].map((m) => Number(m[1]));

/** 쉼표 목록 나누기 — "10, 15, 20" · "100세, 종신" */
const tokens = (text: string) => text.split(/[,，、;]/).map((s) => s.trim()).filter(Boolean);
/** 보험기간 목록 — "N년" · "N세" · "종신", 수만 적으면 상품의 기간 모양을 따른다(N년만기 상품은 년, 그 밖에는 만기 나이) */
export function parseTerms(text: string, years: boolean): { list: Term[]; bad: string[] } {
  const list: Term[] = [], bad: string[] = [];
  for (const s of tokens(text)) {
    const t: Term | undefined = /종신/.test(s) ? { endAge: WHOLE_LIFE_AGE } : /^(\d+)\s*세/.test(s) ? { endAge: Number(/\d+/.exec(s)![0]) }
      : /^(\d+)\s*년/.test(s) ? { years: Number(/\d+/.exec(s)![0]) } : /^\d+$/.test(s) ? (years ? { years: Number(s) } : { endAge: Number(s) }) : undefined;
    if (!t || ("years" in t ? t.years < 1 : t.endAge < 1)) bad.push(s);
    else if (!list.some((o) => sameTerm(o, t))) list.push(t);
  }
  return { list, bad };
}
/** 납입기간 목록 — "10, 20" · "전기납" */
export function parsePays(text: string): { list: Pay[]; bad: string[] } {
  const list: Pay[] = [], bad: string[] = [];
  for (const s of tokens(text)) {
    const p: Pay | undefined = /전기/.test(s) ? "full" : /^(\d+)\s*(년|년납)?$/.test(s) ? Number(/\d+/.exec(s)![0]) : undefined;
    if (p === undefined || p === 0) bad.push(s);
    else if (!list.includes(p)) list.push(p);
  }
  return { list, bad };
}
/** 가입나이 목록 — "20, 30, 40" · "20~60"(한 살씩). ponytail: 120개까지 — 한 점마다 computeSpec 한 번이라 더 많으면 화면이 멈춘다 */
export function parseAges(text: string): { list: number[]; bad: string[] } {
  const set = new Set<number>(), bad: string[] = [];
  for (const s of tokens(text)) {
    const r = /^(\d+)\s*세?\s*[~∼〜-]\s*(\d+)\s*세?$/.exec(s), one = /^(\d+)\s*세?$/.exec(s);
    if (r) for (let a = Math.min(+r[1], +r[2]); a <= Math.max(+r[1], +r[2]); a++) set.add(a);
    else if (one) set.add(Number(one[1]));
    else bad.push(s);
  }
  const list = [...set].filter((a) => a <= 110).sort((a, b) => a - b);
  if (list.length > 120) bad.push(`${list.length}개 가운데 앞 120개만`);
  return { list: list.slice(0, 120), bad };
}

/** 가입 조건 표에서 고를 거리 — 보험기간 · 납입기간 후보와 가입나이 범위(남녀 합). 표가 비면 담보의 만기 나이 · 10 · 20년납 · 20 ~ 60세 */
export function productChoices(spec: MethodSpec): { terms: Term[]; pays: Pay[]; ages: [number, number] } {
  const rows = mainRows(spec), terms: Term[] = [], pays: Pay[] = [];
  let lo = Infinity, hi = -Infinity;
  for (const r of rows) {
    const t = termOfRow(r.term ?? "");
    if (t && !terms.some((o) => sameTerm(o, t))) terms.push(t);
    if (/전기/.test(r.pay ?? "") && !pays.includes("full")) pays.push("full");
    for (const p of /년\s*납/.test(r.pay ?? "") ? payNums(r.pay) : []) if (!pays.includes(p)) pays.push(p);
    for (const a of [r.age, r.ageF]) {
      const g = ageRange(a, 0);   // 상한이 납입기간에 따르면 가장 넓게(납입기간 0)
      if (g) { lo = Math.min(lo, g[0]); hi = Math.max(hi, g[1]); }
    }
  }
  if (!terms.length) terms.push({ endAge: mainEndAge(spec) });
  const nums = pays.filter((p): p is number => p !== "full").sort((a, b) => a - b);
  return {
    terms: terms.sort((a, b) => ("years" in a ? a.years : a.endAge) - ("years" in b ? b.years : b.endAge)),
    pays: pays.length ? [...(pays.includes("full") ? ["full" as const] : []), ...nums] : [10, 20],
    ages: Number.isFinite(lo) && hi >= lo ? [lo, hi] : [20, 60],
  };
}

/** 지금 계약(맨 위 산출 조건)을 한 점으로 — N년만기 상품은 고른 보험기간 · 전기납, 그 밖에는 주계약 만기 나이 · 고른 납입기간 */
export function pointOf(spec: MethodSpec, c: CalcContract): Point {
  const sex = c.sex ?? "M";
  if (spec.savings) return { sex, age: c.age, term: { years: savingsTerm(spec, c.payYears) }, pay: "full" };
  const yt = yearTerm(spec, c.payYears);
  return yt !== undefined ? { sex, age: c.age, term: { years: yt }, pay: "full" } : { sex, age: c.age, term: { endAge: mainEndAge(spec) }, pay: c.payYears };
}

/** 한 점의 보험기간 n · 납입기간 m(년) */
export function yearsOf(spec: MethodSpec, p: Point): { n: number; m: number } {
  const n = "years" in p.term ? p.term.years : coverYears(p.term.endAge, p.age);
  return { n, m: p.pay === "full" ? n : p.pay };
}

/** 한 점을 computeSpec · calcSheets 가 받는 모양으로 — 만기 나이를 바꾸면 주계약 만기와 같은 담보의 endAge 를 바꾼 사본 */
export function pointInput(spec: MethodSpec, base: CalcContract, p: Point): { spec: MethodSpec; contract: CalcContract } {
  const yk = yearKind(spec);
  const end = "endAge" in p.term ? p.term.endAge : yk ? undefined : p.age + p.term.years;
  const cur = mainEndAge(spec);
  // ponytail: 만기가 주계약과 같은 담보만 바꾼다 — 특약마다 다른 기간을 따로 고르게 하려면 계약 단위별 기간을 받는다
  const sp = end === undefined || end === cur ? spec : { ...spec, benefits: spec.benefits.map((b) => ((b.endAge ?? WHOLE_LIFE_AGE) === cur ? { ...b, endAge: end } : b)) };
  const n = end === undefined ? (p.term as { years: number }).years : coverYears(end, p.age);
  return { spec: sp, contract: { ...base, sex: p.sex, age: p.age, payYears: p.pay === "full" ? n : p.pay, termYears: yk ? n : undefined } };
}

/** 가입 조건 표에 없는 조합이면 그 까닭(있으면 undefined). 표가 비었으면 늘 있음 */
export function checkPoint(spec: MethodSpec, p: Point): string | undefined {
  const { n, m } = yearsOf(spec, p);
  if (n < 1) return `가입나이 ${p.age}세가 만기 나이 이상입니다`;
  if (m > n) return `납입기간 ${m}년이 보험기간 ${n}년보다 깁니다`;
  const rows = mainRows(spec);
  if (!rows.length) return undefined;
  const byTerm = rows.filter((r) => { const t = termOfRow(r.term ?? ""); return t && sameTerm(t, p.term); });
  if (!byTerm.length) return `가입 조건에 없는 보험기간입니다 (가입 조건: ${[...new Set(rows.map((r) => r.term))].join(" · ")})`;
  const byPay = byTerm.filter((r) => {
    const nums = /년\s*납/.test(r.pay ?? "") ? payNums(r.pay) : [], full = /전기/.test(r.pay ?? "");
    if (!nums.length && !full) return true;   // "주계약과 같음" 처럼 수가 없으면 따지지 않는다
    return p.pay === "full" ? full || nums.includes(n) : nums.includes(p.pay) || (full && p.pay === n);
  });
  if (!byPay.length) return `가입 조건에 없는 납입기간입니다 (${termLabel(p.term)}: ${byTerm.map((r) => r.pay).join(" / ")})`;
  const ok = byPay.some((r) => { const g = ageRange(p.sex === "F" && r.ageF ? r.ageF : r.age, m); return !g || (p.age >= g[0] && p.age <= g[1]); });
  return ok ? undefined : `가입나이 범위 밖입니다 (${byPay.map((r) => (p.sex === "F" && r.ageF ? r.ageF : r.age)).join(" / ")})`;
}

export interface PointResult { per100k?: number; premium?: number; reason?: string }
/** 한 점의 보험료 — 가입 조건에 없거나 계산 오류면 reason 만. 값은 computeSpec 그대로(10만원당 = 담보 10만원당의 합) */
export function premiumAt(spec: MethodSpec, base: CalcContract, p: Point): PointResult {
  const why = checkPoint(spec, p);
  if (why) return { reason: why };
  const inp = pointInput(spec, base, p);
  const r = computeSpec(inp.spec, inp.contract);
  if (r.errors.length) return { reason: r.errors.join(" / ") };
  return { per100k: r.benefits.reduce((s, b) => s + b.per100k, 0), premium: r.premium };
}
