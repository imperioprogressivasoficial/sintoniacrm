import type { CanalWhatsApp } from '../channels/tipos.js';
import type { MidiaGuardada, MidiaPendente, Repositorio } from '../store/repositorio.js';
import { ErroMidiaExpirada, ErroMidiaGrande, LIMITE_MIDIA } from '../midia.js';

/** midia-sob-demanda: resultado do "Baixar" (clique na conversa ou a IA precisando ver a foto). */
export type ResultadoBaixar =
  | { situacao: 'pronta' }
  /** Outro clique (ou o baixador do relógio) já está baixando esta: é só esperar. */
  | { situacao: 'pendente' }
  | { situacao: 'grande' }
  | { situacao: 'expirada'; erro: string }
  | { situacao: 'sob_demanda'; erro: string }
  | { situacao: 'nao_encontrada' };

/** Texto para a equipe quando o WhatsApp/Meta não tem mais o arquivo. */
export const AVISO_EXPIRADA = 'Esta mídia não está mais disponível no WhatsApp. Peça para a cliente mandar de novo.';

/** Esperas entre as tentativas de download: 15 s, 1 min, 5 min, 30 min, 2 h. Depois disso, "falhou". */
export const ESPERAS_MIDIA_MS = [15_000, 60_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000];
export const MAX_TENTATIVAS_MIDIA = ESPERAS_MIDIA_MS.length + 1;

/**
 * Baixa as mídias recebidas (foto, áudio, vídeo, documento, figurinha) e guarda no banco.
 *
 * A mensagem já foi gravada (e a IA já pode responder) antes daqui: o download nunca atrasa
 * nem derruba o texto. Falhou? Fica pendente com nova tentativa; o relógio chama `rodada()`
 * e `avisar()` adianta quando chega mídia nova.
 */
export class Midias {
  private rodando: Promise<number> | null = null;
  private deNovo = false;

  constructor(
    private readonly repo: Repositorio,
    private readonly canalDe: (canalId: string) => CanalWhatsApp | undefined,
    private readonly agora: () => Date = () => new Date(),
    private readonly log: (msg: string, extra?: unknown) => void = () => {},
  ) {}

  /** Baixa o que estiver pendente e vencido. Retorna quantas tentou. */
  async rodada(limite = 5): Promise<number> {
    const itens = await this.repo.reivindicarMidias(this.agora(), limite);
    await Promise.all(itens.map((i) => this.baixar(i)));
    return itens.length;
  }

  /** Chegou mídia nova: baixa já, sem esperar o relógio (uma rodada por vez neste processo). */
  avisar(): void {
    if (this.rodando) {
      this.deNovo = true;
      return;
    }
    this.rodando = (async () => {
      let total = 0;
      do {
        this.deNovo = false;
        try {
          const n = await this.rodada();
          total += n;
          // atendimento-extra: rodada cheia (ex.: fotos do histórico) = ainda tem fila; segue, 5 de cada vez, por trás.
          if (n >= 5) this.deNovo = true;
        } catch (e) {
          this.log('Falha ao ler mídias pendentes', String(e));
        }
      } while (this.deNovo);
      return total;
    })().finally(() => {
      this.rodando = null;
    });
  }

  private readonly baixandoAgora = new Map<string, Promise<ResultadoBaixar>>();

  /**
   * midia-sob-demanda: baixa agora uma mídia que esperava o clique ("Baixar"), que expirou ou que falhou, e guarda.
   * Dois pedidos juntos neste processo esperam o mesmo download; em outro processo, a reserva no banco segura.
   */
  baixarAgora(mensagemId: string): Promise<ResultadoBaixar> {
    let p = this.baixandoAgora.get(mensagemId);
    if (!p) {
      p = this.baixarJa(mensagemId).finally(() => this.baixandoAgora.delete(mensagemId));
      this.baixandoAgora.set(mensagemId, p);
    }
    return p;
  }

  private async baixarJa(mensagemId: string): Promise<ResultadoBaixar> {
    const i = await this.repo.reservarMidia(mensagemId, this.agora());
    if (!i) {
      const m = await this.repo.midia(mensagemId);
      if (!m) return { situacao: 'nao_encontrada' };
      const s = m.anexo.situacao;
      return s === 'pronta' || s === 'grande' || s === 'pendente' ? { situacao: s } : { situacao: 'sob_demanda', erro: 'Não foi possível baixar' };
    }
    const canal = this.canalDe(i.canalId);
    if (!canal?.baixarMidia) {
      const erro = 'Este número não permite baixar arquivos';
      await this.repo.midiaNaoBaixada(mensagemId, 'sob_demanda', erro);
      return { situacao: 'sob_demanda', erro };
    }
    try {
      const r = await canal.baixarMidia(i.canalId, i.idExterno, i.ref);
      if (r.conteudo.length > LIMITE_MIDIA) {
        await this.repo.midiaGrande(mensagemId, r.conteudo.length);
        return { situacao: 'grande' };
      }
      await this.repo.guardarMidia(mensagemId, r);
      return { situacao: 'pronta' };
    } catch (e) {
      if (e instanceof ErroMidiaGrande) {
        await this.repo.midiaGrande(mensagemId, e.tamanho);
        return { situacao: 'grande' };
      }
      const erro = e instanceof Error ? e.message : String(e);
      this.log('Falha ao baixar mídia pedida', { mensagem: mensagemId, erro });
      if (e instanceof ErroMidiaExpirada) {
        await this.repo.midiaNaoBaixada(mensagemId, 'expirada', erro);
        return { situacao: 'expirada', erro: AVISO_EXPIRADA };
      }
      await this.repo.midiaNaoBaixada(mensagemId, 'sob_demanda', erro);
      return { situacao: 'sob_demanda', erro: 'Não foi possível baixar agora. Tente de novo.' };
    }
  }

  /**
   * midia-sob-demanda: a mídia guardada; se ainda espera o clique (foto que a IA ou o Pix precisam ver), baixa antes.
   * Espera no máximo `esperaMs`: passou disso, devolve como está (o download continua e a foto fica guardada).
   * Expirada ou que falhou não é tentada de novo aqui (só pelo botão), para a IA não ficar presa a cada resposta.
   */
  async garantir(mensagemId: string, esperaMs = 25_000): Promise<MidiaGuardada | undefined> {
    const m = await this.repo.midia(mensagemId);
    if (m?.anexo.situacao !== 'sob_demanda') return m;
    const baixando = this.baixarAgora(mensagemId).catch(() => undefined);
    let relogio: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([baixando, new Promise((r) => { relogio = setTimeout(r, esperaMs); })]);
    clearTimeout(relogio);
    return this.repo.midia(mensagemId);
  }

  /** Para os testes: espera a rodada em andamento terminar. */
  async ocioso(): Promise<void> {
    while (this.rodando) await this.rodando;
  }

  private async baixar(i: MidiaPendente): Promise<void> {
    const canal = this.canalDe(i.canalId);
    if (!canal?.baixarMidia) {
      await this.repo.falhaMidia(i.mensagemId, 'Este número não permite baixar arquivos');
      return;
    }
    try {
      const r = await canal.baixarMidia(i.canalId, i.idExterno, i.ref);
      if (r.conteudo.length > LIMITE_MIDIA) await this.repo.midiaGrande(i.mensagemId, r.conteudo.length);
      else await this.repo.guardarMidia(i.mensagemId, r);
    } catch (e) {
      if (e instanceof ErroMidiaGrande) {
        await this.repo.midiaGrande(i.mensagemId, e.tamanho);
        return;
      }
      const erro = e instanceof Error ? e.message : String(e);
      const espera = ESPERAS_MIDIA_MS[i.tentativas - 1];
      this.log('Falha ao baixar mídia', { mensagem: i.mensagemId, tentativa: i.tentativas, erro });
      await this.repo.falhaMidia(i.mensagemId, erro, espera === undefined ? undefined : new Date(this.agora().getTime() + espera));
    }
  }
}
