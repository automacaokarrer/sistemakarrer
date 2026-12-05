/** Regras da linha do tempo do chat. */

/** Enquanto houver mensagem antiga por carregar, o aviso anterior à mais velha espera: ele entra junto com as mensagens da época. */
export function withinLoaded<T extends { createdAt: string }>(events: T[], oldestLoaded: string | undefined, hasMore: boolean): T[] {
  return hasMore && oldestLoaded ? events.filter((event) => event.createdAt >= oldestLoaded) : events;
}

export function dayLabel(value: string, now = new Date()): string {
  const date = new Date(value);
  const day = (item: Date) => new Date(item.getFullYear(), item.getMonth(), item.getDate()).getTime();
  const diff = Math.round((day(now) - day(date)) / 86_400_000);
  return diff === 0 ? "Hoje" : diff === 1 ? "Ontem" : date.toLocaleDateString("pt-BR");
}
