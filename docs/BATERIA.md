# Bateria de busca (frente O)

👤 14/11: "se o objetivo final for sempre melhorar com o erro anterior ta otimo". Cada rodada mede a mesma lista e se compara com a anterior; a lista "o que melhorar" é a próxima frente.

## Rodar
```bash
npm run bateria
```
- Sobe uma instância **real** só para a bateria na **7121** (TorBox e TMDB do Chaveiro, como o `iniciar.sh`), roda tudo e **para** a instância. Nunca a 7100 (a do usuário) nem a 7120 (teste); nunca `ATLAS_PREPARE` (o script tira a variável e recusa instância com ela ligada).
- Outra porta: `BATERIA_PORTA=7122 npm run bateria`. Só parte da lista: `npm run bateria -- --so anime` ou `--so tt0903747:2:3,kitsu:12:1`. Sem a 2ª consulta: `--sem-repeticao`.
- Duração: ~8 s por título na 1ª consulta + segundos na 2ª (57 títulos ≈ 8–9 min).
- Saída do servidor: `bateria/servidor.log` (fora do Git).

## Acrescentar título
Uma linha em [`bateria/titulos.json`](../bateria/titulos.json): `id` do Stremio (`tt…` filme, `tt…:T:E` série, `kitsu:…:E` anime), `tipo` (`movie`/`series`/`anime`), `nome`, `grupo` (`serie`, `filme-br`, `filme-pt`, `anime`, `lancamento`). `esperaPt: false` para o que ainda não deve ter dublagem. O teste `test/bateria.test.ts` confere o formato.

## O que mede (por título)
- **1ª consulta** (fria, a que o usuário vê; prazo de 8 s) e **2ª consulta** (repetida depois de todos, com o cache já completo pelas fontes lentas).
- Nº de resultados, quantos com **áudio PT**, quantos **⚡** (em cache no TorBox).
- **Episódio certo**: o relatório do painel (`runStream`) marca cada resultado pelo `checkcached` com a lista de arquivos do cache (**só leitura**): `cached` = o arquivo do episódio existe no torrent (✅ certo); `missing-episode` = está em cache mas sem o episódio (❌ errado); fora do cache = **não conferido**. O boletim mostra o do 1º resultado com áudio PT (o que o usuário escolheria).
- Tempo total, metadados, tempo e rótulo de falha de cada fonte (`describeFailure`), fontes atrasadas no prazo, e quantos resultados cada fonte trouxe.

## Boletim
- `bateria/rodadas/AAAA-MM-DD-HHMM.json` (dados da rodada) e `.md` (resumo); `bateria/ULTIMA.md` = o último resumo.
- Cada título contra a rodada anterior: ✅ melhorou · ⚠️ piorou · ↔️ misto · = igual · 🆕 novo; ⛔ = sem áudio PT. Critérios: ganhou/perdeu PT, mais/menos PT, episódio do 1º PT certo↔errado, pacotes sem o episódio, ≥2 s e ≥50 % mais lento/rápido, fonte que passou a falhar/voltou. O ⚡ aparece mas não decide (depende do cache do TorBox, não do addon).
- **O que melhorar**, por peso: sem áudio PT (3; 2,5 se o PT só chegou depois do prazo) > episódio do 1º PT errado (2) > alguns pacotes sem o episódio (1,5) > lento (1, >6 s ou fonte atrasada) > PT fora do cache do TorBox (0,5). Cada item com a causa provável tirada do relatório (metadados, todas as fontes falharam, nenhuma achou release, só legenda, releases sem a obra/episódio certo, fonte atrasada…).
- **Amostra para o ouvido**: ~10 resultados que dizem ter áudio PT, um por título, grupos e fontes variados, ⚡ primeiro.

## O que vai para o Git (decidido nesta frente)
- ✅ Vai: a lista (`bateria/titulos.json`), os JSON e os resumos de cada rodada (`bateria/rodadas/`), `bateria/ULTIMA.md`. Só números, rótulos, nomes de release e hashes públicos; a comparação precisa da rodada anterior.
- ⛔ Não vai: `bateria/servidor.log` (ignorado), chave de acesso, chave do TorBox/TMDB, URL do addon, token do `/play`, nada da conta (itens, ids). `semSegredo` confere o texto antes de gravar e recusa se achar a chave de acesso, as chaves do ambiente, `/play/<token>` ou endereço do addon (`http://127.0.0.1:…/`). O ⚡ é o cache global do TorBox, não a conta.

## Limites
- 🔶 "Episódio certo" usa a mesma escolha de arquivo do `/play` (`episode-file.ts`): confirma que o arquivo existe na lista do torrent, não que o vídeo toca nem que o áudio é PT. Áudio PT é marca no nome (ou MediaInfo); a amostra no ouvido calibra isso.
- Resultado fora do cache do TorBox fica "não conferido" (o TorBox só dá a lista de arquivos do que está em cache).
- Rede e fontes oscilam: uma rodada só não prova piora; repetir antes de mexer no código.
