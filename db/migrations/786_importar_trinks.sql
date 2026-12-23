-- importar-trinks (dono 28/11): "alimentar o CRM com a base toda de clientes do Trinks".
-- A importação lê os clientes de cada estabelecimento do Trinks e preenche a ficha do contato (sintonia.contatos),
-- sem conversa, sem mensagem e sem automação. Aqui ficam: o andamento (para continuar de onde parou), a ligação
-- telefone ↔ cliente do Trinks por unidade e os atendimentos concluídos (visitas), para o perfil da cliente.
set local search_path to sintonia;

-- Uma linha por empresa: configuração, andamento e o resumo da última rodada (só contagens, sem dados pessoais).
create table if not exists trinks_importacao (
  empresa_id          text primary key,
  manter_sincronizado boolean not null default true,
  -- A primeira importação automática (uma vez só depois de subir) já foi reservada.
  inicial_em          timestamptz,
  situacao            text not null default 'parada' check (situacao in ('parada', 'rodando', 'pronta', 'erro')),
  progresso           jsonb,
  resumo              jsonb,
  ultima_completa_em  timestamptz,
  ultima_sinc_em      timestamptz,
  atualizado_em       timestamptz not null default now()
);

-- Cliente do Trinks por unidade. telefone nulo = cliente sem telefone válido (guardada à parte, sem ficha).
create table if not exists trinks_clientes (
  empresa_id    text not null,
  unidade       text not null,
  cliente_id    bigint not null,
  telefone      text,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, unidade, cliente_id)
);
create index if not exists trinks_clientes_telefone on trinks_clientes (empresa_id, telefone);

-- Atendimentos concluídos no Trinks (um por agendamento), dos últimos 24 meses.
create table if not exists trinks_visitas (
  empresa_id     text not null,
  unidade        text not null,
  agendamento_id bigint not null,
  cliente_id     bigint not null,
  dia            date not null,
  primary key (empresa_id, unidade, agendamento_id)
);
create index if not exists trinks_visitas_cliente on trinks_visitas (empresa_id, unidade, cliente_id, dia desc);

-- Resumo por contato (o que o perfil da cliente usa): unidades, ids no Trinks, visitas nos últimos 12 meses e a última visita.
create or replace view trinks_clientes_resumo as
with v as (
  select empresa_id, unidade, cliente_id,
         count(*) filter (where dia >= (current_date - interval '12 months')::date) as visitas_ano,
         max(dia) as ultima_visita
    from trinks_visitas
   group by empresa_id, unidade, cliente_id
)
select c.empresa_id,
       c.telefone,
       array_agg(distinct c.unidade order by c.unidade) as unidades,
       jsonb_object_agg(c.unidade, c.cliente_id) as ids_trinks,
       coalesce(sum(v.visitas_ano), 0)::int as visitas_ano,
       max(v.ultima_visita) as ultima_visita
  from trinks_clientes c
  left join v using (empresa_id, unidade, cliente_id)
 where c.telefone is not null
 group by c.empresa_id, c.telefone;
