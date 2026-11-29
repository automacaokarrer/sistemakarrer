import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function isoLabel(value: string): string { const [year, month, day] = value.split("-"); return `${day}/${month}/${year}`; }

export function formatCnj(value: string | null): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 20 ? `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16)}` : value ?? "Processo sem número";
}

export const PAGE_SIZE = 10;


/** Paginação de 10 em 10 (a lista do dia é cortada na tela; os perdidos vêm do servidor já por página). */
export function Pager({ page, total, onPage, size = PAGE_SIZE, compact }: { page: number; total: number; onPage: (page: number) => void; size?: number; compact?: boolean }) {
  const pages = Math.max(1, Math.ceil(total / size));
  if (total <= size) return null;
  const from = page * size + 1;
  const to = Math.min(total, (page + 1) * size);
  const numbers = Array.from({ length: pages }, (_, index) => index).filter((index) => index === 0 || index === pages - 1 || Math.abs(index - page) <= 1);
  return <nav className={`controladoria-pager${compact ? " compact" : ""}`} aria-label="Paginação">
    <span>{from}–{to} de {total}</span>
    <div>
      <button type="button" onClick={() => onPage(page - 1)} disabled={page === 0} aria-label="Página anterior"><ChevronLeft size={14} /></button>
      {numbers.map((index, position) => <span key={index} className="controladoria-pager-item">{position > 0 && index - numbers[position - 1] > 1 && <i>…</i>}<button type="button" className={index === page ? "active" : ""} aria-current={index === page ? "page" : undefined} onClick={() => onPage(index)}>{index + 1}</button></span>)}
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label="Próxima página"><ChevronRight size={14} /></button>
    </div>
  </nav>;
}


export interface DropdownOption { value: string; label: string; hint?: string; count?: number | string }

/** Menu suspenso elegante (no lugar do <select> nativo): rótulo, opções com descrição e contagem, teclado e fechamento ao clicar fora. */
export function Dropdown({ label, value, options, onChange, className = "" }: { label: string; value: string; options: DropdownOption[]; onChange: (value: string) => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(0);
  const selected = options.find((option) => option.value === value) ?? options[0];
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => { if (!rootRef.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);
  const choose = (next: string) => { onChange(next); setOpen(false); };
  const id = `dd-${label.replace(/\W+/g, "-").toLowerCase()}`;
  return <div ref={rootRef} className={`controladoria-dropdown ${className}`} onKeyDown={(event) => {
    if (event.key === "Escape") { setOpen(false); return; }
    if (!open && (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ")) { event.preventDefault(); setCursor(Math.max(0, options.findIndex((option) => option.value === value))); setOpen(true); return; }
    if (!open) return;
    if (event.key === "ArrowDown") { event.preventDefault(); setCursor((current) => Math.min(options.length - 1, current + 1)); }
    else if (event.key === "ArrowUp") { event.preventDefault(); setCursor((current) => Math.max(0, current - 1)); }
    else if (event.key === "Enter" || event.key === " ") { event.preventDefault(); choose(options[cursor]?.value ?? value); }
  }}>
    <span id={`${id}-label`} className="controladoria-dropdown-label">{label}</span>
    <button type="button" aria-haspopup="listbox" aria-expanded={open} aria-labelledby={`${id}-label ${id}-value`} onClick={() => { setCursor(Math.max(0, options.findIndex((option) => option.value === value))); setOpen((current) => !current); }}>
      <span id={`${id}-value`}>{selected?.label}</span><ChevronDown size={15} />
    </button>
    {open && <ul role="listbox" aria-labelledby={`${id}-label`} className="controladoria-dropdown-menu">
      {options.map((option, index) => <li key={option.value} role="option" aria-selected={option.value === value} className={`${option.value === value ? "selected" : ""}${index === cursor ? " cursor" : ""}`} onMouseEnter={() => setCursor(index)} onClick={() => choose(option.value)}>
        <span className="mark">{option.value === value ? <Check size={14} /> : null}</span>
        <span className="text"><strong>{option.label}</strong>{option.hint && <small>{option.hint}</small>}</span>
        {option.count !== undefined && <b>{option.count}</b>}
      </li>)}
    </ul>}
  </div>;
}
