-- Páginas preparadas dos documentos da Assessoria: texto e imagem de cada página.
--
-- POR QUE ISTO EXISTE: a sandbox da tarefa na nuvem NÃO alcança crmkarrer.com.br, então entregar o PDF por link
-- assinado não funciona (provado em 18/12/2026: curl e WebFetch recusados, 403 no proxy). Os agentes de Inicial e
-- Contestação nunca tiveram esse problema porque o navegador de quem envia já quebra o PDF em páginas e o
-- conector devolve texto e imagem DENTRO da resposta do MCP. A Assessoria passa a fazer igual: quem prepara é o
-- navegador do cliente, na página pública, com o mesmo pdf.js que a Inicial já usa.
CREATE TABLE IF NOT EXISTS accessory_submission_pages (
  file_id TEXT NOT NULL REFERENCES accessory_submission_files(id) ON DELETE CASCADE,
  page_number INTEGER NOT NULL,
  text TEXT NOT NULL DEFAULT '',
  image_key TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (file_id, page_number)
);

-- Quantas páginas o arquivo tem (0 = ainda não preparado). A análise só dispara com o arquivo preparado.
ALTER TABLE accessory_submission_files ADD COLUMN pages INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accessory_submission_files ADD COLUMN pages_ready INTEGER NOT NULL DEFAULT 0;
