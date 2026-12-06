/**
 * 앱이 만든 엑셀(XSheet · XName)의 수식을 엑셀 없이 계산한다 — 산출 흐름의 "앱 · 파이썬 · 엑셀 비교"가
 * 파일을 올리기 전에도 지금 내려받는 엑셀의 값으로 견주게.
 * 엔진(calc.ts)과 따로 수식 글만 읽어 계산하므로, 엑셀 수식 옮기기가 틀리면 여기서 드러난다.
 * 앱이 쓰는 함수만 안다 — IF · IFERROR · INDEX · MATCH · MIN · MAX · SUM · SUMPRODUCT · ROUND · ROUNDDOWN.
 * ponytail: 모르는 함수는 #NAME 오류 칸이 된다 — 엑셀 수식에 새 함수를 쓰면 여기에 더한다.
 */
import type { XCell, XName, XSheet } from "./xlsx";

type Scalar = number | string | null;
type Val = Scalar | Scalar[][];
class XErr extends Error {}
const err = (code: string): never => { throw new XErr(code); };

type Node =
  | { t: "n"; v: number } | { t: "s"; v: string } | { t: "arr"; v: number[][] }
  | { t: "ref"; sheet?: string; r1: number; c1: number; r2: number; c2: number }
  | { t: "name"; v: string } | { t: "fn"; f: string; a: Node[] }
  | { t: "neg"; a: Node } | { t: "op"; op: string; a: Node; b: Node };

const colNum = (s: string) => [...s].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const CELL = /^\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?(?![\w(])/;
const cellRef = (s: string, sheet?: string): Node | undefined => {
  const m = CELL.exec(s);
  if (!m || m[0].length !== s.length) return undefined;
  const r1 = Number(m[2]) - 1, c1 = colNum(m[1]);
  return { t: "ref", sheet, r1, c1, r2: m[4] ? Number(m[4]) - 1 : r1, c2: m[3] ? colNum(m[3]) : c1 };
};

const T_NUM = /[+-]?(\d+\.?\d*|\.\d+)(E[+-]?\d+)?/iy, T_STR = /"((?:[^"]|"")*)"/y, T_QSHEET = /'((?:[^']|'')+)'!/y;
const T_SHEET = /([^\s!'"(),:+\-*/^=<>&{}]+)!/y, T_CELL = /\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?(?![\w(])/y, T_ID = /[A-Za-z_][\w.]*/y;

/** 수식 글 → 나무 (엑셀 우선순위: 비교 < 더하기 < 곱하기 < 거듭제곱 < 부호) */
function parse(src: string): Node {
  let i = 0;
  const ws = () => { while (src[i] === " ") i++; };
  const peek = (s: string) => { ws(); return src.startsWith(s, i); };
  const eat = (s: string) => { if (!peek(s)) err(`#PARSE ${s} @${i}`); i += s.length; };
  const at = (re: RegExp) => { re.lastIndex = i; return re.exec(src); };   // 끈끈한(y) 정규식 — 글을 잘라 내지 않는다
  const num = () => { ws(); const m = at(T_NUM); if (!m) err(`#PARSE num @${i}`); i += m![0].length; return Number(m![0]); };
  const prim = (): Node => {
    ws();
    if (peek("(")) { eat("("); const e = cmp(); eat(")"); return e; }
    if (peek("{")) {
      eat("{"); const rows: number[][] = [[]];
      for (;;) { rows[rows.length - 1].push(num()); if (peek(",")) eat(","); else if (peek(";")) { eat(";"); rows.push([]); } else break; }
      eat("}"); return { t: "arr", v: rows };
    }
    if (src[i] === '"') { const m = at(T_STR)!; i += m[0].length; return { t: "s", v: m[1].replace(/""/g, '"') }; }
    if (/[\d.]/.test(src[i])) return { t: "n", v: num() };
    let sheet: string | undefined;
    const q = at(T_QSHEET) ?? at(T_SHEET);
    if (q) { sheet = q[1].replace(/''/g, "'"); i += q[0].length; }
    const m = at(T_CELL);
    if (m) { i += m[0].length; return cellRef(m[0], sheet)!; }
    const id = at(T_ID);
    if (!id) err(`#PARSE @${i}`);
    i += id![0].length;
    if (peek("(")) {
      eat("("); const a: Node[] = [];
      if (!peek(")")) for (;;) { a.push(cmp()); if (peek(",")) eat(","); else break; }
      eat(")"); return { t: "fn", f: id![0].toUpperCase(), a };
    }
    return { t: "name", v: id![0] };
  };
  const unary = (): Node => { ws(); if (peek("-")) { eat("-"); return { t: "neg", a: unary() }; } if (peek("+")) { eat("+"); return unary(); } return prim(); };
  const pow = (): Node => { let a = unary(); while (peek("^")) { eat("^"); a = { t: "op", op: "^", a, b: unary() }; } return a; };
  const mul = (): Node => { let a = pow(); for (;;) { const op = peek("*") ? "*" : peek("/") ? "/" : ""; if (!op) return a; eat(op); a = { t: "op", op, a, b: pow() }; } };
  const add = (): Node => { let a = mul(); for (;;) { const op = peek("+") ? "+" : peek("-") ? "-" : ""; if (!op) return a; eat(op); a = { t: "op", op, a, b: mul() }; } };
  const cmp = (): Node => {
    let a = add();
    for (;;) {
      const op = ["<>", "<=", ">=", "=", "<", ">"].find((o) => peek(o));
      if (!op) return a;
      eat(op); a = { t: "op", op, a, b: add() };
    }
  };
  const e = cmp(); ws();
  if (i < src.length) err(`#PARSE 남은 글 @${i}`);
  return e;
}

const toNum = (v: Scalar): number => (v === null || v === "" ? 0 : typeof v === "number" ? v : Number.isFinite(Number(v)) ? Number(v) : err("#VALUE"));
const isArr = (v: Val): v is Scalar[][] => Array.isArray(v);
const flat = (v: Val): Scalar[] => (isArr(v) ? v.flat() : [v]);
const scalar = (v: Val): Scalar => (isArr(v) ? (v.length === 1 && v[0].length === 1 ? v[0][0] : err("#VALUE 범위")) : v);
const round = (x: number, n: number, f: (y: number) => number) => {
  const s = Math.sign(x), p = 10 ** Math.abs(n), a = Math.abs(x);
  return s * (n >= 0 ? f(a * p) / p : f(a / p) * p);
};

function binop(op: string, a: Scalar, b: Scalar): number {
  if (op === "=" || op === "<>") {
    const eq = typeof a === "string" || typeof b === "string" ? String(a ?? "").toLowerCase() === String(b ?? "").toLowerCase() : toNum(a) === toNum(b);
    return Number(op === "=" ? eq : !eq);
  }
  const x = toNum(a), y = toNum(b);
  switch (op) {
    case "+": return x + y;
    case "-": return x - y;
    case "*": return x * y;
    case "/": return y === 0 ? err("#DIV/0") : x / y;
    case "^": return x ** y;
    case "<": return Number(x < y);
    case ">": return Number(x > y);
    case "<=": return Number(x <= y);
    default: return Number(x >= y);
  }
}

/** 시트마다 행 × 칸의 값(글자) — `readXlsxAll` 과 같은 모양이라 `workbookResults` 가 그대로 읽는다. 오류 칸은 `#…` */
export function evalBook(sheets: XSheet[], names: XName[]): string[][][] {
  const byName = new Map(sheets.map((s, k) => [s.name, k]));
  const memo = sheets.map(() => new Map<number, Scalar | XErr>());
  const busy = new Set<string>();
  const ranges = new Map<string, Scalar[][]>();
  const trees = new Map<string, Node>();

  const cell = (si: number, r: number, c: number): Scalar => {
    const key = r * 16384 + c, m = memo[si];
    if (m.has(key)) { const v = m.get(key)!; if (v instanceof XErr) throw v; return v; }
    const x: XCell | undefined = sheets[si].rows[r]?.[c];
    let v: Scalar;
    if (x === null || x === undefined) v = null;
    else if (typeof x === "number" || typeof x === "string") v = x;
    else if ("v" in x) v = x.v;
    else if ("s" in x) v = x.s;
    else {
      const id = `${si}:${key}`;
      if (busy.has(id)) err("#CIRC");
      busy.add(id);
      try {
        let tree = trees.get(x.f);
        if (!tree) { tree = parse(x.f); trees.set(x.f, tree); }
        v = scalar(ev(tree, si));
      } catch (e) {
        const xe = e instanceof XErr ? e : new XErr(String(e));
        m.set(key, xe); throw xe;
      } finally { busy.delete(id); }
    }
    m.set(key, v);
    return v;
  };

  const range = (si: number, n: Extract<Node, { t: "ref" }>): Val => {
    const s = n.sheet !== undefined ? byName.get(n.sheet) ?? err(`#REF ${n.sheet}`) : si;
    if (n.r1 === n.r2 && n.c1 === n.c2) return cell(s, n.r1, n.c1);
    const key = `${s}:${n.r1}:${n.c1}:${n.r2}:${n.c2}`;   // 위험률 칸마다 같은 INDEX · MATCH 범위 — 한 번만 만든다
    const hit = ranges.get(key);
    if (hit) return hit;
    const out: Scalar[][] = [];
    for (let r = n.r1; r <= n.r2; r++) { const row: Scalar[] = []; for (let c = n.c1; c <= n.c2; c++) row.push(cell(s, r, c)); out.push(row); }
    ranges.set(key, out);
    return out;
  };

  const name = (si: number, v: string): Val => {
    const x = names.find((n) => n.name === v && n.local === si) ?? names.find((n) => n.name === v && n.local === undefined);
    if (!x) return err(`#NAME ${v}`);
    return range(si, { ...(cellRef(x.ref, x.sheet) as Extract<Node, { t: "ref" }>) });
  };

  const map2 = (a: Val, b: Val, f: (x: Scalar, y: Scalar) => number): Val => {
    if (!isArr(a) && !isArr(b)) return f(a, b);
    const A = isArr(a) ? a : null, B = isArr(b) ? b : null;
    const rows = Math.max(A?.length ?? 1, B?.length ?? 1), cols = Math.max(A?.[0].length ?? 1, B?.[0].length ?? 1);
    const at = (v: Val, r: number, c: number): Scalar => (isArr(v) ? v[v.length === 1 ? 0 : r]?.[v[0].length === 1 ? 0 : c] ?? err("#N/A 크기") : v);
    return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => f(at(a, r, c), at(b, r, c))));
  };

  const nums = (vs: Val[]) => vs.flatMap((v) => (isArr(v) ? v.flat().filter((x): x is number => typeof x === "number") : [toNum(v)]));

  function ev(n: Node, si: number): Val {
    switch (n.t) {
      case "n": case "s": return n.v;
      case "arr": return n.v;
      case "ref": return range(si, n);
      case "name": return name(si, n.v);
      case "neg": { const a = ev(n.a, si); return isArr(a) ? a.map((r) => r.map((x) => -toNum(x))) : -toNum(a); }
      case "op": return map2(ev(n.a, si), ev(n.b, si), (x, y) => binop(n.op, x, y));
      case "fn": {
        const a = n.a, S = (k: number) => scalar(ev(a[k], si));
        switch (n.f) {
          case "IF": return toNum(S(0)) !== 0 ? ev(a[1], si) : a[2] ? ev(a[2], si) : 0;
          case "IFERROR": try { return ev(a[0], si); } catch (e) { if (e instanceof XErr) return ev(a[1], si); throw e; }
          case "INDEX": {
            const t = ev(a[0], si), r = Math.trunc(toNum(S(1))), c = a[2] ? Math.trunc(toNum(S(2))) : 1;
            const T = isArr(t) ? t : [[t]];
            return T[r - 1]?.[c - 1] ?? err("#REF INDEX");
          }
          case "MATCH": {
            const v = S(0), k = flat(ev(a[1], si)).findIndex((x) => x !== null && (typeof v === "number" ? toNum(x) === v : String(x).toLowerCase() === String(v).toLowerCase()));
            return k < 0 ? err("#N/A") : k + 1;
          }
          case "MIN": { const xs = nums(a.map((x) => ev(x, si))); return xs.length ? Math.min(...xs) : 0; }
          case "MAX": { const xs = nums(a.map((x) => ev(x, si))); return xs.length ? Math.max(...xs) : 0; }
          case "SUM": return nums(a.map((x) => ev(x, si))).reduce((s, x) => s + x, 0);
          case "SUMPRODUCT": {
            const vs = a.map((x) => flat(ev(x, si)));
            if (vs.some((v) => v.length !== vs[0].length)) err("#VALUE SUMPRODUCT");
            let s = 0;
            for (let k = 0; k < vs[0].length; k++) s += vs.reduce((p, v) => p * (typeof v[k] === "number" ? (v[k] as number) : 0), 1);
            return s;
          }
          case "ROUND": return round(toNum(S(0)), toNum(S(1)), Math.round);
          case "ROUNDDOWN": return round(toNum(S(0)), toNum(S(1)), Math.trunc);
          default: return err(`#NAME ${n.f}`);
        }
      }
    }
  }

  // 열마다 위에서 아래로 먼저 세어 둔다 — 앞 줄을 부르는 되돌이 식이 깊게 파고들지 않게
  return sheets.map((s, si) => {
    const width = Math.max(0, ...s.rows.map((r) => r?.length ?? 0));
    for (let c = 0; c < width; c++) for (let r = 0; r < s.rows.length; r++) { try { cell(si, r, c); } catch { /* 오류 칸은 아래에서 #… 로 */ } }
    return s.rows.map((row, r) => Array.from(row ?? [], (_, c) => {
      const v = memo[si].get(r * 16384 + c);
      return v instanceof XErr ? `#${v.message.replace(/^#/, "")}` : v === null || v === undefined ? "" : String(v);
    }));
  });
}
