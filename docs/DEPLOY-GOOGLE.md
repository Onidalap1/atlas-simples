# Atlas Simples no Google Cloud (grátis) — passo a passo

👤 14/11: a Oracle pede **CNPJ obrigatório** no cadastro do Brasil (só "Corporate"), e o usuário não tem empresa. Escolha: **Google Cloud e2-micro**, sem keep-alive (o Google não recolhe VM parada).

## Regras do grátis
Conferidas na página oficial `docs.cloud.google.com/free/docs/free-cloud-features` em 14/11/2026:
- **1 VM `e2-micro` por mês**, em `us-west1`, `us-central1` ou `us-east1`. O executável usa `us-central1-a`.
- **30 GB de disco padrão** (`pd-standard`).
- **1 GB/mês de saída** de dados. O vídeo **não** passa pela VM: o `/play` responde 302 e o player baixa direto do TorBox. Só passam as listas de streams e as legendas (poucos KB por pedido).
- GPU nunca é grátis. O Google avisa 30 dias antes de mudar as regras.

🔶 **IP externo:** a página do grátis não diz se o IPv4 público da e2-micro é cobrado, e a de preços não abriu. O alerta de orçamento de 1 avisa no primeiro centavo. Se cobrar, é cerca de US$ 3–4/mês, e eu passo para outro caminho.

## Jeito automático: um executável no Mac
**Antes de rodar:** a frente AH precisa estar no `main` do GitHub. O instalador confere.

Rode `bash deploy/google/subir-google.command`, ou dê dois cliques no Finder (se o macOS bloquear: botão direito › Abrir).

Ele para só nestes pontos:
1. **Login Google:** o navegador abre e você entra.
2. **Conta de faturamento:** se ainda não existir, ele abre `console.cloud.google.com/billing/create`. Você cadastra como **pessoa física (CPF)**, põe o cartão e aceita os termos. Depois volta ao Terminal e aperta Enter.
3. **DuckDNS:** ele abre o site. Você cria o subdomínio e digita o nome e o token (o token não aparece na tela).
4. **Chave do TMDB (opcional):** ele lê do Chaveiro do Mac.
   👤 01/12 (frentes AL/AM): a chave do TorBox **não** vai para a VM; cada pessoa a põe no próprio link pela página `/`. `ATLAS_PREPARE` saiu.

O resto é automático:
- cria um projeto `atlas-…` e liga o faturamento a ele;
- cria o alerta de orçamento de 1, com aviso em 1% e em 100%, por e-mail para o dono da conta;
- libera as portas 80/443 (a 22 já vem aberta);
- cria a VM e2-micro com Ubuntu 24.04 e disco padrão de 30 GB;
- põe a deploy key **só leitura** no GitHub, pelo `gh`;
- instala tudo e cria 1 GB de swap, porque a VM tem só 1 GB de memória;
- grava o `.env` (permissão 600) pela entrada do ssh;
- testa o `https://…/health` e mostra a página do addon (`https://SEU-SUB.duckdns.org/`), onde cada pessoa monta o próprio link. O link montado tem a chave do TorBox: não cole no chat.

Se parar no meio, rode de novo: ele continua de onde parou. O andamento fica em `~/.config/atlas-google/estado`, sem segredos. A chave SSH fica em `~/.ssh/atlas_google`.

🔶 Ainda não testado com uma conta real. Se der erro, cole a saída aqui; ela não mostra chaves.

## Depois de instalar
Cole aqui só as saídas, nunca chaves.
1. `curl https://SEU-SUB.duckdns.org/health` deve responder `{"ok":true,…}`.
2. Log das fontes e do tempo de cada busca:
   ```bash
   ssh -i ~/.ssh/atlas_google ubuntu@IP 'sudo journalctl -u atlas -n 80 --no-pager'
   ```
   Procure `BLOQUEADO`, `DNS_ERROR` e `TIMEOUT`. A VM está nos EUA, e algum site brasileiro pode barrar ou ficar lento. Cada busca tem de terminar em menos de 8 s.
3. No Nuvio: monte o link na página `/`, instale, abra Breaking Bad 2x3 e um filme, e toque um ⚡.
4. Depois de 1–2 dias, confira no console › **Faturamento** › **Relatórios** se o custo está em 0.

## Manutenção
- Atualizar o código: rode o executável de novo, ou dentro da VM `sudo bash ~/atlas-deploy/vm/instalar.sh`.
- Ver o log: `sudo journalctl -u atlas -f`. Reiniciar: `sudo systemctl restart atlas`.
- 👤 01/12: `ATLAS_PREPARE` e `TORBOX_API_KEY` no `atlas.env` são ignorados (o addon avisa no log). Pode apagar as linhas.
- Carga (frente AM): no máximo 4 buscas novas ao mesmo tempo e 8 na fila; lotado = resposta vazia na hora (log `LOTADO`).
- Arquivos: `deploy/vm/` é comum a qualquer VM (instalador, systemd, Caddy, DuckDNS). `deploy/google/` e `deploy/oracle/` têm só o executável de cada nuvem.
