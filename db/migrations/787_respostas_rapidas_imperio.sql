-- dono 28/11: respostas rápidas da Império (as mensagens que a equipe já usa). Só entram se o atalho ainda não existe;
-- a equipe edita ou apaga na tela de respostas rápidas. {atendente} vira o nome de quem está atendendo.
set local search_path to sintonia;

insert into respostas_rapidas (id, empresa_id, usuario_id, atalho, texto, criada_por, atualizada_em)
select gen_random_uuid(), 'imperio', null, v.atalho, v.texto, 'Sintonia', now()
  from (values
    ('unidade', E'Para qual unidade a senhora deseja atendimento?\n\n•  Salvador Norte Shopping\n•  Shopping Sumaré'),
    ('boasvindas', E'Bem-vinda,\nMeu nome é {atendente} e estarei responsável pelo seu atendimento a partir de agora.\nComo posso ajudá-la hoje?'),
    ('agendar', 'Vamos agendar o seu momento Império?'),
    ('unidades', E'Temos 2 unidades atualmente:\n\n•  Shopping Sumaré - Avenida Tancredo Neves, 2º piso.\n•  Salvador Norte Shopping - São Cristóvão, Piso L2, em frente a Narciso Enxovais.\n\nQual a unidade mais próxima para você?'),
    ('dados', E'Por gentileza, informe:\n•  Nome e sobrenome:\n•  E-mail:\n•  Data de nascimento:\n\nAlém disso, poderia me contar quais os últimos procedimentos feitos no seu cabelo? E já teve alguma experiência com alisamentos capilares anteriores?'),
    ('confirmado-sumare', E'Agendamento confirmado👑\nData:\nHorário:\n📍 Estamos na Avenida Tancredo Neves, Shopping Sumaré, 2º piso, loja Império Progressivas.\n\n✨Cada cliente recebe o nosso melhor atendimento!\n⏰ Trabalhamos com horário marcado.\nSua responsabilidade é essencial para garantirmos um bom atendimento.\n🕰️ Tolerância máxima de 10 minutos. Após esse prazo, o agendamento será cancelado automaticamente.\n\n❤️ Até breve!'),
    ('confirmado-norte', E'Agendamento confirmado👑\nData:\nHorário:\n📍 Estamos no Salvador Norte Shopping, Piso L2, loja Império Progressivas em frente à Narciso Enxovais.\n\n✨Cada cliente recebe o nosso melhor atendimento!\n⏰ Trabalhamos com horário marcado.\nSua responsabilidade é essencial para garantirmos um bom atendimento.\n🕰️ Tolerância máxima de 10 minutos. Após esse prazo, o agendamento será cancelado automaticamente.\n\n❤️ Até breve!'),
    ('confirmar-presenca', E'Olá, maravilhosa!\nChegou seu momento especial aqui na Império Progressivas!\n\nPodemos confirmar sua presença?\nAmanhã __/__ às __:__?\n\nTemos uma especialista exclusiva te esperando com todo carinho só pra você!\nVai ser incrível!♥️\n\n{unidade}'),
    ('alongamento', E'Trabalhamos com alongamento liso e ondulado, cabelo 100% humano, vietnamita premium ✨\nQuantas gramas e quantos centímetros você deseja?'),
    ('cancelado-sem-confirmacao', E'Olá, maravilhosa!\n\nPor falta de confirmação estamos cancelando o seu agendamento de amanhã.\nAguardo retorno para remarcar.')
  ) as v(atalho, texto)
on conflict (empresa_id, atalho) where usuario_id is null do nothing;
