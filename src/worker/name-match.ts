/** Casa o nome de um advogado monitorado com o de um usuário do sistema (quando ainda não estão ligados pelo cadastro). */
const NAME_NOISE = new Set(["de", "da", "do", "das", "dos", "e", "dr", "dra"]);
export function nameTokens(value: string): string[] {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z]+/).filter((token) => token.length > 1 && !NAME_NOISE.has(token));
}

const sameName = (a: string, b: string): boolean => a === b || (a.length >= 5 && b.length >= 5 && (a.startsWith(b) || b.startsWith(a)));

/** Usuário cujo nome divide pelo menos 2 palavras com o do advogado (ou é só o primeiro nome dele) — se houver empate, não sugere nada. */
export function similarUser(lawyerNames: string[], users: Array<{ id: string; name: string }>): string | null {
  let best: { id: string; score: number } | null = null;
  let tie = false;
  for (const lawyer of lawyerNames.map(nameTokens)) {
    for (const user of users) {
      const tokens = nameTokens(user.name);
      const shared = tokens.filter((token) => lawyer.some((other) => sameName(token, other))).length;
      const score = shared >= 2 || (tokens.length === 1 && shared === 1 && sameName(lawyer[0] ?? "", tokens[0])) ? shared : 0;
      if (!score) continue;
      if (!best || score > best.score) { best = { id: user.id, score }; tie = false; } else if (score === best.score && best.id !== user.id) tie = true;
    }
  }
  return best && !tie ? best.id : null;
}
