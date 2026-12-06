"use client";

import { useRef, useState, type PointerEvent } from "react";

/**
 * 선 그래프 — 보험료 산출 창의 연도별 그래프와 산출 흐름의 조건별 보험료가 함께 쓴다(SVG, 라이브러리 없음).
 * 한 축(원), 선마다 색 + 끝 이름, 마우스를 올리면 십자선과 그 자리의 값. 값이 없는 자리(null)는 선을 끊는다.
 */
export const CHART_COLORS = ["#00b894", "#f47230", "#4A90C2", "#8b5cf6", "#e11d48", "#0f766e", "#ca8a04"];
export interface LineSeries { name: string; values: (number | null)[]; color?: string; dash?: boolean }
const wonText = (v: number) => `${Math.round(v).toLocaleString("ko-KR")}원`;

export default function LineChart({ title, label, xs, tip, series, dots, value = wonText }: {
  /** 그림 위 제목 · 화면 읽기용 이름 */
  title: string; label: string;
  /** 가로축 눈금 글자 · 툴팁 머리(자리마다) */
  xs: string[]; tip: (i: number) => string;
  series: LineSeries[];
  /** 점도 찍는다(자리가 적을 때) */
  dots?: boolean;
  value?: (v: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<SVGSVGElement>(null);
  const W = 760, H = 260, L = 64, R = 96, T = 14, B = 28;
  const color = (k: number) => series[k].color ?? CHART_COLORS[k % CHART_COLORS.length];
  const nums = series.flatMap((s) => s.values.filter((v): v is number => v !== null && Number.isFinite(v)));
  const max = Math.max(1, ...nums);
  const step = 10 ** Math.floor(Math.log10(max)), top = Math.ceil(max / step) * step;
  const x = (i: number) => (xs.length < 2 ? (L + W - R) / 2 : L + (i / (xs.length - 1)) * (W - L - R)), y = (v: number) => T + (1 - Math.max(0, v) / top) * (H - T - B);
  const ticks = Array.from({ length: 5 }, (_, k) => (top * k) / 4);
  const fmt = (v: number) => (v >= 1e8 ? `${+(v / 1e8).toFixed(2)}억` : v >= 1e4 ? `${Math.round(v / 1e4).toLocaleString("ko-KR")}만` : `${Math.round(v)}`);
  const move = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(xs.length < 2 ? 0 : Math.max(0, Math.min(xs.length - 1, Math.round(((px - L) / (W - L - R)) * (xs.length - 1)))));
  };
  /** 끊긴 자리마다 한 토막 */
  const runs = (vs: (number | null)[]) => vs.reduce<string[][]>((acc, v, i) => {
    if (v === null || !Number.isFinite(v)) { if (acc[acc.length - 1]?.length) acc.push([]); return acc; }
    acc[acc.length - 1].push(`${x(i)},${y(v)}`); return acc;
  }, [[]]).filter((r) => r.length);
  const lastOf = (vs: (number | null)[]) => { for (let i = vs.length - 1; i >= 0; i--) if (vs[i] !== null && Number.isFinite(vs[i])) return vs[i] as number; return undefined; };
  const ends = series.map((s) => lastOf(s.values));
  return (
    <figure className="calc-chart">
      <figcaption>{title}
        <span className="calc-legend">{series.map((s, k) => <span key={s.name}><svg width="18" height="8"><line x1="0" y1="4" x2="18" y2="4" stroke={color(k)} strokeWidth="2" strokeDasharray={s.dash ? "4 3" : undefined} /></svg>{s.name}</span>)}</span>
      </figcaption>
      <div className="calc-chart-box">
        <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onPointerMove={move} onPointerLeave={() => setHover(null)}>
          {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e5e7eb" /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="calc-axis">{fmt(v)}</text></g>)}
          {xs.map((t, i) => (i % Math.ceil(xs.length / 10) === 0 || i === xs.length - 1) && <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="calc-axis">{t}</text>)}
          {series.map((s, k) => (
            <g key={s.name}>
              {runs(s.values).map((pts, j) => <polyline key={j} fill="none" stroke={color(k)} strokeWidth="2" strokeLinejoin="round" strokeDasharray={s.dash ? "6 4" : undefined} points={pts.join(" ")} />)}
              {dots && s.values.map((v, i) => v !== null && Number.isFinite(v) && <circle key={i} cx={x(i)} cy={y(v)} r="3" fill={color(k)} />)}
              {ends[k] !== undefined && !ends.slice(0, k).some((o) => o !== undefined && Math.abs(y(o) - y(ends[k]!)) < 12) &&   /* 끝이 겹치면 앞의 이름만 — 범례가 있다 */
                <text x={W - R + 6} y={y(ends[k]!) + 4} className="calc-axis calc-end">{s.name}</text>}
            </g>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#94a3b8" />}
          {hover !== null && series.map((s, k) => { const v = s.values[hover]; return v !== null && v !== undefined && Number.isFinite(v) && <circle key={k} cx={x(hover)} cy={y(v)} r="4" fill={color(k)} stroke="#fff" strokeWidth="2" />; })}
        </svg>
        {hover !== null && (
          <div className="calc-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <small>{tip(hover)}</small>
            {series.map((s, k) => { const v = s.values[hover]; return <div key={k}><svg width="12" height="6"><line x1="0" y1="3" x2="12" y2="3" stroke={color(k)} strokeWidth="2" /></svg><b>{v === null || v === undefined || !Number.isFinite(v) ? "—" : value(v)}</b> {s.name}</div>; })}
          </div>
        )}
      </div>
    </figure>
  );
}
