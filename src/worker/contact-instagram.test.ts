import { describe, expect, it } from "vitest";
import { contactInstagram } from "./repository";
import { HttpError } from "./http";

describe("Instagram do cliente na ficha", () => {
  it("aceita o perfil escrito de qualquer jeito e guarda sempre igual", () => {
    for (const entrada of [
      "@karrersilva",
      "karrersilva",
      "instagram.com/karrersilva",
      "www.instagram.com/karrersilva",
      "https://instagram.com/karrersilva",
      "https://www.instagram.com/karrersilva/",
      "https://www.instagram.com/karrersilva?igsh=MXY2",
      "  @karrersilva  ",
    ]) {
      expect(contactInstagram(entrada), entrada).toBe("@karrersilva");
    }
  });

  it("campo vazio continua vazio: é opcional, não é erro", () => {
    expect(contactInstagram("")).toBeNull();
    expect(contactInstagram("   ")).toBeNull();
    expect(contactInstagram(null)).toBeNull();
    expect(contactInstagram(undefined)).toBeNull();
  });

  it("aceita ponto, sublinhado e número, que o Instagram permite", () => {
    expect(contactInstagram("@dr.karrer_adv2")).toBe("@dr.karrer_adv2");
  });

  it("de endereço com mais trechos, fica só o perfil (é o primeiro trecho do endereço)", () => {
    expect(contactInstagram("instagram.com/karrersilva/reels/abc")).toBe("@karrersilva");
  });

  it("recusa o que não é perfil, explicando o formato", () => {
    for (const invalido of ["@perfil com espaço", "/", "@", "@" + "a".repeat(31), "@acentuação"]) {
      expect(() => contactInstagram(invalido), invalido).toThrow(HttpError);
    }
    expect(() => contactInstagram("@perfil inválido")).toThrow(/perfil válido do Instagram/);
  });
});
