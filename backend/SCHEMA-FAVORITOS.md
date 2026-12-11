# Favoritos

O código Flask não tinha tabela nem rotas de favoritos, e o repositório não
contém um dump/DDL de produção para confirmar se existe uma tabela externa ao
projeto. A implementação propõe a tabela relacional mínima `tbl_favoritos`, com
chave composta `(id_usuario, id_imovel)`. A migração obtém os tipos das chaves
diretamente de `information_schema`, exige InnoDB e só cria a tabela; não copia,
atualiza ou apaga dados existentes.

## Revisão antes de aplicar

Consulte primeiro a estrutura efetiva em produção:

```sql
SELECT DATABASE();
SELECT VERSION();
SHOW CREATE TABLE imoveis_arino.tbl_usuarios;
SHOW CREATE TABLE imoveis_arino.tbl_imoveis;
```

Para verificar a tabela sem assumir que ela existe, use:

```sql
SELECT TABLE_NAME
FROM information_schema.TABLES
WHERE TABLE_SCHEMA = 'imoveis_arino'
  AND TABLE_NAME IN ('tbl_usuarios', 'tbl_imoveis', 'tbl_favoritos');
```

Execute `SHOW CREATE TABLE imoveis_arino.tbl_favoritos` somente se a consulta
acima confirmar que `tbl_favoritos` existe.

Se o servidor for TiDB, confirme suporte efetivo a FKs antes de aplicar: a
documentação do TiDB informa suporte a partir da versão 6.6 e disponibilidade
geral a partir da 8.5. Versões anteriores a 6.6 aceitam a sintaxe sem aplicar
as restrições. Teste também o impacto de `ON DELETE CASCADE` no ambiente alvo.

Se `tbl_favoritos` não existir e as duas tabelas pai forem InnoDB com as chaves
primárias esperadas, rode a migração localmente em modo de plano, revise o DDL
impresso e só então use `--apply` com autorização para o ambiente apropriado.
Este projeto não executou a migração.

```text
cd backend
python -m migrations.favoritos
python -m migrations.favoritos --apply
```

As FKs propostas removem apenas a relação de favorito vinculada ao usuário ou
imóvel pai excluído; não apagam usuários nem imóveis. O índice composto atende
à consulta por usuário e a chave secundária atende à FK/consulta por imóvel.

## API adicionada

- `GET /api/usuarios/me/favoritos`: lista imóveis públicos favoritos do usuário
  autenticado.
- `GET /api/usuarios/me/favoritos/<id_imovel>`: consulta se aquele imóvel está
  favoritado.
- `POST /api/usuarios/me/favoritos/<id_imovel>`: salva o favorito; a identidade
  vem da sessão, não do corpo da requisição.
- `DELETE /api/usuarios/me/favoritos/<id_imovel>`: remove somente a relação do
  usuário autenticado com aquele imóvel.

As rotas retornam 401 sem sessão e 403 para sessão administrativa. Não há cache
de sessão, favoritos ou disponibilidade.
