-- ponte-rainha (dono 02/12): agendamentos lançados de fora (Espaço Rainha) pela API: POST /api/v1/agendamentos/externos.
-- Acha rápido o mesmo agendamento pelo idExterno ou pelo id do Trinks (trinksId), para não contar duas vezes.
-- Só índices parciais; pode rodar de novo.
set local search_path to sintonia;
create index if not exists eventos_id_externo on eventos ((dados->>'idExterno')) where dados ? 'idExterno';
create index if not exists eventos_trinks_id on eventos ((dados->>'trinksId')) where dados ? 'trinksId';
