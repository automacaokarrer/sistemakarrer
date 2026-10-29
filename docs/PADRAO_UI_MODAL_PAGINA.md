# Padrão de modais e páginas

Todo novo módulo do painel deve seguir uma estrutura previsível e uma trilha completa de persistência.

## Modal

Use `ModalShell` e, quando houver ações, `ModalActions`:

```tsx
<ModalShell
  eyebrow="Módulo"
  title="Editar registro"
  subtitle="Explique o que será alterado."
  icon={<Pencil size={20} />}
  onClose={onClose}
>
  <form onSubmit={onSubmit}>
    {/* campos */}
    <ModalActions>
      <button type="button" className="outline" onClick={onClose}>Cancelar</button>
      <button className="primary" disabled={saving}>{saving ? "Salvando..." : "Salvar"}</button>
    </ModalActions>
  </form>
</ModalShell>
```

Regras obrigatórias:

- todo botão que não envia o formulário deve ter `type="button"`;
- todo campo persistível deve ter `name` estável ou estar explicitamente incluído no payload;
- capturar os valores antes de qualquer `await`;
- bloquear reenvio enquanto salva e tratar sucesso/erro;
- após salvar, fechar ou atualizar somente depois da resposta da API;
- confirmar a releitura pelo endpoint usado pela tela de edição;
- campos condicionais devem manter o valor em estado controlado antes de serem desmontados.

## Página

Use `PageShell` para o contêiner e `PageSection` para blocos internos:

```tsx
<PageShell
  eyebrow="Operação"
  title="Nome do módulo"
  description="Objetivo da página em uma frase."
  actions={<button type="button" className="primary">Nova ação</button>}
>
  <PageSection title="Registros" description="Resumo do conteúdo.">
    {/* tabela, cards ou formulário */}
  </PageSection>
</PageShell>
```

## Persistência

Para cada novo campo, conferir a sequência completa:

`UI → payload → rota → validação → INSERT/UPDATE → SELECT de releitura → teste de regressão`.

Se houver alteração de schema, criar migration incremental, atualizar os tipos do cliente e do Worker, cobrir criação e edição e registrar a mudança em `PROJECT_MEMORY.md`. Nunca colocar secrets em código, documentação ou logs.
