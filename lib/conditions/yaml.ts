import { Document, isCollection, isMap, isNode, isScalar, isSeq, LineCounter, parseDocument, stringify, type Node } from "yaml";
import { combosOf, generateFormulas, lowNote, syncFromSurvivors } from "../methoddoc/formulas";
import { diffSpec, renameRate, type ChangeItem } from "./changes";
import { normFormula, parseRate, parseTimes, UNREAD } from "../methoddoc/parse";
import {
  emptySpec, hasProduct, METHOD_SPEC_VERSION, RATE_ROLE_LABEL, validateSpec,
  type BenefitSpec, type EntryRow, type Evidence, type ExpenseItem, type MethodSpec, type ProductInfo, type RateRef, type RateRole, type SurvivorSpec, type ComboSpec, type SavingsSpec,
} from "../methoddoc/spec";

/**
 * 조건 파일(YAML) ↔ MethodSpec.
 *
 * 왼쪽 편집기에 보이는 사람용 표기다. 이율·사업비는 "2.5%", "1.5/1000" 처럼 실무 표기로 적고,
 * 읽을 때 소수로 바꾼다. MethodSpec(JSON)과 1:1 이다(패키지에 함께 싣고 [불러오기]로도 연다).
 * 위험률 값 표(table)는 너무 길어 조건 파일에는 싣지 않는다(JSON 에는 남는다).
 */

// ── 표기 ────────────────────────────────────────────────────────────────────
/** 0.025 → "2.5%", 소수 오차는 지운다 */
export const pct = (x: number) => `${+(x * 100).toFixed(10)}%`;
/** 사업비 비율: 1% 이상은 %, 그 밖은 /1000 */
const expenseView = (x: number) => (x >= 0.01 ? pct(x) : `${+(x * 1000).toFixed(10)}/1000`);
/** "2.5%" · "1.5/1000" · 0.025 → 0.025 */
function rateOf(v: unknown): number | undefined {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") { const r = parseRate(v.trim()); return r ?? undefined; }
  return undefined;
}
const num = (v: unknown): number | undefined => {
  if (typeof v === "number") return Number.isFinite(v) ? v : undefined;
  if (typeof v === "string") { const x = Number(v.replace(/[,원세년\s]/g, "")); return Number.isFinite(x) && v.trim() ? x : undefined; }
  return undefined;
};
const str = (v: unknown) => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);
const ROLES = new Set(Object.keys(RATE_ROLE_LABEL));
const roleOf = (v: unknown): RateRole => {
  const s = str(v) ?? "";
  if (ROLES.has(s)) return s as RateRole;
  const byLabel = Object.entries(RATE_ROLE_LABEL).find(([, l]) => l === s)?.[0];
  return (byLabel as RateRole) ?? "other";
};

/** MethodSpec → 조건 파일에 보이는 모양(순서·표기 고정) */
export function yamlView(spec: MethodSpec): Record<string, unknown> {
  const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))) as T;
  const b = spec.basis;
  const view: Record<string, unknown> = {
    meta: clean({ productName: spec.meta.productName, insurer: spec.meta.insurer, kind: spec.meta.kind, version: spec.meta.version, date: spec.meta.date, note: spec.meta.note }),
    product: hasProduct(spec.product) ? clean({
      category: spec.product.category, types: spec.product.types,
      terms: spec.product.terms?.map((r) => clean({ label: r.label, term: r.term, pay: r.pay, age: r.age, ageF: r.ageF })),
      payFreqs: spec.product.payFreqs, sumLimit: spec.product.sumLimit, renewal: spec.product.renewal,
    }) : undefined,
    basis: clean({
      interest: b.interest !== undefined ? pct(b.interest) : undefined,
      standardInterest: b.standardInterest !== undefined ? pct(b.standardInterest) : undefined,
      minGuaranteed: b.minGuaranteed !== undefined ? pct(b.minGuaranteed) : undefined,
      averagePublished: b.averagePublished !== undefined ? pct(b.averagePublished) : undefined,
      waiver: b.waiver,
      waiverRateIds: b.waiverRateIds,
      lapse: b.lapse?.map((l) => clean({ label: l.label, rate: pct(l.rate), duringPayOnly: l.duringPayOnly })),
      lowRatio: b.lowRatio !== undefined ? pct(b.lowRatio) : undefined,
    }),
    rates: spec.rates.map((r) => clean({ id: r.id, name: r.name, role: r.role, durs: r.durs, source: r.source, adjustment: r.adjustment })),
    expenses: spec.expenses.map((e) => clean({
      group: e.group, symbol: e.symbol || undefined, basis: e.basis,
      rate: e.rate !== undefined ? expenseView(e.rate) : undefined,
      times: e.times !== undefined ? `${e.times}배` : undefined,
      phase: e.phase,
    })),
    combos: spec.combos?.length ? spec.combos.map((x) => clean({ id: x.id, name: x.name, rateIds: x.rateIds, formula: x.formula })) : undefined,
    survivors: spec.survivors?.length ? spec.survivors.map((x) => clean({ id: x.id, name: x.name, unit: x.unit, exitRateIds: x.exitRateIds, payFor: x.payFor })) : undefined,
    benefits: spec.benefits.map((x) => clean({
      id: x.id, name: x.name, unit: x.unit, role: x.role, trigger: x.trigger, multiple: x.multiple, base: x.base, amount: x.amount, endAge: x.endAge,
      waitDays: x.waitDays, waitPayRatio: x.waitPayRatio !== undefined ? pct(x.waitPayRatio) : undefined,
      reduceDays: x.reduceDays, reduceRatio: x.reduceRatio !== undefined ? pct(x.reduceRatio) : undefined,
      survivorId: x.survivorId, rateId: x.rateId, exitRateIds: x.exitRateIds, steps: x.steps, points: x.points,
      after: x.after ? clean({
        lump: x.after.lump, at: x.after.at,
        live: x.after.live ? { ...x.after.live, ratio: pct(x.after.live.ratio) } : undefined, death: x.after.death ? clean({ ...x.after.death }) : undefined,
        refund: x.after.refund || undefined, rateIds: x.after.rateIds, ultimate: x.after.ultimate,
      }) : undefined,
      maturity: x.maturity,
      parts: x.parts?.length ? x.parts.map((p) => clean({ name: p.name, survivorId: p.survivorId, rateId: p.rateId, ratio: p.ratio, half: p.half || undefined })) : undefined,
    })),
    units: spec.units.length > 1 ? spec.units : undefined,
    savings: spec.savings ? clean({
      credited: pct(spec.savings.credited),
      guarantee: spec.savings.guarantee.map((g) => ({ from: g.from, rate: pct(g.rate) })),
      maturityFloor: pct(spec.savings.maturityFloor),
      alphaYears: spec.savings.alphaYears, deductRatio: pct(spec.savings.deductRatio), deductYears: spec.savings.deductYears,
    }) : undefined,
    reserve: spec.reserve.notes.length ? spec.reserve : undefined,
    surrender: spec.surrender.notes.length || spec.surrender.deductionYears ? clean({ ...spec.surrender }) : undefined,
    formulas: spec.formulas.length ? spec.formulas.map((f) => clean({ section: f.section, label: f.label, text: f.text, note: f.note })) : undefined,
    sections: spec.sections.length ? spec.sections : undefined,
  };
  return clean(view);
}

const splitPath = (p: string): (string | number)[] => p.split(".").flatMap((seg) => {
  const m = /^([^[]+)((?:\[\d+\])*)$/.exec(seg);
  if (!m) return [seg];
  return [m[1], ...[...m[2].matchAll(/\[(\d+)\]/g)].map((x) => Number(x[1]))];
});

/** 한 줄로 두는 편이 읽기 쉬운 목록 — 사업비·해지율 한 행, 탈퇴 위험률 id 목록 */
function styleFlow(doc: Document) {
  const flowItems = (path: string[]) => {
    const seq = doc.getIn(path, true);
    if (isSeq(seq)) for (const it of seq.items) if (isMap(it)) it.flow = true;
  };
  flowItems(["expenses"]);
  flowItems(["basis", "lapse"]);
  flowItems(["product", "terms"]);
  flowItems(["survivors"]);
  flowItems(["combos"]);
  flowItems(["savings", "guarantee"]);
  { const w = doc.getIn(["basis", "waiverRateIds"], true); if (isSeq(w)) w.flow = true; }
  for (const key of ["types", "payFreqs"]) { const s = doc.getIn(["product", key], true); if (isSeq(s)) s.flow = true; }
  const bens = doc.getIn(["benefits"], true);
  if (isSeq(bens)) for (const b of bens.items) {
    if (!isMap(b)) continue;
    for (const key of ["exitRateIds", "steps", "points"]) {
      const s = b.get(key, true);
      if (isSeq(s)) { s.flow = true; for (const it of s.items) if (isMap(it)) it.flow = true; }
    }
  }
}

const CONF_LABEL = { high: "표에서 직접", medium: "본문 규칙", low: "⚠ 추정 — 확인 필요" };

/** MethodSpec → 조건 파일. evidence 를 주면 값마다 출처를 주석으로 단다 */
export function specToYaml(spec: MethodSpec, evidence: Evidence[] = [], header?: string): string {
  const doc = new Document(yamlView(spec));
  doc.commentBefore = header ?? ` 산출방법서 조건 (MethodSpec ${METHOD_SPEC_VERSION}) — 이율·사업비는 "2.5%", "1.5/1000" 처럼 적습니다`;
  styleFlow(doc);
  for (const e of evidence) {
    const node = doc.getIn(splitPath(e.path), true) as Node | undefined;
    if (!node) continue;
    const note = ` ${e.source} · ${CONF_LABEL[e.confidence]}`;
    if (isScalar(node)) node.comment = note;
    else node.commentBefore = note;
  }
  return doc.toString({ lineWidth: 0 });
}

// ── 조건 파일 → MethodSpec ─────────────────────────────────────────────────
export interface ParsedConditions {
  spec: MethodSpec;
  errors: { line: number; message: string }[];
  /** 조건 경로 → [시작 줄, 끝 줄] (1부터) */
  ranges: Map<string, [number, number]>;
}

function toSpec(raw: Record<string, unknown>, errors: ParsedConditions["errors"]): MethodSpec {
  const spec = emptySpec();
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
  const arr = (v: unknown) => (Array.isArray(v) ? v : []);
  const m = obj(raw.meta), b = obj(raw.basis);

  spec.meta = { productName: str(m.productName) ?? "" };
  for (const k of ["insurer", "kind", "version", "date", "note"] as const) if (str(m[k])) spec.meta[k] = str(m[k]);

  // 가입 조건 — 원문 표기 그대로 글자로 둔다. 빈 행(입력 화면에서 막 더한 것)은 건너뛴다
  const pr = obj(raw.product);
  const strs = (v: unknown) => arr(v).map(str).filter((s): s is string => !!s);
  const product: ProductInfo = {};
  if (str(pr.category)) product.category = str(pr.category);
  if (strs(pr.types).length) product.types = strs(pr.types);
  const terms = arr(pr.terms).map(obj).map((r): EntryRow => ({
    ...(str(r.label) ? { label: str(r.label) } : {}), term: str(r.term) ?? "", pay: str(r.pay) ?? "", age: str(r.age) ?? "",
    ...(str(r.ageF) ? { ageF: str(r.ageF) } : {}),
  })).filter((r) => r.label || r.term || r.pay || r.age || r.ageF);
  if (terms.length) product.terms = terms;
  if (strs(pr.payFreqs).length) product.payFreqs = strs(pr.payFreqs);
  for (const k of ["sumLimit", "renewal"] as const) if (str(pr[k])) product[k] = str(pr[k]);
  if (hasProduct(product)) spec.product = product;

  // 시산 기준(contract)은 조건이 아니다 — 계산할 계약 한 점은 맨 위 [산출 조건]에서 고른다(조건 파일에 저장하지 않는다)
  if (raw.contract !== undefined) errors.push({ line: 0, message: "contract(시산 기준)는 쓰지 않습니다 — 성별·가입나이·납입기간은 맨 위 [산출 조건]에서 고릅니다. 이 줄들은 지워도 됩니다" });

  for (const k of ["interest", "standardInterest", "minGuaranteed", "averagePublished", "lowRatio"] as const) {
    if (b[k] === undefined) continue;
    const v = rateOf(b[k]);
    if (v === undefined) errors.push({ line: 0, message: `basis.${k}: "${String(b[k])}" 를 비율로 읽을 수 없습니다 (예: 2.5%)` });
    else spec.basis[k] = v;
  }
  if (typeof b.waiver === "boolean") spec.basis.waiver = b.waiver;
  const wids = arr(b.waiverRateIds).map(str).filter((x): x is string => !!x);
  if (wids.length) spec.basis.waiverRateIds = wids;
  const lapse = arr(b.lapse).map(obj).map((l) => ({ label: str(l.label), rate: rateOf(l.rate) ?? 0, duringPayOnly: l.duringPayOnly === true }));
  if (lapse.length) spec.basis.lapse = lapse.map((l) => (l.label ? l : { rate: l.rate, duringPayOnly: l.duringPayOnly }));

  spec.rates = arr(raw.rates).map(obj).map((r, i): RateRef => ({
    id: str(r.id) ?? `r${i + 1}`, name: str(r.name) ?? `위험률 ${i + 1}`, role: roleOf(r.role),
    ...(Number.isInteger(r.durs) && (r.durs as number) > 0 ? { durs: r.durs as number } : {}),
    ...(str(r.source) ? { source: str(r.source) } : {}), ...(str(r.adjustment) ? { adjustment: str(r.adjustment) } : {}),
  }));

  spec.expenses = arr(raw.expenses).map(obj).map((e): ExpenseItem => {
    const item: ExpenseItem = { group: str(e.group) ?? "사업비", symbol: str(e.symbol) ?? "", basis: str(e.basis) ?? "" };
    const times = typeof e.times === "number" ? e.times : typeof e.times === "string" ? parseTimes(e.times) ?? num(e.times) : undefined;
    if (times !== undefined && times !== null) item.times = times;
    else { const r = rateOf(e.rate); if (r !== undefined) item.rate = r; }
    if (str(e.phase)) item.phase = str(e.phase);
    return item;
  });

  spec.benefits = arr(raw.benefits).map(obj).map((x, i): BenefitSpec => {
    const role = roleOf(x.role);
    const ben: BenefitSpec = { id: str(x.id) ?? `b${i + 1}`, name: str(x.name) ?? `담보 ${i + 1}`, role: role === "waiver" || role === "lapse" ? "other" : role };
    if (str(x.unit)) ben.unit = str(x.unit);
    if (str(x.trigger)) ben.trigger = str(x.trigger);
    if (str(x.base) === "premium") ben.base = "premium";     // 보장금액 기준 — 보험료의 배수(없으면 정액: 가입금액 × 배수)
    for (const k of ["multiple", "amount", "endAge", "waitDays", "reduceDays"] as const) { const v = num(x[k]); if (v !== undefined) ben[k] = v; }
    { const v = rateOf(x.waitPayRatio); if (v !== undefined) ben.waitPayRatio = v; }
    { const v = rateOf(x.reduceRatio); if (v !== undefined) ben.reduceRatio = v; }
    if (str(x.rateId)) ben.rateId = str(x.rateId);
    const ids = arr(x.exitRateIds).map(str).filter((s): s is string => !!s);
    if (ids.length) ben.exitRateIds = ids;
    const steps = arr(x.steps).map(obj).map((s) => ({ fromAge: num(s.fromAge) ?? 0, toAge: num(s.toAge) ?? 0, multiple: num(s.multiple) ?? 1 }));
    if (steps.length) ben.steps = steps;
    const points = arr(x.points).map(obj).map((p) => ({ age: num(p.age) ?? 0, multiple: num(p.multiple) ?? 1 }));
    if (points.length) ben.points = points;
    // 발생후 보장 — 생존보장(매월 지급률 · 확정 · 생존 햇수) · 사망보장(배수 · 발생 뒤 햇수, 없으면 보험기간) · 발생후 사망률
    const af = obj(x.after), live = obj(af.live), death = obj(af.death);
    if (x.after && typeof x.after === "object") {
      ben.after = { rateIds: arr(af.rateIds).map(str).filter((s): s is string => !!s) };
      if (num(af.lump)) ben.after.lump = num(af.lump);                    // 발생 때 한 번에 주는 배수(일시금)
      if (str(af.at) === "5/8") ben.after.at = "5/8";                     // 첫해 발생 시점 — 면책 90일 뒤 남은 3/4 의 가운데
      if (af.live) ben.after.live = { ratio: rateOf(live.ratio) ?? 0, fixed: num(live.fixed) ?? 0, years: num(live.years) ?? 0, ...(str(live.freq) === "year" ? { freq: "year" as const } : {}) };
      if (af.death) ben.after.death = { multiple: num(death.multiple) ?? 1, ...(num(death.years) !== undefined ? { years: num(death.years) } : {}) };
      if (af.refund === true) ben.after.refund = true;
      if (str(af.ultimate)) ben.after.ultimate = str(af.ultimate);         // 발생후 사망률 표가 끝난 뒤 쓰는 위험률(보통 사망률)                    // 삭감으로 덜 준 일시금을 발생 뒤 사망 때 준다
    }
    { const v = num(x.maturity); if (v) ben.maturity = v; }
    // 함께 묶는 급부 — 한 보험료로 같이 내는 다른 급부(대상자수 lx(k) × 위험률 × 배수, 발생과 같은 해 겹치는 몫 절반)
    const parts = arr(x.parts).map(obj).map((p, k) => ({
      name: str(p.name) ?? `급부 ${k + 1}`, ...(str(p.survivorId) ? { survivorId: str(p.survivorId) } : {}),
      rateId: str(p.rateId) ?? "", ratio: num(p.ratio) ?? 1, ...(p.half === true ? { half: true } : {}),
    })).filter((p) => p.rateId);
    if (parts.length) ben.parts = parts;
    return ben;
  });

  // 생존자 lx(k) — 적혀 있으면 담보는 survivorId 로 가져다 쓴다(없으면 담보의 탈퇴 위험률에서 만든다)
  const survivors = arr(raw.survivors).map(obj).map((x, i): SurvivorSpec => ({
    id: str(x.id) ?? `s${i + 1}`, ...(str(x.name) ? { name: str(x.name) } : {}), ...(str(x.unit) ? { unit: str(x.unit) } : {}),
    exitRateIds: arr(x.exitRateIds).map(str).filter((s): s is string => !!s),
    ...(arr(x.payFor).length ? { payFor: arr(x.payFor).map(str).filter((s): s is string => !!s) } : {}),
  }));
  if (survivors.length) spec.survivors = survivors;
  // 위험률 합성 — 유지자의 대상 위험률 · 보험금의 급부 위험률(rateId)이 가져다 쓴다
  const combos = arr(raw.combos).map(obj).map((x, i): ComboSpec => ({
    id: str(x.id) ?? `c${i + 1}`, ...(str(x.name) ? { name: str(x.name) } : {}), rateIds: arr(x.rateIds).map(str).filter((s): s is string => !!s),
    ...(str(x.formula) ? { formula: str(x.formula) } : {}),
  }));
  if (combos.length) spec.combos = combos;
  for (const c of combos) for (const id of c.rateIds) if (!spec.rates.some((r) => r.id === id)) errors.push({ line: 0, message: `위험률 합성 "${c.id}" 가 없는 위험률 id "${id}" 를 가리킵니다` });
  arr(raw.benefits).map(obj).forEach((x, i) => { if (str(x.survivorId) && spec.benefits[i]) spec.benefits[i].survivorId = str(x.survivorId); });
  for (const ben of spec.benefits) if (ben.survivorId && !survivors.some((s) => s.id === ben.survivorId)) errors.push({ line: 0, message: `담보 "${ben.name}" 가 없는 생존자 "${ben.survivorId}" 를 가리킵니다` });
  for (const sv of survivors) for (const id of sv.exitRateIds) if (!spec.rates.some((r) => r.id === id)) errors.push({ line: 0, message: `생존자 "${sv.id}" 가 없는 위험률 id "${id}" 를 가리킵니다` });

  spec.units = arr(raw.units) as MethodSpec["units"];
  // 적립형(공시이율형 저축보험) — 비율은 "2.27%", 배수·기간은 수
  if (raw.savings !== undefined) {
    const sv = obj(raw.savings);
    const r = (k: string, d: number) => { const v = rateOf(sv[k]); if (v === undefined && sv[k] !== undefined) errors.push({ line: 0, message: `savings.${k}: "${String(sv[k])}" 를 비율로 읽을 수 없습니다 (예: 2.27%)` }); return v ?? d; };
    const savings: SavingsSpec = {
      credited: r("credited", 0),
      guarantee: arr(sv.guarantee).map(obj).map((g) => ({ from: num(g.from) ?? 0, rate: rateOf(g.rate) ?? 0 })).sort((a, b) => a.from - b.from),
      maturityFloor: r("maturityFloor", 1),
      alphaYears: num(sv.alphaYears) ?? 7, deductRatio: r("deductRatio", 0), deductYears: num(sv.deductYears) ?? 7,
    };
    spec.savings = savings;
    // 옛 적립형 조건(2026-10-10 오전 — 사망보험금 배수를 savings.deathMultiple 에 적었다)은 보장 하나로 옮겨 읽는다(기준: 보험료의 배수)
    const dm = num(sv.deathMultiple), death = spec.rates.find((x) => x.role === "death");
    if (dm !== undefined && !spec.benefits.length) spec.benefits.push({ id: "b1", name: "사망", role: "death", base: "premium", multiple: dm, ...(death ? { exitRateIds: [death.id] } : {}) });
  }
  const rs = obj(raw.reserve), sr = obj(raw.surrender);
  spec.reserve = { notes: arr(rs.notes).map(str).filter((s): s is string => !!s) };
  spec.surrender = { notes: arr(sr.notes).map(str).filter((s): s is string => !!s), ...(num(sr.deductionYears) ? { deductionYears: num(sr.deductionYears) } : {}) };
  spec.formulas = arr(raw.formulas).map(obj).map((f) => ({ section: str(f.section) ?? "기타", label: str(f.label) ?? "", text: str(f.text) ?? "", ...(str(f.note) ? { note: lowNote(str(f.note)!) } : {}) }));
  spec.sections = arr(raw.sections).map(obj).map((s) => ({ title: str(s.title) ?? "", paragraphs: arr(s.paragraphs).map(str).filter((x): x is string => !!x) }));

  // 담보가 가리키는 위험률 id 가 목록에 있는지 — 급부 위험률 · 함께 묶는 급부는 위험률 합성도 된다
  const ids = new Set(spec.rates.map((r) => r.id)), combo = new Set([...ids, ...(spec.combos ?? []).map((c) => c.id)]);
  for (const ben of spec.benefits) {
    for (const id of [...ben.exitRateIds ?? [], ...ben.after?.rateIds ?? [], ...(ben.after?.ultimate ? [ben.after.ultimate] : [])]) if (!ids.has(id)) errors.push({ line: 0, message: `담보 "${ben.name}" 가 없는 위험률 id "${id}" 를 가리킵니다` });
    for (const id of [ben.rateId, ...(ben.parts ?? []).map((p) => p.rateId)]) if (id && !combo.has(id)) errors.push({ line: 0, message: `담보 "${ben.name}" 가 없는 위험률 id "${id}" 를 가리킵니다` });
    for (const p of ben.parts ?? []) if (p.survivorId && !spec.survivors?.some((x) => x.id === p.survivorId)) errors.push({ line: 0, message: `담보 "${ben.name}" 의 "${p.name}" 가 없는 유지자 "${p.survivorId}" 를 가리킵니다` });
  }
  return syncFromSurvivors(spec);
}

export function yamlToSpec(src: string): ParsedConditions {
  const lc = new LineCounter();
  const doc = parseDocument(src, { lineCounter: lc });
  const errors: ParsedConditions["errors"] = doc.errors.map((e) => ({ line: e.linePos?.[0]?.line ?? 0, message: e.message.split("\n")[0] }));
  const ranges = new Map<string, [number, number]>();
  const lineOf = (off: number) => lc.linePos(Math.max(0, off)).line;
  const record = (path: string, from?: number, to?: number) => {
    if (from === undefined) return;
    const end = to !== undefined && to > from ? to - 1 : from;
    ranges.set(path, [lineOf(from), lineOf(end)]);
  };
  const walk = (node: unknown, path: string) => {
    if (isMap(node)) {
      for (const pair of node.items) {
        const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
        const p = path ? `${path}.${key}` : key;
        const k = pair.key as Node | null, v = pair.value as Node | null;
        record(p, k?.range?.[0], v?.range?.[1] ?? k?.range?.[1]);
        walk(pair.value, p);
      }
    } else if (isSeq(node)) {
      node.items.forEach((it, i) => { const n = it as Node; const p = `${path}[${i}]`; record(p, n?.range?.[0], n?.range?.[1]); walk(it, p); });
    }
  };
  walk(doc.contents, "");
  let spec = emptySpec();
  if (!doc.errors.length) {
    const js = doc.toJS({ maxAliasCount: 50 });
    if (js && typeof js === "object") spec = toSpec(js as Record<string, unknown>, errors);
    else if (src.trim()) errors.push({ line: 1, message: "조건 파일의 맨 위는 meta:, basis: 같은 항목이어야 합니다" });
  }
  for (const w of validateSpec(spec)) errors.push({ line: 0, message: w });
  return { spec, errors, ranges };
}

/** JSON(MethodSpec) → 스펙. 다른 앱이 낸 파일을 그대로 받는다 */
export function jsonToSpec(text: string): MethodSpec {
  const raw = JSON.parse(text) as Partial<MethodSpec>;
  if (!raw || typeof raw !== "object" || !("basis" in raw || "meta" in raw)) throw new Error("MethodSpec JSON 이 아닙니다 (meta·basis 가 없음)");
  const errors: ParsedConditions["errors"] = [];
  // 표기를 한 번 거쳐 모양을 맞춘다(없는 칸 채우기·id 확인)
  const spec = toSpec(yamlView({ ...emptySpec(), ...raw, meta: { productName: "", ...raw.meta } } as MethodSpec) as Record<string, unknown>, errors);
  // 위험률 값 표는 조건 파일에 싣지 않지만 JSON 으로 받은 것은 살려 둔다
  raw.rates?.forEach((r, i) => {
    if (!spec.rates[i]) return;
    if (r.table) spec.rates[i].table = r.table;
    if (r.tables) spec.rates[i].tables = r.tables;
  });
  return spec;
}

// ── 산출방법서를 고쳐 되읽은 값을 조건 파일에 반영 ──────────────────────────
/** changes = 한 줄 글 목록(기록용) · items = 항목별 변경(반영 확인 창이 줄마다 보이고 고르게 한다 — `applyChanges`) */
export interface MergeResult { spec: MethodSpec; changes: string[]; items: ChangeItem[] }

/** 가입 조건 비교용 — 칸 순서가 달라도 같은 내용이면 같다 */
const productKey = (p?: ProductInfo) => JSON.stringify(p ? {
  category: p.category, types: p.types, payFreqs: p.payFreqs, sumLimit: p.sumLimit, renewal: p.renewal,
  terms: p.terms?.map((r) => ({ label: r.label, term: r.term, pay: r.pay, age: r.age, ageF: r.ageF })),
} : null);

/**
 * 되읽은 스펙(parsed)에서 근거가 있는 값만 지금 조건(current)에 덮는다.
 * 위험률은 이름으로 짝지어 id·값 표를 지키고, 담보가 가리키는 id 도 그에 맞춰 옮긴다.
 * standard(표준 산출방법서를 읽음)면 위험률 표에서 지운 행도 조건에서 뺀다 — 담보가 쓰지 않는 것만. 다른 양식은 일부만 읽힐 수 있어 더하기만 한다.
 */
export function mergeSpec(current: MethodSpec, parsed: MethodSpec, evidence: Evidence[], opt: { standard?: boolean } = {}): MergeResult {
  const out: MethodSpec = JSON.parse(JSON.stringify(current));
  const changes: string[] = [];
  const took = new Set(evidence.filter((e) => e.confidence !== "low").map((e) => e.path.replace(/\[\d+\].*$/, "")));
  const show = (v: unknown) => (typeof v === "number" ? (v < 1 && v > 0 ? pct(v) : String(v)) : JSON.stringify(v));
  const setIf = (path: string, get: (s: MethodSpec) => unknown, set: (s: MethodSpec, v: never) => void) => {
    if (!took.has(path)) return;
    const a = get(out), b = get(parsed);
    if (b === undefined || JSON.stringify(a) === JSON.stringify(b)) return;
    set(out, b as never);
    changes.push(`${path}: ${show(a)} → ${show(b)}`);
  };
  setIf("meta.productName", (s) => s.meta.productName || undefined, (s, v) => { s.meta.productName = v; });
  setIf("meta.kind", (s) => s.meta.kind, (s, v) => { s.meta.kind = v; });
  if (took.has("product") && hasProduct(parsed.product) && productKey(out.product) !== productKey(parsed.product)) {
    changes.push(`product: 가입 조건 ${out.product?.terms?.length ?? 0}행 → ${parsed.product.terms?.length ?? 0}행 갱신`);
    out.product = parsed.product;
  }
  for (const k of ["interest", "standardInterest", "minGuaranteed", "averagePublished", "lowRatio", "waiver"] as const) {
    setIf(`basis.${k}`, (s) => s.basis[k], (s, v) => { (s.basis as Record<string, unknown>)[k] = v; });
  }
  setIf("basis.lapse", (s) => s.basis.lapse, (s, v) => { s.basis.lapse = v; });
  // 문서의 칸에 글은 있는데 값으로 읽지 못한 것(되읽기가 경고로 알린다) — 지운 것으로 치지 않고 지금 조건 값을 둔다
  const unread = new Set(evidence.filter((e) => e.source === UNREAD).map((e) => e.path));
  if (parsed.savings && out.savings) {
    const keep = Object.fromEntries(Object.entries(out.savings).filter(([k]) => unread.has(`savings.${k}`)));
    parsed = { ...parsed, savings: { ...parsed.savings, ...keep } };
  }
  setIf("savings", (s) => s.savings, (s, v) => { s.savings = v; });
  if (took.has("expenses") && (parsed.expenses.length || unread.size)) {
    const key = (e: ExpenseItem) => (e.symbol || e.group);
    const next: ExpenseItem[] = parsed.expenses.map((e) => ({ ...e, raw: undefined }));
    out.expenses.forEach((e, i) => { if (unread.has(`expenses.${key(e)}`) && !next.some((x) => key(x) === key(e))) next.splice(i, 0, e); });
    const view = (es: ExpenseItem[]) => es.map((e) => `${e.symbol}=${e.rate ?? e.times}`).join(" ");
    if (next.length && view(out.expenses) !== view(next)) { changes.push(`expenses: ${view(out.expenses)} → ${view(next)}`); out.expenses = next; }
  }
  // 위험률: 이름으로 짝짓는다
  const idMap = new Map<string, string>();
  if (took.has("rates")) for (const [i, r] of parsed.rates.entries()) {
    const bare = r.name.replace(/^.* · /, "");
    let hit = out.rates.find((x) => x.name === r.name || x.name === bare);
    // 표준 양식의 예정위험률 표는 기호(= 위험률 id)를 싣는다 — 기호가 같고 옛 이름이 문서에 없으면 이름을 고친 것이다(새 위험률이 아니다 — 값 표가 이어진 채로)
    // ponytail: 되읽기가 기호를 못 읽어 차례로 붙인 id(r1 · r2 …)와 실제 기호를 가릴 수 없어 그 모양은 기호로 치지 않는다
    const sym = opt.standard && r.id !== `r${i + 1}` && /^[A-Za-z][A-Za-z0-9]*$/.test(r.id);
    if (!hit && sym) {
      const old = out.rates.find((x) => x.id === r.id && !parsed.rates.some((p) => p.name === x.name || p.name.replace(/^.* · /, "") === x.name));
      if (old) { changes.push(`rates "${old.name}" 이름: ${old.name} → ${r.name}`); old.name = r.name; hit = old; }
    }
    if (hit) {
      // 이름은 그대로고 기호만 고쳤다 — 그 위험률을 가리키는 담보 · 유지자 · 합성 · 납입면제 사유까지 함께 옮긴다
      if (sym && hit.id !== r.id && !out.rates.some((x) => x.id === r.id) && !parsed.rates.some((p) => p !== r && p.id === hit!.id)) {
        changes.push(`rates "${hit.name}" 기호: ${hit.id} → ${r.id}`);
        renameRate(out, hit.id, r.id);
      }
      idMap.set(r.id, hit.id);
      if (hit.role !== r.role) { changes.push(`rates "${hit.name}" 유형: ${hit.role} → ${r.role}`); hit.role = r.role; }
      if (opt.standard && hit.durs !== r.durs) {     // 2차원 위험률의 경과 열 수 — 표 칸 "별첨 — 진단 나이 × 경과 0 ~ N년"
        changes.push(`rates "${hit.name}" 경과 열: ${hit.durs ?? "—"} → ${r.durs ?? "—"}`);
        if (r.durs) hit.durs = r.durs; else delete hit.durs;
      }
      if (opt.standard) {
        // 표준 양식은 근거·출처 칸이 곧 조건이다 — 고친 것도 지운 것도 알린다(예전에는 말없이 바뀌어 "바뀐 곳 없음" 으로 보였다)
        if ((r.source ?? "") !== (hit.source ?? "") && !/^시트 /.test(r.source ?? "")) {
          changes.push(`rates "${hit.name}" 근거: ${hit.source ?? "—"} → ${r.source ?? "—"}`);
          if (r.source) hit.source = r.source; else delete hit.source;
        }
      } else if (r.source && r.source !== hit.source && !/^시트 /.test(r.source)) { hit.source = r.source; }
    } else {
      const id = out.rates.some((x) => x.id === r.id) ? `r${out.rates.length + 1}` : r.id;
      idMap.set(r.id, id);
      out.rates.push({ ...r, id });
      changes.push(`rates: "${r.name}" 추가`);
    }
  }
  // 납입면제 사유(유형과 상관없는 위험률) — 위험률 id 는 짝지은 대로 옮긴다
  if (took.has("basis.waiverRateIds")) {
    const next = parsed.basis.waiverRateIds?.map((id) => idMap.get(id) ?? id);
    if (JSON.stringify(next ?? []) !== JSON.stringify(out.basis.waiverRateIds ?? [])) {
      changes.push(`basis.waiverRateIds: ${JSON.stringify(out.basis.waiverRateIds ?? [])} → ${JSON.stringify(next ?? [])}`);
      out.basis.waiverRateIds = next;
    }
  }
  if (took.has("benefits") && parsed.benefits.length) {
    const fix = (id?: string) => (id ? idMap.get(id) ?? id : id);
    // 문서의 담보 표가 곧 담보다 — 문서에서 지운 칸(면책 "없음"·구간 주석 삭제)은 조건에서도 빠진다. id 와(문서에 없으면) 단위만 이어받는다
    const next = parsed.benefits.map((b, i) => {
      const prev = out.benefits.find((x) => x.name === b.name);
      const ben: BenefitSpec = { ...b, id: prev?.id ?? b.id, rateId: fix(b.rateId), exitRateIds: b.exitRateIds?.map((x) => fix(x)!) };
      if (!ben.unit && prev?.unit) ben.unit = prev.unit;
      // 읽지 못한 칸(보장금액 배수 "반" · 면책 "3개월")은 지금 값 그대로
      if (prev && unread.has(`benefits[${i}].multiple`)) Object.assign(ben, { multiple: prev.multiple, amount: prev.amount });
      if (prev && unread.has(`benefits[${i}].waitDays`)) Object.assign(ben, { waitDays: prev.waitDays, waitPayRatio: prev.waitPayRatio, reduceDays: prev.reduceDays, reduceRatio: prev.reduceRatio });
      return JSON.parse(JSON.stringify(ben)) as BenefitSpec;     // undefined 칸을 지워 비교·저장이 깔끔하게
    });
    const view = (bs: BenefitSpec[]) => JSON.stringify(bs.map((b) => [b.name, b.role, b.multiple, b.base, b.amount, b.endAge, b.waitDays, b.waitPayRatio, b.reduceDays, b.reduceRatio, b.trigger, b.survivorId, b.rateId, b.exitRateIds, b.steps, b.points, b.after, b.maturity, b.parts]));
    if (view(out.benefits) !== view(next)) { changes.push(`benefits: ${out.benefits.length}개 → ${next.length}개 갱신`); out.benefits = next; }
  }
  if (took.has("survivors")) {
    const fix = (id: string) => idMap.get(id) ?? id;
    const next = parsed.survivors?.map((x) => ({ ...x, exitRateIds: x.exitRateIds.map(fix) }));
    if (JSON.stringify(next ?? null) !== JSON.stringify(out.survivors ?? null)) {
      changes.push(`survivors: 생존자 ${out.survivors?.length ?? 0}개 → ${next?.length ?? 0}개 갱신`);
      out.survivors = next;
      if (!next) out.benefits = out.benefits.map((b) => ({ ...b, survivorId: undefined }));
    }
  }
  // 표준 양식(v8)은 납입면제를 따로 적지 않는다 — [납입] 유지자의 대상 위험률이 곧 납입면제 사유이고 되읽기가 그것으로 basis 를 맞춰 둔다.
  // 유지자를 따로 적지 않는 조건(담보·납입면제에서 만들어지는 모양)이면 그 basis 를 견줘 넣는다 — 적어 둔 조건은 유지자가 곧 납입면제다(위에서 넣었다)
  if (opt.standard && took.has("survivors") && !took.has("basis.waiverRateIds") && !out.survivors?.length) {
    const next = parsed.basis.waiverRateIds?.map((id) => idMap.get(id) ?? id);
    if (JSON.stringify(next ?? []) !== JSON.stringify(out.basis.waiverRateIds ?? [])) {
      changes.push(`basis.waiverRateIds: ${JSON.stringify(out.basis.waiverRateIds ?? [])} → ${JSON.stringify(next ?? [])}`);
      if (next?.length) out.basis.waiverRateIds = next; else delete out.basis.waiverRateIds;
    }
    if (!!parsed.basis.waiver !== !!out.basis.waiver) {
      changes.push(`basis.waiver: ${!!out.basis.waiver} → ${!!parsed.basis.waiver}`);
      out.basis.waiver = !!parsed.basis.waiver;
    }
  }
  // 위험률 합성 — 갱신한 유지자·보험금에서 만들어지는 것까지 펼쳐 견준다(적지 않아도 같은 합성이면 바뀐 게 아니다)
  if (took.has("combos") || (opt.standard && took.has("survivors"))) {
    const next = parsed.combos?.map((x) => ({ ...x, rateIds: x.rateIds.map((id) => idMap.get(id) ?? id) }));
    const view = (s: MethodSpec) => JSON.stringify(combosOf(s).map((c) => [c.id, c.name ?? "", [...c.rateIds].sort(), normFormula(c.formula ?? "")]));
    if (view({ ...out, combos: next }) !== view(out)) {
      changes.push(`combos: 위험률 합성 ${combosOf(out).length}개 → ${combosOf({ ...out, combos: next }).length}개 갱신`);
      out.combos = next;
    }
  }
  // 표준 양식의 위험률 표에서 지운 행 — 담보(갱신된)가 쓰지 않는 것만 뺀다
  if (opt.standard && took.has("rates")) {
    const kept = new Set(parsed.rates.map((r) => idMap.get(r.id) ?? r.id));
    const used = new Set([...out.benefits.flatMap((b) => [b.rateId, ...(b.exitRateIds ?? [])]), ...(out.survivors ?? []).flatMap((x) => x.exitRateIds), ...(out.combos ?? []).flatMap((x) => x.rateIds)].filter(Boolean));
    const gone = out.rates.filter((r) => !kept.has(r.id) && !used.has(r.id));
    if (gone.length) { changes.push(`rates: "${gone.map((r) => r.name).join('", "')}" 삭제`); out.rates = out.rates.filter((r) => !gone.includes(r)); }
  }
  // 표준 산출방법서에서만 오는 것 — 회사·판·비고, 식, 준비금·환급금 주석, 원문 절
  for (const k of ["insurer", "version", "date", "note"] as const) setIf(`meta.${k}`, (s) => s.meta[k], (s, v) => { s.meta[k] = v; });
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  // 식은 문서에서 절 순서로 나온다 — 순서만 다른 것은 바뀐 게 아니다.
  // 문서의 식이 "고치기 전 조건"의 자동 식과 같으면(위험률·담보를 바꿔 새 자동 식과 달라졌을 뿐) 사람이 고친 식이 아니다 — 조건에 남기지 않는다
  const autoCur = generateFormulas(current);
  const stale = (f: MethodSpec["formulas"][number]) => autoCur.some((a) => a.section === f.section && a.label === f.label
    && normFormula(a.text) === normFormula(f.text) && normFormula(a.note ?? "") === normFormula(f.note ?? ""));
  // 고친 식 아래의 주석이 자동 식의 주석 그대로면(문서가 자동 주석을 함께 싣는다) 사람이 적은 주석이 아니다 — 식만 남긴다
  const bare = <F extends MethodSpec["formulas"][number]>(f: F): F => {
    if (!f.note || !autoCur.some((a) => a.section === f.section && a.label === f.label && normFormula(a.note ?? "") === normFormula(f.note!))) return f;
    const rest = { ...f };
    delete rest.note;
    return rest;
  };
  const fresh = parsed.formulas.filter((f) => !stale(f)).map(bare);
  // 빈칸·표기 차이(LaTeX 를 거치면 "× (" 가 "×(" 가 된다)는 바뀐 게 아니다 — 자동 식과 같은 normFormula 로 견준다
  const fkey = (fs: MethodSpec["formulas"]) => fs.map((f) => JSON.stringify([f.section, f.label, normFormula(f.text), normFormula(f.note ?? "")])).sort();
  if (took.has("formulas") && !same(fkey(out.formulas.map(bare)), fkey(fresh))) {
    changes.push(`formulas: 조건의 식 ${out.formulas.length}개 → ${fresh.length}개 (${fresh.map((f) => f.label).join(", ") || "자동 식만"})`);
    out.formulas = fresh;
  }
  if (took.has("reserve") && !same(out.reserve.notes, parsed.reserve.notes)) {
    changes.push(`reserve.notes: ${out.reserve.notes.length}줄 → ${parsed.reserve.notes.length}줄`);
    out.reserve = { notes: parsed.reserve.notes };
  }
  // 해약공제 기간은 적지 않으면 7년이다(자동 식이 같은 글자를 낸다) — 문서가 7년이라 적어도 조건에 없던 칸이면 바뀐 것이 아니다
  const dy = (s: MethodSpec["surrender"]) => ({ ...s, deductionYears: s.deductionYears ?? 7 });
  if (took.has("surrender") && !same(dy(out.surrender), dy(parsed.surrender))) {
    changes.push(`surrender: 해약공제 ${out.surrender.deductionYears ?? "—"}년 · 주석 ${out.surrender.notes.length}줄 → ${parsed.surrender.deductionYears ?? "—"}년 · ${parsed.surrender.notes.length}줄`);
    out.surrender = parsed.surrender;
  }
  if (took.has("sections") && !same(out.sections, parsed.sections)) {
    changes.push(`sections: 원문 절 ${out.sections.length}개 → ${parsed.sections.length}개`);
    out.sections = parsed.sections;
  }
  return { spec: out, changes, items: diffSpec(current, out) };
}

/**
 * 바뀐 항목만 조건 파일 안에서 고친다 — 사용자가 적은 주석·순서를 지킨다.
 * 새 파일을 통째로 다시 쓰지 않는다.
 */
export function patchYaml(src: string, next: MethodSpec): string {
  const doc = parseDocument(src);
  if (doc.errors.length) return specToYaml(next);
  const view = yamlView(next);
  const cur = yamlView(yamlToSpec(src).spec);
  for (const [section, value] of Object.entries(view)) {
    if (JSON.stringify(cur[section]) === JSON.stringify(value)) continue;
    const isObj = value && typeof value === "object" && !Array.isArray(value);
    if (isObj && cur[section] && typeof cur[section] === "object" && !Array.isArray(cur[section])) {
      // meta·basis 는 칸 단위로
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (JSON.stringify((cur[section] as Record<string, unknown>)[k]) !== JSON.stringify(v)) doc.setIn([section, k], doc.createNode(v));
      }
    } else doc.setIn([section], doc.createNode(value));
  }
  for (const section of Object.keys(cur)) if (!(section in view)) doc.deleteIn([section]);
  styleFlow(doc);
  return doc.toString({ lineWidth: 0 });
}

// ── 입력 화면에서 한 칸씩 고치기 ────────────────────────────────────────────
export type YamlPath = (string | number)[];
/** value 가 undefined 면 지운다. add 는 목록 끝에 붙인다 */
export interface YamlEdit { path: YamlPath; value?: unknown; add?: boolean }

/** ["rates", 0, "name"] → "rates[0].name" (산출방법서 블록·줄 범위와 같은 경로) */
export const pathKey = (p: YamlPath) => p.map((k, i) => (typeof k === "number" ? `[${k}]` : i ? `.${k}` : k)).join("");

/** 새로 만드는 항목 중 한 줄로 두는 것 — specToYaml 의 styleFlow 와 같은 관례 */
const FLOW = /^(expenses|basis\.lapse|product\.terms|survivors|combos|savings\.guarantee)\[\d+\]$|\.(exitRateIds|rateIds|payFor|steps|points)(\[\d+\])?$|^product\.(types|payFreqs)$|^basis\.waiverRateIds$/;
function markFlow(node: unknown, key: string) {
  if (!isCollection(node)) return;
  if (FLOW.test(key)) node.flow = true;
  if (isMap(node)) for (const p of node.items) markFlow(p.value, `${key}.${isScalar(p.key) ? String(p.key.value) : String(p.key)}`);
  else node.items.forEach((it, i) => markFlow(it, `${key}[${i}]`));
}

/**
 * 입력 화면이 고친 값을 조건 파일에 넣는다 — 파일을 통째로 다시 쓰지 않는다.
 * 값 한 칸만 바뀌면 그 글자만 바꿔 끼운다(주석·줄 맞춤·순서 그대로).
 * 항목을 더하고 지우는 것처럼 모양이 바뀔 때만 문서 트리로 고친다(주석은 남고, 주석 앞 줄 맞춤만 한 칸으로 준다).
 */
export function editYaml(src: string, edits: YamlEdit[]): string {
  try { return edits.reduce(editOne, src); }
  catch { return src; }         // 맨 위가 목록·글자 같은, 칸으로 고칠 수 없는 파일 — 입력 화면이 먼저 막는다
}

function editOne(src: string, e: YamlEdit): string {
  const doc = parseDocument(src);
  if (doc.errors.length) return src;
  const del = !e.add && e.value === undefined;
  const old = doc.getIn(e.path, true);
  const obj = e.value !== null && typeof e.value === "object";
  if (!del && !e.add && !obj && isScalar(old) && old.range) {
    const next = src.slice(0, old.range[0]) + stringify(e.value, { lineWidth: 0 }).trimEnd() + src.slice(old.range[1]);
    const chk = parseDocument(next);
    if (!chk.errors.length && chk.getIn(e.path) === e.value) return next;   // 흐름 표기 안의 "a, b" 처럼 깨지면 아래로
  }
  if (del) {
    if (old === undefined) return src;              // 없는 칸 지우기 — 파일을 다시 쓰지 않는다
    doc.deleteIn(e.path);
    return doc.toString({ lineWidth: 0 });
  }
  // "reserve:" 처럼 비어 있는 윗 항목은 먼저 목록·표로 바꾼다
  for (let i = 1; i < e.path.length; i++) {
    const up = doc.getIn(e.path.slice(0, i), true);
    if (isScalar(up) && up.value === null) doc.setIn(e.path.slice(0, i), doc.createNode(typeof e.path[i] === "number" ? [] : {}));
  }
  const node = obj ? doc.createNode(e.value) : e.value;
  if (e.add) {
    const list = doc.getIn(e.path, true);
    if (isSeq(list)) { markFlow(node, pathKey([...e.path, list.items.length])); list.add(node); }
    else { const seq = doc.createNode([e.value]); markFlow(seq, pathKey(e.path)); doc.setIn(e.path, seq); }   // 첫 항목이면 목록째 만든다
  } else {
    markFlow(node, pathKey(e.path));
    if (isCollection(node) && isNode(old)) {       // 사용자가 둔 모양·주석을 이어받는다
      if (isCollection(old)) node.flow = old.flow;
      node.comment = old.comment; node.commentBefore = old.commentBefore;
    }
    doc.setIn(e.path, node);
  }
  return doc.toString({ lineWidth: 0 });
}
