-- origem-temperatura (dono 01/12): "deixa automático identificar o canal que o lead veio; sem canal, Estabelecimento"
-- e "bota a temperatura automática (responde rápido, demora para responder)".
--
-- 1) Origem padrão: conversa sem nenhum sinal (anúncio, link rastreado, rede social, o que a cliente escreveu) ganha a
--    origem padrão da empresa ("Estabelecimento", nome editável em Rastreamento e links). Fica marcada como
--    origem_por = 'padrao': qualquer sinal de verdade que chegar depois passa por cima, e a equipe troca à mão.
-- 2) Temperatura por regra (sem IA): cada nota guarda a parte da regra e a parte da IA separadas; o calor que aparece
--    (e que o filtro usa) é a combinação das duas. Sem IA, vale a regra.
-- Escrita para poder rodar de novo sem estragar nada.
set local search_path to sintonia;

alter table origens_lead drop constraint if exists origens_lead_origem_por_check;
alter table origens_lead add constraint origens_lead_origem_por_check check (origem_por in ('automatico', 'ia', 'equipe', 'padrao'));

-- Configuração da origem padrão por empresa (liga/desliga e o nome).
create table if not exists origem_config (
  empresa_id     text primary key,
  config         jsonb not null default '{}'::jsonb,
  atualizada_em  timestamptz not null default now(),
  atualizada_por text
);

-- Partes da temperatura: o que a regra deu, o que a IA deu (a nota/calor de cima é a combinação).
alter table notas_lead add column if not exists regra_nota   int check (regra_nota between 0 and 100);
alter table notas_lead add column if not exists regra_motivo text;
alter table notas_lead add column if not exists regra_em     timestamptz;
alter table notas_lead add column if not exists resposta_min int;
alter table notas_lead add column if not exists ia_nota      int check (ia_nota between 0 and 100);
alter table notas_lead add column if not exists ia_motivo    text;
alter table notas_lead add column if not exists ia_em        timestamptz;

-- Notas antigas (todas da IA ou da reserva por regra): a parte da IA é a própria nota.
update notas_lead set ia_nota = nota, ia_motivo = motivo, ia_em = avaliada_em where origem = 'ia' and ia_nota is null and nota is not null;

-- Passada periódica (esfriar com o tempo): as mais antigas primeiro.
create index if not exists notas_lead_regra on notas_lead (empresa_id, regra_em nulls first) where nota is not null;
