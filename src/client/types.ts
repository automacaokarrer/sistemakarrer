export type Classification = "hot" | "warm" | "cold";
export type ServiceStatus = "new" | "in_progress" | "waiting_customer" | "resolved";

export const leadStageOptions = [
  { value: "in_analysis", label: "Em análise" },
  { value: "awaiting_documents", label: "Aguardando documentos" },
  { value: "documentation_received", label: "Documentação recebida" },
  { value: "awaiting_contract", label: "Aguardando contrato" },
  { value: "awaiting_declaration", label: "Aguardando declaração" },
  { value: "contract_sent", label: "Contrato enviado" },
  { value: "contract_received", label: "Contrato recebido" },
  { value: "contract_signed", label: "Contrato assinado" },
  { value: "forwarded_legal", label: "Encaminhado ao Jurídico" },
  { value: "awaiting_payment", label: "Aguardando pagamento" },
  { value: "follow_up", label: "Retorno agendado" },
  { value: "not_viable", label: "Sem viabilidade" },
] as const;

/** Cor de cada estado do lead (selo no cartão do cliente, na conversa e nas etiquetas). Igual a LEAD_STATES do servidor (há teste de paridade). */
export const leadStageColors: Record<LeadStage | "new_contact", string> = {
  new_contact: "#72808a", in_analysis: "#4f6fb0", awaiting_documents: "#c79a1e", documentation_received: "#2f82b8", awaiting_declaration: "#c79a1e",
  awaiting_contract: "#c79a1e", contract_sent: "#d9731c", contract_received: "#2f9a8a", contract_signed: "#3e8f4f", forwarded_legal: "#6b4fa0",
  awaiting_payment: "#b5651d", follow_up: "#2b8aa0", not_viable: "#b04545",
};

/** Cor do estado; qualquer valor desconhecido (lead ainda não classificado) é "Novo contato". */
export function leadStageColor(value: string | null | undefined): string {
  const stage = leadStageValue(value);
  return stage ? leadStageColors[stage] : leadStageColors.new_contact;
}

export type LeadStage = typeof leadStageOptions[number]["value"];

export function leadStageValue(value: string | null | undefined): LeadStage | null {
  return leadStageOptions.some((option) => option.value === value) ? value as LeadStage : null;
}

export function leadStageLabel(value: string | null | undefined): string {
  return leadStageOptions.find((option) => option.value === value)?.label ?? "Não classificado";
}

export interface User {
  id: string;
  name: string;
  email: string;
  role: "admin" | "manager" | "attendant";
  avatarUrl: string | null;
  professionalRole: string | null;
  /** Administrador principal: único com Configurações, Atividade da equipe e o API Hub completo. */
  isOwner?: boolean;
  permissions: Permissions;
  /** Vê todas as intimações (cobertura); desligado = só as com tarefa para a pessoa. */
  publicationsAll?: boolean;
  /** Módulos do API Hub liberados pelo administrador principal. */
  apiHubModules?: string[];
}

export interface Permissions {
  chat: boolean;
  leads: boolean;
  clients: boolean;
  publications: boolean;
  settings: boolean;
  agenda: boolean;
  tasks: boolean;
  processes: boolean;
  legal: boolean;
  accessory: boolean;
  drive: boolean;
  contracts: boolean;
  controladoria: boolean;
  agents: boolean;
}

export interface ManagedUser extends User {
  active: boolean;
  emailVerified: boolean;
  instagram: string | null;
  online: boolean;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface LeadAttendant {
  id: string;
  name: string;
  avatarUrl: string | null;
  online: boolean;
  activeCount: number;
  waitingCount: number;
  /** Leads distintos que a pessoa respondeu hoje, e quantas mensagens mandou. */
  repliedToday: number;
  messagesToday: number;
  /** Último login de verdade (senha), última atividade e última página aberta. */
  lastLoginAt: string | null;
  lastSeenAt: string | null;
  /** Só vem preenchido quando a pessoa realmente saiu por último, em vez de só fechar a aba. */
  lastExitAt: string | null;
  lastPage: string | null;
}

export interface AuthStatus {
  setupRequired: boolean;
  user: User | null;
  maintenance?: { active: boolean };
  features: { googleDrive: boolean };
}

export interface MaintenanceState {
  active: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface ZApiHealth {
  ok: boolean;
  checkedAt: string;
  connected: boolean;
  smartphoneConnected: boolean;
  statusCode: number | null;
  errorCode: string | null;
  last24h: {
    requests: number;
    accepted: number;
    failures: number;
    timeouts: number;
  };
  byOperation: Record<string, {
    requests: number;
    accepted: number;
    failures: number;
    timeouts: number;
    avgLatencyMs?: number | null;
    recent?: Array<{ at: string; outcome: string; httpStatus: number | null; errorCode: string | null; latencyMs: number }>;
  }>;
}

export interface ApiHubInstance {
  id: string;
  name: string;
  instanceId: string;
  enabled: boolean;
  isDefault: boolean;
  connected: boolean;
  smartphoneConnected: boolean;
  phone: string | null;
  lastStatusCode: number | null;
  lastCheckedAt: string | null;
  lastError: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  webhookUrl: string | null;
  managed: boolean;
}

export interface ApiHubEvent {
  id: string;
  source: string;
  eventType: string;
  instanceRef: string | null;
  status: "success" | "error" | "info";
  detail: string | null;
  createdAt: string;
}

export interface ApiHubSecretGuide { link: { label: string; url: string } | null; format: string; steps: string[]; verify: string; risk: string }

export interface ApiHubSecretStatus {
  name: string;
  guide?: ApiHubSecretGuide;
  integration: string;
  label: string;
  description: string;
  configured: boolean;
  critical: boolean;
  editable: boolean;
  source: "env" | "database" | "missing";
  maskedValue: string | null;
  databaseVerified: boolean;
  verifiedAt: string | null;
  whereToGet?: string;
  usedFor?: string;
}

export interface ApiHubSummary {
  instances: ApiHubInstance[];
  metrics: { total: number; success: number; errors: number };
  events: ApiHubEvent[];
  secrets: ApiHubSecretStatus[];
}

export interface Conversation {
  id: string;
  clientType?: ClientType | null;
  contactId: string;
  instanceRef: string;
  isGroup: boolean;
  createdAt: string;
  name: string;
  phone: string;
  bank: string | null;
  stage: string;
  classification: Classification;
  score: number;
  lastMessage: string | null;
  lastMessageType: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  online: boolean;
  presenceStatus?: "composing" | "recording" | null;
  lostAt?: string | null;
  lostReasonCode?: string | null;
  lostReasonText?: string | null;
  lastSeenAt: string | null;
  assigneeName: string | null;
  assigneeId: string | null;
  avatarUrl: string;
  waitingSince: string | null;
  serviceStatus: ServiceStatus;
  firstResponseMinutes: number | null;
  firstResponderId: string | null;
  firstResponderName: string | null;
  lunaAutonomousEnabled: boolean;
  archived: boolean;
}

export interface ZApiChannel {
  instanceRef: string;
  label: string;
  name: string;
}

export interface Message {
  id: string;
  conversationId: string;
  direction: "inbound" | "outbound";
  type: "text" | "image" | "audio" | "video" | "document";
  body: string | null;
  fileName: string | null;
  mediaKey: string | null;
  duration: number | null;
  status: "sending" | "sent" | "delivered" | "read" | "received" | "failed";
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  canEdit?: boolean;
  canDelete?: boolean;
  recipientMismatch?: boolean;
  taskDoneAt?: string | null;
  taskDoneByName?: string | null;
  senderUserId?: string | null;
  senderName?: string | null;
  senderAvatarUrl?: string | null;
  senderParticipant?: string | null;
  kind?: string | null;
  payload?: Record<string, unknown> | null;
  reactions?: Array<{ emoji: string; by: string; fromMe: boolean }>;
  /** Preenchido quando a mensagem é de outro número do mesmo cliente. */
  otherChannelRef?: string;
}

export interface AssignmentEvent {
  id: string;
  conversationId: string;
  fromUserId: string | null;
  fromUserName: string | null;
  toUserId: string;
  toUserName: string;
  createdAt: string;
}

export interface ConversationEntryEvent {
  id: string;
  conversationId: string;
  userId: string;
  userName: string;
  createdAt: string;
}

export interface ConversationNote {
  id: string;
  conversationId: string;
  body: string;
  createdAt: string;
  updatedAt: string;
  authorName: string;
}

export interface ConversationTimelineEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadataJson: string | null;
  createdAt: string;
  actorName: string;
}

export interface LeadTag {
  id: string;
  name: string;
  color: string;
  selected: boolean;
  assignedAt: string | null;
  assignedByName: string | null;
}

export interface LeadTagHistory {
  id: string;
  tagId: string;
  name: string;
  color: string;
  action: "added" | "removed";
  actorName: string;
  createdAt: string;
}

export type ClientType = "new" | "existing";

export interface Contact {
  id: string;
  clientType?: ClientType | null;
  phone: string;
  phone2: string | null;
  name: string | null;
  isGroup?: boolean;
  origin: "instagram" | "traffic" | "referral" | null;
  referrerName: string | null;
  cpf: string | null;
  rg: string | null;
  rgIssuer: string | null;
  birthDate: string | null;
  email: string | null;
  email2: string | null;
  /** Perfil do Instagram do cliente, sempre guardado como `@perfil`. */
  instagram: string | null;
  addressLine: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  bank: string | null;
  ccb: string | null;
  serviceArea: string | null;
  serviceAreaDetails: Record<string, string> | null;
  processType: string | null;
  processTypeDetails: Record<string, string> | null;
  profileComplete: boolean;
  classification: Classification | null;
  leadStage: string | null;
  signedContracts?: number | null;
  createdAt: string;
}

export interface ContactDocument {
  id: string;
  contactId: string;
  contactName: string | null;
  contactPhone: string;
  driveFileId: string;
  fileName: string;
  mimeType: string;
  fileSize: number | null;
  webUrl: string | null;
  createdAt: string;
  updatedAt: string;
  syncStatus: "pending" | "synced" | "failed" | "local_only";
  syncLastError: string | null;
}

export interface DriveBrowserFile {
  id: string;
  name: string;
  mimeType: string;
  fileSize: number | null;
  webUrl: string | null;
  modifiedAt: string | null;
  parents: string[];
  iconUrl: string | null;
  thumbnailUrl?: string | null;
  isFolder: boolean;
}

export interface CalendarEvent {
  id: string;
  googleEventId: string;
  calendarId: string;
  processId: string | null;
  contactId: string | null;
  conversationId: string | null;
  title: string;
  description: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string;
  allDay: boolean | number;
  htmlLink: string | null;
  eventType?: "Intimação" | "Compromisso";
  status?: string | null;
  publicationId?: string | null;
  cnjNumber?: string | null;
  tribunal?: string | null;
  courtBody?: string | null;
  proceduralClass?: string | null;
  isCriminal?: boolean;
  communicationType?: string | null;
  classification?: string | null;
  availableOn?: string | null;
  publishedOn?: string | null;
  startDeadlineOn?: string | null;
  idealDeadlineOn?: string | null;
  criticalDeadlineOn?: string | null;
  legalDeadlineOn?: string | null;
  officialUrl?: string | null;
  originalText?: string | null;
  summaryJson?: string | null;
  suggestedAction?: string | null;
  lawyerNames?: string | null;
  assignedUserId?: string | null;
  assignedUserName?: string | null;
  responsibleId?: string | null;
  responsibleName?: string | null;
  processTitle?: string | null;
  processPartiesJson?: string | null;
  source?: "google" | "suggestion";
  suggestionId?: string | null;
  deadlineId?: string | null;
  deadlineKind?: "availability" | "publication" | "start" | "ideal" | "critical" | "legal" | null;
  suggestionStatus?: "pending" | "confirmed" | "rejected" | null;
  isTask?: boolean;
  taskId?: string;
  taskStatus?: TaskStatus;
  taskPriority?: TaskPriority;
  relatedTaskCount?: number;
  relatedTaskSummaries?: Array<{ id: string; title: string; dueAt: string | null; status: TaskStatus; assigneeName: string | null }>;
  createdAt: string;
  updatedAt: string;
}

export type UrgencyLevel = "medio" | "urgente" | "prioritario";

export interface ProcessAlert {
  publicationId: string;
  cnjNumber: string | null;
  isCriminal: boolean;
  subject: string;
  processId: string;
  processInternalCode: string;
  processTitle: string;
  dueOn: string | null;
  urgencyLevel: UrgencyLevel;
}

export type LegalReferralStatus = "pending" | "filed";

export interface LegalReferral {
  id: string;
  conversationId: string;
  contactId: string;
  taskId: string | null;
  message: string | null;
  status: LegalReferralStatus;
  filedAt: string | null;
  filedOn?: string | null;
  filedByUserId?: string | null;
  filedByName?: string | null;
  processNumber?: string | null;
  contractCount?: number | null;
  clientNoticeStatus?: "sending" | "sent" | "failed" | null;
  clientNoticeAt?: string | null;
  clientNoticeError?: string | null;
  createdAt: string;
  updatedAt: string;
  createdByName: string;
  contactName: string | null;
  contactPhone: string;
  contactCpf: string | null;
  contactEmail: string | null;
  contactCity: string | null;
  contactState: string | null;
  contactBank: string | null;
  conversationClassification: Classification;
  assigneeName: string | null;
  taskTitle: string | null;
  taskStatus: TaskStatus | null;
  taskDueAt: string | null;
  taskAssigneeName: string | null;
  process: { id: string; internalCode: string; title: string; status: string; court: string | null; comarca: string | null } | null;
  publicationCount: number;
  criminalPublicationCount: number;
}

export interface JourneyPhase { key: string; label: string; at: string | null; state: "done" | "current" | "next" | "pending"; fromChat?: boolean }

export type LegalReferralTimelineItem =
  | { kind: "conversation"; id: string; action: string; entityType: string; entityId: string | null; metadataJson: string | null; actorName: string; createdAt: string; stage: string | null; stageLabel: string | null }
  | { kind: "process"; id: string; eventType: string; title: string; description: string | null; source: string; actorName: string; createdAt: string }
  | { kind: "assignment"; id: string; fromUserName: string | null; toUserName: string; createdAt: string }
  | { kind: "document"; id: string; fileName: string; mimeType: string; actorName: string; createdAt: string };

export type ProcessStatus = "active" | "archived" | "closed";
export type ProcessNature = "judicial" | "administrative";

export interface ProcessSummary {
  id: string;
  internalCode: string;
  normalizedCnj: string | null;
  cnjNumber: string | null;
  protocolNumber: string | null;
  title: string;
  nature: ProcessNature;
  legalArea: string | null;
  actionGroup: string | null;
  actionType: string | null;
  processType: string | null;
  processTypeDetails: Record<string, string> | null;
  subject: string | null;
  phase: string | null;
  stage: string | null;
  situation: string | null;
  court: string | null;
  branch: string | null;
  comarca: string | null;
  courtDivision: string | null;
  courtBody: string | null;
  instance: string | null;
  distributionDate: string | null;
  filingDate: string | null;
  requestDate: string | null;
  notes: string | null;
  internalNotes: string | null;
  clientNames: string | null;
  clientOrigin: "instagram" | "facebook" | "person_referral" | null;
  clientReferrerName: string | null;
  originProcessId: string | null;
  originProcessInternalCode: string | null;
  originProcessTitle: string | null;
  originProcessCnjNumber: string | null;
  childProcessCount: number;
  status: ProcessStatus;
  responsibleUserId: string | null;
  responsibleUserName: string | null;
  lawyers: string[];
  partiesCount: number;
  publicationCount: number;
  taskCount: number;
  eventCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface TaskProcessOption {
  id: string;
  internalCode: string;
  cnjNumber: string | null;
  title: string;
}

export interface ProcessParty {
  id: string;
  contactId: string | null;
  name: string;
  role: string;
  document: string | null;
  email: string | null;
  phone: string | null;
  notes: string | null;
  createdAt: string;
}

export type TaskStatus = "todo" | "in_progress" | "done" | "cancelled";
export type TaskPriority = "low" | "normal" | "high" | "urgent";

export interface Task {
  id: string;
  processId: string | null;
  contactId: string | null;
  contactName: string | null;
  contactPhone: string | null;
  conversationId: string | null;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assigneeName: string | null;
  dueAt: string | null;
  createdBy: string | null;
  createdByName: string | null;
  creationSource: "contract_signed" | "controladoria" | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  publicationId: string | null;
  publicationCnj: string | null;
  isCriminal: boolean;
  processInternalCode: string | null;
  processTitle: string | null;
  linkUrl: string | null;
}

export type PublicationOperationalStatus = "new" | "in_analysis" | "action_started" | "awaiting_documents" | "awaiting_guidance" | "action_done" | "acknowledged_no_action" | "completed";
export type PublicationDeadlineStatus = "suggested" | "confirmed" | "invalidated" | "not_applicable";

export interface PublicationSummary {
  subject: string;
  whatHappened: string;
  determination: string;
  suggestedAction: string;
  identifiedDeadline: string;
  risk: string;
  responsibleLawyer: string;
}

export interface PublicationInsights {
  determination: string | null;
  suggestedAction: string | null;
  attention: string[];
  parties: { cliente: string | null; contraparte: string | null; ativo: string[]; passivo: string[] } | null;
  outcomeLabel: string | null;
}

export interface JudicialPublication {
  id: string;
  /** Quem está com a tarefa aberta da providência (só na lista). */
  openTaskAssignee?: string | null;
  /** Textos do card montados no servidor a partir da análise estruturada (ausente em respostas antigas). */
  insights?: PublicationInsights | null;
  source: string;
  /** Nulo: veio da busca pelas OABs monitoradas. "varredura": achada na conferência processo a processo no DJEN. */
  foundBy?: string | null;
  sourcePublicationId: string | null;
  processId: string | null;
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  proceduralClass: string | null;
  communicationType: string | null;
  documentType: string | null;
  availableOn: string | null;
  publishedOn: string | null;
  officialUrl: string | null;
  certificateUrl: string | null;
  originalText?: string;
  processingStatus: string;
  operationalStatus: PublicationOperationalStatus;
  classification: string | null;
  classificationConfidence: number | null;
  classificationReason: string | null;
  summary: PublicationSummary | null;
  suggestedAction: string | null;
  urgencyLevel: "medio" | "urgente" | "prioritario" | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  lawyers: string[];
  needsReview: boolean;
  isCriminal: boolean;
  deadlines: { ideal: string | null; critical: string | null; legal: string | null; legalStatus: PublicationDeadlineStatus | null; legalPresumed?: boolean };
  createdAt: string;
  updatedAt: string;
  actions?: PublicationAction[];
  tasks?: PublicationTask[];
  calendar?: { calendarEventId: string; title: string; startsAt: string; endsAt: string; htmlLink: string | null } | null;
}

export interface PublicationDeadline {
  id: string;
  kind: "availability" | "publication" | "start" | "ideal" | "critical" | "legal";
  dueOn: string | null;
  daysCount: number | null;
  countingMethod: "business" | "calendar" | null;
  ruleKey: string | null;
  status: PublicationDeadlineStatus;
  sourceText: string | null;
  notes: string | null;
  validatedBy: string | null;
  validatedAt: string | null;
  createdAt: string;
}

export interface PublicationAction {
  id: string;
  actionType: string;
  situation: string | null;
  observation: string | null;
  whatWasDone: string | null;
  doneAt: string | null;
  protocolStatus: string | null;
  protocolNumber: string | null;
  protocolDate: string | null;
  createdAt: string;
  actorName: string;
}

export interface PublicationTask {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  assigneeId: string | null;
  assigneeName: string | null;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MonitoredLawyer {
  id: string;
  userId: string | null;
  fullName: string;
  oabNumber: string;
  oabState: string;
  normalizedIdentifier: string;
  active: boolean | number;
  userName?: string | null;
}

export interface LeadSummary {
  total: number;
  hot: number;
  warm: number;
  cold: number;
  averageFirstResponseMinutes: number | null;
  daily: Array<{ day: string; total: number }>;
}

export type ActivityPageKey = "chat" | "leads" | "lead" | "clients" | "settings" | "activity";

export interface ActivityUserSummary {
  id: string;
  name: string;
  role: string;
  loginCount: number;
  totalSeconds: number;
  firstLoginAt: string | null;
  lastLoginAt: string | null;
  online: boolean;
  lastSeenAt: string | null;
  pageSeconds: Record<ActivityPageKey, number>;
}

export interface ActivitySession {
  id: string;
  userId: string;
  userName: string;
  startedAt: string;
  endedAt: string | null;
  lastSeenAt: string;
  lastPage: string | null;
  durationSeconds: number;
  active: boolean;
  pages: Array<{ page: ActivityPageKey; label: string; startedAt: string; endedAt: string | null; seconds: number; active: boolean }>;
}

export interface ActivityDailySummary {
  sessionId: string;
  day: string;
  userId: string;
  userName: string;
  startedAt: string;
  endedAt: string;
  seconds: number;
  active: boolean;
}

/** Dados do cliente levados do Jurídico para o cadastro de processo (encaminhamento que acabou de ser protocolado). */
export interface ProcessPrefill { contactId: string; contactName: string; contactCpf: string | null; referralId: string; filingDate?: string | null; responsibleUserId?: string | null; cnjNumber?: string | null }
