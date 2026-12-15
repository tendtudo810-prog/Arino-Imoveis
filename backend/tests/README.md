# Testes integrados do backend Flask

O backend real é Flask (`backend/app`); o Node é somente um lançador compatível com os comandos antigos. A suíte não usa SQLite, não cria tabelas de negócio e não cai para as credenciais usuais da aplicação.

## Preparar um MySQL local isolado

1. Instale e inicie uma instância MySQL local descartável. Crie um schema de nome exclusivo terminado em `_test` (por exemplo `arino_imoveis_test`) e um usuário limitado a ele. Não reutilize o schema, o host ou credenciais de produção.

   Exemplo para executar manualmente no cliente MySQL local, substituindo a senha fictícia por uma senha local:

   ```sql
   CREATE DATABASE arino_imoveis_test;
   CREATE USER 'arino_test_user'@'127.0.0.1'
     IDENTIFIED BY 'REPLACE_WITH_LOCAL_PASSWORD';
   GRANT ALL PRIVILEGES ON arino_imoveis_test.*
     TO 'arino_test_user'@'127.0.0.1';
   ```

2. Carregue nesse schema apenas um dump revisado **somente de estrutura**, sem linhas de dados reais. Ele deve representar o schema esperado pelo backend e conter, no mínimo, `tbl_usuarios`, `tbl_administradores`, `tbl_sessoes`, `tbl_imoveis`, `tbl_favoritos`, `tbl_categorias_imoveis`, `tbl_finalidades_imoveis`, `tbl_enderecos` e `tbl_midias_imoveis`.
3. `tbl_favoritos` precisa ter as colunas `id_usuario` e `id_imovel` NOT NULL, chave primária composta nessa ordem e FKs `ON DELETE CASCADE` para as chaves correspondentes. Se estiver ausente no schema isolado, revise o DDL antes de aplicar qualquer mudança e confirme o destino do teste. O script opcional de migração pode imprimir o DDL sem aplicá-lo com `python -m migrations.favoritos` no diretório `backend`; `--apply` só pode ser usado depois de confirmar que a configuração ativa aponta exclusivamente ao schema descartável.
4. Crie dados sintéticos de categoria e finalidade ativos e um endereço, depois um imóvel relacionado a eles com `status_imovel='disponivel'` e `status_publicacao='publicado'`. Use identificadores e conteúdo fictícios; não copie dados de produção. Faça isso manualmente no schema local, respeitando as colunas obrigatórias da versão de schema carregada. Os testes verificam o imóvel, mas não o criam nem o removem.
5. Consulte `SELECT id_imovel, status_imovel, status_publicacao FROM tbl_imoveis WHERE ...` no schema local e anote o `id_imovel` do imóvel sintético.

### Configurar variáveis sem salvar segredos no Git

Copie `backend/.env.test.example` para `backend/.env.test`, substitua os valores fictícios pela URL local e pelo ID acima, e mantenha `DB_SSL_ENABLED=false` para MySQL local. O arquivo real `.env.test` é ignorado pelo Git. O formato `.env.test` não é carregado automaticamente pelos testes: no PowerShell, carregue-o no processo atual antes de executar a suíte:

```powershell
Get-Content backend/.env.test | ForEach-Object {
    if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        Set-Item -Path "Env:$($matches[1])" -Value $matches[2]
    }
}
```

`ARINO_TEST_DATABASE_URL` é obrigatória e deve selecionar explicitamente um schema cujo nome começa com `test_` ou termina em `_test`. `ARINO_TEST_PROPERTY_ID` deve ser o ID numérico do imóvel sintético publicado e disponível. Antes de importar a aplicação, a suíte recusa o schema com nomes de produção conhecidos e recusa qualquer destino com o mesmo host/porta que `DATABASE_URL` ou `DB_HOST` configurados no ambiente ou em `backend/.env`. Use MySQL local em `127.0.0.1`, nunca o host de produção. A proteção não substitui a conferência manual da URL e do schema antes da execução.

## Instalar e executar

Requer Python com as dependências de `backend/requirements.txt` e Node.js 18 ou superior:

```powershell
python -m venv backend/.venv
backend/.venv/Scripts/python.exe -m pip install -r backend/requirements.txt
$env:PYTHON = (Resolve-Path backend/.venv/Scripts/python.exe).Path
npm.cmd test
```

Com o ambiente local carregado e os valores revisados:

```powershell
backend/.venv/Scripts/python.exe -m unittest discover -s backend/tests -p "test_flask_integration.py" -v
```

Os testes unitários de pool, medição e liberação de conexões não precisam de
banco:

```powershell
python -m unittest discover -s backend/tests -p "test_database_connection.py" -v
```

Variáveis de ambiente relacionadas ao pool:

- `DB_POOL_SIZE`: conexões abertas por pool/processo. O padrão é 5.
- `DB_POOL_ACQUIRE_TIMEOUT`: espera máxima por uma conexão disponível, em segundos. O padrão é 5.
- `DB_POOL_RETRY_INTERVAL`: intervalo entre tentativas de aquisição, em segundos. O padrão é 0,05.
- Leitura e escrita do MySQL têm timeout de 10 segundos por operação.
- `DB_SSL_ENABLED`: `true` ativa TLS; `false` desativa TLS para MySQL local.
- `DB_SSL_CA`: CA usada quando TLS está ativado.

Com Gunicorn, cada worker possui seu próprio pool. Portanto, a capacidade máxima
de conexões simultâneas é aproximadamente `workers × DB_POOL_SIZE`. Esse valor
deve ficar abaixo do limite de conexões configurado no banco, reservando margem
para manutenção, outras aplicações e ferramentas administrativas. O tamanho
deve ser escolhido com base nesse limite e na concorrência real, não com um
valor arbitrário.

Os testes geram contas com endereços aleatórios e removem somente essas contas e sessões. Também inserem/removem o favorito da conta de teste. O imóvel preparado fica intacto. Não execute a suíte contra dados reais.

## Cobertura

- Cadastro com defaults de `provedor_login`, `id_provedor_externo` e `status_usuario`.
- Login válido/inválido de usuário e administrador ativo; bloqueio de administrador inativo.
- Cookie HttpOnly, Secure, SameSite=None, CORS com credenciais e renovação/expiração de sessão.
- `/api/auth/me`, logout, invalidação no banco e retorno 401 sem sessão/vencida.
- Acesso administrativo a `/api/admin/imoveis` e bloqueio de cliente em rotas de favoritos.
- Isolamento, inclusão, repetição, consulta, listagem e remoção de favoritos.
- Compatibilidade real dos tipos de chave, PK composta e FKs `ON DELETE CASCADE` da tabela de favoritos.
- Reutilização do pool, concorrência de aquisições, timeout controlado,
  configuração TLS ligada/desligada e liberação da conexão quando o fechamento
  de cursor ou conexão falha.

A validação de versão só pode ser conclusiva se o alvo for TiDB e sua string de versão puder ser lida. A suíte recusa TiDB anterior a 6.6; versões 6.6–8.4 devem ser tratadas como pré-GA para FKs e revistas antes de publicação. A execução no banco isolado identifica comportamento efetivo da versão configurada.
