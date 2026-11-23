import { getApiHubSecret } from "./api-hub-secrets";
import type { AppEnv } from "./types";

export const LEGACY_ZAPI_INSTANCE_REF = "env-default";

export interface ZApiChannel {
  instanceRef: string;
  label: string;
  name: string;
}

export function zapiChannelLabel(instanceRef: string, name?: string | null): string {
  if (instanceRef === LEGACY_ZAPI_INSTANCE_REF) return "Tráfego";
  if (name && /karrer/i.test(name)) return "Karrer";
  return name?.trim() || "Instância Z-API";
}

export async function listZApiChannels(env: AppEnv): Promise<ZApiChannel[]> {
  const rows = await env.DB.prepare(`SELECT id, name FROM api_hub_zapi_instances
    WHERE enabled = 1 ORDER BY is_default DESC, name COLLATE NOCASE`).all<{ id: string; name: string }>();
  const channels = rows.results.map((row) => ({ instanceRef: row.id, name: row.name, label: zapiChannelLabel(row.id, row.name) }));
  if (await getApiHubSecret(env, "ZAPI_INSTANCE_ID")) {
    channels.unshift({ instanceRef: LEGACY_ZAPI_INSTANCE_REF, name: "Instância principal", label: "Tráfego" });
  }
  return channels;
}

export async function isEnabledZApiChannel(env: AppEnv, instanceRef: string): Promise<boolean> {
  if (instanceRef === LEGACY_ZAPI_INSTANCE_REF) return Boolean(await getApiHubSecret(env, "ZAPI_INSTANCE_ID"));
  const row = await env.DB.prepare("SELECT id FROM api_hub_zapi_instances WHERE id = ?1 AND enabled = 1")
    .bind(instanceRef).first<{ id: string }>();
  return Boolean(row);
}
