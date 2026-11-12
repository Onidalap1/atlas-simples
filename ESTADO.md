# Estado atual (uma página)

**Funciona:** manifest, /stream, busca em paralelo com prazo total de 8 s, cache que se completa em segundo plano, filtro de episódio e de idioma, pacotes de temporada rotulados, ordenação. 22 testes.

**Fontes:**
- Comando (filmes e séries, português) — HTML do WordPress, magnet direto no post. Domínio configurável: `COMANDO_URL`.
- Knaben e ApiBay (filmes/séries), Nyaa (anime) — internacionais; só aparece o que tiver indicação de português.

## Verificado no teste real (12/11/2026)
- Breaking Bad 2x3: 2 streams, ambos pacote da 2ª temporada em português (Comando). Repetição em cache: ~3 ms.
- El Camino (filme): 3 streams em português, 1080p e 720p.
- Primeira consulta: 4,6 a 5,4 s.

## Limites conhecidos (não esconder)
- **Pacote de temporada:** o addon entrega o torrent inteiro, sem `fileIdx`. Quem escolhe o episódio é o cliente.
  Não foi testado no Stremio nem no Nuvio. A solução segura é o TorBox listar os arquivos (próximo passo 2).
- Só busca pelo título original (Cinemeta). Filmes com título em português nos sites brasileiros podem não casar.
- O post pode misturar vários arquivos; o nome do arquivo (dn) decide temporada e resolução.

## Próximos passos (em ordem)
1. Título em português (TMDB pt-BR) para casar filmes brasileiros.
2. TorBox (chave opcional): descobrir o arquivo do episódio dentro do pacote e entregar link direto.
3. Mais fontes brasileiras (RedeTorrents, BluDV...), uma por vez com teste.
4. Anime: AnimeTosho/Aniraws.
