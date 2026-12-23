-- origens-canais (dono 29/11): "Passou na loja" passa a se chamar "Estabelecimento".
-- Só troca o texto do detalhe gravado nas origens (canal, fonte 'loja' e o resto ficam iguais: nada se perde).
-- O ícone (Anúncio da Meta x Instagram/Facebook, WhatsApp oficial x não oficial) é calculado na leitura,
-- então as origens antigas já aparecem certas sem converter mais nada.
set local search_path to sintonia;

update origens_lead set detalhe = 'Estabelecimento' where detalhe = 'Passou na loja';
