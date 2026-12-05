import { describe, expect, it } from "vitest";
import { diagnose } from "./process-diagnosis";

const move = (codigo: number, day: string, nome = "Movimento") => ({ codigo, nome, dataHora: `${day}T10:00:00` });
const pub = (day: string, text: string, title = "Intimação publicada no DJEN") => ({ date: day, title, text });

describe("diagnóstico do processo", () => {
  it("sem nenhuma fonte: sem dados; com dados sem regra: não identificado", () => {
    expect(diagnose([], []).situation).toBe("sem_dados");
    expect(diagnose([move(581, "2026-01-01", "Documento")], [])).toMatchObject({ situation: "nao_identificado", confidence: "nenhuma" });
  });

  it("arquivamento por código é confirmado e juntada posterior não desfaz; desarquivamento desfaz", () => {
    expect(diagnose([move(246, "2026-02-01", "Definitivo"), move(581, "2026-03-01")], [])).toMatchObject({ situation: "arquivado", confidence: "confirmado", date: "2026-02-01" });
    expect(diagnose([move(246, "2026-02-01"), move(893, "2026-03-01")], []).situation).not.toBe("arquivado");
  });

  it("suspensão vale até o levantamento", () => {
    expect(diagnose([move(898, "2026-02-01")], []).situation).toBe("suspenso");
    expect(diagnose([move(898, "2026-02-01"), move(12066, "2026-03-01")], []).situation).toBe("nao_identificado");
  });

  it("concluso aguarda o juiz até haver despacho ou decisão", () => {
    expect(diagnose([move(51, "2026-02-01")], []).situation).toBe("concluso");
    expect(diagnose([move(51, "2026-02-01"), move(11010, "2026-02-10")], []).situation).toBe("nao_identificado");
  });

  it("não confunde ameaça ou condição com fato", () => {
    for (const text of ["Intime-se, sob pena de arquivamento. Arquivem-se se nada for dito, sob pena de preclusão.", "Após o trânsito em julgado, arquivem-se.", "Nada sendo requerido, arquive-se.", "Indefiro o pedido para que o processo suspenso permaneça.", "Deixo de homologar o acordo apresentado.", "Certificado o transito em julgado desta decisao, arquive-se com as cautelas de praxe.", "Havendo devolucao, arquive-se.", "Transitada em julgado, observadas as cautelas, d&ecirc;-se baixa e arquivem-se os autos."]) {
      expect(["arquivado", "suspenso", "acordo"]).not.toContain(diagnose([], [pub("2026-01-01", text)]).situation);
    }
  });

  it("lê o comando do juiz no texto como provável", () => {
    expect(diagnose([], [pub("2026-01-01", "Ante o exposto, determino o arquivamento dos autos.")])).toMatchObject({ situation: "arquivado", confidence: "provavel", source: "DJEN" });
    expect(diagnose([], [pub("2026-01-01", "HOMOLOGO por sentença o acordo firmado entre as partes.")]).situation).toBe("acordo");
    expect(diagnose([], [pub("2026-01-01", "<p>Intime-se a parte autora para juntar comprovante de residência.</p>")]).situation).toBe("documento");
    expect(diagnose([], [pub("2026-01-01", "Intima&ccedil;&atilde;o da parte autora para juntar aos autos o comprovante de endere&ccedil;o.")]).situation).toBe("documento");
    expect(diagnose([], [pub("2026-01-01", "Expeça-se alvará em favor da parte autora.")]).situation).toBe("pagamento");
    expect(diagnose([], [pub("2026-01-01", "Texto qualquer", "HOMOLOGATÓRIA DE ACORDO publicada no DJEN")]).situation).toBe("acordo");
  });

  it("texto posterior ao código atualiza a situação; arquivamento confirmado prevalece", () => {
    const later = pub("2026-03-01", "Expeça-se alvará.");
    expect(diagnose([move(848, "2026-02-01")], [later]).situation).toBe("pagamento");
    expect(diagnose([move(848, "2026-04-01")], [later]).situation).toBe("transitado");
    expect(diagnose([move(22, "2026-02-01")], [later]).situation).toBe("arquivado");
  });
});
