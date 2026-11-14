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

## 1ª rodada — 2026-11-13-2252 (14/11 ~02h50 UTC; boletim: [`bateria/rodadas/2026-11-13-2252.md`](../bateria/rodadas/2026-11-13-2252.md))
57 títulos, instância na 7121 com TorBox (só leitura) e TMDB. **51/57 com áudio PT na 1ª consulta** (igual depois do cache). Episódio do 1º PT conferido nos arquivos: ✅ 40 · ❌ 5 · o resto não conferido (fora do cache do TorBox) ou sem PT. Mediana 4,7 s; 8 acima de 6 s. Nenhuma fonte falhou; Comando atrasou 2×.

**Leitura (o que mais pesa; a próxima frente sai daqui):**
1. ⛔ **Obra errada** — Dark 1x1: os 7 resultados são "DARK MOON THE BLOOD ALTAR" (Aniraws). O boletim mostra como "episódio errado", mas é outra obra passando no `match.ts` (nome curto como prefixo). É o pior tipo: parece PT certo e não é.
2. ⛔ **Sem áudio PT** (6): Cidade de Deus (0 releases; o Cinemeta dá ano 2004, o filme é de 2002: 🔶 provável filtro de ano), Interestelar (164 releases), Pecadores (148), Wandinha 2x1 (62), Dragon Ball Z ep 1 (202), Attack on Titan ep 1 (só legenda).
3. ❌ **Filme dentro de coleção**: O Poderoso Chefão ("Trilogia") e De Volta para o Futuro ("Coleção") vêm em 1º, em cache, mas o arquivo do filme pedido não é identificado (o `/play` daria 404).
4. ❌ **Pacote de série sem o episódio reconhecido**: Os Simpsons ("1ª a 26ª Temporada") e Naruto Shippuden ep 33 ("2ª Temporada" do Comando); A Casa do Dragão tem 9 resultados em cache sem o episódio.
5. 🐢 **Lento**: o Comando (~5 s) é o gargalo nos 8 títulos acima de 6 s.

**Amostra para o ouvido** (👤 14/11, no Nuvio do celular; detalhes em `PENDENTES.md` → Frente O): dos 10, **6 tocaram e os 6 tinham áudio PT** (1, 4, 5, 6, 8, 10); nenhum veio noutro idioma. Os outros 4 não tocaram: 2 com o TorBox indisponível/fora do cache, 9 fora do cache (PT ouvido noutro stream) e **3 e 7 sem stream no celular porque o TMDB passou do limite de 1,5 s na 7100**: sem o título PT, as fontes brasileiras buscaram só pelo inglês. Desde então a bateria marca "⚠️ sem título PT". 🔶 Depois, nos prints, o usuário viu que alguns arquivos do Comando marcados "Dual" (Thunderbolts*) são YTS/ENG.LATINO, sem PT: bug de idioma pelo `dn`.

## 2ª rodada — 2026-11-14-0103 (frente P; boletim: [`bateria/rodadas/2026-11-14-0103.md`](../bateria/rodadas/2026-11-14-0103.md))
Depois da correção de "episódio errado". Episódio do 1º PT: ✅ 44 (antes 40) · ❌ 0 (antes 5). PT 51/57 (=). Mediana 4,5 s (antes 4,7). Os ↔️ "menos áudio PT" são os resultados errados que saíram (Simpsons 5 → 2, Casa do Dragão 12 → 8…); Dark 1x1 caiu para 0 (era outra obra). ⚠️ só de tempo (The Office, Lilo & Stitch: Comando/ApiBay mais lentos); repetidos à parte com `--so` (rodada parcial não gravada no Git): "=" e "✅".

## 3ª rodada — 2026-11-14-0208 (frente Q; boletim: [`bateria/rodadas/2026-11-14-0208.md`](../bateria/rodadas/2026-11-14-0208.md))
Depois da correção de "títulos sem PT". PT na 1ª **53/57** (antes 51), com cache **55/57**; episódio do 1º PT ✅ 49 (antes 44) · ❌ 0. Ganharam PT: Cidade de Deus, Interestelar, Pecadores, Wandinha 2x1; Attack on Titan agora com o episódio certo. ⚠️ Mediana 4,5 → 5,7 s (Comando mais lento na hora + mais posts abertos + 2º pedido ao TMDB). Dark 1x1 e Dragon Ball Z ep 1: a fonte não tem. Uma rodada seguinte (0218) ficou fora do Git: o Comando estava quase em TIMEOUT (15 s) o tempo todo. Detalhes em `ESTADO.md` "Frente Q".
