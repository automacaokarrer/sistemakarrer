/**
 * Prazos recursais PADRÃO por tipo de ato, para a Controladoria sugerir quando o texto da intimação não informa prazo
 * (sentenças, acórdãos e decisões não trazem "prazo de N dias").
 *
 * IMPORTANTE: são SUGESTÕES com base legal indicada, nunca prazo confirmado. Cada resultado carrega `validated: false`
 * até a advogada responsável validar a tabela; a tela deve mostrar "sugerido — conferir". Não cobre processo criminal,
 * prazo em dobro (Fazenda Pública, Defensoria), litisconsórcio com advogados diferentes, suspensão nem feriado local.
 */
import type { DocumentKind } from "./djen-structured";

export interface RecursalSuggestion {
  key: string;
  label: string;
  days: number;
  method: "business" | "calendar";
  /** Dispositivo legal que fundamenta o prazo padrão. */
  basis: string;
  validated: false;
}

export interface RecursalContext {
  docKind: DocumentKind;
  tribunal?: string | null;
  classe?: string | null;
  courtBody?: string | null;
}

type Regime = "civel" | "juizado" | "trabalhista" | "criminal";

function plain(value: string | null | undefined): string {
  return (value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function regimeOf(context: RecursalContext): Regime {
  const classe = plain(context.classe);
  const body = plain(context.courtBody);
  const tribunal = plain(context.tribunal);
  if (/^trt|^tst/.test(tribunal) || /trabalh/.test(classe) || /do trabalho/.test(body)) return "trabalhista";
  if (/penal|criminal|habeas|inquerito|execucao penal/.test(classe) || /criminal|penal/.test(body)) return "criminal";
  if (/juizado|turma recursal|recurso inominado/.test(classe) || /juizado|turma recursal/.test(body)) return "juizado";
  return "civel";
}

const suggestion = (key: string, label: string, days: number, basis: string, method: "business" | "calendar" = "business"): RecursalSuggestion => ({ key, label, days, method, basis, validated: false });

/** Recursos cabíveis (e seus prazos padrão) contra o ato publicado, do mais urgente para o menos urgente. */
export function suggestRecursalDeadlines(context: RecursalContext): RecursalSuggestion[] {
  const regime = regimeOf(context);
  if (regime === "criminal") return [];
  const kind = context.docKind;

  if (regime === "trabalhista") {
    if (kind === "sentenca") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "CLT, art. 897-A"), suggestion("recurso_ordinario", "Recurso ordinário", 8, "CLT, art. 895")];
    if (kind === "acordao") return [suggestion("embargos_declaracao", "Embargos de declaração (acórdão)", 5, "CLT, art. 897-A"), suggestion("recurso_revista", "Recurso de revista", 8, "CLT, art. 896")];
    return [];
  }

  if (regime === "juizado") {
    if (kind === "sentenca") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "Lei 9.099/95, art. 49"), suggestion("recurso_inominado", "Recurso inominado", 10, "Lei 9.099/95, art. 42")];
    if (kind === "acordao") return [suggestion("embargos_declaracao", "Embargos de declaração (acórdão)", 5, "Lei 9.099/95, art. 49"), suggestion("recurso_extraordinario", "Recurso extraordinário", 15, "CPC, art. 1.003, §5º")];
    if (kind === "decisao" || kind === "decisao_monocratica") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "Lei 9.099/95, art. 49")];
    return [];
  }

  if (kind === "sentenca") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "CPC, art. 1.023"), suggestion("apelacao", "Apelação", 15, "CPC, arts. 1.003, §5º, e 1.009")];
  if (kind === "acordao") return [suggestion("embargos_declaracao", "Embargos de declaração (acórdão)", 5, "CPC, art. 1.023"), suggestion("recurso_especial", "Recurso especial / extraordinário", 15, "CPC, arts. 1.003, §5º, e 1.029")];
  if (kind === "decisao_monocratica") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "CPC, art. 1.023"), suggestion("agravo_interno", "Agravo interno", 15, "CPC, art. 1.021")];
  if (kind === "decisao") return [suggestion("embargos_declaracao", "Embargos de declaração", 5, "CPC, art. 1.023"), suggestion("agravo_instrumento", "Agravo de instrumento (se cabível)", 15, "CPC, arts. 1.015 e 1.003, §5º")];
  return [];
}
