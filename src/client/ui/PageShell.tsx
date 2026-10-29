import type { ReactNode } from "react";

export interface PageShellProps {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Estrutura canonica para novas paginas do painel. */
export function PageShell({ eyebrow, title, description, actions, className, children }: PageShellProps) {
  return <section className={`page page-shell ${className ?? ""}`}>
    <header className="page-heading page-shell-header">
      <div>{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h1>{title}</h1>{description && <p>{description}</p>}</div>
      {actions && <div className="page-shell-actions">{actions}</div>}
    </header>
    {children}
  </section>;
}

export function PageSection({ title, description, actions, className, children }: { title?: string; description?: string; actions?: ReactNode; className?: string; children: ReactNode }) {
  return <section className={`page-section ${className ?? ""}`}>
    {(title || description || actions) && <header className="page-section-header"><div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{actions && <div className="page-section-actions">{actions}</div>}</header>}
    {children}
  </section>;
}
