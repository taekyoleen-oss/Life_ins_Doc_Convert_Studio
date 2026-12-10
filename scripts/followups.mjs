// 후속 확인 — 뒤로 미룬 업데이트·확인을 기한마다 다시 조사하고, 제안할 것을 알린다.
//
//   node scripts/followups.mjs                 기한이 된 항목만 확인 (npm · eslint 는 읽기만 — 설치하지 않는다)
//   node scripts/followups.mjs --all           열린 항목 모두 확인
//   node scripts/followups.mjs --list          목록 · 다음 기한 · 마지막 결과 (네트워크 없음)
//   node scripts/followups.mjs --hook          SessionStart 훅 — 기한이 된 항목만 짧게 (네트워크 없음, 없으면 아무것도 안 씀)
//   node scripts/followups.mjs --checked <id> [메모]   손으로 확인함 (once 항목은 끝냄)
//   node scripts/followups.mjs --snooze <id> <일>      미루기 (테드가 "나중에" 라고 할 때)
//   node scripts/followups.mjs --done <id> [메모]      끝냄
//
// 목록: .claude/followups.json (커밋 — 항목 · 까닭 · 제안 · 주기) · 상태: .claude/followups.local.json (이 PC 만)
// 지키는 것: ~/.npmrc 를 고치지 않는다 · 아무것도 설치하지 않는다 · --before 는 제안 글에만 쓴다(전역 규칙).
// 설명: .claude/skills/studio-followups/SKILL.md

import { execFileSync, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REG = path.join(ROOT, ".claude", "followups.json");
const STATE = path.join(ROOT, ".claude", "followups.local.json");
const DAY = 86400000;
export const KINDS = ["next-latest", "npm-audit", "npm-before", "npm-outdated", "eslint-rules", "pin", "claude", "ask"];

// ── 날짜 (YYYY-MM-DD, 이 PC 의 날짜) ──
export const ymd = (d = new Date()) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / DAY);

// ── 판 (정식 판 x.y.z 만 — 미리보기 판은 null) ──
export function parseVer(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? "").trim());
  return m ? [+m[1], +m[2], +m[3]] : null;
}
const cmp3 = (x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
export const cmpVer = (a, b) => cmp3(parseVer(a), parseVer(b));

// npm audit 의 범위: "<7.0.5" · ">=7.0.0 <7.0.5" · "7.0.0 - 7.1.0" · "a || b" · "*" · 짧은 판("<7" · "<=7.1") · 미리보기 판("<=7.1.1-rc.0")
function compOk(ver, comp) {
  const m = /^(<=|>=|<|>|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(?:-([0-9A-Za-z.-]+))?$/.exec(comp);
  if (!m) return false;
  const op = m[1] ?? "=";
  const num = (s) => (s == null || s === "x" || s === "*" ? null : +s);
  const M = +m[2], mi = num(m[3]), pa = num(m[4]);
  if (mi != null && pa != null) {
    const c = cmp3(ver, [M, mi, pa]);
    // X.Y.Z-pre 는 X.Y.Z 바로 아래이고 정식 판은 그와 같을 수 없다 — <, <= 는 "X.Y.Z 미만", >, >= 는 "X.Y.Z 이상"
    if (m[5]) return op === "<" || op === "<=" ? c < 0 : op === ">" || op === ">=" ? c >= 0 : false;
    return op === "<" ? c < 0 : op === "<=" ? c <= 0 : op === ">" ? c > 0 : op === ">=" ? c >= 0 : c === 0;
  }
  const lo = [M, mi ?? 0, 0], hi = mi == null ? [M + 1, 0, 0] : [M, mi + 1, 0];   // 짧은 판은 [lo, hi) 구간
  if (op === "<") return cmp3(ver, lo) < 0;
  if (op === "<=") return cmp3(ver, hi) < 0;
  if (op === ">") return cmp3(ver, hi) >= 0;
  if (op === ">=") return cmp3(ver, lo) >= 0;
  return cmp3(ver, lo) >= 0 && cmp3(ver, hi) < 0;
}
export function inRange(v, range) {
  const ver = parseVer(v);
  if (!ver) return false;
  return String(range ?? "").split("||").some((raw) => {
    const part = raw.trim();
    if (!part || part === "*" || part === "x") return true;
    const hy = /^(\S+)\s+-\s+(\S+)$/.exec(part);
    const comps = hy ? [`>=${hy[1]}`, `<=${hy[2]}`] : part.replace(/(<=|>=|<|>|=)\s+/g, "$1").split(/\s+/);
    return comps.every((c) => compOk(ver, c));
  });
}
/** 설치한 판보다 높고 취약 범위 밖인 가장 낮은 정식 판 */
export function firstFixed(installed, versions, range) {
  if (!parseVer(installed)) return null;
  return versions.filter((v) => parseVer(v) && cmpVer(v, installed) > 0 && !inRange(v, range)).sort(cmpVer)[0] ?? null;
}

/** `npm config get before` 의 글("Mon Nov 02 2026 09:00:00 GMT+0900 (대한민국 표준시)" · ISO · null) → Date */
export function parseBefore(s) {
  const t = String(s ?? "").trim();
  if (!t || t === "null" || t === "undefined") return null;
  const ms = Date.parse(t.replace(/\s*\([^)]*\)\s*$/, ""));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

/** `npm config get before` 를 돌린 결과({ out } | { err }) → Date · null. 읽지 못했으면(시간 초과 등) "설정이 없다" 고 하지 않고 던진다 — 확인 못 함으로 남아 다음에 다시 본다 */
export function readBefore(r) {
  if (r.err) throw new Error(`npm before 설정을 읽지 못함 — ${r.err}`);
  return parseBefore(r.out);
}

/** 공개 시각과 before → 막혔는지 · 이 PC 날짜로 언제 공개됐는지 · before 를 언제로 옮기면 풀리는지 */
export function blockInfo(publishedIso, before) {
  const ms = Date.parse(publishedIso ?? "");
  if (!Number.isFinite(ms)) return { fixedDate: null, blocked: false, unblockFrom: null };
  const fixedDate = ymd(new Date(ms));
  return { fixedDate, blocked: !!before && ms > before.getTime(), unblockFrom: addDays(fixedDate, 1) };
}

// ── 기한 ──
/** 다음 기한(YYYY-MM-DD). 끝난 항목은 null. 한 번도 확인하지 않았으면 더한 날(after 가 있으면 그날). */
export function nextDue(item, st) {
  if (item.status === "done") return null;
  const last = st?.lastChecked && st.lastChecked >= (item.reopened ?? item.added ?? "") ? st.lastChecked : null;   // 다시 열기 · 같은 id 로 새로 더하기 전의 확인 날은 보지 않는다(미룸은 본다)
  let due = last ? addDays(last, item.everyDays ?? 30) : (item.reopened ?? item.added ?? "2000-01-01");
  if (item.after && item.after > due) due = item.after;
  if (st?.snoozeUntil && st.snoozeUntil > due) due = st.snoozeUntil;
  return due;
}
export const isDue = (item, st, day) => {
  const d = nextDue(item, st);
  return d != null && d <= day;
};

/** SessionStart 훅 글 — 기한이 된 것이 없으면 "" */
export function hookText(reg, state, day) {
  const due = (reg?.items ?? []).filter((it) => isDue(it, state?.items?.[it.id], day));
  if (!due.length) return "";
  const line = (it) => {
    const st = state?.items?.[it.id];
    const when = st?.lastChecked ? `마지막 확인 ${st.lastChecked}` : "아직 확인 안 함";
    const who = it.kind === "ask" ? " → 테드에게 물을 것" : it.kind === "claude" ? " → Claude 가 조사" : "";
    return `- ${it.id} · ${it.title} (${when})${who}`;
  };
  return [
    `[후속 확인] 기한이 된 항목 ${due.length}건 (${day} · 목록 .claude/followups.json · studio-followups 스킬)`,
    ...due.map(line),
    "할 일: 테드의 요청을 먼저 처리한다. 이 저장소에서 코드 작업을 하면 `node scripts/followups.mjs` 를 백그라운드로 돌리고(읽기만 — 설치·고치기 없음),",
    "「제안할 것」만 답의 끝에 한두 줄로 알린다. 업데이트·설치는 테드가 정한 뒤에. 질문에 답만 하는 대화면 끝에 「후속 확인 N건 기한 — 확인할까요?」 한 줄만.",
  ].join("\n");
}

// ── 파일 ──
const readJson = (f) => {
  try {
    return JSON.parse(fs.readFileSync(f, "utf8"));
  } catch {
    return null;
  }
};
const writeJson = (f, v) => fs.writeFileSync(f, `${JSON.stringify(v, null, 2)}\n`);
const loadReg = () => {
  const reg = readJson(REG);
  if (!reg || !Array.isArray(reg.items)) throw new Error(`목록을 읽지 못함: ${REG}`);
  return reg;
};
const loadState = () => readJson(STATE) ?? { items: {} };

// ── npm (읽기만) ──
function npmRaw(args, timeout = 300000) {
  try {
    return { out: execSync(`npm ${args}`, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout, maxBuffer: 256 << 20 }) };
  } catch (e) {
    if (e.stdout) return { out: String(e.stdout) };   // npm audit · outdated 는 찾은 것이 있으면 1 로 끝난다
    const why = String(e.stderr || e.message || e).trim().split(/\r?\n/).filter(Boolean).slice(-2).join(" ");
    return { err: e.signal === "SIGTERM" ? `시간 초과(${Math.round(timeout / 1000)}초)` : why };
  }
}
/** npm 의 --json 출력 → { json } | { err }. 내용 없는 오류({"error":{}})도 오류다 — 빈 글자로 두면 부르는 쪽이 넘어가 버린다 */
export function parseNpmJson(out) {
  try {
    const j = JSON.parse(out);
    if (j && typeof j === "object" && j.error) return { err: `${j.error.code ?? ""} ${j.error.summary ?? ""}`.trim() || "npm 오류(내용 없음)" };
    return { json: j };
  } catch {
    return { err: `JSON 아님: ${String(out ?? "").slice(0, 120)}` };
  }
}
function npmJson(args, timeout) {
  const r = npmRaw(args, timeout);
  return r.err ? { err: r.err } : parseNpmJson(r.out);
}
/** npm view 의 versions · time · dist-tags → 받을 수 있는 정식 판(time 에는 내린 판도 남는다 — versions 에서 고른다) · 공개 시각 · 최신 */
const readView = (r) => (r.err ? r : { versions: [].concat(r.json?.versions ?? []).filter((v) => parseVer(v)), time: r.json?.time ?? {}, latest: r.json?.["dist-tags"]?.latest });

/** 한 번 돌 때 같은 조회를 되풀이하지 않는다 */
function makeCtx() {
  const memo = new Map();
  const once = (k, f) => (memo.has(k) ? memo.get(k) : (memo.set(k, f()), memo.get(k)));
  const lock = () => once("lock", () => readJson(path.join(ROOT, "package-lock.json")) ?? {});
  return {
    day: ymd(),
    pkg: readJson(path.join(ROOT, "package.json")) ?? {},
    lock,
    // 제한 시간은 npmRaw 의 기본(300초) — 바쁜 PC 에서는 npm 시작에만 1분 가까이 걸린다(2026-12-09). 그래서 view 는 한 번에 세 칸을 묻는다
    before: () => readBefore(once("before", () => npmRaw("config get before"))),
    view: (name) => once(`view:${name}`, () => readView(npmJson(`view ${name} versions time dist-tags --json`))),
    audit: () => once("audit", () => auditAll(lock())),
    added: [],
    closed: [],
  };
}
const installedVer = (rel) => readJson(path.join(ROOT, rel, "package.json"))?.version ?? null;

// ── 확인 (종류마다) — (항목, ctx, 목록, 지난 상태) → { ok, lines[], propose[], data, incomplete? } | { ok:false, err } ──
// incomplete = 일부만 확인함(그 까닭) — 줄 · 제안은 보이되 확인 날을 적지 않아 다음에 다시 본다
export function checkNext(item, ctx) {
  const names = item.check?.packages ?? ["next", "eslint-config-next"];
  const lines = [], propose = [], majors = [], data = {}, views = {};
  for (const name of names) {
    const installed = installedVer(path.join("node_modules", name));
    const declared = ctx.pkg.dependencies?.[name] ?? ctx.pkg.devDependencies?.[name] ?? "—";
    const view = (views[name] = ctx.view(name));
    if (view.err || !parseVer(installed)) return { ok: false, err: `${name}: ${view.err ?? (installed ? `설치 ${installed} — 정식 판이 아니다` : "node_modules 에 없음")}` };
    const latest = view.latest, major = parseVer(installed)[0];
    const sameMajor = view.versions.filter((v) => parseVer(v)[0] === major).sort(cmpVer).pop() ?? installed;
    data[name] = { installed, declared, latest, sameMajor };
    const when = Number.isFinite(Date.parse(view.time[latest] ?? "")) ? ymd(new Date(view.time[latest])) : "?";
    lines.push(`${name}: 설치 ${installed} (package.json ${declared}) · 최신 ${latest} (${when}) · ${major}.x 최신 ${sameMajor}`);
    if (parseVer(latest) && parseVer(latest)[0] > major) majors.push(`${name} ${latest} — 새 메이저(깨지는 변경 가능). 테드에게 알리고 결정을 받는다`);
  }
  // 모두 첫 패키지(next)의 같은 메이저 최신 한 판으로 맞춘다 — 패키지마다 따로 고르면 서로 다른 판을 까는 명령이 나온다
  const target = data[names[0]].sameMajor;
  const behind = names.filter((n) => data[n].installed !== target);
  if (behind.length) {
    const missing = behind.filter((n) => !views[n].versions.includes(target));
    propose.push(`${behind.map((n) => `${n} ${data[n].installed}`).join(" · ")} → ${target} — ${cmpVer(target, data[names[0]].installed) > 0 ? "같은 메이저의 새 패치. 전역 규칙대로 테드에게 알리고 올린 뒤 빌드로 확인" : "같은 판으로 맞춘다"}`);
    propose.push(missing.length
      ? `${missing.join(", ")} 에는 ${target} 이 아직 없다 — 나오면 함께 올린다(하나만 올리지 않는다)`
      : `명령(테드가 정한 뒤): npm install ${names.map((n) => `${n}@${target}`).join(" ")} --save-exact --legacy-peer-deps --before="${new Date().toISOString()}" → studio-verify`);
  }
  propose.push(...majors);
  if (!propose.length) lines.push("→ 최신 · 같은 판 — 할 일 없음");
  return { ok: true, lines, propose, data };
}

/** npm audit 한 번 — 배포용인지는 package-lock 의 dev 표시로 가린다(--omit=dev 를 따로 돌리지 않는다). --include=dev: 설정에 omit=dev 가 있어도 개발용까지 본다 */
function auditAll(lock) {
  const all = npmJson("audit --json --include=dev", 600000);
  if (all.err) return { err: `npm audit: ${all.err}` };
  const found = all.json?.vulnerabilities;
  if (!found || typeof found !== "object") return { err: "npm audit: 결과에 vulnerabilities 가 없다 — 출력 모양이 바뀌었는지 본다" };   // "취약점 없음" 으로 읽지 않는다
  const pk = lock.packages ?? {};
  const vulns = Object.values(found).map((v) => {
    const advisories = v.via.filter((x) => typeof x === "object");
    const nodes = v.nodes ?? [];
    return {
      name: v.name, severity: v.severity, direct: v.isDirect, range: v.range, nodes,
      prod: nodes.some((n) => !pk[n]?.dev),   // dev 표시가 없는 자리가 하나라도 있으면 배포용
      urls: advisories.map((x) => x.url).filter(Boolean),
      effects: v.effects ?? [], own: advisories.length > 0,
      fix: v.fixAvailable,
    };
  });
  const count = (list) => list.reduce((c, v) => ((c[v.severity] = (c[v.severity] ?? 0) + 1), c), {});
  return { vulns, all: count(vulns), prod: count(vulns.filter((v) => v.prod)) };
}

/** 고친 판 · 공개일 · before 에 막혔는지. 설치 판은 package-lock 에서 — audit 이 본 것과 같은 자리(node_modules 가 지워졌거나 어긋나도) */
function fixInfo(v, ctx) {
  const pk = ctx.lock().packages ?? {};
  const raw = v.nodes.map((n) => pk[n]?.version);
  const installed = [...new Set(raw.filter(Boolean))];
  if (!raw.length || !raw.every((x) => parseVer(x))) return { installed, err: `설치 판 확인 못 함(${v.nodes.join(", ") || "자리 없음"})` };
  const view = ctx.view(v.name);
  if (view.err) return { installed, err: view.err };
  let before;
  try {
    before = ctx.before();
  } catch (e) {
    return { installed, err: e.message };
  }
  const fixedIn = installed.map((i) => firstFixed(i, view.versions, v.range)).filter(Boolean).sort(cmpVer).pop() ?? null;
  return { installed, fixedIn, before: before ? ymd(before) : null, ...(fixedIn ? blockInfo(view.time[fixedIn], before) : {}) };
}
/** npm audit 의 fixAvailable. npm 은 이 값을 before 없이 센다(arborist audit) — 고친 판이 before 에 막혀도 true 일 수 있다 */
const fixHow = (fx) =>
  fx === true
    ? "npm audit fix 로 고칠 수 있다"
    : fx && typeof fx === "object"
      ? `npm audit fix 만으로는 안 됨 — ${fx.name}@${fx.version} 로 올려야${fx.isSemVerMajor ? "(새 메이저 — 테드가 정한다)" : ""}`
      : fx === false
        ? "자동 고침 없음 — 권고를 읽어야"
        : "고치는 길 확인 못 함";
const sevLabel = (c) => ["critical", "high", "moderate", "low", "info"].filter((k) => c[k]).map((k) => `${k} ${c[k]}`).join(" · ") || "0건";
const vulnLine = (v, f) => {
  const where = v.prod ? "배포용" : "개발용";
  const fix = f.err
    ? `고친 판 확인 못 함(${f.err})`
    : !f.fixedIn
      ? "고친 판 없음"
      : f.blocked
        ? `고친 판 ${f.fixedIn}(${f.fixedDate} 공개)이 before ${f.before} 뒤라 막힘 — before 를 ${f.unblockFrom} 이후로 옮기면 그 판이 보인다 · ${fixHow(v.fix)}(이 판단은 before 를 보지 않는다 — 옮긴 뒤 npm audit 으로 다시 본다)`
        : `고친 판 ${f.fixedIn}(${f.fixedDate}) — ${fixHow(v.fix)}`;
  return `${v.name} ${v.severity} (${where}${v.effects.length ? `, ${v.effects.join(" · ")} 경유` : ""}, 설치 ${f.installed?.join(", ") || "?"}) — ${fix}`;
};
const vulnPropose = (v, f) => {
  const advice = `권고(${v.urls[0] ?? "npm audit"})를 읽고 다른 길(대체 패키지 · overrides)을 테드에게 제안`;
  if (f.err || !f.fixedIn) return `${v.name}: 고친 판이 없거나 확인 못 함 — ${advice}`;
  if (f.blocked) return `${v.name}: 테드에게 — ~/.npmrc before 를 ${f.unblockFrom} 이후로 옮기거나 이 패키지에만 --before 를 써도 될지 묻는다(.npmrc 는 Claude 가 고치지 않는다). 옮기면 ${fixHow(v.fix)} — 옮긴 뒤 npm audit 으로 다시 본다`;
  if (v.fix === true) return `${v.name}: \`npm audit fix --legacy-peer-deps\` 로 ${f.fixedIn} 이 들어온다 — 테드에게 알리고 고친 뒤 studio-verify`;
  if (v.fix && typeof v.fix === "object") return `${v.name}: ${fixHow(v.fix)} — 바뀐 점을 읽고 테드에게 묻는다(npm audit fix --force 는 쓰지 않는다)`;
  return `${v.name}: ${fixHow(v.fix)} — ${advice}`;
};

export function checkAudit(item, ctx, reg) {
  const a = ctx.audit();
  if (a.err) return { ok: false, err: a.err };
  const pkg = item.check?.package;
  const lines = [], propose = [];
  if (pkg) {
    const v = a.vulns.find((x) => x.name === pkg);
    if (!v) {
      lines.push(`${pkg}: npm audit 에서 사라짐 — 고쳐졌다`);
      ctx.closed.push({ id: item.id, note: "npm audit 에서 사라짐" });
      return { ok: true, lines, propose, data: { gone: true } };
    }
    const f = fixInfo(v, ctx);
    lines.push(vulnLine(v, f));
    propose.push(vulnPropose(v, f));
    return { ok: true, lines, propose, data: { fixedIn: f.fixedIn ?? null, blocked: !!f.blocked, severity: v.severity, prod: v.prod }, ...(f.err && { incomplete: f.err }) };
  }
  // 따로 둔 항목(package 가 있는 npm-audit)은 끝낸 것까지 본다 — 저절로 끝낸 것(사라졌던 취약점)만 다시 열고, 테드가 끝낸 것은 열지 않는다
  const owned = new Map(reg.items.filter((x) => x.kind === "npm-audit" && x.check?.package).map((x) => [x.check.package, x]));
  lines.push(`배포용 ${sevLabel(a.prod)} · 전체 ${sevLabel(a.all)}`);
  const missed = [];
  for (const v of a.vulns.filter((x) => x.own)) {
    const it = owned.get(v.name);
    if (it && it.status !== "done") {
      lines.push(`${v.name} ${v.severity} — 따로 둔 항목(${it.id})에서 본다`);
      continue;
    }
    if (it && !it.autoClosed) {
      lines.push(`${v.name} ${v.severity} — 테드가 끝낸 항목(${it.id})이라 다시 열지 않는다`);
      continue;
    }
    const f = fixInfo(v, ctx);
    lines.push(vulnLine(v, f));
    propose.push(vulnPropose(v, f));
    if (f.err) missed.push(`${v.name}: ${f.err}`);
    ctx.added.push({
      id: `audit-${v.name}`, title: `${v.name} 취약점 (${v.severity}, ${v.prod ? "배포용" : "개발용"})`, kind: "npm-audit", added: ctx.day, auto: true,
      check: { package: v.name }, everyDays: 7,
      why: `npm audit 이 찾음${v.urls[0] ? ` — ${v.urls[0]}` : ""}`,
      propose: "npm audit fix 로 고칠 수 있게 되면(before 에 막히지 않고) npm audit fix --legacy-peer-deps → studio-verify. 막히거나 새 메이저가 필요하면 테드에게 묻는다.",
      ...(f.err && { unchecked: true }),
    });
  }
  if (!a.vulns.length) lines.push("→ 취약점 없음");
  return { ok: true, lines, propose, data: { all: a.all, prod: a.prod }, ...(missed.length && { incomplete: missed.join(" · ") }) };
}

export function checkBefore(item, ctx) {
  const b = ctx.before();
  if (!b) return { ok: true, lines: ["npm before 설정이 없다 — 막는 날짜 없음"], propose: [], data: { before: null } };
  const age = daysBetween(ymd(b), ctx.day), max = item.check?.maxAgeDays ?? 30;
  const lines = [`~/.npmrc before ${ymd(b)} — ${age}일 지남 (이날 뒤에 나온 판은 설치되지 않는다)`], propose = [];
  const a = ctx.audit();
  const infos = a.err ? [] : a.vulns.filter((v) => v.own).map((v) => ({ v, f: fixInfo(v, ctx) }));
  const missed = a.err ? [a.err] : infos.filter((x) => x.f.err).map((x) => `${x.v.name}: ${x.f.err}`);   // 못 본 것을 "막힌 것 없음" 으로 읽지 않는다
  const blocked = infos.filter((x) => x.f.blocked);
  for (const { v, f } of blocked) lines.push(`막힌 고친 판: ${v.name} ${f.fixedIn} (${f.fixedDate} 공개)`);
  if (age > max || blocked.length) {
    const until = blocked.map((x) => x.f.unblockFrom).sort().pop();
    propose.push(`테드에게 — before 날짜를 옮길지 정해 달라고 한다${until ? `(${until} 이후로 옮기면 막힌 고친 판 ${blocked.length}건이 보이게 된다 — 들어오는지는 옮긴 뒤 npm audit 으로 다시 본다)` : ` (${age}일 지남)`}. .npmrc 는 테드가 고친다 — Claude 는 고치지 않는다`);
  }
  return { ok: true, lines, propose, data: { before: ymd(b), age, blocked: blocked.map((x) => x.v.name) }, ...(missed.length && { incomplete: `막힌 고친 판 확인 못 함 — ${missed.join(" · ")}` }) };
}

/** npm outdated — before 날짜 안에서 설치할 수 있는 새 판 (npm 이 before 를 따른다). --include=dev: 설정에 omit=dev 가 있어도 개발용까지 */
function checkOutdated(item) {
  const r = npmJson("outdated --json --long --include=dev", 300000);
  if (r.err) return { ok: false, err: `npm outdated: ${r.err}` };
  const skip = new Set(item.check?.skip ?? []);
  const all = Object.entries(r.json ?? {})
    .filter(([name]) => !skip.has(name))
    .map(([name, v]) => ({ name, ...(Array.isArray(v) ? v[0] : v) }));   // 같은 이름이 여러 자리에 깔리면 배열
  const rows = all.filter((x) => parseVer(x.current));
  const unknown = all.filter((x) => !parseVer(x.current));   // 설치 안 됨 · 미리보기 판 — 견줄 수 없지만 빼먹지 않고 알린다
  const up = (a, b) => !!(parseVer(a) && parseVer(b) && cmpVer(a, b) > 0);
  const major = rows.filter((x) => parseVer(x.latest) && parseVer(x.latest)[0] > parseVer(x.current)[0]);
  const safe = rows.filter((x) => up(x.wanted, x.current));
  const beyond = rows.filter((x) => !major.includes(x) && up(x.latest, parseVer(x.wanted) ? x.wanted : x.current));
  const fmt = (x, to) => `${x.name} ${x.current} → ${to}${x.type === "devDependencies" ? "(개발용)" : ""}`;
  const lines = [`before 날짜 안에서 — 범위 안 ${safe.length} · 범위 밖 ${beyond.length} · 새 메이저 ${major.length}${unknown.length ? ` · 판 확인 못 함 ${unknown.length}` : ""}${skip.size ? ` (뺀 것: ${[...skip].join(", ")})` : ""}`];
  if (safe.length) lines.push(`범위 안(이름을 적은 npm update 로): ${safe.map((x) => fmt(x, x.wanted)).join(" · ")}`);
  if (beyond.length) lines.push(`범위 밖(package.json 을 고쳐야): ${beyond.map((x) => fmt(x, x.latest)).join(" · ")}`);
  if (major.length) lines.push(`새 메이저: ${major.map((x) => fmt(x, x.latest)).join(" · ")}`);
  if (unknown.length) lines.push(`판 확인 못 함(설치 안 됨 · 미리보기 판): ${unknown.map((x) => `${x.name}(${x.current ?? "없음"})`).join(" · ")}`);
  if (!safe.length && !beyond.length && !major.length && !unknown.length) lines.push("→ 모두 최신 (before 날짜 기준)");
  const propose = [];
  // 이름을 적는다 — 이름 없이 돌리면 뺀 것(next · eslint-config-next — 전역 규칙으로 따로 올린다)까지 범위 안에서 올라간다
  if (safe.length) propose.push(`범위 안 새 판 ${safe.length}개 — 테드에게 알리고 npm update ${safe.map((x) => x.name).join(" ")} --legacy-peer-deps → studio-verify`);
  if (beyond.length + major.length) propose.push(`범위 밖 · 새 메이저 ${beyond.length + major.length}개 — 바뀐 점을 읽고 하나씩 올릴지 테드에게 묻는다(한꺼번에 올리지 않는다)`);
  if (unknown.length) propose.push(`판 확인 못 함 ${unknown.length}개 — npm ls ${unknown.map((x) => x.name).join(" ")} 로 설치 상태를 보고 테드에게 알린다`);
  return { ok: true, lines, propose, data: { safe: safe.map((x) => x.name), beyond: beyond.map((x) => x.name), major: major.map((x) => x.name), unknown: unknown.map((x) => x.name) } };
}

function checkEslint(item, ctx, reg, prev) {
  const rules = item.check?.rules ?? [];
  let out;
  try {
    out = execFileSync(process.execPath, [path.join(ROOT, "node_modules/eslint/bin/eslint.js"), ".", "-f", "json"], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 600000, maxBuffer: 256 << 20 });
  } catch (e) {
    if (!e.stdout) return { ok: false, err: String(e.stderr || e.message).trim().split(/\r?\n/).slice(-2).join(" ") };
    out = String(e.stdout);   // 오류가 있으면 1 로 끝난다 — 결과는 그대로 읽는다
  }
  let files;
  try {
    files = JSON.parse(out);
  } catch {
    return { ok: false, err: "eslint JSON 을 읽지 못함" };
  }
  const per = Object.fromEntries(rules.map((r) => [r, 0]));
  const fileSet = new Set();
  let errors = 0, warnings = 0;
  for (const f of files) {
    errors += f.errorCount;
    warnings += f.warningCount;
    for (const m of f.messages) {
      if (m.ruleId in per) {
        per[m.ruleId]++;
        fileSet.add(path.relative(ROOT, f.filePath).replace(/\\/g, "/"));
      }
    }
  }
  const n = Object.values(per).reduce((s, x) => s + x, 0);
  const base = prev?.data?.count ?? item.check?.baseline;
  const cfg = ["next.config.ts", "next.config.mjs", "next.config.js"].map((f) => path.join(ROOT, f)).find((f) => fs.existsSync(f));
  const compiler = !!cfg && /reactCompiler\s*:\s*(true|\{)/.test(fs.readFileSync(cfg, "utf8"));
  const lines = [
    `규칙 ${rules.length}개 경고 ${n}곳 (파일 ${fileSet.size}개${base != null ? ` · 지난번 ${base}곳` : ""}) — ${rules.map((r) => `${r.replace("react-hooks/", "")} ${per[r]}`).join(" · ")}`,
    `eslint 전체: 오류 ${errors} · 경고 ${warnings} · React Compiler ${compiler ? "켜짐" : "꺼짐"}`,
  ];
  const propose = [];
  if (errors) propose.push(`eslint 오류 ${errors}건 — 먼저 고친다`);
  if (compiler && n) propose.push(`React Compiler 가 켜졌다 — 네 규칙을 error 로 올리고 ${n}곳을 고친다(eslint.config.mjs COMPILER_RULES)`);
  else if (!n) propose.push("경고가 없다 — 네 규칙을 error 로 올리고(eslint.config.mjs COMPILER_RULES) 이 항목을 끝낸다");
  else if (base != null && n > base) propose.push(`경고가 ${base} → ${n}곳으로 늘었다 — 새로 생긴 곳부터 고치자고 제안`);
  return { ok: true, lines, propose, data: { count: n, per, files: [...fileSet], errors, warnings, compiler } };
}

/** 파일에 글자로 적어 둔 판(CDN 주소 등 — npm outdated · audit 이 보지 못한다) ↔ 설치한 판(against "installed") · npm 최신("latest") */
export function checkPin(item, ctx) {
  const { file, pattern, package: name, against = "installed" } = item.check ?? {};
  if (!file || !pattern || !name) return { ok: false, err: "check 에 file · pattern · package 가 있어야 한다" };
  let pinned;
  try {
    pinned = new RegExp(pattern).exec(fs.readFileSync(path.resolve(ROOT, file), "utf8"))?.[1];
  } catch (e) {
    return { ok: false, err: `${file}: ${e.message}` };
  }
  if (!pinned) return { ok: false, err: `${file} 에서 판을 찾지 못함 (식 ${pattern}) — 주소가 바뀌었으면 목록의 식을 고친다` };
  let want;
  if (against === "installed") want = installedVer(path.join("node_modules", name));
  else {
    const t = ctx.view(name);
    if (t.err) return { ok: false, err: `${name}: ${t.err}` };
    want = t.latest;
  }
  if (!want) return { ok: false, err: `${name}: node_modules 에 없음` };
  const same = pinned === want;
  return {
    ok: true,
    lines: [`${path.basename(file)}: ${name} ${pinned} · ${against === "installed" ? "설치한 판" : "npm 최신"} ${want}${same ? " — 같음" : ""}`],
    propose: same ? [] : [`${file} 의 ${name} ${pinned} → ${want}${item.propose ? ` — ${item.propose}` : ""}`],
    data: { pinned, want },
  };
}

const CHECKS = { "next-latest": checkNext, "npm-audit": checkAudit, "npm-before": checkBefore, "npm-outdated": checkOutdated, "eslint-rules": checkEslint, pin: checkPin };

// ── 실행 ──
/**
 * 확인 결과를 목록 · 상태에 넣는다(시험이 부른다). run 은 확인이 끝난 뒤 두 파일을 **다시 읽어** 이 함수로 넣는다 —
 * 확인에 몇 분 걸리는 동안 다른 세션 · 손으로 한 것(--snooze · --done · 새 항목)을 덮어쓰지 않게.
 * { results: [{ id, r }], added: 새로 찾은 취약점 항목, closed: [{ id, note }] } → { out: 알릴 줄[], regChanged }
 */
export function applyRun(reg, state, found, day) {
  const { results = [], added = [], closed = [] } = found;   // 매개변수에서 풀면 시험의 타입 검사가 빈 배열을 never[] 로 읽는다
  state.items ??= {};
  for (const { id, r } of results) {
    if (!reg.items.some((x) => x.id === id)) continue;   // 확인하는 사이 목록에서 지운 항목
    const st = (state.items[id] ??= {});
    if (r.ok && !r.incomplete) {
      st.lastChecked = day;
      st.summary = r.lines.join(" / ").slice(0, 400);
      st.data = r.data;
      delete st.lastError;
    } else st.lastError = `${day} ${r.err ?? r.incomplete}`;   // 확인 날을 적지 않는다 — 다음에 다시 본다
  }
  const out = [];
  let regChanged = false;
  for (const { unchecked, ...a } of added) {
    const old = reg.items.find((x) => x.id === a.id);
    if (!old) {
      reg.items.push({ ...a, status: "open" });
      out.push(`＋ 목록에 더함: ${a.id} — ${a.title}`);
    } else if (old.status === "done" && old.autoClosed) {
      // 저절로 끝낸 것(npm audit 에서 사라졌던 취약점)만 다시 연다 — 테드가 끝낸 것은 checkAudit 이 거른다
      Object.assign(old, { status: "open", reopened: day, title: a.title, why: a.why });
      delete old.closed;
      delete old.closedNote;
      delete old.autoClosed;
      out.push(`↺ 다시 나타나 다시 엶: ${a.id}`);
    } else continue;
    state.items[a.id] = unchecked ? {} : { lastChecked: day };   // 고친 판을 못 봤으면 확인 날 없이 — 바로 다시 본다
    regChanged = true;
  }
  for (const c of closed) {
    const it = reg.items.find((x) => x.id === c.id);
    if (it && it.status !== "done") {
      Object.assign(it, { status: "done", closed: day, closedNote: c.note, autoClosed: true });
      regChanged = true;
      out.push(`✓ 끝냄: ${c.id} — ${c.note}`);
    }
  }
  return { out, regChanged };
}

function run({ all }) {
  const reg = loadReg(), state = loadState(), ctx = makeCtx(), day = ctx.day;
  const open = reg.items.filter((it) => it.status !== "done");
  const due = open.filter((it) => all || isDue(it, state.items?.[it.id], day));
  const out = [`후속 확인 — ${day} · ${all ? "모두" : "기한 된 것"} ${due.length} / 열린 것 ${open.length}`, ""];
  const proposals = [], manual = [], results = [];
  for (const it of due) {
    const f = CHECKS[it.kind];
    if (!f) {
      manual.push(it);
      continue;
    }
    let r;
    try {
      r = f(it, ctx, reg, state.items?.[it.id]);
    } catch (e) {
      r = { ok: false, err: String(e?.message ?? e) };
    }
    results.push({ id: it.id, r });
    out.push(`■ ${it.title} [${it.id}]`);
    if (r.ok) {
      out.push(...r.lines.map((l) => `   ${l}`));
      if (r.incomplete) out.push(`   일부 확인 못 함 — ${r.incomplete} (다음에 다시)`);
      proposals.push(...r.propose.map((p) => `[${it.id}] ${p}`));
    } else out.push(`   확인 못 함 — ${r.err} (다음에 다시)`);
    out.push("");
  }
  if (manual.length) {
    out.push("■ 손으로 할 것 (한 뒤 --checked <id> · 끝나면 --done <id> · 미루면 --snooze <id> <일>)");
    for (const it of manual) out.push(`   ${it.kind === "ask" ? "테드에게 물을 것" : "Claude 가 조사"} · ${it.id} — ${it.title}${it.how ? `\n      ${it.how}` : ""}`);
    out.push("");
  }
  const freshReg = loadReg(), freshState = loadState();
  const done = applyRun(freshReg, freshState, { results, added: ctx.added, closed: ctx.closed }, day);
  out.push(...done.out);
  if (done.regChanged) {
    writeJson(REG, freshReg);
    out.push("(.claude/followups.json 이 바뀌었다 — 커밋할 때 함께)", "");
  }
  writeJson(STATE, freshState);
  out.push(proposals.length ? "제안할 것" : "제안할 것 — 없음", ...proposals.map((p, i) => `${i + 1}. ${p}`), "");
  const next = freshReg.items.filter((x) => x.status !== "done").map((x) => [x.id, nextDue(x, freshState.items[x.id])]).sort((p, q) => (p[1] < q[1] ? -1 : p[1] > q[1] ? 1 : 0));
  out.push(`다음 기한: ${next.slice(0, 6).map(([id, d]) => `${id} ${d}`).join(" · ")}`);
  return out.join("\n");
}

function list() {
  const reg = loadReg(), state = loadState(), day = ymd();
  const rows = reg.items.map((it) => {
    const st = state.items?.[it.id];
    const due = nextDue(it, st);
    const mark = it.status === "done" ? `끝남 ${it.closed ?? ""}` : due <= day ? "기한 됨" : `다음 ${due}`;
    const pad = " ".repeat(4);
    return [
      `${mark.padEnd(15)} ${it.id} (${it.kind}) — ${it.title}`,
      st?.summary ? `${pad}└ ${st.lastChecked ?? ""} ${st.summary}` : null,
      st?.lastError ? `${pad}└ 확인 못 함 ${st.lastError}` : null,
      st?.snoozeUntil && it.status !== "done" ? `${pad}└ ${st.snoozeUntil} 까지 미룸` : null,
    ].filter(Boolean).join("\n");
  });
  return [`후속 확인 목록 — ${day} (.claude/followups.json)`, ...rows].join("\n");
}

function mark(cmd, id, arg) {
  const reg = loadReg(), state = loadState(), day = ymd();
  const it = reg.items.find((x) => x.id === id);
  if (!it) throw new Error(`없는 항목: ${id ?? "(id 없음)"} — --list 로 확인`);
  state.items ??= {};
  const st = (state.items[id] ??= {});
  if (cmd === "--snooze") {
    const n = Number(arg);
    if (!Number.isFinite(n) || n <= 0) throw new Error("미룰 날 수를 적는다: --snooze <id> <일>");
    st.snoozeUntil = addDays(day, n);
    writeJson(STATE, state);
    return `${id} — ${st.snoozeUntil} 까지 미룸`;
  }
  delete st.lastError;   // 손으로 확인 · 끝냄 — 지난 "확인 못 함" 은 지운다
  if (cmd === "--checked" && !it.once) {
    st.lastChecked = day;
    if (arg) st.summary = arg;
    delete st.snoozeUntil;
    writeJson(STATE, state);
    return `${id} — 확인함, 다음 기한 ${nextDue(it, st)}`;
  }
  Object.assign(it, { status: "done", closed: day, ...(arg ? { closedNote: arg } : {}) });
  delete it.autoClosed;   // 테드가 끝낸 것 — npm audit 에 다시 나타나도 저절로 다시 열지 않는다
  st.lastChecked = day;
  delete st.snoozeUntil;
  writeJson(REG, reg);
  writeJson(STATE, state);
  return `${id} — 끝냄 (.claude/followups.json 이 바뀌었다 — 커밋할 때 함께)`;
}

function main(argv) {
  const [cmd, ...rest] = argv;
  if (cmd === "--hook") {
    // 훅은 어떤 경우에도 대화를 막지 않는다 — 읽지 못하면 조용히 끝낸다
    try {
      const text = hookText(readJson(REG), loadState(), ymd());
      if (text) process.stdout.write(`${text}\n`);
    } catch {
      /* 조용히 */
    }
    return;
  }
  if (cmd === "--list") return console.log(list());
  if (cmd === "--snooze" || cmd === "--checked" || cmd === "--done") return console.log(mark(cmd, rest[0], rest.slice(1).join(" ")));
  if (cmd && cmd !== "--all") throw new Error(`모르는 옵션: ${cmd} (--all · --list · --hook · --checked · --snooze · --done)`);
  console.log(run({ all: cmd === "--all" }));
}

// 바로 실행했을 때만(시험이 가져다 쓸 때는 아니다) — 드라이브 글자 대소문자 · 링크가 달라도 같게 보도록 실제 경로로 견준다
const isMain = () => {
  try {
    return !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (isMain()) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`후속 확인: ${e?.message ?? e}`);
    process.exit(1);
  }
}
