-- rastreio-agendado: cada agendamento de verdade (IA, equipe, etapa "Agendado", mensagem "Agendamento confirmado",
-- horário marcado direto na agenda) fica registrado uma vez só, com um event_id fixo.
-- Serve para: (1) o evento "Schedule" da API de Conversões da Meta não sair repetido;
-- (2) a Central de criativos contar quantos agendamentos cada anúncio trouxe;
-- (3) o webhook "lead.agendou" (n8n e afins) sair uma vez por agendamento.
-- Sem dado pessoal aqui: só ids, datas, valor e o nome do serviço.
set local search_path to sintonia;

create table if not exists agendamentos_rastreio (
  event_id     text primary key,
  conversa_id  uuid not null references conversas(id) on delete cascade,
  em           timestamptz not null default now(),
  inicio       timestamptz,
  valor        numeric(12, 2),
  servico      text,
  por          text not null,
  -- 'fila' = foi para a fila da API de Conversões; 'fora' = envio desligado ou a conversa não entra.
  capi         text not null default 'fora' check (capi in ('fila', 'fora'))
);
create index if not exists agendamentos_rastreio_conversa on agendamentos_rastreio (conversa_id, em desc);
