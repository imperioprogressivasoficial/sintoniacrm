-- dono 01/12: "mude a etapa sem resposta para follow up o nome".
-- Só o nome da etapa do funil do sistema (a chave continua sem_resposta). Quem já renomeou a etapa fica como está.
update tags t
   set nome = 'Follow up'
  from funis f
 where f.id = t.funil_id and f.sistema and t.chave_sistema = 'sem_resposta' and lower(btrim(t.nome)) = 'sem resposta'
   and not exists (select 1 from tags x where x.funil_id = t.funil_id and x.id <> t.id and lower(btrim(x.nome)) = 'follow up');
