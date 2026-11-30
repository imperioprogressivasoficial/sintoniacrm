-- pix-sinal (dono 30/11, modelo 1 "Pelo clipe"): cobrar o sinal por Pix dentro da conversa.
-- Configuração por empresa (chave Pix por unidade, valores, mensagem, prazo, etapa ao pagar, comprovante pela IA)
-- e as cobranças (o cartão "Pix do sinal" na conversa: Aguardando → Pago / Cancelado / Vencido).
-- Aditiva: só tabelas novas.
set local search_path to sintonia;

create table if not exists pix_config (
  empresa_id     text primary key,
  config         jsonb not null default '{}'::jsonb,
  atualizada_em  timestamptz not null default now(),
  atualizada_por text not null default ''
);

create table if not exists pix_cobrancas (
  id             uuid primary key,
  empresa_id     text not null,
  conversa_id    uuid not null references conversas(id) on delete cascade,
  unidade        text not null default '',
  valor          numeric(12,2) not null check (valor > 0),
  descricao      text not null default '',
  tipo_chave     text not null,
  chave          text not null,
  recebedor      text not null,
  cidade         text not null,
  -- identificador do Pix (campo 62-05 do BR Code): liga o aviso de um provedor de pagamento à cobrança
  txid           text not null,
  codigo         text not null,
  situacao       text not null default 'aguardando' check (situacao in ('aguardando', 'pago', 'cancelado', 'vencido')),
  -- mensagens enviadas (texto, código e QR): a primeira vira o cartão na conversa
  mensagem_ids   uuid[] not null default '{}',
  criada_em      timestamptz not null,
  criada_por     text not null default '',
  criada_por_id  text,
  vence_em       timestamptz,
  pago_em        timestamptz,
  pago_por       text,
  pago_como      text check (pago_como in ('equipe', 'comprovante', 'provedor')),
  cancelado_em   timestamptz,
  cancelado_por  text,
  -- o que a IA leu do comprovante que a cliente mandou ({ mensagemId, confere, valor, recebedor, chave, motivo, lidoEm })
  comprovante    jsonb,
  -- mensagens da cliente já lidas como possível comprovante
  lidas          uuid[] not null default '{}',
  etapa_ao_pagar text
);
create index if not exists pix_cobrancas_conversa on pix_cobrancas (conversa_id, criada_em);
create index if not exists pix_cobrancas_aguardando on pix_cobrancas (criada_em) where situacao = 'aguardando';
create unique index if not exists pix_cobrancas_txid on pix_cobrancas (empresa_id, txid);
