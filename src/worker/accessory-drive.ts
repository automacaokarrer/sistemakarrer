// Arquivamento automático dos documentos da Assessoria no Google Drive da Karrer.
// Estrutura: [pasta raiz do CRM] / <Assessoria> / <AAAA-MM - Mês> / <Cliente> / arquivos.
// O cliente vem do campo "parte_nome" extraído do documento; sem ele, vai para "Sem identificação".
// O original continua no R2 (fonte da validação); o Drive é a cópia de arquivo da equipe.

import { findOrCreateDriveFolder, driveRootFolderId, moveDriveFileToFolder, uploadBytesToDriveFolder } from "./drive";
import type { AppEnv } from "./types";

/** O original sumiu do R2 (envio órfão já limpo): não adianta tentar de novo a cada hora. */
const MISSING_FILE_ERROR = "Arquivo ausente no armazenamento.";

const UNLINKED_GRACE_MS = 3 * 60 * 1000;
const STALE_CLAIM_MS = 10 * 60 * 1000;
const MONTHS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
export const UNIDENTIFIED_CLIENT_FOLDER = "Sem identificação";

type PendingFile = {
  id: string;
  submissionId: string;
  storageKey: string;
  originalName: string;
  mimeType: string;
  createdAt: string;
  companyId: string | null;
  contactId: string | null;
  companyName: string | null;
  contactName: string | null;
  clientName: string | null;
};

export function monthFolderName(isoDate: string): string {
  // Mês/ano no fuso de Manaus (UTC-4, sem horário de verão), para não virar o mês 4h antes da meia-noite local.
  const local = new Date(new Date(isoDate).getTime() - 4 * 60 * 60 * 1000);
  const month = local.getUTCMonth();
  return `${local.getUTCFullYear()}-${String(month + 1).padStart(2, "0")} - ${MONTHS[month]}`;
}

export function folderLabel(value: string | null | undefined, fallback: string): string {
  const cleaned = (value ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return cleaned || fallback;
}

async function cachedFolder(env: AppEnv, key: string, parentId: string | undefined, name: string): Promise<string> {
  const hit = await env.DB.prepare("SELECT folder_id AS folderId FROM accessory_drive_folders WHERE path_key = ?1").bind(key).first<{ folderId: string }>();
  if (hit) return hit.folderId;
  const folderId = await findOrCreateDriveFolder(env, parentId, name);
  await env.DB.prepare("INSERT OR IGNORE INTO accessory_drive_folders (path_key, folder_id) VALUES (?1, ?2)").bind(key, folderId).run();
  const stored = await env.DB.prepare("SELECT folder_id AS folderId FROM accessory_drive_folders WHERE path_key = ?1").bind(key).first<{ folderId: string }>();
  return stored?.folderId ?? folderId;
}

async function recordDriveEvent(env: AppEnv, submissionId: string, status: "success" | "error", detail: string): Promise<void> {
  try {
    await env.DB.prepare(`INSERT INTO api_hub_events (id, source, event_type, instance_ref, status, detail)
      VALUES (?1, 'accessory', 'accessory.drive', ?2, ?3, ?4)`).bind(crypto.randomUUID(), submissionId, status, detail.slice(0, 500)).run();
  } catch {
    // Monitor opcional.
  }
}

async function claimFile(env: AppEnv, fileId: string): Promise<boolean> {
  const now = new Date().toISOString();
  const staleBefore = new Date(Date.now() - STALE_CLAIM_MS).toISOString();
  const result = await env.DB.prepare(`UPDATE accessory_submission_files
    SET drive_sync_status = 'syncing', drive_sync_error = NULL, updated_at = ?1
    WHERE id = ?2 AND drive_file_id IS NULL
      AND (drive_sync_status IS NULL OR drive_sync_status = 'failed' OR (drive_sync_status = 'syncing' AND updated_at < ?3))`)
    .bind(now, fileId, staleBefore).run();
  return Number(result.meta?.changes ?? 0) > 0;
}

/** Envia ao Drive os arquivos pendentes (de uma submission ou de todas). Nunca lança: falha vira status 'failed' e é repetida na próxima execução. */
export async function syncAccessoryFilesToDrive(env: AppEnv, submissionId?: string): Promise<{ synced: number; failed: number; skipped: number }> {
  const summary = { synced: 0, failed: 0, skipped: 0 };
  let rootId: string | undefined;
  try {
    rootId = await driveRootFolderId(env);
  } catch {
    return summary; // Drive não configurado: o documento segue seguro no R2.
  }
  const query = `SELECT f.id, f.submission_id AS submissionId, f.storage_key AS storageKey, f.original_name AS originalName,
      f.mime_type AS mimeType, f.created_at AS createdAt, s.company_id AS companyId, s.contact_id AS contactId,
      COALESCE(company.trade_name, company.legal_name) AS companyName, contact.name AS contactName,
      (SELECT COALESCE(NULLIF(TRIM(field.normalized_value), ''), NULLIF(TRIM(field.raw_value), ''))
         FROM accessory_card_files link JOIN accessory_extracted_fields field ON field.card_id = link.card_id AND field.field_key = 'parte_nome'
         WHERE link.file_id = f.id LIMIT 1) AS clientName
    FROM accessory_submission_files f
    JOIN accessory_submissions s ON s.id = f.submission_id
    LEFT JOIN accessory_companies company ON company.id = s.company_id
    LEFT JOIN contacts contact ON contact.id = s.contact_id
    WHERE f.status = 'stored' AND f.drive_file_id IS NULL
      AND (f.drive_sync_status IS NULL OR f.drive_sync_status IN ('failed', 'syncing'))
      AND COALESCE(f.drive_sync_error, '') <> '${MISSING_FILE_ERROR}'
      ${submissionId ? "AND f.submission_id = ?1" : ""}
    ORDER BY f.created_at ASC LIMIT 40`;
  const rows = submissionId
    ? await env.DB.prepare(query).bind(submissionId).all<PendingFile>()
    : await env.DB.prepare(query).all<PendingFile>();

  for (const file of rows.results ?? []) {
    const linked = file.clientName !== null || Boolean(await env.DB.prepare("SELECT 1 FROM accessory_card_files WHERE file_id = ?1 LIMIT 1").bind(file.id).first());
    // Arquivo ainda sem extração: espera um pouco para saber o nome do cliente; depois arquiva mesmo assim.
    if (!linked && Date.now() - Date.parse(file.createdAt) < UNLINKED_GRACE_MS) { summary.skipped += 1; continue; }
    if (!(await claimFile(env, file.id))) { summary.skipped += 1; continue; }
    const ownerId = file.companyId ?? file.contactId ?? "unknown";
    const month = monthFolderName(file.createdAt);
    const client = folderLabel(file.clientName, UNIDENTIFIED_CLIENT_FOLDER);
    const keys = [`A:${ownerId}`, `M:${ownerId}:${month}`, `C:${ownerId}:${month}:${client.toLowerCase()}`];
    try {
      const object = await env.MEDIA.get(file.storageKey);
      if (!object) throw new Error(MISSING_FILE_ERROR);
      const bytes = await object.arrayBuffer();
      const owner = await cachedFolder(env, keys[0], rootId, folderLabel(file.companyName ?? file.contactName, "Assessoria"));
      const monthFolder = await cachedFolder(env, keys[1], owner, month);
      const clientFolder = await cachedFolder(env, keys[2], monthFolder, client);
      const driveFile = await uploadBytesToDriveFolder(env, clientFolder, new File([bytes], file.originalName, { type: file.mimeType }));
      const now = new Date().toISOString();
      await env.DB.prepare(`UPDATE accessory_submission_files
        SET drive_file_id = ?1, drive_web_url = ?2, drive_folder_id = ?3, drive_sync_status = 'synced', drive_sync_error = NULL, drive_synced_at = ?4
        WHERE id = ?5`).bind(driveFile.id, driveFile.webViewLink, clientFolder, now, file.id).run();
      summary.synced += 1;
      await recordDriveEvent(env, file.submissionId, "success", `${file.originalName} → ${folderLabel(file.companyName ?? file.contactName, "Assessoria")} / ${month} / ${client}`);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Falha desconhecida.";
      // Pasta em cache pode ter sido apagada/movida no Drive: limpa para recriar na próxima tentativa.
      await env.DB.prepare("DELETE FROM accessory_drive_folders WHERE path_key IN (?1, ?2, ?3)").bind(...keys).run().catch(() => undefined);
      await env.DB.prepare("UPDATE accessory_submission_files SET drive_sync_status = 'failed', drive_sync_error = ?1 WHERE id = ?2")
        .bind(message.slice(0, 300), file.id).run().catch(() => undefined);
      summary.failed += 1;
      await recordDriveEvent(env, file.submissionId, "error", `${file.originalName}: ${message}`);
    }
  }
  return summary;
}

export type OrganizeResult = { moved: number; clientFolder: string; folderId: string | null; skipped: number };

/**
 * Guarda os arquivos do card na pasta do cliente: [Assessoria] / [AAAA-MM - Mês] / [Nome do cliente].
 * Cria as pastas que faltarem e move o que já está no Drive (por exemplo, de "Sem identificação"). Idempotente.
 * Arquivos que ainda não subiram ao Drive entram na fila normal e já nascem na pasta certa quando o nome estiver extraído.
 */
export async function organizeCardFilesInDrive(env: AppEnv, cardId: string, clientName: string): Promise<OrganizeResult> {
  const client = folderLabel(clientName, "");
  if (!client) throw new Error("Informe o nome do cliente.");
  const rootId = await driveRootFolderId(env);
  const files = await env.DB.prepare(`SELECT f.id, f.drive_file_id AS driveFileId, f.created_at AS createdAt, s.company_id AS companyId, s.contact_id AS contactId,
      COALESCE(company.trade_name, company.legal_name) AS companyName, contact.name AS contactName
    FROM accessory_card_files link
    JOIN accessory_submission_files f ON f.id = link.file_id
    JOIN accessory_submissions s ON s.id = f.submission_id
    LEFT JOIN accessory_companies company ON company.id = s.company_id
    LEFT JOIN contacts contact ON contact.id = s.contact_id
    WHERE link.card_id = ?1 AND f.status = 'stored' AND f.drive_file_id IS NOT NULL`)
    .bind(cardId).all<{ id: string; driveFileId: string; createdAt: string; companyId: string | null; contactId: string | null; companyName: string | null; contactName: string | null }>();
  const result: OrganizeResult = { moved: 0, clientFolder: client, folderId: null, skipped: 0 };
  for (const file of files.results ?? []) {
    const ownerId = file.companyId ?? file.contactId ?? "unknown";
    const month = monthFolderName(file.createdAt);
    const owner = await cachedFolder(env, `A:${ownerId}`, rootId, folderLabel(file.companyName ?? file.contactName, "Assessoria"));
    const monthFolder = await cachedFolder(env, `M:${ownerId}:${month}`, owner, month);
    const clientFolder = await cachedFolder(env, `C:${ownerId}:${month}:${client.toLowerCase()}`, monthFolder, client);
    await moveDriveFileToFolder(env, file.driveFileId, clientFolder);
    await env.DB.prepare("UPDATE accessory_submission_files SET drive_folder_id = ?1 WHERE id = ?2").bind(clientFolder, file.id).run();
    result.moved += 1;
    result.folderId = clientFolder;
  }
  return result;
}
