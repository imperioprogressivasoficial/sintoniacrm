# Play Console: o que responder em cada tela

Conta **Grupo IPG** · https://play.google.com/console · Textos e imagens: `FICHA.md` e pasta `play/`.
Nada vai para revisão sem o pedido explícito do Bruno. Senha: só o Bruno digita.

## 0. Caminho escolhido (31/12): só a equipe da Império, por **teste interno**
O dono decidiu: por enquanto só a Império usa. O Google não tem "loja só por link" como a Apple. O que existe (ajuda do Play Console, lida em 31/12):

| Caminho | Quem instala | Por que sim ou não |
|---|---|---|
| **Teste interno** ← este | até 100 pessoas, pelo e-mail do Google, com um link | não aparece na busca; dá para começar antes de terminar a configuração do app; dispensa a Segurança dos dados; pode sair sem revisão |
| Teste fechado | listas de até 2.000 pessoas ou um Grupo do Google | reserva: se passar de 100 pessoas ou se quisermos o nome definitivo; pede a configuração das partes 2 a 4 |
| App privado (Google Play gerenciado) | aparelhos administrados pela empresa | exige gestão dos celulares da equipe, e nunca vira público (teria de ser outro app) |
| Produção | qualquer pessoa no Brasil | só quando a Sintonia atender outras empresas; partes 2 a 6 |

Limites do teste interno: o Google chama de teste, e até a primeira revisão o app pode aparecer com um **nome temporário** na Play Store. Encerrar o teste não apaga o app de ninguém, só para as atualizações. A ajuda não fala em prazo de validade.

**Passo a passo**
1. Criar o app (parte 1). As duas declarações são do Bruno.
2. Testar e lançar › Testes › **Teste interno** › aba Testadores › Criar lista de e-mails `Equipe Império` com os e-mails do Google de quem usa Android. E-mail de feedback: o que o Bruno escolher.
3. Criar nova versão › aceitar a Assinatura de apps do Google (é do Bruno) › enviar `sintonia-1.0.0.aab` (está com ele) › novidades da `FICHA.md` › salvar.
4. Integridade do app › copiar o SHA-256 da chave **de assinatura do app** › acrescentar em `public/assetlinks.json` e publicar o site. Sem isso o app abre, mas com a barra do navegador.
5. Com o ok do Bruno: lançar o teste interno, copiar o link e entregar a ele com o texto "Para a equipe instalar" da `FICHA.md`. O link pode levar algumas horas na primeira vez.

Neste caminho **não** travam a saída do Android: conta de teste e empresa de demonstração, fichas das partes 2 a 4 e telas. Continuam valendo para a Apple e para a produção.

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

## 5. Produção (só quando o app for aberto a outras empresas)
1. Países: **só Brasil**.
2. Criar versão → aceitar a Assinatura de apps do Google → enviar `sintonia-1.0.0.aab` → novidades da `FICHA.md` → **Salvar como rascunho**.
3. Integridade do app → copiar o SHA-256 da chave **de assinatura do app** → acrescentar em `public/assetlinks.json` e publicar o site. Sem isso aparece a barra do navegador.

## 6. Travas antes de "Enviar para revisão" (teste fechado ou produção)
- [ ] Empresa de demonstração ligada (`DEMO_LOJAS=1` em `scripts/gerar-deploy.mjs`) e senha criada em `/demonstracao`. **Uma conta comum não serve:** mesmo a mais limitada vê as conversas reais sem responsável.
- [ ] Recado para quem revisa em **inglês** (o Google exige) e login sem código de confirmação.
- [ ] SHA-256 do Google no site.
- [ ] Teste num Android de verdade: entrar, mandar foto e áudio, receber aviso, excluir conta.
- [ ] Ok do Bruno.
