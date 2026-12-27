-- ia-so-aqui (dono 01/12): com a Serena pausada (chave geral), uma pessoa pode ligar a Serena SÓ numa conversa
-- (Atendimento e IA › IA atende › "Ligar só aqui"). Guarda quem ligou e quando: { porId, porNome, em }.
-- Vale só enquanto a conversa está no modo IA e a pausa em vigor começou antes da liberação; o servidor apaga
-- quando alguém volta para "Eu atendo"/Copiloto, finaliza, assume/transfere, a IA passa para a equipe ou a pausa acaba.
set local search_path to sintonia;

alter table conversas add column if not exists ia_liberada jsonb;
