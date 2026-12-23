# Comentários do Instagram e do Facebook (aba "Comentários")

Teste pedido pelo dono em 29/11: uma 4ª aba ao lado de **Conversas, Grupos e Equipe**, com os comentários das
redes sociais. Começa **desligada**; a gestão liga em **Mais › Atendimento › Comentários das redes**
(ou no ⚙ da própria aba).

## O que faz
- Recebe os comentários do **Instagram** (comentários e menções `@loja`) e da **Página do Facebook**
  (comentários nos posts e nos anúncios), pelo webhook da Meta.
- **Buscar comentários recentes** (⟳ na aba, só gestão): traz os comentários das 10 últimas publicações de cada conta.
  Ao ligar a aba isso acontece sozinho. Os antigos (mais de 48 h) entram como lidos.
- Lista **por comentário** (mais recentes) ou **por post** (miniatura + legenda), filtro por rede, **Sem resposta**,
  **Não lidos** e busca. O número de não lidos aparece na aba e no menu lateral.
- Em cada comentário: **Responder** (em público), **No privado** (Direct/Messenger), **Ocultar/Mostrar**,
  **Curtir** (só Facebook: o Instagram não deixa por aplicativo), **Lido/Não lido** e **Serena sugere**
  (a Serena só sugere; ninguém responde sozinho nesta fase. A opção "IA responde comentários" fica desligada para depois).
- **No privado**: a mensagem vai para o Direct/Messenger da pessoa e a conversa **cai em Conversas**, com o comentário
  como primeira mensagem. A origem do lead fica **Instagram** ou **Facebook**, ou **Anúncio (Meta)** quando o post é anúncio.
  A Meta deixa **uma** resposta privada por comentário, **até 7 dias** depois dele.
- Aviso no sino ("Comentário novo nas redes") para quem vê a unidade da conta. Cada pessoa pode desligar nas notificações.

## Quem pode
- **Ver**: a mesma regra de Grupos — quem vê a unidade ligada à conta (Conexões › Instagram Direct / Facebook Messenger).
- **Responder, no privado, ocultar, curtir, Serena sugere**: quem tem a permissão **Responder clientes**.
- **Ligar/desligar, escolher as contas e buscar os recentes**: gestão (gerência, direção, administração).

## Passo a passo na Meta
1. Ligue o **Instagram Direct** e o **Facebook Messenger** em **Mais › Conexões** (token, ids e App Secret).
   Os comentários usam as mesmas contas.
2. No app da Meta (developers.facebook.com › seu app › **Webhooks**), assine os campos:
   - **Instagram**: `comments` e `mentions`
   - **Página**: `feed`
   As URLs são as mesmas das mensagens: `https://SEU-ENDERECO/webhook/instagram` e `https://SEU-ENDERECO/webhook/messenger`
   (mesmo Verify Token mostrado em Conexões). A assinatura `X-Hub-Signature-256` é conferida com o App Secret.
3. O token precisa das permissões: `instagram_manage_comments`, `pages_manage_engagement`, `pages_read_engagement`
   (além das de mensagens que já usa: `instagram_manage_messages`, `pages_messaging`).
   Com login do Instagram (token "IG…"): `instagram_business_manage_comments`.
4. Ligue a aba e toque em **Buscar comentários recentes**.

## Onde está no código
- `src/comentarios/meta-comentarios.ts` — leitura do webhook e Graph API (responder, privado, ocultar, curtir, recentes, menções).
- `src/comentarios/comentarios.ts` — regras (o que entra, lido, resposta privada → conversa, origem).
- `src/comentarios/armazem.ts` — banco (migração `db/migrations/792_comentarios.sql`).
- `src/comentarios/rotas.ts` — `/api/comentarios/...`.
- `public/telas/comentarios.js` — a tela; ganchos em `public/app.html` (`/* comentarios */`) e `public/telas/conversas-abas.js`.
- Webhook: `src/conexoes/sociais.ts` passa o corpo (já com a assinatura conferida) para a aba.

## Limites conhecidos
- Comentários de anúncios "escuros" (que não aparecem no feed) chegam pelo webhook, mas a busca dos recentes lê só o feed.
- "Anúncio" no Facebook é detectado quando a Meta informa (post não publicado ou impulsionamento ativo); no Instagram,
  pelo `ad_id`/`media_product_type = AD`.
- Menção em publicação de outra pessoa: só responder em público (não dá para ocultar nem responder no privado).
