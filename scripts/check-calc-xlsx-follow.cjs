// node scripts/check-calc-xlsx-follow.cjs .xlcom/xl — Excel 이 쏟은 값(xl_*.tsv)을 엔진 기대값 · evalBook 값과 견준다 (차례는 check-calc-xlsx-follow.ps1 머리말)
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require("fs"), path = require("path");
const dir = process.argv[2];
const man = JSON.parse(fs.readFileSync(path.join(dir, "../manifest.json"), "utf8"));
const byCase = {};
for (const s of man) s.cases.forEach((c, i) => (byCase[`${s.id}#${i}`] = { s, c }));
const rel = (a, b) => Math.abs(a - b) / Math.max(1, Math.abs(b));
const rows = [];
for (const f of fs.readdirSync(dir).filter((x) => /^xl_\d+\.tsv$/.test(x)).sort()) {
  const L = fs.readFileSync(path.join(dir, f), "utf8").split(/\r?\n/);
  const cells = {}; let sheet = null, head = null, time = "", errs = {};
  for (const ln of L) {
    const p = ln.split("\t");
    if (p[0] === "#CASE") head = p; else if (p[0] === "#TIME") time = p.slice(1).join(" ");
    else if (p[0] === "#SHEET") { sheet = p[1]; cells[sheet] = {}; }
    else if (p[0] === "#ERRS") errs[p[1]] = Number(p[2]);
    else if (sheet && p.length >= 4) cells[sheet][`${p[0]},${p[1]}`] = p[2] === "N" ? Number(p[3]) : p[2] === "E" ? p[3] : String(p[3]);
  }
  const name = head[2], hit = byCase[name];
  const errTotal = Object.values(errs).reduce((a, b) => a + b, 0);
  if (!hit) { rows.push({ name, time, errs, errTotal, cells }); continue; }
  const { c } = hit;
  let maxAbs = 0, maxRel = 0, bad = [], evMax = 0, evDiff = [];
  for (const k of c.checks) {
    const x = cells[k.sheet]?.[`${k.r},${k.c}`];
    const xv = typeof x === "number" ? x : x === undefined ? 0 : NaN;   // 빈 칸 = 0
    if (!Number.isFinite(xv)) { bad.push(`${k.key}@${k.r},${k.c}=${x}`); continue; }
    const a = Math.abs(xv - k.want), r = rel(xv, k.want);
    if (a > maxAbs) maxAbs = a; if (r > maxRel) maxRel = r;
    if (r > 1e-9) bad.push(`${k.key}@${k.r},${k.c} 엑셀 ${xv} 엔진 ${k.want}`);
    const ev = Number(k.ev); const d = Math.abs(xv - ev);
    if (d > 0) { if (d > evMax) evMax = d; if (evDiff.length < 5 && rel(xv, ev) > 1e-12) evDiff.push(`${k.key}@${k.r},${k.c} 엑셀 ${xv} evalBook ${k.ev}`); }
  }
  // 10만원당 · 보험료 정확히 같은가
  const exact = c.checks.filter((k) => /·(G_10만|prem)$/.test(k.key)).map((k) => ({ k: k.key, x: cells[k.sheet]?.[`${k.r},${k.c}`], w: k.want }));
  const exactOk = exact.every((e) => e.x === e.w);
  // VBA 결과
  let vba = "—";
  const vs = cells["VBA 결과"];
  if (vs) {
    const get = (r, cc) => vs[`${r},${cc}`];
    const maxR = Math.max(...Object.keys(vs).map((k) => Number(k.split(",")[0])));
    let r = 1; while (r <= maxR && !(get(r, 1) === "계약 단위" || get(r, 1) === "예시")) r++;
    const sav = get(r, 1) === "예시";
    const out = []; let dN = 0, dPrem = 0, dYear = 0, same = 0, diffc = 0;
    c.vba.forEach((b, i) => {
      const rr = r + 1 + i;
      if (sav) { dN = Math.max(dN, rel(get(rr, 3), b.Nstar), rel(get(rr, 4), b.PVB), rel(get(rr, 5), b.P)); }
      else { dN = Math.max(dN, rel(get(rr, 6), b.Nstar), rel(get(rr, 7), b.PVB), rel(get(rr, 8), b.P)); dPrem = Math.max(dPrem, Math.abs(get(rr, 10) - b.per100k), Math.abs(get(rr, 11) - b.prem)); }
    });
    for (let q = r; q <= maxR; q++) { if (get(q, 6) === "같음") same++; if (get(q, 6) === "다름") diffc++; }
    // 해마다 — "<이름> - 해마다 (원)" 머리 다음 줄부터
    c.vba.forEach((b) => {
      let q = 1; while (q <= maxR && get(q, 1) !== `${b.name} - 해마다 (원)`) q++;
      if (q > maxR) { out.push(`${b.name} 해마다 없음`); return; }
      for (let t = 0; t <= b.n; t++) {
        const row = q + 2 + t;
        if (sav) { if (b.W) dYear = Math.max(dYear, Math.abs(get(row, 5) - Math.round(b.W[t] * b.mult))); }
        else { if (b.V) dYear = Math.max(dYear, Math.abs(get(row, 3) - Math.round(b.V[t] * b.mult))); if (b.W) dYear = Math.max(dYear, Math.abs(get(row, 4) - Math.round(b.W[t] * b.mult))); }
      }
    });
    vba = `N*·PVB·P 상대 ${dN.toExponential(1)} · 10만원당/보험료 ${dPrem} · 해마다(원) ${dYear} · 같음 ${same} 다름 ${diffc}${out.length ? " · " + out.join(";") : ""}`;
  }
  rows.push({ name, label: c.label, time, checks: c.checks.length, maxAbs, maxRel, bad: bad.slice(0, 4), nBad: bad.length, evMax, evDiff, errTotal, errs, exactOk, exact, vba });
}
for (const r of rows) {
  // 틀 밖 사례(#frame) — 결과 칸이 #DIV/0! 여야 한다
  if (!r.label) { console.log(r.name, r.time, "오류", r.errTotal, JSON.stringify(r.errs)); if (!r.errTotal) process.exitCode = 1; continue; }
  if (r.nBad || !r.exactOk || r.errTotal || / 다름 [1-9]/.test(r.vba)) process.exitCode = 1;
  console.log(`${r.name} ${r.label} | 칸 ${r.checks} | 엔진과 최대 절대 ${r.maxAbs.toExponential(2)} 상대 ${r.maxRel.toExponential(2)} | 어긋남 ${r.nBad} | 10만원당·보험료 같음 ${r.exactOk} | evalBook과 최대 ${r.evMax.toExponential(2)} | 오류 칸 ${r.errTotal} | ${r.time} | VBA ${r.vba}`);
  if (r.nBad) console.log("   ", r.bad.join(" / "));
  if (!r.exactOk) console.log("   ", JSON.stringify(r.exact));
  if (r.evDiff.length) console.log("    evalBook 차이:", r.evDiff.join(" / "));
  if (r.errTotal) console.log("    오류:", JSON.stringify(r.errs));
}
