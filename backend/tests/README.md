# Testes integrados do backend Flask

O backend real é Flask (`backend/app`); o Node é somente um lançador compatível com os comandos antigos. A suíte não usa SQLite, não cria tabelas de negócio e não cai para as credenciais usuais da aplicação.

## Preparar um banco de teste isolado

1. Instale MySQL ou TiDB para desenvolvimento/testes. Crie um schema descartável cujo nome comece com `test_` ou termine em `_test` (por exemplo `arino_imoveis_test`) e um usuário do banco limitado a esse schema. Não reutilize a URL de produção.
2. Carregue no schema de teste um dump **somente de estrutura**, revisado, das tabelas necessárias. Deve refletir a versão de produção usada pelo backend; não carregue dados reais. O teste exige pelo menos `tbl_usuarios`, `tbl_administradores`, `tbl_sessoes`, `tbl_imoveis` e `tbl_favoritos`, além das tabelas relacionadas consultadas pela listagem de favoritos (`tbl_categorias_imoveis`, `tbl_finalidades_imoveis`, `tbl_enderecos` e `tbl_midias_imoveis`).
3. A migração de favoritos precisa estar aplicada somente nesse schema de teste para que os testes de rota possam exercitar as FKs. Antes de aplicá-la, rode `python -m migrations.favoritos` a partir de `backend/` usando uma conexão que aponte exclusivamente ao banco descartável e revise o DDL impresso. O comando sem `--apply` é somente planejamento; nunca passe `--apply` com credenciais de produção.
4. Crie no schema descartável um imóvel de teste publicado e disponível com as relações necessárias à listagem; os testes não criam nem apagam imóveis. Anote seu `id_imovel`.

Configure no terminal, sem adicionar segredo ao Git:

```powershell
$env:ARINO_TEST_DATABASE_URL = 'mysql://usuario_teste:senha@127.0.0.1:3306/arino_imoveis_test'
$env:ARINO_TEST_PROPERTY_ID = '12345'
```

A URL é obrigatória e validada antes de importar a aplicação. Ela deve selecionar explicitamente schema de teste. O código compara host/porta com `DATABASE_URL`, `DB_HOST` e configurações de `backend/.env`, e recusa o teste se coincidirem; use uma instância/cluster descartável, nunca o cluster de produção.

## Instalar e executar

Requer Python com as dependências de `backend/requirements.txt` e Node.js 18 ou superior:

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
$env:PYTHON = (Resolve-Path backend/.venv/Scripts/python.exe).Path
npm.cmd test
```

Ou, com `ARINO_TEST_DATABASE_URL` e `ARINO_TEST_PROPERTY_ID` definidos:

```powershell
node --test js/api.test.js
python -m unittest discover -s backend/tests -v
```

Os testes geram contas com endereços aleatórios e removem somente essas contas e sessões. Também inserem/removem o favorito da conta de teste. O imóvel preparado fica intacto. Não execute a suíte contra dados reais.

## Cobertura

- Cadastro com defaults de `provedor_login`, `id_provedor_externo` e `status_usuario`.
- Login válido/inválido de usuário e administrador ativo; bloqueio de administrador inativo.
- Cookie HttpOnly, Secure, SameSite=None, CORS com credenciais e renovação/expiração de sessão.
- `/api/auth/me`, logout, invalidação no banco e retorno 401 sem sessão/vencida.
- Acesso administrativo a `/api/admin/imoveis` e bloqueio de cliente em rotas de favoritos.
- Isolamento, inclusão, repetição, consulta, listagem e remoção de favoritos.
- Compatibilidade real dos tipos de chave, PK composta e FKs `ON DELETE CASCADE` da tabela de favoritos.

A validação de versão só pode ser conclusiva se o alvo for TiDB e sua string de versão puder ser lida. A suíte recusa TiDB anterior a 6.6; versões 6.6–8.4 devem ser tratadas como pré-GA para FKs e revistas antes de publicação. A execução no banco isolado identifica comportamento efetivo da versão configurada.
