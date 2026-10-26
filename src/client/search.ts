function normalizeSearchText(value: string): string {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// Busca por substring ignorando acento/caixa, e por digitos quando a consulta tiver numeros
// (assim "jose" acha "José" e "99999-9999" acha um telefone guardado sem tracos).
export function matchesSearch(haystack: string, query: string): boolean {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return true;
  if (normalizeSearchText(haystack).includes(normalizeSearchText(trimmedQuery))) return true;
  const queryDigits = trimmedQuery.replace(/\D+/g, "");
  return queryDigits.length > 0 && haystack.replace(/\D+/g, "").includes(queryDigits);
}
