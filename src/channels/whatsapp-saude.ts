import type pg from 'pg';
import { eventoEvolution } from './evolution.js';
import { PREFIXO_INSTANCIA, type InfoInstancia } from './evolution-admin.js';

/**
 * Saúde do WhatsApp pela API não oficial (Evolution v2 + Baileys), canal por canal.
 *
 * Fontes: o webhook CONNECTION_UPDATE (na hora) e uma verificação periódica na Evolution (pega quedas sem webhook).
 * O que faz: marca cada canal como conectado/desconectado, tenta reconectar sozinho quando a sessão ainda vale
 * (GET /instance/connect sem número, com limite de tentativas e espera crescente) e avisa a gestão (sino + push)
 * uma vez por queda — e quando volta. Se o servidor da Evolution não responde, avisa uma vez por queda.
 * A lista completa de erros e do que acontece em cada um está em docs/WHATSAPP-NAO-OFICIAL.md.
 */

/**
 * - conectado: tudo certo.
 * - conectando: a Evolution está religando sozinha (ou a pessoa está lendo o QR Code: `pareando`).
 * - desconectado: caiu e precisa de atenção (ou a Sintonia está tentando reconectar).
 * - desligado: a pessoa desconectou de propósito em Conexões (sem aviso).
 * - nunca: canal criado que ainda não conectou nenhuma vez (sem aviso).
 */
export type EstadoSaude = 'conectado' | 'conectando' | 'desconectado' | 'desligado' | 'nunca';

export interface SaudeCanal {
  canalId: string;
  estado: EstadoSaude;
  desde: Date;
  motivo?: string;
  codigo?: number;
  /** Só a pessoa resolve: o aparelho saiu (logout) ou o WhatsApp pede QR Code/código de novo. */
  precisaParear: boolean;
  /** Já conectou alguma vez (só canal que já funcionou gera aviso de queda). */
  jaConectou: boolean;
  /** A pessoa está lendo o QR Code / digitando o código agora (falhas do pareamento não são queda). */
  pareando?: boolean;
  ultimaMensagemEm?: Date;
  ultimaVerificacaoEm?: Date;
  tentativas: number;
  proximaTentativaEm?: Date;
  /** Já avisou a gestão sobre esta queda. */
  avisado: boolean;
}

export interface SaudeServidor {
  ok: boolean;
  desde: Date;
  /** Verificações seguidas sem resposta. */
  falhas: number;
  avisado: boolean;
  erro?: string;
  ultimaVerificacaoEm?: Date;
}

/** O que a saúde precisa da Evolution (EvolutionAdmin). */
/** Texto da mensagem de teste entre chips (o webhook reconhece e não vira conversa). */
export const TESTE_CHIP = 'Teste automático da Sintonia (pode ignorar)';

export interface AdminSaude {
  listar(): Promise<InfoInstancia[]>;
  reconectar(nome: string): Promise<{ estado: 'conectada' | 'precisa_parear' | 'conectando' | 'inexistente' }>;
  /** Acrescenta CONNECTION_UPDATE ao webhook de instâncias antigas. */
  atualizarEventos?(nome: string): Promise<boolean>;
  /** dono 01/12: chip calado: confere/conserta o webhook e religa a sessão. */
  conferirWebhook?(nome: string, token: string): Promise<{ estado: 'ok' | 'consertado' | 'outro_sistema' | 'sem_webhook'; host?: string }>;
  reiniciar?(nome: string): Promise<void>;
}

export interface AvisoSaude {
  titulo: string;
  texto: string;
  /** Chave única: o mesmo aviso nunca sai duas vezes. */
  chave: string;
  /** Tela que abre ao tocar (ex.: "conexoes#nao-oficial"). */
  vista: string;
}

export interface ArmazemSaude {
  carregar(): Promise<Array<{ chave: string; dados: Record<string, unknown> }>>;
  gravar(chave: string, dados: Record<string, unknown>): Promise<void>;
  apagar(chave: string): Promise<void>;
}

export interface OpcoesSaude {
  armazem: ArmazemSaude;
  /** Evolution em vigor (undefined = sem endereço ou chave: nada a verificar). */
  admin: () => AdminSaude | undefined;
  /** Canais salvos em Conexões (instâncias "sintonia-…"), com o nome que a pessoa deu. */
  canais: () => Array<{ canalId: string; nome: string }>;
  /** Avisa a gestão (admin, direção e gerência): sino + push. */
  avisar: (a: AvisoSaude) => Promise<unknown>;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  /** Tentativas de reconexão automática por queda (padrão 5). */
  maxTentativas?: number;
  /** Espera antes da 2ª tentativa; dobra a cada uma (padrão 1 min: 1, 2, 4, 8 min). */
  esperaBaseMs?: number;
  /** Verificações seguidas sem resposta para declarar o servidor fora (padrão 2). */
  falhasParaQueda?: number;
  /** "Conectando" por mais que isso, num canal que já funcionou, vira queda (padrão 5 min). */
  limiteConectandoMs?: number;
  /** Espera depois de pedir a reconexão, antes de conferir (padrão 4 s). */
  esperar?: (ms: number) => Promise<void>;
  /** dono 01/12 ("chip sem puxar mensagem"): conectado sem receber nada por mais que isso, no horário de loja, avisa (padrão 3 h). */
  silencioMs?: number;
  /** Horário em que o silêncio conta (padrão: 9h às 20h da Bahia). */
  horarioDeLoja?: (d: Date) => boolean;
  /** Chave que a Sintonia espera no webhook da Evolution (x-sintonia-token). */
  tokenWebhook?: () => string;
  /** dono 03/12 ("se desconectar tem que avisar"): manda o teste de um chip (deCanal) para o número de outro. */
  enviarTeste?: (deCanal: string, paraNumero: string, texto: string) => Promise<unknown>;
}

/** Códigos de desconexão do WhatsApp (Baileys/Boom) que a Evolution não religa sozinha: só um novo pareamento resolve. */
export const CODIGOS_SEM_VOLTA = [401, 402, 403, 406];

/** Explicação simples de cada código de desconexão (statusReason / disconnectionReasonCode). */
export function motivoDoCodigo(codigo: number | undefined): string {
  switch (codigo) {
    case 401:
      return 'O aparelho foi desconectado no celular (Aparelhos conectados) ou a sessão venceu';
    case 403:
      return 'O WhatsApp bloqueou o acesso deste número';
    case 402:
    case 406:
      return 'O WhatsApp encerrou a sessão deste número';
    case 408:
      return 'A conexão com o WhatsApp caiu (tempo esgotado)';
    case 428:
      return 'A conexão com o WhatsApp foi fechada';
    case 440:
      return 'O WhatsApp foi aberto em outro lugar com este número';
    case 500:
      return 'A sessão do WhatsApp ficou com defeito';
    case 515:
      return 'O WhatsApp pediu para reiniciar a conexão';
    default:
      return 'A conexão com o WhatsApp caiu';
  }
}

const CHAVE_SERVIDOR = '__servidor__';
const MIN = 60_000;

const dataOu = (v: unknown): Date | undefined => {
  if (typeof v !== 'string' && !(v instanceof Date)) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

export class SaudeWhatsApp {
  private readonly canaisSaude = new Map<string, SaudeCanal>();
  private servidor: SaudeServidor;
  private readonly agora: () => Date;
  private readonly log: (msg: string, extra?: unknown) => void;
  private readonly esperar: (ms: number) => Promise<void>;
  private verificando: Promise<void> | null = null;
  private relogio?: ReturnType<typeof setInterval>;
  private primeira?: ReturnType<typeof setTimeout>;
  /** Última gravação da "última mensagem" de cada canal (grava no máximo 1 vez por minuto). */
  private readonly gravadoMsgEm = new Map<string, number>();
  private fila: Promise<unknown> = Promise.resolve();
  /** Canais cujo webhook já foi conferido nesta execução (assina CONNECTION_UPDATE). */
  private readonly eventosConferidos = new Set<string>();

  constructor(private readonly o: OpcoesSaude) {
    this.agora = o.agora ?? (() => new Date());
    this.log = o.log ?? (() => {});
    this.esperar = o.esperar ?? ((ms) => new Promise((r) => setTimeout(r, ms).unref?.()));
    this.servidor = { ok: true, desde: this.agora(), falhas: 0, avisado: false };
  }

  private get maxTentativas() {
    return this.o.maxTentativas ?? 5;
  }

  // ---------------------------------------------------------------- guardar

  async carregar(): Promise<void> {
    const linhas = await this.o.armazem.carregar().catch((e) => {
      this.log('Falha ao ler a saúde do WhatsApp', String(e));
      return [];
    });
    for (const { chave, dados } of linhas) {
      if (chave === CHAVE_SERVIDOR) {
        this.servidor = {
          ok: dados.ok !== false,
          desde: dataOu(dados.desde) ?? this.agora(),
          falhas: Number(dados.falhas) || 0,
          avisado: dados.avisado === true,
          ...(typeof dados.erro === 'string' ? { erro: dados.erro } : {}),
        };
        continue;
      }
      const estado = String(dados.estado ?? 'nunca') as EstadoSaude;
      this.canaisSaude.set(chave, {
        canalId: chave,
        estado: ['conectado', 'conectando', 'desconectado', 'desligado', 'nunca'].includes(estado) ? estado : 'nunca',
        desde: dataOu(dados.desde) ?? this.agora(),
        ...(typeof dados.motivo === 'string' ? { motivo: dados.motivo } : {}),
        ...(typeof dados.codigo === 'number' ? { codigo: dados.codigo } : {}),
        precisaParear: dados.precisaParear === true,
        jaConectou: dados.jaConectou === true,
        pareando: dados.pareando === true,
        ultimaMensagemEm: dataOu(dados.ultimaMensagemEm),
        tentativas: Number(dados.tentativas) || 0,
        proximaTentativaEm: dataOu(dados.proximaTentativaEm),
        avisado: dados.avisado === true,
      });
    }
  }

  private gravar(s: SaudeCanal | 'servidor'): void {
    const [chave, dados] = s === 'servidor' ? [CHAVE_SERVIDOR, { ...this.servidor }] : [s.canalId, { ...s }];
    // Em ordem, sem segurar quem chamou (o webhook responde na hora).
    this.fila = this.fila
      .then(() => this.o.armazem.gravar(chave, dados as unknown as Record<string, unknown>))
      .catch((e) => this.log('Falha ao gravar a saúde do WhatsApp', String(e)));
  }

  /** Termina quando tudo o que foi pedido até agora foi gravado (testes e desligamento). */
  ocioso(): Promise<unknown> {
    return Promise.all([this.fila, this.verificando]);
  }

  private nomeDe(canalId: string): string {
    return this.o.canais().find((c) => c.canalId === canalId)?.nome ?? canalId.replace(PREFIXO_INSTANCIA, '');
  }

  private daSintonia(canalId: string): boolean {
    return canalId.startsWith(PREFIXO_INSTANCIA) && this.o.canais().some((c) => c.canalId === canalId);
  }

  private saude(canalId: string): SaudeCanal {
    let s = this.canaisSaude.get(canalId);
    if (!s) {
      s = { canalId, estado: 'nunca', desde: this.agora(), precisaParear: false, jaConectou: false, tentativas: 0, avisado: false };
      this.canaisSaude.set(canalId, s);
    }
    return s;
  }

  private avisar(a: AvisoSaude): void {
    this.fila = this.fila.then(() => this.o.avisar(a)).catch((e) => this.log('Falha ao avisar sobre o WhatsApp', String(e)));
  }

  // ---------------------------------------------------------------- mudanças de estado

  /** O canal está funcionando. Se a gestão foi avisada da queda, avisa que voltou. */
  marcarConectado(canalId: string): void {
    const s = this.saude(canalId);
    if (s.estado === 'conectado') return;
    const avisado = s.avisado;
    const quedaDesde = s.desde;
    Object.assign(s, { estado: 'conectado', desde: this.agora(), precisaParear: false, jaConectou: true, pareando: false, tentativas: 0, avisado: false });
    delete s.motivo;
    delete s.codigo;
    delete s.proximaTentativaEm;
    this.gravar(s);
    if (avisado) {
      const nome = this.nomeDe(canalId);
      this.avisar({
        titulo: `O WhatsApp ${nome} voltou`,
        texto: 'Conectado de novo: as mensagens voltaram a chegar e sair.',
        chave: `whatsapp-voltou:${canalId}:${quedaDesde.getTime()}`,
        vista: 'conexoes#nao-oficial',
      });
    }
  }

  /** A Evolution está religando (ou a pessoa está pareando). Sem aviso. */
  private marcarConectando(canalId: string): void {
    const s = this.saude(canalId);
    if (s.estado === 'conectando' || s.estado === 'desconectado') return;
    if (s.estado === 'nunca' || s.estado === 'desligado') return; // pareando ou parado de propósito: nada muda
    Object.assign(s, { estado: 'conectando', desde: this.agora() });
    this.gravar(s);
  }

  /**
   * Caiu. Só gera aviso se o canal já funcionou, não está sendo pareado agora e a pessoa não desligou de propósito.
   * `precisaParear`: só um novo QR Code/código resolve (aviso na hora). Senão: tenta reconectar sozinho e avisa
   * se a primeira tentativa não resolver.
   */
  marcarQueda(canalId: string, q: { codigo?: number; motivo?: string; precisaParear: boolean }): void {
    const s = this.saude(canalId);
    if (s.estado === 'desligado' || (!s.jaConectou && s.estado === 'nunca')) return;
    if (s.pareando && s.estado !== 'conectado') return; // a pessoa está na tela de conectar: ela vê o que acontece
    const motivo = q.motivo ?? motivoDoCodigo(q.codigo);
    if (s.estado === 'desconectado') {
      // Já estava fora: só registra se piorou (agora precisa de QR Code).
      if (q.precisaParear && !s.precisaParear) {
        Object.assign(s, { precisaParear: true, motivo, ...(q.codigo !== undefined ? { codigo: q.codigo } : {}) });
        delete s.proximaTentativaEm;
        this.gravar(s);
        if (!s.avisado) this.avisarQueda(s);
      }
      return;
    }
    Object.assign(s, { estado: 'desconectado', desde: this.agora(), motivo, precisaParear: q.precisaParear, tentativas: 0, avisado: false, pareando: false });
    if (q.codigo !== undefined) s.codigo = q.codigo;
    else delete s.codigo;
    if (q.precisaParear) delete s.proximaTentativaEm;
    else s.proximaTentativaEm = this.agora();
    this.gravar(s);
    this.log(`WhatsApp ${canalId} desconectou`, { codigo: q.codigo, motivo });
    if (q.precisaParear) this.avisarQueda(s);
  }

  private avisarQueda(s: SaudeCanal): void {
    s.avisado = true;
    this.gravar(s);
    const nome = this.nomeDe(s.canalId);
    this.avisar({
      titulo: `O WhatsApp ${nome} desconectou`,
      texto: s.precisaParear
        ? `${s.motivo ?? 'A conexão caiu'}. Toque para reconectar.`
        : `${s.motivo ?? 'A conexão caiu'} e não voltou sozinha. Toque para reconectar.`,
      chave: `whatsapp-queda:${s.canalId}:${s.desde.getTime()}`,
      vista: 'conexoes#nao-oficial',
    });
  }

  /** A pessoa começou a conectar este canal (QR Code ou código): falhas no caminho não são queda. */
  pareandoPelaPessoa(canalId: string): void {
    const s = this.saude(canalId);
    s.pareando = true;
    if (s.estado !== 'conectado') {
      s.desde = this.agora();
      if (s.estado === 'desligado') s.estado = s.jaConectou ? 'conectando' : 'nunca';
    }
    this.gravar(s);
  }

  /** A pessoa desconectou de propósito: sem aviso, sem reconexão. */
  desligadoPelaPessoa(canalId: string): void {
    const s = this.saude(canalId);
    Object.assign(s, { estado: 'desligado', desde: this.agora(), precisaParear: false, pareando: false, tentativas: 0, avisado: false });
    delete s.motivo;
    delete s.proximaTentativaEm;
    this.gravar(s);
  }

  /** Canal apagado em Conexões. */
  removido(canalId: string): void {
    this.canaisSaude.delete(canalId);
    this.fila = this.fila.then(() => this.o.armazem.apagar(canalId)).catch(() => {});
  }

  /** Chegou mensagem (ou histórico) pelo canal: prova de que está conectado. */
  aoMensagem(canalId: string, em: Date = this.agora()): void {
    if (!this.daSintonia(canalId)) return;
    const s = this.saude(canalId);
    if (!s.ultimaMensagemEm || em.getTime() > s.ultimaMensagemEm.getTime()) s.ultimaMensagemEm = em;
    /* dono 03/12 (Michele, chip 7816): a cliente escreveu às 14:40 de um dia e a mensagem só chegou às 10:43 do outro.
       Chip "conectado" há um tempo que entrega mensagem com 1 h ou mais de atraso está travado: guarda para avisar. */
    const atraso = this.agora().getTime() - em.getTime();
    if (s.estado === 'conectado' && atraso >= 60 * MIN && this.agora().getTime() - s.desde.getTime() >= 30 * MIN) {
      const t0 = this.agora().getTime();
      const a = this.atrasos.get(canalId);
      const novo = !a || t0 - a.em > 2 * 60 * MIN;
      this.atrasos.set(canalId, { n: novo ? 1 : a.n + 1, maxMs: novo ? atraso : Math.max(a.maxMs, atraso), em: t0 });
    }
    if (s.estado !== 'conectado') return this.marcarConectado(canalId); // já grava
    const t = this.agora().getTime();
    if (t - (this.gravadoMsgEm.get(canalId) ?? 0) >= MIN) {
      this.gravadoMsgEm.set(canalId, t);
      this.gravar(s);
    }
  }

  /**
   * Eventos de conexão do webhook da Evolution. Devolve true se o evento era de conexão (tratado aqui).
   * Nunca lança: corpo estranho é ignorado.
   */
  aoWebhook(corpo: unknown): boolean {
    const evento = eventoEvolution(corpo);
    if (evento !== 'connection.update' && evento !== 'logout.instance' && evento !== 'qrcode.updated' && evento !== 'remove.instance' && evento !== 'instance.delete') return false;
    const c = corpo as { instance?: unknown; data?: unknown };
    const dados = (c.data && typeof c.data === 'object' && !Array.isArray(c.data) ? c.data : {}) as Record<string, unknown>;
    const instancia = typeof c.instance === 'string' ? c.instance : typeof dados.instance === 'string' ? dados.instance : '';
    if (!this.daSintonia(instancia)) return true;
    try {
      if (evento === 'logout.instance' || evento === 'remove.instance' || evento === 'instance.delete') {
        this.marcarQueda(instancia, { codigo: 401, motivo: motivoDoCodigo(401), precisaParear: true });
        return true;
      }
      if (evento === 'qrcode.updated') {
        // Só interessa o "limite de QR Code": ninguém leu a tempo.
        if (typeof dados.statusCode === 'number' || /limit/i.test(String(dados.message ?? ''))) {
          this.marcarQueda(instancia, { motivo: 'O QR Code venceu sem ser lido', precisaParear: true });
        }
        return true;
      }
      const estado = String(dados.state ?? '');
      const codigo = typeof dados.statusReason === 'number' ? dados.statusReason : Number(dados.statusReason) || undefined;
      if (estado === 'open') this.marcarConectado(instancia);
      else if (estado === 'connecting') this.marcarConectando(instancia);
      else if (estado === 'close') this.marcarQueda(instancia, { codigo, precisaParear: codigo === undefined || CODIGOS_SEM_VOLTA.includes(codigo) });
      else if (estado === 'refused') this.marcarQueda(instancia, { motivo: 'O QR Code venceu sem ser lido', precisaParear: true });
    } catch (e) {
      this.log('Falha ao ler o aviso de conexão do WhatsApp', String(e));
    }
    return true;
  }

  // ---------------------------------------------------------------- verificação periódica

  /** Confere todos os canais na Evolution. Duas chamadas ao mesmo tempo viram uma só. */
  verificar(): Promise<void> {
    if (!this.verificando) {
      this.verificando = this.verificarAgora()
        .catch((e) => this.log('Falha ao verificar o WhatsApp', String(e)))
        .finally(() => {
          this.verificando = null;
        });
    }
    return this.verificando;
  }

  private async verificarAgora(): Promise<void> {
    const adm = this.o.admin();
    const canais = this.o.canais();
    if (!adm || !canais.length) return;
    const agora = this.agora();
    let lista: InfoInstancia[];
    try {
      lista = await adm.listar();
    } catch (e) {
      this.servidorFalhou(e);
      return;
    }
    this.servidorRespondeu();
    for (const { canalId } of canais) {
      const s = this.saude(canalId);
      s.ultimaVerificacaoEm = agora;
      const info = lista.find((i) => i.nome === canalId);
      if (info?.numero) this.numeroDo.set(canalId, info.numero.replace(/\D/g, ''));
      const estado = info?.estado ?? 'inexistente';
      if (estado === 'conectada') {
        this.marcarConectado(canalId);
        if (adm.atualizarEventos && !this.eventosConferidos.has(canalId)) {
          this.eventosConferidos.add(canalId);
          await adm.atualizarEventos(canalId).then((mudou) => mudou && this.log(`Webhook do WhatsApp ${canalId} passou a avisar quedas`)).catch(() => this.eventosConferidos.delete(canalId));
        }
        continue;
      }
      if (s.estado === 'desligado') continue;
      if (estado === 'conectando') {
        if (s.estado === 'conectado') this.marcarConectando(canalId);
        else if (s.jaConectou && s.estado !== 'desconectado') {
          const limite = s.pareando ? 3 * (this.o.limiteConectandoMs ?? 5 * MIN) : (this.o.limiteConectandoMs ?? 5 * MIN);
          if (agora.getTime() - s.desde.getTime() >= limite) {
            s.pareando = false;
            this.marcarQueda(canalId, { motivo: 'O WhatsApp está pedindo para ler o QR Code de novo', precisaParear: true });
          }
        }
        continue;
      }
      // Pareando há muito tempo sem conseguir: deixa de ser "pareando" e vale como queda (se já tinha funcionado).
      if (s.pareando && agora.getTime() - s.desde.getTime() >= 3 * (this.o.limiteConectandoMs ?? 5 * MIN)) s.pareando = false;
      if (estado === 'inexistente') {
        this.marcarQueda(canalId, { motivo: 'A conexão deste canal foi apagada do servidor do WhatsApp', precisaParear: true });
        continue;
      }
      // Fechada: com código de "sem volta" só o QR Code resolve; sem código, tenta reconectar.
      const codigo = info?.codigoDesconexao ?? undefined;
      this.marcarQueda(canalId, { codigo, precisaParear: codigo !== undefined && CODIGOS_SEM_VOLTA.includes(codigo) });
    }
    for (const { canalId } of canais) await this.talvezReconectar(adm, canalId);
    this.conferirSilencio(canais, agora);
  }

  /**
   * dono 01/12: chip "conectado" que parou de puxar mensagem (a Evolution diz que está aberto, mas nada chega).
   * Avisa a gestão uma vez por silêncio (sino + push) e escreve no registro, a cada 30 min, como está cada chip.
   */
  private readonly avisosSilencio = new Set<string>();
  /** Número de cada chip (da última lista da Evolution), quando foi o último teste e o teste que espera chegar. */
  private readonly numeroDo = new Map<string, string>();
  private readonly testadoEm = new Map<string, number>();
  private readonly testes = new Map<string, { codigo: string; em: number; nome: string; calado: number; de: string }>();
  /**
   * dono 03/12: a Evolution diz "conectado" com o chip sem receber nada (e perguntar à Evolution não adianta: ela
   * responde da memória). Teste de verdade: OUTRO chip da loja manda uma mensagem curta para este; se em 5 min ela não
   * chega pelo webhook, o chip não está recebendo: avisa "desconectado" (sino + WhatsApp) e religa.
   */
  private async testarChip(canalId: string, nome: string, calado: number): Promise<void> {
    const para = this.numeroDo.get(canalId);
    if (!this.o.enviarTeste || !para || this.testes.has(canalId)) return;
    const t = this.agora().getTime();
    if (t - (this.testadoEm.get(canalId) ?? 0) < 30 * MIN) return;
    const de = [...this.canaisSaude.values()]
      .filter((x) => x.canalId !== canalId && x.estado === 'conectado' && this.numeroDo.has(x.canalId) && x.ultimaMensagemEm && t - x.ultimaMensagemEm.getTime() < 30 * MIN)
      .sort((a, b) => b.ultimaMensagemEm!.getTime() - a.ultimaMensagemEm!.getTime())[0];
    if (!de) return; // nenhum outro chip funcionando para mandar o teste
    this.testadoEm.set(canalId, t);
    const codigo = Math.random().toString(36).slice(2, 8);
    try {
      await this.o.enviarTeste(de.canalId, para, `${TESTE_CHIP} #${codigo}`);
    } catch (e) {
      this.log(`WhatsApp ${canalId}: não deu para mandar o teste`, String(e).slice(0, 160));
      return;
    }
    this.testes.set(canalId, { codigo, em: t, nome, calado, de: de.canalId });
    this.log(`WhatsApp ${canalId}: teste do chip enviado`, { de: de.canalId, semMensagemHaMin: calado });
  }

  /** O webhook achou uma mensagem de teste: se é a esperada, o chip recebe. Devolve true se era teste (não vira conversa). */
  aoTeste(canalId: string, texto: string): boolean {
    if (!texto.includes(TESTE_CHIP)) return false;
    const t = this.testes.get(canalId);
    if (t && texto.includes(`#${t.codigo}`)) {
      this.testes.delete(canalId);
      this.aoMensagem(canalId);
      this.log(`WhatsApp ${canalId}: teste do chip chegou (está recebendo)`, { emSeg: Math.round((this.agora().getTime() - t.em) / 1000) });
    }
    return true;
  }

  /** Teste que não chegou em 5 min: o chip não recebe. */
  private conferirTestes(): void {
    const agora = this.agora().getTime();
    for (const [canalId, t] of this.testes) {
      if (agora - t.em < 5 * MIN) continue;
      this.testes.delete(canalId);
      this.log(`WhatsApp ${canalId}: teste do chip NÃO chegou em 5 min (não está recebendo)`, { de: t.de });
      const dia = new Date(agora - 3 * 60 * MIN).toISOString().slice(0, 10);
      this.avisar({
        titulo: `${t.nome}: chip desconectado`,
        texto: `${t.nome} aparece conectado, mas não está recebendo mensagens: a Sintonia mandou um teste por outro chip e ele não chegou (nada chega há ${t.calado} min). As clientes que escrevem para esse número não aparecem na Sintonia. A Sintonia já tentou religar; se não voltar, abra Conexões, desconecte esse número e leia o QR Code de novo com o celular do chip.`,
        chave: `whatsapp-nao-recebe:${canalId}:${dia}`,
        vista: 'conexoes#nao-oficial',
      });
      this.religadoEm.delete(canalId); // religa já, sem esperar as 2 h
      this.fila = this.fila.then(() => this.tentarDestravar(canalId)).catch(() => undefined);
    }
  }
  /** Mensagens que chegaram com 1 h ou mais de atraso, por chip (quantas, o maior atraso, quando foi a última). */
  private readonly atrasos = new Map<string, { n: number; maxMs: number; em: number }>();
  /** Chip calado: 1) confere o webhook (conserta se for da Sintonia); 2) religa a sessão, no máximo 1 vez a cada 2 h. */
  private readonly religadoEm = new Map<string, number>();
  private async tentarDestravar(canalId: string): Promise<void> {
    const adm = this.o.admin();
    if (!adm) return;
    const t = this.agora().getTime();
    if (t - (this.religadoEm.get(canalId) ?? 0) < 2 * 60 * MIN) return; // no máximo 1 tentativa a cada 2 h por chip
    this.religadoEm.set(canalId, t);
    if (adm.conferirWebhook) {
      const w = await adm.conferirWebhook(canalId, this.o.tokenWebhook?.() ?? '').catch((e) => ({ estado: 'erro' as const, host: String(e).slice(0, 80) }));
      this.log(`WhatsApp ${canalId}: aviso de mensagens (webhook) ${w.estado}`, w.estado === 'outro_sistema' ? { apontaPara: w.host } : undefined);
      if (w.estado === 'outro_sistema') {
        this.avisar({ titulo: 'Chip ligado em outro sistema', texto: `O aviso de mensagens de ${canalId} aponta para ${w.host || 'outro endereço'}, não para a Sintonia. Por isso as mensagens não chegam aqui. Confira em Conexões (ou peça para religar o chip na Sintonia).`, chave: `whatsapp-outro:${canalId}:${w.host}`, vista: 'conexoes#nao-oficial' });
        return;
      }
    }
    if (adm.reiniciar) {
      await adm.reiniciar(canalId).then(() => this.log(`WhatsApp ${canalId}: religado sozinho (estava sem receber)`)).catch((e) => this.log(`WhatsApp ${canalId}: não deu para religar`, String(e).slice(0, 200)));
    }
  }
  private registroEm = 0;
  private conferirSilencio(canais: Array<{ canalId: string; nome: string }>, agora: Date): void {
    this.conferirTestes();
    const limite = this.o.silencioMs ?? 3 * 60 * MIN;
    const loja = this.o.horarioDeLoja ?? ((d: Date) => { const h = (d.getUTCHours() + 21) % 24; return h >= 9 && h < 20; });
    const linhas: string[] = [];
    for (const { canalId, nome } of canais) {
      const s = this.canaisSaude.get(canalId);
      if (!s) continue;
      const ult = s.ultimaMensagemEm;
      const min = ult ? Math.round((agora.getTime() - ult.getTime()) / MIN) : null;
      linhas.push(`${nome}: ${s.estado}${min !== null ? `, última mensagem há ${min} min` : ', sem mensagem registrada'}`);
      /* dono 02/12 ("quando cai o chip precisa avisar"): chip parado (desligado em Conexões ou que nunca voltou) também
         avisa a gestão: depois de 30 min, no horário da loja, uma vez por dia enquanto continuar parado. */
      if (s.estado === 'desligado' && s.jaConectou) {
        const parado = agora.getTime() - s.desde.getTime();
        if (parado >= 30 * MIN && loja(agora)) {
          const dia = new Date(agora.getTime() - 3 * 60 * MIN).toISOString().slice(0, 10);
          const chave = `whatsapp-parado:${canalId}:${s.desde.toISOString()}:${dia}`;
          if (!this.avisosSilencio.has(chave)) {
            this.avisosSilencio.add(chave);
            const h = Math.floor(parado / (60 * MIN));
            this.log(`WhatsApp ${canalId} parado (desligado) há ${h} h: avisando a gestão`);
            this.avisar({
              titulo: `${nome}: chip desligado`,
              texto: `${nome} está desligado ${h >= 1 ? `há ${h} h` : 'há mais de 30 min'}. As mensagens desse número não chegam na Sintonia. Abra Conexões e leia o QR Code para ligar de novo.`,
              chave,
              vista: 'conexoes#nao-oficial',
            });
          }
        }
        continue;
      }
      if (s.estado !== 'conectado' || !s.jaConectou || !ult) continue;
      const atr = this.atrasos.get(canalId);
      if (atr && agora.getTime() - atr.em < 60 * MIN) {
        if (atr.n < 2) continue; // uma só pode ser a volta de uma queda; está chegando (atrasada), não é silêncio
        const horas = Math.max(1, Math.round(atr.maxMs / (60 * MIN)));
        linhas[linhas.length - 1] += `, ATRASANDO (${atr.n} mensagens com até ${horas} h de atraso)`;
        const dia = new Date(agora.getTime() - 3 * 60 * MIN).toISOString().slice(0, 10);
        const chave = `whatsapp-atraso:${canalId}:${dia}`;
        if (loja(agora) && !this.avisosSilencio.has(chave)) {
          this.avisosSilencio.add(chave);
          this.log(`WhatsApp ${canalId} entregando mensagens com até ${horas} h de atraso`, { mensagens: atr.n });
          this.fila = this.fila.then(() => this.tentarDestravar(canalId)).catch(() => undefined);
          this.avisar({
            titulo: `${nome}: mensagens chegando atrasadas`,
            texto: `As mensagens de ${nome} estão chegando na Sintonia com até ${horas} h de atraso: a cliente escreve e só aparece aqui muito depois (algumas podem nem chegar). A Sintonia religou o chip sozinha; se continuar, abra Conexões, desconecte esse número e leia o QR Code de novo.`,
            chave,
            vista: 'conexoes#nao-oficial',
          });
        }
        continue;
      }
      if (agora.getTime() - ult.getTime() < limite) {
        const calado = Math.round((agora.getTime() - ult.getTime()) / MIN);
        if (calado >= 60 && loja(agora)) this.fila = this.fila.then(() => this.testarChip(canalId, nome, calado)).catch(() => undefined);
        continue;
      }
      if (!loja(agora)) {
        // Fora do horário: sem aviso; só confere/religa uma vez (ex.: logo depois de subir o servidor).
        if (!this.religadoEm.has(canalId)) this.fila = this.fila.then(() => this.tentarDestravar(canalId)).catch(() => undefined);
        continue;
      }
      const chave = `whatsapp-silencio:${canalId}:${ult.toISOString()}`;
      // Calado há horas: também testa se responde (se não, o aviso diz "desconectado", e vai por WhatsApp).
      this.fila = this.fila.then(() => this.testarChip(canalId, nome, Math.round((agora.getTime() - ult.getTime()) / MIN))).catch(() => undefined);
      if (this.avisosSilencio.has(chave)) continue;
      this.avisosSilencio.add(chave);
      const horas = Math.floor((agora.getTime() - ult.getTime()) / (60 * MIN));
      this.log(`WhatsApp ${canalId} conectado mas sem receber mensagem há ${horas} h`);
      this.fila = this.fila.then(() => this.tentarDestravar(canalId)).catch((e) => this.log(`WhatsApp ${canalId}: falha ao tentar destravar`, String(e).slice(0, 200)));
      this.avisar({
        titulo: `${nome}: sem receber mensagens`,
        texto: `${nome} aparece conectado, mas não chega mensagem há ${horas} h. A Sintonia já conferiu o aviso de mensagens e religou o chip sozinha; se continuar sem chegar, abra Conexões e leia o QR Code de novo.`,
        chave,
        vista: 'conexoes#nao-oficial',
      });
    }
    if (agora.getTime() - this.registroEm >= 30 * MIN && linhas.length) {
      this.registroEm = agora.getTime();
      this.log('Chips do WhatsApp', linhas);
    }
  }

  /** Reconexão automática: só quando a sessão ainda vale, com limite de tentativas e espera crescente. */
  private async talvezReconectar(adm: AdminSaude, canalId: string): Promise<void> {
    const s = this.canaisSaude.get(canalId);
    if (!s || s.estado !== 'desconectado' || s.precisaParear || s.pareando) return;
    const agora = this.agora();
    if (s.tentativas >= this.maxTentativas) return;
    if (s.proximaTentativaEm && s.proximaTentativaEm.getTime() > agora.getTime()) return;
    s.tentativas++;
    s.proximaTentativaEm = new Date(agora.getTime() + (this.o.esperaBaseMs ?? MIN) * 2 ** (s.tentativas - 1));
    this.gravar(s);
    let r: Awaited<ReturnType<AdminSaude['reconectar']>>;
    try {
      r = await adm.reconectar(canalId);
    } catch (e) {
      this.log(`Reconexão do WhatsApp ${canalId} falhou`, String(e));
      r = { estado: 'conectando' };
    }
    if (r.estado === 'conectada') {
      this.log(`WhatsApp ${canalId} reconectou sozinho (tentativa ${s.tentativas})`);
      this.marcarConectado(canalId);
      return;
    }
    if (r.estado === 'precisa_parear' || r.estado === 'inexistente') {
      this.marcarQueda(canalId, {
        motivo: r.estado === 'inexistente' ? 'A conexão deste canal foi apagada do servidor do WhatsApp' : 'O WhatsApp pede para ler o QR Code de novo',
        precisaParear: true,
      });
      return;
    }
    // Ainda não voltou: avisa depois da primeira tentativa sem sucesso (e para de tentar no limite).
    if (!s.avisado) this.avisarQueda(s);
    if (s.tentativas >= this.maxTentativas) {
      delete s.proximaTentativaEm;
      this.gravar(s);
    }
  }

  private servidorFalhou(e: unknown): void {
    const erro = String((e as Error)?.message ?? e).slice(0, 200);
    const sv = this.servidor;
    if (sv.ok && sv.falhas === 0) sv.desde = this.agora(); // primeira falha: a queda conta daqui
    sv.falhas++;
    sv.erro = erro;
    sv.ultimaVerificacaoEm = this.agora();
    if (sv.ok && sv.falhas >= (this.o.falhasParaQueda ?? 2)) {
      sv.ok = false;
      sv.avisado = true;
      this.log('Servidor do WhatsApp (Evolution) sem resposta', erro);
      this.avisar({
        titulo: 'Servidor do WhatsApp sem resposta',
        texto: 'As mensagens do WhatsApp (QR Code) podem não estar chegando nem saindo. A Sintonia continua tentando.',
        chave: `evolution-fora:${sv.desde.getTime()}`,
        vista: 'conexoes#nao-oficial',
      });
    }
    this.gravar('servidor');
  }

  private servidorRespondeu(): void {
    const sv = this.servidor;
    sv.ultimaVerificacaoEm = this.agora();
    if (sv.ok && sv.falhas === 0) return;
    const estavaFora = !sv.ok;
    const desde = sv.desde;
    const avisado = sv.avisado;
    this.servidor = { ok: true, desde: this.agora(), falhas: 0, avisado: false, ultimaVerificacaoEm: this.agora() };
    this.gravar('servidor');
    if (estavaFora && avisado) {
      this.log('Servidor do WhatsApp (Evolution) voltou a responder');
      this.avisar({
        titulo: 'O servidor do WhatsApp voltou',
        texto: 'Respondendo de novo: as mensagens voltaram a chegar e sair.',
        chave: `evolution-voltou:${desde.getTime()}`,
        vista: 'conexoes#nao-oficial',
      });
    }
  }

  // ---------------------------------------------------------------- relógio

  /** Verifica a cada `intervaloMs` (padrão 2 min). Os relógios não seguram o processo aberto. */
  iniciar(intervaloMs = 2 * MIN, primeiraEmMs = 20_000): void {
    this.parar();
    this.primeira = setTimeout(() => void this.verificar(), primeiraEmMs);
    this.primeira.unref?.();
    this.relogio = setInterval(() => void this.verificar(), intervaloMs);
    this.relogio.unref?.();
  }

  parar(): void {
    if (this.relogio) clearInterval(this.relogio);
    if (this.primeira) clearTimeout(this.primeira);
    this.relogio = undefined;
    this.primeira = undefined;
  }

  // ---------------------------------------------------------------- leitura

  servidorOk(): boolean {
    return this.servidor.ok;
  }

  infoServidor(): { ok: boolean; desde: string; erro: string | null } {
    return { ok: this.servidor.ok, desde: this.servidor.desde.toISOString(), erro: this.servidor.ok ? null : (this.servidor.erro ?? null) };
  }

  canal(canalId: string): SaudeCanal | undefined {
    return this.canaisSaude.get(canalId);
  }

  /** Para as telas: um item por canal salvo. */
  resumo(): {
    servidor: { ok: boolean; desde: string; erro: string | null };
    canais: Array<{
      id: string;
      nome: string;
      estado: EstadoSaude;
      desde: string;
      motivo: string | null;
      precisaParear: boolean;
      reconectando: boolean;
      tentativas: number;
      ultimaMensagemEm: string | null;
    }>;
  } {
    return {
      servidor: this.infoServidor(),
      canais: this.o.canais().map(({ canalId, nome }) => {
        const s = this.canaisSaude.get(canalId);
        return {
          id: canalId,
          nome,
          estado: s?.estado ?? 'nunca',
          desde: (s?.desde ?? this.agora()).toISOString(),
          motivo: s?.motivo ?? null,
          precisaParear: s?.precisaParear ?? false,
          reconectando: Boolean(s && s.estado === 'desconectado' && !s.precisaParear && s.tentativas < this.maxTentativas),
          tentativas: s?.tentativas ?? 0,
          ultimaMensagemEm: s?.ultimaMensagemEm?.toISOString() ?? null,
        };
      }),
    };
  }
}

// ---------------------------------------------------------------- armazéns

export class ArmazemSaudeMemoria implements ArmazemSaude {
  readonly dados = new Map<string, Record<string, unknown>>();
  async carregar() {
    return [...this.dados].map(([chave, dados]) => ({ chave, dados: JSON.parse(JSON.stringify(dados)) as Record<string, unknown> }));
  }
  async gravar(chave: string, dados: Record<string, unknown>) {
    this.dados.set(chave, JSON.parse(JSON.stringify(dados)) as Record<string, unknown>);
  }
  async apagar(chave: string) {
    this.dados.delete(chave);
  }
}

/** db/migrations/330_whatsapp_saude.sql */
export class ArmazemSaudePostgres implements ArmazemSaude {
  constructor(private readonly pool: pg.Pool) {}
  async carregar() {
    const { rows } = await this.pool.query<{ canal_id: string; dados: Record<string, unknown> }>('select canal_id, dados from sintonia.whatsapp_saude');
    return rows.map((r) => ({ chave: r.canal_id, dados: r.dados }));
  }
  async gravar(chave: string, dados: Record<string, unknown>) {
    await this.pool.query(
      `insert into sintonia.whatsapp_saude (canal_id, dados, atualizado_em) values ($1, $2, now())
       on conflict (canal_id) do update set dados = excluded.dados, atualizado_em = now()`,
      [chave, JSON.stringify(dados)],
    );
  }
  async apagar(chave: string) {
    await this.pool.query('delete from sintonia.whatsapp_saude where canal_id = $1', [chave]);
  }
}
