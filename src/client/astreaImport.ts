import * as XLSX from "xlsx";

export type ImportProcess = {
  title: string;
  cnjNumber: string | null;
  legalArea: string | null;
  actionType: string | null;
  subject: string | null;
  situation: string | null;
  comarca: string | null;
  courtDivision: string | null;
  instance: string | null;
  distributionDate: string | null;
  notes: string | null;
  internalNotes: string | null;
  tags: Array<{ kind: string; value: string }> | null;
  financial: Record<string, string> | null;
  parties: Array<{ name: string; role: string; label?: string; polo?: string }> | null;
  status: "active" | "closed";
};

function cleanField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  const s = String(value).trim();
  if (!s || s === "null") return null;
  return s;
}

function parseBrDate(value: unknown): string | null {
  const s = cleanField(value);
  if (!s) return null;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

function parseParties(row: Record<string, unknown>): ImportProcess["parties"] {
  const parties: Array<{ name: string; role: string; label?: string; polo?: string }> = [];
  const client = cleanField(row["Cliente"]);
  const role = cleanField(row["Papel do cliente"]) || "Cliente";
  if (client) parties.push({ name: client, role: "client", polo: role });
  const outrosClientes = cleanField(row["Outros clientes"]);
  if (outrosClientes) for (const nm of outrosClientes.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) parties.push({ name: nm, role: "client" });
  const envolvidos = cleanField(row["Outros envolvidos"]);
  if (envolvidos) {
    for (const entry of envolvidos.split(/,\s*(?=[A-ZÁÉÍÓÚÂÊÔÃÕÇ])/)) {
      const m = entry.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      if (m) {
        const name = m[1].trim();
        const label = m[2].trim().toLowerCase();
        let partyRole = "opponent";
        if (label.includes("advog")) partyRole = "lawyer_other";
        else if (label.includes("juiz")) partyRole = "judge";
        parties.push({ name, role: partyRole, label });
      } else {
        const nm = entry.trim();
        if (nm) parties.push({ name: nm, role: "opponent" });
      }
    }
  }
  return parties.length ? parties : null;
}

function parseFinancial(row: Record<string, unknown>): ImportProcess["financial"] {
  const fin: Record<string, string> = {};
  for (const [key, col] of [["valorOriginal", "Valor original"], ["valorTotalEnvolvido", "Valor total envolvido"], ["valorTotalProvisao", "Valor total da provisão"], ["valorCausa", "Valor da causa"], ["valorCondenacao", "Valor da condenação"]] as const) {
    const raw = cleanField(row[col]);
    if (raw && raw !== "R$ 0,00") fin[key] = raw;
  }
  return Object.keys(fin).length ? fin : null;
}

function parseTags(row: Record<string, unknown>): ImportProcess["tags"] {
  const tags: Array<{ kind: string; value: string }> = [];
  const pasta = cleanField(row["Pasta"]);
  if (pasta) tags.push({ kind: "folder", value: pasta });
  const etiq = cleanField(row["Etiquetas"]);
  if (etiq) for (const t of etiq.split(/[,;]/).map((x) => x.trim()).filter(Boolean)) tags.push({ kind: "label", value: t });
  return tags.length ? tags : null;
}

function buildNotes(row: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const obs = cleanField(row["Observações"]);
  if (obs) parts.push(obs);
  const detalhes = cleanField(row["Detalhes"]);
  if (detalhes) parts.push("Detalhes: " + detalhes);
  const url = cleanField(row["URL do Processo"]);
  if (url) parts.push("URL: " + url);
  const ultimo = cleanField(row["Descrição do último histórico"]);
  const ultimoData = cleanField(row["Data do último histórico"]);
  if (ultimo) {
    const stripped = ultimo.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    parts.push(`Último histórico (${ultimoData || "s/d"}): ${stripped}`);
  }
  return parts.length ? parts.join("\n\n") : null;
}

function buildInternalNotes(row: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const pasta = cleanField(row["Pasta"]);
  if (pasta) parts.push("Pasta Astrea: " + pasta);
  const papel = cleanField(row["Papel do cliente"]);
  if (papel) parts.push("Papel do cliente: " + papel);
  const resp = cleanField(row["Responsável"]);
  if (resp) parts.push("Responsável (Astrea): " + resp);
  const numJuizo = cleanField(row["Número do Juízo"]);
  if (numJuizo) parts.push("Número do juízo: " + numJuizo);
  const instOrig = cleanField(row["Instância Original"]);
  if (instOrig && instOrig !== cleanField(row["Instância Atual"])) parts.push("Instância original: " + instOrig);
  return parts.length ? parts.join("\n") : null;
}

function buildSituation(row: Record<string, unknown>): string | null {
  const parts: string[] = [];
  const dec = cleanField(row["Decisão do processo"]);
  if (dec) parts.push("Decisão: " + dec);
  const res = cleanField(row["Resultado do processo"]);
  if (res) parts.push("Resultado: " + res);
  return parts.length ? parts.join(" · ") : null;
}

export async function parseAstreaWorkbook(file: File): Promise<ImportProcess[]> {
  const buffer = await file.arrayBuffer();
  const wb = XLSX.read(buffer, { type: "array" });
  const sheetName = wb.SheetNames[0];
  if (!sheetName) throw new Error("Planilha vazia");
  const sheet = wb.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: null, raw: false });
  const processes: ImportProcess[] = [];
  const seenCnj = new Set<string>();
  for (const row of rows) {
    const title = cleanField(row["Título"]);
    if (!title) continue;
    const cnjRaw = cleanField(row["Número"]);
    if (cnjRaw) {
      const digits = cnjRaw.replace(/\D/g, "");
      if (digits.length === 20) {
        if (seenCnj.has(digits)) continue;
        seenCnj.add(digits);
      }
    }
    processes.push({
      title,
      cnjNumber: cnjRaw,
      legalArea: cleanField(row["Matéria"]),
      actionType: cleanField(row["Ação"]),
      subject: cleanField(row["Objeto"]),
      situation: buildSituation(row),
      comarca: cleanField(row["Foro"]),
      courtDivision: cleanField(row["Vara"]),
      instance: cleanField(row["Instância Atual"]),
      distributionDate: parseBrDate(row["Data de distribuição"]),
      notes: buildNotes(row),
      internalNotes: buildInternalNotes(row),
      tags: parseTags(row),
      financial: parseFinancial(row),
      parties: parseParties(row),
      status: cleanField(row["Data de Encerramento"]) ? "closed" : "active",
    });
  }
  return processes;
}

export function detectFormat(file: File): "astrea" | "unknown" {
  const name = file.name.toLowerCase();
  if (name.endsWith(".xlsx") || name.endsWith(".xls")) return "astrea";
  return "unknown";
}
