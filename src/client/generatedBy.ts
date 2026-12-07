/** "Gerada por Fulana em 07/12/2026 às 14:05" — quem clicou em Gerar, no horário de Manaus. */
export function generatedByText(name: string | null | undefined, at: string | null | undefined): string | null {
  if (!name || !at) return null;
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return null;
  const day = date.toLocaleDateString("pt-BR", { timeZone: "America/Manaus" });
  const time = date.toLocaleTimeString("pt-BR", { timeZone: "America/Manaus", hour: "2-digit", minute: "2-digit" });
  return `Gerada por ${name} em ${day} às ${time}`;
}
