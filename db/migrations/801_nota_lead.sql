-- nota-lead (dono 30/11, modelo 4 "Chama e gelo"): nota do lead (0 a 100), calor (quente, morno, frio) e o PRÓXIMO PASSO
-- de cada conversa, dados pela IA (ou por uma regra simples, quando a IA está desligada e a empresa pediu a reserva).
-- Uma linha por conversa. `pendente_desde` é a espera (2 min sem mensagem nova) antes de avaliar: o relógio pega as que
-- venceram e limpa a marca na mesma consulta (vale com mais de um processo). `dia`/`avaliacoes_dia` contam as avaliações
-- da IA no dia (limite por conversa por dia). Apagar a conversa apaga a nota.
set local search_path to sintonia;

create table if not exists notas_lead (
  conversa_id     uuid primary key references conversas(id) on delete cascade,
  empresa_id      text not null,
  nota            int check (nota between 0 and 100),
  calor           text check (calor in ('quente', 'morno', 'frio')),
  motivo          text,
  passo           text,
  passo_quando    text,
  passo_feito_em  timestamptz,
  passo_feito_por text,
  origem          text check (origem in ('ia', 'regra')),
  avaliada_em     timestamptz,
  pendente_desde  timestamptz,
  dia             date,
  avaliacoes_dia  int not null default 0,
  atualizada_em   timestamptz not null default now()
);

create index if not exists notas_lead_pendentes on notas_lead (empresa_id, pendente_desde) where pendente_desde is not null;
create index if not exists notas_lead_calor on notas_lead (calor, conversa_id) where calor is not null;

-- Configuração da nota por empresa (liga/desliga, onde aparece, limites, avaliações por dia, modelo).
create table if not exists notas_lead_config (
  empresa_id     text primary key,
  config         jsonb not null default '{}'::jsonb,
  atualizada_em  timestamptz not null default now(),
  atualizada_por text
);
