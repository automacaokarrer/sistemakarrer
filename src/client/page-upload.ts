/** Prepara as páginas em ordem e envia várias ao mesmo tempo: o tempo de espera do servidor deixa de somar página a página. */
export const UPLOADS_AT_ONCE = 4;

export interface PageFailure { page: number; reason: string }

export async function sendPages<T>(total: number, prepare: (page: number) => Promise<T>, send: (page: number, prepared: T) => Promise<void>,
  onProgress: (done: number) => void, atOnce = UPLOADS_AT_ONCE): Promise<PageFailure[]> {
  const failed: PageFailure[] = [];
  const running = new Set<Promise<void>>();
  let done = 0;
  const fail = (page: number, reason: unknown) => { failed.push({ page, reason: reason instanceof Error ? reason.message : "falha" }); };
  for (let page = 1; page <= total; page += 1) {
    // Só prepara a próxima quando há vaga: não acumula imagens na memória.
    while (running.size >= atOnce) await Promise.race(running);
    let prepared: T;
    try { prepared = await prepare(page); } catch (reason) { fail(page, reason); onProgress(++done); continue; }
    const task: Promise<void> = send(page, prepared).catch((reason) => fail(page, reason)).finally(() => { running.delete(task); onProgress(++done); });
    running.add(task);
  }
  await Promise.all(running);
  return failed.sort((a, b) => a.page - b.page);
}
