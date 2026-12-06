// Life_ins_Doc_Convert_Studio 동작 확인 — 선택 연결·파일 열기·LaTeX 반영·입력 카드·위험률 표·수식 견본·화면 조절·Word 표준 양식·그림으로 읽기(가짜 API)
/* eslint-disable @typescript-eslint/no-require-imports -- node 로 바로 돌리는 CommonJS 스크립트 */
const path = require("path"), fs = require("fs");
const PW = path.join(process.env.LOCALAPPDATA, "npm-cache/_npx/9833c18b2d85bc59/node_modules/playwright-core/index.js");
// 받아 둔 chromium 가운데 가장 새것 — 브라우저 캐시가 바뀌어도 그대로 돈다
const PWB = path.join(process.env.LOCALAPPDATA, "ms-playwright");
const CHROME = path.join(PWB, fs.readdirSync(PWB).filter((d) => /^chromium-\d+$/.test(d) && fs.existsSync(path.join(PWB, d, "chrome-win64/chrome.exe"))).sort((a, b) => +a.slice(9) - +b.slice(9)).pop(), "chrome-win64/chrome.exe");
const { chromium } = require(PW);
const OUT = process.env.OUT;
/** 앱이 만든 압축 안 한 ZIP(zipStore) → { 이름: 내용 } — 앞에서부터 파일 머리를 따라간다 */
const unzipStored = (b) => {
  const out = {};
  for (let o = 0; o + 30 <= b.length && b.readUInt32LE(o) === 0x04034b50;) {
    const size = b.readUInt32LE(o + 18), nl = b.readUInt16LE(o + 26), xl = b.readUInt16LE(o + 28), at = o + 30 + nl + xl;
    out[b.slice(o + 30, o + 30 + nl).toString("utf8")] = b.slice(at, at + size);
    o = at + size;
  }
  return out;
};
// 회사 산출방법서 PDF(OneDrive)가 있으면 그것으로, 없으면 samples/02 실무 양식 PDF 로 (읽는 값이 다르다 — 아래 5) 에서 가른다)
const ROOT = "C:/Users/tklee/OneDrive - 코리안리재보험/0. 보험료 산출 방법서";
const company = fs.existsSync(ROOT) ? (() => {
  const dir = fs.readdirSync(ROOT).find((d) => d.normalize("NFC").includes("교직원 공제"));
  const f = dir && fs.readdirSync(path.join(ROOT, dir)).find((f) => f.normalize("NFC").includes("실속건강공제") && /\.pdf$/i.test(f));
  return f ? path.join(ROOT, dir, f) : null;
})() : null;
const SAMPLES_DIR = path.join(__dirname, "../samples");
const pdf = company ?? path.join(SAMPLES_DIR, fs.readdirSync(SAMPLES_DIR).find((f) => f.normalize("NFC").startsWith("02_") && /\.pdf$/i.test(f)));
const PDF_RATE = company ? "4.25%" : "2.75%", PDF_EXP = company ? "신계약비" : "계약체결비용";

const log = [];
const ok = (name, cond, extra = "") => log.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);

(async () => {
  const b = await chromium.launch({ executablePath: CHROME, args: ["--headless=new"] });
  const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
  const errs = [];
  p.on("pageerror", (e) => errs.push("pageerror " + e.message));
  p.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
  p.on("response", (r) => { if (r.status() >= 400) errs.push(`HTTP ${r.status()} ${r.url()}`); });
  p.on("dialog", (d) => { d.accept().catch(() => {}); });      // 덮어쓰기·지우기 확인은 모두 "예"
  await p.goto("http://localhost:3217", { waitUntil: "networkidle" });
  await p.evaluate(() => localStorage.clear());
  await p.waitForTimeout(900);                                   // 자동 저장 타이머(300·500ms)가 지난 뒤 한 번 더 지운다
  await p.evaluate(() => localStorage.clear());
  // 아래 확인은 검산 기준 상품(종신보험(암진단 포함))과 숨긴 샘플까지 쓴다 — ?sample · ?all. 공유 화면(첫 화면 종신보험 · 샘플 셋)은 맨 끝에서 새 창으로 본다
  await p.goto("http://localhost:3217/?sample=wholeCancer&all", { waitUntil: "networkidle" });
  await p.waitForSelector(".doc-body h1");
  // 첫 그림은 첫 화면 샘플 — 주소의 샘플로 바뀔 때까지 기다린다
  await p.waitForFunction(() => document.querySelector(".doc-body h1")?.textContent.includes("암진단 포함"));
  if (await p.locator(".guide-bar").count()) await p.click(".guide-bar button:has-text('안내 닫기')");
  const OPEN = "input[aria-label='열 파일']", MERGE = "input[aria-label='고쳐 반영할 파일']";
  // 산출방법서 [불러오기] — 손댄 조건 위에 열면 묻는 창이 뜬다: [새 조건으로 열기]를 고른다. 창이 떴는지를 돌려준다
  const openDoc = async (file) => {
    await p.setInputFiles(OPEN, file);
    const asked = await p.waitForSelector(".open-choice", { timeout: 1500 }).then(() => true, () => false);
    if (asked) await p.click(".open-choice button:has-text('새 조건으로 열기')");
    return asked;
  };
  ok("첫 화면: 종신보험 산출방법서", (await p.textContent(".doc-body h1")).includes("종신보험"));
  ok("KaTeX 수식이 그려진다", (await p.locator(".doc-body .formula .katex").count()) >= 8);
  const heads0 = await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent.replace(/^[A-Z]\s*/, "").trim()));
  ok("첫 화면: 기본 상품 종신보험(암진단 포함) — 입력 카드와 위험률 표 한 세트(사망률·장해율·암발생률 모두 남·여)",
    (await p.textContent(".doc-body h1")).includes("종신보험(암진단 포함)") && (await p.locator(".form-body .card").count()) >= 9
    && heads0.join(",") === "연령,사망률,사망률,80% 이상 장해율,80% 이상 장해율,암발생률,암발생률", heads0.join(","));   // 머리는 이름만 — 남·여는 아래 [잇기] 줄
  ok("첫 화면: 보장 표에 암 진단(0.5배 · 90일 면책) · [납입] 유지자(D′) = 사망·80% 장해·암", (await p.locator(".doc-body tr", { hasText: "암 진단" }).allTextContents()).some((t) => t.includes("90일") && t.includes("0.5"))
    && (await p.locator(".doc-body tr", { hasText: "현가누계" }).allTextContents()).some((t) => t.includes("D′")));
  ok("첫 화면: 산출방법서에 별첨 위험률 표 · 상태줄 '표 없음' 없음", (await p.locator(".doc-body h2", { hasText: "별첨" }).count()) === 1 && !(await p.textContent("footer")).includes("표 없음"));
  await p.screenshot({ path: `${OUT}/s1_first.png` });

  // 0-1) 카드 흐름 — 유지자(S01: lx·Dx·Nx) → 보험금(B01: 대상자수·d·Cx·Mx) → 보장(B02: 배수·면책·삭감 → PVB) → 보험료의 계산(M07)
  const codes = await p.$$eval(".form-body [data-card]", (els) => els.map((e) => e.dataset.card));
  ok("카드 순서가 산출방법서 차례다 — 문서 정보 · 개요 · 이율 · 위험률 · 사업비 → 위험률 합성 → 유지자 → 보험금 → 보장 → 보험료 계산 → 준비금 → 따로 적는 식", codes.join(",") === "M00,M01,M03,M04,M06,C01,S01,B01,B02,M07,M08,M09", codes.join(","));
  const trial = (await p.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("맨 위 [산출 조건] — 계약 한 점(가입금액 포함)과 그 보험료, 조건에 저장하지 않는다고 알린다",
    trial.includes("산출 조건") && trial.includes("342,500") && trial.includes("조건 파일에 저장하지 않습니다") && (await p.locator(".trial-bar select").count()) === 5, trial.slice(0, 80));
  const payCols = await p.$$eval(".trial-pay th", (e) => e.map((x) => x.textContent.trim()));
  const payVals = await p.$$eval(".trial-pay td", (e) => e.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
  ok("납입방법별 보험료 — 월납·3개월납·6개월납·연납 넷, 월납이 342,500원이고 연납이 월납 × 11 보다 크다",
    payCols.join(",") === "월납,3개월납,6개월납,연납" && payVals[0].startsWith("342,500원") && Number(payVals[3].replace(/[^0-9]/g, "").slice(0, 9)) > 342500 * 11, payVals.join(" | "));
  ok("계약 단위 탭 — 주계약 하나와 [＋ 특약]", (await p.locator(".unit-tabs .unit-tab").count()) === 1 && (await p.textContent(".unit-tabs")).includes("주계약") && (await p.locator(".unit-tabs button:has-text('＋ 특약')").count()) === 1);
  ok("머리의 [보기]는 묶음 제목으로 따로 보인다(단추와 다른 모양)", (await p.locator("header .seg-label").count()) === 1
    && (await p.$eval("header .seg-label", (e) => getComputedStyle(e).backgroundColor)) !== (await p.$eval("header .seg > button", (e) => getComputedStyle(e).backgroundColor)));
  // 위험률 합성 카드 — 산출방법서 나. 기호의 정의 아래 위험률 합성 표와 같다: 합성마다 기호 Q(j)·R(j) · 이름 · 묶는 위험률
  await p.click(".card[data-card=C01] .card-head");
  await p.waitForTimeout(700);
  const hlCombo = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").slice(0, 60)));
  const docAll = (await p.textContent(".doc-body")).replace(/\s+/g, " ");
  ok("C01 위험률 합성 — 합성 셋(Q(1) 사망·80% 장해 · Q(2) 사망·암 · Q(3) 셋 — 안의 R(3)), 열면 기호의 정의 아래 위험률 합성 표가 강조된다",
    (await p.locator(".card[data-card=C01] .sub").count()) === 3 && hlCombo.some((t) => t.startsWith("Q(1)x사망·80% 이상 장해 결합")) && hlCombo.some((t) => t.startsWith("R(3)x"))
    && !hlCombo.some((t) => t.includes("아닌 유지자")), hlCombo.join(" / ").slice(0, 300));
  ok("산출방법서: 유지자 표의 대상 위험률은 합성 기호만(식은 위험률 합성 표에) · 질병 발생률 행 없음 · 보험금 표 셋째 행은 '현가 및 누계'",
    docAll.includes("대상 위험률Q(1)x+t계산기수") && !docAll.includes("질병 발생률") && docAll.includes("현가 및 누계") && !/계산기수C/.test(docAll), docAll.slice(docAll.indexOf("대상 위험률"), docAll.indexOf("대상 위험률") + 60));
  ok("산출방법서 표의 머리(1행)는 가운데 정렬", (await p.$$eval(".doc-body th", (els) => els.every((e) => getComputedStyle(e).textAlign === "center"))));
  await p.fill(".card[data-card=C01] input[aria-label='위험률 합성 (1) 이름']", "사망·장해 탈퇴율");
  await p.waitForTimeout(700);
  ok("합성에 이름을 붙이면 산출방법서 위험률 합성 표 · 보험금 대상 위험률 콤보에 그 이름", (await p.textContent(".doc-body")).includes("사망·장해 탈퇴율"));
  await p.fill(".card[data-card=C01] input[aria-label='위험률 합성 (1) 이름']", "");
  await p.waitForTimeout(500);
  // 유지자 카드 — 산출방법서 다. 유지자와 같다: lx(k) 마다 대상 위험률 → lx · Dx · Nx, 보험료 납입기수(N*)에 쓰는 유지자에 [납입](문서의 D′)
  await p.click(".card[data-card=S01] .card-head");
  await p.waitForTimeout(700);
  const hlS = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").slice(0, 50)));
  ok("S01 유지자 — lx(1)·lx(2)·lx(3) 셋, 열면 유지자 표만 강조(보험금 표·순보험료 식은 아니다)",
    (await p.locator(".card[data-card=S01] .sub").count()) === 3 && hlS.filter((t) => /^\(\d\) l\(\d\)x — .*아닌 유지자/.test(t)).length === 3
    && !hlS.some((t) => t.startsWith("대상자수")) && !hlS.some((t) => t.includes("순보험료")), hlS.join(" / ").slice(0, 300));
  const payOn = await p.$$eval(".card[data-card=S01] .sub", (els) => els.map((e) => e.querySelector("label[title^='[납입]'] input").checked));
  ok("[납입] 은 계약 단위마다 하나 — lx(3) 사망, 80% 이상 장해, 암 아닌 유지자", JSON.stringify(payOn) === "[false,false,true]"
    && (await p.textContent(".card[data-card=S01] .sub >> nth=2")).includes("주계약"), JSON.stringify(payOn));
  const box5 = await p.$eval(".card[data-card=S01]", (e) => { const r = e.getBoundingClientRect(), f = e.closest(".form-body").getBoundingClientRect(); return Math.abs((r.top + r.bottom) / 2 - (f.top + f.bottom) / 2); });
  ok("카드를 열면 그 카드가 조건 창의 한가운데로 온다", box5 < 160, `가운데에서 ${Math.round(box5)}px`);
  await p.$eval(".doc-body", (e) => { let x = e; while (x && x.scrollHeight <= x.clientHeight) x = x.parentElement; if (x) x.scrollTop = 0; });
  await p.waitForTimeout(300);
  await p.click(".card[data-card=S01] .card-doc");
  await p.waitForTimeout(900);
  const back = await p.$eval(".doc-body .doc-hl", (e) => { const r = e.getBoundingClientRect(); return r.top > 0 && r.top < window.innerHeight; }).catch(() => false);
  ok("카드 머리 [산출방법서] → 산출방법서를 옮겨 본 뒤에도 그 카드의 자리(유지자 표)로 돌아간다", back && (await p.locator(".card .card-doc").count()) >= 10);  ok("유지자 산출 결과(lx · Dx · Nx)는 접혀 있다", (await p.locator(".card[data-card=S01] details.calc-fold").count()) === 3 && (await p.locator(".card[data-card=S01] details.calc-fold[open]").count()) === 0);
  await p.click(".card[data-card=S01] details.calc-fold >> nth=0 >> summary");
  await p.waitForTimeout(300);
  const survRows = await p.$$eval(".card[data-card=S01] details.calc-fold[open] tbody tr", (rs) => rs.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  ok("펼치면 연령마다 lx · Dx · Nx — 40세 lx = 100,000", survRows.length >= 60 && survRows[0][1] === "40" && survRows[0][2] === "100,000.00" && Number(survRows[1][2].replace(/,/g, "")) < 100000, JSON.stringify(survRows.slice(0, 2)));
  const survPick = await p.$$eval(".card[data-card=S01] select[aria-label$='대상 위험률'] option:checked", (o) => o.map((x) => x.textContent));
  ok("S01 대상 위험률은 콤보 — 이름 뒤에 기호: lx(1) = Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)", survPick[0] === "Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)" && survPick.length === 3, survPick.join(" / "));
  await p.focus(".card[data-card=S01] select[aria-label='lx(1) 대상 위험률']");
  await p.waitForTimeout(400);
  const hlR = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").slice(0, 40)));
  ok("대상 위험률 칸을 누르면 그 유지자 표가 선택된다(위험률 표·합성 표로 옮겨 가지 않는다)", hlR.some((t) => t.startsWith("(1) l(1)x")) && !hlR.some((t) => t.startsWith("사망률q") || t.startsWith("Q(1)x")), hlR.join(" / ").slice(0, 300));
  ok("S01 에는 [＋ 위험률] 이 없다 — 위험률은 M04 에서 더하고 위험률 표에 열이 생긴다", (await p.locator(".card[data-card=S01] .pane-tool", { hasText: "＋ 위험률" }).count()) === 0);

  await p.click(".card[data-card=M07] .card-head");
  await p.waitForTimeout(700);
  const calc0 = await p.$$eval(".card[data-card=M07] .calc-table tbody tr", (rows) => rows.map((r) => [...r.cells].map((c) => c.textContent.trim())));
  ok("M07: 산출방법서의 식을 그대로 읽어 산출 — 1원당 6자리(0.002606 · 0.001625) → 10만원당 261 · 163 → 담보 보험료 합 342,500원",
    calc0[0].includes("0.002606") && calc0[0].includes("261") && calc0[1].includes("0.001625") && calc0[1].includes("163") && calc0[2].includes("342,500 원"), JSON.stringify(calc0));

  // 0-1b) 카드의 식은 기본이 숨김 — 값부터 보게 한다. 뒤의 식 확인을 위해 켠다
  ok("카드의 식은 기본이 숨김 — 식이 있는 카드(S01·B01·B02·M07·M08)에만 머리에 [수식 보이기], 없는 카드(M01·M04·M06)에는 없다",
    (await p.locator(".card[data-card=S01] .formula-card").count()) === 0
    && (await p.locator(".card[data-card=M07] .card-fx").textContent()).includes("수식 보이기")
    && (await p.locator(".card .card-fx").count()) === 5 && (await p.locator(".card[data-card=M04] .card-fx").count()) === 0);
  await p.click(".card[data-card=M07] .card-fx");
  await p.waitForTimeout(400);
  ok("[수식 보이기] → 그 카드의 식만 보인다 (N* · P · 기준연납 · G · 반올림)", (await p.locator(".card[data-card=M07] .formula-card").count()) === 5
    && (await p.locator(".card[data-card=M07] .card-fx").textContent()).includes("수식 숨기기") && (await p.locator(".card[data-card=S01] .card-fx").textContent()).includes("수식 보이기"));

  // 0-2) 보험금 카드 — 보험금마다 대상자수(유지자 lx 콤보) + 급부 위험률(콤보) → d · Cx · Mx
  await p.click(".card[data-card=B01] .card-head");
  await p.waitForTimeout(700);
  const hlB = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").slice(0, 40)));
  ok("B01 을 열면 라. 보험금의 표만 비친다 (유지자 표·보장 표·순보험료 식은 아니다)",
    hlB.some((t) => t.startsWith("(2) 암 진단")) && hlB.some((t) => t.startsWith("대상자수")) && !hlB.some((t) => t.includes("아닌 유지자"))
    && !hlB.some((t) => t.startsWith("암 진단100")) && !hlB.some((t) => t.includes("순보험료")), hlB.join(" / ").slice(0, 300));
  await p.click(".card[data-card=B01] .card-fx");                              // 이 카드의 식을 켠다
  await p.waitForTimeout(400);
  const lxFrom = (await p.textContent(".card[data-card=B01] .lx-from")).replace(/\s+/g, " ");
  const survOpts = await p.$$eval(".card[data-card=B01] .sub-open select[aria-label='대상자수'] option", (o) => o.map((x) => x.textContent));
  ok("B01: 대상자수는 앞의 유지자 lx 를 콤보로 고른다(탈퇴 사유 체크 없음) — lx(1)·lx(2)·lx(3), 첫 보험금은 lx(1)",
    (await p.locator(".card[data-card=B01] .sub-open [data-path$='.exitRateIds'] input[type=checkbox]").count()) === 0 && survOpts.length === 3
    && (await p.locator(".card[data-card=B01] .sub-open select[aria-label='대상자수'] option:checked").textContent()) === "lx(1)(사망, 80% 이상 장해 아닌 유지자)"
    && lxFrom.includes("유지자 카드에서 보기"), `${survOpts.join(" / ")} · ${lxFrom.slice(0, 80)}`);
  ok("담보 이름과 겹치던 [지급 사유] 칸은 없앴다 · 계약 단위 칸도 없다(탭에서) · 증액·감액 구간도 없다 · 배수·면책은 B02 로",
    (await p.locator("[data-path$='.trigger']").count()) === 0 && (await p.locator("[data-path$='.unit']").count()) === 0 && (await p.locator("[data-path$='.steps']").count()) === 0
    && (await p.locator(".card[data-card=B01] [data-path$='.multiple']").count()) === 0);
  // 대상 위험률 — 앞 카드에서 정한 위험률(M04)과 위험률 합성(C01)만 고른다. 사망형 첫 보험금은 대상자수 lx(1) 의 Q(1)
  const rateOpts = await p.$$eval(".card[data-card=B01] .sub-open [data-path$='.rateId'] select option", (o) => o.map((x) => x.textContent));
  const ratePick = await p.$eval(".card[data-card=B01] .sub-open select[aria-label='대상 위험률']", (e) => e.selectedOptions[0]?.textContent ?? "");
  const b1 = (await p.textContent(".card[data-card=B01] .sub-open")).replace(/\s+/g, " ");
  ok("B01 대상 위험률 콤보: M04 위험률 셋 + C01 위험률 합성 셋만(다른 문구 없음) — 이름 뒤에 기호(qₓ(사망률)) · 고른 것 Q⁽¹⁾ₓ(사망·80% 이상 장해 결합) · 결합 위험률 넣기 단추 없음",
    rateOpts.join("|") === "qₓ(사망률)|r80ₓ(80% 이상 장해율)|rcₓ(암발생률)|Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)|Q⁽²⁾ₓ(사망·암 결합)|Q⁽³⁾ₓ(사망·80% 이상 장해·암 결합)" && ratePick === "Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)" && !b1.includes("결합 위험률을 위험률 표에 넣기"), `${rateOpts.join(" / ")} · ${ratePick}`);
  const benRes = (await p.textContent(".card[data-card=B01] .calc-panel .calc-table")).replace(/\s+/g, " ");
  ok("B01 산출 결과: 대상자수 · 대상 위험률 열(Q(1) 사망·80% 이상 장해 결합)", benRes.includes("대상 위험률") && benRes.includes("Q⁽¹⁾ₓ(사망·80% 이상 장해 결합)"), benRes.slice(0, 160));
  ok("보험금 산출 결과(Cx · Mx)는 접혀 있다", (await p.locator(".card[data-card=B01] .sub-open details.calc-fold").count()) === 1 && (await p.locator(".card[data-card=B01] details.calc-fold[open]").count()) === 0);
  await p.click(".card[data-card=B01] .sub-open details.calc-fold summary");
  await p.waitForTimeout(300);
  const cmHead = await p.$$eval(".card[data-card=B01] details.calc-fold[open] thead th", (e) => e.map((x) => x.textContent.trim()));
  const cmRows = await p.locator(".card[data-card=B01] details.calc-fold[open] tbody tr").count();
  ok("펼치면 연령마다 Cx · Mx (종신 — 72줄)", cmHead.join("|") === "t|연령|Cx|Mx" && cmRows === 72, `${cmHead.join("|")} · ${cmRows}줄`);
  ok("보험금 칸: 이름 · 급부 유형 · 보험기간(M01 에서) · 대상자수 · 대상 위험률",
    ["급부 유형", "보험기간", "대상자수", "대상 위험률"].every((t) => b1.includes(t))
    && (await p.locator(".card[data-card=B01] .sub-open [data-path$='.endAge'] input").count()) === 0
    && (await p.textContent(".card[data-card=B01] .sub-open [data-path$='.endAge'] .ben-term")).includes("종신"), b1.slice(0, 120));
  ok("보험기간은 보험금에서 고치지 않는다 — 맨 위 산출 조건에 보이고(종신은 고정), M01 가입 조건에서 정한다",
    (await p.locator(".trial-bar .trial-fixed").count()) === 1 && (await p.textContent(".trial-bar .trial-fixed")).includes("담보별"));
  const fldRows = await p.$$eval(".card[data-card=B01] .fld:not(.ben-grid .fld)", (els) => els.map((f) => {
    const lab = f.querySelector(".fld-label"), box = f.querySelector(".fld-box");
    if (!lab || !box) return null;
    const a = lab.getBoundingClientRect(), c = box.getBoundingClientRect();
    return Math.abs((a.top + a.height / 2) - (c.top + c.height / 2)) < 6;
  }).filter((x) => x !== null));
  ok("입력 칸은 이름과 칸이 한 줄 (자리가 모자랄 때만 두 줄)", fldRows.length >= 2 && fldRows.every(Boolean), `${fldRows.filter(Boolean).length}/${fldRows.length}`);
  await p.click(".card[data-card=B01] .lx-from button:has-text('유지자 카드에서 보기')");
  await p.waitForTimeout(600);
  ok("[유지자 카드에서 보기] → S01 이 펼쳐지고 [납입] 유지자 lx(3) 표가 강조된다",
    (await p.locator(".card.card-open").getAttribute("data-card")) === "S01"
    && (await p.$$eval(".doc-body .doc-hl", (e) => e.map((x) => x.textContent))).some((t) => t.startsWith("(3) l(3)x")));

  // 0-2b) 보장 카드 — 산출방법서 마. 보장 표: 보장마다 배수 · 면책 · 삭감기간 · 삭감 시 지급률
  await p.click(".card[data-card=B02] .card-head");
  await p.waitForTimeout(700);
  const covHead = await p.$$eval(".card[data-card=B02] .cover-table thead th", (e) => e.map((x) => x.textContent.trim()));
  const hlC = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.replace(/\s+/g, " ").slice(0, 40)));
  ok("B02 보장: 표 칸 = 산출방법서 마. 보장(구분 · 보장금액 기준(카드 안 선택 — 정액 · 보험료의 배수) · 보장금액 배수 · 면책 · 삭감기간 · 삭감 시 지급률), 보장 둘 · 열면 보장 표와 PVB 식이 비친다",
    covHead.join("|") === "구분|보장금액 기준|보장금액 배수|면책|삭감기간|삭감 시 지급률" && (await p.locator(".card[data-card=B02] .cover-table tbody tr").count()) === 2
    && (await p.inputValue(".card[data-card=B02] tbody tr >> nth=0 >> [aria-label='보장금액 기준']")) === "sum"
    && hlC.some((t) => t.startsWith("암 진단")) && (await p.$$eval(".doc-body .doc-hl", (els) => els.some((e) => e.textContent.includes("PVB")))), hlC.join(" / ").slice(0, 200));
  ok("암 진단 행 — 0.5배 · 90일 면책 · 삭감 없음", (await p.inputValue(".card[data-card=B02] tbody tr >> nth=1 >> [aria-label='면책']")) === "90"
    && (await p.inputValue(".card[data-card=B02] tbody tr >> nth=1 >> [aria-label='삭감기간']")) === "0" && (await p.locator(".card[data-card=B02] tbody tr >> nth=1 >> [aria-label='삭감 시 지급률']").isDisabled()));
  const prem0 = (await p.textContent(".trial-bar")).replace(/\s+/g, " ");
  await p.selectOption(".card[data-card=B02] tbody tr >> nth=1 >> [aria-label='삭감기간']", "730");     // 면책 90일 + 2년 50% 삭감을 함께
  await p.waitForTimeout(900);
  const covRow = await p.locator(".doc-body tr", { hasText: "암 진단" }).filter({ hasText: "2년" }).first().textContent().catch(() => "");
  const prem1 = (await p.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("면책과 삭감을 함께 — 문서 보장 표에 '90일 · 2년 · 50%' · 보험료가 내려간다", /90일2년50%/.test(covRow.replace(/\s+/g, "")) && prem1 !== prem0, `${covRow} · ${prem1.slice(0, 60)}`);
  await p.selectOption(".card[data-card=B02] tbody tr >> nth=1 >> [aria-label='삭감기간']", "0");
  await p.waitForTimeout(900);
  ok("삭감을 없애면 처음 보험료로", (await p.textContent(".trial-bar")).replace(/\s+/g, " ") === prem0);
  // ＋ 보장 → 새 행의 구분(이름)을 보장 표에서 바로 고친다 · 대상자수·급부 위험률은 B01 에서 확인하라는 안내
  await p.click(".card[data-card=B02] button:has-text('＋ 보장')");
  await p.waitForTimeout(700);
  await p.fill(".card[data-card=B02] tbody tr >> nth=2 >> td >> nth=0 >> input", "암 수술");
  await p.waitForTimeout(800);
  const addMsg = (await p.textContent(".card[data-card=B02] .cover-added").catch(() => "")).replace(/\s+/g, " ");
  ok("＋ 보장 → 구분(이름)을 보장 표에서 고친다 — 문서 보장 표·보험금 머리에 함께 · B01 에서 확인하라는 안내",
    (await p.locator(".doc-body tr", { hasText: "암 수술" }).count()) >= 1 && (await p.locator(".doc-body p", { hasText: "(3) 암 수술" }).count()) === 1 && addMsg.includes("B01 보험금"), addMsg);
  await p.click(".card[data-card=B02] .cover-added button:has-text('보험금 카드에서 보기')");
  await p.waitForTimeout(700);
  ok("[보험금 카드에서 보기] → B01 이 펼쳐진다", (await p.locator(".card.card-open").getAttribute("data-card")) === "B01");
  for (let k = 0; k < 4 && (await p.locator(".doc-body p", { hasText: /^\(3\) (암 수술|담보)/ }).count()) > 0; k++) { await p.locator(".pane-tool", { hasText: "↶ 되돌리기" }).click(); await p.waitForTimeout(600); }
  await p.click(".card[data-card=B02] .card-head");                         // 다음 단계가 B01 을 여는 데서 시작하게(B02 를 펼친 처음 상태로)
  await p.waitForTimeout(500);
  const back3 = await p.$$eval(".doc-body p", (e) => e.map((x) => x.textContent).filter((t) => /^\(3\) /.test(t)));
  ok("되돌려 보장 둘로", !back3.some((t) => /^\(3\) (암 수술|담보)/.test(t)) && (await p.textContent(".trial-bar")).replace(/\s+/g, " ") === prem0, `${back3.join(" / ")} · ${(await p.textContent(".trial-bar")).replace(/\s+/g, " ").slice(0, 120)} · 처음 ${prem0.slice(0, 120)}`);

  // 0-3) 식을 고치면 산출방법서와 시산이 함께 바뀐다 → 되돌리기
  await p.click(".card[data-card=B01] .card-head");
  await p.waitForTimeout(600);
  const docCancer = () => p.locator(".doc-body .formula", { hasText: "PVB" }).first().textContent();   // 마. 보장의 S_t · PVB
  const pvb2 = async () => (await p.textContent(".card[data-card=B01] .calc-panel .calc-table")).replace(/\s+/g, " ");
  const was = await pvb2();
  const docWas = await docCancer();                                            // 암 진단의 식 덩이 — 면책이 보장금액 배수 S 로 들어 있다
  await p.click(".card[data-card=B01] .fold-head >> nth=1");                   // 둘째 담보(암 진단)
  await p.waitForTimeout(500);
  const box2 = p.locator(".card[data-card=B01] .sub-open .formula-card").last();
  ok("B01: 보험금마다 식 한 덩이 · 마. 보장의 PVB = 1·M_x + 0.5·( M_{x+0.25} − M_{x+n} ) — 90일 면책이 M 의 시작에 나타난다",
    (await p.locator(".card[data-card=B01] .sub-open .formula-card").count()) === 1 && /x\+0\.25/.test(docWas) && /PVB/.test(docWas), docWas);
  await box2.locator("button:has-text('식 고치기')").click();
  const ta2 = box2.locator("textarea");
  await ta2.fill((await ta2.inputValue()).replace("if( t = 0, 1 − 3/12, 1 )", "1"));
  await p.waitForTimeout(1000);
  const [chip2, doc2, now2] = [await box2.locator(".chip-changed").count(), await docCancer(), await pvb2()];
  ok("B01 에서 식을 고치면 '고친 식' 딱지 · 산출방법서의 식 · 시산 PVB 가 함께 바뀐다",
    chip2 === 1 && doc2 !== docWas && now2 !== was, `딱지 ${chip2} · 문서 ${doc2 !== docWas ? "바뀜" : "그대로"} · PVB ${now2 !== was ? "바뀜" : "그대로"}`);
  await box2.locator("button:has-text('되돌리기')").click();
  await p.waitForTimeout(1000);
  ok("[되돌리기] → 자동 식으로 돌아가고 시산도 처음 값", (await docCancer()) === docWas && (await pvb2()) === was);

  // 0-4) 수식 숨기기/보이기 · 표준 산출방법서의 장 구성
  const nBox = await p.locator(".card[data-card=B01] .formula-card").count();
  await p.click(".card[data-card=B01] .card-fx");
  await p.waitForTimeout(400);
  const hid = await p.locator(".card[data-card=B01] .formula-card").count();
  await p.click(".card[data-card=B01] .card-fx");
  await p.waitForTimeout(400);
  ok("카드의 [수식 숨기기] → 그 카드의 식이 사라지고, [수식 보이기] 로 돌아온다",
    nBox > 0 && hid === 0 && (await p.locator(".card[data-card=B01] .formula-card").count()) === nBox, `${nBox} → ${hid} → 되돌림`);
  // 0-4b) M08 책임준비금·해지환급금 — 식과 시산(V · W · 환급률)
  await p.click(".card[data-card=M08] .card-head");
  await p.waitForTimeout(900);
  const m8 = (await p.textContent(".card[data-card=M08]")).replace(/\s+/g, " ");
  ok("M08: 계산에 반영되는 조건 표(해약공제 기간 · 해약공제 신계약비 · 결산 적립금 max(V, V^{표준}) 식) + 10만원당 V · W · 환급률 산출 결과(담보 둘)", m8.includes("계산에 반영되는 조건") && (await p.locator(".card[data-card=M08] .note-item .katex").count()) === 3 && (await p.locator(".card[data-card=M08] .note-item").count()) === 4 && (await p.locator(".card[data-card=M08] .calc-table").count()) === 2
    && /준비금 V \(10만원당\)[\d,]+/.test(m8) && /환급률[\d.]+%/.test(m8), m8.slice(0, 100));
  await p.click(".card[data-card=M08] .card-fx");
  await p.waitForTimeout(400);
  ok("M08 의 식: P_β · V · 해약공제 신계약비 · 해약공제 · W · 납입누계 · 환급률", (await p.locator(".card[data-card=M08] .formula-card").count()) === 7);
  const outline = await p.$$eval("#print-area h2, #print-area h3", (e) => e.map((x) => x.textContent));
  ok("산출방법서가 v8 장 구성 — 1. 보험료(가. 기초율 · 나. 기호 · 다. 유지자 · 라. 보험금 · 마. 보장 · 바. 순보험료) · 2. 책임준비금 · 3. 해지환급금",
    outline.join(" | ") === "개요 | 1. 보험료의 계산에 관한 사항 | 가. 예정기초율 | 나. 기호의 정의 | 다. 유지자 | 라. 보험금 | 마. 보장 | 바. 순보험료 및 영업보험료 | 2. 책임준비금의 계산에 관한 사항 | 3. 해지환급금의 계산에 관한 사항 | 4. 별첨 — 위험률 표",
    outline.join(" | "));
  await p.screenshot({ path: `${OUT}/s1b_cards.png` });

  // 0-5) 보험료 계산 — 엑셀처럼 한 해 한 줄, 열·칸을 누르면 그 식
  // 0-5) 보험료 산출 창 — 조건 오른쪽에 열린다: 요약·그래프 · 계산 시트 · 엑셀 · 파이썬 · VBA · 산출 흐름, [＝ 계산] 을 눌러야 조건이 반영된다
  await p.click("header button:has-text('보험료 계산')");
  const PANE = "section[aria-label='보험료 산출']";
  await p.waitForSelector(`${PANE} .calc-hero`);
  ok("[＝ 보험료 계산] → 조건 오른쪽에 보험료 산출 창, 산출방법서는 숨고 조건은 그대로", (await p.locator(".doc-body").count()) === 0 && (await p.locator(".form-body").count()) === 1
    && (await p.$eval(".seg button:has-text('보험료 산출')", (e) => e.getAttribute("aria-pressed"))) === "true");
  const paneTabs = await p.$$eval(`${PANE} .calc-pane > .calc-tabs button`, (e) => e.map((x) => x.textContent.trim()));
  const paneHero = (await p.textContent(`${PANE} .calc-hero`)).replace(/\s+/g, " ");
  ok("보험료 산출 창: 탭 여섯(요약·그래프 · 계산 시트 · 엑셀 · 파이썬 · VBA · 산출 흐름) · 합계 342,500원", paneTabs.join("|") === "요약 · 그래프|계산 시트|엑셀|파이썬|VBA|산출 흐름" && paneHero.includes("342,500원"), `${paneTabs.join("|")} · ${paneHero}`);
  const paneYears = await p.locator(`${PANE} .calc-years tbody tr`).count();
  const paneLines = await p.locator(`${PANE} .calc-chart svg polyline`).count();
  ok("요약: 연도별 그래프(납입누계 · 책임준비금 · 해약환급금 선 셋, 범례) · 연도별 표 72줄(0 ~ 71년)", paneLines === 3 && paneYears === 72 && (await p.textContent(`${PANE} .calc-legend`)).includes("책임준비금"), `${paneLines}선 · ${paneYears}줄`);
  const paneChart = await p.locator(`${PANE} .calc-chart-box > svg`).boundingBox();
  await p.mouse.move(paneChart.x + paneChart.width * 0.5, paneChart.y + paneChart.height * 0.5);
  await p.waitForTimeout(150);
  ok("그래프에 마우스를 올리면 그 해의 세 값", (await p.locator(`${PANE} .calc-tip`).count()) === 1 && /경과 \d+년/.test(await p.textContent(`${PANE} .calc-tip`)));
  const panePay = (await p.textContent(`${PANE} .calc-mini >> nth=1`)).replace(/\s+/g, " ");
  ok("납입방법별 보험료 표 — 월납 342,500원", panePay.includes("월납") && panePay.includes("연납") && panePay.includes("342,500원"), panePay.slice(0, 120));
  // 조건을 바꾸면 [계산] 을 누를 때까지 그대로, 누르면 새 보험료
  await p.click(".card[data-card=M03] .card-head");
  const i0 = await p.locator("[data-path='basis.interest'] input").inputValue();
  await p.locator("[data-path='basis.interest'] input").fill("3%");
  await p.waitForTimeout(600);
  const staleOn = (await p.locator(`${PANE} .calc-stale`).count()) === 1, heroKeep = (await p.textContent(`${PANE} .calc-hero`)).includes("342,500원");
  await p.click(`${PANE} button:has-text('＝ 계산')`);
  await p.waitForTimeout(400);
  const hero2 = (await p.textContent(`${PANE} .calc-hero`)).replace(/\s+/g, " ");
  ok("조건(이율 → 3%)을 바꾸면 '조건이 바뀌었습니다' · 보험료는 그대로 → [＝ 계산] 을 누르면 새 보험료(더 싸다)", staleOn && heroKeep && !hero2.includes("342,500원") && (await p.locator(`${PANE} .calc-stale`).count()) === 0, `${i0} → 3% · ${hero2}`);
  await p.locator("[data-path='basis.interest'] input").fill(i0);
  await p.waitForTimeout(600);
  await p.click(`${PANE} button:has-text('＝ 계산')`);
  await p.waitForTimeout(400);
  ok("이율을 되돌리고 [＝ 계산] → 다시 342,500원", (await p.textContent(`${PANE} .calc-hero`)).includes("342,500원"));
  await p.click(".card[data-card=M03] .card-head");
  // 조건 숨기기 → 보험료 산출 창이 넓어진다
  const pw0 = (await p.locator(PANE).boundingBox()).width;
  await p.click(".seg button:has-text('조건')");
  await p.waitForTimeout(200);
  const pw1 = (await p.locator(PANE).boundingBox()).width;
  await p.click(".seg button:has-text('조건')");
  await p.waitForTimeout(200);
  ok("[보기 → 조건] 숨기기 · 보이기 — 숨기면 보험료 산출 창이 넓어진다", pw1 > pw0 + 200 && (await p.locator(".form-body").count()) === 1, `${Math.round(pw0)} → ${Math.round(pw1)}`);
  // 엑셀 탭 — 내려받는 엑셀과 같은 칸(수식)
  await p.click(`${PANE} .calc-tabs button:has-text('엑셀')`);
  const xlTabs = await p.$$eval(`${PANE} .calc-units [role=tab]`, (e) => e.map((x) => x.textContent));
  await p.click(`${PANE} .calc-units [role=tab]:has-text('주계약')`);
  await p.waitForSelector(`${PANE} .calc-xlsx-grid td.xf`);
  ok("엑셀 탭: 장 차례 조건 · 위험률 · 주계약 — 주계약 장은 현가율부터 수식(=)", xlTabs[0] === "조건" && xlTabs[1] === "위험률" && xlTabs.includes("주계약")
    && (await p.locator(`${PANE} .calc-xlsx-grid td.xf`).count()) > 100, xlTabs.join(" | "));
  // VBA 탭 — 단계마다 옮긴 모듈 · .bas · .zip(엑셀 + VBA)
  await p.click(`${PANE} .calc-tabs button:has-text('VBA')`);
  const paneVba = await p.textContent(`${PANE} .calc-code`);
  ok("VBA 탭: Attribute VB_Name · Option Explicit · S01 유지자 → M07 보험료 구역 · LifeCalc_Run", paneVba.includes('Attribute VB_Name = "LifeCalc"') && paneVba.includes("Option Explicit") && paneVba.includes("' === S01 유지자 ===") && paneVba.includes("Public Sub LifeCalc_Run()"));
  const [xlsmDl] = await Promise.all([p.waitForEvent("download"), p.click(`${PANE} .calc-vba button:has-text('엑셀/VBA 내려받기')`)]);
  const xlsmFiles = unzipStored(fs.readFileSync(await xlsmDl.path()));
  const xlsmCt = (xlsmFiles["[Content_Types].xml"] || Buffer.alloc(0)).toString("utf8");
  const xlsmWb = (xlsmFiles["xl/workbook.xml"] || Buffer.alloc(0)).toString("utf8");
  ok("[엑셀/VBA 내려받기] → .xlsm 하나에 VBA 프로젝트 · 장 차례 조건 → 위험률 → 주계약", xlsmDl.suggestedFilename().endsWith("_보험료계산.xlsm") && !!xlsmFiles["xl/vbaProject.bin"] && xlsmCt.includes("macroEnabled")
    && /<sheet name="조건"[^>]*\/>\s*<sheet name="위험률"/.test(xlsmWb), `${xlsmDl.suggestedFilename()} [${Object.keys(xlsmFiles).length}개]`);
  const [pyZipDl] = await Promise.all([p.waitForEvent("download"), p.click(`${PANE} .calc-vba button:has-text('파이썬 내려받기')`)]);
  const pyZipFiles = Object.keys(unzipStored(fs.readFileSync(await pyZipDl.path())));
  ok("[파이썬 내려받기] → .zip 에 스크립트 · 조건.csv · 위험률.csv · 읽어보기", pyZipDl.suggestedFilename().endsWith("_파이썬.zip") && pyZipFiles.some((n) => n.endsWith(".py")) && ["조건.csv", "위험률.csv"].every((n) => pyZipFiles.includes(n)), pyZipFiles.join(", "));
  // 파이썬 · 산출 흐름 탭은 창 안에
  await p.click(`${PANE} .calc-tabs button:has-text('파이썬')`);
  ok("파이썬 탭: 셀 17개가 창 안에", (await p.locator(`${PANE} .py-cell`).count()) === 17);
  await p.click(`${PANE} .calc-tabs button:has-text('산출 흐름')`);
  await p.waitForSelector(`${PANE} [data-flow]`);
  ok("산출 흐름 탭: 상자 18개가 창 안에", (await p.locator(`${PANE} [data-flow]`).count()) === 18);
  // 계산 시트 탭 → [창으로 크게] → 화면 가득한 보험료 계산 창 (아래는 그 창의 시험)
  await p.click(`${PANE} .calc-tabs button:has-text('계산 시트')`);
  await p.waitForSelector(`${PANE} .calc-grid`);
  ok("계산 시트 탭: 한 해 한 줄 표가 창 안에(72줄)", (await p.locator(`${PANE} .calc-grid tbody tr`).count()) === 72);
  await p.screenshot({ path: `${OUT}/s1c_pane.png` });
  await p.click(`${PANE} button:has-text('창으로 크게')`);
  await p.waitForSelector(".calc-modal .calc-grid");
  // 전체 보기 ↔ 원래 크기로
  const cw0 = await p.$eval(".calc-modal", (e) => e.getBoundingClientRect().width);
  await p.click(".calc-modal button:has-text('전체 보기')");
  await p.waitForTimeout(200);
  const cw1 = await p.$eval(".calc-modal", (e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height, window.innerWidth, window.innerHeight]);
  await p.click(".calc-modal button:has-text('원래 크기로')");
  await p.waitForTimeout(200);
  const cw2 = await p.$eval(".calc-modal", (e) => e.getBoundingClientRect().width);
  ok("보험료 계산 창 — [전체 보기] 로 화면 가득히, [원래 크기로] 로 되돌린다", cw1[0] >= cw1[2] - 1 && cw1[1] >= cw1[3] - 1 && Math.abs(cw2 - cw0) < 2 && (await p.locator(".calc-modal button:has-text('전체 보기')").count()) === 1, `${cw0} → ${cw1.join("×")} → ${cw2}`);
  const cHead = await p.$$eval(".calc-modal thead tr:nth-child(2) th", (e) => e.map((x) => x.textContent.trim()));
  ok("보험료 계산 표: 위험률 → 현가율 둘 → 유지자 lx(k)·Dx·Nx → 이 담보의 l·지급자수 → 현가·누계 → 보장금액 배수·급부 현가",
    /사망률/.test(cHead[3]) && cHead.filter((t) => t.includes("현가율")).length === 2
    && cHead.some((t) => t.includes("유지자수 lx(1)")) && cHead.some((t) => t.includes("유지자수 lx(3)")) && cHead.some((t) => t.includes("[납입]"))
    && cHead.some((t) => t.includes("지급자수")) && cHead.some((t) => t.includes("현가의 누계")) && cHead.some((t) => t.includes("책임준비금")) && cHead.some((t) => t.includes("환급률")), `${cHead.length}열 ${cHead.slice(0, 12).join("|")}`);
  const inputs = (await p.textContent(".calc-modal .calc-left")).replace(/\s+/g, " ");
  ok("왼쪽에 계약·기초율 — 가입나이·가입금액·보장기간·납입기간·납입주기·이율·현가율·배수·보장금액·사업비",
    ["가입나이 x", "보험가입금액", "보장기간 n", "납입기간 m", "납입주기 k", "적용이율 i", "현가율 v", "보장금액 배수", "보장금액", "α_S", "γ"].every((t) => inputs.includes(t)), inputs.slice(0, 120));
  const nRow = await p.locator(".calc-modal .calc-grid tbody tr").count();
  const sums = (await p.textContent(".calc-modal .calc-sum")).replace(/\s+/g, " ");
  ok("담보 하나가 보장기간 만큼 한 해 한 줄(72줄) · 표 아래 N*·PVB·P·G·10만원당 261 · 담보 보험료 261,000원",
    nRow === 72 && /N\*/.test(sums) && sums.includes("261") && sums.includes("261,000 원"), `${nRow}줄 · ${sums.slice(0, 80)}`);
  ok("보험료 합계 — 이 앱이 독자적으로 낸 값", (await p.textContent(".calc-modal .calc-total")).replace(/\s+/g, " ").includes("342,500 원"));
  ok("표 옆 보험료: G₁(6자리) · 10만원당 · P_β · 표준기초율·해약공제 신계약비까지", /G₁/.test(sums) && /P_?β/.test(sums) && /α/.test(sums) && sums.includes("준비금 산출용"), sums.slice(0, 160));
  await p.click(".calc-modal th.calc-col:has-text('유지자수 lx(1)') >> nth=0");
  await p.waitForTimeout(300);
  ok("열 제목을 누르면 그 열을 만든 식이 팝업으로", (await p.textContent(".calc-modal .calc-pop")).includes("l^{(1)}_{x+t+1} = l^{(1)}_{x+t}"), (await p.textContent(".calc-modal .calc-pop")).slice(0, 120));
  await p.click(".calc-modal tbody tr:nth-child(2) td:nth-child(10)");         // 2줄 · 유지자수 lx(1) (위험률 열: 사망·장해·암 → 현가율 둘 → Q⁽¹⁾ → l⁽¹⁾)
  await p.waitForTimeout(300);
  const cell = (await p.textContent(".calc-modal .calc-pop")).replace(/\s+/g, " ");
  ok("값을 누르면 그 해에 쓰인 값까지 — l⁽¹⁾(41) = l⁽¹⁾(40) × (1 − Q⁽¹⁾(40))", cell.includes("1년 뒤 (41세)") && cell.includes("100,000"), cell.slice(0, 120));
  await p.click(".calc-modal .calc-tabs button:nth-child(2)");
  await p.waitForTimeout(500);
  ok("담보 탭으로 담보마다 따로 본다 (암 진단 100세 만기 — 60년)", (await p.locator(".calc-modal .calc-grid tbody tr").count()) === 61);
  await p.screenshot({ path: `${OUT}/s1c_premium.png` });
  // 0-5b) Python 일괄 산출 — 셀마다 주석 단 코드 (실행은 Pyodide 를 받아야 하므로 여기서는 열어 보기만)
  await p.click(".calc-modal button:has-text('Python 일괄 산출')");
  await p.waitForSelector(".py-modal .py-cell");
  const pyTitles = await p.$$eval(".py-modal .py-title", (e) => e.map((x) => x.textContent));
  const pyCode = await p.textContent(".py-modal .py-cell:nth-child(3) .py-code").catch(() => "");
  ok("Python 일괄 산출: 계약·기초율 → 위험률 표 → 담보마다 조건/유지자/현가/보험료/준비금 → 합계 17셀, 식이 주석으로",
    pyTitles.length === 17 && pyTitles[0] === "계약·기초율" && pyTitles[16] === "합계" && pyTitles.some((t) => t.includes("책임준비금·해지환급금")) && pyCode.includes("# 담보 하나를 독립된"), pyTitles.join(" | ").slice(0, 120));
  ok("Python 창에 [▶ 전부 실행] · [.py 내려받기]", (await p.locator(".py-modal button:has-text('전부 실행')").count()) === 1 && (await p.locator(".py-modal button:has-text('.py 내려받기')").count()) === 1);
  await p.click(".py-modal button:has-text('닫기')");
  await p.waitForTimeout(300);
  await p.click(".calc-modal button:has-text('닫기')");
  await p.waitForTimeout(300);
  // 보험료 산출 창을 닫고 산출방법서를 다시 켠다(아래 시험은 산출방법서를 본다)
  await p.click(".seg button:has-text('보험료 산출')");
  await p.click(".seg button:has-text('산출방법서')");
  await p.waitForSelector(".doc-body");
  ok("[보기] 로 보험료 산출 창을 숨기고 산출방법서를 다시 켠다", (await p.locator(PANE).count()) === 0);

  // 0-6) 산출 흐름 — 보험료가 나오는 차례를 이어진 상자로: 상자마다 설명 · 식 · 파이썬 코드 · 값, 앱 · 파이썬 · 엑셀 비교 (파이썬 실행은 Pyodide 를 받아야 하므로 여기서는 하지 않는다)
  const headBtns = await p.$$eval("header > button, header > details > summary", (e) => e.map((x) => x.textContent.trim()));
  ok("머리 단추 차례: ＝ 보험료 계산 · 불러오기 · 패키지 · 샘플 · 내보내기 · 설정 (산출 흐름은 보험료 산출 창의 탭)", headBtns.join("|").replace(/ ▾/g, "").includes("보험료 계산|불러오기|패키지|샘플|내보내기|설정") && !headBtns.includes("산출 흐름"), headBtns.join(" | "));
  await p.click("header > button:has-text('보험료 계산')");
  await p.waitForSelector(PANE);
  // 이미 열린 창에서 다시 누르면 창 테두리를 반짝여 알린다(예전에는 아무 일이 없는 것처럼 보였다)
  await p.click("header > button:has-text('보험료 계산')");
  await p.waitForTimeout(150);
  ok("[＝ 보험료 계산] 을 다시 누르면 열린 창을 반짝여 알린다", await p.evaluate((sel) => document.querySelector(sel).getAnimations().length > 0, PANE));
  await p.click(`${PANE} .calc-tabs button:has-text('산출 흐름')`);
  await p.click(`${PANE} button:has-text('창으로 크게')`);
  const FLOW = "[role=dialog][aria-label='산출 흐름']";
  await p.waitForSelector(`${FLOW} [data-flow]`);
  const flowIds = await p.$$eval(`${FLOW} [data-flow]`, (e) => e.map((x) => x.dataset.flow));
  const flowTotal = (await p.textContent(`${FLOW} [data-flow=total]`)).replace(/\s+/g, " ");
  ok("산출 흐름: 산출방법서 → 기초율 · 위험률 → 보장마다 갈래(조건 · 유지자 · 보험금 · 납입 · 보장 · 보험료 · 준비금) → 합계 342,500원 — 상자 18개",
    flowIds.length === 18 && flowIds[0] === "doc" && flowIds.at(-1) === "total" && flowIds.filter((x) => x.endsWith(":prem")).length === 2 && flowTotal.includes("342,500"), `${flowIds.length}개 · ${flowTotal}`);
  const premId = flowIds.find((x) => x.endsWith(":prem"));
  const premBox = (await p.textContent(`${FLOW} [data-flow='${premId}']`)).replace(/\s+/g, " ");
  await p.click(`${FLOW} [data-flow='${premId}']`);
  await p.waitForTimeout(300);
  const flowSide = (await p.textContent(`${FLOW} .flow-side`)).replace(/\s+/g, " ");
  ok("산출 흐름: 보험료 상자(10만원당 261)를 누르면 받는 값 · 내는 값 · 식 · 산출 값 · 파이썬 코드가 옆에", premBox.includes("261") && ["받는 값", "내는 값", "산출방법서", "앞 단계", "산출 값", "파이썬 코드", "아직 실행하지 않았습니다"].every((t) => flowSide.includes(t))
    && (await p.locator(`${FLOW} .flow-side .formula-preview .katex`).count()) >= 1 && (await p.locator(`${FLOW} .flow-side .flow-code .flow-ln`).count()) >= 5, `${premBox} · ${flowSide.slice(0, 100)}`);
  await p.click(`${FLOW} button:has-text('앱 · 파이썬 · 엑셀 비교')`);
  await p.waitForFunction((sel) => document.querySelector(sel)?.textContent.includes("지금 내려받는 엑셀") && !document.querySelector(sel).textContent.includes("계산 중"), `${FLOW} .flow-side`, { timeout: 15000 }).catch(() => {});
  const cmpText = (await p.textContent(`${FLOW} .flow-cmp`)).replace(/\s+/g, " ");
  const cmpSide = (await p.textContent(`${FLOW} .flow-side`)).replace(/\s+/g, " ");
  ok("산출 흐름: 비교 표 — 보장마다 N* · PVB · P · G₁ · 10만원당과 합계, 파이썬 '실행 전' · 엑셀은 처음부터 지금 내려받는 엑셀의 값(앱과 같음) · 고친 엑셀 올리기", (await p.locator(`${FLOW} .flow-cmp tr[data-key]`).count()) >= 10
    && cmpText.includes("실행 전") && !cmpText.includes("올리기 전") && !cmpText.includes("계산 중") && cmpSide.includes("지금 내려받는 엑셀") && !cmpSide.includes("어긋") && cmpText.includes("342,500") && (await p.locator(`${FLOW} input[aria-label='엑셀 계산 파일']`).count()) === 1, cmpText.slice(0, 160));
  const [flPy] = await Promise.all([p.waitForEvent("download"), p.click(`${FLOW} button:has-text('파이썬 내려받기')`)]);
  const flPyFiles = unzipStored(fs.readFileSync(await flPy.path()));
  const flPyName = Object.keys(flPyFiles).find((n) => n.endsWith(".py")) || "", flPyText = (flPyFiles[flPyName] || Buffer.alloc(0)).toString("utf8");
  const [flXlsm] = await Promise.all([p.waitForEvent("download"), p.click(`${FLOW} button:has-text('엑셀/VBA 내려받기')`)]);
  const flXlBuf = fs.readFileSync(await flXlsm.path()), flXlFiles = unzipStored(flXlBuf);
  ok("산출 흐름: 파이썬(.zip — 단계마다 주석 단 .py + 조건 · 위험률 csv) · 엑셀/VBA(.xlsm — 수식 + VBA 프로젝트) 내려받기", flPy.suggestedFilename().endsWith("_파이썬.zip") && (flPyText.match(/^# /gm) || []).length >= 30 && flPyText.includes("COMPARE")
    && flXlsm.suggestedFilename().endsWith("_보험료계산.xlsm") && flXlBuf.slice(0, 2).toString("latin1") === "PK" && !!flXlFiles["xl/vbaProject.bin"],
    `${flPy.suggestedFilename()} [${Object.keys(flPyFiles).join(", ")}] · ${flXlsm.suggestedFilename()}`);
  // 앱이 만든 엑셀에는 수식만 있다 — 그대로 올리면 "엑셀에서 한 번 열어 저장" 하라고 알린다(틀린 값으로 견주지 않는다)
  await p.setInputFiles(`${FLOW} input[aria-label='엑셀 계산 파일']`, { name: "수식만.xlsm", mimeType: "application/vnd.ms-excel.sheet.macroEnabled.12", buffer: flXlBuf });
  await p.waitForTimeout(600);
  const xlNote = await p.textContent(`${FLOW} .flow-side .calc-warn`).catch(() => "");
  ok("산출 흐름: 계산값이 없는 엑셀을 올리면 엑셀에서 열어 저장하라고 알린다", xlNote.includes("엑셀에서 한 번 열어 저장"), xlNote.slice(0, 100));
  ok("산출 흐름: 수식만 든 파일이면 엑셀 값은 지금 내려받는 엑셀 그대로(비교가 비지 않는다)", !(await p.textContent(`${FLOW} .flow-cmp`)).includes("계산 중"));
  await p.screenshot({ path: `${OUT}/s1d_flow.png` });
  // 오른쪽 탭 셋 — 모듈 · 대표연령 보험료 · 조건별 보험료
  const sideTabs = await p.$$eval(`${FLOW} [role=tablist][aria-label='오른쪽 보기'] [role=tab]`, (e) => e.map((x) => x.textContent.trim()));
  ok("산출 흐름 오른쪽 탭 셋: 모듈 · 대표연령 보험료 · 조건별 보험료", sideTabs.join("|") === "모듈|대표연령 보험료|조건별 보험료", sideTabs.join(" | "));
  await p.click(`${FLOW} [role=tab]:has-text('대표연령 보험료')`);
  const REP = `${FLOW} [aria-label='대표연령 보험료']`;
  await p.waitForSelector(`${REP} .flow-rep`);
  const repHead = (await p.textContent(`${REP} .flow-rep thead`)).replace(/\s+/g, " ");
  const repSum = (await p.textContent(`${REP} .flow-sumrow`)).replace(/\s+/g, " ");
  ok("대표연령 보험료: 보장마다 Dₓ · N* · Mₓ · PVB · P · G · 10만원당 · 보험료, 합계 342,500원", ["N*", "PVB", "P", "G", "10만원당"].every((t) => repHead.includes(t)) && repSum.includes("342,500")
    && (await p.locator(`${REP} .flow-rep tbody tr`).count()) === 3, `${repHead} / ${repSum}`);
  await p.fill(`${REP} input[aria-label='가입나이']`, "50");
  await p.waitForTimeout(400);
  const repSum50 = (await p.textContent(`${REP} .flow-sumrow`)).replace(/\s+/g, " ");
  ok("대표연령 보험료: 가입나이를 50 으로 바꾸면 결과가 바뀐다(맨 위 산출 조건은 그대로)", !repSum50.includes("342,500") && /\d/.test(repSum50), repSum50);
  await p.click(`${FLOW} [role=tab]:has-text('조건별 보험료')`);
  const GRID = `${FLOW} [aria-label='조건별 보험료']`;
  await p.waitForSelector(`${GRID} .flow-cond`);
  const ageRows = await p.locator(`${GRID} .flow-cond tbody tr`).count();
  const ageLines = await p.locator(`${GRID} svg[aria-label='성별·연령별 보험료 그래프'] polyline`).count();
  ok("조건별 보험료 — 성별·연령별: 가입나이 줄마다 남 · 여 보험료 표와 그래프 선 둘", ageRows >= 5 && ageLines === 2, `${ageRows}줄 · 선 ${ageLines}개`);
  const svgBox = await p.locator(`${GRID} svg[aria-label='성별·연령별 보험료 그래프']`).boundingBox();
  await p.mouse.move(svgBox.x + svgBox.width / 2, svgBox.y + svgBox.height / 2);
  await p.waitForTimeout(200);
  ok("조건별 보험료 그래프: 마우스를 올리면 툴팁", (await p.locator(`${GRID} .calc-tip`).count()) === 1);
  await p.selectOption(`${GRID} select[aria-label='조건별 보험료 보기']`, "term");
  await p.fill(`${GRID} input[aria-label='납입기간']`, "10, 25");
  await p.press(`${GRID} input[aria-label='납입기간']`, "Enter");
  await p.waitForTimeout(400);
  const termHead = (await p.textContent(`${GRID} .flow-cond thead`)).replace(/\s+/g, " ");
  ok("조건별 보험료 — 보험기간·납입기간별: 납입기간을 쉼표로 '10, 25' 로 바꾸면 그 열로, 가입 조건에 없는 25년납은 「—」", termHead.includes("10") && termHead.includes("25")
    && (await p.locator(`${GRID} td.flow-na`).count()) >= 1, termHead);
  // 가운데 구분선 — 키보드(← →)로도 움직이고, 다시 열어도 그 너비
  const SEP = `${FLOW} [role=separator][aria-label='흐름도와 설명 사이 구분선']`;
  const sep0 = Number(await p.getAttribute(SEP, "aria-valuenow"));
  await p.focus(SEP);
  await p.keyboard.press("ArrowLeft");
  await p.keyboard.press("ArrowLeft");
  const sep1 = Number(await p.getAttribute(SEP, "aria-valuenow"));
  ok("산출 흐름 구분선: ← 로 왼쪽 흐름도가 좁아지고 이 브라우저에 기억한다", sep1 < sep0 && (await p.evaluate(() => localStorage.getItem("life_ins_doc_convert_studio:flow-split"))) !== null, `${sep0} → ${sep1}`);
  // 상자를 누르면 오른쪽은 [모듈] 탭으로
  await p.click(`${FLOW} [data-flow='${premId}']`);
  ok("조건별 보험료 탭에서 상자를 누르면 오른쪽이 [모듈] 탭으로", (await p.getAttribute(`${FLOW} [role=tab]:has-text('모듈')`, "aria-selected")) === "true");
  await p.click(`${FLOW} header button:has-text('닫기')`);
  await p.waitForTimeout(300);
  // 보험료 산출 창을 닫고 산출방법서를 다시 켠다
  await p.click(".seg button:has-text('보험료 산출')");
  await p.click(".seg button:has-text('산출방법서')");
  await p.waitForSelector(".doc-body");

  await p.click(".seg button:has-text('YAML')");           // 아래 1)~7)은 YAML 편집기로
  await p.waitForSelector(".cm-editor");

  // 1) 왼쪽 이율 줄 클릭 → 오른쪽 이율 행 강조
  const line = p.locator(".cm-line", { hasText: "interest: 2.5%" }).first();
  await line.click();
  await p.waitForTimeout(400);
  const hl = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.slice(0, 40)));
  ok("조건 이율 줄 → 산출방법서 적용이율 행 강조", hl.some((t) => t.includes("적용이율")), hl.join(" / "));
  await p.screenshot({ path: `${OUT}/s2_left_to_right.png` });

  // 2) 오른쪽 β_G 행 클릭 → 왼쪽 β_G 줄 강조
  await p.locator(".doc-body tr", { hasText: "β" }).filter({ hasText: "4.50%" }).first().click();
  await p.waitForTimeout(400);
  const mirrored = await p.$$eval(".cm-mirror-hl", (els) => els.map((e) => e.textContent));
  ok("산출방법서 β_G 행 → 조건 β_G 줄 강조", mirrored.some((t) => t.includes("β_G")), mirrored.join(" / "));
  await p.screenshot({ path: `${OUT}/s3_right_to_left.png` });

  // 3) 담보 배수 줄 → 보험금 행 + 보험금 식
  await p.locator(".cm-line", { hasText: "multiple: 1 " }).first().click();
  await p.waitForTimeout(400);
  const hl3 = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.slice(0, 30)));
  ok("담보 금액 줄 → 보험금 표의 행과 보험금 식", hl3.length >= 2, hl3.join(" / "));

  // 4) 조건을 고치면 산출방법서가 바로 바뀐다
  const iLine = p.locator(".cm-line", { hasText: "interest: 2.5%" }).first();
  const iText = (await iLine.textContent()).trimStart();           // 줄 맞춤은 남기고 값·주석만 다시 적는다(주석 자리가 달라져도 흔들리지 않게)
  await iLine.click();
  await p.keyboard.press("End");
  for (let i = 0; i < iText.length; i++) await p.keyboard.press("Backspace");
  await p.keyboard.type("interest: 3%");
  await p.waitForTimeout(600);
  const rate = await p.locator(".doc-body tr", { hasText: "적용이율" }).first().textContent();
  ok("조건 이율 3% → 산출방법서 3.000%", rate.includes("3.000%"), rate);

  // 5) PDF 열기 → 조건 + 원문 탭
  const asked5 = await openDoc(pdf);
  ok("손댄 조건 위에 산출방법서를 열면 묻는다 — 지금 조건에 반영하기 / 새 조건으로 열기", asked5);
  await p.waitForSelector(".orig-list", { timeout: 60000 });
  await p.waitForTimeout(800);
  const yamlText = await p.$$eval(".cm-content .cm-line", (els) => els.map((e) => e.textContent).join("\n"));
  ok(`PDF → 조건: 이율 ${PDF_RATE} 와 출처 주석${company ? "" : " (샘플 02 — 회사 PDF 폴더가 없어 대신)"}`, new RegExp(`interest: ${PDF_RATE.replace(".", "\\.")} # (본문|표)`).test(yamlText), yamlText.split("\n").find((l) => l.includes("interest")));
  ok("PDF → 원문 탭에 근거 딱지", (await p.locator(".orig-linked").count()) >= 5);
  await p.locator(".cm-line", { hasText: `interest: ${PDF_RATE}` }).first().click();
  await p.waitForTimeout(500);
  const origHl = await p.$$eval(".doc-hl", (els) => els.map((e) => e.textContent.slice(0, 50)));
  ok("조건 이율 줄 → 원문 근거 줄 강조", origHl.some((t) => t.includes(PDF_RATE.replace("%", ""))), origHl.join(" / "));
  await p.screenshot({ path: `${OUT}/s4_pdf_original.png` });

  // 6) 원문의 표를 누르면 조건 줄로
  await p.locator(".orig-linked", { hasText: PDF_EXP }).first().click();
  await p.waitForTimeout(400);
  const m2 = await p.$$eval(".cm-mirror-hl", (els) => els.map((e) => e.textContent));
  ok("원문 사업비 표 → 조건 사업비 줄 강조", m2.some((t) => /expenses|α|β|γ|group/.test(t)), m2.slice(0, 3).join(" / "));

  // 5-2) 고른 곳이 창 가운데로 — 조건 → 산출방법서, 산출방법서 → 조건
  await p.click("button.tab:has-text('산출방법서')");
  await p.click("button[title^='카드의 칸을 채우면']");
  await p.waitForTimeout(600);
  await p.click(".card[data-card=M04] .card-head");
  await p.waitForTimeout(900);
  const midOff = async (sel, paneSel) => p.evaluate(([s2, ps]) => {
    const el = document.querySelector(s2), pane = ps === "doc" ? document.querySelector("#print-area").closest(".overflow-auto") : document.querySelector(ps);
    if (!el || !pane) return 9999;
    const a = el.getBoundingClientRect(), b = pane.getBoundingClientRect();
    return Math.round(Math.abs((a.top + a.height / 2) - (b.top + b.height / 2)));
  }, [sel, paneSel]);
  const off1 = await midOff(".doc-hl", "doc");
  ok("조건을 고르면 산출방법서의 그 자리가 창 가운데로 온다", off1 <= 60, `가운데에서 ${off1}px`);
  await p.evaluate(() => { const r = [...document.querySelectorAll("#print-area tr[data-path]")]; r[r.length - 1]?.click(); });
  await p.waitForTimeout(1200);
  const off2 = await midOff(".form-hl", ".form-body");
  ok("산출방법서를 고르면 조건의 그 자리가 창 가운데로 온다", off2 <= 60, `가운데에서 ${off2}px`);
  await p.click("button[title^='같은 조건을 MethodSpec']");
  await p.waitForTimeout(400);

  // 6-1) 표준 양식 PDF 열기 — Word 와 같은 조건이 되고 보험료까지 나온다
  const sdir10 = path.join(__dirname, "../samples");
  const stdPdf = path.join(sdir10, fs.readdirSync(sdir10).find((f) => f.normalize("NFC").startsWith("10_기본상품") && /\.pdf$/i.test(f)));
  await openDoc(stdPdf);
  await p.waitForSelector(".toast:has-text('표준 산출방법서 v')", { timeout: 60000 });
  await p.waitForTimeout(1200);
  const t10 = (await p.textContent(".toast")).replace(/\s+/g, " ");
  ok("표준 양식 PDF 열기 → 표준 산출방법서로 읽고 별첨 위험률 표까지 가져온다", /표준 산출방법서 v\d/.test(t10) && /위험률 값 표 6열/.test(t10), t10.slice(0, 140));
  await p.click("button[title^='카드의 칸을 채우면']");
  await p.waitForTimeout(1200);
  const trial10 = (await p.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("PDF 로 가져온 조건에서도 시산 보험료가 같다 — 월 342,500원", trial10.includes("342,500"), trial10.slice(0, 90));
  const sheet10 = await p.locator("table.sheet tbody tr").count();
  ok("PDF 의 별첨 위험률 표 = 연령 0~110세 111줄", sheet10 === 111, `${sheet10}줄`);
  await p.click("button[title^='같은 조건을 MethodSpec']");            // 다음 확인을 위해 [YAML] 탭으로 되돌린다
  await p.waitForTimeout(500);

  // 7) 샘플 → LaTeX 탭에서 이율·금액을 고쳐 조건에 반영
  await p.click("summary:has-text('샘플')");
  await p.click("button:has-text('LaTeX 산출방법서 고쳐 보기')");
  await p.waitForSelector(".cm-editor >> nth=1");
  await p.waitForTimeout(500);
  const texEditor = p.locator(".cm-editor").nth(1);
  // 편집기의 찾아 바꾸기(Ctrl+F)로 고친다 — 화면 밖 줄도 바뀐다
  const replaceAll = async (from, to) => {
    await texEditor.locator(".cm-content").click();
    await p.keyboard.press("Control+f");
    await p.waitForSelector(".cm-search input[name=search]");
    await p.fill(".cm-search input[name=search]", from);
    await p.fill(".cm-search input[name=replace]", to);
    await p.click(".cm-search button[name=replaceAll]");
    await p.keyboard.press("Escape");
  };
  await replaceAll("적용이율 i & 2.500", "적용이율 i & 3.500");
  await replaceAll("사망 & 1 &", "사망 & 0.7 &");                         // 첫 화면 종신보험 — 마. 보장 표의 배수 칸
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/s5a_latex_edited.png` });
  log.push("apply enabled: " + await p.locator("button.btn-primary:has-text('조건에 반영')").isEnabled());
  await p.click("button.btn-primary:has-text('조건에 반영')");
  await p.waitForTimeout(700);
  const toast = await p.locator(".toast").textContent().catch(() => "");
  const y2 = await p.$$eval(".cm-editor", (eds) => [...eds[0].querySelectorAll(".cm-line")].map((e) => e.textContent).join("\n"));
  ok("LaTeX 수정 → 조건 반영: 이율 3.5%", /interest: 3\.5%/.test(y2), toast);
  ok("LaTeX 수정 → 조건 반영: 배수 0.7배", /multiple: 0\.7/.test(y2));
  ok("조건 파일 주석 유지", y2.includes("# 납입면제 — 80% 이상 장해 시"));
  await p.click("button.tab:has-text('산출방법서')");
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${OUT}/s5_latex_applied.png` });

  // ── 입력 화면 · 위험률 표 · 수식 견본 · 화면 조절 ──────────────────────────
  await p.click("summary:has-text('샘플')");
  await p.click("details[open] .menu-list button:has-text('종신보험 (사망')");
  await p.click(".seg button:has-text('입력')");
  await p.waitForSelector(".form-body .card");

  // 8) 입력 칸 → 산출방법서 바로, YAML 은 그 칸만(주석·줄 맞춤 유지)
  await p.click(".card[data-card=M03] .card-head");
  await p.locator("[data-path='basis.interest'] input").fill("3.5%");
  await p.waitForTimeout(600);
  const r1 = await p.locator(".doc-body tr", { hasText: "적용이율" }).first().textContent();
  ok("입력 칸 이율 3.5% → 산출방법서 3.500%", r1.includes("3.500%"), r1);
  const hlF = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.slice(0, 30)));
  ok("입력 칸(이율)을 고르면 산출방법서 적용이율 행 강조", hlF.some((t) => t.includes("적용이율")), hlF.join(" / "));
  await p.screenshot({ path: `${OUT}/s6_form.png` });
  await p.click(".seg button:has-text('YAML')");
  await p.waitForSelector(".cm-editor");
  const yl = await p.locator(".cm-line", { hasText: "interest: 3.5%" }).first().textContent();
  ok("입력 칸 → YAML 은 그 값만 바뀜(주석·줄 맞춤 유지)", yl === "  interest: 3.5%      # 적용(예정)이율", JSON.stringify(yl));
  await p.click(".seg button:has-text('입력')");
  await p.waitForSelector(".form-body .card");

  // 9) 산출방법서 → 입력 칸
  await p.locator(".doc-body tr", { hasText: "β" }).filter({ hasText: "4.50%" }).first().click();
  await p.waitForTimeout(600);
  const formHl = await p.$$eval(".form-hl", (els) => els.map((e) => e.getAttribute("data-path")));
  ok("산출방법서 β_G 행 → 입력 화면 사업비 행 강조(M06 펼침)", formHl.includes("expenses[3]"), formHl.join(" / "));
  await p.screenshot({ path: `${OUT}/s7_form_mirror.png` });

  // 10) 보장 카드(B01) — 한 카드에서 담보를 더하고 복사한다
  await p.click(".card[data-card=B01] .card-head");
  await p.waitForTimeout(400);
  ok("카드는 한 번에 하나만 펼쳐진다 (아코디언)", (await p.locator(".card.card-open").count()) === 1 && (await p.locator(".card.card-open").getAttribute("data-card")) === "B01");
  const b01Hl = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.slice(0, 24)));
  ok("카드를 열면 산출방법서의 그 항목이 강조된다", b01Hl.length >= 2, b01Hl.join(" / "));
  await p.click(".card[data-card=B01] button:has-text('＋ 진단형')");
  await p.waitForTimeout(700);
  ok("＋ 진단형 → 보험금 카드에 하나 늘고 산출방법서 보험금 표·보장 표의 행도 늘어난다",
    (await p.locator(".card[data-card=B01] .sub").count()) >= 2 && (await p.locator(".doc-body tr", { hasText: "담보 2" }).count()) >= 1
    && (await p.locator(".doc-body p", { hasText: "(2) 담보 2" }).count()) === 1);
  await p.click(".card[data-card=B01] .sub-open button[title^='이 담보를 복사']");
  await p.waitForTimeout(700);
  ok("담보 복사 → '담보 2 (복사)' 가 조건·산출방법서에 함께",
    (await p.locator(".card[data-card=B01] .sub").count()) >= 3 && (await p.locator(".doc-body tr", { hasText: "담보 2 (복사)" }).count()) >= 1);
  await p.locator(".card[data-card=B01] .sub-open .sub-x").click();          // 복사한 것을 지운다(확인창은 자동 수락)
  await p.waitForTimeout(700);
  ok("담보 삭제 → 조건·산출방법서에서 함께 빠진다", (await p.locator(".doc-body tr", { hasText: "담보 2 (복사)" }).count()) === 0);
  // 10-0) 특약 — [＋ 특약] 은 그 이름의 담보를 만들고 탭이 된다(이름은 확인창 기본값). 보장 카드가 그 단위의 담보만 보인다
  await p.evaluate(() => { window.prompt = () => "특약1"; });                   // 이름 확인창은 "특약1"
  await p.click(".unit-tabs button:has-text('＋ 특약')");
  await p.waitForTimeout(900);
  const unitTabs = await p.$$eval(".unit-tabs .unit-tab", (e) => e.map((x) => x.textContent.replace(/\s+/g, " ")));
  ok("＋ 특약 → 탭 둘(주계약·특약1) · 특약 탭에는 담보 하나 · 산출방법서 담보 표에 '단위 | 특약1'",
    unitTabs.length === 2 && unitTabs[1].includes("특약1") && (await p.locator(".card[data-card=B01] .sub").count()) === 1
    && (await p.locator(".doc-body tr", { hasText: "특약1" }).count()) >= 1, unitTabs.join(" | "));
  await p.click(".unit-tabs .unit-tab.on .sub-x");                               // 특약 삭제 (확인창은 자동 수락)
  await p.waitForTimeout(700);
  ok("특약 삭제 → 주계약 탭만 남고 담보도 원래대로", (await p.locator(".unit-tabs .unit-tab").count()) === 1 && (await p.locator(".card[data-card=B01] .sub").count()) === 2);

  // 10-1) M01 가입 조건(정보) → 산출방법서 개요 표 · 계약(시산 기준)은 이 앱에 없다
  if (!(await p.locator("[data-path='product.terms[1].age'] input").count())) await p.click(".card[data-card=M01] .card-head");   // M01 은 처음부터 펼쳐져 있다
  await p.locator("[data-path='product.terms[1].age'] input").fill("만15세 ~ 55세");
  await p.click("[data-path='product.payFreqs'] label:has-text('일시납') input");
  await p.waitForTimeout(600);
  const termRow = await p.locator(".doc-body tr", { hasText: "30년납" }).first().textContent();
  const freqRow = await p.locator(".doc-body tr", { hasText: "보험료 납입주기" }).first().textContent();
  ok("M01 가입 조건 칸 → 산출방법서 개요 가입 조건 표", termRow.includes("만15세 ~ 55세") && freqRow.includes("일시납"), `${termRow} / ${freqRow}`);
  ok("입력 카드에 M02(계약) 없음 — 계약정보는 자유설계보험 상품 만들기에서", (await p.locator(".card[data-card=M02]").count()) === 0);
  ok("산출방법서에 시산 기준(피보험자) 표 없음 — 전체 정보만", (await p.locator(".doc-body tr", { hasText: /^피보험자/ }).count()) === 0 && !(await p.textContent(".doc-body")).includes("시산 기준"));
  await p.screenshot({ path: `${OUT}/s7b_product.png` });

  // 11) 위험률 표: CSV → 첫 행 열 이름 → 자동 잇기 → 산출방법서 위험률 표
  const csv = "연령,사망률(남),사망률(여),80% 이상 장해율,암발생률(남)\n40,0.00103,0.00052,0.0012,0.0021\n41,0.00112,0.00056,0.0013,0.0023\n42,0.00121,0.00061,0.0014,0.0025\n";
  await p.setInputFiles("input[accept='.csv,.tsv,.txt,.xlsx,.xls']", { name: "위험률.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await p.waitForSelector("table.sheet");
  await p.waitForTimeout(600);
  const mapped = await p.$$eval("table.sheet select.sheet-sel", (els) => els.map((e) => e.value));
  ok("CSV 첫 행 → 연령·사망률(남·여)·장해율은 이름으로 잇고, 조건에 없는 '암발생률' 은 새 위험률로 조건에 더해 잇는다",
    /^age,rate:q,M,rate:q,F,rate:r80,,rate:r\w*,M$/.test(mapped.join(",")), mapped.join(","));
  const rateRow = await p.locator(".doc-body tr", { hasText: "사망률" }).first().textContent();
  ok("이은 열 → 산출방법서 위험률 표 '40~42세 3행'", rateRow.includes("40~42세 3행"), rateRow);
  const cancer = await p.locator(".doc-body tr", { hasText: "암발생률" }).first().textContent().catch(() => "");
  ok("새 위험률 '암발생률' 이 조건·산출방법서에 표와 함께", cancer.includes("40~42세 3행") && (await p.locator("[data-card='M04'] .card-head").textContent()).includes("암발생률"), cancer);
  ok("산출방법서 맨 뒤 '별첨 — 위험률 표' (연령 × 열)", (await p.locator(".doc-body h2", { hasText: "별첨 — 위험률 표" }).count()) === 1 && (await p.locator(".doc-body section:last-of-type tbody tr").count()) === 3);
  // 11-1) M04 — 산출방법서 예정위험률 표와 같은 칸 · 출처 콤보 · 스프레드시트에서 불러오기 · 위험률 가공 · 지우면 연결이 풀린다
  await p.locator("[data-card='M04'] .card-head").click();
  await p.waitForTimeout(400);
  const m4head = (await p.textContent("[data-card='M04'] .rate-head")).replace(/\s+/g, " ");
  const m4sel = p.locator("[data-card='M04'] select[aria-label$='위험률 표 열']").first();
  const m4opts = await m4sel.locator("option").allTextContents();
  ok("M04 = 예정위험률 표의 칸(위험률 · 기호 · 유형 · 근거·출처) 모두 고치는 칸 + 오른쪽 위험률 표 연결 — 기본 위험률 모음 없이 표의 열 · ＋ 새 열만",
    ["위험률", "기호", "유형", "근거·출처", "위험률 표"].every((t) => m4head.includes(t)) && (await p.locator("[data-card='M04'] [data-path$='.adjustment']").count()) === 0
    && (await m4sel.inputValue()) === "col:사망률" && m4opts.some((t) => t.startsWith("＋ 위험률 표에 새 열")) && !m4opts.some((t) => /기본 위험률|—/.test(t))
    && (await p.locator("[data-card='M04'] input[aria-label='위험률 기호 q']").count()) === 1 && (await p.locator("[data-card='M04'] [data-path='rates[0].source'] input").count()) === 1
    && (await p.locator("[data-card='M04'] button:has-text('기본 위험률 모음')").count()) === 0, `${m4head} · ${m4opts.join("/")}`);
  await p.click("[data-card='M04'] button:has-text('스프레드시트에서 불러오기')");
  await p.setInputFiles(".imp-modal input[type=file]", { name: "뇌졸중.csv", mimeType: "text/csv", buffer: Buffer.from("연령,뇌졸중(남),뇌졸중(여)\n40,0.0011,0.0009\n41,0.0012,0.0010\n42,0.0013,0.0011") });
  await p.waitForSelector(".imp-modal .imp-cols");
  ok("불러오기 창: 첫 행은 제목으로 알아보고 · 연령 열 · 남·여 열을 한 위험률(뇌졸중)로", await p.isChecked(".imp-modal .imp-bar input[type=checkbox]")
    && (await p.locator(".imp-modal .imp-cols tbody tr").count()) === 2 && (await p.inputValue(".imp-modal .imp-cols tbody tr >> nth=0 >> input.inp")) === "뇌졸중");
  await p.click(".imp-modal button:has-text('위험률 표에 넣기')");
  await p.waitForTimeout(800);
  const stroke = await p.locator(".doc-body tr", { hasText: "뇌졸중" }).first().textContent().catch(() => "");
  ok("→ 조건 M04 와 산출방법서 예정위험률에 '뇌졸중' (경험생명표(가상) · 40~42세 3행 · 남·여)", stroke.includes("경험생명표(가상) 뇌졸중") && stroke.includes("40~42세 3행"), stroke);
  await p.click("[data-card='M04'] button:has-text('위험률 가공')");
  await p.fill("#proc-expr", "");
  await p.click(".imp-modal .proc-ids .chip:has-text('뇌졸중')");
  await p.fill("#proc-expr", `${await p.inputValue("#proc-expr")} × 0.5`);   // 기호 단추가 넣은 뒤에 이어 적는다
  await p.fill(".imp-modal input[placeholder]:not(#proc-expr)", "뇌졸중 절반");
  await p.screenshot({ path: `${OUT}/s7c_process.png` });
  ok("가공 창: 식 → 남·여 표 미리보기", (await p.textContent(".imp-modal")).includes("남 40~42세") && (await p.locator(".imp-modal table.calc-table tbody tr").count()) >= 1);
  await p.click(".imp-modal button:has-text('새 위험률로 만들기')");
  await p.waitForTimeout(800);
  const half = await p.locator(".doc-body tr", { hasText: "뇌졸중 절반" }).first().textContent().catch(() => "");
  ok("위험률 가공 → 새 위험률 '뇌졸중 절반'(근거에 식) · 표에 남·여 열", half.includes("뇌졸중 × 0.5") && half.includes("남·여"), half);
  const heads = await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent.replace(/^[A-Z]\s*/, "").trim()));
  await p.locator("[data-path^='rates['] .sub-x").last().click();
  await p.waitForTimeout(600);
  const sels2 = await p.$$eval("table.sheet select.sheet-sel", (els) => els.map((e) => e.value));
  ok("위험률을 지우면 그 열은 '쓰지 않음' (값은 남음)", sels2.at(-1) === "skip" && (await p.$$eval("table.sheet th.sheet-name", (els) => els.length)) === heads.length, sels2.join(","));
  // 11-2) 표 창에서 바로 고치기 — 칸 값(→ 별첨 표) · 열 이름 · 이은 위험률의 유형(→ 조건 M04 · 산출방법서)
  await p.locator("table.sheet tbody tr").nth(2).locator("td.sheet-cell").nth(3).click();        // 42세 · D열(80% 이상 장해율) 0.0014
  await p.fill(".sheet-inp", "0.00999"); await p.keyboard.press("Enter");
  await p.waitForTimeout(700);
  ok("칸을 눌러 값 고침 → 산출방법서 별첨 표에 반영", (await p.locator(".doc-body section:last-of-type tbody tr").nth(2).textContent()).includes("0.00999"));
  await p.locator("table.sheet th.sheet-name").nth(4).dblclick();
  await p.fill(".sheet-inp", "암 발생률"); await p.keyboard.press("Enter");
  await p.waitForTimeout(400);
  ok("머리를 두 번 눌러 열 이름 고침", (await p.locator("table.sheet th.sheet-name").nth(4).textContent()).includes("암 발생률"));
  const roleSel = p.locator("table.sheet select.sheet-role").nth(3);                               // E열(암발생률)에 이은 위험률
  await roleSel.selectOption("recurring");
  await p.waitForTimeout(700);
  ok("열의 [유형] 고침 → 조건 M04 의 유형 칸과 산출방법서 위험률 표", (await p.locator(".doc-body tr", { hasText: "암발생률" }).first().textContent()).includes("반복지급")
    && (await p.locator("[data-path='rates[2].role'] select").inputValue()) === "recurring");
  await roleSel.selectOption("incidence");
  await p.waitForTimeout(400);
  await p.locator("th.sheet-name", { hasText: "사망률" }).first().click();
  await p.waitForTimeout(500);
  const hlSheet = await p.$$eval(".doc-body .doc-hl", (els) => els.map((e) => e.textContent.slice(0, 20)));
  ok("표 열 머리 → 산출방법서 위험률 행 강조", hlSheet.some((t) => t.includes("사망률")), hlSheet.join(" / "));
  await p.screenshot({ path: `${OUT}/s8_sheet.png` });

  // 11-3) 기본 위험률 모음 — 공개 기본 위험률(+ 이 PC 의 사내 위험률 모음)에서 골라 표에 넣고 조건에 잇는다
  await p.click("button.btn-primary:has-text('기본 위험률 모음')");
  await p.waitForSelector(".lib-modal");
  const libItems = await p.locator(".lib-item").count();
  const privNote = (await p.textContent(".lib-modal")).includes("외부 반출 금지");
  ok("[기본 위험률 모음] 창 — 공개 기본 위험률 7계열(사망·80% 장해·암·뇌출혈·급성심근경색증·암입원·암수술)" + (privNote ? " + 사내 위험률 모음(외부 반출 금지 안내)" : ""), libItems >= 7, `${libItems}개`);
  await p.fill(".lib-bar input", "뇌출혈");
  await p.locator(".lib-item", { hasText: "뇌출혈 발생률" }).first().locator("input[type=checkbox]").check();
  await p.click("button:has-text('표에 넣기 (1)')");
  await p.waitForTimeout(700);
  const heads3 = await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent.replace(/^[A-Z]{1,2}\s*/, "").trim()));
  ok("고른 위험률 → 표에 남·여 열 + 조건 M04 에 새 위험률 + 산출방법서 위험률 표", heads3.filter((h) => h === "뇌출혈 발생률").length === 2
    && (await p.locator(".doc-body tr", { hasText: "뇌출혈 발생률" }).count()) >= 1, heads3.join(","));
  ok("모음에서 더한 위험률의 근거는 가상 이름 — 경험생명표(가상) 뇌출혈 발생률", (await p.locator(".doc-body tr", { hasText: "경험생명표(가상) 뇌출혈 발생률" }).count()) >= 1);

  // 12) MethodSpec JSON — 자유설계보험 입력: 계약 성별(남)의 위험률 표가 실린다
  await p.click("summary:has-text('내보내기')");
  const [dl] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('MethodSpec .json')")]);
  const spec = JSON.parse(fs.readFileSync(await dl.path(), "utf8").replace(/^﻿/, ""));
  const t0 = spec.rates[0].table;
  ok("MethodSpec JSON 에 위험률 표(RateRef.table)", t0 && t0.ages.length === 3 && t0.sex === "M" && t0.values[0] === 0.00103, JSON.stringify(t0));

  // 12-1) 패키지(.lifepkg) — 조건 · 산출방법서 · 위험률 표를 한 파일로 저장 → 다른 샘플로 바꾼 뒤 열면 그대로 · 최근 작업에 남는다
  const before12 = { heads: await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent)), sels: await p.$$eval("table.sheet select.sheet-sel", (els) => els.map((e) => e.value)), h1: await p.textContent(".doc-body h1") };
  await p.click("summary:has-text('패키지')");
  const [dp] = await Promise.all([p.waitForEvent("download"), p.click("details[open] .menu-list button:has-text('패키지로 저장')")]);
  const pkg = fs.readFileSync(await dp.path());
  ok("[패키지로 저장] → 종신보험_패키지.lifepkg (ZIP: package.json · 조건.yaml · 위험률표.csv · MethodSpec.json · 산출방법서.md · .docx)",
    dp.suggestedFilename() === "종신보험_패키지.lifepkg" && pkg.slice(0, 2).toString("latin1") === "PK" && ["package.json", "위험률표.csv", "산출방법서.docx"].every((n) => pkg.includes(Buffer.from(n))), dp.suggestedFilename());
  await p.click("summary:has-text('샘플')"); await p.click("details[open] .menu-list button:has-text('2대질병')");
  await p.waitForTimeout(500);
  const heads2 = await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent));
  ok("다른 샘플 세트로 바뀜(2대질병 + 그 위험률 표 — 뇌출혈·급성심근경색증 열)", (await p.textContent(".doc-body h1")).includes("2대질병") && heads2.some((h) => h.includes("뇌출혈")) && heads2.some((h) => h.includes("급성심근경색증")), heads2.join(","));
  const twoDoc = await p.textContent(".doc-body");
  ok("2대질병: 보험금 둘(뇌출혈 진단 · 급성심근경색증 진단) · [납입] 유지자는 위험률 합성(질병끼리 곱 R · 사망과 결합 Q)", twoDoc.includes("뇌출혈 진단") && twoDoc.includes("급성심근경색증 진단")
    && twoDoc.includes("사망, 뇌출혈, 급성심근경색증 아닌 유지자") && twoDoc.includes("위험률 합성") && /Q.*min/.test(twoDoc));
  const srcCells = await p.$$eval(".doc-body table", (ts) => ts.filter((t) => [...t.querySelectorAll("th")].some((h) => h.textContent.includes("근거"))).flatMap((t) => [...t.querySelectorAll("tbody tr")].map((r) => r.children[3]?.textContent ?? "")));
  ok("산출방법서의 위험률 근거는 모두 경험생명표(가상)", srcCells.length >= 3 && srcCells.every((c) => c.startsWith("경험생명표(가상)")), srcCells.join(" / "));
  await p.click("summary:has-text('샘플')");
  const sampleNames = await p.$$eval("details[open] .menu-list button", (bs) => bs.map((b) => b.textContent));
  ok("?all — 샘플 여덟 모두 (종신 둘 · 암진단 · 2대질병 · 입원특약 · 수술특약 · 보험료납입지원특약 · 암보험)", ["종신보험 (", "종신보험(암진단", "암진단 보장보험", "2대질병", "입원보험(특약)", "수술보험(특약)", "보험료납입지원특약", "암보험 ("].every((n) => sampleNames.some((b) => b.includes(n))), sampleNames.length + "개");
  await p.click("details[open] .menu-list button:has-text('입원보험(특약)')");
  await p.waitForTimeout(600);
  const tabSel = await p.locator(".unit-tabs button[aria-selected=true]").textContent().catch(() => "");
  ok("특약만 있는 샘플은 그 특약 탭으로 열린다(빈 주계약 탭이 아니라)", tabSel.startsWith("암입원특약"), tabSel);
  await p.click("summary:has-text('샘플')"); await p.click("details[open] .menu-list button:has-text('2대질병')");
  await p.waitForTimeout(500);
  await p.setInputFiles(OPEN, { name: "종신보험_패키지.lifepkg", mimeType: "application/zip", buffer: pkg });
  await p.waitForSelector(".toast:has-text('종신보험_패키지.lifepkg —')");
  await p.waitForTimeout(500);
  const after12 = { heads: await p.$$eval("table.sheet th.sheet-name", (els) => els.map((e) => e.textContent)), sels: await p.$$eval("table.sheet select.sheet-sel", (els) => els.map((e) => e.value)), h1: await p.textContent(".doc-body h1") };
  ok("패키지 [열기] → 조건·산출방법서·위험률 표(열 연결까지)가 저장 때 그대로", JSON.stringify(after12) === JSON.stringify(before12), JSON.stringify(after12).slice(0, 200));
  await p.click("summary:has-text('패키지')");
  ok("[패키지] 메뉴의 최근 작업에 남는다", (await p.locator("details[open] .menu-list button", { hasText: "종신보험_패키지.lifepkg" }).count()) >= 1);
  await p.keyboard.press("Escape");                              // 열린 메뉴가 산출방법서 제목을 가리므로 Esc 로 닫는다
  ok("Esc 로 메뉴가 닫힌다", (await p.locator("details[open] .menu-list").count()) === 0);

  // 13) 수식 견본 → 조건 식(M09) → 산출방법서
  const before = await p.locator(".doc-body .formula").count();
  await p.click("button:has-text('＋ 수식 더하기')");
  await p.locator(".palette .pal-tile", { hasText: "순보험료" }).click();
  await p.waitForTimeout(700);
  ok("견본 '순보험료' → 조건 식 추가 → 산출방법서 수식 +1", (await p.locator(".doc-body .formula").count()) === before + 1);
  ok("M09 이 펼쳐지고 식 칸에 들어감", (await p.locator("[data-path='formulas[0].text'] textarea").inputValue()).includes("P = "));
  await p.screenshot({ path: `${OUT}/s9_palette.png` });
  // 13-0) 바뀐 곳 표시 — 더한 식의 칸·카드 딱지·산출방법서 블록·상태줄
  ok("바뀐 곳 표시: M09 카드 딱지 · 식 칸 · 산출방법서 식 블록 · 상태줄 개수",
    (await p.locator("[data-card='M09'] .chip-changed").count()) === 1 && (await p.locator(".form-changed[data-path^='formulas[0]']").count()) >= 1
    && (await p.locator(".doc-body .formula.doc-changed").count()) >= 1 && /바뀐 곳 \d+/.test(await p.textContent(".changed-note")));
  // 13-1) 되돌리기 · 다시 — 더한 식이 빠졌다가 돌아온다 (Ctrl+Z 는 칸 밖에서)
  await p.locator(".pane-tool", { hasText: "되돌리기" }).click();
  await p.waitForTimeout(500);
  ok("[↶ 되돌리기] → 더한 식이 빠진다", (await p.locator(".doc-body .formula").count()) === before && (await p.locator("[data-path='formulas[0].text']").count()) === 0);
  await p.locator(".doc-body h1").click();
  await p.keyboard.press("Control+Shift+Z");
  await p.waitForTimeout(500);
  ok("Ctrl+Shift+Z → 다시 실행", (await p.locator(".doc-body .formula").count()) === before + 1);
  // 13-2) 메뉴는 바깥을 누르면 닫힌다
  await p.click("details:has(summary:has-text('내보내기')) summary");
  ok("[내보내기] 메뉴 열림", (await p.locator("details[open] .menu-list").count()) === 1);
  await p.locator("footer").click({ position: { x: 5, y: 5 } });            // 메뉴가 덮지 않는 바깥(맨 아래 상태줄)
  ok("바깥을 누르면 메뉴가 닫힌다", (await p.locator("details[open] .menu-list").count()) === 0);

  // 14) LaTeX 탭 견본 → 커서 자리에 기호
  await p.click("button.tab:has-text('LaTeX')");
  await p.waitForSelector(".cm-editor");
  await p.locator(".cm-editor .cm-line").nth(3).click();
  // 왼쪽 [＋ 수식 더하기] 견본(식만)은 따로다 — 기호 줄이 있는 편집 탭 견본을 연다
  const latexPane = p.locator("section:has(.cm-editor)").last();
  if (!(await latexPane.locator(".palette .pal-sym").count())) await latexPane.locator("button:has-text('수식·기호 견본')").click();
  await latexPane.locator(".palette .pal-sym", { hasText: "α" }).first().click();
  await p.waitForTimeout(300);
  ok("LaTeX 견본 α → 편집기에 \\alpha, 탭에 ●", (await p.locator(".cm-line", { hasText: "\\alpha" }).count()) >= 1 && (await p.locator("button.tab", { hasText: "LaTeX" }).textContent()).includes("●"));
  await p.click("button.tab:has-text('산출방법서')");

  // 15) 화면 조절 — 전체 · 복원 · 숨기기 · 보기 · 막대
  await p.locator("section:has(.form-body) .pane-tool", { hasText: "전체" }).click();
  ok("조건 [⤢ 전체] → 다른 창 숨김", (await p.locator(".doc-body").count()) === 0 && (await p.locator("table.sheet").count()) === 0);
  await p.locator(".pane-tool", { hasText: "복원" }).click();
  ok("[⤡ 복원] → 세 창", (await p.locator(".doc-body").count()) === 1 && (await p.locator("table.sheet").count()) === 1);
  await p.locator("section:has(table.sheet) .pane-tool", { hasText: "숨기기" }).click();
  ok("위험률 표 [– 숨기기]", (await p.locator("table.sheet").count()) === 0);
  await p.click(".seg button:has-text('위험률 표')");
  ok("[보기 → 위험률 표]로 다시 켜기", (await p.locator("table.sheet").count()) === 1);
  const cond = p.locator("section:has(.form-body)");
  const w0 = (await cond.boundingBox()).width, bar = await p.locator(".split-x").boundingBox();
  await p.mouse.move(bar.x + 2, bar.y + 100); await p.mouse.down();
  await p.mouse.move(bar.x + 202, bar.y + 100, { steps: 6 }); await p.mouse.up();
  const w1 = (await cond.boundingBox()).width;
  ok("막대를 끌어 조건 창 넓히기", w1 > w0 + 150, `${Math.round(w0)} → ${Math.round(w1)}`);
  await p.screenshot({ path: `${OUT}/s10_layout.png` });

  // 16) 자유설계보험 등이 낸 MethodSpec JSON — 위험률 표는 위험률 표 창으로 (조건 파일에는 표가 없다)
  const fiSpec = { specVersion: "1.0", meta: { productName: "JSON 표 시험" }, contract: { age: 40, sex: "M", termYears: 3, payYears: 3, freq: 12 },
    basis: { interest: 0.025, standardInterest: 0.0325 }, expenses: [], units: [], reserve: { notes: [] }, surrender: { notes: [] }, formulas: [], sections: [],
    rates: [{ id: "t1:r1", name: "사망률", role: "death", table: { ages: [40, 41, 42], values: [0.001, 0.0011, 0.0012], sex: "M" } }],
    benefits: [{ id: "t1:c1", name: "사망", role: "death", amount: 1e8, endAge: 42, exitRateIds: ["t1:r1"] }] };
  await p.setInputFiles("input[aria-label='열 파일']", { name: "fi.methodspec.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(fiSpec)) });
  await p.waitForSelector(".doc-body h1:has-text('JSON 표 시험')");
  await p.waitForTimeout(400);
  const fiRow = await p.locator(".doc-body tr", { hasText: "사망률" }).first().textContent();
  ok("MethodSpec JSON 의 위험률 표 → 위험률 표 창 · 산출방법서 '40~42세 3행'",
    (await p.locator("th.sheet-name", { hasText: "사망률" }).count()) === 1 && fiRow.includes("40~42세 3행"), fiRow);

  // 17) 표준 산출방법서 — Word 로 받아 고친 뒤 올리면 바뀐 값·식만 조건에 (조건을 통째로 바꾸지 않는다)
  await p.click("details:has(summary:has-text('샘플')) summary");
  await p.click("details:has(summary:has-text('샘플')) .menu-list button:has-text('종신보험 (')");
  await p.waitForSelector(".doc-body h1:has-text('종신보험')");
  await p.click(".tab:has-text('Word')");
  const [dlw] = await Promise.all([p.waitForEvent("download"), p.click("button:has-text('Word 내려받기')")]);
  const docx = fs.readFileSync(await dlw.path());
  ok("[Word] Word 내려받기 → 표준 산출방법서 .docx", dlw.suggestedFilename().endsWith(".docx") && /표준 산출방법서 v\d/.test(docx.toString("utf8")), dlw.suggestedFilename());
  // Word 에서 고쳤다고 친다 — 압축 없는 ZIP 이라 같은 길이의 글자는 바로 바꿀 수 있다: 적용이율 2.5→3, 기준연납순보험료 식(Word 수식)의 20→25
  const swap = (buf, from, to) => { const i = buf.indexOf(Buffer.from(from)); if (i < 0) throw new Error(`없음: ${from}`); const b = Buffer.from(buf); Buffer.from(to).copy(b, i); return b; };
  let edited = swap(docx, ">2.500%<", ">3.000%<");
  edited = swap(edited, 'preserve">20</m:t>', 'preserve">25</m:t>');   // 식은 Word 수식 — 기준연납순보험료의 min(n,20) 안의 20
  const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  // 고치지 않은 문서를 올리면 — 반영 확인 창이 "조건과 같습니다"
  await p.setInputFiles(MERGE, { name: "종신_그대로.docx", mimeType: DOCX_MIME, buffer: docx });
  await p.waitForSelector(".sync-modal");
  ok("반영 확인 창: 고치지 않은 Word 를 올리면 '조건과 같습니다' — 반영할 것 없음", (await p.locator(".sync-modal .sync-same").count()) === 1 && (await p.locator(".sync-modal tr[data-change]").count()) === 0
    && (await p.locator(".sync-modal button.btn-primary").count()) === 0, (await p.textContent(".sync-modal")).slice(0, 120));
  await p.click(".sync-modal button:has-text('닫기')");
  await p.setInputFiles(MERGE, { name: "종신_고침.docx", mimeType: DOCX_MIME, buffer: edited });
  await p.waitForSelector(".sync-modal tr[data-change]");
  const syncRows = await p.$$eval(".sync-modal tr[data-change]", (e) => e.map((x) => x.textContent.replace(/\s+/g, " ")));
  const syncGroups = await p.$$eval(".sync-modal tbody[data-group]", (e) => e.map((x) => x.dataset.group));
  const syncPrem = (await p.textContent(".sync-modal .sync-prem")).replace(/\s+/g, " ");
  ok("반영 확인 창: ① 읽은 문서(표준 산출방법서) ② 바뀐 곳 둘(이율 · 식 — 지금 조건 → 문서 값) ③ 보험료 변화(250,000원 → 달라짐)",
    /표준 산출방법서 v\d/.test(await p.textContent(".sync-modal .sync-step")) && syncRows.length === 2 && syncGroups.join(",") === "이율,식" && syncRows[0].includes("2.5%") && syncRows[0].includes("3%")
    && syncPrem.includes("250,000원") && /[+−][\d,]+원\)/.test(await p.textContent(".sync-modal .sync-total")), `${syncRows.join(" / ").slice(0, 160)} · ${syncPrem.slice(-80)}`);
  // 줄마다 고른다 — 이율을 풀면 식만 반영, 보험료 변화도 다시 계산된다
  const total2 = await p.textContent(".sync-modal .sync-total");
  await p.locator(".sync-modal tbody[data-group='이율'] tr[data-change] input[type=checkbox]").uncheck();
  await p.waitForTimeout(300);
  ok("반영 확인 창: 줄을 풀면 [고른 것 반영 (1)] · 보험료 변화가 다시 계산된다", (await p.textContent(".sync-modal button.btn-primary")).includes("(1)") && (await p.textContent(".sync-modal .sync-total")) !== total2, await p.textContent(".sync-modal .sync-total"));
  await p.locator(".sync-modal tbody[data-group='이율'] tr[data-change] input[type=checkbox]").check();
  await p.screenshot({ path: `${OUT}/s11a_sync.png` });
  await p.click(".sync-modal button.btn-primary");
  await p.waitForSelector(".word-log");
  const wlog = await p.textContent(".word-log");
  ok("고친 Word 올리기 → 이율과 고친 식만 조건에 반영(한글로 적은 줄 — 묶음 · 칸: 앞 → 뒤)", /이율 · [^:]+: 2\.5% → 3%/.test(wlog) && /식 · /.test(wlog) && !/사업비 · |위험률 · |보험금·보장 · |basis\.|formulas/.test(wlog)
    && (await p.textContent(".toast")).includes("조건 2곳 반영"), wlog.slice(0, 200));
  await p.click(".tab:has-text('산출방법서')");
  const row17 = await p.locator(".doc-body tr", { hasText: "적용이율" }).first().textContent();
  await p.click(".tab:has-text('Word')"); await p.screenshot({ path: `${OUT}/s11_word.png` }); await p.click(".tab:has-text('산출방법서')");
  ok("반영 뒤 산출방법서 적용이율 3.000% · 고친 식이 나온다", row17.includes("3.000%") && (await p.locator(".doc-body .formula", { hasText: "25" }).count()) >= 1, row17);

  // 18) [Word] 탭의 상품별 견본 — Word 견본을 받아 [열기] → 표준 산출방법서로 읽는다 (견본은 설정의 문서 형식 하나만 — Word 중심이면 Word)
  await p.click(".tab:has-text('Word')");
  ok("[Word] 상품별 견본은 설정의 문서 형식으로 — Word 중심이면 한글 단추가 없다", (await p.locator(".word-std button", { hasText: "한글" }).count()) === 0);
  const [dw] = await Promise.all([p.waitForEvent("download"), p.click(".word-std tr:has-text('표준_산출방법서_질병보험') button:has-text('Word')")]);
  const stdDocx = fs.readFileSync(await dw.path());
  ok("[Word] 표준_산출방법서_질병보험.docx 내려받기", dw.suggestedFilename() === "표준_산출방법서_질병보험.docx" && stdDocx.length > 10000, `${stdDocx.length}B`);
  await openDoc({ name: "표준_산출방법서_질병보험.docx", mimeType: DOCX_MIME, buffer: stdDocx });
  await p.waitForSelector(".toast:has-text('표준_산출방법서_질병보험.docx —')");
  const t18 = await p.textContent(".toast");
  ok("Word 표준 산출방법서 [열기] → 표준 산출방법서로 읽음", /표준 산출방법서 v\d/.test(t18), t18);

  // 18-1) 설정 — 문서 형식을 한글 중심으로: 탭 · 내보내기 · 견본 · 패키지가 한글(.hwpx)로, 한글 파일을 올리면 조건과 같다(왕복)
  await p.click("summary:has-text('설정')");
  const fmtLabels = await p.$$eval("[role=radiogroup][aria-label='문서 형식'] label", (e) => e.map((x) => x.textContent.slice(0, 12)));
  await p.locator("[role=radiogroup][aria-label='문서 형식'] label", { hasText: "한글 중심" }).locator("input").check();
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);
  ok("[설정 ▾] 문서 형식 — Word 중심 · 한글 중심, 한글을 고르면 [Word] 탭이 [한글] 탭으로", fmtLabels.length === 2 && fmtLabels[0].startsWith("Word 중심") && fmtLabels[1].startsWith("한글 중심")
    && (await p.locator("button.tab", { hasText: /^한글$/ }).count()) === 1 && (await p.locator("button.tab", { hasText: /^Word$/ }).count()) === 0, fmtLabels.join(" / "));
  await p.click("summary:has-text('내보내기')");
  const expHwp = await p.$$eval("details[open] .menu-list button", (bs) => bs.map((x) => x.textContent.replace(x.querySelector("small")?.textContent ?? "", "").trim()));
  ok("한글 중심: 내보내기 맨 위가 한글 .hwpx — Word 도 그 아래 그대로", JSON.stringify(expHwp.slice(0, 4)) === JSON.stringify(["한글 .hwpx", "한글 .hwpx (작성 안내 없이)", "Word .docx", "Word .docx (작성 안내 없이)"]), expHwp.slice(0, 5).join(" | "));
  const [dh] = await Promise.all([p.waitForEvent("download"), p.click("details[open] .menu-list button:has-text('한글 .hwpx') >> nth=0")]);
  const hwpx = fs.readFileSync(await dh.path());
  ok("한글 .hwpx 내려받기 — HWPX 꾸러미(mimetype application/hwp+zip · Contents/section0.xml)", dh.suggestedFilename().endsWith(".hwpx") && hwpx.slice(0, 2).toString("latin1") === "PK"
    && hwpx.includes(Buffer.from("application/hwp+zip")) && hwpx.includes(Buffer.from("Contents/section0.xml")), `${dh.suggestedFilename()} ${hwpx.length}B`);
  await p.keyboard.press("Escape");
  await p.setInputFiles(MERGE, { name: "질병_그대로.hwpx", mimeType: "application/hwp+zip", buffer: hwpx });
  await p.waitForSelector(".sync-modal");
  const hwpSync = (await p.textContent(".sync-modal")).replace(/\s+/g, " ");
  ok("한글 .hwpx 를 그대로 올리면 표준 산출방법서로 읽고 '조건과 같습니다' (한글 ↔ 조건 왕복)", /표준 산출방법서 v\d/.test(hwpSync) && (await p.locator(".sync-modal .sync-same").count()) === 1, hwpSync.slice(0, 200));
  await p.click(".sync-modal button:has-text('닫기'), .sync-modal button:has-text('취소')");
  await p.click("button.tab:has-text('한글')");
  const hwpTab = (await p.locator("section:has(.word-std)").last().textContent()).replace(/\s+/g, " ");
  ok("[한글] 탭 — 한글 내려받기 · 고친 한글 올리기 · 견본은 한글 단추(Word 단추 없음) · 저장 형식 안내", hwpTab.includes("한글 내려받기") && hwpTab.includes("고친 한글 올리기") && hwpTab.includes("한글 표준 문서 (*.hwpx)")
    && (await p.locator(".word-std button", { hasText: /^한글$/ }).count()) >= 3 && (await p.locator(".word-std button", { hasText: /^Word$/ }).count()) === 0);
  await p.click("summary:has-text('패키지')");
  const [dpk] = await Promise.all([p.waitForEvent("download"), p.click("details[open] .menu-list button:has-text('패키지로 저장')")]);
  const pkgH = fs.readFileSync(await dpk.path());
  ok("한글 중심: 패키지에 산출방법서.hwpx (.docx 대신)", pkgH.includes(Buffer.from("산출방법서.hwpx")) && !pkgH.includes(Buffer.from("산출방법서.docx")));
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForFunction(() => document.querySelector(".doc-body h1")?.textContent.includes("암진단 포함"));   // 주소의 샘플로 바뀐 뒤(저장된 설정도 그때 읽는다)
  await p.waitForTimeout(500);
  ok("문서 형식은 이 브라우저에 기억된다 — 다시 열어도 [한글] 탭", (await p.locator("button.tab", { hasText: /^한글$/ }).count()) === 1, (await p.$$eval("button.tab", (e) => e.map((x) => x.textContent))).join(" | "));
  await p.click("summary:has-text('설정')");
  await p.locator("[role=radiogroup][aria-label='문서 형식'] label", { hasText: "Word 중심" }).locator("input").check();
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);

  // 19) 그림으로 읽기 — 스캔 PDF → 쪽 고르기 → Anthropic API(여기서는 가짜 응답) → 옮겨 적은 글을 규칙이 읽어 조건
  const page1 = { blocks: [
    { kind: "text", text: "무배당 든든건강보험 보험료 및 책임준비금 산출방법서", rows: [] },
    { kind: "text", text: "1. 예정기초율에 관한 사항", rows: [] },
    { kind: "text", text: "(1) 예정이율 : 연 2.75% 복리", rows: [] },
    { kind: "table", text: "", rows: [["구분", "기준", "비율"], ["계약체결비용", "초년도 보험가입금액", "8/1,000"], ["계약관리비용", "영업보험료", "7.5%"]] },
  ], unreadable: "" };
  const sent = [];
  const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "POST, OPTIONS" };
  await p.route("https://api.anthropic.com/**", async (route) => {
    const req = route.request();
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    sent.push({ headers: req.headers(), body: JSON.parse(req.postData() || "{}") });
    const ev = (type, data) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
    const body = ev("message_start", { message: { id: "msg_e2e", type: "message", role: "assistant", model: "claude-opus-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 3800, output_tokens: 1 } } })
      + ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } })
      + ev("content_block_delta", { index: 0, delta: { type: "text_delta", text: JSON.stringify(page1) } })
      + ev("content_block_stop", { index: 0 })
      + ev("message_delta", { delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 600 } })
      + ev("message_stop", {});
    return route.fulfill({ status: 200, headers: { ...CORS, "content-type": "text/event-stream" }, body });
  });
  const sdir = path.join(__dirname, "../samples");
  const scan = path.join(sdir, fs.readdirSync(sdir).find((f) => f.normalize("NFC").startsWith("07_") && f.endsWith(".pdf")));
  await openDoc(scan);
  await p.waitForSelector(".modal.vision .vision-page img", { timeout: 20000 });
  ok("스캔 PDF 열기 → [그림으로 읽기] 창 · 쪽 미리보기 · 예상 비용", /예상 비용 약 \$/.test(await p.textContent(".modal.vision .vision-send")));
  await p.screenshot({ path: `${OUT}/s12_vision.png` });
  await p.fill(".modal.vision input[type=password]", "sk-ant-e2e-test-key");
  await p.click(".modal.vision .btn-primary");
  await p.waitForSelector(".modal.vision", { state: "detached", timeout: 30000 });
  const req = sent[0] || { headers: {}, body: {} };
  const content = req.body.messages?.[0]?.content ?? [];
  ok("보낸 요청: claude-opus-5 · 쪽 그림 · 구조화 출력 · 대체 모델(fallbacks)",
    req.body.model === "claude-opus-5" && content.some((c) => c.type === "image" && c.source?.media_type === "image/jpeg") &&
    req.body.output_config?.format?.type === "json_schema" && req.body.fallbacks === "default" && /server-side-fallback-2026-07-01/.test(req.headers["anthropic-beta"] || ""),
    `${sent.length}건 · ${req.body.model} · beta ${req.headers["anthropic-beta"]}`);
  await p.click(".tab:has-text('산출방법서')");
  const r19 = await p.locator(".doc-body tr", { hasText: "적용이율" }).first().textContent();
  ok("옮겨 적은 글 → 규칙 → 조건: 적용이율 2.750% · 사업비 2줄", r19.includes("2.750%") && (await p.locator(".doc-body tr", { hasText: "8/1000" }).count() + await p.locator(".doc-body tr", { hasText: "8.00/1,000" }).count()) >= 1, r19);
  await p.click(".tab:has-text('원문')");
  await p.click("button:has-text('쪽 그림')");
  ok("[원문] 탭 쪽 그림으로 대조", (await p.locator(".orig-pages img").count()) === 1);
  await p.screenshot({ path: `${OUT}/s13_vision_pages.png` });
  const kept = await p.evaluate(() => ({ local: localStorage.getItem("life_ins_doc_convert_studio:anthropic-key"), yaml: localStorage.getItem("life_ins_doc_convert_studio:yaml") || "" }));
  ok("API 키는 이 창에만 — localStorage·조건 파일에 없음", kept.local === null && !kept.yaml.includes("sk-ant"));

  // 20) 공유 화면 — 처음 여는 사람(저장된 작업 없음): 첫 화면 종신보험, [샘플] 메뉴는 종신보험 · 암보험 · 저축보험 · 생활비암보험 넷
  const q = await b.newPage({ viewport: { width: 1500, height: 900 } });
  q.on("pageerror", (e) => errs.push("pageerror(공유) " + e.message));
  q.on("console", (m) => { if (m.type() === "error") errs.push("console(공유) " + m.text()); });
  await q.goto("http://localhost:3217", { waitUntil: "networkidle" });
  await q.waitForSelector(".doc-body h1");
  const guideT = (await q.textContent(".guide-bar").catch(() => "")) || "";
  ok("공유 화면: 처음 열면 테스트 안내(할 일 · 저장은 이 브라우저에만 · 패키지로 보내기 · PC 권장 · 의견은 GitHub 이슈)",
    guideT.includes("패키지로 저장") && guideT.includes("이 브라우저에만") && guideT.includes("1280px") && (await q.locator(".guide-bar a[href*='github.com']").count()) === 1, guideT.slice(0, 60));
  await q.click(".guide-bar button:has-text('안내 닫기')");
  await q.reload({ waitUntil: "networkidle" });
  ok("안내를 닫으면 다시 열어도 펼쳐지지 않고, [테스트 안내] 단추로 다시 본다", (await q.locator(".guide-bar").count()) === 0 && (await q.locator("header button:has-text('테스트 안내')").count()) === 1);
  await q.setViewportSize({ width: 900, height: 900 });
  ok("좁은 화면(900px) — PC 화면 기준이라는 알림", await q.locator(".narrow-warn").isVisible());
  await q.setViewportSize({ width: 1500, height: 900 });
  ok("넓은 화면 — 알림 없음", !(await q.locator(".narrow-warn").isVisible()));
  const h1 = await q.textContent(".doc-body h1");
  ok("공유 화면: 첫 화면은 종신보험(사망 보장 · 유지자 둘 · 80% 장해 납입면제) — 월 250,000원", h1.includes("종신보험") && !h1.includes("암진단") && (await q.textContent(".trial-bar")).includes("250,000"), h1);
  const checkCancerDoc = async () => {
  const h1 = await q.textContent(".doc-body h1");
  const qDoc = (await q.textContent(".doc-body")).replace(/\s+/g, " ");
  const qTrial = (await q.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("암보험: 주계약 1~3장 아래 특약마다 따로([암입원특약] · [암수술특약] 1~3장), 위험률 기호는 M04 의 rc · ch · cs",
    h1.includes("암보험") && ["[암입원특약] 1. 보험료의 계산에 관한 사항", "[암입원특약] 3. 해지환급금의 계산에 관한 사항", "[암수술특약] 1. 보험료의 계산에 관한 사항"].every((t) => qDoc.includes(t))
    && qDoc.indexOf("[암입원특약] 1.") > qDoc.indexOf("3. 해지환급금의 계산에 관한 사항") && qDoc.includes("rcx+t") && qDoc.includes("chx+t") && qDoc.includes("csx+t") && !qDoc.includes("r(1)x+t"), `${h1} · ${qTrial.slice(0, 120)}`);
  };
  await q.click("summary:has-text('내보내기')");
  const expItems = await q.$$eval("details[open] .menu-list button", (bs) => bs.map((x) => [x.textContent.replace(x.querySelector("small")?.textContent ?? "", "").trim(), x.disabled || !!x.closest("fieldset:disabled")]));
  ok("공유 화면: 내보내기 = Word .docx 둘 · 한글 .hwpx 둘 · 조건 .yaml · 고친 산출방법서 반영 · 자유설계보험으로 보내기가 먼저, 나머지 넷은 추가기능(개발중)으로 비활성",
    JSON.stringify(expItems.slice(0, 7).map((x) => x[0])) === JSON.stringify(["Word .docx", "Word .docx (작성 안내 없이)", "한글 .hwpx", "한글 .hwpx (작성 안내 없이)", "조건 파일 .yaml", "고친 산출방법서 반영…", "자유설계보험으로 보내기 — MethodSpec .json"]) && expItems.slice(0, 7).every((x) => !x[1])
    && expItems.length === 11 && expItems.slice(7).every((x) => x[1]) && (await q.textContent("details[open] .menu-list")).includes("추가기능 (개발중)"), JSON.stringify(expItems));
  ok("공유 화면: 머리에 [＝ 보험료 계산] · [설정 ▾] (산출 흐름은 그 창의 탭)", (await q.locator("header > button", { hasText: /^산출 흐름$/ }).count()) === 0 && (await q.locator("header > button", { hasText: "보험료 계산" }).count()) === 1 && (await q.locator("header summary", { hasText: "설정" }).count()) === 1);
  ok("[열기] 는 [불러오기]", (await q.locator("header > button.btn-primary", { hasText: /^불러오기$/ }).count()) === 1 && (await q.locator("header button", { hasText: /^열기$/ }).count()) === 0);
  await q.keyboard.press("Escape");
  await q.click("summary:has-text('샘플')");
  const shared = await q.$$eval("details[open] .menu-list button", (bs) => bs.map((x) => x.textContent));
  const sets = shared.filter((t) => t.startsWith("종신보험") || t.startsWith("암보험") || t.startsWith("암진단") || t.startsWith("2대") || t.startsWith("입원") || t.startsWith("수술") || t.startsWith("보험료납입") || t.startsWith("저축보험") || t.startsWith("생활비암"));
  ok("공유 화면: [샘플] 메뉴는 종신보험 · 암보험 · 저축보험 · 생활비암보험 넷뿐", sets.length === 4 && sets[0].startsWith("종신보험 (") && sets[1].startsWith("암보험 (") && sets[2].startsWith("저축보험 (") && sets[3].startsWith("생활비암보험 ("), sets.join(" / "));
  await q.click("details[open] .menu-list button:has-text('암보험 (')");
  await q.waitForTimeout(800);
  await checkCancerDoc();
  const tabs = await q.$$eval(".unit-tabs .unit-tab", (e) => e.map((x) => x.textContent.replace(/\s+/g, " ").trim()));
  const trialC = (await q.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("암보험: 탭 셋(주계약 · 암입원특약 · 암수술특약) · 사망률 없음 · 보험료가 나온다", tabs.length === 3 && tabs[1].includes("암입원특약") && tabs[2].includes("암수술특약")
    && (await q.locator(".doc-body tr", { hasText: "사망률" }).count()) === 0 && trialC.includes("240,270"), `${tabs.join(" / ")} · ${trialC.slice(0, 120)}`);
  // 산출 흐름 — 계약 단위가 여럿이면 단위 탭(주계약 · 특약)으로 나눠 보인다, 합계는 늘 전체
  await q.click("header > button:has-text('보험료 계산')");
  await q.click("section[aria-label='보험료 산출'] .calc-tabs button:has-text('산출 흐름')");
  await q.click("section[aria-label='보험료 산출'] button:has-text('창으로 크게')");
  await q.waitForSelector("[role=dialog][aria-label='산출 흐름'] [data-flow=total]");
  const qFlowTabs = await q.$$eval("[role=dialog][aria-label='산출 흐름'] [role=tablist][aria-label='계약 단위'] [role=tab]", (e) => e.map((x) => x.textContent));
  await q.click("[role=dialog][aria-label='산출 흐름'] [role=tab]:has-text('암입원특약')");
  await q.waitForTimeout(300);
  const qFlowTotal = (await q.textContent("[role=dialog][aria-label='산출 흐름'] [data-flow=total]")).replace(/\s+/g, " ");
  ok("암보험 산출 흐름: 계약 단위 탭 셋 · 특약 탭에는 그 특약의 갈래 하나 · 합계 240,270원", qFlowTabs.length === 3 && qFlowTabs[1].includes("암입원특약")
    && (await q.locator("[role=dialog][aria-label='산출 흐름'] [data-flow$=':prem']").count()) === 1 && qFlowTotal.includes("240,270"), `${qFlowTabs.join(" / ")} · ${qFlowTotal}`);
  await q.click("[role=dialog][aria-label='산출 흐름'] header button:has-text('닫기')");
  await q.click(".seg button:has-text('보험료 산출')");
  await q.click(".seg button:has-text('산출방법서')");
  await q.waitForSelector(".doc-body");
  await q.click(".unit-tabs .unit-tab:has-text('암입원특약')");
  await q.click(".card[data-card=B01] .card-head");                     // 보장 카드를 펼쳐야 담보 덩이가 그려진다
  await q.waitForTimeout(600);
  const docC = await q.textContent(".doc-body");
  const payRow = (await q.locator(".doc-body tr", { hasText: "납입:" }).allTextContents()).find((t) => t.includes("암입원특약")) ?? "";
  const wait90 = await q.locator(".doc-body tr", { hasText: "90일" }).count();
  ok("암보험: 암입원특약 탭 — 보험금 하나(암 입원) · 독립특약이라 그 특약의 유지자가 [납입](D′, 기준 인원 100,000 명 그대로) · 보장 셋 모두 90일 면책", (await q.locator(".card[data-card=B01] .sub").count()) === 1
    && docC.includes("탈퇴 사유 없는 유지자") && /납입: 암입원특약$/.test(payRow.trim()) && !payRow.includes("주계약") && wait90 === 3,
    `보험금 ${await q.locator(".card[data-card=B01] .sub").count()} · 납입 ${payRow} · 90일 행 ${wait90}`);
  await q.screenshot({ path: `${OUT}/s14_shared_cancer.png` });
  // 특약 탭에서 조건을 고르면 그 특약의 부만 비춘다(주계약 부는 같은 이율·사업비를 써도 비추지 않는다)
  await q.click(".card[data-card=M03] .card-head");
  await q.waitForTimeout(700);
  const hlParts = await q.$$eval(".doc-body section", (ss) => ss.filter((x) => x.querySelector(".doc-hl")).map((x) => x.dataset.part ?? "(공통)"));
  ok("특약 탭에서 조건을 고르면 그 특약 부만 강조 — 주계약 부는 비추지 않는다", hlParts.length > 0 && hlParts.every((x) => x === "암입원특약" || x === "(공통)") && hlParts.includes("암입원특약"), hlParts.join(" / "));
  // 산출방법서의 주계약 부를 누르면 조건 탭이 주계약으로
  await q.locator(".doc-body section[data-part='주계약'] [data-path]").first().click();
  await q.waitForTimeout(600);
  ok("산출방법서의 주계약 부를 누르면 조건 탭이 주계약으로", (await q.locator(".unit-tabs .unit-tab[aria-selected='true'], .unit-tabs button[aria-selected='true']").first().textContent()).includes("주계약"));
  ok("카드 단계는 색연필 원 아이콘 — 그림 · 상태 점 · 카드 사이 화살표", (await q.locator(".card-step svg").count()) >= 10 && (await q.locator(".card-step-flow").count()) >= 9);
  await q.close();

  // 21) 적립형 — 저축보험(공시이율형): 표준 카드 그대로(유지자 · 보험금 · 보장 · 보험료 · 준비금) · 카드 안의 적립형 칸 · 보장금액 기준 · 산출방법서 장
  const sv = await b.newPage({ viewport: { width: 1500, height: 900 } });
  sv.on("pageerror", (e) => errs.push("pageerror " + e.message));
  sv.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
  sv.on("dialog", (d) => { d.accept().catch(() => {}); });
  await sv.goto("http://localhost:3217/?sample=savings", { waitUntil: "networkidle" });
  await sv.waitForFunction(() => document.querySelector(".doc-body h1")?.textContent.includes("저축보험"));   // 첫 그림은 첫 화면 샘플 — 주소의 샘플로 바뀔 때까지
  await sv.waitForTimeout(900);
  // 이미 펼쳐진 카드는 머리를 누르면 접힌다 — 펼쳐져 있지 않을 때만 누른다
  const openSv = async (id) => { if (!(await sv.locator(`.card[data-card=${id}].card-open`).count())) await sv.click(`.card[data-card=${id}] .card-head`); await sv.waitForTimeout(500); };
  const svCards = await sv.$$eval(".card[data-card]", (e) => e.map((x) => x.dataset.card));
  ok("적립형: 카드 = 보장성과 같은 표준 카드 (M00 · M01 · M03 · M04 · M06 · C01 · S01 · B01 · B02 · M07 · M08 · M09 — 적립형만의 카드 없음)", svCards.join(",") === "M00,M01,M03,M04,M06,C01,S01,B01,B02,M07,M08,M09" && (await sv.locator(".unit-tabs").count()) === 0, svCards.join(","));
  const svBar = (await sv.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("적립형: 산출 조건 — 40세 남 · 10년 · 월 30만원 → 만기환급금 38,589,512원 · 환급률 107.2%", svBar.includes("38,589,512") && svBar.includes("107.2"), svBar.slice(0, 160));
  const svDoc = await sv.textContent(".doc-body");
  ok("적립형: 산출방법서 — 표준 모양(다. 유지자 · 라. 보험금 · 마. 보장(보장금액 기준 기본보험료) · 바. 보험료의 구성) + 가.(5) 적립 조건 · 2. 계약자적립액 · 3. 해약환급금 및 만기환급금",
    ["다. 유지자", "라. 보험금", "마. 보장", "보장금액 기준", "바. 보험료의 구성", "(5) 적립 조건", "2. 계약자적립액의 계산에 관한 사항", "3. 해약환급금 및 만기환급금의 계산에 관한 사항"].every((x) => svDoc.includes(x)),
    ["다. 유지자", "라. 보험금", "마. 보장", "보장금액 기준", "바. 보험료의 구성", "(5) 적립 조건"].filter((x) => !svDoc.includes(x)).join(" · "));
  await openSv("M01");
  ok("적립형: M01 상품 형태 = 적립형 (카드 안에서 고른다)", (await sv.inputValue(".card[data-card=M01] select[aria-label='상품 형태']")) === "savings");
  await openSv("B02");
  ok("적립형: B02 보장 — 사망 · 보장금액 기준 = 기본보험료의 배수 · 5배", (await sv.inputValue(".card[data-card=B02] select[aria-label='보장금액 기준']")) === "premium"
    && (await sv.inputValue(".card[data-card=B02] select[aria-label='보장금액 배수']")) === "5");
  await openSv("M07");
  const svPrem = (await sv.textContent(".card[data-card=M07] .calc-panel")).replace(/\s+/g, " ");
  ok("적립형: M07 보험료의 구성 — 순보험료 P → 위험보험료 월 180원 · 적립보험료(첫해) 월 286,320원", svPrem.includes("180원") && svPrem.includes("286,320원"), svPrem.slice(0, 200));
  // 보장금액 배수를 바꾸면 위험보험료가 바뀐다 — 보장(B02) → 유지자·보험금 기수 → P → 위험보험료가 한 줄로 이어진다
  await openSv("B02");
  await sv.selectOption(".card[data-card=B02] select[aria-label='보장금액 배수']", "10");
  await sv.waitForTimeout(700);
  await openSv("M07");
  const svPrem2 = (await sv.textContent(".card[data-card=M07] .calc-panel")).replace(/\s+/g, " ");
  ok("적립형: 보장금액 배수 5 → 10 이면 위험보험료가 두 배(월 360원)", svPrem2.includes("360원"), svPrem2.slice(0, 200));
  await openSv("M08");
  const svPanel = (await sv.textContent(".card[data-card=M08] .calc-panel")).replace(/\s+/g, " ");
  ok("적립형: M08 계약자적립액 산출 결과 — 예시 셋의 10년 환급률", ["공시이율", "평균공시이율", "최저보증이율"].every((x) => svPanel.includes(x)) && /10년 \(만기\)/.test(svPanel), svPanel.slice(0, 200));
  await sv.selectOption(".trial-bar select[aria-label=기본보험료]", "100000");
  await sv.selectOption(".trial-bar select[aria-label=보험기간]", "15");
  await sv.waitForTimeout(600);
  const svBar2 = (await sv.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("적립형: 보험기간 15년 · 월 10만원으로 바꾸면 만기환급금이 바뀐다", !svBar2.includes("38,589,512") && /만기환급금 [\d,]+원/.test(svBar2), svBar2.slice(0, 160));
  await sv.click(".trial-bar button:has-text('적립액 계산')");
  await sv.waitForTimeout(700);
  // [적립액 계산] → 조건 오른쪽 보험료 산출 창: 요약은 예시 셋의 만기환급금 · 환급률, 계산 시트 탭에 예시 탭 셋
  const SVP = "section[aria-label='보험료 산출']";
  const svSum = (await sv.textContent(`${SVP} .calc-sum-pane`)).replace(/\s+/g, " ");
  ok("적립형: [적립액 계산] → 보험료 산출 창 요약에 예시 셋(공시 · 평균공시 · 최저보증)의 만기환급금 · 그래프(계약자적립액)", ["평균공시이율", "최저보증이율", "만기환급금"].every((x) => svSum.includes(x)) && svSum.includes("계약자적립액"), svSum.slice(0, 160));
  await sv.click(`${SVP} .calc-pane > .calc-tabs button:has-text('계산 시트')`);
  await sv.waitForSelector(`${SVP} .calc-grid`);
  const svTabs = await sv.$$eval(`${SVP} .calc-inline .calc-tabs button`, (e) => e.map((x) => x.textContent));
  const svHead = (await sv.textContent(`${SVP} .calc-grid thead`)).replace(/\s/g, "");
  ok("적립형: 적립액 계산 창 — 예시 탭 셋 · 열에 유지자 l · 보험금 C · M 과 AV · W · 환급률", svTabs.length === 3 && ["C", "M", "AV", "환급률", "P적립"].every((x) => svHead.includes(x)) && svHead.includes("유지자수"), `${svTabs.length} · ${svHead.slice(0, 160)}`);
  await sv.screenshot({ path: `${OUT}/s15_savings.png` });
  // 화면 배치는 저장된다 — 다음 페이지가 산출방법서를 보도록 되돌린다
  await sv.click(".seg button:has-text('보험료 산출')");
  await sv.click(".seg button:has-text('산출방법서')");
  await sv.waitForSelector(".doc-body");
  await sv.close();

  // 22) 생활비암보험 — 주요암 생활비(5년 확정 + 6 ~ 10년차 주요암 발생후 사망률) · 보험기간 = 가입 조건의 N년만기 · 산출 조건에 보험료
  const lc = await b.newPage({ viewport: { width: 1500, height: 900 } });
  lc.on("pageerror", (e) => errs.push("pageerror " + e.message));
  lc.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
  await lc.goto("http://localhost:3217/?sample=livingCancer", { waitUntil: "networkidle" });
  await lc.waitForFunction(() => document.querySelector(".doc-body h1")?.textContent.includes("생활비암보험"));
  await lc.waitForTimeout(900);
  const lcDoc = await lc.textContent(".doc-body");
  const lcBar = (await lc.textContent(".trial-bar")).replace(/\s+/g, " ");
  const lcWords = ["주요암", "갑상선암", "기타피부암", "대장점막내암", "주요암 발생후 사망률", "건강관리자금"];
  ok("생활비암보험: 산출방법서에 주요암 · 제외 암 · 주요암 발생후 사망률 · 건강관리자금, 산출 조건에 보험료",
    lcWords.every((x) => lcDoc.includes(x)) && /\d[\d,]*\s*원/.test(lcBar),
    lcWords.filter((x) => !lcDoc.includes(x)).join(" · ") + " | " + lcBar.slice(0, 160));
  // 산출 조건 — 보험기간은 가입 조건의 N년만기 가운데에서 고른다(전기납). "100세 만기" 고정 칸 · 년납 콤보는 없다
  const lcTerm = ".trial-bar select[aria-label=보험기간]";
  const lcOpts = await lc.locator(`${lcTerm} option`).allTextContents();
  ok("생활비암보험: 산출 조건의 보험기간 = 10·15·20년 만기 (전기납) — 년납 콤보 · 100세 만기 칸 없음",
    lcOpts.join("|") === "10년 만기 (전기납)|15년 만기 (전기납)|20년 만기 (전기납)" && (await lc.inputValue(lcTerm)) === "20" && !/\d년납/.test(lcBar) && !lcBar.includes("100세 만기"),
    `${lcOpts.join("|")} · ${lcBar.slice(0, 140)}`);
  await lc.selectOption(lcTerm, "15");
  await lc.waitForTimeout(500);
  const lcBar15 = (await lc.textContent(".trial-bar")).replace(/\s+/g, " ");
  ok("생활비암보험: 15년 만기 → 10만원당 423 · 월 423,000원, 산출방법서에 10만원당 한 번 반올림 식",
    /10만원당 423\s*원/.test(lcBar15) && lcBar15.includes("423,000") && lcDoc.includes("원 단위로 한 번 반올림"), lcBar15.slice(0, 160));
  // B02 발생후 보장 — 생존보장(매월 지급률 · 확정기간 · 생존기간) · 사망보장(배수 · 보험기간/기타 N년) · 발생후 사망률 · 만기 지급 배수 → 산출방법서 표와 보험료
  await lc.click(".card[data-card=B02] .card-head");
  await lc.waitForTimeout(400);
  const af = (l) => `.card[data-card=B02] [aria-label='${l}']`;
  const afHead = await lc.$$eval(".doc-body table", (ts) => { const t = ts.find((x) => x.textContent.includes("생존보장 지급률")); return t ? [...t.querySelectorAll("tr")].map((r) => r.textContent.replace(/\s+/g, " ").trim()) : []; });
  ok("생활비암보험 B02 발생후 보장: 생존보장 10% · 확정 5년 + 생존 5년 · 사망보장 없음 · 발생후 사망률 9개 · 만기 0.3배, 산출방법서 마. 보장에 발생후 보장 표",
    (await lc.inputValue(af("생존보장 지급률"))) === "0.1" && (await lc.inputValue(af("확정기간 (년)"))) === "5" && (await lc.inputValue(af("생존기간 (년)"))) === "5"
    && (await lc.locator(af("사망보장 배수")).count()) === 0 && (await lc.locator(".card[data-card=B02] details input[type=checkbox]:checked").count()) === 9
    && (await lc.inputValue(af("만기 지급 배수"))) === "0.3" && afHead.length === 2 && afHead[1].includes("10%") && afHead[1].includes("보험기간") === false,
    afHead.join(" / "));
  await lc.fill(af("확정기간 (년)"), "3");
  await lc.waitForTimeout(500);
  const lcFix3 = (await lc.textContent(".trial-bar")).replace(/\s+/g, " ");
  await lc.selectOption(af("발생후 보장 더하기"), "death");             // [＋ 더하기] → 발생후 사망보장 1배(보험기간)
  await lc.waitForTimeout(500);
  const lcDeath = (await lc.textContent(".trial-bar")).replace(/\s+/g, " ");
  await lc.selectOption(af("사망보장 기간"), "years");
  await lc.waitForTimeout(500);
  const lcDoc2 = await lc.textContent(".doc-body");
  const p100 = (t) => Number(/10만원당 ([\d,]+)\s*원/.exec(t)?.[1].replace(/,/g, "") ?? NaN);
  ok("생활비암보험 B02: 확정기간 3년 → 10만원당이 423 보다 싸고, 사망보장 1배(보험기간)를 더하면 비싸지며, 기타 → 산출방법서에 \"발생 뒤 5년\"",
    p100(lcFix3) < 423 && p100(lcDeath) > p100(lcFix3) && lcDoc2.includes("발생 뒤 5년") && lcDoc2.includes("사망보장"),
    `${p100(lcFix3)} → ${p100(lcDeath)} · 발생 뒤 5년 ${lcDoc2.includes("발생 뒤 5년")}`);
  // 생존보장 지급 방법 매월 → 매년(10%를 해마다 한 번) — 산출방법서 표에 "매년 10%", 보험료가 싸진다 · [빼기]로 사망보장을 숨기면 그 칸이 없어진다
  const lcBefore = p100((await lc.textContent(".trial-bar")).replace(/\s+/g, " "));
  await lc.selectOption(af("생존보장 지급 방법"), "year");
  await lc.waitForTimeout(500);
  const lcYear = p100((await lc.textContent(".trial-bar")).replace(/\s+/g, " "));
  const lcDoc3 = await lc.textContent(".doc-body");
  await lc.click(af("발생후 사망보장 빼기"));
  await lc.waitForTimeout(500);
  ok("생활비암보험 B02: 생존보장 매년 → 산출방법서 \"매년 10%\" · 보험료가 싸지고, [빼기] → 사망보장 칸이 숨는다",
    lcDoc3.includes("매년 10%") && lcYear < lcBefore && (await lc.locator(af("사망보장 배수")).count()) === 0,
    `${lcBefore} → ${lcYear} · 매년 ${lcDoc3.includes("매년 10%")}`);
  await lc.close();

  // 23) 리필종신보험 — 강의 「보장별」 순서: 발생자수 → 일시금 · 발생후 사망(리필) + 함께 묶는 사망 급부 둘, 카드 B02 에서 더하고 빼기
  const rw = await b.newPage({ viewport: { width: 1500, height: 900 } });
  rw.on("pageerror", (e) => errs.push("pageerror " + e.message));
  rw.on("console", (m) => { if (m.type() === "error") errs.push("console " + m.text()); });
  await rw.goto("http://localhost:3217/?sample=refillWhole", { waitUntil: "networkidle" });
  await rw.waitForFunction(() => document.querySelector(".doc-body h1")?.textContent.includes("리필종신보험"));
  await rw.waitForTimeout(900);
  const rwBar = (await rw.textContent(".trial-bar")).replace(/\s+/g, " ");
  const rwDoc = await rw.textContent(".doc-body");
  await rw.click(".card[data-card=B02] .card-head");
  await rw.waitForTimeout(400);
  const rf = (l) => `.card[data-card=B02] [aria-label='${l}']`;
  ok("리필종신보험: 10만원당 420 · 산출방법서 라. 발생자의 현가 · 발생후 사망 · 함께 묶는 급부, B02 일시금 1배 · 첫해 5/8년 · 사망보장 0.5배 · 함께 묶는 급부 둘",
    p100(rwBar) === 420 && ["발생자의 현가", "발생후 사망", "함께 묶는 급부", "첫해 5/8년"].every((w) => rwDoc.includes(w))
    && (await rw.inputValue(rf("일시금 배수"))) === "1" && (await rw.inputValue(rf("발생 시점"))) === "5/8" && (await rw.inputValue(rf("사망보장 배수"))) === "0.5"
    && (await rw.locator(rf("급부 배수")).count()) === 2 && (await rw.locator(rf("생존보장 지급률")).count()) === 0,
    `${p100(rwBar)} · ${["발생자의 현가", "발생후 사망", "함께 묶는 급부", "첫해 5/8년"].map((w) => rwDoc.includes(w)).join(",")}`);
  await rw.click(rf("일반 사망 빼기"));                                  // ① 일반 사망 50% 를 빼면 보험료가 싸진다
  await rw.waitForTimeout(500);
  const rwLess = p100((await rw.textContent(".trial-bar")).replace(/\s+/g, " "));
  await rw.selectOption(rf("발생후 보장 더하기"), "live");                // 생활비(생존보장)를 더하면 비싸진다 — 같은 발생자에 생존자 수를 센다
  await rw.waitForTimeout(500);
  const rwLive = p100((await rw.textContent(".trial-bar")).replace(/\s+/g, " "));
  const rwDoc2 = await rw.textContent(".doc-body");
  ok("리필종신보험 B02: 함께 묶는 급부 하나를 빼면 싸지고, 생존보장을 더하면 비싸지며 라. 에 발생후 생존 줄",
    rwLess < 420 && rwLive > rwLess && rwDoc2.includes("발생후 생존") && (await rw.locator(rf("급부 배수")).count()) === 1,
    `420 → ${rwLess} → ${rwLive}`);
  await rw.close();
  // 예전 판(암발생후 사망률 없음) 생활비암보험이 자동 저장된 브라우저 — 새로 고치면 한 번 새 샘플 세트로 열고 예전 것은 최근 작업에
  const lo = await b.newPage({ viewport: { width: 1500, height: 900 } });
  await lo.goto("http://localhost:3217/", { waitUntil: "networkidle" });
  await lo.evaluate(() => {
    const K = "life_ins_doc_convert_studio";
    localStorage.clear();
    localStorage.setItem(`${K}:yaml`, "# 산출방법서 조건 — 생활비암보험 (갱신형 · 15년 만기 전기납 기준)\nmeta:\n  productName: 생활비암보험 (예전 판)\nrates:\n  - id: cg\n    name: 일반암 발생률\n");
    for (const k of ["virtual-source-v1", "sample-v2", "sample-v6", "term-v4", "sample-v5", "guide-v1"]) localStorage.setItem(`${K}:${k}`, "1");
  });
  await lo.reload({ waitUntil: "networkidle" });
  await lo.waitForFunction(() => document.querySelector(".doc-body")?.textContent.includes("주요암 발생후 사망률"), null, { timeout: 15000 }).catch(() => {});
  const loDoc = (await lo.textContent(".doc-body")) ?? "";
  const loRec = await lo.evaluate(() => localStorage.getItem("life_ins_doc_convert_studio:recent") ?? "");
  const loSheet = await lo.evaluate(() => localStorage.getItem("life_ins_doc_convert_studio:sheet") ?? "");
  ok("생활비암보험: 예전 판 자동 저장본 → 새로 고치면 새 샘플(주요암 발생후 사망률 · 표의 경과 0 ~ 8년 열), 예전 것은 최근 작업",
    loDoc.includes("주요암 발생후 사망률") && !loDoc.includes("일반암 발생률") && loRec.includes("예전 판") && loSheet.includes("주요암 발생후 사망률 경과8년"),
    `문서 ${loDoc.includes("주요암 발생후 사망률")} · 최근 ${loRec.includes("예전 판")} · 표 ${loSheet.includes("경과8년")}`);
  await lo.close();

  ok("콘솔 오류 없음", errs.length === 0, errs.join(" | "));
  fs.writeFileSync(`${OUT}/e2e.txt`, log.join("\n"), "utf8");
  await b.close();
})().catch((e) => { fs.writeFileSync(`${OUT}/e2e.txt`, log.join("\n") + "\nCRASH " + e.stack, "utf8"); process.exit(1); });
