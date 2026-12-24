# Auditoria de desempenho — Etapa 2

## Resultados medidos localmente

Os quatro fundos JPG da página `sobre-nos.html` somavam 33.511.261 bytes
(31,96 MiB). As versões redimensionadas para no máximo 1.400 px e salvas em
JPEG qualidade 80 somam 729.842 bytes (0,70 MiB): redução de 32.781.419 bytes
(97,82%). Os arquivos originais continuam preservados. As dimensões e bytes
podem ser conferidos em `pic1/optimized/` e nos originais em `pic1/`.

`imoveis.html` não contém vídeo nem carrossel, mas carregava `hero.js` e dois
scripts de carrossel. `hero.js` depende de `#bgCanvas`/`#bgVideo`; os dois
scripts de carrossel procuram `.carousel`, que não existe nessa página. Foram
retiradas essas três referências: em cache frio, são até três requisições de
script a menos e evita-se a execução de código sem alvo.

Também foram corrigidos links locais quebrados encontrados na página de compra
(favicon inexistente e destino `produtos.html`) e o link de contato inexistente
na página institucional. O CSS de cabeçalho ausente foi removido porque
`css/imoveis.css` já contém os estilos do cabeçalho. O rodapé referenciava uma
imagem e `videos/footer-imovel.mp4` que não existem no workspace. Retirei as
referências dos dois recursos para evitar requests quebradas e fiz `footer.js`
pular o loop de spotlight quando o overlay não existe. O arquivo de vídeo
correto precisa ser fornecido para restaurar esse efeito.

Na home, `hero.js` guardava um canvas por frame, sem limite. O buffer agora
limita-se a 48 canvases de até 640 px de largura, capturados a até 12 quadros
por segundo. Para vídeo 16:9, isso limita os pixels de canvas a cerca de
42,2 MiB (sem contar overhead do navegador). A taxa máxima de pixels processados
passa de 15,55 MP/s (960 px, 30 fps) para 2,76 MP/s (640 px, 12 fps), redução
teórica de 82,2%. O tempo real e o consumo medido em navegador não estavam
disponíveis.

`obter_sessao()` agora usa duas consultas sequenciais para sessão de cliente,
em vez de três: o vencimento renovado é calculado na consulta que valida a
sessão, e a consulta posterior para relê-lo foi removida. A escrita da renovação
e o commit continuam obrigatórios. O POST de favorito combina a verificação de
imóvel publicado/disponível e a inserção em um `INSERT ... SELECT`; a chave
primária composta trata duplicidades concorrentes.

## Contagem de chamadas conhecida pelo código

- `imoveis.html`: `ceil(total de imóveis / 50)` requisições à listagem pública;
  as páginas adicionais são solicitadas em paralelo. A listagem é paginada na
  API, mas a tela ainda baixa todas as páginas para ordenar/preencher as seções.
- A busca de destaques da listagem foi consolidada na própria resposta de
  `/api/imoveis`; em relação ao fluxo anterior, deixa de haver mais uma chamada
  `/api/imoveis/destaques`.
- `index.html`: uma chamada a `/api/imoveis/destaques`.
- `imovel-detalhado.html`: uma chamada pública de detalhes; para cliente, mais
  uma consulta `/api/auth/me` e uma de estado do favorito.
- `favoritos.html`: uma consulta `/api/auth/me` e uma de lista privada;
  remover um item adiciona uma chamada DELETE.
- Cadastro e login fazem uma chamada cada. As rotas privadas enviam
  `credentials: "include"` e não usam cache.

Essas quantidades são derivadas do código. Não são medições do painel Network e
podem variar por paginação, cache local, extensões e navegador.

## Validação reproduzível no navegador

Em uma janela privada sem extensões, abra DevTools → Network, habilite “Disable
cache” e recarregue cada página. Registre requests, transferred bytes, duração,
TTFB, recursos bloqueantes e falhas de console. Repita pelo menos três vezes,
separando cold load e navegação com cache. Compare `imoveis.html` antes/depois
com os mesmos dados e janela: total de requests, tamanho transferido, tempo de
`DOMContentLoaded`/`load` e imagens efetivamente transferidas. Use uma conta
de teste apenas em ambiente de teste para os fluxos de autenticação e favoritos.

## Validação reproduzível no backend/banco

Para medir rotas públicas, execute antes e depois no mesmo local/rede e com a
mesma URL; `curl.exe` evita o alias do PowerShell:

```powershell
curl.exe -sS -o NUL -w "TTFB=%{time_starttransfer}s total=%{time_total}s bytes=%{size_download}`n" "https://arino-imoveis-api.onrender.com/api/imoveis?page=1&per_page=50"
curl.exe -sS -o NUL -w "TTFB=%{time_starttransfer}s total=%{time_total}s bytes=%{size_download}`n" "https://arino-imoveis-api.onrender.com/api/imoveis/destaques"
```

Para rotas privadas e a sessão, use DevTools em uma conta de teste; não cole
cookies ou credenciais em logs compartilhados. No banco, antes de sugerir
índices ou atribuir custo às consultas, capture a versão e índices atuais:

```sql
SELECT VERSION(), DATABASE();
SELECT TABLE_NAME, INDEX_NAME, COLUMN_NAME, SEQ_IN_INDEX, CARDINALITY
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME IN (
    'tbl_sessoes', 'tbl_usuarios', 'tbl_administradores', 'tbl_imoveis',
    'tbl_enderecos', 'tbl_categorias_imoveis', 'tbl_finalidades_imoveis',
    'tbl_midias_imoveis', 'tbl_destaques', 'tbl_favoritos'
  )
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX;
```

Use `EXPLAIN` (ou `EXPLAIN ANALYZE` quando suportado e autorizado) nas consultas
de listagem, sessão e favoritos com valores representativos. Nenhum índice foi
proposto ou criado porque o catálogo de produção não estava acessível.

## Itens ainda não medidos

Não há banco de teste isolado/credenciais configurado. Portanto não foram
medidos TTFB de produção, latência TiDB/Render, plano SQL, tamanho do vídeo
CloudFront, cold load real ou consumo de memória do navegador. Os testes locais
mockados não verificam conectividade real. O endpoint
`/api/usuarios/me/favoritos` depende da migração pendente documentada em
`backend/SCHEMA-FAVORITOS.md`.

## Otimização conservadora de carregamento — 2026-12-15

Medidas locais dos recursos referenciados na página Sobre:

- `pic1/cta.mp4`: 7.611.846 bytes; antes tinha autoplay imediato.
- `pic1/Group 5.png` e `pic1/asset.jpg`: 4.609.876 bytes somados; antes
  carregavam sem `loading=lazy`.
- O potencial total adiado no carregamento inicial é 12.221.722 bytes
  (11,65 MiB), sem reencodar nem substituir mídia.

O vídeo da CTA agora inicia quando se aproxima da área visível, com fallback
para navegadores sem `IntersectionObserver`; as duas imagens usam lazy loading
e decodificação assíncrona. No teste de navegador local, não houve requests
para esses três arquivos antes da rolagem; ao chegar à CTA, o vídeo e a imagem
de destaque foram solicitados. `asset.jpg` continuou adiada. O navegador de
teste carregou o vídeo, mas pausou a reprodução para economizar energia; a
reprodução visual precisa ser confirmada em um dispositivo normal.

O vídeo do hero da home deixou de ser solicitado durante a carga crítica e
começa após `load` e um período ocioso, mantendo a reprodução e o processamento
existentes. No navegador local, a ordem observada foi `load` antes da request
do vídeo; a request foi interceptada para não acessar o CDN durante o teste.

Os três estilos que carregavam Google Fonts por `@import` agora expõem os mesmos
links no `<head>` e fazem preconnect. As famílias e URLs não mudaram; isso
remove a descoberta da fonte como dependência após baixar o CSS. O navegador
confirmou o carregamento das folhas de fonte na home. Não foi feita comparação
de tempo de rede real, pois o teste não usou o host de produção.

A página Sobre foi verificada a 390 px sem overflow horizontal. A API local não
estava ativa, então listagem de imóveis e sessão foram exibidas como
indisponíveis; nenhum request foi enviado ao backend de produção. O cache HTTP
do host estático não pôde ser medido localmente. A API pública mantém o TTL de
5 segundos já configurado; ele não foi alterado.

## Carregamento progressivo da listagem e imagens — 2026-12-21

Medições estáticas locais antes/depois:

- `imoveis.html`: 42.534 → 14.288 bytes (−66,41%), removendo 24 cards de
  exemplo repetidos e preservando as quatro seções com estado de carregamento.
- Scripts externos na página: 7 → 5; removidos `hero.js` e `anuncios.js`,
  cujos alvos não existem nessa página.
- Imagens da página Sobre: os originais somam 4.609.876 bytes. Os candidatos
  responsivos somam 509.156 bytes em 640w (−88,96%) e 1.102.437 bytes em 960w
  (−76,09%). O browser escolhe o candidato conforme viewport/DPR; os originais
  foram mantidos.

A listagem agora mostra até 12 cards iniciais por seção após a primeira página
da API, sem aguardar a chamada de destaques nem as demais páginas. O catálogo
completo continua sendo carregado para preservar ordenações e busca global,
mas as páginas posteriores são requisitadas em lotes de no máximo duas e uma
falha tardia mantém os primeiros imóveis visíveis com aviso. A contagem total
de chamadas do catálogo não muda quando todas as páginas terminam de carregar.

Os testes Node com respostas mockadas verificam a exibição antes da conclusão
dos destaques/páginas seguintes, o limite de concorrência, a busca após a
chegada de resultados progressivos e a permanência dos primeiros resultados em
falha tardia. As medições de bytes são do workspace, sem compressão HTTP; não
representam bytes transferidos em produção. Não foram medidos LCP, INP, CLS,
TTFB nem cache do host: o navegador local não teve uma API isolada disponível
para medir esses tempos, e nenhum banco de teste foi configurado. Os testes de
backend executados foram apenas os que usam mocks e não acessam banco.

## Investigação de latência da API — 2026-12-23

### Produção observada (código ainda não atualizado)

- O primeiro acesso medido à API levou 17,513 s de TTFB; durante a inicialização
  o Render exibiu “Service waking up”. Uma chamada de destaques na home chegou
  a 13,985 s. Isso é compatível com cold start do serviço, não prova que a
  consulta de destaques isoladamente levou esse tempo.
- Em chamadas posteriores, `/api/imoveis/destaques` respondeu em 1,731 s e a
  listagem em 1,793 s. Uma resposta anônima de `/api/auth/me` levou 247 ms.
  Essa resposta não consulta o banco sem cookie; o valor anterior de 5,730 s
  ocorreu durante a mesma janela de cold start e não demonstra gargalo próprio
  da rota anônima.
- A produção ainda envia `Cache-Control: public, max-age=5, must-revalidate` e
  `cf-cache-status: DYNAMIC`. No navegador, duas chamadas iguais dentro de cinco
  segundos levaram 1.628 s e 1 ms; após a expiração do TTL, outra levou 2.987 s.
  O cache do navegador funciona no período curto, mas a CDN não está cacheando
  esses endpoints.
- A imagem
  `/api/uploads/imoveis/075b45e8650d4d3683f72f95b4a435df.jpg` responde 404 com
  `Content-Type: text/html`; o arquivo não existe neste workspace. Não foi
  possível restaurar um arquivo ausente sem a mídia original ou acesso ao
  armazenamento de produção.

### Alterações locais, não publicadas

- A listagem da página `imoveis.html` já inclui `posicao_destaque` e fazia uma
  segunda chamada a `/api/imoveis/destaques`. Essa chamada foi removida: a
  mesma resposta da listagem alimenta os destaques iniciais e, após a
  paginação, a seção é atualizada com o catálogo completo. Uma chamada pública
  a menos por visita, sem remover a rota de destaques usada pela home.
- Sessões de cliente agora renovam a expiração persistida somente quando faltam
  15 dias ou menos; sessões administrativas já no prazo máximo não recebem
  `UPDATE`/`COMMIT` repetidos. Sessões antigas com prazo finito e sessões de
  cliente próximas de expirar continuam sendo renovadas.
- O pool padrão passou de cinco para quatro conexões eager, igualando a
  capacidade ao Gunicorn configurado com quatro threads e evitando uma conexão
  inicial não utilizável por uma quinta thread. O tamanho continua configurável
  por `DB_POOL_SIZE`; não foi aumentado.
- As respostas públicas no código local usam `max-age=30` e
  `stale-while-revalidate=120`. A produção ainda anuncia cinco segundos até um
  deploy; não se atribui a mudança local qualquer ganho medido na produção.
- O frontend mantém fallback visual para imagens 404. Como o endpoint serve
  arquivos do filesystem local e o Render Free perde arquivos locais ao
  reiniciar ou suspender o serviço, a persistência precisa ser confirmada no
  painel; restaurar a foto exige o original e armazenamento persistente
  (disco pago ou armazenamento de objetos).

O Connector/Python cria todas as conexões do pool durante a inicialização, mas
não há logs do banco de produção para separar o tempo de criação do pool do
tempo de conexão, SQL e cold start do host. Nenhum índice ou migration foi
proposto sem catálogo/plano SQL. Testes locais com mocks validam a redução de
chamadas e writes, mas não fornecem TTFB comparável ao banco de produção.

## Carregamento resiliente do frontend — 2026-12-23

As páginas inicial (`index.html`) e de imóveis (`imoveis.html`) agora usam
`js/public-api.js` para leituras públicas. O orçamento total é de 75 s:
a primeira tentativa pode levar até 55 s e a única repetição recebe o tempo
restante, após 750 ms. Esse limite considera o wake-up de aproximadamente um
minuto documentado para o Render Free, mas evita dois timeouts completos de 60 s.
Em falha de rede, timeout, JSON inválido ou HTTP transitório (408, 425, 429,
500, 502, 503, 504), é feita exatamente uma repetição sequencial. Respostas de
outros status HTTP não são repetidas automaticamente. Sem sucesso, a página
mantém o estado atual, explica que o servidor pode estar iniciando e oferece
retry manual; não há polling.

As páginas inicial e de imóveis guardam no `localStorage` apenas campos
públicos permitidos de imóveis, limitados a 250 registros por chave. O TTL de
frescor é de 30 segundos e dados antigos são aceitos como stale por no máximo
24 horas; o `sessionStorage` continua como fallback e caches legados são
migrados quando possível. Dados stale aparecem imediatamente com aviso enquanto
a API atualiza em segundo plano. A listagem só substitui um catálogo antigo
depois de receber todas as páginas; uma atualização parcial ou falha mantém o
último catálogo válido. Dados frescos não geram uma chamada redundante nesse
período.

Os detalhes públicos são mantidos em uma chave separada, com allowlist
específica de campos, até 20 imóveis e TTLs iguais. O pré-carregamento começa
para até três imóveis por página: por proximidade da viewport (margem de 400 px,
útil em touch), hover do mouse ou foco por teclado; `pointerdown` touch também
serve de fallback. Respostas concluídas são reutilizadas na página do detalhe,
e requisições GET simultâneas para a mesma URL compartilham a mesma promise.
Falha no pré-carregamento não bloqueia o carregamento normal. Nenhum conteúdo
de autenticação, administrativo, telefone/email, senha ou token é serializado.
Uma resposta vazia válida continua exibindo o estado de catálogo sem resultados,
distinto da falha de rede/API.

Testes mockados locais validaram JSON normal, status transitório, timeout,
limite total de duas tentativas, resposta HTML/malformada, cache persistente e
migração do cache legado, TTL/stale, allowlists públicas, deduplicação de GET,
reutilização de detalhes e limites/eventos do pré-carregamento. Os testes das
páginas verificam cache imediato, refresh e preservação dos dados diante de
falha, além de carregamento progressivo, ordenação, filtros e estados vazios.
Não foi feito deploy; medições da versão publicada não validam as alterações
locais nem provam redução do tempo de cold start do Render.
