import { describe, expect, it } from "vitest";
import { HttpError, cleanText, normalizePhone, phoneIdentity } from "./http";

describe("normalização de entrada", () => {
  it("mantém somente os dígitos do WhatsApp", () => {
    expect(normalizePhone("+55 (92) 99999-0000")).toBe("5592999990000");
  });

  it("completa o DDI brasileiro quando o cadastro recebe apenas DDD e nÃºmero", () => {
    expect(normalizePhone("(86) 92000-9802")).toBe("5586920009802");
    expect(phoneIdentity("5586920009802")).toBe("86920009802");
    expect(phoneIdentity("86920009802")).toBe("86920009802");
  });

  it("rejeita um telefone incompleto", () => {
    expect(() => normalizePhone("123")).toThrow(HttpError);
  });

  it("limita textos antes de persistir", () => {
    expect(cleanText("  Karrer  ", 20, true)).toBe("Karrer");
    expect(() => cleanText("texto longo", 3)).toThrow(HttpError);
  });
});
