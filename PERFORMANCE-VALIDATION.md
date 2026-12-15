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

Não havia banco/credenciais disponíveis e o Python acessível não tinha Flask
instalado. Portanto não foram medidos TTFB de produção, latência TiDB/Render,
plano SQL, tamanho do vídeo CloudFront, cold load real ou consumo de memória
do navegador. O endpoint `/api/usuarios/me/favoritos` depende da migração
pendente documentada em `backend/SCHEMA-FAVORITOS.md`.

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
