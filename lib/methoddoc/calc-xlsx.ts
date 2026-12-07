import { evalBook } from "./xlsx-eval";
import { calcSheets, evalIndex, roundDigits, sheetsByUnit, type CalcContract, type CalcSheet, type CalcSheets, type Node } from "./calc";
import { refsOf, sheetParts } from "./calc-py";
import { comboModels, rateSymbols } from "./formulas";
import { flatRates, rateTable, type MethodSpec } from "./spec";
import { cellRef, colLetter, sheetName, writeXlsx, type XCell, type XName, type XSheet } from "./xlsx";

/**
 * 보험료 계산 → 엑셀 수식이 든 통합 문서.
 *
 * 장 차례: **조건**(계약 · 이율 · 사업비 · 보장마다 기간 — 엑셀 이름을 옆에) → **위험률**(산출방법서의 위험률, 연령 × 남·여)
 * → **계약 단위마다 한 장**(주계약 · 특약 …). 단위 장은 한 해 한 줄의 기수표다 —
 * A t · B 연령 · 위험률(「위험률」 장에서 INDEX/MATCH) · 현가율 · 담보마다 [유지자 · 보험금 계열] → 결과 칸(보험료까지) → 빈 열 → 담보마다 [준비금 · 환급금 계열].
 * 2행 머리에는 메모로 그 열의 식과 식에 나오는 기호를 단다.
 *
 * **값으로 두는 것은 「조건」과 「위험률」뿐**이고, 나머지는 모두 엑셀 수식이다 — 조건 칸 하나를 고치면 모든 장이 다시 계산된다.
 * 수식은 산출방법서의 식(읽어 둔 것)을 그대로 옮긴 것이다:
 *   l_{x+t+1} = l_{x+t} × ( 1 − Q_{x+t} )   →   =(L3*(1-K3))
 *   N_{x+t}   = Σ_{u≥t} D_{x+u}             →   =SUM(O4:O75)
 *   Σ_{r=0}^4 v^r + p5·v^5 + … + p9·v^9      →   SUMPRODUCT((v_disc)^({0,1,2,3,4}))+SUMPRODUCT(AV3:AZ3,(v_disc)^{5,6,7,8,9})
 * 그래서 앱이 낸 값과 엑셀이 다시 계산한 값이 같아야 한다(tests/calc-xlsx.test.ts · scripts/check-calc-xlsx.ps1).
 */

const T_COL = 0;          // A t · B 연령
const TITLE_ROW = 1;      // 구역 제목
const HEAD_ROW = 2;       // 열 제목(메모)
const DATA_ROW = 3;       // 자료 첫 줄(엑셀 줄 번호)
export const COND_SHEET = "조건";
export const RATE_SHEET = "위험률";
/** 「위험률」 장 — 4행 열쇠(`<id> 남` · `<id> 여`), 5행부터 연령 */
export const RATE_KEY_ROW = 4;
export const RATE_DATA_ROW = 5;

interface Ctx {
  /** 계열 이름 → 표의 열 번호 (이 담보의 구역 + 공통 위험률·현가율 열) */
  col: Record<string, number>;
  /** 스칼라 이름 → 엑셀에서 쓸 이름(x_age …) 또는 칸($AK$5) */
  sym: Record<string, string>;
  n: number;
  m: number;
  /** 지금 세우는 줄의 t */
  t: number;
  /** Σ 를 한 항씩 풀 때의 돌이 변수(j · r …) */
  vars?: Record<string, number>;
  /** Σ 를 배열 상수로 셀 때의 돌이 변수 → `{0,1,2}` */
  arr?: Record<string, string>;
}

const OPS: Record<string, string> = { "+": "+", "−": "-", "×": "*", "/": "/", "=": "=", "≤": "<=", "≥": ">=", "<": "<", ">": ">" };
const FUNCS: Record<string, string> = { min: "MIN", max: "MAX" };

const at = (c: Ctx, sym: string, t: number) => cellRef(c.col[sym], DATA_ROW + t);
/** v^t · v^{t+½} 는 현가율 열을 가리킨다 — 그 열이 없으면 이름 v_disc 로 거듭제곱 */
const discountCol = (e: Node) =>
  e.t === "ref" && e.name === "t" ? "v^t"
    : e.t === "bin" && e.op === "+" && e.a.t === "ref" && e.a.name === "t" && e.b.t === "num" && e.b.v === 0.5 ? "v^{t+½}" : null;

/** 곱셈만으로 이어진 항들 */
function factors(node: Node): Node[] {
  return node.t === "bin" && node.op === "×" ? [...factors(node.a), ...factors(node.b)] : [node];
}
/** 덧셈으로 이어진 항들 */
const terms = (node: Node): Node[] => (node.t === "bin" && node.op === "+" ? [...terms(node.a), ...terms(node.b)] : [node]);
/** 자리로 도는 계열·함수·Σ 가 없는 몸통 — 배열 상수 하나로 셀 수 있다 */
const plain = (n: Node): boolean =>
  n.t === "num" || (n.t === "ref" && !n.idx) || (n.t === "neg" && plain(n.a)) || (n.t === "bin" && plain(n.a) && plain(n.b));

/** p5_{x+t}·v^5 꼴 — [계열 이름, 자리, 지수] */
function seriesTimesPow(n: Node, c: Ctx, idx: (e: Node) => number): [string, number, number] | null {
  if (n.t !== "bin" || n.op !== "×") return null;
  for (const [s, p] of [[n.a, n.b], [n.b, n.a]] as const) {
    if (s.t === "ref" && s.idx && c.col[s.name] !== undefined && p.t === "bin" && p.op === "^" && p.a.t === "ref" && p.a.name === "v" && !p.a.idx
      && p.b.t === "num" && Number.isInteger(p.b.v)) return [s.name, Math.round(idx(s.idx)), p.b.v];
  }
  return null;
}

/** 식(읽어 둔 것) → 엑셀 수식. 못 옮기면 null */
export function toExcel(node: Node, c: Ctx): string | null {
  const idx = (e: Node) => evalIndex(e, { t: c.t, u: c.t, n: c.n, m: c.m, ...c.vars });
  switch (node.t) {
    case "num": return String(node.v);
    case "neg": { const a = toExcel(node.a, c); return a && `-${a}`; }
    case "bin": {
      if (node.op === "^") {
        const d = node.a.t === "ref" && node.a.name === "v" && !node.a.idx ? discountCol(node.b) : null;
        if (d && c.col[d] !== undefined) return at(c, d, c.t);
      }
      if (node.op === "+") {
        // 같은 줄의 이웃 열 × v^(이어진 정수)가 셋 이상 — 행렬 곱 한 번(SUMPRODUCT(AV3:AZ3,(v_disc)^{5,6,7,8,9}))
        const ts = terms(node), hit = ts.map((x) => seriesTimesPow(x, c, idx));
        const out: string[] = [];
        let grouped = false;
        for (let i = 0; i < ts.length;) {
          let j = i + 1;
          while (hit[i] && hit[j] && hit[j]![1] === hit[i]![1] && c.col[hit[j]![0]] === c.col[hit[j - 1]![0]] + 1 && hit[j]![2] === hit[j - 1]![2] + 1) j++;
          if (j - i >= 3) {
            const row = DATA_ROW + hit[i]![1];
            out.push(`SUMPRODUCT(${cellRef(c.col[hit[i]![0]], row)}:${cellRef(c.col[hit[j - 1]![0]], row)},(${c.sym.v ?? "v_disc"})^{${hit.slice(i, j).map((h) => h![2]).join(",")}})`);
            grouped = true; i = j;
          } else {
            const f = toExcel(ts[i], c);
            if (f === null) return null;
            out.push(f); i++;
          }
        }
        if (grouped) return `(${out.join("+")})`;
      }
      const a = toExcel(node.a, c), b = toExcel(node.b, c);
      if (a === null || b === null) return null;
      if (node.op === "^") return `(${a})^(${b})`;
      // 계열 칸으로 나눌 때 0 이면 0 — 앱의 계산(0 으로 나누면 0)과 같게(V 의 D_{x+n} = 0 · 환급률의 납입누계_0 = 0)
      if (node.op === "/" && node.b.t === "ref" && node.b.idx) return `IF(${b}=0,0,${a}/${b})`;
      return `(${a}${OPS[node.op] ?? "+"}${b})`;
    }
    case "call": {
      const args = node.args.map((x) => toExcel(x, c));
      if (args.some((x) => x === null)) return null;
      if (node.f === "if") return `IF(${args[0]},${args[1]},${args[2] ?? 0})`;
      if (node.f.startsWith("round")) return `ROUND(${args[0]},${roundDigits(node.f)})`;
      return `${FUNCS[node.f] ?? node.f.toUpperCase()}(${args.join(",")})`;
    }
    case "sum": {
      const from = Math.round(idx(node.from)), to = Math.round(idx(node.to));
      if (to < from) return "0";
      // 몸통이 자리(u)로만 도는 계열들의 곱이면 SUM · SUMPRODUCT 로
      const fs = factors(node.body);
      const ranges = fs.map((f) => {
        if (f.t !== "ref" || !f.idx || c.col[f.name] === undefined) return null;
        const a = evalIndex(f.idx, { t: from, u: from, n: c.n, m: c.m, ...c.vars, [node.v]: from });
        const b = evalIndex(f.idx, { t: from + 1, u: from + 1, n: c.n, m: c.m, ...c.vars, [node.v]: from + 1 });
        if (a !== from || b !== from + 1) return null;                       // u 가 그대로 자리인 것만
        return `${colLetter(c.col[f.name])}${DATA_ROW + from}:${colLetter(c.col[f.name])}${DATA_ROW + to}`;
      });
      if (ranges.every((r) => r !== null)) return ranges.length === 1 ? `SUM(${ranges[0]})` : `SUMPRODUCT(${ranges.join(",")})`;
      // 몸통에 계열이 없으면(Σ v^r · Σ 1/(1 + j/12·i)) 돌이 변수를 배열 상수로 — SUMPRODUCT 한 번
      if (plain(node.body) && refsOf(node.body).has(node.v) && to - from < 128) {
        const arr = `{${Array.from({ length: to - from + 1 }, (_, k) => from + k).join(",")}}`;
        const f = toExcel(node.body, { ...c, arr: { ...c.arr, [node.v]: arr } });
        if (f) return `SUMPRODUCT(${f})`;
      }
      // 짧은 Σ(월 12번 · 5년 확정 …)는 한 항씩 풀어 더한다
      // ponytail: 32항까지만 — 긴 Σ 를 풀면 엑셀 수식 한 칸(8,192자)을 넘는다, 그때는 값으로 둔다
      if (to - from >= 32) return null;
      const ts = Array.from({ length: to - from + 1 }, (_, k) => toExcel(node.body, { ...c, vars: { ...c.vars, [node.v]: from + k } }));
      return ts.some((x) => x === null) ? null : `(${ts.join("+")})`;
    }
    case "ref": {
      if (node.idx === undefined) {
        if (c.arr && node.name in c.arr) return c.arr[node.name];
        if (c.vars && node.name in c.vars) return String(c.vars[node.name]);
        if (node.name === "t") return at(c, "t", c.t);
        if (c.sym[node.name]) return c.sym[node.name];
        if (c.col[node.name] !== undefined) return at(c, node.name, c.t);
        return null;
      }
      if (node.name === "CSV") return "0";                     // 저해지형의 해지급부 현가 — 이 앱은 0 으로 둔다(calc.ts 와 같다)
      const i = Math.round(idx(node.idx));
      if (c.col[node.name] === undefined) return null;
      return at(c, node.name, i);
    }
  }
}

/** 담보별 결과 칸의 줄 차례 — 이름 열 + 담보마다 값 열 + 합계 */
const ALL_ROWS: { key: string; label: string; fmt: number }[] = [
  { key: "n", label: "보장기간 n (년)", fmt: 1 }, { key: "m", label: "납입기간 m (년)", fmt: 1 },
  { key: "S_mult", label: "보장금액 배수", fmt: 2 }, { key: "S_amt", label: "보장금액 (원) = 가입금액 × 배수", fmt: 4 }, { key: "α_P", label: "α_P (적용값 — n < 20 이면 × n/20)", fmt: 3 },
  { key: "α^{표준}", label: "α^표준 (표준이율로 같은 식을 계산한 신계약비 — 앱이 계산한 값)", fmt: 3 },
  { key: "N*", label: "N* 연납 환산 납입기수", fmt: 2 }, { key: "PVB", label: "PVB 보험금의 현가", fmt: 3 }, { key: "PVB′", label: "PVB′ 해지급부를 더한 현가", fmt: 3 },
  { key: "P", label: "P 순보험료 (1원당)", fmt: 3 }, { key: "P_base", label: "P_base 기준연납순보험료", fmt: 3 }, { key: "G", label: "G 영업보험료 (1원당)", fmt: 3 },
  { key: "G₁", label: "G₁ 1원당 보험료 (소수 6자리)", fmt: 3 }, { key: "G_10만", label: "10만원당 보험료 (원)", fmt: 4 }, { key: "prem", label: "담보 보험료 (원) = 10만원당 × 보장금액/10만, 10원 미만 버림", fmt: 4 },
  { key: "P_β", label: "P_β 준비금 산출용 순보험료", fmt: 3 }, { key: "α^{공제}", label: "α^공제 해약공제 기준 신계약비", fmt: 3 },
  { key: "P^{위험}", label: "P^위험 위험보험료 (기본보험료 1원당, 월) — 적립형", fmt: 3 },
];
/** 적립형의 결과 칸 — 기간 · 보장부분 순보험료(N* · PVB · P) · 위험보험료 */
const SAVINGS_ROWS = ["n", "m", "N*", "PVB", "P", "P^{위험}"];
export const INPUT_NAME: Record<string, string> = { alphaS: "α_S", alphaP: "α_P", betaS: "β_S", betaG: "β_G", betaPrime: "β′", gamma: "γ", alpha: "α", beta: "β", i_std: "i_std", alphaPrime: "α′", j_pub: "j^{공시}", base_premium: "기본보험료", S_won: "보장금액" };
/** 「조건」 장의 묶음 — 이름으로 가른다(나머지는 사업비) */
/** 이 파일의 틀 — 한 해 한 줄의 줄 수(n)와 납입이 끝나는 줄(m)이 이 값으로 정해져 있어 엑셀에서 바꿔도 따라오지 않는다.
 *  ponytail: 고정 틀. 엑셀에서 나이 · 기간까지 바꾸려면 줄을 최대 n 으로 만들고 자리를 INDEX(…, m+1) 로 옮겨야 한다 */
const FRAME = new Set(["x_age", "n_term", "m_pay"]);
const CONTRACT_NAMES = new Set(["x_age", "sum_assured", "base_premium", "k_freq", "S_won"]);
const RATE_NAMES = new Set(["i_rate", "v_disc", "i_std"]);
/** 「조건」 보장 표의 칸 — 단위 장 결과 칸이 가리키는 담보마다의 값 */
const PER_BENEFIT: { name: string; key?: string; label: string }[] = [
  { name: "n_term", key: "n", label: "n 보장기간 (년)" }, { name: "m_pay", key: "m", label: "m 납입기간 (년)" },
  { name: "S_mult", key: "S_mult", label: "보장금액 배수" }, { name: "alphaP", key: "α_P", label: "α_P 적용값" },
  { name: "j_pub", key: "j^{공시}", label: "공시이율" }, { name: "면책·삭감", label: "면책 · 삭감" },
];
const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

type Unit = { unit: string; sheets: CalcSheet[] };
/** 「조건」 장 — 공통 값은 전역 이름, 계약 단위마다 다른 값은 그 단위 장에서만 쓰는 이름. 보장 표의 칸 자리(`<보장 id>.<열쇠>`)를 돌려준다 */
function condSheet(spec: MethodSpec, units: Unit[], names: XName[]): { sheet: XSheet; cell: Map<string, string> } {
  const rows: XCell[][] = [];
  const put = (r: number, col: number, v: XCell) => { (rows[r] ??= [])[col] = v; };
  const U = units.length, nameCol = U + 1, noteCol = U + 2;
  const notes: XSheet["notes"] = [];
  put(0, 0, { s: `보험료 산출 조건 — ${spec.meta.productName || "상품"}`, st: "title" });
  put(1, 0, { s: "흰 칸(성별 · 가입금액 · 납입주기 · 이율 · 사업비 …)을 고치면 모든 장과 VBA 가 다시 계산합니다. 노란 칸은 수식이거나 이 파일의 틀(가입나이 · 보험기간 n · 납입기간 m — 한 해 한 줄의 줄 수와 납입이 끝나는 줄)이라, 바꾸려면 앱에서 그 조건으로 다시 내려받으세요. 「엑셀 이름」은 수식에서 이 칸을 부르는 이름입니다.", st: "note" });
  put(3, 0, { s: "항목", st: "head" });
  units.forEach((u, ui) => put(3, 1 + ui, { s: U > 1 ? u.unit : "값", st: "head" }));
  put(3, nameCol, { s: "엑셀 이름", st: "head" });
  put(3, noteCol, { s: "비고", st: "head" });
  // 행 — 이름(없으면 항목 이름)으로 모은다. 담보마다 다른 값은 아래 보장 표에
  type Row = { key: string; name?: string; label: string; note?: string; formula?: boolean; digits?: number; values: (number | string | undefined)[] };
  const list: Row[] = [];
  units.forEach((u, ui) => {
    for (const it of u.sheets[0].inputs) {
      if (it.perBenefit) continue;
      const key = it.name ?? it.label;
      let row = list.find((x) => x.key === key);
      if (!row) list.push(row = { key, name: it.name, label: it.label, note: it.note, formula: !!it.formula, digits: it.digits, values: [] });
      row.values[ui] = it.value;
    }
  });
  const sexAt = list.findIndex((x) => x.key === "성별");
  if (sexAt >= 0) list.splice(sexAt + 1, 0, { key: "sex_col", name: "sex_col", label: "성별 열 (남 1 · 여 2)", note: "「위험률」 장에서 남·여 열을 고른다 — 성별 칸에서 나온다", formula: true, values: [] });
  list.push({ key: "rho", name: "rho", label: "ρ 납입기간 중 해지환급금 비율", note: "저해지형 — 표준형 0", digits: 2, values: units.map(() => 0) });
  const groups: [string, (r: Row) => boolean][] = [
    ["계약", (r) => r.key === "성별" || r.key === "sex_col" || CONTRACT_NAMES.has(r.key)],
    ["이율", (r) => RATE_NAMES.has(r.key)],
    ["사업비 · 그 밖", () => true],
  ];
  let r = 4;
  const done = new Set<string>(), where = new Map<string, number>();
  for (const [title, pick] of groups) {
    const rs = list.filter((x) => !done.has(x.key) && pick(x));
    if (!rs.length) continue;
    put(r, 0, { s: title, st: "sub" });
    for (let k = 1; k <= noteCol; k++) put(r, k, { s: "", st: "sub" });
    r++;
    for (const row of rs) {
      done.add(row.key);
      where.set(row.key, r);
      const shared = row.values.every((v) => v === row.values[0]);
      put(r, 0, { s: row.label, st: "key" });
      for (let ui = 0; ui < U; ui++) {
        const col = 1 + ui, v = row.values[shared ? 0 : ui];
        if (shared && ui > 0) { put(r, col, { s: "〃", st: "box" }); continue; }
        if (row.key === "v_disc") put(r, col, { f: `1/(1+${cellRef(col, where.get("i_rate")! + 1)})`, fmt: 3, st: "res" });
        else if (row.key === "sex_col") put(r, col, { f: `IF(${cellRef(col, where.get("성별")! + 1)}="여",2,1)`, fmt: 1, st: "res" });
        else put(r, col, typeof v === "number" ? { v, fmt: row.digits === 0 ? 4 : 3, st: FRAME.has(row.key) ? "res" : "box" } : { s: String(v ?? ""), st: "box" });
      }
      if (row.name) {
        put(r, nameCol, { s: row.name, st: "name" });
        if (shared) names.push({ name: row.name, sheet: COND_SHEET, ref: `$${colLetter(1)}$${r + 1}` });
        else units.forEach((_, ui) => names.push({ name: row.name!, sheet: COND_SHEET, ref: `$${colLetter(1 + ui)}$${r + 1}`, local: 2 + ui }));
      } else put(r, nameCol, { s: "", st: "name" });
      put(r, noteCol, { s: FRAME.has(row.key) ? `${row.note ? `${row.note} — ` : ""}이 파일의 틀 — 바꾸려면 앱에서 다시 내려받기` : row.note ?? "", st: "note" });
      r++;
    }
  }
  // 보장 표 — 담보마다 한 줄. 단위 장의 결과 칸(n · m · 배수 · α_P)과 적립형의 공시이율이 이 칸을 가리킨다
  r++;
  const all = units.flatMap((u) => u.sheets.map((s) => ({ u: u.unit, s })));
  const cols = PER_BENEFIT.filter((p) => all.some(({ s }) => s.inputs.some((it) => (it.name ?? it.label) === p.name)));
  put(r, 0, { s: "보장 (담보마다) — 단위 장의 결과 칸이 이 값을 가리킵니다. n · m(노란 칸)은 이 파일의 틀이라 고쳐도 계산이 따라오지 않습니다", st: "sub" });
  for (let k = 1; k < cols.length + 2; k++) put(r, k, { s: "", st: "sub" });
  r++;
  ["계약 단위", "보장", ...cols.map((p) => p.label)].forEach((h, k) => put(r, k, { s: h, st: "head" }));
  r++;
  const cell = new Map<string, string>();
  for (const { u, s } of all) {
    put(r, 0, { s: u, st: "key" });
    put(r, 1, { s: s.name, st: "key" });
    cols.forEach((p, k) => {
      const it = s.inputs.find((x) => (x.name ?? x.label) === p.name);
      const v = it?.value;
      put(r, 2 + k, typeof v === "number" ? { v, fmt: FRAME.has(p.name) ? 1 : 3, st: FRAME.has(p.name) ? "res" : "box" } : { s: v === undefined ? "—" : String(v), st: "box" });
      if (p.key && typeof v === "number") cell.set(`${s.id}.${p.key}`, `${quote(COND_SHEET)}!$${colLetter(2 + k)}$${r + 1}`);
      if (it?.note && k === 0) notes.push({ ref: cellRef(2 + k, r + 1), text: `${s.name}\n${it.note}` });
    });
    r++;
  }
  put(r + 1, 0, { s: "위험률 값은 「위험률」 장, 한 해 한 줄의 계산은 계약 단위 장(주계약 · 특약)에 있습니다.", st: "note" });
  // 보장 표가 비고 열 너머까지 뻗으면 그 열도 숫자가 들어갈 만큼(기본 너비면 ####### 로 보인다)
  const widths = [34, ...units.map(() => 16), 16, 48];
  for (let k = 2; k < 2 + cols.length; k++) widths[k] = Math.max(widths[k] ?? 0, 16);
  return { sheet: { name: COND_SHEET, rows: rows.map((x) => x ?? []), widths, tab: "4A90C2", notes }, cell };
}

/** 「위험률」 장 — 산출방법서의 위험률(값 표가 있는 것)을 연령 × 남·여로. 열쇠 줄은 `<id> 남` · `<id> 여` (VBA 가 이 줄로 찾는다) */
function rateSheet(spec: MethodSpec): { sheet: XSheet; find: Map<string, { col: number; last: number }> } {
  const rates = spec.rates.filter((r) => rateTable(r, "M")?.ages.length || rateTable(r, "F")?.ages.length);
  const sym = rateSymbols(spec);
  const ages = [...new Set(rates.flatMap((r) => [...(rateTable(r, "M")?.ages ?? []), ...(rateTable(r, "F")?.ages ?? [])]))].sort((a, b) => a - b);
  const rows: XCell[][] = [];
  const put = (r: number, col: number, v: XCell) => { (rows[r] ??= [])[col] = v; };
  const notes: XSheet["notes"] = [];
  put(0, 0, { s: "위험률 — 산출방법서 가.(2) 예정위험률 (연령 × 남·여)", st: "title" });
  put(1, 0, { s: "단위 장의 위험률 열(INDEX/MATCH)과 VBA(LoadRates)가 이 표를 읽습니다. 남·여는 「조건」의 sex_col 로 고릅니다. 표에 없는 연령은 0.", st: "note" });
  put(RATE_KEY_ROW - 2, 0, { s: "연령", st: "head" });
  put(RATE_KEY_ROW - 1, 0, { s: "x", st: "head" });
  const find = new Map<string, { col: number; last: number }>();
  const last = RATE_DATA_ROW + ages.length - 1;
  rates.forEach((rate, k) => {
    const col = 1 + 2 * k;
    find.set(rate.id, { col, last });
    (["M", "F"] as const).forEach((sex, j) => {
      put(RATE_KEY_ROW - 2, col + j, { s: `${rate.name} (${sex === "M" ? "남" : "여"})`, st: "head" });
      put(RATE_KEY_ROW - 1, col + j, { s: `${rate.id} ${sex === "M" ? "남" : "여"}`, st: "name" });
      const t = rateTable(rate, sex), by = new Map(t?.ages.map((a, i) => [a, t.values[i]]) ?? []);
      ages.forEach((a, i) => { const v = by.get(a); if (v !== undefined) put(RATE_DATA_ROW - 1 + i, col + j, { v, fmt: 3 }); });
    });
    notes.push({ ref: cellRef(col, RATE_KEY_ROW - 1), text: `${rate.name} — 기호 ${sym.get(rate.id) ?? rate.id}\n${rate.source ?? ""}${rate.adjustment ? `\n${rate.adjustment}` : ""}`.trim() });
  });
  ages.forEach((a, i) => put(RATE_DATA_ROW - 1 + i, 0, { v: a, fmt: 1, st: "key" }));
  return { sheet: { name: RATE_SHEET, rows: rows.map((x) => x ?? []), widths: [7, ...rates.flatMap(() => [14, 14])], freeze: { rows: RATE_KEY_ROW, cols: 1 }, tab: "6FB07F", notes }, find };
}

/**
 * 계약 단위 한 장 — A t · B 연령 · 위험률 · 현가율 · 담보마다 [유지자 · 보험금] → 결과 칸(보험료) → 빈 열 → 담보마다 [준비금 · 환급금].
 * 이름(x_age · k_freq · sum_assured …)은 「조건」 장을 가리킨다. 담보마다 다른 값(n · m · 배수)은 결과 칸이 「조건」 보장 표를 가리킨다.
 */
function unitSheet(spec: MethodSpec, calc: CalcSheets, unit: string, sheets: CalcSheet[], rates: Map<string, { col: number; last: number }>, cond: Map<string, string>): XSheet {
  const name = sheetName(unit, "주계약");
  const rows: XCell[][] = [];
  const put = (r: number, col: number, v: XCell) => { (rows[r] ??= [])[col] = v; };
  const notes: XSheet["notes"] = [];
  const maxN = Math.max(...sheets.map((s) => s.n));
  // 적립형 — 예시마다 구역(공시이율 · 평균공시이율 · 최저보증이율), 결과 칸은 기간만(보험료 줄이 없다)
  const sav = !!sheets[0].savings;
  // 표준 밖 한 값(생활비 현가 h 처럼 식이 새로 세운 것)은 표준 줄 뒤에 — 다른 식이 그 칸을 가리킨다
  const std = new Set(ALL_ROWS.map((x) => x.key));
  const extra = sav ? [] : [...new Map(sheets.flatMap((s) => s.scalars).filter((x) => !std.has(x.sym)).map((x) => [x.sym, { key: x.sym, label: `${x.sym} ${x.label === x.sym ? "" : x.label}`.trim(), fmt: 3 }])).values()];
  const RESULT_ROWS = sav ? ALL_ROWS.filter((x) => SAVINGS_ROWS.includes(x.key)) : [...ALL_ROWS.filter((x) => x.key !== "P^{위험}"), ...extra];
  // 위험률 합성의 이름 — 머리에 "R^{(2)} 주요암 발생률 (조정)" 처럼(조건에 식을 적은 합성 = 위험률을 조정한 것)
  const combo = new Map<string, { label: string; lines: string[] }>();
  for (const cm of comboModels(spec)) {
    const own = cm.index >= 0 && !!spec.combos?.[cm.index]?.formula?.trim();
    for (const row of cm.rows) combo.set(row.sym, { label: `${row.label}${own ? " (조정)" : ""}`, lines: cm.lines });
  }
  const head = (c: { sym: string; label: string }) => { const l = combo.get(c.sym)?.label ?? c.label; return l && l !== c.sym ? `${c.sym} ${l}` : c.sym; };

  put(TITLE_ROW - 1, T_COL, { s: `${unit} — 기수표`, st: "sub" });
  const col: Record<string, number> = { t: T_COL, 연령: T_COL + 1 };
  put(HEAD_ROW - 1, T_COL, { s: "t", st: "head" });
  put(HEAD_ROW - 1, T_COL + 1, { s: "연령 x+t", st: "head" });
  for (let t = 0; t <= maxN; t++) {
    put(DATA_ROW - 1 + t, T_COL, { v: t, fmt: 1 });
    put(DATA_ROW - 1 + t, T_COL + 1, { f: `x_age+${cellRef(T_COL, DATA_ROW + t)}`, fmt: 1 });
  }
  let next = T_COL + 2;
  // ── 위험률 — 이름으로 공통 열. 「위험률」 장의 값과 끝자리까지 같은 열만 INDEX/MATCH, 아니면(적용해지율 w …) 값
  const rateCol = new Map<string, number>();
  const symToId = new Map([...rateSymbols(spec)].map(([id, s]) => [s, id]));
  put(TITLE_ROW - 1, next, { s: "위험률", st: "sub" });
  for (const s of sheets) for (const c of s.cols) {
    if (c.kind !== "rate") continue;
    const key = c.sym === "w" ? "w" : c.label;
    if (rateCol.has(key)) continue;
    rateCol.set(key, next);
    put(HEAD_ROW - 1, next, { s: c.sym === "w" ? "w 적용해지율" : head(c), st: "head" });
    const id = c.rateId ?? symToId.get(c.sym), rate = spec.rates.find((x) => x.id === id), at = id ? rates.get(id) : undefined;
    const tb = rate && rateTable(rate, calc.contract.sex), by = new Map(tb?.ages.map((a, i) => [a, tb.values[i]]) ?? []);
    const same = !!at && c.values.every((v, t) => (by.get(calc.contract.age + t) ?? 0) === v);
    const L = at && colLetter(at.col), R = at && colLetter(at.col + 1);
    for (let t = 0; t <= maxN; t++) {
      put(DATA_ROW - 1 + t, next, same
        ? { f: `IFERROR(INDEX(${quote(RATE_SHEET)}!$${L}$${RATE_DATA_ROW}:$${R}$${at!.last},MATCH($B${DATA_ROW + t},${quote(RATE_SHEET)}!$A$${RATE_DATA_ROW}:$A$${at!.last},0),sex_col),0)`, fmt: 3 }
        : { v: c.values[t] ?? 0, fmt: 3 });
    }
    notes.push({ ref: cellRef(next, HEAD_ROW), text: c.sym === "w" ? `w 적용해지율\n${c.formula}` : `${c.sym} — ${c.label}\n${same ? `「위험률」 장 ${id} 열에서 연령(B열) · 성별(sex_col)로 찾아 옵니다.` : "값 — 「위험률」 장과 이어지지 않은 열"}\n${c.formula}` });
    next++;
  }
  put(TITLE_ROW - 1, next, { s: "현가율", st: "sub" });
  for (const sym of ["v^t", "v^{t+½}"]) {
    col[sym] = next;
    put(HEAD_ROW - 1, next, { s: `${sym} 현가율`, st: "head" });
    notes.push({ ref: cellRef(next, HEAD_ROW), text: `${sym} 현가율\n= v_disc^(t${sym.includes("½") ? " + 0.5" : ""}) — ${sym.includes("½") ? "그 해 가운데(급부는 연중앙에 생긴다고 본다)" : "그 해 초"}` });
    for (let t = 0; t <= maxN; t++) put(DATA_ROW - 1 + t, next, { f: `v_disc^(${cellRef(T_COL, DATA_ROW + t)}${sym.includes("½") ? "+0.5" : ""})`, fmt: 3 });
    next++;
  }

  // ── 담보마다 계열을 산출 단계로 가른다 — 보험료까지(유지자 · 보험금) / 준비금 · 환급금
  const split = sheets.map((s) => {
    const { steps } = sheetParts(s);
    const flow = (sav ? [steps.risk, steps.parts] : [steps.surv, steps.ben]).flatMap((x) => x.cols);
    const res = (sav ? [steps.av, steps.refund] : [steps.res]).flatMap((x) => x.cols);
    const left = s.cols.filter((c) => c.kind === "series" && !flow.includes(c) && !res.includes(c));
    return { flow: [...flow, ...left], res };
  });
  const flowWidth = split.reduce((a, x) => a + x.flow.length + 1, 0);           // 구역마다 빈 열 하나
  const resultCol = next + flowWidth;
  const valueCol = (bi: number) => resultCol + 1 + bi;
  const sumCol = valueCol(sheets.length);
  let resNext = sumCol + 2;                                                     // 결과 칸 뒤 빈 열 하나, 그 뒤 준비금
  const rowOf = (key: string) => DATA_ROW + RESULT_ROWS.findIndex((x) => x.key === key);
  const ref = (bi: number, key: string) => `$${colLetter(valueCol(bi))}$${rowOf(key)}`;
  const label = (s: CalcSheet, sym: string) => s.cols.find((x) => x.sym === sym)?.label ?? s.scalars.find((x) => x.sym === sym)?.label;

  sheets.forEach((s, bi) => {
    const mine: Record<string, number> = { ...col };
    for (const c of s.cols) if (c.kind === "rate") mine[c.sym] = rateCol.get(c.sym === "w" ? "w" : c.label)!;
    const place = (cs: CalcSheet["cols"], title: string, from: number) => {
      put(TITLE_ROW - 1, from, { s: title, st: "sub" });
      for (const c of cs) {
        mine[c.sym] = from;
        put(HEAD_ROW - 1, from, { s: head(c), st: "head" });
        // 메모 — 머리 · 식 · 식에 나오는 기호
        const refs = c.eq ? [...refsOf(c.eq.expr)].filter((x) => x !== c.sym && x !== "t" && x !== "v" && label(s, x)) : [];
        const cm = combo.get(c.sym);
        notes.push({ ref: cellRef(from, HEAD_ROW), text: [head(c), ...(cm ? cm.lines : [c.formula]).map((x) => `식: ${x}`), ...(refs.length ? [`기호: ${refs.map((x) => `${x} ${label(s, x)}`).join(" · ")}`] : [])].join("\n") });
        from++;
      }
      return from;
    };
    next = place(split[bi].flow, sav ? `예시 ${bi + 1}: ${s.name}` : `담보 ${bi + 1}: ${s.name} (대상자수 ${s.group})`, next) + 1;
    if (split[bi].res.length) resNext = place(split[bi].res, sav ? `예시 ${bi + 1}: ${s.name} — 적립액 · 환급금` : `담보 ${bi + 1}: ${s.name} — 준비금 · 환급금`, resNext) + 1;
    const sym: Record<string, string> = { v: "v_disc", i: "i_rate", k: "k_freq", x: "x_age", ρ: "rho", n: ref(bi, "n"), m: ref(bi, "m"), "α_P": ref(bi, "α_P") };
    for (const it of s.inputs) if (it.name && !it.perBenefit && it.name !== "v_disc") sym[it.sym ?? INPUT_NAME[it.name] ?? it.name] = it.name;
    // 적립형의 공시이율은 예시마다 다르다 — 「조건」 보장 표의 칸
    if (sav) sym["j^{공시}"] = cond.get(`${s.id}.j^{공시}`) ?? String(s.inputs.find((it) => it.name === "j_pub")?.value ?? 0);
    for (const x of RESULT_ROWS) if (!sym[x.key] && !["S_mult", "S_amt", "prem"].includes(x.key)) sym[x.key] = ref(bi, x.key);
    const ctx: Ctx = { col: mine, sym, n: s.n, m: s.m, t: 0 };
    // 표 몸통: 위험률만 값, 나머지는 수식
    for (let t = 0; t <= s.n; t++) {
      const row = DATA_ROW - 1 + t;
      for (const c of [...split[bi].flow, ...split[bi].res]) {
        const cell = mine[c.sym];
        if (!c.eq) { put(row, cell, { v: c.values[t] ?? 0, fmt: 3 }); continue; }
        if (t < c.offset) { put(row, cell, { v: c.init ?? c.values[t] ?? 0, fmt: 2 }); continue; }   // 점화식의 첫 줄(기준 인원)
        const f = toExcel(c.eq.expr, { ...ctx, t: t - c.offset });
        put(row, cell, f ? { f, fmt: c.sym.includes("10만") ? 4 : 2 } : { v: c.values[t] ?? 0, fmt: 3 });
      }
    }
    // 결과 칸 — 그 담보의 값 열. 기간 · 배수 · α_P 는 「조건」 보장 표를 가리킨다
    const vc = valueCol(bi);
    put(HEAD_ROW - 1, vc, { s: s.name, st: "head" });
    const scalar = (key: string) => s.scalars.find((x) => x.sym === key);
    const fromCond = (key: string, v: number | undefined, fmt: number): XCell => (cond.has(`${s.id}.${key}`) ? { f: cond.get(`${s.id}.${key}`)!, fmt } : v === undefined ? "—" : { v, fmt });
    for (const x of RESULT_ROWS) {
      const rr = rowOf(x.key) - 1;
      const st = x.key === "G_10만" || x.key === "prem" ? "res" as const : undefined;
      if (x.key === "n") put(rr, vc, fromCond("n", s.n, 1));
      else if (x.key === "m") put(rr, vc, fromCond("m", s.m, 1));
      else if (x.key === "S_mult") put(rr, vc, fromCond("S_mult", s.multiple, 2));
      else if (x.key === "S_amt") put(rr, vc, s.multiple !== undefined && !s.base ? { f: `sum_assured*${ref(bi, "S_mult")}`, fmt: 4 } : { v: s.amount, fmt: 4 });   // 보험료의 배수 — 정액 보장의 보험료에서 나온 값
      else if (x.key === "α_P") put(rr, vc, fromCond("α_P", s.inputs.find((it) => it.name === "alphaP")?.value as number ?? 0, 3));
      else if (x.key === "α^{표준}") put(rr, vc, { v: scalar("α^{표준}")?.value ?? 0, fmt: 3 });
      else if (x.key === "prem") put(rr, vc, { f: `ROUNDDOWN(${ref(bi, "G_10만")}*${ref(bi, "S_amt")}/100000,-1)`, fmt: 4, st });   // 10원 미만 버림
      else {
        const sc = scalar(x.key);
        if (!sc) { put(rr, vc, "—"); continue; }
        const f = sc.eq ? toExcel(sc.eq.expr, { ...ctx, t: 0 }) : null;
        put(rr, vc, f ? { f, fmt: x.fmt, st } : { v: sc.value, fmt: x.fmt, st });
      }
    }
  });

  // ── 결과 칸 — 이름 열과 합계
  put(TITLE_ROW - 1, resultCol, { s: RESULT_TITLE, st: "sub" });
  put(HEAD_ROW - 1, resultCol, { s: "항목", st: "head" });
  RESULT_ROWS.forEach((x, i) => {
    put(DATA_ROW - 1 + i, resultCol, { s: x.label, st: "key" });
    const sc = sheets.map((s) => s.scalars.find((y) => y.sym === x.key)).find(Boolean);
    if (sc?.formula) notes.push({ ref: cellRef(resultCol, DATA_ROW + i), text: `${x.label}\n식: ${sc.formula}` });
  });
  put(HEAD_ROW - 1, sumCol, { s: "합계", st: "head" });
  if (!sav) for (const key of ["G_10만", "prem"]) {
    const rr = rowOf(key) - 1;
    put(rr, sumCol, { f: `SUM(${cellRef(valueCol(0), rowOf(key))}:${cellRef(valueCol(sheets.length - 1), rowOf(key))})`, fmt: 4, st: "res" });
  }
  const gap = DATA_ROW - 1 + RESULT_ROWS.length + 1;
  put(gap, resultCol, { s: sav ? "적립형 — 값은 모두 월 기본보험료 1원당입니다(원 = 값 × base_premium). 예시마다 공시이율 j_pub 만 다릅니다. N* · PVB · P 는 보장(보장금액 1원당)의 것이고 위험보험료 = 배수 × P 입니다." : "담보 보험료의 합이 이 단위의 보험료입니다. 10만원당 보험료는 담보마다 원 단위로 반올림하고, 담보 보험료는 10원 미만을 버린 뒤 더합니다. 준비금 · 환급금은 오른쪽에 있습니다.", st: "note" });

  const widths: number[] = [];
  for (let k = 0; k < resNext; k++) widths[k] = k === T_COL ? 5 : k === T_COL + 1 ? 8 : k === resultCol ? 44 : k > resultCol && k <= sumCol ? 16 : 13;
  return { name, rows: rows.map((x) => x ?? []), widths, freeze: { rows: HEAD_ROW, cols: T_COL + 2 }, notes };
}

export const RESULT_TITLE = "보험료 계산 · 결과 (담보마다)";

/**
 * 엑셀에서 열어 저장한 보험료 계산 파일의 **계산값**을 읽는다 — 앱 · 파이썬과 맞대어 보려고(산출 흐름 창의 비교 표).
 * book = 장마다의 줄(칸은 글자 — 빈 줄은 빠져 있어도 된다, 열 자리는 그대로여야 한다). 단위 장은 1행에 결과 칸 제목이 있는 장(차례대로).
 * 열쇠는 `<보장 id>.<기호>`(N* · PVB · P · G₁ · G_10만 · prem …) · `합계.prem` · 적립형은 `<예시 id>.만기환급금`.
 * 앱이 방금 만든 파일에는 수식만 있고 계산값이 없다 — 그때 empty(엑셀에서 한 번 열어 저장해야 값이 생긴다).
 */
export function workbookResults(calc: CalcSheets, book: string[][][]): { values: Record<string, number>; empty: boolean; problems: string[] } {
  const out = { values: {} as Record<string, number>, empty: false, problems: [] as string[] };
  const units = sheetsByUnit(calc).map((u) => ({ ...u, sheets: u.sheets.filter((s) => !s.error) })).filter((u) => u.sheets.length);
  const num = (s: string | undefined) => (s === undefined || s.trim() === "" ? undefined : Number(s));
  const unitBooks = book.filter((rows) => rows?.[0]?.includes(RESULT_TITLE));
  let total: number | undefined;
  units.forEach((u, ui) => {
    const rows = unitBooks[ui];
    const rc = rows?.[0]?.indexOf(RESULT_TITLE) ?? -1;
    if (!rows || rc < 0) { out.problems.push(`${u.unit}: 결과 칸을 찾지 못했습니다 — 이 창에서 내려받은 보험료 계산 파일이 맞는지 확인하세요`); return; }
    const sav = !!u.sheets[0].savings;
    // 적립형의 만기환급금 — 예시 구역마다 W 열의 만기(t = n) 값 × 기본보험료
    const wCols = (rows[HEAD_ROW - 1] ?? []).map((h, i) => (h?.startsWith("W ") ? i : -1)).filter((i) => i >= 0);
    u.sheets.forEach((s, bi) => {
      const vc = rc + 1 + bi;
      if ((rows[HEAD_ROW - 1]?.[vc] ?? "") !== s.name) { out.problems.push(`${u.unit} · ${s.name}: 파일의 보장 이름이 다릅니다 — 지금 조건으로 다시 내려받은 파일을 올리세요`); return; }
      for (const row of rows) {
        const key = ALL_ROWS.find((x) => x.label === row[rc])?.key;
        if (!key) continue;
        const v = num(row[vc]);
        if (v === undefined) { if (key === "N*") out.empty = true; continue; }
        if (Number.isFinite(v)) out.values[`${s.id}.${key}`] = v;
      }
      const w = sav ? num(rows[DATA_ROW - 1 + s.n]?.[wCols[bi]]) : undefined;
      if (w !== undefined && Number.isFinite(w)) out.values[`${s.id}.만기환급금`] = Math.round(w * calc.premium);
    });
    if (!sav) {
      const sum = num(rows.find((row) => row[rc] === ALL_ROWS.find((x) => x.key === "prem")!.label)?.[rc + 1 + u.sheets.length]);
      if (sum !== undefined && Number.isFinite(sum)) total = (total ?? 0) + sum;
    }
  });
  if (total !== undefined) out.values["합계.prem"] = total;
  return out;
}

/** 지금 내려받는 엑셀의 값 — 그 수식을 앱 안에서 계산해(evalBook) 결과 칸을 읽는다. 산출 흐름 비교의 기본 엑셀 값 */
export function ownWorkbookResults(spec: MethodSpec, calc: CalcSheets): ReturnType<typeof workbookResults> {
  spec = flatRates(spec);     // 2차원 위험률 → 경과마다의 열
  const { sheets, names } = calcBook(spec, calc);
  return workbookResults(calc, evalBook(sheets, names));
}

/**
 * 지금 조건·계약으로 만든 계산 과정을 엑셀 파일로 — 조건 · 위험률 · 계약 단위마다 한 장.
 */
export function calcWorkbook(spec: MethodSpec, contract: CalcContract, calc: CalcSheets = calcSheets(spec, contract)): Uint8Array {
  spec = flatRates(spec);     // 2차원 위험률 → 경과마다의 열
  const { sheets, names } = calcBook(spec, calc);
  return writeXlsx(sheets, names);
}

/** 엑셀 파일에 쓸 장과 이름 — 계산 결과 창의 [엑셀] 탭이 같은 장을 그대로 미리 보인다 */
export function calcBook(spec: MethodSpec, calc: CalcSheets): { sheets: XSheet[]; names: XName[] } {
  spec = flatRates(spec);     // 2차원 위험률 → 경과마다의 열
  const names: XName[] = [];
  const units = sheetsByUnit(calc).map((u) => ({ ...u, sheets: u.sheets.filter((s) => !s.error) })).filter((u) => u.sheets.length);
  if (!units.length) return { sheets: [{ name: "보험료", rows: [[spec.meta.productName || "상품", "계산할 담보가 없습니다"]] }], names: [] };
  const cond = condSheet(spec, units, names);
  const rates = rateSheet(spec);
  const sheets = [cond.sheet, rates.sheet, ...units.map((u) => unitSheet(spec, calc, u.unit, u.sheets, rates.find, cond.cell))];
  // 단위 장마다 합계 이름 — VBA · 비교가 부른다
  units.forEach((u, ui) => {
    const s = sheets[2 + ui];
    const rc = (s.rows[0] ?? []).findIndex((x) => typeof x === "object" && x !== null && "s" in x && x.s === RESULT_TITLE);
    if (rc < 0 || u.sheets[0].savings) return;
    const labels = s.rows.map((row) => { const x = row[rc]; return typeof x === "object" && x !== null && "s" in x ? x.s : ""; });
    const sumCol = colLetter(rc + 1 + u.sheets.length);
    names.push({ name: `per100k_${ui}`, sheet: s.name, ref: `$${sumCol}$${labels.indexOf(ALL_ROWS.find((x) => x.key === "G_10만")!.label) + 1}` });
    names.push({ name: `prem_${ui}`, sheet: s.name, ref: `$${sumCol}$${labels.indexOf(ALL_ROWS.find((x) => x.key === "prem")!.label) + 1}` });
  });
  return { sheets, names };
}
