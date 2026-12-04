import { parseDocument } from "yaml";

/**
 * 조건 샘플. 사용자가 고쳐 쓰는 견본이라 YAML 글 그대로 둔다(주석이 작성법 안내다).
 * 값은 flexible_insurance 설계기 레시피와 같다 — 두 앱의 산출방법서를 맞대어 볼 수 있게.
 */

const EXPENSES = `expenses:           # 기호: α_S α_P β_S β_G β′ γ (산출방법서형) 또는 α β γ
  - { group: 계약체결비용, symbol: α_S, basis: 보험가입금액, rate: 1%, phase: 초년도 }
  - { group: 계약체결비용, symbol: α_P, basis: 기준연납순보험료, times: 1배, phase: 초년도 }
  - { group: 계약관리비용, symbol: β_S, basis: 매년 보험가입금액, rate: 1.5/1000, phase: 납입중 }
  - { group: 계약관리비용, symbol: β_G, basis: 영업보험료, rate: 4.5%, phase: 납입중 }
  - { group: 계약관리비용, symbol: β′, basis: 매년 보험가입금액, rate: 1/1000, phase: 납입후 }
  - { group: 수금비용, symbol: γ, basis: 영업보험료, rate: 2.5% }`;

/** 입력 화면의 [산출방법서형 6줄 넣기] — 자유설계보험 사업비(α_S·α_P·β_S·β_G·β′·γ)와 같은 기호 */
export const EXPENSE_PRESET = (parseDocument(EXPENSES).toJS() as { expenses: Record<string, unknown>[] }).expenses;

const NOTES = `surrender:
  deductionYears: 7
  notes:
    - 해약공제 기준 신계약비는 적용기초율과 표준기초율로 구한 신계약비 중 작은 쪽으로 한다.
reserve:
  notes:
    - 회계연도말 보험료적립금은 적용기초율 적립금과 표준기초율 적립금 중 큰 금액으로 한다.
    - 연중 보간은 하지 않고 연말 기준으로 산출한다.`;

const Q = `  - id: q
    name: 사망률
    role: death
    source: 경험생명표(가상) 사망률`;

/** 리필종신보험 — 주요암 발생후 사망률(진단 나이별 경과 0 ~ 19년, 19년이 종국)과 진단 뒤 사망보험금 현가의 거슬러 올라가는 식 */
const QD = Array.from({ length: 20 }, (_, r) => `  - { id: qd${r}, name: 주요암 발생후 사망률 경과${r}년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 ${r}년째 (진단 나이별) }`).join("\n");
const CHAIN = Array.from({ length: 19 }, (_, j) => 18 - j).map((r) => `      A${r}_{x+t} = qd${r}_{x+t}·v^{½} + ( 1 − qd${r}_{x+t} )·v·A${r + 1}_{x+t}`).join("\n");

export interface Sample { id: string; label: string; hint: string; yaml: string }

/** 검산 기준 상품 — samples/09 · 자유설계보험 default-product 시험이 이 상품으로 두 앱을 맞대어 본다(첫 화면은 START_SAMPLE_ID) */
export const DEFAULT_SAMPLE_ID = "wholeCancer";

export const SAMPLES: Sample[] = [
  { id: "whole", label: "종신보험 (사망)", hint: "작성법 견본 — 유지자 둘(사망·80% 장해 / 사망) · 사망 보장 · 항목마다 설명 주석", yaml: `# 산출방법서 조건 — 종신보험
# 왼쪽을 고치면 오른쪽 산출방법서가 바로 바뀝니다. 이율·사업비는 "2.5%", "1.5/1000" 처럼 적습니다.
# 한 줄을 고르면 오른쪽에서 그 조건이 만든 부분이 노랗게 표시됩니다(반대 방향도 됩니다).
meta:
  productName: 종신보험
  kind: 표준형(완전 환급)
product:              # 가입 조건 — 산출방법서에 싣는 판매 범위(정보). 계산할 계약 한 점은 자유설계보험 M02 계약정보에서 정한다
  category: 생명보험 / 종신
  types: [표준형(완전 환급)]
  terms:              # 보험기간 · 보험료 납입기간 · 가입나이 (사업방법서 표와 같은 모양)
    - { term: 110세만기, pay: 10·15·20년납, age: 만15세 ~ 65세 }
    - { term: 110세만기, pay: 30년납, age: 만15세 ~ 50세 }
  payFreqs: [월납, 연납]
  sumLimit: 1천만원 ~ 10억원
  renewal: 비갱신형
basis:
  interest: 2.5%      # 적용(예정)이율
  standardInterest: 3.25%
  waiver: true        # 납입면제 — 80% 이상 장해 시 이후 보험료 면제. 납입자 = [납입] 유지자 lx(1)(사망 · 80% 장해 아닌 유지자)
  waiverRateIds: [r80]
rates:                # role: death 사망 · incidence 최초발생 · recurring 반복지급 · waiver 납입면제 · other 기타
${Q}
  - id: r80
    name: 80% 이상 장해율
    role: incidence
    source: 경험생명표(가상) 80%이상 재해장해율 + 질병장해율
${EXPENSES}
survivors:            # 유지자 lx(k) — 탈퇴 위험률로 줄어드는 사람 수(lx · Dx · Nx). 보험금은 이 가운데 하나를 대상자수로 고른다
  - id: s1            # lx(1) 사망, 80% 이상 장해 아닌 유지자 — 납입자: 보험료 납입기수(N*)에 쓴다(D′ · N′). 80% 장해면 이후 보험료 납입면제
    exitRateIds: [q, r80]   # 대상 위험률 — 위험률 합성 Q^{(1)} = min(1, q + r − q·r/2) (combos 에 적지 않으면 저절로 만든다)
    payFor: [주계약]
  - id: s2            # lx(2) 사망 아닌 유지자 — l_{x+t+1} = l_{x+t} × (1 − q). 보험금(사망)의 대상자수
    exitRateIds: [q]
benefits:
  - id: b1
    name: 사망
    role: death       # 사망형 — 대상자수 × 사망률
    multiple: 1       # 보장금액 = 보험가입금액 × 1배 (보험료·준비금은 1원당으로 내고 맨 뒤에 곱한다)
    endAge: 110       # 보험기간 — 종신(110세)
    survivorId: s2    # 대상자수 = lx(2)
    exitRateIds: [q]
${NOTES}
` },
  { id: "wholeCancer", label: "종신보험(암진단 포함)", hint: "기본 상품 — 사망·80% 장해(1배) + 암 진단(0.5배, 90일 면책) · 장해·암 진단 시 납입면제", yaml: `# 산출방법서 조건 — 종신보험(암진단 포함) · 이 앱의 기본 상품
# 왼쪽을 고치면 오른쪽 산출방법서가 바로 바뀝니다. 이율·사업비는 "2.5%", "1.5/1000" 처럼 적습니다.
# 한 줄을 고르면 오른쪽에서 그 조건이 만든 부분이 노랗게 표시됩니다(반대 방향도 됩니다).
meta:
  productName: 종신보험(암진단 포함)
  kind: 표준형(완전 환급)
product:              # 가입 조건 — 산출방법서에 싣는 판매 범위(정보). 계산할 계약 한 점은 자유설계보험 M02 계약정보에서 정한다
  category: 생명보험 / 종신
  types: [표준형(완전 환급)]
  terms:              # 보험기간 · 보험료 납입기간 · 가입나이 (사업방법서 표와 같은 모양)
    - { term: 110세만기, pay: 10·15·20년납, age: 만15세 ~ 65세 }
    - { term: 110세만기, pay: 30년납, age: 만15세 ~ 50세 }
  payFreqs: [월납, 연납]
  sumLimit: 1천만원 ~ 10억원
  renewal: 비갱신형
basis:
  interest: 2.5%      # 적용(예정)이율
  standardInterest: 3.25%
  waiver: true        # 납입면제 — 80% 이상 장해·암 진단 시 이후 보험료를 면제한다(사망은 계약 소멸 — 탈퇴로 줄어든다)
  waiverRateIds: [r80, rc]   # 납입면제 사유. 그 담보의 탈퇴 사유인 것은 탈퇴로 이미 줄었으므로 다시 빼지 않는다
rates:                # role: death 사망 · incidence 최초발생 · recurring 반복지급 · waiver 납입면제 · other 기타
${Q}
  - id: r80
    name: 80% 이상 장해율
    role: incidence
    source: 경험생명표(가상) 80%이상 재해장해율 + 질병장해율
  - id: rc
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
${EXPENSES}
benefits:
  - id: b1
    name: 사망·80% 이상 장해
    role: death       # 사망형 — 탈퇴 사유 전부에 같은 보험금
    multiple: 1       # 보장금액 = 보험가입금액 × 1배 — 보험료·준비금은 1원당으로 내고 맨 뒤에 가입금액 × 배수를 곱한다
    endAge: 110       # 보험기간 — 종신(110세)
    exitRateIds: [q, r80]   # 유지자수 = 1 − q − r + q·r/2 · 납입자수는 암 진단(납입면제)으로 더 준다
  - id: b2
    name: 암 진단
    role: incidence   # 진단형 — 기본 식(사망 + 암 진단이 탈퇴)
    multiple: 0.5     # 사망보험금의 50%
    endAge: 100
    waitDays: 90      # 면책·삭감 기간 90일, 지급 0% (면책) — 첫해 급부는 (1 − 3/12) 배. 50% 삭감이면 waitPayRatio: 50%
    exitRateIds: [q, rc]    # 급부 위험률 = 탈퇴 사유 가운데 암발생률 · 납입자수는 80% 이상 장해(납입면제)로 더 준다
${NOTES}
` },
  { id: "cancer", label: "암진단 보장보험 (무해지환급형 · 해지율 3%)", hint: "암 단일탈퇴 — 사망 시 책임준비금 지급 · 90일 면책 · 무해지", yaml: `# 산출방법서 조건 — 암진단 보장보험
# 사망 시에는 책임준비금을 지급하므로 사망은 급부·준비금에 순효과가 없다 → 암발생률만 탈퇴율로 쓰는 단일탈퇴.
meta:
  productName: 암진단 보장보험
  kind: 무해지환급형
product:
  category: 생명보험 / 건강(암)
  types: [1종(무해지환급형), 2종(표준형)]
  terms:
    - { term: 100세만기, pay: 10·20·30년납, age: 만15세 ~ 65세, ageF: 만15세 ~ 70세 }
  payFreqs: [월납, 연납]
  renewal: 비갱신형
basis:               # 기존 암보험 산출방법서(설계형 암보험 cancer-2026)와 같은 기초율·사업비
  interest: 3.25%
  standardInterest: 3.25%
  waiver: false
  lapse:
    - { label: 무해지환급형, rate: 3%, duringPayOnly: true }
  lowRatio: 0%        # 납입기간 중 해지환급금 = 표준형 × 0%
rates:
  - id: rc
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
expenses:
  - { group: 계약체결비용, symbol: α_S, basis: 보험가입금액, rate: 5/1000, phase: 초년도 }
  - { group: 계약체결비용, symbol: α_P, basis: 기준연납순보험료, times: 1배, phase: 초년도 }
  - { group: 계약관리비용, symbol: β_S, basis: 매년 보험가입금액, rate: 1.2/1000, phase: 납입중 }
  - { group: 계약관리비용, symbol: β_G, basis: 영업보험료, rate: 7%, phase: 납입중 }
  - { group: 계약관리비용, symbol: β′, basis: 매년 보험가입금액, rate: 1/1000, phase: 납입후 }
  - { group: 수금비용, symbol: γ, basis: 영업보험료, rate: 4% }
benefits:
  - id: b1
    name: 암 진단
    role: incidence
    multiple: 1
    endAge: 100
    waitDays: 90      # 면책·삭감 기간 — 90일 면책(지급 0%) → 첫해 급부 × 3/4
    exitRateIds: [rc]   # 단일탈퇴 — 사망은 탈퇴 사유에 넣지 않는다(사망 시 책임준비금 지급)
surrender:
  deductionYears: 7
  notes:
    - 해약공제 기준 신계약비는 적용기초율과 표준기초율로 구한 신계약비 중 작은 쪽으로 한다.
reserve:
  notes:
    - 사망 시에는 책임준비금을 지급하므로 사망은 급부 현가와 준비금에 순효과가 없다. 그래서 암발생률만 탈퇴율로 쓰는 단일탈퇴로 산출한다.
    - 회계연도말 보험료적립금은 적용기초율 적립금과 표준기초율 적립금 중 큰 금액으로 한다.
    - 연중 보간은 하지 않고 연말 기준으로 산출한다.
` },
  { id: "twoMajor", label: "2대질병 진단보험 (80세 만기)", hint: "뇌출혈·급성심근경색증 담보를 따로 — 납입자수는 1 − (1 − 뇌출혈)(1 − 급성심근경색증)", yaml: `# 산출방법서 조건 — 2대질병 진단보험
# 뇌출혈 진단과 급성심근경색증 진단을 따로 보장한다. 담보마다 그 질병이 아직 생기지 않은 사람(유지자수 l)에게 보험금을 준다.
# 보험료는 둘 중 하나라도 생기면 면제 — 납입자수의 질병 발생률은 F = 1 − (1 − 뇌출혈) × (1 − 급성심근경색증)(질병끼리 곱),
# 사망과는 Q′ = q + F − q·F/2(겹치는 부분 절반). 자동 식이 이 규칙으로 만든다.
meta:
  productName: 2대질병 진단보험
  kind: 표준형(완전 환급)
product:
  category: 생명보험 / 건강(진단)
  terms:
    - { term: 80세만기, pay: 10·15·20년납, age: 만15세 ~ 60세 }
  payFreqs: [월납]
  sumLimit: 1천만원 ~ 5천만원
  renewal: 비갱신형
basis:
  interest: 2.5%
  standardInterest: 3.25%
  waiver: true        # 뇌출혈 또는 급성심근경색증 진단 시 이후 보험료 면제
  waiverRateIds: [rs, ra]
rates:
${Q}
  - id: rs
    name: 뇌출혈 발생률
    role: incidence
    source: 경험생명표(가상) 뇌출혈 발생률
  - id: ra
    name: 급성심근경색증 발생률
    role: incidence
    source: 경험생명표(가상) 급성심근경색증 발생률
${EXPENSES}
benefits:
  - id: b1
    name: 뇌출혈 진단
    role: incidence
    multiple: 1
    endAge: 80
    exitRateIds: [q, rs]    # 뇌출혈이 아직 생기지 않은 생존자에게 지급 — 지급하면 이 담보는 소멸
  - id: b2
    name: 급성심근경색증 진단
    role: incidence
    multiple: 1
    endAge: 80
    exitRateIds: [q, ra]    # 급성심근경색증이 아직 생기지 않은 생존자에게 지급
${NOTES}
` },
  { id: "hospital", label: "입원보험(특약) · 암입원 1일당", hint: "반복지급(일당형) — 사망만 탈퇴 · 급부 = 암입원율 · 90일 면책", yaml: `# 산출방법서 조건 — 암입원특약
# 입원 1일당 정액. 입원은 여러 번 생겨도 담보가 소멸하지 않으므로 탈퇴 사유는 사망뿐이다.
# 급부 발생률 = 1일 기준 암입원율 × 365 = 한 해 기대 입원일수.
meta:
  productName: 암입원특약
  kind: 표준형(완전 환급)
product:
  category: 생명보험 / 특약(입원)
  terms:
    - { label: 암입원특약, term: 100세만기, pay: 10·20년납, age: 만15세 ~ 65세 }
  payFreqs: [월납]
  sumLimit: 1일당 1만원 ~ 5만원
  renewal: 비갱신형
basis:
  interest: 2.5%
  standardInterest: 3.25%
  waiver: false       # 특약은 납입면제·해지율을 적용하지 않는다
rates:
${Q}
  - id: ch
    name: 암입원율
    role: recurring
    source: 경험생명표(가상) 암입원율 × 365일
${EXPENSES}
benefits:
  - id: b1
    name: 암 입원(1일당)
    unit: 암입원특약
    role: recurring   # 반복지급 — 입원 1일마다 지급하고 담보는 그대로
    amount: 30000     # 1일당 3만원 — 일당은 가입금액의 배수가 아니라 따로 정한다
    endAge: 100
    waitDays: 90      # 암 관련 90일 면책 → 첫해 급부 × 3/4
    rateId: ch        # 급부 발생률 — 탈퇴 사유가 아닌 위험률이라 따로 적는다
    exitRateIds: [q]
${NOTES}
` },
  { id: "surgery", label: "수술보험(특약) · 암수술", hint: "수술 시 정액 — 탈퇴 사망·암 · 급부 = 암수술률(암발생률 × 0.8) · 90일 면책", yaml: `# 산출방법서 조건 — 암수술특약
# 암으로 수술을 받으면 정액을 준다. 탈퇴 사유는 사망과 암 발생, 급부 발생률은 암수술률(가상 — 암발생률 × 0.8).
meta:
  productName: 암수술특약
  kind: 표준형(완전 환급)
product:
  category: 생명보험 / 특약(수술)
  terms:
    - { label: 암수술특약, term: 100세만기, pay: 10·20년납, age: 만15세 ~ 65세 }
  payFreqs: [월납]
  sumLimit: 100만원 ~ 1천만원
  renewal: 비갱신형
basis:
  interest: 2.5%
  standardInterest: 3.25%
  waiver: false
rates:
${Q}
  - id: rc
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
  - id: cs
    name: 암수술률
    role: incidence
    source: 경험생명표(가상) 암수술률 (암발생률 × 0.8)
${EXPENSES}
benefits:
  - id: b1
    name: 암 수술
    unit: 암수술특약
    role: incidence
    multiple: 0.1     # 보장금액 = 가입금액 × 0.1 (1억이면 1천만원)
    endAge: 100
    waitDays: 90
    rateId: cs        # 급부 발생률은 탈퇴 사유(암발생률)와 다른 암수술률
    exitRateIds: [q, rc]
${NOTES}
` },
  { id: "support", label: "보험료납입지원특약 (3대질병)", hint: "3대질병 진단 시 남은 보험료를 매월 지원 — 급부 = 남은 기간 월 지원액의 확정연금 현가", yaml: `# 산출방법서 조건 — 보험료납입지원특약(3대질병)
# 암·뇌출혈·급성심근경색증 가운데 하나라도 진단되면 주계약 납입기간이 끝날 때까지 매월 지원액을 준다(지급약정기간 — 생존과 상관없이 확정).
# 보장금액 = 월 지원액(주계약 월보험료). 급부 = 진단 시점(연중앙)부터 납입기간 끝까지 남은 달의 확정연금 현가.
meta:
  productName: 보험료납입지원특약(3대질병)
  kind: 표준형(완전 환급)
product:
  category: 생명보험 / 특약(납입지원)
  terms:
    - { label: 보험료납입지원특약, term: 80세만기, pay: 주계약 납입기간과 같음, age: 만15세 ~ 60세 }
  payFreqs: [월납]
  renewal: 비갱신형
basis:
  interest: 2.5%
  standardInterest: 3.25%
  waiver: false       # 지원 사유가 곧 탈퇴 사유 — 진단되면 이 특약은 소멸한다
rates:
${Q}
  - id: rc
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
  - id: rs
    name: 뇌출혈 발생률
    role: incidence
    source: 경험생명표(가상) 뇌출혈 발생률
  - id: ra
    name: 급성심근경색증 발생률
    role: incidence
    source: 경험생명표(가상) 급성심근경색증 발생률
expenses:           # 납입 후 유지비(β′)는 두지 않는다 — 지원은 납입기간에 끝나 그 뒤에는 관리할 급부가 없다
  - { group: 계약체결비용, symbol: α_S, basis: 보험가입금액, rate: 1%, phase: 초년도 }
  - { group: 계약체결비용, symbol: α_P, basis: 기준연납순보험료, times: 1배, phase: 초년도 }
  - { group: 계약관리비용, symbol: β_S, basis: 매년 보험가입금액, rate: 1.5/1000, phase: 납입중 }
  - { group: 계약관리비용, symbol: β_G, basis: 영업보험료, rate: 4.5%, phase: 납입중 }
  - { group: 수금비용, symbol: γ, basis: 영업보험료, rate: 2.5% }
benefits:
  - id: b1
    name: 3대질병 진단 시 보험료 지원
    unit: 보험료납입지원특약
    role: incidence
    amount: 100000    # 월 지원액 10만원 — 주계약 월보험료
    endAge: 80
    exitRateIds: [q, rc, rs, ra]   # 급부 = 사망 아닌 탈퇴 사유(암·뇌출혈·급성심근경색증) 가운데 하나라도
${NOTES}
formulas:             # 보험금의 현가 — 보장금액의 배수 S 를 남은 달의 확정연금 현가로 바꾼 식(자동 식 위에 얹힌다)
  - section: 보험금
    label: 보험금 — 3대질병 진단 시 보험료 지원
    text: |-
      대상자수 — lx(1) 사망, 암, 뇌출혈, 급성심근경색증 아닌 유지자 를 가져다 쓴다
      l_{x+t} = l^{(1)}_{x+t}
      D_{x+t} = D^{(1)}_{x+t}
      N_{x+t} = N^{(1)}_{x+t}
      보험료 납입 — 유지자 lx(1) (보험료납입지원특약 [납입])
      D′_{x+t} = D^{(1)}_{x+t}
      N′_{x+t} = N^{(1)}_{x+t}
      보장금액의 배수 — 진단(연중앙)부터 납입기간 끝까지 남은 달마다 월 지원액을 확정 지급한다
      S_t = if( t < m, ( 1 − v^{m − t − ½} )/( 1 − v^{1/12} ), 0 )
      급부 발생자
      C_{x+t} = l^{(1)}_{x+t}·R^{(1)}_{x+t}·v^{t+½}
      보험금 현가의 누계
      M_{x+t} = Σ_{u=t}^{n−1} S_u·C_{x+u}
      보험금 현가 (PVB) — 월 지원액 1원당
      PVB = M_x
    note: S_t 는 월 지원액 1원을 남은 12·(m − t) − 6 달 동안 매월 초에 주는 확정연금의 진단 시점 현가다. 지급약정기간 동안에는 생존과 상관없이 준다. 납입기간이 끝난 뒤(t ≥ m)에는 지원할 보험료가 없어 0 이다. R^{(1)} 은 유지자 lx(1) 식의 질병 발생률(암·뇌출혈·급성심근경색증의 곱 결합)이다.
` },
  { id: "cancerPlan", label: "암보험 (암진단 + 암입원·암수술 특약)", hint: "주계약 암진단 · 특약 둘(암입원 1일당 · 암수술) — 100세 만기 · 90일 면책 · 암 진단 시 납입면제 · 사망률 미반영", yaml: `# 산출방법서 조건 — 암보험 (주계약 암진단 + 특약 암입원 · 암수술)
# 위 [주계약] · [암입원특약] · [암수술특약] 탭이 계약 단위다. 담보의 unit 이름이 탭을 만든다.
# 특약은 독립특약 — 주계약의 유지자·납입면제를 가져오지 않고 저마다 기준 인원 100,000 명으로 산출한다.
# 사망률은 쓰지 않는다 — 사망 시에는 책임준비금을 지급하므로 사망은 급부·준비금에 순효과가 없다고 본다(암 단일탈퇴).
meta:
  productName: 암보험
  kind: 표준형(완전 환급)
product:
  category: 생명보험 / 건강(암)
  types: [표준형(완전 환급)]
  terms:
    - { label: 주계약(암진단), term: 100세만기, pay: 10·20·30년납, age: 만15세 ~ 65세 }
    - { label: 암입원특약, term: 100세만기, pay: 주계약과 같음, age: 만15세 ~ 65세 }
    - { label: 암수술특약, term: 100세만기, pay: 주계약과 같음, age: 만15세 ~ 65세 }
  payFreqs: [월납, 연납]
  sumLimit: 1천만원 ~ 1억원 (암입원 1일당 3만원)
  renewal: 비갱신형
basis:
  interest: 2.5%      # 적용(예정)이율
  standardInterest: 3.25%
  waiver: false       # 주계약은 암 진단 시 소멸(암 단일탈퇴)하므로 납입도 그때 끝난다. 특약은 독립특약이라 주계약의 납입면제를 가져오지 않는다
rates:                # 사망률 없음 — 암발생률 · 암입원율 · 암수술률만
  - id: rc
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
  - id: ch
    name: 암입원율
    role: recurring
    source: 경험생명표(가상) 암입원율 × 365일
  - id: cs
    name: 암수술률
    role: incidence
    source: 경험생명표(가상) 암수술률 (암발생률 × 0.8)
${EXPENSES}
benefits:
  - id: b1
    name: 암 진단
    role: incidence   # 진단형 — 진단되면 지급하고 이 담보는 소멸
    multiple: 1       # 보장금액 = 보험가입금액 × 1배
    endAge: 100       # 100세 만기 — 99세까지 보장
    waitDays: 90      # 90일 면책(지급 0%) → 첫해 급부 × 3/4
    exitRateIds: [rc] # 암 단일탈퇴 — 사망은 탈퇴 사유에 넣지 않는다
  - id: b2
    name: 암 입원(1일당)
    unit: 암입원특약
    role: recurring   # 반복지급 — 입원 1일마다 지급하고 담보는 그대로
    amount: 30000     # 1일당 3만원 — 일당은 가입금액의 배수가 아니라 따로 정한다
    endAge: 100
    waitDays: 90
    rateId: ch        # 급부 발생률 — 탈퇴 사유가 아닌 위험률이라 따로 적는다
    exitRateIds: []   # 탈퇴 사유 없음(사망률 미반영) — 독립특약: 기준 인원 100,000 명을 그대로 유지한다(납입자도 같다)
  - id: b3
    name: 암 수술
    unit: 암수술특약
    role: incidence
    multiple: 0.1     # 보장금액 = 가입금액 × 0.1 (1억이면 1천만원)
    endAge: 100
    waitDays: 90
    rateId: cs        # 급부 발생률은 탈퇴 사유(암발생률)와 다른 암수술률
    exitRateIds: [rc]
surrender:
  deductionYears: 7
  notes:
    - 해약공제 기준 신계약비는 적용기초율과 표준기초율로 구한 신계약비 중 작은 쪽으로 한다.
reserve:
  notes:
    - 사망 시에는 책임준비금을 지급하므로 사망은 급부 현가와 준비금에 순효과가 없다. 그래서 사망률을 쓰지 않고 산출한다.
    - 회계연도말 보험료적립금은 적용기초율 적립금과 표준기초율 적립금 중 큰 금액으로 한다.
    - 연중 보간은 하지 않고 연말 기준으로 산출한다.
` },
  { id: "savings", label: "저축보험 (공시이율형 · 적립형)", hint: "월 기본보험료를 공시이율로 쌓는 적립형 — 유지자 · 보험금 · 보장(사망 = 기본보험료의 5배 + 적립액)은 표준 모양 · 만기 납입보험료 100.1% 최저보증 · 5·10·15년", yaml: `# 산출방법서 조건 — 저축보험(공시이율형, 적립형)
# 산출방법서 모양은 보장성과 같다(유지자 · 보험금 · 보장 · 보험료). 적립형은 보험료가 정해져 있어(월 기본보험료)
# 보장의 순보험료 P 가 위험보험료가 되고, 기본보험료에서 사업비 · 위험보험료를 뺀 적립보험료를 공시이율로 쌓아 계약자적립액을 낸다.
# 식과 값은 모두 기본보험료 1원당이다 — 맨 위 [산출 조건]의 기본보험료를 맨 뒤에 곱한다. 상품·회사는 가상이다.
meta:
  productName: 저축보험(공시이율형)
  kind: 적립형(공시이율)
product:
  category: 생명보험 / 저축
  terms:
    - { term: 5년만기, pay: 전기납, age: 만15세 ~ 69세 }
    - { term: 10년만기, pay: 전기납, age: 만15세 ~ 69세 }
    - { term: 15년만기, pay: 전기납, age: 만15세 ~ 69세 }
  payFreqs: [월납]
  sumLimit: 기본보험료 월 5만원 ~ 100만원
  renewal: 비갱신형
basis:
  interest: 2%            # 보장부분 확정이율 — 유지자·보험금 기수의 현가(위험보험료)에 쓴다
  averagePublished: 2.75% # 평균공시이율 — 적립액 예시의 둘째
  waiver: false           # 납입면제 없음 — 납입자 = 사망 아닌 유지자
rates:
${Q}
expenses:                 # 기본보험료 대비 매월 — α 는 alphaYears 이내, α′ 는 그 뒤
  - { group: 계약체결비용, symbol: α, basis: 기본보험료, rate: 0.5%, phase: 7년 이내 }
  - { group: 계약체결비용, symbol: α′, basis: 기본보험료, rate: 0.2%, phase: 8년 이후 }
  - { group: 계약관리비용, symbol: β, basis: 기본보험료, rate: 4% }
benefits:                 # 보장 — 사망보험금 가운데 기본보험료의 500% 부분(base: premium = 보험료의 배수). 계약자적립액은 그 위에 더한다
  - { id: b1, name: 사망, role: death, base: premium, multiple: 5, exitRateIds: [q] }
savings:                  # 적립형 — 표준 식(유지자 · 보험금 · 보장 · 순보험료)에 보험료의 구성 · 계약자적립액 · 환급금 식이 붙는다
  credited: 2.27%         # 공시이율(예시) — 매월 회사가 정한다. 적용이율 j = max(공시이율, 최저보증이율)
  guarantee:              # 최저보증이율 — 경과 from 년부터
    - { from: 0, rate: 1.25% }
    - { from: 5, rate: 1% }
    - { from: 10, rate: 0.5% }
  maturityFloor: 100.1%   # 만기환급금 = max(계약자적립액, 납입보험료 × 100.1%)
  alphaYears: 7           # 계약체결비용 α 를 쓰는 기간(년)
  deductRatio: 20%        # 해약공제 = 기본보험료 × 20% × (7 − t)/7
  deductYears: 7
` },
  { id: "livingCancer", label: "생활비암보험 (갱신형 · 주요암 생활비)", hint: "주요암 진단 시 매월 가입금액의 10% 를 10년 — 5년 확정 + 6 ~ 10년차는 암발생후 사망률로 생존 시 · 50% 장해·암 납입면제 · 90일 면책 · 2년 50% 삭감 · 만기 건강관리자금 30% · 10·15·20년 전기납", yaml: `# 산출방법서 조건 — 생활비암보험 (갱신형 · 건강관리형 · 최초계약 · 15년 만기 전기납 기준)
# 주요암(유방암·남녀생식기암 · 갑상선암 · 기타피부암 · 대장점막내암을 뺀 암)을 진단받으면 매월 가입금액의 10% 를 10년 동안 준다.
# 처음 5년은 살아 있든 아니든 확정으로, 6 ~ 10년차는 살아 있을 때만 — 그래서 주요암 발생후 사망률(경과 0 ~ 8년)이 든다.
# 납입자는 50% 이상 장해 · 암(갑상선암 · 기타피부암 · 대장점막내암 제외) 진단 시 납입면제(lx(1)). 사망률은 쓰지 않는다.
# 건강관리형은 만기까지 주요암이 없으면 가입금액의 30% 를 건강관리자금으로 준다(순수보장형은 0).
# 상품·회사는 가상이고 위험률 값도 가상이다.
meta:
  productName: 생활비암보험
  kind: 갱신형 · 건강관리형 (만기 건강관리자금 30%)
product:
  category: 생명보험 / 건강(암)
  types: [건강관리형, 순수보장형]
  terms:
    - { term: 10년만기, pay: 전기납, age: 만20세 ~ 60세 }
    - { term: 15년만기, pay: 전기납, age: 만20세 ~ 60세 }
    - { term: 20년만기, pay: 전기납, age: 만20세 ~ 60세 }
  payFreqs: [월납]
  sumLimit: 1천만원 ~ 5천만원
  renewal: 10·15·20년 갱신 (최대 100세)
basis:
  interest: 3.25%
rates:                # 사망률 없음 — 주요암 발생 뒤의 사망만 생활비 6 ~ 10년차에 든다
  - id: rh
    name: 50% 이상 장해율
    role: waiver      # 납입면제 사유 — 보험금은 없다
    source: 경험생명표(가상) 50%이상 장해율 (80% 이상 장해율 × 1.8)
  - id: ca
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
  - { id: pb, name: 유방암·남녀생식기암 발생비율, role: other, source: 경험생명표(가상) 유방암·남녀생식기암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pt, name: 갑상선암 발생비율, role: other, source: 경험생명표(가상) 갑상선암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pk, name: 기타피부암 발생비율, role: other, source: 경험생명표(가상) 기타피부암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pc, name: 대장점막내암 발생비율, role: other, source: 경험생명표(가상) 대장점막내암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: qd0, name: 주요암 발생후 사망률 경과0년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 0년째 (진단 나이별) }
  - { id: qd1, name: 주요암 발생후 사망률 경과1년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 1년째 (진단 나이별) }
  - { id: qd2, name: 주요암 발생후 사망률 경과2년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 2년째 (진단 나이별) }
  - { id: qd3, name: 주요암 발생후 사망률 경과3년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 3년째 (진단 나이별) }
  - { id: qd4, name: 주요암 발생후 사망률 경과4년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 4년째 (진단 나이별) }
  - { id: qd5, name: 주요암 발생후 사망률 경과5년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 5년째 (진단 나이별) }
  - { id: qd6, name: 주요암 발생후 사망률 경과6년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 6년째 (진단 나이별) }
  - { id: qd7, name: 주요암 발생후 사망률 경과7년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 7년째 (진단 나이별) }
  - { id: qd8, name: 주요암 발생후 사망률 경과8년, role: other, source: 경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 8년째 (진단 나이별) }
expenses:             # α_P 는 기준연납순보험료의 5% × min(n, 20) — 엔진이 α_P × min(n, 20)/20 으로 줄이므로 1배로 적는다
  - { group: 계약체결비용, symbol: α_S, basis: 보험가입금액, rate: 27/1000, phase: 초년도 }
  - { group: 계약체결비용, symbol: α_P, basis: 기준연납순보험료, times: 1배, phase: 초년도 }
  - { group: 계약관리비용, symbol: β_S, basis: 매년 보험가입금액, rate: 1/1000, phase: 납입중 }
  - { group: 계약관리비용, symbol: β_G, basis: 영업보험료, rate: 12%, phase: 납입중 }
  - { group: 수금비용, symbol: γ, basis: 영업보험료, rate: 4% }
combos:               # 결합 규칙(곱)으로 못 적는 두 합성 — 발생비율은 암 발생 가운데 그 암의 몫이라 빼서 곱한다
  - id: c1
    name: 납입면제 발생률
    rateIds: [rh, ca, pt, pk, pc]
    formula: "1 − ( 1 − rh_{x+t} )·( 1 − ca_{x+t}·( 1 − pt_{x+t} − pk_{x+t} − pc_{x+t} ) )"
  - id: c2
    name: 주요암 발생률
    rateIds: [ca, pb, pt, pk, pc]
    formula: "ca_{x+t}·( 1 − pb_{x+t} − pt_{x+t} − pk_{x+t} − pc_{x+t} )"
survivors:
  - id: s1            # lx(1) 납입자 — 50% 이상 장해 · 암(갑상선암 · 기타피부암 · 대장점막내암 제외)이면 이후 납입면제
    name: 50% 이상 장해 · 암(갑상선암·기타피부암·대장점막내암 제외) 미발생 유지자
    exitRateIds: [rh, ca, pt, pk, pc]
    payFor: [주계약]
  - id: s2            # lx(2) 주요암이 아직 안 생긴 유지자 — 생활비와 건강관리자금의 대상
    name: 주요암 미발생 유지자
    exitRateIds: [ca, pb, pt, pk, pc]
benefits:
  - id: b1
    name: 주요암 생활비
    role: incidence
    multiple: 1
    endAge: 100       # 갱신 최대 100세 — 보험기간은 가입 조건의 N년만기(전기납)
    waitDays: 90
    reduceDays: 730   # 2년 50% 삭감
    reduceRatio: 0.5
    survivorId: s2
    exitRateIds: [ca, pb, pt, pk, pc]
surrender:
  deductionYears: 7
reserve:
  notes:
    - 주요암 진단 뒤의 책임준비금(남은 생활비의 현가)은 이 산출에 넣지 않는다 — 주요암이 아직 없는 계약의 공제년도말 값까지 낸다.
formulas:
  - section: 보험금
    label: 보험금 — 주요암 생활비
    note: 주요암 진단 확정 시 매월 초 가입금액의 10% 를 10년(120회) 준다 — 처음 5년은 확정, 6 ~ 10년차는 진단받은 사람이 살아 있을 때만. 만기까지 주요암이 없으면 가입금액의 30% 를 건강관리자금으로 준다(건강관리형).
    text: |-
      대상자수 — lx(2) 주요암 미발생 유지자 를 가져다 쓴다
      l_{x+t} = l^{(2)}_{x+t}
      D_{x+t} = D^{(2)}_{x+t}
      N_{x+t} = N^{(2)}_{x+t}
      보험료 납입 — 유지자 lx(1) (주계약 [납입])
      D′_{x+t} = D^{(1)}_{x+t}
      N′_{x+t} = N^{(1)}_{x+t}
      월 생활비 1년분(12회)의 연초 현가 — 매월 초 지급, 연 안에서는 단리로 할인
      h = Σ_{j=0}^{11} 1/( 1 + j/12·i )
      주요암 진단 뒤 r 년째까지 살아 있을 비율 — 진단 나이 x+t 의 주요암 발생후 사망률(경과 0년부터 r년 직전까지)을 곱한다
      p5_{x+t} = ( 1 − qd0_{x+t} )·( 1 − qd1_{x+t} )·( 1 − qd2_{x+t} )·( 1 − qd3_{x+t} )·( 1 − qd4_{x+t} )
      p6_{x+t} = p5_{x+t}·( 1 − qd5_{x+t} )
      p7_{x+t} = p6_{x+t}·( 1 − qd6_{x+t} )
      p8_{x+t} = p7_{x+t}·( 1 − qd7_{x+t} )
      p9_{x+t} = p8_{x+t}·( 1 − qd8_{x+t} )
      생활비의 진단 시점 현가 (가입금액 1원당) — 1 ~ 5년차 확정 + 6 ~ 10년차는 살아 있을 때만
      a_{x+t} = 0.1·h·( Σ_{r=0}^4 v^r + p5_{x+t}·v^5 + p6_{x+t}·v^6 + p7_{x+t}·v^7 + p8_{x+t}·v^8 + p9_{x+t}·v^9 )
      보장금액의 배수 — 90일 면책, 2년 50% 삭감 (첫해 3/8 · 둘째 해 1/2)
      S_t = 1 × ( 1 − max( 0, min( 1, 3/12 − t ) ) − 0.5 × ( max( 0, min( 1, 24/12 − t ) ) − max( 0, min( 1, 3/12 − t ) ) ) )
      급부 현가 — 주요암 진단자 × 생활비의 현가
      C_{x+t} = a_{x+t}·l^{(2)}_{x+t}·R^{(2)}_{x+t}·v^{t+½}
      보험금 현가의 누계 — 건강관리자금(만기에 주요암이 없으면 가입금액의 30%) 포함
      M_{x+t} = Σ_{u=t}^{n−1} S_u·C_{x+u} + 0.3·D_{x+n}
      보험금 현가 (PVB) — 가입금액 1원당
      PVB = M_x
  - section: 순보험료 및 영업보험료
    label: 1원당 보험료의 반올림과 10만원당 보험료
    note: 10만원당 보험료는 1원당 영업보험료 G 에 100,000 을 곱해 원 단위로 한 번만 반올림한다(여섯째 자리 반올림을 거치지 않는다). 보험료는 10만원당 보험료 × (보험가입금액 ÷ 100,000) 에서 10원 미만을 버린다.
    text: |-
      1원당 영업보험료 — 소수 여섯째 자리까지 (참고 값)
      G₁ = round₆( G )
      10만원당 보험료 — G 에 100,000 을 곱해 원 단위로 한 번 반올림
      G_{10만} = round( G × 100,000 )
  - section: 해지환급금의 계산에 관한 사항
    label: 해약공제 기준 신계약비
    note: 적용 신계약비와 표준 신계약비(가입금액의 2.77 × 10/1,000 + 기준연납순보험료의 5% × min(n, 20)) 가운데 작은 것. 표준이율을 따로 정하지 않아 표준 쪽 기준연납순보험료도 적용이율로 계산한다.
    text: α^{공제} = min( α_S + α_P·round₅( P_base ), α^{표준} − α_S + 2.77 × 10/1,000 )
` },
  { id: "refillWhole", label: "리필종신보험 (주요암 진단 선지급 · 리필)", hint: "사망 150% — 주요암 진단 시 100%(1년 미만 50%)를 먼저 주고, 진단 뒤 사망하면 남은 사망보험금 + 리필 50% · 주요암 진단 시 납입면제 · 종신 10·15·20년납", yaml: `# 산출방법서 조건 — 리필종신보험 (무배당 · 일반심사형 · 종신 · 20년납 월납 기준)
# 사망보험금은 가입금액의 150% 다. 주요암(유방암·남녀생식기암 · 갑상선암 · 기타피부암 · 대장점막내암을 뺀 암)을 진단받으면
# 건강진단보험금 100%(계약일부터 1년 미만이면 50%)를 먼저 주고, 그 뒤 사망하면 150% 에서 먼저 준 것을 뺀 사망보험금과
# 리필사망보험금 50% 를 준다. 그래서 길은 셋이다 — 암 없이 사망 150% · 1년 뒤 진단 100% → 사망 50% + 리필 50% · 1년 안 진단 50% → 사망 100% + 리필 50%.
# 암 보장은 90일 뒤부터라 첫해 주요암 발생률은 3/4 만 쓴다(발생 시점은 연초부터 5/8년). 진단 뒤 사망은 주요암 발생후 사망률(진단 나이별 경과 0 ~ 19년, 19년이 종국)로 본다.
# 식은 강의 「CI선지급형 종신보험 산출방법」의 사용자 설계(다섯 항)를 따른다. 상품·회사는 가상이고 위험률 값과 사업비도 가상이다.
meta:
  productName: 리필종신보험
  kind: 무배당 · 일반심사형 (주요암 진단 선지급 · 리필사망보험금)
product:
  category: 생명보험 / 종신
  types: [일반심사형]
  terms:
    - { term: 110세만기, pay: 10·15·20년납, age: 만15세 ~ 60세 }
  payFreqs: [월납, 연납]
  sumLimit: 1천만원 ~ 3억원
  renewal: 비갱신형
basis:
  interest: 2.85%
rates:
${Q}
  - id: ca
    name: 암발생률
    role: incidence
    source: 경험생명표(가상) 암발생률
  - { id: pb, name: 유방암·남녀생식기암 발생비율, role: other, source: 경험생명표(가상) 유방암·남녀생식기암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pt, name: 갑상선암 발생비율, role: other, source: 경험생명표(가상) 갑상선암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pk, name: 기타피부암 발생비율, role: other, source: 경험생명표(가상) 기타피부암 발생비율 (암 발생 가운데 그 암의 몫) }
  - { id: pc, name: 대장점막내암 발생비율, role: other, source: 경험생명표(가상) 대장점막내암 발생비율 (암 발생 가운데 그 암의 몫) }
${QD}
${EXPENSES}
combos:               # 강의의 탈퇴 규칙 — 사망과 주요암은 서로 독립이라 남는 비율을 곱한다: (1 − q)(1 − R)
  - id: c1
    name: 사망·주요암 결합
    rateIds: [q, ca, pb, pt, pk, pc]
    formula: "1 − ( 1 − q_{x+t} )·( 1 − if( t = 0, 0.75, 1 )·ca_{x+t}·( 1 − pb_{x+t} − pt_{x+t} − pk_{x+t} − pc_{x+t} ) )"
  - id: c2
    name: 주요암 발생률 (첫해 90일 면책 반영)
    rateIds: [ca, pb, pt, pk, pc]
    formula: "if( t = 0, 0.75, 1 )·ca_{x+t}·( 1 − pb_{x+t} − pt_{x+t} − pk_{x+t} − pc_{x+t} )"
survivors:
  - id: s1            # lx(1) 모든 피보험자 — 일반 사망률로만 준다. 사망보험금 50% 몫(①)의 대상자수
    exitRateIds: [q]
  - id: s2            # lx(2) 주요암이 아직 없는 유지자 — 납입자(주요암 진단 시 이후 납입면제)
    name: 사망·주요암 미발생 유지자
    exitRateIds: [q, ca, pb, pt, pk, pc]
    payFor: [주계약]
benefits:
  - id: b1
    name: 리필종신 보험금
    role: death       # lx(2) 에서 빠지는 사람(사망 · 주요암 진단)이 받는다 — 길마다의 배수는 보험금 식에서
    multiple: 1
    endAge: 110
    survivorId: s2
    exitRateIds: [q, ca, pb, pt, pk, pc]
surrender:
  deductionYears: 7
reserve:
  notes:
    - 주요암 진단 뒤의 책임준비금(진단자의 남은 사망보험금 · 리필사망보험금의 현가)은 이 산출에 넣지 않는다 — 강의 범위(순보험료) 밖이라 주요암이 아직 없는 계약의 표준 식 값을 참고로 낸다.
formulas:
  - section: 보험금
    label: 보험금 — 리필종신 보험금
    note: 사망보험금은 가입금액의 150% 에서 먼저 준 건강진단보험금을 뺀 금액. 주요암 진단 시 건강진단보험금 100%(계약일부터 1년 미만 50%), 진단 뒤 사망하면 리필사망보험금 50% 를 더 준다. 다섯 항 — ① 일반 사망 0.5 · ② 주요암 미발생 사망 1 · ③ 주요암 진단 1(첫해 0.5) · ④ 진단 뒤 사망(리필) 0.5 · ⑤ 첫해 진단자의 진단 뒤 사망 0.5 더.
    text: |-
      대상자수 — lx(2) 사망·주요암 미발생 유지자 (보험료 납입자도 lx(2))
      l_{x+t} = l^{(2)}_{x+t}
      D_{x+t} = D^{(2)}_{x+t}
      N_{x+t} = N^{(2)}_{x+t}
      D′_{x+t} = D^{(2)}_{x+t}
      N′_{x+t} = N^{(2)}_{x+t}
      주요암 발생률 — 위험률 합성 R^{(2)} (첫해는 90일 면책이라 3/4)
      R^{(2)}_{x+t} = if( t = 0, 0.75, 1 )·ca_{x+t}·( 1 − pb_{x+t} − pt_{x+t} − pk_{x+t} − pc_{x+t} )
      ① 일반 사망 — 모든 피보험자(lx(1) 사망 아닌 유지자)의 사망, 연도 가운데 지급
      C^{(사망)}_{x+t} = l^{(1)}_{x+t}·q_{x+t}·v^{t+½}
      ② 주요암 미발생 사망 — lx(2) 의 사망 (같은 해 주요암과 겹치는 몫의 절반을 뺀다)
      C^{(미발생)}_{x+t} = l^{(2)}_{x+t}·q_{x+t}·( 1 − R^{(2)}_{x+t}/2 )·v^{t+½}
      ③ 주요암 진단 — lx(2) 의 주요암 진단 (첫해는 90일 뒤부터라 지급 시점이 5/8년)
      C^{(진단)}_{x+t} = l^{(2)}_{x+t}·R^{(2)}_{x+t}·( 1 − q_{x+t}/2 )·if( t = 0, v^{5/8}, v^{t+½} )
      진단 뒤 사망보험금 1원의 진단 시점 현가 — 진단 나이 x+t 의 주요암 발생후 사망률. 경과 19년부터는 종국(경과 19년 열을 나이를 따라 읽는다)
      l^{(종국)}_x = 1
      l^{(종국)}_{x+t+1} = l^{(종국)}_{x+t}·( 1 − qd19_{x+t} )
      D^{(종국)}_{x+t} = l^{(종국)}_{x+t}·v^t
      C^{(종국)}_{x+t} = l^{(종국)}_{x+t}·qd19_{x+t}·v^{t+½}
      M^{(종국)}_{x+t} = Σ_{u≥t} C^{(종국)}_{x+u}
      A19_{x+t} = if( D^{(종국)}_{x+t} = 0, v^{½}, M^{(종국)}_{x+t}/D^{(종국)}_{x+t} )
      경과 18년부터 0년까지 거슬러 — 그 해 사망하면 연도 가운데 1, 살면 다음 경과의 현가 (A0 = 진단 시점의 현가)
${CHAIN}
      ④ 진단 뒤 사망(리필) — 주요암 진단자 × 진단 뒤 사망보험금의 현가
      C^{(리필)}_{x+t} = C^{(진단)}_{x+t}·A0_{x+t}
      급부 현가 — ① 0.5 + ② 1 + ③ 1(첫해 0.5) + ④ 0.5(첫해 진단자는 ⑤ 0.5 를 더해 1)
      C_{x+t} = 0.5·C^{(사망)}_{x+t} + C^{(미발생)}_{x+t} + if( t = 0, 0.5, 1 )·C^{(진단)}_{x+t} + if( t = 0, 1, 0.5 )·C^{(리필)}_{x+t}
      보험금 현가의 누계
      M_{x+t} = Σ_{u=t}^{n−1} C_{x+u}
      보험금 현가 (PVB) — 가입금액 1원당
      PVB = M_x
` },
];

/** 공유·시험용으로 [샘플] 메뉴에 보이는 것 — 나머지는 코드·시험에만 두고 하나씩 늘린다(주소 ?all 이면 모두, ?sample=<id> 로 바로 연다) */
export const SHARED_SAMPLE_IDS = ["whole", "cancerPlan", "savings", "livingCancer", "refillWhole"];
/** 첫 화면에 여는 상품 — 종신보험(사용자 결정 2026-10-06 — 하루 동안 암보험이었다가 되돌림) */
export const START_SAMPLE_ID = "whole";
