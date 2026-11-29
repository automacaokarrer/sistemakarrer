import { describe, expect, it } from "vitest";
import { buildDailyReportMessages, isDailyReportHour, type DailyReportSnapshot } from "./daily-report";

function snapshot(): DailyReportSnapshot {
  return {
    reportDate: "2026-10-28",
    processTotal: 1,
    processes: [{
      internalCode: "KRR-000123",
      cnjNumber: "00012345620268040001",
      title: "Ação de cobrança",
      createdAt: "2026-10-28T13:00:00.000Z",
    }],
    attendedTotal: 1,
    attendedClients: [{
      clientName: "Maria da Silva",
      clientPhone: "5592999999999",
      messageCount: 2,
      attendantNames: "Atendente Karrer",
      lastAt: "2026-10-28T18:00:00.000Z",
    }],
    unreadTotal: 1,
    unreadPublications: [{
      cnjNumber: "00012345620268040001",
      processInternalCode: "KRR-000123",
      classification: "Manifestação",
      communicationType: "Intimação",
      summaryJson: JSON.stringify({ subject: "Manifestação" }),
      publishedOn: "2026-10-28",
      createdAt: "2026-10-28T13:00:00.000Z",
    }],
    urgentTaskTotal: 1,
    urgentTasks: [{
      title: "Conferir prazo do processo",
      priority: "urgent",
      dueAt: "2026-10-29T14:00:00.000Z",
      contactName: "Maria da Silva",
      processInternalCode: "KRR-000123",
      assigneeName: "Atendente Karrer",
    }],
    urgentDeadlineTotal: 1,
    urgentDeadlines: [{
      kind: "critical",
      dueOn: "2026-10-30",
      status: "confirmed",
      cnjNumber: "00012345620268040001",
      processInternalCode: "KRR-000123",
      summaryJson: JSON.stringify({ subject: "Manifestação" }),
      classification: "Manifestação",
      communicationType: "Intimação",
    }],
  };
}

describe("relatório diário por WhatsApp", () => {
  it("identifica somente a janela de 17h em Manaus", () => {
    expect(isDailyReportHour(new Date("2026-10-28T21:00:00.000Z"))).toBe(true);
    expect(isDailyReportHour(new Date("2026-10-28T20:59:59.000Z"))).toBe(false);
    expect(isDailyReportHour(new Date("2026-10-28T16:00:00.000Z"))).toBe(false);
  });

  it("monta cinco cartões: painel, intimações do dia, processos e movimentações, atendimentos e prazos urgentes", () => {
    const base = snapshot();
    const messages = buildDailyReportMessages({
      ...base,
      arrivalTotal: 2, movementTotal: 3, tasksDoneToday: 4,
      arrivals: [
        { cnjNumber: "00012345620268040001", tribunal: "TJAM", classification: null, communicationType: "Intimação", summaryJson: null, docKind: "sentenca", client: "MARIA DA SILVA", counterparty: "BANCO X S.A.", dueOn: "2026-11-30", lawyers: "Kariny Bianca" },
        { cnjNumber: null, tribunal: "TRT11", classification: null, communicationType: "Intimação", summaryJson: null, docKind: null, client: null, counterparty: null, dueOn: null, lawyers: null },
      ],
      movements: [{ internalCode: "KRR-000123", title: "Juntada de petição", processTitle: "Ação X", source: "judicial", happenedAt: "2026-10-28T14:00:00.000Z" }],
    });
    expect(messages).toHaveLength(5);
    expect(messages[0]).toContain("📋 *PAINEL DO DIA*");
    expect(messages[0]).toContain("Intimações que chegaram hoje: *2*");
    expect(messages[0]).toContain("Tarefas concluídas hoje: *4*");
    expect(messages[0]).toContain("1/5 · Painel do dia");
    expect(messages[1]).toContain("📬 *INTIMAÇÕES QUE CHEGARAM HOJE*");
    expect(messages[1]).toContain("Sentença");
    expect(messages[1]).toContain("MARIA DA SILVA × BANCO X S.A.");
    expect(messages[1]).toContain("0001234-56.2026.8.04.0001");
    expect(messages[1]).toContain("Prazo: 30/11/2026");
    expect(messages[1]).toContain("Sem prazo identificado no texto");
    expect(messages[2]).toContain("📁 *PROCESSOS CADASTRADOS HOJE*");
    expect(messages[2]).toContain("KRR-000123");
    expect(messages[2]).toContain("🧾 *MOVIMENTAÇÕES DOS PROCESSOS HOJE*");
    expect(messages[2]).toContain("Juntada de petição");
    expect(messages[3]).toContain("4/5 · Clientes atendidos no chat");
    expect(messages[3]).toContain("Maria da Silva");
    expect(messages[3]).toContain("👤 Atendente: Atendente Karrer");
    expect(messages[4]).toContain("Intimações não lidas: 1");
    expect(messages[4]).toContain("Tarefas urgentes/próximas: 1");
    expect(messages[4]).toContain("PRAZO FATAL");
    for (const message of messages) expect(message.length).toBeLessThan(4000);
  });

  it("informa quando não há itens sem deixar a mensagem vazia", () => {
    const empty: DailyReportSnapshot = {
      reportDate: "2026-10-28",
      processes: [], processTotal: 0,
      attendedClients: [], attendedTotal: 0,
      unreadPublications: [], unreadTotal: 0,
      urgentTasks: [], urgentTaskTotal: 0,
      urgentDeadlines: [], urgentDeadlineTotal: 0,
    };
    const messages = buildDailyReportMessages(empty);

    expect(messages[1]).toContain("Nenhuma intimação nova chegou hoje.");
    expect(messages[2]).toContain("Nenhum processo cadastrado hoje.");
    expect(messages[2]).toContain("Nenhuma movimentação registrada nos processos hoje.");
    expect(messages[3]).toContain("Nenhum cliente com atendimento humano registrado hoje.");
    expect(messages[4]).toContain("Nenhuma intimação pendente de leitura.");
    expect(messages[4]).toContain("Nenhum prazo judicial crítico ou legal nos próximos dias.");
  });
});
