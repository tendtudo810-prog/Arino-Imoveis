# Sessões do Arino Imóveis

O sistema usa o schema informado para `imoveis_arino`; não altera o banco.

## Inatividade

Para usuários comuns, `tbl_sessoes.expira_em` é definido para 30 dias após login e
renovado em cada validação de sessão autenticada. `obter_sessao()` só aceita
sessões cujo prazo ainda não passou, então uma sessão expirada não é reativada por
uma requisição tardia. As respostas autenticadas renovam também o cookie do
navegador por 30 dias.

Administradores mantêm o prazo de sessão existente e não recebem renovação por
inatividade de 30 dias. O cookie administrativo de 400 dias é renovado em cada
requisição autenticada válida, mantendo a sessão administrativa ativa no uso
contínuo.

O schema não contém `data_criacao` em `tbl_sessoes`; por isso, não há limite
absoluto de duração de sessão comum além do prazo móvel de inatividade.

## Dados do usuário

O perfil usa `id_usuario`, `nome_usuario`, `email_usuario` e `telefone_usuario`.
Leitura e atualização sempre filtram pelo `id_usuario` associado à sessão, sem
aceitar o ID de outro usuário enviado pelo cliente.
