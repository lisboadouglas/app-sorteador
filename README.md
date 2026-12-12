# Sorteador

Aplicativo web em português, pensado para celular, para organizar um amigo oculto: o organizador cria o evento, compartilha um link, faz o sorteio e cada participante descobre para quem comprar presente, sem que o organizador veja os pares.

Stack: Fastify + TypeScript (API), React + Vite (web), SQLite (better-sqlite3) com fotos em disco. Um único processo, um único volume de dados.

## Como funciona

**Organizador**

1. Cria uma conta com e-mail e senha. Para confirmar o e-mail, a página `/verificar` pede a senha da conta. Depois de 10 senhas erradas o link é invalidado e é preciso se cadastrar de novo.
2. Cria o evento (nome, data, valor sugerido, descrição e prazo de cadastro) e recebe um link público.
3. Acompanha os cadastros, remove quem desistiu e, se quiser, marca pares que não podem se tirar.
4. Faz o sorteio. Depois do sorteio, pode refazê-lo (todos recebem e-mail) ou reenviar os e-mails do sorteio.
5. Pode participar do próprio evento, usando o mesmo fluxo de nome e PIN dos outros.

**Participante**

1. Abre o link do evento e se cadastra com nome, e-mail e um PIN de 4 dígitos. Não há conta.
2. Monta uma lista de até 5 ideias de presente, com foto e link opcionais.
3. Depois do sorteio, entra com nome e PIN para ver quem tirou e a lista dessa pessoa.
4. Pode pedir a redefinição do PIN por e-mail ("Esqueci meu PIN"). Ver [Bloqueio de PIN](#bloqueio-de-pin-e-limites).

## Privacidade e limites

- O painel do organizador nunca mostra os pares. Ninguém vê o resultado de outra pessoa pela interface.
- **Limite honesto:** quem tem acesso ao arquivo do banco de dados (`app.db`) consegue ler os pares. Isso inclui quem administra o servidor ou tem acesso ao volume. O resultado não é criptografado contra quem tem acesso ao banco.
- O app é um sorteio entre amigos, não um cofre. Trate o servidor e os backups como dados pessoais: nome, e-mail, fotos e resultado.
- O sorteio exige pelo menos 3 participantes.
- Cada pessoa pode estar em no máximo **um** par excluído (ex.: um casal). Na prática, restrições exigem pelo menos 4 participantes, e cada pessoa que dá presente precisa manter ao menos 2 destinatários possíveis. Restrições que violem essas regras são recusadas com `exclusions_too_restrictive`.
- **Participantes falsos estreitam o palpite.** Se o organizador cria participantes fictícios, a chance de acertar quem uma pessoa tirou sobe. No pior caso aceito pelas regras acima, o melhor palpite do organizador acerta com chance de cerca de 0,50 com 4 participantes, cerca de 0,29 com 6 e cerca de 0,19 com 8 (contando todos os participantes do evento). Sem restrições, a chance é 1/(n-1).
- Quem tem acesso ao banco de dados (`app.db`) lê todos os pares, como descrito acima.
- Nomes com letras parecidas de outros alfabetos (ex.: cirílico) não são bloqueados como duplicados. Duas pessoas podem escolher nomes que parecem iguais.
- O cadastro de organizador não limita e-mails por destinatário. Só há o limite de 10 cadastros por minuto por IP.

## Requisitos

- Node.js 22 (versão fixada em `.nvmrc`). O `package.json` exige `>=22`.
- npm (vem com o Node).
- Para rodar com Docker: Docker com Compose.
- HTTPS em produção. Os cookies de sessão só são marcados como `Secure` quando `BASE_URL` começa com `https://`. Com `BASE_URL` em `http://`, o app funciona, mas os cookies de sessão trafegam em texto claro pela rede e podem ser interceptados. O app não recusa essa configuração: garantir `https://` em produção é responsabilidade de quem faz o deploy.

## Como subir o projeto (passo a passo)

Escolha um dos três caminhos.

### 1. Desenvolvimento local

```bash
nvm use                 # Node 22 (.nvmrc)
npm ci
cp .env.example .env    # em dev, SESSION_SECRET vazio gera um segredo aleatório
npm run dev             # API em http://localhost:3000 e web (Vite) com proxy para /api
```

Com `MAIL_PROVIDER=console` (padrão) os e-mails não são enviados: o conteúdo aparece no log do servidor. Testes: `npm test`. Verificação de tipos: `npm run typecheck`.

### 2. Docker Compose (mais simples para produção)

```bash
cp .env.example .env
# edite .env: SESSION_SECRET (openssl rand -hex 32), BASE_URL=https://seu-dominio, MAIL_* / SMTP_*
docker compose up -d --build
```

A porta fica só em `127.0.0.1:3000`; coloque um proxy reverso com HTTPS na frente. Em produção o `BASE_URL` precisa começar com `https://`.

### 3. Sem Docker (Node + systemd + nginx), inclusive em um subcaminho como `/sorteador`

```bash
npm ci
VITE_BASE_PATH=/sorteador/ npm run build     # use / se for publicar na raiz do domínio
npm prune --omit=dev
```

Variáveis de produção (arquivo `.env`, permissão `600`):

```
NODE_ENV=production
PORT=3000
BASE_URL=https://seu-dominio.com.br/sorteador   # sem barra final; inclui o subcaminho
DATA_DIR=/var/lib/sorteador
SESSION_SECRET=<openssl rand -hex 32>
TRUST_PROXY=1
MAIL_PROVIDER=smtp
MAIL_FROM=Sorteador <noreply@seu-dominio.com.br>
SMTP_HOST=...
SMTP_PORT=587
SMTP_USER=...
SMTP_PASS=...
```

Serviço systemd (`/etc/systemd/system/sorteador.service`):

```ini
[Service]
User=sorteador
WorkingDirectory=/opt/sorteador
EnvironmentFile=/opt/sorteador/.env
ExecStart=/usr/bin/node apps/api/dist/server.js
Restart=always
```

nginx (o prefixo é removido antes de chegar ao app e o cookie é limitado ao subcaminho):

```nginx
location = /sorteador { return 301 /sorteador/; }
location /sorteador/ {
    proxy_pass http://127.0.0.1:3000/;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_cookie_path / /sorteador/;
    client_max_body_size 8m;
}
```

Para publicar na raiz do domínio, use `VITE_BASE_PATH=/`, `BASE_URL` sem subcaminho e `location / { proxy_pass http://127.0.0.1:3000; ... }`.

## Variáveis de ambiente

Modelo em [`.env.example`](.env.example).

| Variável | Padrão | Descrição |
|---|---|---|
| `PORT` | `3000` | Porta HTTP do servidor. |
| `BASE_URL` | `http://localhost:3000` | URL pública do app. Usada nos links dos e-mails. Use `https://` em produção: só assim os cookies são `Secure`. |
| `DATA_DIR` | `./data` | Pasta com `app.db` e `uploads/`. No Docker é `/data`. |
| `SESSION_SECRET` | (vazio) | Segredo das sessões. Em produção, no mínimo 32 caracteres. São recusados: constantes públicas do código, valores de exemplo (contendo `change-me`, `replace`, `example`, `openssl`, `password`, `segredo` e similares) e segredos com menos de 8 caracteres distintos. Gere com `openssl rand -hex 32`. Em desenvolvimento, se vazio, um segredo aleatório é gerado a cada execução. |
| `TRUST_PROXY` | `false` | Confiança no proxy reverso. Aceita `false`, um número de saltos (ex.: `1`) ou uma lista de IPs/CIDRs separados por vírgula. Nunca `true`. Ver [HTTPS e proxy reverso](#https-e-proxy-reverso). |
| `MAIL_PROVIDER` | `console` | `resend`, `smtp` ou `console`. `console` apenas registra o e-mail no log, sem enviar. |
| `MAIL_FROM` | `Sorteador <no-reply@example.com>` | Remetente dos e-mails. Use um domínio com SPF/DKIM configurados no provedor. |
| `RESEND_API_KEY` | (vazio) | Chave da API do Resend. Obrigatória se `MAIL_PROVIDER=resend`. |
| `SMTP_HOST` | (vazio) | Servidor SMTP. Obrigatório se `MAIL_PROVIDER=smtp`. |
| `SMTP_PORT` | `587` | Porta SMTP. |
| `SMTP_USER` | (vazio) | Usuário SMTP. |
| `SMTP_PASS` | (vazio) | Senha SMTP. |
| `SMTP_SECURE` | `false` | `true` para TLS direto na conexão (geralmente porta 465). |

## Rodar com Docker Compose

1. Crie o arquivo `.env` a partir do modelo e preencha os valores:

   ```bash
   cp .env.example .env
   ```

2. Gere o `SESSION_SECRET` (com pelo menos 32 caracteres) e cole no `.env`:

   ```bash
   openssl rand -hex 32
   ```

3. Suba o container:

   ```bash
   docker compose up -d --build
   ```

4. Acesse `http://localhost:3000`.

A porta é publicada somente em `127.0.0.1:3000`. Para acesso pela internet, coloque um proxy reverso com HTTPS na frente (ver abaixo). Não exponha a porta diretamente.

Os dados ficam no volume nomeado `sorteador-data`, montado em `/data` dentro do container. Ele sobrevive a reinícios e recriações do container. Para ver o volume:

```bash
docker volume ls
```

Por padrão o Compose prefixa o nome com o nome do diretório do projeto (ex.: `app-sorteio_sorteador-data`).

### HTTPS e proxy reverso

Em produção, coloque um proxy reverso com HTTPS na frente do app. Exemplo com Caddy, que obtém o certificado automaticamente:

```
seu-dominio.exemplo {
    reverse_proxy localhost:3000
}
```

Com um proxy na frente, defina `TRUST_PROXY` para que o app use o `X-Forwarded-For` como IP do cliente nos limites de requisição:

- Um número (ex.: `1`) é seguro somente se a porta do app for alcançável apenas pelo proxy. Caso contrário, qualquer cliente pode forjar o cabeçalho.
- Prefira IPs ou CIDRs específicos dos proxies (ex.: `172.16.0.0/12`).
- CIDRs abrangentes são recusados na inicialização: `/0` a `/7` em IPv4 (e `/0` a `/15` em IPv6), além de endereços não especificados como `0.0.0.0` e `::`.
- Nunca use `true`.

## Backup e restauração

O banco é SQLite em modo WAL. **Nunca copie o `app.db` enquanto o app está rodando.** Pare o container antes de copiar, para que o banco seja fechado e os arquivos `-wal` e `-shm` sejam consolidados.

Backup (com o container parado):

```bash
docker compose stop app
docker run --rm \
  -v app-sorteio_sorteador-data:/data:ro \
  -v "$PWD":/backup \
  node:22-bookworm-slim \
  tar czf /backup/sorteador-data-backup.tgz -C /data .
docker compose start app
```

Restauração (com o container parado, substitui o conteúdo atual do volume):

```bash
docker compose stop app
docker run --rm \
  -v app-sorteio_sorteador-data:/data \
  -v "$PWD":/backup \
  node:22-bookworm-slim \
  sh -c 'rm -rf /data/* && tar xzf /backup/sorteador-data-backup.tgz -C /data'
docker compose start app
```

Ajuste `app-sorteio_sorteador-data` se o nome do volume for diferente (veja com `docker volume ls`).

## Retenção de dados

Todos os dados de um evento (participantes, e-mails, ideias, fotos e sorteio) são apagados **30 dias após a data do evento**. Uma rotina de limpeza roda ao iniciar o app e depois a cada 24 horas. Ela é idempotente e não apaga eventos mais recentes.

## Bloqueio de PIN e limites

**PIN de participante:** cada erro conta. Após 5 erros seguidos, o participante fica bloqueado. A duração cresce a cada novo bloqueio: 15 minutos, depois 1 hora, 6 horas e 24 horas (teto). Ao travar, o participante recebe um e-mail. Durante o bloqueio, o login é recusado (mesmo com o PIN correto), e ele pode usar "Esqueci meu PIN". O contador zera com um login correto ou com a redefinição do PIN. Redefinir o PIN também encerra as sessões antigas.

**Outros limites:**

| Ação | Limite |
|---|---|
| Refazer o sorteio | 5 por dia, por evento |
| Reenviar e-mails do sorteio | 3 por hora, por evento; 2 requisições por minuto, por IP |
| Redefinição de PIN pelo organizador | 3 por hora, por participante |
| E-mails de "esqueci a senha" ou "esqueci o PIN" | 3 por hora, por destinatário (acima disso, o e-mail não é enviado, mas a resposta é a mesma) |

Os contadores ficam em memória e **zeram ao reiniciar o servidor**. Um reinício libera novamente os limites de ação (refazer, reenviar e redefinir), mas não altera os bloqueios de PIN, que ficam gravados no banco.

## Regras de prazo de cadastro

- O prazo de cadastro deve ser no máximo **5 dias antes** da data do evento.
- O cadastro fecha às **23h59 (horário de Brasília, UTC-3)** do dia limite. Cadastros depois desse horário são recusados.
- Depois do sorteio, novos cadastros também são recusados.

## Desenvolvimento

1. Instale as dependências na raiz (com Node 22 ativo):

   ```bash
   npm install
   ```

2. Rode a API e a interface em modo de desenvolvimento:

   ```bash
   npm run dev
   ```

   A API escuta na porta `3000` e o Vite (interface) serve em seu endereço padrão, que faz proxy de `/api` para a API.

   O app não lê o arquivo `.env` fora do Docker. Exporte as variáveis necessárias no shell antes de rodar (ex.: `export SESSION_SECRET=...`). Sem `SESSION_SECRET`, em desenvolvimento o app gera um segredo temporário por processo. Não faça `source` do `.env` no shell: `MAIL_FROM` tem espaços e `<>`, que o shell interpreta.

3. Scripts da raiz:

   | Comando | O que faz |
   |---|---|
   | `npm run dev` | Compila `@amigo/shared` e sobe API e web em modo de desenvolvimento. |
   | `npm run build` | Compila `@amigo/shared`, gera o build da web e compila a API. |
   | `npm test` | Roda os testes unitários e de integração (Vitest). |
   | `npm run typecheck` | Verifica os tipos de `shared`, `api` e `web`. |
   | `npm run e2e` | Faz o build e roda os testes end-to-end (Playwright). |

### Testes end-to-end

Os testes E2E usam Playwright e precisam do Chromium instalado uma vez:

```bash
npx playwright install chromium
```

Depois rode:

```bash
npm run e2e
```

O harness de E2E sobe o servidor em `127.0.0.1`, na porta definida por `E2E_PORT` (padrão `4173`). Defina outra porta se a padrão estiver ocupada.

## Estrutura do projeto

```
apps/
  api/        API Fastify (rotas, módulos de domínio, banco, e-mail, limpeza)
  web/        Interface React + Vite
packages/
  shared/     Tipos, schemas e constantes compartilhados entre API e web
e2e/          Testes end-to-end com Playwright e harness de servidor
docs/         Documentação do produto (PRD)
Dockerfile              Build multi-stage; imagem final roda apps/api/dist/server.js
docker-compose.yml      Serviço único com volume nomeado em /data
.env.example            Modelo das variáveis de ambiente
```

## Limites adicionais de abuso

- Máximo de 100 participantes por evento.
- No máximo 10 e-mails por destinatário por hora (todos os eventos e modelos); o excedente é descartado e registrado no log.
- Até 3 e-mails de confirmação pendentes por organizador; 50 logins errados por hora por e-mail de organizador (além do limite por IP).
- Sair (logout) invalida o cookie no servidor.
