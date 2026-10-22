import type { AppEnv } from "./types";

export const processTypeValues = ["civil", "labor", "criminal", "social_security", "family", "consumer", "tax", "administrative", "other"] as const;
export type ProcessTypeValue = typeof processTypeValues[number];

export function processTypeValue(value: unknown): ProcessTypeValue | null {
  return typeof value === "string" && (processTypeValues as readonly string[]).includes(value) ? value as ProcessTypeValue : null;
}

export function processTypeDetailsJson(value: unknown): string | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key, item]) => typeof key === "string" && key.length <= 60 && typeof item === "string" && item.trim())
    .slice(0, 20);
  if (!entries.length) return null;
  const clean = Object.fromEntries(entries.map(([key, item]) => [key, String(item).trim().slice(0, 500)]));
  const json = JSON.stringify(clean);
  return json.length > 4000 ? null : json;
}

export function parseProcessTypeDetails(json: unknown): Record<string, string> | null {
  if (typeof json !== "string" || !json) return null;
  try {
    const value = JSON.parse(json);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, string> : null;
  } catch {
    return null;
  }
}

export function cpfDigits(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, "");
  return digits.length === 11 ? digits : null;
}

export async function matchContactIdByDocument(env: AppEnv, document: string | null): Promise<string | null> {
  const digits = cpfDigits(document);
  if (!digits) return null;
  const contact = await env.DB.prepare("SELECT id FROM contacts WHERE cpf = ?1").bind(digits).first<{ id: string }>();
  return contact?.id ?? null;
}

export async function linkOrphanPartiesToContact(env: AppEnv, contactId: string, cpf: string | null): Promise<number> {
  const digits = cpfDigits(cpf);
  if (!digits) return 0;
  const result = await env.DB.prepare(
    `UPDATE process_parties SET contact_id = ?1
     WHERE role = 'client' AND contact_id IS NULL AND document IS NOT NULL
       AND REPLACE(REPLACE(REPLACE(document, '.', ''), '-', ''), ' ', '') = ?2`,
  ).bind(contactId, digits).run();
  return result.meta.changes ?? 0;
}
