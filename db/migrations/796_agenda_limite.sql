-- trinks-limite (29/11): o Trinks devolveu 429 "Limit Exceeded" (a cota da chave acabou) e a agenda do CRM ficou sem
-- serviços. A API do Trinks tem 60 chamadas por minuto e 5.000 por mês por chave (padrão; trinks.readme.io › Limites
-- de requisição). Aqui ficam três coisas que precisam sobreviver a uma publicação ou reinício:
-- 1) a lista de serviços e de profissionais de cada estabelecimento (usada quando o sistema está no limite ou fora);
-- 2) o "descanso" da fila (até quando não chamamos o sistema depois de um 429);
-- 3) quantas chamadas fizemos por dia (de gente e de segundo plano), para dividir a cota do mês.
set local search_path to sintonia;

create table if not exists agenda_cache (
  empresa_id    text not null,
  sistema       text not null,
  local         text not null,
  tipo          text not null check (tipo in ('servicos', 'profissionais')),
  itens         jsonb not null,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, sistema, local, tipo)
);

create table if not exists agenda_api_limite (
  empresa_id    text not null,
  sistema       text not null,
  limite_ate    timestamptz,
  passo         int not null default 0,
  motivo        text,
  atualizado_em timestamptz not null default now(),
  primary key (empresa_id, sistema)
);

create table if not exists agenda_api_uso (
  empresa_id text not null,
  sistema    text not null,
  dia        date not null,
  gente      int not null default 0,
  fundo      int not null default 0,
  -- Respostas 429 recebidas no dia.
  limitadas  int not null default 0,
  primary key (empresa_id, sistema, dia)
);
