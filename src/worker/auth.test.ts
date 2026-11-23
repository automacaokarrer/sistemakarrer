import { describe, expect, it } from "vitest";
import { requireAdmin, requireAnyPermission, requirePermission, requireSettings } from "./auth";
import { HttpError } from "./http";
import type { SessionUser } from "./types";

const user: SessionUser = {
  id: "user-1",
  name: "Atendente",
  email: "atendente@karrer.test",
  role: "attendant",
  avatarUrl: null,
  professionalRole: "Administrador",
  permissions: { chat: true, leads: false, clients: false, publications: false, settings: false, agenda: false, tasks: false, processes: false, legal: false, accessory: false, drive: false },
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

  it("reserva as configurações ao administrador mestre", () => {
    expect(() => requireSettings(user)).toThrow(HttpError);
    expect(() => requireSettings({ ...user, role: "manager" })).toThrow(HttpError);
    expect(() => requireSettings({ ...user, role: "admin" })).not.toThrow();
  });
});
