-- comentarios-ia (dono 30/11, Fase 3): "IA responde comentários" do Instagram e do Facebook.
-- A empresa escolhe: só sugerir (como antes) ou responder sozinha, com regras (público e/ou Direct/Messenger,
-- horário, negativos para a equipe, limites, palavras proibidas, atraso humano). Aditiva: só colunas novas.
set local search_path to sintonia;

-- Regras da IA (jsonb, lidas com zod no servidor: campo estranho vira o padrão). ia_responde = modo "responder sozinha".
alter table comentarios_config add column if not exists ia_regras jsonb not null default '{}';

-- O que a IA fez com cada comentário (para a equipe ver na aba e para os limites).
--   ia_estado: agendada | respondendo | respondida | equipe (deixou para a equipe, com o motivo) | cancelada
alter table comentarios add column if not exists ia_estado text;
alter table comentarios add column if not exists ia_motivo text;
alter table comentarios add column if not exists ia_sugestao text;
alter table comentarios add column if not exists ia_agendada_para timestamptz;
alter table comentarios add column if not exists ia_respondido_em timestamptz;

create index if not exists comentarios_ia_fila on comentarios (empresa_id, ia_agendada_para) where ia_estado in ('agendada', 'respondendo');
create index if not exists comentarios_ia_respostas on comentarios (empresa_id, post_id, ia_respondido_em) where ia_respondido_em is not null;
