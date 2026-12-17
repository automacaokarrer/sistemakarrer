import { describe, expect, it } from "vitest";
import { courtState, courtZone, toManaus, MANAUS_ZONE } from "./court-timezone";

describe("fuso do tribunal (o escritório fica em Manaus)", () => {
  it("identifica o estado pela sigla do tribunal de justiça", () => {
    expect(courtState("TJAM")).toBe("AM");
    expect(courtState("TJSP")).toBe("SP");
    expect(courtState("TJMG")).toBe("MG");
    expect(courtState("TJRO")).toBe("RO");
  });

  it("identifica os TRTs de fuso único e deixa o TRT14 em aberto", () => {
    expect(courtState("TRT11")).toBe("AM");   // Amazonas e Roraima, os dois UTC-4
    expect(courtState("TRT2")).toBe("SP");
    expect(courtState("TRT23")).toBe("MT");
    // TRT14 cobre Rondônia (UTC-4) e Acre (UTC-5): não dá para afirmar
    expect(courtState("TRT14")).toBeNull();
  });

  it("usa o nome do órgão quando a sigla não basta (Justiça Federal)", () => {
    expect(courtState("TRF1", "Seção Judiciária do Amazonas 3ª Vara Federal Cível da SJAM")).toBe("AM");
    expect(courtState("TRF1", "Justiça Federal Tribunal Regional Federal da 1ª Região 7ª Turma")).toBeNull();
    expect(courtState("STJ")).toBe("DF");
  });

  it("marca quando o tribunal está no mesmo fuso de Manaus", () => {
    expect(courtZone("TJAM")).toMatchObject({ uf: "AM", zone: MANAUS_ZONE, mesmoFusoDeManaus: true });
    expect(courtZone("TJRO")).toMatchObject({ uf: "RO", mesmoFusoDeManaus: true });   // Rondônia também é UTC-4
    expect(courtZone("TJSP")).toMatchObject({ uf: "SP", estado: "São Paulo", mesmoFusoDeManaus: false });
    expect(courtZone("TJAC")).toMatchObject({ uf: "AC", mesmoFusoDeManaus: false });  // Acre é UTC-5
    expect(courtZone("TJXX")).toBeNull();
  });

  it("converte a hora do tribunal para o relógio de Manaus", () => {
    // São Paulo é UTC-3: uma hora à frente de Manaus
    expect(toManaus("2027-02-19", "09:00", "America/Sao_Paulo")).toMatchObject({ data: "2027-02-19", hora: "08:00", diferencaMinutos: -60, mudouDeDia: false });
    // Acre é UTC-5: uma hora atrás
    expect(toManaus("2027-02-19", "09:00", "America/Rio_Branco")).toMatchObject({ hora: "10:00", diferencaMinutos: 60 });
    // mesmo fuso: nada muda
    expect(toManaus("2027-02-19", "09:00", "America/Manaus")).toMatchObject({ hora: "09:00", diferencaMinutos: 0 });
  });

  it("avisa quando a conversão cai no dia anterior", () => {
    // audiência às 00:30 em São Paulo é 23:30 do dia ANTERIOR em Manaus
    expect(toManaus("2027-02-19", "00:30", "America/Sao_Paulo")).toMatchObject({ data: "2027-02-18", hora: "23:30", mudouDeDia: true });
  });

  it("não inventa conversão com entrada inválida", () => {
    expect(toManaus("19/02/2027", "09:00", "America/Sao_Paulo")).toBeNull();
    expect(toManaus("2027-02-19", "9h", "America/Sao_Paulo")).toBeNull();
    expect(toManaus("2027-02-19", "09:00", "Fuso/Inexistente")).toBeNull();
  });

  it("não tem horário de verão: a mesma diferença em janeiro e em julho", () => {
    expect(toManaus("2027-01-15", "14:00", "America/Sao_Paulo")?.hora).toBe("13:00");
    expect(toManaus("2027-07-15", "14:00", "America/Sao_Paulo")?.hora).toBe("13:00");
  });
});
