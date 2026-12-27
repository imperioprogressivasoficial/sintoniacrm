-- confirmacao-presenca (dono 01/12): "Essa mensagem é padrão para clientes, para confirmação do atendimento. Ou seja:
-- nova etapa antes de Finalizado." O funil do sistema "Atendimento" ganha a etapa "Confirmação" (chave 'confirmacao'),
-- entre "Agendado <unidade>" e "Finalizado". Ninguém muda de etapa aqui; o servidor também cria a etapa ao subir
-- (Funis.garantirSistema). Pode rodar de novo sem estragar nada.
set local search_path to sintonia;

-- 1) conversas.etapa aceita a chave nova.
do $$
declare r record;
begin
  for r in
    select conname from pg_constraint
     where conrelid = 'sintonia.conversas'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%etapa%' and pg_get_constraintdef(oid) not ilike '%confirmacao%'
  loop
    execute format('alter table sintonia.conversas drop constraint %I', r.conname);
  end loop;
  if not exists (select 1 from pg_constraint where conrelid = 'sintonia.conversas'::regclass and conname = 'conversas_etapa_check') then
    alter table sintonia.conversas add constraint conversas_etapa_check
      check (etapa in ('entrada','novo_lead','em_conversa','reagendar','sem_resposta','interessada','agendada','confirmacao','compareceu','manutencao','perdida')) not valid;
  end if;
end $$;

-- 2) A etapa "Confirmação" em cada funil do sistema. Se a empresa já tinha criado uma etapa com esse nome no funil,
--    ela passa a ser a do sistema (os leads que estão nela continuam lá).
update tags t
   set chave_sistema = 'confirmacao'
  from funis f
 where f.id = t.funil_id and f.sistema and t.chave_sistema is null and lower(btrim(t.nome)) in ('confirmação', 'confirmacao')
   and not exists (select 1 from tags x where x.funil_id = t.funil_id and x.chave_sistema = 'confirmacao');
insert into tags (id, empresa_id, nome, cor, ordem, criada_por, funil_id, chave_sistema)
select gen_random_uuid(), f.empresa_id, 'Confirmação', '#05A2C2', 15, 'sistema', f.id, 'confirmacao'
  from funis f
 where f.sistema
   and not exists (select 1 from tags t where t.funil_id = f.id and t.chave_sistema = 'confirmacao')
   and not exists (select 1 from tags t where t.funil_id = f.id and lower(t.nome) in ('confirmação', 'confirmacao'))
on conflict do nothing;
