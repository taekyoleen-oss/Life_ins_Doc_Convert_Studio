"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isMap, isScalar, parseDocument } from "yaml";
import { pathKey, pct, type YamlEdit, type YamlPath } from "@/lib/conditions/yaml";
import { matchBlocks, splitPaths, under } from "@/lib/conditions/link";
import { parseRate, parseTimes } from "@/lib/methoddoc/parse";
import { amountLabel, benefitModels, comboModels, combosOf, daysLabel, eventCauses, isFlow, pvbLines, rateSymbols, survivorModels, survivorsOf, waitLabel, withFormulas, type BenefitModel, type ComboModel, type SurvivorModel } from "@/lib/methoddoc/formulas";
import { BASE_PREMIUM_DEFAULT, calcSheets, checkFormula, survivorTables, computeByPayMethod, computeSavings, computeSpec, PAY_METHODS, SAVINGS_SCENARIOS, SUM_ASSURED_DEFAULT, type CalcContract, type CalcResult, type CalcSheets, type SavingsResult } from "@/lib/methoddoc/calc";
import { savingsTerm, savingsTerms } from "@/lib/methoddoc/savings";
import { subSup } from "@/lib/methoddoc/render";
import { coverFields, coverTerms, endAgeLabel, MAIN_UNIT, RATE_ROLE_LABEL, unitNames, WHOLE_LIFE_AGE, yearTerm, yearTerms, type AfterSpec, type BenefitSpec, type ComboSpec, type FormulaSpec, type MethodSpec, type RateRole, type Sex } from "@/lib/methoddoc/spec";
import { EXPENSE_PRESET } from "@/lib/samples";
import { newRateId } from "@/lib/sheet";
import { SECTION_OF } from "@/lib/snippets";
import { formulaHtml } from "./DocPreview";
import FormulaPalette from "./FormulaPalette";
import { Hint } from "./Tip";

/**
 * 조건 입력 화면 — YAML 을 몰라도 칸을 채워 조건을 만든다.
 * 카드마다 단계 코드(M01 상품 기본정보 … M06 사업비)가 있다.
 *
 * 따로 상태를 두지 않는다: 칸은 조건 파일(YAML)에서 읽고, 고치면 editYaml 로 그 칸만 파일에 쓴다.
 * 그래서 YAML 탭과 늘 같고, 사용자가 적은 주석·순서가 남는다. 칸의 경로(pathKey)는 산출방법서 블록 경로와 같아
 * 칸을 고르면 오른쪽에서 그 조건이 만든 곳이, 오른쪽을 고르면 여기서 그 칸이 표시된다.
 *
 * 카드 순서는 산출 순서다 — 기초율(M01·M03·M04) → 집단 l·l′(M05) → 보장(B01) → 보험료 현가(K01) →
 * 보험금 현가(K02) → 사업비(M06) → 보험료(K03) → 준비금·환급금(M07) → 따로 적는 식(M08).
 * K01·K02·K03·M05 카드는 **그 단계의 식을 그대로 보여 주고 고칠 수 있다** — 고친 식은 산출방법서에 실리고
 * 계산(calc.ts)에도 그대로 쓰인다. 한 번에 한 카드만 펼쳐 지금 보는 단계에 집중한다.
 */

type Obj = Record<string, unknown>;
type Status = "done" | "editing" | "error" | "optional";
interface CardDef {
  id: string; code: string; title: string; paths: string[]; status: Status; summary: string[]; help: string; message?: string; body: ReactNode; dirty?: boolean;
  /** 이 카드가 고치는 조건(바뀜 표시·오른쪽에서 고른 칸의 카드 펼치기). 없으면 paths. paths 는 열 때 산출방법서에서 비출 자리다 */
  owns?: string[];
  /** 카드를 열 때 산출방법서에서 비출 중심 자리 — 없으면 paths. 나머지(paths)는 카드 안의 그 칸·식을 고를 때 비친다 */
  focus?: string[];
  /** 이 카드에 식이 있다 — 머리에 [수식 보이기/숨기기] 단추가 붙는다(기본 숨김) */
  formulas?: boolean;
}

interface Ctx {
  get(p: YamlPath): unknown;
  set(p: YamlPath, v: unknown): void;
  edit(e: YamlEdit[]): void;
  /** 그 칸에 사용자가 단 YAML 주석(불러온 문서면 원문 위치·확신도) */
  note(p: YamlPath): string | undefined;
  err(key: string): string | undefined;
  select(key: string | string[]): void;
  /** 산출방법서의 식 한 덩이를 고친다(조건의 formulas 로) · 되돌린다 */
  setFormula(f: FormulaSpec, text: string): void;
  resetFormula(f: FormulaSpec): void;
  /** 기본 위험률 모음 창 — 위험률 더하기의 기본 */
  library?: () => void;
}
const FormCtx = createContext<Ctx | null>(null);
const useForm = () => useContext(FormCtx)!;

// ── 표기 ────────────────────────────────────────────────────────────────────
const getIn = (o: unknown, p: YamlPath): unknown => p.reduce<unknown>((a, k) => (a && typeof a === "object" ? (a as Record<string | number, unknown>)[k] : undefined), o);
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? (x as Obj) : {})) : []);
const str = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const num = (v: unknown) => { const x = typeof v === "number" ? v : Number(str(v).replace(/[,\s원세년일]/g, "")); return str(v) !== "" && Number.isFinite(x) ? x : undefined; };
/** 숫자 칸: 깔끔한 수는 수로, 아니면 적은 글자 그대로("1,000" 도 조건 파일이 읽는다) — 입력 중 "0." 이 사라지지 않게 */
const toNum = (t: string) => { const x = Number(t.trim()); return t.trim() !== "" && Number.isFinite(x) && String(x) === t.trim() ? x : t; };
export const krw = (won?: number) => {
  if (won === undefined) return "";
  if (won < 1e4) return `${won.toLocaleString("ko-KR")} 원`;
  const eok = Math.floor(won / 1e8), man = Math.round((won % 1e8) / 1e4);
  return `${eok ? `${eok}억` : ""}${man ? `${eok ? " " : ""}${man.toLocaleString("ko-KR")}만` : ""} 원`;
};
const BEN_ROLES: [string, string, string][] = [
  ["incidence", "진단형 (최초발생)", "발생 시 정액 지급 후 그 담보 소멸 — 2대질병·3대질병·암 등. 대상 위험률 = 탈퇴 사유 가운데 사망이 아닌 것"],
  ["death", "사망형", "사망 시 지급(종신·정기). 탈퇴 사유 전부에 같은 보험금"],
  ["recurring", "일당형 (반복지급)", "입원 1일당 지급. 대상 위험률 자리에 연간 기대 입원일수"],
  ["other", "기타·생존형", "생존 시 지급(축하금·만기환급금) 등 — 지급 시점을 적는다"],
];
/** 보장금액 배수(가입금액 대비) · 면책·삭감 기간(일) · 면책·삭감 기간 중 지급 비율 — 실무 산출방법서의 흔한 값 */
const MULTIPLES: [number, string][] = [[0.1, "0.1배"], [0.2, "0.2배"], [0.3, "0.3배"], [0.5, "0.5배 (50%)"], [1, "1배 (가입금액)"], [1.5, "1.5배"], [2, "2배"], [3, "3배"]];
/** 보장금액 기준이 보험료일 때의 배수 — 적립형 사망보험금 "기본보험료의 500%" 등 */
const PREM_MULTIPLES: [number, string][] = [[1, "1배 (100%)"], [2, "2배"], [3, "3배"], [5, "5배 (500%)"], [10, "10배"]];
const WAIT_DAYS: [number, string][] = [[0, "없음"], [30, "30일"], [90, "90일"], [180, "180일"], [365, "1년"], [730, "2년"]];
/** 보장 표 — 삭감 기간(계약일부터)과 그 동안 지급하는 비율 */
const REDUCE_DAYS: [number, string][] = [[0, "없음"], [365, "1년"], [730, "2년"], [1095, "3년"]];
const REDUCE_PAY: [number, string][] = [[0.25, "25%"], [0.3, "30%"], [0.5, "50%"], [0.7, "70%"]];
const LIVE_RATIOS: [number, string][] = [[0.01, "1%"], [0.02, "2%"], [0.03, "3%"], [0.05, "5%"], [0.1, "10%"], [0.2, "20%"]];
/** B02 발생후 보장의 [＋ 더하기] — 필요한 것만 더하고 [빼기]로 숨긴다 */
const AFTER_SECTIONS = [["lump", "발생 시 일시금"], ["live", "발생후 생존보장 (매월 · 매년)"], ["death", "발생후 사망보장"], ["parts", "함께 묶는 급부"], ["maturity", "만기 지급"]] as const;
const MATURITY: [number, string][] = [[0.1, "0.1배"], [0.2, "0.2배"], [0.3, "0.3배 (30%)"], [0.5, "0.5배"], [1, "1배 (가입금액)"]];
/** 시산의 보험가입금액 후보 */
const SUM_ASSURED: [number, string][] = [[1e7, "1천만원"], [3e7, "3천만원"], [5e7, "5천만원"], [1e8, "1억원"], [2e8, "2억원"], [3e8, "3억원"], [5e8, "5억원"]];
interface RateItem { id: string; name: string; role: RateRole }
/** 탈퇴 위험률의 기본값: 사망 위험률 전부 + (진단형이면 그 급부 위험률) */
const autoExit = (rates: RateItem[], role: string, rateId?: string) => {
  const d = rates.filter((r) => r.role === "death").map((r) => r.id);
  const ev = rates.find((r) => r.id === rateId);
  return role === "incidence" && ev?.role === "incidence" && !d.includes(ev.id) ? [...d, ev.id] : d;
};
const suggestRate = (rates: RateItem[], role: string) =>
  role === "death" || role === "other" ? undefined : rates.find((r) => r.role === (role === "recurring" ? "recurring" : "incidence"))?.id;
const uniqueId = (base: string, taken: string[]) => { let k = 1, id = base; while (taken.includes(id)) id = `${base}${++k}`; return id; };
const won0 = (x: number) => Math.round(x).toLocaleString("ko-KR");

// ── 칸 ──────────────────────────────────────────────────────────────────────
type Kind = "text" | "num" | "pct" | "area" | "formula";
function F({ p, label, kind = "text", unit, hint, wide, dl, placeholder, bare, keepEmpty }: {
  p: YamlPath; label?: string; kind?: Kind; unit?: string; hint?: ReactNode; wide?: boolean; dl?: string; placeholder?: string;
  /** 표 안의 작은 칸 — 이름·설명 없이 */ bare?: boolean;
  /** 목록 칸은 비워도 지우지 않는다 */ keepEmpty?: boolean;
}) {
  const f = useForm();
  const key = pathKey(p), v = f.get(p), s = str(v);
  const bad = f.err(key) ?? (kind === "pct" && s && typeof v !== "number" && parseRate(s) === null ? "비율로 읽을 수 없습니다 — 예: 2.5%" : undefined);
  const put = (t: string) => f.set(p, t === "" && !keepEmpty ? undefined : kind === "num" ? toNum(t) : t);
  const props = {
    value: s, placeholder, title: bare ? label : undefined,
    onFocus: () => f.select(key),
    className: `inp ${bad ? "inp-bad" : ""} ${kind === "formula" ? "font-mono text-[12.5px]" : ""}`,
  };
  const input = kind === "area" || kind === "formula"
    ? <textarea rows={kind === "formula" ? 3 : 2} {...props} onChange={(e) => put(e.target.value)} />
    : <input type="text" inputMode={kind === "num" ? "decimal" : undefined} list={dl} {...props} onChange={(e) => put(e.target.value)}
        onBlur={kind === "pct" ? () => { if (/^\d+(\.\d+)?$/.test(s) && Number(s) >= 1) f.set(p, `${s}%`); } : undefined} />;
  const tall = kind === "area" || kind === "formula";
  const box = <span className={`fld-box flex items-center gap-1 ${bare ? "min-w-0" : ""}`}>{input}{unit && <span className="fld-unit">{unit}</span>}</span>;
  if (bare) return <span data-path={key} className="min-w-0">{box}</span>;
  const note = f.note(p);
  return (
    <label data-path={key} className={`fld ${wide ? "col-span-2" : ""} ${tall ? "fld-tall" : ""}`}>
      <span className="fld-label">{label}</span>
      {box}
      {bad ? <span className="fld-err">{bad}</span> : hint ? <span className="fld-hint">{hint}</span> : null}
      {note && <span className="fld-note"># {note}</span>}
    </label>
  );
}

function Sel({ p, label, options, hint, wide, onPick, bare }: { p: YamlPath; label: string; options: [string | number, string][]; hint?: ReactNode; wide?: boolean; onPick?: (v: string | number) => YamlEdit[]; /** 표 안의 작은 칸 */ bare?: boolean }) {
  const f = useForm();
  const key = pathKey(p), cur = str(f.get(p));
  const opts: [string | number, string][] = cur === "" || options.some(([o]) => String(o) === cur) ? options : [...options, [cur, `${cur} (지금 값)`]];
  const select = (
    <select className="inp fld-box" value={cur} onFocus={() => f.select(key)} title={bare ? label : undefined} aria-label={bare ? label : undefined}
      onChange={(e) => { const v = opts.find(([o]) => String(o) === e.target.value)?.[0] ?? e.target.value; if (onPick) f.edit(onPick(v)); else f.set(p, v === "" ? undefined : v); }}>
      {!options.some(([o]) => o === "") && <option value="">—</option>}
      {opts.map(([o, l]) => <option key={String(o)} value={String(o)}>{l}</option>)}
    </select>
  );
  if (bare) return <span data-path={key} className="min-w-0">{select}</span>;
  return (
    <label data-path={key} className={`fld ${wide ? "col-span-2" : ""}`}>
      <span className="fld-label">{label}</span>
      {select}
      {hint && <span className="fld-hint">{hint}</span>}
    </label>
  );
}

function Check({ p, label, onToggle }: { p: YamlPath; label: ReactNode; onToggle?: (on: boolean) => YamlEdit[] }) {
  const f = useForm();
  const key = pathKey(p);
  return (
    <label data-path={key} className="flex items-center gap-2 text-[13px]">
      <input type="checkbox" className="accent-[var(--primary)]" checked={f.get(p) === true} onFocus={() => f.select(key)}
        onChange={(e) => (onToggle ? f.edit(onToggle(e.target.checked)) : f.set(p, e.target.checked))} />
      {label}
    </label>
  );
}

const Grid = ({ children }: { children: ReactNode }) => <div className="grid grid-cols-2 gap-x-3 gap-y-2.5">{children}</div>;
const Remove = ({ onClick, title = "지우기" }: { onClick: () => void; title?: string }) => (
  <button type="button" className="sub-x" title={title} onClick={onClick}>×</button>
);
const Add = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button type="button" className="btn mt-2" onClick={onClick}>{children}</button>
);

// ── 카드 단계 아이콘 — 색연필로 칠한 원(사용자 견본 그림): 굵은 남색 테두리 · 빗금 친 연한 바탕 · 가운데 그림 · 아래 상태 점 · 위 반짝 선(펼친 카드) · 카드 사이 화살표
const STEP_TONE = ["sky", "mint", "sun", "sky", "mint", "sun"] as const;
/** 카드마다 그림 — 선은 남색(currentColor), 칠은 강조색(var(--step-fill)) */
function StepIcon({ id }: { id: string }) {
  const c = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const f = { fill: "var(--step-fill)", stroke: "currentColor", strokeWidth: 1.8, strokeLinejoin: "round" as const };
  const body: Record<string, ReactNode> = {
    M00: <><path {...f} d="M7 3h7l4 4v14H7z" /><path {...c} d="M14 3v4h4M9.5 12h6M9.5 15.5h6M9.5 9h2.5" /></>,
    M01: <><path {...f} d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z" /><path {...c} d="M8.8 12.2l2.3 2.3 4.3-4.6" /></>,
    M03: <><circle {...f} cx="12" cy="12" r="8" /><path {...c} d="M9 15l6-6" /><circle {...c} cx="9.3" cy="9.3" r="1.2" /><circle {...c} cx="14.7" cy="14.7" r="1.2" /></>,
    M04: <><rect {...f} x="4" y="4" width="16" height="16" rx="2" /><path {...c} d="M4 9h16M4 14h16M10 9v11" /></>,
    M06: <><ellipse {...f} cx="12" cy="7" rx="6" ry="2.6" /><path {...c} d="M6 7v5c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6V7M6 12v5c0 1.4 2.7 2.6 6 2.6s6-1.2 6-2.6v-5" /></>,
    C01: <><circle {...f} cx="9.3" cy="12" r="5.3" /><circle {...c} cx="14.7" cy="12" r="5.3" /></>,
    S01: <><circle {...f} cx="10" cy="8" r="3.4" /><path {...f} d="M3.8 19.5c.6-3.6 3.2-5.6 6.2-5.6 1.6 0 3 .5 4.1 1.5" /><circle {...c} cx="17" cy="17" r="3.6" /><path {...c} d="M15.4 17l1.1 1.1 2-2.2" /></>,
    B01: <><path {...f} d="M3.5 12a8.5 8.5 0 0117 0z" /><path {...c} d="M12 12v6.2a1.8 1.8 0 01-3.6 0M12 3.5V2.6" /></>,
    B02: <><rect {...f} x="5" y="3.5" width="14" height="17" rx="1.6" /><path {...c} d="M8 8.5l1.2 1.2 2-2.2M8 13.5l1.2 1.2 2-2.2M13.5 8.8H16M13.5 13.8H16M8.5 17.6H16" /></>,
    M07: <><rect {...f} x="5.5" y="3" width="13" height="18" rx="2" /><path {...c} d="M8.5 6.5h7v3h-7zM9 13h.01M12 13h.01M15 13h.01M9 16.5h.01M12 16.5h.01M15 16.5h.01" /></>,
    M08: <><path {...f} d="M4 20V10l8-5 8 5v10z" /><path {...c} d="M8 20v-6M12 20v-6M16 20v-6M3 20h18" /></>,
    M09: <><path {...f} d="M14.7 6.3a4 4 0 00-5.2 5.2l-5.3 5.3a1.6 1.6 0 002.3 2.3l5.3-5.3a4 4 0 005.2-5.2l-2.4 2.4-2.3-.5-.5-2.3z" /><circle {...c} cx="18" cy="17" r="2.2" /><path {...c} d="M18 13.6v1.2M18 19.2v1.2M14.6 17h1.2M20.2 17h1.2" /></>,
  };
  return <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">{body[id] ?? <circle {...f} cx="12" cy="12" r="6" />}</svg>;
}

// ── 카드 ────────────────────────────────────────────────────────────────────
const BADGE: Record<Status, [string, string]> = {
  done: ["완료", "bg-accent text-primary"], editing: ["입력 중", "bg-amber-100 text-amber-800"],
  error: ["오류", "bg-rose-100 text-rose-700"], optional: ["선택", "bg-muted text-muted-foreground"],
};

function Card({ c, index, open, onToggle, showF, onToggleF, onDoc }: { c: CardDef; index: number; open: boolean; onToggle: () => void; showF: boolean; onToggleF: () => void; onDoc: () => void }) {
  const [help, setHelp] = useState(false);
  const [label, tone] = BADGE[c.status];
  return (
    <section data-path={c.paths.join("|")} data-card={c.id} className={`card ${open ? "card-open" : ""}`}>
      <header className="card-head" onClick={onToggle}>
        <span className={`card-step step-${STEP_TONE[index % STEP_TONE.length]} card-step-${c.status}${index ? " card-step-flow" : ""}`} aria-label={`${index + 1}단계 · ${label}`} title={`${index + 1}단계 · ${label}`}>
          <StepIcon id={c.id} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-xs text-muted-foreground">{c.code}</span>
            <h3 className="text-[14px] font-semibold">{index + 1}. {c.title}</h3>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${tone}`}>{label}</span>
            {c.dirty && <span className="chip-changed" title="연 뒤에 바뀐 칸이 있습니다">● 바뀜</span>}
          </div>
          {!open && c.summary.some(Boolean) && (
            <div className="mt-1 flex flex-wrap gap-1">
              {c.summary.filter(Boolean).map((t, i) => <span key={i} className="chip">{t}</span>)}
            </div>
          )}
        </div>
        <div className="card-tools" onClick={(e) => e.stopPropagation()}>
          {/* 산출방법서를 다른 곳으로 옮겨 본 뒤에도 이 카드의 자리로 돌아간다 */}
          <button type="button" className="card-doc" onClick={onDoc} data-tip="오른쪽 산출방법서를 이 카드의 자리로 옮겨 비춥니다">산출방법서</button>
          {/* 식이 있는 카드만 — 기본은 숨김(값부터 보고, 필요할 때 켠다) */}
          {c.formulas && <button type="button" className={`card-fx ${showF ? "on" : ""}`} onClick={onToggleF}
            data-tip={showF ? "이 카드의 식을 감춥니다 — 값만 보고 싶을 때" : "이 카드의 식을 보입니다 — 고치기도 여기서"}>{showF ? "수식 숨기기" : "수식 보이기"}</button>}
          <button type="button" className={`card-icon card-q ${help ? "on" : ""}`} aria-expanded={help} aria-label="이 카드 설명" onClick={() => setHelp((v) => !v)} data-tip="이 카드에서 정하는 것 — 누르면 자세한 설명" data-tip-r="">?</button>
        </div>
        <button type="button" className="card-toggle" aria-expanded={open} aria-label={open ? "접기" : "펼치기"} title={open ? "접기" : "펼치기"} onClick={(e) => { e.stopPropagation(); onToggle(); }}>{open ? "︿" : "﹀"}</button>
      </header>
      {help && <div className="card-help">{c.help}</div>}
      {open && (
        <div className="card-body">
          {c.message && <p className={`mb-2 rounded px-2 py-1.5 text-xs ${c.status === "error" ? "bg-rose-50 text-rose-800" : "bg-amber-50 text-amber-800"}`}>{c.message}</p>}
          {c.body}
        </div>
      )}
    </section>
  );
}

/** 접었다 펴는 작은 묶음 — 보장 카드 안의 담보 하나, 집단 하나 */
function Fold({ title, chips, open, onToggle, tools, children }: { title: ReactNode; chips?: (string | false | undefined)[]; open: boolean; onToggle: () => void; tools?: ReactNode; children: ReactNode }) {
  return (
    <div className={`sub ${open ? "sub-open" : ""}`}>
      <div className="flex items-center gap-2">
        <button type="button" className="fold-head" aria-expanded={open} onClick={onToggle}>
          <span className="fold-mark">{open ? "︿" : "﹀"}</span>
          <span className="truncate text-[13px] font-semibold">{title}</span>
          {!open && (chips ?? []).filter(Boolean).map((t, i) => <span key={i} className="chip">{t}</span>)}
        </button>
        {tools}
      </div>
      {open && <div className="mt-2 space-y-3">{children}</div>}
    </div>
  );
}

// ── 식 한 덩이 — 보여 주고, 고치고, 되돌린다 ─────────────────────────────────
/**
 * 산출방법서에 실리는 식을 그 단계의 카드에서 그대로 고친다.
 * 고친 글은 조건의 formulas 에 같은 절·제목으로 들어가 자동 식을 덮고(withFormulas), 산출방법서와 계산에 함께 쓰인다.
 * 산출방법서(Word·한글)에서 고쳐 [조건에 반영] 해도 같은 자리에 들어온다 — 두 쪽이 한 곳을 가리킨다.
 */
function FormulaBox({ f }: { f: FormulaSpec }) {
  const fm = useForm();
  const [edit, setEdit] = useState(false);
  const key = f.key ? `formula:${f.key.replace(/:/g, ".")}` : `formulas`;
  const chk = useMemo(() => checkFormula(f), [f]);
  const hard = chk.skipped.filter((s) => s.includes("="));
  return (
    // 식 상자를 누르면 그 식만 산출방법서에서 비춘다 — 카드를 열 때는 카드의 중심(focus)만 비추고, 세부 식은 이렇게 골라 본다
    <div data-path={key} className="formula-card" onClick={() => fm.select(key)}>
      <div className="flex items-center gap-2">
        <span className="flex-1 truncate text-[12.5px] font-semibold text-[#334155]">{f.label}</span>
        {f.edited && <span className="chip-changed" title="자동 식을 사용자가 고쳤습니다">고친 식</span>}
        {hard.length > 0 && <span className="chip-warn" title={`계산에 쓸 수 없는 줄: ${hard.join(" / ")}`}>계산 제외</span>}
        <button type="button" className="pane-tool" onClick={() => { setEdit((v) => !v); fm.select(key); }}>{edit ? "닫기" : "식 고치기"}</button>
        {f.edited && <button type="button" className="pane-tool" onClick={() => { fm.resetFormula(f); setEdit(false); }} title="자동으로 만든 식으로 되돌립니다">되돌리기</button>}
      </div>
      {edit ? (
        <>
          <textarea className="inp mt-1.5 font-mono text-[12.5px]" rows={Math.min(14, f.text.split("\n").length + 2)} value={f.text}
            onFocus={() => fm.select(key)} onChange={(e) => fm.setFormula(f, e.target.value)} />
          <p className="fld-hint mt-1">
            한 줄에 식 하나. 설명 줄은 그 위에 적습니다(= 가 없는 줄은 계산에 쓰지 않습니다). 첨자는 <code>l_{"{x+t}"}</code>·<code>v^t</code>,
            합은 <code>Σ_{"{u≥t}"}</code>, 조건은 <code>if( t = 0, a, b )</code> 로 적으면 계산까지 반영됩니다.
          </p>
          {hard.length > 0 && <p className="fld-err mt-1">계산에 쓸 수 없는 줄: {hard.join(" / ")}</p>}
        </>
      ) : (
        <div className="mt-1 space-y-0.5 font-mono text-[11.5px] leading-5 text-[#475569]">
          {f.text.split("\n").filter(Boolean).map((l, i) => (
            <div key={i} className={l.includes("=") ? "" : "text-muted-foreground"} dangerouslySetInnerHTML={{ __html: subSup(l) }} />
          ))}
        </div>
      )}
      {f.note && !edit && <p className="fld-hint mt-1">※ {f.note}</p>}
    </div>
  );
}

/** 그 카드가 맡은 식들. show 를 끄면 감춘다(머리의 [수식] 단추) */
function Formulas({ items, hint, show = true }: { items: FormulaSpec[]; hint?: ReactNode; show?: boolean }) {
  if (!items.length || !show) return null;
  return (
    <div className="space-y-2">
      {hint && <p className="fld-hint">{hint}</p>}
      {items.map((f) => <FormulaBox key={f.key ?? f.label} f={f} />)}
    </div>
  );
}

// ── 카드 본문 ────────────────────────────────────────────────────────────────
const PAY_FREQS = ["월납", "2개월납", "3개월납", "6개월납", "연납", "일시납"];
/** M00 문서 정보 — 회사·판·작성일·비고. 산출방법서 본문의 계산과 무관한 정보라 따로 둔다(적으면 개요 표에 함께 실린다) */
function DocInfoBody() {
  return (
    <Grid>
      <F p={["meta", "insurer"]} label="회사" />
      <F p={["meta", "version"]} label="판" />
      <F p={["meta", "date"]} label="작성일" placeholder="비우면 싣지 않음" />
      <F p={["meta", "note"]} label="비고" kind="area" wide />
    </Grid>
  );
}

/** 보험기간 글 → 만기 나이(종신 110). 못 읽으면 undefined */
export const termAgeOf = (t: unknown): number | undefined => {
  const s = str(t);
  if (/종신/.test(s)) return WHOLE_LIFE_AGE;
  const m = /(\d+)\s*세/.exec(s);
  return m ? Number(m[1]) : undefined;
};
/** 가입 조건 행의 계약 단위 — 구분이 비었거나 "주계약…" 이면 주계약, 아니면 그 이름의 특약 */
const termUnitOf = (label: unknown) => { const s = str(label).trim(); return !s || s.startsWith(MAIN_UNIT) ? MAIN_UNIT : s; };
const TERM_OPTIONS: [string, string][] = [["110세만기", "종신 (110세만기)"], ["100세만기", "100세만기"], ["90세만기", "90세만기"], ["80세만기", "80세만기"], ["70세만기", "70세만기"], ["60세만기", "60세만기"]];

/**
 * M01 상품 기본정보 — 산출방법서 개요와 같은 차례: 상품명 · 종류 → 가입 조건(보험의 종류 · 보험종목 · 납입주기 · 가입금액 한도 · 갱신)
 * → 보험기간 · 납입기간 · 가입나이 표. 보험기간은 여기서만 정한다 — 바꾸면 그 계약 단위(구분) 담보의 보험기간이 함께 바뀌고
 * 맨 위 [산출 조건] 이 그 값을 보인다(보장 카드에는 보험기간 칸이 없다).
 */
function ProductBody() {
  const f = useForm();
  const terms = list(f.get(["product", "terms"]));
  const bens = list(f.get(["benefits"]));
  const freqs = ((f.get(["product", "payFreqs"]) as unknown[] | undefined) ?? []).map(String);
  const types = (f.get(["product", "types"]) as unknown[] | undefined) ?? [];
  const female = terms.some((r) => str(r.ageF));
  const setFreq = (x: string, on: boolean) => {
    const next = [...PAY_FREQS.filter((k) => (k === x ? on : freqs.includes(k))), ...freqs.filter((k) => !PAY_FREQS.includes(k))];
    f.set(["product", "payFreqs"], next.length ? next : undefined);
  };
  /** 보험기간을 바꾸면 그 단위 담보 가운데 옛 만기 나이였던 것의 보험기간도 바꾼다 — 산출방법서 담보 표·계산이 따라온다 */
  const pickTerm = (i: number, v: string | number): YamlEdit[] => {
    const old = termAgeOf(terms[i]?.term), age = termAgeOf(v), u = termUnitOf(terms[i]?.label);
    const sync = age === undefined ? [] : bens.flatMap((x, k) => ((str(x.unit).trim() || MAIN_UNIT) === u && (old === undefined || num(x.endAge) === old) ? [{ path: ["benefits", k, "endAge"] as YamlPath, value: age }] : []));
    return [{ path: ["product", "terms", i, "term"], value: v }, ...sync];
  };
  return (
    <div className="space-y-3">
      <Grid>
        <F p={["meta", "productName"]} label="상품명" wide placeholder="예: 2대질병 진단보험" />
        <F p={["meta", "kind"]} label="종류" dl="dl-kind" placeholder="표준형(완전 환급)" />
        {/* 상품 형태 — 카드는 같고(표준 산출방법서), 적립형이면 이율·사업비·보험료·준비금 카드 안에 적립형의 칸이 더해진다 */}
        <label className="fld" data-path="savings">
          <span className="fld-label">상품 형태</span>
          <span className="fld-box">
            <select className="inp" aria-label="상품 형태" value={f.get(["savings"]) ? "savings" : "protection"} onFocus={() => f.select("savings")}
              onChange={(e) => f.edit([{ path: ["savings"], value: e.target.value === "savings" ? SAVINGS_PRESET : undefined }])}>
              <option value="protection">보장성 (보험료를 계산)</option>
              <option value="savings">적립형 — 공시이율 (보험료가 정해짐)</option>
            </select>
          </span>
        </label>
      </Grid>
      <div data-path="product" className="sub space-y-3">
        <p className="sub-title">가입 조건 <span>산출방법서 개요의 가입 조건 표와 같은 차례입니다.</span></p>
        <Grid>
          <F p={["product", "category"]} label="보험의 종류" dl="dl-category" placeholder="예: 생명보험 / 종신" />
        </Grid>
        <div data-path="product.types">
          <p className="fld-label">보험종목</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {types.map((_, i) => (
              <span key={i} className="flex w-52 items-center gap-0.5">
                <F p={["product", "types", i]} label="보험종목" bare keepEmpty placeholder="예: 1종(무해지환급형)" />
                <Remove onClick={() => f.edit([{ path: ["product", "types", i] }])} />
              </span>
            ))}
            <button type="button" className="btn" onClick={() => f.edit([{ path: ["product", "types"], add: true, value: "" }])}>＋ 종목</button>
          </div>
        </div>
        <div data-path="product.payFreqs">
          <p className="fld-label">보험료 납입주기</p>
          <div className="mt-1 flex flex-wrap gap-2">
            {PAY_FREQS.map((x) => (
              <label key={x} className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs">
                <input type="checkbox" className="accent-[var(--primary)]" checked={freqs.includes(x)} onFocus={() => f.select("product.payFreqs")} onChange={(e) => setFreq(x, e.target.checked)} />
                {x}
              </label>
            ))}
          </div>
        </div>
        <Grid>
          <F p={["product", "sumLimit"]} label="보험가입금액 한도" wide placeholder="예: 1천만원 ~ 10억원" />
          <F p={["product", "renewal"]} label="갱신" dl="dl-renewal" placeholder="예: 비갱신형" />
        </Grid>
        <div data-path="product.terms">
          <p className="fld-label">보험기간 · 보험료 납입기간 · 가입나이 <span className="font-normal text-muted-foreground">— 보험기간은 구분(주계약 · 특약 이름)마다 그 담보의 보험기간이 됩니다</span></p>
          <div className="term-grid mt-1 text-[11px] text-muted-foreground"><span>구분</span><span>보험기간</span><span>납입기간</span><span>{female ? "가입나이(남)" : "가입나이"}</span><span>가입나이(여)</span><span /></div>
          {terms.map((_, i) => (
            <div key={i} data-path={`product.terms[${i}]`} className="term-grid mt-1">
              <F p={["product", "terms", i, "label"]} label="구분" bare placeholder="(전체)" />
              <Sel p={["product", "terms", i, "term"]} label="보험기간" bare
                options={TERM_OPTIONS} onPick={(v) => pickTerm(i, v)} />
              <F p={["product", "terms", i, "pay"]} label="납입기간" bare dl="dl-paylist" placeholder="10·20년납" />
              <F p={["product", "terms", i, "age"]} label="가입나이" bare dl="dl-agerange" placeholder="만15세 ~ 60세" />
              <F p={["product", "terms", i, "ageF"]} label="가입나이(여)" bare dl="dl-agerange" placeholder="(남자와 같음)" />
              <Remove onClick={() => f.edit([{ path: ["product", "terms", i] }])} />
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            <Add onClick={() => f.edit([{ path: ["product", "terms"], add: true, value: { term: "", pay: "", age: "" } }])}>＋ 행</Add>
          </div>
          <p className="fld-hint mt-1">사업방법서의 판매 범위 표처럼 적습니다 — 예: 80세만기 · 10·15·20년납 · 만15세 ~ (80-납입기간)세. 구분은 담보·종목마다 다를 때만, 여자 칸은 남자와 다를 때만.</p>
        </div>
      </div>
    </div>
  );
}

function BasisBody() {
  const f = useForm();
  const lapse = list(f.get(["basis", "lapse"]));
  const on = lapse.length > 0;
  return (
    <div className="space-y-3">
      <Grid>
        <F p={["basis", "interest"]} label="적용이율 i" kind="pct" hint="예정이율 — 예: 2.5%" />
        <F p={["basis", "standardInterest"]} label="표준이율" kind="pct" hint="표준책임준비금·해약공제 기준" />
        <F p={["basis", "minGuaranteed"]} label="최저보증이율" kind="pct" />
        <F p={["basis", "averagePublished"]} label="평균공시이율" kind="pct" />
      </Grid>
      <div data-path="basis.lapse" className="space-y-2">
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" className="accent-[var(--primary)]" checked={on} onFocus={() => f.select("basis.lapse")}
            onChange={(e) => f.edit(e.target.checked
              ? [{ path: ["basis", "lapse"], value: [{ label: "저해지환급형", rate: "3%", duringPayOnly: true }] }, { path: ["basis", "lowRatio"], value: "70%" }]
              : [{ path: ["basis", "lapse"] }, { path: ["basis", "lowRatio"] }])} />
          저해지·무해지환급형 (적용해지율)
        </label>
        {on && (
          <>
            {lapse.map((_, i) => (
              <div key={i} data-path={`basis.lapse[${i}]`} className="sub grid grid-cols-[1fr_7rem_auto_auto] items-center gap-2">
                <F p={["basis", "lapse", i, "label"]} label="구분" bare placeholder="구분 (예: 무해지환급형)" />
                <F p={["basis", "lapse", i, "rate"]} label="적용해지율" kind="pct" bare placeholder="3%" />
                <Check p={["basis", "lapse", i, "duringPayOnly"]} label="납입기간 중만" />
                <Remove onClick={() => f.edit([{ path: ["basis", "lapse", i] }])} />
              </div>
            ))}
            <Grid>
              <F p={["basis", "lowRatio"]} label="환급률 (0% = 무해지)" kind="pct" hint="납입기간 중 해지환급금 = 표준형 × 환급률" />
            </Grid>
            <Add onClick={() => f.edit([{ path: ["basis", "lapse"], add: true, value: { label: "", rate: "3%", duringPayOnly: true } }])}>＋ 해지율 행</Add>
          </>
        )}
      </div>
    </div>
  );
}


// ── 적립형(공시이율형 저축보험) 카드 ─────────────────────────────────────────
/** 적립형 M03 — 보장부분 확정이율 · 공시이율(예시) · 평균공시이율 · 최저보증이율(경과기간 구간) */
function SavingsRateBody() {
  const f = useForm();
  const tiers = list(f.get(["savings", "guarantee"]));
  return (
    <div className="space-y-3">
      <Grid>
        <F p={["basis", "interest"]} label="보장부분 확정이율 i" kind="pct" hint="위험보험료(사망보험금 중 기본보험료 배수 부분)의 할인" />
        <F p={["savings", "credited"]} label="공시이율 (예시)" kind="pct" hint="매월 회사가 정한다 — 적용이율 j = max(공시이율, 최저보증이율)" />
        <F p={["basis", "averagePublished"]} label="평균공시이율" kind="pct" hint="적립액 예시의 둘째" />
      </Grid>
      <div data-path="savings.guarantee" className="space-y-2">
        <span className="fld-label">최저보증이율 — 경과기간 구간</span>
        {tiers.map((_, i) => (
          <div key={i} data-path={`savings.guarantee[${i}]`} className="sub grid grid-cols-[auto_6rem_auto_7rem_auto] items-center gap-2 text-[13px]">
            <span>경과</span><F p={["savings", "guarantee", i, "from"]} label="경과 년" kind="num" bare /><span>년부터</span>
            <F p={["savings", "guarantee", i, "rate"]} label="최저보증이율" kind="pct" bare />
            {i > 0 ? <Remove onClick={() => f.edit([{ path: ["savings", "guarantee", i] }])} /> : <span />}
          </div>
        ))}
        <Add onClick={() => f.edit([{ path: ["savings", "guarantee"], add: true, value: { from: (num(tiers[tiers.length - 1]?.from) ?? 0) + 5, rate: "0.5%" } }])}>＋ 구간</Add>
      </div>
    </div>
  );
}

/** 적립형으로 바꿀 때 넣는 적립 조건 — 샘플 저축보험과 같은 값(공시이율 · 최저보증 구간 · 만기 최저보증 · α 기간 · 해약공제) */
const SAVINGS_PRESET = { credited: "2.27%", guarantee: [{ from: 0, rate: "1.25%" }, { from: 5, rate: "1%" }, { from: 10, rate: "0.5%" }], maturityFloor: "100.1%", alphaYears: 7, deductRatio: "20%", deductYears: 7 };

/** 적립형 M08 — 만기 최저보증 · 해약공제 (사망보험금은 B02 보장 — 기준 "기본보험료"의 배수) */
function SavingsTermsBody() {
  return (
    <Grid>
      <F p={["savings", "maturityFloor"]} label="만기환급금 최저보증" kind="pct" hint="납입보험료 대비 — 100.1%" />
      <F p={["savings", "deductRatio"]} label="해약공제 — 기본보험료 대비" kind="pct" />
      <F p={["savings", "deductYears"]} label="해약공제 기간" kind="num" unit="년" hint="매년 균등하게 줄인다" />
    </Grid>
  );
}

/** 적립형 M07 산출 결과 — 보장부분 순보험료 P → 위험보험료 · 적립보험료(첫해) */
function SavingsPremiumPanel({ res, calc, onSheet }: { res?: SavingsResult; calc: CalcResult; onSheet: () => void }) {
  if (!res) return null;
  const b = calc.benefits[0];
  return (
    <div className="calc-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-[#334155]">산출 결과 — 기본보험료 월 {won0(res.basePremium)}원 · {res.n}년 (전기납 월납)</span>
        <button type="button" className="btn ml-auto" onClick={onSheet} title="한 해 한 줄의 표로 계산 과정을 봅니다">＝ 적립액 계산</button>
      </div>
      {b?.error && <p className="mt-1 text-[11.5px] text-rose-700">식으로 계산할 수 없습니다 — {b.error}</p>}
      <table className="calc-table mt-1.5">
        <tbody>
          {b && <tr><td>{b.name} — 보험금의 현가 PVB · 납입기수 N* (보장금액 1원당)</td><td className="num">{b.pvb.toFixed(6)} · {b.nStar.toFixed(2)}</td></tr>}
          {b && <tr><td>보장부분 순보험료 P = PVB / N* (보장금액 1원당, 월)</td><td className="num">{b.net.toFixed(8)}</td></tr>}
          <tr><td>위험보험료 P^위험 (월)</td><td className="num">{won0(res.risk)}원</td></tr>
          <tr><td>적립보험료 P^적립 (첫해, 월)</td><td className="num">{won0(res.accum)}원</td></tr>
        </tbody>
      </table>
    </div>
  );
}

/** 적립형 산출 결과 — 공시이율 예시 셋의 해마다 환급률(납입누계 · 적립액 · 환급금은 첫 예시) */
function SavingsPanel({ results, onSheet }: { results: SavingsResult[]; onSheet: () => void }) {
  const base = results[0];
  if (!base) return null;
  const ts = base.rows.filter((r) => r.t > 0 && ([1, 2, 3, 5, 7, 10, 15, 20].includes(r.t) || r.t === base.n)).map((r) => r.t);
  return (
    <div className="calc-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-[#334155]">산출 결과 — 기본보험료 월 {won0(base.basePremium)}원 · {base.n}년</span>
        <button type="button" className="btn ml-auto" onClick={onSheet} title="한 해 한 줄의 표로 계산 과정을 봅니다">＝ 적립액 계산</button>
      </div>
      {results.some((r) => r.error) && <p className="mt-1 text-[11.5px] text-rose-700">식으로 계산할 수 없습니다 — {results.find((r) => r.error)!.error}</p>}
      {base.missingRates.length > 0 && <p className="mt-1 text-[11.5px] text-amber-700">값 표가 없어 0 으로 둔 위험률: {base.missingRates.join(", ")}</p>}
      <table className="calc-table mt-1.5">
        <thead><tr><th>경과</th><th>납입보험료</th><th>계약자적립액</th><th>환급금</th>{results.map((r) => <th key={r.scenario}>환급률 — {r.label}{r.scenario === "guarantee" ? "" : ` ${(r.rate * 100).toFixed(2)}%`}</th>)}</tr></thead>
        <tbody>
          {ts.map((t) => (
            <tr key={t}>
              <td>{t}년{t === base.n ? " (만기)" : ""}</td>
              <td className="num">{won0(base.rows[t].paid)}</td><td className="num">{won0(base.rows[t].av)}</td><td className="num">{won0(base.rows[t].w)}</td>
              {results.map((r) => <td key={r.scenario} className="num">{r.rows[t] ? `${(r.rows[t].ratio * 100).toFixed(1)}%` : "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="fld-hint mt-1">공시이율 예시는 그 이율을 계약기간 내내 그대로 쓴 것입니다. 최저보증이율은 공시이율이 그보다 낮을 때의 하한입니다. 사망보험금 = 기본보험료 × 배수 + 계약자적립액.</p>
    </div>
  );
}

/** M04 기호(위험률 id) 칸 — 고친 뒤 칸을 떠나거나 Enter 를 누를 때 한 번에 바꾼다(글자마다 바꾸면 참조가 중간 이름으로 흩어진다) */
function RateIdInput({ id, onRename, onFocus }: { id: string; onRename: (v: string) => void; onFocus: () => void }) {
  const [v, setV] = useState(id);
  const [was, setWas] = useState(id);
  if (was !== id) { setWas(id); setV(id); }
  return (
    <input className="inp font-mono" value={v} aria-label={`위험률 기호 ${id}`} title="식에 쓰는 위험률 기호 — 영문자로 시작하는 영문·숫자(q · rc · r80). 바꾸면 담보·유지자·합성의 참조와 위험률 표의 잇기가 함께 바뀝니다"
      onFocus={onFocus} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v.trim() !== id) onRename(v); }}
      onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setV(id); e.currentTarget.blur(); } }} />
  );
}

/** 위험률의 출처(값 표) 고르기 — 기본 위험률 모음의 항목 또는 위험률 표 창의 열(이름) */
export interface RateSource { key: string; label: string; group: string }

/**
 * M04 위험률 — 산출방법서 가.(2) 예정위험률 표와 같은 칸(위험률 · 기호 · 유형 · 근거·출처)을 모두 여기서 고친다.
 * 오른쪽 "위험률 표" 콤보가 이 위험률을 위험률 표의 어느 열(남·여)에 잇는지 정한다 — 값은 늘 위험률 표에서 온다.
 * 새로 필요한 위험률은 [＋ 위험률] 로 더하면 위험률 표에 그 열이 생긴다(기본 위험률 모음에서 따로 가져오지 않는다 — 사용자 요청 2026-10-06).
 */
function RatesBody({ rates, used, tableNote, sources, sourceOf, onSource, onRename, onImport, onProcess }: {
  rates: RateItem[]; used: (id: string) => string[]; tableNote: (id: string) => string | undefined;
  sources: RateSource[]; sourceOf: (id: string) => string | undefined; onSource: (rateId: string, key: string) => void; onRename: (from: string, to: string) => void; onImport: () => void; onProcess: () => void;
}) {
  const f = useForm();
  const remove = (i: number) => {
    const who = used(rates[i].id);
    if (who.length && !window.confirm(`${who.join(", ")} 담보가 이 위험률을 씁니다. 지울까요?`)) return;
    f.edit([{ path: ["rates", i] }]);
  };
  const add = () => {
    const taken = rates.map((r) => r.id);
    const id = newRateId("incidence", taken);
    // 조건에 더하면 위험률 표에 그 이름의 빈 열이 생긴다(Studio onEdit) — 값은 표에 붙여넣는다
    f.edit([{ path: ["rates"], add: true, value: { id, name: "새 위험률", role: "incidence", source: "경험생명표(가상) 새 위험률" } }]);
  };
  return (
    <div className="space-y-2">
      <div className="rate-table">
        <div className="rate-row rate-head"><span>위험률</span><span>기호</span><span>유형</span><span>근거·출처</span><span>위험률 표 (연결)</span><span /></div>
        {rates.map((r, i) => {
          const cur = sourceOf(r.id) ?? "";
          const note = tableNote(r.id)?.replace(/^표: /, "");
          return (
            <div key={i} data-path={`rates[${i}]`} className="rate-row">
              <F p={["rates", i, "name"]} label="위험률 이름" bare placeholder="위험률 이름" />
              <RateIdInput id={r.id} onRename={(v) => onRename(r.id, v)} onFocus={() => f.select([`rates[${i}]`, `rate:${r.id}`])} />
              <Sel p={["rates", i, "role"]} label="유형" bare options={Object.entries(RATE_ROLE_LABEL)} />
              <F p={["rates", i, "source"]} label="근거·출처" bare placeholder="경험생명표(가상) …" />
              <span data-path={`rates[${i}]`} className="min-w-0">
                <select className="inp w-full" value={cur} aria-label={`${r.name} 위험률 표 열`} onFocus={() => f.select([`rates[${i}]`, `rate:${r.id}`])}
                  onChange={(e) => { if (e.target.value) onSource(r.id, e.target.value); }}>
                  {!cur && <option value="">열 고르기 …</option>}
                  {sources.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                  <option value="new">＋ 위험률 표에 새 열 ({r.name})</option>
                </select>
                <span className={`block truncate text-[11px] ${note ? "text-primary" : "text-rose-700"}`} title={note}>{note ?? "값 표 없음"}</span>
              </span>
              <Remove onClick={() => remove(i)} />
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary" onClick={add} title="새 위험률을 조건에 더하고 위험률 표에 그 열을 만듭니다 — 이름·기호·유형·근거를 고치고 값을 표에 붙여넣으세요">＋ 위험률</button>
        <button type="button" className="btn" onClick={onImport} title="다른 위험률 — 스프레드시트를 띄워 값과 함께 불러옵니다">＋ 스프레드시트에서 불러오기</button>
        <button type="button" className="btn" onClick={onProcess} title="있는 위험률을 합치거나 곱해 새 위험률을 만듭니다">위험률 가공</button>
      </div>
    </div>
  );
}


/** 계산 결과 칸 — 소수 자리 고정 */
const nf = (v: number, d: number) => (Number.isFinite(v) ? v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—");

/** 유지자 카드에서 고치는 일 — 유지자가 조건에 없으면(옛 조건) 먼저 지금 모양 그대로 적은 뒤 고친다 */
type SurvivorRow = { id: string; name?: string; unit?: string; exitRateIds: string[]; payFor?: string[] };
/** 합성 표시 — "Q(1) 사망·80% 이상 장해 결합" */
const SUP: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹", "(": "⁽", ")": "⁾" };
/** 기호를 콤보 글자로 — "r^{(1)}" → "r⁽¹⁾ₓ", "q" → "qₓ" (option 에는 첨자 태그를 쓸 수 없다) */
const symText = (sym: string) => `${sym.replace(/\^\{([^}]*)\}/g, (_, x: string) => [...x].map((ch) => SUP[ch] ?? ch).join(""))}ₓ`;
/** 위험률 표시 — 기호 앞, 이름은 괄호: "qₓ(사망률)" */
const rateLabel = (spec: MethodSpec, r: { id: string; name: string }) => { const sym = rateSymbols(spec).get(r.id); return sym ? `${symText(sym)}(${r.name})` : r.name; };
/** 합성 표시 — "Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)" */
const comboName = (c: ComboModel) => `${symText(c.sym)}(${c.label})`;

interface ComboOps {
  rates: (id: string, ids: string[]) => void;
  name: (id: string, v: string) => void;
  add: () => void;
  remove: (id: string) => void;
}

/**
 * C01 위험률 합성 — 산출방법서 "나. 기호의 정의" 아래 위험률 합성 표와 같다: 합성마다 기호(Q^{(j)} · R^{(j)}) · 이름 · 묶는 위험률.
 * 질병끼리는 곱, 사망과는 겹치는 부분 절반. 유지자의 대상 위험률 · 보험금의 대상 위험률이 이 합성을 콤보로 가져다 쓴다.
 * 위험률을 바꾸면 그 합성을 쓰는 유지자도 함께 바뀐다.
 */
function CombosBody({ combos, rates, users, ops }: { combos: ComboModel[]; rates: RateItem[]; users: (c: ComboModel) => string[]; ops: ComboOps }) {
  const f = useForm();
  return (
    <div className="space-y-3">
      {combos.map((c) => {
        const ids = c.rates.map((r) => r.id), key = `combo:${c.id}`, who = users(c);
        return (
          <div key={c.id} data-path={key} className="sub space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <b className="chip" dangerouslySetInnerHTML={{ __html: subSup(`${c.sym}_x`) }} />
              <input className="inp min-w-0 flex-1" value={c.index >= 0 ? str(f.get(["combos", c.index, "name"])) : ""} placeholder={c.label} aria-label={`위험률 합성 (${c.j}) 이름`}
                onFocus={() => f.select([key])} onChange={(e) => ops.name(c.id, e.target.value)} />
              <Remove title="위험률 합성 지우기" onClick={() => ops.remove(c.id)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">묶는 위험률</span>
              {rates.filter((r) => r.role !== "lapse").map((r) => (
                <label key={r.id} className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-xs">
                  <input type="checkbox" className="accent-[var(--primary)]" checked={ids.includes(r.id)} onFocus={() => f.select([key, `rate:${r.id}`])}
                    onChange={(e) => ops.rates(c.id, rates.map((x) => x.id).filter((x) => (x === r.id ? e.target.checked : ids.includes(x))))} />
                  {r.name}
                </label>
              ))}
            </div>
            <div className="ml-1 font-mono text-[11.5px] leading-5 text-[#475569]">{c.rows.map((r) => <div key={r.sym} dangerouslySetInnerHTML={{ __html: subSup(r.line) }} />)}</div>
            <p className="fld-hint">{ids.length < 2 ? "위험률을 둘 이상 고르세요" : who.length ? `${who.join(" · ")} 이(가) 쓴다` : "쓰는 곳 없음 — 유지자의 대상 위험률이나 보험금의 대상 위험률에서 고르세요"}</p>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2"><button type="button" className="btn" onClick={ops.add} title="새 위험률 합성 — 묶을 위험률을 고른 뒤 유지자·보험금에서 가져다 씁니다">＋ 위험률 합성</button></div>
    </div>
  );
}

interface SurvivorOps {
  exits: (sid: string, ids: string[]) => void;
  pay: (sid: string, on: boolean) => void;
  name: (sid: string, v: string) => void;
  add: () => void;
  remove: (sid: string) => void;
}

/**
 * S01 유지자 — 산출방법서 "다. 유지자" 와 같다: 유지자마다 lx(k) · Dx · Nx (유지자수·납입자수를 나누지 않는다).
 * 탈퇴 위험률을 고르면 그 lx 를 대상자수로 쓰는 보험금이 함께 바뀐다. [납입] = 지금 계약 단위의 보험료 납입기수(N*)에 쓰는 유지자(단위마다 하나, 문서에서 D′ · N′).
 * 산출 결과(lx · Dx · Nx)는 유지자마다 접어 두고, 펼치면 연령마다 본다.
 */
function SurvivorsBody({ survs, names, unit, rates, combos, spec, formulas, show, tables, ops, onCombos }: {
  survs: SurvivorModel[]; names: Record<string, string>; unit: string; rates: RateItem[]; combos: ComboModel[]; spec: MethodSpec; formulas: FormulaSpec[]; show: boolean;
  tables: ReturnType<typeof survivorTables> | null; ops: SurvivorOps; onCombos: () => void;
}) {
  const f = useForm();
  return (
    <div className="space-y-3">
      {survs.map((sv) => {
        const ids = sv.exits.map((r) => r.id), key = `formula:surv.${sv.id}`;
        const pick = ids.length > 1 ? (sv.combo ? `combo:${sv.combo.combo.id}` : "") : ids[0] ?? "";
        const tab = tables?.find((x) => x.id === sv.id);
        return (
          <div key={sv.id} data-path={key} className="sub space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <b className="chip">lx({sv.k})</b>
              <input className="inp min-w-0 flex-1" value={names[sv.id] ?? ""} placeholder={sv.label} aria-label={`lx(${sv.k}) 이름`}
                onFocus={() => f.select([key])} onChange={(e) => ops.name(sv.id, e.target.value)} />
              <label className="flex items-center gap-1 text-xs" title={`[납입] — ${unit} 의 보험료 납입기수(N*)를 이 유지자로 냅니다(단위마다 하나 · 문서에서 D′ · N′)`}>
                <input type="checkbox" className="accent-[var(--primary)]" checked={sv.payUnits.includes(unit)} onFocus={() => f.select([key])} onChange={(e) => ops.pay(sv.id, e.target.checked)} />
                납입(N*)
              </label>
              <Remove title="유지자 지우기" onClick={() => ops.remove(sv.id)} />
            </div>
            {/* 대상 위험률 — M04 위험률 하나, 또는 C01 위험률 합성(여럿을 묶은 것은 거기서 만든다) */}
            <label className="fld">
              <span className="fld-label" title="산출방법서 유지자 표의 대상 위험률 — 위험률 하나는 그대로, 여럿을 묶은 것은 위험률 합성(C01)의 기호">대상 위험률</span>
              <select className="inp fld-box" value={pick} aria-label={`lx(${sv.k}) 대상 위험률`} onFocus={() => f.select([key])}
                onChange={(e) => { const v = e.target.value; ops.exits(sv.id, v.startsWith("combo:") ? combos.find((c) => `combo:${c.id}` === v)?.rates.map((r) => r.id) ?? [] : v ? [v] : []); }}>
                <option value="">없음 (탈퇴 사유 없음)</option>
                <optgroup label="위험률 (M04)">{rates.filter((r) => r.role !== "lapse").map((r) => <option key={r.id} value={r.id}>{rateLabel(spec, r)}</option>)}</optgroup>
                {combos.length > 0 && <optgroup label="위험률 합성 (C01)">{combos.map((c) => <option key={c.id} value={`combo:${c.id}`}>{comboName(c)}</option>)}</optgroup>}
              </select>
              <button type="button" className="pane-tool" title="여러 위험률을 묶은 합성은 C01 위험률 합성 카드에서 만들고 이름을 붙입니다" onClick={onCombos}>위험률 합성 카드</button>
            </label>
            <p className="fld-hint">{[sv.benefitIdx.length ? `보험금 ${sv.benefitIdx.map((i) => spec.benefits[i]?.name).join(" · ")} 이(가) 쓴다` : "쓰는 보험금 없음",
              sv.payUnits.length ? `납입(N*): ${sv.payUnits.join(" · ")}` : ""].filter(Boolean).join(" · ")}</p>
            <Formulas items={formulas.filter((x) => x.key === `surv:${sv.id}`)} show={show} />
            <details className="calc-fold">
              <summary>산출 결과 — lx({sv.k}) · Dx · Nx (연령마다)</summary>
              {!tab ? <p className="fld-hint">카드를 열면 계산합니다.</p> : tab.error ? <p className="fld-err">{tab.error}</p> : (
                <div className="calc-fold-scroll thin-scroll">
                  <table className="calc-table">
                    <thead><tr><th>t</th><th>연령</th><th>lx</th><th>Dx</th><th>Nx</th></tr></thead>
                    <tbody>{tab.ages.map((a, t) => <tr key={t}><td className="num">{t}</td><td className="num">{a}</td><td className="num">{nf(tab.l[t], 2)}</td><td className="num">{nf(tab.D[t], 4)}</td><td className="num">{nf(tab.N[t], 2)}</td></tr>)}</tbody>
                  </table>
                </div>
              )}
            </details>
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2"><button type="button" className="btn" onClick={ops.add} title="새 유지자 lx — 탈퇴 위험률을 고른 뒤 보험금에서 대상자수로 가져다 씁니다">＋ 유지자</button></div>
    </div>
  );
}

/** B01 보험금 — 보험금마다 대상자수(유지자 lx 콤보) + 대상 위험률(M04 위험률 · C01 합성 콤보) → 지급자수 d · Cx · Mx. 배수·면책·삭감은 B02 보장 */
function BenefitsBody({ bens, idxs, rates, combos, keepCombos, survs, spec, addBen, models, formulas, show, onSurv, onBenSurvivor, sheets, sumAssured }: {
  bens: Obj[]; idxs: number[]; rates: RateItem[]; combos: ComboModel[]; keepCombos: () => YamlEdit[]; survs: SurvivorModel[]; spec: MethodSpec; addBen: (role: string) => void;
  models: BenefitModel[]; formulas: FormulaSpec[]; show: boolean; onSurv: (id: string) => void; onBenSurvivor: (i: number, sid: string) => void;
  sheets: CalcSheets | null; sumAssured: number;
}) {
  const f = useForm();
  const [open, setOpen] = useState(0);
  const move = (i: number, dir: -1 | 1) => {
    const k = idxs.indexOf(i), j = idxs[k + dir];
    if (j === undefined) return;
    f.edit([{ path: ["benefits", i], value: bens[j] }, { path: ["benefits", j], value: bens[i] }]);
    setOpen(k + dir);
  };
  const copy = (i: number) => {
    const src = JSON.parse(JSON.stringify(bens[i])) as Obj;
    src.id = uniqueId("b", bens.map((x) => str(x.id)));
    src.name = `${str(bens[i].name)} (복사)`;
    f.edit([{ path: ["benefits"], add: true, value: src }]);
    setOpen(idxs.length);
  };
  return (
    <div className="space-y-3">
      {idxs.map((i, k) => {
        const x = bens[i], s = spec.benefits[i], g = models[i]?.survivor;
        return (
          <Fold key={i} open={open === k} onToggle={() => setOpen(open === k ? -1 : k)}
            title={<>{k + 1}. {str(x.name) || `담보 ${k + 1}`}</>}
            chips={[BEN_ROLES.find(([r]) => r === str(x.role))?.[1], s?.multiple !== undefined ? `${s.multiple}배 = ${krw(s.multiple * sumAssured)}` : s?.amount !== undefined ? krw(s.amount) : "금액 없음",
              s?.endAge ? endAgeLabel(s.endAge) : undefined, s?.waitDays ? waitLabel(s) : undefined, g && `대상자수 lx(${g.k})`]}
            tools={<>
              <button type="button" className="card-icon" onClick={() => move(i, -1)} title="위로">▲</button>
              <button type="button" className="card-icon" onClick={() => move(i, 1)} title="아래로">▼</button>
              <button type="button" className="card-icon" onClick={() => copy(i)} title="이 담보를 복사해 새 담보로">복사</button>
              <Remove title="담보 삭제" onClick={() => { if (window.confirm(`담보 "${str(x.name)}" 를 지울까요?`)) f.edit([{ path: ["benefits", i] }]); }} />
            </>}>
            <BenefitBody i={i} rates={rates} combos={combos} keepCombos={keepCombos} survs={survs} mine={g} spec={spec} onBenSurvivor={onBenSurvivor} />
            {(() => {
              const mo = models[i];
              if (!mo) return null;
              return (
                <>
                  <div className="lx-from">
                    <p>
                      보험료 납입(N*) = 유지자 lx({mo.pay.k}) {mo.pay.label}
                      <button type="button" className="pane-tool ml-1" onClick={() => onSurv(mo.pay.id)}>유지자 카드에서 보기</button>
                    </p>
                  </div>
                  {show && <div className="ml-2 font-mono text-[11.5px] leading-5 text-[#475569]" dangerouslySetInnerHTML={{ __html: `${subSup(mo.payout)} <span class="text-muted-foreground">— 지급자수 (표에서만 보인다)</span>` }} />}
                  <Formulas items={formulas.filter((y) => y.key === `benefit:${mo.b.id}`)} show={show} />
                  {(() => {
                    const sh = sheets?.sheets.find((y) => y.id === mo.b.id);
                    const C = sh?.cols.find((c) => c.sym === "C"), M = sh?.cols.find((c) => c.sym === "M");
                    return (
                      <details className="calc-fold">
                        <summary>산출 결과 — Cx · Mx (lx({mo.survivor.k}) 에서)</summary>
                        {!sh ? <p className="fld-hint">카드를 열면 계산합니다.</p> : sh.error ? <p className="fld-err">{sh.error}</p> : (
                          <div className="calc-fold-scroll thin-scroll">
                            <table className="calc-table">
                              <thead><tr><th>t</th><th>연령</th><th>Cx</th><th>Mx</th></tr></thead>
                              <tbody>{sh.ages.map((a, t) => <tr key={t}><td className="num">{t}</td><td className="num">{a}</td><td className="num">{C ? nf(C.values[t], 6) : "—"}</td><td className="num">{M ? nf(M.values[t], 4) : "—"}</td></tr>)}</tbody>
                            </table>
                          </div>
                        )}
                      </details>
                    );
                  })()}
                </>
              );
            })()}
          </Fold>
        );
      })}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed border-border p-2">
        <span className="text-xs text-muted-foreground">담보 추가</span>
        {BEN_ROLES.map(([k, l, h]) => <button key={k} type="button" className="btn" title={h} onClick={() => { addBen(k); setOpen(idxs.length); }}>＋ {l}</button>)}
      </div>
    </div>
  );
}

function BenefitBody({ i, rates, combos, keepCombos, survs, mine, spec, onBenSurvivor }: { i: number; rates: RateItem[]; combos: ComboModel[]; keepCombos: () => YamlEdit[]; survs: SurvivorModel[]; mine?: SurvivorModel; spec: MethodSpec; onBenSurvivor: (i: number, sid: string) => void }) {
  const f = useForm();
  const base: YamlPath = ["benefits", i];
  const at = (k: string | number, ...rest: (string | number)[]): YamlPath => [...base, k, ...rest];
  const role = str(f.get(at("role"))) || "other";
  const points = list(f.get(at("points")));
  const end = num(f.get(at("endAge"))) ?? 80;
  const s = spec.benefits[i];
  // 대상 위험률 — 따로 고른 것(rateId)이 없으면 저절로 쓰이는 것: 사망형은 대상자수 유지자의 대상 위험률, 그 밖은 그 탈퇴 사유(질병)
  const auto = s ? benefitModels({ ...spec, benefits: spec.benefits.map((x, j) => (j === i ? { ...x, rateId: undefined } : x)) })[i] : undefined;
  const autoId = auto?.event?.rate.id ?? auto?.combo?.combo.id ?? (role === "death" ? auto?.survivor.combo?.combo.id ?? (auto?.survivor.exits.length === 1 ? auto.survivor.exits[0].id : "") : "") ?? "";
  const pick = s?.rateId ?? autoId;
  return (
    <div className="space-y-3">
      <Grid>
        <F p={at("name")} label="담보 이름" wide />
        <Sel p={at("role")} label="급부 유형" options={BEN_ROLES.map(([k, l]) => [k, l])} hint={BEN_ROLES.find(([k]) => k === role)?.[2]}
          onPick={(v) => { const id = suggestRate(rates, String(v)); return [{ path: at("role"), value: v }, { path: at("rateId"), value: undefined }, { path: at("exitRateIds"), value: autoExit(rates, String(v), id) }]; }} />
        {/* 보험기간은 M01 가입 조건(구분 = 계약 단위)에서 정하고 맨 위 [산출 조건]에 보인다 — 여기서는 읽기만 */}
        <p data-path={`benefits[${i}].endAge`} className="fld">
          <span className="fld-label">보험기간</span>
          <span className="ben-term" title="M01 상품 기본정보의 가입 조건(보험기간)에서 바꿉니다">{endAgeLabel(end)} <small>· M01 가입 조건</small></span>
        </p>
      </Grid>
      {/* 대상자수 · 대상 위험률 — 앞 카드에서 정한 것만 고른다: 유지자(S01)의 lx · 위험률(M04) · 위험률 합성(C01). 보장금액 배수·면책·삭감은 B02 보장 */}
      <div className="ben-grid">
        <label data-path={`benefits[${i}].survivorId`} className="fld">
          <span className="fld-label">대상자수</span>
          <select className="inp fld-box" value={mine?.id ?? ""} aria-label="대상자수" onFocus={() => f.select([`benefits[${i}].survivorId`, ...(mine ? [`formula:surv.${mine.id}`] : [])])}
            onChange={(e) => onBenSurvivor(i, e.target.value)}>
            {!mine && <option value="">—</option>}
            {survs.map((x) => <option key={x.id} value={x.id}>lx({x.k})({x.label})</option>)}
          </select>
        </label>
        <label data-path={`benefits[${i}].rateId`} className="fld">
          <span className="fld-label">대상 위험률</span>
          <select className="inp fld-box" value={pick} aria-label="대상 위험률" onFocus={() => f.select([`benefits[${i}].rateId`])}
            onChange={(e) => { const v = e.target.value; f.edit([...(combos.some((c) => c.id === v) ? keepCombos() : []), { path: at("rateId"), value: !v || v === autoId ? undefined : v }]); }}>
            {!pick && <option value="">—</option>}
            <optgroup label="위험률 (M04)">{rates.filter((r) => r.role !== "lapse").map((r) => <option key={r.id} value={r.id}>{rateLabel(spec, r)}</option>)}</optgroup>
            {combos.length > 0 && <optgroup label="위험률 합성 (C01)">{combos.map((c) => <option key={c.id} value={c.id}>{comboName(c)}</option>)}</optgroup>}
          </select>
        </label>
      </div>
      {role === "other" && (
        <div data-path={`benefits[${i}].points`} className="border-t border-border pt-2">
          <div className="flex items-center justify-between"><p className="fld-label">생존 지급 시점</p>
            <button type="button" className="btn" onClick={() => f.edit([{ path: at("points"), add: true, value: { age: end + 1, multiple: 1 } }])}>＋ 시점</button></div>
          {points.map((_, k) => (
            <div key={k} className="mt-1 flex items-center gap-1.5 text-xs">
              <F p={at("points", k, "age")} label="나이" kind="num" unit="세에" bare />
              <F p={at("points", k, "multiple")} label="배수" kind="num" unit="배" bare />
              <Remove onClick={() => f.edit([{ path: at("points", k) }])} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * B02 보장 — 산출방법서 "마. 보장" 표와 같다: 보장마다 한 행(보장금액 배수 · 면책 · 삭감기간 · 삭감 시 지급률).
 * 보험금(B01)의 Cx 에 이 배수·면책·삭감을 S_t 로 곱해 보험금의 현가(PVB)를 낸다. 행을 더하면 보험금이 하나 늘고(B01 에서 대상자수를 고른다)
 * 면책(지급 0)과 삭감(계약일부터, 지급률)을 함께 둘 수 있다.
 */
function CoverBody({ idxs, spec, models, show, addBen, sumAssured, basePremium, onBenefits, pin }: { idxs: number[]; spec: MethodSpec; models: BenefitModel[]; show: boolean; addBen: () => void; sumAssured: number;
  /** 유지자·합성을 조건에 적는 편집(함께 묶는 급부가 lx(k) · 합성을 가리키기 전에) */ pin: () => YamlEdit[];
  /** 적립형 — 보험료의 배수 보장의 기준(월 기본보험료) */ basePremium?: number;
  /** B01 보험금 카드를 펼친다 — 더한 보장의 대상자수·대상 위험률을 거기서 확인한다 */ onBenefits: () => void }) {
  const f = useForm();
  const [added, setAdded] = useState(false);
  const set = (i: number, c: { wait?: number; reduce?: number; ratio?: number }) => {
    const v = coverFields(c);
    f.edit((["waitDays", "waitPayRatio", "reduceDays", "reduceRatio"] as const).map((k) => ({ path: ["benefits", i, k] as YamlPath,
      value: v[k] === undefined ? undefined : k.endsWith("Ratio") ? `${Math.round(v[k]! * 100)}%` : v[k] })));
  };
  const withCur = (opts: [number, string][], v?: number, label: (v: number) => string = daysLabel) => (v && !opts.some(([d]) => d === v) ? [...opts, [v, label(v)] as [number, string]] : opts);
  // 발생후 보장 — 일시금 · 생존보장(매월/매년, 확정 + 생존) · 사망보장(보험기간 또는 발생 뒤 N년). 셋 다 없으면 칸째 지운다
  const setAfter = (i: number, a: AfterSpec) => f.edit([{ path: ["benefits", i, "after"], value: a.lump || a.live || a.death
    ? { ...(a.lump ? { lump: a.lump } : {}), ...(a.at ? { at: a.at } : {}), ...(a.live ? { live: { ...a.live, ratio: pct(a.live.ratio) } } : {}),
      ...(a.death ? { death: a.death } : {}), ...(a.refund && a.lump && a.death ? { refund: true } : {}), rateIds: a.rateIds, ...(a.death && a.ultimate ? { ultimate: a.ultimate } : {}) } : undefined }]);
  // 함께 묶는 급부 — 유지자·합성이 아직 조건에 안 적혀 있으면 함께 적어 lx(k) · 합성 기호를 고정한다
  const setParts = (i: number, ps: NonNullable<BenefitSpec["parts"]>) => f.edit([...pin(), { path: ["benefits", i, "parts"],
    value: ps.length ? ps.map((p) => ({ name: p.name, ...(p.survivorId ? { survivorId: p.survivorId } : {}), rateId: p.rateId, ratio: p.ratio, ...(p.half ? { half: true } : {}) })) : undefined }]);
  const combos = useMemo(() => comboModels(spec), [spec]), survs = useMemo(() => survivorModels(spec, combos), [spec, combos]);
  const newPart = (i: number, n: number) => ({ name: `급부 ${n + 1}`, survivorId: models.find((m) => m.idx === i)?.survivor.id ?? survs[0]?.id,
    rateId: spec.rates.find((r) => r.role === "death")?.id ?? spec.rates[0]?.id ?? "", ratio: 1 });
  const yrs = (v: string) => Math.max(0, Math.min(60, Math.round(Number(v) || 0)));
  const rates = spec.rates.filter((r) => r.role !== "lapse");
  const line = "flex flex-wrap items-center gap-1.5 text-xs", head = "w-24 shrink-0 text-muted-foreground", small = "inp !w-auto !py-0.5 !text-xs";
  return (
    <div className="space-y-2">
      <table className="cover-table">
        <thead><tr><th>구분</th><th>보장금액 기준</th><th>보장금액 배수</th><th>면책</th><th>삭감기간</th><th>삭감 시 지급률</th></tr></thead>
        <tbody>
          {idxs.map((i) => {
            const b = spec.benefits[i];
            if (!b) return null;
            const c = coverTerms(b);
            const prem = b.base === "premium";
            const row = ["multiple", "base", "amount", "waitDays", "waitPayRatio", "reduceDays", "reduceRatio"].map((k) => `benefits[${i}].${k}`).concat("formula:cover");
            return (
              <tr key={i} data-path={row.join("|")} onFocus={() => f.select(row)}>
                {/* 구분 = 보험금 이름 — 여기서 고쳐도 B01 보험금의 이름이 함께 바뀐다(같은 칸) */}
                <td className="txt"><F p={["benefits", i, "name"]} label="구분 (보험금 이름 — B01 과 같은 칸)" bare />
                  {b.multiple !== undefined && (!prem || basePremium !== undefined) ? <small className="text-muted-foreground"> {krw(b.multiple * (prem ? basePremium! : sumAssured))}</small> : null}</td>
                {/* 보장금액 기준 — 정액(가입금액 × 배수) · 보험료의 배수(적립형은 기본보험료, 보장성은 이 계약 단위 정액 보장의 1회 보험료 합) */}
                <td><select className="inp" aria-label="보장금액 기준" value={prem ? "premium" : "sum"}
                  title={spec.savings ? "적립형 — 보험료의 배수는 월 기본보험료 × 배수" : "보험료의 배수는 이 계약 단위 정액 보장의 1회 보험료 합 × 배수"}
                  onChange={(e) => f.edit([{ path: ["benefits", i, "base"], value: e.target.value === "premium" ? "premium" : undefined }, { path: ["benefits", i, "amount"], value: undefined },
                    ...(b.multiple === undefined ? [{ path: ["benefits", i, "multiple"] as YamlPath, value: 1 }] : [])])}>
                  <option value="sum">정액 (가입금액)</option>
                  <option value="premium">{spec.savings ? "기본보험료의 배수" : "보험료의 배수"}</option>
                </select></td>
                <td>{b.multiple === undefined && b.amount !== undefined
                  ? <span title="가입금액과 따로 정한 금액(일당 등) — 배수를 고르면 가입금액 × 배수로 바뀝니다">{amountLabel(b)}</span>
                  : <Sel p={["benefits", i, "multiple"]} label="보장금액 배수" options={prem ? PREM_MULTIPLES : MULTIPLES} bare onPick={(v) => [{ path: ["benefits", i, "multiple"], value: v === "" ? undefined : Number(v) }, { path: ["benefits", i, "amount"], value: undefined }]} />}</td>
                <td><select className="inp" aria-label="면책" value={c.wait ?? 0} onChange={(e) => set(i, { ...c, wait: Number(e.target.value) || undefined })}>
                  {withCur(WAIT_DAYS, c.wait).map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select></td>
                <td><select className="inp" aria-label="삭감기간" value={c.reduce ?? 0} onChange={(e) => set(i, { ...c, reduce: Number(e.target.value) || undefined, ratio: c.ratio ?? 0.5 })}>
                  {withCur(REDUCE_DAYS, c.reduce).map(([d, l]) => <option key={d} value={d}>{l}</option>)}</select></td>
                <td><select className="inp" aria-label="삭감 시 지급률" disabled={!c.reduce} value={c.reduce ? c.ratio ?? 0.5 : ""} onChange={(e) => set(i, { ...c, ratio: Number(e.target.value) })}>
                  {!c.reduce && <option value="">—</option>}
                  {REDUCE_PAY.map(([r, l]) => <option key={r} value={r}>{l}</option>)}</select></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <details className="rounded border border-border px-2 py-1.5" open={idxs.some((i) => isFlow(spec.benefits[i] ?? { name: "", role: "other" }) || spec.benefits[i]?.maturity)}>
        <summary className="cursor-pointer text-xs font-semibold">발생후 보장 · 함께 묶는 급부 · 만기 지급 <span className="font-normal text-muted-foreground">— 필요한 것만 [＋ 더하기]로: 발생 시 일시금 · 발생 뒤 생활비(생존보장) · 사망보험금(사망보장) · 함께 묶는 급부 · 만기 지급</span></summary>
        {idxs.map((i) => {
          const b = spec.benefits[i];
          if (!b) return null;
          const a: AfterSpec = b.after ?? { rateIds: [] }, { live, death } = a, parts = b.parts ?? [];
          const has = { lump: !!a.lump, live: !!live, death: !!death, parts: parts.length > 0, maturity: !!b.maturity };
          const keys = [`benefits[${i}].after`, `benefits[${i}].parts`, `benefits[${i}].maturity`, "formula:cover"];
          const add = (k: keyof typeof has) => k === "lump" ? setAfter(i, { ...a, lump: 1 })
            : k === "live" ? setAfter(i, { ...a, live: { ratio: 0.1, fixed: 5, years: 5 } })
            : k === "death" ? setAfter(i, { ...a, death: { multiple: 1 } })
            : k === "parts" ? setParts(i, [newPart(i, 0)])
            : f.edit([{ path: ["benefits", i, "maturity"], value: 0.3 }]);
          const drop = (k: keyof typeof has) => k === "lump" ? setAfter(i, { ...a, lump: undefined, refund: undefined })
            : k === "live" ? setAfter(i, { ...a, live: undefined })
            : k === "death" ? setAfter(i, { ...a, death: undefined, refund: undefined })
            : k === "parts" ? setParts(i, [])
            : f.edit([{ path: ["benefits", i, "maturity"], value: undefined }]);
          const x = (k: keyof typeof has, what: string) => <button type="button" className="pane-tool ml-auto" aria-label={`${what} 빼기`} title={`${what}을(를) 이 보장에서 뺍니다`} onClick={() => drop(k)}>빼기</button>;
          const ratioOpts = (v?: number) => withCur(LIVE_RATIOS, v, (r) => `${Math.round(r * 1e6) / 1e4}%`);
          return (
            <div key={i} className="mt-1.5 space-y-1 border-t border-border pt-1.5" data-path={keys.join("|")} onFocus={() => f.select(keys)}>
              <div className={line}>
                <b>{b.name}</b>
                <select className={`${small} ml-auto`} aria-label="발생후 보장 더하기" value="" onChange={(e) => e.target.value && add(e.target.value as keyof typeof has)}>
                  <option value="">＋ 더하기…</option>
                  {AFTER_SECTIONS.filter(([k]) => !has[k]).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </div>
              {has.lump && <div className={line}>
                <span className={head}>발생 시 일시금</span>보장금액의
                <select className={small} aria-label="일시금 배수" value={a.lump} onChange={(e) => setAfter(i, { ...a, lump: Number(e.target.value) })}>
                  {withCur(MULTIPLES, a.lump, (v) => `${v}배`).map(([m, l]) => <option key={m} value={m}>{l}</option>)}
                </select>
                <span className="text-muted-foreground">면책 · 삭감(위 표)은 이 일시금에 곱합니다</span>
                {x("lump", "발생 시 일시금")}
              </div>}
              {(has.lump || has.live || has.death) && <div className={line}>
                <span className={head}>발생 시점</span>
                <select className={small} aria-label="발생 시점" value={a.at ?? ""} onChange={(e) => setAfter(i, { ...a, at: e.target.value === "5/8" ? "5/8" : undefined })}>
                  <option value="">연도 가운데 (t+½)</option>
                  <option value="5/8">첫해는 90일 면책 뒤 남은 3/4 의 가운데 (5/8년)</option>
                </select>
              </div>}
              {has.live && live && <div className={line}>
                <span className={head}>발생후 생존보장</span>
                <select className={small} aria-label="생존보장 지급 방법" value={live.freq ?? "month"} onChange={(e) => setAfter(i, { ...a, live: { ...live, freq: e.target.value === "year" ? "year" : undefined } })}>
                  <option value="month">매월</option>
                  <option value="year">매년</option>
                </select>보장금액의
                <select className={small} aria-label="생존보장 지급률" value={live.ratio} onChange={(e) => setAfter(i, { ...a, live: { ...live, ratio: Number(e.target.value) } })}>
                  {ratioOpts(live.ratio).map(([r, l]) => <option key={r} value={r}>{l}</option>)}
                </select>
                · 확정기간 <input type="number" min={0} className={`${small} w-14`} aria-label="확정기간 (년)" value={live.fixed} onChange={(e) => setAfter(i, { ...a, live: { ...live, fixed: yrs(e.target.value) } })} />년
                + 생존기간 <input type="number" min={0} className={`${small} w-14`} aria-label="생존기간 (년)" value={live.years} onChange={(e) => setAfter(i, { ...a, live: { ...live, years: yrs(e.target.value) } })} />년
                {x("live", "발생후 생존보장")}
              </div>}
              {has.death && death && <div className={line}>
                <span className={head}>발생후 사망보장</span>
                <select className={small} aria-label="사망보장 배수" value={death.multiple} onChange={(e) => setAfter(i, { ...a, death: { ...death, multiple: Number(e.target.value) } })}>
                  {withCur(MULTIPLES, death.multiple, (v) => `${v}배`).map(([m, l]) => <option key={m} value={m}>{l}</option>)}
                </select>
                <select className={small} aria-label="사망보장 기간" value={death.years === undefined ? "policy" : "years"}
                  onChange={(e) => setAfter(i, { ...a, death: e.target.value === "policy" ? { multiple: death.multiple } : { multiple: death.multiple, years: 5 } })}>
                  <option value="policy">보험기간 끝까지</option>
                  <option value="years">기타 — 발생 뒤 N년</option>
                </select>
                {death.years !== undefined && <><input type="number" min={1} className={`${small} w-14`} aria-label="사망보장 기간 (년)" value={death.years}
                  onChange={(e) => setAfter(i, { ...a, death: { ...death, years: Math.max(1, yrs(e.target.value)) } })} />년</>}
                {has.lump && <label className="flex items-center gap-1" title="면책 · 삭감으로 덜 준 일시금을 발생 뒤 사망 때 함께 준다(리필종신보험 ⑤)">
                  <input type="checkbox" className="accent-[var(--primary)]" aria-label="삭감분 함께" checked={!!a.refund} onChange={(e) => setAfter(i, { ...a, refund: e.target.checked || undefined })} />덜 준 일시금도 사망 때</label>}
                {x("death", "발생후 사망보장")}
              </div>}
              {(has.live || has.death) && <div className={line}>
                <span className={head}>발생후 사망률</span>
                {rates.map((r) => (
                  <label key={r.id} className="flex items-center gap-1 rounded border border-border px-1.5 py-0.5">
                    <input type="checkbox" className="accent-[var(--primary)]" checked={a.rateIds.includes(r.id)}
                      onChange={(e) => setAfter(i, { ...a, rateIds: rates.map((q) => q.id).filter((q) => (q === r.id ? e.target.checked : a.rateIds.includes(q))) })} />
                    {r.name}
                  </label>
                ))}
              </div>}
              {has.death && a.rateIds.length > 0 && <div className={line}>
                <span className={head}>그 뒤</span>
                <select className={small} aria-label="발생후 사망률 그 뒤" value={a.ultimate ?? ""} onChange={(e) => setAfter(i, { ...a, ultimate: e.target.value || undefined })}>
                  <option value="">마지막 발생후 사망률을 나이를 따라</option>
                  {rates.filter((r) => !a.rateIds.includes(r.id)).map((r) => <option key={r.id} value={r.id}>{r.name} (그때 나이)</option>)}
                </select>
              </div>}
              {(has.live || has.death) && <p className="fld-hint">고른 위험률은 M04 표의 차례대로 경과 0년, 1년, … — 그 뒤는 사망보장이면 「그 뒤」에서 고른 위험률(보통 사망률)을, 아니면 마지막 것을 진단 나이부터 나이를 따라 씁니다.
                {!a.rateIds.length && (death ? " 사망보장은 발생후 사망률을 골라야 계산됩니다." : " 고르지 않으면 생존기간도 확정으로 봅니다.")}</p>}
              {has.parts && <div className="space-y-1">
                <div className={line}><span className={head}>함께 묶는 급부</span>
                  <span className="text-muted-foreground">대상자수 × 대상 위험률 × 배수 — 같은 보험료로 함께 낸다</span>
                  <button type="button" className="pane-tool" onClick={() => setParts(i, [...parts, newPart(i, parts.length)])}>＋ 급부</button>
                  {x("parts", "함께 묶는 급부")}</div>
                {parts.map((p, k) => (
                  <div key={k} className={`${line} pl-24`}>
                    <input className={`${small} w-28`} aria-label="급부 이름" value={p.name} onChange={(e) => setParts(i, parts.map((q, j) => (j === k ? { ...q, name: e.target.value } : q)))} />
                    <select className={small} aria-label="급부 대상자수" value={p.survivorId ?? models.find((m) => m.idx === i)?.survivor.id ?? ""} onChange={(e) => setParts(i, parts.map((q, j) => (j === k ? { ...q, survivorId: e.target.value } : q)))}>
                      {survs.map((s) => <option key={s.id} value={s.id}>lx({s.k})({s.label})</option>)}
                    </select>×
                    <select className={small} aria-label="급부 대상 위험률" value={p.rateId} onChange={(e) => setParts(i, parts.map((q, j) => (j === k ? { ...q, rateId: e.target.value } : q)))}>
                      <optgroup label="위험률 (M04)">{rates.map((r) => <option key={r.id} value={r.id}>{rateLabel(spec, r)}</option>)}</optgroup>
                      {combos.length > 0 && <optgroup label="위험률 합성 (C01)">{combos.map((c) => <option key={c.id} value={c.id}>{comboName(c)}</option>)}</optgroup>}
                    </select>×
                    <select className={small} aria-label="급부 배수" value={p.ratio} onChange={(e) => setParts(i, parts.map((q, j) => (j === k ? { ...q, ratio: Number(e.target.value) } : q)))}>
                      {withCur(MULTIPLES, p.ratio, (v) => `${v}배`).map(([m, l]) => <option key={m} value={m}>{l}</option>)}
                    </select>
                    <label className="flex items-center gap-1" title="이 보장의 발생과 같은 해에 겹치는 몫의 절반을 뺀다 — ( 1 − 발생률/2 )">
                      <input type="checkbox" className="accent-[var(--primary)]" aria-label="발생과 겹치는 몫 절반 뺌" checked={!!p.half} onChange={(e) => setParts(i, parts.map((q, j) => (j === k ? { ...q, half: e.target.checked || undefined } : q)))} />겹침 절반 뺌</label>
                    <button type="button" className="pane-tool" aria-label={`${p.name} 빼기`} onClick={() => setParts(i, parts.filter((_, j) => j !== k))}>×</button>
                  </div>
                ))}
              </div>}
              {has.maturity && <div className={line}>
                <span className={head}>만기 지급</span>
                <Sel p={["benefits", i, "maturity"]} label="만기 지급 배수" options={MATURITY} bare />
                <span className="text-muted-foreground">만기까지 보험금 사유가 없으면 보장금액 × 배수</span>
                {x("maturity", "만기 지급")}
              </div>}
            </div>
          );
        })}
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="btn" onClick={() => { addBen(); setAdded(true); }} title="보장(보험금) 하나를 더합니다 — 구분(이름)은 여기서, 대상자수·급부 위험률은 B01 보험금에서 확인합니다">＋ 보장</button>
        <span className="fld-hint">구분(이름)은 이 표에서 고칠 수 있습니다 — 보험금 카드(B01)의 이름과 같은 칸입니다.</span>
      </div>
      {added && (
        <p className="cover-added rounded px-2 py-1.5 text-xs">
          보장을 더했습니다. 새 보장의 <b>대상자수(유지자 lx) · 급부 유형 · 대상 위험률</b>은 앞의 B01 보험금 카드에서 확인하세요.
          <button type="button" className="pane-tool ml-1" onClick={onBenefits}>보험금 카드에서 보기</button>
        </p>
      )}
      {show && (
        <div className="formula-card" data-path="formula:cover">
          {pvbLines(withFormulas(spec), idxs.map((i) => models[i]).filter(Boolean)).map((l, k) => (
            <div key={k} className={l.includes("=") ? "font-mono text-[11.5px]" : "text-[11px] text-muted-foreground"} dangerouslySetInnerHTML={{ __html: subSup(l) }} />
          ))}
        </div>
      )}
    </div>
  );
}

function ExpenseBody({ count }: { count: number }) {
  const f = useForm();
  const rateOrTimes = (i: number) => {
    const t = f.get(["expenses", i, "times"]), r = f.get(["expenses", i, "rate"]);
    const v = str(t ?? r);
    const bad = v !== "" && typeof (t ?? r) !== "number" && parseTimes(v) === null && parseRate(v) === null;
    return (
      <span data-path={`expenses[${i}]`}>
        <input className={`inp ${bad ? "inp-bad" : ""}`} value={v} placeholder="1% · 1.5/1000 · 1배" title={bad ? "읽을 수 없습니다 — 1% · 1.5/1000 · 1배" : "비율 또는 배수"}
          onFocus={() => f.select(`expenses[${i}]`)}
          onChange={(e) => {
            const x = e.target.value, times = /배\s*$/.test(x);
            f.edit(times ? [{ path: ["expenses", i, "rate"] }, { path: ["expenses", i, "times"], value: x }]
              : [{ path: ["expenses", i, "times"] }, { path: ["expenses", i, "rate"], value: x === "" ? undefined : x }]);
          }} />
      </span>
    );
  };
  return (
    <div className="space-y-2">
      <div className="exp-grid text-[11px] text-muted-foreground"><span>구분</span><span>기호</span><span>기준</span><span>비율·배수</span><span>시기</span><span /></div>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} data-path={`expenses[${i}]`} className="exp-grid">
          <F p={["expenses", i, "group"]} label="구분" bare dl="dl-group" />
          <F p={["expenses", i, "symbol"]} label="기호" bare dl="dl-symbol" />
          <F p={["expenses", i, "basis"]} label="기준" bare dl="dl-basis" />
          {rateOrTimes(i)}
          <F p={["expenses", i, "phase"]} label="시기" bare dl="dl-phase" />
          <Remove onClick={() => f.edit([{ path: ["expenses", i] }])} />
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Add onClick={() => f.edit([{ path: ["expenses"], add: true, value: { group: "계약관리비용", symbol: "", basis: "영업보험료", rate: "" } }])}>＋ 행</Add>
        <Add onClick={() => { if (!count || window.confirm("지금 사업비를 산출방법서형 6줄로 바꿀까요?")) f.set(["expenses"], EXPENSE_PRESET); }}>산출방법서형 6줄 넣기</Add>
      </div>
      <p className="fld-hint">비율은 1% · 1.5/1000, 배수는 1배. 기호 α_S · α_P · β_S · β_G · β′ · γ 는 보험료 식의 기호로 그대로 쓰입니다.</p>
    </div>
  );
}

function StringList({ p, label, placeholder }: { p: YamlPath; label: string; placeholder: string }) {
  const f = useForm();
  const items = (f.get(p) as unknown[] | undefined) ?? [];
  return (
    <div data-path={pathKey(p)}>
      <p className="fld-label">{label}</p>
      {items.map((_, i) => (
        <div key={i} className="mt-1 flex items-start gap-1.5">
          <F p={[...p, i]} label={label} kind="area" bare keepEmpty placeholder={placeholder} />
          <Remove onClick={() => f.edit([{ path: [...p, i] }])} />
        </div>
      ))}
      <Add onClick={() => f.edit([{ path: p, add: true, value: "" }])}>＋ 문장</Add>
    </div>
  );
}

/** 준비금·환급금 미리보기 — 계산 표(calcSheets)의 V · W · 환급률을 몇 해만 뽑아 보인다 */
const PREVIEW_YEARS = [1, 3, 5, 10, 20, 30];
function ReservePanel({ sheets, ids }: { sheets: CalcSheets | null; ids: string[] }) {
  if (!sheets) return null;
  const col = (s: CalcSheets["sheets"][number], sym: string) => s.cols.find((c) => c.sym === sym);
  return (
    <div className="calc-panel">
      <p className="text-[12.5px] font-semibold text-[#334155]">산출 결과 — 10만원당 책임준비금 V · 해지환급금 W · 환급률 (맨 위 [산출 조건] 의 계약으로)</p>
      {sheets.sheets.filter((s) => ids.includes(s.id)).map((s) => {
        const V = col(s, "V^{10만}"), W = col(s, "W"), R = col(s, "환급률");
        if (!V) return <p key={s.id} className="fld-hint">{s.name}: 준비금 식을 세우지 못했습니다 {s.warnings.join(" · ")}</p>;
        return (
          <table key={s.id} className="calc-table mt-1.5">
            <thead><tr><th>{s.name}</th>{PREVIEW_YEARS.map((t) => <th key={t}>{t}년 말</th>)}</tr></thead>
            <tbody>
              <tr><td>준비금 V (10만원당)</td>{PREVIEW_YEARS.map((t) => <td key={t} className="num">{t <= s.n ? won0(V.values[t]) : "—"}</td>)}</tr>
              {W && <tr><td>해지환급금 W (10만원당)</td>{PREVIEW_YEARS.map((t) => <td key={t} className="num">{t <= s.n ? won0(W.values[t] * 1e5) : "—"}</td>)}</tr>}
              {R && <tr><td>환급률</td>{PREVIEW_YEARS.map((t) => <td key={t} className="num">{t <= s.n ? `${(R.values[t] * 100).toFixed(1)}%` : "—"}</td>)}</tr>}
            </tbody>
          </table>
        );
      })}
      {sheets.sheets.some((s) => s.warnings.length) && <p className="fld-hint mt-1">{sheets.sheets.flatMap((s) => s.warnings).join(" · ")}</p>}
    </div>
  );
}

/**
 * 준비금·환급금 관련 문장이 계산에 들어가는지 — 알아보는 문장은 그 식을 보이고, 계산에 쓰지 않는 문장은 접어 둔다.
 * 문장은 산출방법서에 그대로 싣는다(정보) — 계산은 식이 한다.
 */
const NOTE_RULES: { re: RegExp; formula: string; std?: boolean }[] = [   // formula 에 "=" 가 없으면 글로 보인다
  { re: /신계약비.*(작은|적은)|해약공제\s*기준\s*신계약비/, formula: "α^{공제} = min( α_S + α_P·round₅( P_base ), α^{표준} )" },
  { re: /(적용기초율|적용).*(표준기초율|표준).*(큰|많은)/, formula: "V^{결산}_t = max( V_t, V^{표준}_t )", std: true },
  { re: /보간/, formula: "자동 반영 — 연말 값 그대로 (보간 없음)" },
  { re: /사망.*책임준비금.*지급/, formula: "자동 반영 — 탈퇴 사유에서 사망을 뺀다 (Q = 질병 발생률)" },
];
function noteRule(text: string, hasStd: boolean) {
  const r = NOTE_RULES.find((x) => x.re.test(text));
  return r && (!r.std || hasStd) ? r.formula : undefined;
}

function NotesBody({ formulas, show, sheets, ids, onSheet, spec }: { formulas: FormulaSpec[]; show: boolean; sheets: CalcSheets | null; ids: string[]; onSheet: () => void; spec: MethodSpec }) {
  const hasStd = spec.basis.standardInterest !== undefined;
  const notes = [...spec.reserve.notes, ...spec.surrender.notes].map((t) => ({ t, f: noteRule(t, hasStd) }));
  const used = notes.filter((x) => x.f), unused = notes.filter((x) => !x.f);
  const dy = spec.surrender.deductionYears ?? 7;
  return (
    <div className="space-y-3">
      <Grid><F p={["surrender", "deductionYears"]} label="해약공제 기간" kind="num" unit="년" /></Grid>
      <div className="note-list">
        <p className="fld-label">계산에 반영되는 조건</p>
        {[{ t: `해약공제 기간 ${dy}년`, f: `해약공제_t = α^{공제} · max( min(m, ${dy}) − t, 0 ) / min(m, ${dy})` }, ...used].map((x, k) => (
          <div key={k} className="note-item">
            <p className="text-xs">{x.t}</p>
            {x.f!.startsWith("자동") ? <p className="fld-hint">{x.f}</p> : <div className="formula-preview" dangerouslySetInnerHTML={{ __html: formulaHtml(x.f!) }} />}
          </div>
        ))}
      </div>
      <details className="sub">
        <summary className="cursor-pointer text-xs text-muted-foreground">관련 사항 문장 고치기{unused.length ? ` · 계산에 쓰지 않는 문장 ${unused.length}개` : ""}</summary>
        <div className="mt-2 space-y-2">
          {unused.length > 0 && <p className="fld-hint">계산에 쓰지 않는 문장(산출방법서에만 싣는다): {unused.map((x) => `“${x.t}”`).join(" · ")} — 계산에 넣으려면 [따로 적는 식]에 식으로 적습니다.</p>}
          <StringList p={["reserve", "notes"]} label="책임준비금 관련 사항" placeholder="예: 연중 보간은 하지 않고 …" />
          <StringList p={["surrender", "notes"]} label="해지환급금 관련 사항" placeholder="예: 해약공제 기준 신계약비는 …" />
        </div>
      </details>
      <Formulas items={formulas} show={show} />
      <ReservePanel sheets={sheets} ids={ids} />
      <div><button type="button" className="btn" onClick={onSheet} title="한 해 한 줄의 표로 준비금·환급금 열까지 봅니다">＝ 보험료 계산 표에서 연도별로 보기</button></div>
    </div>
  );
}

/** M09 따로 적는 식 — 자동 식을 덮지 않는, 사용자가 새로 더한 식만 다룬다 */
function FormulasBody({ idxs }: { idxs: number[] }) {
  const f = useForm();
  const [pal, setPal] = useState(false);
  const target = useRef<{ i: number; ta: HTMLTextAreaElement } | null>(null);
  const insert = (text: string) => {
    const t = target.current;
    if (!t) { f.edit([{ path: ["formulas"], add: true, value: { section: "계산기수", label: "새 식", text } }]); return; }
    const cur = t.ta.value, a = t.ta.selectionStart, b = t.ta.selectionEnd;
    f.set(["formulas", t.i, "text"], cur.slice(0, a) + text + cur.slice(b));
    requestAnimationFrame(() => { t.ta.focus(); t.ta.setSelectionRange(a + text.length, a + text.length); });
  };
  return (
    <div className="space-y-2">
      <p className="fld-hint">자동으로 만든 식에 더해 적을 식입니다. 표준 식을 고치는 것은 그 단계의 카드(보험료·보장·보험료의 계산·준비금)에서 합니다. 첨자는 <code>l_{"{x+t}"}</code> · <code>v^t</code> 처럼 적습니다.</p>
      {idxs.map((i) => {
        const text = str(f.get(["formulas", i, "text"]));
        return (
          <div key={i} data-path={`formulas[${i}]`} className="sub space-y-2"
            onFocusCapture={(e) => { if (e.target instanceof HTMLTextAreaElement && e.target.closest("[data-path$='.text']")) target.current = { i, ta: e.target }; }}>
            <div className="flex items-start gap-2">
              <div className="flex-1"><Grid>
                <F p={["formulas", i, "section"]} label="절" dl="dl-section" />
                <F p={["formulas", i, "label"]} label="제목" />
                <F p={["formulas", i, "text"]} label="식" kind="formula" wide keepEmpty />
                <F p={["formulas", i, "note"]} label="비고" wide />
              </Grid></div>
              <Remove onClick={() => f.edit([{ path: ["formulas", i] }])} />
            </div>
            {text.trim() && <div className="formula-preview" dangerouslySetInnerHTML={{ __html: formulaHtml(text) }} />}
          </div>
        );
      })}
      <div className="flex flex-wrap gap-2">
        <Add onClick={() => f.edit([{ path: ["formulas"], add: true, value: { section: "계산기수", label: "새 식", text: "" } }])}>＋ 식</Add>
        <Add onClick={() => setPal((v) => !v)}>{pal ? "견본 닫기" : "수식·기호 견본"}</Add>
      </div>
      {pal && <FormulaPalette hint="식 칸을 고른 뒤 누르면 커서 자리에 넣습니다. 식 칸이 없으면 새 식으로 더합니다."
        onInline={insert} onFormula={(s) => (target.current ? insert(s.text)
          : f.edit([{ path: ["formulas"], add: true, value: { section: SECTION_OF[s.group] ?? "계산기수", label: s.label, text: s.text } }]))} />}
    </div>
  );
}

// ── 산출 결과 — 식대로 계산한 값 ──────────────────────────────────────────────
/**
 * 지금 조건과 **지금 산출방법서에 실린 식**으로 계산한 결과. 식을 고치면 여기 값이 바로 바뀐다 — 식이 계산에 쓰인다는 증거다.
 * 카드마다 그 카드의 식이 낸 값만 보인다 — M05 납입자수(집단별 m · N*), B01 보험금(담보별 n · PVB), M07 보험료.
 * 계약 한 점(가입나이·납입기간·주기·가입금액)은 산출방법서의 정보가 아니므로 조건에 저장하지 않는다(화면에서만).
 */
function CalcPanel({ calc, ids, kind, onSheet, benefitRate }: { calc: CalcResult; ids: string[]; kind: "benefit" | "premium"; onSheet: () => void; /** 담보 id → 급부 위험률 이름 */ benefitRate?: (id: string) => string }) {
  const rows = calc.benefits.filter((b) => ids.includes(b.id));
  return (
    <div className="calc-panel">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-semibold text-[#334155]">산출 결과 — 맨 위 [산출 조건] 의 계약으로</span>
        <button type="button" className="btn ml-auto" onClick={onSheet} title="한 해 한 줄의 표로 계산 과정을 봅니다">＝ 보험료 계산</button>
      </div>
      {calc.missingRates.length > 0 && <p className="mt-1 text-[11.5px] text-amber-700">값 표가 없어 0 으로 둔 위험률: {calc.missingRates.join(", ")} — [위험률 표] 에서 열을 이으세요</p>}
      {kind === "benefit" && (
        <table className="calc-table mt-1.5">
          <thead><tr><th>담보</th><th className="txt">대상자수</th><th className="txt">대상 위험률</th><th>보험기간 n</th><th>보험금 현가 PVB</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}><td>{b.name}{b.error && <span className="fld-err"> — {b.error}</span>}</td><td>{b.group}</td><td>{benefitRate?.(b.id) ?? "—"}</td><td className="num">{b.n}년</td><td className="num">{won0(b.pvb)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      {kind === "premium" && (
        <table className="calc-table mt-1.5">
          <thead><tr><th>담보</th><th>보험금 현가 PVB</th><th>납입기수 N*</th><th>순보험료 10만원당</th><th>1원당 G (6자리)</th><th>영업보험료 10만원당</th><th>담보 보험료</th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>{b.name}{b.error && <span className="fld-err"> — {b.error}</span>}</td>
                <td className="num">{won0(b.pvb)}</td><td className="num">{won0(b.nStar)}</td><td className="num">{won0(b.net * 1e5)}</td>
                <td className="num">{b.gross6.toFixed(6)}</td><td className="num">{won0(b.per100k)}</td>
                <td className="num">{won0(b.premium)} 원 <small className="text-muted-foreground">({krw(b.amount)})</small></td>
              </tr>
            ))}
            {rows.length > 1 && <tr className="calc-sum"><td colSpan={5}>합계</td><td className="num">{won0(rows.reduce((s, b) => s + b.per100k, 0))}</td><td className="num">{won0(rows.reduce((s, b) => s + b.premium, 0))} 원</td></tr>}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ── 화면 ────────────────────────────────────────────────────────────────────
interface Props {
  yaml: string;
  /** 조건 파일을 읽은 결과(잠깐 늦게 따라온다) — 요약·오류·자동 식 */
  spec: MethodSpec;
  errors: { line: number; message: string }[];
  onEdit: (edits: YamlEdit[]) => void;
  /** 오른쪽에서 고른 경로 → 이 칸들을 표시 */
  highlight: string[];
  /** 마지막으로 연 조건과 다른 경로 → 바뀐 칸·카드 표시 */
  changed: string[];
  /** 칸을 골랐을 때 */
  onSelect: (paths: string[]) => void;
  open: string[];
  setOpen: (f: (open: string[]) => string[]) => void;
  tableNote: (rateId: string) => string | undefined;
  /** 값 표가 없는 위험률 id — M04 가 알려 준다(계산에서 0 이 된다) */
  noTableIds: string[];
  /** 기본 위험률 모음 창을 연다 */
  onLibrary: () => void;
  onShowYaml: () => void;
  /** 시산에 쓰는 계약 한 점 — 보험료 계산 화면과 함께 쓴다(조건에 저장하지 않는다) */
  calc: CalcContract;
  setCalc: (c: CalcContract) => void;
  /** 식을 보이는 카드 id (카드마다 [수식 보이기] — 기본 숨김) */
  formulasOn: string[];
  toggleFormulas: (id: string) => void;
  /** 보험료 계산 화면(스프레드시트)을 연다 */
  onPremiumSheet: () => void;
  /** M04 출처 콤보 — 고를 수 있는 값 표(기본 위험률 모음 · 위험률 표의 열), 위험률마다 지금 이어진 것, 고르면 잇는다 */
  rateSources: RateSource[];
  rateSourceOf: (rateId: string) => string | undefined;
  onRateSource: (rateId: string, key: string) => void;
  /** M04 기호(위험률 id) 바꾸기 — 조건의 그 위험률 참조와 위험률 표의 잇기를 함께 */
  onRenameRate: (from: string, to: string) => void;
  /** 고른 계약 단위 탭 — 산출방법서가 그 부만 비춘다 */
  onUnit?: (unit: string) => void;
  /** 산출방법서의 특약 부를 눌렀을 때 그 탭으로 */
  unitWant?: { u: string; n: number };
  /** 스프레드시트에서 위험률 불러오기 · 위험률 가공 창 */
  onRateImport: () => void;
  onRateProcess: () => void;
  /** 카드 머리 [산출방법서] — 산출방법서 탭을 열고 그 경로를 비춰 그 자리로 옮긴다 */
  onShowDoc: (paths: string[]) => void;
}

export default function ConditionForm({ yaml, spec, errors, onEdit, highlight, changed, onSelect, open, setOpen, tableNote, noTableIds, onLibrary, onShowYaml, calc: calcOn, setCalc: setCalcOn, formulasOn, toggleFormulas, onPremiumSheet, rateSources, rateSourceOf, onRateSource, onRenameRate, onUnit, unitWant, onRateImport, onRateProcess, onShowDoc }: Props) {
  const { doc, syntax, raw } = useMemo(() => {
    const doc = parseDocument(yaml);
    const syntax = doc.errors[0] ?? (doc.contents !== null && !isMap(doc.contents)
      ? { linePos: [{ line: 1 }], message: "맨 위는 meta:, basis: 같은 항목이어야 합니다" } : undefined);
    return { doc, syntax, raw: syntax ? {} : ((doc.toJS() ?? {}) as Obj) };
  }, [yaml]);
  const general = errors.filter((e) => !e.line).map((e) => e.message);
  const box = useRef<HTMLDivElement | null>(null);

  // 지금 조건 + 지금 식 — 카드가 보여 주고 고치는 대상이고, 시산이 쓰는 것과 같다
  const full = useMemo(() => withFormulas(spec), [spec]);
  const sv0 = useMemo(() => survivorsOf(spec), [spec]);
  const combos = useMemo(() => comboModels(spec), [spec]);
  const survs = useMemo(() => survivorModels(spec, combos), [spec, combos]);
  const calc = useMemo(() => computeSpec(spec, calcOn), [spec, calcOn]);
  const [payOpen, setPayOpen] = useState(false);
  const byPay = useMemo(() => (payOpen ? computeByPayMethod(spec, calcOn) : null), [spec, calcOn, payOpen]);
  // 한 해 한 줄의 표는 그 값을 보이는 카드를 열었을 때만 — 보험금(Cx·Mx) · 준비금·환급금
  const needSheets = open.includes("M08") || open.includes("B01"), needSurv = open.includes("S01");
  const sheets = useMemo(() => {
    if (!needSheets) return null;
    const s = calcSheets(spec, calcOn);
    // 적립형 — 공시이율 예시마다 한 장이고 유지자·보험금 열은 예시마다 같다. 첫 장을 첫 보장(위험보험료를 내는 보장)의 표로 보인다
    return spec.savings && spec.benefits[0] ? { ...s, sheets: s.sheets.slice(0, 1).map((x) => ({ ...x, id: spec.benefits[0].id })) } : s;
  }, [spec, calcOn, needSheets]);
  const survTabs = useMemo(() => (needSurv ? survivorTables(spec, calcOn) : null), [spec, calcOn, needSurv]);
  const sumAssured = calcOn.sumAssured ?? SUM_ASSURED_DEFAULT;
  // 적립형(공시이율형 저축보험) — 카드는 보장성과 같고 M03·M06·M07·M08 안이 적립형으로 바뀐다. 산출 조건 줄은 기본보험료
  const savings = !!spec.savings;
  const savRes = useMemo(() => (savings ? SAVINGS_SCENARIOS.map((sc) => computeSavings(spec, calcOn, sc.id)) : []), [spec, calcOn, savings]);
  const basePremium = calcOn.basePremium ?? BASE_PREMIUM_DEFAULT;
  /** 보험금 카드에서 "유지자 카드에서 보기" — S01 의 그 lx 를 펼쳐 비춘다 */
  const onSurvCard = (sid: string) => { openCard("S01"); onSelect([`formula:surv.${sid}`]); };
  const byKey = (re: RegExp) => full.formulas.filter((f) => f.key && re.test(f.key));
  /** 조건의 formulas 중 자동 식을 덮은 것(카드에서 고친 식)이 아닌 것 — M09 가 다룬다 */
  const autoKeys = new Set(full.formulas.filter((f) => f.key).map((f) => `${f.section}|${f.label}`));
  const ownIdxs = list(raw.formulas).map((f, i) => ({ f, i })).filter(({ f }) => !autoKeys.has(`${str(f.section)}|${str(f.label)}`)).map(({ i }) => i);

  const formulaAt = (f: FormulaSpec) => list(raw.formulas).findIndex((x) => str(x.section) === f.section && str(x.label) === f.label);
  const ctx: Ctx = {
    get: (p) => getIn(raw, p),
    set: (p, v) => onEdit([{ path: p, value: v }]),
    edit: onEdit,
    note: (p) => { const n = doc.getIn(p, true); return isScalar(n) && n.comment ? n.comment.trim() : undefined; },
    err: (key) => general.find((m) => m.startsWith(`${key} `) || m.startsWith(`${key}:`)),
    select: (key) => onSelect(Array.isArray(key) ? key : [key]),
    setFormula: (f, text) => {
      const i = formulaAt(f);
      if (i >= 0) onEdit([{ path: ["formulas", i, "text"], value: text }]);
      else onEdit([{ path: ["formulas"], add: true, value: { section: f.section, label: f.label, text, ...(f.note ? { note: f.note } : {}) } }]);
    },
    resetFormula: (f) => { const i = formulaAt(f); if (i >= 0) onEdit([{ path: ["formulas", i] }]); },
    library: onLibrary,
  };

  const m = (raw.meta ?? {}) as Obj;
  const rates: RateItem[] = list(raw.rates).map((r, i) => {
    const id = str(r.id) || `r${i + 1}`;
    const role = (Object.keys(RATE_ROLE_LABEL).includes(str(r.role)) ? str(r.role) : spec.rates.find((x) => x.id === id)?.role ?? "other") as RateRole;
    return { id, name: str(r.name) || `위험률 ${i + 1}`, role };
  });
  const bens = list(raw.benefits);
  // ── 계약 단위(주계약·특약) — 담보의 unit 이름에서 나온다. 탭을 고르면 보장·납입 카드가 그 단위의 담보만 보인다
  const units = useMemo(() => unitNames(spec), [spec]);
  const [unitSel, setUnit] = useState<string | null>(null);
  // 다른 상품(샘플·파일)을 열면 고른 탭을 비운다 — 앞 상품에서 고른 주계약 탭이 특약만 있는 상품에 남지 않게
  const product = spec.meta.productName;
  const [unitFor, setUnitFor] = useState(product);
  if (unitFor !== product) { setUnitFor(product); setUnit(null); }
  // 고르기 전에는 담보가 있는 첫 단위 — 특약만 있는 조건(입원·수술 특약 샘플)이 빈 주계약 탭으로 열리지 않게
  const unitOfBen = (x: Record<string, unknown>) => str(x.unit).trim() || MAIN_UNIT;
  const unit = unitSel && units.includes(unitSel) ? unitSel : units.find((u) => bens.some((x) => unitOfBen(x) === u)) ?? MAIN_UNIT;
  useEffect(() => { onUnit?.(unit); }, [unit, onUnit]);
  useEffect(() => { if (unitWant?.u) setUnit(unitWant.u); }, [unitWant]);
  const unitIdxs = bens.map((x, i) => (((str(x.unit).trim() || MAIN_UNIT) === unit) ? i : -1)).filter((i) => i >= 0);
  const unitIds = unitIdxs.map((i) => spec.benefits[i]?.id).filter(Boolean) as string[];
  // 지금 단위의 생존자 — 그 단위 담보가 쓰거나, 그 단위 [납입]이거나, 그 단위에서 만든 것(아직 아무도 안 쓰는 새 생존자)
  const unitSurvs = survs.filter((x) => x.benefitIdx.some((i) => unitIdxs.includes(i)) || x.payUnits.includes(unit)
    || (!x.benefitIdx.length && !x.payUnits.length && (x.unit?.trim() || MAIN_UNIT) === unit));
  const termRows = list((raw.product as Obj | undefined)?.terms);
  /** 그 계약 단위의 가입 조건 보험기간(만기 나이) — 행의 구분이 단위 이름(비면 주계약) */
  const unitTermAges = (u: string) => [...new Set(termRows.filter((r) => termUnitOf(r.label) === u).map((r) => termAgeOf(r.term)).filter((a): a is number => a !== undefined))];
  /** 지금 단위 담보의 보험기간 */
  const benAges = [...new Set(unitIdxs.map((i) => num(bens[i]?.endAge)).filter((a): a is number => a !== undefined))];
  const benefitRateOf = (bid: string) => {
    const b = sp.benefits.find((x) => x.id === bid);
    if (!b) return "—";
    const named = sp.rates.find((r) => r.id === b.rateId);
    if (named) return rateLabel(sp, named);
    const m = benefitModels(sp)[sp.benefits.indexOf(b)];
    const use = m?.combo ?? (b.role === "death" ? m?.survivor.combo : undefined);
    if (use) return comboName(use.combo);
    const one = b.role === "death" ? m?.survivor.exits[0] : eventCauses(sp, b)[0];
    return one ? rateLabel(sp, one) : "—";
  };
  const used = (id: string) => bens.filter((x) => str(x.rateId) === id || (Array.isArray(x.exitRateIds) && x.exitRateIds.map(String).includes(id))).map((x) => str(x.name));
  const bad = (re: RegExp) => general.find((x) => re.test(x));
  const status = (err: string | undefined, done: boolean, optional = false): Status => (err ? "error" : done ? "done" : optional ? "optional" : "editing");
  const sp = spec;
  /** 가입 조건의 "N년만기" — 있으면 [산출 조건]의 보험기간을 그 가운데에서 고른다(전기납) */
  const yts = yearTerms(sp);
  const noTable = rates.filter((r) => r.role !== "lapse" && noTableIds.includes(r.id)).map((r) => r.name);
  const nExp = list(raw.expenses).length;
  const sr = (raw.surrender ?? {}) as Obj, rs = (raw.reserve ?? {}) as Obj;
  const nNotes = (Array.isArray(sr.notes) ? sr.notes.length : 0) + (Array.isArray(rs.notes) ? rs.notes.length : 0);
  const benErr = general.find((g) => /담보 "/.test(g));
  const edited = (re: RegExp) => byKey(re).filter((f) => f.edited).length;
  const editChip = (n: number) => (n ? `고친 식 ${n}개` : "자동 식");
  const unitBens = unitIdxs.map((i) => sp.benefits[i]).filter(Boolean);
  const unitCalc = calc.benefits.filter((x) => unitIds.includes(x.id));

  // 위험률 합성 — 조건에 적힌 것 + 유지자·보험금에서 만들어지는 것. 고치면 모두 조건에 적어 기호(차례)가 그대로 남게 한다
  const comboRows = (): ComboSpec[] => combosOf(sp).map((c) => ({ ...c, rateIds: [...c.rateIds] }));
  const comboYaml = (rows: ComboSpec[]): YamlEdit => ({ path: ["combos"], value: rows.length ? rows.map((c) => ({ id: c.id, ...(c.name ? { name: c.name } : {}), rateIds: c.rateIds, ...(c.formula ? { formula: c.formula } : {}) })) : undefined });
  const keepCombos = (): YamlEdit[] => (combosOf(sp).length !== (sp.combos?.length ?? 0) ? [comboYaml(comboRows())] : []);
  const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  const comboUsers = (c: ComboModel) => [...survs.filter((x) => x.combo?.combo.id === c.id).map((x) => `lx(${x.k})`),
    ...benefitModels(sp).filter((x) => x.combo?.combo.id === c.id).map((x) => x.b.name)];
  const comboOps: ComboOps = {
    rates: (id, ids) => {
      const rows = comboRows(), old = rows.find((c) => c.id === id)?.rateIds ?? [];
      // 그 합성을 쓰는 유지자도 함께 — 유지자는 위험률 묶음으로 합성을 가리킨다
      onEdit([comboYaml(rows.map((c) => (c.id === id ? { ...c, rateIds: ids } : c))), ...survEdits(cur().map((x) => (sameSet(x.exitRateIds, old) ? { ...x, exitRateIds: ids } : x)))]);
    },
    name: (id, v) => onEdit([comboYaml(comboRows().map((c) => (c.id === id ? { ...c, name: v || undefined } : c)))]),
    add: () => {
      const rows = comboRows();
      let n = 1;
      while (rows.some((c) => c.id === `c${n}`) || rates.some((r) => r.id === `c${n}`)) n++;
      const deaths = rates.filter((r) => r.role === "death").map((r) => r.id), ill = rates.find((r) => r.role !== "death" && r.role !== "lapse")?.id;
      onEdit([comboYaml([...rows, { id: `c${n}`, rateIds: [...deaths, ...(ill ? [ill] : [])] }])]);
      onSelect([`combo:c${n}`]);
    },
    remove: (id) => {
      const c = combos.find((x) => x.id === id), who = c ? comboUsers(c) : [];
      if (who.length) { window.alert(`이 위험률 합성을 쓰는 곳이 있어 지울 수 없습니다 — ${who.join(", ")}. 유지자의 대상 위험률·보험금의 대상 위험률을 바꾼 뒤 지우세요.`); return; }
      onEdit([comboYaml(comboRows().filter((x) => x.id !== id))]);
    },
  };
  const survEdits = (next: SurvivorRow[], benSid: string[] = sv0.benefitOf): YamlEdit[] => {
    const exitsOf = (sid: string) => next.find((x) => x.id === sid)?.exitRateIds ?? [];
    return [
      { path: ["survivors"], value: next.map((x) => Object.fromEntries(Object.entries({ id: x.id, name: x.name || undefined, unit: x.unit || undefined, exitRateIds: x.exitRateIds, payFor: x.payFor?.length ? x.payFor : undefined }).filter(([, v]) => v !== undefined))) },
      ...benSid.flatMap((sid, i) => [{ path: ["benefits", i, "survivorId"] as YamlPath, value: sid }, { path: ["benefits", i, "exitRateIds"] as YamlPath, value: [...exitsOf(sid)] }]),
    ];
  };
  const saveSurvs = (next: SurvivorRow[], benSid: string[] = sv0.benefitOf) => onEdit([...keepCombos(), ...survEdits(next, benSid)]);
  const cur = (): SurvivorRow[] => sv0.survivors.map((x) => ({ ...x, exitRateIds: [...x.exitRateIds], payFor: [...(x.payFor ?? [])] }));
  const survOps: SurvivorOps = {
    exits: (sid, ids) => saveSurvs(cur().map((x) => (x.id === sid ? { ...x, exitRateIds: ids } : x))),
    pay: (sid, on) => saveSurvs(cur().map((x) => ({ ...x, payFor: [...(x.payFor ?? []).filter((u) => u !== unit), ...(on && x.id === sid ? [unit] : [])] }))),
    name: (sid, v) => saveSurvs(cur().map((x) => (x.id === sid ? { ...x, name: v } : x))),
    add: () => {
      const id = uniqueId("s", sv0.survivors.map((x) => x.id));
      saveSurvs([...cur(), { id, exitRateIds: rates.filter((r) => r.role === "death").map((r) => r.id), ...(unit !== MAIN_UNIT ? { unit } : {}) }]);
      onSelect([`formula:surv.${id}`]);
    },
    remove: (sid) => {
      const users = sv0.benefitOf.map((x, i) => (x === sid ? bens[i] : undefined)).filter(Boolean).map((x) => str(x!.name));
      if (users.length) { window.alert(`이 유지자를 대상자수로 쓰는 보험금이 있어 지울 수 없습니다 — ${users.join(", ")}. 보험금 카드에서 다른 유지자를 고른 뒤 지우세요.`); return; }
      saveSurvs(cur().filter((x) => x.id !== sid));
    },
  };
  const onBenSurvivor = (i: number, sid: string) => saveSurvs(cur(), sv0.benefitOf.map((x, j) => (j === i ? sid : x)));
  const errM01 = bad(/^meta\.|^contract/), errM03 = bad(/^basis\.(?!waiver)|해지율/), errM06 = bad(/^사업비/);
  const infoN = ["insurer", "version", "date", "note"].filter((k) => str(m[k])).length;
  const protCards: CardDef[] = [
    // 산출방법서 차례대로: 개요(M00 정보 · M01 상품) → 1장 가. 예정기초율((1) 이율·(3) 해지율 M03 · (2) 위험률 M04 · (5) 사업비 M06)
    // → 다·라. 납입자수·보험료 계산기수(M05, (4) 납입면제 포함) → 다·마. 유지자수·보험금(B01) → 바. 보험료(M07) → 2·3장(M08) → 따로 적는 식(M09)
    { id: "M00", code: "M00", title: "문서 정보 (회사 · 판 · 작성일 · 비고)", paths: ["meta.insurer", "meta.version", "meta.date", "meta.note"], status: status(undefined, infoN > 0, true),
      summary: [infoN ? `${infoN}칸` : "비어 있음", str(m.insurer), str(m.version)],
      help: "계산에 쓰지 않는 문서 정보입니다. 적은 칸만 산출방법서 개요 표에 실립니다.", body: <DocInfoBody /> },
    { id: "M01", code: "M01", title: "상품 기본정보 — 개요 · 가입 조건", paths: ["meta.productName", "meta.kind", "product"], status: status(errM01, !!str(m.productName)), message: errM01,
      summary: [str(m.productName) || "이름 없음", str(m.kind), sp.product?.terms?.length ? `가입 조건 ${sp.product.terms.length}행` : "",
        sp.product?.payFreqs?.join("·") ?? ""],
      help: "산출방법서 개요의 상품명·종류와 가입 조건 표입니다. 보험기간은 여기 가입 조건에서 정합니다 — 구분(주계약 · 특약 이름)마다 그 담보의 보험기간이 되고, 맨 위 [산출 조건]에 보입니다.",
      body: <ProductBody /> },
    { id: "M03", code: "M03", title: "예정이율 · 적용해지율", paths: ["basis.interest", "basis.standardInterest", "basis.minGuaranteed", "basis.averagePublished", "basis.lapse", "basis.lowRatio"],
      status: status(errM03, sp.basis.interest !== undefined), message: errM03,
      summary: [sp.basis.interest !== undefined ? `i = ${pct(sp.basis.interest)}` : "", sp.basis.standardInterest !== undefined ? `표준 ${pct(sp.basis.standardInterest)}` : "",
        ...(sp.basis.lapse?.length ? [`해지율 ${sp.basis.lapse.map((l) => pct(l.rate)).join("·")}`, sp.basis.lowRatio !== undefined ? (sp.basis.lowRatio === 0 ? "무해지" : `환급률 ${pct(sp.basis.lowRatio)}`) : ""] : [])],
      help: "적용이율은 보험료·책임준비금에, 표준이율은 표준책임준비금과 해약공제 기준 신계약비에 씁니다. 저해지·무해지형은 적용해지율과 환급률을 넣습니다.", body: <BasisBody /> },
    { id: "M04", code: "M04", title: "위험률 — 예정위험률", paths: ["rates"], status: rates.length ? (noTable.length ? "editing" : "done") : "editing",
      message: noTable.length ? `값 표가 없는 위험률: ${noTable.join(", ")} — 아래 [위험률 표]에 같은 이름의 열을 붙여넣으면 이어집니다(그때까지 계산에서는 0). 위험률을 더하면 표에 빈 열이 생깁니다.` : undefined,
      summary: [...rates.slice(0, 4).map((r) => r.name), rates.length > 4 ? `외 ${rates.length - 4}` : "", sp.rates.some((r) => r.table) ? `표 ${sp.rates.filter((r) => r.table).length}개 연결` : "", noTable.length ? `표 없음 ${noTable.length}` : ""],
      help: "산출방법서 가.(2) 예정위험률 표와 같은 칸입니다. 출처 콤보에서 값 표(기본 위험률 모음 · 위험률 표의 열)를 고르면 값이 이어지고 근거가 채워집니다. 더하기는 기본 위험률 모음이 기본이고, 다른 위험률은 스프레드시트에서 불러오거나 [위험률 가공]으로 있는 위험률을 합치거나 곱해 만듭니다.",
      body: <RatesBody rates={rates} used={used} tableNote={tableNote} sources={rateSources} sourceOf={rateSourceOf} onSource={onRateSource} onRename={onRenameRate} onImport={onRateImport} onProcess={onRateProcess} /> },
    { id: "M06", code: "M06", title: "예정사업비율", paths: ["expenses"], status: status(errM06, nExp > 0), message: errM06,
      summary: [`${nExp}줄`, sp.expenses.some((e) => /^(α_S|α_P|β_S|β_G)$/.test(e.symbol)) ? "산출방법서형" : ""],
      help: "산출방법서형은 α_S·α_P·β_S·β_G·β′·γ 를 씁니다. 보장기간이 20년보다 짧으면 α_P 는 n/20 배로 줄입니다. 이 값들이 다음 카드의 영업보험료 식에 그대로 들어갑니다.", body: <ExpenseBody count={nExp} /> },
    { id: "C01", code: "C01", title: "위험률 합성 — Q · R", paths: combos.length ? combos.map((c) => `combo:${c.id}`) : ["combos"], owns: ["combos"],
      status: !combos.length ? "optional" : combos.every((c) => c.rates.length > 1) ? "done" : "editing",
      summary: [...combos.slice(0, 3).map(comboName), combos.length > 3 ? `외 ${combos.length - 3}` : "", combos.length ? "" : "없음"],
      help: "산출방법서 나. 기호의 정의 아래 위험률 합성 표입니다. 여러 위험률을 한 기호(사망이 들면 Q, 질병끼리는 R)로 묶고 이름을 붙입니다 — 질병끼리는 곱, 사망과는 겹치는 부분 절반으로 결합합니다. 유지자의 대상 위험률과 보험금의 대상 위험률은 M04 위험률이나 여기서 만든 합성을 콤보로 골라 씁니다.",
      body: <CombosBody combos={combos} rates={rates} users={comboUsers} ops={comboOps} /> },
    { id: "S01", code: "S01", title: "유지자 — lx · Dx · Nx", paths: unitSurvs.length ? unitSurvs.map((x) => `formula:surv.${x.id}`) : ["formula:surv"], owns: ["survivors"], formulas: true,
      status: unitSurvs.length ? "done" : "editing",
      summary: [...unitSurvs.map((x) => `lx(${x.k})${x.payUnits.includes(unit) ? " [납입]" : ""}`), editChip(edited(/^surv:/))],
      help: "산출방법서 다. 유지자입니다. 유지자마다 대상 위험률(탈퇴 위험률)을 골라 lx(k) 를 만들고, 현가 Dx 와 누계 Nx 까지 냅니다. 보험료 납입기수(N*)에 쓰는 유지자에 [납입]을 표시합니다(계약 단위마다 하나 — 문서에서 D′ · N′). 보험금은 여기서 만든 lx 를 대상자수로 골라 씁니다. 대상 위험률은 M04 위험률 하나, 또는 앞의 C01 위험률 합성(여럿을 묶은 Q · R)을 콤보로 고릅니다. 자세한 식은 보험료 계산이 맡고, 산출 결과는 유지자마다 접혀 있습니다.",
      body: <SurvivorsBody survs={unitSurvs} names={Object.fromEntries(list(raw.survivors).map((x) => [str(x.id), str(x.name)]))} unit={unit} rates={rates} combos={combos} spec={sp}
        formulas={full.formulas} show={formulasOn.includes("S01")} tables={survTabs} ops={survOps} onCombos={() => openCard("C01")} /> },
    { id: "B01", code: "B01", title: "보험금 — 대상자수 · 지급자수 · Cx · Mx", paths: [...unitIds.map((id) => `formula:benefit.${id}`), "formula:pv.H"], owns: ["benefits"], formulas: true,
      status: status(benErr, unitBens.length > 0 && unitBens.every((x) => x.multiple !== undefined || x.amount !== undefined)), message: benErr,
      summary: [`보험금 ${unitBens.length}개`, ...unitBens.slice(0, 2).map((x) => `${x.name} ${x.multiple !== undefined ? `${x.multiple}배` : krw(x.amount)}`),
        unitBens.some((x) => x.waitDays) ? "면책·삭감 있음" : "", editChip(edited(/^(benefit|pv:H$)/))],
      help: "산출방법서 라. 보험금입니다. 보험금마다 대상자수(S01 유지자의 lx)와 대상 위험률(M04 위험률 · C01 위험률 합성)을 콤보로 고르면 지급자수 d = 대상자수 × 대상 위험률, 급부 발생자의 현가 Cx 와 누계 Mx 가 나옵니다. 보장금액 배수·면책·삭감은 다음 B02 보장 카드에서 한꺼번에 정합니다. 보험기간은 M01 가입 조건에서 정합니다.",
      body: <><BenefitsBody bens={bens} idxs={unitIdxs} rates={rates} combos={combos} keepCombos={keepCombos} survs={survs} spec={sp} addBen={(role) => addBen(role)} sumAssured={sumAssured}
          models={benefitModels(sp)} formulas={full.formulas} show={formulasOn.includes("B01")} onSurv={onSurvCard} onBenSurvivor={onBenSurvivor} sheets={sheets} />
        <Formulas items={byKey(/^pv:H$/)} show={formulasOn.includes("B01")} />
        <CalcPanel calc={calc} ids={unitIds} kind="benefit" onSheet={onPremiumSheet} benefitRate={benefitRateOf} /></> },
    { id: "B02", code: "B02", title: "보장 — 보장금액 배수 · 면책 · 삭감", paths: ["formula:cover"], formulas: true,
      status: unitBens.length ? "done" : "editing",
      summary: [...unitBens.slice(0, 3).map((x) => `${x.name} ${x.multiple !== undefined ? `${x.base === "premium" ? "보험료 " : ""}${x.multiple}배` : amountLabel(x)}${x.waitDays ? ` · ${waitLabel(x)}` : ""}`), unitBens.length > 3 ? `외 ${unitBens.length - 3}` : ""],
      help: "산출방법서 마. 보장입니다. 보장마다 한 행 — 보장금액 기준(정액 = 가입금액 · 보험료의 배수 — 적립형은 기본보험료, 보장성은 이 계약 단위 정액 보장의 1회 보험료 합)과 배수(보장금액 = 기준 × 배수), 면책(그 기간 지급 0), 삭감기간(계약일부터)과 그 동안의 지급률을 한꺼번에 정합니다. 이 값이 보장금액의 배수 S_t 가 되어 보험금(B01)의 Cx 와 곱해 보험금의 현가 PVB 를 냅니다. [＋ 보장] 으로 보장을 더하면 보험금 카드에서 대상자수를 고릅니다.",
      body: <CoverBody idxs={unitIdxs} spec={sp} models={benefitModels(sp)} show={formulasOn.includes("B02")} addBen={() => addBen(savings ? "death" : "incidence")} sumAssured={sumAssured} {...(savings ? { basePremium } : {})} onBenefits={() => openCard("B01")} pin={() => [...keepCombos(), ...(sp.survivors ? [] : survEdits(cur(), sv0.benefitOf))]} /> },
    { id: "M07", code: "M07", title: "보험료의 계산 (P · G · 10만원당)", paths: ["formula:pv.NStar", "formula:premium"], formulas: true, status: calc.errors.length ? "error" : "done",
      message: calc.errors.length ? `식으로 계산할 수 없습니다 — ${calc.errors[0]}` : undefined,
      summary: ["P · 기준연납 · G · 반올림", unitCalc.length ? `10만원당 ${won0(unitCalc.reduce((s, x) => s + x.per100k, 0))}원` : "", editChip(edited(/^premium:/))],
      help: "보험금 현가를 납입기수로 나눠 순보험료 P 를 내고, 사업비를 얹어 영업보험료 G 를 냅니다. 1원당 G 를 소수 여섯째 자리까지 만들고(G₁), × 100,000 을 원 단위로 반올림한 것이 10만원당 보험료입니다. 담보 보험료 = 10만원당 × (가입금액 × 배수 ÷ 10만) 으로 맨 뒤에서 한꺼번에 곱합니다. 아래 산출 결과은 지금 식으로 바로 계산한 값이고, [보험료 계산] 을 누르면 한 해 한 줄의 표로 그 과정을 다 볼 수 있습니다.",
      body: <><Formulas items={byKey(/^(pv:NStar|premium:)/)} show={formulasOn.includes("M07")} />
        <CalcPanel calc={calc} ids={unitIds} kind="premium" onSheet={onPremiumSheet} /></> },
    { id: "M08", code: "M08", title: "책임준비금·해지환급금 (V · W)", paths: ["reserve", "surrender", "formula:reserve", "formula:surrender"], formulas: true, status: status(undefined, nNotes > 0 || num(sr.deductionYears) !== undefined, true),
      summary: [sp.surrender.deductionYears ? `해약공제 ${sp.surrender.deductionYears}년` : "해약공제 7년", nNotes ? `문장 ${nNotes}` : "", "P_β · V · 해약공제 · W · 환급률", editChip(edited(/^(reserve|surrender):/))],
      help: "연말 책임준비금 V 는 장래 보험금·유지비의 현가에서 장래 순보험료(P_β)의 현가를 빼 유지자수의 현가로 나눈 것이고, 해지환급금 W 는 거기서 해약공제(신계약비를 납입기간과 해약공제 기간 중 짧은 쪽에 걸쳐 균등 상각)를 뺀 것입니다. 식은 조건에서 자동으로 만들고 여기서 고칠 수 있으며, 아래 산출 결과과 [보험료 계산] 표·엑셀·파이썬에 연도별 열로 들어갑니다.",
      body: <NotesBody formulas={byKey(/^(reserve|surrender):/)} show={formulasOn.includes("M08")} sheets={sheets} ids={unitIds} onSheet={onPremiumSheet} spec={sp} /> },
    { id: "M09", code: "M09", title: "따로 적는 식", paths: ["formulas"], status: status(undefined, ownIdxs.length > 0, true),
      summary: [ownIdxs.length ? `식 ${ownIdxs.length}개` : "없음"],
      help: "표준 식 말고 따로 적을 식입니다(새 절도 만들 수 있습니다). 표준 식을 고치는 것은 그 단계의 카드에서 합니다 — 고친 식은 이 목록에 나타나지 않습니다.", body: <FormulasBody idxs={ownIdxs} /> },
  ];

  // 적립형 — 카드는 보장성과 같다(표준 산출방법서 모양 — 사용자 요청 2026-10-10). 적립형의 몫만 그 카드 안에서 바뀐다:
  // M03 공시이율 · 최저보증 구간 / M06 α 기간 / B01 사망보험금(+ 계약자적립액) / M07 보험료의 구성 / M08 계약자적립액 · 해약·만기환급금
  const savCredited = savRes[0]?.rows[savRes[0].n];
  const savErr = savRes.find((r) => r.error)?.error ?? calc.errors[0];
  const cards: CardDef[] = !savings ? protCards : protCards.map((c): CardDef => {
    if (c.id === "M03") return { ...c, title: "예정이율 — 확정이율 · 공시이율 · 최저보증이율", paths: ["basis.interest", "basis.averagePublished", "savings.credited", "savings.guarantee"],
      status: status(errM03, sp.basis.interest !== undefined && !!sp.savings?.credited),
      summary: [sp.basis.interest !== undefined ? `i = ${pct(sp.basis.interest)}` : "", sp.savings ? `공시 ${pct(sp.savings.credited)}` : "", sp.basis.averagePublished !== undefined ? `평균 ${pct(sp.basis.averagePublished)}` : "",
        sp.savings?.guarantee.length ? `최저보증 ${sp.savings.guarantee.map((g) => pct(g.rate)).join("·")}` : ""],
      help: "적립형은 계약자적립액을 공시이율로 쌓습니다(공시이율이 최저보증이율보다 낮으면 최저보증이율). 적용이율 i(보장부분 확정이율)는 유지자·보험금의 현가 — 위험보험료 — 에만 씁니다. 평균공시이율·최저보증이율은 적립액 예시(산출 결과)의 둘째·셋째입니다.",
      body: <SavingsRateBody /> };
    if (c.id === "M06") return { ...c, paths: ["expenses", "savings.alphaYears"],
      help: "적립형은 기본보험료 대비 매월 — α 계약체결비용(아래 기간 이내), α′ 그 뒤, β 계약관리비용. 이 값이 보험료의 구성 식(적립보험료)에 그대로 들어갑니다.",
      body: <><ExpenseBody count={nExp} /><Grid><F p={["savings", "alphaYears"]} label="계약체결비용 α 기간" kind="num" unit="년" hint="그 뒤는 α′" /></Grid></> };
    if (c.id === "B01") return { ...c, paths: [...c.paths, "formula:save.death"],
      body: <>{c.body}<Formulas items={byKey(/^save:death$/)} show={formulasOn.includes("B01")} /></> };
    if (c.id === "M07") return { ...c, title: "보험료의 계산 — 위험보험료 · 보험료의 구성 (N* · P · P^위험 · P^적립)", paths: ["formula:pv.NStar", "formula:premium", "formula:save.risk", "formula:save.alpha", "formula:save.accum"],
      status: savErr ? "error" : "done", message: savErr ? `식으로 계산할 수 없습니다 — ${savErr}` : sp.benefits.length > 1 ? "보장이 여럿이면 첫 보장만 위험보험료에 넣습니다." : undefined,
      summary: savRes[0] ? [`위험보험료 월 ${won0(savRes[0].risk)}원`, `적립보험료 월 ${won0(savRes[0].accum)}원 (첫해)`, editChip(edited(/^(premium:|pv:NStar|save:(risk|alpha|accum))/))] : [],
      help: "적립형은 보험료(월 기본보험료)가 정해져 있습니다. 보장(B02 — 기본보험료의 배수)의 보험금 현가를 납입기수로 나눈 순보험료 P 가 위험보험료가 되고, 기본보험료에서 계약체결비용 · 계약관리비용 · 위험보험료를 뺀 것이 적립보험료입니다. 식과 값은 모두 기본보험료 1원당입니다.",
      body: <><Formulas items={byKey(/^(pv:NStar|premium:P|save:(risk|alpha|accum))$/)} show={formulasOn.includes("M07")} /><SavingsPremiumPanel res={savRes[0]} calc={calc} onSheet={onPremiumSheet} /></> };
    if (c.id === "M08") return { ...c, title: "계약자적립액 · 해약·만기환급금 (AV · W)", paths: ["savings.maturityFloor", "savings.deductRatio", "savings.deductYears", "reserve", "surrender", "formula:save.rate", "formula:save.monthly", "formula:save.AV", "formula:save.deduct", "formula:save.paid", "formula:save.W", "formula:save.ratio"],
      status: savRes.some((r) => r.error) ? "error" : "done", message: savRes.find((r) => r.error)?.error,
      summary: savCredited ? [`${savRes[0].n}년 만기 ${won0(savCredited.w)}원`, `환급률 ${(savCredited.ratio * 100).toFixed(1)}%`, editChip(edited(/^save:(rate|monthly|AV|deduct|paid|W|ratio)$/))] : [],
      help: "적립보험료를 매월 적용이율로 쌓아 계약자적립액 AV 를 냅니다. 해약환급금 = 계약자적립액 − 해약공제, 만기환급금 = max(계약자적립액, 납입보험료 × 최저보증)입니다. 식을 고치면 아래 산출 결과와 산출방법서가 함께 바뀝니다.",
      body: <><SavingsTermsBody /><Formulas items={byKey(/^save:(rate|monthly|AV|deduct|paid|W|ratio)$/)} show={formulasOn.includes("M08")} /><SavingsPanel results={savRes} onSheet={onPremiumSheet} /></> };
    return c;
  });

  const touches = (paths: string[]) => changed.some((s) => paths.some((p) => under(s, p) || under(p, s)));
  for (const c of cards) c.dirty = touches([...c.paths, ...(c.owns ?? [])]);

  // 바뀐 칸 표시 — 가장 안쪽(칸)만. 카드는 머리의 "바뀜" 딱지가 맡는다
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    root.querySelectorAll(".form-changed").forEach((el) => el.classList.remove("form-changed"));
    if (!changed.length) return;
    const els = [...root.querySelectorAll<HTMLElement>("[data-path]")].filter((el) => !el.classList.contains("card") && touches(splitPaths(el.dataset.path)));
    els.filter((el) => !els.some((o) => o !== el && el.contains(o))).forEach((el) => el.classList.add("form-changed"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changed, open, yaml]);

  // 오른쪽에서 고른 조건이 든 카드를 펼친다 — 한 번에 하나만
  useEffect(() => {
    if (!highlight.length) return;
    const byPath = cards.filter((x) => highlight.some((s) => x.paths.some((p) => under(s, p) || under(p, s)))).map((x) => x.id);
    const ids = byPath.length ? byPath : cards.filter((x) => highlight.some((s) => (x.owns ?? []).some((p) => under(s, p) || under(p, s)))).map((x) => x.id);
    if (ids.length && !ids.some((id) => open.includes(id))) setOpen(() => [ids[0]]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [highlight]);

  // 고른 조건의 칸을 표시 — 겹치면 바깥 것만
  useEffect(() => {
    const root = box.current;
    if (!root) return;
    root.querySelectorAll(".form-hl").forEach((el) => el.classList.remove("form-hl"));
    if (!highlight.length) return;
    const els = [...root.querySelectorAll<HTMLElement>("[data-path]")];
    const hit = [...matchBlocks(els.map((el) => splitPaths(el.dataset.path)), highlight)].map((i) => els[i]);
    const top = hit.filter((el) => !hit.some((o) => o !== el && o.contains(el)));
    top.forEach((el) => el.classList.add("form-hl"));
    top[0]?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [highlight, open]);

  // 왼쪽에서 카드를 열면 그 카드를 창 한가운데로 — 펼쳐진 뒤에 재야 하므로 open 이 바뀐 다음 프레임에
  const center = useRef<string | null>(null);
  useEffect(() => {
    const id = center.current;
    if (!id || !open.includes(id)) return;
    center.current = null;
    const el = box.current?.querySelector<HTMLElement>(`[data-card="${id}"]`);
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: "center", behavior: "smooth" }));
  }, [open]);
  const openCard = (id: string) => { center.current = id; setOpen(() => [id]); };

  if (syntax) {
    return (
      <div className="p-4">
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
          조건 파일 {syntax.linePos?.[0]?.line ?? "?"}줄에 문법 오류가 있어 입력 화면을 열 수 없습니다 — {syntax.message.split("\n")[0]}
          <button className="btn ml-2" onClick={onShowYaml}>YAML 탭에서 고치기</button>
        </div>
      </div>
    );
  }

  /** 한 번에 한 카드만 — 지금 보는 단계에 집중하고, 열면 그 카드를 창 가운데로 두고 산출방법서의 그 자리를 비춘다 */
  const toggle = (c: CardDef) => {
    const was = open.includes(c.id);
    if (was) setOpen(() => []);
    else { openCard(c.id); onSelect(c.focus ?? c.paths); }
  };
  function addBen(role: string, toUnit = unit) {
    const id = uniqueId("b", bens.map((x) => str(x.id))), rateId = suggestRate(rates, role);
    const value = Object.fromEntries(Object.entries({
      id, name: `담보 ${bens.length + 1}`, ...(toUnit !== MAIN_UNIT ? { unit: toUnit } : {}), role, multiple: role === "death" ? 1 : 0.5, ...(savings ? { base: "premium" } : {}),
      endAge: unitTermAges(toUnit)[0] ?? unitTermAges(MAIN_UNIT)[0] ?? (role === "death" ? WHOLE_LIFE_AGE : 100),     // 보험기간은 M01 가입 조건에서
      ...(role === "incidence" ? { waitDays: 90 } : {}), exitRateIds: autoExit(rates, role, rateId),
    }).filter(([, v]) => v !== undefined));
    onEdit([{ path: ["benefits"], add: true, value }]);
  }
  /** 특약 더하기 — 계약 단위는 담보의 unit 이름이라, 그 이름의 첫 담보를 만들면 탭이 생긴다 */
  const addRider = () => {
    const name = window.prompt("특약 이름 (엑셀 시트 이름으로도 쓰입니다 — 짧게)", `특약${units.length}`)?.trim();
    if (!name || name === MAIN_UNIT) return;
    if (units.includes(name)) { setUnit(name); return; }
    const main = termRows.find((r) => termUnitOf(r.label) === MAIN_UNIT);
    if (main) onEdit([{ path: ["product", "terms"], add: true, value: { label: name, term: str(main.term), pay: "주계약과 같음", age: str(main.age) } }]);
    addBen("incidence", name);
    setUnit(name);
    openCard("B01");
  };
  const removeRider = (name: string) => {
    const idxs = bens.map((x, i) => (str(x.unit).trim() === name ? i : -1)).filter((i) => i >= 0);
    if (!window.confirm(`특약 "${name}" 과 그 담보 ${idxs.length}개를 지울까요?`)) return;
    const rows = termRows.map((r, i) => (str(r.label).trim() === name ? i : -1)).filter((i) => i >= 0);
    onEdit([...idxs.slice().reverse().map((i) => ({ path: ["benefits", i] as YamlPath })), ...rows.slice().reverse().map((i) => ({ path: ["product", "terms", i] as YamlPath }))]);
    setUnit(MAIN_UNIT);
  };
  const extra = [list(raw.units).length ? `계약 단위(units) ${list(raw.units).length}개` : "", list(raw.sections).length ? `추가 절(sections) ${list(raw.sections).length}개` : ""].filter(Boolean);
  const totalPer100k = calc.benefits.reduce((s, x) => s + x.per100k, 0);

  return (
    <FormCtx.Provider value={ctx}>
      <div ref={box} className="form-body thin-scroll">
        {/* 시산보험료 조건 — 산출방법서의 정보가 아니라 "이 조건으로 계산해 보는" 계약 한 점. 조건 파일에 저장하지 않는다 */}
        {savings ? (
          <div className="trial-bar">
            <b className="trial-title">산출 조건 <Hint tip="적립액을 계산해 보는 계약 한 점 — 조건 파일에 저장하지 않습니다">
              <p>적립형은 월납 전기납이고, 식과 값은 기본보험료 1원당이라 맨 뒤에 기본보험료를 곱합니다.</p>
              <p>[＝ 적립액 계산]은 예시 셋(공시 · 평균공시 · 최저보증)의 계약자적립액 · 환급금과 산출 과정을 엽니다.</p>
            </Hint></b>
            <select className="inp" value={calcOn.sex ?? "M"} onChange={(e) => setCalcOn({ ...calcOn, sex: e.target.value as Sex })}><option value="M">남</option><option value="F">여</option></select>
            <select className="inp" value={calcOn.age} onChange={(e) => setCalcOn({ ...calcOn, age: Number(e.target.value) })}>{[20, 30, 40, 50, 60].map((a) => <option key={a} value={a}>{a}세</option>)}</select>
            <select className="inp" aria-label="보험기간" value={savingsTerm(sp, calcOn.payYears)} title="보험기간 — 전기납 월납 (M01 가입 조건의 보험기간)" onChange={(e) => setCalcOn({ ...calcOn, payYears: Number(e.target.value), freq: 12 })}>
              {savingsTerms(sp).map((y) => <option key={y} value={y}>{y}년 만기 (전기납)</option>)}
            </select>
            <select className="inp" aria-label="기본보험료" value={basePremium} title="월 기본보험료" onChange={(e) => setCalcOn({ ...calcOn, basePremium: Number(e.target.value) })}>
              {[...new Set([5e4, 1e5, 2e5, 3e5, 5e5, 1e6, basePremium])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>월 {krw(v)}</option>)}
            </select>
            {sp.benefits.some((b) => b.base !== "premium" && b.multiple !== undefined) && (
              <select className="inp" aria-label="보험가입금액" value={sumAssured} title="보험가입금액 — 정액 보장의 보장금액 = 가입금액 × 배수" onChange={(e) => setCalcOn({ ...calcOn, sumAssured: Number(e.target.value) })}>
                {(SUM_ASSURED.some(([v]) => v === sumAssured) ? SUM_ASSURED : [...SUM_ASSURED, [sumAssured, krw(sumAssured)] as [number, string]]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            )}
            <span className="trial-out">만기환급금 <b>{savCredited ? won0(savCredited.w) : "—"}</b>원 · 환급률 <b>{savCredited ? (savCredited.ratio * 100).toFixed(1) : "—"}</b>% <small>(공시이율 {pct(sp.savings!.credited)})</small></span>
            <button type="button" className="btn" onClick={onPremiumSheet}>＝ 적립액 계산</button>
          </div>
        ) : <>
        <div className="trial-bar">
          <b className="trial-title">산출 조건 <Hint tip="보험료를 계산해 보는 계약 한 점 — 조건 파일에 저장하지 않습니다">
            <p>성별 · 나이 · 보험기간 · 납입기간 · 납입방법 · 가입금액을 바꾸면 보험료가 바로 바뀝니다. 산출방법서의 정보가 아니라서 조건 파일에는 저장하지 않습니다.</p>
            <p>보험료 = 가입금액 × 배수의 담보 보험료 합{units.length > 1 ? " (주계약 + 특약)" : ""}, 담보마다 10원 미만 버림. 산출 과정 · 그래프 · 엑셀은 위 [＝ 보험료 계산].</p>
          </Hint></b>
          <select className="inp" value={calcOn.sex ?? "M"} onChange={(e) => setCalcOn({ ...calcOn, sex: e.target.value as Sex })}><option value="M">남</option><option value="F">여</option></select>
          <select className="inp" value={calcOn.age} onChange={(e) => setCalcOn({ ...calcOn, age: Number(e.target.value) })}>{[0, 20, 30, 40, 50, 60].map((a) => <option key={a} value={a}>{a}세</option>)}</select>
          {(() => {
            // ponytail: N년만기 상품은 전기납만 고른다 — 단기납이 있는 N년만기 상품이 생기면 termYears 를 따로 두고 년납 콤보를 되살린다
            if (yts.length)
              return (
                <select className="inp" aria-label="보험기간" value={yearTerm(sp, calcOn.payYears)} title="보험기간 — M01 가입 조건의 N년만기 가운데에서 고릅니다 (전기납)" onChange={(e) => setCalcOn({ ...calcOn, payYears: Number(e.target.value) })}>
                  {yts.map((y) => <option key={y} value={y}>{y}년 만기 (전기납)</option>)}
                </select>
              );
            const cur = benAges.length === 1 ? benAges[0] : undefined;
            const opts = [...new Set([...unitTermAges(unit), ...(cur !== undefined ? [cur] : [])])].sort((a, b) => b - a);
            const name = `보험기간${units.length > 1 ? ` (${unit})` : ""}`;
            if (cur === undefined || opts.length <= 1)
              return <span className="inp trial-fixed" title={`${name} — M01 가입 조건에서 정합니다${cur !== undefined && cur >= WHOLE_LIFE_AGE ? " (종신 — 고정)" : ""}`}>{cur !== undefined ? endAgeLabel(cur) : `담보별 (${benAges.map(endAgeLabel).join(" · ")})`}</span>;
            return (
              <select className="inp" value={cur} title={`${name} — M01 가입 조건의 보험기간 가운데에서 고릅니다(그 단위 담보의 보험기간이 바뀝니다)`} aria-label={name}
                onChange={(e) => { const v = Number(e.target.value); onEdit(unitIdxs.filter((i) => num(bens[i]?.endAge) === cur).map((i) => ({ path: ["benefits", i, "endAge"] as YamlPath, value: v }))); }}>
                {opts.map((a) => <option key={a} value={a}>{endAgeLabel(a)}</option>)}
              </select>
            );
          })()}
          {!yts.length && <select className="inp" value={calcOn.payYears} onChange={(e) => setCalcOn({ ...calcOn, payYears: Number(e.target.value) })}>{[5, 10, 15, 20, 30].map((a) => <option key={a} value={a}>{a}년납</option>)}</select>}
          <select className="inp" value={calcOn.freq} onChange={(e) => setCalcOn({ ...calcOn, freq: Number(e.target.value) })}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          <select className="inp" value={sumAssured} title="보험가입금액 — 담보의 보장금액 = 가입금액 × 배수" onChange={(e) => setCalcOn({ ...calcOn, sumAssured: Number(e.target.value) })}>
            {(SUM_ASSURED.some(([v]) => v === sumAssured) ? SUM_ASSURED : [...SUM_ASSURED, [sumAssured, krw(sumAssured)] as [number, string]]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <span className="trial-out">10만원당 <b>{won0(totalPer100k)}</b>원 · {PAY_METHODS.find(([v]) => v === calcOn.freq)?.[1] ?? "회당"} <b>{won0(calc.premium)}</b>원</span>
          {/* 납입방법별 보험료 — 펼칠 때만 계산한다(납입방법 넷을 한꺼번에 세우므로) */}
          <details className="trial-more" open={payOpen} onToggle={(e) => setPayOpen((e.currentTarget as HTMLDetailsElement).open)}>
            <summary>납입방법별 보험료</summary>
            {byPay && (
              <table className="trial-pay" title="납입방법마다 보험료 — 보험금의 현가는 같고 납입기수 N* 만 다르다">
                <tbody>
                  <tr>{byPay.map((r) => <th key={r.freq} className={r.freq === calcOn.freq ? "on" : ""}>{r.label}</th>)}</tr>
                  <tr>{byPay.map((r) => <td key={r.freq} className={r.freq === calcOn.freq ? "on" : ""}>{won0(r.premium)}원 <small>({won0(r.per100k)})</small></td>)}</tr>
                </tbody>
              </table>
            )}
          </details>
        </div>
        {/* 계약 단위 탭 — 주계약과 특약. 보장·납입 카드가 그 단위의 담보만 보이고, 엑셀은 단위마다 한 장 */}
        <div className="unit-tabs" role="tablist" aria-label="계약 단위">
          {units.map((u) => (
            <span key={u} className={`unit-tab ${u === unit ? "on" : ""}`}>
              <button type="button" role="tab" aria-selected={u === unit} onClick={() => setUnit(u)}>{u}<small>{calc.benefits.filter((x) => x.unit === u).length}담보 · {won0(calc.benefits.filter((x) => x.unit === u).reduce((s, x) => s + x.premium, 0))}원</small></button>
              {u !== MAIN_UNIT && <button type="button" className="sub-x" title="특약 삭제" onClick={() => removeRider(u)}>×</button>}
            </span>
          ))}
          <button type="button" className="btn" onClick={addRider} title="특약을 더합니다 — 그 이름의 담보가 생기고 탭이 됩니다">＋ 특약</button>
        </div>
        </>}
        {cards.map((card, i) => (
          <Card key={card.id} c={card} index={i} open={open.includes(card.id)} onToggle={() => toggle(card)} showF={formulasOn.includes(card.id)} onToggleF={() => toggleFormulas(card.id)} onDoc={() => onShowDoc(card.focus ?? card.paths)} />
        ))}
        {extra.length > 0 && <p className="px-1 text-xs text-muted-foreground">{extra.join(" · ")} 는 YAML 탭에서 고칩니다.</p>}
        <Lists />
      </div>
    </FormCtx.Provider>
  );
}

/** 칸에 붙는 추천 목록 */
function Lists() {
  const dl = (id: string, items: (string | number)[]) => <datalist id={id}>{items.map((x) => <option key={x} value={x} />)}</datalist>;
  return (
    <>
      {dl("dl-kind", ["표준형(완전 환급)", "저해지환급형", "무해지환급형"])}
      {dl("dl-category", ["생명보험 / 종신", "생명보험 / 정기", "생명보험 / 건강(진단)", "생명보험 / 건강(암)", "장기손해보험 / 장기질병", "장기손해보험 / 장기상해"])}
      {dl("dl-renewal", ["비갱신형", "갱신형 (10년 갱신)", "갱신형 (20년 갱신)"])}
      {dl("dl-term", ["80세만기", "90세만기", "100세만기", "110세만기", "종신", "10년만기", "20년만기", "30년만기"])}
      {dl("dl-endage", [80, 90, 100, 110])}
      {dl("dl-paylist", ["전기납", "일시납", "10년납", "20년납", "30년납", "10·15·20년납", "10·20·30년납", "5·10·15·20년납"])}
      {dl("dl-agerange", ["만15세 ~ 60세", "만15세 ~ 65세", "만15세 ~ 70세", "만15세 ~ (80-납입기간)세", "0세 ~ 60세", "20세 ~ 60세"])}
      {dl("dl-group", ["계약체결비용", "계약관리비용", "수금비용"])}
      {dl("dl-symbol", ["α_S", "α_P", "β_S", "β_G", "β′", "γ", "α", "β"])}
      {dl("dl-basis", ["보험가입금액", "기준연납순보험료", "매년 보험가입금액", "영업보험료"])}
      {dl("dl-phase", ["초년도", "납입중", "납입후"])}
      {dl("dl-section", ["계산기수", "보험료의 계산", "책임준비금의 계산", "해지환급금의 계산"])}
    </>
  );
}
