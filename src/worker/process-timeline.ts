import type { AppEnv } from "./types";

type TimelineSource = "internal" | "judicial" | "system";

export async function logProcessTimeline(
  env: AppEnv,
  processId: string,
  eventType: string,
  title: string,
  description: string | null,
  source: TimelineSource,
  userId: string | null,
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO process_timeline (id, process_id, event_type, title, description, source, happened_at, created_by)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(crypto.randomUUID(), processId, eventType, title, description, source, new Date().toISOString(), userId).run();
}

// Mantem tasks.process_id em dia quando uma intimacao ja vinculada a tarefas
// e associada (ou reassociada) a um processo depois que as tarefas ja existiam.
export async function propagateProcessToTasks(env: AppEnv, processId: string): Promise<void> {
  await env.DB.prepare(
    `UPDATE tasks SET process_id = ?1, updated_at = ?2
     WHERE process_id IS NULL AND id IN (
       SELECT pt.task_id FROM publication_tasks pt JOIN judicial_publications jp ON jp.id = pt.publication_id WHERE jp.process_id = ?1
     )`,
  ).bind(processId, new Date().toISOString()).run();
}

// Encaminhamentos jurídicos sem processo ficam vinculados assim que o cliente
// passa a ter um único processo ativo. Com mais de um processo, preservamos a
// ambiguidade para não colocar a tarefa no processo errado.
export async function propagateSoleProcessContactTasks(env: AppEnv, processId: string, contactId: string): Promise<void> {
  const count = await env.DB.prepare(`SELECT COUNT(DISTINCT lp.id) AS total
    FROM legal_processes lp JOIN process_parties pp ON pp.process_id = lp.id
    WHERE pp.contact_id = ?1 AND pp.role = 'client' AND lp.status = 'active'`).bind(contactId).first<{ total: number }>();
  if (Number(count?.total ?? 0) !== 1) return;
  await env.DB.prepare(`UPDATE tasks SET process_id = ?1, updated_at = ?2
    WHERE process_id IS NULL AND id IN (
      SELECT lr.task_id FROM legal_referrals lr
      WHERE lr.contact_id = ?3 AND lr.status = 'pending' AND lr.task_id IS NOT NULL
    )`).bind(processId, new Date().toISOString(), contactId).run();
}
