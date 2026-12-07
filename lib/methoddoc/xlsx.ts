import { zipStore } from "./docx";

/**
 * 엑셀 파일(.xlsx · .xlsm) 을 직접 쓴다 — 의존성 없이. docx.ts 와 같은 ZIP 쓰개를 쓴다.
 *
 * 값 칸은 수로, 식 칸은 `<f>` 로 넣는다(계산 값을 같이 넣지 않으므로 엑셀이 열 때 다시 계산한다).
 * 글자는 sharedStrings 없이 칸 안에 그대로 둔다(inlineStr) — 파일이 조금 커지지만 만들기가 단순하다.
 * 칸 꾸밈(st — 머리 · 띠 · 이름 · 결과)·메모(notes)·VBA(vba — vba-project.ts 가 만든 vbaProject.bin)를 함께 쓸 수 있다.
 */

/** 칸 꾸밈 — title 제목 · head 표 머리(색) · sub 묶음 머리 · key 항목 이름 · box 값 · name 엑셀 이름 · res 결과 · note 설명 */
export type XStyle = "title" | "head" | "sub" | "key" | "box" | "name" | "res" | "note" | "stale";
export type XCell = number | string | null
  | { f: string; fmt?: number; st?: XStyle }
  | { v: number; fmt?: number; st?: XStyle }
  | { s: string; st?: XStyle };
export interface XSheet {
  name: string;
  /** 줄 → 칸. 빈 칸은 null */
  rows: XCell[][];
  /** 열 너비 (엑셀 글자 수) */
  widths?: number[];
  /** 얼려 둘 줄·열 수 */
  freeze?: { rows: number; cols: number };
  /** 칸 메모 — 첫 줄은 굵게 */
  notes?: { ref: string; text: string }[];
  /** 시트 탭 색 (RRGGBB) */
  tab?: string;
}
/**
 * 통합 문서에 두는 이름 — 수식에서 x_age · v_disc 처럼 쓴다.
 * local 에 장 번호(0부터)를 주면 그 장에서만 쓰는 이름이다 — 장마다 n·m·보장금액이 다르므로 대부분 이쪽이다.
 */
export interface XName { name: string; sheet: string; ref: string; local?: number }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
const enc = (s: string) => new TextEncoder().encode(s);
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>`;
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** 0 → A, 25 → Z, 26 → AA */
export function colLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
export const cellRef = (col: number, row: number) => `${colLetter(col)}${row}`;
/** "AA2" → [열 26, 줄 1] (0부터) */
const parseRef = (ref: string): [number, number] => {
  const m = /^([A-Z]+)(\d+)$/.exec(ref)!;
  const c = [...m[1]].reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  return [c, Number(m[2]) - 1];
};

/** 숫자 서식 — 0 일반 · 1 정수 · 2 소수 둘 · 3 소수 여섯 · 4 천단위 정수 · 5 백분율 */
const FORMATS = ["General", "0", "#,##0.00", "0.00000000", "#,##0", "0.000%"];
/** 꾸밈 → [글꼴, 채우기, 테두리, 가운데] — 색은 tkLeen Sky Blue #4A90C2 를 머리에 */
const STYLES: Record<XStyle, [number, number, number, boolean]> = {
  title: [3, 0, 0, false], head: [2, 2, 1, true], sub: [1, 3, 1, false], key: [0, 4, 1, false],
  box: [0, 0, 1, false], name: [4, 0, 1, false], res: [1, 5, 1, false], note: [5, 0, 0, false],
  // 값으로 남은 칸(계약을 바꾸면 따라오지 않는 칸) — 기울인 회색 글자 · 회색 바탕
  stale: [5, 6, 1, false],
};
const STYLE_KEYS = Object.keys(STYLES) as XStyle[];
const styleId = (st: XStyle | undefined, fmt = 0) => (st ? STYLE_KEYS.indexOf(st) + 1 : 0) * FORMATS.length + fmt;

function stylesXml(): string {
  const font = (b: boolean, color: string, sz = 11, name = "맑은 고딕", i = false) =>
    `<font>${b ? "<b/>" : ""}${i ? "<i/>" : ""}<sz val="${sz}"/><color rgb="FF${color}"/><name val="${name}"/></font>`;
  const fonts = [font(false, "000000"), font(true, "000000"), font(true, "FFFFFF"), font(true, "1F3A56", 14), font(false, "1F5F99", 10, "Consolas"), font(false, "5B6B7A", 10, "맑은 고딕", true)];
  const solid = (c: string) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`;
  const fills = [`<fill><patternFill patternType="none"/></fill>`, `<fill><patternFill patternType="gray125"/></fill>`, solid("4A90C2"), solid("DCEAF5"), solid("F3F7FB"), solid("FFF2CC"), solid("EDEDED")];
  const line = (s: string) => `<${s} style="thin"><color rgb="FFBFD0E0"/></${s}>`;
  const borders = [`<border><left/><right/><top/><bottom/><diagonal/></border>`, `<border>${line("left")}${line("right")}${line("top")}${line("bottom")}<diagonal/></border>`];
  const xfs: string[] = [];
  for (const st of [undefined, ...STYLE_KEYS]) for (let f = 0; f < FORMATS.length; f++) {
    const [fo, fi, bo, center] = st ? STYLES[st] : [0, 0, 0, false];
    xfs.push(`<xf numFmtId="${f === 0 ? 0 : 163 + f}" fontId="${fo}" fillId="${fi}" borderId="${bo}" applyNumberFormat="1"${st ? ` applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"${center ? ` horizontal="center" wrapText="1"` : ""}/></xf>` : "/>"}`);
  }
  return XML + `<styleSheet xmlns="${MAIN}">`
    + `<numFmts count="${FORMATS.length - 1}">${FORMATS.slice(1).map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`).join("")}</numFmts>`
    + `<fonts count="${fonts.length}">${fonts.join("")}</fonts><fills count="${fills.length}">${fills.join("")}</fills>`
    + `<borders count="${borders.length}">${borders.join("")}</borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="${xfs.length}">${xfs.join("")}</cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
}

function sheetXml(s: XSheet, code: string | undefined): string {
  const rows = s.rows.map((cells, r) => {
    const row = r + 1;
    const out = cells.map((c, i) => {
      if (c === null || c === undefined || c === "") return "";
      const ref = cellRef(i, row);
      if (typeof c === "number") return Number.isFinite(c) ? `<c r="${ref}"><v>${c}</v></c>` : "";
      if (typeof c === "string") return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`;
      const id = styleId(c.st, "fmt" in c ? c.fmt : 0);
      const style = id ? ` s="${id}"` : "";
      if ("s" in c) return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(c.s)}</t></is></c>`;
      if ("f" in c) return `<c r="${ref}"${style}><f>${esc(c.f)}</f></c>`;
      return Number.isFinite(c.v) ? `<c r="${ref}"${style}><v>${c.v}</v></c>` : "";
    }).join("");
    return out ? `<row r="${row}">${out}</row>` : "";
  }).join("");
  const pr = code || s.tab ? `<sheetPr${code ? ` codeName="${code}"` : ""}>${s.tab ? `<tabColor rgb="FF${s.tab}"/>` : ""}</sheetPr>` : "";
  const cols = s.widths?.length
    ? `<cols>${s.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` : "";
  const pane = s.freeze
    ? `<sheetViews><sheetView workbookViewId="0"><pane xSplit="${s.freeze.cols}" ySplit="${s.freeze.rows}" topLeftCell="${cellRef(s.freeze.cols, s.freeze.rows + 1)}" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>`
    : "";
  return XML + `<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${pr}${pane}${cols}<sheetData>${rows}</sheetData>${s.notes?.length ? `<legacyDrawing r:id="rIdV"/>` : ""}</worksheet>`;
}

/** 메모 — comments.xml(글) + vmlDrawing(상자). 상자 크기는 줄 수에 맞춘다 */
function noteParts(s: XSheet, k: number): [string, Uint8Array][] {
  const notes = s.notes!;
  const run = (t: string, b: boolean) => `<r><rPr>${b ? "<b/>" : ""}<sz val="9"/><rFont val="맑은 고딕"/></rPr><t xml:space="preserve">${esc(t)}</t></r>`;
  const comments = XML + `<comments xmlns="${MAIN}"><authors><author>LifeCalc</author></authors><commentList>`
    + notes.map((n) => {
      const [head, ...rest] = n.text.split("\n");
      return `<comment ref="${n.ref}" authorId="0"><text>${run(head + (rest.length ? "\n" : ""), true)}${rest.length ? run(rest.join("\n"), false) : ""}</text></comment>`;
    }).join("") + `</commentList></comments>`;
  const shapes = notes.map((n, j) => {
    const [c, r] = parseRef(n.ref);
    const lines = n.text.split("\n").reduce((a, l) => a + Math.max(1, Math.ceil(l.length / 42)), 0);
    return `<v:shape id="_x0000_s${1024 * k + j + 1}" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:2pt;width:300pt;height:${Math.min(400, 14 + lines * 12)}pt;z-index:${j + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">`
      + `<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>`
      + `<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${c + 1}, 15, ${r}, 2, ${c + 6}, 15, ${r + Math.min(28, 2 + lines)}, 16</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${r}</x:Row><x:Column>${c}</x:Column></x:ClientData></v:shape>`;
  }).join("");
  const vml = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">`
    + `<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${k}"/></o:shapelayout>`
    + `<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shapes}</xml>`;
  const rels = XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rIdC" Type="${REL}/comments" Target="../comments${k}.xml"/>`
    + `<Relationship Id="rIdV" Type="${REL}/vmlDrawing" Target="../drawings/vmlDrawing${k}.vml"/></Relationships>`;
  return [[`xl/comments${k}.xml`, enc(comments)], [`xl/drawings/vmlDrawing${k}.vml`, enc(vml)], [`xl/worksheets/_rels/sheet${k}.xml.rels`, enc(rels)]];
}

/**
 * 통합 문서 쓰기. vba(vbaProject.bin)를 주면 매크로 통합 문서(.xlsm)가 된다 —
 * 그때 문서 모듈 이름은 ThisWorkbook · Sheet1 … (vba-project.ts 의 문서 모듈과 같아야 한다).
 */
export function writeXlsx(sheets: XSheet[], names: XName[] = [], opts: { vba?: Uint8Array } = {}): Uint8Array {
  const vba = opts.vba;
  const rels = sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `<Relationship Id="rIdS" Type="${REL}/styles" Target="styles.xml"/>`
    + (vba ? `<Relationship Id="rIdB" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/>` : "");
  const defined = names.length
    ? `<definedNames>${names.map((n) => `<definedName name="${esc(n.name)}"${n.local === undefined ? "" : ` localSheetId="${n.local}"`}>'${esc(n.sheet)}'!${n.ref}</definedName>`).join("")}</definedNames>` : "";
  const workbook = XML + `<workbook xmlns="${MAIN}" xmlns:r="${REL}">${vba ? `<workbookPr codeName="ThisWorkbook"/>` : ""}`
    + `<sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>${defined}`
    + `<calcPr fullCalcOnLoad="1"/></workbook>`;
  const noted = sheets.map((s, i) => (s.notes?.length ? i + 1 : 0)).filter(Boolean);
  const files: [string, Uint8Array][] = [
    ["[Content_Types].xml", enc(XML + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
      + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
      + `<Default Extension="xml" ContentType="application/xml"/>`
      + (noted.length ? `<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>` : "")
      + (vba ? `<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>` : "")
      + `<Override PartName="/xl/workbook.xml" ContentType="${vba ? "application/vnd.ms-excel.sheet.macroEnabled.main+xml" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"}"/>`
      + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
      + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
      + noted.map((k) => `<Override PartName="/xl/comments${k}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>`).join("")
      + `</Types>`)],
    ["_rels/.rels", enc(XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
      + `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`)],
    ["xl/workbook.xml", enc(workbook)],
    ["xl/_rels/workbook.xml.rels", enc(XML + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`)],
    ["xl/styles.xml", enc(stylesXml())],
    ...sheets.map((s, i): [string, Uint8Array] => [`xl/worksheets/sheet${i + 1}.xml`, enc(sheetXml(s, vba ? `Sheet${i + 1}` : undefined))]),
    ...noted.flatMap((k) => noteParts(sheets[k - 1], k)),
    ...(vba ? [["xl/vbaProject.bin", vba] as [string, Uint8Array]] : []),
  ];
  return zipStore(files);
}

/** 엑셀 시트 이름에 못 쓰는 글자를 빼고 31자로 자른다 */
export const sheetName = (s: string, fallback = "시트") =>
  (s.replace(/[[\]:*?/\\]/g, " ").trim() || fallback).slice(0, 31);
