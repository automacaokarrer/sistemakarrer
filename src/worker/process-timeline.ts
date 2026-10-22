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
