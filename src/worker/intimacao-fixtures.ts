// Casos reais (anonimizados) de intimações do DJEN usados nos testes. Nomes de partes e magistrados são fictícios.

export const CNJ_ATA = "0001421-96.2025.8.04.2900";
export const CNJ_ATA_CANCELADO = "0699153-05.2025.8.04.1000";

const ataItens = [
  "31. 0166790-11.2026.8.04.1000 - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Recorrente: Empresa Alfa Ltda. Recorrido: João Exemplo. Decisão principal: 219 - Com Resolução do Mérito - Procedência, atribuído à(s) parte(s) João Exemplo - Unânime. Magistrado(s) que votaram: Fulano de Tal, Beltrano Silva.",
  "32. 0166791-26.2026.8.04.1000 - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Recorrente: Banco Beta S.A. Recorrido: Maria Exemplo. Decisão principal: 220 - Sem Resolução do Mérito - Extinção - Unânime. Magistrado(s) que votaram: Fulano de Tal.",
  `33. ${CNJ_ATA} - Recurso Inominado Cível - 2ª Turma Recursal. Relator: Juíza Sicrana Modelo. Recorrente: Cliente Teste da Silva. Recorrido: Banco Gama S.A. Decisão principal: 242 - Com Resolução do Mérito - Improcedência, atribuído à(s) parte(s) Cliente Teste da Silva - Por maioria. Magistrado(s) que votaram: Sicrana Modelo, Fulano de Tal, Beltrano Silva.`,
  `34. ${CNJ_ATA_CANCELADO} - Recurso Inominado Cível - 2ª Turma Recursal. Relator: Juíza Sicrana Modelo. Recorrente: Outra Pessoa. Recorrido: Seguradora Delta. Julgamento cancelado.`,
  "35. 0166795-40.2026.8.04.1000 - Recurso Inominado Cível - 2ª Turma Recursal. Relator: Juíza Sicrana Modelo. Recorrente: Terceiro Um. Recorrido: Terceiro Dois. Retirado de pauta.",
  "36. 0166796-55.2026.8.04.1000 - Recurso Inominado Cível - 2ª Turma Recursal. Relator: Juíza Sicrana Modelo. Recorrente: Terceiro Três. Recorrido: Terceiro Quatro. Decisão principal: 242 - Com Resolução do Mérito - Improcedência - Unânime.",
];

export const ATA_DE_SESSAO = `PODER JUDICIÁRIO DO ESTADO DO AMAZONAS TURMAS RECURSAIS Ata da 12ª Sessão Ordinária de Julgamento das Turmas Recursais, realizada em 18/11/2026. ${ataItens.join(" ")} Documento assinado eletronicamente pela Secretaria das Turmas Recursais.`;

export const SENTENCA_COM_AUDIENCIA = `PODER JUDICIÁRIO DO ESTADO DO AMAZONAS Juízo da 3ª Vara Cível Processo nº 0600109-36.2025.8.04.2900 Advogado(s): Advogado Exemplo (OAB/AM 0000) SENTENÇA Trata-se de ação de indenização. Na audiência de conciliação realizada em 10/10/2026 as partes não chegaram a acordo, e o pagamento da verba pleiteada foi contestado. DISPOSITIVO Ante o exposto, julgo parcialmente procedentes os pedidos para condenar a ré ao pagamento de R$ 5.000,00 a título de danos morais. Publique-se. Intimem-se. Manaus, 17 de novembro de 2026. Juiz Exemplo Documento assinado eletronicamente por Juiz Exemplo.`;

export const DECISAO_MONOCRATICA = `TRIBUNAL REGIONAL FEDERAL DA 1ª REGIÃO DECISÃO Defiro o pedido de tutela de urgência para suspender a cobrança até o julgamento do mérito. Intime-se.`;

export const ATO_ORDINATORIO_TRF1 = `PODER JUDICIÁRIO JUSTIÇA FEDERAL Processo nº 1000669-10.2019.4.01.3200 Advogados: Fulano (OAB/AM 1), Beltrano (OAB/AM 2) ATO ORDINATÓRIO Nos termos da Portaria deste Juízo, ficam as partes intimadas para, no prazo de 15 (quinze) dias, manifestarem-se sobre o laudo pericial. Manaus, 20 de novembro de 2026. Servidor Exemplo Observação: A presente intimação foi gerada eletronicamente e se considera realizada com a leitura.`;

export const EXTINCAO_POR_PAGAMENTO = `PODER JUDICIÁRIO DO ESTADO DO AMAZONAS Processo nº 0703821-44.2024.8.04.0001 SENTENÇA Vistos. Trata-se de cumprimento de sentença. A parte executada efetuou o pagamento do débito e comprovou o depósito nos autos. DISPOSITIVO Ante o exposto, com fundamento no art. 924, II, do CPC, julgo extinta a execução pelo pagamento. Arquive-se com as cautelas de praxe. Documento assinado eletronicamente por Juiz Exemplo.`;

export const AVISO_SIGILO = "Sigilo - Acesse o sistema Projudi do Tribunal para ter acesso ao conteúdo desta intimação.";

export const TEXTO_COM_ENTIDADES = "&Aacute;gua Branca &ordf; Vara C&iacute;vel &ndash; audi&ecirc;ncia em Manaus &#8211; Jo&atilde;o &amp; Maria. Aten&ccedil;&atilde;o &agrave; decis&atilde;o";

// Sentença dos Juizados sem o título "SENTENÇA" no começo (caso real: foi classificada como "Pagamento").
export const EXTINCAO_JUIZADO_SEM_TITULO = `Dispensado relatório, decido.

De acordo com os elementos constantes nos autos houve total pagamento do valor objeto de execução, o que gera a extinção da obrigação.

Diante do exposto, JULGO EXTINTA a presente execução, nos termos do disposto no artigo 924, inciso II do Código de Processo Civil.

Eventuais custas e despesas processuais pendentes serão cobradas na forma da lei.`;

export const CNJ_ATA_IMPEDIMENTO = "0699999-99.2025.8.04.1000";
export const ATA_COM_IMPEDIMENTO = `Ata da 15ª Sessão Ordinária de Julgamento das Turmas Recursais. 10. 0166790-11.2026.8.04.1000 - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Recorrente: A. Recorrido: B. Decisão principal: 242 - Improcedência - Unânime. 11. 0166791-26.2026.8.04.1000 - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Recorrente: C. Recorrido: D. Decisão principal: 242 - Improcedência - Unânime. 12. ${CNJ_ATA_IMPEDIMENTO} - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Impedimentos: 1. Juíza Beltrana Exemplo.). Recorrente: APA Móveis. Recorrido: José Exemplo. Decisão principal: 239 - Não-Provimento, atribuído à(s) parte(s) APA Móveis - Unânime. Magistrado(s) que votaram: Fulano de Tal. 13. 0166793-56.2026.8.04.1000 - Recurso Inominado Cível - 1ª Turma Recursal. Relator: Juiz Fulano de Tal. Recorrente: E. Recorrido: F. Decisão principal: 242 - Improcedência - Unânime.`;

// Casos da conferência em produção (24/11), anonimizados.
export const SENTENCA_LONGA_COM_DEFIRO = `Trata-se de ação de indenização proposta pela autora contra a concessionária. A autora afirma que o fornecimento de energia foi interrompido por períodos prolongados.

Quanto à gratuidade, a autora comprovou a hipossuficiência. Defiro, portanto, o benefício, nos termos do art. 98 do Código de Processo Civil.

A inversão do ônus da prova já foi deferida como regra de instrução, em razão da hipossuficiência reconhecida.

Ante o exposto, julgo parcialmente procedentes os pedidos para condenar a ré ao pagamento de R$ 3.000,00 a título de danos morais, com correção monetária e juros.

Publique-se. Intimem-se.`;

export const DECISAO_RECURSO_CURTA = `Pelas razões acima destacadas, com fulcro na Súmula 568 do STJ, CONHEÇO E NEGO PROVIMENTO ao presente recurso, mantendo-se a sentença em sua íntegra.

Majoro a condenação em honorários advocatícios para 15% sobre o valor da causa, restando suspensa a exigibilidade, na forma do art. 98, §3º, do CPC.`;

export const DECISAO_CUMPRIMENTO_SEM_TITULO = `Ante o exposto:

a) HOMOLOGO os cálculos da Contadoria de mov. 208.1 e fixo o débito em R$ 62.991,81, atualizado até 30/04/2026;

b) DEFIRO a penhora de ativos financeiros das executadas pelo SISBAJUD, até o limite do débito, com atualização (arts. 835, I, e 854 do CPC). Havendo bloqueio, intimem-se as executadas, na pessoa de seus advogados, para manifestação em 5 (cinco) dias (art. 854, §3º, do CPC).`;

export const ATO_ORDINATORIO_VISTA = `Nesta data, nos termos do art. 203, § 4º, do CPC, e item 1, alínea q, da Portaria SEI n. 2/2025 3ª Vara/SJAM, dou vista obrigatória às partes para manifestação sobre o retorno dos autos da instância superior e para requerer o que entender de direito, pelo prazo de 05 (cinco) dias, remetendo os autos ao arquivo após o decurso. Ato ordinatório praticado por servidor.

Manaus, data da assinatura eletrônica. assinado eletronicamente Servidor (a) OBSERVAÇÃO: Quando da resposta a este expediente, deve ser selecionada a intimação a que ela se refere, sob pena de o sistema não vincular a petição de resposta à intimação, com o consequente lançamento de decurso de prazo.`;
