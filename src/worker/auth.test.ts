import { describe, expect, it } from "vitest";
import { currentUser, requireAdmin, requireAnyPermission, requireConnectionHelper, requireOwner, requirePermission, requireSettings, SESSION_IDLE_MS } from "./auth";
import type { AppEnv } from "./types";
import { HttpError } from "./http";
import type { SessionUser } from "./types";

const user: SessionUser = {
  id: "user-1",
  name: "Atendente",
  email: "atendente@karrer.test",
  role: "attendant",
  avatarUrl: null,
  professionalRole: "Administrador",
  isOwner: false,
  permissions: { chat: true, leads: false, clients: false, publications: false, settings: false, agenda: false, tasks: false, processes: false, legal: false, accessory: false, drive: false, contracts: false, controladoria: false, agents: false },
};

describe("autorização por módulo", () => {
  it("libera somente a permissão concedida", () => {
    expect(() => requirePermission(user, "chat")).not.toThrow();
    expect(() => requirePermission(user, "settings")).toThrow(HttpError);
  });

  it("aceita quando ao menos uma permissão está disponível", () => {
    expect(() => requireAnyPermission(user, ["leads", "chat"])).not.toThrow();
    expect(() => requireAnyPermission(user, ["leads", "clients"])).toThrow(HttpError);
  });

  it("reserva a gestão de usuários ao administrador", () => {
    expect(() => requireAdmin(user)).toThrow(HttpError);
    expect(() => requireAdmin({ ...user, role: "admin" })).not.toThrow();
  });

  it("reserva as configurações ao administrador PRINCIPAL: nem outro administrador passa", () => {
    expect(() => requireSettings(user)).toThrow(HttpError);
    expect(() => requireSettings({ ...user, role: "manager" })).toThrow(HttpError);
    expect(() => requireSettings({ ...user, role: "admin" })).toThrow(HttpError); // administradora mestre sem ser a principal
    expect(() => requireSettings({ ...user, role: "admin", isOwner: true })).not.toThrow();
    expect(() => requireOwner({ ...user, role: "admin" })).toThrow(/principal/);
  });

  it("quem pode reconectar os números: quem tem o módulo Conexões (ou Gerenciar instâncias) liberado no API Hub, e o principal", () => {
    expect(() => requireConnectionHelper({ ...user, apiHubModules: ["conexoes"] })).not.toThrow();
    expect(() => requireConnectionHelper({ ...user, apiHubModules: ["instancias"] })).not.toThrow();
    expect(() => requireConnectionHelper({ ...user, apiHubModules: [] })).toThrow(HttpError);
    expect(() => requireConnectionHelper({ ...user, role: "admin", apiHubModules: [] })).toThrow(HttpError); // administrador sem o módulo também não
    expect(() => requireConnectionHelper({ ...user, isOwner: true, apiHubModules: [] })).not.toThrow();
  });
});

describe("sessão deslizante", () => {
  const baseRow = { id: "u1", name: "Ana", email: "a@k.t", role: "admin", avatarKey: null, professionalRole: null, canChat: 1, canLeads: 1, canClients: 1, canPublications: 1, canSettings: 1, canAgenda: 1, canTasks: 1, canProcesses: 1, canLegal: 1, canAccessory: 1, canDrive: 1 };
  const run = async (sessionExpiresAt: string | undefined, session = true) => {
    const updates: unknown[][] = [];
    const env = { DB: { prepare: (sql: string) => ({ bind: (...values: unknown[]) => ({
      first: async () => session ? { ...baseRow, sessionExpiresAt } : null,
      run: async () => { if (sql.startsWith("UPDATE sessions")) updates.push(values); return {}; },
    }) }) } } as unknown as AppEnv;
    const result = await currentUser(new Request("https://crm.test/x", { headers: { Cookie: "karrer_session=abc" } }), env);
    return { result, updates };
  };

  it("sessão com uso recente (renovada há pouco) não escreve no banco", async () => {
    const { result, updates } = await run(new Date(Date.now() + SESSION_IDLE_MS - 60_000).toISOString());
    expect(result?.id).toBe("u1");
    expect(updates).toHaveLength(0);
  });

  it("depois de algumas horas de uso, renova por mais 30 dias", async () => {
    const { result, updates } = await run(new Date(Date.now() + SESSION_IDLE_MS - 7 * 3_600_000).toISOString());
    expect(result?.id).toBe("u1");
    expect(updates).toHaveLength(1);
    expect(Date.parse(String(updates[0][0])) - Date.now()).toBeGreaterThan(SESSION_IDLE_MS - 60_000);
  });

  it("sessão inexistente ou vencida continua recusada e nada é renovado", async () => {
    const { result, updates } = await run(undefined, false);
    expect(result).toBeNull();
    expect(updates).toHaveLength(0);
  });
});
