import { describe, expect, it } from "vitest";
import { initials } from "./api";

describe("iniciais do avatar", () => {
  it("não quebra emoji e usa o emoji inteiro", () => {
    expect(initials("🙏")).toBe("🙏");
    expect(initials("🙏 Maria")).toBe("🙏M");
    expect(initials("🙏 · (92) 99472-3009")).toBe("🙏");
  });
  it("mantém duas iniciais para nomes comuns e devolve ? para vazio", () => {
    expect(initials("Maria Souza Lima")).toBe("MS");
    expect(initials("  ")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});
