export const serviceAreaOptions = [
  { value: "financial", label: "Financeiro" },
  { value: "civil", label: "Cível" },
  { value: "labor", label: "Trabalhista" },
  { value: "family", label: "Família" },
  { value: "criminal", label: "Criminal" },
  { value: "social_security", label: "Previdenciário" },
  { value: "consumer", label: "Consumidor" },
  { value: "tax", label: "Tributário" },
  { value: "administrative", label: "Administrativo" },
  { value: "other", label: "Outra área" },
] as const;

export type ServiceAreaValue = typeof serviceAreaOptions[number]["value"];

export function serviceAreaLabel(value: string | null | undefined): string {
  return serviceAreaOptions.find((option) => option.value === value)?.label ?? "Área não definida";
}

export interface ServiceAreaExtraField {
  key: string;
  label: string;
  type?: "text" | "date";
  placeholder?: string;
}

export const serviceAreaExtraFields: Record<ServiceAreaValue, ServiceAreaExtraField[]> = {
  financial: [],
  civil: [
    { key: "subject", label: "Assunto da demanda", placeholder: "Ex.: cobrança, indenização..." },
    { key: "opposingParty", label: "Parte contrária" },
    { key: "caseNumber", label: "Número do processo" },
  ],
  labor: [
    { key: "employer", label: "Empregador" },
    { key: "jobTitle", label: "Cargo ou função" },
    { key: "admissionDate", label: "Data de admissão", type: "date" },
    { key: "terminationDate", label: "Data de desligamento", type: "date" },
  ],
  family: [
    { key: "matter", label: "Tipo de demanda", placeholder: "Ex.: guarda, pensão, divórcio..." },
    { key: "opposingParty", label: "Parte contrária" },
    { key: "court", label: "Vara ou comarca" },
  ],
  criminal: [
    { key: "charge", label: "Tipo penal ou artigo" },
    { key: "court", label: "Vara ou comarca" },
    { key: "proceduralStatus", label: "Situação processual", placeholder: "Ex.: investigação, réu solto..." },
  ],
  social_security: [
    { key: "benefitType", label: "Tipo de benefício" },
    { key: "benefitNumber", label: "Número do benefício (NB)" },
    { key: "protocolDate", label: "Data do requerimento", type: "date" },
  ],
  consumer: [
    { key: "supplier", label: "Fornecedor ou empresa" },
    { key: "product", label: "Produto ou serviço" },
    { key: "protocolNumber", label: "Número do protocolo" },
  ],
  tax: [
    { key: "taxAuthority", label: "Órgão fazendário" },
    { key: "taxType", label: "Tributo ou assunto" },
    { key: "administrativeNumber", label: "Número do processo administrativo" },
  ],
  administrative: [
    { key: "administrativeBody", label: "Órgão responsável" },
    { key: "subject", label: "Assunto" },
    { key: "protocolNumber", label: "Número do protocolo" },
  ],
  other: [
    { key: "description", label: "Descreva a demanda", placeholder: "Área ou necessidade do cliente" },
  ],
};
