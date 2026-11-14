# Hospedagem grátis — pesquisa e plano (frente AG, 14/11/2026)

Só pesquisa: nenhuma conta criada, nenhum deploy, nenhum termo aceito, nada enviado.
Legenda: ✅ confirmado (fonte oficial ou medido) · 🔶 inferido/fonte de terceiros · ❓ perguntar · 👤 decisão do usuário.
**Aviso:** preços e limites mudam sem aviso (a Oracle cortou o plano grátis em junho/2026 sem comunicado). Antes de criar conta, confira a página oficial de cada um. Várias fontes abaixo são blogs de terceiros (🔶).

## 1. O que o addon precisa (lido do código)

| Item | Necessidade | Fonte no código |
|---|---|---|
| Processo | Node ≥ 22.10, **sempre ligado**, 1 processo, `npm start` (`tsx src/cli.ts`) | `package.json` |
| Porta | `PORT` (padrão 7100); escuta em todas as interfaces | `src/cli.ts:20` |
| Memória/CPU | Pequena: busca paralela + cache em memória + cheerio. 🔶 512 MB basta; 1 GB confortável. Pico de CPU curto a cada busca | — |
| HTTPS público | O Nuvio/Stremio exige HTTPS para addon remoto (só `localhost`/rede local passam em http). Precisa de certificado | — |
| Arquivos persistentes | `atlas-secret.local.json` (segredo HMAC dos tokens `/play`), `atlas-acesso.local.json` (chave de acesso), `atlas-preparados.local.json` (registro do preparar). Caminhos por `ATLAS_SECRET_FILE`, `ATLAS_ACCESS_FILE`, `ATLAS_PREPARED_FILE` ✅ | `src/cli.ts:29,45,52` |
| Variáveis | `TORBOX_API_KEY` (secreta), `TMDB_API_KEY` (opcional), `ATLAS_PREPARE`, `ATLAS_PUBLIC_URL` | `ESTADO.md` |
| Saída de rede | Para Cinemeta/Kitsu/TMDB/OpenSubtitles, DoH (1.1.1.1/Google), fontes (comando1.com, redestorrents.com, baixetorrent.org, nyaa.si, aniraws.org, therarbg.com, apibay, knaben) e `*.torbox.app` | `src/sources/` |
| Região | Os sites BR e o TorBox não exigem região; latência até o usuário (Brasil) importa pouco: o addon só devolve JSON e o `/play` redireciona para o link do TorBox (🔶 conferir que é redirecionamento, não proxy do vídeo; se fosse proxy, o tráfego de vídeo passaria pelo servidor e quebraria cotas de saída) | — |

### O que acontece se o serviço "dorme"
- Prazo total da resposta é **8 s** (`CLAUDE.md`). Partida a frio do addon: aquecimento (DoH + HEAD no Comando) leva ~1,1–1,2 s (`ESTADO.md`), mais a 1ª busca (2–5 s). Serviço que acorda em **1–5 s** (Koyeb) deixa a 1ª busca perto/acima do limite; que acorda em **~1 min** (Render) **estoura** o prazo: o Nuvio mostra lista vazia/erro e só a 2ª tentativa funciona. Cache em memória e "próximo episódio" também somem a cada sono.
- Pior: sistema de arquivos efêmero perderia o **segredo dos tokens** (todo link `/play` já gerado quebra) e o **registro do preparar**. Por isso: ou disco persistente, ou segredos vindos de variável de ambiente (exige mudança no código, §5).
- Conclusão: serviço que dorme só serve como reserva e com ping de manutenção; o ideal é VM sempre ligada.

### Os sites BR abrem de IP de datacenter? (medição de hoje)
Medido com o serviço público check-host.net (GET simples na **página inicial**, nós em São Paulo AS268581, Nuremberg/Hetzner AS24940 e Los Angeles AS18978): **comando1.com, redestorrents.com, baixetorrent.org, nyaa.si, aniraws.org, therarbg.com → HTTP 200 nos três nós** ✅. Limites da medida: só a home, uma vez, não a busca nem a API; não são os IPs do futuro servidor. Risco que fica: 🔶 Cloudflare/WAF pode barrar IP de nuvem específico (Oracle e Google são faixas muito usadas por bots) ou passar a desafiar depois (caso BluDV, `CLAUDE.md`). **Antes de decidir de vez, medir da VM de verdade** (§4, passo de validação) com `scripts/bateria.sh` sem `ATLAS_PREPARE`.

## 2. Comparativo (nov/2026)

| Opção | Grátis de verdade? | Dorme? | Cartão | Limites | Região | Risco |
|---|---|---|---|---|---|---|
| **Google Cloud e2-micro** (Always Free) | Sim, sem prazo: 1 VM e2-micro (2 vCPU compartilhadas, 1 GB), 30 GB de disco, **só em us-west1/us-central1/us-east1**; saída para a internet: só 1 GB/mês grátis, depois ~US$0,12/GB 🔶 | Não | **Sim** (pré-autorização) | IP externo efêmero grátis; IP fixo/ disco extra/outras regiões cobram | EUA (~120–180 ms do Brasil 🔶) | Cobrança surpresa se passar de 1 GB de saída ou criar recurso fora da cota; mitigável com alerta de orçamento e limite. Conta pode ser suspensa por política de uso |
| **Oracle Cloud Always Free** | Sim, mas **encolheu em jun/2026**: A1 Ampere 2 OCPU/12 GB (era 4/24) e 2 VMs AMD Micro 1/8 OCPU 1 GB 🔶; 200 GB disco; 10 TB/mês de saída 🔶 | Não, mas **recolhe instância ociosa** (CPU p95 < 20% por 7 dias) | **Sim** | Só na região de origem escolhida no cadastro; capacidade A1 muitas vezes esgotada; sem SLA; contas free já foram encerradas sem aviso 🔶 | Existe São Paulo/Vinhedo (a conferir) | Ociosidade do addon (CPU baixa) é exatamente o critério de recolhimento; contornável, mas é o maior risco |
| **Koyeb** (Hobby, 1 serviço free) | Parece sim: 512 MB, 0,1 vCPU, 2 GB SSD | **Sim**: escala a zero após 1 h sem tráfego, volta em ~1–5 s | Conflito de fontes (site oficial diz que não; FAQ e terceiros dizem que sim, com pré-autorização) | 1 serviço por organização; disco não persistente 🔶; 0,1 vCPU é fraco para as buscas | Frankfurt/Washington | Empresa comprada pela Mistral AI (fev/2026); regras podem mudar |
| **Render** (Free web service) | Sim, 750 h/mês | **Sim**: 15 min sem tráfego; volta em ~1 min | Não | Disco efêmero (perde segredo a cada reinício); 512 MB | Oregon/Frankfurt/Singapura/Ohio (sem Brasil) | Sono de 1 min estoura os 8 s; só com ping a cada 14 min (e mesmo assim perde o disco ao redeploy) |
| **Fly.io** | **Não** para contas novas: só teste de ~2 h/7 dias; depois pago (~US$5+/mês) | — | Sim | — | Há São Paulo | Fora do critério "grátis" |
| **Railway** | **Não**: teste de 30 dias com US$5; depois mínimo US$5/mês 🔶 (fontes se contradizem) | — | Sim | — | — | Fora do critério |
| **Northflank** (Sandbox) | Fontes dizem que sim: 2 serviços + 1 banco + 2 crons, sempre ligado 🔶 | Não 🔶 | Possível | Limites pequenos; regras mudam | Há região no Brasil? ❓ | Pouca evidência oficial; conferir a página antes |
| **Hugging Face Spaces** (Docker, CPU basic) | Grátis, mas dorme em 48 h; relatos de mudanças/bloqueio de contas free em 2026 🔶 | Sim (48 h) | Não | Disco efêmero; uso de proxy/torrent contra os termos 🔶 | EUA/UE | Termos e instabilidade; não recomendo |
| **Deno Deploy / Cloudflare Workers / Vercel / Netlify** | Plano free existe | Serverless (sem processo fixo, sem disco, sem `fs`/`undici` agent do jeito atual) | Não | O addon usa `node:http`, `undici` com `lookup` próprio (DoH) e arquivos locais: exigiria reescrever | — | Reescrita grande; Vercel já derrubou addon Stremio por excesso de requisições. **Descartado** |
| **Cloudflare Tunnel a partir do Mac** | Túnel é grátis; precisa de conta Cloudflare e de **domínio próprio** para URL fixa. "Quick tunnel" (trycloudflare) é grátis sem conta mas a **URL muda a cada reinício** (quebra a instalação no Nuvio) | Não (enquanto o Mac ligado) | Não p/ túnel | Mac tem de ficar ligado e na internet; IP residencial: **sites BR não bloqueiam**, melhor que datacenter ✅ | Casa | Termos da Cloudflare restringem vídeo pela CDN; aqui só passa JSON, mas redirecionamento de vídeo não passa por ela. Uso pessoal é aceito 🔶 |
| **BeamUp (Stremio)** | Serviço comunitário grátis do Stremio que publica addon Node via `git push` (Dokku) | Não 🔶 | Não | Feito para addons **publicados** no catálogo; não achei fonte atual confirmando que aceita addon privado com segredos nem que ainda está aberto ❓ | — | Hospedar chave TorBox num serviço comunitário compartilhado é má ideia; não recomendo |
| **ElfHosted (grátis p/ addons)** | Hospedam addons deles com limites | — | — | Não hospeda código nosso | — | Não se aplica |

## 3. Segurança

- **Chave do TorBox:** variável secreta do serviço. Na VM, arquivo `EnvironmentFile` do systemd com permissão `600` (fora do repositório). Nunca em Git, imagem Docker ou log. Se usar PaaS, só no painel de "secrets".
- **Chave de acesso `/<chave>/`:** hoje é a única proteção. **Basta se**: (1) só HTTPS (em http a chave vai em texto aberto); (2) chave longa e aleatória (hoje gerada por `npm run endereco`, conferir ≥ 128 bits); (3) comparação em tempo constante e 404 genérico (já feito ✅); (4) a chave não aparece em log do proxy (Caddy/Nginx: desligar access log ou mascarar caminho). **Não basta contra**: quem ver a URL instalada (Nuvio guarda na conta; compartilhar link = compartilhar a conta TorBox); força bruta pela internet (sem limite de tentativas: acrescentar limite por IP, §5); abuso do servidor como proxy de scraping se a chave vazar. Trocar a chave = apagar `atlas-acesso.local.json` e reinstalar o addon.
- **Superfície nova:** `/health` aberto (ok). Painel `/painel` atrás da chave (ok). Rodar como usuário sem privilégio, firewall só 80/443 (+ SSH por chave).
- **Termos do serviço sobre torrent/scraping (risco real):** Google Cloud (AUP) e Oracle (AUP) proíbem infração de direitos autorais e abuso de rede; o addon só *consulta* sites e pede link ao TorBox (não baixa nem hospeda), o que é menos arriscado que rodar cliente torrent, mas um aviso de abuso (DMCA/queixa por scraping) pode **suspender a conta toda** (e a conta Google/Oracle costuma ser a principal do usuário). Mitigação: conta criada só para isso; tráfego baixo; não anunciar a URL; sem `ATLAS_PREPARE` em hospedagem pública se possível. Em casa/Mac o risco é só do provedor de internet.

## 4. Recomendação

**Antes de tudo, 👤 o que já está decidido:** uso só em casa por enquanto. Esta frente é plano para depois; **hospedar não é urgente**.

### Principal: Google Cloud e2-micro (Always Free), região us-central1 (ou us-east1)
Por quê: grátis sem prazo, **sempre ligado**, disco persistente (30 GB), 1 GB RAM sobra, Node roda normal, sem recolhimento por ociosidade (diferente da Oracle). Contra: cartão obrigatório, só EUA, saída de 1 GB/mês (o addon devolve JSON pequeno e o vídeo vai direto do TorBox ao player 🔶: estimar < 1 GB/mês de uso pessoal; **medir**), possível suspensão por política.
Condições para "claramente sem cobrança": criar **alerta de orçamento em R$ 1** e **limite (quota/budget com ação)**; só uma VM, tipo e2-micro, região free, disco padrão ≤ 30 GB (nunca SSD/balanced), sem IP estático, sem Cloud NAT, sem balanceador. Desligar o trial de US$ 300 não é necessário, mas não usar nada pago.

### Reserva: túnel Cloudflare a partir do Mac (ou Oracle A1 2 OCPU se houver capacidade)
- **Túnel do Mac** é a opção mais barata/segura para chegar fora de casa já: IP residencial (sites BR abrem), sem cartão, sem mexer em código além de `ATLAS_PUBLIC_URL`. Exige domínio próprio (barato, mas **não é grátis** ❓) para URL estável; sem domínio, só quick tunnel com URL que muda. Mac tem de ficar ligado; 👤 já foi recusado "agora" (nada de túnel/Tailscale); fica como reserva.
- **Oracle**: só tentar se o usuário aceitar o risco de recolhimento (manter CPU p95 ≥ 20% é desperdício) e a luta por capacidade.

### Passo a passo (VM Google, a executar só depois do OK e com o usuário no cadastro)
1. **Usuário** cria conta Google Cloud dedicada, cadastra cartão, ativa alerta de orçamento. (Agente não cria conta nem digita cartão.)
2. Criar VM e2-micro, us-central1, Debian 12, disco padrão 20–30 GB, tráfego HTTP/HTTPS liberado, IP externo efêmero.
3. Domínio grátis para HTTPS: subdomínio DuckDNS (ou similar) apontando para o IP. (IP efêmero muda ao desligar a VM: usar script de atualização do DuckDNS; evitar IP estático pago.)
4. Instalar Node 22 (NodeSource) e Caddy (HTTPS automático Let's Encrypt, `reverse_proxy 127.0.0.1:7100`, `log` desligado).
5. Clonar o repositório (acesso por chave de deploy somente leitura, sem segredo no Git); `npm ci`.
6. Pasta `/var/lib/atlas` (modo 700) com `atlas-secret.local.json`, `atlas-acesso.local.json`, `atlas-preparados.local.json`. Gerar a chave de acesso **nova** na VM (`npm run endereco`), sem copiar a de casa; segredo HMAC novo (links antigos de casa deixam de valer).
7. `/etc/atlas.env` (600): `TORBOX_API_KEY` (o usuário cola direto no arquivo da VM, nunca no chat), `PORT=7100`, `ATLAS_PUBLIC_URL=https://<sub>.duckdns.org`, `ATLAS_SECRET_FILE`, `ATLAS_ACCESS_FILE`, `ATLAS_PREPARED_FILE`, opcional `TMDB_API_KEY`, `HOST=127.0.0.1` (ver §5).
8. Serviço systemd (`Restart=always`, `User=atlas`, `EnvironmentFile=/etc/atlas.env`), `systemctl enable --now`.
9. Firewall: 80/443 e SSH.
10. **Validação (antes de adotar):** `curl https://<sub>/health`; rodar a bateria (sem `ATLAS_PREPARE`) e comparar com a de casa: fontes em `BLOQUEADO`/`DNS_ERROR`/`TIMEOUT` indicam IP de datacenter barrado; medir tempo total (< 8 s) e a saída de rede em 1 semana; instalar o addon no Nuvio **de teste** pela URL nova. Se o Comando/RedeTorrents barrarem o IP, passar para a reserva.
11. Manter o Mac como está (7100 em casa) até a VM provar equivalência.

## 5. Mudanças no código (para outra frente; esta não edita `src/`)
1. **`ATLAS_PUBLIC_URL`**: já existe (`cli.ts:53`, `server.ts:70`) ✅. Basta setar `https://…` (hoje a base sai do `Host` e, sem a variável, sairia `http://`).
2. **`X-Forwarded-Proto`/`Host` atrás de proxy**: só necessário se não houver `ATLAS_PUBLIC_URL`. Melhor: exigir `ATLAS_PUBLIC_URL` quando hospedado e **ignorar** `X-Forwarded-*` (header forjável). Se um dia for preciso, confiar nele só vindo de 127.0.0.1.
3. **Escutar só em 127.0.0.1 atrás do Caddy**: hoje escuta em todas as interfaces (`cli.ts:60`, intencional para o Windows em casa). Acrescentar `HOST` (padrão `0.0.0.0` para não quebrar o uso atual) para a VM usar `127.0.0.1`.
4. **Persistência**: já por variável de ambiente ✅; garantir que o diretório exista com permissão 700. Para PaaS sem disco (Koyeb/Render), seria preciso ler o segredo HMAC e a chave de acesso de variáveis (`ATLAS_SECRET`, `ATLAS_ACCESS_KEY`); o registro do preparar poderia ficar só em memória (perde, mas `cleanup.ts` só apaga o que está no registro: perder é seguro, fica sem limpeza automática).
5. **Limite de tentativas por IP** em chave errada (404 genérico hoje; sem freio) e **limite de pedidos por minuto** para a busca (evita virar proxy de scraping).
6. **Aquecimento na partida / `Restart=always`**: o aquecimento já ocorre; conferir que não depende de arquivo local fora dos três acima.
7. **Logs**: confirmar que nenhum caminho com a chave vai para o log do proxy nem para `journalctl` (o addon já não imprime a chave).
8. Teste de regressão: `/…` com `ATLAS_PUBLIC_URL` https gera `url` https em `/play` e manifest; sem a variável e com `X-Forwarded-Proto: https` **não** muda o esquema.

## 6. Perguntas ao usuário (só o que muda a recomendação)
1. ❓ **Aceita colocar cartão** (Google/Oracle, sem cobrança se seguir as condições do §4)? Se **não**: sobra só o túnel do Mac (ou Koyeb/Render com dorme-acorda, que quebram o prazo de 8 s). *Recomendo aceitar, com alerta de R$ 1.*
2. ❓ **Pode ter uma conta Google só para isso?** O risco de suspensão por termos de torrent é do dono da conta. *Recomendo conta dedicada.*
3. ❓ **Quer comprar um domínio** (~R$ 40/ano) ou usar subdomínio grátis (DuckDNS)? Só muda se o túnel Cloudflare virar o principal. *Recomendo DuckDNS na VM.*
4. ❓ Quando? (👤 hoje: só em casa; sem pressa.)

## Fontes (consultadas em 14/11/2026; terceiros marcados 🔶)
- Oracle: [Always Free Resources (oficial)](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm) · [InfoQ — corte do A1](https://www.infoq.com/news/2026/07/oracle-cloud-free-tier-limits/) · [Linuxiac](https://linuxiac.com/oracle-quietly-cuts-free-tier-ampere-a1-resources-in-half/) 🔶
- Google: sites de terceiros 🔶 ([bestusavps](https://bestusavps.pages.dev/deals/google-cloud-free), [cloudwebschool](https://cloudwebschool.com/docs/gcp/fundamentals/free-tier/)); **conferir cloud.google.com/free** antes
- Fly.io: [temps.sh](https://temps.sh/blog/fly-io-pricing-2026) 🔶 (fontes se contradizem)
- Render: [render.com/docs/free](https://render.com/docs/free) (oficial)
- Koyeb: [koyeb.com/pricing](https://koyeb.com/pricing), [scale to zero](https://www.koyeb.com/docs/run-and-scale/scale-to-zero) (oficial; cartão conflitante)
- Railway/Northflank: [agentdeals](https://agentdeals.dev/vendor/northflank) 🔶, [Railway docs](https://docs.railway.com/platform/compare-to-northflank)
- Hugging Face: [Hub docs](https://huggingface.co/docs/hub/en/spaces-overview) + fórum 🔶
- Cloudflare: [blog — fim da seção 2.8](https://blog.cloudflare.com/updated-tos/?hl=en-US) (oficial); regra para Tunnel sem texto oficial claro
- Medição de acesso: check-host.net, 14/11/2026 (home de cada fonte, nós SP/DE/LA).
- BeamUp: sem fonte atual encontrada ❓.
