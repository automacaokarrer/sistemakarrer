import { useEffect, useState } from "react";
import { api } from "./api";

export const SLOW_AFTER_MINUTES = 20;

export function elapsedText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Cronômetro da geração e quantas gerações já saíram hoje. */
export function GenerationTimer({ startedAt, finishedAt, running, endpoint = "/api/contestation-claude" }: { endpoint?: string; startedAt: string | null | undefined; finishedAt?: string | null; running: boolean }) {
  const [now, setNow] = useState(() => Date.now());
  const [today, setToday] = useState<number | null>(null);
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  useEffect(() => {
    api<{ today?: number }>(endpoint).then((result) => setToday(typeof result?.today === "number" ? result.today : null)).catch(() => setToday(null));
  }, [startedAt, endpoint]);
  const start = startedAt ? Date.parse(startedAt) : NaN;
  const end = running ? now : finishedAt ? Date.parse(finishedAt) : NaN;
  const elapsed = Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
  return <div className="ct-timer">
    {elapsed !== null && <span className={running ? "ct-clock running" : "ct-clock"} role="timer">{running ? "Gerando há" : "Gerado em"} <b>{elapsedText(elapsed)}</b></span>}
    {today !== null && today > 0 && <span>{today} {today === 1 ? "geração" : "gerações"} sua(s) hoje</span>}
    {running && elapsed !== null && elapsed > SLOW_AFTER_MINUTES * 60_000 && <p role="alert" className="ct-slow">Está demorando mais que o normal. Abra <b>Acompanhar no Claude</b>: o limite do seu plano pode ter acabado ou a execução pode ter parado.</p>}
  </div>;
}
