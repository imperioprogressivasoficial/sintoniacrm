# Aplicativos da Sintonia (Android e iPhone)

Os dois abrem a Sintonia que está no ar em `https://sintonia.n8nimperio.tech/app`. Mudou o sistema, mudou nos dois:
só se envia versão nova às lojas quando muda algo **desta pasta**.

| | Android (`android/`) | iPhone (`ios/`) |
|---|---|---|
| Tipo | Trusted Web Activity (tela cheia pelo Chrome) | Swift + WKWebView |
| Avisos | os mesmos do navegador, sem configurar nada | APNs (`src/notificacoes/apns.ts`); chave em Conexões › Avisos no iPhone |
| Compilar | `gradle bundleRelease` (Linux) | GitHub Actions num Mac (`.github/workflows/aplicativo-iphone.yml`) |

Dentro do app a página de vendas (preços) não abre: `public/contato-publico.js` e a casca do iPhone mandam para o login.

## Android
1. `versionCode` sobe 1 a cada envio (`android/app/build.gradle`).
2. Compilar com `ANDROID_HOME`, `SINTONIA_ANDROID_CHAVE` (arquivo .jks) e `SINTONIA_ANDROID_SENHA`. Sai em `app/build/outputs/bundle/release/app-release.aab`.
3. A **chave de envio** fica com o Bruno, fora do repositório (que é público). Perdeu? O Google troca em Integridade do app.
4. Depois do primeiro envio, copie o SHA-256 da **assinatura do Google** (Integridade do app) para `public/assetlinks.json`, junto do que já está lá, e publique o site. Sem isso o app mostra a barra do navegador.

## iPhone
1. Conta Apple Developer da empresa → criar o app no App Store Connect com o identificador da ficha.
2. App Store Connect › Usuários e acesso › Integrações: chave de API com função **Admin**. No GitHub (Settings › Secrets › Actions): `APPLE_EQUIPE_ID`, `APPLE_API_CHAVE_ID`, `APPLE_API_EMISSOR`, `APPLE_API_CHAVE` (conteúdo do .p8).
3. Enviar para o TestFlight: `git tag iphone-v1.0.0-1 && git push origin iphone-v1.0.0-1` (o último número sobe a cada envio).
4. Avisos: Keys › nova chave com Apple Push Notifications; colar em Conexões › Avisos no iPhone.

## Antes de mandar para revisão
- [ ] Versão com `/.well-known/assetlinks.json` e avisos do iPhone publicada no servidor.
- [ ] Empresa de demonstração **separada** para a conta de teste (a conta do revisor não pode ver cliente de verdade).
- [ ] Repositório privado.
- [ ] Testar num Android e num iPhone de verdade: entrar, mandar foto e áudio, receber aviso, baixar arquivo, excluir conta.
- [ ] Telas de `loja/` refeitas se o menu mudar (clientes fictícias, sem fotos de pessoas).
- [ ] Enviar só com pedido explícito do Bruno.
