"use client";

import { useEffect, useMemo, useRef } from "react";
import type { MethodSpec } from "@/lib/methoddoc/spec";
import { calcSheets, computeByPayMethod, computeSavings, SAVINGS_SCENARIOS, sheetsByUnit, yearRows, type CalcContract, type CalcSheets } from "@/lib/methoddoc/calc";
import { calcVba, vbaBytes, vbaGuide } from "@/lib/methoddoc/calc-vba";
import { download } from "@/lib/export";
import LineChart from "./LineChart";

/**
 * 보험료 산출 내용 — 산출 흐름 창의 오른쪽 탭(요약 · 그래프 · VBA). 모두 같은 계산(calcSheets)에서 나온다.
 */
const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;

type Calc = CalcSheets;

const SEXES = [["M", "남", "#4A90C2"], ["F", "여", "#f47230"]] as const;
type YearRow = { t: number; age: number; paid: number; reserve: number; surrender: number };

/** 요약 · 그래프 — 남 · 여를 함께(계약 줄의 성별과 상관없이). 담보 · 납입방법 표는 남 · 여 열, 그래프는 성별마다 한 장 */
export function Summary({ spec, contract }: { spec: MethodSpec; contract: CalcContract }) {
  const both = useMemo(() => SEXES.map(([sex, name, color]) => {
    const c = { ...contract, sex };
    const calc = calcSheets(spec, c);
    const sav = spec.savings ? SAVINGS_SCENARIOS.map((s) => computeSavings(spec, c, s.id)) : null;
    const rows: YearRow[] = sav ? sav[0].rows.map((r) => ({ t: r.t, age: r.age, paid: r.paid, reserve: r.av, surrender: r.w })) : yearRows(calc);
    return { sex, name, color, calc, sav, rows, byPay: spec.savings ? [] : computeByPayMethod(spec, c) };
  }), [spec, contract]);
  const [m] = both;
  const bad = m.calc.sheets.filter((s) => s.error);
  const names = spec.savings ? ["납입누계", "계약자적립액", "해약환급금"] : ["납입누계", "책임준비금", "해약환급금"];
  const sheetOf = (k: number, id: string) => both[k].calc.sheets.find((s) => s.id === id);
  return (
    <div className="calc-sum-pane">
      {bad.map((s) => <p key={s.id} className="fld-err">⚠ {s.name}: {s.error}</p>)}
      {m.calc.missingRates.length > 0 && <p className="fld-err">⚠ 값 표가 없는 위험률: {m.calc.missingRates.join(", ")} — 0 으로 계산했습니다</p>}
      {m.sav ? (
        <table className="calc-mini">
          <thead><tr><th>예시</th><th>적용이율</th>{both.map((b) => <th key={b.sex}>만기환급금 ({b.name})</th>)}{both.map((b) => <th key={b.sex}>환급률 ({b.name})</th>)}</tr></thead>
          <tbody>{m.sav.map((s, j) => {
            const lasts = both.map((b) => { const r = b.sav![j].rows; return r[r.length - 1]; });
            return <tr key={s.scenario}><td>{s.label}</td><td>{(s.rate * 100).toFixed(2)}%</td>{lasts.map((l, k) => <td key={k}>{l ? won(l.w) : "—"}</td>)}{lasts.map((l, k) => <td key={k}>{l ? `${(l.ratio * 100).toFixed(1)}%` : "—"}</td>)}</tr>;
          })}</tbody>
        </table>
      ) : (
        <>
          <div className="calc-heroes">{both.map((b) => <div key={b.sex} className="calc-hero" data-sex={b.sex}><small>{b.name} 보험료 합계</small><b>{won(b.calc.premium)}</b><small>10만원당 {b.calc.per100k.toLocaleString("ko-KR")}</small></div>)}</div>
          <table className="calc-mini">
            <thead><tr><th>계약 단위</th><th>보장</th><th>보장금액</th>{both.map((b) => <th key={b.sex}>10만원당 ({b.name})</th>)}{both.map((b) => <th key={b.sex}>보험료 ({b.name})</th>)}</tr></thead>
            <tbody>{sheetsByUnit(m.calc).flatMap((u) => u.sheets.map((s, i) => (
              <tr key={s.id}><td>{i === 0 ? u.unit : ""}</td><td>{s.name}</td><td>{won(s.amount)}</td>
                {[0, 1].map((k) => <td key={k}>{sheetOf(k, s.id)?.per100k.toLocaleString("ko-KR") ?? "—"}</td>)}
                {[0, 1].map((k) => { const x = sheetOf(k, s.id); return <td key={k}>{x ? won(x.premium) : "—"}</td>; })}</tr>)))}</tbody>
          </table>
          <table className="calc-mini">
            <thead><tr><th>납입방법</th>{m.byPay.map((b) => <th key={b.freq}>{b.label}</th>)}</tr></thead>
            <tbody>{both.flatMap((b) => [
              <tr key={`${b.sex}a`}><td>{b.name} 10만원당</td>{b.byPay.map((p) => <td key={p.freq}>{p.per100k.toLocaleString("ko-KR")}</td>)}</tr>,
              <tr key={`${b.sex}b`}><td>{b.name} 보험료</td>{b.byPay.map((p) => <td key={p.freq}>{won(p.premium)}</td>)}</tr>,
            ])}</tbody>
          </table>
        </>
      )}
      {m.rows.length > 1 && both.map((b) => <YearChart key={b.sex} who={b.name} rows={b.rows} names={names} />)}
      {m.rows.length > 1 && (
        <table className="calc-mini calc-years" aria-label="연도별 표">
          <thead><tr><th>경과 t</th><th>나이</th>{names.flatMap((n) => both.map((b) => <th key={n + b.sex}>{n} ({b.name})</th>))}{both.map((b) => <th key={b.sex}>환급률 ({b.name})</th>)}</tr></thead>
          <tbody>{m.rows.map((r, j) => {
            const rs = both.map((b) => b.rows[j]);
            const val = (x: YearRow | undefined, k: "paid" | "reserve" | "surrender") => (x ? won(x[k]) : "—");
            return <tr key={r.t}><td>{r.t}</td><td>{r.age}</td>
              {(["paid", "reserve", "surrender"] as const).flatMap((k) => rs.map((x, i) => <td key={k + i}>{val(x, k)}</td>))}
              {rs.map((x, i) => <td key={i}>{x?.paid ? `${((x.surrender / x.paid) * 100).toFixed(1)}%` : "—"}</td>)}</tr>;
          })}</tbody>
        </table>
      )}
    </div>
  );
}

/** 연도별 선 그래프 — 납입누계(점선) · 준비금(적립액) · 환급금, 마우스를 올리면 그 해의 세 값 */
function YearChart({ who, rows, names }: { who: string; rows: YearRow[]; names: string[] }) {
  const series = [rows.map((r) => r.paid), rows.map((r) => r.reserve), rows.map((r) => r.surrender)].map((values, k) => ({ name: names[k], values, dash: k === 0 }));
  return <LineChart title={`${who} — 연도별 ${names.join(" · ")} (원)`} label={`${who} 연도별 ${names.join(" · ")} 그래프`} xs={rows.map((r) => String(r.t))} tip={(i) => `${who} · 경과 ${rows[i].t}년 · ${rows[i].age}세`} series={series} value={won} />;
}

/** 고른 모듈의 VBA 줄 범위 — 보장 단계는 Sub C{i}_{kind} (오류 난 담보는 빼고 센 차례), 공통은 계산 · 위험률 · 결과 쓰기 Sub */
function vbaRange(lines: string[], calc: Calc, focus: string): [number, number] | null {
  const k = focus.lastIndexOf(":");
  let at = -1;
  if (focus === "doc") { const e = lines.findIndex((l) => l.startsWith("Option Explicit")); return [0, Math.max(e, 0)]; }
  const find = (re: RegExp) => lines.findIndex((l) => re.test(l));
  if (k < 0) { const re = ({ basis: /Sub LifeCalc_Compute\(/, rates: /Sub LoadRates\(/, total: /Sub LifeCalc_Write\(/ } as Record<string, RegExp>)[focus]; if (re) at = find(re); }
  else {
    const i = calc.sheets.filter((s) => !s.error).findIndex((s) => s.id === focus.slice(0, k)) + 1;
    if (i > 0) { at = find(new RegExp(`Sub C${i}_${focus.slice(k + 1)}\\(`)); if (at < 0) at = find(new RegExp(`Sub Calc_${i}\\(`)); }
  }
  if (at < 0) return null;
  let a = at; while (a > 0 && lines[a - 1].startsWith("'")) a--;
  let b = at; while (b < lines.length - 1 && !/^End (Sub|Function)/.test(lines[b])) b++;
  return [a, b];
}

/** VBA — 같은 계산을 단계마다 옮긴 모듈. 내려받는 .xlsm 에 들어 있고 .bas 로도 받는다. focus(모듈 id)를 주면 그 Sub 를 비추고 그 자리로 */
export function VbaView({ spec, contract, calc, file, focus }: { spec: MethodSpec; contract: CalcContract; calc: Calc; file: string; focus?: string }) {
  const vba = useMemo(() => calcVba(spec, contract, calc), [spec, contract, calc]);
  const lines = useMemo(() => vba.text.replace(/\r\n/g, "\n").split("\n"), [vba]);
  const range = focus ? vbaRange(lines, calc, focus) : null;
  const mark = useRef<HTMLSpanElement>(null);
  const start = range?.[0];
  useEffect(() => { mark.current?.scrollIntoView({ block: "start" }); }, [focus, start]);
  const part = (a: number, b: number) => lines.slice(a, b).join("\n");
  return (
    <div className="calc-vba">
      <div className="calc-tools">
        <span className="fld-hint">엑셀 수식 시트와 같은 계산을 단계(S01 유지자 → B01 보험금 → … → M07 보험료)마다 옮긴 VBA 모듈입니다. 왼쪽 흐름도의 상자를 누르면 그 단계의 Sub 를 비춥니다. 엑셀에서 [파일 가져오기]로 넣고 <code>LifeCalc_Run</code> 을 실행하면 [VBA 결과] 시트에 보험료와 엑셀 수식과의 비교가 나옵니다.</span>
        <button className="btn" onClick={() => download(`${file}_산출.bas`, vbaBytes(vba.text), "text/plain;charset=euc-kr")}>.bas 내려받기</button>
      </div>
      {vba.warnings.map((w, i) => <p key={i} className="fld-err">⚠ {w}</p>)}
      <details className="calc-guide"><summary>.xlsm 열고 VBA 실행하는 법</summary><pre>{vbaGuide(file).replace(/\r\n/g, "\n")}</pre></details>
      <pre className="calc-code thin-scroll">{range ? <>{part(0, range[0])}{"\n"}<span ref={mark} className="code-focus" data-focus={focus}>{part(range[0], range[1] + 1)}</span>{"\n"}{part(range[1] + 1, lines.length)}</> : lines.join("\n")}</pre>
    </div>
  );
}
