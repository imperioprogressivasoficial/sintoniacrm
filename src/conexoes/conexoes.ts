import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { z } from 'zod';
import type { UnidadeId } from '../domain.js';
import { existeUnidade, idsUnidades } from '../unidades.js';
import { Cofre } from './cofre.js';

/** O que pode ser configurado pela tela de Conexões. */
export const CAMPOS = {
  anthropicApiKey: { segredo: true },
  trinksApiKey: { segredo: true },
  /** meta-trinks: gerado pela Sintonia; vai na URL do aviso (webhook) que o Trinks chama (/webhooks/trinks/<token>). */
  trinksWebhookToken: { segredo: true },
  /* conexoes-unidade: agenda e API oficial de cada unidade ficam em CAMPOS_POR_UNIDADE (mapa por unidade). */
  /** Avec: URL base da API (a documentação pública mostra só um endereço de exemplo). */
  avecUrl: { segredo: false },
  /** AppBarber: URL base, quando o AppBarber liberar a integração. */
  appbarberUrl: { segredo: false },
  /** OpenAI (Whisper): transcrição dos áudios na conversa. */
  openaiApiKey: { segredo: true },
  evolutionUrl: { segredo: false },
  evolutionApiKey: { segredo: true },
  /** Gerado pela Sintonia; vai no cabeçalho do webhook das instâncias que ela cria. */
  webhookToken: { segredo: true },
  /** JSON: [{ "canalId": "sintonia-norte", "unidade": "norte" }] */
  numeros: { segredo: false },
  /** Telefones (só dígitos, separados por vírgula) que recebem o relatório do dia. */
  relatorioDestinos: { segredo: false },
  /**
   * midia-sob-demanda: "1" = fotos e vídeos recebidos baixam sozinhos assim que chegam (como antes).
   * Vazio (padrão) = ficam com a prévia e o botão "Baixar" na conversa, para não sobrecarregar o servidor.
   */
  midiaAutomatica: { segredo: false },


  /** parar-envios: "1" = nenhum envio automático (transmissão, automação, follow-up, bot, pesquisa) sai para cliente. */
  enviosParados: { segredo: false },

  // ---------- Meta Ads: API de Conversões (CAPI) e nomes dos anúncios ----------
  /** "1" = envia os eventos. */
  capiLigado: { segredo: false },
  /** Dataset ID (o antigo Pixel ID) do Gerenciador de Eventos. */
  capiDatasetId: { segredo: false },
  capiToken: { segredo: true },
  /** Código de evento de teste (Gerenciador de Eventos › Eventos de teste). Opcional. */
  capiTesteCodigo: { segredo: false },
  /** Versão da Graph API, ex.: v27.0. */
  capiVersao: { segredo: false },
  /** WABA usada nos eventos de anúncio de clique para WhatsApp (vazio = a da unidade na API oficial). */
  capiWabaId: { segredo: false },
  capiPageId: { segredo: false },
  /** Valor (R$) do Purchase quando a ficha não tem o valor do serviço. */
  capiValorPadrao: { segredo: false },
  /** JSON com o mapeamento de eventos (ver src/rastreio/capi.ts). */
  capiEventos: { segredo: false },
  /** rastreio-agendado: "0" = Agendado e Finalizado só de quem chegou por anúncio/link (padrão: todas as conversas). */
  capiTodos: { segredo: false },
  /** rastreio-agendado: onde a venda (Finalizado) acontece: "loja" (physical_store, padrão) ou "conversa" (chat). */
  capiVendaOnde: { segredo: false },
  /** Token com ads_read para ler os nomes de campanha/conjunto/anúncio (vazio = o token da CAPI). */
  metaAdsToken: { segredo: true },
  /** marketing: conta de anúncios (só os números do act_...) para a Central de criativos ler gasto, cliques e CTR. */
  metaAdsConta: { segredo: false },
  /** dono 02/12: nome do grupo do WhatsApp que recebe "Agendamento com IA Serena" e o relatório das 23h (vazio = o que tem "Avaliação" e "agenda" no nome). */
  grupoAgenda: { segredo: false },
  /* dono 02/12: "Conectar com o Facebook" (cadastro incorporado da Meta): o app da Meta da empresa, uma vez. */
  /** App ID do app da Meta (Configurações do app › Básico). */
  metaAppId: { segredo: false },
  /** ID da configuração do Login do Facebook para Empresas (cadastro incorporado do WhatsApp). */
  metaConfigId: { segredo: false },
  /** Chave secreta do app (troca o código do login pelo token; confere os avisos). Nunca volta para a tela. */
  metaAppChave: { segredo: true },
  /** dono 02/12: gasto da Meta pronto no BI (n8n, só leitura), quando não há token com ads_read. Endereço do webhook. */
  metaGastoUrl: { segredo: false },
  /** Chave do painel do BI (vai no cabeçalho x-bi-chave); nunca volta para a tela. */
  metaGastoChave: { segredo: true },

  /* aplicativos: avisos do app do iPhone (src/notificacoes/apns.ts), da conta Apple Developer. */
  appleChaveAvisos: { segredo: true },
  appleChaveAvisosId: { segredo: false },
  appleEquipeId: { segredo: false },

  // ---------- Redes sociais (src/conexoes/sociais.ts). "Ligado" = "1"; unidade = quem recebe as conversas. ----------
  messengerLigado: { segredo: false },
  messengerUnidade: { segredo: false },
  messengerPageId: { segredo: false },
  /** Page Access Token (de usuário do sistema, sem validade, de preferência). */
  messengerToken: { segredo: true },
  messengerAppSecret: { segredo: true },
  messengerVerifyToken: { segredo: false },
  instagramLigado: { segredo: false },
  instagramUnidade: { segredo: false },
  /** Instagram Business Account ID (IG_ID). */
  instagramAccountId: { segredo: false },
  /** Página ligada (só no caminho "login do Facebook"; vazio no "login do Instagram"). */
  instagramPageId: { segredo: false },
  instagramToken: { segredo: true },
  /** Validade do token do Instagram (JSON gravado pela Sintonia: src/conexoes/token-instagram.ts). */
  instagramTokenSituacao: { segredo: false },
  instagramAppSecret: { segredo: true },
  instagramVerifyToken: { segredo: false },
  tiktokLigado: { segredo: false },
  tiktokUnidade: { segredo: false },
  tiktokClientKey: { segredo: false },
  tiktokClientSecret: { segredo: true },
  /** Vai na URL do webhook de leads (?token=...). */
  tiktokVerifyToken: { segredo: false },

  // ---------- Pagamentos (Asaas: src/planos/asaas.ts). Sem chave, nada é cobrado (pedido manual). ----------
  asaasApiKey: { segredo: true },
  /** Vai no cabeçalho asaas-access-token do webhook; gerado pela Sintonia (Conexões › Pagamentos). */
  asaasWebhookToken: { segredo: true },
  /** "1" = sandbox (testes). Chave com "_hmlg_" já é sandbox. */
  asaasSandbox: { segredo: false },
  /** Quem paga: nome (vazio = nome da empresa), e-mail e CPF/CNPJ (só números). */
  cobrancaNome: { segredo: false },
  cobrancaEmail: { segredo: false },
  cobrancaCpfCnpj: { segredo: false },
} as const;
/**
 * Campos que existem uma vez por unidade do cadastro (Empresa › Unidades). O nome do campo leva a unidade:
 * as unidades antigas da Império mantêm o nome de antes ("metaTokenNorte", "canalSumare"); as outras usam
 * "base__id" ("metaToken__loja-centro"). Assim 1, 2 ou 10 unidades têm cada uma o seu WhatsApp e a sua agenda.
 */
export const CAMPOS_POR_UNIDADE = {
  /** ID do estabelecimento no Trinks (header estabelecimentoId). Vazio = o que a unidade já usava (src/unidades.ts). */
  trinksEstabelecimento: { segredo: false },
  /** Sistema de agenda: "trinks", "avec", "appbarber" ou "nenhum" (vazio = trinks nas unidades antigas, nenhum nas novas). */
  agendaSistema: { segredo: false },
  avecToken: { segredo: true },
  /** ID da unidade na Avec (opcional enquanto só os relatórios estão documentados). */
  avecUnidade: { segredo: false },
  appbarberToken: { segredo: true },
  appbarberLoja: { segredo: false },
  /** Qual WhatsApp a unidade usa: "evolution" (não oficial, QR Code) ou "meta" (oficial). */
  canal: { segredo: false },
  // WhatsApp oficial (Cloud API da Meta) da unidade.
  metaPhoneNumberId: { segredo: false },
  metaWabaId: { segredo: false },
  metaToken: { segredo: true },
  metaAppSecret: { segredo: true },
  /** Gerado pela Sintonia; é colado no painel da Meta junto com a URL do webhook. */
  metaVerifyToken: { segredo: false },
  /** dono 02/12: PIN de 6 dígitos do registro do número na API (cadastro incorporado). */
  metaPin: { segredo: true },
  /** unidade-cliente: nome livre do número da API oficial (ex.: "Oficial 1"). Vazio = "WhatsApp oficial". */
  metaNome: { segredo: false },
  /** unidade-cliente: "1" = número amarrado a esta unidade (conversa nova nasce nela). Vazio = segue a cliente. */
  metaAmarrar: { segredo: false },
} as const;
export type BaseUnidade = keyof typeof CAMPOS_POR_UNIDADE;
/** conexoes-unidade: "base__id" (qualquer unidade) ou o nome antigo das unidades da Império ("metaTokenNorte"). */
export type Campo = keyof typeof CAMPOS | `${BaseUnidade}__${string}` | `${BaseUnidade}${'Norte' | 'Sumare'}`;
/** Campos de uma unidade, pela base (mapa por unidade: chave = id da unidade). */
export type CamposDaUnidade = Partial<Record<BaseUnidade, string>>;
export type ValoresConexao = Partial<Record<Campo, string>>;

/** Unidades que podem ter WhatsApp: todas as ativas do cadastro. */
export const unidadesWhatsApp = (): UnidadeId[] => idsUnidades();
export type UnidadeWhatsApp = UnidadeId;
export type TipoCanalUnidade = 'evolution' | 'meta';

/** Sufixo antigo (campos que já existiam antes do cadastro de unidades). */
const SUFIXO_LEGADO: Record<string, string> = { norte: 'Norte', sumare: 'Sumare' };
const ID_NO_CAMPO = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Nome do campo de uma unidade: campoDaUnidade('metaToken', 'norte') = "metaTokenNorte"; ('metaToken', 'loja-1') = "metaToken__loja-1". */
export const campoDaUnidade = (base: BaseUnidade, u: string): Campo => (SUFIXO_LEGADO[u] ? `${base}${SUFIXO_LEGADO[u]}` : `${base}__${u}`) as Campo;
/** O contrário: de qual base e unidade é este campo (undefined = não é campo de unidade). */
export function campoDeUnidade(chave: string): { base: BaseUnidade; unidade: string } | undefined {
  const i = chave.indexOf('__');
  if (i > 0) {
    const base = chave.slice(0, i);
    const unidade = chave.slice(i + 2);
    return base in CAMPOS_POR_UNIDADE && ID_NO_CAMPO.test(unidade) ? { base: base as BaseUnidade, unidade } : undefined;
  }
  for (const [u, suf] of Object.entries(SUFIXO_LEGADO)) {
    if (chave.endsWith(suf) && chave.slice(0, -suf.length) in CAMPOS_POR_UNIDADE) return { base: chave.slice(0, -suf.length) as BaseUnidade, unidade: u };
  }
  return undefined;
}
/**
 * conexoes-unidade: o nome em uso de um campo. "agendaSistema__norte" e "agendaSistemaNorte" são o mesmo campo da
 * unidade norte: grava e lê sempre pelo nome que já está no banco (o antigo, nas unidades da Império).
 */
export function campoCanonico(chave: string): string {
  const u = campoDeUnidade(chave);
  return u ? campoDaUnidade(u.base, u.unidade) : chave;
}
/** O campo existe? (fixo ou de unidade) e se é segredo. */
export function infoCampo(chave: string): { segredo: boolean } | undefined {
  if (chave in CAMPOS) return CAMPOS[chave as keyof typeof CAMPOS];
  const u = campoDeUnidade(chave);
  return u ? CAMPOS_POR_UNIDADE[u.base] : undefined;
}

type ParteMeta = 'PhoneNumberId' | 'WabaId' | 'Token' | 'AppSecret' | 'VerifyToken' | 'Nome' | 'Amarrar' | 'Pin';
/** Nome do campo da API oficial de uma unidade, ex.: campoMeta('Token', 'norte') = "metaTokenNorte". */
export const campoMeta = (parte: ParteMeta, u: UnidadeWhatsApp) => campoDaUnidade(`meta${parte}`, u);
export const campoCanal = (u: UnidadeWhatsApp) => campoDaUnidade('canal', u);
const ehUnidadeWhatsApp = (u: string): u is UnidadeWhatsApp => existeUnidade(u);

/** Configuração da API oficial de uma unidade (só com Phone Number ID e token, o mínimo para enviar). */
export interface ContaMeta {
  unidade: UnidadeWhatsApp;
  /** unidade-cliente: "Amarrar este número a uma unidade" (Conexões › WhatsApp oficial). */
  amarrado?: boolean;
  /** unidade-cliente: nome livre do número (vazio = sem nome). */
  nome?: string;
  phoneNumberId: string;
  wabaId?: string;
  token: string;
  appSecret?: string;
  verifyToken?: string;
}

export const novoVerifyToken = () => `sintonia-${randomBytes(16).toString('hex')}`;

// A unidade só precisa ter o formato certo: um canal salvo nunca some porque a unidade foi desativada.
export const NumeroConectadoCfg = z.object({ canalId: z.string().min(1), unidade: z.string().regex(ID_NO_CAMPO), nome: z.string().max(60).optional(), amarrado: z.boolean().optional(), semGrupos: z.boolean().optional(), etiqueta: z.string().regex(/^\d{4}$/).optional() });
/**
 * Canal de WhatsApp registrado. `nome` é o apelido que a pessoa deu (ex.: "Chip principal").
 * unidade-cliente: `amarrado` = "Amarrar este número a uma unidade" (desligado por padrão: a conversa nasce sem unidade
 * e segue a cliente). Ligado, a conversa nova nasce em `unidade`, como antes. Desligado, `unidade` é só interna.
 * nao-trazer-grupos (dono 23/11): `semGrupos` = "Não trazer grupos" (desligado por padrão: os grupos chegam, como antes).
 */
/** dono 01/12: `etiqueta` = os 4 números que aparecem embaixo da foto e nas mensagens (vazio: automático). */
export type NumeroCfg = { canalId: string; unidade: UnidadeId; nome?: string; amarrado?: boolean; semGrupos?: boolean; etiqueta?: string };

export interface ArmazemConexoes {
  lerTudo(): Promise<Record<string, string>>;
  gravar(chave: string, valor: string | null, quem: string): Promise<void>;
}

export class ArmazemMemoria implements ArmazemConexoes {
  readonly dados = new Map<string, string>();
  async lerTudo() {
    return Object.fromEntries(this.dados);
  }
  async gravar(chave: string, valor: string | null) {
    if (valor === null) this.dados.delete(chave);
    else this.dados.set(chave, valor);
  }
}

export class ArmazemPostgres implements ArmazemConexoes {
  constructor(private readonly pool: pg.Pool) {}
  async lerTudo() {
    const { rows } = await this.pool.query<{ chave: string; valor: string }>('select chave, valor from sintonia.conexoes');
    return Object.fromEntries(rows.map((r) => [r.chave, r.valor]));
  }
  async gravar(chave: string, valor: string | null, quem: string) {
    if (valor === null) {
      await this.pool.query('delete from sintonia.conexoes where chave = $1', [chave]);
      return;
    }
    await this.pool.query(
      `insert into sintonia.conexoes (chave, valor, atualizado_em, atualizado_por) values ($1, $2, now(), $3)
       on conflict (chave) do update set valor = excluded.valor, atualizado_em = now(), atualizado_por = excluded.atualizado_por`,
      [chave, valor, quem],
    );
  }
}

/**
 * Conexões em vigor: o que foi salvo pela tela vale por cima das variáveis de ambiente.
 * Ao salvar, avisa quem precisa trocar de chave na hora (IA, Trinks, números do WhatsApp), sem reiniciar.
 */
export class Conexoes {
  private valores: ValoresConexao = {};
  private readonly ouvintes: Array<(v: ValoresConexao) => void> = [];

  constructor(
    private readonly armazem: ArmazemConexoes,
    private readonly cofre: Cofre,
    private readonly doAmbiente: ValoresConexao = {},
    private readonly log: (msg: string, extra?: unknown) => void = () => {},
  ) {}

  async carregar(): Promise<void> {
    const brutos = await this.armazem.lerTudo();
    const salvos: ValoresConexao = {};
    /* banco-seguranca: valor gravado sem cifra (formato antigo, ou posto à mão no banco) é lido e regravado cifrado. */
    const semCifra: ValoresConexao = {};
    // conexoes-unidade: o nome em uso vem primeiro; a outra grafia do mesmo campo de unidade só vale se ele faltar.
    const ordem = Object.entries(brutos).sort(([a], [b]) => Number(campoCanonico(a) !== a) - Number(campoCanonico(b) !== b));
    for (const [chave, valor] of ordem) {
      if (!infoCampo(chave)) continue;
      const nome = campoCanonico(chave) as Campo;
      if (salvos[nome] !== undefined) continue;
      if (!valor.startsWith('v1.')) {
        if (valor.trim()) {
          salvos[nome] = valor.trim();
          semCifra[chave as Campo] = valor.trim();
        }
        continue;
      }
      try {
        salvos[nome] = this.cofre.decifrar(valor);
      } catch {
        this.log(`Conexão "${chave}" não pôde ser lida (segredo do servidor mudou?)`);
      }
    }
    this.valores = { ...limpar(this.doAmbiente), ...salvos };
    if (Object.keys(semCifra).length) {
      this.log(`Conexões sem cifra no banco foram cifradas: ${Object.keys(semCifra).join(', ')}`);
      for (const [campo, v] of Object.entries(semCifra)) await this.armazem.gravar(campo, this.cofre.cifrar(v!), 'sistema (cifrar)');
    }
    // Gerados pela Sintonia na primeira vez: token do webhook da Evolution e o Verify Token da Meta de cada unidade.
    const gerar: ValoresConexao = {};
    if (!this.valores.webhookToken) gerar.webhookToken = randomBytes(24).toString('hex');
    if (!this.valores.trinksWebhookToken) gerar.trinksWebhookToken = randomBytes(24).toString('hex'); // meta-trinks
    for (const u of unidadesWhatsApp()) if (!this.valores[campoMeta('VerifyToken', u)]) gerar[campoMeta('VerifyToken', u)] = novoVerifyToken();
    for (const c of ['messengerVerifyToken', 'instagramVerifyToken', 'tiktokVerifyToken'] as const) if (!this.valores[c]) gerar[c] = novoVerifyToken();
    if (Object.keys(gerar).length) await this.salvar(gerar, 'sistema');
    else this.avisar();
  }

  /** Unidade nova no cadastro: ganha o Verify Token da API oficial (o webhook da Meta precisa dele). */
  async garantirTokensDasUnidades(): Promise<void> {
    const gerar: ValoresConexao = {};
    for (const u of unidadesWhatsApp()) if (!this.valores[campoMeta('VerifyToken', u)]) gerar[campoMeta('VerifyToken', u)] = novoVerifyToken();
    if (Object.keys(gerar).length) await this.salvar(gerar, 'sistema');
  }

  get(campo: Campo): string | undefined {
    return this.valores[campo] || undefined;
  }

  /** conexoes-unidade: os campos de uma unidade (agenda, WhatsApp, API oficial), qualquer que seja o nome salvo. */
  daUnidade(u: string): CamposDaUnidade {
    const r: CamposDaUnidade = {};
    for (const b of Object.keys(CAMPOS_POR_UNIDADE) as BaseUnidade[]) {
      const v = this.get(campoDaUnidade(b, u));
      if (v) r[b] = v;
    }
    return r;
  }

  /** conexoes-unidade: mapa por unidade (chave = id) de todas as unidades do cadastro, inclusive desativadas. */
  porUnidade(): Record<string, CamposDaUnidade> {
    return Object.fromEntries(idsUnidades(undefined, { inativas: true }).map((u) => [u, this.daUnidade(u)]));
  }

  numeros(): NumeroCfg[] {
    try {
      return z.array(NumeroConectadoCfg).parse(JSON.parse(this.valores.numeros || '[]'));
    } catch {
      return [];
    }
  }

  /** Qual API a unidade usa. Sem escolha salva: a não oficial (Evolution), como antes. */
  canalDaUnidade(u: string): TipoCanalUnidade {
    if (!ehUnidadeWhatsApp(u)) return 'evolution';
    return this.valores[campoCanal(u)] === 'meta' ? 'meta' : 'evolution';
  }

  /** API oficial da unidade, se tem o mínimo para funcionar (Phone Number ID e token). */
  contaMeta(u: string): ContaMeta | undefined {
    if (!ehUnidadeWhatsApp(u)) return undefined;
    const phoneNumberId = this.get(campoMeta('PhoneNumberId', u));
    const token = this.get(campoMeta('Token', u));
    if (!phoneNumberId || !token) return undefined;
    const conta: ContaMeta = { unidade: u, phoneNumberId, token, amarrado: this.get(campoMeta('Amarrar', u)) === '1' };
    const nome = this.get(campoMeta('Nome', u))?.trim();
    if (nome) conta.nome = nome.slice(0, 60);
    const wabaId = this.get(campoMeta('WabaId', u));
    const appSecret = this.get(campoMeta('AppSecret', u));
    const verifyToken = this.get(campoMeta('VerifyToken', u));
    if (wabaId) conta.wabaId = wabaId;
    if (appSecret) conta.appSecret = appSecret;
    if (verifyToken) conta.verifyToken = verifyToken;
    return conta;
  }

  /** Verify Tokens de todas as unidades (a verificação do webhook aceita qualquer um deles). */
  verifyTokensMeta(): string[] {
    // Todas as salvas (também de unidade desativada): a Meta pode estar configurada com qualquer uma.
    return Object.entries(this.valores)
      .filter(([k]) => campoDeUnidade(k)?.base === 'metaVerifyToken')
      .map(([, v]) => v)
      .filter((t): t is string => Boolean(t));
  }

  destinosRelatorio(): string[] {
    return (this.valores.relatorioDestinos ?? '').split(',').map((s) => s.replace(/\D/g, '')).filter((s) => s.length >= 10);
  }

  /** Grava (cifrado) e aplica. String vazia apaga o campo salvo e volta ao valor do ambiente, se houver. */
  async salvar(parcial: ValoresConexao, quem: string): Promise<void> {
    for (const [chave, valor] of Object.entries(parcial) as Array<[Campo, string | undefined]>) {
      if (!infoCampo(chave) || valor === undefined) continue;
      const campo = campoCanonico(chave) as Campo; // conexoes-unidade: "agendaSistema__norte" grava em "agendaSistemaNorte"
      const v = valor.trim();
      await this.armazem.gravar(campo, v ? this.cofre.cifrar(v) : null, quem);
      // A outra grafia de um campo de unidade antiga sai do banco, para não voltar a valer depois.
      const cu = campoDeUnidade(campo);
      if (cu && campo !== `${cu.base}__${cu.unidade}`) await this.armazem.gravar(`${cu.base}__${cu.unidade}`, null, quem);
      if (v) this.valores[campo] = v;
      else if (this.doAmbiente[campo]) this.valores[campo] = this.doAmbiente[campo];
      else delete this.valores[campo];
    }
    this.avisar();
  }

  aoMudar(fn: (v: ValoresConexao) => void): void {
    this.ouvintes.push(fn);
  }

  /** Para a tela: nunca devolve o segredo, só se existe e o final dele. */
  resumo() {
    // Campos fixos + os de cada unidade do cadastro (inclusive desativadas, para a tela mostrar o que ficou salvo).
    const porUnidade = idsUnidades(undefined, { inativas: true }).flatMap((u) => (Object.keys(CAMPOS_POR_UNIDADE) as BaseUnidade[]).map((b) => campoDaUnidade(b, u)));
    const chaves = [...new Set<Campo>([...(Object.keys(CAMPOS) as Campo[]), ...porUnidade])];
    const campos = Object.fromEntries(
      chaves.map((c) => {
        const v = this.valores[c];
        return [c, infoCampo(c)?.segredo ? { definido: Boolean(v), final: v ? v.slice(-4) : null } : { definido: Boolean(v), valor: v ?? null }];
      }),
    );
    const canais = Object.fromEntries(unidadesWhatsApp().map((u) => [u, this.canalDaUnidade(u)])) as Record<UnidadeWhatsApp, TipoCanalUnidade>;
    // Nome de cada campo por unidade, para a tela montar os formulários sem saber a regra do nome.
    const camposUnidade = Object.fromEntries(
      idsUnidades(undefined, { inativas: true }).map((u) => [u, Object.fromEntries((Object.keys(CAMPOS_POR_UNIDADE) as BaseUnidade[]).map((b) => [b, campoDaUnidade(b, u)]))]),
    );
    return { campos, numeros: this.numeros(), destinosRelatorio: this.destinosRelatorio(), canais, camposUnidade };
  }

  private avisar() {
    for (const fn of this.ouvintes) {
      try {
        fn(this.valores);
      } catch (e) {
        this.log('Falha ao aplicar conexões', String(e));
      }
    }
  }
}

function limpar(v: ValoresConexao): ValoresConexao {
  return Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === 'string' && x.trim())) as ValoresConexao;
}
