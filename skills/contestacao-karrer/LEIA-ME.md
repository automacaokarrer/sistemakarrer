# Fonte da skill `contestacao-karrer`

Este `SKILL.md` é a **fonte versionada** do método. A skill em si é um upload da conta no claude.ai
(marketplace "My Uploads", `plugin_01XtdqS3HbEU7M1zjxQ9d3hi`) e é de lá que a tarefa na nuvem a carrega.

**Não existe comando de CLI para publicar** (`claude plugin` tem install/update/validate, mas não upload) e o
**Claude in Chrome também não serve**: ele recusa as páginas de Ajustes/Plugins do próprio app do Claude sob
qualquer permissão (testado em 18/12/2026). Alterar o método exige o responsável subir o plugin pelo claude.ai.

Os arquivos `modelos/*.md` **não ficam aqui de propósito**: são peças reais e trazem nome, CPF e número de
processo de clientes. Eles vivem só no plugin. Para montar o pacote de upload, copie a pasta do plugin
sincronizado e troque apenas o `SKILL.md` por este.

Enquanto a nova versão não for publicada, o fluxo correto é garantido pelo conector: `CONTESTATION_INSTRUCTIONS`
em `src/worker/mcp.ts` manda chamar `contestacao_instrucoes` e diz que ele vale mais que a skill em caso de
divergência. O método oficial está em `PIECE_RULES`, em `src/worker/contestation-piece.ts`.
