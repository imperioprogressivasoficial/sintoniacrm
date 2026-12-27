-- reorganizar-funil (dono 28/11): "Reorganizar o pipeline com a IA". A IA lê as conversas e põe cada uma na etapa certa
-- do funil "Atendimento", em silêncio (nenhuma automação nem mensagem). Roda sozinha uma vez ao subir e a gestão pode
-- rodar de novo pelo menu ⋯ do Pipeline.
set local search_path to sintonia;

-- Cada rodada (chave 'inicial' = a automática, uma vez só; 'manual:<data>' = pela tela). O resumo só tem contagens.
create table if not exists reorganizacoes (
  empresa_id text not null,
  chave      text not null,
  rodada_em  timestamptz not null default now(),
  resumo     jsonb not null default '{}'::jsonb,
  primary key (empresa_id, chave)
);
create index if not exists reorganizacoes_ultima on reorganizacoes (empresa_id, rodada_em desc);

-- Marcações de etapa feitas em silêncio pela reorganização: "parada na etapa" das automações não conta essas
-- (enquanto a conversa estiver na mesma marcação; se ela mudar de etapa depois, vale normal).
create table if not exists reorganizacao_marcas (
  conversa_id uuid not null,
  tag_id      uuid not null,
  marcada_em  timestamptz not null,
  primary key (conversa_id, tag_id)
);
