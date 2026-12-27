-- trinks-presenca (Fase 2 do plano do dono): o funil e o pós-venda passam a saber se a cliente COMPARECEU, FALTOU ou
-- CANCELOU no sistema de agenda (Trinks), usando os agendamentos que o espelho da agenda e a importação já leem
-- (nenhuma chamada nova ao Trinks). Esta tabela guarda o que já foi visto de cada agendamento, para:
-- 1) agir uma vez só por mudança de status (a equipe pode mover à mão depois; a leitura seguinte não desfaz);
-- 2) contar as visitas do pós-venda (compareceu) e o "voltou" de quem marcou direto no Trinks (situacao 'agendado');
-- 3) saber se a unidade costuma marcar presença no sistema (a regra "Passou o horário" espera o status um pouco).
set local search_path to sintonia;

create table if not exists agenda_presenca (
  empresa_id     text not null,
  unidade        text not null,
  agendamento_id bigint not null,
  situacao       text not null check (situacao in ('compareceu', 'faltou', 'cancelado', 'agendado')),
  conversa_id    uuid,
  inicio         timestamptz,
  acao           text,
  em             timestamptz not null default now(),
  primary key (empresa_id, unidade, agendamento_id)
);

create index if not exists agenda_presenca_conversa on agenda_presenca (conversa_id, inicio) where conversa_id is not null;
create index if not exists agenda_presenca_unidade on agenda_presenca (empresa_id, unidade, em) where situacao in ('compareceu', 'faltou');
