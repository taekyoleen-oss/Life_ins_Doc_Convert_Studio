import { calcSheets, evalIndex, roundDigits, sheetsByUnit, type CalcContract, type CalcGrid, type CalcSheet, type CalcSheets, type Node } from "./calc";
import { STEPS, pyName, sheetParts } from "./calc-py";
import { calcBook, productFrame } from "./calc-xlsx";
import { writeXlsx } from "./xlsx";
import { cpSafe, vbaBytes, vbaProject } from "./vba-project";
import { flatRates, rateTable, type MethodSpec } from "./spec";

/**
 * 보험료 계산 → 엑셀 VBA 모듈(.bas). 파이썬 일괄 산출(calc-py.ts)과 **같은 원천 · 같은 차례**다 —
 * 읽어 둔 식(CalcColumn.eq)의 AST 를 VBA 식으로 옮기고, 산출 단계(모듈)마다 Sub 하나를 둔다.
 *   l_{x+t+1} = l_{x+t} × ( 1 − Q_{x+t} )   →   s_l(t + 1) = (s_l(t) * (1# - s_Q(t)))
 *   N_{x+t}   = Σ_{u≥t} D_{x+u}             →   For sv1 = …: sum1 = sum1 + PfAt(s_D, sv1): Next
 * 모양은 이 PC 의 보험료 산출 VBA(PremiaFlow 형식)를 따른다 — 머리 주석 · Option Explicit · `' === 카드 이름 ===` 구역 ·
 * ReDim (0 To n) · For … Next · 결과는 ws.Cells(r, c).Value · 도움 함수는 Pf* 로 맨 뒤에.
 * 값(계약·기초율·위험률 표)만 자료이고 나머지는 모두 식이다. tests/calc-vba.test.ts 가 VBScript 로 바꿔 돌려 앱과 같은 보험료인지 확인한다.
 * 엑셀이 읽는 .bas 는 시스템 코드 페이지(한국어 Windows = CP949)라 그 글자표에 없는 글자는 바꿔 쓴다(vbaBytes).
 */
export const VBA_MODULE = "LifeCalc";

type Col = CalcSheet["cols"][number];
type Sc = CalcSheet["scalars"][number];

/** 산출 단계 → 카드 코드 (구역 제목 `' === S01 유지자 ===`) */
const CARD: Record<string, string> = { basis: "M03", rates: "M04", cond: "M01", surv: "S01", ben: "B01", cover: "B02", pay: "M07", prem: "M07", res: "M08", risk: "S01", parts: "M07", av: "M08", refund: "M08" };

/** 엔진의 기호 → VBA 변수 (계약·기초율 — 담보마다 다른 n · m · α_P · j^{공시} 는 Calc_i 가 다시 넣는다) */
const ENGINE: Record<string, string> = {
  v: "v_disc", i: "i_rate", k: "k_freq", x: "x_age", ρ: "rho", n: "n_term", m: "m_pay",
  "α_S": "alpha_S", "α_P": "alpha_P", "β_S": "beta_S", "β_G": "beta_G", "β′": "beta_prime", γ: "gamma", α: "alpha", β: "beta", "α′": "alpha_prime",
  "j^{공시}": "j_pub", 보장금액: "S_won", 기본보험료: "base_premium",
};
/** 계산 표 입력 칸 이름(CalcInput.name) → VBA 변수 */
const INPUT_VAR: Record<string, string> = {
  x_age: "x_age", sum_assured: "sum_assured", n_term: "n_term", m_pay: "m_pay", k_freq: "k_freq", i_rate: "i_rate", i_std: "i_std", S_mult: "S_mult",
  alphaS: "alpha_S", alphaP: "alpha_P", betaS: "beta_S", betaG: "beta_G", betaPrime: "beta_prime", gamma: "gamma", alpha: "alpha", beta: "beta", alphaPrime: "alpha_prime",
  j_pub: "j_pub", base_premium: "base_premium", S_won: "S_won",
};
const ENGINE_VARS = ["x_age", "sum_assured", "k_freq", "i_rate", "v_disc", "i_std", "rho", "n_term", "m_pay", "S_mult", "S_amt",
  "alpha_S", "alpha_P", "beta_S", "beta_G", "beta_prime", "gamma", "alpha", "beta", "alpha_prime", "j_pub", "S_won", "base_premium"];
const RS1 = ["rsN", "rsM", "rsAmt", "rsNstar", "rsPVB", "rsP", "rsG1", "rsPer100k", "rsPrem", "rsPrisk", "rsMat", "rsMatRatio"];
const RS2 = ["rsV", "rsW", "rsRatio", "rsAV", "rsPaid"];
const HELPERS = ["PfDiv", "PfEq", "PfLe", "PfGe", "PfLt", "PfGt", "PfMin2", "PfMax2", "PfIf", "PfRoundHU", "PfIdx", "PfAt", "PfAt2", "PfSheet", "PfName", "PfSame", "PfReadBook", "PfNum", "PfLoadCol"];

// ── 이름 ─────────────────────────────────────────────────────────────────────
/** 파이썬 이름에 남은 한글 → 영문 (VBA 이름은 영문이라야 어느 PC 에서나 읽힌다) */
const KO: [string, string][] = [["미발생사망", "nooccdeath"], ["일반사망", "gendeath"], ["발생", "occ"], ["생존", "live"], ["사망", "death"], ["종국", "ult"]];
function ascii(sym: string): string {
  let s = pyName(sym);
  for (const [k, v] of KO) s = s.split(k).join(v);
  return s.replace(/[^A-Za-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "") || "x";
}

/** VBA 는 이름의 대소문자를 가리지 않는다 — d 와 D 가 한 이름이 되지 않게 뒤에 _2 를 붙인다 */
class Names {
  private by = new Map<string, string>();
  private used = new Set<string>();
  reserve(xs: string[]) { for (const x of xs) this.used.add(x.toLowerCase()); }
  get(key: string, want: string): string {
    const hit = this.by.get(key);
    if (hit) return hit;
    let nm = want, i = 2;
    while (this.used.has(nm.toLowerCase())) nm = `${want}_${i++}`;
    this.used.add(nm.toLowerCase());
    this.by.set(key, nm);
    return nm;
  }
}

// ── 수 ───────────────────────────────────────────────────────────────────────
const num15 = (x: number) => String(Number(x.toPrecision(15))).replace("e", "E");
/** 수 → VBA 글자. 정수는 `N#`(Long 넘침 막기), VBA 는 15자리까지만 읽으므로 더 긴 수는 (앞 15자리 + 나머지) */
export function vbaNum(v: number): string {
  if (!Number.isFinite(v)) return "0#";
  if (Number.isInteger(v) && Math.abs(v) < 1e15) return `${v}#`;
  const a = Number(v.toPrecision(15));
  if (a === v) return num15(v);
  const lo = v - a;
  return lo < 0 ? `(${num15(a)} - ${num15(-lo)})` : `(${num15(a)} + ${num15(lo)})`;
}
const litE = (v: number) => { const s = vbaNum(v); return s.startsWith("-") ? `(${s})` : s; };
const str = (s: string) => `"${s.replace(/"/g, '""')}"`;

// ── 식 → VBA ────────────────────────────────────────────────────────────────
interface Env { series: Map<string, string>; scalars: Map<string, string>; extra: Map<string, string>; warn: (m: string) => void }
/** ser — 계열 식(t 가 경과연수)인지 · sums — Σ 의 변수 → 반복 변수 · pre — 식보다 먼저 둘 문장(Σ 반복·긴 식 나누기) */
interface Cx { env: Env; ser: boolean; sums: Map<string, string>; pre: string[]; locals: string[]; ctr: { n: number } }

const OP: Record<string, string> = { "+": "+", "−": "-", "×": "*" };
const CMP: Record<string, string> = { "=": "PfEq", "≤": "PfLe", "≥": "PfGe", "<": "PfLt", ">": "PfGt" };

/** 긴 식은 앞 줄의 임시 변수로 — VBA 한 줄은 1,023자까지다 */
function hoist(s: string, c: Cx): string {
  if (s.length <= 120) return s;
  const nm = `tmp${++c.ctr.n}`;
  c.locals.push(`${nm} As Double`);
  c.pre.push(`${nm} = ${s}`);
  return nm;
}

/** 식(AST) → VBA 식. 엔진과 같은 규칙: 0 으로 나누면 0 · 비교는 1/0 · 표 밖의 자리는 0 · if 는 PfIf(값을 모두 세운 뒤 고른다 — 앞의 둘 덕에 어느 쪽도 멈추지 않는다) */
function vb(node: Node, c: Cx): string {
  const sub = (x: Node) => hoist(vb(x, c), c);
  switch (node.t) {
    case "num": return litE(node.v);
    case "neg": return `(-${sub(node.a)})`;
    case "bin": {
      const a = sub(node.a), b = sub(node.b);
      if (node.op === "/") return `PfDiv(${a}, ${b})`;
      if (node.op === "^") return `(${a} ^ ${b})`;
      if (CMP[node.op]) return `${CMP[node.op]}(${a}, ${b})`;
      return `(${a} ${OP[node.op] ?? "+"} ${b})`;
    }
    case "call": {
      const args = node.args.map(sub);
      if (node.f === "if") return `PfIf(${args[0]}, ${args[1] ?? "0#"}, ${args[2] ?? "0#"})`;
      if (node.f === "min" || node.f === "max") {
        const f = node.f === "min" ? "PfMin2" : "PfMax2";
        return args.slice(1).reduce((acc, x) => hoist(`${f}(${acc}, ${x})`, c), args[0]);
      }
      if (node.f.startsWith("round")) return `PfRoundHU(${args[0]}, ${roundDigits(node.f)})`;
      c.env.warn(`함수 ${node.f}`);
      return "0#";
    }
    case "sum": {
      const from = sub(node.from), to = sub(node.to);
      const k = ++c.ctr.n, acc = `sum${k}`, sv = `sv${k}`;
      c.locals.push(`${acc} As Double`, `${sv} As Long`);
      const inner: Cx = { ...c, sums: new Map(c.sums).set(node.v, sv), pre: [] };
      const body = vb(node.body, inner);
      c.pre.push(`${acc} = 0#`, `For ${sv} = PfIdx(${from}) To PfIdx(${to})`, ...inner.pre.map((l) => `    ${l}`), `    ${acc} = ${acc} + ${body}`, `Next ${sv}`);
      return acc;
    }
    case "ref": {
      const { name } = node, e = c.env;
      if (name === "CSV") return "0#";                    // 저해지형의 해지급부 현가 — 이 앱은 0 으로 둔다
      if (node.idx === undefined) {
        const sv = c.sums.get(name);
        if (sv) return sv;
        if (name === "t" || name === "u") return c.ser ? "t" : "0#";
        const s = ENGINE[name] ?? e.extra.get(name) ?? e.scalars.get(name);
        if (s) return s;
        const arr = e.series.get(name);
        if (arr) return `${arr}(0)`;
        e.warn(`기호 ${name}`);
        return "0#";
      }
      const arr = e.series.get(name);
      if (!arr) { e.warn(`계열 ${name}`); return "0#"; }
      const ix = node.idx;
      if (node.dur) return `PfAt2(${arr}, ${hoist(vb(ix, c), c)}, ${hoist(vb(node.dur, c), c)})`;   // 2차원 — (진단 자리 t, 경과 s)
      if (c.ser && ix.t === "ref" && ix.name === "t" && !ix.idx && !c.sums.has("t")) return `${arr}(t)`;
      return `PfAt(${arr}, ${hoist(vb(ix, c), c)})`;
    }
  }
}

/** 식이 부르는 이름 전부 */
function refsOf(node: Node | undefined, out: string[] = []): string[] {
  if (!node) return out;
  if (node.t === "ref") { if (node.name !== "CSV") out.push(node.name); refsOf(node.idx, out); refsOf(node.dur, out); }   // CSV 는 0 으로 옮긴다(vb)
  else if (node.t === "bin") { refsOf(node.a, out); refsOf(node.b, out); }
  else if (node.t === "neg") refsOf(node.a, out);
  else if (node.t === "call") node.args.forEach((x) => refsOf(x, out));
  else if (node.t === "sum") { refsOf(node.from, out); refsOf(node.to, out); refsOf(node.body, out); }
  return out;
}

// ── 모듈 만들기 ─────────────────────────────────────────────────────────────
const BAR = `' ${"=".repeat(64)}`;
const cm = (s: string) => s.split("\n").map((l) => `' ${l}`.slice(0, 900));
const head = (title: string, kind: string) => {
  const s = STEPS[kind];
  return [BAR, `' ■ ${title}`, `'   하는 일    : ${s.does}`, `'   받는 값    : ${s.takes}`, `'   내는 값    : ${s.gives}`, `'   산출방법서 : ${s.doc}`, BAR];
};
const ind = (xs: string[], n = 1) => xs.map((l) => (l ? `${"    ".repeat(n)}${l}` : l));
/** 이름 여럿을 Dim 한 줄씩 — 한 줄이 너무 길지 않게 */
const dims = (xs: string[], as: string) => {
  const out: string[] = [];
  for (let i = 0; i < xs.length; i += 6) out.push(`Dim ${xs.slice(i, i + 6).map((x) => `${x}${as}`).join(", ")}`);
  return out;
};

interface Block { lines: string[]; locals: string[] }

/**
 * 지금 조건·계약의 계산을 엑셀 VBA 모듈 글로. warnings — 옮기지 못한 기호(0 으로 둔 것). 비어 있어야 앱과 같은 값을 낸다.
 * 진입점: LifeCalc_Run(계산 + [VBA 결과] 시트) · LifeCalc_Compute(계산만 — 결과는 rs* 배열)
 */
export function calcVba(spec: MethodSpec, contract: CalcContract, calc: CalcSheets = calcSheets(spec, contract), opt: { T?: number } = {}): { text: string; warnings: string[] } {
  spec = flatRates(spec);     // 2차원 위험률 → 경과마다의 열
  const warnings: string[] = [];
  const sheets = calc.sheets.filter((s) => !s.error);
  const sav = !!spec.savings;
  const K = Math.max(1, sheets.length);
  // 결과 배열의 줄 수 = 엑셀 파일의 틀 T (calcBook 과 같게 — 「조건」 장에서 나이 · 기간을 바꿔도 이 안이면 따라온다)
  const NMAX = Math.max(1, opt.T ?? Math.max(productFrame(spec) ?? 0, ...sheets.map((s) => s.n)));
  // 「조건」 장의 담보 번호 k (n_k · m_k · alphaP_k) — 보장 표의 차례(계약 단위마다 이어서, 1부터)
  const kOf = new Map(sheetsByUnit({ ...calc, sheets }).flatMap((u) => u.sheets).map((s, j) => [s.id, j + 1]));
  const sex = contract.sex === "F" ? "F" : "M";
  const names = new Names();
  names.reserve([...ENGINE_VARS, ...RS1, ...RS2, "rsUnit", "rsName", ...HELPERS, "t", "gS", "i_keep", "PF_K", "PF_NMAX", "LifeCalc_Run", "LifeCalc_Compute", "LifeCalc_Write", "LoadRates"]);
  const arrays = new Set<string>(), scalars = new Set<string>();
  const ctr = { n: 0 };
  const first = sheets[0];

  // 사업비 가운데 이름이 따로 있는 것(조건에 더한 사업비 기호)
  const extra = new Map<string, string>();
  for (const it of first?.inputs ?? []) if (it.sym && !ENGINE[it.sym]) { const nm = names.get(`e:${it.sym}`, ascii(it.sym)); extra.set(it.sym, nm); scalars.add(nm); }

  // 위험률 표 — 쓰는 것만(이름으로 찾는다, 파이썬과 같다). 값은 엑셀 「위험률」 장에서 한 번 읽어 모든 보장이 함께 쓴다(LoadRates).
  // 적용해지율 w 처럼 표가 없는 것은 값으로
  const tableOf = new Map<string, { id: string; tb: string; source: string }>();
  for (const s of sheets) for (const col of s.cols) {
    if (col.kind !== "rate" || col.sym === "w" || tableOf.has(col.label)) continue;
    const r = spec.rates.find((x) => x.name === col.label);
    if (!r || !(rateTable(r, "M")?.ages.length || rateTable(r, "F")?.ages.length)) continue;   // 「위험률」 장에 실리는 것(calc-xlsx rateSheet)과 같은 조건
    tableOf.set(col.label, { id: r.id, tb: names.get(`tb:${r.id}`, `tb_${ascii(r.id)}`), source: r.source ?? "" });
  }
  // 2차원 계열이 바로 읽는 위험률(경과마다의 발생후 사망률 · 그 뒤의 사망률)
  for (const s of sheets) for (const g of s.grids ?? []) for (const name of g.rates ? [...g.rates.cols, ...(g.rates.ultimate ? [g.rates.ultimate] : [])] : []) {
    const r = spec.rates.find((x) => x.name === name);
    if (r && !tableOf.has(name)) tableOf.set(name, { id: r.id, tb: names.get(`tb:${r.id}`, `tb_${ascii(r.id)}`), source: r.source ?? "" });
  }

  const subs: string[] = [];
  const calls: string[] = [];
  /** 단계 하나 → Sub (길면 나눈다 — VBA 프로시저는 64KB 까지) */
  const stepSubs = (base: string, kind: string, title: string, blocks: Block[]): string[] => {
    const out: string[] = [];
    let cur: Block[] = [], size = 0, part = 1;
    const flush = () => {
      if (!cur.length && part > 1) return;
      const nm = part === 1 ? base : `${base}_${part}`;
      const locals = [...new Set(cur.flatMap((b) => b.locals))];
      out.push(nm);
      subs.push([...(part === 1 ? head(title, kind) : []), `Private Sub ${nm}()`, `    Dim t As Long`, ...ind(dims(locals.map((x) => x.split(" As ")[0]), " As Double").map((l) => l.replace(/(sv\d+) As Double/g, "$1 As Long"))),
        `    ' === ${CARD[kind] ?? ""} ${STEPS[kind].name}${part > 1 ? ` (${part})` : ""} ===`, ...ind(cur.flatMap((b) => [...b.lines, ""])), "End Sub", ""].join("\n"));
      cur = []; size = 0; part++;
    };
    for (const b of blocks) {
      const len = b.lines.reduce((a, l) => a + l.length + 6, 0);
      if (size && size + len > 30000) flush();
      cur.push(b); size += len;
    }
    flush();
    return out;
  };

  sheets.forEach((s, si) => {
    const i = si + 1, tag = `담보 ${i}. ${s.name}`;
    const env: Env = { series: new Map(), scalars: new Map(), extra, warn: (m) => { if (!warnings.includes(`${s.name}: ${m}`)) warnings.push(`${s.name}: ${m}`); } };
    for (const col of s.cols) { const nm = names.get(`a:${col.sym}`, `${col.kind === "rate" ? "r" : "s"}_${ascii(col.sym)}`); env.series.set(col.sym, nm); arrays.add(nm); }
    for (const g of s.grids ?? []) { const nm = names.get(`a:${g.sym}`, `g_${ascii(g.sym)}`); env.series.set(g.sym, nm); arrays.add(nm); }
    for (const sc of [...s.scalars.map((x) => x.sym), "G₁", "G_10만"]) { const nm = names.get(`k:${sc}`, `k_${ascii(sc)}`); env.scalars.set(sc, nm); scalars.add(nm); }
    // 표준이율 i_std 가 있으면 α^{표준} · V^{표준} 은 같은 단계를 표준이율로 한 번 더 돌려 Calc_i 가 채운다(엔진 buildModel 과 같다)
    const std = s.inputs.some((x) => x.name === "i_std") && (s.cols.some((x) => x.sym === "V^{표준}") || s.scalars.some((x) => x.sym === "α^{표준}"));
    const byStd = (sym: string, nm: string): Block => ({ lines: [`' ▶ ${nm} - ${sym} : 같은 식을 표준이율 i_std 로 한 번 더 돌려 Calc_${i} 가 먼저 채운다`], locals: [] });
    const colBlock = (col: Col): Block => {
      const nm = env.series.get(col.sym)!;
      const top = [`' ▶ ${nm} - ${col.sym} ${col.label}`, ...cm(col.formula)];
      if (std && col.sym === "V^{표준}") return byStd(col.sym, nm);
      if (!col.eq) return { lines: [...top, `ReDim ${nm}(0 To n_term)`, ...col.values.map((v, t) => `${nm}(${t}) = ${vbaNum(v)}`)], locals: [] };
      const c: Cx = { env, ser: true, sums: new Map(), pre: [], locals: [], ctr };
      const expr = vb(col.eq.expr, c);
      const off = col.offset;
      return { locals: c.locals, lines: [...top, `ReDim ${nm}(0 To n_term)`,
        ...(off ? [`${nm}(0) = ${vbaNum(col.init ?? col.values[0] ?? 0)}   ' 첫 해(t = 0)의 값에서 시작한다`, `For t = 0 To n_term - 1   ' 한 해씩 - 앞 해의 값으로 다음 해의 값을 만든다`] : [`For t = 0 To n_term   ' 경과연수 t = 0 ... n 마다 (나이 x + t)`]),
        ...ind([...c.pre, `${nm}(t${off ? ` + ${off}` : ""}) = ${expr}`]), "Next t"] };
    };
    const scBlock = (sc: Sc): Block => {
      const nm = env.scalars.get(sc.sym)!;
      const top = [`' ▶ ${nm} - ${sc.sym} ${sc.label}`, ...cm(sc.formula)];
      if (sc.sym === "α^{표준}") return std ? byStd(sc.sym, nm)   // 표준이율이 없으면 같은 이율의 P_base 로 (엔진과 같다)
        : { lines: [...top, `${nm} = alpha_S + alpha_P * PfRoundHU(${env.scalars.get("P_base") ?? "0#"}, 5)`], locals: [] };
      if (!sc.eq) return { lines: [...top, `${nm} = ${vbaNum(sc.value)}   ' 앱이 계산한 값`], locals: [] };
      const c: Cx = { env, ser: false, sums: new Map(), pre: [], locals: [], ctr };
      const expr = vb(sc.eq.expr, c);
      return { lines: [...top, ...c.pre, `${nm} = ${expr}`], locals: c.locals };
    };
    /** 2차원 계열 — (진단 자리 t, 경과 s). 위험률 표는 경과마다 그 표에서, 경과의 식은 s 로 한 칸씩 */
    // 2차원 계열의 경과 수 S = max(n, 사망보장 기간, 생존보장 확정 + 생존기간) — n 을 「조건」 장에서 읽으므로 변수로
    const af = spec.benefits.find((b) => b.id === s.id)?.after;
    const gS = [`gS = PfMax2(n_term, ${vbaNum(Math.max(af?.death?.years ?? 0, af?.live ? af.live.fixed + af.live.years : 0))})   ' 경과 수 S = max(n, 사망보장 기간, 생존보장 확정 + 생존기간)`];
    const gridBlock = (g: CalcGrid): Block => {
      const nm = env.series.get(g.sym)!, sv = `sv${++ctr.n}`;
      const top = [`' ▶ ${nm} - ${g.sym} ${g.label} : ${nm}(t, s) = 진단 나이 x + t, 진단 뒤 s 년`, ...gS];
      if (g.rates) {
        const { cols, ultimate } = g.rates, U = cols.length - 1, tb = (name: string) => tableOf.get(name)?.tb;
        if (cols.some((x) => !tb(x)) || (ultimate && !tb(ultimate))) env.warn(`위험률 표 ${g.sym}`);
        return { locals: [`${sv} As Long`, "gS As Double"], lines: [...top, `ReDim ${nm}(0 To n_term, 0 To PfMax2(gS - 1, ${U}))`, `For t = 0 To n_term`,
          ...cols.map((x, k) => `    ${nm}(t, ${k}) = PfAt(${tb(x) ?? "tb_none"}, x_age + t)   ' 경과 ${k}년 - ${x}`),
          `    For ${sv} = ${U + 1} To gS - 1   ' 그 뒤는 ${ultimate ?? cols[U]} (그때 나이)`,
          `        ${nm}(t, ${sv}) = PfAt(${tb(ultimate ?? cols[U]) ?? "tb_none"}, x_age + t + ${sv}${ultimate ? "" : ` - ${U}`})`, `    Next ${sv}`, "Next t"] };
      }
      const c: Cx = { env, ser: true, sums: new Map([["s", sv]]), pre: [], locals: [`${sv} As Long`, "gS As Double"], ctr };
      const init = g.init ? vb(g.init.expr, c) : "0#", preInit = c.pre.splice(0);
      const off = g.recur ? Math.round(evalIndex(g.recur.targets[0].dur!, { s: 0, t: 0, u: 0 })) : 1;
      const rec = g.recur ? vb(g.recur.expr, c) : undefined;
      return { locals: c.locals, lines: [...top, ...[g.init, g.recur].flatMap((e) => (e ? cm(e.line) : [])), `ReDim ${nm}(0 To n_term, 0 To gS)`, `For t = 0 To n_term`,
        ...ind([...preInit, `${nm}(t, 0) = ${init}`]),
        ...(rec ? [`    For ${sv} = 0 To gS - ${off}`, ...ind([...c.pre, `${nm}(t, ${sv} + ${off}) = ${rec}`], 2), `    Next ${sv}`] : []), "Next t"] };
    };
    const { rates, discount, steps } = sheetParts(s);
    // 조건 — 위험률 계열(표에서 이 담보의 기간만큼) · 현가율
    const condBlocks: Block[] = [...rates.map((col): Block => {
      const nm = env.series.get(col.sym)!, t = tableOf.get(col.label);
      // 적용해지율 w — 납입기간 m 안에서만 해지율 (엔진 · 엑셀 IF(t < m, 해지율, 0) 과 같다)
      if (col.sym === "w" && col.values.every((v, k) => v === (k < s.m ? col.values[0] : 0)))
        return { lines: [`' ▶ ${nm} - w ${col.label} (${col.formula}) - 납입기간 m 안에서만`, `ReDim ${nm}(0 To n_term)`, `For t = 0 To n_term`, `    ${nm}(t) = PfIf(PfLt(t, m_pay), ${vbaNum(col.values[0] ?? 0)}, 0#)`, "Next t"], locals: [] };
      if (!t || col.sym === "w") return { lines: [`' ▶ ${nm} - ${col.sym} ${col.label} (${col.formula})`, `ReDim ${nm}(0 To n_term)`, ...col.values.map((v, k) => `${nm}(${k}) = ${vbaNum(v)}`)], locals: [] };
      return { lines: [`' ▶ ${nm} - ${col.sym} ${col.label} (위험률 표 ${t.tb} 에서 가입나이부터, 표에 없는 나이는 0)`, `ReDim ${nm}(0 To n_term)`, `For t = 0 To n_term`, `    ${nm}(t) = PfAt(${t.tb}, x_age + t)`, "Next t"], locals: [] };
    }), ...discount.map((col): Block => {
      const nm = env.series.get(col.sym)!, half = col.sym.includes("½");
      return { lines: [`' ▶ ${nm} - ${col.sym} ${col.formula}`, `ReDim ${nm}(0 To n_term)`, `For t = 0 To n_term`, `    ${nm}(t) = v_disc ^ ${half ? "(t + 0.5)" : "t"}`, "Next t"], locals: [] };
    })];
    const order = sav ? ["risk", "parts", "av", "refund"] : ["surv", "ben", "cover", "pay", "prem", ...(steps.res.cols.length ? ["res"] : [])];
    const procs = [...stepSubs(`C${i}_cond`, "cond", `${STEPS.cond.name} - ${tag}`, condBlocks)];
    // 값은 부르기 전에 세워 둔다 — 뒤 단계의 값을 부르는 항목(해지급부 현가 CSV 가 W^{표준} 을 부르는 것 등)은 그 단계로 미루고, 단계 안은 의존 차례로
    type It = { sym: string; stage: number; deps: string[]; block: () => Block };
    const items: It[] = order.flatMap((kind, k) => {
      const st = steps[kind];
      const cols = st.cols.map((x): It => ({ sym: x.sym, stage: k, deps: refsOf(x.eq?.expr), block: () => colBlock(x) }));
      const scs = st.scalars.map((x): It => ({ sym: x.sym, stage: k, deps: refsOf(x.eq?.expr), block: () => scBlock(x) }));
      return sav ? [...cols, ...scs] : [...scs, ...cols];
    });
    const bySym = new Map(items.map((x) => [x.sym, x]));
    const eff = new Map<It, number>();
    const stageOf = (x: It, seen = new Set<It>()): number => {
      if (eff.has(x)) return eff.get(x)!;
      seen.add(x);
      const v = Math.max(x.stage, ...x.deps.map((d) => bySym.get(d)).filter((y): y is It => !!y && y !== x && !seen.has(y)).map((y) => stageOf(y, seen)));
      eff.set(x, v);
      return v;
    };
    order.forEach((kind, k) => {
      const left = items.filter((x) => stageOf(x) === k), done = new Set<string>(), blocks: Block[] = kind === "ben" ? (s.grids ?? []).map(gridBlock) : [];
      while (left.length) {   // 앞 차례를 지키며, 부르는 값이 모두 선 첫 항목부터
        const j = Math.max(0, left.findIndex((x) => x.deps.every((d) => d === x.sym || done.has(d) || !left.some((y) => y.sym === d))));
        const [x] = left.splice(j, 1);
        done.add(x.sym); blocks.push(x.block());
      }
      if (blocks.length) procs.push(...stepSubs(`C${i}_${kind}`, kind, `${STEPS[kind].name} - ${tag}`, blocks));
    });
    // 담보 하나 — 기간 · 보장금액을 넣고 단계를 차례로 부른 뒤 결과를 rs* 에 적는다
    const inp = (name: string) => s.inputs.find((x) => x.name === name);
    const per = s.inputs.filter((x) => x.perBenefit && x.name && INPUT_VAR[x.name] && typeof x.value === "number");
    const sc = (sym: string) => env.scalars.get(sym) && s.scalars.some((x) => x.sym === sym) ? env.scalars.get(sym)! : "0#";
    const ser = (sym: string) => (s.cols.some((x) => x.sym === sym) ? env.series.get(sym) : undefined);
    const has = (sym: string) => s.scalars.some((x) => x.sym === sym);
    const yearly = (pairs: [string, string | undefined][]) => pairs.filter(([, a]) => a).map(([rs, a]) => `    ${rs}(${i}, t) = ${a}(t)`);
    const body = sav ? [
      `rsNstar(${i}) = ${sc("N*")}`, `rsPVB(${i}) = ${sc("PVB")}`, `rsP(${i}) = ${sc("P")}`, `rsPrisk(${i}) = ${sc("P^{위험}")}`,
      ...(ser("W") ? [`rsMat(${i}) = PfRoundHU(${ser("W")}(n_term) * base_premium, 0)   ' 만기환급금(원)`] : []),
      ...(ser("W") && ser("납입누계") ? [`rsMatRatio(${i}) = PfDiv(${ser("W")}(n_term), ${ser("납입누계")}(n_term))`] : []),
      `For t = 0 To n_term`, ...yearly([["rsAV", ser("AV")], ["rsW", ser("W")], ["rsPaid", ser("납입누계")], ["rsRatio", ser("환급률")]]), "Next t",
    ] : [
      `rsNstar(${i}) = ${sc("N*")}`, `rsPVB(${i}) = ${sc("PVB")}`, `rsP(${i}) = ${sc("P")}`,
      ...(has("G₁") ? [] : [`${env.scalars.get("G₁")} = PfRoundHU(${sc("G")}, 6)   ' 1원당 6자리 (식이 없어 앱의 규칙으로)`]),
      ...(has("G_10만") ? [] : [`${env.scalars.get("G_10만")} = PfRoundHU(${env.scalars.get("G₁")} * 100000#, 0)   ' 10만원당 (식이 없어 앱의 규칙으로)`]),
      `rsG1(${i}) = ${env.scalars.get("G₁")}`, `rsPer100k(${i}) = ${env.scalars.get("G_10만")}`,
      `' 담보 보험료(원) = 10만원당 × (보장금액 ÷ 10만), 10원 미만 버림`,
      `rsPrem(${i}) = Int(rsPer100k(${i}) * S_amt / 1000000# + 1E-09) * 10#`,
      `For t = 0 To n_term`, ...yearly([["rsV", ser("V")], ["rsW", ser("W")], ["rsRatio", ser("환급률")]]), "Next t",
    ];
    // n · m · α_P 는 「조건」 장의 담보별 칸(이름 n_k · m_k · alphaP_k)에서 — 가입나이 · 납입기간을 바꾸면 따라온다. 이름이 없으면 내려받은 값
    const k = kOf.get(s.id) ?? i;
    const READ: Record<string, string> = { n_term: `n_${k}`, m_pay: `m_${k}`, alphaP: `alphaP_${k}` };
    const lineOf = (name: string, v: string, label: string) => `${INPUT_VAR[name]} = ${READ[name] ? `PfNum("${READ[name]}", ${v})` : v}   ' ${label}`;
    const vStd = std ? env.series.get("V^{표준}") : undefined, V = env.series.get("V");
    subs.push([
      BAR, `' ■ ${tag} (${s.unit} · ${s.group})`, `'   담보 하나를 독립된 소형 상품으로 본다 - 보장기간 n 과 납입기간 m 은 이 담보의 것 (「조건」 장 n_${k} · m_${k})`, BAR,
      `Private Sub Calc_${i}()`, `    Dim t As Long${std ? ", i_keep As Double" : ""}`,
      ...ind([
        `' === ${tag} - 조건 ===`,
        lineOf("n_term", inp("n_term") ? vbaNum(inp("n_term")!.value as number) : vbaNum(s.n), "보험기간 n"),
        lineOf("m_pay", inp("m_pay") ? vbaNum(inp("m_pay")!.value as number) : s.m === s.n ? "n_term" : vbaNum(s.m), `납입기간 m${s.m === s.n ? " (전기납)" : ""}`),
        `If n_term > PF_NMAX Then Err.Raise vbObjectError + 515, "${VBA_MODULE}", "${s.name}: 보장기간 " & n_term & "년이 이 파일의 틀(" & PF_NMAX & "년)을 넘습니다 - 앱에서 다시 내려받으세요."`,
        ...per.filter((x) => x.name !== "n_term" && x.name !== "m_pay").map((x) => lineOf(x.name!, vbaNum(x.value as number), `${x.label}${x.note ? ` - ${x.note}` : ""}`)),
        sav ? `S_amt = S_won   ' 보장금액(원)` : s.multiple !== undefined && !s.base ? `S_amt = sum_assured * S_mult   ' 보장금액(원) = 가입금액 × 배수` : `S_amt = ${vbaNum(s.amount)}   ' 보장금액(원)${s.base ? " - 이 계약 단위 정액 보장의 1회 보험료 합 × 배수" : ""}`,
        ...(inp("alphaP") && !per.some((x) => x.name === "alphaP") ? [lineOf("alphaP", vbaNum(inp("alphaP")!.value as number), "α_P")] : []),
        ...(std ? [
          `' === 표준이율로 한 번 더 - α^{표준}(해약공제 한도) · V^{표준}(결산 적립금) 은 같은 식을 표준이율 i_std 로 계산한 값 ===`,
          `i_keep = i_rate`, `i_rate = i_std: v_disc = 1# / (1# + i_rate)`,
          ...(vStd ? [`ReDim ${vStd}(0 To n_term)`] : []),
          ...procs,
          ...(env.scalars.get("α^{표준}") && s.scalars.some((x) => x.sym === "α^{표준}") ? [`${env.scalars.get("α^{표준}")} = alpha_S + alpha_P * PfRoundHU(${env.scalars.get("P_base") ?? "0#"}, 5)   ' α_S + α_P·round₅( P_base^{표준} )`] : []),
          ...(vStd && V ? [`For t = 0 To n_term   ' V^{표준}_t = 표준이율의 V_t`, `    ${vStd}(t) = ${V}(t)`, "Next t"] : []),
          `i_rate = i_keep: v_disc = 1# / (1# + i_rate)   ' 적용이율로 되돌린다`,
        ] : []),
        `' === 단계를 차례로 ===`, ...procs, "",
        `' === ${tag} - 결과 ===`,
        `rsUnit(${i}) = ${str(s.unit)}`, `rsName(${i}) = ${str(s.name)}`, `rsN(${i}) = n_term`, `rsM(${i}) = m_pay`, `rsAmt(${i}) = S_amt`,
        ...body,
      ]),
      "End Sub", "",
    ].join("\n"));
    calls.push(`Calc_${i}`);
  });

  // 공통 계약·기초율 — 첫 담보의 입력에서(담보마다 다른 것은 Calc_i 가 다시 넣는다)
  const common = (first?.inputs ?? []).filter((x) => x.name && INPUT_VAR[x.name] && !x.perBenefit && typeof x.value === "number");
  const product = spec.meta.productName || "상품";
  const units = sheetsByUnit({ ...calc, sheets }).filter((u) => u.sheets.length);
  const idxOf = (s: CalcSheet) => sheets.indexOf(s) + 1;
  // 계약 줄 — 「조건」 장에서 바꾼 성별 · 나이 · 금액이 보이게 VBA 식으로
  const who = `"계약: " & IIf(PfNum("sex_col", ${sex === "F" ? 2 : 1}) = 2, "여", "남") & " " & x_age & "세"`;
  const contractLine = sav
    ? `${who} & " · 월 기본보험료 " & Format(base_premium, "#,##0") & "원 · 전기납 월납"`
    : `${who} & " · 가입금액 " & Format(sum_assured, "#,##0") & "원 · 납입주기 k=" & k_freq & " · 납입기간 " & PfNum("pay_years", ${contract.payYears}) & "년"`;

  const write = sav ? [
    `ws.Cells(r, 1).Resize(1, 8).Value = Array("예시", "보험기간 n", "N*", "PVB", "P", "위험보험료 (1원당)", "만기환급금(원)", "만기환급률")`,
    `For i = 1 To PF_K`, `    r = r + 1`,
    `    ws.Cells(r, 1).Resize(1, 8).Value = Array(rsName(i), rsN(i), rsNstar(i), rsPVB(i), rsP(i), rsPrisk(i), rsMat(i), rsMatRatio(i))`, `Next i`,
    `' === M08 해마다 - 계약자적립액 · 환급금 ===`,
    `For i = 1 To PF_K`, `    r = r + 2`, `    ws.Cells(r, 1).Value = rsName(i) & " - 해마다 (원)"`, `    r = r + 1`,
    `    ws.Cells(r, 1).Resize(1, 6).Value = Array("경과 t", "나이", "납입누계", "계약자적립액", "환급금", "환급률")`,
    `    For t = 0 To rsN(i)`, `        r = r + 1`,
    `        ws.Cells(r, 1).Resize(1, 6).Value = Array(t, x_age + t, PfRoundHU(rsPaid(i, t) * base_premium, 0), PfRoundHU(rsAV(i, t) * base_premium, 0), PfRoundHU(rsW(i, t) * base_premium, 0), rsRatio(i, t))`,
    `    Next t`, `Next i`,
  ] : [
    `ws.Cells(r, 1).Resize(1, 11).Value = Array("계약 단위", "보장", "보장기간 n", "납입기간 m", "보장금액(원)", "N*", "PVB", "P", "G1", "10만원당", "보험료(원)")`,
    `For i = 1 To PF_K`, `    r = r + 1`,
    `    ws.Cells(r, 1).Resize(1, 11).Value = Array(rsUnit(i), rsName(i), rsN(i), rsM(i), rsAmt(i), rsNstar(i), rsPVB(i), rsP(i), rsG1(i), rsPer100k(i), rsPrem(i))`, `Next i`,
    `' === M07 계약 단위 합계 - 엑셀 수식 시트의 값과 견준다 (이름 per100k_N · prem_N) ===`,
    `r = r + 2`,
    `ws.Cells(r, 1).Resize(1, 6).Value = Array("계약 단위", "VBA 10만원당", "엑셀 10만원당", "VBA 보험료(원)", "엑셀 보험료(원)", "비교")`,
    ...units.flatMap((u, at0) => {
      const ix = u.sheets.map(idxOf);
      return [`r = r + 1`, `ws.Cells(r, 1).Value = ${str(u.unit)}`,
        `ws.Cells(r, 2).Value = ${ix.map((k) => `rsPer100k(${k})`).join(" + ")}`, `ws.Cells(r, 3).Value = PfName("per100k_${at0}")`,
        `ws.Cells(r, 4).Value = ${ix.map((k) => `rsPrem(${k})`).join(" + ")}`, `ws.Cells(r, 5).Value = PfName("prem_${at0}")`,
        `ws.Cells(r, 6).Value = PfSame(ws.Cells(r, 4).Value, ws.Cells(r, 5).Value)`];
    }),
    `' === M08 해마다 - 책임준비금 · 해지환급금 ===`,
    `For i = 1 To PF_K`, `    r = r + 2`, `    ws.Cells(r, 1).Value = rsName(i) & " - 해마다 (원)"`, `    r = r + 1`,
    `    ws.Cells(r, 1).Resize(1, 5).Value = Array("경과 t", "나이", "책임준비금 V", "해지환급금 W", "환급률")`,
    `    For t = 0 To rsN(i)`, `        r = r + 1`,
    `        ws.Cells(r, 1).Resize(1, 5).Value = Array(t, x_age + t, PfRoundHU(rsV(i, t) * rsAmt(i), 0), PfRoundHU(rsW(i, t) * rsAmt(i), 0), rsRatio(i, t))`,
    `    Next t`, `Next i`,
  ];

  const lines = [
    `Attribute VB_Name = "${VBA_MODULE}"`,
    BAR,
    `' ${product} - 보험료 산출 VBA (산출방법서 식 그대로)`,
    `' 산출방법서 · 조건 앱이 만든 모듈이다. 같은 계산이 엑셀 수식 시트 · 파이썬 일괄 산출에도 있다 - 세 곳의 값이 같아야 한다.`,
    `' ${contractLine}`,
    `'`,
    `' 실행: [개발 도구] → [매크로] → LifeCalc_Run (또는 VBE 에서 LifeCalc_Run 안에 커서를 두고 F5)`,
    `'       → [VBA 결과] 시트에 보장마다 N* · PVB · P · 10만원당 · 보험료와 해마다 준비금 · 환급금을 적고,`,
    `'         계약 단위 합계를 엑셀 수식 시트의 값(이름 per100k_N · prem_N)과 견준다.`,
    `' 읽는 법: "' ▶ 이름 - 기호 뜻" 다음 줄이 산출방법서의 식, 그 아래가 같은 식을 옮긴 코드다.`,
    `'         s_X(t) 는 가입 후 t 년 지난 해의 값(나이 x + t), k_X 는 한 값, r_X 는 위험률 계열, tb_X 는 위험률 표(연령 → 값).`,
    `'         값은 계약·기초율(「조건」 장)과 위험률 표(「위험률」 장 - LoadRates 가 한 번 읽어 모든 보장이 함께 쓴다)뿐이고 나머지는 모두 식이다.`,
    `'         가입나이 · 성별 · 납입기간 · 이율 · 사업비는 「조건」 장의 값을 읽는다 - 보장마다 n · m · α_P 도 그 장의 칸(n_k · m_k · alphaP_k)에서.`,
    `'         결과 배열은 이 파일의 틀(PF_NMAX 년)까지 - 보장기간이 그보다 길어지면 멈추고 알린다(그때는 앱에서 다시 내려받는다).`,
    `'         α^{표준} · V^{표준} 은 같은 단계를 표준이율(i_std)로 한 번 더 돌려 얻는다.`,
    BAR,
    `Option Explicit`,
    ``,
    `' === 계약 · 기초율 ===`,
    ...dims(ENGINE_VARS, " As Double"),
    ...(extra.size ? dims([...extra.values()], " As Double") : []),
    `' === 위험률 표 (연령 → 값) ===`,
    ...(tableOf.size ? dims([...tableOf.values()].map((t) => `${t.tb}()`), " As Double") : []),
    `' === 계열 (담보마다 다시 채운다) ===`,
    ...dims([...arrays].map((x) => `${x}()`), " As Double"),
    `' === 한 값 ===`,
    ...dims([...scalars].filter((x) => !extra.has(x)), " As Double"),
    `' === 결과 (보장마다 · 해마다) ===`,
    `Const PF_K As Long = ${K}`,
    `Const PF_NMAX As Long = ${NMAX}   ' 이 파일의 틀 T - 보장기간 n 이 이보다 길면 멈춘다`,
    `Dim rsUnit(1 To ${K}) As String, rsName(1 To ${K}) As String`,
    ...dims(RS1.map((x) => `${x}(1 To ${K})`), " As Double"),
    ...dims(RS2.map((x) => `${x}(1 To ${K}, 0 To ${NMAX})`), " As Double"),
    ``,
    BAR,
    `' ■ 실행 - 계산하고 [VBA 결과] 시트에 적는다`,
    BAR,
    `Public Sub LifeCalc_Run()`,
    `    On Error GoTo Fail   ' 틀을 넘는 보장기간 · 없는 장 - [디버그] 창 대신 알림으로`,
    `    LifeCalc_Compute`,
    `    LifeCalc_Write`,
    `    MsgBox "계산을 마쳤습니다 - [VBA 결과] 시트를 보세요.", vbInformation, "${VBA_MODULE}"`,
    `    Exit Sub`,
    `Fail:`,
    `    MsgBox Err.Description, vbExclamation, "${VBA_MODULE}"`,
    `End Sub`,
    ``,
    ...head(STEPS.basis.name, "basis"),
    `Public Sub LifeCalc_Compute()`,
    `    ' === ${CARD.basis} ${STEPS.basis.name} ===`,
    ...ind(common.map((x) => `${INPUT_VAR[x.name!]} = ${vbaNum(x.value as number)}   ' ${x.label}${x.note ? ` - ${x.note}` : ""}`)),
    `    v_disc = 1# / (1# + i_rate)   ' 현가율 - 1년 뒤의 1원을 지금 가치로`,
    `    rho = ${vbaNum(spec.basis.lowRatio ?? 0)}   ' 저해지·무해지 - 납입기간 중 해지환급금 비율 (표준형 0)`,
    ...ind([...extra.entries()].map(([sym, nm]) => `${nm} = ${vbaNum(((first?.inputs ?? []).find((x) => x.sym === sym)?.value as number) ?? 0)}   ' ${sym}`)),
    `    PfReadBook   ' 이 파일의 「조건」 장이 있으면 그 값으로 (엑셀 수식과 같은 값)`,
    `    ' === ${CARD.rates} ${STEPS.rates.name} - 「위험률」 장에서 한 번 읽어 모든 보장이 함께 쓴다 ===`,
    `    LoadRates`,
    `    ' === 보장마다 (조건 → 유지자 → 보험금 → 보장 → 납입 → 보험료 → 준비금·환급금) ===`,
    ...ind(calls),
    `End Sub`,
    ``,
    ...subs,
    ...head(STEPS.rates.name, "rates"),
    `' 「위험률」 장(4행 열쇠 "<기호> 남/여", 5행부터 연령)에서 성별(「조건」 sex_col)에 맞는 열을 읽는다.`,
    `' 표(tb_*)는 한 번만 채우고 주계약 · 특약의 모든 보장이 함께 쓴다 - 보장마다 다시 읽지 않는다.`,
    `Private Sub LoadRates()`,
    `    ' === ${CARD.rates} ${STEPS.rates.name} ===`,
    `    Dim sx As String`,
    `    If PfNum("sex_col", ${sex === "F" ? 2 : 1}) = 2 Then sx = "여" Else sx = "남"`,
    ...ind([...tableOf.entries()].map(([name, t]) => `PfLoadCol ${t.tb}, "${t.id} " & sx   ' ${name}${t.source ? ` · ${t.source}` : ""}`)),
    `End Sub`,
    ``,
    BAR,
    `' ■ 결과를 [VBA 결과] 시트에`,
    BAR,
    `Private Sub LifeCalc_Write()`,
    `    Dim ws As Worksheet, i As Long, t As Long, r As Long`,
    `    Set ws = PfSheet("VBA 결과")`,
    `    ws.Cells.Clear`,
    `    ws.Cells(1, 1).Value = ${str(`${product} - VBA 산출 결과`)}`,
    `    ws.Cells(2, 1).Value = ${contractLine}`,
    `    r = 4`,
    `    ' === 보장마다 ===`,
    ...ind(write),
    `    ws.Columns("A:K").AutoFit`,
    `End Sub`,
    ``,
    BAR,
    `' ■ 도움 함수 - 산출방법서 계산기와 같은 규칙`,
    BAR,
    `' 0 으로 나누면 0 (V 의 D_{x+n} = 0, 환급률의 납입누계_0 = 0)`,
    `Private Function PfDiv(ByVal a As Double, ByVal b As Double) As Double`,
    `    If b = 0 Then PfDiv = 0 Else PfDiv = a / b`,
    `End Function`,
    `' 비교 - 참이면 1, 거짓이면 0 (같음은 1E-12 안쪽)`,
    `Private Function PfEq(ByVal a As Double, ByVal b As Double) As Double`,
    `    If Abs(a - b) < 1E-12 Then PfEq = 1 Else PfEq = 0`,
    `End Function`,
    `Private Function PfLe(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a <= b + 1E-12 Then PfLe = 1 Else PfLe = 0`,
    `End Function`,
    `Private Function PfGe(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a + 1E-12 >= b Then PfGe = 1 Else PfGe = 0`,
    `End Function`,
    `Private Function PfLt(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a < b Then PfLt = 1 Else PfLt = 0`,
    `End Function`,
    `Private Function PfGt(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a > b Then PfGt = 1 Else PfGt = 0`,
    `End Function`,
    `Private Function PfMin2(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a < b Then PfMin2 = a Else PfMin2 = b`,
    `End Function`,
    `Private Function PfMax2(ByVal a As Double, ByVal b As Double) As Double`,
    `    If a > b Then PfMax2 = a Else PfMax2 = b`,
    `End Function`,
    `' if( 조건, 참, 거짓 ) - 두 값을 모두 세운 뒤 고른다 (나누기 · 표 밖 자리가 0 이라 멈추지 않는다)`,
    `Private Function PfIf(ByVal c As Double, ByVal a As Double, ByVal b As Double) As Double`,
    `    If c <> 0 Then PfIf = a Else PfIf = b`,
    `End Function`,
    `' 반올림 - .5 는 올린다 (엑셀 ROUND 와 같다. VBA Round 는 짝수로 간다)`,
    `Private Function PfRoundHU(ByVal x As Double, ByVal d As Long) As Double`,
    `    Dim p As Double`,
    `    p = 10 ^ d`,
    `    PfRoundHU = Int(x * p + 0.5) / p`,
    `End Function`,
    `' 자리 (반올림한 정수)`,
    `Private Function PfIdx(ByVal x As Double) As Long`,
    `    PfIdx = Int(x + 0.5)`,
    `End Function`,
    `' 2차원 계열의 한 칸 (진단 자리 i, 경과 s) - 범위 밖이면 0`,
    `Private Function PfAt2(ByRef a As Variant, ByVal i As Double, ByVal s As Double) As Double`,
    `    Dim k As Long, j As Long`,
    `    k = Int(i + 0.5): j = Int(s + 0.5)`,
    `    If k < LBound(a, 1) Or k > UBound(a, 1) Or j < LBound(a, 2) Or j > UBound(a, 2) Then PfAt2 = 0 Else PfAt2 = a(k, j)`,
    `End Function`,
    `' 계열 · 표의 한 자리 - 범위 밖이면 0 (산출방법서 계산기와 같다)`,
    `Private Function PfAt(ByRef a As Variant, ByVal i As Double) As Double`,
    `    Dim k As Long`,
    `    k = Int(i + 0.5)`,
    `    If k < LBound(a) Or k > UBound(a) Then PfAt = 0 Else PfAt = a(k)`,
    `End Function`,
    `Private Function PfSheet(ByVal nm As String) As Worksheet`,
    `    On Error Resume Next`,
    `    Set PfSheet = ThisWorkbook.Worksheets(nm)`,
    `    On Error GoTo 0`,
    `    If PfSheet Is Nothing Then`,
    `        Set PfSheet = ThisWorkbook.Worksheets.Add(After:=ThisWorkbook.Worksheets(ThisWorkbook.Worksheets.Count))`,
    `        PfSheet.Name = nm`,
    `    End If`,
    `End Function`,
    `' 「조건」 장의 이름 칸을 읽는다 - 장이 없으면 위의 값 그대로`,
    `Private Sub PfReadBook()`,
    ...ind([...common.map((x) => `${INPUT_VAR[x.name!]} = PfNum("${x.name}", ${INPUT_VAR[x.name!]})`),
      `v_disc = 1# / (1# + i_rate)`, `rho = PfNum("rho", rho)`,
      ...[...extra.entries()].map(([sym, nm]) => `${nm} = PfNum("${(first?.inputs ?? []).find((x) => x.sym === sym)?.name ?? nm}", ${nm})`)]),
    `End Sub`,
    `Private Function PfNum(ByVal nm As String, ByVal d As Double) As Double`,
    `    Dim v As Variant`,
    `    PfNum = d`,
    `    On Error Resume Next`,
    `    v = ThisWorkbook.Names(nm).RefersToRange.Value`,
    `    If Err.Number = 0 And Not IsEmpty(v) Then`,
    `        If IsNumeric(v) Then PfNum = CDbl(v)`,
    `    End If`,
    `    On Error GoTo 0`,
    `End Function`,
    `' 「위험률」 장 4행의 열쇠("<기호> 남/여")를 Match 로 찾고, 연령 열(A)과 그 열을 Range 로 한 번에 읽어 연령 → 값 표로`,
    `' 장이나 열이 없으면 멈추고 알린다`,
    `Private Sub PfLoadCol(ByRef tb() As Double, ByVal key As String)`,
    `    Dim ws As Worksheet, c As Variant, ages As Variant, vals As Variant, r As Long, last As Long`,
    `    On Error Resume Next`,
    `    Set ws = ThisWorkbook.Worksheets("위험률")`,
    `    On Error GoTo 0`,
    `    If ws Is Nothing Then Err.Raise vbObjectError + 513, "${VBA_MODULE}", "「위험률」 장이 없습니다 - 앱에서 내려받은 .xlsm 으로 실행하세요."`,
    `    c = Application.Match(key, ws.Rows(4), 0)`,
    `    If IsError(c) Then Err.Raise vbObjectError + 514, "${VBA_MODULE}", "「위험률」 장에 " & key & " 열이 없습니다."`,
    `    last = ws.Cells(ws.Rows.Count, 1).End(xlUp).Row`,
    `    ages = ws.Range(ws.Cells(5, 1), ws.Cells(last, 1)).Value2`,
    `    vals = ws.Range(ws.Cells(5, c), ws.Cells(last, c)).Value2`,
    `    ReDim tb(0 To ages(UBound(ages, 1), 1))`,
    `    For r = 1 To UBound(ages, 1)`,
    `        tb(ages(r, 1)) = vals(r, 1)`,
    `    Next r`,
    `End Sub`,
    `' 엑셀 수식 시트의 이름 칸 값 - 없으면 빈 값`,
    `Private Function PfName(ByVal nm As String) As Variant`,
    `    On Error Resume Next`,
    `    PfName = Empty`,
    `    PfName = ThisWorkbook.Names(nm).RefersToRange.Value`,
    `End Function`,
    `Private Function PfSame(ByVal a As Variant, ByVal b As Variant) As String`,
    `    If IsEmpty(b) Or Not IsNumeric(b) Then`,
    `        PfSame = "-"`,
    `    ElseIf Abs(a - b) < 0.5 Then`,
    `        PfSame = "같음"`,
    `    Else`,
    `        PfSame = "다름"`,
    `    End If`,
    `End Function`,
    ``,
  ];
  return { text: cpSafe(lines.join("\n")).split("\n").join("\r\n"), warnings };
}

/** 내려받은 .xlsm 을 여는 법 — VBA 탭에 보인다 */
export function vbaGuide(base: string): string {
  return [
    `${base}_보험료계산.xlsm — 엑셀 수식 시트와 같은 계산의 VBA 모듈(${VBA_MODULE})이 한 파일에 들어 있다`,
    ``,
    `■ 처음 열 때`,
    `  1. 인터넷에서 받은 파일이라 엑셀이 매크로를 막는다 — 파일을 오른쪽 단추 → [속성] → 아래 [차단 해제] 체크 → [확인] 뒤 다시 연다.`,
    `  2. 위의 노란 띠에 [콘텐츠 사용] 이 보이면 누른다.`,
    ``,
    `■ 시트`,
    `  조건    : 가입나이 · 성별 · 가입금액 · 이율 · 사업비 · 보장 — 옆 열이 엑셀 이름(x_age · i_rate …). 값을 바꾸면 모든 수식이 다시 계산된다`,
    `  위험률  : 산출방법서에 쓴 위험률 (연령 × 남·여). 수식과 VBA 가 함께 읽는다`,
    `  주계약 · 특약 : 기수식 — 왼쪽부터 보험료까지, 사이를 두고 준비금 · 환급금. 2행 머리에 메모로 식`,
    ``,
    `■ VBA 로 다시 계산하기`,
    `  [개발 도구] → [매크로] → LifeCalc_Run → [실행] (또는 Alt + F8).`,
    `  [VBA 결과] 시트에 보장마다 10만원당 · 보험료가 나오고, "비교" 열이 "같음" 이면 엑셀 수식과 같다(적립형은 비교 열 없이 예시마다 만기환급금 · 해마다 환급금을 적는다).`,
    `  VBA 도 「조건」 · 「위험률」 시트의 값을 읽는다 — 가입나이 · 성별 · 납입기간 · 이율 · 사업비를 바꾸면 수식과 VBA 가 함께 따라온다.`,
    `  보장마다 n · m 은 「조건」 장의 보장 표(n_k · m_k)에서 읽는다. 보장기간이 파일의 틀(줄 수)을 넘으면 매크로가 멈추고 알린다 — 그때는 앱에서 다시 내려받는다.`,
    ``,
  ].join("\r\n");
}

export { vbaBytes };

/** 엑셀 수식 시트 + VBA 모듈을 한 파일(.xlsm)로 — 매크로를 켜면 [개발 도구] → [매크로] → LifeCalc_Run */
export function calcXlsm(spec: MethodSpec, contract: CalcContract, calc: CalcSheets = calcSheets(spec, contract)): { bytes: Uint8Array; warnings: string[] } {
  spec = flatRates(spec);     // 2차원 위험률 → 경과마다의 열
  const { sheets, names, T } = calcBook(spec, calc);
  const vba = calcVba(spec, contract, calc, { T });   // 결과 배열의 줄 수 = 엑셀의 틀
  const bin = vbaProject([{ name: VBA_MODULE, code: vba.text }], sheets.length);
  return { bytes: writeXlsx(sheets, names, { vba: bin }), warnings: vba.warnings };
}
