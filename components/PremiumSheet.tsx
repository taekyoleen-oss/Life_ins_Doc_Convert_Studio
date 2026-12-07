"use client";

import { PAY_METHODS, sheetsByUnit, type CalcContract, type CalcSheets } from "@/lib/methoddoc/calc";
import { calcXlsm } from "@/lib/methoddoc/calc-vba";
import { pythonBundle } from "@/lib/methoddoc/calc-py";
import { download } from "@/lib/export";
import { yearTerm, yearTerms, type MethodSpec } from "@/lib/methoddoc/spec";
import { savingsTerm, savingsTerms } from "@/lib/methoddoc/savings";

const SUM_ASSURED: [number, string][] = [[1e7, "1천만원"], [3e7, "3천만원"], [5e7, "5천만원"], [1e8, "1억원"], [2e8, "2억원"], [3e8, "3억원"], [5e8, "5억원"]];

const won = (v: number) => `${Math.round(v).toLocaleString("ko-KR")} 원`;

/** 계약 줄 — 성별·나이·기간·납입방법·가입금액(적립형은 보험기간·기본보험료)과 보험료 합계. 계약은 조건에 싣지 않는다 */
export function ContractBar({ spec, contract, setContract, calc }: { spec: MethodSpec; contract: CalcContract; setContract: (c: CalcContract) => void; calc: CalcSheets }) {
  const sav = !!spec.savings;
  const units = sheetsByUnit(calc);
  const put = (k: keyof CalcContract, v: string) => setContract({ ...contract, [k]: k === "sex" ? (v as "M" | "F") : Number(v) });
  return (
    <div className="calc-bar">
      <span className="text-[12px] font-semibold text-[#334155]">계약</span>
      <select className="inp w-auto py-0.5 text-xs" value={contract.sex ?? "M"} onChange={(e) => put("sex", e.target.value)}><option value="M">남</option><option value="F">여</option></select>
      <select className="inp w-auto py-0.5 text-xs" value={contract.age} onChange={(e) => put("age", e.target.value)}>{[0, 20, 30, 40, 50, 60].map((a) => <option key={a} value={a}>{a}세</option>)}</select>
      {sav ? <>
        <select className="inp w-auto py-0.5 text-xs" value={savingsTerm(spec, contract.payYears)} onChange={(e) => put("payYears", e.target.value)}>{savingsTerms(spec).map((a) => <option key={a} value={a}>{a}년 만기 (전기납)</option>)}</select>
        <select className="inp w-auto py-0.5 text-xs" value={calc.premium} title="월 기본보험료" onChange={(e) => put("basePremium", e.target.value)}>
          {[...new Set([5e4, 1e5, 2e5, 3e5, 5e5, 1e6, calc.premium])].sort((a, b) => a - b).map((v) => <option key={v} value={v}>월 {v.toLocaleString("ko-KR")}원</option>)}
        </select>
      </> : <>
      {yearTerms(spec).length
        ? <select className="inp w-auto py-0.5 text-xs" aria-label="보험기간" value={yearTerm(spec, contract.payYears)} onChange={(e) => put("payYears", e.target.value)}>{yearTerms(spec).map((a) => <option key={a} value={a}>{a}년 만기 (전기납)</option>)}</select>
        : <select className="inp w-auto py-0.5 text-xs" value={contract.payYears} onChange={(e) => put("payYears", e.target.value)}>{[5, 10, 15, 20, 30].map((a) => <option key={a} value={a}>{a}년납</option>)}</select>}
      <select className="inp w-auto py-0.5 text-xs" value={contract.freq} onChange={(e) => put("freq", e.target.value)}>{PAY_METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <select className="inp w-auto py-0.5 text-xs" value={contract.sumAssured ?? 1e8} title="보험가입금액 — 보장금액 = 가입금액 × 배수" onChange={(e) => put("sumAssured", e.target.value)}>
        {(SUM_ASSURED.some(([v]) => v === (contract.sumAssured ?? 1e8)) ? SUM_ASSURED : [...SUM_ASSURED, [contract.sumAssured ?? 1e8, `${(contract.sumAssured ?? 1e8).toLocaleString("ko-KR")}원`] as [number, string]]).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
      </>}
      <span className="fld-hint">조건에 저장하지 않습니다 — 계약 한 점은 계산할 때만 씁니다</span>
      {sav ? <span className="ml-auto calc-total">기본보험료 월 <b>{won(calc.premium)}</b> <small>값은 모두 기본보험료 1원당 — 원 = 값 × 기본보험료</small></span> : <span className="ml-auto calc-total">보험료 합계 <b>{won(calc.premium)}</b> <small>10만원당 {calc.per100k.toLocaleString("ko-KR")}원{units.length > 1 ? ` · ${units.map((u) => `${u.unit} ${won(u.premium)}`).join(" · ")}` : ""}</small></span>}
    </div>
  );
}

/** 산출 결과 내려받기 두 단추 — 엑셀(VBA 가 든 .xlsm) · 파이썬(스크립트 + 조건.csv · 위험률.csv 묶음 .zip) */
export function CalcDownloads({ spec, contract, calc, primary }: { spec: MethodSpec; contract: CalcContract; calc?: CalcSheets; primary?: boolean }) {
  const file = (spec.meta.productName || "상품").replace(/[\/:*?"<>|]/g, "_");
  return (
    <>
      <button className={primary ? "btn-primary" : "btn"} onClick={() => download(`${file}_보험료계산.xlsm`, calcXlsm(spec, contract, calc).bytes, "application/vnd.ms-excel.sheet.macroEnabled.12")}
        title="조건 · 위험률 · 계약 단위별 기수식 시트(수식) + 같은 계산의 VBA 모듈 — 매크로 사용 통합 문서. 「조건」의 가입나이 · 성별 · 납입기간 · 보험기간 · 납입주기 · 만기 나이를 고치면 수식이 따라옵니다(줄은 상품의 가장 긴 보장기간까지 — 넘으면 「틀 확인」이 알립니다)">엑셀/VBA 내려받기 (.xlsm)</button>
      <button className="btn" onClick={() => download(`${file}_파이썬.zip`, pythonBundle(spec, contract, file, calc), "application/zip")}
        title="일괄 산출 스크립트(.py)와 같은 폴더에서 읽는 조건.csv · 위험률.csv — 값을 고쳐 다시 돌릴 수 있습니다">파이썬 내려받기 (.zip)</button>
    </>
  );
}
