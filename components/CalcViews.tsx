"use client";

import { useMemo, useState, type ReactNode } from "react";
import type { MethodSpec } from "@/lib/methoddoc/spec";
import { computeByPayMethod, computeSavings, SAVINGS_SCENARIOS, sheetsByUnit, yearRows, type CalcContract, type CalcSheets } from "@/lib/methoddoc/calc";
import { calcBook } from "@/lib/methoddoc/calc-xlsx";
import { colLetter, type XCell } from "@/lib/methoddoc/xlsx";
import { calcVba, vbaBytes, vbaGuide } from "@/lib/methoddoc/calc-vba";
import { download } from "@/lib/export";
import LineChart from "./LineChart";

/**
 * 보험료 산출 내용 — 산출 흐름 창의 오른쪽 탭(요약 · 그래프 · 엑셀 · VBA). 모두 같은 계산(calcSheets)에서 나온다.
 */
const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;

type Calc = CalcSheets;

export function Summary({ spec, contract, calc }: { spec: MethodSpec; contract: CalcContract; calc: Calc }) {
  const byPay = useMemo(() => (spec.savings ? [] : computeByPayMethod(spec, contract)), [spec, contract]);
  const sav = useMemo(() => (spec.savings ? SAVINGS_SCENARIOS.map((s) => computeSavings(spec, contract, s.id)) : null), [spec, contract]);
  const rows = useMemo(() => (sav ? sav[0].rows.map((r) => ({ t: r.t, age: r.age, paid: r.paid, reserve: r.av, surrender: r.w })) : yearRows(calc)), [sav, calc]);
  const bad = calc.sheets.filter((s) => s.error);
  const names = sav ? ["납입누계", "계약자적립액", "해약환급금"] : ["납입누계", "책임준비금", "해약환급금"];
  return (
    <div className="calc-sum-pane">
      {bad.map((s) => <p key={s.id} className="fld-err">⚠ {s.name}: {s.error}</p>)}
      {calc.missingRates.length > 0 && <p className="fld-err">⚠ 값 표가 없는 위험률: {calc.missingRates.join(", ")} — 0 으로 계산했습니다</p>}
      {sav ? (
        <table className="calc-mini">
          <thead><tr><th>예시</th><th>적용이율</th><th>만기환급금</th><th>환급률</th></tr></thead>
          <tbody>{sav.map((s) => { const last = s.rows[s.rows.length - 1]; return <tr key={s.scenario}><td>{s.label}</td><td>{(s.rate * 100).toFixed(2)}%</td><td>{last ? won(last.w) : "—"}</td><td>{last ? `${(last.ratio * 100).toFixed(1)}%` : "—"}</td></tr>; })}</tbody>
        </table>
      ) : (
        <>
          <div className="calc-hero"><small>보험료 합계</small><b>{won(calc.premium)}</b><small>10만원당 {calc.per100k.toLocaleString("ko-KR")}</small></div>
          <table className="calc-mini">
            <thead><tr><th>계약 단위</th><th>보장</th><th>보장금액</th><th>10만원당</th><th>보험료</th></tr></thead>
            <tbody>{sheetsByUnit(calc).flatMap((u) => u.sheets.map((s, i) => (
              <tr key={s.id}><td>{i === 0 ? u.unit : ""}</td><td>{s.name}</td><td>{won(s.amount)}</td><td>{s.per100k.toLocaleString("ko-KR")}</td><td>{won(s.premium)}</td></tr>)))}</tbody>
          </table>
          <table className="calc-mini">
            <thead><tr><th>납입방법</th>{byPay.map((b) => <th key={b.freq}>{b.label}</th>)}</tr></thead>
            <tbody>
              <tr><td>10만원당</td>{byPay.map((b) => <td key={b.freq}>{b.per100k.toLocaleString("ko-KR")}</td>)}</tr>
              <tr><td>보험료</td>{byPay.map((b) => <td key={b.freq}>{won(b.premium)}</td>)}</tr>
            </tbody>
          </table>
        </>
      )}
      {rows.length > 1 && <YearChart rows={rows} names={names} />}
      {rows.length > 1 && (
        <table className="calc-mini calc-years" aria-label="연도별 표">
          <thead><tr><th>경과 t</th><th>나이</th>{names.map((n) => <th key={n}>{n}</th>)}<th>환급률</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.t}><td>{r.t}</td><td>{r.age}</td><td>{won(r.paid)}</td><td>{won(r.reserve)}</td><td>{won(r.surrender)}</td><td>{r.paid ? `${((r.surrender / r.paid) * 100).toFixed(1)}%` : "—"}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}

/** 연도별 선 그래프 — 납입누계(점선) · 준비금(적립액) · 환급금, 마우스를 올리면 그 해의 세 값 */
function YearChart({ rows, names }: { rows: { t: number; age: number; paid: number; reserve: number; surrender: number }[]; names: string[] }) {
  const series = [rows.map((r) => r.paid), rows.map((r) => r.reserve), rows.map((r) => r.surrender)].map((values, k) => ({ name: names[k], values, dash: k === 0 }));
  return <LineChart title={`연도별 ${names.join(" · ")} (원)`} label={`연도별 ${names.join(" · ")} 그래프`} xs={rows.map((r) => String(r.t))} tip={(i) => `경과 ${rows[i].t}년 · ${rows[i].age}세`} series={series} value={won} />;
}

const cellText = (c: XCell) => (c === null || c === undefined ? "" : typeof c === "object" ? ("f" in c ? `=${c.f}` : "s" in c ? c.s : String(c.v)) : String(c));

/** 엑셀 수식 미리보기 — 내려받는 .xlsx 와 같은 장 · 같은 칸(위험률과 계약 · 기초율만 값, 나머지는 수식) */
export function XlsxView({ spec, calc, dl }: { spec: MethodSpec; calc: Calc; dl: ReactNode }) {
  const book = useMemo(() => calcBook(spec, calc), [spec, calc]);
  const [at, setAt] = useState(0);
  const sh = book.sheets[Math.min(at, book.sheets.length - 1)];
  const nCol = Math.max(0, ...(sh?.rows ?? []).map((r) => r.length));
  return (
    <div className="calc-xlsx">
      <div className="calc-tools">
        <span className="fld-hint">내려받는 엑셀과 같은 칸입니다 — 「조건」 · 「위험률」 장은 값이고, 계약 단위 장(주계약 · 특약)은 현가율부터 모두 수식(<code>=</code>)입니다. 이름 {book.names.length}개.</span>
        {dl}
      </div>
      <div className="calc-tabs calc-units" role="tablist" aria-label="엑셀 장">
        {book.sheets.map((s, i) => <button key={s.name} role="tab" aria-selected={s === sh} className={s === sh ? "on" : ""} onClick={() => setAt(i)}>{s.name}</button>)}
      </div>
      {sh && (
        <div className="calc-xlsx-grid thin-scroll">
          <table>
            <thead><tr><th />{Array.from({ length: nCol }, (_, j) => <th key={j}>{colLetter(j)}</th>)}</tr></thead>
            <tbody>{sh.rows.map((r, i) => (
              <tr key={i}><th>{i + 1}</th>{Array.from({ length: nCol }, (_, j) => { const c = r[j] ?? null, t = cellText(c); return <td key={j} className={t.startsWith("=") ? "xf" : undefined} title={t.length > 24 ? t : undefined}>{t}</td>; })}</tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** VBA — 같은 계산을 단계마다 옮긴 모듈. 내려받는 .xlsm 에 들어 있고 .bas 로도 받는다 */
export function VbaView({ spec, contract, calc, file, dl }: { spec: MethodSpec; contract: CalcContract; calc: Calc; file: string; dl: ReactNode }) {
  const vba = useMemo(() => calcVba(spec, contract, calc), [spec, contract, calc]);
  return (
    <div className="calc-vba">
      <div className="calc-tools">
        <span className="fld-hint">엑셀 수식 시트와 같은 계산을 단계(S01 유지자 → B01 보험금 → … → M07 보험료)마다 옮긴 VBA 모듈입니다. 엑셀에서 [파일 가져오기]로 넣고 <code>LifeCalc_Run</code> 을 실행하면 [VBA 결과] 시트에 보험료와 엑셀 수식과의 비교가 나옵니다.</span>
        <button className="btn" onClick={() => download(`${file}_산출.bas`, vbaBytes(vba.text), "text/plain;charset=euc-kr")}>.bas 내려받기</button>
        {dl}
      </div>
      {vba.warnings.map((w, i) => <p key={i} className="fld-err">⚠ {w}</p>)}
      <details className="calc-guide"><summary>.xlsm 열고 VBA 실행하는 법</summary><pre>{vbaGuide(file).replace(/\r\n/g, "\n")}</pre></details>
      <pre className="calc-code thin-scroll">{vba.text.replace(/\r\n/g, "\n")}</pre>
    </div>
  );
}
