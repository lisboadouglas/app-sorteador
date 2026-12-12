# PRD: App de Sorteador

> Estado: rascunho. Publicado como arquivo porque o projeto não tem issue tracker. Rótulo pretendido: `ready-for-agent`.

## Problem Statement

Quem organiza um amigo oculto entre amigos, família ou colegas precisa juntar nomes, sortear sem que ninguém tire a si mesmo ou o par que não pode (casais), avisar cada pessoa em segredo e ainda coletar ideias de presente. Hoje isso é feito em papelzinho, planilha ou apps cheios de anúncios, e é comum o organizador saber o resultado de todos, alguém perder o resultado, ou o presente sair errado por falta de sugestão.

## Solution

Um app web em português, pensado para celular. O organizador cria uma conta, cria o evento (data, valor sugerido, descrição, prazo de cadastro) e compartilha um link. Cada participante se cadastra pelo link com nome, e-mail e um PIN de 4 dígitos, e monta uma lista com até 5 ideias de presente, com foto e link da loja. No prazo, o organizador faz o sorteio, que é único e respeita as restrições de pares. Todos recebem um e-mail, entram com nome e PIN e veem quem tiraram e as sugestões dessa pessoa. Ninguém, nem o organizador, vê os pares dos outros. Os dados somem 30 dias depois do evento.

## User Stories

**Organizador**
1. Como organizador, quero criar uma conta com e-mail e senha, para gerenciar meus eventos.
2. Como organizador, quero confirmar meu e-mail, para provar que a conta é minha.
3. Como organizador, quero redefinir minha senha por e-mail, para recuperar o acesso se esquecer.
4. Como organizador, quero criar um evento com nome, data, valor sugerido e descrição, para que todos saibam as regras.
5. Como organizador, quero definir um prazo de cadastro até 5 dias antes do evento, para sobrar tempo de sortear e comprar.
6. Como organizador, quero receber um link público do evento, para compartilhar no grupo de WhatsApp.
7. Como organizador, quero participar do meu próprio evento, para também ganhar e dar presente.
8. Como organizador, quero ver quem já se cadastrou, para cobrar quem falta.
9. Como organizador, quero remover um participante antes do sorteio, para tirar quem desistiu.
10. Como organizador, quero marcar pares que não podem se tirar, para que casais não se sorteiem.
11. Como organizador, quero ser avisado quando as restrições tornam o sorteio impossível, para ajustá-las.
12. Como organizador, quero disparar o sorteio com um clique, para não precisar fazer à mão.
13. Como organizador, quero que o sorteio fique travado depois de feito, para que ninguém refaça escondido.
14. Como organizador, quero refazer o sorteio se alguém desistir, avisando todos, para o evento continuar.
15. Como organizador, quero ver quem já viu o resultado, sem ver os pares, para saber se todos entenderam.
16. Como organizador, quero redefinir o PIN de um participante sem ver o resultado dele, para ajudar quem esqueceu.
17. Como organizador, quero editar nome, descrição e valor do evento antes do sorteio, para corrigir erros.
18. Como organizador, quero ver todos os meus eventos, para acompanhá-los num lugar só.

**Participante**
19. Como participante, quero abrir o link e ver nome, data, valor e descrição do evento, para decidir se entro.
20. Como participante, quero me cadastrar com nome, e-mail e PIN de 4 dígitos, para entrar sem criar conta.
21. Como participante, quero ser avisado se meu nome já foi usado no evento, para escolher outro.
22. Como participante, quero cadastrar até 5 ideias de presente, para facilitar a vida de quem me tirou.
23. Como participante, quero anexar foto de referência e o link da loja em cada ideia, para o amigo achar o item certo.
24. Como participante, quero editar e remover minhas ideias a qualquer momento, inclusive depois do sorteio, para manter a lista atual.
25. Como participante, quero ver meu amigo oculto depois do sorteio, entrando com nome e PIN, para saber para quem comprar.
26. Como participante, quero ver as ideias e fotos do meu amigo oculto, para escolher o presente.
27. Como participante, quero receber um e-mail quando o sorteio sair, para saber a hora de voltar ao app.
28. Como participante, quero receber um e-mail se o sorteio for refeito, para saber que meu resultado mudou.
29. Como participante, quero redefinir meu PIN por e-mail, para não depender do organizador.
30. Como participante, quero ser bloqueado temporariamente depois de vários PINs errados, para que ninguém descubra meu resultado.
31. Como participante, quero que ninguém veja meu resultado, nem o organizador, para a brincadeira ter graça.
32. Como participante, quero que o app funcione bem no celular, para usar pelo WhatsApp.

**Sistema e privacidade**
33. Como participante, quero que minhas fotos e e-mail sejam apagados 30 dias depois do evento, para não ficarem guardados para sempre.
34. Como organizador, quero que o link público deixe de aceitar cadastros após o prazo, para o sorteio não ficar bagunçado.
35. Como participante, quero que só quem me tirou veja minhas ideias, depois do sorteio, para minha lista não ficar pública.
36. Como mantenedor do app, quero fazer backup copiando um único volume, para recuperar tudo com facilidade.
37. Como mantenedor, quero rodar tudo num único container Docker, para hospedar em qualquer lugar.

## Implementation Decisions

- **Stack**: Fastify + TypeScript (API), React + Vite (front), SQLite (better-sqlite3), fotos em disco. Um container, um volume (`/data`). Hospedagem em aberto.
- **Módulos**
  - *Sorteio* (módulo profundo e puro): recebe participantes, restrições e uma fonte de aleatoriedade. Devolve uma permutação válida ou erro de inviabilidade. Verifica viabilidade antes de sortear.
  - *Identidade*: sessões do organizador (e-mail/senha, verificação, redefinição) e do participante (nome + PIN), bloqueio por tentativas, tokens de uso único com hash.
  - *Eventos*: regras de datas, prazo, travamento, restrições, remoção e refazer sorteio.
  - *Lista de presentes*: itens (máx. 5), validação de link, pipeline de imagem (magic bytes, limite de 5 MB, reprocessar para WebP, remover EXIF).
  - *Autorização*: decisão central de "quem pode ver o quê" (participante só vê o próprio amigo e a si; organizador nunca vê pares).
  - *E-mail*: interface `Mailer` com Resend/SMTP e implementação em memória para testes. Seis tipos de mensagem (verificação, senha, PIN, sorteio feito, sorteio refeito, convite opcional).
  - *Limpeza*: job diário, idempotente, apaga eventos e fotos 30 dias após a data.
- **Regras**: prazo de cadastro ≤ data do evento − 5 dias. Nome único por evento (sem diferenciar maiúsculas). Mínimo de 3 participantes. PIN com argon2id. Bloqueio de PIN após 5 erros com escalonamento (15 min, 1 h, 6 h, 24 h no teto), zerado por login correto ou redefinição de PIN, com e-mail ao travar; mais limite por IP. Restrições: no máximo um par excluído por pessoa; na prática, exclusões exigem pelo menos 4 participantes, e cada doador mantém ao menos 2 destinatários possíveis. Fotos servidas só por rota autenticada.
- **Dados**: organizadores, eventos, participantes, itens, restrições, atribuições (com versão do sorteio) e tokens. Chaves estrangeiras em cascata para a limpeza ser uma única exclusão.
- **Privacidade**: o painel do organizador não expõe pares. O organizador-participante usa o mesmo fluxo de nome + PIN que os outros.

## Testing Decisions

- Um bom teste verifica comportamento externo (respostas da API, e-mails enviados, estado visível ao usuário), não a estrutura interna.
- **Sorteio**: testes de propriedade (sem pontos fixos, restrições respeitadas, inviável detectado) com muitas sementes.
- **Autorização**: teste por endpoint, garantindo que um participante não lê dados de quem não é o amigo dele, e que o organizador nunca recebe pares.
- **Identidade**: bloqueio por tentativas, expiração e uso único de tokens.
- **Lista de presentes**: limites de itens, tipos e tamanhos de upload.
- **Limpeza**: eventos antigos somem com seus arquivos, eventos recentes ficam.
- **E-mail**: com o `Mailer` em memória, conferir destinatário e conteúdo.
- **E2E (Playwright)**: criar evento, cadastrar participantes, sortear, ver resultado.
- Não há código anterior neste repositório, então não existe arte prévia para seguir.

## Out of Scope

- Login social, múltiplos organizadores por evento, chat entre participantes.
- Criptografia do resultado contra quem tem acesso ao banco.
- Pagamentos, lista de compras compartilhada, integração com lojas.
- Aplicativo nativo, notificações push, outros idiomas.
- Escalar para vários servidores.

## Further Notes

- Definir o provedor de e-mail e o domínio de envio (SPF/DKIM) antes de ir para produção.
- HTTPS é obrigatório por causa dos cookies de sessão.
- Dados pessoais guardados: nome, e-mail, fotos. Todos são apagados 30 dias após o evento.
