-- Andamento real da geração, montado a partir dos pedidos de leitura que o Claude faz pelo conector.
ALTER TABLE contest_cases ADD COLUMN progress_json TEXT;
