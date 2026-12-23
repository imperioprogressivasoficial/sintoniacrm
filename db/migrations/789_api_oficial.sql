-- api-oficial (dono 29/11): WhatsApp oficial (Cloud API da Meta, sem BSP) nos números da empresa.
-- Os modelos ficam no catálogo que já existe (transmissao_modelos: um por unidade, nome e idioma).
-- Aqui: qual modelo cada mensagem automática usa fora da janela de 24 h, o registro dos envios pelos números
-- oficiais (para a estimativa de custo do mês) e as tarifas editáveis.
set local search_path to sintonia;

create table if not exists whatsapp_modelo_ligacoes (
  empresa_id      text not null,
  finalidade      text not null,
  modelo          text not null,
  idioma          text not null default 'pt_BR',
  variaveis       jsonb not null default '[]',
  atualizada_em   timestamptz not null default now(),
  atualizada_por  text,
  primary key (empresa_id, finalidade)
);

create table if not exists whatsapp_envios_oficiais (
  id             bigserial primary key,
  empresa_id     text not null,
  canal_id       text not null,
  unidade        text not null,
  categoria      text not null,
  modelo         text,
  dentro_janela  boolean not null default false,
  em             timestamptz not null
);
create index if not exists whatsapp_envios_oficiais_mes on whatsapp_envios_oficiais (empresa_id, em);

create table if not exists whatsapp_oficial_config (
  empresa_id      text primary key,
  tarifas         jsonb not null default '{}',
  atualizada_em   timestamptz not null default now(),
  atualizada_por  text
);
