-- conversa-unica (dono 29/11): a mesma cliente numa conversa só, venha por qualquer chip (número de WhatsApp da
-- empresa, de qualquer unidade, Evolution ou API oficial), pelo Instagram ou pelo Messenger.
-- Aditiva: colunas novas, vazias nas linhas antigas (nada muda até alguém juntar ou a cliente trocar de canal).
set local search_path to sintonia;

-- Canais por onde a cliente já falou nesta conversa: [{ canalId, endereco, ultimaCliente, origem? }].
-- endereco = telefone (WhatsApp) ou ig:<IGSID>/fb:<PSID>; ultimaCliente = última mensagem dela por ali (janela de 24 h).
alter table conversas add column if not exists canais jsonb;
-- "Responder por" escolhido pela equipe ({ canalId, endereco }); volta ao último canal da cliente quando ela escreve.
alter table conversas add column if not exists responder_por jsonb;
-- Conversa juntada em outra (a principal). Fica escondida (arquivada_motivo = 'juntada') e serve de ponte:
-- mensagem nova por aquele endereço cai na principal. "Separar" devolve tudo.
alter table conversas add column if not exists juntada_em uuid;
-- "Juntar com a conversa de Fulana?": a cliente informou um telefone que bate com outra conversa.
alter table conversas add column if not exists sugestao_juntar jsonb;
create index if not exists conversas_juntadas on conversas (juntada_em) where juntada_em is not null;

-- Canal de cada mensagem (selinho na conversa) e de que conversa ela veio numa junção (para "Separar").
alter table mensagens add column if not exists canal_id text;
alter table mensagens add column if not exists origem_conversa uuid;
create index if not exists mensagens_origem on mensagens (origem_conversa) where origem_conversa is not null;

-- Registro de cada junção: o que mudou na principal e o que foi movido (para desfazer sem perder nada).
create table if not exists conversa_juntadas (
  id            uuid primary key,
  empresa_id    text not null,
  principal_id  uuid not null references conversas(id) on delete cascade,
  juntada_id    uuid not null references conversas(id) on delete cascade,
  em            timestamptz not null,
  por           text not null default '',
  por_id        text,
  -- Campos da principal antes da junção, tags copiadas e ids movidos por tabela.
  antes         jsonb not null default '{}'::jsonb,
  movidos       jsonb not null default '{}'::jsonb,
  desfeita_em   timestamptz,
  desfeita_por  text
);
create index if not exists conversa_juntadas_principal on conversa_juntadas (principal_id) where desfeita_em is null;
create unique index if not exists conversa_juntadas_uma_ativa on conversa_juntadas (juntada_id) where desfeita_em is null;

-- Configuração por empresa (Mais › Conversa única).
create table if not exists conversa_unica_config (
  empresa_id      text primary key,
  config          jsonb not null,
  atualizada_em   timestamptz not null default now(),
  atualizada_por  text
);
