# Passagem de turno da Sintonia

Duas IAs (contas diferentes) trabalham aqui em revezamento: quando acaba o crédito de uma, a outra continua.
Este arquivo é o caderno de passagem. **Quem chega lê primeiro; quem sai escreve por último.**

## Como trocar de turno
**Ao começar:**
1. Leia `CLAUDE.md` (regras) e este arquivo inteiro.
2. `git fetch` e parta da branch indicada em "Onde parei" (ou da `producao`).
3. Confira o servidor antes de publicar qualquer coisa (passo 3 do `CLAUDE.md`).

**Ao parar (crédito acabando, fim do dia, troca de IA):**
1. Faça commit e push de **tudo** (nada só no seu computador nem só no servidor).
2. Atualize a seção "Onde parei" abaixo: branch, o que ficou pronto, o que falta, o que está no ar.

- **02/01/2027, página da Apple (branch `lojas-sintonia`, NADA enviado):** ficha da Sintonia CRM preenchida em rascunho na App Store Connect: textos, 6 telas, preço grátis, só Brasil, privacidade e contato do Vinícius. O que ficou em branco é declaração do dono; lista em `aplicativos/loja/APP-STORE-CONNECT.md` (início). Antes de enviar: versão com demonstração no servidor, conta de teste, vídeo num iPhone e o "pode enviar".
- **31/12, aplicativos nas lojas (branch `lojas-sintonia`, NÃO publicado):** o dono decidiu: por enquanto **só a equipe da Império** usa, no iPhone e no Android. Apple: distribuição por link (não listada). Android: teste interno do Google (até 100 pessoas, por e-mail do Google e link). Passo a passo em `aplicativos/loja/PLAY-CONSOLE.md` (parte 0) e `APP-STORE-CONNECT.md` (parte 7); textos do pedido à Apple e para a equipe em `FICHA.md`. Falta para o Android: lista de e-mails, o .aab (com o dono), criar o app no Play Console e pôr o SHA-256 do Google em `public/assetlinks.json`.
- **30/12, aplicativos nas lojas (branch `lojas-sintonia`, NÃO publicado):** testado com os pacotes instalados (2.436 testes com banco, e o pacote de produção rodando com a demonstração, fora do servidor). Novo: bloquear e denunciar contato (`/api/conversas/bloquear` e `/denunciar`, por pessoa, sem migração), denunciar mensagem da equipe, consentimento em toda tela de IA, conta de teste de atendente, demonstração criada pelo próprio app (`src/demo/ambiente.ts`; a receita passava de 8192 letras). Ficha da Apple criada. Falta: e-mail de suporte, ok para publicar com a demonstração depois de 1º/01.
- **29/12, aplicativos nas lojas (branch `lojas-sintonia`, NÃO publicado no servidor):** o dono pediu para começar já nas duas lojas. Pronto no código, falta testar com os pacotes instalados: empresa de demonstração separada para quem revisa (`DEMO_LOJAS=1`), "Concordo" antes da IA e "Denunciar" nas respostas, WhatsApp por QR Code escondido só dentro do app, compilação do iPhone igual à do Espaço Rainha (segredos com os mesmos nomes) e respostas da App Store em `aplicativos/loja/APP-STORE-CONNECT.md`. Não publicar no servidor antes do ok dele: a estreia é 1º/01.
- **27/12 (no ar 4dd2b9b):** dono pediu "Apague": conversas dos 3 chips antigos apagadas (912; ver no-ar.txt). Quer começar a usar a Sintonia pela API oficial em **1º de janeiro**. Falta: modelos aprovados e cartão na Meta, fotos do número oficial em "Baixar sozinho", robô do Kommo desligado na hora da troca, "Usar este número" (um número primeiro), KVM 4 (esperando ok). Capa da Play Store: esperando ele escolher 1, 2 ou 3.
- **23/12, Claude Max — decisões do dono (valem daqui em diante):**
  - Os chips são **gerais**: 2 números oficiais atendem as duas lojas (não existe mais "ligar Sumaré / ligar Norte"). Pode virar um chip só para tudo; Feira de Santana terá o dela. O terceiro (Primeira Experiência) fica **fora**. O Kommo vai ser **cancelado** (antes: exportar contatos e desligar o robô de cada número).
  - Lançamento em **janeiro**, com aplicativo na **Play Store e na App Store**. Agendar direto no Trinks pela Sintonia.
  - Feito: Conexões › WhatsApp oficial é por número ("Usar este número", "+ Outro número oficial"), sem pedir loja; oficial geral assume conversa antiga de qualquer loja; chip solto por QR Code convive com os oficiais (`test/chips-gerais.test.ts`).
- **23/12 noite, Claude Max — Play Store:** capa 1024x500 e respostas de cada tela em `aplicativos/loja/PLAY-CONSOLE.md`. O dono vai criar o app como rascunho. Trava antes da revisão: empresa de demonstração separada (até a conta mais limitada vê conversas reais sem responsável) e SHA-256 do Google em `public/assetlinks.json`.
- **23/12 noite, Claude Max — pronto, NÃO publicado:** o token do Instagram (login do Instagram, 60 dias) se renova sozinho (`src/conexoes/token-instagram.ts`). O app de iPhone compilou na nuvem (Mac Intel; os Macs novos estão sem vaga). Menu enxuto: imagem mostrada ao dono (57 → 40 opções), **esperando o ok; nada mudou no código do menu**. O dono vai colar os tokens do WhatsApp oficial e do Instagram SEM pôr em uso: o Kommo continua.
- **23/12 17:19, Claude Max — PUBLICADO 99dad6b** (chips gerais, aplicativos, tour uma vez, tarefas na Agenda, 6 correções da auditoria). Migração 830 aplicada; WhatsApp segue desconectado; mensagens automáticas pausadas; Trinks no limite.
  - **O servidor travou das 16:30 às 17:07** (CPU 100%, memória cheia, disco +17 GB) com muitas publicações de outros projetos no mesmo VPS; foi reiniciado às 17:07. Antes de publicar, confira se ninguém mais está publicando nele. O hash do pacote muda com o `umask` (use 022 para gerar pacote e receita).
- **23/12, Claude Max — aplicativos (leia `aplicativos/LEIA.md`):** Android pronto e compilado (.aab assinado; a chave de envio está só com o dono, nunca no repositório); iPhone em Swift, compila no GitHub Actions. Avisos do iPhone por APNs (Conexões › Avisos no iPhone). Sair da conta agora desliga os avisos do aparelho. Ficha, respostas de privacidade e telas em `aplicativos/loja/`.
  - Falta para enviar: conta Apple Developer, empresa de demonstração **separada** para o revisor (hoje ele veria clientes de verdade), teste em aparelho de verdade, repositório privado.
- **23/12, Claude Max — pronto na branch claude/paginas-vendas-login, NÃO publicado (falta o ok do dono):**
  - Menu: Pipelines abaixo do Dashboard; Atendimento com Rodízio de leads, Prazo de resposta e Envios agendados; Agenda com Agenda, Rotina, Tarefas e Agendamento online. Tarefas aparecem na Agenda. Endereço antigo `/distribuicao-e-prazos` continua valendo.
  - Entrada: tour convida uma vez só por pessoa (migração 830, `tourVisto`); tela de carregando com barra e pedidos em grupos de 4; foto de perfil virou barrinha que se fecha para sempre (`avisoFotoFechado`), ninguém fica travado.
  - Auditoria (6 erros): horário cancelado/falta não segura em Agendado; movido à mão vale até ter novidade; situação de agendamento velho não tira da etapa; sem leitura da agenda depois do horário não vira Finalizado; "Qual WhatsApp cada loja usa" voltou (Conexões › WhatsApp oficial) e só deixa escolher Oficial com a loja conectada; relatórios e avisos por WhatsApp pausados de verdade; scripts só quem tem Automações muda.
  - Falta do dono: ok para publicar; menu mais enxuto (proposta na conversa); modelo da Agenda como a do Trinks; proposta da Rotina.
- **23/12, Claude Max — mensalidade pela Kiwify:** produto Sintonia criado (links, preços e cuidados em docs/PLANOS.md; artes em docs/kiwify). Nada publicado no servidor. Foto e banners já no ar. Falta: e-mail de suporte e a liberação automática do acesso.
- **22/12, 13h54 (Bahia), Claude Max — no ar o b72d8f6:** auditoria do disparo automático + conexões (receita sem e-mails, ver deploy/no-ar.txt). auditoria do disparo automático + conexões.
  - **Disparo:** botão "Parar envios automáticos" (Transmissões; `enviosParados` em Conexões); limite oficial = pessoas em 24 h somando todos os números e os modelos das automações (padrão 250); erros da Meta separados (ritmo/pessoa/modelo/conta, `classeDoErroMeta`); conversa do chip antigo sai pelo número oficial da mesma loja; "parada na etapa"/"sem resposta" só valem para quem completa o prazo depois de ligar (migração 820); modelo desconhecido ou pausado não envia; equipe fora do público; mais frases de saída.
  - **Conexões:** "Testar" do WhatsApp oficial, Instagram e Messenger também liga os avisos (`subscribed_apps`) e confere se o número é da conta. Antes, no cadastro manual, as mensagens não chegariam.
  - **IDs oficiais (a Meta separa "conta do WhatsApp" de "conta de mensagens"; vale a segunda):** Sumaré 9975-4595 → WABA 1423830099434110, número 921742454363976. Norte 9207-7816 → WABA 1577690507413646, número 1240827589116484. Primeira Experiência 9946-4595 → WABA 1079053331541298, número 1358006490730371 (sem cartão). Os WABA passados antes estavam errados.
  - **Site:** repositório `site-imperio-progressivas`, branch `claude/leads-na-sintonia`: formulário com telefone vira lead (selo Site). Falta criar a chave em Integrações e pôr `SINTONIA_CHAVE` no servidor do site. Publicar a Sintonia antes.
  - **Ainda não feito:** `enviarAvulso` (relatórios da equipe) não sai por número oficial fora das 24 h; bot, NPS, radar e agendamento online sem modelo próprio.
  - No mesmo branch, 531a7ea desligou o Pós-venda ao subir (7 automações; ok do dono em 22/12).
  - `test/agendas.test.ts` ("as ferramentas da IA usam o sistema da unidade") falha pela data de hoje, já antes destas mudanças.
- **21/11 22:32 UTC — no ar o e9227f7:** botão ao lado da câmera abre "Respostas e fluxos" (abas; Fluxos mostra "Criar fluxo" mesmo sem nenhum).
- **21/11 22:24 UTC — no ar o eea23f8:** menu lateral mostra "Modo claro" com sol quando está escuro (e "Modo noturno" com lua no claro).
- **21/11 22:12 UTC — no ar o cdea070:** Sair (public/telas/sair.js, window.SintoniaSair e window.SintoniaPresencaEu) e foto de quem atende no modelo 2. Barra do topo: aguardando o dono escolher em https://claude.ai/artifact/R7Q9rzVpwDj6HxmHx1huxU
- **21/11 21:57 UTC — no ar o f5a4bb5:** sugestão da IA como balão fantasma (public/telas/balao-fantasma.js). Falta: página de vendas (cena Copiloto) ainda fala da faixa antiga. Em andamento: claude/foto-atende.
- **21/11 21:52 UTC — no ar o 12ac647:** Serena super (src/serena/ler.ts, mudar.ts, internet.ts; Pensar mais) e nome da Serena no meio do topo. Conferir com a chave real: uma pesquisa na internet e um Pensar mais.
- **21/11 21:40 UTC — no ar o ea13631:** etapa fixa "Entrada de leads" (migração 720) e caixa de automações por etapa (public/telas/etapa-acoes.js). Em andamento: claude/foto-atende (foto 18px modelo 2), claude/balao-fantasma (sugestão da IA como balão tracejado), serena-super. Modelos da barra do topo só com ícones aguardando escolha: https://claude.ai/artifact/R7Q9rzVpwDj6HxmHx1huxU
- **21/11 21:26 UTC — no ar o 112adc2:** topo da conversa como o WhatsApp Web (public/telas/topo-conversa.js: Vídeo, Ligar, Agendar, Pesquisar em todas as mensagens via /api/conversas/:id/busca, ⋯ com ficha, radar, IA, atribuir, etapa, tarefa, favorito, silenciar, arquivar, papel de parede, exportar .txt via /api/conversas/:id/exportar, finalizar, fechar). Ocultar dados só em Conta › Privacidade. Juntada claude/brilho-cortado. Ainda rodando: etapa-entrada (720) e serena-super.
- **21/11 20:55 UTC — no ar o 0c1929c:** olho (ocultar dados) no topo da conversa. Modelos da estética dos 4 botões aguardando escolha do dono: https://claude.ai/artifact/K2i22HwLQdqQKJj1YwHSiW
- **20/11 20:25 UTC — no ar o ff41414:** gestos nas Conversas (arrastar/segurar, como o WhatsApp iOS). Antes disso: Foco do pipeline em baralho e pipeline mais sóbrio.
- **20/11 16:40 UTC — no ar o ab191f6:** juntadas pipeline-celular, respostas-fluxos, whatsapp-estavel e nps-posvenda. Falta: chat da equipe + grupos, tirar Norte/Sumaré fixos, segurança do servidor (aguarda ok), barra de baixo encolher.
- **20/11 16:10 UTC — no ar o 1d19ca6:** juntadas as branches claude/atualizando, claude/serena-acoes, claude/radar e claude/rotina. Em andamento (pararam no limite de uso, retomar): wt-whatsapp-estavel, wt-pipeline-celular, wt-respostas-fluxos, wt-nps-posvenda.
- **20/11 15:40 UTC — no ar o 1a5d78f:** Agendamento online nativo (src/reunioes/reunioes.ts; o Cal.com não foi instalado: VPS já usa 6,3 de 8 GB) e Scripts de venda.
- **20/11 15:25 UTC — no ar o 690711b:** WhatsApp: LID (remoteJidAlt), histórico ao conectar via webhook MESSAGES_SET (a Evolution do Rainha não guarda histórico: SAVE_DATA.HISTORIC desligado), `Sintonia.importarHistorico` sem IA/avisos. Grupos ainda são ignorados (pedido: aba Equipe com chat interno + grupos).
- **20/11 14:56 UTC — no ar o 032a359:** menu reorganizado pelo dono e Dashboard do computador no modelo 3. Próximo: fluxos nas Respostas rápidas e o pipeline "Junção" no app (ver docs/PEDIDOS.md).
- **20/11 13:45 UTC — no ar o 805f6df:** menu lateral do computador nas categorias da cascata. Lista de pedidos do dono em `docs/PEDIDOS.md`.
- **20/11 13:22 UTC — no ar o 17840f5:** `window.SintoniaBotaoTema()` e `window.SintoniaTopoGrupo()` (app.html) põem lua/sol
  (e o sino) no topo de todas as telas do celular. Curva do Dashboard no celular suavizada só no desenho (`sr.banco`).
- **20/11 13:14 UTC — no ar o 2c191a9:** Dashboard do celular voltou ao modelo 3 escolhido (banco). Em `painel.js`, `blocoHeroi`
  usa `.pn-banco` quando `!s.largo && !s.editando`; `curva` com `sr.banco` tira eixos, média, legenda e o balão de vazio.
- **20/11 12:54 UTC — no ar o commit 44d749b** (branch `claude/paginas-vendas-login`, levado para `producao`).
  Configurações em sanfona (categorias estilo Kommo; Minha conta pela foto). WhatsApp: lista de canais em linhas e
  conexão em 3 etapas (autorizar › número › código, ou QR Code). Código de pareamento: a Evolution v2.3.7 ignora o número
  se a instância já está "connecting", por isso `conectar(..., numero)` apaga e recria a instância com `number` e espera o
  `pairingCode`; rota GET `/api/conexoes/whatsapp/canais/:id/codigo` devolve o código em vigor.
  Falta: menu lateral do computador nas mesmas categorias da sanfona.
3. Commit e push deste arquivo.

**Regra de ouro:** só uma IA trabalha por vez. Se as duas estiverem ligadas, uma espera.

## Como publicar (igual para as duas)
O jeito de publicar está descrito no topo de `scripts/gerar-deploy.mjs`: ele gera a receita (docker-compose)
com o código empacotado; a receita sobe no projeto Docker `sintonia` da VPS 1969277 (Hostinger).
- Senhas e chaves nunca vão para o GitHub. A senha do banco que já está em uso pode ser lida da receita
  que está no ar (Hostinger › projeto `sintonia`) — **reaproveite a mesma**, nunca gere outra.
- Depois de publicar, atualize `deploy/no-ar.txt`.
- Antes de cada publicação grande, rode o teste de carga: `node scripts/carga.mjs` (Postgres local; ~1 min; sai com erro se perder mensagem ou ficar lento — opções e limites no topo do arquivo).

## Onde parei
- 05/12 17:10 UTC: no ar 59265ec. Dono: "pare de ficar disparando mensagem". MENSAGENS_AUTOMATICAS_PAUSADAS=true em src/index.ts: sem teste de chip (chip→chip), sem aviso de chip por WhatsApp, sem relatório 12h/18h/23h nem aviso da Serena ao 7290. Sininho continua. Só religar quando o dono pedir. Conferência agendada do Trinks cancelada. Relatório diário (relatorio-dia, destinos em Conexões) NÃO foi mexido.
- 04/12 20:25 UTC: no ar e016820. Agendamento externo que já existia: horário remarcado no Trinks atualiza `inicio` (e `em` do importado); quem marcou + situação + horário num envio só. Dezembro (20:11 UTC): contagem 970 (válidos 884); a ponte tem 1113 idExterno distintos em dezembro contra 967 do último reenvio: perguntado à ponte de onde vêm os ~146 a mais.
- 04/12 20:20 UTC: no ar 320ecba. Rota /api/v1/agendamentos/externos aceita `idCliente` (id da cliente no Trinks) no lugar do telefone; "repetido" grava `repeteDe` e leva a situação ao agendamento que conta; rotina única "conferir-agendamentos-dezembro-2026-12-04" registra números de dezembro (ver registro "Conferência dos agendamentos de dezembro").

- 04/12 12:20 UTC: no ar 3867762. Bug mandado pela Tássia: "Crie sua senha" dizia que a provisória não confere (e travou 15 min). Agora a troca obrigatória não pede a provisória (a sessão já prova quem é); pede a nova 2x. Não deu para saber qual digitação estava errada (não registramos senhas).
- 03/12 18:16 UTC: no ar 5d353af. Dono: "se desconectar tem que avisar; não tá vendo". Avisos de chip agora vão por WhatsApp (contato final 7290, por outro chip) além do sino. Chip calado 1 h na loja recebe teste de outro chip (TESTE_CHIP em whatsapp-saude; o webhook e o histórico descartam). Perguntar à Evolution (/chat/whatsappNumbers) NÃO serve: responde da memória em 12 ms com o chip morto. 18:25 UTC: teste confirmou que o 7816 não recebe; aviso enviado. Falta o dono ler o QR do 7816.
- 03/12 17:57 UTC: no ar 9c3b4d4. Caso Michele (chip 7816 = sintonia-chpd8g9): conferência mostrou que as mensagens dela de 02/12 14:40–15:00 (Bahia) só chegaram em 03/12 10:43 e 14:35; as de 03/12 11:09 não chegaram; respostas da loja pelo celular também não. A Evolution não guarda mensagens (findMessages total 0 nos 3 chips), então "Resgatar" não recupera. Fila da Sintonia limpa (nada preso). Entrou alarme de atraso. Pedi ao dono para reconectar o 7816 (QR Code).
- 03/12 11:00 UTC: no ar 2027ae2. Dono: "a IA precisa consultar se a cliente tem agendamento futuro, última visita, pelo número ou nome". src/ai/cliente-conhecida.ts: busca o cadastro em todas as unidades (vínculo → base → Trinks), junta o histórico, usa o horário registrado na Sintonia (eventos, recepção/ponte) e o nome do perfil quando o número não acha (antes só com erro). Serena segue PAUSADA pelo dono.
- 03/12 10:30 UTC: no ar 8061abd. Tássia reclamou: Serena bagunçando agendamento (marcava cliente já marcada). Agora agendar confere todas as unidades (agendamentosEmTodas) e recusa se a etapa é Agendado/Confirmação sem ja_conferiu; consultar_horarios avisa; regra "Cliente já agendada". Serena está PAUSADA pelo dono. Falha antiga em test/agendas.test.ts (preço da progressiva escondido desde 02/12) — não é desta mudança.
- 03/12 02:45 UTC: no ar cd29292. Prévias da agenda agora entram na conversa do Vinícius na Sintonia (equipeEnviou como "Sintonia"); aviso da Serena reenviado lá (rotina previa-aviso-serena:v2).
- 03/12 02:20 UTC: no ar 98f57fd. Dono: relatório no grupo saiu errado. Agora AGENDA_NO_GRUPO=false (src/index.ts): aviso da Serena e relatórios 12h/18h/23h vão só para o contato do Vinícius (final 7290). Os 4 modelos foram mandados a ele (rotina previa-modelos-agenda:v1). Esperando as correções; só ligar o grupo (AGENDA_NO_GRUPO=true) com o ok dele.
- 03/12 02:20 UTC: no ar fcf45b5. Tour guiado (public/telas/tour.js, 16 passos). Convite no 1º acesso e a cada 7 dias (guardado no aparelho, localStorage sintonia.tour.<id>); abre também pelo menu lateral e Mais. Ligações: dito "ainda não funciona" no passo 4 — tirar quando funcionar.
- 03/12 01:40 UTC: no ar e19128a. Dia 20/12 sem atendimento (dono): consultar_horarios e agendar recusam; outros dias fechados entram em DIAS_SEM_ATENDIMENTO (src/ai/guarda.ts).
- 03/12 01:17 UTC: no ar 0e16501. Serena agendou → mensagem no grupo "AVALIAÇÃO E AGENDA IPG" (achado pelo nome; outro nome: Conexões grupoAgenda). Relatório de agendamentos no mesmo grupo às 12h (manhã), 18h (tarde) e 23h (noite), uma vez cada (rotina relatorio-grupo-agenda:dia:hora).
- 03/12 00:35 UTC: no ar 435202d. tabelaSePerguntouPreco: pedido explícito de "tabela" reenvia mesmo se já foi nas últimas 30 mensagens.

- 03/12 00:25 UTC: no ar 16f58b6. Meta dezembro depois do reenvio: Sintonia 848 (788 válidos) x Trinks 898 (Norte 443, Sumaré 455). Faltam ~50; perguntado à ponte quais deram erro.

- 02/12 23:51 UTC: no ar 9ac8d40. fotoDoAnuncio (agente.ts): anúncio de chegada com "transformação" → manda o documento "Transformação Completa (anúncio)" uma vez por conversa; a tabela não vai junto nessa resposta. Cuidado: há uma cópia velha em .claude/worktrees/agent-* que o vitest também roda (falhas de lá não são do projeto).

- 02/12 23:45 UTC: no ar 3c64e77. tabelaSePerguntouPreco devolve 'pergunta' | 'preco' | false; 'preco' (ela citou R$ ou a resposta tem R$) manda a tabela sem trocar o texto; 'pergunta' troca lista de valores pela frase.

- 02/12 23:17 UTC: no ar fd28ed6. Decisão FINAL do dono para a meta: todos os agendamentos com ATENDIMENTO no mês, cliente + dia, TODAS as situações (cancelados e faltas inclusos, válidos mostrados à parte) — igual ao Espaço Rainha (~899). Sintonia tem 664; Trinks 897 às 20:04. Falta a ponte reenviar dezembro.

- 02/12 23:13 UTC: no ar 2986281. Dono escolheu: meta = todos marcados no mês (Sintonia + recepção), pela data de MARCAÇÃO, cliente único no mês (contarAgendamentosDoMes porMarcacao). Isso substitui o pedido da manhã (data do atendimento). Dezembro até 02/12: 195 (Norte 80, Sumaré 110, 5 sem unidade).

- 02/12 23:15 UTC: no ar cafb847. agente.ts semPrecoPorComprimento: mensagem com 2+ preços (ou preço + Essencial/Ultra Liss/Transformação) vira FRASE_TABELA_FIXA quando a tabela vai junto.

- 02/12 23:04 UTC: no ar e51c106. Meta de dezembro: Trinks 826 válidos (Norte 410, Sumaré 416) x Sintonia 633 (vem da ponte). Hoje bate (81). Pedido à ponte (session_01HxkLZ3AstFiGNGCb64MPZ7): reenviar dezembro todo com status e mandar mudanças de status. Depois, conferir de novo.

- 02/12 23:00 UTC: no ar 1d8df87. Dono: preço com "a partir de" como o corte: "A progressiva é a partir de R$ 199,90. Segue nossa tabela do Liso Infinito" (199,90 = Essencial, menor da tabela).

- 02/12 22:55 UTC: no ar 4b93217. prompt.ts contextoDaConversa informa a etapa (agendada/confirmacao/compareceu); regras novas 'Já sendo atendida' (passa para humano) e 'Não repetir pergunta'.

- 02/12 20:21 UTC: no ar b4773e2. Caso da cliente com Serena só aqui (Sumaré, 07/12 13h): agendamento feito pela recepção no Espaço Rainha (agendamento_equipe externo, existe no Trinks); a mensagem de agendamento confirmado não sai para externos (dados.externo) até o dono decidir. Perguntado se liga para os novos.

- PENDENTE (dono 02/12, não fazer até ele pedir): organizar o sistema para parecer um CRM completo e coeso (hoje "parece que foi só cuspido": telas soltas, clica num lugar e noutro). Quando pedir, começar com modelos para ele comparar.

- 02/12 19:15 UTC: no ar 3870c16. Acessos: botão Definir senha (a gestão digita a senha; regra de 10+ caracteres com letras e números continua). Senhas nunca no código nem nos arquivos do projeto: o dono define pela tela.

- 02/12 18:40 UTC: no ar 7fa26e3. Dono: WhatsApp oficial sem separar por loja (vai ser um chip só). Cartão único usa a 1ª unidade (UNIDADES[0]); modelos-oficiais.js monta em #mo-lugar (dentro de Avançado).

- 02/12 18:20 UTC: no ar 3c28d3c. Conexões › WhatsApp oficial: botão Conectar com o Facebook por loja (POST /api/conexoes/meta/:unidade/cadastro) e bloco 'App da Meta (uma vez só)' (GET/PUT /api/conexoes/meta/cadastro). Falta o dono criar no app da Meta a configuração do cadastro incorporado e colar App ID, ID da configuração e chave secreta. Para outras empresas: virar Tech Provider.

- 02/12 17:45 UTC: no ar 698e6ae. catalogo-conexoes.js: busca com autocomplete off e guarda contra e-mail; semAutofill() põe new-password nos campos de senha.

- 02/12 17:31 UTC: no ar d605891. Dono: campanha "Seu Primeiro Alisamento" acabou (não vale em dezembro): configIa.tabelaAgendamento = Liso Infinito para as duas; base 'tabela-seu-primeiro-alisamento' com aviso de encerrada (backup_base_secoes); regra 'Campanha encerrada' em regras-atendimento.ts (tirar quando a campanha voltar). Foto da Natália gravada.

- 02/12 16:56 UTC: no ar a135d53. whatsapp-saude conferirSilencio: estado 'desligado' (jaConectou) avisa depois de 30 min, 1x/dia (chave whatsapp-parado:canal:desde:dia).

- 02/12 16:28 UTC: no ar 17b86b4. Laís apagada (dono: "apaga lais"); cópia em sintonia.backup_usuarios_apagados (inclui a foto posta nela às 16:14 UTC, talvez fosse da Natália). Fotos: Natália e Vinícius sem foto.

- 02/12 16:30 UTC: no ar 6e42c2e. GET /api/conversas/:id chama leituras.abriu (só tira a marcada à mão); contato da equipe continua marcar. app.html abrir() não põe lidaAte.

- 02/12 16:12 UTC: no ar 9ebc94d. base_faq: retorno ideal 90 dias (a base já tinha em regras-comerciais e situacoes-e-como-agir). Pendente: valor da Ultra Liss para cliente nova (base 'seu primeiro alisamento' diz de 269,90 por 199,90).

- 02/12 16:05 UTC: no ar 9f5704a. Ultra Liss: 2 aprendizados com 199,90 desfeitos; PRECO_PELA_TABELA em catalogo-servicos.ts. Base: 'tabela-seu-primeiro-alisamento' diz 'Progressiva Ultra Liss — de R$ 269,90 por R$ 199,90'; 'tabela-liso-infinito' diz Ultra Liss R$ 269,90. Esperando o dono dizer o valor certo para cliente nova.

- 02/12 16:00 UTC: no ar b0fcc7e. Filtro (chip e Filtros) com a Serena pausada: "Serena atendendo".

- 02/12 15:56 UTC: no ar 470c0df. painel.js desenharCurva: no banco (celular) o max inclui a linha de comparação (vDes2, suavizada).

- 02/12 15:50 UTC: no ar 9450d7d. painel.js metaEscolhida: padrão agendamentos (dono: "essa meta aqui é de agendamento").

- 02/12 14:05 UTC: no ar a699177. iaAtendendo/sqlIaAtendendo em lista-filtrada.ts (ctx.soAqui vindo de serenaPausaDesde); app.html iaAtende(c); serena-chave.js: chip pausado = 'Serena só aqui' e só filtra.

- 02/12 13:37 UTC: no ar 9791833. agendar.ts: criarSeguro (400 no cadastro → busca pelo telefone → cria sem e-mail/nascimento e põe na observação). Teste test/agendar-cadastro-recusado.test.ts. Caso Catiane: telefone e e-mail não existiam na base (não era duplicado; suspeita: formato da data de nascimento); a equipe agendou às 12:55 UTC pelo Espaço Rainha (09/12 15h30).

- 02/12 13:15 UTC: no ar c1cd6a4. Catiane (Norte, 09/12 15h30, cliente nova): a IA não conseguiu gravar às 12:33 UTC e passou para a equipe; o erro exato se perdeu (registro zerado na publicação de 12:44). Agora o motivo da passagem leva '[o sistema recusou: ...]'.

- 02/12 13:35 UTC: no ar 901412c. Regra 'Pedir dados sem insistir': buscar_cliente pelo número antes de pedir dados; pede uma vez; lembra uma vez depois de 3 mensagens da cliente.

- 02/12 13:27 UTC: no ar 5f46030. Balão "Serena está digitando" (.ia-dig em app.html) do lado direito.

- 02/12 13:20 UTC: no ar f0d70c5. Dono: "aqui não fazemos isso de oferecer horários". Regra 'Proativa na unidade' não manda mais consultar/oferecer horários; nova regra 'Seguir o roteiro' (horário só quando ela pedir ou o roteiro chegar no agendamento).

- 02/12 13:10 UTC: no ar 8031ea2. Central de criativos: sem token ads_read, o gasto vem do BI (conexões metaGastoUrl + metaGastoChave segredo; cabeçalho x-bi-chave; cache 10 min). porDia na resposta de /api/rastreio/criativos (gasto do BI por dia; leads/agendamentos/finalizados pelo dia de chegada). Endereço preenchido por rotina; a CHAVE do BI o dono cola em Conexões › Anúncios › Gasto pelo BI.

- 02/12 12:52 UTC: no ar 82a557e (PR #2 histórico-trinks mesclado, migração 819). Importação completa do Trinks (rotina importacao-trinks-detalhe-2026-12-02-completa) começa quando a diária que estava no passo 5/6 terminar; segue a cota do segundo plano (129 chamadas/dia de 10 mil/mês) e espera sozinha. Andamento no registro: 'Importação completa do Trinks (detalhe): andamento'. Antes: Norte 6950 visitas, Sumaré 8339, 0 com detalhe; chamadas no mês 461 gente + 187 fundo. Chip 7816 desligado há 61 min às 12:44 UTC.

- 02/12 06:04 UTC: no ar 974bbd9. Fotos do Espaço Rainha gravadas: Tássia (28 KB) e Thaise (10 KB); Juliana não tem cadastro ativo; Natália e Andreza não têm foto lá. A montagem da pasta das fotos saiu do compose.

- 02/12 05:58 UTC: no ar 575cb0b. Comanda sem conversa agora conta (venda_externa com dados.semConversa/empresaId/telefone; antes voltava 'sem_conversa' e se perdia). /api/comercial/resumo: para a gestão, vendido/comparecimentos/ticket/porDia/metas de valor saem das comandas (vendasReaisDoPeriodo em index.ts, aplicarVendasReais em comercial/calculo.ts; fonte 'comandas', hoje, porUnidade, desde); agendamentos do mês = contarAgendamentosDoMes. Meta de valor da equipe = R$ 600.000 (rotina meta-valor-600mil-2026-12). Falta: a ponte reenviar as comandas de dezembro desde o dia 1 (mesmo idExterno não duplica).

- 02/12 05:49 UTC: no ar cbef574. Meta do mês = agendamentos (cliente + dia) pela data do ATENDIMENTO no mês, qualquer situação; cancelados e faltas à parte (fonte 'atendimento' em gestao.ts; contarAgendamentosDoMes em index.ts). Ponte aceita `status` (agendado/confirmado/finalizado/faltou/cancelado; reenviar o mesmo idExterno atualiza e move o lead em silêncio). Dezembro: 542 (norte 264, sumaré 272, sem unidade 6); 508 a acontecer, 34 já passaram; 0 cancelados/faltas (a ponte ainda não manda status). Pipeline: 128 leads com agendamento, 14 movidos para Agendado (10 Sumaré, 4 Norte), backup em sintonia.backup_pipeline_agendamentos.

- 02/12 05:31 UTC: no ar 086c77f. Chips: PRIMEIRA EX desligado (precisa QR em Conexões), 4595 e 7816 conectados; os 3 estão amarrados à unidade norte (conferir com o dono se 7816/4595 são do Sumaré); webhooks ok; fila de entrada sem pendente/falha em 7 dias.

- 02/12 05:25 UTC: no ar 2544cb3. Importação Espaço Rainha não cria conversa: evento com dados.semConversa/empresaId/telefone (painel.ts e comercial/fonte.ts contam). Sem marcadoEm → agendamento_importado (em = inicio). Limpeza: 361 conversas removidas (cópia em sintonia.backup_importacao_rainha), 266 corrigidos. Limite da API: 60 pedidos/min por chave.

- 02/12 05:12 UTC: no ar e06e140. Reenvio de dezembro da ponte: 102 eventos em 90 conversas (74 já existiam, 16 criadas pela rota, 0 telefone duplicado). Agendamento externo com horário futuro move o lead para Agendado em silêncio (novoCiclo). Disparos (follow-up/confirmação) seguem DESLIGADOS para externos (dados.externo) até o dono decidir.

- 02/12 ~02:50 UTC: no ar 0291ca2 (erroConfirmacao no Agendar). Pendentes do dono: chave sk_ da ponte (Integrações), aviso do Trinks (Conexões › Agenda), API oficial (passos da Meta), Natália/Thaise em Acessos, follow-up Pós-atendimento ligar/desligar, "quem usa este celular" por chip.

- 02/12 ~02:35 UTC: no ar 203a3af. Ponte Espaço Rainha: /api/v1/agendamentos/externos (+simular) e /api/v1/fechamentos/externos (evento venda_externa, idExterno "comanda:<id>"); criativos.ts usa vendasReais antes de cartão/valorPadrao (capiValorPadrao em Conexões).

- 02/12 ~01:50 UTC: no ar dfa8863. Ponte Espaço Rainha: POST /api/v1/agendamentos/externos (escopo agendamentos:escrever) em src/integracoes/servico.ts registrarAgendamentoExterno; dados.externo=true faz followup/automações/CAPI ignorarem. Resposta { resultado: criado|repetido|atualizado|ja_existia, conversaId, atendenteId }.

- 02/12 01:01 UTC: no ar c06f72e. Migrações 816/817 aplicadas. Meta do mês em pausa hoje (parte de segundo plano da cota acabou no dia); volta amanhã ou com o webhook do Trinks (dono precisa colar o endereço de Conexões › Agenda no Trinks). Chip 7816 (sintonia-chpd8g9): webhook ok, religado sozinho. PRIMEIRA EX aparece "desligado" (desconectado de propósito em Conexões). Pendentes do dono: desligar follow-up Pós-atendimento?; "agendado mas confirmação não saiu"; TV/relatório do dia com a contagem do Trinks?

- 02/12 ~00:50 UTC: no ar 992c98c (merge agendar-servicos: SERVICOS_EM_DESTAQUE em src/agenda/mais-usados.ts). Ainda rodando: meta-trinks, midia-sob-demanda.

- 02/12 00:25 UTC: no ar 560bf9c. reconhecerAgendamento tira o marcador "[foto] " do começo. Rotina ...-02b: 155 em Follow up olhadas, 2 voltaram para Agendado.

- 02/12 UTC: no ar 41ffc9b. RegrasFunil.ligarAntesDeSemResposta → AgendamentoMensagem.recuperar; rotina recuperar-confirmados-em-follow-up-2026-12-02. Abas: grupos/equipe/contato-equipe contam conversas com não lidas. Agentes meta-trinks / midia-sob-demanda / agendar-servicos pararam no limite de uso (volta 22:50 UTC); trabalho parcial nas worktrees /home/user/wt-*.

- 01/12 21:20 UTC: no ar 41e05c6 (criativo do anúncio na conversa; Laís desativada por rotina única). Agentes trabalhando: claude/meta-trinks (meta do mês pelo Trinks, migração 816), claude/midia-sob-demanda (imagem/vídeo só ao clicar Baixar, 817), claude/agendar-servicos (serviços em destaque + não riscar dia por dado velho).
- 02/12 (branch claude/midia-sob-demanda, NÃO publicada): foto e vídeo recebidos da cliente não baixam sozinhos (situação `sob_demanda`, migração 817); balão mostra a miniatura do WhatsApp + "Baixar (tamanho)" → POST /api/conversas/:id/midias/:mensagemId/baixar-agora (Midias.baixarAgora); expirou = situação `expirada` (410). Áudio/documento e o que a loja manda seguem como antes. IA e Pix baixam na hora só a foto que vão ler (Midias.garantir, até 25 s). Conexões › Fotos e vídeos: "Baixar sozinho" (campo midiaAutomatica = "1"). Próxima migração livre: 818.
- 02/12 (branch claude/meta-trinks, NÃO publicada): Meta do mês conta os agendamentos cadastrados no mês no Trinks (src/agenda/meta-mes.ts, migração 816 meta_agenda_mes; SINTONIA_META_AGENDA=0 desliga). Aviso do Trinks em POST /webhooks/trinks/<token> (token trinksWebhookToken gerado em Conexões; endereço em Conexões › Agenda). Não grava evento de agendamento (a ponte Espaço Rainha faz isso). Falta: dono colar o endereço no Trinks e conferir o formato real do aviso no log "Aviso do Trinks: ... campos: ...".

- 01/12 21:05 UTC: no ar eb1390a. Agendar sem unidade: buscarNasUnidades (achou → trocarUnidade; não achou → "Cliente nova" + escolher unidade). Não testado em tela com Trinks real (sem agenda falsa local); conferir com o dono.

- 01/12 20:55 UTC: no ar 4ec3b22. acharData: ano fora de [este, próximo] é ignorado; sugerirAgendamento só até 366 dias.

- 01/12 20:48 UTC: no ar ca7d969. Saúde do WhatsApp: conferirSilencio (3 h, 9h–20h Bahia) + log "Chips do WhatsApp" a cada 30 min. Na subida: PRIMEIRA EX 227 min sem mensagem (avisou), 4595 0 min, 7816 154 min. 9975 não está nessa lista (não é instância sintonia-*). Agendar: dadosDaConversa lê linha por linha.

- 01/12 20:41 UTC: no ar fb2c10e. Flavia: msg das 17:33 foi a cadência "Pós-atendimento" (Automações › Follow-up, ligada na config do banco; 1º passo 2 h depois do atendimento feito na agenda). A reorganização a tinha tirado de Finalizado (bug, corrigido: SEM_VOLTA); rotina desfazer-reorganizacao-2026-12-01 devolveu 1 conversa.

- 01/12 21:00 UTC: no ar adf5140. Agendar novo (merge claude/agendar-fluxo; resposta tem confirmacaoEnviada). Serena com <servicos_da_agenda> (src/ai/catalogo-servicos.ts, cache 6 h, entra no conferirPrecos). Espaço Rainha (espacorainha.com, repo espaco-rainha-saas) é o sistema de gestão da Império e também puxa serviços do Trinks: não foi mexido.

- 01/12 20:35 UTC: no ar 11b48f1. Reorganização diária 6h Bahia (setInterval 10 min, chave diaria:dia). Regras Serena: Dezembro no Sumaré, Corte R$ 100 (PRECOS_DAS_REGRAS no conferirPrecos). Pendente: dono disse "pegue os serviços no Espaço Rainha" (perguntei o que quer dizer; NÃO mexer nos fluxos n8n do Espaço Rainha).

- 01/12 20:30 UTC: no ar 50d81a2 (Agendar finaliza o atendimento: AgendamentoMensagem.finalizarAgendado via aoAgendarPeloCrm). Reorganização com datas rodou: 290 conversas, 58 movidas (41 Agendado, 9 em conversa, 5 sem resposta, 2 perdida, 1 finalizado), 219 já certas, 12 sem certeza, 1 erro. Agente em claude/agendar-fluxo refazendo a tela Agendar (calendário, profissional por último, animação).
- 01/12 (branch claude/agendar-fluxo, NÃO publicada): Agendar com calendário do mês sempre aberto (sem pílulas), ordem Serviço → Dia e hora → Profissional (só as livres no horário + "Qualquer uma"), tela "Agendando no Trinks…" → ✓ "Agendado!" (resposta do /agendar ganhou `confirmacaoEnviada`). Falta: ok do dono e juntar na producao.

- 01/12 20:20 UTC: no ar 8cbe140. Reorganização anota horário combinado (IA devolve horario/combinado_em → evento agendamento_mensagem retroativo, ou _repetido se já contado em 24 h); cartão do Agendado/Confirmação mostra a data (Funis.o.horarios = horariosDasConversas). Rodada "dono:2026-12-01-datas" roda 1 min após subir.

- 01/12 20:12 UTC: no ar c2cf0b8. Preço = tabela fixa: migração 815 limpou do agente do estúdio "Nunca dar preço sem perguntar o comprimento" / "resultado garantido" / padrão "depende do comprimento"; executor e Agente mandam a tabela e trocam "depende do comprimento" pela frase da tabela fixa (semPrecoPorComprimento). Próxima migração livre: 816.

- 01/12 20:08 UTC: no ar eeecd93. "/restart", "/reiniciar" e "/reset" reiniciam o atendimento (só números da lista em Jeito de atender › Avançado); depois disso a IA não fala do horário já marcado (PedidoAgente.reiniciada) nem usa a memória da cliente.

- 01/12 (4027716 no ar): ver observação em deploy/no-ar.txt. Pendente do dono: limpar a base (primeira experiência; tabela Liso Infinito; garantia; dezembro Sumaré todos os dias; corte a partir de R$100) e subir a imagem da tabela em Empresa › Documentos (categoria tabela). Publicar fora do horário de pico quando possível (reinício ~20 s).

- 01/12 (3f281fa no ar): contato-equipe (811), ia-so-aqui (813), agendar-cliente (812), temperatura régua da data, humanizarQr (leitura + variação do digitando), pedidoDePessoa (IA atende por pessoa ignora a regra dos 30 min). Falta: etapa Confirmação (agente agendamento-padrao, 814). Dono quer tirar os números oficiais do Kommo e ligar na Sintonia pela API oficial.

- 01/12 (9d1bc53 no ar): ligar a Serena descarta os follow-ups que venceram na pausa (followup.descartarAcumuladasNaPausa); agendamento_mensagem conta nos relatórios (repetido não conta); etiqueta do chip (Conexões › chip). Agentes: contato-equipe, agendar-cliente, ia-so-aqui, temperatura nova, etapa Confirmação (agendamento-padrao, 814).

- 01/12 (182afc9 no ar): Trinks cota 10 mil (TRINKS_COTA_MES no gerar-deploy; não subir para 20 mil sem o dono). Chips: 9975 (oficial), 7816, 4595 (Primeira experiência, QR). Agentes: contato-equipe (811), agendar-cliente (812), origem-temperatura com regra nova (quente ≤2 dias, morno sem data/esta semana, frio longe/sem responder; ícone morno = termômetro).

- 01/12 (aa81e63 no ar): foguinho da temperatura no canto de cima à esquerda; sem "Morno" no topo. A confirmação da Império é uma IMAGEM "CONFIRMADO" (sem texto?): a regra do Agendamento confirmado só lê texto/legenda.

- 01/12 (0d7f499 no ar): menu Clientes com Matriz RFV, Sem voltar e Aniversariantes (claude/clientes-menu). Todas as frentes do dia publicadas. Pendências do dono: conectar dataset/contas de anúncios; escolher IA e horário do Reorganizar diário; mandar exemplo real de "Agendamento confirmado".

- 01/12 (2a1b172 no ar): rastreio-agendado (808: Schedule/OrderCreated na CAPI, webhook lead.agendou, Central de Criativos) e origem-temperatura (807: origem padrão Estabelecimento, temperatura por regra, rodada inicial). Falta o dono conectar dataset "Pixel - Agendamento" e contas de anúncios. A juntar: clientes-menu.

- 01/12 (2f5e7e5 no ar): notificações simples + som (claude/notificacoes-simples). A juntar: rastreio-agendado (808), origem-temperatura (807); rodando: clientes-menu (809).

- 01/12 (89e9014 no ar): histórico na conversa (claude/historico-conversa, 804) e "Agendamento confirmado" (claude/agendamento-padrao; evento agendamento_mensagem, sem agendamento_equipe — não conta nos relatórios ainda). Agentes rodando: origem-temperatura (807), rastreio-agendado (808), clientes-menu (809); notificacoes-simples pronto para juntar.

- 01/12 (1fc44af no ar): "Sem resposta" virou "Follow up" (805); contorno único na foto; Kanban arrasta com o mouse. Reorganização extra rodou: 205 lidas, 50 movidas, 0 erro. Em andamento (agentes): claude/historico-conversa (linhas de etapa/ligação na conversa) e claude/agendamento-padrao ("Agendamento confirmado" move para Agendado em silêncio + finalizar atendimento; migração 806).

- 01/12 (7968438 no ar): Reorganizar com a IA roda uma vez a mais (chave "dono:2026-12-01") 1 min depois de subir, em silêncio. Chip: rótulo = final (…7816); o meio só quando dois terminam igual (9975/9946). Pedido pendente: etapa "Sem resposta" → "Follow up"; histórico na conversa (mudou etapa, ligação). Custo/automático diário do Reorganizar: aguardando o dono escolher a IA e o horário.

- 01/12 (36e0f93 no ar): push de espera em modo Resumo (padrão para todos): 1 push agrupado (tag espera-resumo), intervalo 20 min, 3/h, 15/dia, sem insistente; gestão só no forte; lead_parado entra no resumo. Preferências em Configurações › Notificações.

- 01/12 (915fa25 no ar): Agendar estilo Trinks (faixa laranja, cartão da IA, ficha "no Trinks", passo a passo), só public/telas/agendar-ficha.js. Avec/AppBarber em azul.

- 01/12 (58fbfaa no ar): espera = anel na foto + cronômetro embaixo (espera-selo.js anel); toast de notificações removido (notificacoes.js); chip mostra 4 dígitos do meio (71 99975-4595 → 9975).

- 30/11 (0b66abe no ar): chip-final (modelo 5). Dono conectou 2º chip pelo QR (canal sintonia-cpvi9n1); disse que NÃO quer o modo "Só receber". Pendente decisão: botão "Conectar com Facebook" (Embedded Signup/Tech Provider) para API oficial.

- 30/11 (c0a3db3 no ar): vários negócios (src/negocios/*, desligado por padrão). Fase 3 do plano concluída. Próximo: fase 4 (cobrança recorrente, várias empresas, central de ajuda, ligações IA, Google Agenda, cópia do banco fora) — várias dependem do dono.

- 30/11 (ec4fb6a no ar): nota do lead (Chama e gelo). Conferir em produção se o Haiku responde (tabela sintonia.notas_lead enchendo). Juntando varios-negocios (803).

- 30/11 (80bdc59 no ar): Pix do sinal (BR Code local, QR próprio, comprovante pela IA com confirmação, etapa ao pagar = Agendado da unidade). Falta a gestão preencher Empresa › Pix do sinal. Em andamento: nota-lead (801), varios-negocios (803, fazendo merge da principal).

- 30/11 (a67eb6d no ar): relatórios no banco + totais do Pipeline/Dashboard no servidor (src/painel/agora-conversas.ts; test/relatorios-banco.test.ts com gabarito). Em andamento: nota-lead, pix-sinal, varios-negocios.

- 30/11 (fec50a1 no ar): IA nos comentários (src/comentarios/ia-comentarios.ts). Dono escolheu: nota do lead modelo 4 (Chama e gelo), Pix pelo clipe (modelo 1), vários negócios 2+3. Agentes: nota-lead (801), pix-sinal (802), relatorios-banco (799); falta lançar vários negócios (803).

- 30/11 (2fad790 no ar): filtros da lista no servidor (GET /api/conversas ?f= quem unidade etapa tag origem q, contagens no cabeçalho). Funil/Dashboard ainda contam só as carregadas. Próximo do plano: fase 3 (nota do lead, vários negócios, Pix do sinal, IA nos comentários, relatórios no banco).

- 30/11 (08ebf2a no ar): auditoria + plano em 4 fases (doc Claude: https://claude.ai/artifact/QLRcLX25pM6jhNG2rnvFrS). Publicado: conexões por unidade (Feira), compareceu/faltou/cancelou do Trinks (src/funis/presenca-agenda.ts, regras em Pipeline › Regras automáticas), reações e citação no Messenger/IG, "não trazer grupos" por número, lead do TikTok vira conversa (src/leads/formulario.ts), trava de banco nos testes (test/banco-exclusivo.ts). Em andamento: filtros da lista no servidor (wt-filtros-servidor, migração 799).

- 29/11 (38ad3fd no ar): corrigido símbolo gigante da Sintonia no topo da lista no computador (puxar-atualizar.js: estilo só existia no celular).

- 29/11 (982099c no ar): Agendar = ficha (modelo 3) + cartão da IA (modelo 5). O ícone de calendário abre a ficha direto (outra pessoa = "trocar" do Cliente; Reagendar = faixa dentro da ficha). agendar-compacto.js não é mais carregado. Confirmar com o dono: "segunda que vem" = próxima segunda; "às 3" sem período = 15h.

- 29/11 (5ceb086 no ar): limite do Trinks (cota 5.000/mês esgotada; disjuntor, prioridade gente>fundo, cache em sintonia.agenda_cache; variáveis TRINKS_* e ESPELHO_* com padrão). Dono precisa pedir mais cota ou chave separada ao Trinks. Radar com feixe girando. Agendar 3+5 ainda com o agente (wt-agendar-ficha).

- 29/11 (26afab7 no ar): Radar no modelo 5 (public/telas/radar.js, desenharForm). Em andamento com agentes: Agendar 3+5 (wt-agendar-ficha) e limite do Trinks (wt-trinks-limite: disjuntor 429, prioridade, cache no banco).

- 29/11 (5d48bd4 no ar): mensagem mandada direto pelo WhatsApp = "Usuário desconhecido (iPhone/Android/WhatsApp Web/computador)" (campo source da Evolution → dispositivo). Mostrei 5 modelos do Radar e 5 do Agendar; aguardando o número do dono. No print do dono o Agendar do Norte dizia "Nenhum serviço disponível nesta unidade": investigar.

- 29/11: no ar 41ba157 — public/telas/pergunta.js (window.SintoniaPergunta) substitui confirm/alert/prompt (não usar os nativos); dialogs fecham no toque fora; separarMensagens em src/ai/guarda.ts para todo texto da IA.

- 29/11: no ar 171a3e0 — unidade segue a cliente (chip só nome; ''=Sem unidade; definir_unidade; reclassificação única em rotinas_unicas; Feira de Santana 'feira' sem agenda). Lente de vidro na barra (barra-lente.js). Nomes sem emoji (794).

- 29/11: no ar ca2d491 — conversa única (src/conversa-unica, 791): outro chip cai na mesma conversa, juntar/separar, Responder por. Config Mais › Conversa única (padrão entreUnidades=true).

- 29/11: no ar 89ca053 — logos oficiais centralizadas em public/telas/logos.js (window.SintoniaLogos); teste test/logos-reais.test.ts. Regra do dono: sempre logos reais.

- 29/11: no ar c1656ef — aba Comentários (src/comentarios, 792), desligada; falta assinar comments/mentions/feed no app da Meta. Em andamento: logos-reais (Fable, /home/user/wt-logos-reais) e conversa-unica (791). Esperando o dono escolher 1 de 7 modelos de dois canais na lista (scratchpad/dois-canais).

- 29/11: no ar 147c518 — origens: WhatsApp (Não oficial)/(API oficial) com número, Anúncio (Meta) separado do canal Facebook, "Estabelecimento", ícones SVG (src/rastreio/canais.ts, 790).

- 29/11: no ar f438fce — API oficial direto na Meta (src/api-oficial, 789, docs/API-OFICIAL.md). Falta o dono ligar os 2 números (passo a passo no doc e em Conexões › WhatsApp oficial).

- 28/11: no ar bf732f8 — Disputa IA × equipe (src/disputa, 788), desligada até a gestão ligar. Importação do Trinks segue retomando após cada publicação. Branch antiga claude/pagina-vendas-nova (21/11) NÃO juntada: conflita em paginas.ts/index.html; esperando o dono confirmar.

- 28/11: no ar 6061a76 — ícone do tipo de cliente (src/tipo-cliente, perfil_cliente; dias de sumida no diálogo Meta do pós-venda). Importação do Trinks rodando (retoma após reinício).

- 28/11: no ar a487e66 — respostas rápidas Império (migração 787), Jeito de atender com confirmação 👑 e cadastro novo, importar clientes do Trinks (786; Clientes › Do Trinks; sincroniza de madrugada). Em andamento: tipo-cliente (785, ícones ✦ casa coroa relógio).

- 28/11: no ar 5a2717d — etapa na conversa (modelo 2 escolhido pelo dono): public/telas/etapa-na-conversa.js.

- 28/11: no ar 9e698cd — Reorganizar com a IA (Pipeline ⋯), rodada inicial automática em silêncio (evento etapa_reorganizada, sem automações). 5 modelos de etapa na conversa prontos em claude/etapa-na-conversa (public/telas/etapa-na-conversa.js), esperando o dono escolher.

- 28/11: no ar 5ae4d5c — /reset no WhatsApp: marca de sistema MARCA_RESET na conversa; a IA só lê depois dela (desdeOReset). Liga/desliga e lista de números em Jeito de atender › Avançado (padrão: ligado, qualquer número). Em andamento: agentes reorganizar-funil (784) e etapa-na-conversa (5 modelos).

- 28/11: no ar 72b0251 — Tabela Liso Infinito em Empresa › Documentos (knowledge/documentos/imperio, entra uma vez). Falta a imagem "Seu Primeiro Alisamento" (o dono vai mandar; pôr na mesma pasta e no documentos.json).

- 28/11: no ar 9561d50 — Jeito de atender (Inteligência › Comportamento): config por empresa (tabela jeito_atender) controla prompt, emojis, nº de mensagens, digitando, modelo/esforço. Seções Jeito de falar/Roteiro/Mensagens prontas saíram da base (o campo é a fonte). Se a equipe tinha editado alguma dessas seções na base, ela continua lá e a tela avisa para apagar.

- 28/11: no ar e9a79b1 — funil de atendimento novo (claude/funil-atendimento, migração 779), regras em Pipeline ⋯ › Regras automáticas (tabela funil_regras). Finalizado = chave 'compareceu', só horários das últimas 48 h. Próximo: configuração da Serena editável (docs/PEDIDOS.md).

- 28/11: no ar eabff43 — funil Pós-venda criado na Império (log: "funil e automações sugeridos criados"); entra pela etapa chave 'compareceu' (Finalizado). Falta: funil-atendimento (779). Avisar dono: cadência Follow-up Pós-atendimento ligada mandaria em dobro; Voltou não pega agendamento feito direto no Trinks.

- 28/11: no ar 86c94b5 — follow-up em minutos (claude/followup-minutos, migração 780): Não respondeu ligado na Império (5 min, +15 min, +1 dia IA, +2 dias). Ainda trabalhando: funil-atendimento (779) e pos-venda (781). Conferir se a Império tem automação antiga com gatilho sem_resposta ligada (mandaria em dobro).

- 28/11: no ar 3252d92 — árvore de situações (base + regras + cliente_conhecida com horário futuro/desmarcado), seção Atendimento que encanta e vende, escrita sem dois-pontos; página Conhecimento da IA em Empresa › Documentos. Pendente na base: [PREENCHER] cuidados pós-procedimento e estacionamento. Próximo: configuração da Serena editável (docs/PEDIDOS.md).

- 28/11: no ar aff82b0 — tempo humano da IA (pausaDigitando 1 s + 45 ms/letra, 1,8–7 s, antes de cada mensagem; pausaGravando 1 s + 60 ms/letra, 3–15 s). Agentes situacoes (árvore de situações + escrita sem dois-pontos) e conhecimento-arquivo ainda trabalhando.

- 28/11 00h05: 1ce0ee3 no ar — tabela-fim (tabela pelo sistema depois da confirmação; serviço padrão Essencial; migração 778) e reagendar (menu do botão de agenda: Reagendar / Novo agendamento / Agendar para outra pessoa; rotas /horarios-marcados e /remarcar; IA remarca quando a cliente diz que não vai). Sem emojis além de ✅ e 💜. PRÓXIMO: lembrar o dono do follow-up (docs/PEDIDOS.md).

- 27/11 23h10: 8c3ee3d no ar — voz grátis (Kokoro do projeto rainha-voz, rede n8n-trjk_default, SINTONIA_VOZ_URL; responde em áudio quando a cliente manda áudio), Opus 5.5 esforço médio, agenda direto quando ela já escolheu, sem emoji de rosto/agenda, horários na linha, busca só pelo telefone. Agentes rodando: tabela-fim (tabela garantida no fim + serviço padrão Essencial) e reagendar (botão Reagendar/Novo/Outra pessoa).

- 27/11 21h52: 7a79190 no ar — URGENTE corrigido: a serena-regras deixou 22 campos `[X,'null']` nas ferramentas e a API recusava (400) toda resposta da IA desde ~21h40. Agora def() transforma nulos em opcionais e completarNulos() devolve null. Junto: digitando enquanto pensa, gravando antes de áudio, juntar 3,5 s, pausa 0,8–2,5 s, sem textão, resposta coerente, corrigir_nome, dados do site, memória da Assia (vira documento no Aprender, 90 s depois de subir). LIÇÃO: testar uma chamada real/contagem de uniões antes de publicar mudanças em ferramentas.

- 27/11 22h05: b7807ae no ar — serena-regras inteira (cliente pelo telefone no Trinks, horários padrão por unidade em Empresa › Unidades, PD, enviar_tabela_precos, espelho da agenda 14 dias, migração 777). Tabelas: a gestão cadastra as imagens em Empresa › Documentos, categoria "tabela", nomes "Seu Primeiro Alisamento" e "Liso Infinito". PRÓXIMO: follow-up de clientes (docs/PEDIDOS.md).

- 27/11 21h35: a50b8ca no ar — Serena parte 1 (só o texto do knowledge, copiado da worktree serena-regras com [SEU NOME]=Serena e horários padrão escritos). Ao juntar a serena-regras, ficar com o knowledge dela (ela põe o nome pelo prompt e os horários pela unidade).

- LEMBRAR O DONO: quando a serena-regras estiver no ar, começar o follow-up de clientes (detalhes em docs/PEDIDOS.md, seção PRÓXIMO).

- 27/11 21h: 6d66610 no ar — aprender com a equipe (src/aprender, migração 776; 1ª rodada roda sozinha ao subir) + regras do dono no knowledge (sem sinal, Pix/cartão, cancelar sem custo, horários Sumaré 9–19 e Norte 9–22, sem clube, tabela Seu Primeiro Alisamento). Próximo: regras novas da Serena (ver pedido do dono 27/11 noite: não pedir nome, unidades em 2 linhas, horários padrão, sem nome de profissional, PD, cliente de volta, tabela em imagem, mensagens humanizadas) e espelho da agenda do Trinks.

- 27/11 19h20: 74f4686 no ar — botão "Baixar todas as conversas" (⋯ da lista, gestão, sem dados pessoais por padrão) e o script oficial do comercial (SCRIPT + GLOSSÁRIO IPG 2026) em knowledge/imperio.md; a semente agora acrescenta seções novas e atualiza só as que a equipe nunca editou. Agente ia-aprende (estudar conversas / memória automática) ainda trabalhando.

- 27/11 18h35: 4bd4691 no ar — atendente cria tarefa para gestão/recepção; SINTONIA_RELATORIO_INICIAL (destinatários por e-mail → WhatsApp do perfil, reconfere a cada 10 min; agora=fechamento de 27/11). Bruno, Tássia e Vinícius ainda SEM WhatsApp no perfil. SINTONIA_EQUIPE_INICIAL saiu do compose (limite de 8192 letras da Hostinger; todos já criados).

- 27/11 17h44: republicado só para aplicar a senha provisória da Tássia (mesmo pacote).

- 27/11 17h38: e7319e4 no ar — senha provisória da Andreza (senhaProvisoriaHash na SINTONIA_EQUIPE_INICIAL, só o hash; troca obrigatória ao entrar). A senha em texto ficou só no scratchpad da sessão e foi passada ao dono.

- 27/11 16h30: bf575d5 no ar — equipe inicial (SINTONIA_EQUIPE_INICIAL vem do ambiente na hora de gerar; a lista fica fora do repositório), /primeiro-acesso com chave "Primeiro acesso pelo link" DESLIGADA (o dono liga em Usuários e acessos; fecha em 14 dias), foto de perfil ao entrar, Agendar compacto (5 + busca), áudio segurando e menu de segurar mensagem tipo WhatsApp, vistoria (prévia apagada, voltar, emoji no computador…), segurança da abertura (XSS do anúncio do simulador, SVG do bot, reuniões por atendente, simulador por unidade, conferir e-mail, câmera/microfone só no /app). Decisões pendentes do dono: atendente edita scripts de venda? ranking mostra valor vendido dos colegas? CSP em modo bloquear.

- 27/11: ffd6c75 no ar — auditoria corrigida: IA sem duplicar no envio incerto (aud-ia), conversa troca para o número por onde a cliente escreveu, número estrangeiro/fixo aceito, cache @lid ao vivo (aud-numeros), Meta por item e sem App Secret recusa, telas (agenda +N, dica x resgate, rodapé ficha, rótulos simples no Rastreamento, Conexões, Equipe/Clientes/Automações). Evolution: dono disse NÃO MEXER (é compartilhada com o Espaço Rainha) — histórico/resgate/@lid pela Evolution continuam sem dados.

- 26/11 18h25: 3d3863a no ar (auditoria parte 2). Pendentes da auditoria (não feitos): conversa única por unidade+telefone sem canal (2 números na mesma unidade misturam), número estrangeiro/fixo descartado (util/telefone.ts), @lid ao vivo sem número descartado, envio incerto da IA pode duplicar e virar copiloto (sintonia.ts), Meta valida o lote inteiro (meta.ts:123), webhook Meta sem App Secret aceita tudo, telas: agenda semana espremida, dica sobre aviso de resgate, rodapé Salvar da ficha no celular, jargão UTM no Rastreamento, respiro em Conexões.

- 26/11 18h05: auditoria. 5dc5ef6 no ar: recusa /%61pi (login contornável pelo roteador que decodifica; o Traefik já normalizava em produção), sincronizar só gestão, exportar conversa auditado. Evolution (projeto Docker "evolution") com DATABASE_SAVE_* = false: puxar histórico/resgate/mapa @lid leem 0 — ligar precisa do OK do Bruno.

- 23/11 14h05: 60b0670 no ar — origem: textos dos links do dono (vim pelo anúncio/Google/site/bio do Instagram/direct do Instagram, "Olá, validei"); PUT /api/conversas/:id/origem (equipe marca/troca na ficha, botão "Marcar origem"). Depois (dono): puxar criativo/anúncio/campanha do rastreamento.

- 23/11 13h50: 69c7f06 no ar — "Validei meu número..." (formulário Meta) = anúncio.

- 23/11 13h40: 60d26f1 no ar — origem das conversas antigas lê as PRIMEIRAS mensagens da cliente (repo.primeirasDaCliente).

- 23/11 13h20: origem automática pelo texto da cliente (74663df no ar): `src/rastreio/pelo-texto.ts` (regras, sem IA) em Rastreio.aoMensagem quando não há anúncio/link, e `detectarSemOrigem` a cada 30 min nas conversas sem origem (inclui histórico importado). Palpite = origemPor 'ia' (anúncio/link real passa por cima).

- 23/11 12h47: histórico do WhatsApp robusto (1d73428 no ar). Horário longo {low,high} aceito; lote que não vira mensagem registra o motivo no log ("Histórico do WhatsApp fora do formato"); `src/app/puxar-historico.ts` busca TUDO o que a Evolution guardou (findMessages paginado, @lid resolvido por findChats/findContacts) 2 min depois do último messages.set, 3 min depois de conectar e no botão Sincronizar.
- **23/11, 12h08 (Bahia), Claude Max — no ar o c68e850:** "Serena pausada" no filtro de Conversas (modelo 3); tela de Grupos avisa e apaga grupos do número antigo; registro "Histórico do WhatsApp chegou" para acompanhar a sincronização. Pendente: chip novo da Norte não trouxe histórico — reconectar depois do 56100b8.
- **23/11, 11h56 (Bahia), Claude Max — no ar o 56100b8:** conectar pede todo o histórico ao celular (syncFullHistory; instâncias existentes ganham a opção antes do QR). O histórico só vem na hora de parear: para o chip novo da Norte, desconectar e conectar de novo. Não publicar enquanto o histórico chega (o app reinicia e perde o webhook).
- **23/11, 11h51 (Bahia), Claude Max — no ar o 82a1416:** Conexões › WhatsApp: "Apagar todos os grupos deste WhatsApp". Se os grupos voltarem, é porque o número conectado participa deles (a tela de Grupos sincroniza da Evolution): oferecer opção "não trazer grupos".
- **23/11, 11h47 (Bahia), Claude Max — no ar o c628168:** faixa de sincronização na lista de Conversas (sinc-lista.js; cuidado: a classe "girando" já existe no app, por isso sl-girando).
- **23/11, 11h37 (Bahia), Claude Max — no ar o c86b78c:** grupos do número antigo: botão próprio em Conexões (corte = whatsapp_numeros.conectado_em/troca_em). Atenção: o botão "Apagar os dados deste WhatsApp" apaga TODAS as conversas do canal até agora (inclusive do número novo).
- **23/11, 11h22 (Bahia), Claude Max — no ar o bba06af:** troca de número (src/conexoes/troca-numero.ts, migração 770, conversas.arquivada_em). Leitura do número na Evolution testada só com Evolution falsa: conferir com número real (ownerJid/wuid).
- **22/11, 10h02 (Bahia), Claude Max — no ar o f890d29:** avisos "Serena assumiu…/Fulana voltou…" com a foto redonda (Serena ou a pessoa) no lugar do 🤖.
- **22/11, 09h59 (Bahia), Claude Max — no ar o ba5ffab:** reações com todos os emojis e busca (window.SintoniaEmojis.seletor em menu-mensagem.js; dados em public/telas/emojis-dados.js, baixados só ao abrir). Apaguei no Postgres local as cópias de banco dos agentes (sintonia_galeria_*, sintonia_teste_<nome>) que deixavam a recuperação lenta.
- **22/11, 00h54 (Bahia), Claude Max — no ar o a3d8037:** velocidade — telas fora da primeira vista carregam sob demanda (public/telas/sob-demanda.js; ao criar tela nova que não é da abertura, ponha o <script> dentro do <template id="telas-sob-demanda"> e no GRUPOS do sob-demanda.js) e miniatura desfocada das fotos (migração 750). Todas as demandas do dono feitas; pendências só com ele (ver mensagem de 22/11: número de vendas, CNPJ, Trinks, senha n8n, Evolution MESSAGES_UPDATE, segurança/Cloudflare, bolinha menor?, selo Meta).
- **22/11, 00h24 (Bahia), Claude Max — no ar o 2a16377:** histórico do Instagram/Facebook ao conectar (src/conexoes/historico-meta.ts, migração 760; testado só com a Meta falsa) e calculadora (página de vendas + Agente de IA › Quanto economiza; src/economia-ia/). Rodando: velocidade (telas sob demanda + miniatura desfocada das fotos).
- **21/11, 23h48 (Bahia), Claude Max — no ar o 90c2bc3:** "Sincronizando" em todas as conexões (public/telas/sincronizando.js). Próximo possível: trazer conversas antigas do Instagram/Facebook pela Meta (não existe ainda). Sem agentes rodando.
- **21/11, 23h40 (Bahia), Claude Max — no ar o 1e34bc4:** prints novos da página de vendas (?v=2211), cena Copiloto com balão fantasma, dica da ficha por cima dos balões. Auditoria dos pedidos do dono feita (≈110 de 130 no ar); pendentes com o dono: calculadora na página?, selo Meta Business Partner, bolinha menor?, "API oficial" no Essencial, número de vendas, CNPJ, Trinks, senha n8n, Evolution MESSAGES_UPDATE, segurança/Cloudflare. Rodando: sincronizando (todas as redes).
- **21/11, 23h04 (Bahia), Claude Max — no ar o 779109e:** menu de segurar a mensagem (public/telas/menu-mensagem.js, src/conversa/acoes-mensagem.ts, migração 730). Formatos da Evolution (sendReaction, quoted, updateMessage, deleteMessageForEveryone) testados só com servidor falso: conferir num número real. Pendente do dono: Central de ajuda (depois), trocar "API oficial" no plano Essencial?, Cloudflare (R2 para backup) só com OK.
- **21/11, 22h52 (Bahia), Claude Max — no ar o 1f8a043:** balão de áudio mostra a foto de quem mandou (atendente pelo nome: você, a responsável ou a equipe carregada; IA = foto da Serena).
- **21/11, 22h48 (Bahia), Claude Max — no ar o b465e49:** vistos iguais ao WhatsApp (public/telas/vistos.js; migração 740 aceita entrega "ouvida"; lerStatusEvolution; webhook pede MESSAGES_UPDATE — instâncias que não começam com "sintonia-" precisam ligar o evento à mão) e planos de volta na página de vendas (contratação só pelo WhatsApp). Rodando: menu-mensagem (segurar mensagem, migração 730).
- **21/11, 22h35 (Bahia), Claude Max — no ar o 003b9d5:** barra do topo da conversa só com ícones (Radar com pontinho quando ligado, Agendar com ícone novo, Ligar, Pesquisar, ⋯; vídeo no ⋯); Pensar mais dentro do + da Serena; saída com a logo branca; categoria "Agenda" no menu (Agenda, Rotina, Agendamento online). Rodando: menu-mensagem (segurar mensagem, migração 730), vistos (✓ do WhatsApp e áudio ouvido, migração 740), vendas-planos (planos de volta na página antiga, sem botão flutuante, lançamento 3/3/2027).
- **21/11 21h10 (Bahia), Claude Pro: DESFEITO** o ajuste das 20h55 (foi engano: o dono falava da Assia do Espaço Rainha, não da Serena). Controle da Norte voltou a desligado e as 5 conversas voltaram ao modo de antes. A Sintonia ficou como estava.
- **21/11 20h55 (Bahia), Claude Pro, só configuração (sem código, sem publicar):** a Serena não respondia porque "IA atende primeiro" estava desligado e as conversas ficavam em "Só eu" depois que ela passava para a equipe. Liguei Agentes de IA › Controle na **Norte** (sempre, volta para a IA após 30 min sem resposta da equipe) e passei para a IA 5 conversas paradas desde 20/11. Ela respondeu na hora. Atenção: o WhatsApp da Norte é o número pessoal do Vinícius (ela responde contatos pessoais também); falta a chave do Trinks (não agenda).
- **21/11 17h42 (Bahia):** no ar d7c603c — bolinhas menores. Rodando: etapa-entrada (720: etapa fixa Entrada de leads + grade de automações por etapa).
- **21/11 17h37 (Bahia):** no ar 6c0f40a — notificações modelo C (710), fluidez2 (compressão, prioridade.js, privacidade.js), ajustes de telas no celular. Sem agentes rodando. Propostas pendentes: carregar telas sob demanda; miniatura do WhatsApp desfocada nas fotos.
- **21/11 17h12 (Bahia):** no ar 6eb1a6c — rotas-celular (public/telas/voltar-celular.js; window.SintoniaConfigArea). Rodando: fluidez2 (parte 2: privacidade), notificacoes2 (C por categoria), rotas-celular (2º commit: telas).
- **21/11 16h59 (Bahia):** no ar db3e3bb — capa com foto e atalhos por pessoa (700). Rodando: rotas-celular, fluidez2, notificacoes2 (esperando o dono escolher A/B/C; fazendo a limpeza do servidor).
- **21/11 16h25 (Bahia):** no ar b6309ce — mensagem mandada pelo celular leva o nome da dona / última atendente / "Equipe" (690).
- **21/11 16h18 (Bahia):** no ar 9faf68c — Configurações no celular = modelos 6 + 10 do dono (capa azul-marinho, busca, atalhos, áreas). Computador sem mudança.
- **21/11 15h44 (Bahia):** no ar ed46144 — assinatura da IA (Agente de IA › Comportamento: liga/desliga, nome, começo/fim).
- **21/11 15h34 (Bahia):** no ar f82f122 — chave geral da Serena (src/serena/pausa.ts, iaAtiva = chave && !pausa). Sem agentes rodando.
- **21/11 14h40 (Bahia):** no ar 59870a1 — página de vendas antiga com prints novos (mac-conversas, iphone-conversa, tv-sala). O dono NÃO quer a página nova (branch claude/pagina-vendas-nova fica sem uso).
- **21/11 12h41 (Bahia):** no ar afc2b56 — serena-faz e sem-exemplos (670). Página de vendas nova pronta na branch claude/pagina-vendas-nova (591edbc), ESPERANDO o ok do dono pelos prints antes de juntar/publicar.
- **PENDENTE (dono 21/11, depois):** seção "Ajuda" com tutorial de cada função (fluxos, chatbot, follow-up…): um exemplo só + o passo a passo. Os exemplos prontos saem agora (agente sem-exemplos).
- **21/11 10h35 (Bahia):** no ar e87c484 — sem-pagamento, ligacoes-modos (660), banco-seguranca (630/631), relatorio-dia (650). ATENÇÃO: a Hostinger recusa receita > 8192 letras (gerar-deploy agora tira comentários e falha se passar). Falta do dono: número do WhatsApp de vendas (SINTONIA_WHATSAPP_VENDAS no gerar-deploy), razão social/CNPJ/e-mail LGPD para /privacidade. Recomendações de segurança pendentes do ok dele em docs/SEGURANCA-SERVIDOR.md (firewall, cópia fora do VPS, usuário próprio do Umami). Sem agentes rodando.
- **FEITO 21/11 (só os prints; o dono quis manter a página antiga):** atualizar toda a página de vendas (prints das telas novas e a copy) com o que foi criado: Serena gerente, relatório Dia a dia, ligações, topo igual, gestos, contadores etc. Sem preços (App Store); contato só pelo WhatsApp.
- **21/11 09h58 (Bahia; os horários "Bahia" das 4 linhas de baixo estão 3 h adiantados por engano):** no ar 8f874e9 — + contato-nome (src/contatos/nome.ts, nomes-whatsapp.ts, public/telas/fone.js). Rodando: sem-pagamento, banco-seguranca, relatorio-dia (650), ligacoes-modos (660). n8n-sintonia terminou: fluxos refeitos e DESLIGADOS (falta credenciais; trocar senha do usuário assia-integracao, que vazou no histórico do n8n).
- **21/11 13h05 (Bahia):** no ar ce257bb. Rodando: contato-nome, sem-pagamento (App Store: tira pagamentos, cadastro só por convite, privacidade/termos/excluir conta; falta o WhatsApp do dono), banco-seguranca (migrações 630+), pesquisa Evolution, n8n-sintonia.
- **21/11 12h48 (Bahia):** no ar 38cbd6f — Grupos/Equipe com o topo de Conversas (topo-lista.js). Rodando: agente contato-nome (nome do WhatsApp + número +55 (71) 9xxxx-xxxx; worktree /home/user/wt-contato-nome) e n8n-sintonia.
- **21/11 12h22 (Bahia):** no ar 5eb7335 — + arrastar de lado troca de aba (celular) e ia-completa (migração 610: IA cobre quem desliga o Disponível; ferramentas remarcar/cancelar/mover em qualquer pipeline/produtos/tarefa/retorno/arquivo; ouve áudio e vê foto). Rodando: n8n-sintonia. Aguardando o dono: modelo de Configurações no celular (1–5) e dos contadores sem brilho (1–4).
- **21/11 11h50 (Bahia):** no ar 0a846e8 — chave Disponível pequena ao lado do nome (Configurações no celular). Rodando: agentes ia-completa (600) e n8n-sintonia. Próximo: IA assume as conversas de quem está Indisponível e sabe quantos estão atendendo.
- **21/11 08h20 (Bahia):** no ar 659e1f4 — + mídias direto do WhatsApp (whatsapp-cdn.ts), barra do celular some ao rolar, folha Atendimento e IA modelo 2, rodízio/prazos (570, rodízio desligado por padrão), perdas/saúde/login (580). Sem agentes rodando. Antes de publicação grande: node scripts/carga.mjs.
- **21/11 03h25 (Bahia):** no ar 1f47263 — robustez (550) juntada; pipeline 3 modos e correção de mídia (base64 no webhook) também. Sem agentes rodando. Pendências do dono em docs/PEDIDOS.md (revisão 21/11).
- **21/11 01h45 (Bahia):** no ar 93110f7 — + atendimento-extra (540) e unidades (530). ATENÇÃO: UnidadeId agora é string; use unidadeDe(id)/zUnidade() (src/unidades.ts), nunca listas fixas. Rodando: robustez (550, correções da auditoria).
- **21/11 01h10 (Bahia):** no ar f4e93ae — + conversa-extra (510) e produtos-lead (520). Rodando: unidades (530), atendimento-extra (540), robustez (550, correções da auditoria).
- **21/11 00h20 (Bahia):** no ar 3437a6b — juntados: resgate, rotas-fontes, msg-agendada (470), conversa-ux (ffmpeg p/ áudio no iPhone), crm-topo (480), empresa-conta (490), integracoes (500). Falta só o agente `auditoria` (só docs). Rotas: /app/<tela> (public/telas/rotas.js — tela nova precisa entrar no mapa CAMINHO). O publicar.sh precisa de URL pública para conferir (o /app agora redireciona sem login).
- **20/11 21h35 (Bahia):** no ar 5608cf2 — TODOS os agentes do dia juntados (fluidez, grupos 410, equipe 420, clientes-tags 430, analises, layout-telas, marketing 450). Vistas: `chat-equipe` = chat interno; `acessos` = Atendentes e acessos (a antiga `equipe` ainda existe). Agentes rodando: conversa-ux, msg-agendada (470), auditoria (só docs), grupos v2 (arquivados), crm-topo (480), empresa-conta (490), integracoes (500), rotas-fontes.
- **20/11 19h25 (Bahia):** no ar a8ae1c1 — largura total, sem barra de rolagem, Conversas em cascata. Agentes `grupos` (migração 410) e `equipe` (migração 420) construindo as telas que aparecem na cascata.
- **20/11 19h10 (Bahia):** no ar d058a19 — tempo sem contorno, foto da Serena quando a IA atende. Antes: 963e38f — cronômetro de espera na lista (espera-selo.js) e foto da Serena embutida. Agente `fluidez` (branch claude/fluidez) ainda trabalhando: juntar, testar e publicar.
**Última atualização:** 20/11/2026, 02h10 (Bahia) — Claude da conta do Bruno (Max).

- **No ar:** `producao` = d619be0 ("Configurações" na barra); antes 78d9777 (ver `deploy/no-ar.txt`): Dashboard novo, consertos da auditoria, transcrição grátis,
  cópia diária do banco, monitor (status.n8nimperio.tech) e estatísticas (estatisticas.n8nimperio.tech).
- **Auditoria completa (20/11):** 103 funcionalidades. Lotes 1 e 2 de consertos publicados. Agenda Trinks e cobrança Asaas
  publicadas (validar com chave real). Ligação pelo app: só pela API oficial do WhatsApp (decisão do dono pendente).
- **Aguardando o dono:** modelo do menu "Mais" em cascata (5 modelos enviados); tirar ou não os avisos de falha das
  Movimentações; chave nova do Claude (cadastrar em Conexões › Outras configurações); QR Code do WhatsApp; Trinks; e-mail.
- **Regras do dono:** 5 modelos antes de design; sem animação rodando o tempo todo; cor brilho #0ffcbe→#3aa0ff;
  ícones no padrão do menu; sem zoom no celular; beta interna com um acesso.
