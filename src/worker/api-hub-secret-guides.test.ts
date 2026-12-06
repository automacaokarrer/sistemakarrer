import { describe, expect, it } from "vitest";
import { SECRET_DEFINITIONS } from "./api-hub-secrets";
import { guideFor } from "./api-hub-secret-guides";

describe("guia dos secrets", () => {
  it("todo secret conhecido tem guia próprio completo (formato, passos, conferência e risco)", () => {
    for (const name of Object.keys(SECRET_DEFINITIONS)) {
      const guide = guideFor(name);
      expect(guide.format.length, name).toBeGreaterThan(10);
      expect(guide.steps.length, name).toBeGreaterThanOrEqual(2);
      expect(guide.verify.length, name).toBeGreaterThan(10);
      expect(guide.risk.length, name).toBeGreaterThan(10);
      expect(guide, `${name} cairia no guia genérico`).not.toBe(guideFor("SECRET_QUE_NAO_EXISTE"));
    }
  });

  it("secret avulso usa o guia genérico e o de integração aponta para a categoria Integrações", () => {
    expect(guideFor("MINHA_CHAVE").steps.join(" ")).toMatch(/API Keys/);
    expect(guideFor("INTEGRACAO_INFINITE_PAY_TOKEN").steps.join(" ")).toMatch(/Integrações/);
    for (const name of Object.keys(SECRET_DEFINITIONS)) for (const step of guideFor(name).steps) expect(step).not.toMatch(/sk-[A-Za-z0-9]{10,}|re_[A-Za-z0-9]{10,}/);
  });
});
