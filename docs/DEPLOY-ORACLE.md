# Atlas Simples na Oracle Cloud (grátis) — passo a passo

⛔ **14/11: bloqueado.** O cadastro da Oracle no Brasil só oferece "Corporate", com **CNPJ obrigatório**. 👤 Usamos o Google: `docs/DEPLOY-GOOGLE.md`. Este guia fica para quem tiver CNPJ. Arquivos comuns agora em `deploy/vm/`.

👤 14/11: Oracle Cloud **Always Free**, região **São Paulo**, com **keep-alive de carga** para a VM não ser recolhida por ociosidade. ⚠️ Risco aceito pelo usuário: a Oracle pode entender a carga artificial como violação dos termos e **encerrar a conta**. Não use uma conta onde haja algo importante.

Você faz o que é cadastro, cartão, termos e console (cliques). O resto é um script: `deploy/vm/instalar.sh`. Nunca cole no chat a chave do TorBox, o token do DuckDNS nem o endereço com a chave de acesso.

## O que vai rodar na VM
- **Addon** (`atlas.service`): Node 22, usuário `atlas`, só em `127.0.0.1:7100`, volta sozinho se cair ou se a VM reiniciar.
- **HTTPS** (Caddy + subdomínio grátis DuckDNS): certificado Let's Encrypt automático, sem log de acesso (o caminho leva a chave). Escolhido em vez do Cloudflare Tunnel porque o túnel só dá endereço fixo com **domínio próprio** (pago) e põe mais uma conta no meio; a VM da Oracle já tem IP público, então Caddy resolve com zero custo. O IP é atualizado no DuckDNS a cada 5 min (`atlas-duckdns.timer`).
- **Firewall**: só 22 (SSH), 80 e 443. A 7100 nunca fica aberta.
- **Keep-alive** (`atlas-keepalive.service`): um laço vazio limitado a **25% de cada núcleo** (`CPUQuota`), prioridade mínima (`Nice=19`, `CPUWeight=1`), 16 MB de memória. Quando o addon precisa de CPU, ele vence.
  - Critério da Oracle (doc oficial *Always Free Resources*, seção "Idle Always Free compute instances", https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm): a VM é considerada ociosa se, em 7 dias, **CPU p95 < 20%**, **rede < 20%** e (só A1) **memória < 20%**. 🔶 Conferido de memória do texto oficial nesta frente, não relido hoje: abra o link no passo 1 e confirme os números. Com 25% de CPU contínuos, o p95 fica acima de 20%.
- **`ATLAS_PREPARE` desligado** (`=0`): na VM o addon só toca o que já está no cache do TorBox. ❓ Ligar depende da sua resposta.
- Pasta de dados `/var/lib/atlas` (700): chave de acesso **nova** (diferente da de casa) e segredo dos links. Configuração em `/etc/atlas/atlas.env` (600, só root).

## Jeito automático (recomendado): um executável no Mac
Antes: a frente AH precisa estar no `main` do GitHub (o instalador confere).

No Finder, dois cliques em `deploy/oracle/subir-oracle.command` (ou `bash deploy/oracle/subir-oracle.command` no Terminal). Ele para e espera só nestes pontos:
1. **Conta Oracle:** abre o cadastro (São Paulo, sem Pay As You Go); depois o `oci setup bootstrap` abre o navegador para você entrar (região `sa-saopaulo-1`).
2. **E-mail** para o alerta de orçamento.
3. **DuckDNS:** abre o site; você cria o subdomínio e digita o nome e o token (o token não aparece).
4. **TorBox/TMDB:** lê do Chaveiro do Mac (os mesmos do `iniciar.sh`); se não houver, pede sem mostrar.
5. **ATLAS_PREPARE:** pergunta (padrão: desligado).

O resto é sozinho: instala `oci-cli`/`gh` pelo Homebrew, cria a rede com só 22/80/443, cria a VM (A1; sem vaga, AMD Micro; tenta de novo a cada 2 min por até 2 h), põe a deploy key **só leitura** no GitHub pelo `gh`, instala, grava o `.env` (600) pela entrada do ssh, testa o `https://…/health` e mostra o endereço para o Nuvio. Pode rodar de novo: continua de onde parou (`~/.config/atlas-oracle/estado`, sem segredo). Chave SSH da VM: `~/.ssh/atlas_oracle`.

🔶 Não testado com uma conta Oracle real (nesta frente não há conta). Se parar com erro, cole a saída (ela não mostra chaves).

## Passo a passo manual (se o automático falhar)

### A. Contas (uma vez)
1. Abra o link da doc oficial acima e confira os números do "Idle". Se mudaram, avise antes de seguir.
2. Crie a conta em https://signup.cloud.oracle.com — **Home Region: Brazil East (São Paulo)** (não dá para trocar depois). Cartão é pedido só para verificação.
3. **Não** faça upgrade para *Pay As You Go* (você escolheu o keep-alive; a conta fica só no Always Free).
4. Alerta de orçamento: menu ☰ › **Billing & Cost Management** › **Budgets** › *Create Budget*: valor **1** (BRL ou USD, o que aparecer), alerta em 1% do *Actual Spend*, seu e-mail. Assim qualquer cobrança avisa na hora.
5. DuckDNS: entre em https://www.duckdns.org (login com GitHub ou Google), crie um subdomínio (ex.: `meu-atlas`) e **guarde o token** da página (não cole no chat).

### B. Criar a VM
6. ☰ › **Compute** › **Instances** › *Create instance*.
   - Image: **Canonical Ubuntu 24.04** (ou 22.04).
   - Shape: *Change shape* › **Ampere** › **VM.Standard.A1.Flex**, 1 OCPU e 6 GB (cabe no grátis). Se der "Out of capacity": tente outro *Availability/Fault domain* ou mais tarde; ou use **Specialized and previous generation › VM.Standard.E2.1.Micro** (AMD, também grátis, mais fraca mas basta).
   - Networking: deixe criar a VCN nova com **sub-rede pública** e *Assign a public IPv4 address* marcado.
   - SSH keys: *Generate a key pair* › **Save private key** (guarde o arquivo `.key`).
   - *Create*. Anote o **Public IP address** quando ficar *Running*.
7. Abrir 80 e 443 na VCN: na página da instância › **Subnet** › **Security Lists** › *Default Security List* › *Add Ingress Rules*: Source CIDR `0.0.0.0/0`, IP Protocol TCP, Destination Port Range `80,443` › *Add*. (A 22 já vem aberta.)
8. No DuckDNS, cole o IP público no campo *current ip* do seu subdomínio e clique *update ip* (depois o script mantém sozinho).

### C. Entrar na VM e instalar
9. No Mac, no Terminal (troque o caminho do arquivo e o IP):
   ```bash
   chmod 600 ~/Downloads/ssh-key-*.key
   ```
   ```bash
   ssh -i ~/Downloads/ssh-key-*.key ubuntu@IP_DA_VM
   ```
   (Na 1ª vez, responda `yes`.)
10. Na VM, pegue só a pasta do instalador (o repositório é privado; o script pede o acesso):
    ```bash
    sudo apt-get update -y && sudo apt-get install -y git
    ```
    Copie a pasta `deploy/vm` do Mac para a VM (rode **no Mac**, noutra janela, dentro da pasta do projeto):
    ```bash
    scp -i ~/Downloads/ssh-key-*.key -r deploy/vm ubuntu@IP_DA_VM:~/atlas-deploy
    ```
11. Na VM: `sudo bash ~/atlas-deploy/vm/instalar.sh`. Na 1ª rodada ele instala Node 22 e Caddy e mostra uma linha que começa com `ssh-ed25519` (é a chave **pública**, pode copiar).
12. GitHub › repositório **atlas-simples** › **Settings** › **Deploy keys** › *Add deploy key*: Title `oracle`, cole a linha, **deixe desmarcado "Allow write access"** (só leitura) › *Add key*.
13. Rode de novo `sudo bash ~/atlas-deploy/vm/instalar.sh`: ele clona, instala e cria `/etc/atlas/atlas.env`.
14. `sudo nano /etc/atlas/atlas.env` e preencha depois do `=` (sem aspas): `TORBOX_API_KEY` (opcional), `TMDB_API_KEY` (opcional), `DUCKDNS_SUBDOMINIO` (só `meu-atlas`) e `DUCKDNS_TOKEN`. Salvar: Ctrl+O, Enter, Ctrl+X. Ponha `ATLAS_KEEPALIVE=1` (Oracle). Não mexa no resto.
15. Rode de novo `sudo bash ~/atlas-deploy/vm/instalar.sh`. No fim deve aparecer `<- addon local ok` e `<- HTTPS ok`.
16. `sudo atlas-endereco` mostra o endereço `https://meu-atlas.duckdns.org/<chave>/manifest.json`. **Não cole no chat.** Instale no Nuvio por ele (é uma instalação nova: a chave é diferente da de casa).

### D. Validar (cole aqui o que aparecer, nunca a chave)
17. No Mac: `curl https://meu-atlas.duckdns.org/health` → `{"ok":true,"version":…}`.
18. Na VM, fontes e tempos sem `ATLAS_PREPARE` (o IP de datacenter pode ser barrado por site brasileiro):
    ```bash
    sudo journalctl -u atlas -n 80 --no-pager
    ```
    Procure `BLOQUEADO`, `DNS_ERROR`, `TIMEOUT` por fonte e o tempo de cada busca (< 8 s). A bateria do projeto: `cd /opt/atlas-simples && sudo -u atlas env -u ATLAS_PREPARE npm run bateria` (roda sem a chave do TorBox, que só o serviço lê; porta 7121 só local). 🔶 A bateria foi feita para o Mac (Chaveiro, `lsof`); no Linux ela deve rodar sem chave, mas não foi testada lá: se der erro, cole a saída.
19. No Nuvio: abra Breaking Bad 2x3 e um filme; toque um ⚡.
20. Keep-alive: `systemctl status atlas-keepalive` (ativo) e, depois de 1 dia, no console › instância › **Metrics** › *CPU Utilization* perto de 25%.

## Manutenção
- Atualizar o código: `sudo bash /opt/atlas-simples/deploy/vm/instalar.sh` (faz `git pull` e reinicia).
- Ver log: `sudo journalctl -u atlas -f` · reiniciar: `sudo systemctl restart atlas`.
- Desligar o keep-alive (se a Oracle mudar a regra ou reclamar): `sudo systemctl disable --now atlas-keepalive`.
- Ligar o preparar (só se você decidir): `ATLAS_PREPARE=1` no `.env` + `sudo systemctl restart atlas`.

## Variáveis novas (frente AH, valem também em casa)
`ATLAS_PORT` (vence `PORT`; padrão 7100) · `ATLAS_HOST` (sem ela: todas as interfaces, IPv4 e IPv6, como sempre; VM `127.0.0.1`) · `ATLAS_DATA_DIR` (pasta dos três `*.local.json`; o caminho explícito de cada um vence) · `ATLAS_ACCESS_KEY` / `ATLAS_TOKEN_SECRET` (segredos por variável, vencem o arquivo; formato conferido, valor nunca na mensagem de erro) · `ATLAS_PUBLIC_URL` (já existia; agora recusa endereço sem `http(s)://`). `X-Forwarded-Proto: https` só vale vindo de `127.0.0.1` (o Caddy na mesma VM); de fora é ignorado.
