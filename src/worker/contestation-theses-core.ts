// Biblioteca de teses (puro e seguro para o navegador): validação do texto, variáveis e escolha da versão certa por rito/empreendimento.

import { fieldDef } from "./contestation-data";
import { thesisEntry } from "./contestation-strategy";

export type ThesisStatus = "draft" | "reviewed";
export type ThesisRito = "any" | "juizado" | "comum";
export interface ThesisRow {
  id: string; key: string; scopeRito: ThesisRito; scopeEmpreendimento: string | null; title: string; body: string;
  status: ThesisStatus; version: number; reviewedBy: string | null; reviewedByName?: string | null; reviewedAt: string | null; source: "manual" | "claude"; updatedAt: string;
}

export class ThesisError extends Error {
  constructor(message: string, readonly status = 422) { super(message); this.name = "ThesisError"; }
}

export const MAX_THESIS_BODY = 30_000;
const VARIABLE = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Variáveis aceitas no texto: a chave de um campo do caso, entre chaves duplas (ex.: {{partes.cliente}}). */
export function thesisVariables(body: string): string[] {
  return [...new Set([...body.matchAll(VARIABLE)].map((match) => match[1]))];
}

export function unknownVariables(body: string): string[] {
  return thesisVariables(body).filter((name) => !fieldDef(name));
}

export interface ThesisInput { key?: unknown; scopeRito?: unknown; scopeEmpreendimento?: unknown; title?: unknown; body?: unknown }
export interface ThesisClean { key: string; scopeRito: ThesisRito; scopeEmpreendimento: string | null; title: string; body: string }

const clean = (value: unknown, max: number): string => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim().slice(0, max) : "";

/** Valida o que a pessoa (ou o Claude) enviou. O texto só pode usar variáveis que existem nos campos do caso. */
export function normalizeThesisInput(input: ThesisInput, options: { requireBody?: boolean } = {}): ThesisClean {
  const key = clean(input.key, 60);
  const entry = thesisEntry(key);
  if (!entry) throw new ThesisError("Bloco desconhecido: escolha um bloco do catálogo.");
  const scopeRito = input.scopeRito === "juizado" || input.scopeRito === "comum" ? input.scopeRito : "any";
  const scopeEmpreendimento = clean(input.scopeEmpreendimento, 80) || null;
  const title = clean(input.title, 160) || entry.title;
  const body = typeof input.body === "string" ? input.body.replace(/\r\n/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ").trim() : "";
  if (options.requireBody !== false && !body) throw new ThesisError("Escreva o texto da tese.");
  if (body.length > MAX_THESIS_BODY) throw new ThesisError(`O texto da tese deve ter no máximo ${MAX_THESIS_BODY} caracteres.`);
  const unknown = unknownVariables(body);
  if (unknown.length) throw new ThesisError(`Variável desconhecida no texto: ${unknown.slice(0, 5).map((name) => `{{${name}}}`).join(", ")}. Use a chave de um campo do caso (ex.: {{partes.cliente}}).`);
  return { key, scopeRito, scopeEmpreendimento, title, body };
}

const norm = (value: string | null | undefined): string => (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

/**
 * Escolhe a versão do bloco para o caso: a mais específica (empreendimento + rito) vence; entre iguais, a revisada vence o rascunho.
 * Devolve null quando a biblioteca não tem texto para o bloco.
 */
export function pickThesis(rows: ThesisRow[], key: string, rito: string | null, empreendimento: string | null): ThesisRow | null {
  const wanted = norm(empreendimento);
  let best: { row: ThesisRow; score: number } | null = null;
  for (const row of rows) {
    if (row.key !== key || !row.body.trim()) continue;
    const ritoMatch = row.scopeRito === "any" ? 0 : row.scopeRito === rito ? 2 : -1;
    const empMatch = !row.scopeEmpreendimento ? 0 : wanted && norm(row.scopeEmpreendimento) === wanted ? 4 : -1;
    if (ritoMatch < 0 || empMatch < 0) continue;
    const score = ritoMatch + empMatch + (row.status === "reviewed" ? 0.5 : 0);
    if (!best || score > best.score) best = { row, score };
  }
  return best?.row ?? null;
}

export type ThesisCoverage = { kind: "reviewed"; row: ThesisRow } | { kind: "draft"; row: ThesisRow } | { kind: "missing"; row: null };
export function thesisCoverage(rows: ThesisRow[], key: string, rito: string | null, empreendimento: string | null): ThesisCoverage {
  const row = pickThesis(rows, key, rito, empreendimento);
  if (!row) return { kind: "missing", row: null };
  return row.status === "reviewed" ? { kind: "reviewed", row } : { kind: "draft", row };
}
