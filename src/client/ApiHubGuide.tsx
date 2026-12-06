import { AlertTriangle, BookOpen, CheckCircle2, ChevronDown, ExternalLink, KeyRound, RefreshCw, Type } from "lucide-react";
import type { ReactNode } from "react";
import type { ApiHubSecretGuide } from "./types";

/** Passos universais de troca: valem para qualquer secret editável. */
export const CHANGE_STEPS = [
  "No cartão, clique em “Alterar valor”.",
  "Cole o novo valor, sem espaços no começo ou no fim.",
  "Clique em Salvar. O valor antigo é substituído na hora e o sistema confere gravando e relendo.",
];

export interface GuideSection { icon: ReactNode; heading: string; text?: string; steps?: string[] }

/** Bloco recolhível “Como obter e como trocar”, no mesmo padrão em todos os cartões do API Hub. */
export function GuideBox({ summary = "Como obter e como trocar", sections, link }: { summary?: string; sections: GuideSection[]; link?: { label: string; url: string } | null }) {
  return <details className="api-hub-guide">
    <summary><BookOpen size={15} /><span>{summary}</span><ChevronDown size={15} className="api-hub-guide-chevron" /></summary>
    <div className="api-hub-guide-body">
      {sections.map((section) => <section key={section.heading}>
        <h4>{section.icon}{section.heading}</h4>
        {section.text && <p>{section.text}</p>}
        {section.steps && <ol>{section.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
      </section>)}
      {link && <a className="api-hub-guide-link" href={link.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={14} /> {link.label}</a>}
    </div>
  </details>;
}

export function SecretGuide({ usedFor, guide, editable }: { usedFor?: string; guide: ApiHubSecretGuide; editable: boolean }) {
  const sections: GuideSection[] = [];
  if (usedFor) sections.push({ icon: <KeyRound size={13} />, heading: "Para que serve", text: usedFor });
  sections.push({ icon: <Type size={13} />, heading: "Como é o valor", text: guide.format });
  sections.push({ icon: <BookOpen size={13} />, heading: "Onde conseguir", steps: guide.steps });
  if (editable) sections.push({ icon: <RefreshCw size={13} />, heading: "Como trocar", steps: CHANGE_STEPS });
  sections.push({ icon: <CheckCircle2 size={13} />, heading: "Como conferir depois", text: guide.verify });
  sections.push({ icon: <AlertTriangle size={13} />, heading: "Se ficar errado", text: guide.risk });
  return <GuideBox sections={sections} link={guide.link} />;
}
