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
Funciona: busca em paralelo (brasileiras: Comando, RedeTorrents, Baixe Torrent; internacionais: TheRARBG, Knaben, ApiBay, Nyaa, Aniraws), filtro de episódio e idioma, modo TorBox (`/play`). Detalhes em `ESTADO.md`; o que falta em `PENDENTES.md`.

## Rodar
- `npm run check` (tipos + testes) · `npm start` (porta 7100) · com TorBox: `./scripts/iniciar.sh` (chave lida do Chaveiro do macOS).
