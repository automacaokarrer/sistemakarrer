import { API_HUB_MODULES } from "../shared/api-hub-modules";
import { getMapTile } from "./map-tiles";
import { activateUser, authStatus, bootstrap, changePassword, login, logout, recordActivity, requireAdmin, requireAnyPermission, requireOwner, requirePermission, requireSettings, requireUser, resetPassword, touchPresence, requireApiHubModule } from "./auth";
export { ChatRoom } from "./chat-room";
import { HttpError, error, json, readJson, routeMatch } from "./http";
import {
  addNote,
  createContact,
  updateContact,
  getContact,
  getContactAvatar,
  getMedia,
  getSignedMedia,
  leadSummary,
  listConversationNotes,
  listConversationTimeline,
  listContacts,
  listConversations,
  updateConversationArchive,
  updateConversationInstance,
  listMessages,
  listConversationAssignmentEvents,
  listConversationEntryEvents,
  markConversationRead,
  recordConversationEntry,
  updateConversationAssignee,
  updateConversationLuna,
  updateConversationStatus,
  sendMessage,
  sendMediaMessage,
  sendSharedItem,
  markLeadLost,
  reopenLead,
  quickStartContact,
  updateClassification,
  updateLeadStage,
  uploadMedia,
} from "./repository";
import { abortLargeUpload, finishLargeUpload, startLargeUpload, uploadLargePart } from "./large-upload";
import { shareDownload, shareLandingPage, shortDownload, shortLandingPage } from "./share-link";
import type { AppEnv } from "./types";
import { handleZApiWebhook } from "./webhook";
import { createUser, deleteUser, getUserAvatar, listChatAttendants, listLeadAttendants, listTeamMembers, listUsers, registerUser, resendInvite, sendPasswordReset, updateUserAccess } from "./settings";
import { completeDriveOAuth, createDriveFolder, deleteContactDocument, deleteDriveFile, downloadContactDocument, downloadDriveFile, ensureDriveWatch, handleDriveWebhook, listContactDocuments, listDriveFiles, renameContactDocument, renameDriveFile, startDriveOAuth, thumbnailDriveFile, uploadContactDocuments, uploadDriveFiles } from "./drive";
import { DRIVE_ROOM, INBOX_ROOM, TEAM_ROOM } from "./realtime";
import { handleLunaRequest } from "./luna";
import { listConversationTags, updateConversationTag } from "./tags";
import { getLinkPreview } from "./link-preview";
import { deleteMessage, editMessage, setMessageTaskDone } from "./message-actions";
import { getTeamAudio, getTeamImage, listTeamMessages, markTeamRead, postTeamMessage, teamChatSummary } from "./team-chat";
import { listActivity } from "./activity";
import { getZApiHealth } from "./zapi";
import { calendarReport, confirmCalendarSuggestion, createCalendarEvent, deleteCalendarEvent, listCalendarEvents, rejectCalendarSuggestion, updateCalendarEvent, updateCalendarSuggestion } from "./calendar";
import { createTask, deleteTask, forwardContractToLegal, listTasks, sendMissedAlyssonNotices, updateTask, completeTaskProvidence } from "./tasks";
import { handleCalendarWebhook } from "./calendar";
import { backfillCriminalAlerts, backfillPublicationDeadlines, backfillPublicationParties, scheduledPublicationMaintenance, completePublication, registerPublicationProvidence, createManualPublication, createPublicationCalendarEvent, createPublicationTask, getPublication, linkPublicationProcess, publicationProcessSuggestions, listMonitoredLawyers, listPublications, markPublicationRead, publicationsReport, publicationsReportItems, publicationSummary, publicationSyncHistory, scheduledPublicationSync, syncPublications, updateMonitoredLawyer, updatePublication, validatePublicationDeadline } from "./publications";
import { backfillImportedProcesses, createProcess, deleteProcess, getProcess, importProcesses, listProcessOptions, listProcesses, listTaskProcessOptions, processAlerts, processesReport, processesReportDetails, updateProcess } from "./processes";
import { deleteProcessDraft, getProcessDraft, saveProcessDraft } from "./process-drafts";
import { legalReferralHistory, listLegalReferrals, listLegalTeam, resendProtocolNotice, updateLegalReferral } from "./legal-referrals";
import { isDailyReportHour, sendDailyWhatsAppReports } from "./daily-report";
import { isContractsReportHour, sendContractsReports } from "./contracts-report";
import { isMorningReportHour, resendMorningReport, sendMorningReports } from "./morning-report";
import { isOwnerReportHour, sendOwnerReport } from "./owner-report";
import { contractClientReport, contractsReport, updateContractEvent } from "./contracts";
import { sendStalledReports } from "./stalled-report";
import { backfillApiHubContactNames, createApiHubInstance, deleteApiHubSecret, disconnectApiHubInstance, getApiHubEvents, getApiHubInstanceStatus, getApiHubQrCode, getApiHubSummary, handleApiHubWebhook, importApiHubChats, importApiHubEnvSecrets, listApiHubInstances, revealApiHubSecret, saveApiHubSecret, updateApiHubInstance } from "./api-hub";
import { listZApiChannels } from "./zapi-channels";
import { handleMcpRoute } from "./mcp";
import { controladoriaClientPhases } from "./client-phases";
import { contestationThesisVersions, importModelTheses, modelReviewInfo, deleteContestationThesis, listContestationTheses, patchContestationThesis, saveContestationThesis } from "./contestation-theses";
import { createContestationCase, deleteContestationCase, deleteContestationFile, downloadContestationFile, getContestationCase, listContestationCases, requireContestationAccess, setContestationCaseStatus, updateContestationData, uploadContestationFile, uploadContestationPage } from "./contestation-agent";
import { createInitialCase, deleteInitialCase, deleteInitialFile, downloadInitialFile, getInitialCase, listInitialCases, requireInitialAccess, setInitialCaseStatus, updateInitialPetition, uploadInitialFile, uploadInitialPage } from "./initial-agent";
import { clientIp, consumeHit } from "./rate-limit";
import { appOrigin, listMcpConnections, revokeMcpConnection, setMcpConnectionActions } from "./mcp-oauth";
import { getMaintenanceSettings, isMaintenanceActive, updateMaintenanceSettings } from "./maintenance";
import { requestAiCredit } from "./ai-credits";
import { controladoriaProcessMovements, controladoriaStalled, refreshProcessMovements } from "./controladoria-stalled";
import { controladoriaAssignees, createControladoriaTasks, undoControladoriaTask } from "./controladoria-task";
import { controladoriaDatajud, controladoriaOverview, controladoriaPublication, requestDatajudRefresh, requestRedistribution } from "./controladoria";
import { backfillPublicationAnalysis } from "./publication-analysis";
import { accessoryCorsOptions, accessoryPublicError, cleanupAccessoryOrphans, createAccessoryCompany, createAccessorySubmission, deleteAccessoryProcessCard, getAccessoryAccess, getAccessoryIntake, getAccessoryFile, getAccessoryProcessCard, organizeAccessoryCardDrive, listAccessoryCompanies, listAccessoryProcessCards, reextractAccessorySubmission, registerAccessoryProcessCard, releaseAccessoryAccess, revokeAccessoryAccess, listAccessoryUnpreparedFiles, uploadAccessoryFile, uploadAccessoryPage, uploadAccessoryPageInternal } from "./accessory";

function withCookie(payload: unknown, cookie: string, status = 200): Response {
  return json(payload, { status, headers: { "Set-Cookie": cookie } });
}

async function routeApi(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method.toUpperCase();

  if (method === "GET" && pathname === "/api/health") {
    return json({ ok: true, app: env.APP_NAME, environment: env.ENVIRONMENT });
  }
  if (method === "GET" && pathname === "/api/auth/status") return json(await authStatus(request, env));
  if (method === "POST" && pathname === "/api/auth/bootstrap") {
    const result = await bootstrap(request, env);
    return withCookie({ user: result.user }, result.cookie, 201);
  }
  if (method === "POST" && pathname === "/api/auth/login") {
    const result = await login(request, env);
    return withCookie({ user: result.user }, result.cookie);
  }
  if (method === "POST" && pathname === "/api/auth/logout") {
    return withCookie({ ok: true }, await logout(request, env));
  }
  if (method === "POST" && pathname === "/api/auth/reset-password") {
    await resetPassword(request, env);
    return json({ ok: true });
  }
  if (method === "POST" && pathname === "/api/auth/activate") {
    await activateUser(request, env);
    return json({ ok: true });
  }
  if (method === "POST" && pathname === "/api/auth/register") {
    if (await isMaintenanceActive(env)) throw new HttpError("O cadastro de novos acessos está suspenso durante a manutenção.", 503);
    // Cadastro público: no máximo 5 pedidos por hora por IP (evita e-mail bombing e lixo no armazenamento).
    await consumeHit(env, `register:${clientIp(request)}`, 5, 3_600_000);
    return registerUser(request, env);
  }

  const webhook = routeMatch(pathname, /^\/api\/webhooks\/zapi\/([^/]+)$/);
  if (method === "POST" && webhook) return handleZApiWebhook(request, env, decodeURIComponent(webhook[1]), ctx);
  const apiHubWebhook = routeMatch(pathname, /^\/api\/webhooks\/zapi-hub\/([^/]+)\/([^/]+)$/);
  if (method === "POST" && apiHubWebhook) return handleApiHubWebhook(request, env, decodeURIComponent(apiHubWebhook[1]), decodeURIComponent(apiHubWebhook[2]), ctx);
  if (method === "POST" && pathname === "/api/webhooks/google-calendar") return handleCalendarWebhook(request, env);
  if (method === "POST" && pathname === "/api/webhooks/google-drive") return handleDriveWebhook(request, env);
  if (method === "GET" && pathname === "/api/drive/oauth-callback") {
    return completeDriveOAuth(request, env);
  }
  // Mídia assinada pública: Z-API baixa documentos grandes do R2 via HMAC + expiração curta.
  const signedMedia = routeMatch(pathname, /^\/api\/media\/signed\/(.+)$/);
  if ((method === "GET" || method === "HEAD") && signedMedia) {
    return getSignedMedia(env, decodeURIComponent(signedMedia[1]), url, request);
  }

  const accessoryIntake = routeMatch(pathname, /^\/api\/accessory\/intake(?:\/([^/]+))?$/);
  const accessorySubmission = routeMatch(pathname, /^\/api\/accessory\/intake(?:\/([^/]+))?\/submissions$/);
  const accessoryFileUpload = routeMatch(pathname, /^\/api\/accessory\/intake(?:\/([^/]+))?\/files$/);
  const accessoryPageUpload = routeMatch(pathname, /^\/api\/accessory\/intake(?:\/([^/]+))?\/pages$/);
  if (method === "OPTIONS" && (accessoryIntake || accessorySubmission || accessoryFileUpload || accessoryPageUpload)) return accessoryCorsOptions(request, env);
  // Rotas públicas sem login: limite por IP para que ninguém possa inundar o recebimento (cada arquivo custa
  // extração por IA e uma subida ao Drive do escritório). Antes não havia limite nenhum aqui.
  if (method === "GET" && accessoryIntake) {
    await consumeHit(env, `accessory-intake:${clientIp(request)}`, 120, 3_600_000);
    return getAccessoryIntake(request, env, accessoryIntake[1] ? decodeURIComponent(accessoryIntake[1]) : "");
  }
  if (method === "POST" && accessorySubmission) {
    await consumeHit(env, `accessory-submission:${clientIp(request)}`, 20, 3_600_000);
    return createAccessorySubmission(request, env, accessorySubmission[1] ? decodeURIComponent(accessorySubmission[1]) : "");
  }
  if (method === "POST" && accessoryPageUpload) {
    await consumeHit(env, `accessory-page:${clientIp(request)}`, 600, 3_600_000);
    return uploadAccessoryPage(request, env, accessoryPageUpload[1] ? decodeURIComponent(accessoryPageUpload[1]) : "");
  }
  if (method === "POST" && accessoryFileUpload) {
    await consumeHit(env, `accessory-file:${clientIp(request)}`, 60, 3_600_000);
    return uploadAccessoryFile(request, env, accessoryFileUpload[1] ? decodeURIComponent(accessoryFileUpload[1]) : "", ctx);
  }

  // Comando npm run push:github deste computador: autentica com a chave da máquina (não com sessão) e recebe só o GITHUB_TOKEN.
  if (method === "POST" && pathname === "/api/automation/github-token") return (await import("./automation-keys")).automationGitHubToken(request, env);
  const user = await requireUser(request, env);
  if (method === "GET" && pathname === "/api/mcp/connections") {
    const origin = appOrigin(env, request);
    return json({ serverUrl: `${origin}/mcp`, connections: await listMcpConnections(env, user), isAdmin: user.role === "admin" });
  }
  const mcpActions = routeMatch(pathname, /^\/api\/mcp\/connections\/([^/]+)\/actions$/);
  if (method === "POST" && mcpActions) {
    const input = await readJson<{ allow?: unknown }>(request);
    if (typeof input.allow !== "boolean") throw new HttpError("Informe allow: true ou false.", 422);
    await setMcpConnectionActions(env, user, decodeURIComponent(mcpActions[1]), input.allow);
    return json({ ok: true, allowActions: input.allow });
  }
  const mcpRevoke = routeMatch(pathname, /^\/api\/mcp\/connections\/([^/]+)\/revoke$/);
  if (method === "POST" && mcpRevoke) {
    await revokeMcpConnection(env, user, decodeURIComponent(mcpRevoke[1]));
    return json({ ok: true });
  }
  if (pathname === "/api/generation-quota" || pathname === "/api/generation-quota/request" || pathname === "/api/generation-quota/package") {
    const quota = await import("./generation-quota");
    if (pathname === "/api/generation-quota" && method === "GET") return quota.getQuota(env);
    if (pathname === "/api/generation-quota/request" && method === "POST") { requireInitialAccess(user); return quota.requestCredit(env, user, ctx); }
    if (pathname === "/api/generation-quota/package" && method === "POST") { requireInitialAccess(user); return quota.requestPackage(request, env, user, ctx); }
  }
  if (pathname === "/api/generation-credits" || pathname.startsWith("/api/generation-credits/")) {
    requireApiHubModule(user, "creditos");
    const quota = await import("./generation-quota");
    if (pathname === "/api/generation-credits" && method === "GET") return quota.adminOverview(env);
    if (pathname === "/api/generation-credits/settings" && method === "PUT") return quota.saveBilling(request, env, user);
    if (pathname === "/api/generation-credits/grant" && method === "POST") return quota.grantCredit(request, env, user);
    const pkg = routeMatch(pathname, /^\/api\/generation-credits\/packages\/([^/]+)$/);
    if (pkg && method === "PUT") return quota.savePackage(request, env, user, pkg[1]);
    const usageRow = routeMatch(pathname, /^\/api\/generation-credits\/usage\/([^/]+)\/discount$/);
    if (usageRow && method === "POST") return quota.discountGeneration(request, env, user, usageRow[1]);
    const order = routeMatch(pathname, /^\/api\/generation-credits\/orders\/([^/]+)\/(quote|paid|cancel)$/);
    if (order && method === "POST") {
      const id = decodeURIComponent(order[1]);
      if (order[2] === "quote") return quota.quoteOrder(request, env, user, id);
      if (order[2] === "paid") return quota.markOrderPaid(env, user, id);
      return quota.cancelOrder(env, user, id);
    }
  }
  if (pathname === "/api/initial-claude") {
    if (method !== "GET") requireOwner(user);
    const claude = await import("./initial-generate");
    if (method === "GET") return claude.getMyTrigger(env, user);
    if (method === "PUT") return claude.saveMyTrigger(request, env, user);
    if (method === "DELETE") return claude.deleteMyTrigger(env, user);
  }
  if (pathname.startsWith("/api/initial-cases")) {
    requireInitialAccess(user);
    const initialGenerate = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/generate$/);
    if (initialGenerate && method === "POST") return (await import("./initial-generate")).generateInitial(env, user, decodeURIComponent(initialGenerate[1]));
    if (initialGenerate && method === "DELETE") return (await import("./initial-generate")).cancelGeneration(env, user, decodeURIComponent(initialGenerate[1]));
    if (method === "GET" && pathname === "/api/initial-cases") return listInitialCases(env);
    if (method === "POST" && pathname === "/api/initial-cases") return createInitialCase(request, env, user);
    const initialCase = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)$/);
    if (initialCase) {
      const caseId = decodeURIComponent(initialCase[1]);
      if (method === "GET") return getInitialCase(env, caseId);
      if (method === "PATCH") return setInitialCaseStatus(request, env, user, caseId);
      if (method === "DELETE") return deleteInitialCase(env, user, caseId);
    }
    const initialFiles = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/files$/);
    if (method === "POST" && initialFiles) return uploadInitialFile(request, env, user, decodeURIComponent(initialFiles[1]), url);
    const initialFile = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/files\/([^/]+)$/);
    if (method === "DELETE" && initialFile) return deleteInitialFile(env, user, decodeURIComponent(initialFile[1]), decodeURIComponent(initialFile[2]));
    const initialPage = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/files\/([^/]+)\/pages\/(\d+)$/);
    if (method === "POST" && initialPage) return uploadInitialPage(request, env, decodeURIComponent(initialPage[1]), decodeURIComponent(initialPage[2]), Number(initialPage[3]));
    const initialContent = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/files\/([^/]+)\/content$/);
    if (method === "GET" && initialContent) {
      const page = url.searchParams.get("page");
      return downloadInitialFile(env, decodeURIComponent(initialContent[1]), decodeURIComponent(initialContent[2]), page ? Math.max(1, Math.trunc(Number(page)) || 1) : null);
    }
    const initialPetition = routeMatch(pathname, /^\/api\/initial-cases\/([^/]+)\/petitions\/([^/]+)$/);
    if (method === "PATCH" && initialPetition) return updateInitialPetition(request, env, user, decodeURIComponent(initialPetition[1]), decodeURIComponent(initialPetition[2]));
  }
  if (pathname.startsWith("/api/contestation-models")) {
    requireAnyPermission(user, ["legal", "settings"]);
    const models = await import("./contestation-piece");
    if (pathname === "/api/contestation-models" && method === "GET") return models.listContestModels(env);
    if (pathname === "/api/contestation-models" && method === "POST") return models.saveContestModel(request, env, user);
    const model = routeMatch(pathname, /^\/api\/contestation-models\/([^/]+)$/);
    if (model && method === "DELETE") return models.deleteContestModel(env, user, decodeURIComponent(model[1]));
  }
  if (pathname === "/api/contestation-claude") {
    if (method !== "GET") requireOwner(user);
    const claude = await import("./contestation-generate");
    if (method === "GET") return claude.getMyTrigger(env, user);
    if (method === "PUT") return claude.saveMyTrigger(request, env, user);
    if (method === "DELETE") return claude.deleteMyTrigger(env, user);
  }
  if (pathname.startsWith("/api/contestation-cases")) {
    requireContestationAccess(user);
    if (method === "GET" && pathname === "/api/contestation-cases") return listContestationCases(env);
    if (method === "POST" && pathname === "/api/contestation-cases") return createContestationCase(request, env, user);
    const contestApprove = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/approve$/);
    if (contestApprove && method === "POST") return (await import("./contestation-piece")).approvePiece(env, user, decodeURIComponent(contestApprove[1]));
    const contestGenerate = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/generate$/);
    if (contestGenerate && method === "POST") return (await import("./contestation-generate")).generateContestation(env, user, decodeURIComponent(contestGenerate[1]));
    if (contestGenerate && method === "DELETE") return (await import("./contestation-generate")).cancelGeneration(env, user, decodeURIComponent(contestGenerate[1]));
    const contestCase = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)$/);
    if (contestCase) {
      const caseId = decodeURIComponent(contestCase[1]);
      if (method === "GET") return getContestationCase(env, caseId);
      if (method === "PATCH") return setContestationCaseStatus(request, env, user, caseId);
      if (method === "DELETE") return deleteContestationCase(env, user, caseId);
    }
    const contestFiles = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/files$/);
    if (method === "POST" && contestFiles) return uploadContestationFile(request, env, user, decodeURIComponent(contestFiles[1]), url);
    const contestFile = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/files\/([^/]+)$/);
    if (method === "DELETE" && contestFile) return deleteContestationFile(env, user, decodeURIComponent(contestFile[1]), decodeURIComponent(contestFile[2]));
    const contestPage = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/files\/([^/]+)\/pages\/(\d+)$/);
    if (method === "POST" && contestPage) return uploadContestationPage(request, env, decodeURIComponent(contestPage[1]), decodeURIComponent(contestPage[2]), Number(contestPage[3]));
    const contestContent = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/files\/([^/]+)\/content$/);
    if (method === "GET" && contestContent) {
      const page = url.searchParams.get("page");
      return downloadContestationFile(env, decodeURIComponent(contestContent[1]), decodeURIComponent(contestContent[2]), page ? Math.max(1, Math.trunc(Number(page)) || 1) : null);
    }
    const contestData = routeMatch(pathname, /^\/api\/contestation-cases\/([^/]+)\/data$/);
    if (method === "PATCH" && contestData) return updateContestationData(request, env, user, decodeURIComponent(contestData[1]));
  }
  if (pathname.startsWith("/api/contestation-theses")) {
    requireContestationAccess(user);
    if (method === "GET" && pathname === "/api/contestation-theses") return listContestationTheses(env);
    if (method === "POST" && pathname === "/api/contestation-theses") return saveContestationThesis(request, env, user);
    if (method === "POST" && pathname === "/api/contestation-theses/import-models") return importModelTheses(env, user);
    if (method === "GET" && pathname === "/api/contestation-theses/model-review") return modelReviewInfo();
    const thesis = routeMatch(pathname, /^\/api\/contestation-theses\/([^/]+)$/);
    if (thesis) {
      const thesisId = decodeURIComponent(thesis[1]);
      if (method === "PATCH") return patchContestationThesis(request, env, user, thesisId);
      if (method === "DELETE") return deleteContestationThesis(env, user, thesisId);
    }
    const thesisVersions = routeMatch(pathname, /^\/api\/contestation-theses\/([^/]+)\/versions$/);
    if (method === "GET" && thesisVersions) return contestationThesisVersions(env, decodeURIComponent(thesisVersions[1]));
  }
  if (pathname.startsWith("/api/api-hub/")) {
    // API Hub por módulo: o principal vê tudo; os demais só os módulos que ele liberou na central (Configurações).
    if (pathname === "/api/api-hub/summary") requireApiHubModule(user, ...API_HUB_MODULES.map((item) => item.id));
    else if (/^\/api\/api-hub\/zapi\/instances\/[^/]+\/(qr|status)$/.test(pathname)) requireApiHubModule(user, "conexoes", "instancias", "diagnostico");
    else if (pathname === "/api/api-hub/events") requireApiHubModule(user, "monitor");
    else if (pathname.startsWith("/api/api-hub/zapi/")) requireApiHubModule(user, "instancias");
    else if (/^\/api\/api-hub\/secrets\/[^/]+\/reveal$/.test(pathname)) requireOwner(user); // valor da chave: só o principal
    else if (pathname.startsWith("/api/api-hub/secrets") || pathname.startsWith("/api/api-hub/integrations")) requireApiHubModule(user, "secrets");
    else requireOwner(user);
  }
  if (method === "GET" && pathname === "/api/api-hub/summary") {
    // Resumo completo (eventos, secrets cadastrados, webhooks) para o principal e para quem tem módulo além de Conexões.
    const full = user.isOwner || (user.apiHubModules ?? []).some((module) => module !== "conexoes" && module !== "docs" && module !== "mcp" && module !== "creditos");
    return getApiHubSummary(env, full);
  }
  if (method === "GET" && pathname === "/api/api-hub/events") return getApiHubEvents(env, url);
  if (method === "GET" && pathname === "/api/api-hub/zapi/instances") return listApiHubInstances(env);
  if (method === "POST" && pathname === "/api/api-hub/zapi/instances") return createApiHubInstance(request, env, user);
  if (pathname === "/api/api-hub/integrations" || pathname.startsWith("/api/api-hub/integrations/")) {
    const integrations = await import("./api-hub-integrations");
    if (pathname === "/api/api-hub/integrations" && method === "GET") return integrations.listIntegrations(env);
    if (pathname === "/api/api-hub/integrations" && method === "POST") return integrations.saveIntegration(request, env, user);
    const integrationTest = routeMatch(pathname, /^\/api\/api-hub\/integrations\/([^/]+)\/test$/);
    if (integrationTest && method === "POST") return integrations.testIntegrationById(env, user, decodeURIComponent(integrationTest[1]));
    const integration = routeMatch(pathname, /^\/api\/api-hub\/integrations\/([^/]+)$/);
    if (integration && method === "PUT") return integrations.saveIntegration(request, env, user, decodeURIComponent(integration[1]));
    if (integration && method === "DELETE") return integrations.deleteIntegration(env, user, decodeURIComponent(integration[1]));
  }
  if (method === "POST" && pathname === "/api/api-hub/secrets") return saveApiHubSecret(request, env, user);
  if (method === "POST" && pathname === "/api/api-hub/secrets/import-env") return importApiHubEnvSecrets(env, user);
  if (method === "POST" && pathname === "/api/api-hub/secrets/GITHUB_TOKEN/test") return (await import("./api-hub-github")).testGitHubToken(env);
  if (method === "GET" && pathname === "/api/api-hub/secrets/GITHUB_TOKEN/automation") return (await import("./automation-keys")).automationGitHubStatus(env);
  const automationRevoke = routeMatch(pathname, /^\/api\/api-hub\/secrets\/GITHUB_TOKEN\/automation\/([^/]+)\/revoke$/);
  if (method === "POST" && automationRevoke) { requireOwner(user); return (await import("./automation-keys")).revokeAutomationKey(env, user, decodeURIComponent(automationRevoke[1])); }
  const apiHubSecretReveal = routeMatch(pathname, /^\/api\/api-hub\/secrets\/([^/]+)\/reveal$/);
  if (method === "POST" && apiHubSecretReveal) return revealApiHubSecret(env, user, decodeURIComponent(apiHubSecretReveal[1]));
  const apiHubSecret = routeMatch(pathname, /^\/api\/api-hub\/secrets\/([^/]+)$/);
  if (method === "DELETE" && apiHubSecret) return deleteApiHubSecret(env, decodeURIComponent(apiHubSecret[1]));
  const apiHubInstance = routeMatch(pathname, /^\/api\/api-hub\/zapi\/instances\/([^/]+)\/(qr|status)$/);
  if (method === "GET" && apiHubInstance) {
    const instanceRef = decodeURIComponent(apiHubInstance[1]);
    return apiHubInstance[2] === "qr" ? getApiHubQrCode(env, instanceRef) : getApiHubInstanceStatus(env, instanceRef);
  }
  const apiHubManagedInstance = routeMatch(pathname, /^\/api\/api-hub\/zapi\/instances\/([^/]+)$/);
  if (method === "PUT" && apiHubManagedInstance) return updateApiHubInstance(request, env, user, decodeURIComponent(apiHubManagedInstance[1]));
  const apiHubDisconnect = routeMatch(pathname, /^\/api\/api-hub\/zapi\/instances\/([^/]+)\/disconnect$/);
  if (method === "POST" && apiHubDisconnect) { return disconnectApiHubInstance(env, decodeURIComponent(apiHubDisconnect[1])); }
  const apiHubImport = routeMatch(pathname, /^\/api\/api-hub\/zapi\/instances\/([^/]+)\/import-chats$/);
  if (method === "POST" && apiHubImport) { return importApiHubChats(env, decodeURIComponent(apiHubImport[1]), ctx); }
  const apiHubBackfill = routeMatch(pathname, /^\/api\/api-hub\/zapi\/instances\/([^/]+)\/backfill-names$/);
  if (method === "POST" && apiHubBackfill) { return backfillApiHubContactNames(env, decodeURIComponent(apiHubBackfill[1]), ctx); }
  if (method === "POST" && pathname === "/api/auth/presence") {
    await touchPresence(request, env, user);
    return json({ ok: true });
  }
  if (method === "POST" && pathname === "/api/auth/activity") {
    await recordActivity(request, env, user);
    return json({ ok: true });
  }
  if (method === "GET" && pathname === "/api/account/avatar") return getUserAvatar(env, user.id);
  if (method === "GET" && pathname === "/api/team-chat/summary") return teamChatSummary(env, user);
  if (method === "GET" && pathname === "/api/team-chat/messages") return listTeamMessages(env, url);
  if (method === "POST" && pathname === "/api/team-chat/messages") return postTeamMessage(request, env, user);
  if (method === "POST" && pathname === "/api/team-chat/read") return markTeamRead(request, env, user);
  if (method === "GET" && pathname === "/api/team-chat/ws") return env.CHAT_ROOMS.getByName(TEAM_ROOM).fetch(request);
  const teamImage = routeMatch(pathname, /^\/api\/team-chat\/messages\/([^/]+)\/image$/);
  if (method === "GET" && teamImage) return getTeamImage(env, teamImage[1]);
  const teamAudio = routeMatch(pathname, /^\/api\/team-chat\/messages\/([^/]+)\/audio$/);
  if (method === "GET" && teamAudio) return getTeamAudio(request, env, teamAudio[1]);
  const chatUserAvatar = routeMatch(pathname, /^\/api\/chat\/users\/([^/]+)\/avatar$/);
  if (method === "GET" && chatUserAvatar) {
    requireAnyPermission(user, ["chat", "leads"]);
    return getUserAvatar(env, decodeURIComponent(chatUserAvatar[1]));
  }
  if (method === "GET" && pathname === "/api/link-preview") {
    requireAnyPermission(user, ["chat", "leads"]);
    return getLinkPreview(url);
  }
  if (method === "POST" && pathname === "/api/settings/change-password") {
    await changePassword(request, env, user);
    return json({ ok: true });
  }
  if (method === "GET" && pathname === "/api/team/members") {
    if (user.role !== "admin" && user.role !== "manager" && !user.permissions.publications) throw new HttpError("Acesso negado.", 403);
    return listTeamMembers(env);
  }
  if (method === "GET" && pathname === "/api/settings/users") {
    requireSettings(user);
    return listUsers(env);
  }
  if (method === "GET" && pathname === "/api/settings/maintenance") {
    requireSettings(user);
    return getMaintenanceSettings(env);
  }
  if (method === "PATCH" && pathname === "/api/settings/maintenance") {
    requireSettings(user);
    return updateMaintenanceSettings(request, env, user);
  }
  // Gatilho da tarefa da Assessoria: fica em API Hub -> Secrets, junto dos outros dois agentes.
  if (pathname === "/api/accessory-claude") {
    requireApiHubModule(user, "creditos");
    const agent = await import("./accessory-generate");
    if (method === "GET") return agent.getAccessoryTrigger(env);
    if (method === "PUT") { requireOwner(user); return agent.saveAccessoryTrigger(request, env, user); }
    if (method === "DELETE") { requireOwner(user); return agent.deleteAccessoryTrigger(env, user); }
  }
  const accessoryRetry = routeMatch(pathname, /^\/api\/accessory\/submissions\/([^/]+)\/analisar$/);
  if (accessoryRetry && method === "POST") {
    requirePermission(user, "accessory");
    return (await import("./accessory-generate")).retryAccessoryAnalysis(env, user, decodeURIComponent(accessoryRetry[1]));
  }
  if (method === "GET" && pathname === "/api/accessory/access") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return getAccessoryAccess(env);
  }
  if (method === "POST" && pathname === "/api/accessory/access") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return releaseAccessoryAccess(request, env, user);
  }
  if (method === "POST" && pathname === "/api/accessory/access/revoke") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return revokeAccessoryAccess(request, env, user);
  }
  if (method === "GET" && pathname === "/api/accessory/companies") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return listAccessoryCompanies(env);
  }
  if (method === "POST" && pathname === "/api/accessory/companies") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return createAccessoryCompany(request, env, user);
  }
  if (method === "GET" && pathname === "/api/accessory/process-cards") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return listAccessoryProcessCards(env, url);
  }
  if (method === "POST" && pathname === "/api/accessory/cleanup-orphans") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return cleanupAccessoryOrphans(env, user);
  }
  const accessoryCard = routeMatch(pathname, /^\/api\/accessory\/process-cards\/([^/]+)$/);
  if (accessoryCard) {
    requireAnyPermission(user, ["accessory", "settings"]);
    const cardId = decodeURIComponent(accessoryCard[1]);
    if (method === "GET") return getAccessoryProcessCard(env, cardId);
    if (method === "POST") return registerAccessoryProcessCard(request, env, user, cardId);
    if (method === "DELETE") return deleteAccessoryProcessCard(env, user, cardId);
  }
  if (method === "POST" && pathname === "/api/accessory/ai-credit-request") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return requestAiCredit(request, env, user);
  }
  // Preparo retroativo: documentos recebidos antes de 18/12/2026 chegaram sem paginas e o agente nao os le.
  if (method === "GET" && pathname === "/api/accessory/unprepared-files") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return listAccessoryUnpreparedFiles(env);
  }
  const accessoryFilePages = routeMatch(pathname, /^\/api\/accessory\/files\/([^/]+)\/pages$/);
  if (accessoryFilePages && method === "POST") {
    requireAnyPermission(user, ["accessory", "settings"]);
    return uploadAccessoryPageInternal(request, env, decodeURIComponent(accessoryFilePages[1]));
  }
  const accessoryDriveFolder = routeMatch(pathname, /^\/api\/accessory\/process-cards\/([^/]+)\/drive-folder$/);
  if (method === "POST" && accessoryDriveFolder) {
    requireAnyPermission(user, ["accessory", "settings"]);
    return organizeAccessoryCardDrive(request, env, user, decodeURIComponent(accessoryDriveFolder[1]));
  }
  const accessoryFile = routeMatch(pathname, /^\/api\/accessory\/files\/([^/]+)$/);
  if (method === "GET" && accessoryFile) {
    requireAnyPermission(user, ["accessory", "settings"]);
    return getAccessoryFile(env, decodeURIComponent(accessoryFile[1]), url);
  }
  const accessoryExtract = routeMatch(pathname, /^\/api\/accessory\/submissions\/([^/]+)\/extract$/);
  if (method === "POST" && accessoryExtract) {
    requireAnyPermission(user, ["accessory", "settings"]);
    return reextractAccessorySubmission(env, decodeURIComponent(accessoryExtract[1]), ctx);
  }
  if (method === "GET" && pathname === "/api/settings/activity") {
    requireOwner(user);
    return listActivity(env, url);
  }
  if (method === "GET" && pathname === "/api/settings/zapi-health") {
    requireOwner(user);
    return getZApiHealth(env);
  }
  if (method === "GET" && pathname === "/api/chat/attendants") {
    requirePermission(user, "chat");
    return listChatAttendants(env);
  }
  if (method === "GET" && pathname === "/api/chat/zapi-channels") {
    requirePermission(user, "chat");
    return json({ channels: await listZApiChannels(env) });
  }
  if (method === "POST" && pathname === "/api/settings/users") {
    requireOwner(user);
    return createUser(request, env, user);
  }
  if (method === "GET" && pathname === "/api/conversations") {
    requireAnyPermission(user, ["chat", "leads"]);
    return listConversations(env, url, user);
  }
  const conversationInstance = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/instance$/);
  if (method === "PATCH" && conversationInstance) {
    requirePermission(user, "chat");
    return updateConversationInstance(request, env, user, decodeURIComponent(conversationInstance[1]));
  }
  if (method === "GET" && pathname === "/api/leads/summary") {
    requirePermission(user, "leads");
    return leadSummary(env);
  }
  if (method === "GET" && pathname === "/api/leads/attendants") {
    requireAnyPermission(user, ["leads", "publications"]);
    return listLeadAttendants(env);
  }
  if (method === "GET" && pathname === "/api/calendar/events") {
    requireAnyPermission(user, ["agenda", "settings"]);
    return listCalendarEvents(env, url, ctx);
  }
  if (method === "GET" && pathname === "/api/calendar/report") {
    requireAnyPermission(user, ["agenda", "settings"]);
    return calendarReport(env, url);
  }
  if (method === "POST" && pathname === "/api/calendar/events") {
    requireAnyPermission(user, ["agenda", "settings"]);
    return createCalendarEvent(request, env, user);
  }
  const calendarSuggestionEdit = routeMatch(pathname, /^\/api\/calendar\/suggestions\/([^/]+)$/);
  if (method === "PATCH" && calendarSuggestionEdit) {
    requireAnyPermission(user, ["agenda", "settings"]);
    return updateCalendarSuggestion(request, env, user, decodeURIComponent(calendarSuggestionEdit[1]));
  }
  const calendarSuggestion = routeMatch(pathname, /^\/api\/calendar\/suggestions\/([^/]+)\/(confirm|reject)$/);
  if (method === "POST" && calendarSuggestion) {
    requireAnyPermission(user, ["agenda", "settings"]);
    const suggestionId = decodeURIComponent(calendarSuggestion[1]);
    return calendarSuggestion[2] === "confirm"
      ? confirmCalendarSuggestion(env, user, suggestionId)
      : rejectCalendarSuggestion(env, user, suggestionId);
  }
  const calendarEvent = routeMatch(pathname, /^\/api\/calendar\/events\/([^/]+)$/);
  if (method === "PATCH" && calendarEvent) {
    requireAnyPermission(user, ["agenda", "settings"]);
    return updateCalendarEvent(request, env, user, calendarEvent[1]);
  }
  if (method === "DELETE" && calendarEvent) {
    requireAnyPermission(user, ["agenda", "settings"]);
    return deleteCalendarEvent(env, user, calendarEvent[1]);
  }
  if (method === "GET" && pathname === "/api/tasks") {
    requireAnyPermission(user, ["tasks", "settings"]);
    return listTasks(env, url, user);
  }
  if (method === "POST" && pathname === "/api/tasks") {
    requireAnyPermission(user, ["tasks", "settings"]);
    return createTask(request, env, user);
  }
  const processTask = routeMatch(pathname, /^\/api\/processes\/([^/]+)\/tasks$/);
  if (method === "POST" && processTask) {
    requireAnyPermission(user, ["tasks", "processes", "settings"]);
    return createTask(request, env, user, decodeURIComponent(processTask[1]));
  }
  const taskProvidence = routeMatch(pathname, /^\/api\/tasks\/([^/]+)\/providence$/);
  if (method === "POST" && taskProvidence) {
    requireAnyPermission(user, ["tasks", "publications", "settings"]);
    return completeTaskProvidence(request, env, user, decodeURIComponent(taskProvidence[1]));
  }
  const task = routeMatch(pathname, /^\/api\/tasks\/([^/]+)$/);
  if (method === "PATCH" && task) {
    requireAnyPermission(user, ["tasks", "settings"]);
    return updateTask(request, env, user, task[1]);
  }
  if (method === "DELETE" && task) {
    requireAnyPermission(user, ["tasks", "settings"]);
    return deleteTask(env, user, task[1]);
  }
  if (method === "GET" && pathname === "/api/processes/options") {
    requireAnyPermission(user, ["processes", "settings"]);
    return listProcessOptions(env, url);
  }
  if (method === "GET" && pathname === "/api/tasks/process-options") {
    requireAnyPermission(user, ["tasks", "processes", "settings"]);
    return listTaskProcessOptions(env, url);
  }
  if (method === "GET" && pathname === "/api/processes/alerts") {
    requireAnyPermission(user, ["processes", "publications", "settings"]);
    return processAlerts(env, user, url.searchParams.get("team") === "1");
  }
  if (method === "GET" && pathname === "/api/processes/report/details") {
    requireAnyPermission(user, ["processes", "settings"]);
    return processesReportDetails(env, url, user);
  }
  if (method === "GET" && pathname === "/api/processes/report") {
    requireAnyPermission(user, ["processes", "settings"]);
    return processesReport(env, url);
  }
  if (method === "GET" && pathname === "/api/processes/draft") {
    requireAnyPermission(user, ["processes", "settings"]);
    return getProcessDraft(env, user);
  }
  if (method === "PUT" && pathname === "/api/processes/draft") {
    requireAnyPermission(user, ["processes", "settings"]);
    return saveProcessDraft(request, env, user);
  }
  if (method === "DELETE" && pathname === "/api/processes/draft") {
    requireAnyPermission(user, ["processes", "settings"]);
    return deleteProcessDraft(env, user);
  }
  if (method === "GET" && pathname === "/api/processes") {
    requireAnyPermission(user, ["processes", "settings"]);
    return listProcesses(env, url);
  }
  if (method === "POST" && pathname === "/api/processes") {
    requireAnyPermission(user, ["processes", "settings"]);
    return createProcess(request, env, user);
  }
  if (method === "POST" && pathname === "/api/processes/import") {
    requireAdmin(user);
    return importProcesses(request, env, user);
  }
  if (method === "POST" && pathname === "/api/processes/import/backfill") {
    requireAdmin(user);
    return backfillImportedProcesses(env, user);
  }
  const process = routeMatch(pathname, /^\/api\/processes\/([^/]+)$/);
  if (method === "GET" && process) {
    requireAnyPermission(user, ["processes", "settings"]);
    return getProcess(env, decodeURIComponent(process[1]), user);
  }
  if (method === "PATCH" && process) {
    requireAnyPermission(user, ["processes", "settings"]);
    return updateProcess(request, env, user, decodeURIComponent(process[1]));
  }
  if (method === "DELETE" && process) {
    requireAnyPermission(user, ["processes", "settings"]);
    return deleteProcess(env, user, decodeURIComponent(process[1]));
  }
  if (method === "GET" && pathname === "/api/publications/summary") {
    requireAnyPermission(user, ["publications", "settings"]);
    return publicationSummary(env, user);
  }
  if (method === "GET" && pathname === "/api/publications/lawyers") {
    requireAdmin(user);
    return listMonitoredLawyers(env, user);
  }
  const monitoredLawyer = routeMatch(pathname, /^\/api\/publications\/lawyers\/([^/]+)$/);
  if (method === "PATCH" && monitoredLawyer) {
    requireAdmin(user);
    return updateMonitoredLawyer(request, env, user, decodeURIComponent(monitoredLawyer[1]));
  }
  if (method === "GET" && pathname === "/api/publications/sync-history") {
    requireAdmin(user);
    return publicationSyncHistory(env, user, url);
  }
  if (method === "POST" && pathname === "/api/publications/sync") {
    requireAdmin(user);
    const lookbackDays = url.searchParams.get("days") ? Number(url.searchParams.get("days")) : undefined;
    return json(await syncPublications(env, user, { lookbackDays }));
  }
  if (method === "POST" && pathname === "/api/publications/backfill-analysis") {
    requireAdmin(user);
    const batch = Number(url.searchParams.get("limit") ?? 150);
    return json(await backfillPublicationAnalysis(env, Number.isFinite(batch) ? batch : 150));
  }
  if (method === "POST" && pathname === "/api/publications/backfill-parties") {
    requireAdmin(user);
    const batch = Number(url.searchParams.get("cnjs") ?? 10);
    return json(await backfillPublicationParties(env, Number.isFinite(batch) ? batch : 10));
  }
  if (method === "POST" && pathname === "/api/publications/backfill-deadlines") {
    requireAdmin(user);
    return backfillPublicationDeadlines(env, user);
  }
  if (method === "POST" && pathname === "/api/publications/criminal-alerts/backfill") {
    requireAdmin(user);
    return backfillCriminalAlerts(env, user);
  }
  if (method === "POST" && pathname === "/api/publications") {
    requireAdmin(user);
    return createManualPublication(request, env, user);
  }
  if (method === "GET" && pathname === "/api/controladoria/overview") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return controladoriaOverview(env, user, url);
  }
  if (method === "GET" && pathname === "/api/controladoria/client-phases") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return controladoriaClientPhases(env);
  }
  if (method === "GET" && pathname === "/api/controladoria/datajud") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return controladoriaDatajud(env, user, url);
  }
  if (method === "POST" && pathname === "/api/controladoria/datajud/refresh") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return requestDatajudRefresh(request, env, user, ctx);
  }
  if (method === "POST" && pathname === "/api/reports/owner-panel/send") {
    requireOwner(user);
    return json(await sendOwnerReport(env));
  }
  if (method === "POST" && pathname === "/api/reports/morning/resend") {
    requireSettings(user);
    const body = await readJson<{ missingOnly?: unknown }>(request).catch(() => ({ missingOnly: false }));
    return resendMorningReport(env, user, ctx, { missingOnly: body.missingOnly === true });
  }
  const contractEvent = routeMatch(pathname, /^\/api\/contracts\/events\/([^/]+)$/);
  if (contractEvent && method === "PATCH") {
    requireAnyPermission(user, ["contracts"]);
    return updateContractEvent(request, env, user, contractEvent[1]);
  }
  const contractClient = routeMatch(pathname, /^\/api\/contracts\/client\/([^/]+)$/);
  if (contractClient && method === "GET") {
    requireAnyPermission(user, ["contracts"]);
    return contractClientReport(env, contractClient[1]);
  }
  if (method === "GET" && pathname === "/api/contracts/report") {
    requireAnyPermission(user, ["contracts"]);
    return contractsReport(env, url);
  }
  if (method === "GET" && pathname === "/api/controladoria/publication") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return controladoriaPublication(env, user, url);
  }
  if (method === "GET" && pathname === "/api/controladoria/process-movements") {
    requireAnyPermission(user, ["processes", "controladoria", "settings"]);
    return controladoriaProcessMovements(env, url);
  }
  if (method === "POST" && pathname === "/api/controladoria/process-movements/refresh") {
    requireAnyPermission(user, ["processes", "controladoria", "settings"]);
    return refreshProcessMovements(request, env, user, ctx);
  }
  if (method === "GET" && pathname === "/api/controladoria/history-sync") {
    requireAnyPermission(user, ["processes", "controladoria", "settings"]);
    return json(await (await import("./process-history")).loadHistoryProgress(env));
  }
  if (method === "POST" && pathname === "/api/controladoria/history-sync/run") {
    requireSettings(user);
    const work = import("./process-history").then((module) => module.backfillProcessHistory(env)).catch(() => undefined);
    ctx.waitUntil(work);
    return json({ queued: true }, { status: 202 });
  }
  if (method === "POST" && pathname === "/api/controladoria/djen-sweep") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    const { sweepDjen } = await import("./process-history");
    return json(await sweepDjen(env, { limit: 6, budgetMs: 60_000 }));
  }
  if (method === "POST" && pathname === "/api/controladoria/diagnosis/run") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    const { runDiagnosis } = await import("./process-diagnosis-store");
    return runDiagnosis(request, env, user);
  }
  if (method === "POST" && pathname === "/api/controladoria/diagnosis/review") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    const { reviewDiagnosis } = await import("./process-diagnosis-store");
    return reviewDiagnosis(request, env, user);
  }
  if (pathname === "/api/controladoria/boxes" && method === "GET") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return (await import("./controladoria-boxes")).controladoriaBoxes(env, url);
  }
  if (method === "POST" && (pathname === "/api/controladoria/boxes/move" || pathname === "/api/controladoria/boxes/owner")) {
    requireAnyPermission(user, ["controladoria", "settings"]);
    const boxes = await import("./controladoria-boxes");
    return pathname.endsWith("/move") ? boxes.moveBox(request, env, user) : boxes.setBoxOwner(request, env, user);
  }
  if (pathname === "/api/controladoria/charge" && (method === "GET" || method === "POST")) {
    requireAnyPermission(user, ["controladoria", "settings"]);
    const charge = await import("./controladoria-charge");
    return method === "GET" ? charge.chargeOverview(env) : charge.setCharge(request, env, user);
  }
  if (method === "GET" && pathname === "/api/controladoria/stalled") {
    requireAnyPermission(user, ["processes", "controladoria", "settings"]);
    return controladoriaStalled(env, user, url);
  }
  if (method === "GET" && pathname === "/api/controladoria/assignees") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return controladoriaAssignees(env, user, url);
  }
  if (method === "POST" && pathname === "/api/controladoria/tasks/undo") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return undoControladoriaTask(request, env, user);
  }
  if (method === "POST" && pathname === "/api/controladoria/tasks") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return createControladoriaTasks(request, env, user);
  }
  if (method === "POST" && pathname === "/api/controladoria/redistribution") {
    requireAnyPermission(user, ["controladoria", "settings"]);
    return requestRedistribution(request, env, user);
  }
  if (pathname === "/api/publications/deadline-rules" || pathname.startsWith("/api/publications/deadline-rules/")) {
    requireAdmin(user);
    const rules = await import("./deadline-rules");
    if (pathname === "/api/publications/deadline-rules" && method === "GET") return rules.listDeadlineRules(env);
    if (pathname === "/api/publications/deadline-rules" && method === "POST") return rules.createDeadlineRule(request, env, user);
    const ruleMatch = routeMatch(pathname, /^\/api\/publications\/deadline-rules\/([^/]+)$/);
    if (ruleMatch && method === "PATCH") return rules.updateDeadlineRule(request, env, user, decodeURIComponent(ruleMatch[1]));
    if (ruleMatch && method === "DELETE") return rules.deleteDeadlineRule(env, user, decodeURIComponent(ruleMatch[1]));
  }
  if (method === "GET" && pathname === "/api/publications") {
    requireAnyPermission(user, ["publications", "settings"]);
    return listPublications(env, user, url, ctx);
  }
  if (method === "GET" && pathname === "/api/publications/report/items") {
    requireAnyPermission(user, ["publications", "settings"]);
    return publicationsReportItems(env, user, url);
  }
  if (method === "GET" && pathname === "/api/publications/report") {
    requireAnyPermission(user, ["publications", "settings"]);
    return publicationsReport(env, user, url);
  }
  const publicationDeadline = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/deadlines\/([^/]+)\/validate$/);
  if (method === "POST" && publicationDeadline) {
    requireAnyPermission(user, ["publications", "settings"]);
    return validatePublicationDeadline(request, env, user, decodeURIComponent(publicationDeadline[1]), decodeURIComponent(publicationDeadline[2]));
  }
  const publicationRead = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/read$/);
  if (method === "POST" && publicationRead) {
    requireAnyPermission(user, ["publications", "settings"]);
    return markPublicationRead(request, env, user, decodeURIComponent(publicationRead[1]));
  }
  const publicationComplete = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/complete$/);
  if (method === "POST" && publicationComplete) {
    requireAnyPermission(user, ["publications", "settings"]);
    return completePublication(request, env, user, decodeURIComponent(publicationComplete[1]));
  }
  const publicationProvidence = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/providence$/);
  if (method === "POST" && publicationProvidence) {
    requireAnyPermission(user, ["publications", "settings"]);
    return registerPublicationProvidence(request, env, user, decodeURIComponent(publicationProvidence[1]));
  }
  const publicationTask = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/tasks$/);
  if (method === "POST" && publicationTask) {
    requireAnyPermission(user, ["publications", "settings"]);
    return createPublicationTask(request, env, user, decodeURIComponent(publicationTask[1]));
  }
  const publicationSuggestions = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/process-suggestions$/);
  if (method === "GET" && publicationSuggestions) {
    requireAnyPermission(user, ["publications", "settings"]);
    return publicationProcessSuggestions(env, user, decodeURIComponent(publicationSuggestions[1]));
  }
  const publicationProcess = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/process$/);
  if (method === "POST" && publicationProcess) {
    requireAnyPermission(user, ["publications", "settings"]);
    return linkPublicationProcess(request, env, user, decodeURIComponent(publicationProcess[1]));
  }
  const publicationCalendar = routeMatch(pathname, /^\/api\/publications\/([^/]+)\/calendar$/);
  if (method === "POST" && publicationCalendar) {
    requireAnyPermission(user, ["publications", "settings"]);
    return createPublicationCalendarEvent(request, env, user, decodeURIComponent(publicationCalendar[1]));
  }
  const publication = routeMatch(pathname, /^\/api\/publications\/([^/]+)$/);
  if (method === "GET" && publication) {
    requireAnyPermission(user, ["publications", "settings"]);
    return getPublication(env, user, decodeURIComponent(publication[1]));
  }
  if (method === "PATCH" && publication) {
    requireAnyPermission(user, ["publications", "settings"]);
    return updatePublication(request, env, user, decodeURIComponent(publication[1]));
  }
  if (method === "POST" && pathname === "/api/ai/luna") {
    requireAnyPermission(user, ["chat", "leads", "clients"]);
    return handleLunaRequest(request, env, user);
  }
  if (method === "POST" && pathname === "/api/contacts/quick") {
    requirePermission(user, "chat");
    return quickStartContact(request, env, user);
  }
  const mapTile = routeMatch(pathname, /^\/api\/map\/tile\/(\d+)\/(\d+)\/(\d+)$/);
  if (method === "GET" && mapTile) {
    requirePermission(user, "chat");
    return getMapTile(Number(mapTile[1]), Number(mapTile[2]), Number(mapTile[3]));
  }
  if (method === "GET" && pathname === "/api/contacts") {
    requireAnyPermission(user, ["clients", "leads"]);
    return listContacts(env, Boolean(user.permissions.clients));
  }
  if (method === "POST" && pathname === "/api/contacts") {
    requirePermission(user, "clients");
    return createContact(request, env, user);
  }
  if (method === "GET" && pathname === "/api/documents") {
    requirePermission(user, "clients");
    return listContactDocuments(env);
  }
  if (method === "GET" && pathname === "/api/drive/files") {
    requireAnyPermission(user, ["drive", "settings"]);
    ctx.waitUntil(ensureDriveWatch(env).catch((reason) => console.error(JSON.stringify({ event: "drive.watch.ensure_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
    return listDriveFiles(env, url);
  }
  if (method === "GET" && pathname === "/api/drive/ws") {
    requireAnyPermission(user, ["drive", "settings"]);
    return env.CHAT_ROOMS.getByName(DRIVE_ROOM).fetch(request);
  }
  if (method === "GET" && pathname === "/api/drive/connect") {
    requireAdmin(user);
    return startDriveOAuth(env, user);
  }
  if (method === "POST" && pathname === "/api/drive/files") {
    requireAnyPermission(user, ["drive", "settings"]);
    return uploadDriveFiles(request, env, user, url);
  }
  if (method === "POST" && pathname === "/api/drive/folders") {
    requireAnyPermission(user, ["drive", "settings"]);
    return createDriveFolder(request, env, user);
  }
  const driveFile = routeMatch(pathname, /^\/api\/drive\/files\/([^/]+)$/);
  if (method === "PATCH" && driveFile) {
    requireAnyPermission(user, ["drive", "settings"]);
    return renameDriveFile(request, env, user, driveFile[1]);
  }
  if (method === "DELETE" && driveFile) {
    requireAnyPermission(user, ["drive", "settings"]);
    return deleteDriveFile(env, user, driveFile[1]);
  }
  const driveFileDownload = routeMatch(pathname, /^\/api\/drive\/files\/([^/]+)\/download$/);
  if (method === "GET" && driveFileDownload) {
    requireAnyPermission(user, ["drive", "settings"]);
    return downloadDriveFile(env, driveFileDownload[1], url.searchParams.get("filename"), url.searchParams.get("inline") === "1");
  }
  const driveFileThumbnail = routeMatch(pathname, /^\/api\/drive\/files\/([^/]+)\/thumbnail$/);
  if (method === "GET" && driveFileThumbnail) {
    requireAnyPermission(user, ["drive", "settings"]);
    return thumbnailDriveFile(env, driveFileThumbnail[1]);
  }
  const documentDownload = routeMatch(pathname, /^\/api\/documents\/([^/]+)\/download$/);
  if (method === "GET" && documentDownload) {
    requirePermission(user, "clients");
    return downloadContactDocument(env, documentDownload[1]);
  }
  const documentAction = routeMatch(pathname, /^\/api\/documents\/([^/]+)$/);
  if (method === "PATCH" && documentAction) {
    requirePermission(user, "clients");
    return renameContactDocument(request, env, user, documentAction[1]);
  }
  if (method === "DELETE" && documentAction) {
    requirePermission(user, "clients");
    return deleteContactDocument(env, user, documentAction[1]);
  }
  const contactEdit = routeMatch(pathname, /^\/api\/contacts\/([^/]+)$/);
  if (method === "GET" && contactEdit) {
    requirePermission(user, "clients");
    return getContact(env, contactEdit[1]);
  }
  if (method === "PATCH" && contactEdit) {
    requirePermission(user, "clients");
    return updateContact(request, env, user, contactEdit[1]);
  }
  if (method === "POST" && pathname === "/api/media") {
    requireAnyPermission(user, ["chat", "clients"]);
    return uploadMedia(request, env, user, url);
  }

  const media = routeMatch(pathname, /^\/api\/(?:media|files)\/(.+)$/);
  if (method === "GET" && media) {
    requireAnyPermission(user, ["chat", "leads", "clients"]);
    return getMedia(env, decodeURIComponent(media[1]), url);
  }

  const contactDocuments = routeMatch(pathname, /^\/api\/contacts\/([^/]+)\/documents$/);
  if (method === "GET" && contactDocuments) {
    requirePermission(user, "clients");
    return listContactDocuments(env, contactDocuments[1]);
  }
  if (method === "POST" && contactDocuments) {
    requirePermission(user, "clients");
    return uploadContactDocuments(request, env, user, contactDocuments[1]);
  }

  const contactAvatar = routeMatch(pathname, /^\/api\/contacts\/([^/]+)\/avatar$/);
  if (method === "GET" && contactAvatar) {
    requireAnyPermission(user, ["chat", "leads", "clients"]);
    return getContactAvatar(env, contactAvatar[1]);
  }

  const messages = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/messages$/);
  if (messages && method === "GET") {
    requireAnyPermission(user, ["chat", "leads"]);
    return listMessages(env, messages[1], url);
  }
  if (messages && method === "POST") {
    requirePermission(user, "chat");
    return sendMessage(request, env, user, messages[1], ctx);
  }

  const messageTaskDone = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)\/task-done$/);
  if (messageTaskDone && method === "POST") {
    requirePermission(user, "chat");
    return setMessageTaskDone(request, env, user, messageTaskDone[1], messageTaskDone[2]);
  }
  const messageAction = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/messages\/([^/]+)$/);
  if (messageAction && method === "PATCH") {
    requirePermission(user, "chat");
    return editMessage(request, env, user, messageAction[1], messageAction[2]);
  }
  if (messageAction && method === "DELETE") {
    requirePermission(user, "chat");
    return deleteMessage(env, user, messageAction[1], messageAction[2]);
  }

  const conversationMedia = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/media$/);
  if (conversationMedia && method === "POST") {
    requirePermission(user, "chat");
    return sendMediaMessage(request, env, user, conversationMedia[1], ctx);
  }

  // Arquivo grande: sobe em pedaços (a Cloudflare recusa requisição acima de 100 MB) e só então é entregue.
  if (method === "POST" && pathname === "/api/uploads/large/start") {
    requirePermission(user, "chat");
    return startLargeUpload(request, env, user);
  }
  if (method === "PUT" && pathname === "/api/uploads/large/part") {
    requirePermission(user, "chat");
    return uploadLargePart(request, env, user, url);
  }
  if (method === "POST" && pathname === "/api/uploads/large/abort") {
    requirePermission(user, "chat");
    return abortLargeUpload(request, env, user);
  }
  const conversationLargeMedia = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/media\/large$/);
  if (conversationLargeMedia && method === "POST") {
    requirePermission(user, "chat");
    return finishLargeUpload(request, env, user, conversationLargeMedia[1], ctx);
  }

  const conversationShared = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/(location|contact)$/);
  if (conversationShared && method === "POST") {
    requirePermission(user, "chat");
    return sendSharedItem(request, env, user, conversationShared[1], conversationShared[2] as "location" | "contact", ctx);
  }

  const conversationLoss = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/lead-loss$/);
  if (conversationLoss && method === "POST") {
    requirePermission(user, "leads");
    return markLeadLost(request, env, user, conversationLoss[1]);
  }
  if (conversationLoss && method === "DELETE") {
    requirePermission(user, "leads");
    return reopenLead(env, user, conversationLoss[1]);
  }

  const conversationRead = routeMatch(pathname,/^\/api\/conversations\/([^/]+)\/read$/);
  if (conversationRead && method === "POST") {
    requirePermission(user, "chat");
    return markConversationRead(env, user, conversationRead[1]);
  }

  const conversationArchive = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/archive$/);
  if (conversationArchive && method === "PATCH") {
    requirePermission(user, "chat");
    return updateConversationArchive(request, env, user, conversationArchive[1]);
  }

  const conversationAssignee = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/assignee$/);
  if (conversationAssignee && method === "PATCH") {
    requirePermission(user, "chat");
    return updateConversationAssignee(request, env, user, conversationAssignee[1]);
  }

  const conversationAssignmentEvents = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/assignment-events$/);
  if (conversationAssignmentEvents && method === "GET") {
    requirePermission(user, "chat");
    return listConversationAssignmentEvents(env, conversationAssignmentEvents[1]);
  }

  const conversationEntryEvents = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/entry-events$/);
  if (conversationEntryEvents && method === "GET") {
    requirePermission(user, "chat");
    return listConversationEntryEvents(env, conversationEntryEvents[1]);
  }
  if (conversationEntryEvents && method === "POST") {
    requirePermission(user, "chat");
    return recordConversationEntry(env, user, conversationEntryEvents[1]);
  }

  const conversationLuna = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/luna$/);
  if (conversationLuna && method === "PATCH") {
    requireAdmin(user);
    return updateConversationLuna(request, env, user, conversationLuna[1]);
  }

  const conversationStatus = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/status$/);
  if (conversationStatus && method === "PATCH") {
    requirePermission(user, "chat");
    return updateConversationStatus(request, env, user, conversationStatus[1], ctx);
  }

  const legalForward = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/legal-forward$/);
  if (legalForward && method === "POST") {
    requireAnyPermission(user, ["chat", "leads"]);
    const body = await readJson<{ message?: string }>(request).catch(() => ({ message: undefined }));
    return forwardContractToLegal(env, user, legalForward[1], body.message ?? null);
  }

  if (method === "GET" && pathname === "/api/legal-referrals") {
    requireAnyPermission(user, ["legal", "publications", "settings"]);
    return listLegalReferrals(env);
  }
  if (method === "GET" && pathname === "/api/legal-referrals/team") {
    requireAnyPermission(user, ["legal", "publications", "settings"]);
    return listLegalTeam(env);
  }
  const legalReferral = routeMatch(pathname, /^\/api\/legal-referrals\/([^/]+)$/);
  if (legalReferral && method === "PATCH") {
    requireAnyPermission(user, ["legal", "publications", "settings"]);
    return updateLegalReferral(request, env, user, decodeURIComponent(legalReferral[1]));
  }
  const legalNoticeRoute = routeMatch(pathname, /^\/api\/legal-referrals\/([^/]+)\/client-notice$/);
  if (legalNoticeRoute && method === "POST") {
    requireAnyPermission(user, ["legal", "publications", "settings"]);
    return resendProtocolNotice(env, user, decodeURIComponent(legalNoticeRoute[1]));
  }
  const legalReferralHistoryRoute = routeMatch(pathname, /^\/api\/legal-referrals\/([^/]+)\/history$/);
  if (legalReferralHistoryRoute && method === "GET") {
    requireAnyPermission(user, ["legal", "publications", "settings"]);
    return legalReferralHistory(env, decodeURIComponent(legalReferralHistoryRoute[1]));
  }

  const conversationTags = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/tags$/);
  if (conversationTags && method === "GET") {
    requirePermission(user, "chat");
    return listConversationTags(env, conversationTags[1]);
  }
  if (conversationTags && method === "PATCH") {
    requirePermission(user, "chat");
    return updateConversationTag(request, env, user, conversationTags[1]);
  }

  if (method === "GET" && pathname === "/api/conversations/ws") {
    requireAnyPermission(user, ["chat", "leads"]);
    return env.CHAT_ROOMS.getByName(INBOX_ROOM).fetch(request);
  }

  const websocket = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/ws$/);
  if (method === "GET" && websocket) {
    requirePermission(user, "chat");
    return env.CHAT_ROOMS.getByName(websocket[1]).fetch(request);
  }

  const lead = routeMatch(pathname, /^\/api\/leads\/([^/]+)\/classification$/);
  if (method === "PATCH" && lead) {
    requirePermission(user, "leads");
    return updateClassification(request, env, user, lead[1]);
  }
  const leadStage = routeMatch(pathname, /^\/api\/leads\/([^/]+)\/stage$/);
  if (method === "PATCH" && leadStage) {
    requireAnyPermission(user, ["chat", "leads"]);
    return updateLeadStage(request, env, user, leadStage[1]);
  }

  const notes = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/notes$/);
  if (method === "GET" && notes) {
    requirePermission(user, "leads");
    return listConversationNotes(env, notes[1]);
  }
  if (method === "POST" && notes) {
    requirePermission(user, "leads");
    return addNote(request, env, user, notes[1]);
  }
  const timeline = routeMatch(pathname, /^\/api\/conversations\/([^/]+)\/timeline$/);
  if (method === "GET" && timeline) {
    requirePermission(user, "leads");
    return listConversationTimeline(env, timeline[1]);
  }

  const userAccess = routeMatch(pathname, /^\/api\/settings\/users\/([^/]+)\/access$/);
  if (method === "PATCH" && userAccess) {
    requireOwner(user);
    return updateUserAccess(request, env, user, userAccess[1]);
  }
  const userAvatar = routeMatch(pathname, /^\/api\/settings\/users\/([^/]+)\/avatar$/);
  if (method === "GET" && userAvatar) {
    requireAnyPermission(user, ["leads", "settings"]);
    return getUserAvatar(env, userAvatar[1]);
  }
  const userReset = routeMatch(pathname, /^\/api\/settings\/users\/([^/]+)\/send-password-reset$/);
  if (method === "POST" && userReset) {
    requireOwner(user);
    return sendPasswordReset(request, env, user, userReset[1]);
  }
  const userInvite = routeMatch(pathname, /^\/api\/settings\/users\/([^/]+)\/resend-invite$/);
  if (method === "POST" && userInvite) {
    requireOwner(user);
    return resendInvite(request, env, user, userInvite[1]);
  }
  const managedUser = routeMatch(pathname, /^\/api\/settings\/users\/([^/]+)$/);
  if (method === "DELETE" && managedUser) {
    requireOwner(user);
    return deleteUser(env, user, managedUser[1]);
  }

  return error("Rota não encontrada.", 404);
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      const pathname = new URL(request.url).pathname;
      const mcpResponse = await handleMcpRoute(request, env);
      if (mcpResponse) return mcpResponse;
      // Página pública de download do arquivo grande (link enviado ao WhatsApp). Sem sessão, por desenho:
      // quem recebe o cartão é o cliente, que não tem acesso ao sistema. O token assinado é a credencial.
      const share = routeMatch(pathname, /^\/(?:arquivo|a)\/([^/]+)(\/baixar)?$/);
      if (share && (request.method === "GET" || request.method === "HEAD")) {
        const code = decodeURIComponent(share[1]);
        const short = pathname.startsWith("/a/");
        try {
          if (share[2]) return short ? await shortDownload(env, code, request) : await shareDownload(env, code, request);
          return short ? await shortLandingPage(env, code) : await shareLandingPage(env, code);
        } catch (reason) {
          const status = reason instanceof HttpError ? reason.status : 500;
          return new Response("Arquivo indisponível.", { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
        }
      }
      if ((request.method === "GET" || request.method === "HEAD") && !pathname.startsWith("/api/")) {
        const response = await env.ASSETS.fetch(request);
        // Arquivo de /assets/ que não existe (ex.: instante de um deploy) cai no fallback do app e voltaria como HTML com cache de 1 ano
        // (CSS/JS "quebrados" para todos). Aqui vira 404 sem cache, para nunca ser guardado no edge nem no service worker.
        if (pathname.startsWith("/assets/") && /text\/html/i.test(response.headers.get("Content-Type") ?? "")) {
          return new Response("Arquivo não encontrado.", { status: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain; charset=utf-8" } });
        }
        return response;
      }
      return await routeApi(request, env, ctx);
    } catch (reason) {
      if (reason instanceof HttpError) {
        const pathname = new URL(request.url).pathname;
        if (pathname.startsWith("/api/accessory/intake")) return accessoryPublicError(request, env, reason);
        return error(reason.message, reason.status);
      }
      console.error(JSON.stringify({ event: "request.failed", path: new URL(request.url).pathname, name: reason instanceof Error ? reason.name : typeof reason, message: reason instanceof Error ? reason.message : String(reason), stack: reason instanceof Error ? reason.stack?.split("\n").slice(0, 6).join(" | ") : undefined }));
      return error("Erro interno do servidor.", 500);
    }
  },
  async scheduled(controller, env, ctx): Promise<void> {
    // Madrugada (20h-5h de Manaus): só busca de dados do tribunal e reclassificação. Não envia nada a ninguém.
    if (controller.cron === "15 0-9 * * *") {
      ctx.waitUntil(import("./night-recovery").then((module) => module.runNightRecovery(env)).catch((reason) => console.error(JSON.stringify({ event: "controladoria.night_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
      return;
    }
    // Cron das :30: só a manutenção da Controladoria (partes e análise das intimações), em execução própria.
    if (controller.cron === "30 10-23 * * *") {
      ctx.waitUntil(import("./controladoria-charge").then((module) => module.runDailyCharge(env, new Date(controller.scheduledTime))).catch((reason) => console.error(JSON.stringify({ event: "controladoria.charge_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
      ctx.waitUntil(scheduledPublicationMaintenance(env).catch((reason) => console.error(JSON.stringify({ event: "publications.maintenance_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
      return;
    }
    // Contratos do tráfego assinados hoje que ainda não geraram o aviso ao Dr. Alysson (uma vez por contrato).
    ctx.waitUntil(sendMissedAlyssonNotices(env).catch((reason) => console.error(JSON.stringify({ event: "contract.alysson_catchup.failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
    const sync = scheduledPublicationSync(env).catch((reason) => {
      console.error(JSON.stringify({ event: "publications.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
    });
    // 8h (Manaus): intimações que chegaram (processos e prazos) para a Dra. Kariny, o Dr. Alysson e o administrador.
    // Os dois relatórios das 8h saem UM DEPOIS DO OUTRO (e com pausa entre mensagens): primeiro as intimações que chegaram, depois os processos parados.
    if (isMorningReportHour(controller.scheduledTime)) {
      ctx.waitUntil((async () => {
        await sendMorningReports(env).catch((reason) => console.error(JSON.stringify({ event: "morning_whatsapp_report.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" })));
        await sendStalledReports(env).catch((reason) => console.error(JSON.stringify({ event: "stalled_whatsapp_report.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" })));
      })());
    }
    // 16h (Manaus): relatório de CONTRATOS para a Dra. Kariny e o Dr. Alysson — independente da sincronização e do relatório das 17h.
    if (isOwnerReportHour(controller.scheduledTime)) {
      ctx.waitUntil(sendOwnerReport(env).catch((reason) => {
        console.error(JSON.stringify({ event: "owner_whatsapp_report.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
      }));
    }
    if (isContractsReportHour(controller.scheduledTime)) {
      ctx.waitUntil(sendContractsReports(env).catch((reason) => {
        console.error(JSON.stringify({ event: "contracts_whatsapp_report.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
      }));
    }
    if (isDailyReportHour(controller.scheduledTime)) {
      ctx.waitUntil(sync.then(() => sendDailyWhatsAppReports(env)).catch((reason) => {
        console.error(JSON.stringify({ event: "daily_whatsapp_report.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }));
      }));
    } else {
      ctx.waitUntil(sync);
    }
    ctx.waitUntil(ensureDriveWatch(env).catch((reason) => console.error(JSON.stringify({ event: "drive.watch.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
    // Repete o arquivamento da Assessoria no Drive para arquivos que falharam ou ficaram sem extração.
    ctx.waitUntil(import("./accessory-generate").then((module) => module.sweepAccessoryAnalyses(env)).catch((reason) => console.error(JSON.stringify({ event: "accessory.analysis.sweep_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
    ctx.waitUntil(import("./accessory-drive").then((module) => module.syncAccessoryFilesToDrive(env)).catch((reason) => console.error(JSON.stringify({ event: "accessory.drive.scheduled_failed", reason: reason instanceof Error ? reason.message : "unknown" }))));
  },
} satisfies ExportedHandler<AppEnv>;
