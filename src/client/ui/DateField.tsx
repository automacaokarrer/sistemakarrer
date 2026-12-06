import { CalendarDays, ChevronLeft, ChevronRight, Clock3, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./date-field.css";

const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const WEEKDAYS = ["D", "S", "T", "Q", "Q", "S", "S"];
const WEEKDAY_NAMES = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

const pad = (value: number) => String(value).padStart(2, "0");
export const isoDate = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
/** Hoje no fuso de Manaus, que é o do escritório. */
export function todayManaus(): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Manaus", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  return parts;
}
function parseIso(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}
export function formatBr(value: string): string { const date = parseIso(value); return date ? `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}` : ""; }

export interface DateFieldProps {
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  required?: boolean;
  min?: string;
  max?: string;
  placeholder?: string;
  ariaLabel?: string;
  /** Atalhos abaixo do calendário (rótulo + deslocamento em dias a partir de hoje). */
  shortcuts?: Array<{ label: string; days: number }>;
}

/** Campo de data com calendário próprio (o seletor nativo do navegador não segue o tema). Entrega o valor como AAAA-MM-DD no formulário. */
export function DateField({ name, value: controlled, defaultValue = "", onChange, required, min, max, placeholder = "Escolher data", ariaLabel, shortcuts }: DateFieldProps) {
  const [inner, setInner] = useState(defaultValue);
  const value = controlled ?? inner;
  const [open, setOpen] = useState(false);
  const selected = parseIso(value);
  const [view, setView] = useState(() => { const base = selected ?? parseIso(todayManaus()) ?? new Date(); return { year: base.getFullYear(), month: base.getMonth() }; });
  const root = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const id = useId();
  const today = todayManaus();

  const set = useCallback((next: string) => { setInner(next); onChange?.(next); }, [onChange]);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent | TouchEvent) => { const target = event.target as Node; if (!root.current?.contains(target) && !popRef.current?.contains(target)) setOpen(false); };
    const reposition = () => {
      const rect = triggerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const width = 304; const height = 396;
      const left = Math.min(Math.max(8, rect.left), window.innerWidth - width - 8);
      const below = window.innerHeight - rect.bottom;
      const top = below >= height + 12 || rect.top < height + 12 ? Math.min(rect.bottom + 8, Math.max(8, window.innerHeight - height - 8)) : rect.top - height - 8;
      setPlace({ top, left });
    };
    reposition();
    window.addEventListener("resize", reposition); window.addEventListener("scroll", reposition, true);
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    document.addEventListener("mousedown", close); document.addEventListener("touchstart", close); document.addEventListener("keydown", key, true);
    return () => { window.removeEventListener("resize", reposition); window.removeEventListener("scroll", reposition, true); document.removeEventListener("mousedown", close); document.removeEventListener("touchstart", close); document.removeEventListener("keydown", key, true); };
  }, [open]);

  const cells = useMemo(() => {
    const first = new Date(view.year, view.month, 1);
    const start = new Date(view.year, view.month, 1 - first.getDay());
    return Array.from({ length: 42 }, (_, index) => { const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + index); return { iso: isoDate(date), day: date.getDate(), outside: date.getMonth() !== view.month }; });
  }, [view]);

  function move(delta: number) { setView((current) => { const date = new Date(current.year, current.month + delta, 1); return { year: date.getFullYear(), month: date.getMonth() }; }); }
  const blocked = (iso: string) => Boolean((min && iso < min) || (max && iso > max));
  function openPicker() { const base = selected ?? parseIso(today) ?? new Date(); setView({ year: base.getFullYear(), month: base.getMonth() }); setOpen((current) => !current); }
  function pick(iso: string) { if (blocked(iso)) return; set(iso); setOpen(false); }

  return <div className="df-root" ref={root}>
    {name && <input className="df-hidden" tabIndex={-1} aria-hidden="true" name={name} value={value} required={required} onChange={() => undefined} />}
    <button type="button" ref={triggerRef} className={`df-trigger${value ? " filled" : ""}${open ? " open" : ""}`} aria-haspopup="dialog" aria-expanded={open} aria-label={ariaLabel} onClick={openPicker}>
      <CalendarDays size={16} />
      <span>{selected ? <><strong>{formatBr(value)}</strong><em>{WEEKDAY_NAMES[selected.getDay()]}</em></> : placeholder}</span>
    </button>
    {open && createPortal(<div className="df-pop" ref={popRef} role="dialog" aria-label="Calendário" id={id} style={place ? { top: place.top, left: place.left } : { visibility: "hidden" }}>
      <header>
        <button type="button" className="df-nav" onClick={() => move(-1)} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
        <strong>{MONTHS[view.month]} <span>{view.year}</span></strong>
        <button type="button" className="df-nav" onClick={() => move(1)} aria-label="Próximo mês"><ChevronRight size={16} /></button>
      </header>
      <div className="df-week" aria-hidden="true">{WEEKDAYS.map((day, index) => <span key={index}>{day}</span>)}</div>
      <div className="df-grid" role="grid">{cells.map((cell) => <button key={cell.iso} type="button" role="gridcell" disabled={blocked(cell.iso)} aria-selected={cell.iso === value} aria-current={cell.iso === today ? "date" : undefined}
        className={`df-day${cell.outside ? " outside" : ""}${cell.iso === value ? " selected" : ""}${cell.iso === today ? " today" : ""}`} onClick={() => pick(cell.iso)}>{cell.day}</button>)}</div>
      <footer>
        {(shortcuts ?? [{ label: "Hoje", days: 0 }, { label: "Ontem", days: -1 }]).map((shortcut) => {
          const base = parseIso(today) ?? new Date();
          const target = isoDate(new Date(base.getFullYear(), base.getMonth(), base.getDate() + shortcut.days));
          return <button key={shortcut.label} type="button" className="df-chip" disabled={blocked(target)} onClick={() => pick(target)}>{shortcut.label}</button>;
        })}
        {!required && value && <button type="button" className="df-chip clear" onClick={() => { set(""); setOpen(false); }}><X size={12} /> Limpar</button>}
      </footer>
    </div>, document.body)}
  </div>;
}

export interface TimeFieldProps { value: string; onChange: (value: string) => void; ariaLabel?: string }

/** Hora em dois campos (HH e MM) com atalho para "agora": sem o seletor nativo do navegador. */
export function TimeField({ value, onChange, ariaLabel = "Hora" }: TimeFieldProps) {
  const [hour = "", minute = ""] = value.split(":");
  function clamp(raw: string, max: number): string { const digits = raw.replace(/\D/g, "").slice(0, 2); return digits === "" ? "" : pad(Math.min(Number(digits), max)); }
  function update(nextHour: string, nextMinute: string) { onChange(`${nextHour}:${nextMinute}`); }
  function nowManaus(): string { return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date()); }
  return <div className="tf-root" role="group" aria-label={ariaLabel}>
    <Clock3 size={16} />
    <input inputMode="numeric" maxLength={2} aria-label={`${ariaLabel}: horas`} value={hour} placeholder="HH" onChange={(event) => update(event.target.value.replace(/\D/g, "").slice(0, 2), minute)} onBlur={() => update(clamp(hour, 23) || "00", minute || "00")} />
    <b>:</b>
    <input inputMode="numeric" maxLength={2} aria-label={`${ariaLabel}: minutos`} value={minute} placeholder="MM" onChange={(event) => update(hour, event.target.value.replace(/\D/g, "").slice(0, 2))} onBlur={() => update(hour || "00", clamp(minute, 59) || "00")} />
    <button type="button" className="df-chip" onClick={() => onChange(nowManaus())}>Agora</button>
  </div>;
}

/** Data e hora juntas; entrega AAAA-MM-DDTHH:MM no formulário. */
export function DateTimeField({ name, defaultValue, required, max }: { name: string; defaultValue?: string; required?: boolean; max?: string }) {
  const initialDate = defaultValue?.slice(0, 10) ?? todayManaus();
  const initialTime = defaultValue?.slice(11, 16) ?? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date());
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState(initialTime);
  const full = date && /^\d{2}:\d{2}$/.test(time) ? `${date}T${time}` : "";
  return <div className="dtf-root">
    <input className="df-hidden" tabIndex={-1} aria-hidden="true" name={name} value={full} required={required} onChange={() => undefined} />
    <DateField value={date} onChange={setDate} required max={max} ariaLabel="Data" />
    <TimeField value={time} onChange={setTime} />
  </div>;
}
