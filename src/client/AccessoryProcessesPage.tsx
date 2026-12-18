import { AlertCircle, BriefcaseBusiness, Building2, ChevronRight, FileText, FolderOpen, LoaderCircle, Mail, Phone, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Trash2, UploadCloud, X } from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { api } from "./api";
import { QuotaPanel, useGenerationQuota } from "./GenerationQuota";
import { emptyForm, ProcessFormModal, type LawyerOption, type ParentProcessOption, type ProcessForm, type UserOption } from "./ProcessesPage";
import { maskBrazilianPhone, maskCnpj } from "./masks";
import type { Contact, User } from "./types";

type AccessoryCard = {
  id: string;
  submissionId: string;
  contactId: string | null;
  companyId: string | null;
  contactName: string | null;
  companyCnpj: string | null;
  companyLegalName?: string | null;
  companyTradeName?: string | null;
  processId: string | null;
  status: string;
  title: string | null;
  normalizedCnj: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  fileCount: number;
  extractedFieldCount: number;
  // Enriquecimento do card: o que a equipe precisa ver sem abrir.
  clientName?: string | null;
  documentType?: string | null;
  deadline?: string | null;
  pointsToCheck?: string | null;
  unpreparedFiles?: number;
  filesInDrive?: number;
  analysisStatus?: string | null;
  needsAttention?: number;
};

type AccessoryCardDetail = AccessoryCard & {
  contactPhone: string | null;
  contactEmail: string | null;
  files: Array<{ id: string; originalName: string; mimeType: string; fileSize: number; status: string; errorMessage: string | null; createdAt: string; driveWebUrl?: string | null; driveFolderId?: string | null; driveSyncStatus?: string | null }>;
  extractedFields: Array<{ id: string; fieldKey: string; rawValue: string | null; normalizedValue: string | null; confidence: string; reviewStatus: string; sourceFileId: string | null; sourcePage: number | null; sourceSnippet: string | null }>;
};

type Notice = { message: string; tone: "success" | "error" } | null;

type AccessState = {
  active: boolean;
  access: {
    id: string;
    contactId: string | null;
    companyId: string | null;
    contactName: string | null;
    companyLegalName?: string | null;
    companyTradeName?: string | null;
    companyCnpj?: string | null;
    expiresAt: string;
    createdAt: string;
    token?: string;
    intakeUrl?: string | null;
  } | null;
  links?: Array<{ id: string; companyId: string | null; contactName: string | null; companyCnpj?: string | null; createdAt: string }>;
};

type AccessoryCompany = {
  id: string;
  legalName: string;
  tradeName: string | null;
  cnpj: string;
  phone: string | null;
  email: string | null;
  responsibleName: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
};

type CompanyForm = {
  legalName: string;
  tradeName: string;
  cnpj: string;
  phone: string;
  email: string;
  responsibleName: string;
};

const emptyCompanyForm: CompanyForm = { legalName: "", tradeName: "", cnpj: "", phone: "", email: "", responsibleName: "" };

const statusLabels: Record<string, string> = {
  received: "Recebido",
  importing: "Importando",
  processing: "Em análise",
  pending_review: "Aguardando validação",
  ready_to_register: "Pronto para cadastrar",
  registration_started: "Cadastro iniciado",
  import_error: "Com erro",
  registered_and_moved: "Cadastrado",
};

function statusLabel(status: string): string { return statusLabels[status] ?? status.replaceAll("_", " "); }

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("pt-BR", { timeZone: "America/Manaus", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatBytes(value: number): string {
  if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

/** 20 dígitos viram 0000000-00.0000.0.00.0000, como o sistema mostra em todo lugar. */
function formatCnj(value: string | null | undefined): string {
  const d = (value ?? "").replace(/\D/g, "");
  return d.length === 20 ? `${d.slice(0, 7)}-${d.slice(7, 9)}.${d.slice(9, 13)}.${d.slice(13, 14)}.${d.slice(14, 16)}.${d.slice(16)}` : value ?? "";
}

function formatCnpj(value: string | null | undefined): string {
  const digits = (value ?? "").replace(/\D/g, "");
  return digits.length === 14 ? `${digits.slice(0, 2)}.${digits.slice(2, 5)}.${digits.slice(5, 8)}/${digits.slice(8, 12)}-${digits.slice(12)}` : value ?? "";
}

/** Pasta do cliente no Google Drive: confirma o nome (extraído pela IA ou digitado) e guarda os arquivos nela. */
function DriveClientFolder({ card, onSaved }: { card: AccessoryCardDetail; onSaved: () => void }) {
  const extracted = extractedValue(card.extractedFields, ["parte_nome"]);
  const [name, setName] = useState(extracted);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  const folderId = card.files.find((file) => file.driveFolderId)?.driveFolderId ?? null;
  const [folderUrl, setFolderUrl] = useState<string | null>(folderId ? `https://drive.google.com/drive/folders/${folderId}` : null);
  async function save() {
    if (busy) return;
    if (!name.trim()) { setMessage({ text: "Digite o nome do cliente para criar a pasta.", tone: "error" }); return; }
    setBusy(true);
    setMessage(null);
    try {
      const result = await api<{ clientFolder?: string; moved?: number; folderUrl?: string | null; waitingUpload?: number }>(`/api/accessory/process-cards/${encodeURIComponent(card.id)}/drive-folder`, { method: "POST", body: JSON.stringify({ clientName: name.trim() }) });
      if (result.folderUrl) setFolderUrl(result.folderUrl);
      const waiting = Number(result.waitingUpload ?? 0);
      setMessage({ text: Number(result.moved ?? 0) > 0 ? `Arquivos guardados na pasta "${result.clientFolder}".${waiting ? ` ${waiting} ainda vai subir ao Drive.` : ""}` : "Nenhum arquivo estava no Drive ainda; ele irá para a pasta quando subir.", tone: "success" });
      onSaved();
    } catch (reason) {
      setMessage({ text: reason instanceof Error ? reason.message : "Não foi possível organizar a pasta no Drive.", tone: "error" });
    } finally { setBusy(false); }
  }
  return <section className="accessory-review-section accessory-drive-folder"><header><div><strong>Pasta do cliente no Drive</strong><small>Os arquivos ficam em Assessoria / mês / nome do cliente.</small></div><FolderOpen size={19} /></header>
    <div className="accessory-drive-folder-row"><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome do cliente (ex.: Rafaela Brilhante da Cunha)" aria-label="Nome do cliente para a pasta do Drive" disabled={busy} /><button type="button" className="primary" onClick={() => void save()} disabled={busy}>{busy ? "Salvando..." : "Salvar na pasta do cliente"}</button>{folderUrl && <a className="outline" href={folderUrl} target="_blank" rel="noopener noreferrer">Abrir pasta</a>}</div>
    {!extracted && <small className="accessory-drive-folder-hint">A IA não identificou o cliente neste documento; confirme o nome acima.</small>}
    {message && <p className={`accessory-drive-folder-message ${message.tone}`} role={message.tone === "error" ? "alert" : "status"}>{message.text}</p>}
  </section>;
}

function extractedValue(fields: AccessoryCardDetail["extractedFields"], keys: string[]): string {
  const field = fields.find((item) => keys.includes(item.fieldKey));
  return field?.normalizedValue?.trim() || field?.rawValue?.trim() || "";
}

function formFromCard(card: AccessoryCardDetail): ProcessForm {
  // O agente grava o número do processo NO CARD (normalized_cnj), não como campo extraído: sem este fallback o
  // formulário de cadastro abria com o número vazio, que é justamente o que não pode acontecer.
  const cnjFromCard = card.normalizedCnj ? formatCnj(card.normalizedCnj) : "";
  const cnjNumber = extractedValue(card.extractedFields, ["cnj", "cnj_number", "numero_cnj", "numero_do_processo", "processo"]) || cnjFromCard;
  const title = extractedValue(card.extractedFields, ["title", "process_title", "processo_titulo"]) || card.title || "Processo recebido";
  // O "cliente" do processo é a PARTE extraída do documento (ex: Sérgio da Silva),
  // nunca a empresa que enviou pela Assessoria (ex: DNA). A Assessoria aparece como contexto nas notas.
  const parteNome = extractedValue(card.extractedFields, ["parte_nome", "client_name", "parte"]);
  const parteDoc = extractedValue(card.extractedFields, ["cpf_cnpj", "cnpj", "cpf", "client_document", "document"]);
  const contrapartNome = extractedValue(card.extractedFields, ["contraparte_nome", "contraparte"]);
  const assessoria = card.companyTradeName ?? card.companyLegalName ?? "Assessoria";
  const tipo = extractedValue(card.extractedFields, ["tipo_documento"]);
  const resumo = extractedValue(card.extractedFields, ["resumo"]);
  return {
    ...emptyForm,
    title,
    cnjNumber,
    subject: extractedValue(card.extractedFields, ["subject", "assunto"]),
    legalArea: extractedValue(card.extractedFields, ["legal_area", "area_juridica"]),
    court: extractedValue(card.extractedFields, ["court", "tribunal"]),
    comarca: extractedValue(card.extractedFields, ["comarca", "city"]),
    courtDivision: extractedValue(card.extractedFields, ["court_division", "vara"]),
    courtBody: extractedValue(card.extractedFields, ["court_body", "orgao_julgador"]),
    clientParty: parteNome,
    clientDocument: parteDoc,
    clientContactId: null,
    activeParty: parteNome,
    passiveParty: contrapartNome,
    notes: [
      `Recebido via Assessoria ${assessoria}${card.companyCnpj ? ` (CNPJ ${card.companyCnpj})` : ""}.`,
      tipo ? `Tipo de documento: ${tipo}.` : "",
      // Lidos pelo agente a partir de 18/12/2026: num mandado é isto que mais importa, e antes não tinha onde aparecer.
      extractedValue(card.extractedFields, ["classe_processual"]) ? `Classe: ${extractedValue(card.extractedFields, ["classe_processual"])}.` : "",
      extractedValue(card.extractedFields, ["prazo"]) ? `PRAZO: ${extractedValue(card.extractedFields, ["prazo"])}` : "",
      extractedValue(card.extractedFields, ["data_recebimento"]) ? `Recebido em: ${extractedValue(card.extractedFields, ["data_recebimento"])} (confira a data escrita à mão no documento).` : "",
      extractedValue(card.extractedFields, ["decisao"]) ? `Decisão: ${extractedValue(card.extractedFields, ["decisao"])}` : "",
      extractedValue(card.extractedFields, ["multa"]) ? `Multa: ${extractedValue(card.extractedFields, ["multa"])}` : "",
      extractedValue(card.extractedFields, ["juiz"]) ? `Juiz(a): ${extractedValue(card.extractedFields, ["juiz"])}.` : "",
      resumo ? `Resumo: ${resumo}` : "",
      "Valide os dados extraídos antes de salvar.",
    ].filter(Boolean).join(" "),
  };
}

function processParties(form: ProcessForm): Array<{ name: string; role: string; document?: string; contactId?: string }> {
  const parties: Array<{ name: string; role: string; document?: string; contactId?: string }> = [];
  if (form.clientParty.trim()) parties.push({ name: form.clientParty.trim(), role: "client", document: form.clientDocument.trim() || undefined, contactId: form.clientContactId ?? undefined });
  if (form.activeParty.trim()) parties.push({ name: form.activeParty.trim(), role: "active" });
  if (form.passiveParty.trim()) parties.push({ name: form.passiveParty.trim(), role: "passive" });
  for (const name of form.thirdParties.split(/\r?\n/).map((item) => item.trim()).filter(Boolean).slice(0, 20)) parties.push({ name, role: "third_party" });
  return parties;
}




/** Nome em português de cada campo lido, e a ordem em que a advogada espera ler. */
const FIELD_LABELS: Record<string, string> = {
  process_title: "Título do processo", cnj: "Número do processo", classe_processual: "Classe processual",
  subject: "Assunto", legal_area: "Área", court: "Tribunal", comarca: "Comarca",
  court_division: "Vara", court_body: "Órgão julgador",
  parte_nome: "Cliente (autor)", cpf_cnpj: "CPF/CNPJ do cliente",
  contraparte_nome: "Parte contrária", contraparte_cpf_cnpj: "CPF/CNPJ da parte contrária",
  outras_partes: "Demais partes",
  tipo_documento: "Tipo de documento", identificacao: "Identificação do documento",
  data_documento: "Data do documento", data_recebimento: "Data de recebimento",
  prazo: "Prazo", prazo_dias: "Prazo (dias)", data_vencimento: "Vencimento", data_pagamento: "Pagamento",
  decisao: "Decisão", juiz: "Juiz(a)", multa: "Multa", valor: "Valor",
  resumo: "Resumo", validacao_alertas: "Pontos a conferir",
};
/** Grupos na ordem de leitura: o prazo primeiro, porque é o que corre. */
const FIELD_GROUPS: Array<{ title: string; keys: string[] }> = [
  { title: "Prazo e decisão", keys: ["prazo", "prazo_dias", "data_recebimento", "decisao", "multa", "juiz"] },
  { title: "Processo", keys: ["cnj", "process_title", "classe_processual", "subject", "legal_area", "court", "court_body", "court_division", "comarca"] },
  { title: "Partes", keys: ["parte_nome", "cpf_cnpj", "contraparte_nome", "contraparte_cpf_cnpj", "outras_partes"] },
  { title: "Documento", keys: ["tipo_documento", "identificacao", "data_documento", "valor", "data_vencimento", "data_pagamento", "resumo"] },
];
/** Campos de texto longo ocupam a linha inteira; o resto fica em duas colunas. */
const WIDE_FIELDS = new Set(["decisao", "resumo", "process_title", "validacao_alertas", "prazo", "identificacao"]);

/** Dados lidos pelo agente, em português, agrupados e com os pontos a conferir em lista. */
function ExtractedData({ fields }: { fields: AccessoryCardDetail["extractedFields"] }) {
  const byKey = new Map(fields.map((field) => [field.fieldKey, field]));
  const valueOf = (key: string) => (byKey.get(key)?.normalizedValue || byKey.get(key)?.rawValue || "").trim();
  const alerts = valueOf("validacao_alertas");
  // O agente separa os pontos por " · "; vira lista, que é muito mais fácil de conferir item a item.
  const alertItems = alerts ? alerts.split(/\s+·\s+/).map((item) => item.trim()).filter(Boolean) : [];
  const shown = new Set<string>(["validacao_alertas"]);
  const groups = FIELD_GROUPS.map((group) => {
    const items = group.keys.filter((key) => valueOf(key)).map((key) => { shown.add(key); return key; });
    return { title: group.title, items };
  }).filter((group) => group.items.length > 0);
  // Campo que o agente mandou e que não está em nenhum grupo não pode sumir da tela.
  const extras = fields.filter((field) => !shown.has(field.fieldKey) && (field.normalizedValue || field.rawValue)).map((field) => field.fieldKey);
  if (extras.length) groups.push({ title: "Outros dados", items: extras });

  return <div className="accessory-data">
    {groups.map((group) => <section key={group.title} className="accessory-data-group">
      <h4>{group.title}</h4>
      <div className="accessory-data-grid">
        {group.items.map((key) => <div key={key} className={WIDE_FIELDS.has(key) ? "wide" : ""}>
          <span>{FIELD_LABELS[key] ?? key.replaceAll("_", " ")}</span>
          <strong>{valueOf(key)}</strong>
        </div>)}
      </div>
    </section>)}
    {alertItems.length > 0 && <section className="accessory-data-group accessory-data-alerts">
      <h4><AlertCircle size={14} /> Pontos a conferir <em>({alertItems.length})</em></h4>
      <ul>{alertItems.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </section>}
  </div>;
}

/**
 * Card da lista. Enriquecido em 18/12/2026 para mostrar sem precisar abrir: de quem é o documento, que documento
 * é, o número do processo, o prazo e o que ficou para conferir. Segue a receita visual da casa (ícone 40px em
 * gradiente, pílulas extraídas do dado, selo de situação, modo escuro pareado).
 */
function AccessoryCardItem({ card, onOpen, onDelete }: { card: AccessoryCard; onOpen: () => void; onDelete: () => void }) {
  // O documento pode trazer mais de um autor; o card mostra o primeiro e avisa quantos faltam, sem virar lista.
  const nomes = (card.clientName ?? "").split(/\s*[;,]\s*/).map((item) => item.trim()).filter(Boolean);
  const cliente = nomes[0] ?? "";
  const maisNomes = nomes.length > 1 ? nomes.length - 1 : 0;
  const cnj = card.normalizedCnj ? formatCnj(card.normalizedCnj) : "";
  const prazoDias = card.deadline?.match(/(\d+)\s*dias?/i)?.[1] ?? "";
  const analisando = card.analysisStatus === "queued" || card.analysisStatus === "running";
  const semPreparo = Number(card.unpreparedFiles ?? 0) > 0;
  const pontos = card.pointsToCheck ? card.pointsToCheck.split(/\s+·\s+/).filter((item) => item.trim()).length : 0;
  return <article className="card accessory-intake-card" onClick={onOpen}>
    <header>
      <span className={`accessory-status accessory-status-${card.status.replaceAll("_", "-")}`}><i />{statusLabel(card.status)}</span>
      <time>{formatDateTime(card.updatedAt)}</time>
      <button type="button" className="icon-button accessory-card-delete" aria-label="Apagar card" title="Apagar card"
        onClick={(event) => { event.stopPropagation(); onDelete(); }}><Trash2 size={15} /></button>
    </header>
    <div className="accessory-card-icon"><BriefcaseBusiness size={20} /></div>
    <h2>{cliente || card.title || `Documentos de ${card.contactName || "cliente"}`}{maisNomes > 0 && <em className="accessory-card-more"> e mais {maisNomes}</em>}</h2>
    <p className="accessory-card-contact">{card.documentType || "Documentação recebida"}{card.contactName ? ` · ${card.contactName}` : ""}</p>
    <div className="accessory-card-pills">
      {cnj && <span className="accessory-pill cnj" title="Número do processo"><BriefcaseBusiness size={12} /> {cnj}</span>}
      {prazoDias && <span className="accessory-pill prazo" title={card.deadline ?? ""}><AlertCircle size={12} /> {prazoDias} dias</span>}
      {Number(card.filesInDrive ?? 0) > 0 && <span className="accessory-pill drive" title="Cópia guardada no Google Drive"><FolderOpen size={12} /> no Drive</span>}
      {analisando && <span className="accessory-pill analisando"><LoaderCircle size={12} className="spin" /> analisando</span>}
      {semPreparo && <span className="accessory-pill pendente" title="O documento precisa ser preparado para a leitura automática"><AlertCircle size={12} /> preparar</span>}
      {Number(card.needsAttention ?? 0) > 0 && <span className="accessory-pill novo" title="Chegou documento novo num processo que já estava cadastrado"><AlertCircle size={12} /> documento novo</span>}
      {pontos > 0 && <span className="accessory-pill conferir" title="Abra o card para ler cada ponto"><AlertCircle size={12} /> {pontos} a conferir</span>}
    </div>

    <div className="accessory-card-meta">
      <span><FileText size={13} /> {card.fileCount} {card.fileCount === 1 ? "arquivo" : "arquivos"}</span>
      <span><ShieldCheck size={13} /> {card.extractedFieldCount} {card.extractedFieldCount === 1 ? "dado lido" : "dados lidos"}</span>
    </div>
    <footer><span>{card.processId ? "Processo vinculado" : card.extractedFieldCount > 0 ? "Pronto para cadastrar" : "Aguardando leitura"}</span><ChevronRight size={16} /></footer>
  </article>;
}

interface UnpreparedFile { id: string; originalName: string; fileSize: number; pages: number }

/**
 * Preparo retroativo dos documentos recebidos antes de 18/12/2026: eles chegaram sem as páginas preparadas, e o
 * agente da nuvem não consegue lê-los (a sandbox dele não alcança o nosso domínio, então o texto e a imagem de
 * cada página precisam chegar prontos). Aqui quem prepara é este navegador, com o mesmo pdf.js da Inicial.
 * Envio novo já vem preparado pela própria página pública: isto é só para o que ficou para trás.
 */
function PrepararDocumentos() {
  const [files, setFiles] = useState<UnpreparedFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const load = useCallback(async () => {
    try {
      const result = await api<{ files: UnpreparedFile[] }>("/api/accessory/unprepared-files");
      setFiles(Array.isArray(result?.files) ? result.files : []);
    } catch { /* painel opcional */ }
  }, []);
  useEffect(() => { void load(); }, [load]);
  if (!files.length) return null;

  async function prepare() {
    setBusy(true);
    setProgress("Iniciando...");
    let prontos = 0;
    const falhas: string[] = [];
    try {
      const { openDocument } = await import("./initialPdf");
      // CADA arquivo é independente: antes um erro no primeiro abortava todos os outros.
      for (const file of files) {
        try {
          setProgress(`${file.originalName}: baixando...`);
          const response = await fetch(`/api/accessory/files/${encodeURIComponent(file.id)}?download=1`, { credentials: "include" });
          if (!response.ok) throw new Error(`o sistema respondeu ${response.status} ao baixar`);
          const blob = await response.blob();
          if (blob.size < 1_000) throw new Error("o arquivo veio vazio do armazenamento");
          const doc = await openDocument(new File([blob], file.originalName, { type: "application/pdf" }), { smallerTextPages: true });
          try {
            for (let number = 1; number <= doc.pages; number += 1) {
              setProgress(`${file.originalName}: página ${number} de ${doc.pages}...`);
              const page = await doc.page(number);
              const form = new FormData();
              form.set("pageNumber", String(number));
              form.set("totalPages", String(doc.pages));
              form.set("text", page.text);
              if (page.image) form.set("image", page.image, `p${number}.jpg`);
              const sent = await fetch(`/api/accessory/files/${encodeURIComponent(file.id)}/pages`, { method: "POST", body: form, credentials: "include" });
              if (!sent.ok) throw new Error(`o sistema recusou a página ${number} (${sent.status})`);
            }
            prontos += 1;
          } finally { doc.close(); }
        } catch (reason) {
          falhas.push(`${file.originalName}: ${reason instanceof Error ? reason.message : "falhou"}`);
        }
      }
      setProgress(falhas.length
        ? `${prontos} de ${files.length} preparado(s). Não deu para preparar: ${falhas.join(" · ")}`
        : `${prontos} documento(s) preparados. A análise automática já pode lê-los.`);
      await load();
    } catch (reason) {
      setProgress(`Não foi possível começar: ${reason instanceof Error ? reason.message : "erro desconhecido"}`);
    } finally { setBusy(false); }
  }

  return <section className="accessory-prepare-card">
    <div>
      <strong>{files.length} documento(s) aguardando preparo para a leitura automática</strong>
      <small>Chegaram antes do preparo automático. Preparar aqui deixa o agente ler cada página; envio novo já vem pronto.</small>
      {progress && <small className="accessory-prepare-progress">{progress}</small>}
    </div>
    <button type="button" className="primary" onClick={() => void prepare()} disabled={busy}>
      {busy ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />} {busy ? "Preparando..." : "Preparar documentos"}
    </button>
  </section>;
}

export function AccessoryProcessesPage({ currentUser, contacts }: { currentUser: User; contacts: Contact[] }) {
  void currentUser;
  const [cards, setCards] = useState<AccessoryCard[]>([]);
  const [selected, setSelected] = useState<AccessoryCardDetail | null>(null);
  const [form, setForm] = useState<ProcessForm>(emptyForm);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [rereading, setRereading] = useState(false);
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<Notice>(null);
  const [options, setOptions] = useState<{ lawyers: LawyerOption[]; users: UserOption[]; processes: ParentProcessOption[] }>({ lawyers: [], users: [], processes: [] });
  const [companies, setCompanies] = useState<AccessoryCompany[]>([]);
  const [showCompanyForm, setShowCompanyForm] = useState(false);
  const [companyForm, setCompanyForm] = useState<CompanyForm>(emptyCompanyForm);
  const [companyBusy, setCompanyBusy] = useState(false);
  const [accessState, setAccessState] = useState<AccessState>({ active: false, access: null });
  const [activeLinks, setActiveLinks] = useState<NonNullable<AccessState["links"]>>([]);
  const [generatedLink, setGeneratedLink] = useState<{ url: string; company: string } | null>(null);
  const [copyFeedback, setCopyFeedback] = useState("");
  const [accessCompanyId, setAccessCompanyId] = useState("");
  const [accessBusy, setAccessBusy] = useState(false);
  // Mesma cota e mesmo pedido de crédito dos agentes de Inicial e Contestação, agora para a análise da Assessoria.
  const { quota, setQuota } = useGenerationQuota();
  // O controle de recebimento é configuração, não trabalho do dia: nasce recolhido.
  const [showRelease, setShowRelease] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await api<{ cards: AccessoryCard[] }>("/api/accessory/process-cards?limit=100");
      setCards(Array.isArray(result.cards) ? result.cards : []);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar os processos da Assessoria.", tone: "error" });
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);
  const loadAccess = useCallback(async () => {
    try {
      const result = await api<AccessState>("/api/accessory/access");
      setAccessState({ active: Boolean(result.active && result.access), access: result.access ?? null });
      setActiveLinks(Array.isArray(result.links) ? result.links : result.access ? [result.access] : []);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível consultar o recebimento.", tone: "error" });
    }
  }, []);

  useEffect(() => { void loadAccess(); }, [loadAccess]);
  const loadCompanies = useCallback(async () => {
    try {
      const result = await api<{ companies: AccessoryCompany[] }>("/api/accessory/companies");
      setCompanies(Array.isArray(result.companies) ? result.companies : []);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível carregar as Assessorias.", tone: "error" });
    }
  }, []);

  useEffect(() => { void loadCompanies(); }, [loadCompanies]);
  useEffect(() => {
    void api<{ lawyers: LawyerOption[]; users: UserOption[]; processes?: ParentProcessOption[] }>("/api/processes/options")
      .then((result) => setOptions({ lawyers: result.lawyers ?? [], users: result.users ?? [], processes: result.processes ?? [] }))
      .catch(() => undefined);
  }, []);

  const filteredCards = useMemo(() => {
    const term = search.trim().toLocaleLowerCase();
    if (!term) return cards;
    return cards.filter((card) => `${card.title ?? ""} ${card.contactName ?? ""} ${card.companyCnpj ?? ""} ${card.normalizedCnj ?? ""}`.toLocaleLowerCase().includes(term));
  }, [cards, search]);

  const counters = useMemo(() => ({
    total: cards.length,
    // "Pronto para conferir" = o agente ja leu e gravou dado; antes contava status que quase nunca era usado.
    review: cards.filter((card) => Number(card.extractedFieldCount || 0) > 0 && !card.processId).length,
    files: cards.reduce((sum, card) => sum + Number(card.fileCount || 0), 0),
    prazos: cards.filter((card) => Boolean(card.deadline)).length,
  }), [cards]);

  async function openCard(cardId: string) {
    setDetailLoading(true);
    setNotice(null);
    try {
      const result = await api<{ card: AccessoryCardDetail }>(`/api/accessory/process-cards/${encodeURIComponent(cardId)}`);
      setSelected(result.card);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível abrir o card.", tone: "error" });
    } finally { setDetailLoading(false); }
  }

  async function rereadCard() {
    if (!selected || rereading) return;
    setRereading(true);
    setNotice(null);
    try {
      // Agente do Claude (a extração antiga era por API paga da OpenAI e foi aposentada).
      await api(`/api/accessory/submissions/${encodeURIComponent(selected.submissionId)}/analisar`, { method: "POST", body: "{}" });
      setSelected(null);
      setNotice({ message: "Análise disparada. O agente lê os documentos e preenche o card; reabra em alguns minutos.", tone: "success" });
      window.setTimeout(() => { void load(); }, 15000);
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível reler o documento.", tone: "error" });
    } finally { setRereading(false); }
  }

  async function deleteCard(card: AccessoryCard) {
    if (!window.confirm(`Apagar o card "${card.title || "sem título"}" e os arquivos enviados? Esta ação não pode ser desfeita.`)) return;
    setNotice(null);
    try {
      const answer = await api<{ aviso?: string | null; filesKept?: number }>(`/api/accessory/process-cards/${encodeURIComponent(card.id)}`, { method: "DELETE" });
      setCards((prev) => prev.filter((item) => item.id !== card.id));
      if (selected && selected.id === card.id) setSelected(null);
      // Documento sem cópia no Drive não é apagado: quem excluiu precisa saber que ele ficou de pé.
      setNotice(answer?.aviso
        ? { message: `Card apagado. ${answer.aviso}`, tone: "success" }
        : { message: "Card apagado.", tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível apagar o card.", tone: "error" });
    }
  }

  function openProcessForm() {
    if (!selected) return;
    setForm(formFromCard(selected));
    setShowForm(true);
  }

  function setField<K extends keyof ProcessForm>(key: K, value: ProcessForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function releaseAccess() {
    if (!accessCompanyId || accessBusy) return;
    setAccessBusy(true);
    setNotice(null);
    try {
      const result = await api<AccessState>("/api/accessory/access", {
        method: "POST",
        body: JSON.stringify({ companyId: accessCompanyId }),
      });
      setAccessState({ active: Boolean(result.active && result.access), access: result.access ?? null });
      await loadAccess();
      const company = companies.find((item) => item.id === accessCompanyId);
      const companyLabelText = company?.tradeName || company?.legalName || "a Assessoria selecionada";
      // O token raw só vem UMA VEZ na resposta. Guarda no estado local para exibir e copiar.
      if (result.access?.intakeUrl) {
        setGeneratedLink({ url: result.access.intakeUrl, company: companyLabelText });
      }
      setNotice({ message: `Envio liberado para ${companyLabelText}.`, tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível liberar o envio.", tone: "error" });
    } finally { setAccessBusy(false); }
  }

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopyFeedback("Link copiado para a área de transferência.");
      window.setTimeout(() => setCopyFeedback(""), 2500);
    } catch {
      setCopyFeedback("Não foi possível copiar automaticamente — selecione e copie o link manualmente.");
    }
  }

  async function revokeAccess(linkId: string, label: string) {
    if (accessBusy) return;
    if (!window.confirm(`Bloquear o recebimento de ${label}? O link atual deixa de funcionar e, para voltar a receber, será preciso gerar outro.`)) return;
    setAccessBusy(true);
    setNotice(null);
    try {
      await api<{ active: false }>("/api/accessory/access/revoke", { method: "POST", body: JSON.stringify({ linkId }) });
      await loadAccess();
      setNotice({ message: `Recebimento de ${label} bloqueado. O link antigo não aceita mais envios.`, tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível bloquear o envio.", tone: "error" });
    } finally { setAccessBusy(false); }
  }

  function updateCompanyField<K extends keyof CompanyForm>(key: K, value: CompanyForm[K]) {
    setCompanyForm((current) => ({ ...current, [key]: value }));
  }

  async function createCompany(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (companyBusy) return;
    setCompanyBusy(true);
    setNotice(null);
    try {
      const result = await api<{ company: AccessoryCompany }>("/api/accessory/companies", { method: "POST", body: JSON.stringify(companyForm) });
      setCompanies((current) => [result.company, ...current]);
      setAccessCompanyId(result.company.id);
      setCompanyForm(emptyCompanyForm);
      setShowCompanyForm(false);
      setNotice({ message: `Assessoria ${result.company.tradeName || result.company.legalName} cadastrada.`, tone: "success" });
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível cadastrar a Assessoria.", tone: "error" });
    } finally { setCompanyBusy(false); }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || saving) return;
    setSaving(true);
    setNotice(null);
    const { originProcessLabel: _originProcessLabel, ...persistedForm } = form;
    try {
      const result = await api<{ processId: string; initialTaskCreated?: boolean }>("/api/processes", {
        method: "POST",
        body: JSON.stringify({ ...persistedForm, cnjNumber: form.cnjNumber || null, parties: processParties(form) }),
      });
      await api(`/api/accessory/process-cards/${encodeURIComponent(selected.id)}`, { method: "POST", body: JSON.stringify({ processId: result.processId }) });
      setShowForm(false);
      setSelected(null);
      setNotice({ message: result.initialTaskCreated ? "Processo cadastrado e tarefa inicial criada." : "Processo cadastrado e movido para Processos.", tone: "success" });
      await load();
    } catch (reason) {
      setNotice({ message: reason instanceof Error ? reason.message : "Não foi possível cadastrar o processo.", tone: "error" });
    } finally { setSaving(false); }
  }

  return <section className="page accessory-processes-page">
    <header className="accessory-page-heading accessory-hero">
      <div className="accessory-hero-icon" aria-hidden="true"><Building2 size={30} /></div>
      <div className="accessory-hero-copy">
        <span className="eyebrow">Entrada da Assessoria</span>
        <h1>Processos Assessoria</h1>
        <p>A Assessoria envia pelo link, o agente lê cada documento e preenche o card. Você confere e cadastra o processo.</p>
        <ol className="accessory-hero-steps" aria-label="Fluxo da Assessoria">
          <li><UploadCloud size={14} /> Assessoria envia</li>
          <li><Sparkles size={14} /> Agente lê e preenche</li>
          <li><ShieldCheck size={14} /> Você confere</li>
          <li><BriefcaseBusiness size={14} /> Processo cadastrado</li>
          <li><FolderOpen size={14} /> Pasta do cliente no Drive</li>
        </ol>
      </div>
      <div className="accessory-hero-side">
        <span className={`accessory-hero-status ${accessState.active ? "open" : "closed"}`}><i />{accessState.active ? "Recebimento liberado" : "Recebimento bloqueado"}</span>
        <button className="outline" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={loading ? "spin" : ""} /> Atualizar</button>
      </div>
    </header>
    <button type="button" className="accessory-release-toggle" onClick={() => setShowRelease((value) => !value)} aria-expanded={showRelease}>
      <span><ShieldCheck size={15} /> Controle de recebimento</span>
      <small>{activeLinks.length ? `${activeLinks.length} ${activeLinks.length === 1 ? "Assessoria liberada" : "Assessorias liberadas"}` : "Envio bloqueado"}</small>
      <ChevronRight size={16} className={showRelease ? "rotated" : ""} />
    </button>
    {showRelease && <section className="card accessory-release-panel">
      <div className="accessory-release-copy">
        <span className="eyebrow">Controle de recebimento</span>
        <strong>{activeLinks.length ? `${activeLinks.length} ${activeLinks.length === 1 ? "Assessoria com envio liberado" : "Assessorias com envio liberado"}` : "Envio bloqueado"}</strong>
        <small>Escolha a Assessoria e gere o link. Gerar outro link para a mesma Assessoria substitui o anterior; Assessorias diferentes podem ficar liberadas ao mesmo tempo.</small>
      </div>
      <div className="accessory-release-actions"><select value={accessCompanyId} onChange={(event) => setAccessCompanyId(event.target.value)} disabled={accessBusy || companies.length === 0} aria-label="Cadastro da Assessoria"><option value="">Selecione a empresa da Assessoria</option>{companies.filter((company) => company.active).map((company) => <option key={company.id} value={company.id}>{company.tradeName || company.legalName} · {formatCnpj(company.cnpj)}</option>)}</select><button className="outline accessory-company-trigger" onClick={() => setShowCompanyForm(true)} disabled={accessBusy}><Plus size={14} /> Cadastrar empresa</button><button className="primary" onClick={() => void releaseAccess()} disabled={accessBusy || !accessCompanyId}>{accessBusy ? "Gerando..." : "Gerar link / liberar envio"}</button></div>
      {activeLinks.length > 0 && <ul className="accessory-active-links" aria-label="Assessorias com envio liberado">{activeLinks.map((link) => <li key={link.id}><span className="accessory-hero-status open"><i />Liberado</span><strong>{link.contactName || "Assessoria"}</strong>{link.companyCnpj && <small>{formatCnpj(link.companyCnpj)}</small>}<button className="outline accessory-revoke-button" onClick={() => void revokeAccess(link.id, link.contactName || "esta Assessoria")} disabled={accessBusy}>Bloquear envio</button></li>)}</ul>}
    </section>}
    {generatedLink && <div className="accessory-company-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setGeneratedLink(null)}>
      <div className="accessory-company-modal" role="dialog" aria-modal="true" aria-label="Link da Assessoria gerado">
        <header><div><span className="eyebrow">Link gerado</span><h2>Envie este endereço para {generatedLink.company}</h2><p>Esta é a única vez que o link será exibido. Copie e envie agora — se perder, revogue e gere outro.</p></div><button type="button" className="icon-button" onClick={() => setGeneratedLink(null)} aria-label="Fechar"><X size={18} /></button></header>
        <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "16px 20px" }}>
          <code style={{ padding: "10px 12px", borderRadius: 8, background: "rgba(43,43,43,.06)", fontSize: 12, wordBreak: "break-all" }}>{generatedLink.url}</code>
          {copyFeedback && <small style={{ color: "#255f1a", fontWeight: 600 }}>{copyFeedback}</small>}
        </div>
        <footer>
          <button type="button" className="outline" onClick={() => setGeneratedLink(null)}>Fechar</button>
          <button type="button" className="primary" onClick={() => void copyLink(generatedLink.url)}>Copiar link</button>
        </footer>
      </div>
    </div>}
    {showCompanyForm && <div className="accessory-company-backdrop" onMouseDown={(event) => event.target === event.currentTarget && !companyBusy && setShowCompanyForm(false)}><form className="accessory-company-modal" onSubmit={createCompany}><header><div><span className="eyebrow">Cadastro da Assessoria</span><h2><Building2 size={19} /> Nova empresa</h2><p>Esse cadastro será usado para liberar a página pública e receber os documentos.</p></div><button type="button" className="icon-button" onClick={() => setShowCompanyForm(false)} disabled={companyBusy} aria-label="Fechar"><X size={18} /></button></header><div className="accessory-company-grid"><label>Razão social<input value={companyForm.legalName} onChange={(event) => updateCompanyField("legalName", event.target.value)} required placeholder="Nome empresarial completo" /></label><label>Nome fantasia<input value={companyForm.tradeName} onChange={(event) => updateCompanyField("tradeName", event.target.value)} placeholder="Opcional" /></label><label>CNPJ<input value={companyForm.cnpj} onChange={(event) => updateCompanyField("cnpj", maskCnpj(event.target.value))} required inputMode="numeric" placeholder="00.000.000/0000-00" /></label><label>Responsável na empresa<input value={companyForm.responsibleName} onChange={(event) => updateCompanyField("responsibleName", event.target.value)} placeholder="Nome do contato responsável" /></label><label><span><Phone size={12} /> Telefone</span><input value={companyForm.phone} onChange={(event) => updateCompanyField("phone", maskBrazilianPhone(event.target.value))} inputMode="tel" placeholder="(92) 99999-9999" /></label><label><span><Mail size={12} /> E-mail</span><input type="email" value={companyForm.email} onChange={(event) => updateCompanyField("email", event.target.value)} placeholder="contato@empresa.com" /></label></div><footer><button type="button" className="outline" onClick={() => setShowCompanyForm(false)} disabled={companyBusy}>Cancelar</button><button className="primary" disabled={companyBusy}>{companyBusy ? "Salvando..." : "Salvar empresa"}</button></footer></form></div>}
    {notice && <div className={`client-notice ${notice.tone}`} role="status">{notice.message}</div>}
    <QuotaPanel quota={quota} onChange={setQuota} agent="assessoria" />
    <PrepararDocumentos />
    <div className="accessory-kpis"><div><span>Cards recebidos</span><strong>{counters.total}</strong><small>Aguardando cadastro</small></div><div><span>Prontos para conferir</span><strong>{counters.review}</strong><small>O agente já leu e preencheu</small></div><div><span>Com prazo em aberto</span><strong>{counters.prazos}</strong><small>Prazo lido no documento</small></div><div><span>Arquivos recebidos</span><strong>{counters.files}</strong><small>PDFs e imagens vinculados</small></div></div>
    <div className="accessory-toolbar">
      <label>
        <Search size={16} />
        <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por cliente, número do processo, título ou tipo de documento" />
        {search && <button type="button" className="icon-button accessory-search-clear" aria-label="Limpar busca" onClick={() => setSearch("")}><X size={14} /></button>}
      </label>
      <span>{filteredCards.length} de {cards.length} {cards.length === 1 ? "card" : "cards"}</span>
    </div>
    {loading ? <div className="card accessory-empty"><LoaderCircle className="spin" size={22} /> Carregando entradas da Assessoria...</div> : filteredCards.length === 0 ? <div className="card accessory-empty"><UploadCloud size={32} /><strong>Nenhuma documentação pendente</strong><p>Quando a Assessoria enviar arquivos pela página pública, o card aparecerá aqui para validação.</p></div> : <div className="accessory-card-grid">{filteredCards.map((card) => <AccessoryCardItem key={card.id} card={card} onOpen={() => void openCard(card.id)} onDelete={() => void deleteCard(card)} />)}</div>}
    {detailLoading && <div className="accessory-review-backdrop"><div className="accessory-review-loading"><LoaderCircle className="spin" size={22} /> Abrindo documentação...</div></div>}
    {selected && !showForm && <div className="accessory-review-backdrop" onMouseDown={(event) => event.target === event.currentTarget && setSelected(null)}><section className="accessory-review-modal" role="dialog" aria-modal="true" aria-labelledby="accessory-review-title"><header><div><span className="eyebrow">Revisão da entrada</span><h2 id="accessory-review-title">{selected.contactName || "Documentação recebida"}</h2><p>{selected.title || "Card de documentação"} · atualizado em {formatDateTime(selected.updatedAt)}</p></div><button className="icon-button" onClick={() => setSelected(null)} aria-label="Fechar"><X size={18} /></button></header><div className="accessory-review-body"><div className="accessory-review-summary"><div><span>Contato</span><strong>{selected.contactName || "Não identificado"}</strong><small>{selected.contactEmail || selected.contactPhone || "Sem contato complementar"}</small></div><div><span>Status</span><strong>{statusLabel(selected.status)}</strong><small>{selected.files.length} arquivos recebidos</small></div></div><section className="accessory-review-section"><header><div><strong>Arquivos recebidos</strong><small>Documentos vinculados a este envio.</small></div><FileText size={19} /></header><ul className="accessory-file-list">{selected.files.map((file) => <li key={file.id}><FileText size={15} /><span><strong>{file.originalName}</strong><small>{file.mimeType} · {formatBytes(file.fileSize)}</small></span><span className="accessory-file-actions"><a className="outline" href={`/api/accessory/files/${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">Abrir</a><a className="outline" href={`/api/accessory/files/${encodeURIComponent(file.id)}?download=1`} download={file.originalName}>Baixar</a>{file.driveWebUrl && <a className="outline" href={file.driveWebUrl} target="_blank" rel="noopener noreferrer">Drive</a>}</span></li>)}</ul></section><DriveClientFolder key={selected.id} card={selected} onSaved={() => void openCard(selected.id)} /><section className="accessory-review-section"><header><div><strong>Dados extraídos</strong><small>Confira cada informação antes de cadastrar.</small></div><ShieldCheck size={19} /></header>{selected.extractedFields.length ? <ExtractedData fields={selected.extractedFields} /> : <div className="accessory-no-extraction"><AlertCircle size={18} /><span>{selected.errorMessage ? `${selected.errorMessage} ` : "O agente ainda não leu estes documentos. "}Você pode disparar a análise agora ou preencher os campos no modal de cadastro.</span><button type="button" className="outline" onClick={() => void rereadCard()} disabled={rereading}>{rereading ? "Disparando..." : "Analisar com o agente"}</button></div>}</section></div><footer><button className="outline" onClick={() => setSelected(null)}>Voltar</button><button className="primary" onClick={openProcessForm} disabled={selected.status === "registered_and_moved"}><BriefcaseBusiness size={15} /> Validar e cadastrar processo</button></footer></section></div>}
    {selected && showForm && <ProcessFormModal form={form} setField={setField} lawyers={options.lawyers} users={options.users} contacts={contacts} processes={options.processes} currentProcessId={null} editing={false} saving={saving} draftStatus="idle" draftUpdatedAt={null} draftAvailable={false} onDiscardDraft={() => undefined} onSubmit={submit} onClose={() => setShowForm(false)} />}
  </section>;
}
