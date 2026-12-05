/** Recuperação noturna dos dados dos processos (DataJud + DJEN) e reclassificação. Cada etapa falha sozinha, sem derrubar as outras. */
import { backfillProcessHistory, sweepDjen } from "./process-history";
import { refreshDiagnoses } from "./process-diagnosis-store";
import type { AppEnv } from "./types";

export async function runNightRecovery(env: AppEnv): Promise<void> {
  const failed = (reason: unknown) => ({ error: reason instanceof Error ? reason.message : "erro" });
  const history = await backfillProcessHistory(env).catch(failed);
  const djen = await sweepDjen(env, { limit: 60, budgetMs: 240_000 }).catch(failed);
  const diagnosis = await refreshDiagnoses(env, { limit: 240, before: new Date(Date.now() - 12 * 3_600_000).toISOString() }).catch(failed);
  console.log(JSON.stringify({ event: "controladoria.night", history, djen, diagnosis }));
}
