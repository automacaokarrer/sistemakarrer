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

  it("monta exatamente três mensagens com seções e itens formatados", () => {
    const messages = buildDailyReportMessages(snapshot());

    expect(messages).toHaveLength(3);
    expect(messages[0]).toContain("\n\n📁 *PROCESSOS CADASTRADOS HOJE*");
    expect(messages[0]).toContain("\n📌 CNJ:");
    expect(messages[0]).toContain("\n\n_1/3 · Processos cadastrados hoje_");
    expect(messages[0]).toContain("1/3 · Processos cadastrados hoje");
    expect(messages[0]).toContain("KRR-000123");
    expect(messages[0]).toContain("0001234-56.2026.8.04.0001");
    expect(messages[1]).toContain("2/3 · Clientes atendidos no chat");
    expect(messages[1]).toContain("Maria da Silva");
    expect(messages[1]).toContain("\n👤 Atendente: Atendente Karrer");
    expect(messages[2]).toContain("Intimações não lidas: 1");
    expect(messages[2]).toContain("Tarefas urgentes/próximas: 1");
    expect(messages[2]).toContain("Prazos judiciais críticos/legais: 1");
    expect(messages[2]).toContain("PRAZO FATAL");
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

    expect(messages[0]).toContain("Nenhum processo cadastrado hoje.");
    expect(messages[1]).toContain("Nenhum cliente com atendimento humano registrado hoje.");
    expect(messages[2]).toContain("Nenhuma intimação pendente de leitura.");
    expect(messages[2]).toContain("Nenhum prazo judicial crítico ou legal nos próximos dias.");
  });
});
