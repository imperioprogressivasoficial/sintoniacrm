-- dono 29/11: nome da cliente sem emoji ("❤️NANDA FILHA DO REI😍" → "NANDA FILHA DO REI").
-- Só tira emoji; se sobrar só espaço/símbolo, o nome fica vazio e a tela mostra o telefone.
set local search_path to sintonia;

update conversas
   set nome = nullif(btrim(regexp_replace(regexp_replace(nome, '[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿️︎‍⃣\U0001F1E6-\U0001F1FF]', '', 'g'), '\s{2,}', ' ', 'g')), '')
 where nome ~ '[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿️‍⃣]';

update contatos
   set nome = nullif(btrim(regexp_replace(regexp_replace(nome, '[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿️︎‍⃣\U0001F1E6-\U0001F1FF]', '', 'g'), '\s{2,}', ' ', 'g')), '')
 where nome ~ '[\U0001F000-\U0001FAFF☀-➿⬀-⯿⌀-⏿️‍⃣]';
