import { HttpError } from "./http";
import type { AppEnv } from "./types";

export const DEFAULT_CHANNEL_REF = "env-default";

export interface ConversationChannelScope {
  channelId: string;
  conversationId: string;
  contactId: string;
  instanceRef: string;
}

type ChannelState = {
  id: string;
  conversationId: string;
  contactId: string;
  instanceRef: string;
  assigneeId: string | null;
  stage: string;
  classification: "hot" | "warm" | "cold";
  classificationSource: "automatic" | "manual";
  score: number;
  lastMessageAt: string | null;
  unreadCount: number;
  online: number;
  lastSeenAt: string | null;
  createdAt: string;
  updatedAt: string;
  waitingSince: string | null;
  serviceStatus: "new" | "in_progress" | "waiting_customer" | "resolved";
  lunaAutonomousEnabled: number;
  lunaEnabledBy: string | null;
  lunaEnabledAt: string | null;
};

export async function resolveConversationChannel(env: AppEnv, channelId: string): Promise<ConversationChannelScope> {
  const row = await env.DB.prepare(`SELECT id AS channelId, conversation_id AS conversationId,
      contact_id AS contactId, instance_ref AS instanceRef
    FROM conversation_channels WHERE id = ?1`).bind(channelId).first<ConversationChannelScope>();
  if (!row) throw new HttpError("Conversa não encontrada.", 404);
  return row;
}

export async function findConversationChannel(env: AppEnv, contactId: string, instanceRef: string): Promise<ConversationChannelScope | null> {
  return env.DB.prepare(`SELECT id AS channelId, conversation_id AS conversationId,
      contact_id AS contactId, instance_ref AS instanceRef
    FROM conversation_channels WHERE contact_id = ?1 AND instance_ref = ?2`)
    .bind(contactId, instanceRef).first<ConversationChannelScope>();
}

export async function createConversationChannel(env: AppEnv, conversationId: string, contactId: string, instanceRef: string): Promise<ConversationChannelScope> {
  const existing = await findConversationChannel(env, contactId, instanceRef);
  if (existing) return existing;
  const state = await env.DB.prepare(`SELECT assignee_id AS assigneeId, stage, classification,
      classification_source AS classificationSource, score, last_message_at AS lastMessageAt,
      unread_count AS unreadCount, online, last_seen_at AS lastSeenAt, created_at AS createdAt,
      updated_at AS updatedAt, waiting_since AS waitingSince, service_status AS serviceStatus,
      luna_autonomous_enabled AS lunaAutonomousEnabled, luna_enabled_by AS lunaEnabledBy,
      luna_enabled_at AS lunaEnabledAt
    FROM conversations WHERE id = ?1`).bind(conversationId).first<Omit<ChannelState, "id" | "conversationId" | "contactId" | "instanceRef">>();
  if (!state) throw new HttpError("Conversa não encontrada.", 404);
  const channelId = instanceRef === DEFAULT_CHANNEL_REF ? conversationId : crypto.randomUUID();
  await env.DB.prepare(`INSERT INTO conversation_channels
    (id, conversation_id, contact_id, instance_ref, assignee_id, stage, classification, classification_source,
     score, last_message_at, unread_count, online, last_seen_at, created_at, updated_at, waiting_since,
     service_status, luna_autonomous_enabled, luna_enabled_by, luna_enabled_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20)`)
    .bind(channelId, conversationId, contactId, instanceRef, state.assigneeId, state.stage, state.classification,
      state.classificationSource, state.score, state.lastMessageAt, state.unreadCount, state.online, state.lastSeenAt,
      state.createdAt, state.updatedAt, state.waitingSince, state.serviceStatus, state.lunaAutonomousEnabled,
      state.lunaEnabledBy, state.lunaEnabledAt).run();
  return { channelId, conversationId, contactId, instanceRef };
}

export async function ensureConversationChannel(env: AppEnv, conversationId: string, contactId: string, instanceRef: string): Promise<ConversationChannelScope> {
  return (await findConversationChannel(env, contactId, instanceRef)) ?? createConversationChannel(env, conversationId, contactId, instanceRef);
}
