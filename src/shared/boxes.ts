/** Caixas da Controladoria: onde está cada processo. Algumas o tribunal não informa (documentação, recebido etc.): só a equipe move para lá. */
export const BOX_GROUPS = [
  { key: "pre", label: "Antes do ajuizamento", boxes: [["triagem", "Triagem"], ["documentacao_pendente", "Documentação pendente"], ["pronto_ajuizar", "Pronto para ajuizar"]] },
  { key: "conhecimento", label: "Conhecimento", boxes: [["ajuizado", "Ajuizado"], ["aguardando_citacao", "Aguardando citação"], ["replica", "Réplica"], ["instrucao", "Instrução/perícia"], ["aguardando_sentenca", "Aguardando sentença"]] },
  { key: "recursal", label: "Recursal", boxes: [["prazo_recurso", "Prazo de recurso"], ["conferir_transito", "Conferir trânsito"], ["contrarrazoes", "Contrarrazões"], ["aguardando_acordao", "Aguardando acórdão"], ["aguardando_transito", "Aguardando trânsito"]] },
  { key: "cumprimento", label: "Cumprimento", boxes: [["calculo", "Cálculo"], ["cumprimento_protocolado", "Cumprimento protocolado"], ["impugnacao", "Impugnação"], ["penhora", "Penhora/SisbaJud"]] },
  { key: "levantamento", label: "Levantamento", boxes: [["alvara_a_pedir", "Alvará a pedir"], ["alvara_pedido", "Alvará pedido"], ["alvara_expedido", "Alvará expedido"], ["recebido", "Recebido"]] },
  { key: "encerrado", label: "Encerrado", boxes: [["acordo", "Acordo"], ["improcedente", "Improcedente"], ["arquivado", "Arquivado"]] },
  { key: "identificar", label: "A identificar", boxes: [["nao_identificado", "Não identificado"], ["sem_dados", "Sem dados do tribunal"]] },
] as const;

export const BOX_LABELS: Record<string, string> = Object.fromEntries(BOX_GROUPS.flatMap((group) => group.boxes.map(([key, label]) => [key, label])));
export const isBox = (value: unknown): value is string => typeof value === "string" && Object.prototype.hasOwnProperty.call(BOX_LABELS, value);
