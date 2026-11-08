# Página pública de envio da Assessoria

Esta pasta é um site estático independente para publicar no Cloudflare Pages. Ela não contém login do CRM nem credenciais.

Antes da publicação, definir:

- o subdomínio final do Pages;
- `ACCESSORY_PUBLIC_ORIGIN` no Worker com a origem exata do Pages;
- o projeto Pages e o domínio customizado no Cloudflare.

O link recebido pelo cliente deve abrir a página com `?token=...`. A página valida o token, cria um envio idempotente e envia os arquivos para as rotas públicas isoladas do Worker. A publicação do Pages, DNS, CORS e qualquer migration remota devem ser executados somente após validação local e aprovação específica.
