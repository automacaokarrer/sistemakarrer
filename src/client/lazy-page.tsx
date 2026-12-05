import { RefreshCw } from "lucide-react";
import { Component, ComponentType, lazy, ReactNode } from "react";

const RELOAD_KEY = "karrer.page-reload";

/**
 * Página carregada sob demanda. Depois de uma publicação, a aba que ficou aberta procura o arquivo antigo, que não existe mais:
 * recarrega uma vez sozinha (já na página pedida, que está no endereço). Se falhar de novo, o erro vai para o PageBoundary.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<T extends ComponentType<any>>(load: () => Promise<{ default: T }>) {
  return lazy(() => load().catch((reason: unknown) => {
    let last = 0;
    try { last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0); } catch { /* sem sessionStorage: não recarrega sozinho */ last = Date.now(); }
    if (Date.now() - last < 60_000) throw reason;
    try { sessionStorage.setItem(RELOAD_KEY, String(Date.now())); } catch { throw reason; }
    window.location.reload();
    return new Promise<{ default: T }>(() => undefined);
  }));
}

/** Impede que uma falha numa página apague o sistema inteiro: o menu continua e aparece o botão para recarregar. */
export class PageBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="page-loader page-failed" role="alert">
      <span>Não foi possível abrir esta página. O sistema pode ter sido atualizado.</span>
      <button type="button" className="primary" onClick={() => window.location.reload()}><RefreshCw size={14} /> Recarregar</button>
    </div>;
  }
}
