-- varios-negocios (dono 30/11, modelos 2 + 3): vários negócios por cliente.
-- Uma cliente pode ter mais de um negócio aberto (ex.: "Liso Infinito R$ 389" em Agendado e "Manutenção R$ 159" em
-- Pós-venda). No Pipeline ela aparece em cada coluna em que tem negócio (o da coluna em destaque, os outros resumidos
-- e o total); na conversa, uma faixa com cada negócio.
--
-- Compatibilidade: o negócio PRINCIPAL de cada funil é o cartão de sempre. A etapa dele continua sendo a marcação da
-- conversa no funil (conversa_tags) e, no funil do sistema, conversa.etapa; o valor continua em cartao_valores.
-- Tudo que lê "a etapa da conversa" (regras do funil, pós-venda, presença da agenda, automações, relatórios, IA,
-- CAPI) segue igual. A linha principal aqui guarda o nome e o histórico; os outros negócios guardam etapa e valor.
-- Desligado (padrão) = comportamento de hoje: os negócios extras ficam guardados e não aparecem.
set local search_path to sintonia;

create table if not exists negocios (
  id             uuid primary key,
  empresa_id     text not null,
  conversa_id    uuid not null references conversas(id) on delete cascade,
  funil_id       uuid not null references funis(id) on delete cascade,
  -- Etapa (tag do funil). No principal é uma cópia da marcação (quem manda é conversa_tags).
  etapa_id       uuid references tags(id) on delete set null,
  nome           text check (nome is null or char_length(nome) between 1 and 80),
  -- Valor (R$). No principal fica vazio enquanto ele é o principal (quem manda é cartao_valores).
  valor          numeric(12, 2) check (valor is null or valor >= 0),
  principal      boolean not null default false,
  produto_id     text,
  criado_por     text,
  criado_em      timestamptz not null default now(),
  -- Quando entrou na etapa atual (o "há 3 dias" do cartão).
  movido_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now()
);

-- Um principal por conversa e funil.
create unique index if not exists negocios_principal on negocios (conversa_id, funil_id) where principal;
create index if not exists negocios_conversa on negocios (conversa_id, funil_id);
-- Quadro: os extras de um funil (os principais vêm de conversa_tags).
create index if not exists negocios_extras on negocios (funil_id, etapa_id, conversa_id) where not principal;

-- Regra do dono, por empresa (Pipeline › ⋯ › Vários negócios por cliente).
create table if not exists negocios_config (
  empresa_id      text primary key,
  ligado          boolean not null default false,
  max_abertos     integer not null default 3 check (max_abertos between 1 and 20),
  -- Pós-venda: ao ganhar um negócio, abrir sozinho o de manutenção { ligado, nome, valor, funilId, etapaId }.
  pos_venda       jsonb not null default '{}'::jsonb,
  atualizado_em   timestamptz not null default now(),
  atualizado_por  text
);

-- Cada conversa que já existe vira 1 negócio (o principal do funil do sistema) com a etapa e o valor de hoje.
-- Idempotente: quem já tem o principal fica como está.
insert into negocios (id, empresa_id, conversa_id, funil_id, etapa_id, nome, valor, principal, criado_por, criado_em, movido_em, atualizado_em)
select gen_random_uuid(), c.empresa_id, c.id, ct.funil_id, ct.tag_id, null, cv.valor, true, 'migracao',
       coalesce(c.criada_em, ct.marcada_em), ct.marcada_em, now()
  from conversa_tags ct
  join conversas c on c.id = ct.conversa_id
  join funis f on f.id = ct.funil_id and f.sistema
  left join cartao_valores cv on cv.conversa_id = c.id
 where ct.funil_id is not null
   and not exists (select 1 from negocios n where n.conversa_id = ct.conversa_id and n.funil_id = ct.funil_id and n.principal);
