import { TESTE_CHIP } from './channels/whatsapp-saude.js';
import type { NotaVisivel } from './nota-lead/tipos.js';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { aoFormatoEstranho, ErroEnvioWhatsApp, eventoEvolution, lerAcoesEvolution, lerWebhookEvolution } from './channels/evolution.js';
import type { SaudeWhatsApp } from './channels/whatsapp-saude.js';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Sintonia } from './app/sintonia.js';
import type { CanalWhatsApp } from './channels/tipos.js';
import type { Repositorio } from './store/repositorio.js';
import { assinaturaMetaValida, ErroMeta, lerAcoesMeta, lerAvisosModelosMeta, type AvisoModeloMeta } from './channels/meta.js';
import type { Leituras } from './app/leituras.js';
import { camposPessoais, registrarConversasPessoais, type ConversasPessoais } from './conversa/pessoal.js'; /* conversa-extra */
import { registrarLayoutPainel, type LayoutsPainel } from './painel/layout.js';
import { registrarReunioes } from './reunioes/reunioes.js';
import { registrarRotina } from './rotina/rotina.js';
import { registrarPresenca, type Presencas } from './presenca/presenca.js';
import type { Revisao } from './ai/copiloto.js';
import type { Agenda } from './ai/ferramentas.js';
import type { FilaEntrada } from './fila/entrada.js';
import type { MensagemRecebida, StatusRecebido } from './channels/tipos.js';
import { registrarAuth, type OpcoesAuth } from './auth/rotas.js';
import { registrarPortaDemo } from './demo/porta-demo.js';
import { exigir, pode } from './auth/permissoes.js';
import { escopoDe, podeAssumir, podeReceber, podeTransferir, podeVer, veTudo } from './auth/acesso.js';
import type { Conversa, Mensagem } from './domain.js';
import { registrarCompressao } from './web/compressao.js';
import { registrarPaginas } from './web/paginas.js';
import { atualizacoesDeHoje } from './app/atualizacoes.js';
import { ligacoesDoDia, quemLigar, registrarLigacao } from './app/ligacoes.js';
import { contarAgora } from './painel/agora-conversas.js';
import { direcaoDoAviso, lerChamadasEvolution, type ArmazemChamadas } from './ligacoes/chamadas.js';
import { registrarLigacoes } from './ligacoes/rotas.js';
import { bahia, DIA, partesBahia } from './util/tempo.js';
import { registrarContatos } from './contatos/rotas.js';
import type { ArmazemContatos } from './contatos/contatos.js';
import { registrarConexoes, type OpcoesConexoes } from './conexoes/rotas.js';
import { registrarArquivadasNumero } from './conversa/arquivadas-numero.js'; /* trocar-numero */
import { registrarContatoEquipe, type OpcoesContatoEquipe } from './contato-equipe/contato-equipe.js'; /* contato-equipe */
import { registrarWebhooksSociais, type OpcoesWebhooksSociais } from './conexoes/sociais.js';
import { registrarRotasMidia } from './web/midias.js';
import { agendar, agendaDaUnidade, ErroAgendamento, horariosLivres, textoConfirmacao, preencherConfirmacao } from './agenda/agendar.js';
import { registrarRemarcarEquipe } from './agenda/remarcar-equipe.js'; /* reagendar */
import { mesmoNome } from './ai/cliente-conhecida.js'; /* reagendar: agendar para outra pessoa */
import { normalizarCelular } from './util/telefone.js'; /* reagendar */
import { ErroIntegracaoPendente } from './agenda/sistema.js';
import { desatualizadoDesde, ErroLimiteAgenda, type EstadoFila } from './agenda/fila-http.js'; /* trinks-limite */
import { registrarGestao, type OpcoesGestao } from './rotas/gestao.js';
import { fontePainelPara } from './painel/painel.js';
import { cabecalhoNotificacoes, problemasDaSituacao, registrarNotificacoes, type OpcoesNotificacoes } from './notificacoes/rotas.js';
import { unidadesComAgenda, zUnidade } from './unidades.js'; /* trinks-limite: unidadesComAgenda */
import { registrarProtecao, type OpcoesProtecao } from './seguranca/protecao.js'; /* banco-seguranca */
import { CacheLid } from './channels/lid-cache.js'; /* aud-numeros */
import { lembrarServicos, registrarSugestaoAgendamento } from './agenda/sugestao-agendamento.js'; /* agendar-ficha */
import { ErroAgenda } from './agenda/sistema.js'; /* agendar-ficha: erro do sistema de agenda com frase clara */
import { BaseClientesAgendaMemoria, variantesTelefone, type BaseClientesAgenda } from './agenda/cliente-agenda.js'; /* agendar-cliente */
import { registrarClienteAgenda } from './agenda/cliente-agenda-rotas.js'; /* agendar-cliente */
import { CHIPS, ListaConversasMemoria, type FiltroLista, type ListaConversas, type SeloLeve } from './conversa/lista-filtrada.js'; /* filtros-servidor */

export interface DependenciasServidor {
  sintonia: Sintonia;
  repo: Repositorio;
  /** ia-so-aqui: a Serena está pausada (chave geral)? Com ela pausada, "IA atende" + `soAqui` liga a Serena só na conversa. */
  serenaPausada?: () => boolean;
  /** dono 02/12: início da pausa em vigor (null = sem data); undefined = Serena ligada. Filtro "IA atendendo". */
  serenaPausaDesde?: () => Date | null | undefined;
  /** `status`: vistos (entregue, lida, áudio ouvido) do evento messages.update. */
  evolution?: { canal: CanalWhatsApp; token?: string; status?: (lista: StatusRecebido[]) => Promise<unknown> };
  /** Histórico de ligações (tela Ligações) e o evento CALL do WhatsApp (Evolution). */
  chamadas?: { armazem: ArmazemChamadas; empresaId: string; canalDaInstancia?: (instancia: string) => string | undefined };
  /** WhatsApp oficial (Meta). Lido a cada webhook: as unidades podem mudar pela tela de Conexões. */
  meta?: OpcoesWebhookMeta;
  /** Facebook Messenger, Instagram Direct e leads do TikTok (lido a cada webhook). */
  sociais?: OpcoesWebhooksSociais;
  revisar?: (conversaId: string, rascunho: string) => Promise<Revisao>;
  /** Fila persistente: o webhook só grava e responde; os trabalhadores processam. */
  fila?: {
    fila: FilaEntrada;
    avisar?: () => void;
    /* robustez: situação da fila da IA e da reserva em disco (banco fora), para /saude. */
    ia?: () => { esperando: number; pensando: number; feitas: number };
    reserva?: () => Promise<number>;
  };
  /** Agenda do salão (Trinks, Avec ou AppBarber, por unidade): habilita o botão "Agendar" dentro do CRM. */
  agenda?: Agenda;
  /** agendar-cliente: base local de clientes do sistema de agenda (busca do "Para quem é?" e vínculo conversa ↔ cadastro). */
  clientesAgenda?: BaseClientesAgenda;
  agora?: () => Date;
  log?: (msg: string, extra?: unknown) => void;
  /** Login. Sem ele, a API fica aberta (só para teste local). */
  auth?: OpcoesAuth;
  /** Tela de Conexões (chaves da IA, Trinks, Evolution e QR Code do WhatsApp). */
  conexoes?: Omit<OpcoesConexoes, 'auth'>;
  /** Ficha do contato e campos personalizados. */
  contatos?: { armazem: ArmazemContatos; empresaId: string };
  /** Fotos de perfil das clientes. */
  fotos?: { da(c: import('./domain.js').Conversa): Promise<{ conteudo: Buffer; tipo: string } | null> };
  /** O que está ligado, para a tela avisar (IA, agenda, números). */
  situacao?: () => { iaLigada: boolean; serena?: import('./serena/pausa.js').EstadoPausaTela /* serena-chave */; agendaLigada: boolean; numerosReais: number; canais?: Record<string, boolean>; agenda?: { chave: boolean; unidades: Array<{ id: string; nome: string; estabelecimento: boolean; sistema?: string; sistemaNome?: string | null; falta?: string[]; pronta?: boolean }> } };
  /** Simulador: uma "cliente" escreve pelo WhatsApp de teste (texto e, se quiser, uma mídia de teste). */
  clienteTeste?: (p: {
    unidade: import('./domain.js').UnidadeId;
    nome: string;
    telefone: string;
    texto?: string;
    midia?: { base64: string; mimetype: string; nomeArquivo?: string; duracaoSeg?: number };
    /** Simula a cliente chegando por um anúncio de clique para WhatsApp. */
    anuncio?: { adId?: string; titulo?: string; texto?: string; url?: string; miniaturaUrl?: string; ctwaClid?: string };
  }) => Promise<void>;
  /** Baixador de mídias recebidas (fotos, áudios...): avisado para tentar de novo. */
  midias?: { avisar(): void; baixarAgora?(mensagemId: string): Promise<import('./app/midias.js').ResultadoBaixar> };
  /** Tags, aba IA (configuração, treinamento, testar), painel completo e empresa. */
  /** Sino, notificações e push (Web Push). */
  notificacoes?: OpcoesNotificacoes;
  /** disputa: puxar o lead, trava da IA até agendar ("Entrar mesmo assim") e placar IA × equipe (src/disputa). */
  disputa?: import('./disputa/disputa.js').Disputa;
  /** Saúde do WhatsApp não oficial: eventos de conexão do webhook, faixa no app e selo em Conexões. */
  whatsappSaude?: SaudeWhatsApp;
  /** Até onde cada pessoa leu cada conversa ("não lida" por atendente). */
  leituras?: Leituras;
  /** contato-equipe: "Mover para Equipe" (pessoas com telefone e o que parar ao mover). */
  contatoEquipe?: Pick<OpcoesContatoEquipe, 'pessoas' | 'aoMover'>;
  /** conversa-extra: silenciar e arquivar, por pessoa (src/conversa/pessoal.ts). */
  pessoais?: ConversasPessoais;
  /** Dashboard personalizado de cada pessoa (ordem, blocos e métricas). */
  layoutsPainel?: LayoutsPainel;
  /** Banco para o link de agendamento e os scripts de venda (só com Postgres). */
  poolReunioes?: import('pg').Pool;
  /* integracoes: reunião marcada/cancelada pelo link vira webhook "agendamento.*" (src/integracoes). */
  aoReuniao?: (tipo: 'criado' | 'cancelado', empresaId: string, reuniao: Record<string, unknown>) => void;
  /* atendimento-extra: avisos do agendamento online (sino + push, WhatsApp para o contato, lembrete antes). */
  avisosReuniao?: import('./reunioes/avisos.js').AvisosReuniao;
  /** Rotina do vendedor (tarefas e checklist do dia): src/rotina/rotina.ts. */
  poolRotina?: import('pg').Pool;
  /** Presença da equipe ("Disponível para atender"). */
  presencas?: Presencas;
  /** ia-completa: a pessoa mudou "Disponível para atender" (a IA cobre ou devolve as conversas dela). */
  aoMudarPresenca?: (u: import('./auth/contas.js').Usuario, status: 'online' | 'offline') => Promise<unknown>;
  /** Origem do lead (src/rastreio): selo e ícone de cada conversa, para a lista. */
  /** Última vez que cada conversa foi finalizada (selo verde "Finalizado" na lista). */
  finalizadas?: (ids: string[]) => Promise<Map<string, Date>>;
  /** tipo-cliente: nova, da casa, fiel ou sumida de cada conversa (uma consulta só, pelos telefones). */
  tiposCliente?: (conversas: Array<Pick<Conversa, 'id' | 'telefone' | 'empresaId'>>) => Promise<Map<string, { tipo: string; visitasAno: number; ultimaVisita: string | null }>>;
  origens?: (ids: string[]) => Promise<Record<string, { icone: string; canal?: string; rotulo?: string; campanha?: string }>>;
  /* filtros-servidor: filtros e contagens da lista de Conversas no banco (src/conversa/lista-filtrada.ts). Sem: versão em memória. */
  listaConversas?: ListaConversas;
  /** filtros-servidor: conversas no radar da empresa (filtro Radar e o número vermelho do chip). */
  radarIds?: () => Promise<string[]>;
  /** filtros-servidor: selo de origem de todas as conversas (filtro e contagens de Origem). */
  selosTodos?: () => Promise<Record<string, SeloLeve>>;
  /** nota-lead: nota, calor e próximo passo de cada conversa (src/nota-lead); calor para o filtro em memória. */
  notaLead?: { dasConversas(ids: string[]): Promise<Map<string, NotaVisivel>>; calores(ids: string[]): Promise<Map<string, string>> };
  /** dono 01/12: a confirmação da unidade escrita em Jeito de atender (texto com colchetes) ou null. */
  /** dono 01/12: depois do Agendar (lead já em Agendado): finaliza o atendimento e deixa lido. */
  aoAgendarPeloCrm?: (conversaId: string) => Promise<void>;
  confirmacaoDaUnidade?: (unidade: string) => Promise<string | null>;
  gestao?: Partial<Pick<OpcoesGestao, 'tags' | 'empresa' | 'base' | 'painel' | 'simularIa' | 'iaLigada' | 'tagsDaIa' | 'jeito' | 'metaAgenda' | 'atendimentosDoMes'>> /* serena-config: jeito; meta-trinks: metaAgenda */;
  /** robustez: histórico ao conectar em lotes no banco (src/app/historico.ts). Ausente = importa em memória, como antes. */
  /** puxar-historico: busca na Evolution tudo o que ela guardou do número (src/app/puxar-historico.ts). */
  puxarHistorico?: Pick<import('./app/puxar-historico.js').PuxarHistorico, 'agendar' | 'andamento'>;
  /** aud-numeros: mapa "@lid" → número de uma instância da Evolution (EvolutionAdmin.mapaLid), para completar mensagens ao vivo sem número. */
  mapaLid?: (instancia: string) => Promise<Map<string, string>>;
  historico?: Pick<import('./app/historico.js').ImportadorHistorico, 'receber' | 'progresso'> & Partial<Pick<import('./app/historico.js').ImportadorHistorico, 'todos'>>;
  /* grupos: mensagens de grupo do WhatsApp (src/grupos) saem do webhook para tabelas próprias, nunca viram conversa de cliente */
  grupos?: { aoWebhook(corpo: unknown): Promise<number> };
  /* banco-seguranca: cabeçalhos de segurança, limites, auditoria e LGPD (src/seguranca/protecao.ts). Sem isto, valem os padrões. */
  protecao?: Partial<OpcoesProtecao>;
  /* menu-mensagem: reações, citações, apagadas, editadas, favoritas e fixada (src/conversa/acoes-mensagem.ts) */
  acoesMensagem?: Pick<import('./conversa/acoes-mensagem.js').ServicoAcoesMensagem, 'daConversa' | 'aoReceber'>;
  /* aplicativos: empresa de demonstração para quem revisa o app nas lojas (src/demo/porta-demo.ts). Ausente = desligada. */
  portaDemo?: import('./demo/porta-demo.js').OpcoesPortaDemo;
}

export interface OpcoesWebhookMeta {
  /** Lê as mensagens (e os avisos de entrega) do corpo. */
  canal: CanalWhatsApp;
  /** Verify Tokens aceitos na verificação do webhook (um por unidade). */
  verifyTokens: string[];
  /**
   * App Secrets que podem assinar o webhook. `numeros` = phone_number_id que cada um pode assinar
   * (sem `numeros`, qualquer um: configuração antiga por variável de ambiente).
   */
  segredos: Array<{ appSecret: string; numeros?: string[]; /** api-oficial: WABAs que este App Secret pode assinar (avisos de modelo). */ wabas?: string[] }>;
  /** Só a configuração antiga sem META_APP_SECRET: aceita webhook sem assinatura. */
  semAssinatura?: boolean;
  /** Avisos de entrega/leitura. */
  status?: (lista: StatusRecebido[]) => Promise<unknown>;
  /** api-oficial: avisos da Meta sobre os modelos (aprovado, recusado com motivo, categoria trocada). */
  modelos?: (lista: AvisoModeloMeta[]) => Promise<unknown>;
}

/** Identifica este início do servidor (muda a cada publicação/reinício). */
const VERSAO_SERVIDOR = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/**
 * robustez: em quem confiar o cabeçalho X-Forwarded-For (o endereço real do visitante).
 * Atrás do Traefik, sem isto, todo visitante parecia o mesmo (o endereço do Traefik) e os limites por visitante
 * (formulário de vendas, "esqueci a senha", contato, demonstração) valiam para o mundo todo.
 * Só os proxies da rede interna do Docker (e o próprio servidor) são confiáveis: quem chega direto da internet
 * não consegue fingir outro endereço. SINTONIA_PROXY_CONFIAVEL="0" desliga; aceita lista de IPs/CIDR.
 */
export function proxyConfiavel(valor = process.env.SINTONIA_PROXY_CONFIAVEL): string | false {
  if (valor === '0' || valor === 'nao') return false;
  return valor?.trim() || 'loopback,uniquelocal';
}

export function criarServidor(d: DependenciasServidor): FastifyInstance {
  /* notificacoes2: as mesmas opções (com os problemas fixos) no sino de todas as respostas e nas rotas, para o número bater. */
  const opNotif: OpcoesNotificacoes | undefined = d.notificacoes
    ? { agora: d.agora ?? (() => new Date()), problemas: d.situacao ? () => problemasDaSituacao(d.situacao!()) : undefined, ...d.notificacoes }
    : undefined;
  const app = Fastify({ logger: false, trustProxy: proxyConfiavel() });
  const log = d.log ?? (() => {});

  // Corpo bruto guardado para conferir a assinatura da Meta.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, corpo, feito) => {
    try {
      // robustez: o webhook da Evolution (histórico de até 40 MB) não usa assinatura: não guarda uma segunda cópia do corpo.
      if (!req.url.startsWith('/webhooks/evolution')) (req as unknown as { corpoBruto: string }).corpoBruto = String(corpo);
      feito(null, corpo ? JSON.parse(String(corpo)) : {});
    } catch (e) {
      // JSON quebrado é erro de quem mandou (400), não do servidor.
      feito(Object.assign(e as Error, { statusCode: 400 }), undefined);
    }
  });

  // Toda resposta do nosso servidor leva x-sintonia: 1. Assim o app e o service worker sabem que um 404/502 sem ele
  // veio do proxy (servidor reiniciando numa publicação) e mostram "Estamos atualizando melhorias" (public/telas/atualizando.js).
  // x-sintonia-versao muda a cada início do servidor: o app recarrega quando volta de uma atualização.
  app.addHook('onSend', async (_req, reply, corpo) => {
    reply.header('x-sintonia', '1').header('x-sintonia-versao', VERSAO_SERVIDOR);
    return corpo;
  });
  registrarCompressao(app); /* fluidez2: HTML, CSS, JS e JSON saem comprimidos (brotli/gzip) */

  // auditoria 26/11: caminho com letra/número "escondido" em %XX (ex.: /%61pi/conversas = /api/conversas). O roteador
  // decodifica e acha a rota, mas o login, as permissões, os limites e a auditoria comparam o caminho como veio e não
  // reconheciam /api. Navegador e app nunca mandam isso: recusa antes de tudo.
  app.addHook('onRequest', async (req, reply) => {
    const caminho = req.url.split('?')[0] ?? '';
    if (/%(?:[46][1-9a-f]|[57][0-9a]|3[0-9]|2[de]|5f|7e)/i.test(caminho)) return reply.code(400).send({ erro: 'Endereço inválido.' });
  });
  /* aplicativos: a conta de teste das lojas vai para a empresa de demonstração (src/demo/porta-demo.ts). Antes do login. */
  if (d.portaDemo) registrarPortaDemo(app, { ...d.portaDemo, log });
  // Login antes de tudo: o bloqueio da API vale para todas as rotas registradas depois.
  if (d.auth) registrarAuth(app, d.auth);
  /* banco-seguranca: depois do login (os limites e a auditoria sabem quem é a pessoa) e antes das outras rotas */
  registrarProtecao(app, { empresaId: process.env.SINTONIA_EMPRESA_ID || 'imperio', log, ...d.protecao });
  registrarPaginas(app, d.auth);
  // Quando chegou o último webhook de cada número da API oficial (para a tela de Conexões mostrar se está chegando).
  const vistosMeta = new Map<string, Date>();
  /** Andamento do histórico do WhatsApp recebido depois de conectar (para a tela "Sincronizando"). */
  aoFormatoEstranho((info) => log('Histórico do WhatsApp fora do formato', info));
  const progressoHistorico = new Map<string, { mensagens: number; conversas: number; em: Date }>();
  if (d.conexoes) registrarConexoes(app, { saude: d.whatsappSaude, ultimoWebhookMeta: (id) => vistosMeta.get(id), importarHistorico: (m) => d.sintonia.importarHistorico(m), progressoHistorico: (id) => d.historico?.progresso(id) ?? progressoHistorico.get(id), ...d.conexoes, auth: d.auth });

  /**
   * Com fila: grava e responde (se a gravação falhar, o WhatsApp recebe erro e reenvia).
   * Sem fila (teste local): processa em segundo plano.
   */
  async function entregar(canal: string, mensagens: MensagemRecebida[]): Promise<number> {
    if (!mensagens.length) return 0;
    if (d.fila) {
      const n = await d.fila.fila.enfileirar(canal, mensagens);
      d.fila.avisar?.();
      return n;
    }
    for (const m of mensagens) d.sintonia.receber(m).catch((e) => log(`Falha ao receber (${canal})`, String(e)));
    return mensagens.length;
  }

  /** Ligação de voz avisada pelo WhatsApp: perdida (offer/timeout/reject) ou recebida (accept), na conversa da cliente. */
  async function registrarChamadasWhatsapp(corpo: unknown): Promise<number> {
    const ch = d.chamadas!;
    let n = 0;
    for (const a of lerChamadasEvolution(corpo)) {
      const direcao = direcaoDoAviso(a.status);
      const ja = await ch.armazem.porIdExterno(ch.empresaId, a.idExterno);
      if (ja) {
        if (ja.direcao !== direcao && direcao === 'recebida') await ch.armazem.atualizar(ja.id, { direcao, resultado: a.status });
        continue;
      }
      const canalId = ch.canalDaInstancia?.(a.instancia) ?? a.instancia;
      const conversas = await d.repo.listarConversas({ empresaId: ch.empresaId, telefone: a.telefone });
      const c = conversas.find((x) => x.canalId === canalId) ?? conversas[0];
      await ch.armazem.registrar({ empresaId: ch.empresaId, conversaId: c?.id ?? null, telefone: a.telefone, direcao, resultado: a.status, atendenteId: null, atendenteNome: null, unidade: c?.unidade ?? null, em: a.em ?? agora(), origem: 'whatsapp', idExterno: a.idExterno, modo: 'whatsapp' /* ligacoes-modos */ });
      n++;
    }
    return n;
  }

  app.get('/saude', async () => ({
    ok: true,
    fila: d.fila ? await d.fila.fila.situacao() : undefined,
    ...(d.fila?.ia ? { ia: d.fila.ia() } : {}),
    ...(d.fila?.reserva ? { reservaEmDisco: await d.fila.reserva().catch(() => null) } : {}),
  }));

  // ---------- WhatsApp não oficial (Evolution) ----------
  /** Token do cabeçalho x-sintonia-token, comparado em tempo constante. */
  const tokenConfere = (recebido: unknown, esperado: string) => {
    if (typeof recebido !== 'string') return false;
    const a = Buffer.from(recebido);
    const b = Buffer.from(esperado);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  // Responde rápido: mensagens vão para a fila, histórico e eventos de conexão são tratados por trás.
  // O histórico (MESSAGES_SET) pode ser grande: aceita até 40 MB.
  /* aud-numeros: contato "@lid" sem número na mensagem ao vivo: completa pelo mapa da Evolution (cache por instância) */
  const cacheLid = d.mapaLid ? new CacheLid({ buscar: d.mapaLid, log }) : undefined;
  app.post('/webhooks/evolution', { bodyLimit: 40 * 1024 * 1024 }, async (req, reply) => {
    if (!d.evolution) return reply.code(404).send();
    if (d.evolution.token && !tokenConfere(req.headers['x-sintonia-token'], d.evolution.token)) return reply.code(401).send();
    let corpo = req.body;
    // Corpo estranho (vazio, lista, texto): aceita e ignora, para a Evolution não ficar reenviando.
    if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return { ignorado: true };
    const evento = eventoEvolution(corpo);
    const instancia = typeof (corpo as { instance?: unknown }).instance === 'string' ? String((corpo as { instance: string }).instance) : '';
    // Conectou, caiu, aparelho removido no celular: só atualiza o estado (o aviso sai por trás).
    // trocar-numero: conectou (state "open"): guarda o número do canal e percebe se é outro.
    if (evento === 'connection.update') await d.conexoes?.trocaNumero?.aoWebhook(corpo);
    // puxar-historico: conectou → daqui a 3 min busca na Evolution tudo o que ela guardou (pega o que o webhook perder).
    if (evento === 'connection.update' && instancia && (corpo as { data?: { state?: unknown } }).data?.state === 'open') d.puxarHistorico?.agendar(instancia, 180_000, { seRecente: true });
    if (d.whatsappSaude?.aoWebhook(corpo)) return { ok: true };
    /* vistos: ✓ saiu, ✓✓ entregue, ✓✓ azul lida, microfone azul áudio ouvido (messages.update) */
    if (evento === 'messages.update') {
      const status = d.evolution.canal.lerStatus?.(corpo) ?? [];
      if (status.length && d.evolution.status) await d.evolution.status(status).catch((e) => log('Falha ao registrar entrega (Evolution)', String(e)));
      return { status: status.length };
    }
    if (evento === 'messages.set') {
      // Histórico de conversas logo depois de conectar: grava sem IA, avisos nem funil, em segundo plano.
      let historico: MensagemRecebida[] = [];
      try {
        historico = lerWebhookEvolution(corpo);
      } catch (e) {
        log('Histórico do WhatsApp em formato estranho', String(e));
      }
      const dadosBrutos = (corpo as { data?: unknown }).data; const brutos = Array.isArray(dadosBrutos) ? dadosBrutos.length : Array.isArray((dadosBrutos as { messages?: unknown[] } | undefined)?.messages) ? (dadosBrutos as { messages: unknown[] }).messages.length : 0;
      log('Histórico do WhatsApp chegou', { instancia, mensagens: historico.length, recebidas: brutos, campos: dadosBrutos && typeof dadosBrutos === 'object' && !Array.isArray(dadosBrutos) ? Object.keys(dadosBrutos).slice(0, 8) : 'lista' }); /* para acompanhar a sincronização */
      d.whatsappSaude?.aoMensagem(instancia);
      d.puxarHistorico?.agendar(instancia); /* puxar-historico: 2 min depois do último pedaço, confere tudo na Evolution */
      /* grupos: o histórico dos grupos vai para Conversas de grupo */
      d.grupos?.aoWebhook(corpo).catch((e) => log('Falha ao importar histórico dos grupos', String(e)));
      // robustez: grava em lotes no banco e responde; o importador passa para as conversas por trás e continua de onde
      // parou se o app reiniciar (src/app/historico.ts). Se não der para gravar, responde erro: a Evolution manda de novo.
      if (d.historico) {
        const novas = await d.historico.receber(instancia, historico);
        return { historico: historico.length, novas };
      }
      const p = progressoHistorico.get(instancia) ?? { mensagens: 0, conversas: 0, em: new Date() };
      progressoHistorico.set(instancia, { ...p, em: new Date() });
      d.sintonia.importarHistorico(historico).then((r) => {
        const q = progressoHistorico.get(instancia) ?? p;
        progressoHistorico.set(instancia, { mensagens: q.mensagens + r.mensagens, conversas: q.conversas + r.conversas, em: new Date() });
      }).catch((e) => log('Falha ao importar histórico do WhatsApp', String(e)));
      return { historico: historico.length };
    }
    // aud-numeros: antes de ler, completa os "@lid" sem número (espera no máximo ~3 s pelo mapa; sem ele, segue).
    if (evento === 'messages.upsert' && cacheLid) corpo = (await cacheLid.completar(corpo)) as typeof corpo;
    let mensagens: MensagemRecebida[] = [];
    try {
      mensagens = d.evolution.canal.lerWebhook(corpo);
    } catch (e) {
      // Evento desconhecido ou fora do formato: nunca derruba o webhook.
      log('Webhook da Evolution fora do formato', { evento, erro: String(e).slice(0, 200) });
    }
    /* dono 03/12: mensagem de teste entre chips (whatsapp-saude): confere a chegada e não vira conversa. */
    mensagens = mensagens.filter((m) => {
      if (!m.texto?.includes(TESTE_CHIP)) return true;
      if (!m.deMim) d.whatsappSaude?.aoTeste(instancia, m.texto);
      return false;
    });
    // Mensagem recebida (da cliente): prova de que o canal está conectado; guarda a hora para a tela.
    const recebida = mensagens.filter((m) => !m.deMim).at(-1);
    if (recebida) d.whatsappSaude?.aoMensagem(instancia, recebida.em);
    else if (mensagens.length) d.whatsappSaude?.aoMensagem(instancia, undefined);
    /* grupos: mensagem de grupo do WhatsApp (Conversas de grupo), sem IA, funil, alarme nem automações */
    const grupos = d.grupos ? await d.grupos.aoWebhook(corpo).catch((e) => (log('Falha ao gravar mensagem de grupo', String(e)), 0)) : 0;
    if (grupos && !mensagens.length) d.whatsappSaude?.aoMensagem(instancia, undefined);
    const chamadas = d.chamadas ? await registrarChamadasWhatsapp(corpo).catch((e) => (log('Falha ao registrar ligação do WhatsApp', String(e)), 0)) : 0;
    /* menu-mensagem: reação, mensagem apagada ou editada (da cliente ou do celular da loja) */
    if (d.acoesMensagem) await d.acoesMensagem.aoReceber(lerAcoesEvolution(corpo)).catch((e) => log('Falha ao registrar reação do WhatsApp', String(e)));
    // Se gravar na fila falhar, responde erro: a Evolution reenvia (as repetidas são ignoradas pelo id).
    return { recebidas: await entregar('evolution', mensagens), ...(chamadas ? { chamadas } : {}), ...(grupos ? { grupos } : {}) };
  });

  // Faixa "WhatsApp desconectado" no app (qualquer pessoa logada vê; só a administração reconecta).
  app.get('/api/whatsapp/saude', async (req) => {
    if (!d.whatsappSaude) return { servidor: { ok: true }, canais: [], podeReconectar: false };
    const r = d.whatsappSaude.resumo();
    const u = req.usuario;
    return {
      servidor: { ok: r.servidor.ok, desde: r.servidor.desde },
      canais: r.canais
        .filter((c) => c.estado === 'desconectado')
        .map((c) => ({ id: c.id, nome: c.nome, desde: c.desde, motivo: c.motivo, precisaParear: c.precisaParear, reconectando: c.reconectando })),
      podeReconectar: !u || u.papel === 'admin' || u.papel === 'direcao',
    };
  });

  // ---------- WhatsApp oficial (Meta) ----------
  // URL para colar no painel da Meta: /webhook/meta (a antiga /webhooks/meta continua valendo).
  const verificarMeta = async (req: FastifyRequest, reply: import('fastify').FastifyReply) => {
    const q = req.query as Record<string, string | undefined>;
    const token = q['hub.verify_token'];
    if (d.meta && q['hub.mode'] === 'subscribe' && token && d.meta.verifyTokens.includes(token)) {
      return reply.type('text/plain').send(q['hub.challenge'] ?? '');
    }
    return reply.code(403).send();
  };

  const receberMeta = async (req: FastifyRequest, reply: import('fastify').FastifyReply) => {
    const meta = d.meta;
    if (!meta) return reply.code(404).send();
    const bruto = (req as unknown as { corpoBruto?: string }).corpoBruto ?? '';
    const assinatura = typeof req.headers['x-hub-signature-256'] === 'string' ? req.headers['x-hub-signature-256'] : undefined;
    // Cada App Secret só vale para os números da unidade dele: uma unidade não assina pela outra.
    let liberado: (numero: string) => boolean;
    let wabaLiberada: (waba: string) => boolean;
    if (!meta.segredos.length) {
      if (!meta.semAssinatura) return reply.code(401).send();
      liberado = () => true;
      wabaLiberada = () => true;
    } else {
      const validos = meta.segredos.filter((s) => assinaturaMetaValida(bruto, assinatura, s.appSecret));
      if (!validos.length) return reply.code(401).send();
      liberado = (numero) => validos.some((s) => !s.numeros || s.numeros.includes(numero));
      wabaLiberada = (waba) => validos.some((s) => !s.numeros || Boolean(s.wabas?.includes(waba)));
    }
    /* api-oficial: aviso de modelo (message_template_status_update / template_category_update), assinado pela unidade da WABA */
    if (meta.modelos) {
      const avisos = lerAvisosModelosMeta(req.body).filter((a) => wabaLiberada(a.wabaId));
      if (avisos.length) await meta.modelos(avisos).catch((e) => log('Falha no aviso de modelo (Meta)', String(e)));
    }
    const mensagens = meta.canal.lerWebhook(req.body).filter((m) => liberado(m.canalId));
    const status = (meta.canal.lerStatus?.(req.body) ?? []).filter((x) => liberado(x.canalId));
    for (const id of new Set([...mensagens, ...status].map((x) => x.canalId))) vistosMeta.set(id, new Date());
    if (status.length && meta.status) await meta.status(status).catch((e) => log('Falha ao registrar entrega (Meta)', String(e)));
    /* menu-mensagem: reação da cliente pela API oficial */
    if (d.acoesMensagem) await d.acoesMensagem.aoReceber(lerAcoesMeta(req.body).filter((x) => liberado(x.canalId))).catch((e) => log('Falha ao registrar reação (Meta)', String(e)));
    return { recebidas: await entregar('meta', mensagens), status: status.length };
  };
  app.get('/webhook/meta', verificarMeta);
  app.get('/webhooks/meta', verificarMeta);
  app.post('/webhook/meta', receberMeta);
  app.post('/webhooks/meta', receberMeta);

  // ---------- Facebook Messenger, Instagram Direct e TikTok (leads) ----------
  registrarWebhooksSociais(app, () => d.sociais, entregar, log);

  // ---------- Quem vê o quê ----------
  // Sem login configurado (testes antigos, uso local) tudo fica visível, como antes.
  const visivelPara = (req: FastifyRequest) => (c: Conversa) => !req.usuario || podeVer(req.usuario, c);
  /** Conversa que a pessoa logada pode ver; a de outra pessoa dá 404 (não revela que existe). */
  async function conversaVisivel(req: FastifyRequest): Promise<Conversa> {
    const c = await d.repo.buscarConversa((req.params as { id: string }).id).catch(() => undefined);
    if (!c || !visivelPara(req)(c)) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    return c;
  }
  /** Nome de quem está agindo: o da sessão; sem login, o que veio no corpo. */
  const nomeDe = (req: FastifyRequest, doCorpo?: string): string => {
    const nome = req.usuario?.nome ?? doCorpo;
    if (!nome) throw Object.assign(new Error('Informe quem está atendendo.'), { statusCode: 400 });
    return nome;
  };

  // ---------- API da tela do CRM ----------
  /*
   * robustez: a lista de Conversas sai do banco já filtrada e paginada (sem o antigo corte de 500 conversas):
   * - ?q= busca no servidor por nome, telefone ou texto das mensagens (acha cliente antiga);
   * - ?limite= (padrão 300) e ?antes=<cursor> para a rolagem infinita; o cursor da próxima página vem no
   *   cabeçalho x-sintonia-proximo (o corpo continua sendo a lista, como sempre);
   * - ?tag=<id> mostra só as conversas com essa tag. Cada conversa vem com as tags dela (id, nome, cor);
   * - ETag: o app pede a lista a cada 4 s; sem novidade, a resposta é 304 (sem corpo) e o navegador usa a que já tem.
   */
  const ListaQ = z.object({
    tag: z.string().min(1).optional(),
    q: z.string().trim().max(100).optional(),
    limite: z.coerce.number().int().min(1).max(500).default(300),
    antes: z.string().max(200).optional(),
    /* filtros-servidor: com ?f= a lista sai filtrada do banco (todos os filtros da tela) e com o total */
    f: z.enum(CHIPS).optional(),
    quem: z.enum(['minhas', 'sem', 'ia']).optional(),
    unidade: z.string().trim().max(60).optional(),
    etapa: z.string().max(400).optional(),
    origem: z.string().max(200).optional(),
    arquivo: z.enum(['0', '1']).optional(),
    /** filtros-servidor: 1 = manda os números dos chips e do painel no cabeçalho x-sintonia-contagens; 2 = também por origem (painel aberto). */
    contagens: z.enum(['0', '1', '2']).optional(),
    /** nota-lead: calor (quente, morno, frio), separados por vírgula. */
    calor: z.string().max(40).optional(),
  });
  const lerCursorLista = (c?: string): { em: Date; id: string } | undefined => {
    if (!c) return undefined;
    try {
      const [em, id] = Buffer.from(c, 'base64url').toString('utf8').split('|');
      const data = new Date(em ?? '');
      if (Number.isNaN(data.getTime()) || !/^[0-9a-f-]{36}$/i.test(id ?? '')) return undefined;
      return { em: data, id: id! };
    } catch {
      return undefined;
    }
  };
  /* filtros-servidor: filtros e contagens no banco (Postgres) ou, sem ele, em memória com as mesmas regras */
  const listaConversas: ListaConversas = d.listaConversas ?? new ListaConversasMemoria({ repo: d.repo, leituras: d.leituras, pessoais: d.pessoais, tags: d.gestao?.tags, calores: d.notaLead ? (ids) => d.notaLead!.calores(ids) : undefined });
  /* Selos de origem: a tela já os pede a cada 20 s; aqui ficam 15 s guardados (o filtro de origem é raro). */
  let selosCache: { em: number; selos: Promise<Record<string, SeloLeve>> } | undefined;
  const selosTodos = () => {
    if (!d.selosTodos) return Promise.resolve({} as Record<string, SeloLeve>);
    if (!selosCache || Date.now() - selosCache.em > 15_000) selosCache = { em: Date.now(), selos: d.selosTodos().catch(() => ({})) };
    return selosCache.selos;
  };
  app.get('/api/conversas', async (req, reply) => {
    const sino = await cabecalhoNotificacoes(opNotif, req, reply);
    const q = ListaQ.parse(req.query);
    const tagUuid = q.tag && /^[0-9a-f-]{36}$/i.test(q.tag) ? q.tag : undefined;
    const escopo = escopoDe(req.usuario);
    const filtro: FiltroLista | undefined = q.f
      ? {
          chip: q.f,
          quem: q.quem,
          unidade: q.unidade || undefined,
          etapas: q.etapa ? q.etapa.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 30) : undefined,
          tagId: q.tag || undefined,
          origem: q.origem || undefined,
          arquivo: q.arquivo === '1',
          busca: q.q || undefined,
          calores: q.calor ? q.calor.split(',').filter((x) => ['quente', 'morno', 'frio'].includes(x)) : undefined /* nota-lead */,
        }
      : undefined;
    const contar = q.contagens === '1' || q.contagens === '2';
    const precisaRadar = filtro?.chip === 'radar' || contar;
    const ctx = {
      escopo,
      usuarioId: req.usuario?.id,
      radarIds: precisaRadar && d.radarIds ? await d.radarIds().catch(() => []) : [],
      selos: filtro?.origem || q.contagens === '2' ? await selosTodos() : {},
      ...(() => { const desde = d.serenaPausaDesde?.(); return desde === undefined ? {} : { soAqui: { desde } }; })(),
    };
    const [pagina, contagens] = await Promise.all([
      filtro
        ? listaConversas.pagina(filtro, ctx, q.limite, lerCursorLista(q.antes)).then(async (p) => ({ ...p, ultimas: await d.repo.ultimasMensagens(p.conversas.map((c) => c.id)) }))
        : d.repo.paginaConversas({ escopo, limite: q.limite, antes: lerCursorLista(q.antes), busca: q.q && q.q.length >= 2 ? q.q : undefined, tagId: tagUuid }).then((p) => ({ ...p, total: undefined as number | undefined })),
      contar ? listaConversas.contagens({ arquivo: q.arquivo === '1', busca: q.q || undefined, origens: q.contagens === '2' }, ctx).catch(() => undefined) : undefined,
    ]);
    const lista = pagina.conversas.filter(visivelPara(req));
    const ids = lista.map((c) => c.id);
    const tags = d.gestao?.tags ? await d.gestao.tags.dasConversas(ids) : new Map<string, Array<{ id: string; nome: string; cor: string }>>();
    const lidas = d.leituras && req.usuario ? await d.leituras.doUsuario(req.usuario.id, ids) : new Map<string, Date>();
    /* conversas-gestos: "marcar como não lida" feito à mão (arrastar a linha ou segurar o dedo) */
    const marcadas = d.leituras && req.usuario ? await d.leituras.marcadasNaoLidas(req.usuario.id) : new Set<string>();
    const origens = d.origens ? await d.origens(ids).catch(() => ({}) as Record<string, never>) : undefined;
    const finalizadas = d.finalizadas ? await d.finalizadas(ids).catch(() => new Map<string, Date>()) : new Map<string, Date>();
    /* tipo-cliente: ícone antes do nome (nova, da casa, fiel, sumida) */
    const tipos = d.tiposCliente ? await d.tiposCliente(lista).catch(() => new Map<string, { tipo: string; visitasAno: number; ultimaVisita: string | null }>()) : undefined;
    /* conversa-extra: silenciada e arquivada para esta pessoa */
    const pessoais = d.pessoais && req.usuario ? await d.pessoais.doUsuario(req.usuario.id).catch(() => undefined) : undefined;
    /* nota-lead: nota, calor e próximo passo (ícone na foto) */
    const notas = d.notaLead ? await d.notaLead.dasConversas(lista.map((c) => c.id)).catch(() => undefined) : undefined;
    const agoraLista = new Date();
    const saida = lista
      .filter((c) => !q.tag || (tags.get(c.id) ?? []).some((t) => t.id === q.tag))
      .map((c) => {
        const m = pagina.ultimas.get(c.id);
        return { ...c, tags: tags.get(c.id) ?? [], ...(origens ? { origem: origens[c.id] ?? { icone: 'desconhecido' } } : {}), lidaAte: lidas.get(c.id) ?? null, marcadaNaoLida: marcadas.has(c.id), finalizadaEm: finalizadas.get(c.id) ?? null, ...(tipos ? { tipoCliente: tipos.get(c.id) ?? null } : {}), ...(pessoais ? camposPessoais(pessoais.get(c.id), c, agoraLista) : {}), ...(notas ? { nota: notas.get(c.id) ?? null } : {}), ultima: m ? { autor: m.autor, autorNome: m.autorNome, texto: m.texto.slice(0, 140), em: m.em, anexo: m.anexo, ...(m.entrega ? { entrega: m.entrega } : {}) } : null };
      });
    if (pagina.proximo) reply.header('x-sintonia-proximo', Buffer.from(`${pagina.proximo.em.toISOString()}|${pagina.proximo.id}`).toString('base64url'));
    /* filtros-servidor: total do filtro (o "Mostrar N conversas") e os números dos chips e do painel (texto codificado: nomes de campanha têm acento) */
    if (pagina.total !== undefined) reply.header('x-sintonia-total', String(pagina.total));
    const cont = contagens ? encodeURIComponent(JSON.stringify(contagens)) : '';
    if (cont) reply.header('x-sintonia-contagens', cont);
    return responderComEtag(req, reply, saida, (sino ? JSON.stringify(sino) : '') + `|${pagina.total ?? ''}|${cont}`);
  });

  // Lidas e não lidas por pessoa (menu ⋯ da lista: marcar tudo como lido, selecionar conversas).
  const IdsLeitura = z.object({ ids: z.array(z.string().uuid()).max(2000).optional(), todas: z.boolean().optional() });
  app.post('/api/conversas/lidas', async (req, reply) => {
    if (!d.leituras || !req.usuario) return reply.code(501).send({ erro: 'Leitura por pessoa indisponível' });
    const b = IdsLeitura.parse(req.body ?? {});
    // robustez: só as conversas pedidas (ou todas do escopo de quem pede), direto no banco.
    const visiveis = (await d.repo.listarConversas(b.todas ? { escopo: escopoDe(req.usuario) } : { ids: b.ids ?? [] })).filter(visivelPara(req)).map((c) => c.id);
    const ids = visiveis;
    await d.leituras.marcar(req.usuario.id, ids, new Date());
    return { ok: true, marcadas: ids.length };
  });
  app.post('/api/conversas/nao-lidas', async (req, reply) => {
    if (!d.leituras || !req.usuario) return reply.code(501).send({ erro: 'Leitura por pessoa indisponível' });
    const b = IdsLeitura.parse(req.body ?? {});
    const visiveis = new Set((await d.repo.listarConversas({ ids: b.ids ?? [] })).filter(visivelPara(req)).map((c) => c.id));
    const ids = (b.ids ?? []).filter((id) => visiveis.has(id));
    await d.leituras.desmarcar(req.usuario.id, ids);
    return { ok: true, marcadas: ids.length };
  });

  /* Lupa do topo da conversa: pesquisa em todas as mensagens dela (não só nas 200 que a tela carrega). */
  /* Faixa "Sincronizando suas conversas…" na lista de Conversas (dono 23/11): qualquer pessoa logada vê se o
     histórico do WhatsApp ainda está chegando. Ativo = falta importar ou chegou algo nos últimos 25 s. */
  app.get('/api/sincronizando', async () => {
    const agora = Date.now();
    const lista = [
      ...(d.historico?.todos?.() ?? []),
      ...[...progressoHistorico].map(([instancia, p]) => ({ instancia, ...p, faltam: 0 })),
    ].map((p) => ({ canal: p.instancia, conversas: p.conversas, mensagens: p.mensagens, faltam: p.faltam ?? 0, ativo: (p.faltam ?? 0) > 0 || Boolean(d.puxarHistorico?.andamento(p.instancia)?.rodando) || agora - new Date(p.em).getTime() < 25_000 }));
    return { ativo: lista.some((x) => x.ativo), canais: lista.filter((x) => x.ativo) };
  });

  app.get('/api/conversas/:id/busca', async (req) => {
    const conversa = await conversaVisivel(req);
    const q = String((req.query as { q?: unknown })?.q ?? '').trim().slice(0, 100);
    if (q.length < 2) return { termo: q, resultados: [] };
    const achadas = d.repo.buscarNaConversa
      ? await d.repo.buscarNaConversa(conversa.id, q, 50)
      : (await d.repo.mensagens(conversa.id, 5000)).filter((m) => m.texto.toLocaleLowerCase('pt-BR').includes(q.toLocaleLowerCase('pt-BR'))).reverse().slice(0, 50);
    return { termo: q, resultados: achadas.map((m) => ({ id: m.id, texto: m.texto, em: m.em, autor: m.autor, autorNome: m.autorNome ?? null })) };
  });

  /* ⋯ do topo da conversa › Exportar conversa: um .txt com todas as mensagens (permissão "exportar", como os relatórios). */
  /* treinar-ia (dono 27/11): "Baixar todas as conversas" num arquivo só, para estudar o jeito da equipe e treinar a IA.
     Só a gestão com a permissão "exportar". Por padrão sem dados pessoais das clientes (nome vira "Cliente", telefones,
     e-mails e CPF saem do texto); ?completo=1 traz como está. Fica na auditoria e no limite de exportações. */
  app.get('/api/conversas/exportar-todas', async (req, reply) => {
    const u = req.usuario;
    if (u && (!['admin', 'direcao', 'gerente'].includes(u.papel) || !pode(req, 'exportar'))) throw Object.assign(new Error('Só a gestão pode baixar todas as conversas.'), { statusCode: 403 });
    const completo = String((req.query as { completo?: unknown })?.completo ?? '') === '1';
    const conversas = (await d.repo.listarConversas({ escopo: escopoDe(u), incluirArquivadas: true })).filter(visivelPara(req));
    const ultimas = await d.repo.ultimasMensagens(conversas.map((c) => c.id)).catch(() => new Map<string, Mensagem>());
    conversas.sort((a, b) => (ultimas.get(b.id)?.em?.getTime?.() ?? 0) - (ultimas.get(a.id)?.em?.getTime?.() ?? 0));
    const dois = (n: number) => String(n).padStart(2, '0');
    const quando = (em: Date) => { const p = partesBahia(new Date(em)); return `${dois(p.dia)}/${dois(p.mes)}/${p.ano} ${dois(p.hora)}:${dois(p.minuto)}`; };
    const limpar = (t: string) => completo ? t : t
      .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[e-mail]')
      .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[cpf]')
      .replace(/(\+?\d[\d\s().-]{7,}\d)/g, (m) => (m.replace(/\D/g, '').length >= 8 ? '[telefone]' : m));
    const partes: string[] = [
      `Conversas da empresa — exportadas pela Sintonia em ${quando(new Date())} (horário da Bahia)`,
      completo ? 'Com os dados das clientes.' : 'Sem dados pessoais das clientes (nome trocado por "Cliente"; telefones, e-mails e CPF retirados).',
      `Total: ${conversas.length} conversas. Autores: Cliente, IA, nome da atendente, Sistema.`,
      '',
    ];
    let n = 0;
    for (const c of conversas) {
      const msgs = (await d.repo.mensagens(c.id, 3000)).filter((m) => m.texto?.trim());
      if (!msgs.length) continue;
      n++;
      const cliente = completo ? (c.nome || c.telefone || 'Cliente') : 'Cliente';
      const quem = (m: Mensagem) => (m.autor === 'cliente' ? cliente : m.autor === 'ia' ? 'IA' : m.autor === 'equipe' ? (m.autorNome || 'Equipe') : 'Sistema');
      partes.push(`==================== Conversa ${n} ====================`);
      partes.push(`Unidade: ${c.unidade || '—'} · Etapa: ${c.etapa}${completo && c.telefone ? ` · ${c.telefone}` : ''}`);
      for (const m of msgs) partes.push(`[${quando(m.em)}] ${quem(m)}: ${limpar(m.texto).replace(/\r?\n/g, ' ⏎ ')}`);
      partes.push('');
    }
    reply.header('content-type', 'text/plain; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="conversas.txt"; filename*=UTF-8''${encodeURIComponent(`Conversas Sintonia ${completo ? 'completas' : 'sem dados pessoais'}`)}.txt`);
    reply.header('cache-control', 'no-store');
    return '﻿' + partes.join('\r\n');
  });

  app.get('/api/conversas/:id/exportar', async (req, reply) => {
    const conversa = await conversaVisivel(req);
    if (req.usuario && !pode(req, 'exportar')) throw Object.assign(new Error('Você não tem permissão para exportar. Fale com a gestão.'), { statusCode: 403 });
    const msgs = await d.repo.mensagens(conversa.id, 20000);
    const dois = (n: number) => String(n).padStart(2, '0');
    const quando = (em: Date) => { const p = partesBahia(new Date(em)); return `${dois(p.dia)}/${dois(p.mes)}/${p.ano} ${dois(p.hora)}:${dois(p.minuto)}`; };
    const cliente = conversa.nome || conversa.telefone || 'Cliente';
    const quem = (m: (typeof msgs)[number]) => (m.autor === 'cliente' ? cliente : m.autor === 'ia' ? 'IA' : m.autor === 'equipe' ? (m.autorNome || 'Equipe') : 'Sistema');
    const texto = [`Conversa com ${cliente}${conversa.telefone ? ` (${conversa.telefone})` : ''}`, `Exportada pela Sintonia em ${quando(new Date())} (horário da Bahia)`, '',
      ...msgs.map((m) => `[${quando(m.em)}] ${quem(m)}: ${m.texto}`)].join('\r\n');
    const arquivo = `Conversa ${cliente}`.replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 60) || 'Conversa';
    reply.header('content-type', 'text/plain; charset=utf-8');
    reply.header('content-disposition', `attachment; filename="conversa.txt"; filename*=UTF-8''${encodeURIComponent(arquivo)}.txt`);
    reply.header('cache-control', 'no-store');
    return '\ufeff' + texto;
  });

  /** velocidade: miniatura nas até 40 fotos/vídeos mais novos que ainda podem aparecer sem a foto (a lista nunca leva). */
  const comMiniaturas = async (ms: Mensagem[]): Promise<Mensagem[]> => {
    const visuais = ms.filter((m) => m.anexo && (m.anexo.tipo === 'imagem' || m.anexo.tipo === 'video') && ['pendente', 'pronta', 'sob_demanda', 'expirada'].includes(m.anexo.situacao)).slice(-40); /* midia-sob-demanda: a prévia do "Baixar" */
    if (!visuais.length) return ms;
    const mapa = (await d.repo.miniaturas?.(visuais.map((m) => m.id)).catch(() => null)) ?? new Map<string, string>();
    if (!mapa.size) return ms;
    return ms.map((m) => (m.anexo && mapa.has(m.id) ? { ...m, anexo: { ...m.anexo, miniatura: mapa.get(m.id) } } : m));
  };
  app.get('/api/conversas/:id', async (req, reply) => {
    const conversa = await conversaVisivel(req);
    const id = conversa.id;
    const u = req.usuario;
    // dono 02/12: abrir não marca como lida: a bolinha fica até alguém responder (ou marcar como lida à mão).
    // Contato da equipe (aba Equipe) segue como no WhatsApp: abriu, leu.
    if (u && d.leituras) await (conversa.equipeEm ? d.leituras.marcar(u.id, [id], new Date()) : d.leituras.abriu(u.id, [id]));
    // Quem mais está respondendo agora (sem horário, para a tela só redesenhar quando muda).
    const digitando = (await d.sintonia.quemEstaRespondendoNaTela(id)) /* dono 01/12: inclui a Serena */
      .filter((x) => x.usuarioId !== u?.id)
      .map((x) => ({ usuarioId: x.usuarioId, nome: x.nome }));
    const permissoes = u
      ? { assumir: podeAssumir(u, conversa) && conversa.responsavelId !== u.id, transferir: podeTransferir(u, conversa) }
      : { assumir: !conversa.responsavelId, transferir: true };
    const tags = d.gestao?.tags ? await d.gestao.tags.daConversa(id) : [];
    // robustez: ETag (o app pede a conversa aberta a cada 4 s; sem novidade, 304 sem corpo).
    /* velocidade: as fotos e vídeos mais recentes levam a miniatura do WhatsApp (desfocada até a foto chegar) */
    const mensagens = await comMiniaturas(await d.repo.mensagens(id, 200));
    /* tipo-cliente: o mesmo tipo da lista, para o topo e a ficha */
    const equipe = Boolean(conversa.equipeEm); /* contato-equipe: quem é da equipe não tem tipo de cliente, temperatura nem disputa */
    const tipoCliente = equipe ? (d.tiposCliente ? null : undefined) : d.tiposCliente ? ((await d.tiposCliente([conversa]).catch(() => undefined))?.get(id) ?? null) : undefined;
    /* nota-lead: "Quente · quer agendar" e a faixa do próximo passo */
    const notaLead = equipe ? (d.notaLead ? null : undefined) : d.notaLead ? ((await d.notaLead.dasConversas([id]).catch(() => undefined))?.get(id) ?? null) : undefined;
    return responderComEtag(req, reply, {
      conversa: { ...conversa, tags, ...(tipoCliente !== undefined ? { tipoCliente } : {}), ...(notaLead !== undefined ? { nota: notaLead } : {}) },
      /* disputa: "Puxe em 0:45" ou "IA atendendo até agendar" no topo da conversa */
      ...(d.disputa ? { disputa: equipe ? null : await d.disputa.estadoDe(conversa).catch(() => null) } : {}),
      mensagens,
      sugestao: conversa.equipeEm ? null : await d.repo.sugestao(id) /* contato-equipe: a IA não sugere para quem é da equipe */,
      digitando,
      permissoes,
      // API oficial: até quando dá para escrever livremente (depois, só modelo aprovado).
      janela: d.sintonia.janelaDaResposta(conversa) /* conversa-unica: a do canal do "Responder por" */,
      /* menu-mensagem */
      ...(d.acoesMensagem ? { acoes: await d.acoesMensagem.daConversa(conversa, u).catch((e) => (log('Falha ao ler ações das mensagens', String(e)), null)) } : {}),
    });
  });

  /* conversas-gestos: prévia da conversa (segurar o dedo na linha da lista). Só leitura: NÃO marca como lida. */
  const PreviaQ = z.object({ limite: z.coerce.number().int().min(1).max(60).default(30) });
  app.get('/api/conversas/:id/previa', async (req) => {
    const { limite } = PreviaQ.parse(req.query);
    const c = await conversaVisivel(req);
    const mensagens = (await d.repo.mensagens(c.id, limite)).map((m) => ({ id: m.id, autor: m.autor, autorNome: m.autorNome, texto: m.texto, em: m.em, anexo: m.anexo ? { tipo: m.anexo.tipo, nomeArquivo: m.anexo.nomeArquivo, legenda: m.anexo.legenda, duracaoSeg: m.anexo.duracaoSeg, voz: m.anexo.voz } : undefined }));
    return { conversa: { id: c.id, nome: c.nome, telefone: c.telefone }, mensagens };
  });

  app.get('/api/conversas/:id/foto', async (req, reply) => {
    const c = await conversaVisivel(req).catch(() => undefined);
    const foto = c && d.fotos ? await d.fotos.da(c) : null;
    // "Sem foto" nunca fica guardado no navegador: assim que a foto existir, ela aparece.
    if (!foto) return reply.header('cache-control', 'no-store').code(204).send();
    return reply.header('cache-control', 'private, max-age=3600').type(foto.tipo).send(foto.conteudo);
  });

  app.post('/api/conversas/:id/digitando', async (req) => {
    const c = await conversaVisivel(req);
    await d.sintonia.equipeDigitando(c.id, req.usuario);
    return { ok: true };
  });

  const Envio = z.object({ texto: z.string().min(1), atendente: z.string().min(1).optional() });
  app.post('/api/conversas/:id/enviar', async (req) => {
    const b = Envio.parse(req.body);
    const c = await conversaVisivel(req);
    await d.sintonia.equipeEnviou(c.id, b.texto, nomeDe(req, b.atendente), req.usuario);
    return { ok: true };
  });

  // ---------- API oficial: janela de 24 h, modelos aprovados e "lida" ----------
  const ModeloCorpo = z.object({
    nome: z.string().min(1).max(512),
    idioma: z.string().min(2).max(15),
    parametros: z.array(z.string().max(1024)).max(20).optional(),
    atendente: z.string().min(1).optional(),
  });
  app.get('/api/conversas/:id/modelos', async (req) => {
    const c = await conversaVisivel(req);
    return { janela: d.sintonia.janelaDaResposta(c), modelos: await d.sintonia.modelosDa(c.id) };
  });
  app.post('/api/conversas/:id/modelo', async (req) => {
    const b = ModeloCorpo.parse(req.body);
    const c = await conversaVisivel(req);
    const r = await d.sintonia.equipeEnviouModelo(c.id, { nome: b.nome, idioma: b.idioma, parametros: b.parametros }, nomeDe(req, b.atendente), req.usuario);
    return { ok: true, texto: r.texto };
  });
  app.post('/api/conversas/:id/lida', async (req) => {
    const c = await conversaVisivel(req);
    // Abriu a conversa: as notificações dela deixam de contar no sino.
    if (req.usuario && d.notificacoes) await d.notificacoes.armazem.marcarDaConversa(req.usuario.id, c.id, agora()).catch(() => 0);
    return { ok: await d.sintonia.marcarLida(c.id) };
  });

  /* ia-so-aqui: `soAqui: true` com "IA atende" e a Serena pausada = ligar a Serena só nesta conversa (precisa de login;
     quem pode mudar o modo é quem vê a conversa, como antes). Fica na auditoria e no histórico da conversa. */
  const Modo = z.object({ modo: z.enum(['ia', 'copiloto', 'humano']), soAqui: z.boolean().optional() });
  app.post('/api/conversas/:id/modo', async (req) => {
    const { modo, soAqui: pediuSoAqui } = Modo.parse(req.body);
    const c = await conversaVisivel(req);
    const soAqui = Boolean(pediuSoAqui && modo === 'ia' && d.serenaPausada?.());
    if (soAqui && !req.usuario) throw Object.assign(new Error('Faça login para continuar.'), { statusCode: 401 });
    await d.disputa?.antesDeMudarModo(c, modo, req.usuario); /* disputa: trava da IA e "devolver para a IA" */
    const por = req.usuario ? { id: req.usuario.id, nome: req.usuario.nome } : { nome: nomeDe(req, 'Equipe') };
    await d.sintonia.mudarModo(c.id, modo, { ...(soAqui ? { liberarSerena: por } : {}), por });
    if (soAqui) {
      await d.protecao?.auditoria
        ?.registrar({ empresaId: c.empresaId, acao: 'serena_so_nesta_conversa', autorId: req.usuario!.id, autorNome: req.usuario!.nome, papel: req.usuario!.papel ?? null, alvo: `conversa:${c.id}`, detalhe: { conversaId: c.id }, ip: req.ip, em: agora() })
        .catch(() => undefined);
    }
    return { ok: true, soAqui };
  });

  /*
   * unidade-cliente: a equipe troca a unidade da conversa (ficha ou topo). unidade '' = "Sem unidade" (todas veem).
   * Quem vê a conversa pode trocar; depois de trocar, quem não é da unidade nova deixa de ver (devolve visivel: false).
   */
  const UnidadeConversa = z.object({ unidade: z.union([z.literal(''), zUnidade({ ativa: true })]) });
  app.post('/api/conversas/:id/unidade', async (req) => {
    const { unidade } = UnidadeConversa.parse(req.body);
    const c = await conversaVisivel(req);
    const por = { nome: nomeDe(req, 'Equipe'), ...(req.usuario ? { id: req.usuario.id } : {}) };
    const r = await d.sintonia.definirUnidade(c.id, unidade, por);
    if (!r) throw Object.assign(new Error('Conversa não encontrada'), { statusCode: 404 });
    if (r.resultado === 'conflito') throw Object.assign(new Error('Esta cliente já tem outra conversa nessa unidade. Junte as duas (Conversa única) antes de trocar.'), { statusCode: 409 });
    if (r.resultado === 'invalida') throw Object.assign(new Error('Essa unidade não está cadastrada (Empresa › Unidades).'), { statusCode: 400 });
    return { ok: true, unidade: r.conversa.unidade, mudou: r.resultado === 'mudou', visivel: visivelPara(req)(r.conversa) };
  });

  const Rascunho = z.object({ rascunho: z.string().min(1) });
  app.post('/api/conversas/:id/revisar', async (req, reply) => {
    const rascunho = Rascunho.parse(req.body).rascunho;
    const c = await conversaVisivel(req);
    if (!d.revisar) return reply.code(501).send({ erro: 'Revisão indisponível' });
    return d.revisar(c.id, rascunho);
  });

  // ---------- Dona da conversa: assumir, transferir, liberar ----------
  const proibido = (msg: string) => Object.assign(new Error(msg), { statusCode: 403 });
  const exigeLogin = (req: FastifyRequest) => {
    if (!req.usuario || !d.auth) throw Object.assign(new Error('Faça login para continuar.'), { statusCode: 401 });
    return { u: req.usuario, contas: d.auth.contas };
  };
  const resumoDona = (c: Conversa | undefined) => ({ ok: true, responsavelId: c?.responsavelId ?? null, responsavelNome: c?.responsavelNome ?? null });

  app.post('/api/conversas/:id/assumir', async (req) => {
    const { u } = exigeLogin(req);
    const c = await conversaVisivel(req);
    if (!podeAssumir(u, c)) throw proibido('Esta conversa já tem dona. Peça para a gerente transferir para você.');
    /* disputa: lead esperando = quem chegou primeiro puxa; IA travada até agendar = 409 ia_atendendo */
    const puxou = d.disputa ? await d.disputa.puxar(c.id, u) : undefined;
    if (puxou) return resumoDona(puxou);
    return resumoDona(await d.sintonia.definirResponsavel(c.id, { id: u.id, nome: u.nome }, u, 'assumiu'));
  });

  /** Pessoas que podem receber esta conversa (para a janela "Transferir"). */
  app.get('/api/conversas/:id/transferir', async (req) => {
    const { u, contas } = exigeLogin(req);
    const c = await conversaVisivel(req);
    if (!podeTransferir(u, c)) throw proibido('Só a dona da conversa ou a gerência pode transferir.');
    const pessoas = (await contas.listarUsuarios(u.empresaId)).filter((p) => podeReceber(p, c) && p.papel !== 'admin' && p.papel !== 'direcao');
    return pessoas.map((p) => ({ id: p.id, nome: p.nome, papel: p.papel, eu: p.id === u.id, dona: p.id === c.responsavelId }));
  });

  const Transferir = z.object({ usuarioId: z.string().min(1).nullable() });
  app.post('/api/conversas/:id/transferir', async (req) => {
    const { u, contas } = exigeLogin(req);
    const { usuarioId } = Transferir.parse(req.body);
    const c = await conversaVisivel(req);
    if (!podeTransferir(u, c)) throw proibido('Só a dona da conversa ou a gerência pode transferir.');
    if (usuarioId === null) return resumoDona(await d.sintonia.definirResponsavel(c.id, null, u, 'liberou'));
    const alvo = await contas.buscarPorId(usuarioId).catch(() => undefined);
    if (!alvo || !podeReceber(alvo, c)) {
      throw Object.assign(new Error('Essa pessoa não está ativa ou não atende esta unidade.'), { statusCode: 400 });
    }
    return resumoDona(await d.sintonia.definirResponsavel(c.id, { id: alvo.id, nome: alvo.nome }, u, alvo.id === u.id ? 'assumiu' : 'transferiu'));
  });

  const agora = d.agora ?? (() => new Date());
  // Lista de falhas da fila (mensagens que não conseguimos processar depois de várias tentativas).
  // Falhas mostram mensagens de qualquer conversa: só para quem vê tudo.
  const soQuemVeTudo = (req: FastifyRequest) => {
    if (req.usuario && !veTudo(req.usuario)) throw proibido('Só a direção e a administração veem as falhas da fila.');
  };
  app.get('/api/fila/falhas', async (req, reply) => {
    soQuemVeTudo(req);
    if (!d.fila) return reply.code(404).send();
    return d.fila.fila.falhas();
  });
  app.post('/api/fila/falhas/:id/reprocessar', async (req, reply) => {
    soQuemVeTudo(req);
    if (!d.fila) return reply.code(404).send();
    await d.fila.fila.reprocessar(Number((req.params as { id: string }).id), new Date());
    d.fila.avisar?.();
    return { ok: true };
  });

  app.get('/api/situacao', async () => ({
    ...(d.situacao?.() ?? { iaLigada: false, agendaLigada: Boolean(d.agenda), numerosReais: 0 }),
    simulador: Boolean(d.clienteTeste),
  }));

  const ClienteTeste = z
    .object({
      unidade: zUnidade({ ativa: true }),
      nome: z.string().trim().min(2).max(60),
      telefone: z.string().regex(/^5599\d{9}$/, 'Telefone de teste inválido'),
      texto: z.string().trim().max(2000).optional(),
      /** Mídia de teste: como se a cliente mandasse uma foto, áudio, vídeo ou documento. */
      midia: z
        .object({
          base64: z.string().min(1),
          mimetype: z.string().regex(/^[\w.+-]+\/[\w.+-]+(\s*;.*)?$/),
          nomeArquivo: z.string().trim().min(1).max(200).optional(),
          duracaoSeg: z.number().min(0).max(4 * 3600).optional(),
        })
        .optional(),
      anuncio: z
        .object({
          adId: z.string().regex(/^\d{5,25}$/).optional(),
          titulo: z.string().trim().max(200).optional(),
          texto: z.string().trim().max(500).optional(),
          /* seguranca-abertura: só http(s) — o endereço vira link na Origem do lead (javascript: rodaria no clique) */
          url: z.string().url().max(500).regex(/^https?:\/\//i, 'Use um endereço http(s).').optional(),
          miniaturaUrl: z.string().url().max(1000).regex(/^https?:\/\//i, 'Use um endereço http(s).').optional(),
          ctwaClid: z.string().max(300).optional(),
        })
        .optional(),
    })
    .refine((b) => Boolean(b.texto) || Boolean(b.midia), 'Escreva a mensagem ou mande um arquivo');
  app.post('/api/teste/cliente', { bodyLimit: 8 * 1024 * 1024 }, async (req, reply) => {
    if (!d.clienteTeste) return reply.code(404).send({ erro: 'Simulador desligado' });
    const b = ClienteTeste.parse(req.body);
    // seguranca-abertura: o simulador cria conversa; só nas unidades que a pessoa atende (como "Nova conversa").
    const alcance = escopoDe(req.usuario).unidades;
    if (alcance && !alcance.includes(b.unidade)) throw proibido('Você não atende essa unidade.');
    await d.clienteTeste(b);
    return { ok: true };
  });

  // ---------- Fotos, áudios, vídeos e documentos ----------
  /* trocar-numero: Conversas › "Arquivadas do número antigo" (consultar e desarquivar) */
  registrarArquivadasNumero(app, { repo: d.repo, empresaId: d.contatos?.empresaId ?? process.env.SINTONIA_EMPRESA_ID ?? 'imperio', ...(d.protecao?.auditoria ? { auditoria: d.protecao.auditoria } : {}) });
  registrarContatoEquipe(app, { repo: d.repo, ...(d.leituras ? { leituras: d.leituras } : {}), ...d.contatoEquipe, agora, log }); /* contato-equipe */
  if (d.pessoais) registrarConversasPessoais(app, { pessoais: d.pessoais, visiveis: async (req) => (await d.repo.listarConversas()).filter(visivelPara(req)),
    denunciar: async (req, c, motivo) => {
      const u = req.usuario;
      if (u) await d.protecao?.auditoria?.registrar({ empresaId: c.empresaId, acao: 'denunciou um contato', autorId: u.id, autorNome: u.nome, papel: u.papel, detalhe: { motivo, contato: c.nome ?? c.telefone, conversa: c.id }, ip: req.ip });
    } }); /* conversa-extra */
  if (d.contatos) registrarContatos(app, { contatos: d.contatos.armazem, empresaId: d.contatos.empresaId, conversaVisivel, renomear: (id, nome) => d.sintonia.renomearCliente(id, nome) });
  registrarRotasMidia(app, { sintonia: d.sintonia, repo: d.repo, midias: d.midias, agora: d.agora, conversaVisivel, quemDe: (req) => req.usuario });

  // Painel e relatório só contam as conversas que a pessoa pode ver.
  const filtroDe = (req: FastifyRequest) => (req.usuario && !veTudo(req.usuario) ? visivelPara(req) : undefined);
  app.get('/api/relatorio', async (req) => ({ texto: await d.sintonia.relatorioDoDia(agora(), filtroDe(req)) }));
  // relatorios-banco: "esperando resposta agora" e os modos das conversas contados no banco (todas as que a pessoa vê).
  app.get('/api/painel', async (req) => {
    const [r, agoraConversas] = await Promise.all([d.sintonia.resumoDoDia(agora(), filtroDe(req)), contarAgora(d.repo, escopoDe(req.usuario)).catch(() => undefined)]);
    return { ...r, agoraConversas };
  });

  // ---------- aba Atualizações (só do que a pessoa pode ver) ----------
  // O contador do sino vai junto (cabeçalho x-notificacoes; com ?notificacoes=1, também no corpo).
  app.get('/api/atualizacoes', async (req, reply) => {
    const ve = visivelPara(req);
    const gestao = !req.usuario || veTudo(req.usuario);
    const [lista, resumo] = await Promise.all([
      atualizacoesDeHoje(d.repo, agora(), (c, tipo) => (c ? ve(c) : gestao) && (tipo !== 'falha' || gestao)),
      cabecalhoNotificacoes(opNotif, req, reply),
    ]);
    if ((req.query as { notificacoes?: string }).notificacoes === '1') {
      return { atualizacoes: lista, notificacoes: resumo ?? { naoLidas: 0, versao: 0, silencio: false } };
    }
    return lista;
  });

  // ---------- aba Ligações ----------
  app.get('/api/ligacoes', async (req) => {
    const p = partesBahia(agora());
    const inicio = bahia(p.ano, p.mes, p.dia);
    const ve = visivelPara(req);
    return {
      sugestoes: await quemLigar(d.repo, agora(), ve, req.usuario ? { empresaId: req.usuario.empresaId } : {}), /* relatorios-banco: candidatas escolhidas no banco */
      hoje: await ligacoesDoDia(d.repo, inicio, new Date(inicio.getTime() + DIA), (c) => Boolean(c && ve(c))),
    };
  });
  const Ligacao = z.object({
    resultado: z.enum(['atendeu', 'nao_atendeu', 'agendou', 'caixa_postal']),
    nota: z.string().max(500).optional(),
    atendente: z.string().min(1).optional(),
    /** A ligação que o app já registrou ao tocar em Ligar (tela Ligações): só recebe o resultado. */
    chamadaId: z.string().max(64).optional(),
    /** ligacoes-modos: por onde foi (quando a ligação não passou pela tela Ligações). */
    modo: z.enum(['telefone', 'whatsapp']).optional(),
  });
  app.post('/api/conversas/:id/ligacao', async (req) => {
    const c = await conversaVisivel(req);
    const b = Ligacao.parse(req.body);
    await registrarLigacao(d.repo, c, { resultado: b.resultado, nota: b.nota, atendente: nomeDe(req, b.atendente), atendenteId: req.usuario?.id, agora: agora() });
    if (d.chamadas) {
      const ja = b.chamadaId ? await d.chamadas.armazem.buscar(b.chamadaId) : undefined;
      if (ja && ja.conversaId === c.id) await d.chamadas.armazem.atualizar(ja.id, { resultado: b.resultado });
      else await d.chamadas.armazem.registrar({ empresaId: c.empresaId, conversaId: c.id, telefone: c.telefone, direcao: 'efetuada', resultado: b.resultado, atendenteId: req.usuario?.id ?? null, atendenteNome: nomeDe(req, b.atendente), unidade: c.unidade, em: agora(), origem: 'app', modo: b.modo ?? null });
    }
    return { ok: true };
  });
  if (d.chamadas) registrarLigacoes(app, { repo: d.repo, chamadas: d.chamadas.armazem, empresaId: d.chamadas.empresaId, agora });

  if (d.layoutsPainel) registrarLayoutPainel(app, d.layoutsPainel);
  if (d.poolReunioes) registrarReunioes(app, d.poolReunioes, {
    aoReuniao: d.aoReuniao,
    /* atendimento-extra */ avisos: d.avisosReuniao,
    podeAbrir: async (req, id) => {
      const c = await d.repo.buscarConversa(id);
      return Boolean(c && (!req.usuario || (c.empresaId === req.usuario.empresaId && podeVer(req.usuario, c))));
    },
  });
  if (d.poolRotina) registrarRotina(app, { pool: d.poolRotina, contas: d.auth?.contas, repo: d.repo, visivelPara, agora });
  if (d.presencas) registrarPresenca(app, { presencas: d.presencas, contas: d.auth?.contas, aoMudar: d.aoMudarPresenca });

  // ---------- Tags, aba IA, painel completo e empresa ----------
  registrarGestao(app, {
    ...d.gestao,
    repo: d.repo,
    agora,
    visivelPara,
    conversaVisivel,
    contas: d.auth?.contas,
    painel: d.gestao?.painel ?? fontePainelPara(d.repo),
  });

  // ---------- Botão "Agendar" dentro do CRM (sem abrir o Trinks) ----------
  // Unidade do cadastro; a agenda dela diz se agenda (Conexões › Agenda).
  const UnidadeQ = zUnidade();

  const clientesAgenda: BaseClientesAgenda = d.clientesAgenda ?? new BaseClientesAgendaMemoria(); /* agendar-cliente */
  function exigeAgenda(): Agenda {
    if (!d.agenda) throw Object.assign(new Error('Agenda não configurada (Conexões › Agenda)'), { statusCode: 501 });
    return d.agenda;
  }

  /* trinks-limite: lista que veio do cache guardado porque o sistema está no limite ou fora: avisa no cabeçalho
     (x-agenda-desatualizada = quando foi lida), sem mudar o formato da resposta. */
  const avisarDesatualizada = (lista: unknown, reply: import('fastify').FastifyReply) => {
    const desde = desatualizadoDesde(lista);
    if (desde) reply.header('x-agenda-desatualizada', desde.toISOString());
  };

  app.get('/api/agenda/servicos', async (req, reply) => {
    const { unidade } = z.object({ unidade: UnidadeQ }).parse(req.query);
    const { sistema, local } = agendaDaUnidade(exigeAgenda(), unidade);
    const servicos = await sistema.listarServicos(local);
    avisarDesatualizada(servicos, reply);
    const lista = servicos
      .filter((s) => s.visivelParaCliente !== false)
      .map((s) => ({ id: s.id, nome: s.nome, categoria: s.categoria ?? null, duracaoMin: s.duracaoEmMinutos, preco: s.preco, precoHoje: s.valorPromocional ?? s.preco }));
    lembrarServicos(req.usuario?.empresaId ?? process.env.SINTONIA_EMPRESA_ID ?? 'imperio', unidade, lista); /* agendar-ficha: a sugestão da IA casa o serviço sem chamar a agenda de novo */
    return lista;
  });

  app.get('/api/agenda/profissionais', async (req, reply) => {
    const { unidade } = z.object({ unidade: UnidadeQ }).parse(req.query);
    const { sistema, local } = agendaDaUnidade(exigeAgenda(), unidade);
    const lista = await sistema.listarProfissionais(local);
    avisarDesatualizada(lista, reply);
    return lista.filter((p) => p.possuiAgenda !== false).map((p) => ({ id: p.id, nome: p.apelido || p.nome }));
  });

  /* trinks-limite: o sistema de agenda de cada unidade está no limite? ("Trinks no limite até HH:MM", uso do mês). */
  app.get('/api/agenda/limite', async (req) => {
    const { unidade } = z.object({ unidade: UnidadeQ.optional() }).parse(req.query);
    const fonte = exigeAgenda();
    const unidades = unidade ? [unidade] : unidadesComAgenda();
    return {
      unidades: unidades.map((u) => {
        let estado: EstadoFila | null = null;
        let sistema: string | null = null;
        try {
          const a = agendaDaUnidade(fonte, u);
          sistema = a.tipo;
          const comLimite = a.sistema as Partial<{ estadoLimite(): EstadoFila }>;
          estado = comLimite.estadoLimite?.() ?? null;
        } catch {
          /* unidade sem agenda conectada */
        }
        return {
          unidade: u,
          sistema,
          noLimite: estado?.noLimite ?? false,
          ate: estado?.ate?.toISOString() ?? null,
          motivo: estado?.motivo ?? null,
          fundoPausado: estado?.fundoPausado ?? false,
          mensagem: estado?.mensagem ?? null,
          uso: estado?.uso ?? null,
        };
      }),
    };
  });

  app.get('/api/agenda/horarios', async (req) => {
    const q = z
      .object({
        unidade: UnidadeQ,
        data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        servicoId: z.coerce.number().int(),
        profissionalId: z.coerce.number().int().optional(),
      })
      .parse(req.query);
    return horariosLivres(exigeAgenda(), q.unidade, q.data, q.servicoId, q.profissionalId, agora());
  });

  const Agendar = z.object({
    unidade: UnidadeQ,
    servicoId: z.number().int(),
    profissionalId: z.number().int(),
    data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    hora: z.string().regex(/^\d{1,2}:\d{2}$/),
    nomeCliente: z.string().min(3),
    /** Só sem login (teste local): com login vale o nome da sessão. */
    atendente: z.string().min(1).optional(),
    /** Envia a confirmação padrão para a cliente pelo WhatsApp. */
    enviarConfirmacao: z.boolean().default(true),
    /*
     * agendar-cliente: a cliente que a equipe confirmou no "Para quem é?":
     * - existente: o id do cadastro que a busca mostrou ("É ela"); o agendamento usa esse cadastro, nunca cria outro;
     * - nova: "Cliente nova — não encontrei cadastro": o cadastro só é criado agora, na confirmação.
     *   `mesmoTelefoneVisto`: a equipe viu cadastros com o mesmo telefone e disse que é outra pessoa (mãe e filha).
     *   `conferido`: a busca já conferiu o telefone no sistema (não precisa gastar outra consulta).
     * Sem `cliente`: o jeito de antes (vínculo, id guardado ou telefone; sem cadastro, cria).
     */
    cliente: z
      .discriminatedUnion('tipo', [
        z.object({ tipo: z.literal('existente'), id: z.number().int().positive() }),
        z.object({
          tipo: z.literal('nova'),
          mesmoTelefoneVisto: z.boolean().default(false),
          conferido: z.boolean().default(false),
          /* dados opcionais do cadastro novo da cliente da conversa (outra pessoa manda em paraOutra) */
          dataNascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          email: z.string().trim().toLowerCase().email().max(200).optional(),
        }),
      ])
      .optional(),
    /* reagendar: o horário é de OUTRA pessoa (nomeCliente = nome completo dela). Marca no cadastro dela; o da dona não muda. */
    paraOutra: z
      .object({
        telefone: z.string().trim().max(30).optional(),
        dataNascimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        email: z.string().trim().toLowerCase().email().max(200).optional(),
      })
      .optional(),
  });

  app.post('/api/conversas/:id/agendar', async (req, reply) => {
    const b = Agendar.parse(req.body);
    const conversa = await conversaVisivel(req);
    // robustez: a confirmação vai para a cliente pelo WhatsApp: precisa da permissão "Responder".
    if (b.enviarConfirmacao) exigir(req, 'responder', 'Você não tem permissão para responder clientes. Agende sem enviar a confirmação ou fale com a gestão.');
    const atendente = nomeDe(req, b.atendente);
    // Anti-duplicidade antes de gravar no Trinks: se outra pessoa já está respondendo, nada é marcado.
    if (req.usuario) await d.sintonia.conferirVez(conversa.id, req.usuario);
    try {
      /* reagendar: para outra pessoa, a mesma regra da IA (para_outra_pessoa): procura pelo telefone dela; sem telefone,
         pelo nome (só se houver um cadastro só com esse nome); senão cria com os dados dela. */
      const { paraOutra, cliente, ...pedido } = b;
      let outra: { paraOutraPessoa: { telefone?: string }; clienteId?: number; extrasCliente?: { dataNascimento?: string; email?: string } } | undefined;
      /* agendar-cliente: cadastro escolhido na busca. Só vale um id que a Sintonia conhece (base local, vínculo ou o já
         usado nesta conversa): ninguém agenda num id qualquer. */
      let escolha: { clienteId?: number; criarNova?: { conferirTelefone: boolean }; extrasCliente?: { dataNascimento?: string; email?: string } } = {};
      if (cliente) {
        const { tipo } = agendaDaUnidade(exigeAgenda(), b.unidade);
        const empresaId = conversa.empresaId || process.env.SINTONIA_EMPRESA_ID || 'imperio';
        if (cliente.tipo === 'existente') {
          const conhecido =
            (await clientesAgenda.porId(empresaId, b.unidade, tipo, cliente.id).catch(() => null)) ||
            (await clientesAgenda.vinculo(empresaId, conversa.id, b.unidade, tipo).catch(() => null))?.clienteId === cliente.id ||
            (tipo === 'trinks' && conversa.trinksClienteId === cliente.id);
          if (!conhecido) return reply.code(400).send({ erro: 'Não achei esse cadastro. Busque a cliente de novo.', codigo: 'cliente_desconhecida' });
          escolha = { clienteId: cliente.id };
        } else {
          // Cliente nova: com o mesmo telefone já na base e a equipe sem ter visto, não cria duplicado.
          const tel = paraOutra ? paraOutra.telefone : conversa.telefone;
          if (tel && !cliente.mesmoTelefoneVisto) {
            const ja = await clientesAgenda.porTelefone(empresaId, b.unidade, tipo, variantesTelefone(tel)).catch(() => []);
            if (ja.length)
              return reply.code(409).send({ erro: `Já existe cadastro com este telefone${ja[0]!.nome ? ` (${ja[0]!.nome})` : ''}. Confira quem é antes de agendar.`, codigo: 'cliente_existe' });
          }
          const extras = { ...(cliente.dataNascimento ? { dataNascimento: cliente.dataNascimento } : {}), ...(cliente.email ? { email: cliente.email } : {}) };
          escolha = { criarNova: { conferirTelefone: !cliente.conferido && !cliente.mesmoTelefoneVisto }, ...(!paraOutra && Object.keys(extras).length ? { extrasCliente: extras } : {}) };
        }
      }
      if (paraOutra) {
        const nome = b.nomeCliente.trim();
        if (cliente?.tipo !== 'existente' && nome.split(/\s+/).length < 2) return reply.code(400).send({ erro: 'Informe o nome completo da outra pessoa.' });
        const tel = paraOutra.telefone ? normalizarCelular(paraOutra.telefone) : null;
        if (paraOutra.telefone && !tel) return reply.code(400).send({ erro: 'Esse telefone não parece um celular válido (com DDD).' });
        let clienteId: number | undefined;
        if (!tel && !cliente) {
          const { sistema, local } = agendaDaUnidade(exigeAgenda(), b.unidade);
          const achados = sistema.buscarClientesPorNome ? (await sistema.buscarClientesPorNome(local, nome).catch(() => [])).filter((x) => mesmoNome(x.nome, nome)) : [];
          if (achados.length === 1) clienteId = achados[0]!.id;
        }
        const extras = { ...(paraOutra.dataNascimento ? { dataNascimento: paraOutra.dataNascimento } : {}), ...(paraOutra.email ? { email: paraOutra.email } : {}) };
        outra = { paraOutraPessoa: tel ? { telefone: tel } : {}, ...(clienteId ? { clienteId } : {}), ...(Object.keys(extras).length ? { extrasCliente: extras } : {}) };
      }
      const r = await agendar(
        exigeAgenda(),
        conversa,
        { ...pedido, ...(outra ?? {}), ...escolha, origem: `${atendente} pelo CRM` },
        agora(),
      );
      await d.sintonia.equipeAgendou(conversa.id, { tipo: 'agendou', agendamento: r.agendamento, clienteTrinksId: r.clienteTrinksId, ...(outra ? { paraOutraPessoa: true } : {}) }, atendente, req.usuario);
      // dono 01/12: com a confirmação da unidade escrita em Jeito de atender, vai ela (nome da unidade e orientações).
      const modelo = await d.confirmacaoDaUnidade?.(r.agendamento.unidade).catch(() => null);
      const confirmacao = modelo
        ? preencherConfirmacao(modelo, outra ? b.nomeCliente : (conversa.nome ?? b.nomeCliente), r)
        : outra
          ? textoConfirmacao(conversa.nome ?? undefined, r).replace(/Seu horário está confirmado:/, `O horário de ${b.nomeCliente.trim().split(/\s+/)[0]} está confirmado:`)
          : textoConfirmacao(conversa.nome ?? b.nomeCliente, r);
      // dono 01/12: o horário já está no Trinks; se a confirmação não sair no WhatsApp, a tela diz isso (não dá erro de
      // agendamento, para ninguém marcar de novo).
      let erroConfirmacao: string | null = null;
      if (b.enviarConfirmacao) await d.sintonia.equipeEnviou(conversa.id, confirmacao, atendente, req.usuario).catch((e) => { erroConfirmacao = String((e as Error)?.message ?? e).slice(0, 200); });
      await d.aoAgendarPeloCrm?.(conversa.id).catch(() => undefined); // dono 01/12: agendou = atendimento finalizado e lido
      /* agendar-fluxo: `confirmacaoEnviada` diz à tela se a confirmação foi mesmo pelo WhatsApp (o "Agendado!" só mostra
         "Confirmação enviada no WhatsApp" quando foi); `confirmacao` é o texto, que volta sempre. */
      return { ok: true, agendamentoId: r.agendamento.trinksId, valor: r.valor, confirmacao, confirmacaoEnviada: b.enviarConfirmacao && !erroConfirmacao, ...(erroConfirmacao ? { erroConfirmacao } : {}) };
    } catch (e) {
      if (e instanceof ErroAgendamento) {
        return reply.code(e.codigo === 'horario_ocupado' || e.codigo === 'cliente_existe' ? 409 : 400).send({ erro: e.message, codigo: e.codigo });
      }
      throw e;
    }
  });

  /* agendar-cliente: busca da cliente no "Para quem é?" (base local primeiro, depois o sistema de agenda) */
  registrarClienteAgenda(app, { base: clientesAgenda, fonte: exigeAgenda, conversaVisivel, empresaId: process.env.SINTONIA_EMPRESA_ID || 'imperio' });
  /* reagendar: horários marcados da cliente e "Reagendar" pela equipe (topo da conversa) */
  registrarSugestaoAgendamento(app, { repo: d.repo, conversaVisivel, agora }); /* agendar-ficha: "A IA entendeu da conversa" */
  registrarRemarcarEquipe(app, { agenda: () => d.agenda, sintonia: d.sintonia, conversaVisivel, nomeDe, ...(d.protecao?.auditoria ? { auditoria: d.protecao.auditoria } : {}), empresaId: process.env.SINTONIA_EMPRESA_ID || 'imperio', agora, log });

  if (opNotif) registrarNotificacoes(app, opNotif);

  app.setErrorHandler((erro, _req, reply) => {
    if (erro instanceof z.ZodError) return reply.code(400).send({ erro: 'Dados inválidos', detalhes: erro.issues });
    if (erro instanceof ErroAgendamento) return reply.code(400).send({ erro: erro.message, codigo: erro.codigo });
    // Envio pelo WhatsApp não oficial que não saiu: a mensagem explicada chega à tela.
    if (erro instanceof ErroEnvioWhatsApp) {
      log('Envio pelo WhatsApp não saiu', { codigo: erro.codigo, detalhe: erro.detalhe.slice(0, 300) });
      return reply.code(erro.statusCode).send({ erro: erro.message, codigo: erro.codigo });
    }
    if (erro instanceof ErroIntegracaoPendente) return reply.code(501).send({ erro: erro.message, codigo: 'integracao_pendente', sistema: erro.tipo });
    /* trinks-limite: sistema de agenda no limite: 429 com a mensagem pronta e até quando (a tela mostra como está). */
    if (erro instanceof ErroLimiteAgenda) {
      const segundos = erro.ate ? Math.max(1, Math.ceil((erro.ate.getTime() - Date.now()) / 1000)) : null;
      if (segundos) reply.header('retry-after', String(segundos));
      return reply.code(429).send({ erro: erro.message, codigo: erro.codigo, ate: erro.ate?.toISOString() ?? null, motivo: erro.motivo });
    }
    // Recusa da Graph API (API oficial): a mensagem explicada chega à tela. Fora da janela de 24 h = 422.
    if (erro instanceof ErroMeta) {
      return erro.codigo === 131047
        ? reply.code(422).send({ erro: erro.message, codigo: 'fora_da_janela' })
        : reply.code(502).send({ erro: erro.message, codigo: 'meta' });
    }
    /* agendar-ficha: o sistema de agenda (Trinks, Avec, AppBarber) recusou ou demorou: frase clara, nunca "Erro interno".
       429 = limite de consultas da API (a tela mostra "Tentar de novo"). */
    if (erro instanceof ErroAgenda) {
      const nome = erro.constructor.name === 'ErroAvec' ? 'O Avec' : erro.constructor.name === 'ErroAppBarber' ? 'O AppBarber' : erro.constructor.name === 'ErroTrinks' ? 'O Trinks' : 'O sistema de agenda';
      if (erro.status === 429) return reply.code(429).send({ erro: `${nome} está no limite de consultas agora. Tente de novo em alguns minutos.`, codigo: 'agenda_no_limite' });
      log('Erro do sistema de agenda', erro.message.slice(0, 300));
      return reply.code(502).send({ erro: `${nome} não respondeu direito agora (erro ${erro.status}). Tente de novo em instantes.`, codigo: 'agenda' });
    }
    if ((erro as Error)?.name === 'TimeoutError') return reply.code(504).send({ erro: 'Demorou demais para responder. Tente de novo em instantes.', codigo: 'demora' });
    const status = (erro as { statusCode?: number }).statusCode;
    const codigo = (erro as { codigo?: string }).codigo;
    if (status && status >= 400 && status < 500) return reply.code(status).send({ erro: (erro as Error).message, ...(codigo ? { codigo } : {}) });
    if (status === 501) return reply.code(501).send({ erro: (erro as Error).message });
    log('Erro na API', String(erro));
    return reply.code(500).send({ erro: 'Erro interno' });
  });

  return app;
}

/**
 * robustez: resposta JSON com ETag (o hash do conteúdo). Se o navegador já tem esta versão (If-None-Match), 304 sem
 * corpo: o app que pede a lista a cada 4 s não baixa nem redesenha nada quando não mudou. `extra` entra no hash
 * (ex.: o resumo do sino, que vai no cabeçalho).
 */
export function responderComEtag(req: FastifyRequest, reply: import('fastify').FastifyReply, dados: unknown, extra = ''): import('fastify').FastifyReply {
  const corpo = JSON.stringify(dados);
  const etag = `W/"${createHash('sha1').update(corpo).update(extra).digest('base64url')}"`;
  reply.header('etag', etag).header('cache-control', 'private, no-cache');
  const pedido = req.headers['if-none-match'];
  if (pedido && pedido.split(',').some((x) => x.trim() === etag)) return reply.code(304).send();
  return reply.type('application/json; charset=utf-8').send(corpo);
}
