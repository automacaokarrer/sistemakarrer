import { describe, expect, it } from "vitest";
import { validarCep, validarCpf, validarEmail, validarInstagram, validarNascimento, validarNome, validarRg, validarTelefone } from "./field-validation";

describe("conferência dos campos enquanto a ficha é preenchida", () => {
  it("campo vazio nunca acusa erro: o obrigatório é marcado no formulário", () => {
    for (const validar of [validarNome, validarCpf, validarTelefone, validarEmail, validarCep, validarNascimento, validarRg, validarInstagram]) {
      expect(validar(""), validar.name).toBeNull();
      expect(validar("   "), validar.name).toBeNull();
    }
  });

  it("CPF: confere os dígitos, não só a quantidade", () => {
    expect(validarCpf("111.444.777-35")).toBeNull();
    expect(validarCpf("11144477735")).toBeNull();
    expect(validarCpf("111.444.777-30")).toMatch(/Confira os números/);
    expect(validarCpf("111.111.111-11")).toMatch(/inválido/);
    expect(validarCpf("111.444.777")).toMatch(/11 dígitos/);
  });

  it("telefone: exige DDD e avisa quando o celular não tem o 9", () => {
    expect(validarTelefone("(92) 99123-4567")).toBeNull();
    expect(validarTelefone("5592991234567")).toBeNull();
    expect(validarTelefone("(92) 3234-5678")).toBeNull();
    expect(validarTelefone("99123-4567")).toMatch(/Faltam números/);
    expect(validarTelefone("(92) 81234-5678")).toMatch(/começa com 9/);
    expect(validarTelefone("(02) 99123-4567")).toMatch(/DDD inválido/);
  });

  it("e-mail, CEP e RG", () => {
    expect(validarEmail("maria@exemplo.com.br")).toBeNull();
    expect(validarEmail("maria@exemplo")).toMatch(/inválido/);
    expect(validarCep("69000-000")).toBeNull();
    expect(validarCep("6900-000")).toMatch(/8 dígitos/);
    expect(validarRg("1234567-8")).toBeNull();
    expect(validarRg("MG-12.345.678")).toBeNull();
    expect(validarRg("??")).toMatch(/RG inválido/);
  });

  it("nascimento: recusa futuro e ano impossível", () => {
    expect(validarNascimento("1985-03-21")).toBeNull();
    const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    expect(validarNascimento(amanha)).toMatch(/futuro/);
    expect(validarNascimento("1890-01-01")).toMatch(/muito antigo|Ano muito antigo/);
    expect(validarNascimento("21/03/1985")).toMatch(/Data inválida/);
  });

  it("nome: uma letra solta não é nome", () => {
    expect(validarNome("Maria Souza")).toBeNull();
    expect(validarNome("Ana")).toBeNull();
    expect(validarNome("M")).toMatch(/Informe o nome/);
    expect(validarNome("123")).toMatch(/Informe o nome/);
  });

  it("Instagram: aceita os formatos que a pessoa costuma colar", () => {
    expect(validarInstagram("@karrersilva")).toBeNull();
    expect(validarInstagram("https://www.instagram.com/karrersilva?igsh=MXY2")).toBeNull();
    expect(validarInstagram("perfil com espaço")).toMatch(/Perfil inválido/);
  });
});
