import type { CalcSheets } from "./calc";
import { afterLines, flowAfter } from "./formulas";
import type { MethodSpec } from "./spec";
import { colLetter, type XCell, type XSheet } from "./xlsx";

/**
 * 엑셀 — 발생후 보장의 2차원 계산(진단 시점 t × 경과 s: a^{(생존)} · A0)을 보장마다 한 장(「발생후k」)으로 깐다.
 * 줄 = 진단 시점 t(단위 장과 같은 줄 — t = 0 은 3행), 열 = 경과 s. q 격자는 「위험률」 장의 경과 열(그 뒤는 「q 종국」 한 열을
 * s 줄 아래로 가리킨다), l 격자는 =왼쪽 l*(1−왼쪽 q), A0 · a^{(생존)} 은 그 줄의 SUMPRODUCT. 보험기간 끝까지 세는 사망보장은
 * 삼각 격자(t + s < T)에 (s < n − t)*1 로 가린다 — 「조건」의 가입나이 · 성별 · 이율 · n 을 고쳐도 따라온다.
 * 단위 장(calc-xlsx.ts unitSheet)은 열을 채울 때 먼저 `ref` 에 묻고, 수식이 오면 그것을 쓰고 null 이면 식대로 / 값(낡는 칸)으로 둔다.
 * 조건의 식이 afterLines 가 만든 것과 다르면(사용자가 A0 · a · l^{(발생후)} · h 식을 덧씌움) 맡지 않는다 — 값 + 낡음 표시로 물러선다.
 */
export interface GridInput {
  spec: MethodSpec;
  calc: CalcSheets;
  /** 단위 장 한 해 한 줄의 마지막 t (줄은 t = 0 ~ T) */
  T: number;
  /** 보장 id → 「조건」의 보장기간 이름(n_1 …) */
  nRef: (benefitId: string) => string | undefined;
  /** 보장 id · 기호 · t → 단위 장 칸(장 이름을 붙인 절대 주소 `'주계약'!$K$5`). 그 보장의 열을 깐 뒤에만 답한다 */
  cell: (benefitId: string, sym: string, t: number) => string | undefined;
  /** 위험률 id · 연령 수식(`x_age+5`) → 「위험률」 장에서 성별(sex_col)에 맞는 값을 찾는 수식. 표가 없으면 undefined */
  look: (rateId: string, ageExpr: string) => string | undefined;
  /** 현가율 이름 — 기본 v_disc */
  v: string;
}
export interface GridOutput {
  /** 단위 장을 다 깐 뒤에 부른다 — 「발생후k」 장들(장 차례의 맨 뒤) */
  sheets: () => XSheet[];
  /** 보장 id · 기호 · t (· 표준이율 장이면 std) → 그 단위 장 칸에 넣을 수식(앞의 = 없이). 맡지 않으면 null */
  ref: (benefitId: string, sym: string, t: number, std?: boolean) => string | null;
}

const ROW0 = 3;          // t = 0 의 줄 — 단위 장 DATA_ROW 와 같다
const HEAD = 2;
const L = colLetter;
const flat = (s: string | undefined) => (s ?? "").replace(/\s+/g, "");
const SYMS = ["A0", "a^{(생존)}"] as const;

export function gridSheets(input: GridInput): GridOutput {
  const { spec, calc, T } = input;
  const hasStd = spec.basis.standardInterest !== undefined && !spec.savings;
  const built: XSheet[] = [];
  /** 보장 id|기호|std → 결과 열 */
  const where = new Map<string, { sheet: string; col: number }>();
  let k = 0;
  for (const b of spec.benefits) {
    const af = flowAfter(b), s = calc.sheets.find((x) => x.id === b.id && !x.error), n = input.nRef(b.id);
    if (!af || !s || !n || !af.rateIds.length) continue;
    const ids = af.rateIds, U = ids.length - 1;
    const { live, death } = afterLines(b, new Map(), ids.length);
    // 맡는 열 — 식 글이 afterLines 그대로일 때만(덧씌운 식이면 값으로 물러선다)
    const own = (sym: string, lines: string[]) => {
      const c = s.cols.find((x) => x.sym === sym);
      return !!c && lines.some((x) => flat(x) === flat(c.formula));
    };
    const live2 = !!af.live && af.live.fixed + af.live.years - 1 >= af.live.fixed;     // 생존기간이 있어야 2차원 — 없으면 Σ v^s 뿐(단위 장이 식대로)
    const doA = !!af.death && own("A0", death), doa = live2 && own("a^{(생존)}", live);
    if (!doA && !doa) continue;
    const lg = s.grids?.find((g) => g.sym === "l^{(발생후)}");
    if (flat(lg?.init?.line) !== flat("l^{(발생후)}_{[x+t]} = 1") || !lg?.recur || !live.concat(death).some((x) => flat(x) === flat(lg.recur!.line))) continue;
    const h = s.scalars.find((x) => x.sym === "h");
    const monthly = doa && af.live!.freq !== "year";
    if (monthly && flat(h?.formula) !== flat("h = Σ_{j=0}^{11} 1/( 1 + j/12·i )")) continue;
    const q0 = input.look(ids[0], "0");
    if (!q0 || ids.some((id) => !input.look(id, "0")) || (af.ultimate && !input.look(af.ultimate, "0"))) continue;

    k++;
    const name = `발생후${k}`;
    const policy = doA && af.death!.years === undefined, N = af.death?.years ?? 0;
    const F = af.live?.fixed ?? 0, last = doa ? F + af.live!.years - 1 : -1;
    // 줄 t 의 너비 — q 는 s = 0 ~ qW(t)−1, l 은 s = 0 ~ lW(t)−1 (보험기간 끝까지 세는 사망보장은 삼각: t + s < T)
    const dW = (t: number) => (!doA ? 0 : policy ? T - t : N);
    const qW = (t: number) => Math.max(dW(t), last), lW = (t: number) => Math.max(dW(t), last + 1);
    const QW = qW(0), LW = lW(0);
    const stds = hasStd ? [false, true] : [false];
    const res: { sym: string; std: boolean }[] = [];
    if (doA) for (const std of stds) res.push({ sym: "A0", std });
    if (doa) for (const std of stds) res.push({ sym: "a^{(생존)}", std });
    const resCol = (sym: string, std: boolean) => 2 + res.findIndex((x) => x.sym === sym && x.std === std);
    const hCol = 2 + res.length;                           // h (월초 지급 1년분) — 1행
    const tailUsed = [...Array(T + 1).keys()].some((t) => qW(t) - 1 > U);
    const XC = 2 + res.length + (monthly ? stds.length : 0); // q 종국 열(경과 열 뒤 — 그 줄 나이의 종국 위험률)
    const QC = XC + (tailUsed ? 1 : 0), LC = QC + QW + 1;   // q 격자 · (빈 열) · l 격자
    const ult = af.ultimate ?? ids[U];
    const rows: XCell[][] = [];
    const put = (r: number, c: number, v: XCell) => { (rows[r - 1] ??= [])[c] = v; };
    const notes: XSheet["notes"] = [];
    const ref = (c: number, r: number) => `${L(c)}${r}`;

    put(1, 0, { s: `${name} — ${s.unit} · ${s.name} (진단 시점 t × 경과 s)`, st: "sub" });
    put(HEAD, 0, { s: "t", st: "head" });
    put(HEAD, 1, { s: "진단 나이 x+t", st: "head" });
    notes.push({ ref: ref(0, HEAD), text: `t 진단 시점 — 「${s.unit}」 장의 같은 줄(t)과 같습니다. 줄은 t = 0 ~ ${T}.` });
    for (const x of res) {
      put(HEAD, resCol(x.sym, x.std), { s: `${x.sym}${x.std ? " (표준이율)" : ""}`, st: "head" });
      const line = (x.sym === "A0" ? death : live).filter((y) => y.includes(" = ") && !y.startsWith("발생")).slice(-1)[0];
      notes.push({ ref: ref(resCol(x.sym, x.std), HEAD), text: [`${x.sym}${x.std ? " — 표준이율(v_std)로 같은 식" : ""}`, `식: ${line}`,
        x.sym === "A0" ? (policy ? `이 줄의 l 격자 × q 격자 × v^(s+0.5) 를 s < n − t 인 칸만 더합니다(n = 「조건」 ${n}).` : `s = 0 ~ ${N - 1} (발생 뒤 ${N}년)을 더합니다.`)
          : `확정 ${F}년은 Σ v^s, 그 뒤 s = ${F} ~ ${last} 은 l 격자 × v^s 를 더합니다.`].join("\n") });
    }
    if (monthly) stds.forEach((std, j) => {
      put(1, hCol + j, { s: `h${std ? " (표준)" : ""}`, st: "key" });
      put(HEAD, hCol + j, { f: `SUMPRODUCT(1/(1+{0,1,2,3,4,5,6,7,8,9,10,11}/12*${std ? "i_std" : "i_rate"}))`, fmt: 3 });
      notes.push({ ref: ref(hCol + j, 1), text: "h 월초 지급 1년분의 현가 — 매월 초 지급, 한 해 안은 단리\n식: h = Σ_{j=0}^{11} 1/( 1 + j/12·i )" });
    });
    if (tailUsed) {
      put(HEAD, XC, { s: "q 종국", st: "head" });
      notes.push({ ref: ref(XC, HEAD), text: `q 종국 — 이 줄의 나이(x+t)의 ${af.ultimate ? `${af.ultimate} (경과 ${U}년 뒤의 위험률)` : `${ids[U]} (마지막 경과 열)`}.\n경과 ${U}년 뒤의 q 칸은 이 열을 ${af.ultimate ? "s" : `s − ${U}`} 줄 아래로 가리킵니다(그때 나이 ${af.ultimate ? "x+t+s" : `x+t+s−${U}`}).` });
    }
    put(1, QC, { s: "q^{(발생후)}_{[x+t]+s} 발생후 사망률 — 경과 s", st: "sub" });
    put(1, LC, { s: "l^{(발생후)}_{[x+t]+s} 발생 뒤 살아 있는 비율 — 경과 s", st: "sub" });
    for (let j = 0; j < QW; j++) put(HEAD, QC + j, { v: j, fmt: 1, st: "head" });
    for (let j = 0; j < LW; j++) put(HEAD, LC + j, { v: j, fmt: 1, st: "head" });
    notes.push({ ref: ref(QC, HEAD), text: [...live, ...death].filter((x) => x.startsWith("발생후 사망률 q")).concat(`경과 0 ~ ${U}년은 「위험률」 장의 경과 열을 진단 나이(B열)로 찾습니다.`).join("\n") });
    notes.push({ ref: ref(LC, HEAD), text: `l^{(발생후)} — 진단 때 1, 해마다 그 해의 발생후 사망률만큼 준다\n식: l^{(발생후)}_{[x+t]} = 1\n식: ${lg.recur.line}` });

    for (let t = 0; t <= T; t++) {
      const r = ROW0 + t;
      put(r, 0, { v: t, fmt: 1 });
      put(r, 1, { f: `x_age+A${r}`, fmt: 1 });
      if (tailUsed) put(r, XC, { f: input.look(ult, `$B${r}`)!, fmt: 3 });
      const q = (j: number) => {
        if (j <= U) return input.look(ids[j], `$B${r}`)!;
        const hr = r + (af.ultimate ? j : j - U);
        return hr <= ROW0 + T ? `$${L(XC)}${hr}` : input.look(ult, `$B${r}+${af.ultimate ? j : j - U}`)!;
      };
      for (let j = 0; j < qW(t); j++) put(r, QC + j, { f: q(j), fmt: 3 });
      for (let j = 0; j < lW(t); j++) put(r, LC + j, j === 0 ? { v: 1, fmt: 3 } : { f: `${L(LC + j - 1)}${r}*(1-${L(QC + j - 1)}${r})`, fmt: 3 });
      const rr = (c: number, a: number, z: number) => `${L(c + a)}${r}:${L(c + z)}${r}`;
      const hh = (c: number, a: number, z: number) => `$${L(c + a)}$${HEAD}:$${L(c + z)}$${HEAD}`;
      for (const x of res) {
        const v = x.std ? "v_std" : input.v;
        let f: XCell;
        if (x.sym === "A0") {
          const w = dW(t);
          f = w <= 0 ? { v: 0, fmt: 3 } : { f: `SUMPRODUCT(${rr(LC, 0, w - 1)},${rr(QC, 0, w - 1)},${v}^(${hh(QC, 0, w - 1)}+0.5)${policy ? `,(${hh(QC, 0, w - 1)}<${n}-$A${r})*1` : ""})`, fmt: 3 };
        } else {
          const hv = `$${L(hCol + (x.std ? 1 : 0))}$${HEAD}`;
          const parts = [F > 0 ? `SUMPRODUCT((${v})^{${[...Array(F).keys()].join(",")}})` : "", `SUMPRODUCT(${rr(LC, F, last)},${v}^${hh(LC, F, last)})`].filter(Boolean);
          f = { f: `${af.live!.ratio}*${monthly ? `${hv}*` : ""}(${parts.join("+")})`, fmt: 3 };
        }
        put(r, resCol(x.sym, x.std), f);
      }
    }
    for (const x of res) where.set(`${b.id}|${x.sym}|${x.std ? 1 : 0}`, { sheet: name, col: resCol(x.sym, x.std) });
    const widths: number[] = [];
    widths[0] = 5; widths[1] = 9;
    for (let c = 2; c < LC + LW; c++) widths[c] = c < QC ? 13 : 11;
    built.push({ name, rows: Array.from(rows, (x) => x ?? []), widths, freeze: { rows: HEAD, cols: QC }, notes });
  }
  return {
    sheets: () => built,
    ref: (id, sym, t, std) => {
      if (!(SYMS as readonly string[]).includes(sym) || t < 0 || t > T) return null;
      const w = where.get(`${id}|${sym}|${std ? 1 : 0}`);
      return w ? `'${w.sheet}'!$${L(w.col)}$${ROW0 + t}` : null;
    },
  };
}
