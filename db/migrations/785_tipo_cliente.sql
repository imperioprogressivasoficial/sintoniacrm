-- tipo-cliente (dono 28/11): ícone antes do nome da cliente em Conversas (lista, topo da conversa e ficha):
-- ✦ Cliente nova · casa Da casa · coroa Fiel (meta de visitas no ano) · relógio Sumida (muitos dias sem vir).
-- O perfil fica por telefone (todas as conversas do mesmo número têm o mesmo tipo) e é preenchido em segundo plano
-- (agenda pelo telefone + histórico da Sintonia + importação da base da agenda). Aditiva: não mexe no que existe.
set local search_path to sintonia;

create table if not exists perfil_cliente (
  empresa_id     text not null,
  telefone       text not null,
  -- Tipo calculado na última gravação (a tela recalcula com a regra atual: meta e dias para "sumida").
  tipo           text not null check (tipo in ('nova', 'casa', 'fiel', 'sumida')),
  -- Visitas (dias com atendimento) nos últimos 12 meses e o dia da última visita (AAAA-MM-DD, horário da Bahia).
  visitas_ano    int not null default 0 check (visitas_ano >= 0),
  ultima_visita  date,
  -- Tem cadastro na agenda (ou já foi atendida pela Sintonia).
  tem_cadastro   boolean not null default false,
  -- De onde veio a última gravação: agenda, sintonia, importacao.
  fonte          text,
  -- Quando foi conferido de verdade (vazio = conferir de novo logo).
  atualizado_em  timestamptz,
  -- Última tentativa (a agenda não respondeu: tenta depois).
  tentado_em     timestamptz,
  primary key (empresa_id, telefone)
);

-- Dias sem vir para a cliente contar como "sumida" (padrão 120), junto da meta de visitas do pós-venda.
alter table pos_venda_config add column if not exists dias_sumida int not null default 120 check (dias_sumida between 30 and 730);
