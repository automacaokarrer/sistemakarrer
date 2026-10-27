import { safeEqual } from "./auth";
import { HttpError, cleanText, json, readJson } from "./http";
import { audit } from "./repository";
import { googleFetch } from "./drive";
import { criminalConditionSql, isCriminalPublication } from "./publications";
import { repairMojibake, repairMojibakeJson } from "./text-normalization";
import type { AppEnv, SessionUser } from "./types";

const CALENDAR_API = "https://www.googleapis.com/calendar/v3";
const CALENDAR_TIME_ZONE = "America/Manaus";

type GoogleEvent = {
  id?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  etag?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
};

type CalendarEventRow = {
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
  allDay: number;
  htmlLink: string | null;
  etag: string | null;
  eventType: "Intimação" | "Compromisso";
  status: string | null;
  publicationId: string | null;
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  proceduralClass: string | null;
  communicationType: string | null;
  classification: string | null;
  availableOn: string | null;
  publishedOn: string | null;
  startDeadlineOn: string | null;
  idealDeadlineOn: string | null;
  criticalDeadlineOn: string | null;
  legalDeadlineOn: string | null;
  officialUrl: string | null;
  originalText: string | null;
  summaryJson: string | null;
  suggestedAction: string | null;
  lawyerNames: string | null;
  assignedUserId: string | null;
  assignedUserName: string | null;
  responsibleId: string | null;
  responsibleName: string | null;
  processTitle: string | null;
  processPartiesJson: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  source?: "google" | "suggestion";
  suggestionId?: string | null;
  deadlineId?: string | null;
  deadlineKind?: string | null;
  suggestionStatus?: string | null;
};

function iso(value: unknown, label: string, required = true): string | null {
  const text = cleanText(value, 80, required);
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) throw new HttpError(`${label} inválido.`, 422);
  return date.toISOString();
}

function dateOnly(value: unknown, label: string, required = true): string | null {
  const text = cleanText(value, 10, required);
  if (!text) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new HttpError(`${label} inválida.`, 422);
  const date = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) throw new HttpError(`${label} inválida.`, 422);
  return text;
}

function nextCalendarDay(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}

function eventTimes(event: GoogleEvent): { startsAt: string; endsAt: string; allDay: boolean } | null {
  const startsAt = event.start?.dateTime ?? event.start?.date;
  const endsAt = event.end?.dateTime ?? event.end?.date;
  if (!startsAt || !endsAt) return null;
  const allDay = !event.start?.dateTime;
  return { startsAt: allDay ? `${startsAt.slice(0, 10)}T12:00:00.000Z` : startsAt, endsAt: allDay ? `${endsAt.slice(0, 10)}T12:00:00.000Z` : endsAt, allDay };
}

function eventPayload(input: { title: string; description?: string | null; location?: string | null; startsAt: string; endsAt: string; allDay?: boolean; localId?: string }) {
  const payload: Record<string, unknown> = {
    summary: input.title,
    description: input.description ?? undefined,
    location: input.location ?? undefined,
    extendedProperties: { private: { karrer_crm_id: input.localId ?? "" } },
  };
  if (input.allDay) {
    payload.start = { date: input.startsAt.slice(0, 10) };
    payload.end = { date: input.endsAt.slice(0, 10) };
  } else {
    payload.start = { dateTime: input.startsAt, timeZone: CALENDAR_TIME_ZONE };
    payload.end = { dateTime: input.endsAt, timeZone: CALENDAR_TIME_ZONE };
  }
  return payload;
}

function calendarPath(path: string): string {
  return `${CALENDAR_API}/calendars/primary/${path}`;
}

async function assertCalendar(response: Response, message: string): Promise<void> {
  if (response.ok) return;
  await response.arrayBuffer().catch(() => undefined);
  throw new HttpError(message, response.status === 401 || response.status === 403 ? 503 : response.status === 404 ? 404 : 502);
}

async function upsertCalendarEvent(env: AppEnv, event: GoogleEvent, userId: string | null): Promise<void> {
  if (!event.id || event.status === "cancelled") {
    if (event.id) await env.DB.prepare("DELETE FROM calendar_events WHERE google_event_id = ?1").bind(event.id).run();
    return;
  }
  const times = eventTimes(event);
  if (!times) return;
  const privateId = event.extendedProperties?.private?.karrer_crm_id || null;
  const local = privateId ? await env.DB.prepare("SELECT id, process_id AS processId, contact_id AS contactId, conversation_id AS conversationId FROM calendar_events WHERE id = ?1").bind(privateId).first<{ id: string; processId: string | null; contactId: string | null; conversationId: string | null }>() : null;
  const existing = await env.DB.prepare("SELECT id, process_id AS processId, contact_id AS contactId, conversation_id AS conversationId FROM calendar_events WHERE google_event_id = ?1").bind(event.id).first<{ id: string; processId: string | null; contactId: string | null; conversationId: string | null }>();
  const id = local?.id ?? existing?.id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO calendar_events
    (id, google_event_id, calendar_id, process_id, contact_id, conversation_id, title, description, location, starts_at, ends_at, all_day, html_link, etag, updated_by, updated_at)
    VALUES (?1, ?2, 'primary', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)
    ON CONFLICT(google_event_id) DO UPDATE SET
      process_id = COALESCE(excluded.process_id, calendar_events.process_id),
      contact_id = COALESCE(excluded.contact_id, calendar_events.contact_id),
      conversation_id = COALESCE(excluded.conversation_id, calendar_events.conversation_id),
      title = excluded.title, description = excluded.description, location = excluded.location,
      starts_at = excluded.starts_at, ends_at = excluded.ends_at, all_day = excluded.all_day,
      html_link = excluded.html_link, etag = excluded.etag, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .bind(id, event.id, local?.processId ?? existing?.processId ?? null, local?.contactId ?? existing?.contactId ?? null, local?.conversationId ?? existing?.conversationId ?? null,
      event.summary ?? "Sem título", event.description ?? null, event.location ?? null, times.startsAt, times.endsAt, times.allDay ? 1 : 0,
      event.htmlLink ?? null, event.etag ?? null, userId, now).run();
}

async function listGoogleEvents(env: AppEnv, from: string, to: string): Promise<GoogleEvent[]> {
  const params = new URLSearchParams({ timeMin: from, timeMax: to, singleEvents: "true", orderBy: "startTime", showDeleted: "true", maxResults: "2500" });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  let response: Response;
  try {
    response = await googleFetch(env, `${calendarPath("events")}?${params}`, { signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
  await assertCalendar(response, "Não foi possível consultar a agenda do Google Calendar. Autorize o acesso ao Calendar para a conta institucional.");
  const result = await response.json() as { items?: GoogleEvent[] };
  return result.items ?? [];
}

async function ensureCalendarWatch(env: AppEnv): Promise<void> {
  const current = await env.DB.prepare("SELECT channel_id AS channelId, expiration FROM google_calendar_watch_channels WHERE expiration > ?1 ORDER BY expiration DESC LIMIT 1").bind(new Date(Date.now() + 60 * 60 * 1000).toISOString()).first<{ channelId: string; expiration: string }>();
  if (current) return;
  const channelId = crypto.randomUUID();
  const channelToken = crypto.randomUUID();
  const response = await googleFetch(env, calendarPath("events/watch"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: channelId, type: "web_hook", address: `${env.APP_BASE_URL}/api/webhooks/google-calendar`, token: channelToken }),
  });
  if (!response.ok) return;
  const result = await response.json() as { resourceId?: string; expiration?: string };
  if (!result.resourceId || !result.expiration) return;
  await env.DB.prepare("DELETE FROM google_calendar_watch_channels").run();
  await env.DB.prepare("INSERT INTO google_calendar_watch_channels (channel_id, resource_id, channel_token, expiration) VALUES (?1, ?2, ?3, ?4)").bind(channelId, result.resourceId, channelToken, new Date(Number(result.expiration)).toISOString()).run();
}

export async function handleCalendarWebhook(request: Request, env: AppEnv): Promise<Response> {
  const channelId = request.headers.get("x-goog-channel-id");
  const channelToken = request.headers.get("x-goog-channel-token");
  if (!channelId || !channelToken) return new Response(null, { status: 204 });
  const channel = await env.DB.prepare("SELECT channel_token AS channelToken FROM google_calendar_watch_channels WHERE channel_id = ?1").bind(channelId).first<{ channelToken: string }>();
  if (!channel || !(await safeEqual(channel.channelToken, channelToken))) return new Response(null, { status: 401 });
  const from = new Date(Date.now() - 45 * 86400000).toISOString();
  const to = new Date(Date.now() + 120 * 86400000).toISOString();
  const events = await listGoogleEvents(env, from, to);
  for (const event of events) await upsertCalendarEvent(env, event, null);
  return new Response(null, { status: 204 });
}

async function listCalendarEventsLegacy(env: AppEnv, url: URL): Promise<Response> {
  const now = new Date();
  const from = iso(url.searchParams.get("from"), "Data inicial", false) ?? new Date(now.getTime() - 7 * 86400000).toISOString();
  const to = iso(url.searchParams.get("to"), "Data final", false) ?? new Date(now.getTime() + 45 * 86400000).toISOString();
  const events = await listGoogleEvents(env, from, to);
  for (const event of events) await upsertCalendarEvent(env, event, null);
  await ensureCalendarWatch(env);
  const result = await env.DB.prepare(`SELECT ce.id, ce.google_event_id AS googleEventId, ce.calendar_id AS calendarId,
    ce.process_id AS processId, ce.contact_id AS contactId, ce.conversation_id AS conversationId, ce.title, ce.description, ce.location,
    ce.starts_at AS startsAt, ce.ends_at AS endsAt, ce.all_day AS allDay, ce.html_link AS htmlLink, ce.etag,
    CASE WHEN jp.id IS NULL THEN 'Compromisso' ELSE 'Intimação' END AS eventType,
    jp.operational_status AS status, jp.id AS publicationId, jp.cnj_number AS cnjNumber,
    jp.tribunal, jp.court_body AS courtBody, jp.available_on AS availableOn, jp.published_on AS publishedOn,
    (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'start') AS startDeadlineOn,
    (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'ideal') AS idealDeadlineOn,
    (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'critical') AS criticalDeadlineOn,
    (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'legal') AS legalDeadlineOn,
    assigned.name AS assignedUserName,
    GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames, lp.title AS processTitle,
    COALESCE(NULLIF((SELECT json_group_array(json_object('id', pp.id, 'name', pp.name, 'role', pp.role, 'document', pp.document, 'email', pp.email, 'phone', pp.phone))
      FROM process_parties pp WHERE pp.process_id = COALESCE(ce.process_id, jp.process_id)), '[]'),
      NULLIF(lp.parties_json, ''), NULLIF(jp.parties_json, ''), '[]') AS processPartiesJson,
    ce.created_by AS createdBy, ce.updated_by AS updatedBy, ce.created_at AS createdAt, ce.updated_at AS updatedAt
    FROM calendar_events ce
    LEFT JOIN publication_calendar_events pce ON pce.calendar_event_id = ce.id
    LEFT JOIN judicial_publications jp ON jp.id = pce.publication_id
    LEFT JOIN users assigned ON assigned.id = jp.assigned_user_id
    LEFT JOIN publication_lawyers pl ON pl.publication_id = jp.id
    LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
    LEFT JOIN legal_processes lp ON lp.id = COALESCE(ce.process_id, jp.process_id)
    WHERE ce.starts_at < ?2 AND ce.ends_at > ?1
    GROUP BY ce.id ORDER BY ce.starts_at ASC, ce.title COLLATE NOCASE`).bind(from, to).all<CalendarEventRow>();
  return json({ events: result.results });
}

void listCalendarEventsLegacy;

export async function listCalendarEvents(env: AppEnv, url: URL, ctx?: ExecutionContext): Promise<Response> {
  const now = new Date();
  const from = iso(url.searchParams.get("from"), "Data inicial", false) ?? new Date(now.getTime() - 7 * 86400000).toISOString();
  const to = iso(url.searchParams.get("to"), "Data final", false) ?? new Date(now.getTime() + 45 * 86400000).toISOString();
  const refresh = (async () => {
    try {
      const events = await listGoogleEvents(env, from, to);
      for (const event of events) await upsertCalendarEvent(env, event, null);
    } catch {
      // As sugestões locais continuam visíveis mesmo quando o escopo do Calendar precisa de reautorização.
    }
    try { await ensureCalendarWatch(env); } catch { /* a agenda local não depende da renovação do canal */ }
  })();
  if (ctx) ctx.waitUntil(refresh);
  else await refresh;
  const [result, suggestions] = await Promise.all([
    env.DB.prepare(`SELECT ce.id, ce.google_event_id AS googleEventId, ce.calendar_id AS calendarId,
      ce.process_id AS processId, ce.contact_id AS contactId, ce.conversation_id AS conversationId,
      CASE WHEN jp.id IS NULL THEN ce.title
        ELSE COALESCE(NULLIF(jp.classification, 'Outra publicação'), jp.communication_type, ce.title)
      END AS title, ce.description, ce.location,
      ce.starts_at AS startsAt, ce.ends_at AS endsAt, ce.all_day AS allDay, ce.html_link AS htmlLink, ce.etag,
      CASE WHEN jp.id IS NULL THEN 'Compromisso' ELSE 'Intimação' END AS eventType,
      jp.operational_status AS status, jp.id AS publicationId, jp.cnj_number AS cnjNumber,
      jp.tribunal, jp.court_body AS courtBody, jp.procedural_class AS proceduralClass, jp.communication_type AS communicationType,
      jp.classification, jp.available_on AS availableOn, jp.published_on AS publishedOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'start') AS startDeadlineOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'ideal') AS idealDeadlineOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'critical') AS criticalDeadlineOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'legal') AS legalDeadlineOn,
      jp.official_url AS officialUrl, jp.original_text AS originalText, jp.summary_json AS summaryJson,
      jp.suggested_action AS suggestedAction, assigned.id AS assignedUserId, assigned.name AS assignedUserName,
      ce.assignee_id AS responsibleId, responsible.name AS responsibleName,
      GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames, lp.title AS processTitle,
      COALESCE(NULLIF((SELECT json_group_array(json_object('id', pp.id, 'name', pp.name, 'role', pp.role, 'document', pp.document, 'email', pp.email, 'phone', pp.phone))
        FROM process_parties pp WHERE pp.process_id = COALESCE(ce.process_id, jp.process_id)), '[]'),
        NULLIF(lp.parties_json, ''), NULLIF(jp.parties_json, ''), '[]') AS processPartiesJson,
      ce.created_by AS createdBy, ce.updated_by AS updatedBy, ce.created_at AS createdAt, ce.updated_at AS updatedAt,
      CASE WHEN ces.id IS NULL OR ces.status <> 'pending' THEN 'google' ELSE 'suggestion' END AS source,
      ces.id AS suggestionId, ces.deadline_id AS deadlineId, ces.deadline_kind AS deadlineKind, ces.status AS suggestionStatus
      FROM calendar_events ce
      LEFT JOIN publication_calendar_events pce ON pce.calendar_event_id = ce.id
      LEFT JOIN calendar_event_suggestions ces ON ces.calendar_event_id = ce.id
      LEFT JOIN judicial_publications jp ON jp.id = COALESCE(pce.publication_id, ces.publication_id)
      LEFT JOIN users assigned ON assigned.id = jp.assigned_user_id
      LEFT JOIN users responsible ON responsible.id = ce.assignee_id
      LEFT JOIN publication_lawyers pl ON pl.publication_id = jp.id
      LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
      LEFT JOIN legal_processes lp ON lp.id = COALESCE(ce.process_id, jp.process_id)
      WHERE ce.starts_at < ?2 AND ce.ends_at > ?1
      GROUP BY ce.id ORDER BY ce.starts_at ASC, ce.title COLLATE NOCASE`).bind(from, to).all<CalendarEventRow>(),
    env.DB.prepare(`SELECT ces.id AS id, '' AS googleEventId, 'primary' AS calendarId,
      jp.process_id AS processId, NULL AS contactId, NULL AS conversationId,
      ces.title, ces.description, NULL AS location,
      ces.starts_on || 'T12:00:00.000Z' AS startsAt,
      ces.ends_on || 'T12:00:00.000Z' AS endsAt,
      ces.all_day AS allDay, NULL AS htmlLink, NULL AS etag,
      'Intimação' AS eventType, jp.operational_status AS status,
      jp.id AS publicationId, jp.cnj_number AS cnjNumber, jp.tribunal, jp.court_body AS courtBody, jp.procedural_class AS proceduralClass,
      jp.communication_type AS communicationType, jp.classification, jp.available_on AS availableOn,
      jp.published_on AS publishedOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'start') AS startDeadlineOn,
      jp.official_url AS officialUrl, jp.original_text AS originalText,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'ideal') AS idealDeadlineOn,
      (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'critical') AS criticalDeadlineOn,
       (SELECT due_on FROM publication_deadlines WHERE publication_id = jp.id AND kind = 'legal') AS legalDeadlineOn,
      jp.summary_json AS summaryJson, jp.suggested_action AS suggestedAction,
      assigned.id AS assignedUserId, assigned.name AS assignedUserName, NULL AS responsibleId, NULL AS responsibleName,
      GROUP_CONCAT(DISTINCT ml.full_name) AS lawyerNames,
      lp.title AS processTitle,
      COALESCE(NULLIF((SELECT json_group_array(json_object('id', pp.id, 'name', pp.name, 'role', pp.role, 'document', pp.document, 'email', pp.email, 'phone', pp.phone))
        FROM process_parties pp WHERE pp.process_id = jp.process_id), '[]'),
        NULLIF(lp.parties_json, ''), NULLIF(jp.parties_json, ''), '[]') AS processPartiesJson,
      NULL AS createdBy, NULL AS updatedBy,
      ces.created_at AS createdAt, ces.updated_at AS updatedAt,
      'suggestion' AS source, ces.id AS suggestionId, ces.deadline_id AS deadlineId,
      ces.deadline_kind AS deadlineKind, ces.status AS suggestionStatus
      FROM calendar_event_suggestions ces
      JOIN judicial_publications jp ON jp.id = ces.publication_id
      LEFT JOIN users assigned ON assigned.id = jp.assigned_user_id
      LEFT JOIN publication_lawyers pl ON pl.publication_id = jp.id
      LEFT JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
      LEFT JOIN legal_processes lp ON lp.id = jp.process_id
      WHERE ces.status = 'pending'
        AND ces.deadline_kind IN ('publication', 'ideal', 'critical', 'legal')
        AND ces.starts_on < date(?2) AND ces.ends_on > date(?1)
      GROUP BY ces.id ORDER BY ces.starts_on ASC, ces.title COLLATE NOCASE`).bind(from, to).all<CalendarEventRow>(),
  ]);
  const allEvents = [...result.results, ...suggestions.results]
    .sort((left, right) => left.startsAt.localeCompare(right.startsAt) || left.title.localeCompare(right.title))
    .map((event) => ({
      ...event,
      title: repairMojibake(event.title),
      description: event.description ? repairMojibake(event.description) : event.description,
      originalText: event.originalText ? repairMojibake(event.originalText) : event.originalText,
      summaryJson: repairMojibakeJson(event.summaryJson),
      suggestedAction: event.suggestedAction ? repairMojibake(event.suggestedAction) : event.suggestedAction,
      isCriminal: isCriminalPublication(event.courtBody, event.proceduralClass),
    }));
  return json({ events: allEvents });
}

type CalendarReportRow = {
  id: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  allDay: number;
  eventType: "Intimação" | "Compromisso";
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  proceduralClass: string | null;
  originalText: string | null;
  status: string | null;
  responsibleName: string | null;
  assignedUserName: string | null;
  processTitle: string | null;
};

export async function calendarReport(env: AppEnv, url: URL): Promise<Response> {
  const today = new Date().toISOString().slice(0, 10);
  const from = dateOnly(url.searchParams.get("from"), "Data inicial", false) ?? new Date(Date.now() - 29 * 86400000).toISOString().slice(0, 10);
  const to = dateOnly(url.searchParams.get("to"), "Data final", false) ?? today;
  if (from > to) throw new HttpError("A data inicial deve ser anterior ou igual à data final.", 422);
  const eventType = cleanText(url.searchParams.get("eventType"), 20);
  const responsibleId = cleanText(url.searchParams.get("responsibleId"), 160);
  const criminalOnly = url.searchParams.get("criminal") === "1";

  const values: string[] = [`${from}T00:00:00.000Z`, `${to}T23:59:59.999Z`];
  const conditions = ["ce.starts_at < ?2 AND ce.ends_at > ?1"];
  if (eventType === "Intimação") conditions.push("jp.id IS NOT NULL");
  else if (eventType === "Compromisso") conditions.push("jp.id IS NULL");
  if (responsibleId) { conditions.push("ce.assignee_id = ?" + (values.length + 1)); values.push(responsibleId); }
  if (criminalOnly) conditions.push(criminalConditionSql("jp"));
  const where = conditions.join(" AND ");

  const rows = await env.DB.prepare(`SELECT ce.id,
      CASE WHEN jp.id IS NULL THEN ce.title ELSE COALESCE(NULLIF(jp.classification, 'Outra publicação'), jp.communication_type, ce.title) END AS title,
      ce.description, ce.starts_at AS startsAt, ce.ends_at AS endsAt, ce.all_day AS allDay,
      CASE WHEN jp.id IS NULL THEN 'Compromisso' ELSE 'Intimação' END AS eventType,
      jp.cnj_number AS cnjNumber, jp.tribunal, jp.court_body AS courtBody, jp.procedural_class AS proceduralClass, jp.original_text AS originalText,
      jp.operational_status AS status, responsible.name AS responsibleName, assigned.name AS assignedUserName,
      lp.title AS processTitle
    FROM calendar_events ce
    LEFT JOIN publication_calendar_events pce ON pce.calendar_event_id = ce.id
    LEFT JOIN judicial_publications jp ON jp.id = pce.publication_id
    LEFT JOIN users responsible ON responsible.id = ce.assignee_id
    LEFT JOIN users assigned ON assigned.id = jp.assigned_user_id
    LEFT JOIN legal_processes lp ON lp.id = COALESCE(ce.process_id, jp.process_id)
    WHERE ${where}
    ORDER BY ce.starts_at ASC`).bind(...values).all<CalendarReportRow>();

  const events = rows.results.map((row) => ({
    id: row.id,
    title: repairMojibake(row.title),
    description: row.description ? repairMojibake(row.description) : row.description,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    allDay: Boolean(row.allDay),
    eventType: row.eventType,
    cnjNumber: row.cnjNumber,
    tribunal: row.tribunal,
    courtBody: row.courtBody,
    status: row.status,
    processTitle: row.processTitle,
    isCriminal: isCriminalPublication(row.courtBody, row.proceduralClass),
    responsibleName: row.responsibleName ?? row.assignedUserName,
    excerpt: row.originalText ? (() => {
      const originalText = repairMojibake(row.originalText);
      return originalText.length > 260 ? `${originalText.slice(0, 260).trim()}…` : originalText.trim();
    })() : null,
  }));

  const byType = new Map<string, number>();
  const byResponsible = new Map<string, number>();
  for (const event of events) {
    byType.set(event.eventType, (byType.get(event.eventType) ?? 0) + 1);
    const name = event.responsibleName ?? "Sem responsável";
    byResponsible.set(name, (byResponsible.get(name) ?? 0) + 1);
  }

  return json({
    from,
    to,
    total: events.length,
    byType: [...byType.entries()].map(([type, total]) => ({ type, total })).sort((left, right) => right.total - left.total),
    byResponsible: [...byResponsible.entries()].map(([name, total]) => ({ name, total })).sort((left, right) => right.total - left.total),
    events,
  });
}

type CalendarSuggestionRow = {
  id: string;
  publicationId: string;
  deadlineId: string;
  calendarEventId: string | null;
  deadlineKind: string;
  title: string;
  description: string | null;
  startsOn: string;
  endsOn: string;
  allDay: number;
  status: "pending" | "confirmed" | "rejected";
  confirmedBy: string | null;
  confirmedAt: string | null;
  assignedUserId: string | null;
  processId: string | null;
  cnjNumber: string | null;
  tribunal: string | null;
  courtBody: string | null;
  hasOperationalDeadline: number;
  editedBy: string | null;
  editedAt: string | null;
};

function calendarSuggestionTitle(suggestion: Pick<CalendarSuggestionRow, "title" | "deadlineKind" | "hasOperationalDeadline" | "editedAt">): string {
  if (suggestion.editedAt) return suggestion.title;
  const fatalPrefix = "PRAZO FATAL PARA ENTREGA · ";
  const missingPrefix = "PRAZO NÃO INFORMADO — AÇÃO IMEDIATA · ";
  if (suggestion.title.startsWith(fatalPrefix) || suggestion.title.startsWith(missingPrefix)) return suggestion.title;
  if (suggestion.deadlineKind === "critical") return fatalPrefix + suggestion.title;
  if (suggestion.deadlineKind === "publication" && !suggestion.hasOperationalDeadline) return missingPrefix + suggestion.title;
  return suggestion.title;
}

async function getCalendarSuggestion(env: AppEnv, user: SessionUser, suggestionId: string): Promise<CalendarSuggestionRow> {
  const row = await env.DB.prepare(`SELECT ces.id, ces.publication_id AS publicationId, ces.deadline_id AS deadlineId,
    ces.calendar_event_id AS calendarEventId, ces.deadline_kind AS deadlineKind, ces.title, ces.description,
    ces.starts_on AS startsOn, ces.ends_on AS endsOn, ces.all_day AS allDay, ces.status,
    ces.confirmed_by AS confirmedBy, ces.confirmed_at AS confirmedAt,
    jp.assigned_user_id AS assignedUserId, jp.process_id AS processId, jp.cnj_number AS cnjNumber,
    jp.tribunal, jp.court_body AS courtBody,
    EXISTS (SELECT 1 FROM publication_deadlines pd WHERE pd.publication_id = jp.id AND pd.kind IN ('ideal', 'critical', 'legal') AND pd.due_on IS NOT NULL) AS hasOperationalDeadline,
    ces.edited_by AS editedBy, ces.edited_at AS editedAt
    FROM calendar_event_suggestions ces
    JOIN judicial_publications jp ON jp.id = ces.publication_id
    WHERE ces.id = ?1`).bind(suggestionId).first<CalendarSuggestionRow>();
  if (!row) throw new HttpError("SugestÃ£o de prazo nÃ£o encontrada.", 404);
  if (user.role !== "admin") {
    const allowed = row.assignedUserId === user.id || await env.DB.prepare(`SELECT 1
      FROM publication_lawyers pl JOIN monitored_lawyers ml ON ml.id = pl.lawyer_id
      WHERE pl.publication_id = ?1 AND ml.user_id = ?2`).bind(row.publicationId, user.id).first();
    if (!allowed) throw new HttpError("VocÃª nÃ£o tem acesso a este prazo.", 403);
  }
  return row;
}

export async function updateCalendarSuggestion(request: Request, env: AppEnv, user: SessionUser, suggestionId: string): Promise<Response> {
  const suggestion = await getCalendarSuggestion(env, user, suggestionId);
  if (suggestion.status !== "pending") throw new HttpError("Somente sugestões pendentes podem ser editadas.", 422);
  const input = await readJson<{ title?: unknown; description?: unknown; startsOn?: unknown }>(request);
  if (input.title === undefined && input.description === undefined && input.startsOn === undefined) throw new HttpError("Informe pelo menos uma alteração.", 422);
  const title = input.title === undefined ? suggestion.title : cleanText(input.title, 240, true)!;
  const description = input.description === undefined ? suggestion.description : cleanText(input.description, 4000);
  const startsOn = input.startsOn === undefined ? suggestion.startsOn : dateOnly(input.startsOn, "Data")!;
  const endsOn = nextCalendarDay(startsOn);
  const updatedAt = new Date().toISOString();
  await env.DB.prepare(`UPDATE calendar_event_suggestions
    SET title = ?1, description = ?2, starts_on = ?3, ends_on = ?4, edited_by = ?5, edited_at = ?6, updated_at = ?6
    WHERE id = ?7 AND status = 'pending'`)
    .bind(title, description, startsOn, endsOn, user.id, updatedAt, suggestion.id).run();
  await audit(env, user, "calendar.suggestion.update", "calendar_event_suggestion", suggestion.id, {
    publicationId: suggestion.publicationId,
    deadlineKind: suggestion.deadlineKind,
    startsOn,
  });
  return json({ ok: true, suggestion: { id: suggestion.id, title, description, startsOn, endsOn, editedBy: user.id, editedAt: updatedAt } });
}

export async function confirmCalendarSuggestion(env: AppEnv, user: SessionUser, suggestionId: string): Promise<Response> {
  const suggestion = await getCalendarSuggestion(env, user, suggestionId);
  if (suggestion.status === "confirmed" && suggestion.calendarEventId) return json({ ok: true, calendarEventId: suggestion.calendarEventId, alreadyExists: true });
  if (suggestion.status === "rejected") throw new HttpError("Esta sugestÃ£o foi recusada e nÃ£o pode ser confirmada.", 422);
  const calendarEventId = crypto.randomUUID();
  const eventTitle = calendarSuggestionTitle(suggestion);
  const description = [suggestion.description, "Confirmado pelo advogado na Agenda institucional.", `Data confirmada: ${suggestion.startsOn}`].filter(Boolean).join("\n");
  const response = await googleFetch(env, calendarPath("events") + "?sendUpdates=none", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      summary: eventTitle,
      description,
      start: { date: suggestion.startsOn },
      end: { date: suggestion.endsOn },
      extendedProperties: { private: {
        karrer_crm_id: calendarEventId,
        karrer_publication_id: suggestion.publicationId,
        karrer_deadline_id: suggestion.deadlineId,
        karrer_suggestion_id: suggestion.id,
      } },
    }),
  });
  await assertCalendar(response, "NÃ£o foi possÃ­vel criar o prazo confirmado no Google Calendar.");
  const event = await response.json() as GoogleEvent;
  if (!event.id) throw new HttpError("A agenda nÃ£o retornou o identificador do prazo.", 502);
  const stamp = new Date().toISOString();
  await env.DB.prepare(`INSERT INTO calendar_events
    (id, google_event_id, calendar_id, process_id, title, description, starts_at, ends_at, all_day, html_link, etag, created_by, updated_by, created_at, updated_at)
    VALUES (?1, ?2, 'primary', ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?10, ?10, ?10)`)
    .bind(calendarEventId, event.id, suggestion.processId, eventTitle, description,
      `${suggestion.startsOn}T12:00:00.000Z`, `${suggestion.endsOn}T12:00:00.000Z`, event.htmlLink ?? null, event.etag ?? null, user.id).run();
  await env.DB.prepare(`UPDATE calendar_event_suggestions
    SET title = ?1, status = 'confirmed', calendar_event_id = ?2, confirmed_by = ?3, confirmed_at = ?4, updated_at = ?4
    WHERE id = ?5 AND status = 'pending'`).bind(eventTitle, calendarEventId, user.id, stamp, suggestion.id).run();
  await audit(env, user, "calendar.suggestion.confirm", "calendar_event_suggestion", suggestion.id, { deadlineKind: suggestion.deadlineKind, publicationId: suggestion.publicationId });
  return json({ ok: true, calendarEventId, htmlLink: event.htmlLink ?? null }, { status: 201 });
}

export async function rejectCalendarSuggestion(env: AppEnv, user: SessionUser, suggestionId: string): Promise<Response> {
  const suggestion = await getCalendarSuggestion(env, user, suggestionId);
  if (suggestion.status === "confirmed") throw new HttpError("Um prazo jÃ¡ confirmado deve ser tratado diretamente na Agenda.", 422);
  await env.DB.prepare("UPDATE calendar_event_suggestions SET status = 'rejected', confirmed_by = ?1, confirmed_at = ?2, updated_at = ?2 WHERE id = ?3 AND status = 'pending'").bind(user.id, new Date().toISOString(), suggestion.id).run();
  await audit(env, user, "calendar.suggestion.reject", "calendar_event_suggestion", suggestion.id, { deadlineKind: suggestion.deadlineKind, publicationId: suggestion.publicationId });
  return json({ ok: true });
}

export async function createCalendarEvent(request: Request, env: AppEnv, user: SessionUser): Promise<Response> {
  const input = await readJson<{ title?: unknown; description?: unknown; location?: unknown; startsAt?: unknown; endsAt?: unknown; contactId?: unknown; conversationId?: unknown; processId?: unknown; allDay?: unknown; assigneeId?: unknown }>(request);
  const title = cleanText(input.title, 200, true)!;
  const startsAt = iso(input.startsAt, "Início")!;
  const endsAt = iso(input.endsAt, "Fim")!;
  if (new Date(endsAt) <= new Date(startsAt)) throw new HttpError("O fim deve ser depois do início.", 422);
  const description = cleanText(input.description, 4000);
  const location = cleanText(input.location, 500);
  const contactId = cleanText(input.contactId, 160);
  const conversationId = cleanText(input.conversationId, 160);
  const processId = cleanText(input.processId, 160);
  const assigneeId = cleanText(input.assigneeId, 160);
  if (processId && !await env.DB.prepare("SELECT id FROM legal_processes WHERE id = ?1").bind(processId).first()) throw new HttpError("Processo não encontrado.", 404);
  const id = crypto.randomUUID();
  const response = await googleFetch(env, calendarPath("events") + "?sendUpdates=none", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(eventPayload({ title, description, location, startsAt, endsAt, allDay: Boolean(input.allDay), localId: id })) });
  await assertCalendar(response, "Não foi possível criar o compromisso no Google Calendar.");
  const event = await response.json() as GoogleEvent;
  await upsertCalendarEvent(env, event, user.id);
  if (contactId || conversationId || processId || assigneeId) await env.DB.prepare("UPDATE calendar_events SET process_id = ?1, contact_id = ?2, conversation_id = ?3, assignee_id = ?4, updated_by = ?5 WHERE id = ?6").bind(processId, contactId, conversationId, assigneeId, user.id, id).run();
  await audit(env, user, "calendar.event.create", "calendar_event", id, { hasContact: Boolean(contactId), hasConversation: Boolean(conversationId) });
  return json({ event: { id, googleEventId: event.id, htmlLink: event.htmlLink ?? null } }, { status: 201 });
}

export async function updateCalendarEvent(request: Request, env: AppEnv, user: SessionUser, eventId: string): Promise<Response> {
  const row = await env.DB.prepare(`SELECT id, google_event_id AS googleEventId, contact_id AS contactId, conversation_id AS conversationId,
    process_id AS processId, assignee_id AS responsibleId, title, description, location, starts_at AS startsAt, ends_at AS endsAt, all_day AS allDay
    FROM calendar_events WHERE id = ?1`).bind(eventId).first<Pick<CalendarEventRow, "id" | "googleEventId" | "processId" | "contactId" | "conversationId" | "responsibleId" | "title" | "description" | "location" | "startsAt" | "endsAt" | "allDay">>();
  if (!row) throw new HttpError("Compromisso não encontrado.", 404);
  const input = await readJson<{ title?: unknown; description?: unknown; location?: unknown; startsAt?: unknown; endsAt?: unknown; contactId?: unknown; conversationId?: unknown; processId?: unknown; allDay?: unknown; assigneeId?: unknown }>(request);
  const title = input.title === undefined ? row.title : cleanText(input.title, 200, true)!;
  const startsAt = input.startsAt === undefined ? row.startsAt : iso(input.startsAt, "Início")!;
  const endsAt = input.endsAt === undefined ? row.endsAt : iso(input.endsAt, "Fim")!;
  if (new Date(endsAt) <= new Date(startsAt)) throw new HttpError("O fim deve ser depois do início.", 422);
  const description = input.description === undefined ? row.description : cleanText(input.description, 4000);
  const location = input.location === undefined ? row.location : cleanText(input.location, 500);
  const processId = input.processId === undefined ? row.processId : cleanText(input.processId, 160);
  const assigneeId = input.assigneeId === undefined ? row.responsibleId : cleanText(input.assigneeId, 160);
  if (processId && !await env.DB.prepare("SELECT id FROM legal_processes WHERE id = ?1").bind(processId).first()) throw new HttpError("Processo não encontrado.", 404);
  const response = await googleFetch(env, calendarPath(`events/${encodeURIComponent(row.googleEventId)}`), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(eventPayload({ title, description, location, startsAt, endsAt, allDay: input.allDay === undefined ? Boolean(row.allDay) : Boolean(input.allDay), localId: eventId })) });
  await assertCalendar(response, "Não foi possível atualizar o compromisso no Google Calendar.");
  const event = await response.json() as GoogleEvent;
  await upsertCalendarEvent(env, event, user.id);
  await env.DB.prepare("UPDATE calendar_events SET process_id = ?1, contact_id = COALESCE(?2, contact_id), conversation_id = COALESCE(?3, conversation_id), assignee_id = ?4, updated_by = ?5, updated_at = ?6 WHERE id = ?7").bind(processId, cleanText(input.contactId, 160), cleanText(input.conversationId, 160), assigneeId, user.id, new Date().toISOString(), eventId).run();
  await audit(env, user, "calendar.event.update", "calendar_event", eventId, {});
  return json({ ok: true });
}

export async function deleteCalendarEvent(env: AppEnv, user: SessionUser, eventId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT google_event_id AS googleEventId FROM calendar_events WHERE id = ?1").bind(eventId).first<{ googleEventId: string }>();
  if (!row) throw new HttpError("Compromisso não encontrado.", 404);
  const response = await googleFetch(env, calendarPath(`events/${encodeURIComponent(row.googleEventId)}`), { method: "DELETE" });
  await assertCalendar(response, "Não foi possível excluir o compromisso do Google Calendar.");
  await env.DB.prepare("DELETE FROM calendar_events WHERE id = ?1").bind(eventId).run();
  await audit(env, user, "calendar.event.delete", "calendar_event", eventId, {});
  return json({ ok: true });
}
