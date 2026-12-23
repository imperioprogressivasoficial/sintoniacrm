-- disputa (dono 28/11): "puxar o lead" entre a IA e a equipe, trava da IA até agendar e placar IA × equipe.
-- Configuração por empresa; um "lance" por rodada de lead (no máximo um ativo por conversa);
-- interrupções ("Entrar mesmo assim") e ajudas (a IA entrou por um sinal, quem agendou sem ter puxado).
set local search_path to sintonia;

create table if not exists disputa_config (
  empresa_id      text primary key,
  config          jsonb not null,
  atualizada_em   timestamptz not null default now(),
  atualizada_por  text
);

create table if not exists disputa_lances (
  id                    uuid primary key,
  empresa_id            text not null,
  conversa_id           uuid not null references conversas(id) on delete cascade,
  unidade               text not null,
  aberto_em             timestamptz not null,
  prazo_ate             timestamptz not null,
  puxado_por            text,
  puxado_nome           text,
  puxado_em             timestamptz,
  primeira_resposta_em  timestamptz,
  agendou_em            timestamptz,
  liberado_em           timestamptz,
  liberado_motivo       text,
  encerrado_em          timestamptz,
  encerrado_motivo      text
);
create unique index if not exists disputa_lances_um_ativo on disputa_lances (conversa_id) where encerrado_em is null;
create index if not exists disputa_lances_periodo on disputa_lances (empresa_id, aberto_em);

create table if not exists disputa_eventos (
  id           uuid primary key,
  empresa_id   text not null,
  lance_id     uuid not null references disputa_lances(id) on delete cascade,
  conversa_id  uuid not null references conversas(id) on delete cascade,
  tipo         text not null check (tipo in ('interrompeu', 'ajudou')),
  por_id       text,
  por_nome     text not null default '',
  alvo_id      text,
  alvo_nome    text,
  motivo       text not null default '',
  texto        text,
  em           timestamptz not null
);
create index if not exists disputa_eventos_periodo on disputa_eventos (empresa_id, em);
create index if not exists disputa_eventos_lance on disputa_eventos (lance_id);
