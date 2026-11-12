# Atlas Simples

Addon Stremio/Nuvio direto ao ponto: acha o episódio certo e mostra primeiro o que tem áudio em português.

## Fluxo (um só caminho)
1. Identificar a obra (IMDb/Kitsu -> título, ano, temporada, episódio).
2. Buscar nas fontes em paralelo, com prazo total de 8 s.
3. Classificar idioma (só mostra português comprovado; anime pode ter legenda PT).
4. Filtrar, ordenar e responder. O que chegar depois vai para o cache.

## Regras herdadas do projeto antigo
- País, cache ou menu não provam áudio português.
- Descoberta, identidade, episódio, idioma e reprodução são evidências separadas.
- Nunca criar torrent em busca; segredos nunca no Git.

## Estado
Só o esqueleto. Fontes e núcleo serão portados aos poucos, com os testes do projeto antigo como especificação.
