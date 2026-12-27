# WhatsApp oficial (Cloud API da Meta), direto, sem intermediário

Decisão do dono (29/11/2026): os 2 números oficiais da Império usam a **API oficial do WhatsApp direto na Meta**
(sem BSP), para o atendimento com a IA (Serena) e as automações. Este guia é o passo a passo para ligar e o resumo
do que a Sintonia faz sozinha. O mesmo passo a passo aparece na tela **Mais › Conexões › WhatsApp oficial (Meta)**.

> Segredos (token e App Secret) ficam **só no banco**, salvos pela tela de Conexões. Nunca no código nem no GitHub.

## O que a Sintonia faz

- **Mensagens normais**: dentro das 24 horas depois da última mensagem da cliente, a IA e a equipe escrevem
  livremente (texto, foto, áudio).
- **Fora das 24 horas**: a Meta só deixa passar **modelo aprovado**. A Sintonia manda sozinha o modelo ligado a cada
  mensagem automática (confirmação de presença, lembrete, follow-up, pós-venda, automações, follow-up antigo da IA),
  com as variáveis preenchidas (nome, data, hora, unidade…). Sem modelo ligado ou aprovado, **nada sai** e o motivo
  fica registrado (no histórico do follow-up, na execução da automação ou nas falhas da conversa).
- **Botões do modelo** ("Confirmar" / "Preciso remarcar") chegam como mensagem da cliente e a confirmação de agenda
  entende como sempre (igual a responder 1 ou 2).
- **Modelos pela Sintonia**: Conexões › WhatsApp oficial › *Modelos do WhatsApp oficial* lista os modelos de cada
  número (nome, categoria, idioma, situação: aprovado, em análise, recusado com o motivo), cria e manda para
  aprovação, edita e apaga. A situação se atualiza sozinha: pelo aviso da Meta (webhook) e por uma consulta a cada
  15 minutos enquanto houver modelo em análise (senão, a cada 6 horas). O botão **Atualizar agora** consulta na hora.
- **Kit pronto** (botão *Criar modelos sugeridos*): cria só os que ainda não existem e já liga cada um à mensagem certa.
- **Custo estimado do mês**: mensagens enviadas pelos números oficiais por categoria × tarifa (editável na tela).

## Passo a passo (uma vez)

### 1. Gerenciador de Negócios da Meta
1. Entre em **business.facebook.com** com o Facebook do dono e crie (ou abra) o **portfólio da empresa**
   (Gerenciador de Negócios). Use o nome e o CNPJ certos: a Meta confere na verificação.

### 2. App da Meta e a conta do WhatsApp (WABA)
1. Em **developers.facebook.com › Meus apps › Criar app**, escolha o tipo **Business (Empresa)** e ligue ao portfólio.
2. No painel do app, **Adicionar produto › WhatsApp**. A Meta cria a **conta do WhatsApp Business (WABA)** se ainda
   não existir. Os 2 números podem ficar na mesma WABA (os modelos valem para os dois) ou em WABAs separadas.

### 3. Registrar (ou migrar) cada número
Em **WhatsApp › Configuração da API › Adicionar número de telefone**: nome de exibição, categoria, o número e o código
por SMS ou ligação. Atenção com número que já é usado hoje:
- **Número no WhatsApp Business do celular**: é preciso apagar a conta do WhatsApp nesse celular
  (Configurações › Conta › Apagar conta) antes de registrar, ou usar a opção de migrar do aplicativo quando a Meta
  oferecer. As conversas do celular **não vêm junto**.
- **Número em outro CRM ou BSP** (outra plataforma de WhatsApp): duas saídas.
  1. Pedir para eles **desconectarem/excluírem o número** da conta deles; depois registrar aqui como número novo.
  2. Pedir a **migração do número para a sua WABA** (migração entre WABAs): o BSP antigo libera, você inicia a
     migração na sua WABA e confirma com o código. O número continua o mesmo e mantém o nome aprovado e a qualidade.
     Os modelos **não** migram: crie de novo (o kit da Sintonia faz isso).
  Enquanto o número estiver ativo no outro lugar, a Meta não deixa registrar aqui.
- **Quer testar antes?** Use um chip novo só para a API oficial e mude o principal depois.

### 4. Token permanente (Usuário do Sistema)
1. **Configurações do negócio › Usuários › Usuários do sistema › Adicionar**: crie um usuário do sistema com papel
   **Administrador**.
2. **Atribuir ativos**: o app (controle total) e a conta do WhatsApp (controle total).
3. **Gerar novo token**: escolha o app, validade **Nunca** e as permissões `whatsapp_business_messaging` e
   `whatsapp_business_management`. Copie o token (ele só aparece uma vez).

### 5. Os números de identificação
- **WhatsApp › Configuração da API**: copie o **Phone Number ID** (identificação do número) e o
  **WhatsApp Business Account ID** (WABA ID).
- **Configurações do app › Básico**: clique em *Mostrar* na **Chave secreta do app (App Secret)** e copie.

### 6. Webhook
1. Na Sintonia, em Conexões › WhatsApp oficial, copie a **URL do webhook** e o **Verify Token** da loja.
2. No app da Meta, **WhatsApp › Configuração › Webhook › Editar**: cole a URL e o Verify Token e salve.
3. Em **Campos do webhook**, assine **`messages`** (mensagens e avisos de entrega) e
   **`message_template_status_update`** (aviso de modelo aprovado ou recusado). Se quiser, também
   `template_category_update` (a Meta avisa quando muda a categoria de um modelo).

### 7. Verificação do negócio e forma de pagamento
- **Configurações do negócio › Central de segurança › Verificação da empresa**: envie os documentos. Sem ela, a Meta
  limita os envios e o nome de exibição.
- **WhatsApp Manager › Visão geral › Cobrança (Configurações de pagamento)**: cadastre o cartão. Sem forma de
  pagamento, modelos de marketing e utilidade não saem.

### 8. Colar tudo na Sintonia
**Mais › Conexões › WhatsApp oficial (Meta)**, no cartão de cada número (os mesmos nomes da tela):
- **Phone Number ID**, **WhatsApp Business Account ID**, **Token de acesso** (o token permanente) e **App Secret**.
- Toque em **Salvar** e em **Testar**. Depois, em **Usar este número**. Para o segundo chip, **+ Outro número oficial**.
- Os chips são **gerais** (dono 23/12): atendem todas as lojas; a conversa nasce sem loja e a cliente escolhe.

### 9. Modelos
1. Em *Modelos do WhatsApp oficial*, toque em **Criar modelos sugeridos**. Eles vão para a análise da Meta (de
   minutos a 1 dia).
2. Confira em **Quando usar cada modelo** qual modelo cada mensagem automática usa e o que vai em cada variável
   (ex.: *Confirmação de presença → confirmacao_presenca_vespera*, {{1}} = data, {{2}} = hora, {{3}} = unidade).
3. Recusado? O motivo aparece no cartão. Ajuste o texto e toque em **Editar** (vai para análise de novo).

## O kit sugerido

| Modelo | Categoria | Ligado a | Variáveis |
|---|---|---|---|
| `confirmacao_presenca_vespera` | Utilidade | Confirmação de presença | data, hora, unidade · botões Confirmar / Preciso remarcar |
| `lembrete_do_dia` | Utilidade | Lembrete do dia (e o de quem já confirmou; lembrete de 2 h da IA) | primeiro nome, hora, unidade · mesmos botões |
| `agendamento_confirmado_<unidade>` | Utilidade | (para a equipe mandar) | data, hora · texto 👑 de cada unidade (Jeito de atender) |
| `cancelado_sem_confirmacao` | Utilidade | (para a equipe mandar) | data, hora |
| `retomar_conversa` | Utilidade | Follow-up "Não respondeu" de ~1 dia; follow-up de 1 dia da IA | primeiro nome |
| `followup_3_dias` | Marketing | Follow-up "Não respondeu" de ~3 dias; follow-up de 3 dias da IA | primeiro nome |
| `posvenda_agradecimento` | Marketing | Pós-venda: Conscientização (1ª mensagem) | primeiro nome |
| `posvenda_retorno_30_dias` | Marketing | Pós-venda: Retorno 30 dias | primeiro nome |
| `posvenda_manutencao_60_dias` | Marketing | Pós-venda: Manutenção 60 dias | primeiro nome, unidade |
| `posvenda_retorno_90_dias` | Marketing | Pós-venda: Retorno 90 dias | primeiro nome |
| `sentimos_sua_falta` | Marketing | Pós-venda: Inativa | primeiro nome |

Regras seguidas: utilidade fala só do horário da cliente (sem oferta nem tom de venda, senão a Meta recusa ou muda
para marketing); variável nunca no começo nem no fim do texto e sempre com exemplo; sem emoji de rosto; nomes em
minúsculas_com_sublinhado. A Meta pode mudar a categoria de `retomar_conversa` para marketing: a tela mostra a
categoria que a Meta definiu e o custo usa essa.

## Custo (estimativa)

A tela soma as mensagens que a Sintonia mandou no mês pelos números oficiais, por categoria, e multiplica pela tarifa
do Brasil (editável): marketing R$ 0,3217, utilidade R$ 0,035, serviço R$ 0,035 depois de 1.000 grátis por número.
Utilidade dentro da janela de 24 h não entra na conta (a Meta não cobra). É **só estimativa**: o valor de verdade
está na fatura da Meta (WhatsApp Manager › Cobrança). Observação: pela tabela da Meta de 2025/2026, as respostas de
serviço dentro da janela são gratuitas; se for o caso, ponha a tarifa de serviço em 0 na tela.

## Onde está no código

- `src/api-oficial/`: catálogo, kit, ligações, uso automático (`resolver`), custo e rotas `/api/api-oficial/...`.
- `src/app/sintonia.ts`: `enviarAutomatico(c, texto, autor, { finalidade, valores })` e `precisaModelo(c)`; o
  registro de cada envio oficial (custo) fica em `enviarCom`.
- `src/followup/followup.ts`, `src/automacoes/automacoes.ts`: dizem a finalidade de cada envio.
- `src/server.ts`: webhook `message_template_status_update` (assinado pelo App Secret da unidade dona da WABA).
- `public/telas/modelos-oficiais.js`: a tela. Migração `db/migrations/789_api_oficial.sql`.
