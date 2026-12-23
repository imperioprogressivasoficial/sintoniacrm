-- historico-conversa (dono 01/12): linhas no meio da conversa com a mudança de etapa, as ligações e a troca de
-- responsável. As linhas são montadas na hora a partir do que já fica gravado (eventos, chamadas, perdas); aqui só
-- fica o liga/desliga de cada empresa (Configurações › Atendimento › Histórico na conversa). Aditiva.
set local search_path to sintonia;

create table if not exists historico_conversa_config (
  empresa_id     text primary key,
  config         jsonb not null default '{}',
  atualizada_em  timestamptz not null default now(),
  atualizada_por text not null default ''
);
