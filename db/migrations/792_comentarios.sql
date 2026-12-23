-- comentarios (dono 29/11, teste): aba "Comentários" ao lado de Conversas, Grupos e Equipe.
-- Comentários e menções do Instagram e da Página do Facebook (webhooks da Meta e "Buscar comentários recentes").
-- Comentário não é conversa: só vira conversa quando a equipe responde no privado (Direct/Messenger).
-- Escrita para poder rodar de novo sem estragar nada.
set local search_path to sintonia;

-- Liga/desliga e o que vale (uma linha por empresa). Desligada até a gestão ligar.
create table if not exists comentarios_config (
  empresa_id     text primary key,
  ligado         boolean not null default false,
  instagram      boolean not null default true,
  facebook       boolean not null default true,
  avisar         boolean not null default true,     -- aviso no sino quando chega comentário novo
  ia_responde    boolean not null default false,    -- reservado: a Serena ainda só SUGERE (não responde sozinha)
  atualizado_em  timestamptz not null default now(),
  atualizado_por text
);

-- Publicações (post do Instagram/Facebook ou anúncio) onde houve comentário.
create table if not exists comentarios_posts (
  empresa_id   text not null,
  rede         text not null check (rede in ('instagram', 'facebook')),
  post_id      text not null,
  conta_id     text not null,
  link         text,
  legenda      text,                                 -- curta (até 300 letras)
  miniatura    text,                                 -- endereço da imagem na Meta (pode expirar)
  anuncio      boolean not null default false,
  ad_id        text,
  publicado_em timestamptz,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, rede, post_id)
);

create table if not exists comentarios (
  id                  uuid primary key default gen_random_uuid(),
  empresa_id          text not null,
  rede                text not null check (rede in ('instagram', 'facebook')),
  conta_id            text not null,                 -- Instagram Account ID ou Page ID
  unidade             text not null,                 -- unidade da conta (quem vê segue a regra das conversas)
  comentario_id       text not null,                 -- id na Meta
  post_id             text not null,
  pai_id              text,                          -- comentário respondido (id na Meta)
  tipo                text not null default 'comentario' check (tipo in ('comentario', 'mencao')),
  autor_id            text,
  autor_nome          text,
  autor_usuario       text,
  da_loja             boolean not null default false,
  autor_equipe        text,                          -- quem respondeu pela Sintonia
  texto               text not null,
  em                  timestamptz not null,
  anuncio             boolean not null default false,
  oculto              boolean not null default false,
  apagado             boolean not null default false,
  curtido             boolean not null default false,
  lido_em             timestamptz,                   -- lido pela equipe (vale para todos, como uma caixa da loja)
  respondido_em       timestamptz,
  respondido_por      text,
  privado_em          timestamptz,
  privado_conversa_id text,
  criado_em           timestamptz not null default now(),
  unique (empresa_id, rede, comentario_id)
);
create index if not exists comentarios_recentes on comentarios (empresa_id, em desc);
create index if not exists comentarios_do_post on comentarios (empresa_id, rede, post_id, em);
create index if not exists comentarios_nao_lidos on comentarios (empresa_id) where lido_em is null and not da_loja and not apagado;
