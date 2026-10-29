import { X } from "lucide-react";
import { createPortal } from "react-dom";
import type { MouseEvent, ReactNode } from "react";

export type ModalTone = "default" | "danger";

export interface ModalShellProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  tone?: ModalTone;
  className?: string;
  backdropClassName?: string;
  headerClassName?: string;
  bodyClassName?: string;
  icon?: ReactNode;
  closeLabel?: string;
  onClose: () => void;
  children: ReactNode;
}

/** Estrutura canonica para modais: cabecalho, corpo e fechamento consistente. */
export function ModalShell({
  eyebrow,
  title,
  subtitle,
  tone = "default",
  className,
  backdropClassName,
  headerClassName,
  bodyClassName,
  icon,
  closeLabel = "Fechar",
  onClose,
  children,
}: ModalShellProps) {
  function closeOnBackdrop(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) onClose();
  }

  return createPortal(
    <div className={`modal-backdrop modal-shell-backdrop ${backdropClassName ?? ""}`} role="presentation" onMouseDown={closeOnBackdrop}>
      <section className={`modal-card modal-card-with-header modal-shell-dialog ${tone} ${className ?? ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className={`modal-card-header modal-shell-header ${headerClassName ?? ""}`}>
          <div className="modal-mark">{icon}</div>
          <div className="modal-card-header-copy">{eyebrow && <span className="eyebrow">{eyebrow}</span>}<h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
          <button type="button" className="modal-close" onClick={onClose} aria-label={closeLabel}><X size={18} /></button>
        </header>
        <div className={`modal-card-body ${bodyClassName ?? ""}`}>{children}</div>
      </section>
    </div>,
    document.body,
  );
}

export function ModalActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={`modal-actions ${className ?? ""}`}>{children}</div>;
}
