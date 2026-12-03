# Plano: Atlas rodando no próprio Apple TV ("autohost") — 03/12/2026

Pedido 👤 (03/12): copiar a ideia de autohost do MeuStreamMux, mas para o Apple TV. Ficaria em segundo plano? Faz sentido?
Legenda: ✅ confirmado · 👤 decisão do usuário · 🔶 inferido · ❓ perguntar. Nada testado em aparelho ainda.

## 1. O que é o autohost do MeuStreamMux
✅ (`docs/ESTUDO-MEUSTREAMMUX.md`): o app Android dele leva Node + FFmpeg (do Termux) e sobe um servidor HTTP **no próprio aparelho** (TV box/celular). O player fala com `127.0.0.1`. Funciona porque o Android deixa um serviço rodando em segundo plano (serviço em primeiro plano, com notificação).
Não há licença no repositório dele: só a ideia, nada de código.

## 2. Apple TV: fica em segundo plano?
**Não, como app separado.** 🔶 (regras do tvOS conhecidas, não medidas aqui):
- O tvOS **suspende** o app poucos segundos depois que você sai dele. Um servidor num app "Atlas" separado pararia assim que você abrisse o Nuvio, que é justamente quando ele precisa responder.
- Os modos de segundo plano do tvOS são poucos (tocar áudio, atualização em segundo plano curta). O "truque" de tocar áudio mudo seria barrado na App Store e quebraria quando o Nuvio começasse a tocar o vídeo, porque o vídeo assume o áudio do aparelho.
- O tvOS não tem Node e não deixa compilar código na hora (JIT). O JavaScriptCore roda JS só interpretado, e isso basta para a busca.
- Instalar fora da App Store no Apple TV exige Xcode e conta de desenvolvedor (com a conta grátis, a instalação vence em 7 dias).

**Sim, dentro do NuvioOS.** O NuvioOS é o app tvOS do próprio usuário (`~/Projetos/nuvioos`, Swift). Se o Atlas morar **dentro dele**, como um "addon embutido", não existe segundo plano: a busca roda enquanto o Nuvio está aberto, no mesmo processo. Não precisa de servidor nem de porta.

## 3. Caminhos
| | Como | Prós | Contras |
|---|---|---|---|
| A | App "Atlas" separado com servidor local | igual ao MeuStreamMux | ⛔ o tvOS suspende; não funciona de verdade |
| **B** | **Atlas embutido no NuvioOS** (mesmo app) | sem VM; IP de casa; a chave do TorBox já está no Debrid do Nuvio (vai para a conta); cada pessoa usa o próprio aparelho | só quem usa o NuvioOS; o Nuvio oficial, o Stremio e o Windows continuam pela VM; trabalho grande |
| C | Ficar como está (VM Google) | já funciona, serve todos os clientes | depende da VM (e2-micro fraca, IP do Google) |

### B por dentro (duas formas)
- **B1 — o mesmo código TypeScript no JavaScriptCore** (recomendado se for fazer): empacotar o `src/` (busca, fontes, rank, match, idioma, format) num arquivo JS só (esbuild) e rodar num `JSContext` dentro do NuvioOS. O Swift fornece o `fetch` (URLSession) e o relógio. Um motor só para manter: o que se corrige aqui vale lá.
  - Rede: 🔶 o DNS de casa bloqueia as fontes BR (`ENOTFOUND`). No tvOS 17+ o `Network.framework` pede DNS criptografado por conexão (`requireEncryptedNameResolution` com resolvedor HTTPS), o equivalente ao nosso DoH. Precisa de prova no aparelho.
  - Partes Node a trocar: `node:dns`/`undici` (`sources/network.ts`, `http.ts`), `fs` (cache e segredos), `crypto` (HMAC do `/play`: no embutido nem precisa de token, o Nuvio chama o TorBox direto).
- **B2 — reescrever em Swift**: mais nativo e rápido, mas são dois motores para manter em dia (cada armadilha do `CLAUDE.md` teria de ser refeita). Não recomendado.

## 4. Faz sentido?
🔶 Recomendação: **não agora como substituto da VM; sim como experimento pequeno, se você quiser o NuvioOS independente da VM.**
- Hoje a VM funciona e serve todos os clientes. O embutido só ajuda quem usa o NuvioOS.
- O ganho real é tirar a dependência da VM e buscar pelo IP de casa, onde as fontes BR não veem um IP do Google.
- O risco é o tamanho: uma ponte de rede nova, DoH no tvOS e o contrato com o Nuvio mudando de "addon por HTTP" para "chamada interna".

## 5. Se for fazer: etapas (cada uma com "pronto")
1. **Prova do motor (aqui, atlas-simples):** script `build:embutido` (esbuild) que gera `atlas-embutido.js` sem Node: entrada `buscar(pedido) → streams`, com `fetch` injetado. Pronto: `npm run check` verde + um teste que roda o bundle num JS "puro" (sem `node:*`) com `fetch` falso.
2. **Prova no tvOS (NuvioOS, sessão de lá):** `JSContext` no simulador do tvOS carrega o bundle e busca Breaking Bad 2x3 com rede real. Pronto: mesmos streams da VM, tempo ≤ 8 s.
3. **DNS:** prova do DNS criptografado no Apple TV real, na rede de casa (Comando e RedeTorrents respondem). Pronto: as fontes BR acham resultado sem a VM.
4. **Ligar no NuvioOS:** "Atlas" aparece como addon interno, ao lado dos addons por link; TorBox pela conta Debrid do Nuvio. Pronto: toca um episódio de pacote no Apple TV, no episódio certo, com áudio PT.
5. **Manter os dois:** a VM continua para os outros clientes; o mesmo `src/` alimenta os dois.

Regras: a sessão do atlas-simples **não escreve** no `nuvioos` (as etapas 2–4 são frentes de lá, com as regras de lá). A etapa 1 é a única daqui.

## 6. 👤 Decisão (03/12): deixar de lado por enquanto
Qual caminho: B (começar pela etapa 1, a prova do motor), C (deixar como está) ou só guardar o plano?
