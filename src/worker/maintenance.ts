import { audit } from "./repository";
import { HttpError, json, readJson } from "./http";
import type { AppEnv, SessionUser } from "./types";

const MAINTENANCE_ID = "default";

type MaintenanceRow = {
  active: number;
  updatedAt: string | null;
  updatedBy: string | null;
};

export interface MaintenanceState {
  active: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export async function getMaintenanceState(env: AppEnv): Promise<MaintenanceState> {
  const row = await env.DB.prepare(`
    SELECT active, updated_at AS updatedAt, updated_by AS updatedBy
    FROM maintenance_settings
    WHERE id = ?1
  `).bind(MAINTENANCE_ID).first<MaintenanceRow>();
  return {
    active: row?.active === 1,
    updatedAt: row?.updatedAt ?? null,
    updatedBy: row?.updatedBy ?? null,
  };
}

export async function isMaintenanceActive(env: AppEnv): Promise<boolean> {
  return (await getMaintenanceState(env)).active;
}

export async function getMaintenanceSettings(env: AppEnv): Promise<Response> {
  return json({ maintenance: await getMaintenanceState(env) });
}

export async function updateMaintenanceSettings(request: Request, env: AppEnv, actor: SessionUser): Promise<Response> {
  const input = await readJson<{ active?: unknown }>(request);
  if (typeof input.active !== "boolean") throw new HttpError("Informe se o modo de manutenção deve ficar ativo.", 422);
  const now = new Date().toISOString();
  await env.DB.prepare(`
    INSERT INTO maintenance_settings (id, active, updated_by, updated_at)
    VALUES (?1, ?2, ?3, ?4)
    ON CONFLICT(id) DO UPDATE SET active = excluded.active, updated_by = excluded.updated_by, updated_at = excluded.updated_at
  `).bind(MAINTENANCE_ID, Number(input.active), actor.id, now).run();
  await audit(env, actor, "maintenance.update", "system", MAINTENANCE_ID, { active: input.active });
  return json({ maintenance: await getMaintenanceState(env) });
}
