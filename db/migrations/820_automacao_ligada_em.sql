-- auditoria do disparo automático (22/12): "parada na etapa" e "sem resposta" valem só para quem completa o prazo
-- DEPOIS que a automação foi ligada. Sem isso, ligar uma automação mandava mensagem para todo mundo que já estava
-- parado na etapa havia meses. As que já estão ligadas contam a partir da última alteração delas.
-- Só acrescenta coluna; pode rodar de novo.
set local search_path to sintonia;
alter table automacoes add column if not exists ligada_em timestamptz;
update automacoes set ligada_em = atualizada_em where ligada and ligada_em is null;
