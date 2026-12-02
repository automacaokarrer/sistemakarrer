// Biblioteca de teses da contestação (Fase 4): CRUD com versão, revisão pelo advogado e ferramentas do MCP (o Claude só grava RASCUNHO).

import { HttpError, json, readJson } from "./http";
import { ThesisError, normalizeThesisInput, type ThesisRow } from "./contestation-theses-core";
import { THESIS_CATALOG } from "./contestation-strategy";
import { SEED_REVIEW_NOTES, SEED_THESES } from "./contestation-theses-seed";
import { audit } from "./repository";
import type { AppEnv, SessionUser } from "./types";

function asHttp<T>(run: () => T): T {
  try { return run(); } catch (reason) {
    if (reason instanceof ThesisError) throw new HttpError(reason.message, reason.status);
    throw reason;
  }
}

const SELECT = `SELECT t.id, t.thesis_key AS key, t.scope_rito AS scopeRito, t.scope_empreendimento AS scopeEmpreendimento, t.title, t.body, t.status, t.version,
  t.reviewed_by AS reviewedBy, u.name AS reviewedByName, t.reviewed_at AS reviewedAt, t.source, t.updated_at AS updatedAt
  FROM contest_theses t LEFT JOIN users u ON u.id = t.reviewed_by`;

export async function loadTheses(env: AppEnv): Promise<ThesisRow[]> {
  const rows = await env.DB.prepare(`${SELECT} ORDER BY t.thesis_key, t.scope_rito, t.scope_empreendimento`).all<ThesisRow>();
  return rows.results ?? [];
}

async function loadThesis(env: AppEnv, id: string): Promise<ThesisRow> {
  const row = await env.DB.prepare(`${SELECT} WHERE t.id = ?1`).bind(id).first<ThesisRow>();
  if (!row) throw new HttpError("Tese não encontrada.", 404);
  return row;
}

export async function listContestationTheses(env: AppEnv): Promise<Response> {
  return json({ catalog: THESIS_CATALOG, theses: await loadTheses(env) });
}

async function snapshot(env: AppEnv, row: ThesisRow, userId: string): Promise<void> {
  await env.DB.prepare("INSERT INTO contest_thesis_versions (id, thesis_id, version, title, body, status, saved_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(crypto.randomUUID(), row.id, row.version, row.title, row.body, row.status, userId).run();
}

/** Cria a tese (sempre rascunho) ou, se já existe uma para o mesmo bloco/rito/empreendimento, edita-a. */
async function upsertThesis(env: AppEnv, user: SessionUser, input: Parameters<typeof normalizeThesisInput>[0], source: "manual" | "claude"): Promise<{ row: ThesisRow; created: boolean }> {
  const clean = asHttp(() => normalizeThesisInput(input));
  const existing = await env.DB.prepare(`${SELECT} WHERE t.thesis_key = ?1 AND t.scope_rito = ?2 AND COALESCE(t.scope_empreendimento, '') = ?3`)
    .bind(clean.key, clean.scopeRito, clean.scopeEmpreendimento ?? "").first<ThesisRow>();
  if (!existing) {
    const id = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO contest_theses (id, thesis_key, scope_rito, scope_empreendimento, title, body, status, version, created_by, updated_by, source) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft', 1, ?7, ?7, ?8)")
      .bind(id, clean.key, clean.scopeRito, clean.scopeEmpreendimento, clean.title, clean.body, user.id, source).run();
    return { row: await loadThesis(env, id), created: true };
  }
  if (existing.title === clean.title && existing.body === clean.body) return { row: existing, created: false };
  // A versão antiga fica guardada; qualquer edição tira a revisão (o advogado revisa de novo).
  await snapshot(env, existing, user.id);
  await env.DB.prepare("UPDATE contest_theses SET title = ?1, body = ?2, status = 'draft', version = version + 1, reviewed_by = NULL, reviewed_at = NULL, updated_by = ?3, source = ?4, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?5")
    .bind(clean.title, clean.body, user.id, source, existing.id).run();
  return { row: await loadThesis(env, existing.id), created: false };
}

export async function saveContestationThesis(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ key?: unknown; scopeRito?: unknown; scopeEmpreendimento?: unknown; title?: unknown; body?: unknown }>(request);
  const { row, created } = await upsertThesis(env, user, input, "manual");
  await audit(env, user, created ? "contest_thesis.create" : "contest_thesis.update", "contest_thesis", row.id, { key: row.key, version: row.version });
  return json({ thesis: row, created }, { status: created ? 201 : 200 });
}

export async function patchContestationThesis(request: Request, env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const input = await readJson<{ title?: unknown; body?: unknown; reviewed?: unknown }>(request);
  const current = await loadThesis(env, id);
  if (input.title !== undefined || input.body !== undefined) {
    const { row } = await upsertThesis(env, user, { key: current.key, scopeRito: current.scopeRito, scopeEmpreendimento: current.scopeEmpreendimento, title: input.title ?? current.title, body: input.body ?? current.body }, "manual");
    await audit(env, user, "contest_thesis.update", "contest_thesis", row.id, { key: row.key, version: row.version });
  }
  if (input.reviewed !== undefined) {
    const now = await loadThesis(env, id);
    if (input.reviewed === true) {
      if (!now.body.trim()) throw new HttpError("Escreva o texto antes de marcar como revisado.", 422);
      await env.DB.prepare("UPDATE contest_theses SET status = 'reviewed', reviewed_by = ?1, reviewed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?2").bind(user.id, id).run();
    } else {
      await env.DB.prepare("UPDATE contest_theses SET status = 'draft', reviewed_by = NULL, reviewed_at = NULL WHERE id = ?1").bind(id).run();
    }
    await audit(env, user, input.reviewed === true ? "contest_thesis.review" : "contest_thesis.unreview", "contest_thesis", id, { key: now.key, version: now.version });
  }
  return json({ thesis: await loadThesis(env, id) });
}

export async function deleteContestationThesis(env: AppEnv, user: SessionUser, id: string): Promise<Response> {
  const row = await loadThesis(env, id);
  if (row.status === "reviewed") throw new HttpError("Esta tese está revisada. Tire a marca de revisão antes de excluir.", 409);
  await env.DB.prepare("DELETE FROM contest_theses WHERE id = ?1").bind(id).run();
  await audit(env, user, "contest_thesis.delete", "contest_thesis", id, { key: row.key });
  return json({ ok: true });
}

export async function contestationThesisVersions(env: AppEnv, id: string): Promise<Response> {
  const current = await loadThesis(env, id);
  const rows = await env.DB.prepare("SELECT v.version, v.title, v.body, v.status, v.saved_at AS savedAt, u.name AS savedByName FROM contest_thesis_versions v LEFT JOIN users u ON u.id = v.saved_by WHERE v.thesis_id = ?1 ORDER BY v.version DESC LIMIT 30").bind(id).all();
  return json({ current, versions: rows.results ?? [] });
}

/** Carrega os rascunhos extraídos dos modelos do escritório. Nunca sobrescreve texto que já existe e nunca marca como revisado. */
export async function importModelTheses(env: AppEnv, user: SessionUser): Promise<Response> {
  let created = 0, skipped = 0;
  for (const seed of SEED_THESES) {
    const clean = asHttp(() => normalizeThesisInput({ key: seed.key, scopeRito: seed.scopeRito, scopeEmpreendimento: seed.scopeEmpreendimento, title: seed.title, body: seed.body }));
    const existing = await env.DB.prepare("SELECT id FROM contest_theses WHERE thesis_key = ?1 AND scope_rito = ?2 AND COALESCE(scope_empreendimento, '') = ?3").bind(clean.key, clean.scopeRito, clean.scopeEmpreendimento ?? "").first();
    if (existing) { skipped += 1; continue; }
    await env.DB.prepare("INSERT INTO contest_theses (id, thesis_key, scope_rito, scope_empreendimento, title, body, status, version, created_by, updated_by, source) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'draft', 1, ?7, ?7, 'claude')")
      .bind(crypto.randomUUID(), clean.key, clean.scopeRito, clean.scopeEmpreendimento, clean.title, clean.body, user.id).run();
    created += 1;
  }
  await audit(env, user, "contest_thesis.import_models", "contest_thesis", "models", { created, skipped });
  return json({ created, skipped, available: SEED_THESES.length });
}

/** Citações de cada bloco do seed, para o advogado conferir (lei, súmula, tema, julgado) e os pontos de conferência dos modelos. */
export function modelReviewInfo(): Response {
  return json({ citations: SEED_THESES.map((seed) => ({ key: seed.key, scopeRito: seed.scopeRito, scopeEmpreendimento: seed.scopeEmpreendimento, citations: seed.citations, note: seed.note })).filter((item) => item.citations.length || item.note), notes: SEED_REVIEW_NOTES, available: SEED_THESES.length });
}

// ---------------------------------------------------------------------------------------------------------------------------------
// Ferramentas do conector MCP
// ---------------------------------------------------------------------------------------------------------------------------------

export async function mcpListTheses(env: AppEnv, args: Record<string, unknown>): Promise<unknown> {
  const withText = args.com_texto === true;
  const rows = await loadTheses(env);
  return {
    blocos_do_catalogo: THESIS_CATALOG.map((entry) => ({ chave: entry.key, titulo: entry.title, quando_entra: entry.description })),
    teses: rows.map((row) => ({
      id: row.id, chave: row.key, rito: row.scopeRito, empreendimento: row.scopeEmpreendimento, titulo: row.title, status: row.status === "reviewed" ? "revisada" : "rascunho", versao: row.version,
      ...(withText ? { texto: row.body } : { caracteres: row.body.length }),
    })),
  };
}

/** O Claude só grava RASCUNHO (nunca marca como revisado) e só com 'Permitir ações'. */
export async function mcpSaveThesis(env: AppEnv, user: SessionUser, args: Record<string, unknown>): Promise<unknown> {
  const { row, created } = await upsertThesis(env, user, { key: args.chave, scopeRito: args.rito, scopeEmpreendimento: args.empreendimento, title: args.titulo, body: args.texto }, "claude");
  await audit(env, user, created ? "contest_thesis.mcp_create" : "contest_thesis.mcp_update", "contest_thesis", row.id, { key: row.key, version: row.version });
  return {
    ok: true, id: row.id, chave: row.key, versao: row.version, status: "rascunho", criada: created,
    proximo_passo: "A tese ficou como RASCUNHO na página Agentes → Contestação e cálculo → Biblioteca de teses. Só entra na minuta como texto aprovado depois que um advogado marcar como revisada.",
  };
}
