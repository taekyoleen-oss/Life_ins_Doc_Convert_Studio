// 후속 확인(scripts/followups.mjs) — 판 범위 · 고친 판 · before · 기한 · 훅 글 · 목록 모양
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  KINDS, addDays, applyRun, blockInfo, checkAudit, checkBefore, checkPin, daysBetween, firstFixed, hookText, inRange, isDue, nextDue, parseBefore, parseNpmJson, readBefore,
} from "../scripts/followups.mjs";

const ROOT = path.resolve(__dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "followups.mjs");
// .mjs 의 반환 모양은 갈래마다 달라(합집합으로 추론) 시험에서는 느슨하게 받는다
type Res = { ok: boolean; err?: string; lines?: string[]; propose?: string[]; data?: Record<string, unknown>; incomplete?: string };
const res = (x: unknown) => x as Res;
type Item = Record<string, unknown>;
type State = { items: Record<string, Record<string, unknown>> };

describe("판 범위 (npm audit 의 range)", () => {
  it("하이픈 범위는 양끝을 넣는다", () => {
    expect(inRange("7.0.6", "7.0.0 - 7.1.0")).toBe(true);
    expect(inRange("7.1.0", "7.0.0 - 7.1.0")).toBe(true);
    expect(inRange("7.1.1", "7.0.0 - 7.1.0")).toBe(false);
    expect(inRange("6.0.5", "7.0.0 - 7.1.0")).toBe(false);
  });
  it("비교 · 여럿 · ||", () => {
    expect(inRange("7.0.4", "<7.0.5")).toBe(true);
    expect(inRange("7.0.5", "<7.0.5")).toBe(false);
    expect(inRange("7.0.4", ">=7.0.0 <7.0.5")).toBe(true);
    expect(inRange("7.0.1", ">= 7.0.0 < 7.0.5")).toBe(true);
    const r = "<6.0.6 || >=7.0.0 <7.0.5";
    expect([inRange("6.0.5", r), inRange("6.0.6", r), inRange("7.0.3", r), inRange("7.0.5", r)]).toEqual([true, false, true, false]);
  });
  it("짧은 판 · * · 미리보기 판", () => {
    expect([inRange("6.9.9", "<7"), inRange("7.0.0", "<7")]).toEqual([true, false]);
    expect([inRange("7.1.9", "<=7.1"), inRange("7.2.0", "<=7.1")]).toEqual([true, false]);
    expect([inRange("8.0.0", ">7"), inRange("7.9.9", ">7")]).toEqual([true, false]);
    expect(inRange("1.2.3", "*")).toBe(true);
    expect(inRange("7.0.0-beta.1", "*")).toBe(false);
  });
  it("범위 끝의 미리보기 판 — X.Y.Z-pre 는 X.Y.Z 바로 아래 (semver 와 같게)", () => {
    // "7.0.0 - 7.1.1-rc.0" 이면 7.1.1 정식 판은 범위 밖이다 — 예전에는 범위 끝을 읽지 못해 고친 판을 놓쳤다
    expect([inRange("7.1.0", "7.0.0 - 7.1.1-rc.0"), inRange("7.1.1", "7.0.0 - 7.1.1-rc.0")]).toEqual([true, false]);
    expect([inRange("7.1.0", "<=7.1.1-rc.0"), inRange("7.1.1", "<=7.1.1-rc.0"), inRange("7.1.1", "<7.1.1-rc.0")]).toEqual([true, false, false]);
    expect([inRange("7.1.1", ">=7.1.1-rc.0"), inRange("7.1.1", ">7.1.1-rc.0"), inRange("7.1.0", ">7.1.1-rc.0")]).toEqual([true, true, false]);
    expect([inRange("7.1.1", "=7.1.1-rc.0"), inRange("7.1.1", "7.1.1-rc.0")]).toEqual([false, false]);
  });
});

describe("고친 판 · before", () => {
  const versions = ["7.0.0", "7.0.1", "7.0.2", "7.0.3", "7.0.4", "7.0.5", "7.0.6", "7.1.0", "7.1.1-rc.0", "7.1.1", "7.1.2"];
  it("설치한 판보다 높고 범위 밖인 가장 낮은 정식 판", () => {
    expect(firstFixed("7.0.6", versions, "7.0.0 - 7.1.0")).toBe("7.1.1");
    expect(firstFixed("7.0.6", versions, ">=7.0.0")).toBeNull();
    expect(firstFixed("next", versions, "*")).toBeNull();
  });
  it("npm config get before 의 글을 읽는다", () => {
    expect(parseBefore("Mon Nov 02 2026 09:00:00 GMT+0900 (대한민국 표준시)")?.toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect(parseBefore("2026-11-02T00:00:00.000Z")?.toISOString()).toBe("2026-11-02T00:00:00.000Z");
    expect([parseBefore("null"), parseBefore(""), parseBefore(undefined), parseBefore("아님")]).toEqual([null, null, null, null]);
  });
  it("npm 이 시간 초과로 끝나면 '설정이 없다' 고 하지 않는다", () => {
    // 바쁜 PC 에서 npm 시작에만 58초가 걸린 날(2026-12-09) — 읽지 못한 것을 "막는 날짜 없음" 으로 적으면 14일 동안 틀린 결과가 남는다
    expect(() => readBefore({ err: "시간 초과(300초)" })).toThrow(/읽지 못함/);
    expect(readBefore({ out: "null\n" })).toBeNull();
    expect(readBefore({ out: "2026-11-02T00:00:00.000Z\n" })?.toISOString()).toBe("2026-11-02T00:00:00.000Z");
  });
  it("공개 시각이 before 뒤면 막힌다", () => {
    const before = parseBefore("2026-11-02T00:00:00.000Z");
    expect(blockInfo("2026-11-28T23:09:49.985Z", before).blocked).toBe(true);
    expect(blockInfo("2024-11-18T13:59:52.129Z", before).blocked).toBe(false);
    expect(blockInfo("2026-11-28T23:09:49.985Z", null).blocked).toBe(false);
    expect(blockInfo(undefined, before)).toEqual({ fixedDate: null, blocked: false, unblockFrom: null });
    const b = blockInfo("2026-11-28T23:09:49.985Z", before);
    expect(daysBetween(b.fixedDate!, b.unblockFrom!)).toBe(1);
  });
});

describe("npm 의 JSON 출력", () => {
  it("오류 덩이 · 빈 출력은 결과로 읽지 않는다", () => {
    // --json 이면 npm 은 실패도 0 이 아닌 종료 코드와 함께 { error } 로 쓴다 — 빈 결과로 읽으면 "취약점 없음" 이 된다
    expect(parseNpmJson('{"error":{}}')).toEqual({ err: "npm 오류(내용 없음)" });
    expect(parseNpmJson('{"error":{"code":"E404","summary":"없음"}}')).toEqual({ err: "E404 없음" });
    expect(parseNpmJson("").err).toMatch(/JSON 아님/);
    expect(parseNpmJson("npm warn …").err).toMatch(/JSON 아님/);
    expect(parseNpmJson("{}")).toEqual({ json: {} });   // npm outdated 에 새 판이 없을 때
    expect(parseNpmJson('{"a":1}')).toEqual({ json: { a: 1 } });
  });
});

describe("기한", () => {
  const item = { id: "a", title: "가", kind: "npm-audit", added: "2026-12-09", everyDays: 7 };
  it("날짜 계산", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(daysBetween("2026-11-02", "2026-12-09")).toBe(37);
  });
  it("확인한 적 없으면 더한 날 · after · 마지막 확인 + 주기 · 미룸 · 끝남", () => {
    expect(nextDue(item, undefined)).toBe("2026-12-09");
    expect(nextDue({ ...item, after: "2026-12-23" }, undefined)).toBe("2026-12-23");
    expect(nextDue(item, { lastChecked: "2026-12-09" })).toBe("2026-12-16");
    expect(nextDue({ ...item, after: "2026-12-23" }, { lastChecked: "2026-12-09" })).toBe("2026-12-23");
    expect(nextDue(item, { lastChecked: "2026-12-09", snoozeUntil: "2026-12-30" })).toBe("2026-12-30");
    expect(nextDue({ id: "b", added: "2026-12-09" }, { lastChecked: "2026-12-09" })).toBe("2027-01-08");   // 주기가 없으면 30일
    expect(nextDue({ ...item, status: "done" }, undefined)).toBeNull();
  });
  it("다시 열기 · 같은 id 로 새로 더하기 전의 확인 날은 보지 않는다 — 미룸은 본다", () => {
    const fresh = { ...item, added: "2026-12-10" };
    expect(nextDue(fresh, { lastChecked: "2026-12-01" })).toBe("2026-12-10");
    expect(nextDue(fresh, { lastChecked: "2026-12-10" })).toBe("2026-12-17");
    expect(nextDue(fresh, { lastChecked: "2026-12-01", snoozeUntil: "2026-12-30" })).toBe("2026-12-30");   // --snooze 는 확인 날을 건드리지 않는다
    const reopened = { ...item, reopened: "2026-12-12" };
    expect(nextDue(reopened, { lastChecked: "2026-12-09" })).toBe("2026-12-12");
    expect(isDue(reopened, { lastChecked: "2026-12-09" }, "2026-12-12")).toBe(true);
  });
  it("기한이 된 것만", () => {
    expect(isDue(item, { lastChecked: "2026-12-09" }, "2026-12-15")).toBe(false);
    expect(isDue(item, { lastChecked: "2026-12-09" }, "2026-12-16")).toBe(true);
    expect(isDue({ ...item, status: "done" }, undefined, "2099-01-01")).toBe(false);
  });
});

describe("확인 결과 넣기 (applyRun — run 이 두 파일을 다시 읽은 뒤 부른다)", () => {
  const day = "2026-12-10";
  const ok = (): Res => ({ ok: true, lines: ["좋음"], propose: [], data: { n: 1 } });
  const base = () => ({
    items: [
      { id: "a", title: "가", kind: "npm-audit", added: "2026-12-09", everyDays: 7, why: "w" },
      { id: "b", title: "나", kind: "ask", added: "2026-12-09", why: "w", how: "h" },
    ] as Item[],
  });
  const audit = (p: string, extra: Item = {}) => ({ id: `audit-${p}`, title: `${p} 새`, kind: "npm-audit", added: day, auto: true, check: { package: p }, everyDays: 7, why: "새 까닭", propose: "p", ...extra });

  it("확인한 항목만 고친다 — 그사이 다른 곳에서 한 미룸 · 다른 항목은 그대로", () => {
    const state: State = { items: { a: { lastChecked: "2026-12-01", snoozeUntil: "2026-12-30" }, b: { lastChecked: "2026-12-09", summary: "손으로" } } };
    applyRun(base(), state, { results: [{ id: "a", r: ok() }] }, day);
    expect(state.items.a).toEqual({ lastChecked: day, snoozeUntil: "2026-12-30", summary: "좋음", data: { n: 1 } });
    expect(state.items.b).toEqual({ lastChecked: "2026-12-09", summary: "손으로" });
  });
  it("일부만 확인했거나 못 했으면 확인 날을 적지 않는다 — 다음에 다시 본다", () => {
    const reg = base(), state: State = { items: { a: { lastChecked: "2026-12-01" } } };
    applyRun(reg, state, { results: [{ id: "a", r: { ...ok(), incomplete: "x: E404" } }] }, day);
    expect(state.items.a).toEqual({ lastChecked: "2026-12-01", lastError: `${day} x: E404` });
    applyRun(reg, state, { results: [{ id: "a", r: { ok: false, err: "시간 초과" } }] }, day);
    expect(state.items.a.lastError).toBe(`${day} 시간 초과`);
    applyRun(reg, state, { results: [{ id: "a", r: ok() }] }, day);
    expect(state.items.a).not.toHaveProperty("lastError");
  });
  it("확인하는 사이 목록에서 지운 항목은 상태를 만들지 않는다", () => {
    const state: State = { items: {} };
    applyRun(base(), state, { results: [{ id: "gone", r: ok() }] }, day);
    expect(state.items).toEqual({});
  });
  it("새 취약점은 더하고 · 저절로 끝낸 것만 다시 열고(제목 · 까닭 · 상태를 새로) · 테드가 끝낸 것은 그대로", () => {
    const reg = {
      items: [
        { id: "audit-x", title: "x 옛", kind: "npm-audit", added: "2026-11-01", why: "옛", check: { package: "x" }, status: "done", closed: "2026-11-20", closedNote: "npm audit 에서 사라짐", autoClosed: true },
        { id: "audit-y", title: "y", kind: "npm-audit", added: "2026-11-01", why: "w", check: { package: "y" }, status: "done", closed: "2026-11-20" },
      ] as Item[],
    };
    const state: State = { items: { "audit-x": { lastChecked: "2026-11-20", snoozeUntil: "2027-01-01" } } };
    const r = applyRun(reg, state, { added: [audit("x"), audit("y"), audit("z", { unchecked: true })] }, day);
    expect(r.regChanged).toBe(true);
    const [x, y, z] = ["audit-x", "audit-y", "audit-z"].map((id) => reg.items.find((i) => i.id === id));
    expect(x).toMatchObject({ status: "open", reopened: day, title: "x 새", why: "새 까닭" });
    for (const k of ["closed", "closedNote", "autoClosed"]) expect(x).not.toHaveProperty(k);
    expect(state.items["audit-x"]).toEqual({ lastChecked: day });
    expect(y).toMatchObject({ status: "done", title: "y" });
    expect(z).toMatchObject({ status: "open", title: "z 새" });
    expect(z).not.toHaveProperty("unchecked");
    expect(state.items["audit-z"]).toEqual({});   // 고친 판을 못 봤다 — 확인 날 없이, 바로 다시 본다
    expect(r.out).toEqual(["↺ 다시 나타나 다시 엶: audit-x", "＋ 목록에 더함: audit-z — z 새"]);
  });
  it("사라진 취약점은 '저절로 끝냄' 표시와 함께 끝낸다", () => {
    const reg = base();
    const r = applyRun(reg, { items: {} }, { closed: [{ id: "a", note: "npm audit 에서 사라짐" }] }, day);
    expect(reg.items[0]).toMatchObject({ status: "done", closed: day, closedNote: "npm audit 에서 사라짐", autoClosed: true });
    expect(r.regChanged).toBe(true);
  });
});

describe("취약점 · before 확인 (가짜 npm)", () => {
  const vuln = (fix: unknown = true) => ({ name: "x", severity: "high", prod: false, own: true, nodes: ["node_modules/x"], range: "<2.0.0", effects: [], urls: ["https://example.invalid/adv"], fix });
  const ctx = (o: Record<string, unknown> = {}) => ({
    day: "2026-12-10",
    before: () => new Date("2026-11-02T00:00:00Z"),
    audit: () => ({ vulns: [vuln()], all: { high: 1 }, prod: {} }),
    view: () => ({ versions: ["1.0.0", "2.0.0"], time: { "2.0.0": "2026-11-28T12:00:00Z" }, latest: "2.0.0" }),   // 고친 판이 before 뒤
    lock: () => ({ packages: { "node_modules/x": { version: "1.0.0" } } }),
    added: [] as Item[],
    closed: [] as Item[],
    ...o,
  });
  const text = (r: Res) => [...(r.lines ?? []), ...(r.propose ?? [])].join("\n");
  const own = { id: "audit-x", kind: "npm-audit", check: { package: "x" } };

  it("고친 판이 before 에 막히면 — 옮기면 보인다고만 하고, 들어오는지는 옮긴 뒤 npm audit 으로", () => {
    const r = res(checkAudit(own, ctx(), { items: [own] }));
    expect(r).toMatchObject({ ok: true, data: { fixedIn: "2.0.0", blocked: true } });
    expect(r.incomplete).toBeUndefined();
    expect(r.lines?.[0]).toContain("고친 판 2.0.0(2026-11-28 공개)이 before 2026-11-02 뒤라 막힘");
    expect(r.lines?.[0]).toContain("npm audit fix 로 고칠 수 있다(이 판단은 before 를 보지 않는다");
    expect(r.propose?.[0]).toContain("옮긴 뒤 npm audit 으로 다시 본다");
  });
  it("fixAvailable 이 새 메이저를 요구하면 audit fix 를 권하지 않는다", () => {
    const c = ctx({
      audit: () => ({ vulns: [vuln({ name: "parent", version: "3.0.0", isSemVerMajor: true })], all: {}, prod: {} }),
      view: () => ({ versions: ["1.0.0", "2.0.0"], time: { "2.0.0": "2026-10-01T12:00:00Z" }, latest: "2.0.0" }),   // before 앞 — 막히지 않음
    });
    const r = res(checkAudit(own, c, { items: [own] }));
    expect(text(r)).toContain("npm audit fix 만으로는 안 됨 — parent@3.0.0 로 올려야(새 메이저 — 테드가 정한다)");
    expect(text(r)).toContain("npm audit fix --force 는 쓰지 않는다");
    expect(text(r)).not.toContain("`npm audit fix --legacy-peer-deps`");
  });
  it("판을 못 보면 '일부 확인 못 함' — 고친 판 없음으로 읽지 않는다", () => {
    const r = res(checkAudit(own, ctx({ view: () => ({ err: "E404 없음" }) }), { items: [own] }));
    expect(r.ok).toBe(true);
    expect(r.incomplete).toMatch(/E404/);
    const lockless = res(checkAudit(own, ctx({ lock: () => ({}) }), { items: [own] }));
    expect(lockless.incomplete).toMatch(/설치 판 확인 못 함/);
  });
  it("사라진 취약점은 끝낼 목록에", () => {
    const c = ctx({ audit: () => ({ vulns: [], all: {}, prod: {} }) });
    const r = res(checkAudit(own, c, { items: [own] }));
    expect(r.data).toEqual({ gone: true });
    expect(c.closed).toEqual([{ id: "audit-x", note: "npm audit 에서 사라짐" }]);
  });
  it("전체 확인 — 따로 둔 항목 · 테드가 끝낸 항목은 더하지 않고, 저절로 끝낸 것 · 새 것만 더한다", () => {
    const general = { id: "npm-audit", kind: "npm-audit" };
    const withItem = (extra: Item | null) => {
      const c = ctx();
      const r = res(checkAudit(general, c, { items: [general, ...(extra ? [{ ...own, ...extra }] : [])] }));
      return { r, added: c.added };
    };
    expect(withItem({}).r.lines?.join("\n")).toContain("x high — 따로 둔 항목(audit-x)에서 본다");
    expect(withItem({}).added).toEqual([]);
    const human = withItem({ status: "done" });
    expect(human.r.lines?.join("\n")).toContain("테드가 끝낸 항목(audit-x)이라 다시 열지 않는다");
    expect(human.added).toEqual([]);
    expect(withItem({ status: "done", autoClosed: true }).added).toMatchObject([{ id: "audit-x", check: { package: "x" } }]);
    const fresh = withItem(null);
    expect(fresh.added).toMatchObject([{ id: "audit-x", kind: "npm-audit" }]);
    expect(fresh.added[0]).not.toHaveProperty("unchecked");
    const c = ctx({ view: () => ({ err: "E404" }) });
    const r = res(checkAudit(general, c, { items: [general] }));
    expect(r.incomplete).toMatch(/x: E404/);
    expect(c.added[0]).toMatchObject({ id: "audit-x", unchecked: true });
  });
  it("before — 막힌 고친 판을 세고, 못 본 것은 '막힌 것 없음' 으로 읽지 않는다", () => {
    const item = { id: "npm-before", kind: "npm-before", check: { maxAgeDays: 30 } };
    const r = res(checkBefore(item, ctx()));
    expect(r.incomplete).toBeUndefined();
    expect(r.data).toMatchObject({ before: "2026-11-02", blocked: ["x"] });
    expect(text(r)).toContain("막힌 고친 판: x 2.0.0 (2026-11-28 공개)");
    expect(text(r)).toContain("2026-11-29 이후로 옮기면 막힌 고친 판 1건이 보이게 된다");
    expect(res(checkBefore(item, ctx({ view: () => ({ err: "E404" }) }))).incomplete).toMatch(/막힌 고친 판 확인 못 함 — x: E404/);
    expect(res(checkBefore(item, ctx({ audit: () => ({ err: "npm audit: 시간 초과(600초)" }) }))).incomplete).toMatch(/시간 초과/);
  });
});

describe("SessionStart 훅 글", () => {
  const reg = {
    items: [
      { id: "auto", title: "자동", kind: "npm-audit", added: "2026-12-09", everyDays: 7 },
      { id: "ask1", title: "물을 것", kind: "ask", added: "2026-12-09", after: "2026-12-16", once: true },
      { id: "old", title: "끝남", kind: "ask", added: "2026-01-01", status: "done" },
    ],
  };
  it("기한이 된 것이 없으면 아무것도 쓰지 않는다", () => {
    expect(hookText(reg, { items: { auto: { lastChecked: "2026-12-09" } } }, "2026-12-10")).toBe("");
    expect(hookText(null, null, "2026-12-10")).toBe("");
  });
  it("기한이 된 것만 짧게 · 누가 할지", () => {
    const t = hookText(reg, { items: { auto: { lastChecked: "2026-12-09" } } }, "2026-12-16");
    expect(t.split("\n")[0]).toBe("[후속 확인] 기한이 된 항목 2건 (2026-12-16 · 목록 .claude/followups.json · studio-followups 스킬)");
    expect(t).toContain("- auto · 자동 (마지막 확인 2026-12-09)");
    expect(t).toContain("- ask1 · 물을 것 (아직 확인 안 함) → 테드에게 물을 것");
    expect(t).not.toContain("old");
    expect(t).toContain("업데이트·설치는 테드가 정한 뒤에");
  });
});

describe("글자로 적어 둔 판 (pin)", () => {
  const vitest = JSON.parse(readFileSync(path.join(ROOT, "node_modules", "vitest", "package.json"), "utf8")).version;
  const file = (text: string) => {
    const f = path.join(mkdtempSync(path.join(os.tmpdir(), "fu-")), "a.ts");
    writeFileSync(f, text);
    return f;
  };
  const pin = (f: string) => checkPin({ check: { file: f, pattern: "vitest@(\\d+\\.\\d+\\.\\d+)/", package: "vitest" } }, {});
  it("설치한 판과 같으면 제안 없음 · 다르면 바꿀 판 · 못 찾으면 알린다", () => {
    expect(pin(file(`"https://cdn/vitest@${vitest}/x.css"`))).toMatchObject({ ok: true, propose: [] });
    expect(pin(file(`"https://cdn/vitest@0.0.1/x.css"`))).toMatchObject({ ok: true, propose: [expect.stringContaining(`vitest 0.0.1 → ${vitest}`)] });
    expect(pin(file("주소 없음")).ok).toBe(false);
  });
});

describe("목록 (.claude/followups.json)", () => {
  const reg = JSON.parse(readFileSync(path.join(ROOT, ".claude", "followups.json"), "utf8"));
  const day = /^\d{4}-\d{2}-\d{2}$/;
  it("항목마다 id 는 하나뿐 · 종류 · 날짜 · 까닭", () => {
    const ids = reg.items.map((x: { id: string }) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const it of reg.items) {
      expect(KINDS, it.id).toContain(it.kind);
      expect(it.title && it.why, it.id).toBeTruthy();
      expect(it.added, it.id).toMatch(day);
      if (it.after) expect(it.after, it.id).toMatch(day);
      if (it.kind === "ask" || it.kind === "claude") expect(it.how, `${it.id} — 손으로 할 것은 how 가 있어야`).toBeTruthy();
      if (it.kind === "npm-audit" && it.check?.package) expect(it.id, it.id).toBe(`audit-${it.check.package}`);
    }
  });
  it("pin 항목의 식이 지금 파일에서 판을 찾는다 (주소 모양을 바꾸면 목록도 고친다)", () => {
    for (const it of reg.items.filter((x: { kind: string; status?: string }) => x.kind === "pin" && x.status !== "done")) {
      const text = readFileSync(path.join(ROOT, it.check.file), "utf8");
      expect(new RegExp(it.check.pattern).exec(text)?.[1], it.id).toMatch(/^\d+\.\d+\.\d+$/);
    }
  });
  // node 를 두 번 띄운다 — 이 PC 는 node 가 뜨는 데만 2초쯤 걸리고, OneDrive 동기화로 CPU 가 바쁘면 30초를 넘긴 날도 있다
  it("명령으로 읽는다 (--list · --hook 은 네트워크 · 쓰기 없음)", { timeout: 120000 }, () => {
    const list = execFileSync(process.execPath, [SCRIPT, "--list"], { cwd: ROOT, encoding: "utf8" });
    for (const it of reg.items) expect(list).toContain(it.id);
    execFileSync(process.execPath, [SCRIPT, "--hook"], { cwd: ROOT, encoding: "utf8" });   // 0 으로 끝나야 한다
  });
});
