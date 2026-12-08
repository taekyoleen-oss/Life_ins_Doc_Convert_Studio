"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * 작은 ? 표시 — 마우스를 올리면 짧은 설명(`tip`), 누르면 자세한 설명(`children`)이 뜬다.
 * 화면을 단순하게 두고 설명은 필요할 때만 보이게 한다(사용자 요청 2026-12-08).
 * 바깥을 누르거나 Esc 로 닫는다.
 */
export function Hint({ tip, children, label = "설명", align = "left", wide }: { tip: string; children?: ReactNode; label?: string; align?: "left" | "right"; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e.type === "keydown" ? (e as KeyboardEvent).key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close); document.addEventListener("keydown", close);
    return () => { document.removeEventListener("pointerdown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  return (
    <span ref={box} className="hint" onClick={(e) => e.stopPropagation()}>
      <button type="button" className="hint-q" aria-label={`${label} — ${tip}`} aria-expanded={open} data-tip={open ? undefined : tip}
        onClick={() => setOpen((v) => !v)}>?</button>
      {open && (
        <span role="note" className={`hint-pop hint-${align} ${wide ? "hint-wide" : ""}`}>
          <b>{tip}</b>
          {children && <span className="hint-more">{children}</span>}
        </span>
      )}
    </span>
  );
}
