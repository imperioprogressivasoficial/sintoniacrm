-- Documentos que o sistema coloca sozinho em Empresa › Documentos (knowledge/documentos/<empresa>/documentos.json).
-- Cada arquivo entra uma vez por empresa: se a equipe apagar, não volta.
create table if not exists sintonia.sementes_documentos (
  empresa_id text not null,
  arquivo text not null,
  aplicada_em timestamptz not null default now(),
  primary key (empresa_id, arquivo)
);
