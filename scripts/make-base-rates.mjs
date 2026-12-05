// lib/base-rates.ts — 앱에 든 공개 기본 위험률 표(연령 0~110세, 남·여). 첫 화면·[샘플] 이 조건 + 위험률 표 한 세트로 열리게.
// 앞의 일곱 열은 자유설계보험(../flexible_insurance/lib/engine/data)의 공개 표 그대로다 — 두 앱이 같은 값으로 계산한다(생활비암보험 열은 여기서 만든 가상 값).
// 사내 위험률 모음(외부 반출 금지)은 여기에 넣지 않는다 — scripts/import-rate-library.py 가 이 PC 의 private/ 에만 둔다.
// 열: 사망률 · 80% 이상 장해율 · 암발생률 · 뇌출혈 발생률 · 급성심근경색증 발생률 · 암입원율(1일 기준 암입원율 × 365 — 연간 입원일수) · 암수술률(암발생률 × 0.8, 가상) · 생활비암보험의 50% 이상 장해율 · 암 종류별 발생비율(유방암·남녀생식기암 · 여성유방암·전립선암 · 갑상선암 · 기타피부암 · 대장점막내암) · 주요암 발생후 사망률(경과 0~19년 — 19년이 종국) — 생활비암보험·리필종신보험 열은 모두 가상
//   node scripts/make-base-rates.mjs
import { readFileSync, writeFileSync } from "node:fs";

const data = (f) => JSON.parse(readFileSync(new URL(`../../flexible_insurance/lib/engine/data/${f}`, import.meta.url), "utf8"));
const kli7 = data("rates-kli7.json"), dis80 = data("rates-dis80.json"), cancer = data("rates-cancer.json"), ci = data("rates-ci.json"), hosp = data("rates-cancer-hosp.json");
const at = (a, i) => a[i] ?? a[a.length - 1] ?? 0;                       // 표 끝 뒤 나이는 마지막 값 (자유설계보험과 같다)
const r10 = (x) => Math.round(x * 1e10) / 1e10;
const sig = (z) => 1 / (1 + Math.exp(-z)), bell = (a, mid, w) => Math.exp(-(((a - mid) / w) ** 2));
const QD_BASE = [0.2, 0.13, 0.09, 0.065, 0.048, 0.036, 0.028, 0.022, 0.018];
// 경과 9 ~ 19년(리필종신보험 — 19년이 종국). 경과가 길수록 일반 사망률(도달 나이 a + r)의 몫이 커진다 — 0 ~ 8년 값은 그대로
const QD_TAIL = [0.016, 0.014, 0.013, 0.012, 0.011, 0.01, 0.0095, 0.009, 0.0085, 0.008, 0.0075];
const QD_ALL = [...QD_BASE, ...QD_TAIL];
// 일반 사망률 — 표가 1 에 닿은 뒤(뒤에 0 이 붙어 있다)는 1
const qEnd = (s, a) => { const q = kli7[s].q, e = q.indexOf(1); return e >= 0 && a >= e ? 1 : at(q, a); };
const ages = Array.from({ length: 111 }, (_, i) => i);
const cols = [];
for (const [name, f] of [
  ["사망률", (s, a) => at(kli7[s].q, a)],
  ["80% 이상 장해율", (s, a) => at(dis80[s], a)],
  ["암발생률", (s, a) => at(cancer[s].q, a)],
  ["뇌출혈 발생률", (s, a) => at(ci.stroke[s], a)],
  ["급성심근경색증 발생률", (s, a) => at(ci.ami[s], a)],
  // 일당형 — 1일 기준 암입원율 × 365 = 한 해 기대 입원일수 (자유설계보험 암입원특약과 같다)
  ["암입원율", (s, a) => at(hosp[s], a) * 365],
  // 수술률은 공개 표가 없다 — 자유설계보험 암수술특약처럼 암발생률 × 0.8 (가상)
  ["암수술률", (s, a) => at(cancer[s].q, a) * 0.8],
  // 생활비암보험 — 암 종류별 발생비율(암 발생 가운데 그 암의 몫)과 주요암 발생후 사망률은 공개 표가 없다.
  // 나이에 따라 부드럽게 움직이는 **지어낸 값**이다(어느 회사의 표도 본뜨지 않았다)
  ["50% 이상 장해율", (s, a) => at(dis80[s], a) * 1.8],
  ["유방암·남녀생식기암 발생비율", (s, a) => (s === "M" ? 0.02 + 0.1 * sig((a - 62) / 8) : 0.12 + 0.2 * bell(a, 48, 14))],
  // 리필종신보험 — 약관의 "암(여성유방암·전립선암 제외)". 위 열에서 남녀생식기암(전립선암 말고)을 뺀 몫이라 늘 그보다 조금 작다
  ["여성유방암·전립선암 발생비율", (s, a) => (s === "M" ? 0.012 + 0.098 * sig((a - 62) / 8) : 0.07 + 0.17 * bell(a, 48, 14))],
  ["갑상선암 발생비율", (s, a) => (s === "M" ? 0.04 + 0.14 * bell(a, 38, 15) : 0.08 + 0.3 * bell(a, 40, 15))],
  ["기타피부암 발생비율", (s, a) => (0.008 + 0.012 * sig((a - 65) / 10)) * (s === "M" ? 1 : 1.1)],
  ["대장점막내암 발생비율", (s, a) => 0.01 + 0.03 * bell(a, 58, 14)],
  // 진단 나이 a 의 사람이 진단 뒤 r 년째에 사망할 비율 — 첫해가 가장 높고 해마다 줄며, 나이가 많을수록 높다
  ...QD_ALL.map((b, r) => [`주요암 발생후 사망률 경과${r}년`, (s, a) => Math.min(1, Math.min(0.95, b * (0.55 + 0.9 * sig((a - 60) / 10)) * (s === "M" ? 1 : 0.8)) + (r > 8 ? ((r - 8) / 11) * qEnd(s, a + r) : 0))]),
]) for (const [s, label] of [["M", "남"], ["F", "여"]]) cols.push([`${name}(${label})`, (a) => r10(f(s, a))]);
const lines = [["연령", ...cols.map((c) => c[0])].join(","), ...ages.map((a) => [a, ...cols.map(([, f]) => f(a))].join(","))];
/**
 * 근거는 **가상 이름**으로 적는다 — 값은 공개 표를 쓰지만 이 저장소가 공개라 실제 출처(회사·호수·판)는 싣지 않는다.
 * 사내 위험률 모음(private/)에서 고른 위험률도 조건에는 가상 이름으로 들어간다(lib/rate-library.ts virtualSource).
 */
const sources = {
  사망률: "경험생명표(가상) 사망률",
  "80% 이상 장해율": "경험생명표(가상) 80%이상 재해장해율 + 질병장해율",
  암발생률: "경험생명표(가상) 암발생률",
  "뇌출혈 발생률": "경험생명표(가상) 뇌출혈 발생률",
  "급성심근경색증 발생률": "경험생명표(가상) 급성심근경색증 발생률",
  "암입원율": "경험생명표(가상) 암입원율 × 365일",
  "암수술률": "경험생명표(가상) 암수술률 (암발생률 × 0.8)",
  "50% 이상 장해율": "경험생명표(가상) 50%이상 장해율 (80% 이상 장해율 × 1.8)",
  "유방암·남녀생식기암 발생비율": "경험생명표(가상) 유방암·남녀생식기암 발생비율 (암 발생 가운데 그 암의 몫)",
  "여성유방암·전립선암 발생비율": "경험생명표(가상) 여성유방암·전립선암 발생비율 (암 발생 가운데 그 암의 몫 — 여자는 유방암, 남자는 전립선암)",
  "갑상선암 발생비율": "경험생명표(가상) 갑상선암 발생비율 (암 발생 가운데 그 암의 몫)",
  "기타피부암 발생비율": "경험생명표(가상) 기타피부암 발생비율 (암 발생 가운데 그 암의 몫)",
  "대장점막내암 발생비율": "경험생명표(가상) 대장점막내암 발생비율 (암 발생 가운데 그 암의 몫)",
  ...Object.fromEntries(QD_ALL.map((_, r) => [`주요암 발생후 사망률 경과${r}년`, `경험생명표(가상) 주요암 발생후 사망률 — 진단 뒤 ${r}년째 (진단 나이별)`])),
};
writeFileSync(new URL("../lib/base-rates.ts", import.meta.url), `/** 생성 파일 — scripts/make-base-rates.mjs. 자유설계보험의 공개 위험률 표(0~110세, 남·여). 사내 위험률은 넣지 않는다 */
export const BASE_RATES_CSV = ${JSON.stringify(lines.join("\n"))};
/** 열 이름(성별 뺀) → 근거 */
export const BASE_RATES_SOURCE: Record<string, string> = ${JSON.stringify(sources, null, 2)};
`);
console.log(`lib/base-rates.ts: ${ages.length} rows × ${cols.length} columns`);
