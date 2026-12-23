# E-mail marketing — como começar (04/12/2026)

O módulo já existe (telas `email.js` e `email-conexoes.js`, servidor `src/email/`). Falta só o serviço de envio.

## Decisão
- Envio pelo **Brevo, por API** (tela: E-mail › Conexões › "Como envia: API Brevo"). A caixa da Hostinger
  (contato@) é um plano de teste com limite de 100 envios por dia: não serve para campanha.
- Grátis até 300 e-mails por dia. Na conta da Sintonia: **por minuto 20, limite por dia 300** (sobe quando o plano subir).

## Passo a passo do dono
1. Criar conta em brevo.com com o e-mail da empresa.
2. Brevo › Remetentes, domínios e IPs › Domínios › Adicionar `imperioprogressivas.com.br`.
   Escolher "configurar manualmente" e mandar um print da tela com os registros (código brevo-code e os 2 DKIM).
   Esses códigos não são senha. A IA lança no DNS da Hostinger e confere.
3. Brevo › Remetentes › Adicionar remetente (ex.: `novidades@imperioprogressivas.com.br`, nome "Império Progressivas").
4. Brevo › SMTP e API › Chaves de API › Gerar chave. Colar **só na Sintonia** (E-mail › Conexões › Adicionar conta ›
   Como envia: API Brevo). Nunca no chat.
5. Na Sintonia: Conferir a conta → Enviar teste para você.

## Antes da 1ª campanha
- O DMARC está `p=none` (ok para começar).
- Começar pequeno (300/dia), primeiro quem já é cliente (etiqueta/etapa Finalizado), depois ampliar.
- Todo e-mail sai com o link de descadastro; quem sai ou quem tem endereço inválido vai para a lista de supressão.
