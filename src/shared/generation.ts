/** Em que etapa a geração está, só com o que o sistema de fato viu acontecer. */
export interface GenerationProgress { files: Record<string, number>; current: string | null; lastAt: string | null }
export type GenerationStage = "queued" | "reading" | "writing" | "done" | "silent";
export interface GenerationState { stage: GenerationStage; pagesRead: number; pagesTotal: number; current: string | null; lastAt: string | null }

const SILENT_AFTER = 3 * 60_000;
/** Parou de pedir páginas há esse tempo: já passou para a redação, mesmo sem ter lido tudo. */
const WRITING_AFTER = 90_000;

export function generationState(input: { requestedAt: string | null; pieceAt: string | null; progress: GenerationProgress | null; pagesTotal: number; now?: number }): GenerationState | null {
  const { requestedAt, pieceAt, progress, pagesTotal } = input;
  if (!requestedAt) return null;
  const now = input.now ?? Date.now();
  const pagesRead = Math.min(pagesTotal, Object.values(progress?.files ?? {}).reduce((sum, pages) => sum + pages, 0));
  const base = { pagesRead, pagesTotal, current: progress?.current ?? null, lastAt: progress?.lastAt ?? null };
  if (pieceAt && pieceAt >= requestedAt) return { ...base, stage: "done" };
  if (!progress?.lastAt) return { ...base, stage: now - Date.parse(requestedAt) > SILENT_AFTER ? "silent" : "queued" };
  const idle = now - Date.parse(progress.lastAt);
  if (pagesRead >= pagesTotal || idle > WRITING_AFTER) return { ...base, stage: "writing" };
  return { ...base, stage: "reading" };
}
