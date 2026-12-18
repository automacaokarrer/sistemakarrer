import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import { listLeadAttendants } from "./settings";
import { manausDate } from "./publications";

it("mostra presença válida e apenas atendimentos em andamento por usuário", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT, avatar_key TEXT);
      CREATE TABLE sessions (user_id TEXT, last_seen_at TEXT, expires_at TEXT);
      CREATE TABLE conversation_channels (assignee_id TEXT, service_status TEXT);
      CREATE TABLE messages (conversation_id TEXT, sender_user_id TEXT, direction TEXT, status TEXT, created_at TEXT);
      CREATE TABLE user_login_sessions (user_id TEXT, started_at TEXT, last_seen_at TEXT, ended_at TEXT, last_page TEXT);`);
    const now = Date.now();
    const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
    const user = db.prepare("INSERT INTO users (id, name, avatar_key) VALUES (?, ?, ?)");
    user.run("ana", "Ana", "avatar/ana");
    user.run("joao", "João", null);
    user.run("lia", "Lia", null);
    const session = db.prepare("INSERT INTO sessions (user_id, last_seen_at, expires_at) VALUES (?, ?, ?)");
    session.run("ana", at(-1), at(60));
    session.run("joao", at(-10), at(60));
    const conversation = db.prepare("INSERT INTO conversation_channels (assignee_id, service_status) VALUES (?, ?)");
    conversation.run("ana", "in_progress");
    conversation.run("ana", "waiting_customer");
    conversation.run("joao", "in_progress");
    conversation.run("joao", "resolved");
    conversation.run("lia", "new");

    // Produção do dia: a Ana falou com 2 leads (3 mensagens); a falha não conta; a de ontem também não.
    const message = db.prepare("INSERT INTO messages (conversation_id, sender_user_id, direction, status, created_at) VALUES (?, ?, ?, ?, ?)");
    message.run("c1", "ana", "outbound", "sent", at(-30));
    message.run("c1", "ana", "outbound", "sent", at(-20));
    message.run("c2", "ana", "outbound", "sent", at(-10));
    message.run("c3", "ana", "outbound", "failed", at(-10));
    message.run("c4", "ana", "outbound", "sent", new Date(now - 36 * 60 * 60_000).toISOString());
    message.run("c5", "joao", "inbound", "received", at(-5));

    // João fechou a aba: a saída é ANTERIOR à última atividade, então não vale como "saiu".
    // Lia saiu de verdade: a saída é a última coisa que aconteceu.
    const login = db.prepare("INSERT INTO user_login_sessions (user_id, started_at, last_seen_at, ended_at, last_page) VALUES (?, ?, ?, ?, ?)");
    login.run("ana", at(-240), at(-1), null, "chat");
    login.run("joao", at(-600), at(-10), at(-500), "leads");
    login.run("lia", at(-9000), at(-8000), at(-7900), "chat");

    const env = { DB: { prepare: (sql: string) => {
      const statement = db.prepare(sql);
      return { bind: (...values: unknown[]) => ({ all: async () => ({ results: statement.all(...values as []) }) }) };
    } } } as never;
    const result = await (await listLeadAttendants(env)).json<{ attendants: Array<{
      id: string; avatarUrl: string | null; online: boolean; activeCount: number; waitingCount: number;
      repliedToday: number; messagesToday: number; lastLoginAt: string | null; lastExitAt: string | null; lastPage: string | null;
    }> }>();

    expect(result.attendants).toMatchObject([
      { id: "ana", avatarUrl: "/api/settings/users/ana/avatar", online: true, activeCount: 1, waitingCount: 1 },
      { id: "joao", avatarUrl: null, online: false, activeCount: 1, waitingCount: 0 },
      { id: "lia", avatarUrl: null, online: false, activeCount: 0, waitingCount: 0 },
    ]);

    const [ana, joao, lia] = result.attendants;
    // 2 leads distintos hoje, 3 mensagens: a que falhou e a de ontem ficam de fora.
    expect(ana).toMatchObject({ repliedToday: 2, messagesToday: 3, lastPage: "chat" });
    // Mensagem recebida não é atendimento: o João não respondeu ninguém hoje.
    expect(joao).toMatchObject({ repliedToday: 0, messagesToday: 0 });
    // A regra do "saiu": só a Lia realmente saiu por último.
    expect(joao.lastExitAt).toBeNull();
    expect(lia.lastExitAt).not.toBeNull();
    expect(ana.lastExitAt).toBeNull();
    expect(ana.lastLoginAt).not.toBeNull();
  } finally {
    db.close();
  }
});

it("conta o dia de Manaus, não o do servidor", () => {
  // 18/12 às 21h de Manaus ainda é dia 18, embora em UTC já seja 19.
  expect(manausDate(new Date("2026-12-19T01:00:00.000Z"))).toBe("2026-12-18");
});
