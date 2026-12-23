-- dono 01/12 ("o valor não depende disso; a gente trabalha com tabela de valores fixos"): os agentes do estúdio criados
-- pelo modelo antigo tinham "Nunca dar preço sem perguntar o comprimento", "Nunca prometer resultado garantido" e a resposta
-- pronta "O valor depende do comprimento…". Sai tudo isso; o padrão de "Preço" passa a mandar a tabela de valores fixos.
-- Só mexe em itens com essas frases; o resto da configuração fica igual. Pode rodar de novo.
set local search_path to sintonia;

update agentes_ia a set
  config = jsonb_set(jsonb_set(jsonb_set(a.config,
    '{regras,nunca}', coalesce((
      select jsonb_agg(x) from jsonb_array_elements(coalesce(a.config #> '{regras,nunca}', '[]'::jsonb)) x
       where x::text !~* 'comprimento|resultado garantido'), '[]'::jsonb), true),
    '{padroes}', coalesce((
      select jsonb_agg(case when x::text ~* 'comprimento'
        then jsonb_build_object('situacao', coalesce(x->>'situacao', 'Preço'), 'resposta', 'Aqui trabalhamos com valores fixos. Segue nossa tabela do Liso Infinito 😊')
        else x end)
        from jsonb_array_elements(coalesce(a.config->'padroes', '[]'::jsonb)) x), '[]'::jsonb), true),
    '{exemplos}', coalesce((
      select jsonb_agg(x) from jsonb_array_elements(coalesce(a.config->'exemplos', '[]'::jsonb)) x
       where x::text !~* 'depende do comprimento'), '[]'::jsonb), true),
  atualizado_em = now(),
  atualizado_por = 'Sistema (preço por tabela fixa)'
where a.config::text ~* 'comprimento|resultado garantido';

-- Aprendizados aprovados que mandavam perguntar o comprimento antes do preço deixam de valer.
update agentes_ia_aprendizados set situacao = 'recusado', decidido_por = 'Sistema (preço por tabela fixa)', decidido_em = now()
 where situacao <> 'recusado' and texto ~* 'depende do comprimento|perguntar o comprimento|comprimento.{0,40}(pre[cç]o|valor)';
