// Extração automática de campos de documentos da Assessoria via OpenAI Vision.
// Executado em background após o upload. Resultado persiste em accessory_process_cards +
// accessory_extracted_fields. Admin revisa e confirma via painel interno (Fase 3).

import type { AppEnv } from "./types";
import { getApiHubSecret } from "./api-hub-secrets";
import { validateExtraction, type ValidationIssue } from "./accessory-validate";

// Modelo de maior precisão por padrão; troca sem deploy de código via variável ACCESSORY_EXTRACT_MODEL.
const DEFAULT_MODEL = "gpt-4.1";
const FALLBACK_MODEL = "gpt-4o-mini";
// US$ por 1 milhão de tokens (entrada/saída): estimativa para auditoria de custo; confira em openai.com/api/pricing.
const PRICE_PER_MILLION: Record<string, { input: number; output: number }> = {
  "gpt-4.1": { input: 2, output: 8 },
  "gpt-4.1-mini": { input: 0.4, output: 1.6 },
  "gpt-4o": { input: 2.5, output: 10 },
  "gpt-4o-mini": { input: 0.15, output: 0.6 },
};
type Usage = { model: string; inputTokens: number; outputTokens: number; calls: number };
function estimateCostUsd(usage: Usage): number {
  const price = PRICE_PER_MILLION[usage.model] ?? PRICE_PER_MILLION[DEFAULT_MODEL];
  return (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1_000_000;
}
const OPENAI_URL = "https://api.openai.com/v1/chat/completions";
const EXTRACT_PROMPT = `Você é um assistente jurídico que extrai campos estruturados de documentos brasileiros ligados a processos judiciais, cobranças, comprovantes bancários, procurações e contratos.

Analise o documento anexado e devolva APENAS um JSON válido no formato:

{
  "tipoDocumento": "boleto" | "guia_recurso" | "comprovante_pagamento" | "peticao" | "procuracao" | "contrato" | "identidade" | "outro",
  "tipoDocumentoConfianca": "high" | "medium" | "low",
  "cnjNumber": "número CNJ do processo no formato NNNNNNN-DD.AAAA.J.TR.OOOO, ou null",
  "cnjConfianca": "high" | "medium" | "low",
  "processTitle": "título curto do processo (3-8 palavras) — ex: Ação de cobrança · Sérgio da Silva",
  "subject": "assunto do processo (ex: cobrança, revisão contratual, indenização)",
  "legalArea": "área do direito (ex: Cível, Trabalhista, Previdenciário, Consumidor, Família, Criminal)",
  "court": "tribunal ou órgão (ex: TJAM, TRF-1, STJ)",
  "comarca": "cidade da ação",
  "courtDivision": "vara (ex: 15ª Vara Cível de Manaus)",
  "courtBody": "órgão julgador (ex: Juiz de Direito, Relator)",
  "parte": { "nome": "parte ativa ou autor (nome completo ou razão social)", "cpfCnpj": "só dígitos" },
  "parteConfianca": "high" | "medium" | "low",
  "contraparte": { "nome": "parte passiva ou réu", "cpfCnpj": "só dígitos" },
  "contraparteConfianca": "high" | "medium" | "low",
  "valor": número em reais ou null,
  "valorConfianca": "high" | "medium" | "low",
  "dataVencimento": "YYYY-MM-DD ou null",
  "dataPagamento": "YYYY-MM-DD ou null",
  "identificacao": "texto da linha identificação, quando houver (ex: 'GUIA RECURSO PROC SERGIO DA SILVA')",
  "resumo": "1-2 frases descrevendo o documento e sua finalidade",
  "evidencias": { "cnj": "trecho LITERAL do documento onde leu o CNJ ou null", "parte": "trecho literal do nome/CPF da parte ou null", "contraparte": "trecho literal ou null", "valor": "trecho literal do valor ou null", "datas": "trecho literal das datas ou null" }
}

Regras rígidas:
- Todos os campos devem estar presentes no JSON (use null se não encontrar).
- Datas em ISO YYYY-MM-DD, sem hora.
- Valores em número decimal com ponto (ex: 999.68), sem R$ nem separador de milhar.
- CPF/CNPJ só dígitos, sem máscara.
- CNJ no formato oficial com máscara quando encontrado.
- Copie nomes, números e valores EXATAMENTE como aparecem; não "corrija" nem complete dígitos. Se um dígito estiver ilegível, retorne null + confiança "low".
- Em "evidencias" cite o trecho literal que sustenta cada campo crítico (CNJ, partes, CPF/CNPJ, valor, datas).
- Em documentos com várias páginas, considere todas; prefira o dado do cabeçalho/capa do processo ao de citações no corpo do texto.
- NUNCA invente. Se a informação não aparece de forma inequívoca no documento, retorne null + confiança "low".
- NÃO inclua texto fora do JSON. Nem backticks, nem markdown.`;

type ExtractedPayload = {
  tipoDocumento?: string;
  tipoDocumentoConfianca?: string;
  cnjNumber?: string | null;
  cnjConfianca?: string;
  processTitle?: string | null;
  subject?: string | null;
  legalArea?: string | null;
  court?: string | null;
  comarca?: string | null;
  courtDivision?: string | null;
  courtBody?: string | null;
  parte?: { nome?: string | null; cpfCnpj?: string | null };
  parteConfianca?: string;
  contraparte?: { nome?: string | null; cpfCnpj?: string | null };
  contraparteConfianca?: string;
  valor?: number | null;
  valorConfianca?: string;
  dataVencimento?: string | null;
  dataPagamento?: string | null;
  identificacao?: string | null;
  resumo?: string | null;
  evidencias?: Record<string, string | null> | null;
};

function normalizeConfidence(value: unknown): "high" | "medium" | "low" | "unknown" {
  if (value === "high" || value === "medium" || value === "low") return value;
  return "unknown";
}

async function fileToDataUrl(env: AppEnv, storageKey: string, mime: string): Promise<string | null> {
  const object = await env.MEDIA.get(storageKey);
  if (!object) return null;
  const buffer = await object.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 32_768) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 32_768, bytes.length)));
  }
  return `data:${mime};base64,${btoa(binary)}`;
}

async function callOpenAiVision(env: AppEnv, dataUrl: string, mime: string, fileName: string, usage: Usage,
  verifyDraft?: ExtractedPayload): Promise<ExtractedPayload | null> {
  const apiKey = (await getApiHubSecret(env, "OPENAI_API_KEY")) ?? env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY não configurada.");
  // OpenAI usa dois formatos no Chat Completions: imagens ("image_url") e PDFs ("file" com filename + file_data).
  const attachment = mime.startsWith("image/")
    ? { type: "image_url" as const, image_url: { url: dataUrl, detail: "high" as const } }
    : { type: "file" as const, file: { filename: fileName, file_data: dataUrl } };
  const instruction = verifyDraft
    ? EXTRACT_PROMPT + "\n\nVERIFICAÇÃO: abaixo está uma extração anterior deste mesmo documento. Releia o documento com atenção e CORRIJA qualquer campo que não esteja literalmente sustentado por ele (principalmente CNJ, CPF/CNPJ, valores e datas). Devolva o JSON completo corrigido.\n\nExtração anterior:\n" + JSON.stringify(verifyDraft)
    : EXTRACT_PROMPT;
  const call = (model: string) => fetch(OPENAI_URL, {
    method: "POST",
    headers: { "Authorization": "Bearer " + apiKey, "Content-Type": "application/json" },
    body: JSON.stringify({
      model,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "Responda somente com JSON válido conforme o schema solicitado." },
        { role: "user", content: [{ type: "text", text: instruction }, attachment] },
      ],
      temperature: 0,
      max_tokens: 2000,
    }),
  });
  let response = await call(usage.model);
  if ((response.status === 404 || response.status === 400) && usage.model !== FALLBACK_MODEL) {
    const text = await response.clone().text().catch(() => "");
    if (/model/i.test(text)) { usage.model = FALLBACK_MODEL; response = await call(FALLBACK_MODEL); }
  }
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error("OpenAI respondeu " + response.status + ": " + text.slice(0, 200));
  }
  const data = await response.json<{ choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } }>();
  usage.calls += 1;
  usage.inputTokens += data.usage?.prompt_tokens ?? 0;
  usage.outputTokens += data.usage?.completion_tokens ?? 0;
  const content = data.choices?.[0]?.message?.content;
  if (!content) return null;
  try { return JSON.parse(content) as ExtractedPayload; } catch { return null; }
}

const CRITICAL_CONFIDENCE_KEYS = ["cnjConfianca", "parteConfianca", "contraparteConfianca", "valorConfianca"] as const;
function needsVerification(payload: ExtractedPayload, issues: ValidationIssue[]): boolean {
  return issues.length > 0 || CRITICAL_CONFIDENCE_KEYS.some((key) => {
    const value = (payload as Record<string, unknown>)[key];
    return value === "low" || value === "medium";
  });
}

function alertText(issues: ValidationIssue[]): string | null {
  return issues.length ? issues.map((issue) => issue.field + ": " + issue.reason).join(" | ") : null;
}

async function persistExtractedFields(env: AppEnv, cardId: string, sourceFileId: string, payload: ExtractedPayload, issues: ValidationIssue[]): Promise<void> {
  const now = new Date().toISOString();
  // Chaves alinhadas com o formFromCard em AccessoryProcessesPage.tsx, para que a UI já leia
  // os campos extraídos ao abrir o card. Campos extras (tipoDocumento, valor, datas) também
  // são persistidos para contexto do operador.
  const fields: Array<[string, string | null, string | null, string]> = [
    ["cnj_number", payload.cnjNumber ?? null, payload.cnjNumber ?? null, normalizeConfidence(payload.cnjConfianca)],
    ["process_title", payload.processTitle ?? null, payload.processTitle ?? null, "unknown"],
    ["subject", payload.subject ?? null, payload.subject ?? null, "unknown"],
    ["legal_area", payload.legalArea ?? null, payload.legalArea ?? null, "unknown"],
    ["court", payload.court ?? null, payload.court ?? null, "unknown"],
    ["comarca", payload.comarca ?? null, payload.comarca ?? null, "unknown"],
    ["court_division", payload.courtDivision ?? null, payload.courtDivision ?? null, "unknown"],
    ["court_body", payload.courtBody ?? null, payload.courtBody ?? null, "unknown"],
    ["cpf_cnpj", payload.parte?.cpfCnpj ?? null, payload.parte?.cpfCnpj ?? null, normalizeConfidence(payload.parteConfianca)],
    ["parte_nome", payload.parte?.nome ?? null, payload.parte?.nome ?? null, normalizeConfidence(payload.parteConfianca)],
    ["contraparte_nome", payload.contraparte?.nome ?? null, payload.contraparte?.nome ?? null, normalizeConfidence(payload.contraparteConfianca)],
    ["contraparte_cpf_cnpj", payload.contraparte?.cpfCnpj ?? null, payload.contraparte?.cpfCnpj ?? null, normalizeConfidence(payload.contraparteConfianca)],
    ["tipo_documento", payload.tipoDocumento ?? null, payload.tipoDocumento ?? null, normalizeConfidence(payload.tipoDocumentoConfianca)],
    ["valor", payload.valor != null ? String(payload.valor) : null, payload.valor != null ? String(payload.valor) : null, normalizeConfidence(payload.valorConfianca)],
    ["data_vencimento", payload.dataVencimento ?? null, payload.dataVencimento ?? null, "unknown"],
    ["data_pagamento", payload.dataPagamento ?? null, payload.dataPagamento ?? null, "unknown"],
    ["identificacao", payload.identificacao ?? null, payload.identificacao ?? null, "unknown"],
    ["resumo", payload.resumo ?? null, payload.resumo ?? null, "unknown"],
    ["validacao_alertas", alertText(issues), alertText(issues), "low"],
    ["evidencias", payload.evidencias ? JSON.stringify(payload.evidencias) : null, payload.evidencias ? JSON.stringify(payload.evidencias) : null, "unknown"],
  ];
  const statements = fields
    .filter(([, raw]) => raw != null && raw.trim() !== "")
    .map(([key, raw, normalized, confidence]) =>
      env.DB.prepare(`INSERT INTO accessory_extracted_fields
        (id, card_id, field_key, raw_value, normalized_value, confidence, source_file_id, parser_version, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'openai-vision-v2', ?8, ?8)
        ON CONFLICT(card_id, field_key) DO UPDATE SET
          raw_value = excluded.raw_value,
          normalized_value = excluded.normalized_value,
          confidence = excluded.confidence,
          source_file_id = excluded.source_file_id,
          parser_version = excluded.parser_version,
          updated_at = excluded.updated_at`)
        .bind(crypto.randomUUID(), cardId, key, raw, normalized, confidence, sourceFileId, now),
    );
  if (statements.length) await env.DB.batch(statements);
}

/** Traduz erros comuns da OpenAI para algo que a equipe entende. */
export function friendlyAiError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : "falha desconhecida";
  if (/429|no credits|insufficient_quota|quota/i.test(message)) return "a conta da OpenAI está sem crédito.";
  if (/401|invalid_api_key|incorrect api key/i.test(message)) return "a chave da OpenAI é inválida.";
  if (/OPENAI_API_KEY/i.test(message)) return "a chave da OpenAI não está configurada.";
  return message.slice(0, 160);
}

async function recordEvent(env: AppEnv, submissionId: string, status: "success" | "error" | "info", detail: string | null): Promise<void> {
  try {
    await env.DB.prepare(`INSERT INTO api_hub_events (id, source, event_type, instance_ref, status, detail)
      VALUES (?1, 'accessory', 'accessory.extract', ?2, ?3, ?4)`)
      .bind(crypto.randomUUID(), submissionId, status, detail).run();
  } catch {
    // Monitor é opcional, nunca derrubar a extração.
  }
}

export async function extractSubmission(env: AppEnv, submissionId: string): Promise<{ cards: number; files: number } | null> {
  await recordEvent(env, submissionId, "info", "Extração automática iniciada.");
  const submission = await env.DB.prepare(`SELECT id, contact_id AS contactId, company_id AS companyId
    FROM accessory_submissions WHERE id = ?1`).bind(submissionId).first<{ id: string; contactId: string | null; companyId: string | null }>();
  if (!submission) throw new Error("Submission não encontrada.");
  // Processa TODOS os arquivos armazenados. Cada arquivo gera um card próprio; depois mesclamos
  // cards com o mesmo CNJ para evitar duplicatas quando múltiplos PDFs são do mesmo processo.
  const files = await env.DB.prepare(`SELECT id, storage_key AS storageKey, mime_type AS mimeType, original_name AS originalName
    FROM accessory_submission_files
    WHERE submission_id = ?1 AND status = 'stored'
    ORDER BY (mime_type = 'application/pdf') DESC, created_at ASC`)
    .bind(submissionId).all<{ id: string; storageKey: string; mimeType: string; originalName: string }>();
  if (!files.results.length) { await recordEvent(env, submissionId, "error", "Nenhum arquivo armazenado para extrair."); return null; }
  // Mapa CNJ normalizado → cardId (para merge). Arquivos sem CNJ geram card isolado.
  const cnjToCard = new Map<string, string>();
  let cardsCreated = 0;
  let filesProcessed = 0;
  const usage: Usage = { model: (env.ACCESSORY_EXTRACT_MODEL ?? "").trim() || DEFAULT_MODEL, inputTokens: 0, outputTokens: 0, calls: 0 };
  let fileIssues: ValidationIssue[] = [];
  let lastError: string | null = null;
  // Reusa 1 card já criado pelo submission inicial se ele ainda não tem extração.
  const seedCard = await env.DB.prepare(`SELECT id FROM accessory_process_cards
    WHERE submission_id = ?1 AND (normalized_cnj IS NULL OR normalized_cnj = '') LIMIT 1`).bind(submissionId).first<{ id: string }>();
  for (const file of files.results) {
    const now = new Date().toISOString();
    const dataUrl = await fileToDataUrl(env, file.storageKey, file.mimeType);
    if (!dataUrl) { lastError = `Arquivo ${file.originalName} inacessível no armazenamento.`; await recordEvent(env, submissionId, "error", `Arquivo ${file.originalName} inacessível no R2.`); continue; }
    let payload: ExtractedPayload | null = null;
    try {
      payload = await callOpenAiVision(env, dataUrl, file.mimeType, file.originalName, usage);
      fileIssues = payload ? validateExtraction(payload) : [];
      // Segunda passada só quando algo é duvidoso (custo controlado): a IA relê o documento e corrige o rascunho.
      if (payload && needsVerification(payload, fileIssues)) {
        const verified = await callOpenAiVision(env, dataUrl, file.mimeType, file.originalName, usage, payload).catch(() => null);
        if (verified) { payload = verified; fileIssues = validateExtraction(payload); }
      }
    } catch (reason) {
      lastError = friendlyAiError(reason);
      await recordEvent(env, submissionId, "error", `${file.originalName}: ${reason instanceof Error ? reason.message.slice(0, 180) : "falha IA"}`);
      continue;
    }
    if (!payload) {
      lastError = "A IA devolveu uma resposta vazia.";
      await recordEvent(env, submissionId, "error", `${file.originalName}: resposta vazia da IA.`);
      continue;
    }
    filesProcessed += 1;
    const normalizedCnj = payload.cnjNumber?.replace(/\D/g, "") ?? null;
    const cnjKey = normalizedCnj && normalizedCnj.length >= 20 ? normalizedCnj : null;
    // Decide em qual card gravar: existente com mesmo CNJ, ou novo card
    let cardId: string | null = null;
    if (cnjKey && cnjToCard.has(cnjKey)) {
      cardId = cnjToCard.get(cnjKey)!;
    } else if (!cnjKey && seedCard && cardsCreated === 0) {
      cardId = seedCard.id;
    } else {
      cardId = crypto.randomUUID();
      await env.DB.prepare(`INSERT INTO accessory_process_cards
        (id, submission_id, contact_id, company_id, status, title, normalized_cnj, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, 'processing', ?5, ?6, ?7, ?7)`)
        .bind(cardId, submissionId, submission.contactId, submission.companyId,
              payload.processTitle ?? payload.identificacao ?? file.originalName, cnjKey, now).run();
      cardsCreated += 1;
    }
    if (cnjKey) cnjToCard.set(cnjKey, cardId);
    await persistExtractedFields(env, cardId, file.id, payload, fileIssues);
    // Vincula o arquivo ao card (idempotente)
    await env.DB.prepare(`INSERT OR IGNORE INTO accessory_card_files (card_id, file_id) VALUES (?1, ?2)`)
      .bind(cardId, file.id).run();
    await env.DB.prepare(`UPDATE accessory_process_cards
      SET status = 'pending_review',
          normalized_cnj = COALESCE(?1, normalized_cnj),
          title = CASE WHEN title IS NULL OR title = '' OR title LIKE 'Documentos de %' THEN ?2 ELSE title END,
          updated_at = ?3
      WHERE id = ?4`).bind(cnjKey, payload.processTitle ?? payload.identificacao ?? file.originalName, now, cardId).run();
    await recordEvent(env, submissionId, "success", `${file.originalName}: ${payload.tipoDocumento ?? "doc"}${cnjKey ? ` · CNJ ${cnjKey.slice(0, 7)}...` : ""}`);
  }
  // Remove o seedCard original se ele continuou vazio e outros cards foram criados.
  if (seedCard && cardsCreated > 0) {
    const seedUsed = Array.from(cnjToCard.values()).includes(seedCard.id);
    if (!seedUsed) {
      const hasFields = await env.DB.prepare(`SELECT 1 FROM accessory_extracted_fields WHERE card_id = ?1 LIMIT 1`).bind(seedCard.id).first();
      if (!hasFields) await env.DB.prepare(`DELETE FROM accessory_process_cards WHERE id = ?1`).bind(seedCard.id).run();
    }
  }
  await env.DB.prepare(`UPDATE accessory_submissions SET status = 'pending_review', updated_at = ?1 WHERE id = ?2`).bind(new Date().toISOString(), submissionId).run();
  await recordEvent(env, submissionId, filesProcessed === 0 ? "error" : "success", `${filesProcessed === 0 ? "Extração FALHOU" : "Extração concluída"}: ${filesProcessed} de ${files.results.length} arquivos, ${cnjToCard.size || cardsCreated} card(s). IA ${usage.model}: ${usage.calls} chamada(s), ${usage.inputTokens} tokens de entrada, ${usage.outputTokens} de saída, custo estimado US$ ${estimateCostUsd(usage).toFixed(4)}.`);
  if (filesProcessed > 0) {
    await env.DB.prepare("UPDATE accessory_process_cards SET error_message = NULL WHERE submission_id = ?1 AND error_message LIKE 'Leitura por IA não concluída%'").bind(submissionId).run().catch(() => undefined);
  }
  if (filesProcessed === 0 && lastError) {
    // A equipe precisa ver que a leitura por IA não aconteceu (e por quê), em vez de achar que ainda está na fila.
    await env.DB.prepare("UPDATE accessory_process_cards SET error_message = ?1, updated_at = ?2 WHERE submission_id = ?3 AND status <> 'registered_and_moved'")
      .bind(`Leitura por IA não concluída: ${lastError}`.slice(0, 300), new Date().toISOString(), submissionId).run().catch(() => undefined);
  }
  // Com o nome do cliente extraído, o arquivo que já estava no Drive (ex.: em "Sem identificação") vai para a pasta do cliente.
  if (filesProcessed > 0) {
    try {
      const named = await env.DB.prepare(`SELECT card.id AS cardId, COALESCE(NULLIF(TRIM(field.normalized_value), ''), NULLIF(TRIM(field.raw_value), '')) AS name
        FROM accessory_process_cards card JOIN accessory_extracted_fields field ON field.card_id = card.id AND field.field_key = 'parte_nome'
        WHERE card.submission_id = ?1`).bind(submissionId).all<{ cardId: string; name: string | null }>();
      const { organizeCardFilesInDrive } = await import("./accessory-drive");
      for (const row of named.results ?? []) if (row.name) await organizeCardFilesInDrive(env, row.cardId, row.name).catch(() => undefined);
    } catch { /* o arquivo continua guardado; a equipe pode organizar pela tela */ }
  }
  return { cards: cnjToCard.size || cardsCreated, files: filesProcessed };
}
