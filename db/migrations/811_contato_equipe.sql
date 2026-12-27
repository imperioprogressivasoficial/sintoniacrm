-- contato-equipe: "Mover para Equipe". Uma conversa de WhatsApp de alguém da equipe sai de Conversas e vai para a aba
-- Equipe (seção "Contatos da equipe no WhatsApp"). Continua lendo e respondendo pelo mesmo número.
-- Fica arquivada pela empresa com o motivo 'equipe' (arquivada_em = equipe_em): assim sai da lista de Conversas, dos
-- números, do Pipeline, dos relatórios, das transmissões e automações, como as conversas do número antigo.
-- Diferença: mensagem nova NÃO tira do arquivo (ela continua na Equipe) e nada automático sai para ela.
-- Escrita para poder rodar de novo sem estragar nada.
set local search_path to sintonia;

alter table conversas add column if not exists equipe_em timestamptz;
alter table conversas add column if not exists equipe_por text;
alter table conversas add column if not exists equipe_por_nome text;

-- A aba Equipe procura só estas (poucas) conversas.
create index if not exists conversas_equipe on conversas (empresa_id, atualizada_em desc) where equipe_em is not null;
