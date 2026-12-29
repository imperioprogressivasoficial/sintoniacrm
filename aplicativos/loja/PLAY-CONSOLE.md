# Play Console: o que responder em cada tela

Conta **Grupo IPG** · https://play.google.com/console · Textos e imagens: `FICHA.md` e pasta `play/`.
Nada vai para revisão sem o pedido explícito do Bruno. Senha: só o Bruno digita.

## 1. Criar app
| Campo | Resposta |
|---|---|
| Nome | Sintonia CRM: atendimento e IA |
| Idioma padrão | Português (Brasil) – pt-BR |
| App ou jogo | App |
| Grátis ou pago | Grátis |
| Declarações | marcar as duas (políticas e leis de exportação dos EUA), depois de o Bruno ler |

## 2. Conteúdo do app
| Tela | Resposta |
|---|---|
| Política de privacidade | https://sintonia.n8nimperio.tech/privacidade |
| Acesso ao app | Parte do app é restrita → adicionar a conta de teste. Instruções: "Recado para quem revisa" da `FICHA.md` |
| Anúncios | Não, o app não tem anúncios |
| Público-alvo | 18 anos ou mais; não atrai crianças |
| App de notícias / Governo / Saúde | Não |
| Recursos financeiros | O app não oferece recursos financeiros |
| Conteúdo gerado por IA | O app tem chat com IA; cada resposta tem "Denunciar", sem sair do app (exigência do Google) |
| ID de publicidade | Não (o arquivo do app não tem a permissão `AD_ID`) |

**Classificação do conteúdo** · e-mail de contato: o Bruno escolhe · categoria: todos os outros tipos de app.
Violência, sexo, palavrão, drogas, apostas: **não**. As pessoas trocam mensagens ou conteúdo pelo app: **sim** (equipe e clientes).
Compartilha a localização com outras pessoas: **não**. Compra de bens digitais no app: **não**.

## 3. Segurança dos dados
- Coleta ou compartilha dados: **sim**. Criptografados no envio: **sim**.
- Criação de conta: o app **não** permite criar conta (o acesso é criado pela empresa; login com conta criada fora do app).
- Pedir exclusão dos dados: **sim** → https://sintonia.n8nimperio.tech/suporte
- Compartilhados com terceiros: **não**, na definição do Google (prestador de serviço que trabalha para o app e envio que a própria pessoa pede não contam). Confira o texto de ajuda da tela antes de marcar.

| Marcar | Finalidade | Obrigatório? |
|---|---|---|
| Informações pessoais: nome, e-mail | Funcionalidade do app, gerenciamento da conta | Sim |
| Informações pessoais: telefone | Funcionalidade do app | Opcional |
| Mensagens: outras mensagens no app | Funcionalidade do app | Sim |
| Fotos e vídeos | Funcionalidade do app | Opcional |
| Áudio: gravações de voz | Funcionalidade do app | Opcional |
| Arquivos e documentos | Funcionalidade do app | Opcional |
| Contatos (clientes cadastrados no CRM; não lê a agenda do celular) | Funcionalidade do app | Sim |
| Atividade no app: outras ações (registro de acesso) | Segurança e prevenção a fraudes | Sim |
| IDs do dispositivo (código do aviso) | Funcionalidade do app | Opcional |

**Não** marcar: localização, dados financeiros, saúde, navegação na web, ID de publicidade.

## 4. Ficha da loja
Categoria **Negócios (Business)**. Nome, descrição curta e completa: `FICHA.md`.
Ícone `play/icone-512.png` · Capa `play/capa-1024x500.png` · Telefone: `play/1-…` a `6-…`, nesta ordem. Vídeo: vazio.

## 5. Produção
1. Países: **só Brasil**.
2. Criar versão → aceitar a Assinatura de apps do Google → enviar `sintonia-1.0.0.aab` → novidades da `FICHA.md` → **Salvar como rascunho**.
3. Integridade do app → copiar o SHA-256 da chave **de assinatura do app** → acrescentar em `public/assetlinks.json` e publicar o site. Sem isso aparece a barra do navegador.

## 6. Travas antes de "Enviar para revisão"
- [ ] Empresa de demonstração ligada (`DEMO_LOJAS=1` em `scripts/gerar-deploy.mjs`) e senha criada em `/demonstracao`. **Uma conta comum não serve:** mesmo a mais limitada vê as conversas reais sem responsável.
- [ ] Recado para quem revisa em **inglês** (o Google exige) e login sem código de confirmação.
- [ ] SHA-256 do Google no site.
- [ ] Teste num Android de verdade: entrar, mandar foto e áudio, receber aviso, excluir conta.
- [ ] Ok do Bruno.
