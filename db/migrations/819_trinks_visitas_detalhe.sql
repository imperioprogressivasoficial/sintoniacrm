-- historico-trinks (dono 02/12): "pegar a lista de clientes do Trinks toda, de cada unidade, do histórico do cliente,
-- e colocar no Sintonia, para todo cliente ter histórico, ter tudo dele relacionado".
-- Cada atendimento concluído importado do Trinks (trinks_visitas, migração 786) passa a guardar também o serviço, a
-- profissional e o valor, como o Trinks devolve na leitura da agenda (sem chamada a mais). Colunas nulas: as visitas
-- que já estavam gravadas ganham o detalhe na próxima importação completa (Clientes › Do Trinks › Importar de novo).
-- Só acrescenta colunas; pode rodar de novo.
set local search_path to sintonia;
alter table trinks_visitas add column if not exists servico text;
alter table trinks_visitas add column if not exists profissional text;
alter table trinks_visitas add column if not exists valor numeric(12, 2);
