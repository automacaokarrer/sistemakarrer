export const processTypeOptions = [
  { value: "civil", label: "Cível" },
  { value: "labor", label: "Trabalhista" },
  { value: "criminal", label: "Criminal" },
  { value: "social_security", label: "Previdenciário" },
  { value: "family", label: "Família" },
  { value: "consumer", label: "Consumidor" },
  { value: "tax", label: "Tributário" },
  { value: "administrative", label: "Administrativo" },
  { value: "other", label: "Outro" },
] as const;

export type ProcessTypeValue = typeof processTypeOptions[number]["value"];

export function processTypeLabel(value: string | null | undefined): string {
  return processTypeOptions.find((option) => option.value === value)?.label ?? "Não definido";
}

export interface ProcessTypeExtraField {
  key: string;
  label: string;
  type?: "text" | "date";
  placeholder?: string;
}

export const processTypeExtraFields: Record<ProcessTypeValue, ProcessTypeExtraField[]> = {
  civil: [],
  labor: [
    { key: "employer", label: "Empregador" },
    { key: "admissionDate", label: "Data de admissão", type: "date" },
    { key: "terminationDate", label: "Data de demissão", type: "date" },
  ],
  criminal: [
    { key: "criminalCourt", label: "Vara criminal" },
    { key: "criminalCharge", label: "Tipo penal / artigo" },
    { key: "custodyStatus", label: "Situação", placeholder: "Preso, solto, liberdade provisória..." },
  ],
  social_security: [
    { key: "benefitType", label: "Tipo de benefício" },
    { key: "benefitNumber", label: "Número do benefício (NB)" },
  ],
  family: [
    { key: "familyCourt", label: "Vara de família" },
    { key: "familyMatter", label: "Objeto da ação", placeholder: "Guarda, pensão, divórcio..." },
  ],
  consumer: [
    { key: "supplier", label: "Fornecedor/empresa" },
  ],
  tax: [
    { key: "taxAuthority", label: "Órgão fazendário" },
  ],
  administrative: [
    { key: "administrativeBody", label: "Órgão administrativo" },
  ],
  other: [],
};
