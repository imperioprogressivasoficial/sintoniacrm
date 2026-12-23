-- unidade-cliente (dono 29/11): o chip não é de uma unidade; a unidade da conversa segue a cliente.
-- - Número sem "Amarrar este número a uma unidade" (o padrão): conversa nova nasce SEM unidade (unidade = '').
--   Nada a mudar na tabela: conversas.unidade continua "text not null" e '' nunca bate com uma unidade do cadastro.
-- - A reclassificação das conversas que já existiam roda UMA vez, pelo servidor ao subir
--   (src/conversa/reclassificar-unidade.ts), e fica marcada em rotinas_unicas (com as contagens).
-- Escrita para poder rodar de novo sem estragar nada.
set local search_path to sintonia;

-- Rotinas de dados que rodam uma vez só (nome, quando, contagens).
create table if not exists rotinas_unicas (
  nome       text primary key,
  feita_em   timestamptz not null default now(),
  resultado  jsonb
);

-- Feira de Santana: 3ª unidade da Império (em obras). Fica ativa, sem sistema de agenda (Conexões › Agenda) até a
-- gestão ligar: não aparece na pergunta da Serena nem nas etapas "Agendado <unidade>". Endereço e horário ficam para
-- preencher em Empresa › Unidades. Só na Império que já tem cadastro (a que ainda não tem é semeada pelo servidor,
-- já com a Feira). Se já existe (ex.: criada pela migração 530 com o próprio id como nome), só acerta o nome e liga.
insert into unidades (empresa_id, id, nome, dados, ativa, ordem)
select 'imperio', 'feira', 'Feira de Santana', '{"nomeCliente": "Feira de Santana"}'::jsonb, true, 2
 where exists (select 1 from unidades where empresa_id = 'imperio')
on conflict (empresa_id, id) do update
   set ativa = true,
       nome = case when btrim(unidades.nome) in ('', 'feira') then 'Feira de Santana' else unidades.nome end,
       atualizada_em = now();

