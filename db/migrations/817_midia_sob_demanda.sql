-- midia-sob-demanda (dono 01/12: "para não sobrecarregar o servidor, tira o download automático de imagens e vídeos.
-- Para baixar um vídeo ou uma imagem, tem que clicar em Baixar."). Duas situações novas na tabela de mídias:
--   sob_demanda = foto/vídeo recebido que fica só com os dados (e a miniatura do WhatsApp) até alguém clicar em Baixar;
--   expirada    = o WhatsApp/Meta não tem mais o arquivo.
-- Aditiva: só aceita os valores novos; as mídias que já existem continuam como estão. Pode rodar de novo.
set local search_path to sintonia;

alter table midias drop constraint if exists midias_situacao_check;
alter table midias add constraint midias_situacao_check
  check (situacao in ('pendente', 'pronta', 'grande', 'falhou', 'sob_demanda', 'expirada'));
