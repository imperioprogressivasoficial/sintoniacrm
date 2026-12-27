-- tour guiado (dono 23/12: "está aparecendo toda hora"): o convite passa a ser lembrado na conta da pessoa, não no
-- aparelho. Quem já usa a Sintonia fica marcado como "já viu"; só quem entrar daqui para frente recebe, uma vez.
set local search_path to sintonia;
insert into perfis_usuario (usuario_id, preferencias)
  select id, '{"tourVisto": true}'::jsonb from usuarios
on conflict (usuario_id) do update set preferencias = perfis_usuario.preferencias || '{"tourVisto": true}'::jsonb;
