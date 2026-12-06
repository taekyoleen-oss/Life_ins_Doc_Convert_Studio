"use client";

import { useMemo, useState, type KeyboardEvent } from "react";
import { calcSheets, sheetsByUnit, type CalcContract } from "@/lib/methoddoc/calc";
import { checkPoint, parseAges, parsePays, parseTerms, payLabel, pointInput, pointOf, premiumAt, productChoices, termLabel, yearKind, type Pay, type Point, type PointResult, type Term } from "@/lib/methoddoc/premium-grid";
import type { MethodSpec, Sex } from "@/lib/methoddoc/spec";
import LineChart from "./LineChart";

/**
 * 산출 흐름 창 오른쪽의 「대표연령 보험료」 · 「조건별 보험료」 탭.
 * 계약 한 점을 탭 안에서만 바꾼다(창 밖 산출 조건은 그대로). 값은 calcSheets · computeSpec 그대로 — 새 계산은 없다(premium-grid.ts).
 */
const SEX_NAME: Record<Sex, string> = { M: "남", F: "여" };
const SEX_COLOR: Record<Sex, string> = { M: "#4A90C2", F: "#f47230" };
const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;
const fmt = (v: number | undefined) => (v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString("ko-KR", { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 8 }));
const sameTerm = (a: Term, b: Term) => termLabel(a) === termLabel(b);

export default function FlowPremium({ spec, contract, tab }: { spec: MethodSpec; contract: CalcContract; tab: "rep" | "grid" }) {
  const choices = useMemo(() => productChoices(spec), [spec]);
  const [rep, setRep] = useState<Point>(() => pointOf(spec, contract));
  /** 한 번 연 탭만 그리고, 다른 탭으로 가도 숨겨 둔다 — 조건별 표를 다시 세지 않게 */
  const [seen, setSeen] = useState<string[]>([tab]);
  if (!seen.includes(tab)) setSeen([...seen, tab]);
  return (
    <>
      {seen.includes("rep") && <div hidden={tab !== "rep"}><RepView spec={spec} contract={contract} rep={rep} setRep={setRep} choices={choices} /></div>}
      {seen.includes("grid") && <div hidden={tab !== "grid"}><GridView spec={spec} contract={contract} rep={rep} setRep={setRep} choices={choices} /></div>}
    </>
  );
}

type Choices = ReturnType<typeof productChoices>;
interface ViewProps { spec: MethodSpec; contract: CalcContract; rep: Point; setRep: (p: Point) => void; choices: Choices }

/** 성별 · 가입나이 · 보험기간 · 납입기간 칸 (show 로 고른 것만) */
function PointBar({ rep, setRep, choices, show }: { rep: Point; setRep: (p: Point) => void; choices: Choices; show: ("sex" | "age" | "term" | "pay")[] }) {
  const terms = choices.terms.some((t) => sameTerm(t, rep.term)) ? choices.terms : [...choices.terms, rep.term];
  const pays: Pay[] = choices.pays.includes(rep.pay) ? choices.pays : [...choices.pays, rep.pay];
  return (
    <div className="flow-pbar">
      {show.includes("sex") && <label>성별 <select className="inp" aria-label="성별" value={rep.sex} onChange={(e) => setRep({ ...rep, sex: e.target.value as Sex })}><option value="M">남</option><option value="F">여</option></select></label>}
      {show.includes("age") && <label>가입나이 <input className="inp" type="number" min={0} max={110} aria-label="가입나이" value={rep.age} onChange={(e) => { const a = Number(e.target.value); if (Number.isInteger(a) && a >= 0 && a <= 110) setRep({ ...rep, age: a }); }} />세</label>}
      {show.includes("term") && <label>보험기간 <select className="inp" aria-label="보험기간" value={termLabel(rep.term)} onChange={(e) => setRep({ ...rep, term: terms.find((t) => termLabel(t) === e.target.value)! })}>{terms.map((t) => <option key={termLabel(t)} value={termLabel(t)}>{"years" in t ? `${t.years}년 만기` : t.endAge >= 110 ? "종신" : `${t.endAge}세 만기`}</option>)}</select></label>}
      {show.includes("pay") && <label>납입기간 <select className="inp" aria-label="납입기간" value={payLabel(rep.pay)} onChange={(e) => setRep({ ...rep, pay: pays.find((p) => payLabel(p) === e.target.value)! })}>{pays.map((p) => <option key={payLabel(p)} value={payLabel(p)}>{p === "full" ? "전기납" : `${p}년납`}</option>)}</select></label>}
    </div>
  );
}

/** 탭 2 — 대표 계약 한 점의 보장(담보)별 기수 · 보험료 */
function RepView({ spec, contract, rep, setRep, choices }: ViewProps) {
  /** 남 · 여를 함께 — 성별 칸은 없다 */
  const both = useMemo(() => (["M", "F"] as Sex[]).map((sex) => { const p = { ...rep, sex }; const inp = pointInput(spec, contract, p); return { sex, calc: calcSheets(inp.spec, inp.contract), why: checkPoint(spec, p) }; }), [spec, contract, rep]);
  const why = both.find((r) => r.why)?.why;
  const missing = both[0].calc.missingRates;
  return (
    <div className="flow-prem" aria-label="대표연령 보험료">
      <h3 className="flow-title">대표연령 보험료 <small>남 · 여</small></h3>
      <p className="flow-desc">대표 계약 한 점으로 보장마다 기수와 보험료를 남 · 여 따로 봅니다. 여기서 바꾼 값은 이 탭에서만 쓰고 맨 위 산출 조건은 그대로입니다.</p>
      <PointBar rep={rep} setRep={setRep} choices={choices} show={["age", "term", "pay"]} />
      {why && <p className="calc-warn">가입 조건 밖 — {why} (값은 그대로 계산했습니다)</p>}
      {missing.length > 0 && <p className="calc-warn">값 표가 없는 위험률: {missing.join(", ")} — 0 으로 계산했습니다</p>}
      {both.map((r) => <RepTable key={r.sex} sex={r.sex} calc={r.calc} />)}
      <p className="fld-hint">Dₓ 유지자수의 현가 · N* 연납 환산 납입기수 · Mₓ · PVB 보험금 현가의 합(Sum x) · P 순보험료 · G 영업보험료(보장금액 1원당) · 10만원당 = round(G × 100,000) · 보험료 = 10만원당 × 보장금액 ÷ 10만(10원 미만 버림)</p>
    </div>
  );
}

function RepTable({ sex, calc }: { sex: Sex; calc: ReturnType<typeof calcSheets> }) {
  const units = sheetsByUnit(calc);
  const many = units.length > 1;
  const sc = (s: (typeof calc.sheets)[number], sym: string) => s.scalars.find((x) => x.sym === sym)?.value;
  const at0 = (s: (typeof calc.sheets)[number], sym: string) => s.cols.find((c) => c.sym === sym)?.values[0];
  return (
    <section data-sex={sex}>
      <h4 style={{ color: SEX_COLOR[sex] }}>{SEX_NAME[sex]} <small>보험료 {won(calc.premium)} · 10만원당 {calc.per100k.toLocaleString("ko-KR")}</small></h4>
      <div className="flow-grid thin-scroll">
        <table className="calc-table flow-rep" aria-label={`대표연령 보험료 ${SEX_NAME[sex]}`}>
          <thead><tr>
            {many && <th>계약 단위</th>}<th>보장</th><th title="보험기간(년)">n</th><th title="납입기간(년)">m</th>
            <th title="유지자수의 현가 — 가입 시점">D<sub>x</sub></th><th title="연납 환산 납입기수 (N_x 를 납입방법으로 고친 것)">N*</th>
            <th title="보험금 현가의 누계 — 가입 시점">M<sub>x</sub></th><th title="보험금 현가의 합 (Sum x)">PVB</th>
            <th title="순보험료 — 보장금액 1원당">P</th><th title="영업보험료 — 보장금액 1원당">G</th><th>10만원당</th><th>보험료</th>
          </tr></thead>
          <tbody>
            {units.flatMap((u) => u.sheets.map((s, i) => (
              <tr key={s.id} title={s.error}>
                {many && <td className="txt">{i === 0 ? u.unit : ""}</td>}<td className="txt">{s.name}</td><td className="num">{s.n}</td><td className="num">{s.m}</td>
                <td className="num">{fmt(at0(s, "D"))}</td><td className="num">{fmt(sc(s, "N*"))}</td><td className="num">{fmt(at0(s, "M"))}</td><td className="num">{fmt(sc(s, "PVB"))}</td>
                <td className="num">{fmt(sc(s, "P"))}</td><td className="num">{fmt(sc(s, "G"))}</td>
                <td className="num">{s.error ? "—" : s.per100k.toLocaleString("ko-KR")}</td><td className="num">{s.error ? "—" : won(s.premium)}</td>
              </tr>
            )))}
            <tr className="flow-sumrow"><td className="txt" colSpan={many ? 10 : 9}>합계</td><td className="num">{calc.per100k.toLocaleString("ko-KR")}</td><td className="num">{won(calc.premium)}</td></tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** 쉼표 목록 칸 — 칸을 떠나거나 Enter 를 누를 때 한 번에 반영(한 글자마다 다시 세지 않게) */
function ListInput({ label, value, onCommit, hint }: { label: string; value: string; onCommit: (v: string) => void; hint?: string }) {
  const [draft, setDraft] = useState(value);
  const [was, setWas] = useState(value);
  if (was !== value) { setWas(value); setDraft(value); }
  const done = () => { if (draft !== value) onCommit(draft); };
  return (
    <label className="flow-list">{label}
      <input className="inp" aria-label={label} value={draft} title={hint} onChange={(e) => setDraft(e.target.value)} onBlur={done} onKeyDown={(e: KeyboardEvent) => { if (e.key === "Enter") done(); }} />
    </label>
  );
}

const ageDefault = ([lo, hi]: [number, number]) => {
  const out = [lo];
  for (let a = Math.ceil((lo + 1) / 5) * 5; a < hi; a += 5) out.push(a);
  if (hi > lo) out.push(hi);
  return out.join(", ");
};
const Cell = ({ r }: { r: PointResult }) => (r.premium === undefined
  ? <td className="num flow-na" title={r.reason}>—</td>
  : <td className="num">{won(r.premium)}<small>{r.per100k!.toLocaleString("ko-KR")}</small></td>);
const Bad = ({ bad }: { bad: string[] }) => (bad.length ? <p className="calc-warn">읽지 못한 칸: {bad.join(", ")}</p> : null);

/** 탭 3 — 성별·연령별 / 보험기간·납입기간별 보험료 */
function GridView({ spec, contract: top, rep, setRep, choices }: ViewProps) {
  /** 납입방법 — 이 탭에서만(기본 월납). 맨 위 산출 조건의 납입방법은 그대로 */
  const [freq, setFreq] = useState(12);
  const contract = useMemo(() => ({ ...top, freq }), [top, freq]);
  const [mode, setMode] = useState<"age" | "term">("age");
  const [ageText, setAgeText] = useState(() => ageDefault(choices.ages));
  const [termText, setTermText] = useState(() => choices.terms.map(termLabel).join(", "));
  const [payText, setPayText] = useState(() => choices.pays.map(payLabel).join(", "));
  const [sexes, setSexes] = useState<Sex[]>([rep.sex]);
  const yk = yearKind(spec);

  const byAge = useMemo(() => {
    if (spec.savings || mode !== "age") return null;
    const ages = parseAges(ageText);
    return { ...ages, rows: ages.list.map((age) => ({ age, M: premiumAt(spec, contract, { ...rep, age, sex: "M" }), F: premiumAt(spec, contract, { ...rep, age, sex: "F" }) })) };
  }, [spec, contract, rep, ageText, mode]);
  const byTerm = useMemo(() => {
    if (spec.savings || mode !== "term") return null;
    const terms = parseTerms(termText, yk), pays = parsePays(payText);
    const cell = (sex: Sex, term: Term, pay: Pay) => premiumAt(spec, contract, { sex, age: rep.age, term, pay });
    return { terms, pays, rows: sexes.flatMap((sex) => terms.list.map((term) => ({ sex, term, cells: pays.list.map((pay) => cell(sex, term, pay)) }))) };
  }, [spec, contract, rep.age, termText, payText, sexes, mode, yk]);

  if (spec.savings)
    return <div className="flow-prem" aria-label="조건별 보험료"><h3 className="flow-title">조건별 보험료</h3><p className="flow-desc">적립형은 기본보험료가 정해져 있어 조건별 보험료 대신 보험료 산출 창 [요약 · 그래프]의 만기환급금 · 환급률을 봅니다.</p></div>;

  return (
    <div className="flow-prem" aria-label="조건별 보험료">
      <h3 className="flow-title">조건별 보험료</h3>
      <div className="flow-pbar">
        <label>보기 <select className="inp" aria-label="조건별 보험료 보기" value={mode} onChange={(e) => setMode(e.target.value as "age" | "term")}>
          <option value="age">성별·연령별 보험료</option><option value="term">보험기간·납입기간별 보험료</option>
        </select></label>
        <label>납입방법 <select className="inp" aria-label="납입방법" value={freq} onChange={(e) => setFreq(Number(e.target.value))}><option value={12}>월납</option><option value={1}>연납</option></select></label>
      </div>
      {mode === "age" && byAge && (
        <>
          <PointBar rep={rep} setRep={setRep} choices={choices} show={["term", "pay"]} />
          <div className="flow-pbar"><ListInput label="가입나이" value={ageText} onCommit={setAgeText} hint="쉼표로 — 20, 30, 40 · 20~60 은 한 살씩 (Enter 또는 칸을 떠나면 반영)" /></div>
          <Bad bad={byAge.bad} />
          {byAge.rows.length > 0 && (
            <LineChart title="가입나이별 보험료 합계 (원)" label="성별·연령별 보험료 그래프" xs={byAge.rows.map((r) => String(r.age))} tip={(i) => `${byAge.rows[i].age}세 · ${termLabel(rep.term)} · ${payLabel(rep.pay)} · ${freq === 1 ? "연납" : "월납"}`}
              dots={byAge.rows.length <= 30} series={(["M", "F"] as Sex[]).map((s) => ({ name: SEX_NAME[s], color: SEX_COLOR[s], values: byAge.rows.map((r) => r[s].premium ?? null) }))} />
          )}
          <div className="flow-grid thin-scroll">
            <table className="calc-table flow-cond">
              <thead><tr><th>가입나이</th><th>남 보험료 <small>10만원당</small></th><th>여 보험료 <small>10만원당</small></th></tr></thead>
              <tbody>{byAge.rows.map((r) => <tr key={r.age}><td className="num">{r.age}세</td><Cell r={r.M} /><Cell r={r.F} /></tr>)}</tbody>
            </table>
          </div>
        </>
      )}
      {mode === "term" && byTerm && (
        <>
          <div className="flow-pbar">
            <label>성별 <select className="inp" aria-label="성별" value={sexes.join("")} onChange={(e) => setSexes(e.target.value.split("") as Sex[])}><option value="M">남</option><option value="F">여</option><option value="MF">남·여 둘 다</option></select></label>
            <PointBar rep={rep} setRep={setRep} choices={choices} show={["age"]} />
          </div>
          <div className="flow-pbar">
            <ListInput label="보험기간" value={termText} onCommit={setTermText} hint={`쉼표로 — ${yk ? "10, 15, 20 (년 만기)" : "100세, 종신 · 20년(= 가입나이 + 20세 만기)"}`} />
            <ListInput label="납입기간" value={payText} onCommit={setPayText} hint="쉼표로 — 10, 20, 30 (년납) · 전기납" />
          </div>
          <Bad bad={[...byTerm.terms.bad, ...byTerm.pays.bad]} />
          <TermChart data={byTerm} sexes={sexes} age={rep.age} />
          <div className="flow-grid thin-scroll">
            <table className="calc-table flow-cond">
              <thead><tr>{sexes.length > 1 && <th>성별</th>}<th>보험기간 \ 납입기간</th>{byTerm.pays.list.map((p) => <th key={payLabel(p)}>{payLabel(p)} <small>10만원당</small></th>)}</tr></thead>
              <tbody>{byTerm.rows.map((r) => (
                <tr key={`${r.sex}${termLabel(r.term)}`}>{sexes.length > 1 && <td className="txt">{SEX_NAME[r.sex]}</td>}<td className="txt">{termLabel(r.term)}</td>{r.cells.map((c, i) => <Cell key={i} r={c} />)}</tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      <p className="fld-hint">값은 그 조건의 담보 보험료 합(원)과 10만원당(담보 합)입니다. 가입 조건 표에 없는 조합 · 계산 오류는 「—」 — 칸에 마우스를 올리면 까닭이 나옵니다. 가입금액은 맨 위 산출 조건 그대로입니다.</p>
    </div>
  );
}

/** 보험기간·납입기간별 그림 — 가로축은 더 긴 목록, 선은 나머지 목록 × 성별 */
function TermChart({ data, sexes, age }: { data: { terms: { list: Term[] }; pays: { list: Pay[] }; rows: { sex: Sex; term: Term; cells: PointResult[] }[] }; sexes: Sex[]; age: number }) {
  const byPay = data.pays.list.length >= data.terms.list.length;
  const xs = byPay ? data.pays.list.map(payLabel) : data.terms.list.map(termLabel);
  if (!data.rows.length || !xs.length) return null;
  const sx = (s: Sex) => (sexes.length > 1 ? `${SEX_NAME[s]} ` : "");
  const series = byPay
    ? data.rows.map((r) => ({ name: `${sx(r.sex)}${termLabel(r.term)}`, values: r.cells.map((c) => c.premium ?? null) }))
    : sexes.flatMap((s) => data.pays.list.map((p, j) => ({ name: `${sx(s)}${payLabel(p)}`, values: data.rows.filter((r) => r.sex === s).map((r) => r.cells[j].premium ?? null) })));
  return <LineChart title={`${byPay ? "납입기간" : "보험기간"}별 보험료 합계 (원) — ${age}세`} label="보험기간·납입기간별 보험료 그래프" xs={xs} tip={(i) => `${xs[i]} · ${age}세`} series={series} dots />;
}
