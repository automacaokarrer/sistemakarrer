// Ferramentas que o Claude/Codex enxergam pelo MCP. Versão 1: SOMENTE LEITURA + envio do relatório diário para a Dra. Kariny.
// Nenhuma ferramenta altera intimações, processos, tarefas ou conversas, e nenhuma envia mensagem a clientes.

import { getApiHubSecret } from "./api-hub-secrets";
import { HttpError } from "./http";
import {
  computeDeadlineDates, createPublicationTask, criminalConditionSql, djenQueryByCnj, extractDeadline, manausDate, suggestDeadlineFromAnalysis, mapPublication, normalizeCnj, publicationColumns, scopeWhere, type PublicationRow,
} from "./publications";
import { audit } from "./repository";
import { postTeamNotice } from "./team-chat";
import { sha256Hex, type McpPrincipal } from "./mcp-oauth";
import type { AppEnv, SessionUser } from "./types";
import { sendTextDetailed } from "./zapi";

const MAX_FETCH = 300;
const MAX_TEXT_IN_LIST = 2_500;
const MAX_TEXT_FULL = 20_000;
const MAX_REPORT_CHARS = 12_000;
const REPORT_PART_CHARS = 3_400;
const MAX_REPORTS_PER_USER_PER_DAY = 5;

export interface McpToolDefinition {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const mcpTools: McpToolDefinition[] = [
  {
    name: "intimacoes_do_dia",
    title: "Intimações do dia",
    description: "Lista as intimações recebidas numa data (padrão: hoje, fuso de Manaus), já ordenadas da mais urgente para a menos urgente, com resumo, prazos, urgência e texto. Retorna também os totais do dia. Use 'pagina' para ver as demais quando houver mais de uma página.",
    inputSchema: {
      type: "object",
      properties: {
        data: { type: "string", description: "Data AAAA-MM-DD. Padrão: hoje em Manaus." },
        apenas_nao_lidas: { type: "boolean", description: "Só as ainda não lidas no CRM." },
        somente_criminais: { type: "boolean" },
        limite: { type: "integer", minimum: 1, maximum: 30, description: "Itens por página (padrão 15)." },
        pagina: { type: "integer", minimum: 1, description: "Página (padrão 1)." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "buscar_intimacoes",
    title: "Buscar intimações",
    description: "Busca intimações por número CNJ, trecho do texto/nome da parte e/ou período. Ordena por urgência.",
    inputSchema: {
      type: "object",
      properties: {
        cnj: { type: "string", description: "Número do processo (com ou sem máscara)." },
        texto: { type: "string", description: "Trecho do teor ou nome de parte (mín. 3 letras)." },
        de: { type: "string", description: "Data inicial AAAA-MM-DD." },
        ate: { type: "string", description: "Data final AAAA-MM-DD." },
        apenas_nao_lidas: { type: "boolean" },
        somente_criminais: { type: "boolean" },
        sem_processo_vinculado: { type: "boolean", description: "Só as que ainda não foram ligadas a um processo cadastrado." },
        limite: { type: "integer", minimum: 1, maximum: 30 },
        pagina: { type: "integer", minimum: 1 },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "ler_intimacao",
    title: "Ler intimação completa",
    description: "Devolve uma intimação com o teor integral, resumo, todos os prazos e o processo vinculado.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "ID da intimação (campo 'id' das listas)." } }, required: ["id"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "consultar_processo",
    title: "Consultar processo",
    description: "Procura processos cadastrados no CRM por número CNJ, código interno ou título/nome de parte (até 8 resultados).",
    inputSchema: { type: "object", properties: { busca: { type: "string", description: "CNJ, código interno (ex.: KRR-2026-...) ou nome." } }, required: ["busca"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "calcular_prazo",
    title: "Calcular prazo pelas regras do sistema",
    description: "Calcula o prazo legal e as metas internas (crítica e ideal) com as MESMAS regras do CRM: contagem começa no próximo dia útil depois da publicação, com feriados. Use antes de sugerir um prazo, em vez de contar de cabeça.",
    inputSchema: {
      type: "object",
      properties: {
        data_publicacao: { type: "string", description: "Data da publicação AAAA-MM-DD." },
        dias: { type: "integer", minimum: 1, maximum: 365 },
        modalidade: { type: "string", enum: ["uteis", "corridos"] },
      },
      required: ["data_publicacao", "dias", "modalidade"],
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    name: "consultar_djen_processo",
    title: "Consultar o processo no DJEN (ao vivo)",
    description: "Consulta direto no DJEN (Diário de Justiça Eletrônico) as comunicações de UM processo pelo CNJ, com o teor. Somente leitura: não grava nada no CRM. Útil para ver o histórico completo e a decisão do juiz quando o CRM ainda não tem tudo.",
    inputSchema: { type: "object", properties: { cnj: { type: "string", description: "Número CNJ (20 dígitos, com ou sem máscara)." }, limite: { type: "integer", minimum: 1, maximum: 30 } }, required: ["cnj"], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
  {
    name: "listar_equipe",
    title: "Listar a equipe",
    description: "Lista as pessoas ativas do escritório (id, nome, função) para escolher o responsável de cada tarefa.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "sugerir_prazo",
    title: "Sugerir o prazo da intimação (para validação da Dra. Kariny)",
    description: "EXIGE 'Permitir ações' ligado na conexão. Registra no CRM, como SUGESTÃO aguardando validação jurídica, o prazo que você encontrou lendo a decisão do juiz (dias e modalidade). O CRM calcula as datas pelas regras do sistema e cria as sugestões na Agenda. Não altera prazo já confirmado por advogado. Explique na 'justificativa' o que o juiz determinou.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID da intimação." },
        dias: { type: "integer", minimum: 1, maximum: 365 },
        modalidade: { type: "string", enum: ["uteis", "corridos"] },
        data_publicacao: { type: "string", description: "AAAA-MM-DD; padrão: data de publicação já registrada." },
        justificativa: { type: "string", maxLength: 1200, description: "O que o juiz decidiu e por que esse é o prazo." },
        trecho_do_texto: { type: "string", maxLength: 500, description: "Trecho literal da intimação que fundamenta o prazo." },
      },
      required: ["id", "dias", "modalidade", "justificativa"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: "propor_distribuicao_de_tarefas",
    title: "Propor a distribuição de tarefas (prévia)",
    description: "EXIGE 'Permitir ações'. PASSO 1 da distribuição: grava um PLANO (nada é criado ainda) com as tarefas e os responsáveis e devolve o plano_id e a prévia. MOSTRE a prévia à Dra. Kariny e pergunte se ela autoriza. A intimação precisa ter processo vinculado. Use listar_equipe para escolher os responsáveis.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "ID da intimação (com processo vinculado)." },
        tarefas: {
          type: "array", minItems: 1, maxItems: 10,
          items: {
            type: "object",
            properties: {
              titulo: { type: "string", maxLength: 200 },
              descricao: { type: "string", maxLength: 1500 },
              responsavel: { type: "string", description: "ID ou nome (único) da pessoa da equipe." },
              prazo: { type: "string", description: "Data AAAA-MM-DD (opcional)." },
              prioridade: { type: "string", enum: ["baixa", "normal", "alta", "urgente"] },
            },
            required: ["titulo", "responsavel"],
            additionalProperties: false,
          },
        },
      },
      required: ["id", "tarefas"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "executar_distribuicao_de_tarefas",
    title: "Executar a distribuição de tarefas (após autorização)",
    description: "EXIGE 'Permitir ações'. PASSO 2: cria exatamente as tarefas do plano mostrado, vinculadas ao processo da intimação, e avisa cada responsável no chat interno. Só chame depois que a Dra. Kariny autorizar de forma explícita nesta conversa; passe autorizado_pela_dra_kariny=true somente nesse caso.",
    inputSchema: {
      type: "object",
      properties: { plano_id: { type: "string" }, autorizado_pela_dra_kariny: { type: "boolean", description: "true somente se a Dra. Kariny autorizou expressamente." } },
      required: ["plano_id", "autorizado_pela_dra_kariny"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: "enviar_relatorio_whatsapp",
    title: "Enviar relatório à Dra. Kariny",
    description: "Envia por WhatsApp, à Dra. Kariny (único destinatário permitido), o relatório de intimações que você redigiu. O texto é dividido em partes automaticamente. Limite de 5 envios por dia por usuário. Use texto claro, sem tabelas, com *negrito* do WhatsApp.",
    inputSchema: {
      type: "object",
      properties: {
        texto: { type: "string", maxLength: MAX_REPORT_CHARS, description: "Corpo do relatório (até 12.000 caracteres)." },
        data: { type: "string", description: "Data de referência AAAA-MM-DD (padrão: hoje)." },
      },
      required: ["texto"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
];

type Args = Record<string, unknown>;

function str(value: unknown, max = 300): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

function isoDate(value: unknown): string | null {
  const text = str(value, 10);
  return text && /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function intArg(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === "number" ? Math.trunc(value) : Number.NaN;
  return Number.isFinite(number) ? Math.min(Math.max(number, min), max) : fallback;
}

const URGENCY_RANK: Record<string, number> = { prioritario: 0, urgente: 1, medio: 2 };

function daysUntil(dueOn: string | null, today: string): number | null {
  if (!dueOn) return null;
  return Math.round((Date.parse(`${dueOn}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
}

interface Filters { from?: string | null; to?: string | null; cnj?: string | null; text?: string | null; unread?: boolean; criminal?: boolean; unlinked?: boolean }

async function fetchPublications(env: AppEnv, user: SessionUser, filters: Filters): Promise<PublicationRow[]> {
  const values: Array<string | number> = [];
  const conditions = [scopeWhere(user, values), "p.cancelled_at IS NULL"];
  const add = (sql: (index: number) => string, value: string | number) => { values.push(value); conditions.push(sql(values.length)); };
  if (filters.from && filters.to) {
    values.push(filters.from, filters.to);
    const a = values.length - 1;
    const b = values.length;
    conditions.push(`((p.published_on BETWEEN ?${a} AND ?${b}) OR (p.available_on BETWEEN ?${a} AND ?${b}))`);
  }
  if (filters.cnj) add((i) => `REPLACE(REPLACE(REPLACE(COALESCE(p.cnj_number, ''), '-', ''), '.', ''), ' ', '') = ?${i}`, filters.cnj);
  if (filters.text) add((i) => `(LOWER(p.original_text) LIKE ?${i} OR LOWER(COALESCE(p.parties_json, '')) LIKE ?${i})`, `%${filters.text!.toLowerCase().replace(/[%_]/g, "")}%`);
  if (filters.unread) conditions.push("p.operational_status = 'new'");
  if (filters.criminal) conditions.push(criminalConditionSql("p"));
  if (filters.unlinked) conditions.push("p.process_id IS NULL");
  const result = await env.DB.prepare(`SELECT ${publicationColumns} FROM judicial_publications p
    LEFT JOIN users assigned ON assigned.id = p.assigned_user_id
    LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${conditions.join(" AND ")} GROUP BY p.id ORDER BY COALESCE(p.published_on, p.created_at) DESC LIMIT ${MAX_FETCH}`)
    .bind(...values).all<PublicationRow>();
  return result.results ?? [];
}

function presentPublication(row: PublicationRow, today: string, textLimit: number): Record<string, unknown> {
  const mapped = mapPublication(row) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = typeof row.originalText === "string" ? row.originalText : "";
  const due = mapped.deadlines?.critical ?? mapped.deadlines?.legal ?? null;
  const textDeadline = extractDeadline(text);
  const summary = mapped.summary as Record<string, unknown> | null;
  return {
    id: row.id,
    processo_cnj: mapped.cnjNumber ?? null,
    processo_vinculado: row.processId ?? null,
    tribunal: row.tribunal,
    orgao: row.courtBody,
    classe: row.proceduralClass,
    tipo_comunicacao: row.communicationType ?? row.documentType,
    classificacao: row.classification,
    disponibilizada_em: row.availableOn,
    publicada_em: row.publishedOn,
    lida_no_crm: row.operationalStatus !== "new",
    situacao: row.operationalStatus,
    criminal: Boolean(mapped.isCriminal),
    urgencia: mapped.urgencyLevel ?? null,
    prazo: {
      ideal: mapped.deadlines?.ideal ?? null,
      critico: mapped.deadlines?.critical ?? null,
      legal: mapped.deadlines?.legal ?? null,
      prazo_legal_confirmado: mapped.deadlines?.legalStatus === "confirmed",
      dias_ate_o_prazo: daysUntil(due, today),
      vencido: (daysUntil(due, today) ?? 1) < 0,
      no_texto: textDeadline ? `${textDeadline.days} dias ${textDeadline.method === "business" ? "úteis" : "corridos"}` : null,
      trecho_do_texto: textDeadline?.sourceText ?? null,
    },
    advogados: mapped.lawyers ?? [],
    partes: mapped.parties ?? [],
    resumo: summary ? {
      o_que_aconteceu: summary.whatHappened ?? null,
      determinacao: summary.determination ?? null,
      providencia_sugerida: summary.suggestedAction ?? row.suggestedAction ?? null,
      risco: summary.risk ?? null,
    } : null,
    revisao_juridica_necessaria: Boolean(mapped.needsReview),
    link_oficial: row.officialUrl,
    texto: text.length > textLimit ? `${text.slice(0, textLimit)}…` : text,
    texto_truncado: text.length > textLimit,
  };
}

function rank(item: Record<string, unknown>): number {
  const level = typeof item.urgencia === "string" ? URGENCY_RANK[item.urgencia] ?? 3 : 3;
  return (item.criminal ? -0.5 : 0) + level;
}

async function listTool(env: AppEnv, user: SessionUser, args: Args, mode: "day" | "search"): Promise<Record<string, unknown>> {
  const today = manausDate();
  const filters: Filters = { unread: args.apenas_nao_lidas === true, criminal: args.somente_criminais === true };
  if (mode === "day") {
    const day = isoDate(args.data) ?? today;
    filters.from = day; filters.to = day;
  } else {
    const cnj = args.cnj !== undefined ? normalizeCnj(String(args.cnj)) : null;
    if (args.cnj !== undefined && !cnj) throw new HttpError("CNJ inválido: informe os 20 dígitos (com ou sem máscara).", 422);
    const text = str(args.texto, 120);
    if (text && text.length < 3) throw new HttpError("Informe ao menos 3 letras em 'texto'.", 422);
    filters.cnj = cnj; filters.text = text; filters.unlinked = args.sem_processo_vinculado === true;
    const from = isoDate(args.de); const to = isoDate(args.ate);
    if (from || to) { filters.from = from ?? "2000-01-01"; filters.to = to ?? "2100-01-01"; }
    if (!cnj && !text && !from && !to && !filters.unread && !filters.criminal && !filters.unlinked) throw new HttpError("Informe ao menos um filtro (cnj, texto, período ou flags).", 422);
  }
  const rows = await fetchPublications(env, user, filters);
  const items = rows.map((row) => presentPublication(row, today, MAX_TEXT_IN_LIST)).sort((a, b) => rank(a) - rank(b));
  const limit = intArg(args.limite, 15, 1, 30);
  const page = intArg(args.pagina, 1, 1, 100);
  const slice = items.slice((page - 1) * limit, page * limit);
  const count = (predicate: (item: Record<string, unknown>) => boolean) => items.filter(predicate).length;
  return {
    data: mode === "day" ? filters.from : undefined,
    totais: {
      total: items.length,
      prioritarias: count((item) => item.urgencia === "prioritario"),
      urgentes: count((item) => item.urgencia === "urgente"),
      medias: count((item) => item.urgencia === "medio"),
      criminais: count((item) => item.criminal === true),
      nao_lidas: count((item) => item.lida_no_crm === false),
      sem_processo_vinculado: count((item) => !item.processo_vinculado),
      limite_de_busca_atingido: rows.length >= MAX_FETCH,
    },
    pagina: page,
    total_de_paginas: Math.max(1, Math.ceil(items.length / limit)),
    intimacoes: slice,
  };
}

async function readTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  const id = str(args.id, 100);
  if (!id) throw new HttpError("Informe o 'id' da intimação.", 422);
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  values.push(id);
  const row = await env.DB.prepare(`SELECT ${publicationColumns} FROM judicial_publications p
    LEFT JOIN users assigned ON assigned.id = p.assigned_user_id
    LEFT JOIN publication_lawyers pl ON pl.publication_id = p.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    WHERE ${scope} AND p.id = ?${values.length} GROUP BY p.id`).bind(...values).first<PublicationRow>();
  if (!row) throw new HttpError("Intimação não encontrada ou sem acesso.", 404);
  const deadlines = await env.DB.prepare("SELECT kind, due_on AS dueOn, days_count AS days, counting_method AS method, status, source_text AS sourceText, notes FROM publication_deadlines WHERE publication_id = ?1 ORDER BY due_on")
    .bind(id).all();
  const process = row.processId
    ? await env.DB.prepare("SELECT id, internal_code AS codigo, cnj_number AS cnj, title AS titulo, status, court AS tribunal FROM legal_processes WHERE id = ?1").bind(row.processId).first()
    : null;
  return { ...presentPublication(row, manausDate(), MAX_TEXT_FULL), prazos_detalhados: deadlines.results ?? [], processo: process };
}

async function processTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  const term = str(args.busca, 160);
  if (!term || term.length < 3) throw new HttpError("Informe ao menos 3 caracteres em 'busca'.", 422);
  if (!(user.role === "admin" || user.permissions.processes)) throw new HttpError("Seu usuário não tem acesso à consulta de processos.", 403);
  const digits = term.replace(/\D/g, "");
  const like = `%${term.toLowerCase().replace(/[%_]/g, "")}%`;
  const rows = await env.DB.prepare(`SELECT DISTINCT lp.id, lp.internal_code AS codigo, lp.cnj_number AS cnj, lp.title AS titulo, lp.status, lp.court AS tribunal, lp.legal_area AS area, lp.situation AS situacao
    FROM legal_processes lp LEFT JOIN process_parties pp ON pp.process_id = lp.id
    WHERE LOWER(lp.title) LIKE ?1 OR LOWER(lp.internal_code) LIKE ?1 OR LOWER(COALESCE(pp.name, '')) LIKE ?1
      OR (?2 != '' AND REPLACE(REPLACE(REPLACE(COALESCE(lp.normalized_cnj, lp.cnj_number, ''), '.', ''), '-', ''), ' ', '') LIKE ?3)
    LIMIT 8`).bind(like, digits.length >= 7 ? digits : "", `%${digits}%`).all();
  return { processos: rows.results ?? [] };
}

function splitReport(text: string): string[] {
  const parts: string[] = [];
  let current = "";
  const push = () => { if (current.trim()) parts.push(current.trim()); current = ""; };
  for (const block of text.split(/\n{2,}/)) {
    const candidate = current ? `${current}\n\n${block}` : block;
    if (candidate.length <= REPORT_PART_CHARS) { current = candidate; continue; }
    push();
    if (block.length <= REPORT_PART_CHARS) { current = block; continue; }
    for (let offset = 0; offset < block.length; offset += REPORT_PART_CHARS) parts.push(block.slice(offset, offset + REPORT_PART_CHARS).trim());
  }
  push();
  return parts;
}

async function sendReportTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  const { user } = principal;
  if (!(user.role === "admin" || user.permissions.publications)) throw new HttpError("Seu usuário não pode enviar o relatório de intimações.", 403);
  const text = typeof args.texto === "string" ? args.texto.trim() : "";
  if (text.length < 20) throw new HttpError("O relatório está vazio ou curto demais.", 422);
  if (text.length > MAX_REPORT_CHARS) throw new HttpError(`O relatório passa de ${MAX_REPORT_CHARS} caracteres. Resuma ou envie em partes.`, 422);
  const reportDate = isoDate(args.data) ?? manausDate();
  const phone = await getApiHubSecret(env, "KARINY_WHATSAPP_PHONE");
  if (!phone) throw new HttpError("O WhatsApp da Dra. Kariny não está configurado no API Hub (KARINY_WHATSAPP_PHONE).", 503);
  const contentHash = await sha256Hex(text);
  // Reserva a vaga ANTES de enviar (chamadas em paralelo não furam o limite nem repetem o texto); se nada for entregue, a reserva é desfeita.
  const reservationId = crypto.randomUUID();
  const dayStart = `${manausDate()}T04:00:00.000Z`;
  await env.DB.prepare("INSERT INTO mcp_report_log (id, user_id, grant_id, report_date, recipient, parts, content_hash) VALUES (?1, ?2, ?3, ?4, 'kariny', 0, ?5)")
    .bind(reservationId, user.id, principal.grantId, reportDate, contentHash).run();
  const reserved = await env.DB.prepare("SELECT COUNT(*) AS n, MIN(id) AS firstDuplicate FROM mcp_report_log WHERE report_date = ?1 AND content_hash = ?2").bind(reportDate, contentHash).first<{ n: number; firstDuplicate: string }>();
  const releaseReservation = () => env.DB.prepare("DELETE FROM mcp_report_log WHERE id = ?1").bind(reservationId).run().catch(() => undefined);
  if (Number(reserved?.n ?? 1) > 1) {
    await releaseReservation();
    return { enviado: false, motivo: "Este mesmo relatório já foi enviado (ou está sendo enviado) hoje; nada foi reenviado." };
  }
  const sentToday = await env.DB.prepare("SELECT COUNT(*) AS n FROM mcp_report_log WHERE user_id = ?1 AND created_at >= ?2").bind(user.id, dayStart).first<{ n: number }>();
  if (Number(sentToday?.n ?? 0) > MAX_REPORTS_PER_USER_PER_DAY) {
    await releaseReservation();
    throw new HttpError(`Limite de ${MAX_REPORTS_PER_USER_PER_DAY} relatórios por dia atingido.`, 429);
  }
  const footer = `\n\n_Relatório elaborado por IA (Claude) a pedido de ${user.name}. Confira os prazos no CRM antes de agir._`;
  const parts = splitReport(text + footer);
  const total = parts.length;
  let sent = 0;
  try {
    for (const [index, part] of parts.entries()) {
      const label = total > 1 ? `_Parte ${index + 1}/${total}_\n\n` : "";
      await sendTextDetailed(env, phone, label + part);
      sent += 1;
    }
  } catch (reason) {
    throw new HttpError(`O envio parou na parte ${sent + 1} de ${total}: ${reason instanceof Error ? reason.message : "falha desconhecida"}. ${sent} parte(s) já foram entregues.`, 502);
  } finally {
    if (sent > 0) {
      await env.DB.prepare("UPDATE mcp_report_log SET parts = ?1 WHERE id = ?2").bind(sent, reservationId).run().catch(() => undefined);
      await audit(env, user, "mcp.report.sent", "mcp_report", null, { reportDate, parts: sent, client: principal.clientName }).catch(() => undefined);
    } else {
      await releaseReservation();
    }
  }
  return { enviado: true, partes: sent, destinatario: "Dra. Kariny" };
}

function requireActions(principal: McpPrincipal): void {
  if (!principal.allowActions) throw new HttpError("As ações estão desativadas nesta conexão. A Dra. Kariny (ou um administrador) precisa ligar 'Permitir ações' em API Hub → MCP.", 403);
}

async function calculateTool(args: Args): Promise<Record<string, unknown>> {
  const publishedOn = isoDate(args.data_publicacao);
  const days = intArg(args.dias, 0, 0, 365);
  if (!publishedOn || days < 1) throw new HttpError("Informe data_publicacao (AAAA-MM-DD) e dias (1 a 365).", 422);
  const method = args.modalidade === "corridos" ? "calendar" : args.modalidade === "uteis" ? "business" : null;
  if (!method) throw new HttpError("modalidade deve ser 'uteis' ou 'corridos'.", 422);
  const dates = computeDeadlineDates(publishedOn, days, method);
  return { inicio_da_contagem: dates.start, prazo_legal_sugerido: dates.legal, meta_critica: dates.critical, meta_ideal: dates.ideal, regra: "Contagem a partir do próximo dia útil após a publicação, com feriados do sistema. É sugestão: o advogado valida.", dias: days, modalidade: args.modalidade };
}

async function djenTool(env: AppEnv, user: SessionUser, args: Args): Promise<Record<string, unknown>> {
  if (!(user.role === "admin" || user.permissions.publications)) throw new HttpError("Seu usuário não tem acesso à consulta no DJEN.", 403);
  const items = await djenQueryByCnj(env, String(args.cnj ?? ""), intArg(args.limite, 10, 1, 30));
  return { total: items.length, comunicacoes: items, observacao: "Consulta ao vivo; nada foi gravado no CRM. Comunicações novas entram no CRM pela sincronização automática." };
}

async function teamTool(env: AppEnv): Promise<Record<string, unknown>> {
  const rows = await env.DB.prepare("SELECT id, name AS nome, role, professional_role AS funcao FROM users WHERE active = 1 AND email_verified = 1 ORDER BY name COLLATE NOCASE LIMIT 100").all();
  return { equipe: rows.results ?? [] };
}

async function suggestDeadlineTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.role === "admin" || user.permissions.publications)) throw new HttpError("Seu usuário não pode registrar prazos de intimações.", 403);
  const id = str(args.id, 100);
  const days = intArg(args.dias, 0, 0, 365);
  const justification = str(args.justificativa, 1_200);
  if (!id || days < 1 || !justification) throw new HttpError("Informe id, dias (1 a 365) e justificativa.", 422);
  const method = args.modalidade === "corridos" ? "calendar" : args.modalidade === "uteis" ? "business" : null;
  if (!method) throw new HttpError("modalidade deve ser 'uteis' ou 'corridos'.", 422);
  const result = await suggestDeadlineFromAnalysis(env, user, id, { days, method, publishedOn: isoDate(args.data_publicacao), justification, excerpt: str(args.trecho_do_texto, 500), actorLabel: user.name });
  await audit(env, user, "mcp.deadline.suggested", "judicial_publication", id, { days, method, client: principal.clientName }).catch(() => undefined);
  return { ...result, proximo_passo: "A Dra. Kariny valida o prazo na intimação ou na Agenda do CRM." };
}

const PRIORITY_MAP: Record<string, string> = { baixa: "low", normal: "normal", alta: "high", urgente: "urgent" };
const PLAN_TTL_MS = 2 * 60 * 60 * 1000;

interface PlanTask { title: string; description: string | null; assigneeId: string; assigneeName: string; dueAt: string | null; priority: string }

async function resolveAssignee(env: AppEnv, reference: string): Promise<{ id: string; name: string }> {
  const people = (await env.DB.prepare("SELECT id, name FROM users WHERE active = 1 AND email_verified = 1").all<{ id: string; name: string }>()).results ?? [];
  const exact = people.find((person) => person.id === reference);
  if (exact) return exact;
  const needle = reference.trim().toLowerCase();
  const matches = people.filter((person) => person.name.toLowerCase().includes(needle));
  if (matches.length === 1) return matches[0];
  throw new HttpError(matches.length ? `"${reference}" corresponde a mais de uma pessoa (${matches.map((person) => person.name).join(", ")}). Use o id de listar_equipe.` : `Responsável não encontrado: "${reference}". Use listar_equipe.`, 422);
}

async function proposePlanTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.role === "admin" || (user.permissions.publications && user.permissions.tasks))) throw new HttpError("Seu usuário não pode distribuir tarefas de intimações.", 403);
  const id = str(args.id, 100);
  if (!id) throw new HttpError("Informe o id da intimação.", 422);
  const values: Array<string | number> = [];
  const scope = scopeWhere(user, values);
  values.push(id);
  const publication = await env.DB.prepare(`SELECT p.id, p.process_id AS processId, p.cnj_number AS cnj FROM judicial_publications p WHERE ${scope} AND p.id = ?${values.length}`).bind(...values).first<{ id: string; processId: string | null; cnj: string | null }>();
  if (!publication) throw new HttpError("Intimação não encontrada ou sem acesso.", 404);
  if (!publication.processId) throw new HttpError("Esta intimação ainda não está vinculada a um processo cadastrado. Vincule o processo no CRM (card da intimação → Processo) antes de distribuir tarefas.", 409);
  const process = await env.DB.prepare("SELECT id, internal_code AS codigo, title AS titulo, cnj_number AS cnj FROM legal_processes WHERE id = ?1").bind(publication.processId).first<{ id: string; codigo: string; titulo: string; cnj: string | null }>();
  const rawTasks = Array.isArray(args.tarefas) ? args.tarefas : [];
  if (!rawTasks.length || rawTasks.length > 10) throw new HttpError("Informe de 1 a 10 tarefas.", 422);
  const tasks: PlanTask[] = [];
  for (const raw of rawTasks) {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const title = str(item.titulo, 200);
    const reference = str(item.responsavel, 120);
    if (!title || !reference) throw new HttpError("Cada tarefa precisa de titulo e responsavel.", 422);
    const assignee = await resolveAssignee(env, reference);
    const due = isoDate(item.prazo);
    if (item.prazo !== undefined && item.prazo !== null && item.prazo !== "" && !due) throw new HttpError("Prazo da tarefa deve ser AAAA-MM-DD.", 422);
    const priorityKey = typeof item.prioridade === "string" ? item.prioridade : "normal";
    if (!PRIORITY_MAP[priorityKey]) throw new HttpError("prioridade deve ser baixa, normal, alta ou urgente.", 422);
    tasks.push({ title, description: str(item.descricao, 1_500), assigneeId: assignee.id, assigneeName: assignee.name, dueAt: due ? new Date(`${due}T09:00:00-04:00`).toISOString() : null, priority: PRIORITY_MAP[priorityKey] });
  }
  const planId = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO mcp_plans (id, grant_id, user_id, publication_id, payload_json, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)")
    .bind(planId, principal.grantId, user.id, id, JSON.stringify({ processId: publication.processId, tasks }), new Date(Date.now() + PLAN_TTL_MS).toISOString()).run();
  await audit(env, user, "mcp.plan.proposed", "judicial_publication", id, { planId, tasks: tasks.length }).catch(() => undefined);
  return {
    plano_id: planId, expira_em_horas: 2,
    processo: process ? { codigo: process.codigo, titulo: process.titulo, cnj: process.cnj } : null,
    tarefas: tasks.map((task) => ({ titulo: task.title, descricao: task.description, responsavel: task.assigneeName, prazo: task.dueAt ? task.dueAt.slice(0, 10) : null, prioridade: task.priority })),
    aviso: "NADA foi criado ainda. Mostre esta prévia à Dra. Kariny e pergunte se ela autoriza a distribuição. Só depois chame executar_distribuicao_de_tarefas.",
  };
}

async function executePlanTool(env: AppEnv, principal: McpPrincipal, args: Args): Promise<Record<string, unknown>> {
  requireActions(principal);
  const { user } = principal;
  if (!(user.role === "admin" || (user.permissions.publications && user.permissions.tasks))) throw new HttpError("Seu usuário não pode distribuir tarefas de intimações.", 403);
  if (args.autorizado_pela_dra_kariny !== true) throw new HttpError("Sem autorização expressa da Dra. Kariny não é possível distribuir. Mostre a prévia e pergunte a ela.", 403);
  const planId = str(args.plano_id, 100);
  if (!planId) throw new HttpError("Informe o plano_id.", 422);
  const plan = await env.DB.prepare("SELECT id, user_id AS userId, publication_id AS publicationId, payload_json AS payload, status, result_json AS result, expires_at AS expiresAt FROM mcp_plans WHERE id = ?1")
    .bind(planId).first<{ id: string; userId: string; publicationId: string; payload: string; status: string; result: string | null; expiresAt: string }>();
  if (!plan || plan.userId !== user.id) throw new HttpError("Plano não encontrado.", 404);
  if (plan.status === "executed") return { ...(plan.result ? JSON.parse(plan.result) as Record<string, unknown> : {}), ja_executado: true };
  if (plan.expiresAt < new Date().toISOString()) throw new HttpError("O plano expirou. Gere uma nova prévia com propor_distribuicao_de_tarefas.", 410);
  // Reserva o plano antes de criar (execuções simultâneas não duplicam tarefas).
  const claimed = await env.DB.prepare("UPDATE mcp_plans SET status = 'executed', executed_at = ?1 WHERE id = ?2 AND status = 'pending'").bind(new Date().toISOString(), planId).run();
  if (!Number(claimed.meta?.changes ?? 0)) throw new HttpError("Este plano já está sendo executado.", 409);
  const payload = JSON.parse(plan.payload) as { processId: string; tasks: PlanTask[] };
  const created: Array<{ taskId: string; titulo: string; responsavel: string }> = [];
  try {
    for (const [index, task] of payload.tasks.entries()) {
      const request = new Request("https://internal.invalid/task", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        title: task.title, description: task.description ?? undefined, priority: task.priority, assigneeId: task.assigneeId, dueAt: task.dueAt ?? undefined, idempotencyKey: `mcp:${planId}:${index}`,
      }) });
      const response = await createPublicationTask(request, env, user, plan.publicationId);
      const body = await response.json() as { taskId: string };
      created.push({ taskId: body.taskId, titulo: task.title, responsavel: task.assigneeName });
    }
  } catch (reason) {
    // Falhou no meio: libera o plano para nova tentativa (as tarefas já criadas não duplicam: chave idempotente por item).
    await env.DB.prepare("UPDATE mcp_plans SET status = 'pending', executed_at = NULL WHERE id = ?1").bind(planId).run().catch(() => undefined);
    throw new HttpError(`A distribuição parou na tarefa ${created.length + 1}: ${reason instanceof Error ? reason.message : "falha desconhecida"}. ${created.length} tarefa(s) já criada(s); repita a execução do mesmo plano.`, 502);
  }
  const process = await env.DB.prepare("SELECT internal_code AS codigo, title AS titulo, cnj_number AS cnj FROM legal_processes WHERE id = ?1").bind(payload.processId).first<{ codigo: string; titulo: string; cnj: string | null }>();
  const byPerson = new Map<string, PlanTask[]>();
  for (const task of payload.tasks) byPerson.set(task.assigneeId, [...(byPerson.get(task.assigneeId) ?? []), task]);
  const notified: string[] = [];
  for (const [assigneeId, list] of byPerson) {
    const lines = list.map((task) => `• ${task.title}${task.dueAt ? ` (prazo ${task.dueAt.slice(0, 10).split("-").reverse().join("/")})` : ""}`).join("\n");
    await postTeamNotice(env, user, `📌 ${list.length === 1 ? "Nova tarefa" : `${list.length} novas tarefas`} de intimação para você — processo ${process?.codigo ?? ""}${process?.cnj ? ` · CNJ ${process.cnj}` : ""}\n${lines}\nDistribuição autorizada pela Dra. Kariny.`, [assigneeId]);
    notified.push(list[0].assigneeName);
  }
  const result = { criadas: created, avisados_no_chat: notified, processo: process ?? null };
  await env.DB.prepare("UPDATE mcp_plans SET result_json = ?1 WHERE id = ?2").bind(JSON.stringify(result), planId).run();
  await audit(env, user, "mcp.plan.executed", "judicial_publication", plan.publicationId, { planId, tasks: created.length, client: principal.clientName }).catch(() => undefined);
  return result;
}

export async function callMcpTool(env: AppEnv, principal: McpPrincipal, name: string, args: Args): Promise<unknown> {
  const { user } = principal;
  switch (name) {
    case "intimacoes_do_dia": return listTool(env, user, args, "day");
    case "buscar_intimacoes": return listTool(env, user, args, "search");
    case "ler_intimacao": return readTool(env, user, args);
    case "consultar_processo": return processTool(env, user, args);
    case "calcular_prazo": return calculateTool(args);
    case "consultar_djen_processo": return djenTool(env, user, args);
    case "listar_equipe": return teamTool(env);
    case "sugerir_prazo": return suggestDeadlineTool(env, principal, args);
    case "propor_distribuicao_de_tarefas": return proposePlanTool(env, principal, args);
    case "executar_distribuicao_de_tarefas": return executePlanTool(env, principal, args);
    case "enviar_relatorio_whatsapp": return sendReportTool(env, principal, args);
    default: throw new HttpError(`Ferramenta desconhecida: ${name}`, 404);
  }
}

