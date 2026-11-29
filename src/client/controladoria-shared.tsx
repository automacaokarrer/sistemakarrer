import { ChevronLeft, ChevronRight } from "lucide-react";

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

