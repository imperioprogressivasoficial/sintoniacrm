-- agendar-cliente (dono 01/12): "quando vou agendar, buscar se é essa cliente ou não — pelo número e pelo nome — e já
-- mostrar se é ela, para não agendar duplicado ou no cadastro de outra pessoa".
-- A busca do passo "Para quem é?" vai PRIMEIRO na base local (clientes do Trinks importados, clientes já vistos e o
-- vínculo da conversa) e só consulta a API do sistema de agenda quando não acha (a cota do Trinks é de 5.000/mês).
set local search_path to sintonia;

-- Nome do cadastro no Trinks (a importação passa a guardar). Antes só o telefone; o nome vinha da ficha do contato.
alter table trinks_clientes add column if not exists nome text;

-- Clientes do sistema de agenda (Trinks, Avec, AppBarber) que a Sintonia já viu numa consulta ou acabou de cadastrar.
-- Serve de cache: a mesma cliente não gasta outra consulta, e a cliente recém-criada aparece na próxima busca
-- (não cria duplicado). telefone = 55 + DDD + número, só dígitos (nulo quando o sistema não mandou).
create table if not exists agenda_clientes_vistos (
  empresa_id  text not null,
  unidade     text not null,
  sistema     text not null,
  cliente_id  bigint not null,
  nome        text,
  telefone    text,
  visto_em    timestamptz not null default now(),
  primary key (empresa_id, unidade, sistema, cliente_id)
);
create index if not exists agenda_clientes_vistos_telefone on agenda_clientes_vistos (empresa_id, telefone);

-- Conversa ↔ cadastro no sistema de agenda (por unidade e sistema): o que a equipe (ou a IA) usou para agendar.
-- Na próxima vez o Agendar e a IA já usam o mesmo cadastro.
create table if not exists agenda_vinculos (
  empresa_id    text not null,
  conversa_id   text not null,
  unidade       text not null,
  sistema       text not null,
  cliente_id    bigint not null,
  nome          text,
  por           text,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, conversa_id, unidade, sistema)
);
