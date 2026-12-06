/**
 * 엑셀 VBA 프로젝트(xl/vbaProject.bin)를 직접 쓴다 — [MS-OVBA] · [MS-CFB], 의존성 없이.
 *
 * 성능 캐시(컴파일된 코드)는 넣지 않는다 — `_VBA_PROJECT` 를 버전 0xFFFF 의 7바이트로 두면 엑셀이 열 때 소스에서 다시 컴파일한다.
 * 담는 것: 문서 모듈 ThisWorkbook · Sheet1 … (통합 문서의 codeName 과 같아야 한다) + 표준 모듈들.
 * 글자는 한국어 Windows 코드 페이지(CP949) — VBE 가 그 코드 페이지로 읽는다(PROJECTCODEPAGE 949).
 */

// ── 글자표 (CP949) ──────────────────────────────────────────────────────────
let CP949: Map<string, number> | undefined;
/** 한국어 Windows 의 코드 페이지 — 글자 → 2바이트(앞 × 256 + 뒤). 처음 한 번 TextDecoder 로 만든다 */
function cp949(): Map<string, number> {
  if (CP949) return CP949;
  const pairs: number[] = [];
  const buf: number[] = [];
  for (let a = 0x81; a <= 0xfe; a++) for (let b = 0x41; b <= 0xfe; b++) { pairs.push(a * 256 + b); buf.push(a, b, 0x0a); }
  const out = new TextDecoder("euc-kr").decode(new Uint8Array(buf)).split("\n");
  CP949 = new Map();
  pairs.forEach((p, i) => { const ch = out[i]; if (ch && ch.length === 1 && ch !== "�" && !CP949!.has(ch)) CP949!.set(ch, p); });
  return CP949;
}
const SWAP: Record<string, string> = { "—": "-", "–": "-", "−": "-", "‐": "-", "‑": "-", "═": "=", "’": "'", "‘": "'", "“": '"', "”": '"' };
/** CP949 에 없는 글자를 바꿔 쓴다 — 대시는 -, 아래첨자는 NFKC(₁ → 1), 그래도 없으면 ? */
export function cpSafe(s: string): string {
  const map = cp949();
  let out = "";
  for (const ch of s) {
    if (ch.charCodeAt(0) < 0x80 || map.has(ch)) { out += ch; continue; }
    if (SWAP[ch]) { out += SWAP[ch]; continue; }
    const k = ch.normalize("NFKC");
    out += [...k].every((x) => x.charCodeAt(0) < 0x80 || map.has(x)) ? k : "?";
  }
  return out;
}
/** 글 → CP949 바이트. VBE 의 [파일 가져오기]와 vbaProject.bin 의 소스가 이 코드 페이지다 */
export function vbaBytes(text: string): Uint8Array {
  const map = cp949();
  const out: number[] = [];
  for (const ch of text) {
    const c = ch.charCodeAt(0);
    if (c < 0x80) out.push(c);
    else { const p = map.get(ch); if (p === undefined) out.push(0x3f); else out.push(p >> 8, p & 0xff); }
  }
  return new Uint8Array(out);
}

// ── 압축 ([MS-OVBA] 2.4.1) ─────────────────────────────────────────────────
/** CompressedContainer — 4096바이트 덩이마다 LZ77(같은 덩이 안의 앞 글만 가리킨다) */
export function ovbaCompress(src: Uint8Array): Uint8Array {
  const out: number[] = [1];
  for (let start = 0; start < src.length || start === 0; start += 4096) {
    const end = Math.min(src.length, start + 4096);
    const body: number[] = [];
    const heads = new Map<number, number[]>();   // 3바이트 → 그 덩이 안의 자리들 (뒤에서부터 찾는다)
    const key = (p: number) => (src[p] << 16) | (src[p + 1] << 8) | src[p + 2];
    let p = start;
    while (p < end) {
      const flagAt = body.length;
      body.push(0);
      for (let bit = 0; bit < 8 && p < end; bit++) {
        const diff = p - start;
        let bits = 4;
        while ((1 << bits) < diff) bits++;
        const maxLen = (0xffff >> bits) + 3, maxOff = 1 << bits;
        let bestLen = 0, bestOff = 0;
        if (p + 2 < end) {
          const cands = heads.get(key(p)) ?? [];
          for (let k = cands.length - 1, tries = 0; k >= 0 && tries < 32; k--, tries++) {
            const q = cands[k], off = p - q;
            if (off > maxOff) break;
            let len = 0;
            while (len < maxLen && p + len < end && src[q + len] === src[p + len]) len++;
            if (len > bestLen) { bestLen = len; bestOff = off; if (len === maxLen) break; }
          }
        }
        const step = bestLen >= 3 ? bestLen : 1;
        if (bestLen >= 3) {
          const tok = ((bestOff - 1) << (16 - bits)) | (bestLen - 3);
          body.push(tok & 0xff, tok >> 8);
          body[flagAt] |= 1 << bit;
        } else body.push(src[p]);
        for (let j = 0; j < step; j++, p++) if (p + 2 < end) { const k3 = key(p); const a = heads.get(k3); if (a) a.push(p); else heads.set(k3, [p]); }
      }
    }
    if (body.length > 4096) {   // 압축이 오히려 크면 그대로 (4096바이트 덩이만 — 글은 늘 줄어든다)
      out.push(0xff, 0x3f);
      for (let j = start; j < start + 4096; j++) out.push(j < end ? src[j] : 0);
    } else {
      const head = 0xb000 | (body.length + 2 - 3);
      out.push(head & 0xff, head >> 8, ...body);
    }
    if (end >= src.length) break;
  }
  return new Uint8Array(out);
}

/** 풀기 — 시험에서 압축이 맞는지 본다 */
export function ovbaDecompress(c: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 1;
  while (i < c.length) {
    const head = c[i] | (c[i + 1] << 8), size = (head & 0x0fff) + 3, packed = head >> 15, chunkEnd = i + size;
    i += 2;
    const start = out.length;
    if (!packed) { for (let j = 0; j < 4096; j++) out.push(c[i + j]); i += 4096; continue; }
    while (i < chunkEnd) {
      const flags = c[i++];
      for (let bit = 0; bit < 8 && i < chunkEnd; bit++) {
        if (!(flags & (1 << bit))) { out.push(c[i++]); continue; }
        const tok = c[i] | (c[i + 1] << 8);
        i += 2;
        const diff = out.length - start;
        let bits = 4;
        while ((1 << bits) < diff) bits++;
        const len = (tok & (0xffff >> bits)) + 3, off = (tok >> (16 - bits)) + 1;
        for (let j = 0; j < len; j++) out.push(out[out.length - off]);
      }
    }
  }
  return new Uint8Array(out);
}

// ── 복합 파일 ([MS-CFB] 버전 3) ─────────────────────────────────────────────
interface Entry { name: string; type: 1 | 2 | 5; data?: Uint8Array; kids?: Entry[] }
const ENDCHAIN = 0xfffffffe, FREE = 0xffffffff, NOSTREAM = 0xffffffff;

/** 이름 차례 — 길이가 먼저, 그다음 대문자로 바꾼 글자 */
const cmpName = (a: string, b: string) => a.length - b.length || (a.toUpperCase() < b.toUpperCase() ? -1 : a.toUpperCase() > b.toUpperCase() ? 1 : 0);

export function writeCfb(root: Entry): Uint8Array {
  // 디렉터리 항목 차례: 깊이 우선. 형제는 이름 차례로 균형 잡힌 이진 나무(맨 아래 층은 빨강 — 레드블랙 규칙을 지킨다)
  const list: { e: Entry; left: number; right: number; child: number; red: boolean; start: number; size: number }[] = [];
  const add = (e: Entry) => { list.push({ e, left: NOSTREAM, right: NOSTREAM, child: NOSTREAM, red: false, start: ENDCHAIN, size: 0 }); return list.length - 1; };
  const walk = (e: Entry, at: number) => {
    const kids = [...(e.kids ?? [])].sort((a, b) => cmpName(a.name, b.name));
    const ids = kids.map(add);
    kids.forEach((k, j) => walk(k, ids[j]));
    const depthOf = (n: number): number => (n <= 0 ? 0 : 1 + depthOf(Math.max(Math.floor((n - 1) / 2), n - 1 - Math.floor((n - 1) / 2))));
    const maxDepth = depthOf(ids.length) - 1;
    const build = (lo: number, hi: number, depth: number): number => {
      if (lo > hi) return NOSTREAM;
      const mid = (lo + hi) >> 1, me = list[ids[mid]];
      me.left = build(lo, mid - 1, depth + 1);
      me.right = build(mid + 1, hi, depth + 1);
      me.red = depth > 0 && depth === maxDepth;
      return ids[mid];
    };
    list[at].child = build(0, ids.length - 1, 0);
  };
  walk(root, add(root));

  // 작은 스트림(4096 미만)은 미니 스트림(64바이트 칸)에
  const mini: number[] = [], miniFat: number[] = [];
  const big: { at: number; data: Uint8Array }[] = [];
  for (const x of list) {
    const d = x.e.data;
    if (x.e.type !== 2 || !d) continue;
    x.size = d.length;
    if (!d.length) continue;
    if (d.length < 4096) {
      const first = mini.length / 64, n = Math.ceil(d.length / 64);
      for (let j = 0; j < n; j++) miniFat.push(j === n - 1 ? ENDCHAIN : first + j + 1);
      mini.push(...d, ...new Array(n * 64 - d.length).fill(0));
      x.start = first;
    } else big.push({ at: list.indexOf(x), data: d });
  }
  const secs = (n: number) => Math.ceil(n / 512);
  const nMiniFat = secs(miniFat.length * 4), nDir = secs(list.length * 128), nMini = secs(mini.length);
  const nBig = big.reduce((a, b) => a + secs(b.data.length), 0);
  const rest = nMiniFat + nDir + nMini + nBig;
  let nFat = 1;
  while (nFat * 128 < nFat + rest) nFat++;
  if (nFat > 109) throw new Error("VBA 프로젝트가 너무 큽니다");

  const fat: number[] = new Array(nFat * 128).fill(FREE);
  for (let j = 0; j < nFat; j++) fat[j] = 0xfffffffd;   // FATSECT
  let next = nFat;
  const chain = (n: number) => { const first = next; for (let j = 0; j < n; j++) fat[next + j] = j === n - 1 ? ENDCHAIN : next + j + 1; next += n; return n ? first : ENDCHAIN; };
  const miniFatStart = chain(nMiniFat), dirStart = chain(nDir), miniStart = chain(nMini);
  list[0].start = nMini ? miniStart : ENDCHAIN;
  list[0].size = mini.length;
  for (const b of big) { list[b.at].start = chain(secs(b.data.length)); }

  const buf = new Uint8Array(512 * (1 + next));
  const dv = new DataView(buf.buffer);
  // 머리
  [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1].forEach((b, j) => (buf[j] = b));
  dv.setUint16(24, 0x3e, true); dv.setUint16(26, 3, true); dv.setUint16(28, 0xfffe, true);
  dv.setUint16(30, 9, true); dv.setUint16(32, 6, true);
  dv.setUint32(44, nFat, true); dv.setUint32(48, dirStart, true); dv.setUint32(56, 4096, true);
  dv.setUint32(60, nMiniFat ? miniFatStart : ENDCHAIN, true); dv.setUint32(64, nMiniFat, true);
  dv.setUint32(68, ENDCHAIN, true); dv.setUint32(72, 0, true);
  for (let j = 0; j < 109; j++) dv.setUint32(76 + j * 4, j < nFat ? j : FREE, true);
  const sec = (s: number) => 512 * (1 + s);
  fat.forEach((v, j) => dv.setUint32(sec(0) + j * 4, v, true));
  const mf = sec(miniFatStart === ENDCHAIN ? 0 : miniFatStart);
  if (nMiniFat) { for (let j = 0; j < nMiniFat * 128; j++) dv.setUint32(mf + j * 4, j < miniFat.length ? miniFat[j] : FREE, true); }
  // 디렉터리
  for (let j = 0; j < nDir * 4; j++) {
    const o = sec(dirStart) + j * 128, x = list[j];
    if (!x) { dv.setUint32(o + 68, NOSTREAM, true); dv.setUint32(o + 72, NOSTREAM, true); dv.setUint32(o + 76, NOSTREAM, true); continue; }
    const nm = x.e.name.slice(0, 31);
    for (let k = 0; k < nm.length; k++) dv.setUint16(o + k * 2, nm.charCodeAt(k), true);
    dv.setUint16(o + 64, (nm.length + 1) * 2, true);
    buf[o + 66] = x.e.type; buf[o + 67] = x.red ? 0 : 1;
    dv.setUint32(o + 68, x.left, true); dv.setUint32(o + 72, x.right, true); dv.setUint32(o + 76, x.child, true);
    dv.setUint32(o + 116, x.e.type === 1 ? 0 : x.start, true); dv.setUint32(o + 120, x.size, true);
  }
  if (nMini) buf.set(mini, sec(miniStart));
  for (const b of big) buf.set(b.data, sec(list[b.at].start));
  return buf;
}

// ── VBA 프로젝트 ────────────────────────────────────────────────────────────
export interface VbaModule { name: string; code: string }

const DOC_BASE = { book: "0{00020819-0000-0000-C000-000000000046}", sheet: "0{00020820-0000-0000-C000-000000000046}" };
const docSource = (name: string, base: string) => [
  `Attribute VB_Name = "${name}"`, `Attribute VB_Base = "${base}"`, `Attribute VB_GlobalNameSpace = False`, `Attribute VB_Creatable = False`,
  `Attribute VB_PredeclaredId = True`, `Attribute VB_Exposed = True`, `Attribute VB_TemplateDerived = False`, `Attribute VB_Customizable = True`, "",
].join("\r\n");

/** PROJECT 의 CMG · DPB · GC — [MS-OVBA] 2.4.3 데이터 암호화(보호 없음 · 암호 없음 · 보임). 씨앗은 고정해 같은 입력이면 같은 파일이 된다 */
function encryptHex(projectId: string, data: number[], seed = 0x5a): string {
  let key = 0;
  for (const ch of projectId) key = (key + ch.charCodeAt(0)) & 0xff;
  const plain = [...new Array((seed & 6) / 2).fill(seed), data.length & 0xff, (data.length >> 8) & 0xff, (data.length >> 16) & 0xff, data.length >>> 24, ...data];
  const enc = [seed, 2 ^ seed, key ^ seed];
  let prev = key;
  for (const b of plain) { enc.push((b ^ ((enc[enc.length - 2] + prev) & 0xff)) & 0xff); prev = b; }
  return enc.map((b) => b.toString(16).toUpperCase().padStart(2, "0")).join("");
}

/**
 * vbaProject.bin — 문서 모듈(ThisWorkbook · Sheet1..sheets) + 표준 모듈.
 * projectId 는 고정 GUID(같은 입력 → 같은 파일). 엑셀이 처음 열 때 다시 컴파일한다.
 */
export function vbaProject(modules: VbaModule[], sheets: number, projectId = "{6E1F2C43-4A90-4C2B-9E5D-1F3A56C0FFEE}"): Uint8Array {
  const docs = [{ name: "ThisWorkbook", code: docSource("ThisWorkbook", DOC_BASE.book), doc: true },
    ...Array.from({ length: sheets }, (_, i) => ({ name: `Sheet${i + 1}`, code: docSource(`Sheet${i + 1}`, DOC_BASE.sheet), doc: true }))];
  const all = [...docs, ...modules.map((m) => ({ ...m, doc: false }))];

  // dir 스트림 (압축 전)
  const d: number[] = [];
  const u16 = (v: number) => d.push(v & 0xff, (v >> 8) & 0xff);
  const u32 = (v: number) => d.push(v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >>> 24) & 0xff);
  const rec = (id: number, bytes: ArrayLike<number>) => { u16(id); u32(bytes.length); d.push(...Array.from(bytes)); };
  const uni = (s: string) => { const b: number[] = []; for (const ch of s) b.push(ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8); return b; };
  const mb = (s: string) => vbaBytes(s);
  rec(0x0001, [1, 0, 0, 0]);                        // PROJECTSYSKIND — Win32 (64비트 엑셀도 다시 컴파일한다)
  rec(0x0002, [0x09, 0x04, 0, 0]);                  // PROJECTLCID 0x409
  rec(0x0014, [0x09, 0x04, 0, 0]);                  // PROJECTLCIDINVOKE
  rec(0x0003, [949 & 0xff, 949 >> 8]);              // PROJECTCODEPAGE 949
  rec(0x0004, mb("VBAProject"));                    // PROJECTNAME
  rec(0x0005, []); rec(0x0040, []);                 // PROJECTDOCSTRING (+ 유니코드)
  rec(0x0006, []); rec(0x003d, []);                 // PROJECTHELPFILEPATH (둘)
  rec(0x0007, [0, 0, 0, 0]);                        // PROJECTHELPCONTEXT
  rec(0x0008, [0, 0, 0, 0]);                        // PROJECTLIBFLAGS
  u16(0x0009); u32(4); u32(1); u16(0);              // PROJECTVERSION — 크기 칸은 4 로 정해져 있고 뒤에 6바이트
  u16(0x000f); u32(2); u16(all.length);             // PROJECTMODULES
  u16(0x0013); u32(2); u16(0xffff);                 // PROJECTCOOKIE
  for (const m of all) {
    rec(0x0019, mb(m.name)); rec(0x0047, uni(m.name));
    rec(0x001a, mb(m.name)); rec(0x0032, uni(m.name));
    rec(0x001c, []); rec(0x0048, []);
    rec(0x0031, [0, 0, 0, 0]);                      // MODULEOFFSET — 성능 캐시 없음, 소스가 0 부터
    rec(0x001e, [0, 0, 0, 0]);
    rec(0x002c, [0xff, 0xff]);
    rec(m.doc ? 0x0022 : 0x0021, []);               // 문서·클래스 / 표준
    rec(0x002b, []);                                // 모듈 끝
  }
  rec(0x0010, []);                                  // dir 끝

  const crlf = (s: string) => s.replace(/\r?\n/g, "\r\n");
  const project = [
    `ID="${projectId}"`,
    ...docs.map((m) => `Document=${m.name}/&H00000000`),
    ...modules.map((m) => `Module=${m.name}`),
    `Name="VBAProject"`, `HelpContextID="0"`, `VersionCompatible32="393222000"`,
    `CMG="${encryptHex(projectId, [0, 0, 0, 0])}"`, `DPB="${encryptHex(projectId, [0])}"`, `GC="${encryptHex(projectId, [0xff])}"`,
    "", `[Host Extender Info]`, `&H00000001={3832D640-CF90-11CF-8E43-00A0C911005A};VBE;&H00000000`,
    "", `[Workspace]`, ...all.map((m) => `${m.name}=0, 0, 0, 0, C`), "",
  ].join("\r\n");
  const wm: number[] = [];
  for (const m of all) { wm.push(...mb(m.name), 0, ...uni(m.name), 0, 0); }
  wm.push(0, 0);

  return writeCfb({
    name: "Root Entry", type: 5, kids: [
      { name: "PROJECT", type: 2, data: vbaBytes(project) },
      { name: "PROJECTwm", type: 2, data: new Uint8Array(wm) },
      { name: "VBA", type: 1, kids: [
        { name: "_VBA_PROJECT", type: 2, data: new Uint8Array([0xcc, 0x61, 0xff, 0xff, 0x00, 0x00, 0x00]) },
        { name: "dir", type: 2, data: ovbaCompress(new Uint8Array(d)) },
        ...all.map((m) => ({ name: m.name, type: 2 as const, data: ovbaCompress(vbaBytes(crlf(m.code))) })),
      ] },
    ],
  });
}
