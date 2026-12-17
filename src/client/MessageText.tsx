import { useEffect, useState } from "react";
import { api } from "./api";

export type LinkPreviewData = { url: string; title: string; description: string | null; siteName: string };

const urlPattern = /https?:\/\/[^\s<>]+/gi;
const trailingUrlPunctuation = /[),.!?;:]+$/;
const linkPreviewCache = new Map<string, Promise<LinkPreviewData | null>>();

export function splitMessageUrls(body: string): Array<{ text: string; url?: string }> {
  const parts: Array<{ text: string; url?: string }> = [];
  let cursor = 0;
  for (const match of body.matchAll(urlPattern)) {
    const index = match.index ?? 0;
    if (index > cursor) parts.push({ text: body.slice(cursor, index) });
    const matched = match[0];
    const suffix = matched.match(trailingUrlPunctuation)?.[0] ?? "";
    const url = suffix ? matched.slice(0, -suffix.length) : matched;
    parts.push({ text: url, url });
    if (suffix) parts.push({ text: suffix });
    cursor = index + matched.length;
  }
  if (cursor < body.length) parts.push({ text: body.slice(cursor) });
  return parts;
}

export function MessageText({ body, showPreview = true }: { body: string; showPreview?: boolean }) {
  const parts = splitMessageUrls(body);
  const firstUrl = parts.find((part) => part.url)?.url ?? null;
  return <div className="message-text">
    <p>{parts.map((part, index) => part.url
      ? <a key={`${part.url}-${index}`} href={part.url} target="_blank" rel="noopener noreferrer">{part.text}</a>
      : <span key={index}>{part.text}</span>)}</p>
    {showPreview && firstUrl && <LinkPreview url={firstUrl} />}
  </div>;
}

function LinkPreview({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreviewData | null>(null);
  useEffect(() => {
    let active = true;
    let request = linkPreviewCache.get(url);
    if (!request) {
      request = api<LinkPreviewData>(`/api/link-preview?url=${encodeURIComponent(url)}`).catch(() => null);
      linkPreviewCache.set(url, request);
    }
    void request.then((data) => { if (active) setPreview(data); });
    return () => { active = false; };
  }, [url]);
  if (!preview) return null;
  return <a className="link-preview" href={preview.url} target="_blank" rel="noopener noreferrer" aria-label={`Abrir prévia: ${preview.title}`}>
    <small>{preview.siteName}</small>
    <strong>{preview.title}</strong>
    {preview.description && <span>{preview.description}</span>}
  </a>;
}
