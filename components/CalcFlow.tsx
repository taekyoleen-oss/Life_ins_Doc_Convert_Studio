"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { calcFlow, compareFlow, pythonCompare, type FlowModule } from "@/lib/methoddoc/calc-flow";
import { ownWorkbookResults, workbookResults } from "@/lib/methoddoc/calc-xlsx";
import { CalcDownloads, ContractBar } from "./PremiumSheet";
import PythonPanel from "./PythonPanel";
import { Summary, VbaView } from "./CalcViews";
import { sheetsByUnit, type CalcContract } from "@/lib/methoddoc/calc";
import { subSup } from "@/lib/methoddoc/render";
import { unitNames, type MethodSpec } from "@/lib/methoddoc/spec";
import { readXlsxAll } from "@/lib/sheet";
import { formulaHtml } from "./DocPreview";
import { loadPyodide, type Pyodide } from "./PythonPanel";
import FlowPremium from "./FlowPremium";
import "./calc-flow.css";

/** 오른쪽 탭 — 모듈(문서 정보 · 상품 기본 정보) · 요약 · 그래프 · 대표연령 · 조건별 보험료 · 기수식(모듈별) · 파이썬 · VBA */
const SIDE_TABS = [["mod", "모듈"], ["sum", "요약 · 그래프"], ["rep", "대표연령 보험료"], ["grid", "조건별 보험료"], ["fx", "기수식"], ["py", "파이썬"], ["vba", "VBA"]] as const;
type SideTab = (typeof SIDE_TABS)[number][0];
/** 흐름도 : 오른쪽 너비 — 이 브라우저에 기억 */
const SPLIT_KEY = "life_ins_doc_convert_studio:flow-split", SPLIT0 = 0.46;
const readSplit = () => { try { const v = Number(localStorage.getItem(SPLIT_KEY)); return v > 0 && v < 1 ? v : SPLIT0; } catch { return SPLIT0; } };

/**
 * 산출 흐름 — 보험료 산출을 이어진 상자(모듈)로 보인다. 통계 프로그램의 흐름도처럼 상자를 누르면 그 단계의 설명 · 식 · 파이썬 코드 · 산출 값이 나온다.
 * 값은 앱이 식으로 낸 것(`calcFlow` ← calcSheets), 코드는 내려받는 .py 와 같은 셀(calcPython)이다 — 이 창은 새로 계산하지 않는다.
 * [▶ 차례로 실행]은 그 셀을 브라우저 안의 파이썬(Pyodide)으로 돌리고, [비교]는 앱 · 파이썬 · 엑셀(엑셀에서 열어 저장한 파일)을 맞댄다.
 */
type Run = { state: "idle" | "running" | "done" | "error"; out: string };
const IDLE: Run = { state: "idle", out: "" };

const W = 172, H = 60, GX = 14, GY = 34, GAP = 28, PAD = 16;
/** 보장 갈래 안의 자리 — [줄, 칸] */
const SPOT: Record<string, [number, number]> = { cond: [2, 0], surv: [3, 0], ben: [4, 0], pay: [4, 1], cover: [5, 0], prem: [6, 0], res: [7, 1], risk: [2, 0], parts: [3, 0], av: [4, 0], refund: [5, 0] };

const num = (v: number | string, digits = 6) => {
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "—";
  if (v !== 0 && Math.abs(v) < 1e-7) return v.toExponential(2);
  return v.toLocaleString("ko-KR", { maximumFractionDigits: digits });
};

/** [＝ 보험료 계산] 이 여는 창 — 왼쪽 흐름도, 오른쪽은 처음에 요약 · 그래프 */
export default function CalcFlow({ spec, contract, setContract, onClose }: { spec: MethodSpec; contract: CalcContract; setContract: (c: CalcContract) => void; onClose: () => void }) {
  const flow = useMemo(() => calcFlow(spec, contract), [spec, contract]);
  const units = useMemo(() => sheetsByUnit(flow.calc), [flow]);
  const [unitAt, setUnitAt] = useState(0);
  /** 고른 상자의 id — "compare" 면 비교 표 */
  const [view, pickView] = useState("doc");
  const [side, setSideRaw] = useState<SideTab>("sum");
  /** 보험료 탭은 처음 열 때 만들고, 뒤로는 숨겨 둔다 — 탭을 오가도 고른 값 · 표를 다시 세지 않게 */
  const [premTab, setPremTab] = useState<"rep" | "grid" | null>(null);
  const setSide = (id: SideTab) => { setSideRaw(id); if (id === "rep" || id === "grid") setPremTab(id); };
  /**
   * 상자를 고르면 오른쪽은 [기수식] 탭의 그 모듈로 — 파이썬 · VBA 탭을 보고 있으면 그 탭에서 그 모듈의 코드로. 비교는 늘 [기수식] 탭.
   * 다른 계약 단위의 모듈(비교 표에서 고른 것)이면 그 단위 탭으로
   */
  const setView = (id: string) => {
    pickView(id);
    if (id === "compare" || (side !== "py" && side !== "vba")) setSide("fx");
    const lane = flow.modules.find((m) => m.id === id)?.lane;
    const at = lane ? units.findIndex((u) => u.sheets.some((s) => s.id === lane)) : -1;
    if (at >= 0) setUnitAt(at);
  };
  const [split, setSplitRaw] = useState(readSplit);
  const setSplit = (v: number) => { setSplitRaw(v); try { localStorage.setItem(SPLIT_KEY, String(v)); } catch { /* 저장소를 못 쓰면 이번 창에서만 */ } };
  const [runs, setRuns] = useState<Run[]>(() => flow.cells.map(() => IDLE));
  const [status, setStatus] = useState("");
  const [xl, setXl] = useState<{ name: string; values: Record<string, number> } | null>(null);
  const [xlNote, setXlNote] = useState("");
  /** 지금 내려받는 엑셀의 수식을 앱 안에서 계산한 값 — 올린 파일이 없을 때의 엑셀 값(비교를 처음 열 때 한 번 센다) */
  const [own, setOwn] = useState<Record<string, number> | null>(null);
  const py = useRef<Pyodide | null>(null);
  useEffect(() => { setRuns(flow.cells.map(() => IDLE)); setXl(null); setXlNote(""); setOwn(null); }, [flow]);

  const unit = units[Math.min(unitAt, units.length - 1)];
  const lanes = useMemo(() => (unit?.sheets ?? []).map((s) => s.id), [unit]);
  const shown = useMemo(() => flow.modules.filter((m) => !m.lane || lanes.includes(m.lane)), [flow, lanes]);
  const place = useMemo(() => {
    const laneW = flow.savings ? W : 2 * W + GX, last = flow.savings ? 6 : 8;
    const lanesW = Math.max(lanes.length * (laneW + GAP) - GAP, 0);
    const width = Math.max(lanesW, 2 * W + GX) + 2 * PAD, mid = width / 2, x0 = (width - lanesW) / 2;
    const y = (row: number) => PAD + row * (H + GY);
    const pos = new Map<string, { x: number; y: number }>();
    for (const m of shown) {
      if (m.id === "doc") pos.set(m.id, { x: mid - W / 2, y: y(0) });
      else if (m.id === "basis") pos.set(m.id, { x: mid - W - GX / 2, y: y(1) });
      else if (m.id === "rates") pos.set(m.id, { x: mid + GX / 2, y: y(1) });
      else if (m.id === "total") pos.set(m.id, { x: mid - W / 2, y: y(last) });
      else { const [row, col] = SPOT[m.kind]; pos.set(m.id, { x: x0 + lanes.indexOf(m.lane!) * (laneW + GAP) + col * (W + GX), y: y(row) }); }
    }
    return { pos, width, height: y(last) + H + PAD, laneX: (i: number) => x0 + i * (laneW + GAP), laneY: y(2) - 17 };
  }, [flow, lanes, shown]);

  const last = runs[runs.length - 1];
  const pyVals = last?.state === "done" ? pythonCompare(last.out) : undefined;
  useEffect(() => {
    if (view !== "compare" || own) return;
    const id = setTimeout(() => { try { setOwn(ownWorkbookResults(spec, flow.calc).values); } catch { setOwn({}); } }, 0);
    return () => clearTimeout(id);
  }, [view, own, spec, flow]);
  const xlVals = xl?.values ?? own ?? undefined;
  const cmp = useMemo(() => compareFlow(flow.compare, pyVals, xlVals), [flow, pyVals, xlVals]);
  const done = runs.filter((r) => r.state === "done").length;

  /**
   * 처음(계약·기초율)부터 그 셀까지 차례로 실행 — 늘 처음부터라 앞서 돌린 값(이 창 · 보험료 계산 창의 Python)이 섞이지 않는다.
   * 실행 중에는 다시 누르지 못한다(두 실행이 섞이면 합계가 틀려진다)
   */
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const runTo = async (upTo: number) => {
    if (running.current) return;
    running.current = true; setBusy(true);
    try {
      if (!py.current) {
        setStatus("파이썬 실행기를 처음 한 번 받는 중입니다 (10~20 MB) — 다음부터는 바로 실행됩니다…");
        py.current = await loadPyodide();
        setStatus("");
      }
      const p = py.current;
      for (let i = 0; i <= upTo; i++) {
        setRuns((rs) => rs.map((r, k) => (k === i ? { state: "running", out: "" } : k > i ? IDLE : r)));
        let out = "";
        p.setStdout({ batched: (s) => { out += `${s}\n`; } });
        p.setStderr({ batched: (s) => { out += `${s}\n`; } });
        try {
          await new Promise((r) => setTimeout(r));   // 상자의 상태 점이 한 단계씩 바뀌어 보이게
          p.runPython(flow.cells[i].code);
          setRuns((rs) => rs.map((r, k) => (k === i ? { state: "done", out } : r)));
        } catch (e) {
          setRuns((rs) => rs.map((r, k) => (k === i ? { state: "error", out: `${out}${e instanceof Error ? e.message : String(e)}` } : r)));
          const bad = flow.modules.find((m) => m.cell === i);
          if (bad) setView(bad.id);
          return;
        }
      }
    } catch (e) { setStatus(e instanceof Error ? e.message : String(e)); }
    finally { running.current = false; setBusy(false); }
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const r = workbookResults(flow.calc, await readXlsxAll(new Uint8Array(await f.arrayBuffer())));
      const got = flow.compare.some((x) => x.key in r.values);
      setXl(got ? { name: f.name, values: r.values } : null);
      setXlNote([...r.problems, ...(r.empty || !got ? ["이 파일에는 아직 계산값이 없습니다 — 엑셀에서 한 번 열어 저장한 뒤 올리세요 (앱이 만든 파일에는 수식만 있고, 엑셀이 열 때 계산합니다)"] : [])].join(" / "));
    } catch (e) { setXl(null); setXlNote(`엑셀 파일을 읽지 못했습니다 — ${e instanceof Error ? e.message : String(e)}`); }
  };

  const dot = (m: FlowModule) => {
    const r = m.cell < 0 ? undefined : runs[m.cell];
    return m.status === "error" || r?.state === "error" || cmp.first?.module === m.id ? "err" : r?.state === "running" ? "run" : r?.state === "done" ? "done" : m.status === "warn" ? "warn" : "idle";
  };

  const body = (
      <>
        <header className="calc-head">
          <h2>보험료 산출 <span>{spec.meta.productName || "(이름 없음)"} — 왼쪽은 보험료가 나오는 차례(산출 흐름)입니다. 상자를 누르면 오른쪽 [기수식] 탭에서 그 단계의 식 · 값이 나옵니다 (파이썬 · VBA 탭을 보고 있으면 그 탭의 코드로)</span></h2>
          <button className="btn-primary" disabled={busy} onClick={() => runTo(flow.cells.length - 1)} title="모든 단계를 위에서부터 브라우저 안의 파이썬으로 실행합니다">{busy ? "실행 중…" : "▶ 차례로 실행"}</button>
          <CalcDownloads spec={spec} contract={contract} calc={flow.calc} />
          <button className={view === "compare" ? "btn-primary" : "btn"} onClick={() => setView("compare")}>앱 · 파이썬 · 엑셀 비교</button>
          <button className="btn" onClick={onClose}>닫기</button>
        </header>
        <ContractBar spec={spec} contract={contract} setContract={setContract} calc={flow.calc} />
        <p className="fld-hint">
          단계 {done}/{flow.cells.length} 실행됨.
          <span className="flow-legend"><i className="flow-dot flow-idle" />실행 전 <i className="flow-dot flow-run" />실행 중 <i className="flow-dot flow-done" />파이썬으로 실행함 <i className="flow-dot flow-warn" />확인할 것 <i className="flow-dot flow-err" />오류 · 값이 갈림</span>
          {status && <b className="ml-2 text-amber-700">{status}</b>}
        </p>
        {units.length > 1 && (
          <div className="calc-tabs" role="tablist" aria-label="계약 단위">
            {units.map((u, i) => <button key={u.unit} role="tab" aria-selected={u === unit} className={u === unit ? "on" : ""} onClick={() => setUnitAt(i)}>{u.unit}<small>{u.sheets.length}개 {flow.savings ? "예시" : "보장"}</small></button>)}
          </div>
        )}
        <div className="calc-body flow-body" style={{ "--flow-split": `${(split * 100).toFixed(1)}%` } as CSSProperties}>
          <div className="flow-map thin-scroll">
            <div className="flow-canvas" style={{ width: place.width, height: place.height }}>
              <svg width={place.width} height={place.height} aria-hidden>
                <defs><marker id="flow-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L8 4L0 8z" fill="#7c93ab" /></marker></defs>
                {flow.links.map(([a, b]) => {
                  const p = place.pos.get(a), q = place.pos.get(b);
                  if (!p || !q) return null;
                  const x1 = p.x + W / 2, y1 = p.y + H, x2 = q.x + W / 2, y2 = q.y - 2, my = (y1 + y2) / 2;
                  return <path key={`${a}>${b}`} d={`M${x1} ${y1}C${x1} ${my} ${x2} ${my} ${x2} ${y2}`} fill="none" stroke="#7c93ab" strokeWidth="1.4" markerEnd="url(#flow-arrow)" />;
                })}
              </svg>
              {(unit?.sheets ?? []).map((s, i) => <span key={s.id} className="flow-lane" style={{ left: place.laneX(i), top: place.laneY }}>{s.name}</span>)}
              {shown.map((m) => {
                const p = place.pos.get(m.id)!;
                return (
                  <button key={m.id} type="button" data-flow={m.id} className={`flow-box flow-k-${m.lane ? "lane" : "common"} ${view === m.id ? "on" : ""}`} style={{ left: p.x, top: p.y, width: W, height: H }}
                    aria-label={`${m.laneName ? `${m.laneName} — ` : ""}${m.name}`} aria-pressed={view === m.id} onClick={() => setView(m.id)}>
                    <b><i className={`flow-dot flow-${dot(m)}`} />{m.name}</b>
                    <small>{m.headline}</small>
                  </button>
                );
              })}
            </div>
          </div>
          <SplitBar value={split} onChange={setSplit} />
          <div className="flow-side thin-scroll">
            <div className="calc-tabs flow-side-tabs" role="tablist" aria-label="오른쪽 보기">
              {SIDE_TABS.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={side === id} className={side === id ? "on" : ""} onClick={() => setSide(id)}>{label}</button>)}
            </div>
            {side === "mod" && <InfoView spec={spec} />}
            {side === "fx" && (view === "compare" ? (
              <Compare cmp={cmp} ran={!!pyVals} xl={xl} own={!!own} note={xlNote} onUpload={upload} onReset={() => { setXl(null); setXlNote(""); }} onPick={setView} />
            ) : (
              <FxView modules={shown} focus={view} name={(id) => { const x = flow.modules.find((o) => o.id === id); return x ? `${x.laneName ? `${x.laneName} — ` : ""}${x.name}` : id; }} onPick={setView} />
            ))}
            {side === "sum" && <Summary spec={spec} contract={contract} />}
            {side === "py" && <PythonPanel spec={spec} contract={contract} focus={view} />}
            {side === "vba" && <VbaView spec={spec} contract={contract} calc={flow.calc} file={(spec.meta.productName || "상품").replace(/[\\/:*?"<>|]/g, "_")} focus={view === "compare" ? undefined : view} />}
            {/* 계약 줄이 바뀌면 그 값으로 새로 시작한다(key) */}
            {premTab && <div hidden={side !== "rep" && side !== "grid"}><FlowPremium key={JSON.stringify(contract)} spec={spec} contract={contract} tab={premTab} /></div>}
          </div>
        </div>
      </>
  );
  return (
    <div className="modal-back calc-full-back no-print" style={{ zIndex: 85 }} onClick={onClose}>
      <div className="modal calc-modal calc-full" role="dialog" aria-label="산출 흐름" onClick={(e) => e.stopPropagation()}>{body}</div>
    </div>
  );
}

/** [기수식] 탭 — 지금 계약 단위의 모듈을 흐름 차례로, 고른 모듈을 비추고 그 자리로 */
function FxView({ modules, focus, name, onPick }: { modules: FlowModule[]; focus: string; name: (id: string) => string; onPick: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector(`[data-module="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: "start" }); }, [focus, modules]);
  return (
    <div ref={box} className="flow-fx" aria-label="기수식">
      {modules.map((m) => <section key={m.id} data-module={m.id} className={`flow-fx-sec ${m.id === focus ? "code-focus" : ""}`}><Detail m={m} name={name} onPick={onPick} /></section>)}
    </div>
  );
}

function Detail({ m, name, onPick }: { m: FlowModule; name: (id: string) => string; onPick: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const rows = Math.max(0, ...m.cols.map((c) => c.values.length));
  return (
    <>
      <h3 className="flow-title">{m.laneName && <span>{m.unit} · {m.laneName}</span>}{m.name}</h3>
      <p className="flow-desc">{m.desc}</p>
      <dl className="flow-facts">
        <dt>받는 값</dt><dd>{m.takes}</dd>
        <dt>내는 값</dt><dd>{m.gives}</dd>
        <dt>산출방법서</dt><dd>{m.section}</dd>
        {m.inputs.length > 0 && <><dt>앞 단계</dt><dd>{m.inputs.map((id) => <button key={id} type="button" className="flow-link" onClick={() => onPick(id)}>{name(id)}</button>)}</dd></>}
      </dl>
      {m.notes.map((n) => <p key={n} className="calc-warn">{n}</p>)}

      {m.formulas.length > 0 && (
        <section>
          <h4>식 <small>산출방법서에 실린 그대로 — 이 식이 곧 계산입니다</small></h4>
          {m.formulas.map((f, i) => <div key={i} className="formula-preview" dangerouslySetInnerHTML={{ __html: formulaHtml(f) }} />)}
        </section>
      )}

      {(m.values.length > 0 || m.cols.length > 0) && (
        <section>
          <h4>산출 값 <small>앱이 위의 식으로 낸 값</small></h4>
          {m.values.length > 0 && (
            <table className="calc-table">
              <tbody>{m.values.map((v, i) => <tr key={i}><td>{v.sym && <b dangerouslySetInnerHTML={{ __html: subSup(v.sym) }} />} {v.label}</td><td className="num">{num(v.value, v.digits)}</td></tr>)}</tbody>
            </table>
          )}
          {m.cols.length > 0 && (
            <>
              <div className="flow-grid thin-scroll">
                <table className="calc-table">
                  <thead><tr><th>t</th><th>연령</th>{m.cols.map((c) => <th key={c.sym} title={c.label}><span dangerouslySetInnerHTML={{ __html: subSup(c.sym) }} /><small>{c.label}</small></th>)}</tr></thead>
                  <tbody>
                    {Array.from({ length: all ? rows : Math.min(rows, 12) }, (_, t) => (
                      <tr key={t}><td>{t}</td><td className="num">{m.ages[t] ?? (m.ages[0] ?? 0) + t}</td>{m.cols.map((c) => <td key={c.sym} className="num">{c.values[t] === undefined ? "" : num(c.values[t], c.digits)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {rows > 12 && <button type="button" className="btn flow-more" onClick={() => setAll((v) => !v)}>{all ? "앞 12줄만 보기" : `모두 보기 (${rows}줄)`}</button>}
            </>
          )}
        </section>
      )}
    </>
  );
}

/** [모듈] 탭 — 처음 화면 조건의 M00 문서 정보와 M01 상품 기본 정보(계산 없음) */
function InfoView({ spec }: { spec: MethodSpec }) {
  const { meta, product: p } = spec;
  const rows = (xs: [string, string | undefined][]) => xs.filter(([, v]) => v);
  const doc = rows([["상품명", meta.productName], ["종류", meta.kind], ["회사", meta.insurer], ["판", meta.version], ["작성일", meta.date], ["비고", meta.note]]);
  const prod = rows([["보험의 종류", p?.category], ["보험종목", p?.types?.join(" · ")], ["보험료 납입주기", p?.payFreqs?.join(" · ")], ["보험가입금액 한도", p?.sumLimit], ["갱신", p?.renewal], ["계약 단위", unitNames(spec).join(" · ")]]);
  const terms = p?.terms ?? [];
  const label = terms.some((r) => r.label), female = terms.some((r) => r.ageF);
  const kv = (xs: [string, string | undefined][], aria: string) => (
    <table className="calc-table flow-info" aria-label={aria}><tbody>{xs.map(([k, v]) => <tr key={k}><th className="txt">{k}</th><td className="txt">{v}</td></tr>)}</tbody></table>
  );
  return (
    <div className="flow-infos">
      <h3 className="flow-title">문서 정보 <small>M00</small></h3>
      {doc.length ? kv(doc, "문서 정보") : <p className="fld-hint">적은 문서 정보가 없습니다.</p>}
      <h3 className="flow-title">상품 기본 정보 <small>M01</small></h3>
      {prod.length > 0 && kv(prod, "상품 기본 정보")}
      {terms.length > 0 && (
        <table className="calc-table flow-info" aria-label="가입 조건">
          <thead><tr>{label && <th>구분</th>}<th>보험기간</th><th>보험료 납입기간</th><th>{female ? "가입나이(남)" : "가입나이"}</th>{female && <th>가입나이(여)</th>}</tr></thead>
          <tbody>{terms.map((r, i) => <tr key={i}>{label && <td className="txt">{r.label ?? "—"}</td>}<td className="txt">{r.term || "—"}</td><td className="txt">{r.pay || "—"}</td><td className="txt">{r.age || "—"}</td>{female && <td className="txt">{r.ageF || r.age || "—"}</td>}</tr>)}</tbody>
        </table>
      )}
      <p className="fld-hint">처음 화면 조건 카드 M00 · M01 에 적은 그대로입니다. 고치려면 창을 닫고 그 카드에서 고칩니다.</p>
    </div>
  );
}

function Compare({ cmp, ran, xl, own, note, onUpload, onReset, onPick }: { cmp: ReturnType<typeof compareFlow>; ran: boolean; xl: { name: string } | null; own: boolean; note: string; onUpload: (f?: File) => void; onReset: () => void; onPick: (id: string) => void }) {
  const any = ran || !!xl || own;
  return (
    <>
      <h3 className="flow-title">앱 · 파이썬 · 엑셀 비교</h3>
      <p className="flow-desc">같은 식을 세 가지로 계산해 값이 같은지 봅니다. 앱은 산출방법서의 식을 바로 읽어 낸 값입니다.</p>
      <ol className="flow-steps">
        <li><b>파이썬</b> — 맨 위 [▶ 차례로 실행]을 누르면 채워집니다. {ran ? "실행했습니다." : "아직 실행 전입니다."}</li>
        <li><b>엑셀</b> — {xl ? <>올린 파일 <em>{xl.name}</em> 의 값입니다. <button type="button" className="flow-link" onClick={onReset}>지금 엑셀로 되돌리기</button></>
          : <>지금 내려받는 엑셀(.xlsm)의 수식을 앱 안에서 계산한 값입니다{own ? "" : " (계산 중…)"}. 엑셀에서 고쳐 저장한 파일을 올리면 그 값으로 견줍니다.</>}{" "}
          <label className="btn flow-upload">고친 엑셀 올리기<input type="file" accept=".xlsx,.xlsm" aria-label="엑셀 계산 파일" hidden onChange={(e) => { onUpload(e.target.files?.[0]); e.target.value = ""; }} /></label></li>
      </ol>
      {note && <p className="calc-warn">{note}</p>}
      {any && (cmp.first
        ? <p className="calc-warn flow-verdict">값이 갈립니다 — 처음 갈리는 곳은 <button type="button" className="flow-link" onClick={() => onPick(cmp.first!.module)}>{cmp.first.group} · {cmp.first.label}</button> 입니다. 그 단계의 식과 코드를 확인하세요.</p>
        : <p className="flow-verdict flow-same">견준 값이 모두 같습니다.</p>)}
      <table className="calc-table flow-cmp">
        <thead><tr><th>값</th><th>앱 (식)</th><th>파이썬</th><th>엑셀</th><th>차이</th></tr></thead>
        <tbody>
          {cmp.rows.map((r, i) => (
            <FragmentRow key={r.key} head={i === 0 || cmp.rows[i - 1].group !== r.group ? r.group : undefined}>
              <tr className={r.ok ? "" : r === cmp.first ? "flow-bad flow-first" : "flow-bad"} data-key={r.key}>
                <td><button type="button" className="flow-link" onClick={() => onPick(r.module)} title="이 값이 나오는 단계 보기">{r.label}</button></td>
                <td className="num">{num(r.app, r.digits)}</td>
                <td className="num">{r.py !== undefined ? num(r.py, r.digits) : ran ? "—" : "실행 전"}</td>
                <td className="num">{r.xl !== undefined ? num(r.xl, r.digits) : xl || own ? "—" : "계산 중"}</td>
                <td className="num">{r.diff === undefined ? "" : r.ok ? "같음" : r.diff.toExponential(2)}</td>
              </tr>
            </FragmentRow>
          ))}
        </tbody>
      </table>
    </>
  );
}

/**
 * 흐름도와 오른쪽 사이 세로 막대 — 끌거나 ←→ 키로 너비를 바꾸고, 두 번 누르면 처음 비율로.
 * 양쪽에 최소 너비(흐름도 220px · 오른쪽 320px)를 둔다. Studio 의 창 막대(Splitter)와 같은 모양(.split)
 */
function SplitBar({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const clamp = (v: number, width: number) => Math.min(Math.max(v, 0.15, 220 / width), 0.85, 1 - 320 / width);
  const width = (el: Element) => el.parentElement!.getBoundingClientRect().width;
  return (
    <div role="separator" tabIndex={0} aria-orientation="vertical" aria-valuenow={Math.round(value * 100)} aria-valuemin={15} aria-valuemax={85} aria-label="흐름도와 설명 사이 구분선"
      className="split split-x flow-split" title="끌어서 흐름도와 오른쪽 너비를 바꿉니다 (← → 키 · 두 번 누르면 처음대로)"
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const r = e.currentTarget.parentElement!.getBoundingClientRect();
        onChange(clamp((e.clientX - r.left) / r.width, r.width));
      }}
      onKeyDown={(e) => {
        const d = ({ ArrowLeft: -0.02, ArrowRight: 0.02 } as Record<string, number>)[e.key];
        if (d) { e.preventDefault(); onChange(clamp(value + d, width(e.currentTarget))); }
      }}
      onDoubleClick={() => onChange(SPLIT0)} />
  );
}

function FragmentRow({ head, children }: { head?: string; children: ReactNode }) {
  return <>{head !== undefined && <tr className="flow-group"><th colSpan={5} className="txt">{head}</th></tr>}{children}</>;
}
