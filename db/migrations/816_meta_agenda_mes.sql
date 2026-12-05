-- meta-trinks (dono 01/12): a "Meta do mês · Agendamentos" do Dashboard conta os agendamentos cadastrados no mês no
-- sistema de agenda (Trinks) de todas as unidades. Uma linha por unidade e mês, com os ids do Trinks já vistos
-- (src/agenda/meta-mes.ts). Aditiva: só cria a tabela.
set local search_path to sintonia;

create table if not exists meta_agenda_mes (
  empresa_id     text not null,
  unidade        text not null,
  mes            text not null,                -- AAAA-MM
  corte          bigint,                       -- ids do Trinks acima deste foram cadastrados no mês (null = ainda não lido)
  itens          jsonb not null default '{}',  -- { "<id do Trinks>": { "d": "AAAA-MM-DD", "x": 1 (cancelado), "n": 1 (avisado como novo) } }
  passado_ate    date,                         -- último dia que passou e já foi lido inteiro
  perto_em       timestamptz,                  -- última leitura dos próximos 14 dias (espelho ou própria)
  longe_em       timestamptz,                  -- última leitura dos dias 14 a 60
  aviso_em       timestamptz,                  -- último aviso (webhook) do Trinks para a unidade
  atualizado_em  timestamptz not null default now(),
  primary key (empresa_id, unidade, mes)
);
