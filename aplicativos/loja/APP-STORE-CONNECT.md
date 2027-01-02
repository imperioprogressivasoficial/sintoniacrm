# App Store Connect: o que responder em cada tela

https://appstoreconnect.apple.com · Conferido com as regras da Apple de 16/10/2026. Textos: `FICHA.md`. Telas: pasta `apple/`.
Nada vai para revisão sem o pedido explícito do Bruno. **São do Bruno:** senhas, contratos, direitos de conteúdo, chaves e "Enviar para revisão".
Contato da revisão: Vinícius (como no Espaço Rainha).

**Feito em 30/12/2026:** identificador registrado e ficha "Sintonia CRM" criada (Apple ID 6854384184).

**Preenchido em 02/01/2027 (rascunho, nada enviado):** subtítulo, categorias, versão 1.0.0, textos, palavras-chave, suporte, 6 telas (1179 × 2556, valem para todos os iPhones), recado em inglês (partes 1 a 8), contato do Vinícius, lançamento manual, preço grátis, só Brasil, distribuição Pública (exigida pelo pedido de link), Mac e Vision Pro desligados (não testados), política e as 11 respostas de privacidade.
**Também em 02/01:** direitos autorais com o nome da empresa (o mesmo do Espaço Rainha) e o usuário da conta de teste.
**Em branco de propósito, são do Bruno:** "Publicar" na tela de privacidade, direitos de conteúdo, classificação etária e a senha da conta de teste. No recado, falta juntar no fim a parte do vídeo. Uma conta de teste só (direção, vê tudo).

## 1. Identificador (developer.apple.com › Identifiers)
App ID › App · Descrição `Sintonia CRM` · Bundle ID explícito `br.com.imperioprogressivas.sintonia` · Capacidade: **Push Notifications**. Não dá para trocar depois.

## 2. Novo app
iOS · Nome `Sintonia CRM` · Português (Brasil) · SKU `sintonia-crm-ios` · Acesso completo.
Nome já em uso? Parar e perguntar ao Bruno (sugestão: `Sintonia CRM: Atendimento`).

## 3. Informações do app
| Campo | Resposta |
|---|---|
| Subtítulo | Atendimento, funil e agenda |
| Categoria | Negócios · secundária Produtividade |
| Direitos de conteúdo | declaração do Bruno (o app mostra mensagens de clientes da própria empresa) |
| Preço e países | Grátis · só Brasil · sem compra no app |

**Classificação etária.** Controles dos pais e verificação de idade: não. Internet sem restrição: não. Conteúdo gerado por usuários: **sim** (mensagens). Mensagens e chat: **sim**. Publicidade: não. Compartilhar localização, encontros: não. Violência, sexo, drogas, apostas, saúde: nenhum. Escolher **18+** (ferramenta de trabalho para adultos).

## 4. Privacidade do app
Coleta dados: **sim**. Rastreio: **não**, em todos. Todos **ligados à pessoa**; finalidade **Funcionalidade do app**.
| Marcar | O quê |
|---|---|
| Informações de contato | nome, e-mail, telefone |
| Conteúdo do usuário | "E-mails ou mensagens de texto" (as conversas), fotos ou vídeos, áudio, outros conteúdos |
| Contatos | clientes cadastrados no CRM (o app não lê a agenda do iPhone) |
| Identificadores | ID do usuário; ID do dispositivo (código do aviso) |
| Dados de uso | interação com o produto (registro de acesso, para segurança) |

Não marcar: localização, saúde, finanças, navegação, compras, diagnóstico.
Política: https://sintonia.n8nimperio.tech/privacidade

## 5. Versão 1.0.0
Descrição, texto promocional, palavras-chave, suporte: `FICHA.md`. Telas: 6 de `apple/` (1290 × 2796), reduzidas para 1179 × 2556, o tamanho que a Apple exige hoje. iPad: não (o app é só iPhone).
Direitos autorais: `2026 IMPERIO PROGRESSIVAS SALVADOR NORTE LTDA` (a conta está no nome da Tássia).
Lançamento: manual. Criptografia: só a padrão (já declarado no app).

**Informações para a revisão:** login exigido: sim · usuário: a conta de teste · senha: o Bruno digita · observações: "Recado para quem revisa", em inglês, da `FICHA.md`.

## 6. Por que a Apple pode recusar, e o que já temos
| Regra | Situação |
|---|---|
| 2.1 conta de teste que mostre tudo | empresa de demonstração separada (`src/demo/porta-demo.ts`) |
| 3.1.3(c) serviço vendido a empresas | sem preço, plano ou link de compra no app |
| 4.2 não pode ser só um site | avisos da Apple, câmera, áudio, compartilhar arquivo, tela sem internet |
| 1.2 conteúdo de usuários | bloquear e denunciar contato (três pontos da conversa), denunciar mensagem da equipe, denunciar resposta da IA |
| 3.2 app para uma equipe só | decidido em 31/12: distribuição **não listada** (por link), só a equipe da Império (parte 7) |
| 5.1.1(v) excluir conta no app | Minha conta › Privacidade › Excluir minha conta |
| 5.1.2(i) permissão para IA de outra empresa | aviso com "Concordo" antes de usar (`public/telas/na-loja.js`) |
| 5.2.1 marcas de terceiros | fora das telas da loja; dentro do app ainda aparecem logos (WhatsApp, Instagram, Meta, Trinks…) nas Conexões e nas conversas: decisão do Bruno |
| 5.2.2 usar outro serviço só do jeito que ele permite | no app, só o WhatsApp **oficial**; o WhatsApp por QR Code fica no navegador |

## 7. Distribuição por link (não listada)
Conferido em 31/12 nas páginas da Apple.
1. Preços e disponibilidade › Métodos de distribuição: deixar em **Pública**. Não marcar "Privada": depois de aprovado não dá para trocar, e teria de criar outra ficha.
2. As observações da revisão já dizem que o app é para distribuição não listada (parte 1 do recado em inglês).
3. Enviar o app para revisão (só com o "pode enviar" do Bruno). Versão final, não de teste: a Apple recusa pedido de versão beta ou de app que não foi enviado.
4. Logo depois, mandar o formulário https://developer.apple.com/contact/request/unlisted-app/ com o texto da `FICHA.md`. É um pedido em nome da conta: o Bruno confere antes.
5. **Lançamento manual**: só lançar depois de a distribuição aparecer como "App não listado"; assim o app nunca fica na busca.
6. O link sai na mesma tela. Quem tiver o link consegue baixar, mas só entra quem tem acesso criado pela administração.

## 8. Travas antes de "Enviar para revisão"
- [ ] Os 4 segredos da Apple no GitHub deste repositório (Bruno) e a versão enviada ao TestFlight (`aplicativos/LEIA.md`).
- [ ] Sintonia com estas mudanças publicada, com a demonstração ligada, e a senha da conta de teste criada.
- [ ] Teste num iPhone de verdade (TestFlight): entrar, foto, áudio, aviso, baixar arquivo, denunciar resposta da IA, excluir conta.
- [x] Telas refeitas a partir da demonstração, sem logo de outra empresa (30/12).
- [x] "Pode enviar" do Bruno: em 02/01 ele liberou o envio para revisão quando estiver completo. Declarações continuam dele.
