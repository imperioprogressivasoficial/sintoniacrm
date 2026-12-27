-- limpeza-chips (27/12): achar a cliente do Trinks pelo telefone (com ou sem 55 e 9) sem varrer a base inteira.
create index if not exists trinks_clientes_chave_idx on sintonia.trinks_clientes (empresa_id, sintonia.telefone_chave(telefone)) where telefone is not null;
