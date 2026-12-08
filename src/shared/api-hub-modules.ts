/** Módulos do API Hub que o administrador principal libera por usuário. O principal vê tudo sempre. */
export const API_HUB_MODULES = [
  { id: "conexoes", label: "Conexões dos números", description: "Ver o status e reconectar por QR Code quando um número cair." },
  { id: "instancias", label: "Gerenciar instâncias", description: "Criar, editar, desconectar e importar histórico das instâncias." },
  { id: "diagnostico", label: "Diagnóstico", description: "Visão geral das instâncias, integrações e pendências de configuração." },
  { id: "monitor", label: "Monitor", description: "Eventos e chamadas registradas pelas integrações." },
  { id: "secrets", label: "Secrets e integrações", description: "Cadastrar e trocar chaves (o valor de uma chave só o principal revela)." },
  { id: "webhooks", label: "Webhooks", description: "Endereços de webhook de cada instância." },
  { id: "docs", label: "Documentação", description: "Guia de uso das integrações." },
  { id: "creditos", label: "Créditos de geração", description: "Limite mensal, pedidos de crédito e Pix dos agentes." },
  { id: "mcp", label: "MCP (Claude)", description: "Conexões do Claude com o sistema." },
] as const;

export type ApiHubModule = (typeof API_HUB_MODULES)[number]["id"];

const VALID = new Set<string>(API_HUB_MODULES.map((item) => item.id));

/** Lê a lista gravada (JSON) ou enviada pela tela, descartando o que não for módulo conhecido. */
export function parseApiHubModules(value: unknown): ApiHubModule[] {
  let list: unknown = value;
  if (typeof value === "string") { try { list = JSON.parse(value); } catch { list = []; } }
  if (!Array.isArray(list)) return [];
  return [...new Set(list.filter((item): item is ApiHubModule => typeof item === "string" && VALID.has(item)))];
}
