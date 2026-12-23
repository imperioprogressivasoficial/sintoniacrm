import { GraphMeta, type AvisoModeloMeta } from '../channels/meta.js';
import { bahia, partesBahia } from '../util/tempo.js';
import type { ArmazemApiOficial } from './armazem.js';
import { kitSugerido, type EstiloKit } from './kit.js';
import {
  CATEGORIA_DA_META,
  calcularCusto,
  componentesDe,
  conferirModelo,
  FINALIDADES_FIXAS,
  lerComponentes,
  Ligacao,
  ModeloForm,
  motivoEmPortugues,
  NOME_FONTE,
  NOME_SITUACAO,
  parametrosDe,
  situacaoDaMeta,
  Tarifas,
  variaveisDoCorpo,
  type CategoriaCusto,
  type Finalidade,
  type ModeloGuardado,
  type ValoresVariaveis,
} from './tipos.js';

/** Uma unidade com a API oficial preenchida em Conexões (os mesmos campos da tela). */
export interface ContaOficial {
  unidade: string;
  nome: string;
  phoneNumberId: string;
  token: string;
  wabaId?: string;
  /** A unidade escolheu "Oficial" em "Qual WhatsApp cada loja usa". */
  emUso: boolean;
}

/** Finalidade que vem de fora (cadências do follow-up e automações), com o que o kit precisa para ligar sozinho. */
export interface FinalidadeExtra extends Finalidade {
  cadencia?: { situacao: string; passo: number; horas: number };
  automacao?: { id: string; nome: string; mensagem: number };
}

export interface OpcoesApiOficial {
  empresaId: string;
  armazem: ArmazemApiOficial;
  contas: () => ContaOficial[];
  fetchFn?: typeof fetch;
  /** Nome da empresa (entra no texto dos modelos sugeridos). */
  empresaNome: () => string;
  estiloKit?: () => EstiloKit;
  /** Textos de "Agendamento confirmado" por unidade (Jeito de atender). */
  confirmacoesKit?: () => Promise<Array<{ unidade: string; nomeUnidade: string; texto: string }>>;
  /** Cadências do follow-up e mensagens das automações (podem usar modelo fora da janela). */
  finalidadesExtras?: () => Promise<FinalidadeExtra[]>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
}

/** Resultado de "qual modelo usar" para um envio automático fora da janela. */
export type ModeloResolvido =
  | { ok: true; modelo: { nome: string; idioma: string; parametros: string[]; corpo: string; categoria: string } }
  | { ok: false; motivo: string };

const erro = (msg: string, statusCode = 400) => Object.assign(new Error(msg), { statusCode });

/** Modelos do WhatsApp oficial: catálogo, criar/editar/apagar, kit sugerido, ligações, uso automático e custo. */
export class ApiOficial {
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private ultimaSinc = 0;

  constructor(private readonly o: OpcoesApiOficial) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
  }

  // ------------------------------------------------------------ unidades e Graph

  /** Unidades com a API oficial (Phone Number ID e token). As sem WABA aparecem, mas não listam modelos. */
  unidades() {
    return this.o.contas().map((c) => ({ unidade: c.unidade, nome: c.nome, pronta: Boolean(c.wabaId), emUso: c.emUso, falta: c.wabaId ? null : 'WhatsApp Business Account ID' }));
  }

  private conta(unidade: string): ContaOficial & { wabaId: string } {
    const c = this.o.contas().find((x) => x.unidade === unidade);
    if (!c) throw erro('Esta unidade não tem a API oficial preenchida em Conexões.', 404);
    if (!c.wabaId) throw erro(`Preencha o WhatsApp Business Account ID de ${c.nome} em Conexões para usar modelos.`);
    return c as ContaOficial & { wabaId: string };
  }

  /** Unidades que dividem a mesma WABA (os modelos são da WABA: valem para todas elas). */
  private irmas(wabaId: string): string[] {
    return this.o.contas().filter((c) => c.wabaId === wabaId).map((c) => c.unidade);
  }

  /** Uma unidade por WABA (para não criar o mesmo modelo duas vezes). */
  private porWaba(soUnidade?: string): Array<ContaOficial & { wabaId: string }> {
    const vistas = new Set<string>();
    const out: Array<ContaOficial & { wabaId: string }> = [];
    for (const c of this.o.contas()) {
      if (!c.wabaId || (soUnidade && c.unidade !== soUnidade) || vistas.has(c.wabaId)) continue;
      vistas.add(c.wabaId);
      out.push(c as ContaOficial & { wabaId: string });
    }
    return out;
  }

  private graph(c: ContaOficial): GraphMeta {
    return new GraphMeta(c.token, this.o.fetchFn ?? fetch);
  }

  // ------------------------------------------------------------ catálogo

  /** Modelos guardados (o que a Meta disse na última consulta ou aviso), prontos para a tela. */
  async listar(unidade?: string) {
    const lista = await this.o.armazem.modelos(this.o.empresaId, unidade);
    return lista.map((m) => this.paraTela(m));
  }

  private paraTela(m: ModeloGuardado) {
    const c = lerComponentes(m.componentes);
    return {
      unidade: m.unidade,
      nome: m.nome,
      idioma: m.idioma,
      categoria: m.categoria,
      situacao: m.situacao,
      situacaoNome: NOME_SITUACAO[m.situacao] ?? m.situacao,
      motivo: m.situacao === 'rejeitado' ? (motivoEmPortugues(m.motivo) ?? 'a Meta não disse o motivo') : motivoEmPortugues(m.motivo),
      ...c,
      variaveis: variaveisDoCorpo(c.corpo).length,
      simulado: String(m.metaId ?? '').startsWith('teste-'),
      atualizadoEm: m.atualizadoEm,
    };
  }

  /** Consulta a Meta e atualiza o catálogo (situação, motivo, categoria). Some daqui o que foi apagado lá. */
  async sincronizar(soUnidade?: string): Promise<{ unidades: number; modelos: number; erros: string[] }> {
    const erros: string[] = [];
    let modelos = 0;
    const contas = this.porWaba(soUnidade);
    for (const c of contas) {
      try {
        const lista = await this.listarNaMeta(c);
        const irmas = this.irmas(c.wabaId);
        const agora = this.agora();
        for (const u of irmas) {
          for (const t of lista) {
            await this.o.armazem.gravarModelo(this.o.empresaId, { ...t, unidade: u, criadoPor: 'Meta', atualizadoEm: agora });
            modelos++;
          }
          const naMeta = new Set(lista.map((t) => `${t.nome}|${t.idioma}`));
          for (const local of await this.o.armazem.modelos(this.o.empresaId, u)) {
            if (String(local.metaId ?? '').startsWith('teste-')) continue;
            if (!naMeta.has(`${local.nome}|${local.idioma}`)) await this.o.armazem.apagarModelo(this.o.empresaId, u, local.nome, local.idioma);
          }
        }
      } catch (x) {
        erros.push(`${c.nome}: ${(x as Error).message}`);
      }
    }
    this.ultimaSinc = Date.now();
    return { unidades: contas.length, modelos, erros };
  }

  private async listarNaMeta(c: ContaOficial & { wabaId: string }): Promise<Array<Omit<ModeloGuardado, 'unidade' | 'criadoPor' | 'atualizadoEm'>>> {
    type Linha = { id?: string; name: string; language: string; category?: string; status: string; rejected_reason?: string; components?: unknown[] };
    const g = this.graph(c);
    const saida: Array<Omit<ModeloGuardado, 'unidade' | 'criadoPor' | 'atualizadoEm'>> = [];
    let caminho: string | undefined = `${encodeURIComponent(c.wabaId)}/message_templates?fields=id,name,language,category,status,rejected_reason,components&limit=100`;
    for (let i = 0; caminho && i < 10; i++) {
      const j: { data?: Linha[]; paging?: { next?: string } } = await g.get(caminho, 'a lista de modelos');
      for (const t of j.data ?? []) {
        saida.push({
          nome: t.name,
          idioma: t.language,
          categoria: t.category ?? '',
          situacao: situacaoDaMeta(t.status),
          motivo: t.rejected_reason && t.rejected_reason !== 'NONE' ? t.rejected_reason : null,
          componentes: t.components ?? [],
          metaId: t.id ?? null,
        });
      }
      caminho = j.paging?.next ? j.paging.next.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, '') : undefined;
    }
    return saida;
  }

  /** Relógio: confere a situação de tempos em tempos (de 15 em 15 min com modelo em análise; senão de 6 em 6 h). */
  async tick(): Promise<void> {
    if (!this.porWaba().length) return;
    const emAnalise = (await this.o.armazem.modelos(this.o.empresaId)).some((m) => m.situacao === 'pendente' && !String(m.metaId ?? '').startsWith('teste-'));
    const intervalo = emAnalise ? 15 * 60_000 : 6 * 60 * 60_000;
    if (Date.now() - this.ultimaSinc < intervalo) return;
    const r = await this.sincronizar();
    if (r.erros.length) this.log('Modelos do WhatsApp oficial: não deu para atualizar', r.erros);
  }

  /** Aviso da Meta pelo webhook (aprovado, recusado com motivo, pausado, categoria trocada). */
  async aoAvisoModelos(avisos: AvisoModeloMeta[]): Promise<number> {
    let n = 0;
    for (const a of avisos) {
      const unidades = this.irmas(a.wabaId);
      if (!unidades.length) continue;
      if (a.evento) {
        if (/DELETED|PENDING_DELETION/i.test(a.evento)) {
          for (const u of unidades) n += await this.o.armazem.apagarModelo(this.o.empresaId, u, a.nome, a.idioma);
          continue;
        }
        n += await this.o.armazem.mudarSituacao(this.o.empresaId, { unidades, nome: a.nome, ...(a.idioma ? { idioma: a.idioma } : {}), situacao: situacaoDaMeta(a.evento), motivo: a.motivo ?? null, em: this.agora() });
      }
      if (a.categoria) {
        for (const u of unidades) {
          for (const m of (await this.o.armazem.modelos(this.o.empresaId, u)).filter((x) => x.nome === a.nome && (!a.idioma || x.idioma === a.idioma))) {
            await this.o.armazem.gravarModelo(this.o.empresaId, { ...m, categoria: a.categoria });
            n++;
          }
        }
      }
    }
    return n;
  }

  // ------------------------------------------------------------ criar, editar, apagar

  /** Cria o modelo e manda para aprovação (na unidade escolhida, ou em todas as que têm a API oficial). */
  async criar(bruto: unknown, por: string) {
    const m = ModeloForm.parse(bruto);
    const problema = conferirModelo(m);
    if (problema) throw erro(problema);
    const contas = this.porWaba(m.unidade);
    if (!contas.length) throw erro('Nenhuma unidade tem a API oficial com o WhatsApp Business Account ID preenchido em Conexões.');
    const criados: string[] = [];
    for (const c of contas) {
      const ja = (await this.o.armazem.modelos(this.o.empresaId, c.unidade)).find((x) => x.nome === m.nome && x.idioma === m.idioma);
      if (ja) throw erro(`Já existe um modelo “${m.nome}” em ${c.nome}. Escolha outro nome ou edite o que existe.`, 409);
      await this.criarEm(c, m, por);
      criados.push(c.unidade);
    }
    return { criados, modelos: (await this.listar()).filter((x) => x.nome === m.nome && x.idioma === m.idioma) };
  }

  private async criarEm(c: ContaOficial & { wabaId: string }, m: ModeloForm, por: string): Promise<void> {
    const componentes = componentesDe(m);
    const j = await this.graph(c).postJson<{ id?: string; status?: string; category?: string }>(
      `${encodeURIComponent(c.wabaId)}/message_templates`,
      { name: m.nome, language: m.idioma, category: m.categoria, components: componentes },
      'o modelo',
    );
    const agora = this.agora();
    for (const u of this.irmas(c.wabaId)) {
      await this.o.armazem.gravarModelo(this.o.empresaId, {
        unidade: u,
        nome: m.nome,
        idioma: m.idioma,
        categoria: j.category ?? m.categoria,
        situacao: situacaoDaMeta(j.status ?? 'PENDING'),
        motivo: null,
        componentes,
        metaId: j.id ?? null,
        criadoPor: por,
        atualizadoEm: agora,
      });
    }
  }

  /** Edita o texto (a Meta analisa de novo). Modelo aprovado: até 1 edição por dia e 10 por mês, sem trocar a categoria. */
  async editar(unidade: string, nome: string, idioma: string, bruto: unknown) {
    const c = this.conta(unidade);
    const atual = (await this.o.armazem.modelos(this.o.empresaId, unidade)).find((x) => x.nome === nome && x.idioma === idioma);
    if (!atual) throw erro('Modelo não encontrado.', 404);
    if (!atual.metaId || atual.metaId.startsWith('teste-')) throw erro('Este modelo ainda não tem a identificação da Meta: toque em “Atualizar agora” e tente de novo.', 409);
    const m = ModeloForm.parse({ ...(bruto as object), nome, idioma });
    const problema = conferirModelo(m);
    if (problema) throw erro(problema);
    const componentes = componentesDe(m);
    const corpo: Record<string, unknown> = { components: componentes };
    if (atual.situacao !== 'aprovado' && m.categoria !== atual.categoria) corpo.category = m.categoria;
    await this.graph(c).postJson(encodeURIComponent(atual.metaId), corpo, 'a edição do modelo');
    for (const u of this.irmas(c.wabaId)) {
      const x = (await this.o.armazem.modelos(this.o.empresaId, u)).find((y) => y.nome === nome && y.idioma === idioma);
      if (x) await this.o.armazem.gravarModelo(this.o.empresaId, { ...x, componentes, categoria: (corpo.category as string) ?? x.categoria, situacao: 'pendente', motivo: null, atualizadoEm: this.agora() });
    }
    return (await this.listar(unidade)).find((x) => x.nome === nome && x.idioma === idioma);
  }

  /** Apaga na Meta e aqui. O nome fica bloqueado na Meta por 30 dias. */
  async apagar(unidade: string, nome: string, idioma: string): Promise<void> {
    const c = this.conta(unidade);
    const atual = (await this.o.armazem.modelos(this.o.empresaId, unidade)).find((x) => x.nome === nome && x.idioma === idioma);
    if (!atual) throw erro('Modelo não encontrado.', 404);
    if (!String(atual.metaId ?? '').startsWith('teste-')) {
      const q = new URLSearchParams({ name: nome, ...(atual.metaId ? { hsm_id: atual.metaId } : {}) });
      await this.graph(c).apagar(`${encodeURIComponent(c.wabaId)}/message_templates?${q}`, 'a exclusão do modelo');
    }
    for (const u of this.irmas(c.wabaId)) await this.o.armazem.apagarModelo(this.o.empresaId, u, nome, idioma);
  }

  // ------------------------------------------------------------ kit sugerido

  async kit() {
    return kitSugerido({
      empresa: this.o.empresaNome(),
      estilo: this.o.estiloKit?.() ?? 'geral',
      confirmacoes: (await this.o.confirmacoesKit?.().catch(() => [])) ?? [],
    });
  }

  /**
   * "Criar modelos sugeridos": cria só os que não existem em cada WABA e liga cada um às mensagens automáticas que
   * ainda não têm modelo (confirmação, lembrete, follow-up, pós-venda).
   */
  async criarKit(por: string) {
    const contas = this.porWaba();
    if (!contas.length) throw erro('Nenhuma unidade tem a API oficial com o WhatsApp Business Account ID preenchido em Conexões.');
    const sinc = await this.sincronizar();
    const itens = await this.kit();
    const criados: string[] = [];
    const jaExistiam: string[] = [];
    const falhas: Array<{ nome: string; erro: string }> = [];
    for (const c of contas) {
      const existentes = new Set((await this.o.armazem.modelos(this.o.empresaId, c.unidade)).map((x) => `${x.nome}|${x.idioma}`));
      for (const it of itens) {
        const k = `${it.modelo.nome}|${it.modelo.idioma}`;
        if (existentes.has(k)) {
          if (!jaExistiam.includes(it.modelo.nome)) jaExistiam.push(it.modelo.nome);
          continue;
        }
        try {
          await this.criarEm(c, ModeloForm.parse(it.modelo), por);
          if (!criados.includes(it.modelo.nome)) criados.push(it.modelo.nome);
        } catch (x) {
          falhas.push({ nome: it.modelo.nome, erro: `${contas.length > 1 ? `${c.nome}: ` : ''}${(x as Error).message}` });
        }
      }
    }
    const ligadas = await this.ligarKit(itens, por);
    return { criados, jaExistiam, falhas, ligadas, avisoSincronizar: sinc.erros };
  }

  private async ligarKit(itens: Awaited<ReturnType<ApiOficial['kit']>>, por: string): Promise<string[]> {
    const ja = new Set((await this.o.armazem.ligacoes(this.o.empresaId)).map((l) => l.finalidade));
    const extras = (await this.o.finalidadesExtras?.().catch(() => [])) ?? [];
    const ligadas: string[] = [];
    const ligar = async (finalidade: string, it: (typeof itens)[number]) => {
      if (ja.has(finalidade)) return;
      ja.add(finalidade);
      await this.o.armazem.gravarLigacao(this.o.empresaId, { finalidade, modelo: it.modelo.nome, idioma: it.modelo.idioma, variaveis: it.variaveis }, por, this.agora());
      ligadas.push(finalidade);
    };
    for (const it of itens) {
      for (const f of it.finalidades) await ligar(f, it);
      if (it.cadencia) {
        // A mensagem da cadência que sai mais perto deste tempo (só passos de 12 h ou mais: os de minutos saem na janela).
        const candidatas = extras.filter((x) => x.cadencia?.situacao === it.cadencia!.situacao && x.cadencia.horas >= 12);
        const perto = candidatas.sort((a, b) => Math.abs(a.cadencia!.horas - it.cadencia!.horas) - Math.abs(b.cadencia!.horas - it.cadencia!.horas))[0];
        if (perto && Math.abs(perto.cadencia!.horas - it.cadencia.horas) <= it.cadencia.horas / 2) await ligar(perto.id, it);
      }
      if (it.automacao) {
        const a = extras.find((x) => x.automacao && it.automacao!.nome.test(x.automacao.nome) && x.automacao.mensagem === it.automacao!.mensagem);
        if (a) await ligar(a.id, it);
      }
    }
    return ligadas;
  }

  // ------------------------------------------------------------ ligações

  async finalidades(): Promise<FinalidadeExtra[]> {
    const extras = (await this.o.finalidadesExtras?.().catch((x) => (this.log('Modelos oficiais: não deu para ler as mensagens automáticas', String(x)), []))) ?? [];
    return [...FINALIDADES_FIXAS, ...extras];
  }

  ligacoes() {
    return this.o.armazem.ligacoes(this.o.empresaId);
  }

  async ligar(bruto: unknown, por: string) {
    const l = Ligacao.parse(bruto);
    if (!(await this.finalidades()).some((f) => f.id === l.finalidade)) throw erro('Esta mensagem automática não existe mais.', 404);
    await this.o.armazem.gravarLigacao(this.o.empresaId, l, por, this.agora());
    return l;
  }

  async desligar(finalidade: string): Promise<void> {
    await this.o.armazem.apagarLigacao(this.o.empresaId, finalidade);
  }

  /**
   * Para o envio automático fora da janela de 24 h: o modelo aprovado ligado a esta mensagem, já com as variáveis.
   * Sem ligação, sem aprovação ou faltando um valor: devolve o motivo (e nada sai).
   */
  async resolver(p: { finalidade: string; unidade: string; valores: ValoresVariaveis }): Promise<ModeloResolvido> {
    const nomeFinalidade = async () => (await this.finalidades()).find((f) => f.id === p.finalidade)?.nome ?? p.finalidade;
    const l = (await this.o.armazem.ligacoes(this.o.empresaId)).find((x) => x.finalidade === p.finalidade);
    if (!l) return { ok: false, motivo: `nenhum modelo aprovado está ligado a “${await nomeFinalidade()}” (Conexões › Modelos do WhatsApp oficial)` };
    const m = (await this.o.armazem.modelos(this.o.empresaId, p.unidade)).find((x) => x.nome === l.modelo && x.idioma === l.idioma);
    if (!m) return { ok: false, motivo: `o modelo “${l.modelo}” não existe neste número` };
    if (m.situacao !== 'aprovado') {
      const sit = m.situacao === 'rejeitado' ? `foi recusado pela Meta${motivoEmPortugues(m.motivo) ? ` (${motivoEmPortugues(m.motivo)})` : ''}` : m.situacao === 'pendente' ? 'ainda está em análise na Meta' : `está ${NOME_SITUACAO[m.situacao].toLowerCase()}`;
      return { ok: false, motivo: `o modelo “${l.modelo}” ${sit}` };
    }
    const corpo = lerComponentes(m.componentes).corpo;
    const precisa = variaveisDoCorpo(corpo).length;
    if (l.variaveis.length < precisa) return { ok: false, motivo: `falta dizer o que vai em {{${l.variaveis.length + 1}}} do modelo “${l.modelo}”` };
    const r = parametrosDe(l.variaveis.slice(0, precisa), { empresa: this.o.empresaNome(), ...p.valores });
    if (!r.ok) return { ok: false, motivo: `faltou ${NOME_FONTE[r.falta].toLowerCase()} para preencher o modelo “${l.modelo}”` };
    return { ok: true, modelo: { nome: m.nome, idioma: m.idioma, parametros: r.parametros, corpo, categoria: m.categoria } };
  }

  // ------------------------------------------------------------ custo

  /** Registra um envio por número oficial. Modelo sem categoria: procura no catálogo. Texto livre = serviço. */
  async registrarEnvio(p: { canalId: string; unidade: string; modelo?: { nome: string; idioma?: string; categoria?: string }; dentroJanela: boolean; em?: Date }): Promise<void> {
    let categoria: CategoriaCusto = 'servico';
    if (p.modelo) {
      let cat = p.modelo.categoria;
      if (!cat) cat = (await this.o.armazem.modelos(this.o.empresaId, p.unidade)).find((x) => x.nome === p.modelo!.nome && (!p.modelo!.idioma || x.idioma === p.modelo!.idioma))?.categoria;
      categoria = CATEGORIA_DA_META[String(cat ?? '').toUpperCase()] ?? 'marketing';
    }
    await this.o.armazem.registrarEnvio(this.o.empresaId, { canalId: p.canalId, unidade: p.unidade, categoria, modelo: p.modelo?.nome ?? null, dentroJanela: p.dentroJanela, em: p.em ?? this.agora() });
  }

  /** Estimativa do mês (dia 1 até agora, horário da Bahia). */
  async custo() {
    const agora = this.agora();
    const p = partesBahia(agora);
    const desde = bahia(p.ano, p.mes, 1, 0, 0);
    const ate = p.mes === 12 ? bahia(p.ano + 1, 1, 1, 0, 0) : bahia(p.ano, p.mes + 1, 1, 0, 0);
    const [contagens, tarifas] = await Promise.all([this.o.armazem.contagens(this.o.empresaId, desde, ate), this.o.armazem.tarifas(this.o.empresaId)]);
    const { linhas, total } = calcularCusto(contagens, tarifas);
    const nomes = new Map(this.o.contas().map((c) => [c.unidade, c.nome]));
    const porUnidade = new Map<string, number>();
    for (const c of contagens) porUnidade.set(c.unidade, (porUnidade.get(c.unidade) ?? 0) + c.quantidade);
    return {
      mes: `${String(p.mes).padStart(2, '0')}/${p.ano}`,
      desde,
      linhas,
      total,
      tarifas,
      porUnidade: [...porUnidade].map(([unidade, enviadas]) => ({ unidade, nome: nomes.get(unidade) ?? unidade, enviadas })),
      aviso: 'Só uma estimativa, pelas mensagens que a Sintonia mandou nos números oficiais e pelas tarifas abaixo. O valor de verdade está na fatura da Meta (WhatsApp Manager › Visão geral › Cobrança).',
    };
  }

  async salvarTarifas(bruto: unknown, por: string) {
    const t = Tarifas.parse(bruto);
    await this.o.armazem.gravarTarifas(this.o.empresaId, t, por);
    return t;
  }
}
