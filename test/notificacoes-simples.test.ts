import { describe, expect, it } from 'vitest';
import { Sintonia } from '../src/app/sintonia.js';
import { ContasMemoria, type Papel, type Usuario } from '../src/auth/contas.js';
import { gerarHash } from '../src/auth/senha.js';
import type { CanalWhatsApp } from '../src/channels/tipos.js';
import { Cofre } from '../src/conexoes/cofre.js';
import { avisoPorPush } from '../src/equipe/rotas.js';
import { ArmazemNotificacoesMemoria } from '../src/notificacoes/armazem.js';
import { corpoPush, Notificador, observarEventos, TITULO_PUSH } from '../src/notificacoes/notificador.js';
import { ChavesPush, type EnviadorPush } from '../src/notificacoes/push.js';
import { PREFERENCIAS_PADRAO, SONS_MENSAGEM } from '../src/notificacoes/tipos.js';
import { RepositorioMemoria } from '../src/store/repositorio.js';
import { bahia } from '../src/util/tempo.js';

/**
 * notificacoes-simples (dono 01/12): "nada de 'Urgente, 18 clientes esperando' com um monte de nome embaixo; notificações
 * bem simples, de fato que um CRM mandaria". Todo push sai com o título "Sintonia" e uma frase curta e calma.
 * Um aviso de cada tipo passa pelo mesmo crivo.
 */
const SENHA = 'Imperio2026xyz';
const hashPadrao = gerarHash(SENHA);
const MIN = 60_000;

type Carga = { titulo: string; texto: string; etiqueta: string; tipo?: string; conversaId?: string; vista?: string; insistente?: boolean };

async function montar() {
  const repo = new RepositorioMemoria();
  const contas = new ContasMemoria();
  const armazem = new ArmazemNotificacoesMemoria();
  const relogio = { t: bahia(2026, 11, 5, 14) }; // quinta 14h, loja aberta
  const canal: CanalWhatsApp = { tipo: 'evolution', lerWebhook: () => [], enviarTexto: async () => ({ idExterno: `out-${Math.random()}` }) };
  const pushes: Array<{ endpoint: string; carga: Carga }> = [];
  const enviador: EnviadorPush = { async enviar(i, carga) { pushes.push({ endpoint: i.endpoint, carga: JSON.parse(carga) as Carga }); } };
  const chaves = new ChavesPush(armazem, new Cofre('teste'));
  const notificador = new Notificador({ armazem, contas, repo, empresaId: 'imperio', agora: () => relogio.t, push: { chaves, enviador, assunto: 'mailto:teste@example.com' } });
  observarEventos(repo, (e) => notificador.aoEvento(e));
  const sintonia = new Sintonia({
    empresaId: 'imperio',
    repo,
    numeros: [{ canalId: 'imperio-norte', unidade: 'norte', canal }],
    agente: { executar: async () => ({ texto: 'Sugestão', acoes: [], recusou: false }) },
    agora: () => relogio.t,
  });
  const h = await hashPadrao;
  const pessoa = (nome: string, papel: Papel, unidades: string[]) =>
    contas.criarUsuario({ empresaId: 'imperio', nome, email: `${nome.split(' ')[0]!.toLowerCase()}@imperio.com`, papel, unidades, senhaHash: h });
  const gente = {
    admin: await pessoa('Bruno Batista', 'admin', []),
    gerente: await pessoa('Gil Norte', 'gerente', ['norte']),
    carla: await pessoa('Carla Lima', 'atendente', ['norte']),
    bia: await pessoa('Bia Souza', 'atendente', ['norte']),
  };
  for (const u of Object.values(gente)) await armazem.inscrever({ endpoint: `https://push.exemplo.test/${u.id}`, usuarioId: u.id, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) });
  let seq = 0;
  const cliente = async (telefone: string, nome: string, dona?: Usuario) => {
    relogio.t = new Date(relogio.t.getTime() + 1000);
    await sintonia.receber({ canalId: 'imperio-norte', telefone, nome, texto: 'Oi, tem horário?', deMim: false, idExterno: `in-${++seq}`, em: relogio.t });
    await notificador.ocioso();
    const c = (await repo.listarConversas()).find((x) => x.telefone === telefone)!;
    await sintonia.mudarModo(c.id, 'humano');
    if (dona) await sintonia.definirResponsavel(c.id, { id: dona.id, nome: dona.nome }, { id: gente.gerente.id, nome: 'Gil' }, 'transferiu');
    await notificador.ocioso();
    return c;
  };
  const avancar = async (min: number) => {
    for (let i = 0; i < min; i++) {
      relogio.t = new Date(relogio.t.getTime() + MIN);
      await notificador.tick();
      await notificador.ocioso();
    }
  };
  const de = (u: Usuario) => pushes.filter((p) => p.endpoint.endsWith(u.id)).map((p) => p.carga);
  const evento = async (tipo: string, conversaId: string | undefined, dados: Record<string, unknown>) => {
    await repo.registrarEvento({ tipo, ...(conversaId ? { conversaId } : {}), unidade: 'norte', em: relogio.t, dados } as Parameters<typeof repo.registrarEvento>[0]);
    await notificador.ocioso();
  };
  return { repo, armazem, notificador, sintonia, relogio, gente, cliente, avancar, pushes, de, evento };
}

/** O crivo: título "Sintonia", uma frase curta, sem "Urgente", sem caixa alta, sem emoji, sem lista de nomes. */
function calmo(c: Carga) {
  expect(c.titulo).toBe(TITULO_PUSH);
  expect(c.texto.length).toBeGreaterThan(3);
  expect(c.texto.length).toBeLessThanOrEqual(80);
  expect(c.texto).not.toMatch(/urgente|aten[cç][aã]o|responda (logo|agora)|!/i);
  expect(c.texto).not.toMatch(/\b[A-ZÁÉÍÓÚÂÊÔÃÕÇ]{3,}\b/); // nada de palavra gritada em caixa alta
  expect(c.texto).not.toMatch(/\p{Extended_Pictographic}/u);
  expect(c.texto).not.toMatch(/,.*,/); // nada de lista de nomes
  expect(c.texto).not.toContain('\n');
}

describe('Notificações simples (como um CRM)', () => {
  it('um aviso de cada tipo: todos no mesmo padrão curto e calmo', async () => {
    const m = await montar();
    const { gente, cliente, avancar, evento, de, notificador, relogio } = m;
    const vistos: Record<string, Carga> = {};
    const guardar = (nome: string, c: Carga | undefined) => {
      expect(c, nome).toBeDefined();
      calmo(c!);
      vistos[nome] = c!;
    };

    // Espera (resumo): 1 cliente para quem responde por ela e para a gestão (só no forte); várias = número só.
    const ana = await cliente('5571988100001', 'Ana Paula', gente.carla);
    await avancar(6);
    guardar('espera, uma cliente', de(gente.carla).at(-1));
    expect(vistos['espera, uma cliente']).toMatchObject({ texto: 'Nova mensagem de Ana Paula', conversaId: ana.id, etiqueta: 'espera-resumo' });
    await avancar(10);
    guardar('espera, gestão', de(gente.gerente).find((c) => c.etiqueta === 'espera-resumo'));
    expect(vistos['espera, gestão']!.texto).toBe('Ana Paula aguardando resposta');
    for (let i = 0; i < 18; i++) await cliente(`55719881100${String(i).padStart(2, '0')}`, `Cliente ${i}`);
    await avancar(6);
    guardar('espera, várias', de(gente.bia).filter((c) => c.etiqueta === 'espera-resumo').at(-1));
    expect(vistos['espera, várias']).toMatchObject({ texto: '18 clientes aguardando resposta', vista: 'esperando' });
    expect(vistos['espera, várias']!.conversaId).toBeUndefined();

    // A IA passou para a equipe.
    const b = await cliente('5571988100002', 'Beatriz', gente.carla);
    const antes = () => de(gente.carla).length;
    let n0 = antes();
    await evento('passou_para_humano', b.id, { motivo: 'quer falar com uma pessoa' });
    guardar('ia_equipe', de(gente.carla).slice(n0).find((c) => c.tipo === 'ia_equipe'));
    expect(vistos.ia_equipe!.texto).toBe('A IA passou Beatriz para a equipe');

    // Conversa passada para você e lead do rodízio.
    const cc = await cliente('5571988100003', 'Cecília');
    n0 = de(gente.bia).length;
    await evento('transferencia', cc.id, { paraId: gente.bia.id, porId: gente.gerente.id, porNome: 'Gil Norte' });
    guardar('transferida', de(gente.bia).slice(n0).find((c) => c.tipo === 'transferida'));
    expect(vistos.transferida!.texto).toBe('Conversa com Cecília passada para você');
    n0 = de(gente.bia).length;
    await evento('transferencia', cc.id, { paraId: gente.bia.id, motivo: 'rodizio' });
    guardar('rodízio', de(gente.bia).slice(n0).find((c) => c.tipo === 'transferida'));
    expect(vistos['rodízio']!.texto).toBe('Novo lead para você: Cecília');

    // Cliente pediu para remarcar, nota baixa, radar, lembrete de ligação.
    n0 = antes();
    await evento('confirmacao', b.id, { status: 'remarcar', servico: 'Progressiva', data: '08/11', hora: '10:00' });
    guardar('agenda_mudou', de(gente.carla).slice(n0).find((c) => c.tipo === 'agenda_mudou'));
    expect(vistos.agenda_mudou!.texto).toBe('Beatriz pediu para remarcar');
    const g0 = de(gente.gerente).length;
    await evento('nps', b.id, { nota: 3, atendenteNome: 'Carla' });
    guardar('nps_baixa', de(gente.gerente).slice(g0).find((c) => c.tipo === 'nps_baixa'));
    n0 = antes();
    await evento('radar', b.id, { acao: 'disparou', donoId: gente.carla.id, motivo: 'Ela mandou o comprovante.' });
    guardar('radar', de(gente.carla).slice(n0).find((c) => c.tipo === 'radar'));
    n0 = antes();
    await evento('lembrete_ligacao', b.id, { quando: relogio.t.toISOString(), texto: 'Confirmar o horário', automacaoId: 'a1' });
    guardar('lembrete_ligacao', de(gente.carla).slice(n0).find((c) => c.tipo === 'lembrete_ligacao'));
    expect(vistos.lembrete_ligacao!.texto).toBe('Ligar para Beatriz');

    // Lead parado (quem escolheu "cada cliente" recebe o push dele; no resumo ele entra no resumo).
    await m.armazem.salvarPreferencias(gente.carla.id, { ...PREFERENCIAS_PADRAO, espera: { ...PREFERENCIAS_PADRAO.espera, modo: 'cada' } });
    const d = await cliente('5571988100004', 'Débora', gente.carla);
    n0 = antes();
    await evento('lead_parado', d.id, { desde: relogio.t.toISOString(), minutos: 12, limite: 10 });
    guardar('lead_parado', de(gente.carla).slice(n0).find((c) => c.tipo === 'lead_parado'));
    expect(vistos.lead_parado!.texto).toBe('Novo lead sem resposta: Débora');

    // Problemas do sistema (só administração e direção).
    const a0 = de(gente.admin).length;
    await evento('falha', undefined, { erro: 'Evolution recusou o envio (500): Connection Closed' });
    guardar('falha', de(gente.admin).slice(a0).find((c) => c.tipo === 'falha'));

    // Avisos diretos (reunião, Pix, Serena, comentários) e o chat da equipe.
    n0 = antes();
    await notificador.avisarPessoa(gente.carla.id, { tipo: 'reuniao', titulo: 'Reunião marcada: João Souza', texto: 'Conversa inicial · amanhã às 10:00', chave: 'r1', vista: 'reunioes' });
    guardar('reuniao', de(gente.carla).slice(n0).find((c) => c.tipo === 'reuniao'));
    n0 = antes();
    await notificador.avisarEquipe({ titulo: 'Bruno pausou a Serena até 15h', texto: 'A equipe atende tudo até lá.', chave: 'serena-chave', agrupar: true, vista: 'ia' });
    guardar('serena', de(gente.carla).slice(n0).find((c) => c.tipo === 'ia_equipe'));
    n0 = antes();
    await notificador.avisarEquipe({ titulo: 'Comentário novo no Instagram', texto: 'Maria: amei!', chave: 'comentarios-novos', agrupar: true, vista: 'comentarios', tipo: 'comentario' });
    guardar('comentario', de(gente.carla).slice(n0).find((c) => c.tipo === 'comentario'));
    n0 = antes();
    await avisoPorPush(notificador, () => relogio.t)({ para: [gente.carla.id], salaId: 's1', titulo: 'Bia Souza', texto: 'Alguém pode me cobrir às 15h?' });
    guardar('chat da equipe', de(gente.carla).slice(n0).find((c) => c.etiqueta === 'equipe-s1'));
    expect(vistos['chat da equipe']!.texto).toBe('Nova mensagem de Bia Souza');

    n0 = antes();
    await notificador.testar(gente.carla);
    guardar('teste', de(gente.carla).slice(n0).find((c) => c.tipo === 'teste'));

    expect(Object.keys(vistos)).toHaveLength(17);
  });

  it('o corpo é a frase principal do aviso, curta (o detalhe fica no sino)', () => {
    expect(corpoPush({ tipo: 'agenda_mudou', titulo: 'Marina pediu para remarcar' })).toBe('Marina pediu para remarcar');
    expect(corpoPush({ tipo: 'mensagem', titulo: 'Bia Souza', vista: 'chat-equipe' })).toBe('Nova mensagem de Bia Souza');
    expect(corpoPush({ tipo: 'falha', titulo: 'x'.repeat(200) })).toHaveLength(120);
  });

  it('limites de antes continuam: resumo, 20 min, 3 por hora, 15 por dia, sem insistente; som novo e sem alarme repetido por padrão', () => {
    expect(PREFERENCIAS_PADRAO.espera).toMatchObject({ modo: 'resumo', intervaloMin: 20, maxHora: 3, maxDia: 15, insistente: false, alarme: false });
    expect(PREFERENCIAS_PADRAO.mensagens).toMatchObject({ som: true, tipoSom: 'sintonia', volume: 70 });
    expect(SONS_MENSAGEM[0]).toBe('sintonia');
  });

  it('18 clientes chegando em sequência: no máximo 3 pushes por hora, nenhum com nome em lista', async () => {
    const { gente, cliente, avancar, de } = await montar();
    for (let i = 0; i < 18; i++) {
      await cliente(`55719882000${String(i).padStart(2, '0')}`, `Lead ${i}`);
      await avancar(3);
    }
    await avancar(10);
    const carla = de(gente.carla).filter((c) => c.etiqueta === 'espera-resumo');
    expect(carla.length).toBeGreaterThanOrEqual(2);
    expect(carla.length).toBeLessThanOrEqual(3);
    for (const c of carla) calmo(c);
    expect(carla.slice(1).every((c) => /^\d+ clientes aguardando resposta$/.test(c.texto))).toBe(true);
  });
});
