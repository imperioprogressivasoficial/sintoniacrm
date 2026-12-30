import { agendaDaUnidade } from './agenda/agendar.js'; // diagnóstico 02/12
import { assinaturaDeImagem } from './auth/equipe.js';
import { LeiturasMemoria, LeiturasPostgres } from './app/leituras.js';
import { ConversasPessoaisMemoria, ConversasPessoaisPostgres } from './conversa/pessoal.js'; /* conversa-extra */
import { LayoutsPainelMemoria, LayoutsPainelPostgres } from './painel/layout.js';
import { PresencasMemoria, PresencasPostgres } from './presenca/presenca.js';
import Anthropic from '@anthropic-ai/sdk';
import { lerChaveDeArquivo, lerConfig } from './config.js';
import { ClienteTrinks } from './agenda/trinks.js';
import { GuardaAgendaPostgres } from './agenda/guarda-agenda.js'; // trinks-limite
import { AgendasDasUnidades, unidadesAgenda } from './agenda/unidades-agenda.js';
import { AgendaExterna } from './agenda/agenda-externa.js';
import { ArmazemEspelhoMemoria, ArmazemEspelhoPostgres, definirEspelho, EspelhoAgenda } from './agenda/espelho.js'; /* serena-regras */
import { BaseClientesAgendaMemoria, BaseClientesAgendaPostgres, definirBaseClientesAgenda } from './agenda/cliente-agenda.js'; /* agendar-cliente */
import { Agente } from './ai/agente.js';
/* ia-completa: a IA faz tudo (CRM, remarcar/cancelar, ouvir/ver), com travas de segurança e a tela de estado */
import { ArmazemTarefasIaMemoria, ArmazemTarefasIaPostgres, montarCrmIa } from './ai/crm-ia.js';
import { GuardaCusto, limparMarkdown, semSeparador } from './ai/guarda.js';
import { registrarEstadoIa } from './ai/estado-ia.js';
import { PercepcaoIa } from './app/percepcao.js';
import { VozKokoro } from './ai/voz.js';
import { ArmazemCoberturaMemoria, ArmazemCoberturaPostgres, CoberturaIa } from './presenca/cobertura.js';
import { randomUUID } from 'node:crypto';
import { Fotos } from './app/fotos.js';
import { ArmazemMemoria, ArmazemPostgres, Conexoes } from './conexoes/conexoes.js';
import { Cofre } from './conexoes/cofre.js';
import { contatoVazio, ContatosMemoria, ContatosPostgres } from './contatos/contatos.js';
import { Midias } from './app/midias.js';
import { textoDoAnexo, tipoPeloMimetype } from './midia.js';
import { CanalTeste, canalTesteDa, ehCanalTeste } from './channels/teste.js';
import { revisarRascunho } from './ai/copiloto.js';
import { carregarBaseDa } from './ai/prompt.js';
import { Sintonia, unidadeDeEntrada, type NumeroConectado } from './app/sintonia.js';
import { reclassificarUnidadesPostgres } from './conversa/reclassificar-unidade.js'; /* unidade-cliente */
import { ArmazemJeitoMemoria, ArmazemJeitoPostgres, carregarJeitoDa, JeitoDeAtender, pausaDigitandoDo, sanitizadorDoJeito, tabelasDaSemente, type JeitoVigente } from './ai/jeito-atender.js';
import { CanalEvolution } from './channels/evolution.js';
import { EvolutionAdmin } from './channels/evolution-admin.js';
import { ArmazemSaudeMemoria, ArmazemSaudePostgres, SaudeWhatsApp } from './channels/whatsapp-saude.js';
import { CanalMeta } from './channels/meta.js';
import { canaisEvolution, numeroParaUnidade, numerosDasConexoes, opcoesWebhookMeta } from './conexoes/numeros.js';
import { contaDaRede, contaHistoricoMeta, numerosSociais } from './conexoes/sociais.js';
import { RenovadorTokenInstagram } from './conexoes/token-instagram.js';
import { ArmazemHistoricoMetaMemoria, ArmazemHistoricoMetaPostgres, HistoricoMeta } from './conexoes/historico-meta.js';
import { limparConversasDosChips } from './conversa/limpeza-chips.js';
import { ArmazemNumerosMemoria, ArmazemNumerosPostgres, LimpezaNumeroMemoria, LimpezaNumeroPostgres, TrocaNumero } from './conexoes/troca-numero.js'; /* trocar-numero */
import { ArmazemChamadasMemoria, ArmazemChamadasPostgres } from './ligacoes/chamadas.js';
import { ehCanalSocial } from './channels/meta-social.js';
import type { CanalWhatsApp, StatusRecebido } from './channels/tipos.js';
import { criarServidor } from './server.js';
import { ArmazemMetaMesMemoria, ArmazemMetaMesPostgres, definirMetaMes, MetaMesAgenda } from './agenda/meta-mes.js';
import { registrarAvisoTrinks } from './agenda/aviso-trinks.js';
import { AuditoriaMemoria, AuditoriaPostgres } from './seguranca/auditoria.js'; /* banco-seguranca */
import { DadosCliente } from './seguranca/dados-cliente.js'; /* banco-seguranca */
import { modoCsp } from './seguranca/protecao.js'; /* banco-seguranca */
import { ArmazemGruposMemoria, ArmazemGruposPostgres } from './grupos/armazem.js';
import { Grupos } from './grupos/grupos.js';
import { registrarGrupos } from './grupos/rotas.js';
/* comentarios: aba Comentários (Instagram e Facebook) */
import { ArmazemComentariosMemoria, ArmazemComentariosPostgres } from './comentarios/armazem.js';
import { Comentarios } from './comentarios/comentarios.js';
import { decidirComClaude } from './comentarios/ia-comentarios.js';
import { registrarComentarios } from './comentarios/rotas.js';
import { podeVer as podeVerComentario } from './auth/acesso.js';
import pg from 'pg';
import { migrar } from './store/migrar.js';
import { RepositorioPostgres } from './store/postgres.js';
import { RepositorioMemoria, type Repositorio } from './store/repositorio.js';
import { FilaMemoria, FilaPostgres, type FilaEntrada } from './fila/entrada.js';
import { Trabalhador } from './fila/trabalhador.js';
import { TravaMemoria, TravaPostgres, type Trava } from './fila/trava.js';
import { FilaComReserva } from './fila/reserva.js';
import { umaPorVez } from './util/relogio.js';
import { FilaIa } from './app/fila-ia.js';
import { FilaHistoricoPostgres, ImportadorHistorico } from './app/historico.js';
import { PuxarHistorico } from './app/puxar-historico.js';
import { acessosPara } from './auth/acessos.js';
import { armazemPrimeiroAcessoPara, semearEquipe } from './auth/primeiro-acesso.js'; /* primeiro-acesso */
import { resolver as resolverPermissoes } from './auth/permissoes.js';
import { criarPool, esperarBanco, ehErroDeConexao } from './store/banco.js';
import { homedir } from 'node:os';
import path from 'node:path';
import { ContasMemoria, ContasPostgres, type Contas } from './auth/contas.js';
import { gerarHash, senhaFraca } from './auth/senha.js';
import { nomeUnidade as nomeUnidadePix } from './unidades.js'; /* pix-sinal */
import { definirAgendaDasUnidades, definirEmpresaPadrao, EMPRESA_IMPERIO, idsUnidades, UNIDADE_INICIAL, UNIDADES_IMPERIO, unidadeDe, unidadesDa, HORARIOS_PADRAO_IMPERIO } from './unidades.js';
import { definirEmpresaPadraoIdentidade, IDENTIDADE_IMPERIO } from './empresa/identidade.js';
import { bahia, dataISO, partesBahia } from './util/tempo.js';
import { ArmazemEmpresaMemoria, ArmazemEmpresaPostgres, Empresa, regrasDaConfig } from './empresa/empresa.js';
import { ArmazemTagsMemoria, ArmazemTagsPostgres, Tags, TagsDaIa } from './tags/tags.js';
import { ArmazemBaseMemoria, ArmazemBasePostgres, BaseConhecimento } from './ai/base.js';
import { simularResposta } from './ai/simulacao.js';
import { ArmazemFunisMemoria, ArmazemFunisPostgres, Funis } from './funis/funis.js';
import { ArmazemAutomacoesMemoria, ArmazemAutomacoesPostgres, Automacoes, ligarFunis } from './automacoes/automacoes.js';
import { registrarFunis } from './rotas/funis.js';
import { ArmazemNegociosMemoria, ArmazemNegociosPostgres, Negocios } from './negocios/negocios.js'; /* varios-negocios */
import { registrarNegocios } from './negocios/rotas.js'; /* varios-negocios */
import { ArmazemBotsMemoria, ArmazemBotsPostgres, Bots, ligarBots } from './bot/bot.js';
import { registrarBots } from './bot/rotas.js';
import { registrarConversa } from './conversa/rotas.js';
import { AcoesMensagemMemoria, AcoesMensagemPostgres, criarAcoesMensagem } from './conversa/acoes-mensagem.js'; /* menu-mensagem */
import { EnvioAosPoucos, registrarSerenaFaz, transmitirPelaSerena, type ServicosSerenaFaz } from './serena/confirmar.js'; /* serena-faz */
import { ArmazemPausaMemoria, ArmazemPausaPostgres, avisoDaMudanca, ChaveSerena, conversasParaRetomar, portaoIa, RETOMAR_ATE_MS } from './serena/pausa.js'; /* serena-chave */
import { registrarPausaSerena } from './serena/pausa-rotas.js'; /* serena-chave */
import { regrasDosAgentes } from './serena/fazer.js'; /* serena-faz */
import { fontesDoBanco, funisComEtapas } from './serena/acoes.js';
import { RespostasMemoria, RespostasPostgres } from './conversa/respostas.js';
import { FluxosMemoria, FluxosPostgres, MotorFluxos } from './conversa/fluxos.js';
import { registrarFluxos } from './conversa/fluxos-rotas.js';
import { TranscricoesMemoria, TranscricoesPostgres, TranscritorComReserva, TranscritorLocal, TranscritorOpenAI } from './conversa/transcricao.js';
import { montarExtras, registrarExtras } from './rotas/extras.js';
import { ArmazemNotificacoesMemoria, ArmazemNotificacoesPostgres } from './notificacoes/armazem.js';
import { Notificador, observarEventos } from './notificacoes/notificador.js';
import { montarAgentesIa } from './agentes-ia/montar.js';
import { moverEtapaPara, tagsParaAgentes } from './agentes-ia/ligar.js';
import { ChavesPush, enviadorWebPush } from './notificacoes/push.js';
import { EnviadorIphone, enviadorDosDois } from './notificacoes/apns.js'; /* aplicativos */
import { ArmazemDemoMemoria, ArmazemDemoPostgres, type ArmazemDemo } from './demo/armazem.js';
import { Demo } from './demo/demo.js';
import { registrarDemo } from './demo/rotas.js';
import { lerPortaDemo } from './demo/porta-demo.js';
import { materialDo } from './demo/dados.js';
import { ambienteDemo, criarBancoDemo } from './demo/ambiente.js';
import { registrarDenunciaIa } from './ai/denuncia.js';
import { ArmazemRastreioMemoria, ArmazemRastreioPostgres } from './rastreio/armazem.js';
import { Capi } from './rastreio/capi.js';
import { Rastreio } from './rastreio/rastreio.js';
import { CanaisOrigem } from './rastreio/canais.js'; /* origens-canais */
import { configCapiDe, registrarRastreio } from './rastreio/rotas.js';
import { FonteCriativosMemoria, FonteCriativosPostgres } from './rastreio/criativos.js';
import { Transmissoes } from './transmissoes/transmissoes.js';
import { registrarTransmissoes } from './transmissoes/rotas.js';
import { EmailMarketing } from './email/email.js';
import { recuperacaoPorEmail } from './auth/recuperacao.js';
import { registrarEmail } from './email/rotas.js';
import { transporteArquivo, transporteReal } from './email/transporte.js';
import { calendarioPostgres } from './automacoes/calendario.js';
import { ArmazemComercialMemoria, ArmazemComercialPostgres } from './comercial/armazem.js';
import { FonteComercialMemoria, FonteComercialPostgres } from './comercial/fonte.js';
import { registrarComercial } from './comercial/rotas.js';
import { FonteDesempenhoMemoria, FonteDesempenhoPostgres } from './desempenho/fonte.js';
import { registrarDesempenho } from './desempenho/rotas.js';
import { registrarEconomiaIa } from './economia-ia/rotas.js'; // calculadora
/* ia-aprende: a IA aprende com as conversas da equipe e com os documentos do dono (Inteligência › Treinamento) */
import { Aprender } from './aprender/aprender.js';
import { ArmazemAprenderMemoria, ArmazemAprenderPostgres } from './aprender/armazem.js';
import { FonteConversasPostgres, FonteConversasRepo } from './aprender/fonte.js';
import { IaAprender } from './aprender/ia.js';
import { registrarAprender } from './aprender/rotas.js';
import { FonteAnalisesMemoria, FonteAnalisesPostgres } from './analises/fonte.js';
import { OrigensConversa } from './analises/origens.js';
import { registrarAnalises } from './analises/rotas.js';
/* relatorio-dia */
import { agendamentosEntre } from './agenda/agenda-dia.js';
import { ArmazemEnvioRelatorioMemoria, ArmazemEnvioRelatorioPostgres } from './relatorio-dia/envio.js';
import { FonteRelatorioDiaMemoria, FonteRelatorioDiaPostgres } from './relatorio-dia/fonte.js';
import { registrarRelatorioDia } from './relatorio-dia/rotas.js';
import { RelatorioDia } from './relatorio-dia/servico.js';
import { semearRelatorio } from './relatorio-dia/semente.js';
/* perdas-saude: motivo de perda obrigatório, relatório de perdas e painel de saúde da gestão */
import { Perdas } from './perdas/perdas.js';
import { ArmazemPerdasMemoria, ArmazemPerdasPostgres } from './perdas/armazem.js';
import { registrarPerdas } from './perdas/rotas.js';
import { ArmazemRegrasFunilMemoria, ArmazemRegrasFunilPostgres, FonteRegrasFunilMemoria, FonteRegrasFunilPostgres, RegrasFunil } from './funis/regras-funil.js';
import { registrarRegrasFunil } from './funis/regras-rotas.js';
import { ArmazemPresencaMemoria, ArmazemPresencaPostgres, PresencaAgenda } from './funis/presenca-agenda.js'; // trinks-presenca
import { ArmazemReorganizarMemoria, ArmazemReorganizarPostgres, FonteReorganizarMemoria, FonteReorganizarPostgres, horariosDasConversas, IaReorganizar, Reorganizar } from './funis/reorganizar.js'; // reorganizar-funil
import { registrarReorganizar } from './funis/reorganizar-rotas.js'; // reorganizar-funil
import { AgendamentoMensagem, reconhecerAgendamento } from './funis/agendamento-mensagem.js'; // agendamento-padrao
import { ConfirmacaoPresenca } from './funis/confirmacao-presenca.js'; // confirmacao-presenca
import { ArmazemImportacaoTrinksMemoria, ArmazemImportacaoTrinksPostgres, ImportadorTrinks } from './contatos/importar-trinks.js'; // importar-trinks
import { registrarImportarTrinks } from './contatos/importar-trinks-rotas.js'; // importar-trinks
import { FonteRfvMemoria, FonteRfvPostgres } from './contatos/rfv-fonte.js'; // clientes-menu
import { registrarRfv } from './contatos/rfv-rotas.js'; // clientes-menu
import { FonteSaudeMemoria, FonteSaudePostgres, PainelSaude } from './saude/painel.js';
import { registrarSaude } from './saude/rotas.js';
import type { BloqueioConta } from './auth/limite-login.js';
import type { Usuario } from './auth/contas.js';
import { ArmazemPlanosMemoria, ArmazemPlanosPostgres } from './planos/armazem.js';
import { anotadorDe, comContexto, comPorteiro, medirCliente, porteiroDe, type Anotar, type PorteiroCliente } from './planos/medidor.js';
import { Planos } from './planos/porteiro.js';
import { contatoDoAmbiente, registrarPublico } from './publico/publico.js'; /* sem-pagamento */
import { Followup } from './followup/followup.js';
import { ArmazemFollowupMemoria, ArmazemFollowupPostgres } from './followup/armazem.js';
import { registrarFollowup } from './followup/rotas.js';
import { ApiOficial, type FinalidadeExtra } from './api-oficial/api-oficial.js'; /* api-oficial */
import { ArmazemApiOficialMemoria, ArmazemApiOficialPostgres } from './api-oficial/armazem.js'; /* api-oficial */
import { registrarApiOficial } from './api-oficial/rotas.js'; /* api-oficial */
import { mensagensDaAutomacao } from './automacoes/automacoes.js'; /* api-oficial */
import { NOME_SITUACAO as NOME_CADENCIA } from './followup/tipos.js'; /* api-oficial */
import { identidade } from './empresa/identidade.js'; /* api-oficial */
/* nps-posvenda: finalizar atendimento e pesquisa de satisfação (NPS). sem-exemplos: sem os modelos prontos de automação */
import { Nps } from './nps/nps.js';
import { ArmazemNpsMemoria, ArmazemNpsPostgres } from './nps/armazem.js';
import { registrarNps } from './nps/rotas.js';
import { Radar } from './radar/radar.js';
import { ArmazemRadarMemoria, ArmazemRadarPostgres } from './radar/armazem.js';
import { juizClaude } from './radar/juiz.js';
import { registrarRadar } from './radar/rotas.js';
import { NotaLead } from './nota-lead/nota-lead.js'; /* nota-lead */
import { RotinasUnicasMemoria, RotinasUnicasPostgres } from './util/rotina-unica.js'; /* origem-temperatura */
import { ArmazemConfigOrigemMemoria, ArmazemConfigOrigemPostgres, ServicoOrigemPadrao } from './rastreio/origem-padrao.js'; /* origem-temperatura */
import { ArmazemNotaMemoria, ArmazemNotaPostgres } from './nota-lead/armazem.js';
import { avaliadorClaude } from './nota-lead/avaliador.js';
import { registrarNotaLead } from './nota-lead/rotas.js';
import { ListaConversasPostgres } from './conversa/lista-filtrada.js'; /* filtros-servidor */
import { ArmazemRodizioMemoria, ArmazemRodizioPostgres, Rodizio } from './rodizio/rodizio.js'; // automacao-vendas
import { registrarRodizio } from './rodizio/rotas.js'; // automacao-vendas
import { ArmazemDisputaMemoria, ArmazemDisputaPostgres, Disputa } from './disputa/disputa.js'; // disputa
import { registrarDisputa } from './disputa/rotas.js'; // disputa
import { ArmazemConversaUnicaMemoria, ArmazemConversaUnicaPostgres, ConversaUnica } from './conversa-unica/conversa-unica.js'; // conversa-unica
import { registrarConversaUnica } from './conversa-unica/rotas.js'; // conversa-unica
import { FonteHistoricoMemoria, FonteHistoricoPostgres, HistoricoConversa } from './historico-conversa/historico.js'; // historico-conversa
import { registrarHistoricoConversa } from './historico-conversa/rotas.js'; // historico-conversa
import { veTudo as veTudoAcesso } from './auth/acesso.js'; // disputa
import { disponiveis as disponiveisPresenca } from './presenca/presenca.js'; // disputa
import { registrarResgate } from './resgate/resgate.js';
import { NomesWhatsapp } from './contatos/nomes-whatsapp.js';
/* equipe: conversas de equipe (chat interno da empresa, sem WhatsApp) */
import { ArmazemEquipeMemoria, ArmazemEquipePostgres } from './equipe/armazem.js';
import { ChatEquipe } from './equipe/chat.js';
import { avisoPorPush, registrarChatEquipe } from './equipe/rotas.js';
/* msg-agendada: mensagens agendadas na conversa (src/agendadas) */
import { AgendadasMemoria, AgendadasPostgres, MotorAgendadas } from './agendadas/agendadas.js';
import { registrarAgendadas } from './agendadas/rotas.js';
/* pix-sinal: Pix do sinal na conversa (src/pix) */
import { ArmazemPixMemoria, ArmazemPixPostgres, moverEtapaPix, ServicoPix } from './pix/pix.js';
import { leitorClaude } from './pix/comprovante.js';
import { registrarPix } from './pix/rotas.js';
/* empresa-conta: menu Empresa (dados, unidades, produtos e serviços, tabelas de preço, documentos) e Conta (perfil) */
import { ArmazemCadastroMemoria, ArmazemCadastroPostgres, horarioDeFaixas } from './empresa/cadastro.js';
import { registrarCadastro } from './empresa/cadastro-rotas.js';
import { semearDocumentos } from './empresa/semente-documentos.js';
import { ArmazemProdutosLeadMemoria, ArmazemProdutosLeadPostgres, ProdutosLead } from './empresa/lead-produtos.js';
import { registrarProdutosLead } from './empresa/lead-produtos-rotas.js';
import { precosDoCadastro } from './empresa/precos-comercial.js';
import { ArmazemPerfisMemoria, ArmazemPerfisPostgres, registrarConta, telefonesDosPerfis, trocarEmailMemoria, trocarEmailPostgres } from './conta/conta.js';
/* integracoes: área de desenvolvedores (chaves de API, API v1, webhooks de saída e MCP) */
import { ArmazemIntegracoesMemoria, ArmazemIntegracoesPostgres } from './integracoes/armazem.js';
import { montarIntegracoes } from './integracoes/rotas.js';
import { resumoConversa } from './integracoes/webhooks.js'; /* rastreio-agendado */
import { valorDe } from './comercial/calculo.js'; /* rastreio-agendado */
import type { Conversa } from './domain.js'; /* rastreio-agendado */
import { receberLeadTikTok } from './leads/formulario.js'; // lead-tiktok
/* atendimento-extra: avisos do agendamento online (sino, WhatsApp para o contato e lembrete antes) */
import { AvisosReuniao } from './reunioes/avisos.js';
import { ArmazemPosVendaMemoria, ArmazemPosVendaPostgres, PosVenda } from './pos-venda/pos-venda.js'; /* pos-venda */
import { registrarPosVenda } from './pos-venda/rotas.js'; /* pos-venda */
import { ArmazemTipoClienteMemoria, ArmazemTipoClientePostgres, PerfisCliente } from './tipo-cliente/tipo-cliente.js'; /* tipo-cliente */
import { definirAgendaInterna, observarClienteConhecida } from './ai/cliente-conhecida.js'; /* tipo-cliente */

/* aplicativos: no serviço "demo" da receita (DEMO_BANCO), completa o ambiente e cria o banco da demonstração antes de tudo. */
const envDemo = ambienteDemo(process.env);
if (envDemo) {
  for (const [k, v] of Object.entries(envDemo)) process.env[k] ||= v;
  const cliente = new pg.Client({ connectionString: process.env.DEMO_BANCO });
  await cliente.connect();
  try {
    await criarBancoDemo(cliente);
  } finally {
    await cliente.end();
  }
}
const cfg = lerConfig();
const log = (msg: string, extra?: unknown) => console.log(new Date().toISOString(), msg, extra ?? '');

/* robustez: um erro esquecido (promessa sem catch, conexão do banco que caiu) não derruba o app inteiro.
   Erro de conexão com o banco só é registrado (o pool reconecta); outro erro inesperado também fica no log,
   mas sem sair: o Docker só reinicia se o processo morrer, e reiniciar no meio do atendimento perde o que estava em memória. */
process.on('unhandledRejection', (e) => {
  if (ehErroDeConexao(e)) log('Banco fora do ar (tarefa em segundo plano); tentando de novo depois', String((e as Error)?.message ?? e));
  else log('Erro sem tratamento numa tarefa em segundo plano', e instanceof Error ? (e.stack ?? e.message) : String(e));
});
process.on('uncaughtException', (e) => {
  if (ehErroDeConexao(e)) {
    log('Conexão com o banco caiu; o app continua e reconecta sozinho', String(e?.message ?? e));
    return;
  }
  log('Erro inesperado; encerrando para o Docker religar', e?.stack ?? String(e));
  process.exit(1);
});

// A chave da IA pode chegar depois (tela de Conexões): o agente usa sempre o cliente em vigor.
let claudeAtual = new Anthropic({ apiKey: cfg.ANTHROPIC_API_KEY || 'sem-chave' });
// Cada chamada à IA tem o uso (tokens, custo, créditos) medido e passa pelo porteiro do plano (src/planos):
// no Essencial ou com limite estourado sem crédito, nenhuma chamada sai (agente, copiloto, relatórios, comandos).
let anotarUso: Anotar = () => {};
let porteiroIa: PorteiroCliente = async () => ({ pode: true });
const claude = medirCliente(new Proxy({} as Anthropic, { get: (_alvo, prop) => Reflect.get(claudeAtual, prop) }), (r) => anotarUso(r), () => porteiroIa());
/* trinks-limite: cota do mês dividida entre gente e segundo plano, e disjuntor no 429 (src/agenda/fila-http.ts). */
const limitesTrinks = {
  cotaMes: cfg.TRINKS_COTA_MES,
  fundoPct: cfg.TRINKS_COTA_FUNDO_PCT,
  descansosMin: cfg.TRINKS_DESCANSOS_MIN.split(',').map((x) => Number(x.trim())).filter((n) => Number.isFinite(n) && n > 0),
  tentativas429: cfg.TRINKS_TENTATIVAS_429,
};
const trinks = new ClienteTrinks({ apiKey: cfg.TRINKS_API_KEY ?? '', intervaloMs: cfg.TRINKS_INTERVALO_MS, limites: limitesTrinks });
// Sistema de agenda de cada unidade, lido das Conexões a cada uso (vale o que está na tela agora;
// `conexoes` é criada mais abaixo e só é lida depois, quando alguém usa a agenda).
const agendas = new AgendasDasUnidades({ ler: (campo) => conexoes.get(campo as Parameters<typeof conexoes.get>[0]), trinks, intervaloMs: cfg.TRINKS_INTERVALO_MS });
let repo: Repositorio;
let fila: FilaEntrada;
let trava: Trava;
let contas: Contas;
let pool: pg.Pool | undefined;
/* robustez: o banco pode reiniciar ou derrubar conexões sem derrubar o app (src/store/banco.ts). */
let poolTravas: pg.Pool | undefined;
let reservaEntrada: FilaComReserva | undefined;
if (cfg.DATABASE_URL) {
  pool = criarPool({ url: cfg.DATABASE_URL, max: 20, log });
  await esperarBanco(pool, log);
  const aplicadas = await migrar(pool);
  if (aplicadas.length) log('Migrações aplicadas', aplicadas);
  // trinks-limite: o descanso do disjuntor, o uso do mês e os serviços/profissionais sobrevivem a publicação.
  await trinks.usarGuarda(new GuardaAgendaPostgres(pool, cfg.SINTONIA_EMPRESA_ID)).catch((e) => log('Agenda: falha ao ler o uso do Trinks', String(e)));
  if (trinks.limitado()) log('Trinks no limite (de antes de reiniciar)', trinks.estadoLimite().mensagem ?? '');
  repo = new RepositorioPostgres(pool);
  // Banco fora: o webhook guarda a mensagem no disco e ela entra na fila quando o banco voltar (src/fila/reserva.ts).
  reservaEntrada = new FilaComReserva(new FilaPostgres(pool), process.env.SINTONIA_RESERVA_DIR || path.join(homedir(), 'sintonia-reserva'), log);
  fila = reservaEntrada;
  // Pool só das travas: cada conversa em atendimento segura uma conexão aqui, e o trabalho usa o pool principal.
  // Tamanho: conversas simultâneas da fila + da IA + tarefas do relógio + folga.
  poolTravas = criarPool({ url: cfg.DATABASE_URL, max: cfg.SINTONIA_PARALELO + cfg.SINTONIA_PARALELO_IA + 8, log, nome: 'banco (travas)' });
  trava = new TravaPostgres(poolTravas);
  contas = new ContasPostgres(pool);
} else {
  log('Aviso: DATABASE_URL ausente; dados em memória (somem ao reiniciar). Use só para teste local.');
  repo = new RepositorioMemoria();
  fila = new FilaMemoria();
  trava = new TravaMemoria();
  contas = new ContasMemoria();
}

// Empresa atendida por este servidor: as unidades e a identidade (nome, segmento, cidade) vêm do cadastro dela.
definirEmpresaPadrao(cfg.SINTONIA_EMPRESA_ID);
definirEmpresaPadraoIdentidade(cfg.SINTONIA_EMPRESA_ID);

// Plano da IA: medição de uso e porteiro. A conta original (SINTONIA_PLANO_FUNDADOR, padrão "imperio") fica no Fundador.
const planos = new Planos({
  armazem: pool ? new ArmazemPlanosPostgres(pool) : new ArmazemPlanosMemoria(),
  fundadoras: (process.env.SINTONIA_PLANO_FUNDADOR ?? 'imperio').split(',').map((x) => x.trim()).filter(Boolean),
  log,
});
/* ia-completa: limite de uso da IA por conversa por dia (SINTONIA_IA_LIMITE_CONVERSA; 0 = sem limite). */
const guardaCusto = new GuardaCusto(Number(process.env.SINTONIA_IA_LIMITE_CONVERSA ?? 600_000) || 0);
const anotarPlano = anotadorDe(planos, cfg.SINTONIA_EMPRESA_ID);
anotarUso = (r) => {
  anotarPlano(r);
  guardaCusto.anotar(r.conversaId, r.uso);
};
porteiroIa = porteiroDe(planos, cfg.SINTONIA_EMPRESA_ID);

// Empresa (nome e configuração da IA), tags e base de conhecimento: no banco, valendo sem reiniciar.
const empresa = new Empresa(pool ? new ArmazemEmpresaPostgres(pool) : new ArmazemEmpresaMemoria(), cfg.SINTONIA_EMPRESA_ID, cfg.SINTONIA_EMPRESA_ID === EMPRESA_IMPERIO ? IDENTIDADE_IMPERIO.nome : process.env.SINTONIA_DEMONSTRACAO === '1' ? materialDo('estetica').empresa : 'Minha empresa');
const armazemTags = pool ? new ArmazemTagsPostgres(pool) : new ArmazemTagsMemoria(() => repo.listarConversas());
const tags = new Tags(armazemTags, cfg.SINTONIA_EMPRESA_ID);
const tagsDaIa = new TagsDaIa(tags, async () => (await empresa.configIa()).marcarTags);
/* serena-faz: a mesma auditoria vale para as ações da Serena (enviar, agendar, mover). serena-chave: e para a chave geral. */
const auditoria = pool ? new AuditoriaPostgres(pool) : new AuditoriaMemoria();
const portaDemo = lerPortaDemo(); /* aplicativos: empresa de demonstração das lojas (src/demo/porta-demo.ts) */
/* serena-chave: chave geral "Serena ligada / pausada" (no banco). Pausada = como sem chave, sem mexer na chave nem no
   modo das conversas. O portão `iaAtiva()` (chave da IA E não pausada) vale onde antes se olhava só a chave. */
const chaveSerena = new ChaveSerena({ empresaId: cfg.SINTONIA_EMPRESA_ID, armazem: pool ? new ArmazemPausaPostgres(pool) : new ArmazemPausaMemoria(), auditoria, log });
await chaveSerena.carregar();
const portao = portaoIa({ chave: chaveSerena, temChaveGeral: () => iaLigada, temIaPara: (c) => agentesIa.temIaPara(c) });
const modoNovo = () => portao.modoNovo(async () => (await empresa.configIa()).modoPadrao);
// Na primeira vez (banco vazio) a base nasce do knowledge/imperio.md; depois vale a do banco.
const base = new BaseConhecimento(pool ? new ArmazemBasePostgres(pool) : new ArmazemBaseMemoria(), cfg.SINTONIA_EMPRESA_ID, () => carregarBaseDa(cfg.SINTONIA_EMPRESA_ID));
await base.garantirSemente().catch((e) => log('Falha ao preparar a base de conhecimento', String(e)));
/* serena-config: Jeito de atender da IA (Inteligência › Jeito de atender), no banco. A Império nasce preenchida
   (knowledge/imperio.jeito.json) uma vez; empresa nova fica no padrão. Nome e tabelas vêm da configuração da IA. */
const sementeJeito = carregarJeitoDa(cfg.SINTONIA_EMPRESA_ID);
const jeitoAtender = new JeitoDeAtender(pool ? new ArmazemJeitoPostgres(pool) : new ArmazemJeitoMemoria(), cfg.SINTONIA_EMPRESA_ID, () => (sementeJeito ? structuredClone(sementeJeito) : null));
await jeitoAtender
  .garantirSemente()
  .then(async (criou) => {
    const t = criou ? tabelasDaSemente(cfg.SINTONIA_EMPRESA_ID) : null;
    const atual = (await empresa.configIa()).tabelaAgendamento;
    if (t && !atual.clienteNova && !atual.jaCliente) await empresa.alterarConfigIa({ tabelaAgendamento: t }, 'semente');
  })
  .catch((e) => log('Falha ao preparar o jeito de atender', String(e)));
const jeitoVigente = async (): Promise<JeitoVigente> => {
  const [jeito, c] = await Promise.all([jeitoAtender.atual(), empresa.configIa()]);
  return { jeito, nome: c.assinatura.texto || 'Serena', tabelas: c.tabelaAgendamento, nomeUnidade: (id) => unidadeDe(id, cfg.SINTONIA_EMPRESA_ID).nome };
};
const pausaDigitandoAtual = (texto: string) => pausaDigitandoDo(jeitoAtender.ultimo())(texto);
const agente = new Agente(claude, agendas, () => base.texto(), {
  modelo: cfg.SINTONIA_MODELO,
  esforco: cfg.SINTONIA_ESFORCO,
  /* produtos-lead: a IA sabe o que a equipe vinculou ao lead */
  produtosDoLead: (c) => produtosLead.textoParaIa(c),
  /* ia-completa: pipelines, produtos e arquivos (lidos na hora; criados mais abaixo) */
  crm: () => crmIa,
  /* serena-regras: a IA se apresenta com o nome da assinatura (padrão "Serena") */
  nomeIa: async () => (await empresa.configIa()).assinatura.texto || 'Serena',
  jeito: jeitoVigente /* serena-config */,
});

// Primeiro administrador (só se ainda não existir). ADMIN_SENHA_HASH evita guardar a senha em texto.
if (cfg.ADMIN_EMAIL && (cfg.ADMIN_SENHA || cfg.ADMIN_SENHA_HASH)) {
  const fraca = cfg.ADMIN_SENHA_HASH ? null : senhaFraca(cfg.ADMIN_SENHA!);
  if (fraca) log(`ADMIN_SENHA recusada: ${fraca}`);
  else if (!(await contas.buscarPorEmail(cfg.ADMIN_EMAIL))) {
    await contas.criarUsuario({
      empresaId: cfg.SINTONIA_EMPRESA_ID,
      nome: cfg.ADMIN_NOME ?? 'Administrador',
      email: cfg.ADMIN_EMAIL,
      papel: 'admin',
      unidades: [],
      senhaHash: cfg.ADMIN_SENHA_HASH ?? (await gerarHash(cfg.ADMIN_SENHA!)),
    });
    log(`Administrador ${cfg.ADMIN_EMAIL} criado.`);
  }
}

/* primeiro-acesso: equipe inicial (SINTONIA_EQUIPE_INICIAL = JSON [{nome, email, papel, unidades}]). Cria só quem ainda
   não existe (pelo e-mail), sem senha, e nunca altera quem já existe. Cada pessoa cria a senha em /primeiro-acesso. */
await semearEquipe({ contas, acessos: acessosPara(contas), empresaId: cfg.SINTONIA_EMPRESA_ID, bruto: process.env.SINTONIA_EQUIPE_INICIAL, log }).catch((e) =>
  log('Falha ao cadastrar a equipe inicial', String(e)),
);

// Conexões: o que for salvo na tela vale por cima do ambiente, e é aplicado na hora.
/* robustez: chave própria do cofre (SINTONIA_COFRE_CHAVE ou SINTONIA_COFRE_CHAVE_ARQUIVO), sem perder o que já foi
   gravado: a chave antiga (tirada do endereço do banco) continua valendo só para LER. Sem a chave nova, tudo como antes.
   Plano completo em docs/SEGURANCA-SERVIDOR.md ("Chave do cofre"). */
const chaveAntigaCofre = process.env.SINTONIA_SEGREDO || cfg.DATABASE_URL || 'sintonia-local';
const chaveNovaCofre = process.env.SINTONIA_COFRE_CHAVE || lerChaveDeArquivo(process.env.SINTONIA_COFRE_CHAVE_ARQUIVO);
const cofre = chaveNovaCofre ? new Cofre(chaveNovaCofre, [chaveAntigaCofre]) : new Cofre(chaveAntigaCofre);
const conexoes = new Conexoes(
  pool ? new ArmazemPostgres(pool) : new ArmazemMemoria(),
  cofre,
  {
    anthropicApiKey: cfg.ANTHROPIC_API_KEY,
    trinksApiKey: cfg.TRINKS_API_KEY,
    evolutionUrl: cfg.EVOLUTION_URL,
    evolutionApiKey: cfg.EVOLUTION_API_KEY,
    webhookToken: cfg.EVOLUTION_WEBHOOK_TOKEN,
    relatorioDestinos: cfg.RELATORIO_DESTINOS,
  },
  log,
);

// A lista de números é a mesma usada pela Sintonia: é refeita no lugar quando as conexões mudam.
let evolution = new CanalEvolution(cfg.EVOLUTION_URL ?? '', cfg.EVOLUTION_API_KEY ?? '');
// API oficial por variável de ambiente (configuração antiga, SINTONIA_NUMEROS com canal "meta"); a tela de Conexões vale por unidade.
const meta = cfg.META_TOKEN ? new CanalMeta(cfg.META_TOKEN) : undefined;
/** Canal da API oficial de cada unidade: refeito quando muda o token ou a WABA. */
const canaisMeta = new Map<string, { chave: string; canal: CanalWhatsApp }>();
const canalTeste = new CanalTeste();
const numeros: NumeroConectado[] = [];
/** Número real de WhatsApp (nem o de teste, nem Messenger/Instagram/TikTok). */
const ehReal = (n: NumeroConectado) => !ehCanalTeste(n.canalId) && !ehCanalSocial(n.canalId);
const canaisSociais = new Map<string, { chave: string; canal: CanalWhatsApp }>();
let iaLigada = false;
let agendaLigada = false;
// Estabelecimento do Trinks e se a unidade agenda: lido de Conexões › Agenda (vale o que está na tela agora).
definirAgendaDasUnidades((id) => {
  const a = agendas.config(id);
  return { trinksEstabelecimentoId: a.escolha === 'trinks' ? a.local : null, agendaAberta: a.escolha !== 'nenhum' };
});

/* robustez: chave da IA trocada em Conexões tira a pausa de 15 min depois de um 401 (ligado quando a Sintonia existir). */
let aoTrocarChaveIa: () => void = () => {};
let chaveIaAplicada: string | undefined;
function aplicarConexoes() {
  const chaveIA = conexoes.get('anthropicApiKey');
  if (chaveIA !== chaveIaAplicada) {
    chaveIaAplicada = chaveIA;
    aoTrocarChaveIa();
  }
  claudeAtual = new Anthropic({ apiKey: chaveIA || 'sem-chave' });
  iaLigada = Boolean(chaveIA);
  trinks.definirChave(conexoes.get('trinksApiKey') ?? '');
  // Cada unidade usa o sistema escolhido em Conexões › Agenda (Trinks, Avec, AppBarber ou nenhum).
  agendaLigada = agendas.algumaPronta();
  evolution = new CanalEvolution(conexoes.get('evolutionUrl') ?? '', conexoes.get('evolutionApiKey') ?? '');
  const temEvolution = Boolean(conexoes.get('evolutionUrl') && conexoes.get('evolutionApiKey'));
  // Cada unidade usa a API escolhida na tela: oficial (Meta) ou não oficial (Evolution, QR Code).
  const lista: NumeroConectado[] = numerosDasConexoes({
    conexoes,
    evolution: temEvolution ? evolution : undefined,
    doAmbiente: cfg.numeros,
    metaDoAmbiente: meta,
    cacheMeta: canaisMeta,
    log,
  });
  // WhatsApp de teste por unidade: deixa ver a plataforma funcionando sem número real.
  for (const unidade of idsUnidades()) lista.push({ canalId: canalTesteDa(unidade), unidade, canal: canalTeste });
  // Facebook Messenger e Instagram Direct: entram depois (o número de WhatsApp de cada unidade continua sendo o primeiro).
  const sociais = numerosSociais(conexoes, canaisSociais);
  lista.push(...sociais);
  numeros.splice(0, numeros.length, ...lista);
  log(`Conexões aplicadas: IA ${iaLigada ? 'ligada' : 'desligada'}, agenda ${agendaLigada ? 'ligada' : 'desligada'}, ${lista.filter(ehReal).length} número(s) de WhatsApp${sociais.length ? `, ${sociais.map((n) => n.canal.tipo).join(' e ')}` : ''}.`);
}
conexoes.aoMudar(aplicarConexoes);
await conexoes.carregar();

// Presença da equipe (online/offline): a mesma instância para o servidor e as Conversas de equipe.
const presencas = pool ? new PresencasPostgres(pool) : new PresencasMemoria();
// Notificações (sino e push): cada evento registrado vira aviso para quem pode ver a conversa.
const armazemNotificacoes = pool ? new ArmazemNotificacoesPostgres(pool) : new ArmazemNotificacoesMemoria();
// Histórico da tela Ligações (efetuadas pelo app; recebidas/perdidas pelo evento CALL do WhatsApp).
const armazemChamadas = pool ? new ArmazemChamadasPostgres(pool) : new ArmazemChamadasMemoria();
const chavesPush = new ChavesPush(armazemNotificacoes, cofre);
/* conversa-extra: silenciar e arquivar conversas, por pessoa (o push respeita o silêncio) */
const pessoais = pool ? new ConversasPessoaisPostgres(pool) : new ConversasPessoaisMemoria();
/* aplicativos: a chave dos avisos do iPhone vem de Conexões (lida na hora de enviar). */
const chaveApple = () => {
  const [p8, chaveId, equipeId] = [conexoes.get('appleChaveAvisos'), conexoes.get('appleChaveAvisosId'), conexoes.get('appleEquipeId')];
  return p8 && chaveId && equipeId ? { p8, chaveId, equipeId } : undefined;
};
const notificador = new Notificador({
  silenciaram: (conversaId, agora) => pessoais.silenciaramAgora(conversaId, agora),
  armazem: armazemNotificacoes,
  contas,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  push: { chaves: chavesPush, enviador: enviadorDosDois(enviadorWebPush, new EnviadorIphone(chaveApple)), assunto: `mailto:${process.env.VAPID_EMAIL || cfg.ADMIN_EMAIL || 'suporte@example.com'}` },
  // Cliente esperando: sem alerta enquanto um bot ou um follow-up conduz a conversa (criados mais abaixo).
  automacaoAtiva: async (id) => (await armazemBots.ativasDaConversa(id)).length > 0 || Boolean((await followup.seloDaConversa(id)).cadencia),
  serenaPausada: (c) => chaveSerena.pausada() && !(c && chaveSerena.liberadaNesta(c)) /* serena-chave: modo IA também avisa "cliente esperando" (ia-so-aqui: menos a conversa com a Serena ligada só para ela) */,
  log,
});
observarEventos(repo, (e) => notificador.aoEvento(e));

// Saúde do WhatsApp não oficial: avisa quando um canal cai ou o servidor da Evolution some, e tenta reconectar.
/* dono 05/12 ("pare de ficar disparando mensagem, eu vou conectar o chip de novo; pare essas mensagens do relatório"):
   sem teste de chip (mensagem de um chip para o outro), sem aviso de chip por WhatsApp e sem relatório/aviso da agenda
   para o contato final 7290. O sininho da Sintonia continua. Volta só quando o dono pedir. */
const MENSAGENS_AUTOMATICAS_PAUSADAS = true;
const whatsappSaude = new SaudeWhatsApp({
  armazem: pool ? new ArmazemSaudePostgres(pool) : new ArmazemSaudeMemoria(),
  admin: () => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave) : undefined;
  },
  canais: () => canaisEvolution(conexoes.numeros()),
  /* dono 03/12 ("lembra que eu falei que se desconectar tem que avisar? não tá vendo isso"): o sininho ninguém vê; o
     aviso novo de chip vai também por WhatsApp (só a 1ª vez de cada aviso, a mesma chave não repete). */
  avisar: async (a) => {
    const n = await notificador.avisarGestao(a);
    if (n > 0 && !MENSAGENS_AUTOMATICAS_PAUSADAS) await avisarChipPorWhatsapp(a).catch((e) => log('Aviso de chip por WhatsApp: falhou', String((e as Error)?.message ?? e).slice(0, 200)));
    return n;
  },
  tokenWebhook: () => conexoes.get('webhookToken') ?? '', /* dono 01/12: conferir o webhook do chip calado */
  /* dono 03/12: teste de verdade do chip calado: outro chip da loja manda uma mensagem curta para ele */
  enviarTeste: MENSAGENS_AUTOMATICAS_PAUSADAS ? undefined : async (deCanal, paraNumero, texto) => {
    const n = numeros.find((x) => x.canalId === deCanal);
    if (!n) throw new Error('chip do teste não achado');
    return sintonia.enviarAvulso(n, paraNumero, texto);
  },
  log,
});
await whatsappSaude.carregar();
whatsappSaude.iniciar();
await chavesPush.obter().catch((e) => log('Falha ao preparar as chaves do push', String(e)));

const destinosRelatorio = () => (conexoes.destinosRelatorio().length ? conexoes.destinosRelatorio() : cfg.destinosRelatorio);

// Fotos, áudios, vídeos e documentos recebidos: baixados à parte, sem segurar o texto.
const midias = new Midias(repo, (canalId) => numeros.find((n) => n.canalId === canalId)?.canal, undefined, log);
/* midia-sob-demanda (dono 01/12): foto e vídeo da cliente só baixam no "Baixar" (ou quando a IA/Pix precisa ver a foto),
   a não ser que a gestão ligue "baixar sozinho" em Conexões › Fotos e vídeos. */
const midiaSobDemanda = () => conexoes.get('midiaAutomatica') !== '1';

// Fichas (contatos) e respostas rápidas (também usadas pela demonstração).
const armazemContatos = pool ? new ContatosPostgres(pool) : new ContatosMemoria();
const armazemRespostas = pool ? new RespostasPostgres(pool) : new RespostasMemoria();
// Dados de demonstração (Configurações › Dados de demonstração): registro do que foi criado, para apagar só isso.
const armazemDemo: ArmazemDemo = pool
  ? new ArmazemDemoPostgres(pool)
  : new ArmazemDemoMemoria({
      repo: repo as RepositorioMemoria,
      tags: armazemTags as ArmazemTagsMemoria,
      contatos: armazemContatos as ContatosMemoria,
      contas: contas as ContasMemoria,
      notificacoes: armazemNotificacoes as ArmazemNotificacoesMemoria,
    });

// Funis por tags e automações. A Sintonia nasce com os ganchos deles; eles usam a trava da Sintonia.
const armazemFunis = pool ? new ArmazemFunisPostgres(pool) : new ArmazemFunisMemoria(repo, armazemTags);
const funis = new Funis({
  armazem: armazemFunis,
  armazemTags,
  tags,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  log,
  /* funil-atendimento: uma etapa "Agendado <unidade>" para cada unidade que agenda (Conexões › Agenda) */
  unidadesQueAgendam: () => unidadesDa(cfg.SINTONIA_EMPRESA_ID).filter((u) => u.agendaAberta).map((u) => ({ id: u.id, nome: u.nomeApp })),
});
/* funil-atendimento: regras automáticas do funil (Pipeline › Regras automáticas): o sistema move o lead sozinho */
const regrasFunil = new RegrasFunil({
  armazem: pool ? new ArmazemRegrasFunilPostgres(pool) : new ArmazemRegrasFunilMemoria(),
  fonte: pool ? new FonteRegrasFunilPostgres(pool) : new FonteRegrasFunilMemoria(repo),
  repo,
  funis,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  pediuRemarcar: (id, motivo) => sintonia.pediuRemarcar(id, motivo),
  usaStatusAgenda: (u) => presencaAgenda.usaStatus(u), // trinks-presenca: espera o status da agenda um pouco
  agendaLidaDepois: (u, fim) => presencaAgenda.lidaDepois(u, fim) || Boolean(espelho?.lidaDepois(u, fim)),
  marcarSilenciosa: (id, tagId, em) => armazemReorganizar.marcarSilenciosa(id, tagId, em), // agendamento-padrao
  log,
});
observarEventos(repo, (e) => regrasFunil.aoEvento(e));
/* trinks-presenca: compareceu / faltou / cancelou no sistema de agenda (Trinks) movem o funil, e o horário marcado direto
   lá conta como "voltou" no pós-venda. Lê só o que o espelho da agenda e a importação já leem (nenhuma chamada nova). */
const armazemPresenca = pool ? new ArmazemPresencaPostgres(pool) : new ArmazemPresencaMemoria(repo);
const presencaAgenda = new PresencaAgenda({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: armazemPresenca,
  regras: () => regrasFunil.config(),
  funis,
  repo,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  tags,
  funilPosVenda: async () => (await posVenda.config()).funilId,
  log,
});
tags.aoMarcar((c, tag) => regrasFunil.aoMarcarTag(c, tag));
/* perdas-saude: cada ida para uma etapa de perda fica registrada (com o motivo pedido na tela) */
const armazemPerdas = pool ? new ArmazemPerdasPostgres(pool) : new ArmazemPerdasMemoria(repo); // historico-conversa: lido também pelo histórico da conversa
const perdas = new Perdas({ armazem: armazemPerdas, funis, empresaId: cfg.SINTONIA_EMPRESA_ID, log });
/* empresa-conta: o Comercial (e Desempenho, Análises, Plano, Criativos) lê os preços de Empresa › Produtos e serviços.
   ia-completa: criados aqui (antes eram mais abaixo) porque a IA também lê produtos e liga produto ao lead. */
const armazemCadastro = pool ? new ArmazemCadastroPostgres(pool) : new ArmazemCadastroMemoria(async () => (await empresa.dados()).nome);
// Documentos do repositório (ex.: imagem da tabela de preços) entram sozinhos em Empresa › Documentos, uma vez.
await semearDocumentos({ empresaId: cfg.SINTONIA_EMPRESA_ID, cadastro: armazemCadastro, pool, log }).catch((e) => log('Falha ao colocar os documentos iniciais', String(e)));
/* produtos-lead: produtos e serviços vinculados ao lead (ficha, cartão do Pipeline, filtro, exportar, IA e Análises) */
const produtosLead = new ProdutosLead({ armazem: pool ? new ArmazemProdutosLeadPostgres(pool) : new ArmazemProdutosLeadMemoria(), cadastro: armazemCadastro, valor: funis });
/* varios-negocios: vários negócios por cliente (Pipeline em pilha, faixa na conversa; desligado = 1 cartão por cliente) */
const armazemNegocios = pool ? new ArmazemNegociosPostgres(pool) : new ArmazemNegociosMemoria(armazemTags);
if (armazemFunis instanceof ArmazemFunisMemoria) armazemFunis.ligarNegocios((id) => armazemNegocios.extrasDoFunil(id));
const negocios = new Negocios({
  armazem: armazemNegocios,
  funis,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  perdas,
  nomesProdutos: (ids) => produtosLead.resumoDe(cfg.SINTONIA_EMPRESA_ID, ids),
  log,
});
/* ia-completa: o que a IA enxerga e mexe no CRM (pipelines, motivos de perda, produtos, tarefas da equipe, arquivos). */
const crmIa = montarCrmIa({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  funis,
  perdas,
  cadastro: armazemCadastro,
  produtosLead,
  negocios, /* varios-negocios: a IA abre outro negócio quando a cliente pede outro serviço */
  tarefas: pool ? new ArmazemTarefasIaPostgres(pool) : new ArmazemTarefasIaMemoria(),
  // dono 02/12: o anúncio de chegada (imagem da Transformação para quem veio por ele).
  anuncioDa: async (id) => { const o = (await armazemRastreio.origem(id)).primeiro; return o ? { titulo: o.anuncioTitulo ?? null, texto: o.anuncioTexto ?? null } : null; },
  responsavelPadrao: async () => {
    const todos = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => u.ativo);
    const g = todos.find((u) => u.papel === 'gerente') ?? todos.find((u) => u.papel === 'direcao') ?? todos.find((u) => u.papel === 'admin');
    return g ? { id: g.id, nome: g.nome } : undefined;
  },
});
// E-mail marketing (só com banco). EMAIL_TRANSPORTE=arquivo:/pasta grava os e-mails em arquivos em vez de enviar (desenvolvimento).
const transporteEmail = process.env.EMAIL_TRANSPORTE?.startsWith('arquivo:') ? transporteArquivo(process.env.EMAIL_TRANSPORTE.slice('arquivo:'.length)) : transporteReal;
const email = pool ? new EmailMarketing({ pool, cofre, empresaId: cfg.SINTONIA_EMPRESA_ID, transporte: transporteEmail, urlPublica: process.env.SINTONIA_URL_PUBLICA, log }) : undefined;
/* reorganizar-funil: rodadas e marcações em silêncio (a "parada na etapa" das automações não conta essas) */
const armazemReorganizar = pool ? new ArmazemReorganizarPostgres(pool) : new ArmazemReorganizarMemoria();
const armazemAutomacoes = pool
  ? new ArmazemAutomacoesPostgres(pool)
  : new ArmazemAutomacoesMemoria(armazemTags, (id) => (armazemDemo as ArmazemDemoMemoria).ehConversaDemo(id), (armazemReorganizar as ArmazemReorganizarMemoria).ehSilenciosa);
const automacoes = new Automacoes({
  email,
  calendario: pool ? calendarioPostgres(pool, cfg.SINTONIA_EMPRESA_ID) : undefined,
  armazem: armazemAutomacoes,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  sintonia: () => sintonia,
  funis,
  tags,
  contas,
  log,
  transmissoes: () => transmissoes,
  variaveis: () => nps.variaveis(), // {link_avaliacao} da pesquisa de satisfação
  /* etapa-entrada: passos "tarefa para a equipe", "distribuir no rodízio" e "pesquisa de satisfação" */
  tarefas: () => crmIa,
  rodizio: () => rodizio,
  nps: () => nps,
  /* pos-venda: mensagens de relacionamento (IA com objetivo e texto de reserva; limite da semana do Follow-up; quem saiu) */
  escreverComIa: async (c, objetivo) => {
    if (!portao.iaAtiva() || chaveSerena.pausada()) return undefined;
    const r = await agentesIa.agente.executar({
      conversa: c,
      mensagens: await repo.mensagens(c.id),
      agora: new Date(),
      modo: 'responder',
      objetivo: `Mensagem automática de relacionamento (pós-venda). Objetivo: ${objetivo} Escreva só a mensagem para enviar agora à cliente.`,
    });
    return r.texto?.trim() || undefined;
  },
  limiteSemana: async () => (await followup.config()).limiteSemana,
  enviadosFollowup: (conversaId, desde) => armazemFollowup.contarEnviados(conversaId, 'cadencia', desde),
  descadastrado: async (tel) => (transmissoes ? transmissoes.descadastrado(tel) : false),
  descadastrar: async (tel, motivo) => {
    await transmissoes?.descadastrar(tel, motivo);
  },
});
/* pos-venda: funil pós-venda (Conscientização → Retorno 30 → Manutenção 60 → Retorno 90 → Inativa; Voltou) e visitas no ano */
const posVenda = new PosVenda({
  armazem: pool ? new ArmazemPosVendaPostgres(pool) : new ArmazemPosVendaMemoria(repo, armazemTags, (e, desde) => armazemPresenca.diasCompareceu(e, desde)),
  funis,
  automacoes,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  contarAgenda: async () => (await regrasFunil.config()).voltouAgenda.ligado, // trinks-presenca
  estiloPadrao: cfg.SINTONIA_EMPRESA_ID === EMPRESA_IMPERIO ? 'salao' : 'geral',
  log,
});
 /* tipo-cliente: nova, da casa, fiel ou sumida (perfil por telefone; meta e dias para "sumida" do pós-venda). */
const perfisCliente = new PerfisCliente({
  // importar-trinks: a base importada do Trinks é a fonte principal (Postgres: lida na mesma consulta da lista).
  armazem: pool ? new ArmazemTipoClientePostgres(pool) : new ArmazemTipoClienteMemoria(repo, (_e, tels) => importadorTrinks.resumoContatos(tels)),
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agenda: agendas,
  agendaPronta: () => agendas.algumaPronta(),
  regra: async () => {
    const c = await posVenda.config();
    return { metaVisitas: c.metaVisitas, diasSumida: c.diasSumida };
  },
  log,
});
// Toda consulta da IA à agenda pelo telefone grava o perfil de carona (sem chamada a mais).
observarClienteConhecida((c, k) => void perfisCliente.daConhecida(c, k).catch((e) => log('Tipo de cliente: falha ao gravar', String(e))));
observarEventos(repo, (e) => void perfisCliente.aoEvento(e).catch((e2) => log('Tipo de cliente: falha ao contar a visita', String(e2))));
/* automacao-vendas: gatilho "agendou" (agendamento da IA ou da equipe, e a cliente confirmando o horário). */
observarEventos(repo, (e) => void automacoes.aoEvento(e));
// Construtor de bots (fluxos em grafo): por cima dos ganchos de funis/automações; o bot responde antes da IA.
const armazemBots = pool ? new ArmazemBotsPostgres(pool) : new ArmazemBotsMemoria();
const bots = new Bots({
  armazem: armazemBots,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  sintonia: () => sintonia,
  funis,
  tags,
  contas,
  contatos: armazemContatos,
  envios: armazemAutomacoes,
  log,
});
const ganchosBase = ligarBots(ligarFunis({ tags, funis, automacoes }), { bots, funis, tags });
// Transmissões (disparo em massa): só com Postgres. Criadas depois da Sintonia; os ganchos as chamam quando existirem.
let transmissoes: Transmissoes | undefined;
// Follow-up configurável e confirmação automática de agenda (src/followup): ouve os eventos, envia pelo relógio.
const armazemFollowup = pool ? new ArmazemFollowupPostgres(pool) : new ArmazemFollowupMemoria(); /* pos-venda: o limite da semana soma o follow-up */
const followup = new Followup({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: armazemFollowup,
  repo,
  sintonia: () => sintonia,
  agente: { executar: (p) => agentesIa.agente.executar(p) },
  iaDisponivel: () => portao.iaAtiva() /* serena-chave */,
  pausada: () => chaveSerena.pausada() /* serena-chave: cadências esperam a pausa */,
  /* reagendar: com a IA conduzindo a conversa, ela mesma remarca quando a cliente diz que não vai conseguir ir */
  iaRemarca: (c) => portao.iaAtiva() && !chaveSerena.pausada() && c.modo === 'ia' && !(c.pausaIaAte && c.pausaIaAte.getTime() > Date.now()),
  email,
  tags,
  pausaDigitando: pausaDigitandoAtual /* followup-minutos: "digitando…" antes da mensagem, no mesmo tempo humano da IA (serena-config: o do Jeito de atender) */,
  log,
});
observarEventos(repo, (e) => followup.aoEvento(e));
// Finalizar atendimento + pesquisa de satisfação (src/nps): lê a nota na resposta da cliente; dispara as automações.
const armazemNps = pool ? new ArmazemNpsPostgres(pool) : new ArmazemNpsMemoria();
const nps = new Nps({ empresaId: cfg.SINTONIA_EMPRESA_ID, armazem: armazemNps, repo, sintonia: () => sintonia, automacoes: () => automacoes, log });
// Radar (src/radar): a equipe coloca a conversa no radar; a IA confere cada mensagem nova e o prazo; avisa e, se pedido, responde.
const radar = new Radar({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemRadarPostgres(pool) : new ArmazemRadarMemoria(),
  repo,
  sintonia: () => sintonia,
  agente: { executar: (p) => agentesIa.agente.executar(p) },
  juiz: juizClaude(claude, { modelo: cfg.SINTONIA_MODELO }),
  iaDisponivel: () => portao.iaAtiva() /* serena-chave */,
  log,
});
observarEventos(repo, (e) => radar.aoEvento(e));
/* nota-lead (src/nota-lead): nota, calor e próximo passo de cada conversa. Usa o cliente medido (plano e uso), o portão da
   IA (chave + Serena não pausada) e a guarda de custo por conversa. Sem chave: nada (ou o calor por regra, se ligado). */
const notaLead = new NotaLead({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemNotaPostgres(pool) : new ArmazemNotaMemoria(),
  repo,
  avaliador: (p, op) => comContexto({ conversaId: p.conversa.id, origem: 'nota_lead' }, () => avaliadorClaude(claude)(p, op)),
  iaDisponivel: () => iaLigada && portao.iaAtiva() && !chaveSerena.pausada(),
  custoEstourou: (id) => guardaCusto.situacao(id) === 'estourou',
  finalizadas: (ids) => armazemNps.ultimasFinalizacoes(ids),
  negocio: () => identidade().nome,
  rotinas: pool ? new RotinasUnicasPostgres(pool) : new RotinasUnicasMemoria() /* origem-temperatura */,
  log,
});
/* origem-temperatura: rodada inicial em silêncio (temperatura por regra de todas as conversas abertas, sem IA), uma vez só. */
setTimeout(() => void notaLead.rodadaInicial({ pausaMs: 100 }).catch((e) => log('Temperatura: falha na rodada inicial', String(e))), 90_000).unref();
observarEventos(repo, (e) => void notaLead.aoEvento(e).catch((e2) => log('Nota do lead: falha ao marcar', String(e2))));
/* agendamento-padrao: a mensagem padrão "Agendamento confirmado" da equipe move para Agendado <unidade>, em silêncio */
const leituras = pool ? new LeiturasPostgres(pool) : new LeiturasMemoria(); // também da lista (criarServidor)
const agendamentoMensagem = new AgendamentoMensagem({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  config: async () => (await regrasFunil.config()).agendamentoMensagem,
  funis,
  repo,
  unidades: () => unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => ({ id: u.id, nomes: [u.nomeApp, u.nome] })),
  agendou: (c, a) => followup.agendouPelaMensagem(c.id, a),
  /* dono 01/12: finaliza o atendimento (sem pesquisa nem automação) e deixa lida para a equipe */
  finalizar: (c) => nps.finalizarEmSilencio(c, { motivo: 'agendado', porNome: 'Sintonia (agendamento confirmado)' }),
  marcarLida: async (c, em) => {
    const ids = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => u.ativo).map((u) => u.id);
    for (const id of ids) await leituras.marcar(id, [c.id], em);
  },
  marcarSilenciosa: (id, tagId, em) => armazemReorganizar.marcarSilenciosa(id, tagId, em),
  log,
});
/* dono 01/12 (Fátima): antes do "não respondeu" mover para Follow up, confere se a última mensagem da loja (equipe ou IA)
   é o "Agendamento confirmado": se for, vai para Agendado (e conta), em vez de Follow up. */
regrasFunil.ligarAntesDeSemResposta(async (id) => {
  const ms = await repo.mensagens(id, 10);
  const ult = [...ms].reverse().find((m) => m.autor === 'equipe' || m.autor === 'ia');
  if (!ult?.texto || !/agendamento\s+confirmado/i.test(ult.texto)) return false;
  const r = await sintonia.comConversa(id, (c) => agendamentoMensagem.recuperar(c, { texto: ult.texto, em: ult.em, ...(ult.autorNome ? { atendente: ult.autorNome } : {}) }));
  return r === 'movida' || r === 'igual';
});
/* Uma vez: quem já foi para Follow up depois de receber "Agendamento confirmado" (ex.: Fátima) volta para Agendado. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'recuperar-confirmados-em-follow-up-2026-12-02b'; // b: agora lê também a confirmação na legenda da foto
  if (await rotinas.feita(nome)) return;
  const em = (await repo.listarConversas({ empresaId: cfg.SINTONIA_EMPRESA_ID })).filter((c) => c.etapa === 'sem_resposta' && !c.arquivadaEm);
  let voltaram = 0;
  for (const c of em) {
    const ms = await repo.mensagens(c.id, 10);
    const ult = [...ms].reverse().find((m) => m.autor === 'equipe' || m.autor === 'ia');
    if (!ult?.texto || !/agendamento\s+confirmado/i.test(ult.texto)) continue;
    if ((c.ultimaMensagemCliente?.getTime() ?? 0) > ult.em.getTime()) continue;
    const r = await sintonia.comConversa(c.id, (x) => agendamentoMensagem.recuperar(x, { texto: ult.texto, em: ult.em, ...(ult.autorNome ? { atendente: ult.autorNome } : {}) })).catch(() => 'nao_e' as const);
    if (r === 'movida') voltaram++;
  }
  log('Confirmados que estavam em Follow up', { olhadas: em.length, voltaram });
  await rotinas.marcar(nome, { olhadas: em.length, voltaram });
})().catch((e) => log('Recuperar confirmados em Follow up: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 35_000).unref();
/* dono 01/12 ("a quantidade de agendamentos de hoje, com base nas mensagens 'Agendamento confirmado' enviadas hoje"):
   ao subir, uma vez por dia, confere as mensagens da equipe de HOJE com o texto da regra e conta as que ainda não
   viraram agendamento (enviadas antes da regra existir, durante um reinício...). Só conta: não move etapa nem manda nada. */
async function recontarConfirmadosDeHoje(): Promise<void> {
  if (!pool) return;
  const agora = new Date();
  const p = partesBahia(agora);
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = `recontar-confirmados-${dataISO(agora)}`;
  if (await rotinas.feita(nome)) return;
  const regra = (await regrasFunil.config()).agendamentoMensagem;
  if (!regra.ligado || !regra.gatilho?.trim()) return;
  const inicio = bahia(p.ano, p.mes, p.dia, 0);
  const { rows } = await pool.query<{ conversa_id: string; texto: string; em: Date; autor_nome: string | null; unidade: string }>(
    `select m.conversa_id, m.texto, m.em, m.autor_nome, c.unidade from sintonia.mensagens m join sintonia.conversas c on c.id = m.conversa_id
      where c.empresa_id = $1 and m.autor in ('equipe', 'ia') and m.em >= $2 and m.texto ilike $3 order by m.em`,
    [cfg.SINTONIA_EMPRESA_ID, inicio, `%${regra.gatilho.trim().replace(/[%_]/g, '')}%`],
  );
  const contadas = new Set((await repo.eventosEntre(inicio, agora)).filter((e) => e.tipo === 'agendamento_ia' || e.tipo === 'agendamento_equipe' || e.tipo === 'agendamento_mensagem').map((e) => e.conversaId));
  const unidades = unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => ({ id: u.id, nomes: [u.nomeApp, u.nome] }));
  let n = 0;
  for (const r of rows) {
    if (contadas.has(r.conversa_id)) continue;
    const rec = reconhecerAgendamento(r.texto, { gatilho: regra.gatilho, unidades, agora: r.em });
    if (!rec) continue;
    await repo.registrarEvento({ tipo: 'agendamento_mensagem', conversaId: r.conversa_id, unidade: rec.unidade ?? r.unidade, em: r.em, dados: { retroativo: true, ...(r.autor_nome ? { atendente: r.autor_nome } : {}), ...(rec.inicio ? { inicio: rec.inicio.toISOString() } : {}), servico: rec.servico ?? null } });
    contadas.add(r.conversa_id);
    n++;
  }
  await rotinas.marcar(nome, { contados: n });
  log(`Agendamentos confirmados de hoje recontados: ${n} a mais`);
}
/* dono 01/12 ("quem mandou a IA fazer isso?"): a reorganização das 17:17 (Bahia) tirou algumas clientes de Finalizado /
   Agendado / Perdido para Em atendimento; 1 min depois o "não respondeu" pôs em Follow up e programou o follow-up de venda.
   Uma vez só: quem não escreveu depois volta, em silêncio, para a etapa de antes, e o follow-up de venda pendente é cancelado. */
async function desfazerReorganizacaoDe01(): Promise<void> {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'desfazer-reorganizacao-2026-12-01';
  if (await rotinas.feita(nome)) return;
  const ini = new Date('2026-12-01T20:10:00Z');
  const fim = new Date('2026-12-01T20:30:00Z');
  const volta = new Set(['agendada', 'confirmacao', 'compareceu', 'perdida']);
  const evs = (await repo.eventosEntre(ini, fim)).filter((e) => e.tipo === 'etapa_reorganizada' && e.conversaId && volta.has(String(e.dados?.de)) && (e.dados?.para === 'em_conversa' || e.dados?.para === 'sem_resposta'));
  let voltaram = 0;
  let cancelados = 0;
  for (const e of evs) {
    const de = String(e.dados!.de) as import('./domain.js').Etapa;
    const r = await sintonia.comConversa(e.conversaId!, async (c) => {
      if ((c.ultimaMensagemCliente?.getTime() ?? 0) > e.em.getTime()) return 0; // ela escreveu depois: segue o fluxo normal
      const mudou = await funis.moverNoSistema(c, de, { motivo: 'correcao_reorganizacao', por: 'Sintonia (correção)', unidade: c.unidade, silencio: { dados: { pela: 'regra', regra: 'correcao_reorganizacao' } } });
      if (mudou) await repo.salvarConversa(c);
      return mudou ? 1 : 0;
    }).catch(() => 0);
    voltaram += r ?? 0;
    cancelados += await armazemFollowup.cancelar(e.conversaId!, { tipo: 'cadencia', situacoes: ['sem_resposta', 'preco_sem_agendar', 'orcamento'] }, 'correção da reorganização (não devia ter saído de Finalizado/Agendado)').catch(() => 0);
    await repo.cancelarTarefas(e.conversaId!, ['followup_1h', 'followup_1d', 'followup_3d'] as never).catch(() => undefined);
  }
  log('Correção da reorganização de 01/12', { olhadas: evs.length, voltaram, followupsCancelados: cancelados });
  await rotinas.marcar(nome, { olhadas: evs.length, voltaram, cancelados });
}
/* dono 01/12 ("remova a usuária Laís"): desativa o acesso dela uma vez (ela sai na hora; o histórico fica). Só se houver
   exatamente uma pessoa ativa com esse primeiro nome e ela não for a última administradora. */
async function removerLais(): Promise<void> {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'remover-usuaria-lais-2026-12-01';
  if (await rotinas.feita(nome)) return;
  const sem = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const todos = await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID);
  const achadas = todos.filter((u) => u.ativo && sem(u.nome).split(/\s+/)[0] === 'lais');
  if (achadas.length !== 1 || achadas[0]!.papel === 'admin') {
    log('Remover a usuária Laís: não removida', { achadas: achadas.length, admin: achadas[0]?.papel === 'admin' });
    await rotinas.marcar(nome, { achadas: achadas.length, removida: false });
    return;
  }
  const u = achadas[0]!;
  await contas.atualizarUsuario(u.id, { ativo: false });
  await contas.encerrarSessoesDe(u.id);
  log('Remover a usuária Laís: acesso desativado', { usuario: u.id });
  await rotinas.marcar(nome, { removida: true, usuario: u.id });
}
/* ponte-rainha (02/12): diagnóstico único do reenvio de dezembro (só contagens no registro, nada pessoal). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'diagnostico-ponte-rainha-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const { rows } = await pool.query<Record<string, number>>(`
    with ext as (
      select e.conversa_id, min(e.em) as em, min(e.id) as primeiro_id from sintonia.eventos e
       where e.dados->>'origem' = 'espaco-rainha' and e.tipo in ('agendamento_equipe', 'agendamento_mensagem_repetido') group by e.conversa_id
    ), conv as (
      select c.id, c.telefone, c.empresa_id,
             exists (select 1 from sintonia.mensagens m where m.conversa_id = c.id) as tem_mensagem,
             exists (select 1 from sintonia.eventos x where x.conversa_id = c.id and x.id < ext.primeiro_id) as tinha_historia
        from ext join sintonia.conversas c on c.id = ext.conversa_id
    )
    select (select count(*) from sintonia.eventos where dados->>'origem' = 'espaco-rainha')::int as eventos,
           (select count(*) from conv)::int as conversas,
           (select count(*) from conv where tem_mensagem or tinha_historia)::int as ja_existiam,
           (select count(*) from conv where not tem_mensagem and not tinha_historia)::int as criadas_pela_rota,
           (select count(*) from conv where exists (select 1 from sintonia.conversas o where o.empresa_id = conv.empresa_id and o.telefone = conv.telefone and o.id <> conv.id))::int as com_outra_conversa_mesmo_telefone,
           (select count(*) from conv where exists (select 1 from sintonia.conversas o where o.empresa_id = conv.empresa_id and o.id <> conv.id and right(regexp_replace(o.telefone, '\\D', '', 'g'), 8) = right(conv.telefone, 8)))::int as com_outra_conversa_mesmo_final`);
  log('Ponte Espaço Rainha: diagnóstico do reenvio', rows[0]);
  await rotinas.marcar(nome, rows[0] ?? {});
})().catch((e) => log('Ponte Espaço Rainha: diagnóstico falhou', String((e as Error)?.message ?? e).slice(0, 200))), 40_000).unref();
/* limpeza-chips (dono 27/12: "tem muita mensagem… limpasse… Apague"): apaga de vez as conversas dos chips antigos
   (QR Code), para começar janeiro na API oficial. Uma vez só. Fica: agendamentos, vendas, clientes do Trinks, equipe e
   grupos. Só roda com os chips desligados há mais de 1 dia (a cópia diária do banco já tem tudo) e só com contagens no log. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'limpar-conversas-chips-2026-12-27';
  if (await rotinas.feita(nome)) return;
  const canais = conexoes.numeros().map((n) => n.canalId);
  const recente = canais.length
    ? (await pool.query<{ n: number }>(
        `select count(*)::int as n from sintonia.mensagens m join sintonia.conversas c on c.id = m.conversa_id
          where c.empresa_id = $1 and c.canal_id = any($2::text[]) and m.em > now() - interval '24 hours'`,
        [cfg.SINTONIA_EMPRESA_ID, canais],
      )).rows[0]!.n
    : 0;
  if (canais.length !== 3 || recente) return void log('Limpeza dos chips antigos: não rodou (confira)', { chips: canais.length, mensagensUltimas24h: recente });
  log('Limpeza dos chips antigos: começou', { chips: canais.length });
  const r = await limparConversasDosChips({ pool, limpeza: new LimpezaNumeroPostgres(pool), empresaId: cfg.SINTONIA_EMPRESA_ID, canais, corte: new Date() });
  await rotinas.marcar(nome, r);
  await auditoria.registrar({ empresaId: cfg.SINTONIA_EMPRESA_ID, acao: 'apagou as conversas dos chips antigos (pedido do dono)', autorId: null, autorNome: 'Sintonia', papel: null, detalhe: { ...r }, em: new Date() }).catch(() => {});
  log('Limpeza dos chips antigos: pronta', r);
})().catch((e) => log('Limpeza dos chips antigos: parou no meio (continua ao reiniciar)', String((e as Error)?.message ?? e).slice(0, 200))), 90_000).unref();
/* ponte-rainha (dono 02/12): uma vez só, com cópia de segurança antes.
   1) A importação não cria mais conversa: as conversas que ela criou hoje (sem nenhuma mensagem) saem; os agendamentos
      ficam no histórico da cliente (evento sem conversa, com empresa e telefone) e a cliente fica na lista de clientes.
   2) O reenvio das 05:12–05:18 UTC veio sem data de marcação (a ponte mandou a hora de chegada): esses viram
      "importados" (contam só no mês pela data do atendimento, não como marcados hoje). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'limpar-importacao-rainha-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const cli = await pool.connect();
  let removidas = 0;
  let corrigidos = 0;
  const fichas: Array<{ telefone: string; nome: string | null }> = [];
  try {
    await cli.query('begin');
    await cli.query(`create table if not exists sintonia.backup_importacao_rainha (id bigserial primary key, tabela text not null, linha jsonb not null, criado_em timestamptz not null default now())`);
    const cand = (await cli.query<{ id: string; telefone: string; nome: string | null }>(
      `select c.id::text, c.telefone, c.nome from sintonia.conversas c
        where c.empresa_id = $1 and c.criada_em >= '2026-12-02T04:50:00Z'
          and not exists (select 1 from sintonia.mensagens m where m.conversa_id = c.id)
          and exists (select 1 from sintonia.eventos e where e.conversa_id = c.id and e.dados->>'origem' = 'espaco-rainha')`,
      [cfg.SINTONIA_EMPRESA_ID],
    )).rows;
    const ids = cand.map((c) => c.id);
    if (ids.length) {
      await cli.query(`insert into sintonia.backup_importacao_rainha (tabela, linha) select 'conversas', to_jsonb(c) from sintonia.conversas c where c.id = any($1::uuid[])`, [ids]);
      await cli.query(`insert into sintonia.backup_importacao_rainha (tabela, linha) select 'conversa_tags', to_jsonb(t) from sintonia.conversa_tags t where t.conversa_id = any($1::uuid[])`, [ids]);
      await cli.query(`insert into sintonia.backup_importacao_rainha (tabela, linha) select 'eventos', to_jsonb(e) from sintonia.eventos e where e.conversa_id = any($1::uuid[])`, [ids]);
      // Agendamentos: ficam, sem conversa, com empresa, telefone e nome da cliente.
      await cli.query(
        `update sintonia.eventos e set conversa_id = null,
                dados = coalesce(e.dados, '{}'::jsonb) || jsonb_build_object('semConversa', true, 'empresaId', c.empresa_id, 'telefone', c.telefone) || case when c.nome is null then '{}'::jsonb else jsonb_build_object('nome', c.nome) end
           from sintonia.conversas c
          where e.conversa_id = c.id and c.id = any($1::uuid[]) and e.tipo like 'agendamento%'`,
        [ids],
      );
      // O resto (movimentos de etapa da própria importação) sai junto com a conversa.
      await cli.query(`delete from sintonia.eventos where conversa_id = any($1::uuid[])`, [ids]);
      removidas = (await cli.query(`delete from sintonia.conversas where id = any($1::uuid[])`, [ids])).rowCount ?? 0;
      fichas.push(...cand.map((c) => ({ telefone: c.telefone, nome: c.nome })));
    }
    await cli.query(`insert into sintonia.backup_importacao_rainha (tabela, linha) select 'eventos_data', to_jsonb(e) from sintonia.eventos e
                      where e.dados->>'origem' = 'espaco-rainha' and e.tipo = 'agendamento_equipe' and e.em >= '2026-12-02T05:12:00Z' and e.em < '2026-12-02T05:18:00Z'`);
    corrigidos = (await cli.query(
      `update sintonia.eventos set tipo = 'agendamento_importado', em = (dados->>'inicio')::timestamptz, dados = dados || '{"marcadoEmDesconhecido": true}'::jsonb
        where dados->>'origem' = 'espaco-rainha' and tipo = 'agendamento_equipe' and em >= '2026-12-02T05:12:00Z' and em < '2026-12-02T05:18:00Z'
          and dados ? 'inicio' and (dados->>'inicio') ~ '^\\d{4}-\\d{2}-\\d{2}T'`,
    )).rowCount ?? 0;
    await cli.query('commit');
  } catch (e) {
    await cli.query('rollback').catch(() => undefined);
    throw e;
  } finally {
    cli.release();
  }
  // A cliente fica na lista de clientes (ficha), sem conversa.
  let fichasNovas = 0;
  for (const f of fichas) {
    if (await armazemContatos.obter(cfg.SINTONIA_EMPRESA_ID, f.telefone).catch(() => undefined)) continue;
    await armazemContatos.salvar(cfg.SINTONIA_EMPRESA_ID, contatoVazio(f.telefone, f.nome ?? undefined), 'Espaço Rainha (importação)').then(() => fichasNovas++).catch(() => undefined);
  }
  log('Importação do Espaço Rainha: limpeza', { conversasRemovidas: removidas, fichasCriadas: fichasNovas, agendamentosSemDataCorrigidos: corrigidos });
  await rotinas.marcar(nome, { conversasRemovidas: removidas, fichasCriadas: fichasNovas, corrigidos });
})().catch((e) => log('Importação do Espaço Rainha: limpeza falhou', String((e as Error)?.message ?? e).slice(0, 200))), 50_000).unref();
/* dono 02/12: diagnóstico único da base de clientes do Trinks (importar-trinks), só números no registro. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'diagnostico-base-trinks-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const imp = (await pool.query(`select situacao, ultima_completa_em, ultima_sinc_em, inicial_em, manter_sincronizado, resumo, progresso from sintonia.trinks_importacao where empresa_id = $1`, [cfg.SINTONIA_EMPRESA_ID])).rows[0] ?? null;
  const porUnidade = (await pool.query(
    `select c.unidade, count(*)::int as clientes, count(*) filter (where c.telefone is null or c.telefone = '')::int as sem_telefone,
            (select count(*)::int from sintonia.trinks_visitas v where v.empresa_id = $1 and v.unidade = c.unidade) as visitas,
            (select count(distinct v.cliente_id)::int from sintonia.trinks_visitas v where v.empresa_id = $1 and v.unidade = c.unidade) as clientes_com_visita
       from sintonia.trinks_clientes c where c.empresa_id = $1 group by c.unidade order by c.unidade`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows;
  const juntas = (await pool.query(
    `select count(*)::int as n from (select telefone from sintonia.trinks_clientes where empresa_id = $1 and telefone is not null and telefone <> '' group by telefone having count(distinct unidade) > 1) x`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows[0]?.n ?? 0;
  log('Base do Trinks: importação', { situacao: imp?.situacao ?? null, ultimaCompleta: imp?.ultima_completa_em ?? null, ultimaSinc: imp?.ultima_sinc_em ?? null, inicial: imp?.inicial_em ?? null, manterSincronizado: imp?.manter_sincronizado ?? null });
  log('Base do Trinks: resumo gravado', JSON.stringify(imp?.resumo ?? null).slice(0, 1500));
  log('Base do Trinks: progresso', JSON.stringify(imp?.progresso ?? null).slice(0, 800));
  log('Base do Trinks: por unidade', { porUnidade, telefonesNasDuasUnidades: juntas });
  await rotinas.marcar(nome, { feito: true });
})().catch((e) => log('Base do Trinks: diagnóstico falhou', String((e as Error)?.message ?? e).slice(0, 200))), 55_000).unref();
/* dono 02/12 ("amanhã vou reconectar os dois WhatsApp que caíram"): conferência única de cada chip (unidade, aviso de
   mensagens/webhook, estado) e da fila de entrada, só números e nomes de chip no registro. Conserta o webhook se for da Sintonia. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'conferencia-chips-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const admin = (() => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave) : undefined;
  })();
  const resumo = whatsappSaude.resumo();
  const linhas: Array<Record<string, unknown>> = [];
  for (const n of conexoes.numeros()) {
    const s = resumo.canais.find((c) => c.id === n.canalId);
    let webhook: string = 'não conferido';
    if (admin && n.canalId.startsWith('sintonia-')) {
      webhook = await admin.conferirWebhook(n.canalId, conexoes.get('webhookToken') ?? '').then((w) => (w.estado === 'outro_sistema' ? `outro sistema (${w.host})` : w.estado)).catch((e) => `erro: ${String((e as Error)?.message ?? e).slice(0, 80)}`);
    }
    linhas.push({ chip: n.nome ?? n.canalId, unidade: n.unidade || '(sem unidade)', amarrado: n.amarrado !== false, estado: s?.estado ?? 'sem saúde', precisaQr: s?.precisaParear ?? false, motivo: s?.motivo ?? null, webhook });
  }
  const fila = (await pool.query<{ status: string; n: number }>(`select status, count(*)::int as n from sintonia.entrada where status in ('pendente', 'processando', 'falhou') and criada_em >= now() - interval '7 days' group by status`)).rows;
  log('Conferência dos chips', linhas);
  log('Fila de entrada (7 dias)', fila);
  await rotinas.marcar(nome, { chips: linhas.length });
})().catch((e) => log('Conferência dos chips: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 60_000).unref();
/** dono 02/12: vendido de verdade pelas comandas pagas (evento venda_externa, com ou sem conversa), por dia e unidade. */
async function vendasReaisDoPeriodo(ini: Date, fim: Date, us?: string[]): Promise<import('./comercial/calculo.js').VendasReais | null> {
  if (!pool) return null;
  const { rows } = await pool.query<{ unidade: string; dia: string; valor: string; clientes: number; comandas: number; primeira: Date }>(
    `with v as (
       select coalesce(nullif(e.dados->>'unidade', ''), nullif(e.unidade, ''), c.unidade, '') as unidade,
              coalesce(c.telefone, e.dados->>'telefone', e.id::text) as cliente,
              to_char(e.em at time zone 'America/Bahia', 'YYYY-MM-DD') as dia,
              coalesce((e.dados->>'total')::numeric, 0) as total, e.em
         from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
        where (c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1))
          and e.tipo = 'venda_externa' and e.em >= $2 and e.em < $3
     )
     select unidade, dia, sum(total)::text as valor, count(distinct cliente)::int as clientes, count(*)::int as comandas, min(em) as primeira
       from v group by unidade, dia`,
    [cfg.SINTONIA_EMPRESA_ID, ini, fim],
  );
  const dentro = rows.filter((r) => !us || us.includes(r.unidade));
  const nomes = new Map(unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => [u.id, u.nomeApp]));
  const hojeStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const porDiaM = new Map<string, { dia: string; valor: number; comparecimentos: number }>();
  const porUnM = new Map<string, { unidade: string; nome: string; valor: number; comparecimentos: number; hoje: number }>();
  let valor = 0, comp = 0, comandas = 0, primeira: Date | null = null;
  const hoje = { valor: 0, comparecimentos: 0 };
  for (const r of dentro) {
    const v = Number(r.valor) || 0;
    valor += v; comp += r.clientes; comandas += r.comandas;
    if (!primeira || r.primeira < primeira) primeira = r.primeira;
    const d = porDiaM.get(r.dia) ?? { dia: r.dia, valor: 0, comparecimentos: 0 };
    d.valor = r2(d.valor + v); d.comparecimentos += r.clientes; porDiaM.set(r.dia, d);
    const u = porUnM.get(r.unidade) ?? { unidade: r.unidade, nome: nomes.get(r.unidade) ?? (r.unidade || 'Sem unidade'), valor: 0, comparecimentos: 0, hoje: 0 };
    u.valor = r2(u.valor + v); u.comparecimentos += r.clientes; if (r.dia === hojeStr) u.hoje = r2(u.hoje + v); porUnM.set(r.unidade, u);
    if (r.dia === hojeStr) { hoje.valor = r2(hoje.valor + v); hoje.comparecimentos += r.clientes; }
  }
  return { valor: r2(valor), comparecimentos: comp, comandas, hoje, porUnidade: [...porUnM.values()].sort((a, b) => b.valor - a.valor), porDia: [...porDiaM.values()].sort((a, b) => a.dia.localeCompare(b.dia)), desde: primeira ? primeira.toISOString() : null };
}
/** dono 02/12: um agendamento = uma cliente num dia, pela data do ATENDIMENTO no período, em qualquer situação. */
async function contarAgendamentosDoMes(ini: Date, fim: Date, us?: string[], o: { porMarcacao?: boolean; todasSituacoes?: boolean } = {}): Promise<{ total: number; validos?: number; porUnidade: Array<{ unidade: string; nome: string; total: number }>; porStatus: Record<string, number>; cancelados: number; faltas: number }> {
  /* dono 02/12: um agendamento = uma cliente num dia (cliente + dia do atendimento), pela data do ATENDIMENTO no mês,
     em qualquer situação. Vários serviços da mesma cliente no mesmo dia contam 1 (vale a melhor situação do dia).
     Cancelados e faltas aparecem à parte e não somam. */
  if (!pool) return { total: 0, porUnidade: [], porStatus: {}, cancelados: 0, faltas: 0 };
  const { rows } = await pool.query<{ unidade: string; status: string; n: number }>(
    `with ag as (
       select coalesce(nullif(e.dados->>'unidade', ''), e.unidade, c.unidade) as unidade,
              coalesce(c.telefone, e.dados->>'telefone', 'cli:' || (e.dados->>'idCliente'), e.conversa_id::text, e.id::text) as cliente,
              ((e.dados->>'inicio')::timestamptz at time zone 'America/Bahia')::date as dia,
              e.conversa_id, (e.dados->>'inicio')::timestamptz as inicio, e.em,
              coalesce(e.dados->>'status', '') as status
         from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
        where (c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1))
          and e.tipo in ('agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_sistema', 'agendamento_importado')
          and e.dados ? 'inicio' and (e.dados->>'inicio') ~ '^\\d{4}-\\d{2}-\\d{2}T'
          and ${o.porMarcacao
            /* dono 02/12 ("meta: todos marcados no mês"): pelo dia em que foi MARCADO (Sintonia e recepção); os importados
               (sem data de marcação, gravados com a data do atendimento) não contam. */
            ? `e.em >= $2 and e.em < $3 and e.tipo <> 'agendamento_importado'`
            : `(e.dados->>'inicio')::timestamptz >= $2 and (e.dados->>'inicio')::timestamptz < $3`}
     ), sit as (
       select unidade, cliente, dia,
              case when status in ('cancelado', 'faltou', 'finalizado', 'confirmado') then status
                   when ag.conversa_id is not null and exists (select 1 from sintonia.eventos x where x.conversa_id = ag.conversa_id and x.tipo in ('ia_acao', 'serena_acao')
                          and x.dados->>'acao' in ('cancelou', 'remarcou') and x.em >= ag.em
                          and left(x.dados->>'inicio', 16) = to_char(ag.inicio at time zone 'America/Bahia', 'YYYY-MM-DD"T"HH24:MI')) then 'cancelado'
                   when ag.inicio <= now() then 'passou'
                   else 'agendado' end as status
         from ag
     ), dia as (
       /* dono 02/12 ("cliente único"): marcados no mês contam 1 por cliente no mês; pela data do atendimento, 1 por cliente e dia. */
       select distinct on (cliente${o.porMarcacao ? '' : ', dia'}) unidade, status from sit
        order by cliente${o.porMarcacao ? '' : ', dia'}, case status when 'finalizado' then 1 when 'confirmado' then 2 when 'agendado' then 3 when 'passou' then 4 when 'faltou' then 5 else 6 end
     )
     select unidade, status, count(*)::int as n from dia group by unidade, status`,
    [cfg.SINTONIA_EMPRESA_ID, ini, fim],
  );
  const nomes = new Map(unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => [u.id, u.nomeApp]));
  const dentro = rows.filter((r) => !us || us.includes(r.unidade));
  const conta = (f: (r: { unidade: string; status: string }) => boolean) => dentro.filter(f).reduce((s2, r) => s2 + r.n, 0);
  const valido = (r: { status: string }) => r.status !== 'cancelado' && r.status !== 'faltou';
  const porStatus: Record<string, number> = {};
  for (const r of dentro) porStatus[r.status] = (porStatus[r.status] ?? 0) + r.n;
  const unidadesVistas = [...new Set(dentro.map((r) => r.unidade))];
  // dono 02/12 ("os agendamentos que tem no mês, ... acho que tem 899"): com todasSituacoes, o total conta todas as situações
  // (como o Espaço Rainha mostra); `validos` fica sem cancelados e faltas.
  const entra = (r: { status: string }) => o.todasSituacoes || valido(r);
  const porUnidade = unidadesVistas.map((u) => ({ unidade: u, nome: nomes.get(u) ?? u, total: conta((r) => r.unidade === u && entra(r)) }));
  return { total: conta(entra), validos: conta(valido), porUnidade, porStatus, cancelados: porStatus.cancelado ?? 0, faltas: porStatus.faltou ?? 0 };
}
/* dono 02/12 (pela ponte do Espaço Rainha): organiza cada lead na etapa certa pelos agendamentos reais, por unidade:
   horário pela frente → Agendado (da unidade); último dia atendido (finalizado) → Finalizado; último dia com falta ou
   cancelamento e nada pela frente → Reagendar. Sem agendamento, ou sem situação conhecida, fica onde está. Em silêncio
   (nada é enviado), sem mexer em quem a equipe moveu à mão nas últimas 12 h. Backup antes; só números no registro.
   Também registra a contagem de dezembro (cliente + dia, por unidade e situação). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'organizar-pipeline-agendamentos-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const tz = 'America/Bahia';
  const dez = await contarAgendamentosDoMes(new Date('2026-12-01T03:00:00Z'), new Date('2027-01-01T03:00:00Z'));
  log('Agendamentos de dezembro (cliente + dia)', { total: dez.total, porUnidade: dez.porUnidade.map((u) => ({ unidade: u.unidade, total: u.total })), porStatus: dez.porStatus, cancelados: dez.cancelados, faltas: dez.faltas });
  const { rows } = await pool.query<{ conversa_id: string; unidade: string | null; inicio: Date; dia: string; st: string }>(
    `with ag as (
       select e.conversa_id, coalesce(nullif(e.dados->>'unidade', ''), e.unidade, c.unidade) as unidade,
              (e.dados->>'inicio')::timestamptz as inicio, e.em, coalesce(e.dados->>'status', '') as status
         from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
        where c.empresa_id = $1 and c.arquivada_em is null
          and e.tipo in ('agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_sistema', 'agendamento_importado')
          and e.dados ? 'inicio' and (e.dados->>'inicio') ~ '^\\d{4}-\\d{2}-\\d{2}T'
     )
     select conversa_id::text, unidade, inicio, to_char(inicio at time zone '${tz}', 'YYYY-MM-DD') as dia,
            case when status in ('cancelado', 'faltou', 'finalizado', 'confirmado') then status
                 when exists (select 1 from sintonia.eventos x where x.conversa_id = ag.conversa_id and x.tipo in ('ia_acao', 'serena_acao')
                        and x.dados->>'acao' in ('cancelou', 'remarcou') and x.em >= ag.em
                        and left(x.dados->>'inicio', 16) = to_char(ag.inicio at time zone '${tz}', 'YYYY-MM-DD"T"HH24:MI')) then 'cancelado'
                 else '' end as st
       from ag`,
    [cfg.SINTONIA_EMPRESA_ID],
  );
  const agora = Date.now();
  const prio = (s: string) => ({ finalizado: 1, confirmado: 2, agendado: 3, '': 4, faltou: 5, cancelado: 6 } as Record<string, number>)[s] ?? 4;
  const porConversa = new Map<string, typeof rows>();
  for (const r of rows) porConversa.set(r.conversa_id, [...(porConversa.get(r.conversa_id) ?? []), r]);
  const alvo = new Map<string, { etapa: import('./domain.js').Etapa; unidade: string | null; regra: string }>();
  for (const [id, ags] of porConversa) {
    const futuros = ags.filter((a) => a.inicio.getTime() > agora && a.st !== 'cancelado' && a.st !== 'faltou').sort((a, b) => a.inicio.getTime() - b.inicio.getTime());
    if (futuros.length) { alvo.set(id, { etapa: 'agendada', unidade: futuros[0]!.unidade, regra: 'horario_futuro' }); continue; }
    const passados = ags.filter((a) => a.inicio.getTime() <= agora);
    if (!passados.length) continue;
    const ultimoDia = passados.reduce((m, a) => (a.dia > m ? a.dia : m), '');
    const doDia = passados.filter((a) => a.dia === ultimoDia).sort((a, b) => prio(a.st) - prio(b.st))[0]!;
    if (doDia.st === 'finalizado') alvo.set(id, { etapa: 'compareceu', unidade: doDia.unidade, regra: 'status_finalizado' });
    else if (doDia.st === 'faltou' || doDia.st === 'cancelado') alvo.set(id, { etapa: 'reagendar', unidade: doDia.unidade, regra: `status_${doDia.st}` });
  }
  const ids = [...porConversa.keys()];
  const contar = async () => (await pool!.query<{ etapa: string; unidade: string | null; n: number }>(
    `select coalesce(t.nome, c.etapa) as etapa, coalesce(t.unidade, c.unidade) as unidade, count(*)::int as n
       from sintonia.conversas c
       left join lateral (select t.nome, t.unidade from sintonia.conversa_tags ct join sintonia.tags t on t.id = ct.tag_id
                           where ct.conversa_id = c.id and t.chave_sistema is not null limit 1) t on true
      where c.id = any($1::uuid[]) group by 1, 2 order by 1, 2`,
    [ids],
  )).rows;
  const antes = await contar();
  // Quem a equipe moveu à mão nas últimas 12 h fica como está.
  const manuais = new Set((await pool.query<{ id: string }>(
    `select distinct conversa_id::text as id from sintonia.eventos where conversa_id = any($1::uuid[]) and tipo = 'etapa_mudou' and dados->>'motivo' = 'manual' and em >= now() - interval '12 hours'`,
    [[...alvo.keys()]],
  )).rows.map((r) => r.id));
  await pool.query(`create table if not exists sintonia.backup_pipeline_agendamentos (id bigserial primary key, conversa_id uuid not null, etapa text, tags jsonb, criado_em timestamptz not null default now())`);
  await pool.query(
    `insert into sintonia.backup_pipeline_agendamentos (conversa_id, etapa, tags)
     select c.id, c.etapa, (select jsonb_agg(jsonb_build_object('tag', ct.tag_id, 'funil', ct.funil_id)) from sintonia.conversa_tags ct where ct.conversa_id = c.id)
       from sintonia.conversas c where c.id = any($1::uuid[])`,
    [[...alvo.keys()]],
  );
  const movidos: Record<string, number> = {};
  let ficaram = 0;
  let pulados = 0;
  for (const [id, a] of alvo) {
    if (manuais.has(id)) { pulados++; continue; }
    const r = await sintonia.comConversa(id, async (c) => {
      if (c.empresaId !== cfg.SINTONIA_EMPRESA_ID || c.arquivadaEm) return 0;
      if (a.etapa === 'agendada' && c.etapa === 'confirmacao') return 0; // já está em Confirmação (depois de Agendado)
      if (a.etapa === 'compareceu' && c.etapa === 'compareceu') return 0;
      if (a.etapa === 'reagendar' && (c.etapa === 'reagendar' || c.etapa === 'perdida')) return 0;
      const mudou = await funis.moverNoSistema(c, a.etapa, { motivo: 'agendamento_externo', por: 'Sintonia (agenda)', ...(a.unidade ? { unidade: a.unidade } : {}), silencio: { dados: { pela: 'regra', regra: a.regra } } });
      if (mudou) await repo.salvarConversa(c);
      return mudou ? 1 : 0;
    }).catch(() => 0);
    if (r) movidos[`${a.etapa}:${a.unidade ?? '-'}`] = (movidos[`${a.etapa}:${a.unidade ?? '-'}`] ?? 0) + 1;
    else ficaram++;
  }
  const depois = await contar();
  log('Pipeline pelos agendamentos: antes', { leadsComAgendamento: ids.length, porEtapa: antes });
  log('Pipeline pelos agendamentos: movidos', { comAlvo: alvo.size, movidos, jaCertosOuMantidos: ficaram, movidosAMaoUltimas12h: pulados });
  log('Pipeline pelos agendamentos: depois', { porEtapa: depois });
  await rotinas.marcar(nome, { leads: ids.length, comAlvo: alvo.size, movidos: Object.values(movidos).reduce((x, y) => x + y, 0) });
})().catch((e) => log('Pipeline pelos agendamentos: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 180_000).unref();
/* dono 02/12 (pela ponte): meta financeira de dezembro = R$ 600 mil, as duas lojas juntas. Grava uma vez na meta de
   valor da equipe (Comercial › Metas e comissão); a gestão pode mudar depois na tela. A meta de agendamentos fica como está. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'meta-valor-600mil-2026-12';
  if (await rotinas.feita(nome)) return;
  const atual = (await armazemComercialBase.ler(cfg.SINTONIA_EMPRESA_ID)).cfg; // só a meta; preços não passam pelo cadastro
  const antes = atual.metas.equipe.valor ?? null;
  await armazemComercialBase.salvar(cfg.SINTONIA_EMPRESA_ID, { ...atual, metas: { ...atual.metas, equipe: { ...atual.metas.equipe, valor: 600_000 } } }, 'Sintonia (pedido do dono)');
  log('Meta de valor do mês gravada', { antes, agora: 600_000 });
  await rotinas.marcar(nome, { antes, agora: 600_000 });
})().catch((e) => log('Meta de valor: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 50_000).unref();
/* dono 02/12: fotos das atendentes copiadas do Espaço Rainha (pasta /fotos-rainha, só leitura). Uma vez: casa pelo nome
   (arquivo "nome-sobrenome-....jpg" com a pessoa ativa de mesmo primeiro nome; com mais de uma, pelo segundo nome também),
   grava só em quem está sem foto. No registro: primeiro nome e o que aconteceu. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'fotos-atendentes-rainha-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const { readdir, readFile } = await import('node:fs/promises');
  const pasta = '/fotos-rainha';
  const arquivos = (await readdir(pasta).catch(() => [] as string[])).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  if (!arquivos.length) { log('Fotos das atendentes: pasta vazia ou sem acesso'); return; }
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const ativos = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => u.ativo);
  const resultado: Array<{ arquivo: string; pessoa: string | null; resultado: string }> = [];
  for (const arq of arquivos) {
    const partes = sem(arq.replace(/\.[a-z]+$/i, '')).split(/[-_\s]+/).filter(Boolean);
    let achadas = ativos.filter((u) => sem(u.nome).split(/\s+/)[0] === partes[0]);
    if (achadas.length > 1 && partes[1]) achadas = achadas.filter((u) => sem(u.nome).split(/\s+/).includes(partes[1]!));
    const primeiro = partes[0] ?? arq;
    if (achadas.length !== 1) { resultado.push({ arquivo: primeiro, pessoa: null, resultado: achadas.length ? 'mais de uma pessoa com esse nome' : 'ninguém ativo com esse nome' }); continue; }
    const u = achadas[0]!;
    const quem = u.nome.split(/\s+/)[0] ?? '';
    if (await contas.fotoDe(u.id)) { resultado.push({ arquivo: primeiro, pessoa: quem, resultado: 'já tinha foto (mantida)' }); continue; }
    const conteudo = await readFile(`${pasta}/${arq}`).catch(() => null);
    const tipo = /\.png$/i.test(arq) ? 'image/png' : /\.webp$/i.test(arq) ? 'image/webp' : 'image/jpeg';
    if (!conteudo || conteudo.length > 1024 * 1024 || !assinaturaDeImagem(conteudo, tipo)) { resultado.push({ arquivo: primeiro, pessoa: quem, resultado: !conteudo ? 'não deu para ler' : conteudo.length > 1024 * 1024 ? 'foto grande demais' : 'não é imagem válida' }); continue; }
    await contas.salvarFotoDe(u.id, { conteudo, tipo }, new Date());
    resultado.push({ arquivo: primeiro, pessoa: quem, resultado: `foto gravada (${Math.round(conteudo.length / 1024)} KB)` });
  }
  log('Fotos das atendentes (Espaço Rainha)', resultado);
  await rotinas.marcar(nome, { arquivos: arquivos.length, gravadas: resultado.filter((r) => r.resultado.startsWith('foto gravada')).length });
})().catch((e) => log('Fotos das atendentes: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 40_000).unref();
/* dono 02/12 (sessão da base do Trinks): uma importação completa para as visitas antigas ganharem serviço, profissional e
   valor (migração 819). Começa uma vez; segue a cota do segundo plano (espera sozinha quando acaba). A cada 30 min
   registra o andamento e as visitas com detalhe por unidade (só números) até terminar. */
const rotinaImportTrinks = 'importacao-trinks-detalhe-2026-12-02';
const relatorioImportTrinks = async (): Promise<boolean> => {
  if (!pool) return true;
  const st = await importadorTrinks.estado();
  const porUnidade = (await pool.query(
    `select unidade, count(*)::int as visitas, count(servico)::int as com_servico, count(profissional)::int as com_profissional, count(valor)::int as com_valor
       from sintonia.trinks_visitas where empresa_id = $1 group by unidade order by unidade`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows;
  const uso = trinks.estadoLimite().uso;
  const p = st.progresso as { atual?: number; passos?: unknown[]; pagina?: number } | null;
  const terminou = st.situacao !== 'rodando' && Boolean(st.resumo?.terminadaEm);
  log('Importação completa do Trinks (detalhe): andamento', {
    situacao: st.situacao, passo: p ? `${(p.atual ?? 0) + 1}/${p.passos?.length ?? 0}` : null, pagina: p?.pagina ?? null,
    lidos: st.resumo?.lidos ?? null, visitasNovas: st.resumo?.visitas ?? null, terminadaEm: st.resumo?.terminadaEm ?? null,
    porUnidade, chamadasTrinksNoMes: uso.mes, hoje: uso.hoje, cotaMes: uso.cotaMes, fundoPorDia: uso.fundoPorDia,
  });
  return terminou;
};
/* A rodada diária em andamento (se houver) termina primeiro; depois começa a completa (uma vez). Confere a cada 10 min. */
const rotinaCompleta = `${rotinaImportTrinks}-completa`;
const passoImportTrinks = async (rotinas: RotinasUnicasPostgres): Promise<boolean> => {
  if (!(await rotinas.feita(rotinaCompleta))) {
    const st = await importadorTrinks.estado();
    if (st.situacao === 'rodando') return false; // a diária ainda está andando (ou esperando cota)
    const antes = trinks.estadoLimite().uso.mes;
    const novo = await importadorTrinks.importar('Sintonia (pedido do dono: histórico detalhado)').catch(() => null);
    if (!novo) return false;
    log('Importação completa do Trinks: começou', { tipo: novo.resumo?.tipo ?? null, chamadasAntes: antes });
    await rotinas.marcar(rotinaCompleta, { chamadasAntes: antes, iniciadaEm: novo.resumo?.iniciadaEm ?? null });
  }
  await relatorioImportTrinks();
  const st = await importadorTrinks.estado();
  return st.situacao !== 'rodando' && st.resumo?.tipo === 'completa' && Boolean(st.resumo?.terminadaEm);
};
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const fim = `${rotinaImportTrinks}-relatorio-completa`;
  if (await rotinas.feita(fim)) return;
  let ultimoRelatorio = 0;
  const t = setInterval(() => void (async () => {
    if (Date.now() - ultimoRelatorio < 29 * 60_000 && (await rotinas.feita(rotinaCompleta))) return;
    ultimoRelatorio = Date.now();
    if (await passoImportTrinks(rotinas)) { clearInterval(t); await rotinas.marcar(fim, { ok: true }); log('Importação completa do Trinks: terminou'); }
  })().catch(() => undefined), 10 * 60_000);
  t.unref();
})().catch((e) => log('Importação completa do Trinks: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 150_000).unref();
/* dono 02/12: endereço do gasto da Meta no BI (n8n) já preenchido em Conexões › Anúncios (sem segredo); a chave do BI
   a gestão cola na tela. Só se estiver vazio. */
setTimeout(() => void (async () => {
  if (conexoes.get('metaGastoUrl')) return;
  await conexoes.salvar({ metaGastoUrl: 'https://n8nimperio.tech/webhook/sintonia-meta-gasto' }, 'Sintonia (pedido do dono)');
  log('Gasto da Meta pelo BI: endereço preenchido (falta a chave em Conexões › Anúncios)');
})().catch((e) => log('Gasto da Meta pelo BI: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 45_000).unref();
/* dono 02/12 ("pq ela não agendou?"): leitura única do motivo das passagens para a equipe de hoje 12:20–12:45 UTC,
   sem dados pessoais (e-mail e números longos tirados). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'diagnostico-passagem-catiane-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const limpar = (t: unknown) => String(t ?? '').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]').replace(/\d{6,}/g, '[num]').slice(0, 600);
  const { rows } = await pool.query<{ em: Date; motivo: string; unidade: string }>(
    `select e.em, e.dados->>'motivo' as motivo, coalesce(e.unidade, '') as unidade from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
      where c.empresa_id = $1 and e.tipo = 'passou_para_humano' and e.em between '2026-12-02T12:20:00Z' and '2026-12-02T12:45:00Z' order by e.em`,
    [cfg.SINTONIA_EMPRESA_ID],
  );
  log('Passagens para a equipe 12:20–12:45 UTC', rows.map((r) => ({ em: r.em.toISOString(), unidade: r.unidade, motivo: limpar(r.motivo) })));
  log('Trinks agora', { limitado: trinks.limitado(), mensagem: trinks.estadoLimite().mensagem, uso: trinks.estadoLimite().uso.hoje });
  await rotinas.marcar(nome, { n: rows.length });
})().catch((e) => log('Diagnóstico da passagem: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12 ("corrija, verifique"): por que o cadastro da cliente nova das 12:33 UTC pode ter sido recusado. Usa o
   e-mail do próprio motivo da passagem e o telefone da conversa (nada no código); no registro só contagens. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'diagnostico-cadastro-recusado-2026-12-02b';
  if (await rotinas.feita(nome)) return;
  const ev = (await pool.query<{ motivo: string; telefone: string; unidade: string }>(
    `select e.dados->>'motivo' as motivo, c.telefone, c.unidade from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
      where c.empresa_id = $1 and e.tipo = 'passou_para_humano' and e.em between '2026-12-02T12:33:00Z' and '2026-12-02T12:34:00Z' limit 1`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows[0];
  if (!ev) { log('Cadastro recusado: passagem não achada'); await rotinas.marcar(nome, { achou: false }); return; }
  const email = (ev.motivo.match(/[\w.+-]+@[\w-]+\.[\w.]+/) ?? [])[0]?.toLowerCase() ?? null;
  const q = async (sql: string, p: unknown[]) => (await pool!.query<{ n: number }>(sql, p)).rows[0]?.n ?? 0;
  const r = {
    unidadeDaConversa: ev.unidade,
    telefoneNaBaseTrinks: await q(`select count(*)::int as n from sintonia.trinks_clientes where empresa_id = $1 and telefone = $2`, [cfg.SINTONIA_EMPRESA_ID, ev.telefone]),
    telefoneNaBaseTrinksPorUnidade: (await pool.query(`select unidade, count(*)::int as n from sintonia.trinks_clientes where empresa_id = $1 and telefone = $2 group by unidade`, [cfg.SINTONIA_EMPRESA_ID, ev.telefone])).rows,
    emailEmOutraFicha: email ? await q(`select count(*)::int as n from sintonia.contatos where empresa_id = $1 and lower(email) = $2 and telefone <> $3`, [cfg.SINTONIA_EMPRESA_ID, email, ev.telefone]) : null,
    emailNaFichaDela: email ? await q(`select count(*)::int as n from sintonia.contatos where empresa_id = $1 and lower(email) = $2 and telefone = $3`, [cfg.SINTONIA_EMPRESA_ID, email, ev.telefone]) : null,
    agendamentosDela: await q(`select count(*)::int as n from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id where c.empresa_id = $1 and c.telefone = $2 and e.tipo like 'agendamento%'`, [cfg.SINTONIA_EMPRESA_ID, ev.telefone]),
  };
  const quais = (await pool.query(`select e.tipo, e.em, e.dados->>'inicio' as inicio, e.dados->>'origem' as origem, e.dados->>'por' as por, coalesce(e.dados->>'trinksId', e.dados->>'agendamentoId', '') <> '' as tem_id
      from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id where c.empresa_id = $1 and c.telefone = $2 and (e.tipo like 'agendamento%' or e.tipo in ('etapa_mudou', 'etapa_reorganizada')) order by e.em`, [cfg.SINTONIA_EMPRESA_ID, ev.telefone])).rows;
  log('Cadastro recusado: agendamentos e etapas dela', quais);
  log('Cadastro recusado (12:33 UTC): conferência', r);
  await rotinas.marcar(nome, { feito: true });
})().catch((e) => log('Cadastro recusado: conferência falhou', String((e as Error)?.message ?? e).slice(0, 200))), 35_000).unref();
/* dono 02/12 ("corrija na memória que a Ultra Liss não é 199,90"): uma vez. O que a Serena aprendeu com esse valor deixa
   de valer (aprendizado desfeito/recusado, com cópia); onde mais o 199,90 aparece fica no registro para conferir. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'corrigir-ultra-liss-199-2026-12-02b';
  if (await rotinas.feita(nome)) return;
  const E = cfg.SINTONIA_EMPRESA_ID;
  const R = `199[,.]9`;
  const n = async (sql: string, p: unknown[] = [E]) => (await pool!.query<{ n: number }>(sql, p).catch(() => ({ rows: [{ n: -1 }] }))).rows[0]?.n ?? 0;
  await pool.query(`create table if not exists sintonia.backup_ultra_liss (id bigserial primary key, tabela text not null, linha jsonb not null, criado_em timestamptz not null default now())`);
  await pool.query(`insert into sintonia.backup_ultra_liss (tabela, linha) select 'aprender_itens', to_jsonb(a) from sintonia.aprender_itens a
      where a.empresa_id = $1 and a.situacao in ('aplicado', 'pendente') and concat_ws(' ', a.titulo, a.texto, a.pergunta, a.resposta) ~ '${R}'`, [E]);
  const desfeitos = (await pool.query(`update sintonia.aprender_itens set situacao = case when situacao = 'aplicado' then 'desfeito' else 'recusado' end
      where empresa_id = $1 and situacao in ('aplicado', 'pendente') and concat_ws(' ', titulo, texto, pergunta, resposta) ~ '${R}'`, [E])).rowCount ?? 0;
  await pool.query(`insert into sintonia.backup_ultra_liss (tabela, linha) select 'agentes_ia_aprendizados', to_jsonb(x) from sintonia.agentes_ia_aprendizados x
      where x.situacao <> 'recusado' and x.texto ~ '${R}'`);
  const recusados = (await pool.query(`update sintonia.agentes_ia_aprendizados set situacao = 'recusado' where situacao <> 'recusado' and texto ~ '${R}'`).catch(() => ({ rowCount: 0 }))).rowCount ?? 0;
  const onde = {
    aprendizadosDesfeitos: desfeitos,
    aprendizadosDosAgentesRecusados: recusados,
    baseSecoes: (await pool.query(`select chave, substring(conteudo from '.{0,60}${R}.{0,20}') as trecho from sintonia.base_secoes where empresa_id = $1 and conteudo ~ '${R}'`, [E]).catch(() => ({ rows: [] }))).rows,
    baseFaq: await n(`select count(*)::int as n from sintonia.base_faq where empresa_id = $1 and concat_ws(' ', pergunta, resposta) ~ '${R}'`),
    conhecimentoDosAgentes: await n(`select count(*)::int as n from sintonia.agentes_ia_conhecimento where conteudo ~ '${R}'`, []),
    configDosAgentes: await n(`select count(*)::int as n from sintonia.agentes_ia where config::text ~ '${R}'`, []),
    jeitoAtender: await n(`select count(*)::int as n from sintonia.jeito_atender where config::text ~ '${R}'`, []),
    produtos: (await pool.query(`select nome, preco from sintonia.produtos where empresa_id = $1 and preco::text ~ '^199\\.9'`, [E]).catch(() => ({ rows: [] }))).rows,
  };
  log('Ultra Liss 199,90: onde aparecia', onde);
  const ultra = (await pool.query<{ chave: string; conteudo: string }>(`select chave, conteudo from sintonia.base_secoes where empresa_id = $1 and conteudo ~* 'ultra'`, [E]).catch(() => ({ rows: [] }))).rows
    .flatMap((r) => r.conteudo.split('\n').filter((l) => /ultra/i.test(l)).map((l) => `${r.chave}: ${l.trim().slice(0, 160)}`));
  log('Ultra Liss na base', ultra);
  await rotinas.marcar(nome, { desfeitos, recusados });
})().catch((e) => log('Ultra Liss 199,90: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 40_000).unref();
/* dono 02/12 ("cliente: tempo ideal é 90 dias de retorno, coloque isso na memória"): uma vez, uma pergunta frequente na
   base da Serena; e o que a base já dizia sobre retorno fica no registro (para não haver dois prazos). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'base-retorno-90-dias-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const E = cfg.SINTONIA_EMPRESA_ID;
  const antes = (await pool.query<{ chave: string; conteudo: string }>(`select chave, conteudo from sintonia.base_secoes where empresa_id = $1 and conteudo ~* 'retorno|manuten|retoque|voltar'`, [E])).rows
    .flatMap((r) => r.conteudo.split('\n').filter((l) => /(retorno|manuten|retoque|voltar)/i.test(l) && /(dia|semana|m[eê]s)/i.test(l)).map((l) => `${r.chave}: ${l.trim().slice(0, 200)}`));
  const faqs = (await pool.query<{ pergunta: string; resposta: string }>(`select pergunta, resposta from sintonia.base_faq where empresa_id = $1 and concat_ws(' ', pergunta, resposta) ~* 'retorno|manuten|retoque|voltar'`, [E])).rows
    .map((f) => `${f.pergunta.slice(0, 100)} → ${f.resposta.slice(0, 160)}`);
  log('Retorno na base (antes)', { secoes: antes, faqs });
  const ja = faqs.some((f) => /90 dias/.test(f));
  if (!ja) {
    const ordem = (await pool.query<{ n: number }>(`select coalesce(max(ordem), 0)::int + 1 as n from sintonia.base_faq where empresa_id = $1`, [E])).rows[0]?.n ?? 0;
    await pool.query(
      `insert into sintonia.base_faq (id, empresa_id, pergunta, resposta, ordem, criada_em, atualizada_em, atualizada_por) values ($1, $2, $3, $4, $5, now(), now(), $6)`,
      [randomUUID(), E, 'Depois do alisamento, quando devo voltar (retorno / retoque)?', 'O tempo ideal de retorno é de 90 dias depois do procedimento. Lembre a cliente disso depois do atendimento e quando ela perguntar quando voltar.', ordem, 'Bruno (pela Sintonia)'],
    );
  }
  log('Retorno de 90 dias na base', { gravado: !ja });
  await rotinas.marcar(nome, { gravado: !ja });
})().catch((e) => log('Retorno de 90 dias: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 40_000).unref();
/* dono 02/12 ("veja se foi" a foto da Natália): leitura única de quem tem foto (primeiro nome, papel, ativo). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'conferir-fotos-equipe-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const { rows } = await pool.query<{ nome: string; papel: string; ativo: boolean; foto: Date | null; kb: number | null }>(
    `select u.nome, u.papel, u.ativo, f.atualizada_em as foto, (octet_length(f.conteudo) / 1024)::int as kb
       from sintonia.usuarios u left join sintonia.usuario_fotos f on f.usuario_id = u.id where u.empresa_id = $1 order by u.ativo desc, u.nome`,
    [cfg.SINTONIA_EMPRESA_ID],
  );
  log('Fotos da equipe', rows.map((r) => `${r.nome.split(/\s+/)[0]} (${r.papel}${r.ativo ? '' : ', desativada'}): ${r.foto ? `foto ${r.kb} KB de ${r.foto.toISOString()}` : 'sem foto'}`));
  await rotinas.marcar(nome, { n: rows.length });
})().catch((e) => log('Fotos da equipe: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12 ("apaga lais"): apaga de vez o cadastro da Laís (já desativada). Uma vez, só se houver exatamente uma pessoa
   desativada com esse primeiro nome e não for administradora. Cópia do cadastro (sem senha) e da foto antes; as conversas
   em que ela era a responsável ficam sem responsável. O histórico das conversas (nomes nas mensagens) continua. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'apagar-usuaria-lais-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const achadas = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => !u.ativo && sem(u.nome).split(/\s+/)[0] === 'lais');
  if (achadas.length !== 1 || achadas[0]!.papel === 'admin') {
    log('Apagar a Laís: não apagada', { achadas: achadas.length });
    await rotinas.marcar(nome, { apagada: false });
    return;
  }
  const u = achadas[0]!;
  await pool.query(`create table if not exists sintonia.backup_usuarios_apagados (id bigserial primary key, linha jsonb not null, foto bytea, foto_tipo text, criado_em timestamptz not null default now())`);
  await pool.query(
    `insert into sintonia.backup_usuarios_apagados (linha, foto, foto_tipo)
     select to_jsonb(x) - 'senha_hash', f.conteudo, f.tipo from sintonia.usuarios x left join sintonia.usuario_fotos f on f.usuario_id = x.id where x.id = $1`,
    [u.id],
  );
  const conversas = (await pool.query(`update sintonia.conversas set responsavel_id = null, responsavel_nome = null where responsavel_id = $1`, [u.id]).catch(async () =>
    pool!.query(`update sintonia.conversas set responsavel_id = null where responsavel_id = $1`, [u.id]))).rowCount ?? 0;
  await contas.encerrarSessoesDe(u.id).catch(() => undefined);
  const apagada = await contas.apagarUsuario(u.id);
  log('Apagar a Laís', { apagada, conversasSemResponsavel: conversas });
  await rotinas.marcar(nome, { apagada, conversas });
})().catch((e) => log('Apagar a Laís: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 35_000).unref();
/* dono 02/12: 1) "primeiro alisamento pausou, a campanha acabou, não tem esse mês": cliente nova recebe a tabela Liso
   Infinito (igual a quem já é cliente) e a seção da campanha na base fica marcada como encerrada (cópia antes).
   2) "passa a foto para a Natália": a foto que entrou por engano na Laís (cópia do cadastro apagado) vai para a Natália,
   só se ela estiver sem foto. Uma vez. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'fim-primeiro-alisamento-e-foto-natalia-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const E = cfg.SINTONIA_EMPRESA_ID;
  const r: Record<string, unknown> = {};
  // 1) campanha
  const ia = await empresa.configIa();
  const ja = ia.tabelaAgendamento.jaCliente || 'Liso Infinito';
  if (ia.tabelaAgendamento.clienteNova !== ja) {
    await empresa.alterarConfigIa({ tabelaAgendamento: { clienteNova: ja, jaCliente: ja } }, 'Bruno (campanha Seu Primeiro Alisamento encerrada)');
    r.tabelaClienteNova = ja;
  }
  await pool.query(`create table if not exists sintonia.backup_base_secoes (id bigserial primary key, linha jsonb not null, criado_em timestamptz not null default now())`);
  await pool.query(`insert into sintonia.backup_base_secoes (linha) select to_jsonb(b) from sintonia.base_secoes b where b.empresa_id = $1 and b.chave = 'tabela-seu-primeiro-alisamento'`, [E]);
  r.secaoCampanha = (await pool.query(
    `update sintonia.base_secoes set conteudo = $2, atualizada_em = now(), atualizada_por = 'Bruno (campanha encerrada)' where empresa_id = $1 and chave = 'tabela-seu-primeiro-alisamento'`,
    [E, 'CAMPANHA ENCERRADA (pausada em dezembro de 2026): a tabela "Seu Primeiro Alisamento" e os preços dela NÃO valem. Não ofereça essa campanha nem esses valores. Para todas as clientes, novas ou não, vale a tabela Liso Infinito.'],
  )).rowCount;
  // 2) foto
  const sem = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const nat = (await contas.listarUsuarios(E)).filter((u) => u.ativo && sem(u.nome).split(/\s+/)[0] === 'natalia');
  const foto = (await pool.query<{ foto: Buffer; foto_tipo: string }>(
    `select foto, foto_tipo from sintonia.backup_usuarios_apagados where foto is not null and linha->>'empresa_id' = $1 and lower(linha->>'nome') like 'la%s%' order by id desc limit 1`, [E],
  )).rows[0];
  if (nat.length === 1 && foto && !(await contas.fotoDe(nat[0]!.id))) {
    await contas.salvarFotoDe(nat[0]!.id, { conteudo: foto.foto, tipo: foto.foto_tipo || 'image/jpeg' }, new Date());
    r.fotoNatalia = 'gravada';
  } else r.fotoNatalia = { natalias: nat.length, temCopia: Boolean(foto) };
  log('Fim do Primeiro Alisamento e foto da Natália', r);
  await rotinas.marcar(nome, r);
})().catch((e) => log('Fim do Primeiro Alisamento / foto: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 35_000).unref();
/* dono 02/12 ("verifique se teve mesmo no Trinks o agendamento e por que não enviou a mensagem de confirmado"):
   leitura única da conversa em que o Bruno ligou a Serena só nela às 17:41 UTC. Só tipos, horários e situações. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'diagnostico-agendamento-serena-so-aqui-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const c = (await pool.query<{ id: string; telefone: string; unidade: string; etapa: string }>(
    `select c.id::text, c.telefone, c.unidade, c.etapa from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
      where c.empresa_id = $1 and e.tipo = 'serena_liberada' and e.em between '2026-12-02T17:38:00Z' and '2026-12-02T17:45:00Z' order by e.em desc limit 1`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows[0];
  if (!c) { log('Diagnóstico agendamento: conversa não achada'); await rotinas.marcar(nome, { achou: false }); return; }
  const evs = (await pool.query(
    `select e.tipo, e.em, e.dados->>'inicio' as inicio, e.dados->>'origem' as origem, e.dados->>'status' as status, (e.dados->>'externo')::text as externo,
            e.dados->>'motivo' as motivo, e.dados->>'regra' as regra, e.dados->>'para' as para, e.dados->>'unidade' as unidade,
            coalesce(e.dados->>'trinksId', e.dados->>'agendamentoId', e.dados->>'idExterno', '') <> '' as tem_id
       from sintonia.eventos e where e.conversa_id = $1 and e.em >= now() - interval '4 days'
        and e.tipo not in ('mensagem', 'lida') order by e.em`,
    [c.id],
  )).rows;
  log('Diagnóstico agendamento: conversa', { unidade: c.unidade, etapa: c.etapa, eventos: evs.map((e) => ({ ...e, motivo: e.motivo ? String(e.motivo).slice(0, 120) : null })) });
  const trinksDe: Array<Record<string, unknown>> = [];
  for (const un of ['sumare', 'norte']) {
    try {
      const { sistema, local } = agendaDaUnidade(agendas, un);
      const cli = await sistema.buscarClientePorTelefone(local, c.telefone);
      if (!cli) { trinksDe.push({ unidade: un, cadastro: false }); continue; }
      const lista = await sistema.listarAgendamentosDoCliente(local, cli.id);
      trinksDe.push({ unidade: un, cadastro: true, agendamentos: lista.map((a) => ({ inicio: a.dataHoraInicio, status: a.status?.nome ?? a.status?.id ?? null, cancelado: Boolean(a.cancelado), servico: a.servico?.nome ?? null })) });
    } catch (e) { trinksDe.push({ unidade: un, erro: String((e as Error)?.message ?? e).slice(0, 160) }); }
  }
  log('Diagnóstico agendamento: no Trinks', trinksDe);
  await rotinas.marcar(nome, { feito: true });
})().catch((e) => log('Diagnóstico agendamento: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12 ("trabalhe com a partir de, exemplo ali o valor do corte"): a resposta pronta de preço dos agentes e do
   jeito de atender passa de "Aqui trabalhamos com valores fixos..." para "A progressiva é a partir de R$ 199,90...". Uma vez. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'preco-a-partir-de-2026-12-02';
  if (await rotinas.feita(nome)) return;
  const de = 'Aqui trabalhamos com valores fixos. Segue nossa tabela do Liso Infinito';
  const para = 'A progressiva é a partir de R$ 199,90. Segue nossa tabela do Liso Infinito';
  const agentes = (await pool.query(`update sintonia.agentes_ia set config = replace(config::text, $1, $2)::jsonb, atualizado_em = now() where config::text like '%' || $1 || '%'`, [de, para]).catch(() => ({ rowCount: -1 }))).rowCount;
  const jeito = (await pool.query(`update sintonia.jeito_atender set config = replace(config::text, $1, $2)::jsonb, atualizada_em = now() where config::text like '%' || $1 || '%'`, [de, para]).catch(() => ({ rowCount: -1 }))).rowCount;
  log('Preço "a partir de"', { agentes, jeito });
  await rotinas.marcar(nome, { agentes, jeito });
})().catch((e) => log('Preço "a partir de": falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12 ("a meta do mês está certa, a quantidade exata de agendamentos?"): conferência única de dezembro direto no
   Trinks (cliente + dia, por unidade e situação) contra a conta da meta. Só números no registro. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'conferir-meta-dezembro-trinks-2026-12-03';
  if (await rotinas.feita(nome)) return;
  const { statusDoAgendamento } = await import('./integracoes/servico.js');
  const hoje = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia' }).format(new Date());
  const prio = (st: string) => ({ finalizado: 1, confirmado: 2, agendado: 3, faltou: 5, cancelado: 6 } as Record<string, number>)[st] ?? 4;
  const res: Record<string, unknown> = {};
  for (const un of ['norte', 'sumare']) {
    try {
      const { local } = agendaDaUnidade(agendas, un);
      const itens: import('./agenda/sistema.js').AgendamentoDaAgenda[] = [];
      for (let pg = 1, total = 1; pg <= total && pg <= 80; pg++) {
        const r = await trinks.listarAgendamentosPagina(local, '2026-12-01', '2026-12-31', pg);
        itens.push(...r.itens); total = r.totalPaginas;
      }
      const dias = new Map<string, string>();
      const hojeBruto = { total: 0, cancelados: 0, faltas: 0, finalizados: 0 };
      for (const a of itens) {
        const dia = String(a.dataHoraInicio).slice(0, 10);
        const st = a.cancelado ? 'cancelado' : statusDoAgendamento(a.status?.nome ?? '') ?? 'agendado';
        if (dia === hoje) { hojeBruto.total++; if (st === 'cancelado') hojeBruto.cancelados++; if (st === 'faltou') hojeBruto.faltas++; if (st === 'finalizado') hojeBruto.finalizados++; }
        const k = `${a.cliente?.id ?? `ag${a.id}`}|${dia}`;
        const ant = dias.get(k);
        if (!ant || prio(st) < prio(ant)) dias.set(k, st);
      }
      const porStatus: Record<string, number> = {};
      for (const st of dias.values()) porStatus[st] = (porStatus[st] ?? 0) + 1;
      const validos = [...dias.values()].filter((x) => x !== 'cancelado' && x !== 'faltou').length;
      res[un] = { agendamentosNoTrinks: itens.length, clienteDia: dias.size, validos, porStatus, hoje: hojeBruto };
    } catch (e) { res[un] = { erro: String((e as Error)?.message ?? e).slice(0, 160) }; }
  }
  const sint = await contarAgendamentosDoMes(new Date('2026-12-01T03:00:00Z'), new Date('2027-01-01T03:00:00Z'), undefined, { todasSituacoes: true });
  const externos = (await pool.query<{ n: number; com_status: number; sem_tel: number }>(`select count(*)::int as n, count(*) filter (where dados ? 'status')::int as com_status, count(*) filter (where coalesce(dados->>'telefone', '') = '' and conversa_id is null)::int as sem_tel from sintonia.eventos where dados->>'origem' = 'espaco-rainha' and tipo like 'agendamento%' and (dados->>'inicio') >= '2026-12-01'`)).rows[0];
  log('Meta de dezembro: Trinks x Sintonia', JSON.stringify({ trinks: res, externosDaPonte: externos, sintonia: { total: sint.total, validos: sint.validos, porUnidade: sint.porUnidade.map((u) => [u.unidade, u.total]), porStatus: sint.porStatus, cancelados: sint.cancelados, faltas: sint.faltas } }));
  await rotinas.marcar(nome, { feito: true });
})().catch((e) => log('Meta de dezembro: conferência falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12: a meta passa a contar os marcados no mês; uma leitura do número novo (só contagens). */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'meta-marcados-no-mes-2026-12-02c';
  if (await rotinas.feita(nome)) return;
  const r = await contarAgendamentosDoMes(new Date('2026-12-01T03:00:00Z'), new Date('2027-01-01T03:00:00Z'), undefined, { todasSituacoes: true });
  log('Meta de dezembro (atendimento no mês, todas as situações)', JSON.stringify({ total: r.total, validos: r.validos, porUnidade: r.porUnidade.map((u) => [u.unidade, u.total]), porStatus: r.porStatus, cancelados: r.cancelados, faltas: r.faltas }));
  await rotinas.marcar(nome, { total: r.total });
})().catch((e) => log('Meta marcados: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 30_000).unref();
/* dono 02/12 ("quando a Sintonia agendar, mande uma mensagem no grupo Avaliação e agenda ... e às 23h o relatório total de
   agendamentos"). O grupo é achado pelo nome (tem "avaliação" e "agenda"); outro nome: Conexões › grupoAgenda. */
const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
async function grupoDaAgenda(): Promise<import('./grupos/armazem.js').Grupo | null> {
  const lista = await armazemGrupos.listar(cfg.SINTONIA_EMPRESA_ID).catch(() => []);
  const alvo = semAcento(conexoes.get('grupoAgenda') || '');
  return lista.find((g) => {
    const n = semAcento(g.nome ?? '');
    return alvo ? n === alvo || n.includes(alvo) : n.includes('avaliac') && n.includes('agenda');
  }) ?? null;
}
const foneBonito = (t: string) => { const d = t.replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? `(${d.slice(0, 2)}) ${d.slice(2, -4)}-${d.slice(-4)}` : t; };
/* dono 03/12 ("a mensagem de relatório saiu errada; mande antes no meu contato, Vinícius Groff, final 7290, antes de mandar
   no grupo; mande todos os modelos que eu vou corrigir"): enquanto AGENDA_NO_GRUPO for false, o aviso da Serena e os
   relatórios vão SÓ para esse contato (prévia), nunca para o grupo. */
const AGENDA_NO_GRUPO = false;
let previaAchadaPor = '';
let previaConversaId: string | null = null; // dono 03/12: a prévia entra na conversa dele na Sintonia (aparece na tela)
async function telefonePrevia(): Promise<string | null> {
  previaConversaId = null;
  const fim = (t: string) => t.replace(/[^0-9]/g, '').endsWith('7290');
  const doRelatorio = destinosRelatorio().find(fim); // os números do relatório diário (Conexões)
  if (doRelatorio) { previaAchadaPor = 'relatório'; return doRelatorio; }
  if (!pool) return null;
  const { rows } = await pool.query<{ id: string; telefone: string; nomeOk: boolean }>(
    `select id::text as id, telefone, (coalesce(nome, '') ilike '%groff%' or coalesce(nome, '') ilike '%vin%cius%') as "nomeOk"
       from sintonia.conversas
      where empresa_id = $1 and regexp_replace(telefone, '[^0-9]', '', 'g') like '%7290'
      order by atualizada_em desc nulls last limit 20`,
    [cfg.SINTONIA_EMPRESA_ID],
  ).catch(() => ({ rows: [] as Array<{ id: string; telefone: string; nomeOk: boolean }> }));
  const peloNome = rows.find((r) => r.nomeOk);
  if (peloNome) { previaAchadaPor = 'nome'; previaConversaId = peloNome.id; return peloNome.telefone; }
  const distintos = [...new Set(rows.map((r) => r.telefone.replace(/[^0-9]/g, '')))];
  if (distintos.length === 1) { previaAchadaPor = 'final'; previaConversaId = rows[0]?.id ?? null; return rows[0]?.telefone ?? null; }
  log('Prévia da agenda: contato final 7290 não achado', { conversasComEsseFinal: distintos.length });
  return null;
}
/* Aviso de chip (caiu, calado, não responde, atrasando, voltou) por WhatsApp ao contato do dono (final 7290), por OUTRO
   chip que esteja conectado (o de mensagem mais recente): o chip com problema não consegue mandar. */
async function avisarChipPorWhatsapp(a: { titulo: string; texto: string; chave: string }): Promise<void> {
  const doAviso = a.chave.split(':')[1] ?? '';
  const saude = new Map(whatsappSaude.resumo().canais.map((c) => [c.id, c]));
  const quando = (id: string) => Date.parse(saude.get(id)?.ultimaMensagemEm ?? '') || 0;
  const n = numeros.filter(ehReal).filter((x) => x.canalId !== doAviso && saude.get(x.canalId)?.estado === 'conectado').sort((x, y) => quando(y.canalId) - quando(x.canalId))[0];
  const tel = await telefonePrevia();
  if (!n || !tel) { log('Aviso de chip por WhatsApp: sem destino', { contato: Boolean(tel), chip: Boolean(n) }); return; }
  await sintonia.enviarAvulso(n, tel, `⚠️ *${a.titulo}*\n${a.texto}`);
  log('Aviso de chip enviado por WhatsApp ao contato final 7290', { pelo: n.canalId, sobre: doAviso || a.chave.split(':')[0] });
}
async function enviarAgenda(texto: string, oque: string): Promise<boolean> {
  if (MENSAGENS_AUTOMATICAS_PAUSADAS) { log(`${oque}: não enviado (mensagens automáticas pausadas pelo dono)`); return false; }
  const g = await grupoDaAgenda();
  if (AGENDA_NO_GRUPO) {
    if (!g) { log(`${oque}: grupo "Avaliação e agenda" não achado`); return false; }
    await grupos.enviarTexto(g, texto, { nome: 'Sintonia' });
    return true;
  }
  const tel = await telefonePrevia();
  const n = (g ? numeros.find((x) => x.canalId === g.canalId) : undefined) ?? numeros.find(ehReal);
  if (!tel || !n) { log(`${oque}: prévia sem destino`, { contato: Boolean(tel), chip: Boolean(n) }); return false; }
  // Na conversa dele (aparece na Sintonia, pelo chip da conversa); sem conversa ou chip dela fora do ar: qualquer chip.
  let naConversa = false;
  if (previaConversaId) naConversa = await sintonia.equipeEnviou(previaConversaId, texto, 'Sintonia').then(() => true, () => false);
  if (!naConversa) await sintonia.enviarAvulso(n, tel, texto);
  log(`${oque}: prévia enviada ao contato final 7290 (não foi para o grupo)`, { achadoPor: previaAchadaPor, naConversa });
  return true;
}
function textoAvisoSerena(c: Pick<import('./domain.js').Conversa, 'nome' | 'telefone'>, ag: Pick<import('./domain.js').Agendamento, 'unidade' | 'inicio' | 'servico'>, paraOutra: boolean): string {
  const quando = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ag.inicio);
  return [
    '📅 *Agendamento com IA Serena* — favor conferir',
    `Cliente: ${c.nome || 'sem nome'}${paraOutra ? ' (marcou para outra pessoa)' : ''}`,
    `Número: ${foneBonito(c.telefone)}`,
    `Unidade: ${unidadeDe(ag.unidade, cfg.SINTONIA_EMPRESA_ID).nome}`,
    `Horário: ${quando}`,
    ag.servico ? `Serviço: ${ag.servico}` : '',
  ].filter(Boolean).join('\n');
}
async function avisarGrupoAgenda(c: import('./domain.js').Conversa, ag: import('./domain.js').Agendamento, paraOutra: boolean): Promise<void> {
  await enviarAgenda(textoAvisoSerena(c, ag, paraOutra), 'Aviso da Serena (agenda)');
}
/* dono 02/12 ("manda relatório 3 períodos: manhã, tarde e noite"): às 12h, 18h e 23h (Bahia): agendamentos marcados no
   período e no dia, por quem e por unidade, e a meta do mês. Cada um uma vez por dia. */
setTimeout(() => void grupoDaAgenda().then((g) => log('Grupo da agenda (avisos da Serena e relatórios)', g ? { achado: true, nome: g.nome, canal: g.canalId, noGrupo: AGENDA_NO_GRUPO } : { achado: false })).catch(() => undefined), 40_000).unref();
const PERIODOS_RELATORIO: Array<{ hora: number; nome: string; de: number }> = [
  { hora: 12, nome: 'Manhã', de: 0 },
  { hora: 18, nome: 'Tarde', de: 12 },
  { hora: 23, nome: 'Noite', de: 18 },
];
const CONTA_AGENDAMENTO = `(c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1))
          and e.tipo in ('agendamento_ia', 'agendamento_equipe', 'agendamento_mensagem', 'agendamento_sistema')
          and coalesce(e.dados->>'status', '') <> 'cancelado'`;
async function textoRelatorioAgenda(dia: string, periodo: (typeof PERIODOS_RELATORIO)[number], agora: Date): Promise<{ texto: string; noPeriodo: number; total: number }> {
  if (!pool) throw new Error('sem banco');
  const ini = new Date(`${dia}T03:00:00Z`);
  const ate = new Date(Math.min(ini.getTime() + periodo.hora * 3600_000, agora.getTime()));
  const { rows } = await pool.query<{ quem: string; unidade: string; n: number }>(
    `with ag as (
       select case when e.dados->>'origem' = 'espaco-rainha' then 'recepcao' when e.tipo = 'agendamento_ia' then 'serena' else 'equipe' end as quem,
              coalesce(nullif(e.dados->>'unidade', ''), e.unidade, c.unidade, '') as unidade,
              coalesce(c.telefone, e.dados->>'telefone', 'cli:' || (e.dados->>'idCliente'), e.conversa_id::text, e.id::text) as cliente,
              left(e.dados->>'inicio', 10) as dia
         from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
        where ${CONTA_AGENDAMENTO} and e.em >= $2 and e.em < $3
     )
     select quem, unidade, count(distinct (cliente, dia))::int as n from ag group by quem, unidade`,
    [cfg.SINTONIA_EMPRESA_ID, ini, ate],
  );
  const noPeriodo = (await pool.query<{ n: number }>(
    `select count(distinct (coalesce(c.telefone, e.dados->>'telefone', e.conversa_id::text), left(e.dados->>'inicio', 10)))::int as n
       from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
      where ${CONTA_AGENDAMENTO} and e.em >= $2 and e.em < $3`,
    [cfg.SINTONIA_EMPRESA_ID, new Date(ini.getTime() + periodo.de * 3600_000), ate],
  )).rows[0]?.n ?? 0;
  const soma = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).reduce((s2, r) => s2 + r.n, 0);
  const total = soma(() => true);
  const unidades = [...new Set(rows.map((r) => r.unidade))].filter(Boolean);
  const iniMes = new Date(`${dia.slice(0, 7)}-01T03:00:00Z`);
  const mes = await contarAgendamentosDoMes(iniMes, new Date(iniMes.getTime() + 32 * 86400_000), undefined, { todasSituacoes: true }).catch(() => null);
  const metaMes = (await empresa.meta().catch(() => ({ agendamentosMes: null }))).agendamentosMes ?? null;
  const dd = `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
  const texto = [
    `📊 *Relatório de agendamentos — ${periodo.nome} · ${dd}*`,
    `${periodo.nome} (${String(periodo.de).padStart(2, '0')}h às ${periodo.hora}h): *${noPeriodo}*`,
    `Total do dia até ${periodo.hora}h: *${total}*`,
    `• Serena (IA): ${soma((r) => r.quem === 'serena')}`,
    `• Equipe pela Sintonia: ${soma((r) => r.quem === 'equipe')}`,
    `• Recepção (Trinks/Espaço Rainha): ${soma((r) => r.quem === 'recepcao')}`,
    ...unidades.map((u) => `${unidadeDe(u, cfg.SINTONIA_EMPRESA_ID).nome}: ${soma((r) => r.unidade === u)}`),
    mes ? `Mês: ${mes.total}${metaMes ? ` de ${metaMes} (${Math.round((mes.total / metaMes) * 100)}%)` : ''}` : '',
  ].filter(Boolean).join('\n');
  return { texto, noPeriodo, total };
}
const diaBahia = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bahia', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
setInterval(() => void (async () => {
  if (!pool) return;
  const agora = new Date();
  const hora = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', hour12: false }).format(agora));
  const periodo = PERIODOS_RELATORIO.find((x) => x.hora === hora);
  if (!periodo) return;
  const dia = diaBahia(agora);
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = `relatorio-grupo-agenda:${dia}:${periodo.hora}`;
  if (await rotinas.feita(nome)) return;
  await rotinas.marcar(nome, { em: agora.toISOString() });
  const { texto, noPeriodo, total } = await textoRelatorioAgenda(dia, periodo, agora);
  if (await enviarAgenda(texto, `Relatório de agendamentos (${periodo.nome})`)) log('Relatório de agendamentos enviado', { periodo: periodo.nome, noPeriodo, total, noGrupo: AGENDA_NO_GRUPO });
})().catch((e) => log('Relatório de agendamentos: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 60_000).unref();
/* dono 03/12 ("manda pra Vinícius esse aviso na mensagem com ele, escolhe qualquer chip"): o aviso da Serena de novo,
   agora dentro da conversa dele. Uma vez só. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'previa-aviso-serena:v2';
  if (await rotinas.feita(nome)) return;
  const ult = (await pool.query<{ nome: string | null; telefone: string; dados: { inicio?: string; unidade?: string; servico?: string } }>(
    `select c.nome, c.telefone, e.dados from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
      where c.empresa_id = $1 and e.tipo = 'agendamento_ia' and e.dados->>'inicio' is not null order by e.em desc limit 1`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows[0];
  const aviso = ult
    ? textoAvisoSerena({ nome: ult.nome ?? undefined, telefone: ult.telefone }, { unidade: (ult.dados.unidade ?? 'norte') as import('./domain.js').UnidadeId, inicio: new Date(ult.dados.inicio!), servico: ult.dados.servico ?? '' }, false)
    : textoAvisoSerena({ nome: 'Maria Souza (exemplo)', telefone: '5571999991234' }, { unidade: 'norte' as import('./domain.js').UnidadeId, inicio: new Date(Date.now() + 86400_000), servico: 'Progressiva' }, false);
  if (await enviarAgenda(aviso, 'Aviso da Serena (modelo, de novo)')) await rotinas.marcar(nome, { em: new Date().toISOString() });
})().catch((e) => log('Aviso da Serena (modelo): falhou', String((e as Error)?.message ?? e).slice(0, 200))), 55_000).unref();
/* dono 03/12: os modelos de uma vez para o contato do Vinícius (final 7290) corrigir: o aviso da Serena (o último
   agendamento real dela) e os relatórios da manhã, da tarde e da noite de hoje. Uma vez só. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'previa-modelos-agenda:v1';
  if (await rotinas.feita(nome)) return;
  const agora = new Date();
  const g = await grupoDaAgenda();
  const abriu = await enviarAgenda(`*Modelos para você corrigir* ✍️\nSão as mensagens que a Sintonia vai mandar no grupo ${g?.nome ?? 'Avaliação e agenda'}. Enquanto você não aprovar, elas vêm só para cá.\n\n1) Aviso quando a Serena agenda\n2) Relatório da manhã (12h)\n3) Relatório da tarde (18h)\n4) Relatório da noite (23h)`, 'Modelos da agenda (abertura)');
  if (!abriu) return; // sem o contato ou sem chip: tenta de novo na próxima subida
  await rotinas.marcar(nome, { em: agora.toISOString() });
  const ult = (await pool.query<{ nome: string | null; telefone: string; dados: { inicio?: string; unidade?: string; servico?: string } }>(
    `select c.nome, c.telefone, e.dados from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
      where c.empresa_id = $1 and e.tipo = 'agendamento_ia' and e.dados->>'inicio' is not null order by e.em desc limit 1`,
    [cfg.SINTONIA_EMPRESA_ID],
  )).rows[0];
  const aviso = ult
    ? textoAvisoSerena({ nome: ult.nome ?? undefined, telefone: ult.telefone }, { unidade: (ult.dados.unidade ?? 'norte') as import('./domain.js').UnidadeId, inicio: new Date(ult.dados.inicio!), servico: ult.dados.servico ?? '' }, false)
    : textoAvisoSerena({ nome: 'Maria Souza (exemplo)', telefone: '5571999991234' }, { unidade: 'norte' as import('./domain.js').UnidadeId, inicio: new Date(agora.getTime() + 86400_000), servico: 'Progressiva' }, false);
  await enviarAgenda(`*Modelo 1 de 4*\n\n${aviso}`, 'Modelo 1 (aviso da Serena)');
  const dia = diaBahia(agora);
  let k = 2;
  for (const periodo of PERIODOS_RELATORIO) {
    const { texto } = await textoRelatorioAgenda(dia, periodo, agora);
    await enviarAgenda(`*Modelo ${k} de 4*\n\n${texto}`, `Modelo ${k} (relatório ${periodo.nome})`);
    k++;
  }
})().catch((e) => log('Modelos da agenda: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 50_000).unref();
/* dono 04/12 (faltam ~50 agendamentos de dezembro): conta, só em números, o que a ponte mandou de dezembro e onde
   cada um foi parar (tipo, situação, "repetido" de quê, telefones com mais de um nome). Roda uma vez. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'conferir-agendamentos-dezembro-2026-12-04';
  if (await rotinas.feita(nome)) return;
  const emp = cfg.SINTONIA_EMPRESA_ID;
  const filtro = `(c.empresa_id = $1 or (e.conversa_id is null and e.dados->>'empresaId' = $1))
     and e.dados ? 'inicio' and (e.dados->>'inicio') ~ '^\\d{4}-\\d{2}-\\d{2}T'
     and (e.dados->>'inicio')::timestamptz >= '2026-12-01T03:00:00Z' and (e.dados->>'inicio')::timestamptz < '2027-01-01T03:00:00Z'`;
  const porTipo = (await pool.query<{ tipo: string; ponte: boolean; com_conversa: boolean; n: number }>(
    `select e.tipo, coalesce(e.dados->>'origem', '') = 'espaco-rainha' as ponte, e.conversa_id is not null as com_conversa, count(*)::int as n
       from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
      where ${filtro} and e.tipo like 'agendamento%' group by 1, 2, 3 order by 1, 2, 3`, [emp])).rows;
  const repetidoDe = (await pool.query<{ tipo_original: string; n: number }>(
    `select coalesce(o.tipo, 'sem ligação') as tipo_original, count(*)::int as n
       from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
       left join sintonia.eventos o on o.id::text = e.dados->>'repeteDe'
      where ${filtro} and e.tipo = 'agendamento_mensagem_repetido' and e.dados->>'origem' = 'espaco-rainha' group by 1`, [emp])).rows;
  const idsPonte = (await pool.query<{ ids: number; telefone_dia: number; sem_conversa: number }>(
    `select count(distinct e.dados->>'idExterno')::int as ids,
            count(distinct coalesce(c.telefone, e.dados->>'telefone') || '|' || left(e.dados->>'inicio', 10))::int as telefone_dia,
            count(*) filter (where e.conversa_id is null)::int as sem_conversa
       from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
      where ${filtro} and e.dados->>'origem' = 'espaco-rainha' and e.tipo like 'agendamento%'`, [emp])).rows[0];
  const foneComVariosNomes = (await pool.query<{ n: number }>(
    `select count(*)::int as n from (
       select coalesce(c.telefone, e.dados->>'telefone') as tel from sintonia.eventos e left join sintonia.conversas c on c.id = e.conversa_id
        where ${filtro} and e.dados->>'origem' = 'espaco-rainha' and e.tipo like 'agendamento%' and e.dados->>'nome' is not null
        group by 1 having count(distinct lower(e.dados->>'nome')) > 1) x`, [emp])).rows[0]?.n ?? 0;
  const dez = await contarAgendamentosDoMes(new Date('2026-12-01T03:00:00Z'), new Date('2027-01-01T03:00:00Z'), undefined, { todasSituacoes: true });
  log('Conferência dos agendamentos de dezembro', { porTipo, repetidoDe, idsPonte, foneComVariosNomes, contagem: { total: dez.total, validos: dez.validos, porStatus: dez.porStatus } });
  await rotinas.marcar(nome, { total: dez.total });
})().catch((e) => log('Conferência dos agendamentos de dezembro: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 70_000).unref();
/* dono 04/12 (começar o e-mail marketing): quantas clientes já têm e-mail e o que o módulo já tem. Só números. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'conferir-email-marketing-2026-12-04';
  if (await rotinas.feita(nome)) return;
  const n = async (sql: string, p: unknown[] = [cfg.SINTONIA_EMPRESA_ID]) => Number((await pool.query<{ n: string }>(sql, p)).rows[0]?.n ?? 0);
  const contatos = await n(`select count(*) as n from sintonia.contatos where empresa_id = $1`);
  const comEmail = await n(`select count(distinct lower(btrim(email))) as n from sintonia.contatos where empresa_id = $1 and email ~* '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$'`);
  const conversas = await n(`select count(distinct telefone) as n from sintonia.conversas where empresa_id = $1`);
  const dominios = (await pool.query<{ d: string; n: number }>(
    `select case when split_part(lower(email), '@', 2) in ('gmail.com', 'hotmail.com', 'outlook.com', 'yahoo.com.br', 'yahoo.com', 'icloud.com', 'live.com', 'bol.com.br', 'uol.com.br')
                 then split_part(lower(email), '@', 2) else 'outros' end as d, count(*)::int as n
       from sintonia.contatos where empresa_id = $1 and email like '%@%' group by 1 order by 2 desc`, [cfg.SINTONIA_EMPRESA_ID])).rows;
  const t = async (tab: string) => Number((await pool.query<{ n: string }>(`select count(*) as n from sintonia.${tab}`)).rows[0]?.n ?? 0);
  log('Conferência do e-mail marketing', { contatos, comEmail, telefonesComConversa: conversas, dominios,
    contasRemetentes: await t('email_contas'), modelos: await t('email_modelos'), campanhas: await t('email_campanhas'), envios: await t('email_envios'), supressoes: await t('email_supressoes') });
  await rotinas.marcar(nome, { comEmail });
})().catch((e) => log('Conferência do e-mail marketing: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 75_000).unref();
/* dono 05/12 ("por que ela recebeu isso se eu desativei tudo?"): cliente que não foi atendida recebeu o pós-venda
   (agradecimento e pedido de avaliação). Desliga TODAS as automações do funil Pós-venda e as que começam no Finalizado
   (as esperas pendentes são canceladas sozinhas: automação desligada não segue). Registra antes quais estavam ligadas e
   quantas execuções rodaram desde 01/12 (só números e nomes de automação). Uma vez só. */
setTimeout(() => void (async () => {
  if (!pool) return;
  const rotinas = new RotinasUnicasPostgres(pool);
  const nome = 'desligar-pos-venda-2026-12-05';
  if (await rotinas.feita(nome)) return;
  const emp = cfg.SINTONIA_EMPRESA_ID;
  const pv = (await pool.query<{ funil_id: string | null }>('select funil_id::text from sintonia.pos_venda_config where empresa_id = $1', [emp])).rows[0]?.funil_id ?? null;
  const alvo = (await pool.query<{ id: string; nome: string; ligada: boolean; funil_id: string | null }>(
    `select id::text, nome, ligada, funil_id::text from sintonia.automacoes
      where empresa_id = $1 and (($2::text is not null and funil_id::text = $2) or gatilho::text ilike '%compareceu%')`, [emp, pv])).rows;
  const ligadas = alvo.filter((a) => a.ligada);
  const ids = alvo.map((a) => a.id);
  const execs = ids.length ? (await pool.query<{ automacao: string; status: string; n: number; conversas: number }>(
    `select a.nome as automacao, x.status, count(*)::int as n, count(distinct x.conversa_id)::int as conversas
       from sintonia.automacao_execucoes x join sintonia.automacoes a on a.id = x.automacao_id
      where x.automacao_id::text = any($1) and x.criada_em >= '2026-12-01T03:00:00Z' and not x.teste
      group by 1, 2 order by 1, 2`, [ids])).rows : [];
  if (ligadas.length) await pool.query(`update sintonia.automacoes set ligada = false, atualizada_em = now() where id::text = any($1)`, [ligadas.map((a) => a.id)]);
  log('Pós-venda desligado a pedido do dono', { funilPosVenda: Boolean(pv), desligadas: ligadas.map((a) => ({ id: a.id, nome: a.nome })), jaDesligadas: alvo.length - ligadas.length, execucoesDesde0112: execs });
  await rotinas.marcar(nome, { desligadas: ligadas.map((a) => a.id) });
})().catch((e) => log('Desligar pós-venda: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 20_000).unref();
setTimeout(() => void removerLais().catch((e) => log('Remover a usuária Laís: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 25_000).unref();
setTimeout(() => void desfazerReorganizacaoDe01().catch((e) => log('Correção da reorganização: falhou', String((e as Error)?.message ?? e).slice(0, 200))), 20_000).unref();
setTimeout(() => void recontarConfirmadosDeHoje().catch((e) => log('Falha ao recontar os agendamentos confirmados de hoje', String(e))), 45_000).unref();
/* confirmacao-presenca: a mensagem padrão "Podemos confirmar sua presença?" da equipe → etapa Confirmação (em silêncio);
   a resposta da cliente marca Confirmada (e finaliza em silêncio) ou leva para Reagendar */
const marcarLidaEquipe = async (c: Conversa, em: Date) => {
  const ids = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => u.ativo).map((u) => u.id);
  for (const id of ids) await leituras.marcar(id, [c.id], em);
};
const confirmacaoPresenca = new ConfirmacaoPresenca({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  config: async () => {
    const r = await regrasFunil.config();
    return { presenca: r.confirmacaoPresenca, remarcar: r.remarcar.ligado };
  },
  funis,
  repo,
  unidades: () => unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => ({ id: u.id, nomes: [u.nomeApp, u.nome] })),
  pedir: (c, a) => followup.pediuPresencaPelaMensagem(c.id, a),
  responder: (c, status, texto) => followup.presencaRespondida(c.id, status, texto),
  finalizar: (c) => nps.finalizarEmSilencio(c, { motivo: 'agendado', porNome: 'Sintonia (presença confirmada)' }),
  marcarLida: marcarLidaEquipe,
  marcarSilenciosa: (id, tagId, em) => armazemReorganizar.marcarSilenciosa(id, tagId, em),
  log,
});
const ganchos: typeof ganchosBase = {
  ...ganchosBase,
  /* confirmacao-presenca: mensagem padrão que a regra vai mover: o "loja respondeu → Em atendimento" não passa na frente */
  mensagemPadraoEquipe: async (c, m) => (await agendamentoMensagem.vaiMover(c, m)) || (await confirmacaoPresenca.vaiMover(c, m)),
  mensagemEquipe: async (c, m) => {
    await ganchosBase.mensagemEquipe?.(c, m);
    await agendamentoMensagem.aoMensagemEquipe(c, m);
    await confirmacaoPresenca.aoMensagemEquipe(c, m); // confirmacao-presenca
  },
  // radar: a instrução do radar que acabou de disparar vai junto com o objetivo dos fluxos de IA.
  objetivoIa: async (c) => {
    const partes = [await ganchosBase.objetivoIa?.(c), await radar.objetivo(c).catch(() => undefined)].filter(Boolean);
    return partes.length ? partes.join('\n\n') : undefined;
  },
  mensagemCliente: async (c, m) => {
    await ganchosBase.mensagemCliente?.(c, m);
    await nps.mensagemCliente(c, m).catch((e) => log('Falha na pesquisa de satisfação (resposta da cliente)', String(e)));
    await followup.mensagemCliente(c, m).catch((e) => log('Falha no follow-up (resposta da cliente)', String(e)));
    await confirmacaoPresenca.aoMensagemCliente(c, m); // confirmacao-presenca: "sim" → Confirmada; "não vou conseguir" → Reagendar
    await radar.mensagemCliente(c, m).catch((e) => log('Falha no radar (resposta da cliente)', String(e)));
    await transmissoes?.mensagemCliente(c, m).catch((e) => log('Falha nas respostas das transmissões', String(e)));
  },
};
funis.aoMover(async (m) => {
  await transmissoes?.aoMover(m).catch((e) => log('Falha no gatilho das transmissões', String(e)));
});
tags.aoMarcar(async (c, tag) => {
  await transmissoes?.aoMarcarTag(c, tag).catch((e) => log('Falha no gatilho das transmissões', String(e)));
});
// Funil do sistema "Atendimento" e toda conversa nele, na etapa em que está.
await funis.sincronizarSistema().then((n) => n && log(`Funil do sistema: ${n} conversa(s) sincronizada(s)`)).catch((e) => log('Falha ao sincronizar o funil do sistema', String(e)));
/* pos-venda: na Império, o funil pós-venda sugerido nasce uma vez (ligado). Nunca é recriado por cima do que a equipe editou. */
if (cfg.SINTONIA_EMPRESA_ID === EMPRESA_IMPERIO) await posVenda.semear('salao').catch((e) => log('Falha ao criar o funil pós-venda sugerido', String(e)));

// Rastreamento de leads (origem: anúncio, link rastreado) e API de Conversões da Meta.
const armazemRastreio = pool ? new ArmazemRastreioPostgres(pool) : new ArmazemRastreioMemoria();
/* rastreio-agendado: o preço da tabela (Comercial) e o webhook "lead.agendou" ficam prontos mais abaixo. */
let precoServicoCapi: (servico: string) => Promise<number | undefined> = async () => undefined;
let webhookAgendouCapi: ((c: Conversa, dados: Record<string, unknown>) => Promise<unknown>) | undefined;
const capi = new Capi({
  armazem: armazemRastreio,
  config: () => configCapiDe(conexoes),
  buscarConversa: (id) => repo.buscarConversa(id),
  wabaDaUnidade: (u) => conexoes.contaMeta(u)?.wabaId,
  ficha: async (c) => {
    const k = await armazemContatos.obter(cfg.SINTONIA_EMPRESA_ID, c.telefone);
    if (!k) return {};
    const campos = await armazemContatos.campos(cfg.SINTONIA_EMPRESA_ID);
    const campoValor = campos.find((x) => x.tipo === 'numero' && /valor/i.test(x.nome));
    const valor = campoValor ? Number(k.campos[campoValor.id]) : NaN;
    /* rastreio-agendado: cidade, estado e CEP pelos campos da ficha (quando a empresa criou) */
    const doCampo = (re: RegExp) => {
      const x = campos.find((f) => re.test(f.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '')));
      const v = x ? k.campos[x.id] : undefined;
      return typeof v === 'string' && v.trim() ? v.trim() : undefined;
    };
    return {
      email: k.email ?? undefined,
      ...(Number.isFinite(valor) && valor > 0 ? { valor } : {}),
      ...(k.nome ? { nome: k.nome } : {}),
      ...(k.nascimento ? { nascimento: k.nascimento } : {}),
      cidade: doCampo(/^cidade$/i),
      estado: doCampo(/^(estado|uf)$/i),
      cep: doCampo(/^cep$/i),
    };
  },
  valorCartao: (id) => funis.valor({ id } as never),
  precoServico: (servico) => precoServicoCapi(servico),
  webhookAgendou: (c, dados) => webhookAgendouCapi?.(c, dados) ?? Promise.resolve(),
  log,
});
observarEventos(repo, (e) => capi.aoEvento(e));
/* origem-temperatura: origem padrão ("Estabelecimento") quando a conversa não tem sinal nenhum de onde veio */
const origemPadrao = new ServicoOrigemPadrao({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemConfigOrigemPostgres(pool) : new ArmazemConfigOrigemMemoria(),
  renomear: (empresaId, nome) => armazemRastreio.renomearPadrao(empresaId, nome),
});
const rastreio = new Rastreio({
  armazem: armazemRastreio,
  configOrigem: () => origemPadrao.config(),
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  capi,
  graph: () => ({ token: conexoes.get('metaAdsToken') ?? conexoes.get('capiToken'), versao: configCapiDe(conexoes).versao }),
  /* origens-canais: WhatsApp oficial (Cloud API) x não oficial (Evolution) pelo número da conversa */
  tipoDoCanal: (canalId) => { const t = numeros.find((n) => n.canalId === canalId)?.canal.tipo; return t === 'meta' || t === 'evolution' ? t : undefined; },
  log,
});
/* origem-auto: conversas sem origem (e o histórico importado) ganham a origem pelo que a cliente escreveu. */
{
  const rodar = () => rastreio.detectarSemOrigem(repo, { pausaMs: 200 }).catch((e) => log('Falha ao descobrir origens pelas mensagens', String(e)));
  setTimeout(rodar, 180_000).unref();
  setInterval(rodar, 30 * 60_000).unref();
}
// Estúdio de agentes de IA e "IA atende primeiro" (src/agentes-ia). Desligado, tudo segue com o agente de sempre.
const agentesIa = montarAgentesIa({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  pool,
  repo,
  cofre,
  agenda: agendas,
  baseGeral: () => base.texto(),
  jeito: jeitoVigente /* serena-config */,
  padrao: agente,
  chaveGeral: (p) => (p === 'openai' ? conexoes.get('openaiApiKey') : conexoes.get('anthropicApiKey')) || undefined,
  claudeGeral: claude,
  claudeComChave: (chave) => medirCliente(new Anthropic({ apiKey: chave }), (r) => anotarUso(r), () => porteiroIa()),
  // Agentes do estúdio na OpenAI: também medidos e com porteiro.
  embrulhar: (c) => medirCliente(c, (r) => anotarUso(r), () => porteiroIa()),
  sintonia: () => sintonia,
  tags: tagsParaAgentes(tags, repo),
  moverEtapa: moverEtapaPara({ funis, armazemTags, empresaId: cfg.SINTONIA_EMPRESA_ID, repo, comConversa: (id, fn) => sintonia.comConversa(id, fn) }),
  modeloComandos: cfg.SINTONIA_MODELO,
  crm: () => crmIa /* ia-completa */,
  log,
});
// Correções da equipe às sugestões viram aprendizados para a gestão aprovar.
observarEventos(repo, (e) => void agentesIa.controle.aoEvento(e));
/* serena-chave: "IA atende primeiro" não escolhe agente com a Serena pausada (a conversa nova nasce com a equipe). */
const modoInicialAgentes = portao.modoInicial((c: import('./domain.js').Conversa, agora: Date) => agentesIa.modoInicial(c, agora));

/* robustez: fila própria da IA (src/app/fila-ia.ts): a mensagem aparece na tela na hora e a IA pensa por trás,
   com SINTONIA_PARALELO_IA conversas ao mesmo tempo. SINTONIA_FILA_IA=0 volta ao jeito antigo (pensa dentro da entrada). */
const filaIa = process.env.SINTONIA_FILA_IA === '0' ? undefined : new FilaIa({ pensar: (id) => sintonia.pensar(id), paralelo: cfg.SINTONIA_PARALELO_IA, log });
/* ia-completa: transcrição (usada pela tela da conversa e pela IA, que ouve os áudios antes de responder). */
const transcricoes = pool ? new TranscricoesPostgres(pool) : new TranscricoesMemoria();
const transcritor = new TranscritorComReserva(cfg.WHISPER_URL ? new TranscritorLocal(cfg.WHISPER_URL) : null, new TranscritorOpenAI(() => conexoes.get('openaiApiKey')), () => Boolean(conexoes.get('openaiApiKey')));
const transcricaoLigada = () => Boolean(cfg.WHISPER_URL || conexoes.get('openaiApiKey'));
/* disputa: puxar o lead (IA × equipe), trava da IA até agendar e placar. Desligada até a gestão ligar. */
let nomeIaDisputa = 'Serena';
const lerNomeIaDisputa = () => void empresa.configIa().then((c) => { nomeIaDisputa = c.assinatura.texto || 'Serena'; }).catch(() => undefined);
lerNomeIaDisputa();
setInterval(lerNomeIaDisputa, 60_000).unref();
/** Quem da linha de frente pode puxar esta conversa e está "Disponível para atender". */
const quemPodePuxar = async (c: import('./domain.js').Conversa) => {
  const elegiveis = await rodizio.elegiveis(c, { ligado: true, regra: 'rodizio', participantes: [] });
  const livres = new Set(await disponiveisPresenca(presencas, elegiveis.map((u) => u.id)));
  return elegiveis.filter((u) => livres.has(u.id));
};
const disputa = new Disputa({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemDisputaPostgres(pool) : new ArmazemDisputaMemoria(),
  repo,
  sintonia: () => sintonia,
  alguemDisponivel: async (c) => (await quemPodePuxar(c)).length > 0,
  avisar: async (c, l, segundos) => {
    const nome = c.nome?.trim() || `+${c.telefone}`;
    for (const u of await quemPodePuxar(c)) {
      /* notificacoes-simples: frase curta e calma (sem contagem regressiva no título) */
      await notificador.avisarPessoa(u.id, { tipo: 'lead_parado', titulo: `Novo lead disponível: ${nome}`, texto: `Quem puxar primeiro (em até ${segundos} s) fica com o atendimento.`, conversaId: c.id, chave: `disputa:${l.id}` }).catch(() => false);
    }
  },
  agendar: (quando, fn) => void setTimeout(fn, Math.max(0, quando.getTime() - Date.now()) + 500).unref(),
  nomeIa: () => nomeIaDisputa,
  log,
});
observarEventos(repo, (e) => disputa.aoEvento(e));

/* api-oficial: modelos do WhatsApp oficial (criar, situação, kit sugerido), uso automático fora da janela de 24 h e custo. */
const apiOficial = new ApiOficial({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemApiOficialPostgres(pool) : new ArmazemApiOficialMemoria(),
  contas: () =>
    idsUnidades().flatMap((u) => {
      const conta = conexoes.contaMeta(u);
      return conta ? [{ unidade: u, nome: unidadeDe(u).nome, phoneNumberId: conta.phoneNumberId, token: conta.token, ...(conta.wabaId ? { wabaId: conta.wabaId } : {}), emUso: conexoes.canalDaUnidade(u) === 'meta' }] : [];
    }),
  empresaNome: () => identidade(cfg.SINTONIA_EMPRESA_ID).nome,
  estiloKit: () => (cfg.SINTONIA_EMPRESA_ID === EMPRESA_IMPERIO ? 'salao' : 'geral'),
  confirmacoesKit: async () =>
    (await jeitoAtender.atual()).mensagens.confirmacao.filter((c) => c.texto.trim()).map((c) => ({ unidade: c.unidade, nomeUnidade: unidadeDe(c.unidade).nome, texto: c.texto })),
  finalidadesExtras: async () => {
    const lista: FinalidadeExtra[] = [];
    const cfgF = await followup.config();
    for (const cad of cfgF.cadencias) {
      let horas = 0;
      cad.passos.forEach((passo, i) => {
        horas += passo.esperaHoras;
        const quando = horas >= 24 ? `${Math.round(horas / 24)} dia(s)` : horas >= 1 ? `${Math.round(horas)} h` : `${Math.round(horas * 60)} min`;
        lista.push({ id: `cadencia:${cad.id}:${i}`, grupo: 'Follow-up', nome: `${NOME_CADENCIA[cad.id]} — mensagem ${i + 1} (${quando})`, texto: passo.texto, fontes: ['primeiro_nome', 'servico', 'unidade', 'data', 'hora'], cadencia: { situacao: cad.id, passo: i, horas } });
      });
    }
    for (const a of await automacoes.listar()) {
      for (const m of mensagensDaAutomacao(a)) {
        lista.push({ id: m.finalidade, grupo: /p[oó]s-venda/i.test(a.nome) ? 'Pós-venda' : 'Automações', nome: `${a.nome} — mensagem ${m.n + 1}`, texto: m.texto, fontes: ['primeiro_nome', 'unidade', 'atendente'], automacao: { id: a.id, nome: a.nome, mensagem: m.n } });
      }
    }
    return lista;
  },
  log,
});
setInterval(() => void apiOficial.tick().catch((e) => log('Falha ao atualizar os modelos do WhatsApp oficial', String(e))), 5 * 60_000).unref();

/* token-instagram: o token do login do Instagram vale 60 dias; a Sintonia troca por um novo toda semana. */
const tokenInstagram = new RenovadorTokenInstagram({ conexoes, avisar: (a) => notificador.avisarGestao({ ...a, vista: 'conexoes' }), log });
setInterval(() => void tokenInstagram.tick().catch((e) => log('Falha ao renovar o token do Instagram', (e as Error).name)), 15 * 60_000).unref();

/* conversa-unica: a mesma cliente numa conversa só (outro chip, outra unidade, Instagram/Messenger), junção e "Responder por" */
const conversaUnica = new ConversaUnica({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  repo,
  armazem: pool ? new ArmazemConversaUnicaPostgres(pool) : new ArmazemConversaUnicaMemoria(repo as RepositorioMemoria),
  tags: armazemTags,
  funis: { garantirNoSistema: (c) => funis.garantirNoSistema(c) },
  nomeUnidade: (id) => unidadeDe(id, cfg.SINTONIA_EMPRESA_ID).nome,
  // "(71) 99999-8888" do número da loja (o mesmo do filtro de origem); no Instagram, o @ da cliente.
  descreverCanal: async (p) => {
    if (p.tipo === 'instagram' || p.tipo === 'messenger') {
      const n = numeros.find((x) => x.canalId === p.canalId);
      const perfil = n?.canal.perfil ? await n.canal.perfil(p.canalId, p.endereco).catch(() => undefined) : undefined;
      if (p.tipo === 'instagram') return perfil?.usuario ? `@${perfil.usuario}` : perfil?.nome;
      return perfil?.nome;
    }
    return (await canaisOrigem.listar().catch(() => [])).find((x) => x.canalId === p.canalId)?.descricao;
  },
  log,
});

/* chips gerais (dono 23/12): chip que só volta com outro QR Code não segura conversa nem é escolhido para enviar. */
const chipForaDoAr = (canalId: string): boolean => {
  const s = whatsappSaude.canal(canalId);
  return Boolean(s && (s.precisaParear || s.estado === 'desligado'));
};
const sintonia = new Sintonia({
  conversaUnica: { config: () => conversaUnica.config(), descreverCanal: (p) => conversaUnica.descrever(p) } /* conversa-unica */,
  enviosParados: () => conexoes.get('enviosParados') === '1', // parar-envios
  descadastrado: async (tel) => (transmissoes ? transmissoes.descadastrado(tel) : false),
  chipForaDoAr,
  modelosOficiais: { resolver: (p) => apiOficial.resolver(p), registrarEnvio: (p) => apiOficial.registrarEnvio(p) } /* api-oficial */,
  disputa,
  filaIa,
  /* ia-completa: junta mensagens seguidas (só com a fila da IA, que pensa por trás); ouve áudio e vê foto; CRM; custo. */
  juntarMs: filaIa ? Number(process.env.SINTONIA_JUNTAR_MS ?? 3500) : 0, // dono 28/11: responde mais rápido
  ...(process.env.SINTONIA_VOZ_URL ? { voz: new VozKokoro(process.env.SINTONIA_VOZ_URL) } : {}),
  ...(pool ? { apagadasParaTodos: async (id: string) => new Set((await pool!.query<{ mensagem_id: string }>("select mensagem_id from sintonia.mensagem_extras where conversa_id = $1 and apagada = 'todos'", [id])).rows.map((r) => r.mensagem_id)) } : {}),
  percepcao: new PercepcaoIa({ repo, transcricoes, transcritor, transcricaoLigada, log, baixar: (id) => midias.garantir(id) }), /* midia-sob-demanda */
  crmIa,
  guardaCusto,
  equipeAgora: (c) => cobertura.equipeAgora(c),
  rastreio,
  ganchos,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  repo,
  numeros,
  // Porteiro do plano da IA: sem plano, fora da janela ou sem cota, a conversa fica para a equipe.
  agente: comPorteiro(agentesIa.agente, { planos, empresaId: cfg.SINTONIA_EMPRESA_ID, log }),
  modoInicial: modoInicialAgentes,
  /* robustez: sem chave da IA, a IA não é chamada e a conversa nova nasce com a equipe.
     serena-chave: o mesmo com a Serena pausada; e quem escreveu durante a pausa e esperou mais de 30 min fica com a equipe. */
  iaDisponivel: (c) => portao.iaParaResposta(c) /* ia-so-aqui: a conversa com a Serena ligada só para ela responde */,
  respostaVencida: (c, agora) => !chaveSerena.liberadaNesta(c) && chaveSerena.respostaVencida(c, agora),
  log,
  trava,
  midias,
  midiaSobDemanda,
  configIa: async () => regrasDaConfig(await empresa.configIa()),
  assinaturaIa: async () => (await empresa.configIa()).assinatura, /* assinatura da IA */
  tabelasAgendamento: async () => (await empresa.configIa()).tabelaAgendamento, /* tabela-fim */
  pixIa: { disponivel: (c) => pix.disponivelIa(c), cobrar: (c, a, e) => pix.cobrarIa(c, a, e) }, /* pix-sinal */
  pausaEntrePartes: pausaDigitandoAtual /* serena-regras: "digitando…" entre uma mensagem e outra (serena-config: tempo do Jeito de atender) */,
  /* dono 01/12: no QR Code, 1,2 a 3,5 s "lendo" antes de digitar e o "digitando…" varia de 80% a 125% (risco de banimento) */
  nomeIa: async () => (await empresa.configIa()).assinatura.texto || 'Serena' /* dono 01/12: "Serena está digitando…" */,
  humanizarQr: { leituraMs: () => 1200 + Math.random() * 2300, variacao: () => 0.8 + Math.random() * 0.45 },
  jeitoAtender: () => jeitoAtender.atual() /* serena-config: emojis permitidos e máximo de mensagens */,
  tagsIa: tagsDaIa,
  motor: (c) => followup.motor(c),
  regrasFunil: () => regrasFunil.regrasMotor() /* funil-atendimento */,
  aoAgendarPelaIa: (c, ag, outra) => avisarGrupoAgenda(c, ag, outra) /* dono 02/12: grupo "Avaliação e agenda" */,
  avisarEquipe: async (texto) => {
    if (MENSAGENS_AUTOMATICAS_PAUSADAS) return; // o sininho da Sintonia continua avisando
    // Aviso vai para os mesmos números do relatório, pelo primeiro número real conectado.
    const n = numeros.find(ehReal);
    if (!n) return;
    // enviarAvulso: o eco do WhatsApp não volta como "equipe respondeu pelo celular".
    for (const destino of destinosRelatorio()) await sintonia.enviarAvulso(n, destino, texto);
  },
});

aoTrocarChaveIa = () => sintonia.liberarIa();
conversaUnica.ligar(sintonia); /* conversa-unica */

/* automacao-vendas: rodízio automático de leads entre quem está "Disponível para atender", por unidade. */
const acessosRodizio = acessosPara(contas);
const rodizio = new Rodizio({
  armazem: pool ? new ArmazemRodizioPostgres(pool) : new ArmazemRodizioMemoria(repo),
  contas,
  presencas,
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  sintonia: () => sintonia,
  // Só quem tem "Responder clientes" (perfil do papel + ajustes da pessoa) entra no rodízio.
  podeResponder: async (u) => {
    if (!acessosRodizio) return resolverPermissoes(u.papel).responder;
    const [perfis, extras] = await Promise.all([acessosRodizio.perfis(u.empresaId), acessosRodizio.extras(u.id)]);
    return resolverPermissoes(u.papel, perfis[u.papel], extras.ajustes).responder;
  },
  ehDemo: async (id) => (await armazemDemo.conversasDemo(cfg.SINTONIA_EMPRESA_ID)).has(id),
  novosNoRodizio: () => disputa.rodizioDeNovos() /* disputa */,
  log,
});
observarEventos(repo, (e) => rodizio.aoEvento(e));

/* ia-completa: a IA cobre quem saiu do ar (fim do turno, almoço) e sabe quantas pessoas estão atendendo agora. */
const cobertura = new CoberturaIa({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemCoberturaPostgres(pool) : new ArmazemCoberturaMemoria(),
  repo,
  contas,
  presencas,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  temIa: async (c) => !sintonia.iaPausadaAte() && (await portao.iaPara(c)) /* serena-chave: pausada, não passa para a IA */,
  reavaliar: (id) => sintonia.reavaliar(id),
  podeAtender: async (u) => {
    if (!acessosRodizio) return resolverPermissoes(u.papel).responder;
    const [perfis, extras] = await Promise.all([acessosRodizio.perfis(u.empresaId), acessosRodizio.extras(u.id)]);
    return resolverPermissoes(u.papel, perfis[u.papel], extras.ajustes).responder;
  },
  finalizadas: (ids) => armazemNps.ultimasFinalizacoes(ids),
  permitido: () => disputa.coberturaPermitida() /* disputa: sinal "indisponível" */,
  log,
});

/* grupos: Conversas de grupo (grupos do WhatsApp pela API não oficial), em tabelas próprias. */
const armazemGrupos = pool ? new ArmazemGruposPostgres(pool) : new ArmazemGruposMemoria();
const grupos = new Grupos({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: armazemGrupos,
  numeros: () => numeros,
  admin: () => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave) : undefined;
  },
  log,
});

/* comentarios (dono 29/11, teste): comentários do Instagram e da Página do Facebook na aba Comentários.
 * Desligada até a gestão ligar (Mais › Atendimento › Comentários das redes). A Serena sugere a resposta; com
 * "IA responde comentários" ligado (comentarios-ia), responde sozinha com as regras da empresa. */
const comentarios = new Comentarios({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemComentariosPostgres(pool) : new ArmazemComentariosMemoria(),
  conta: (rede) => {
    const c = contaDaRede(conexoes, rede === 'facebook' ? 'messenger' : 'instagram');
    return c ? { ...c, rede } : undefined;
  },
  avisar: async (a) => {
    const vistaUnidade = { empresaId: cfg.SINTONIA_EMPRESA_ID, unidade: a.unidade, responsavelId: undefined } as unknown as import('./domain.js').Conversa;
    await notificador.avisarEquipe({ titulo: a.titulo, texto: a.texto, chave: 'comentarios-novos', agrupar: true, vista: 'comentarios', tipo: 'comentario', para: (u) => podeVerComentario(u, vistaUnidade) });
  },
  sugerir: async (p) => {
    if (!iaLigada) throw Object.assign(new Error('A Serena está desligada: ligue a IA em Conexões para ter sugestões.'), { statusCode: 409 });
    const conhecimento = (await base.texto().catch(() => '')).slice(0, 6000);
    const resp = await claude.beta.messages.create({
      model: cfg.SINTONIA_MODELO,
      max_tokens: 400,
      system: `Você é a Serena, atendente da empresa. Escreva UMA sugestão de resposta para um comentário ${p.respostaPrivada ? 'que será respondido no privado (Direct/Messenger)' : 'público'} no ${p.rede === 'instagram' ? 'Instagram' : 'Facebook'}${p.anuncio ? ' (o post é um anúncio)' : ''}. ` +
        'Português do Brasil, simpática, curta (até 2 frases), sem inventar preço, horário ou promoção que não esteja no conhecimento. ' +
        (p.respostaPrivada ? 'Agradeça o comentário e continue a conversa com uma pergunta simples. ' : 'Se a pessoa pedir preço ou dados pessoais, convide para continuar no Direct/Messenger. ') +
        'Responda só com o texto da resposta, sem aspas.' + (conhecimento ? `\n\nConhecimento da empresa:\n${conhecimento}` : ''),
      messages: [{ role: 'user', content: `${p.legenda ? `Publicação: ${p.legenda}\n` : ''}Comentário de ${p.autor}: ${p.texto.slice(0, 1500)}` }],
    });
    // pergunta-bonita: resposta de comentário é uma só: o "---" vira linha em branco.
    return semSeparador(resp.content.filter((x): x is Anthropic.Beta.Messages.BetaTextBlock => x.type === 'text').map((x) => x.text).join('\n').trim());
  },
  /* comentarios-ia: a IA respondendo sozinha. Usa o jeito de atender e a base; o uso entra no plano (porteiro) e na
   * guarda de custo por pessoa (a chave "comentario:<rede>:<autor>" faz o papel da conversa). */
  ia: {
    ativa: () => iaLigada && portao.iaAtiva() && !chaveSerena.pausada(),
    conhecimento: () => base.texto(),
    decidir: async (p, chave) => {
      const [jeito, c] = await Promise.all([jeitoAtender.atual(), empresa.configIa()]);
      return comContexto({ conversaId: chave, origem: 'comentarios' }, () => decidirComClaude(claude, cfg.SINTONIA_MODELO, { ...p, jeito, nome: c.assinatura.texto || 'Serena' }));
    },
    limpar: (t) => sanitizadorDoJeito(jeitoAtender.ultimo())(limparMarkdown(semSeparador(t))),
    custo: (chave) => guardaCusto.situacao(chave),
  },
  conversas: {
    temCanal: (canalId) => numeros.some((n) => n.canalId === canalId),
    importar: (m) => sintonia.importarHistorico(m),
    repo,
    comConversa: (id, fn) => sintonia.comConversa(id, fn),
    gravarOrigem: (id, toque, o, modo) => armazemRastreio.gravarOrigem(id, toque, o, modo),
  },
  log,
});

/* comentarios-ia: a cada 15 s, responde os comentários cuja espera ("atraso humano") já passou. */
setInterval(() => void comentarios.processarIa().catch((e) => log('Comentários: falha na volta da IA', String(e))), 15_000).unref();

const trabalhador = new Trabalhador({ fila, processar: (m) => sintonia.receber(m), paralelo: cfg.SINTONIA_PARALELO, log });

// Por qual número a unidade fala: o real; o de teste só enquanto nenhum número real estiver conectado.
const canalDaUnidade = (unidade: import('./domain.js').UnidadeId): { canalId: string } | { erro: string } => {
  // unidade-cliente: o número da unidade, ou o chip sem amarra (atende todas); o de teste só sem número real.
  const n = numeroParaUnidade(numeros.filter((x) => !ehCanalSocial(x.canalId) && !chipForaDoAr(x.canalId)), unidade, ehReal);
  if (n) return { canalId: n.canalId };
  return { erro: 'Esta unidade ainda não tem WhatsApp conectado. Conecte o número em Conexões.' };
};

const acessosApi = acessosPara(contas);
/* integracoes: chaves de API, API pública (/api/v1), webhooks de saída e MCP (/mcp). Só lê os eventos: não muda ninguém. */
const producao = process.env.NODE_ENV === 'production';
const integracoes = montarIntegracoes({
  armazem: pool ? new ArmazemIntegracoesPostgres(pool) : new ArmazemIntegracoesMemoria(),
  cofre,
  repo,
  sintonia,
  canalDa: canalDaUnidade,
  modoInicial: modoNovo /* serena-chave */,
  contatos: armazemContatos,
  origens: rastreio.armazem /* formulário do site */,
  tags: (e) => (e === tags.empresaId ? tags : undefined),
  funis: (e) => (e === funis.empresaId ? funis : undefined),
  pool,
  contas,
  /* ponte-rainha: "240643"/"222074" (estabelecimento no Trinks) → unidade da Sintonia */
  unidadeDoEstabelecimento: (id) => agendas.configs().find((c) => String(c.local ?? '') === id)?.unidade as never,
  nomes: {
    funil: async (id) => (await funis.listar()).find((f) => f.id === id)?.nome,
    etapa: async (id) => (await armazemTags.buscar(id))?.nome,
  },
  producao,
  // Só em desenvolvimento: deixa testar webhook em http://localhost.
  permitirLocal: !producao && process.env.WEBHOOKS_PERMITIR_LOCAL === '1',
  avisar: (a) => notificador.avisarGestao(a),
  /* robustez: mensagem pela API v1 exige que quem criou a chave ainda tenha "Responder". */
  podeResponder: async (usuarioId) => {
    const u = await contas.buscarPorId(usuarioId);
    if (!u || !u.ativo) return false;
    const ac = acessosApi;
    if (!ac) return resolverPermissoes(u.papel).responder;
    const [perfis, extras] = await Promise.all([ac.perfis(u.empresaId), ac.extras(u.id)]);
    return resolverPermissoes(u.papel, perfis[u.papel], extras.ajustes).responder;
  },
  log,
});
observarEventos(repo, (e) => integracoes.aoEvento(e));
/* rastreio-agendado: webhook "lead.agendou" (para quem prefere montar o fluxo no n8n) */
webhookAgendouCapi = (c, dados) => integracoes.webhooks.emitir(c.empresaId, 'lead.agendou', { conversa: resumoConversa(c), ...dados });

/* atendimento-extra: quem marca ou desmarca pelo link de agendamento avisa a dona do link e a gestão (sino + push);
 * o contato recebe a confirmação e o lembrete pelo WhatsApp (conversa do número, ou uma nova no primeiro número conectado). */
const avisosReuniao = pool
  ? new AvisosReuniao({
      pool,
      log,
      urlPublica: () => process.env.SINTONIA_URL_PUBLICA,
      avisarPessoa: (id, a) => notificador.avisarPessoa(id, a),
      avisarGestao: (a) => notificador.avisarGestao(a),
      aoAgendou: (reuniaoId, conversaId) => automacoes.aoAgendouOnline(conversaId, reuniaoId), // automacao-vendas
      whatsapp: async (telefone, nome, texto) => {
        const n = numeros.find(ehReal);
        if (!n) return undefined;
        const agora = new Date();
        // unidade-cliente: a conversa que a cliente já tem (qualquer unidade); senão nasce sem unidade (chip sem amarra).
        const ja = (await repo.conversasDoTelefone?.(cfg.SINTONIA_EMPRESA_ID, telefone).catch(() => []))?.find((x) => !x.juntadaEm);
        const r = await repo.buscarOuCriarConversa({ empresaId: cfg.SINTONIA_EMPRESA_ID, unidade: ja ? ja.unidade : unidadeDeEntrada(n), canalId: ja ? ja.canalId : n.canalId, telefone: ja ? ja.telefone : telefone, nome, agora });
        if (r.nova) {
          await repo.registrarEvento({ tipo: 'conversa_nova', conversaId: r.conversa.id, unidade: r.conversa.unidade, em: agora, dados: { origem: 'agendamento_online' } });
          await sintonia.mudarModo(r.conversa.id, (await modoInicialAgentes(r.conversa, agora)) ?? (await modoNovo())); /* serena-chave */
        }
        await sintonia.comConversa(r.conversa.id, async (c) => {
          await sintonia.enviarAutomatico(c, texto, 'Agendamento online', { resposta: true });
          await repo.salvarConversa(c);
        });
        return { conversaId: r.conversa.id };
      },
    })
  : undefined;

/* robustez: histórico do WhatsApp ao conectar em lotes, com o estado no banco (continua depois de reiniciar). */
const importadorHistorico = pool
  ? new ImportadorHistorico({ fila: new FilaHistoricoPostgres(pool), importar: (m) => sintonia.importarHistorico(m), log })
  : undefined;
/* puxar-historico: busca na Evolution tudo o que ela guardou do número e põe na mesma fila (nada se perde). */
const puxarHistorico = importadorHistorico
  ? new PuxarHistorico({
      admin: () => {
        const url = conexoes.get('evolutionUrl');
        const chave = conexoes.get('evolutionApiKey');
        return url && chave ? new EvolutionAdmin(url, chave) : undefined;
      },
      receber: (i, m) => importadorHistorico.receber(i, m),
      log,
    })
  : undefined;
/* meta-historico: conversas antigas do Instagram (Direct) e do Facebook (Messenger) ao conectar, com o andamento no banco. */
/* trocar-numero: outro número conectado num canal (Manter / Arquivar / Apagar as conversas do anterior) */
const trocaNumero = new TrocaNumero({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemNumerosPostgres(pool) : new ArmazemNumerosMemoria(),
  limpeza: pool ? new LimpezaNumeroPostgres(pool) : new LimpezaNumeroMemoria(repo as RepositorioMemoria),
  auditoria,
  canais: () => conexoes.numeros().map((n) => ({ canalId: n.canalId, unidade: n.unidade, amarrado: n.amarrado === true })), /* unidade-cliente */
  log,
});
const historicoMeta = new HistoricoMeta({
  armazem: pool ? new ArmazemHistoricoMetaPostgres(pool) : new ArmazemHistoricoMetaMemoria(),
  conta: (rede) => contaHistoricoMeta(conexoes, rede),
  importar: (m) => sintonia.importarHistorico(m),
  pausaMs: 400,
  log,
});
/* perdas-saude: conta bloqueada por muitas tentativas de senha errada: a dona fica sabendo pelo sino e pelo e-mail. */
async function avisarContaBloqueada(u: Usuario, b: BloqueioConta): Promise<void> {
  const hora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Bahia' }).format(new Date(b.ate));
  const texto = `Alguém errou a senha da sua conta ${b.erros} vezes seguidas. Por segurança, ela ficou bloqueada até ${hora}. Se não foi você, troque a senha (Minha conta ou "Esqueci minha senha").`;
  await notificador.avisarPessoa(u.id, { titulo: 'Tentativas de entrar na sua conta', texto, chave: `login-bloqueado-${u.id}-${Math.floor(b.ate / 60_000)}` }).catch(() => false);
  if (email && (await email.temContaAtiva().catch(() => false))) {
    const html = `<!doctype html><html lang="pt-BR"><body style="font-family:Arial,sans-serif;color:#0b1f33;line-height:1.6"><p>Olá, ${escaparHtml(u.nome.split(/\s+/)[0] || u.nome)}!</p><p>${escaparHtml(texto)}</p><p style="color:#5b6b7c;font-size:13px">Sintonia</p></body></html>`;
    await email.enviarSistema({ para: u.email, nome: u.nome, assunto: 'Tentativas de entrar na sua conta do Sintonia', html, texto }).catch((e) => log('Aviso de conta bloqueada: o e-mail não saiu', String(e)));
  }
}
const escaparHtml = (t: string) => t.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
/* usuarios: um só armazém de perfis (Conta › Perfil e o telefone que a gestão usa para mandar o convite pelo WhatsApp). */
const perfisUsuario = pool ? new ArmazemPerfisPostgres(pool) : new ArmazemPerfisMemoria();
/* menu-mensagem: segurar uma mensagem (reagir, responder citando, encaminhar, editar, apagar, fixar, favoritar, nota, traduzir) */
const acoesMensagem = criarAcoesMensagem({
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new AcoesMensagemPostgres(pool) : new AcoesMensagemMemoria(),
  sintonia,
  contatos: armazemContatos,
  auditoria,
  transcritas: async (id) => new Set((await transcricoes.daConversa(id)).map((t) => t.mensagemId)),
  ia: { claude, modelo: cfg.SINTONIA_MODELO, ligada: () => iaLigada },
  log,
});
/* agendar-cliente: base local de clientes da agenda (busca do "Para quem é?") e vínculo conversa ↔ cadastro (Agendar e IA). */
const clientesAgenda = pool ? new BaseClientesAgendaPostgres(pool) : new BaseClientesAgendaMemoria();
definirBaseClientesAgenda(clientesAgenda);
/* dono 03/12: a Serena também sabe dos horários que a SINTONIA registrou para este número (recepção pela ponte do
   Espaço Rainha, equipe, ela mesma), mesmo quando o cadastro da agenda não aparece pelo telefone. Vale o último registro
   de cada horário (remarcado/cancelado depois não conta). */
if (pool) {
  const pg = pool;
  definirAgendaInterna(async (c) => {
    const dig = c.telefone.replace(/[^0-9]/g, '').slice(-8);
    if (dig.length < 8) return null;
    const { rows } = await pg.query<{ inicio: string; unidade: string | null }>(
      `with ev as (
         select coalesce(e.dados->>'trinksId', e.dados->>'agendamentoId', e.dados->>'inicio') as chave, e.dados->>'inicio' as inicio,
                coalesce(e.dados->>'status', '') as status, e.tipo, e.em,
                coalesce(nullif(e.dados->>'unidade', ''), c.unidade) as unidade
           from sintonia.eventos e join sintonia.conversas c on c.id = e.conversa_id
          where c.empresa_id = $1 and right(regexp_replace(c.telefone, '[^0-9]', '', 'g'), 8) = $2
            and e.tipo like 'agendamento%' and e.dados->>'inicio' is not null
       ), ult as (select distinct on (chave) * from ev order by chave, em desc)
       select inicio, unidade from ult
        where inicio::timestamptz > now() and status not in ('cancelado', 'faltou') and tipo not in ('agendamento_cancelado')
        order by inicio::timestamptz limit 1`,
      [c.empresaId, dig],
    );
    const r0 = rows[0];
    return r0 ? { inicio: new Date(r0.inicio), unidade: (r0.unidade || c.unidade) as import('./domain.js').UnidadeId } : null;
  });
}
/* meta-trinks (dono 01/12): a meta do mês do Dashboard conta os agendamentos cadastrados no mês no Trinks de todas as
   unidades (src/agenda/meta-mes.ts). Entra pelo aviso (webhook) do Trinks, pelo que o espelho e a importação já leem e,
   só sem aviso, por uma leitura de reserva bem espaçada. Não grava evento de agendamento: só a contagem.
   SINTONIA_META_AGENDA=0 desliga (o cartão volta a contar só os da Sintonia). */
const metaMes =
  process.env.SINTONIA_META_AGENDA === '0'
    ? null
    : new MetaMesAgenda({
        empresaId: cfg.SINTONIA_EMPRESA_ID,
        fonte: agendas,
        armazem: pool ? new ArmazemMetaMesPostgres(pool) : new ArmazemMetaMesMemoria(),
        // Sem o espelho, a leitura de reserva dos próximos 14 dias é de hora em hora; com ele, só se ele não leu em 3 h.
        pertoMaxMs: (process.env.SINTONIA_ESPELHO === '0' ? 1 : 3) * 60 * 60_000,
        log,
      });
if (metaMes) {
  await metaMes.carregar().catch((e) => log('Meta do mês: falha ao ler a contagem guardada', String(e)));
  definirMetaMes(metaMes);
  metaMes.iniciar();
}
const app = criarServidor({
  aoAgendarPeloCrm: async (id) => {
    const c = await repo.buscarConversa(id);
    if (c) await agendamentoMensagem.finalizarAgendado(c);
  },
  confirmacaoDaUnidade: async (u) => (await jeitoAtender.atual()).mensagens.confirmacao.find((c) => c.unidade === u && c.texto.trim())?.texto ?? null /* dono 01/12 */,
  serenaPausada: () => chaveSerena.pausada() /* ia-so-aqui */,
  serenaPausaDesde: () => { const p = chaveSerena.atual(); return p.pausada ? (p.em ?? null) : undefined; } /* dono 02/12: filtro IA atendendo */,
  clientesAgenda,
  disputa /* disputa */,
  acoesMensagem /* menu-mensagem */,
  /* banco-seguranca: auditoria das ações sensíveis, LGPD (exportar/apagar dados de cliente) e CSP (SINTONIA_CSP) */
  ...(portaDemo ? { portaDemo: { ...portaDemo, cookieSeguro: cfg.COOKIE_SEGURO === '1' } } : {}), /* aplicativos: conta de teste das lojas */
  protecao: { empresaId: cfg.SINTONIA_EMPRESA_ID, auditoria, ...(pool ? { dadosCliente: new DadosCliente(pool) } : {}), https: cfg.COOKIE_SEGURO === '1', csp: modoCsp() },
  ...(importadorHistorico ? { historico: importadorHistorico } : {}),
  ...(puxarHistorico ? { puxarHistorico } : {}),
  /* aud-numeros: mensagem ao vivo de contato "@lid" sem número: o servidor completa com o mapa da Evolution */
  mapaLid: (instancia: string) => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave).mapaLid(instancia) : Promise.resolve(new Map<string, string>());
  },
  sintonia,
  repo,
  log,
  /* contato-equipe: "Mover para Equipe": nome/foto de quem é usuária (telefone do perfil) e o que para ao mover */
  contatoEquipe: {
    pessoas: async (empresaId: string) => {
      const tel = telefonesDosPerfis(perfisUsuario);
      const gente = (await contas.listarUsuarios(empresaId)).filter((u) => u.ativo);
      return Promise.all(gente.map(async (u) => ({ id: u.id, nome: u.nome, telefone: await tel.de(u.id).catch(() => '') })));
    },
    aoMover: async (c, quem) => {
      const motivo = `Foi para Equipe (${quem.nome}).`;
      await radar.tirar(c.id, { nome: quem.nome }).catch((e) => log('contato-equipe: falha ao tirar do radar', String(e)));
      await automacoes.pararDaConversa(c, motivo).catch((e) => log('contato-equipe: falha ao parar automações', String(e)));
      const b = await bots.daConversa(c.id).catch(() => undefined);
      if (b?.ativa) await bots.cancelar(b.ativa.id, motivo).catch((e) => log('contato-equipe: falha ao parar o bot', String(e)));
    },
  },
  auth: { contas, cookieSeguro: cfg.COOKIE_SEGURO === '1', ...(email ? { recuperacao: recuperacaoPorEmail(email, log) } : {}), avisarBloqueio: avisarContaBloqueada /* perdas-saude */, telefones: telefonesDosPerfis(perfisUsuario) /* usuarios */ },
  fila: { fila, avisar: () => trabalhador.avisar(), ...(filaIa ? { ia: () => filaIa.situacao() } : {}), ...(reservaEntrada ? { reserva: () => reservaEntrada!.pendentesNaReserva() } : {}) },
  contatos: { armazem: armazemContatos, empresaId: cfg.SINTONIA_EMPRESA_ID },
  get agenda() {
    return agendaLigada ? agendas : undefined;
  },
  get evolution() {
    /* vistos: avisos de entrega/leitura/áudio ouvido da Evolution (messages.update), como na API oficial */
    return {
      canal: evolution,
      token: conexoes.get('webhookToken'),
      status: async (lista: StatusRecebido[]) => {
        const n = await sintonia.statusRecebidos(lista);
        await transmissoes?.statusRecebidos(lista).catch((e) => log('Falha nos avisos de entrega das transmissões', String(e)));
        return n;
      },
    };
  },
  grupos,
  aoReuniao: integracoes.aoReuniao,
  avisosReuniao, // atendimento-extra
  conexoes: {
    conexoes,
    agendas,
    trocaNumero /* trocar-numero */,
    historicoMeta /* meta-historico */,
    sincronizarGrupos: () => grupos.sincronizar(),
    avisoTrinks: () => ({ ultimo: metaMes?.ultimoAviso() ?? null, desdeQueSubiu: metaMes?.avisos ?? 0 }) /* meta-trinks */,
    testarIA: async (chave) => {
      await new Anthropic({ apiKey: chave }).models.list({ limit: 1 });
    },
    testarOpenAI: async (chave) => {
      const r = await fetch('https://api.openai.com/v1/models/whisper-1', { headers: { authorization: `Bearer ${chave}` }, signal: AbortSignal.timeout(15_000) });
      if (!r.ok) throw new Error(r.status === 401 ? 'Chave recusada pela OpenAI' : `OpenAI respondeu ${r.status}`);
    },
    testarTrinks: async (chave) => {
      const t = new ClienteTrinks({ apiKey: chave });
      const partes: string[] = [];
      let falhas = 0;
      for (const u of unidadesAgenda().filter((x) => agendas.config(x).escolha === 'trinks')) {
        const est = unidadeDe(u).trinksEstabelecimentoId;
        if (!est) { partes.push(`${unidadeDe(u).nome}: sem ID do estabelecimento`); continue; }
        try { partes.push(`${unidadeDe(u).nome}: ${(await t.listarProfissionais(est)).length} profissionais`); }
        catch (e) { falhas++; partes.push(`${unidadeDe(u).nome}: ${String((e as Error).message).slice(0, 80)}`); }
      }
      if (falhas && falhas === partes.length) throw new Error(partes.join(' · '));
      return { resumo: partes.join(' · ') };
    },
  },
  get meta() {
    // Lido a cada webhook: vale o que está na tela agora.
    return opcoesWebhookMeta(
      conexoes,
      { verifyToken: cfg.META_VERIFY_TOKEN, appSecret: cfg.META_APP_SECRET, temNumerosMeta: Boolean(meta) && cfg.numeros.some((n) => n.canal === 'meta') },
      async (lista) => {
        const n = await sintonia.statusRecebidos(lista);
        await transmissoes?.statusRecebidos(lista).catch((e) => log('Falha nos avisos de entrega das transmissões', String(e)));
        return n;
      },
      (avisos) => apiOficial.aoAvisoModelos(avisos) /* api-oficial */,
    );
  },
  sociais: {
    conexoes,
    canalDe: (canalId) => numeros.find((n) => n.canalId === canalId)?.canal,
    comentarios: (corpo, rede) => comentarios.aoWebhook(corpo, rede) /* comentarios */,
    /* lead-tiktok: o lead do formulário do TikTok vira lead/conversa (sem mensagem automática; origem "Formulário do TikTok") */
    aoLeadTikTok: async (leads, unidade) => {
      for (const l of leads) {
        await receberLeadTikTok({ empresaId: cfg.SINTONIA_EMPRESA_ID, repo, servico: integracoes.servico, origens: rastreio.armazem, log }, l, unidade)
          .catch((e) => log('Falha ao registrar lead do TikTok', { leadId: l.leadId, erro: String(e).slice(0, 200) }));
      }
    },
  },
  origens: (ids) => rastreio.selos(ids),
  /* filtros-servidor: filtros e contagens da lista de Conversas no banco */
  ...(pool ? { listaConversas: new ListaConversasPostgres(pool) } : {}),
  radarIds: async () => (await radar.listar()).map((x) => x.conversaId),
  selosTodos: () => rastreio.selos(),
  finalizadas: (ids) => armazemNps.ultimasFinalizacoes(ids),
  tiposCliente: (conversas) => perfisCliente.tiposDe(conversas) /* tipo-cliente */,
  notaLead /* nota-lead */,
  fotos: new Fotos(repo, (canalId) => numeros.find((n) => n.canalId === canalId)?.canal, undefined, log),
  situacao: () => ({
    iaLigada,
    serena: chaveSerena.paraTela() /* serena-chave: faixa "Serena pausada" nas telas */,
    agendaLigada,
    numerosReais: numeros.filter(ehReal).length,
    // Canais para "Novo contato": quais estão conectados (Instagram e Messenger só respondem quem chamou).
    canais: {
      whatsapp: numeros.some((n) => !ehCanalSocial(n.canalId)),
      instagram: Boolean(contaDaRede(conexoes, 'instagram')),
      messenger: Boolean(contaDaRede(conexoes, 'messenger')),
      tiktok: conexoes.get('tiktokLigado') === 'sim' || conexoes.get('tiktokLigado') === 'true',
    },
    agenda: {
      chave: Boolean(conexoes.get('trinksApiKey')),
      unidades: unidadesAgenda().map((u) => {
        const a = agendas.config(u);
        return { id: u, nome: a.nome, estabelecimento: Boolean(a.local), sistema: a.escolha, sistemaNome: a.sistemaNome, falta: a.aviso && !a.falta.length ? [a.aviso] : a.falta, pronta: a.pronta };
      }),
    },
  }),
  midias,
  notificacoes: { notificador, armazem: armazemNotificacoes, chaves: chavesPush },
  whatsappSaude,
  chamadas: { armazem: armazemChamadas, empresaId: cfg.SINTONIA_EMPRESA_ID },
  leituras,
  pessoais,
  layoutsPainel: pool ? new LayoutsPainelPostgres(pool) : new LayoutsPainelMemoria(),
  ...(pool ? { poolReunioes: pool, poolRotina: pool } : {}),
  presencas,
  /* ia-completa: "Disponível" desligado = a IA cobre as conversas da pessoa; ligado de novo = devolve. */
  aoMudarPresenca: (u, status) => cobertura.aoMudar(u, status),
  gestao: {
    tags,
    empresa,
    base,
    jeito: jeitoAtender /* serena-config */,
    iaLigada: () => iaLigada,
    tagsDaIa: () => tagsDaIa.nomes(),
    simularIa: (p) => simularResposta(agente, cfg.SINTONIA_EMPRESA_ID, { ...p, agora: new Date() }),
    metaAgenda: (u) => metaMes?.resumo(u) ?? null /* meta-trinks */,
    /* dono 02/12: agendamentos (cliente + dia) com o atendimento no mês, por unidade e situação. */
    atendimentosDoMes: (ini, fim, us) => contarAgendamentosDoMes(ini, fim, us, { todasSituacoes: true }), /* dono 02/12: agendamentos com atendimento no mês, cliente + dia, todas as situações (igual ao Espaço Rainha) */
  },
  clienteTeste: async ({ unidade, nome, telefone, texto, midia, anuncio }) => {
    const canalId = canalTesteDa(unidade);
    const agora = new Date();
    // Sem a chave da IA, a conversa de teste nasce em "Só eu" para a IA não ficar tentando responder.
    const { conversa, nova } = await repo.buscarOuCriarConversa({ empresaId: cfg.SINTONIA_EMPRESA_ID, unidade, canalId, telefone, nome, agora });
    if (nova) {
      // A conversa foi criada aqui (para nascer no modo certo): registra a chegada da cliente como num número real.
      await repo.registrarEvento({ tipo: 'conversa_nova', conversaId: conversa.id, unidade, em: agora, dados: { origem: 'cliente_teste' } });
      const inicial = await modoInicialAgentes(conversa, agora); /* serena-chave */
      await sintonia.mudarModo(conversa.id, inicial ?? (await modoNovo()));
      /* etapa-entrada: como num número real, a cliente nova chega na "Entrada de leads". */
      await sintonia.comConversa(conversa.id, async (c) => {
        if (c.etapa !== 'novo_lead') return;
        c.etapa = 'entrada';
        await repo.salvarConversa(c);
      });
    }
    // Mídia de teste: chega como se viesse do WhatsApp, já com o arquivo (o canal de teste não baixa nada).
    const tipo = midia ? tipoPeloMimetype(midia.mimetype) : undefined;
    const anexo = midia && tipo
      ? { tipo, mimetype: midia.mimetype, nomeArquivo: tipo === 'documento' ? (midia.nomeArquivo ?? 'arquivo') : undefined, duracaoSeg: midia.duracaoSeg, legenda: texto, voz: tipo === 'audio' || undefined, base64: midia.base64 }
      : undefined;
    const conteudo = anexo ? textoDoAnexo(anexo.tipo, texto, anexo.nomeArquivo) : (texto ?? '');
    // Anúncio de teste: chega como um clique em anúncio de clique para WhatsApp.
    const referencia = anuncio ? { via: 'meta' as const, tipo: 'ad', adId: anuncio.adId, titulo: anuncio.titulo, texto: anuncio.texto, url: anuncio.url, miniaturaUrl: anuncio.miniaturaUrl, ctwaClid: anuncio.ctwaClid ?? `teste-${randomUUID()}`, app: 'instagram' } : undefined;
    await sintonia.receber({ canalId, telefone, nome, texto: conteudo, deMim: false, idExterno: `teste-${randomUUID()}`, em: agora, ...(anexo ? { anexo } : {}), ...(referencia ? { referencia } : {}) });
  },
  revisar: async (conversaId, rascunho) => {
    const conversa = await repo.buscarConversa(conversaId);
    if (!conversa) throw new Error('Conversa não encontrada');
    const servicos = await Promise.resolve()
      .then(() => { const a = agendas.paraUnidade(conversa.unidade); return a.sistema.listarServicos(a.local); })
      .catch(() => []);
    return revisarRascunho(
      claude,
      { modelo: cfg.SINTONIA_MODELO, baseConhecimento: await base.texto() },
      { conversa, mensagens: await repo.mensagens(conversaId), rascunho, servicos, agora: new Date() },
    );
  },
});

/* serena-chave: GET/PUT /api/ia/pausa (só a gestão muda; todo mundo vê). Cada mudança vira aviso para a equipe e,
   ao voltar, a Serena responde só quem escreveu há menos de 30 min (as mais antigas ficam com a equipe). */
registrarPausaSerena(app, { chave: chaveSerena, temChave: () => iaLigada });
chaveSerena.aoMudar(async (m) => {
  const agora = new Date();
  const a = avisoDaMudanca(m, agora);
  // notificacoes2: pausar/ligar a Serena atualiza um aviso só (o estado mais novo), em vez de um aviso por mudança.
  await notificador.avisarEquipe({ ...a, chave: 'serena-chave', agrupar: true, vista: 'ia' }).catch((e) => log('Falha ao avisar a equipe da chave da Serena', String(e)));
  if (m.tipo === 'pausou') return;
  // ia-so-aqui: a pausa acabou: as conversas com a Serena "só aqui" voltam ao normal (a liberação sai; linha no histórico).
  void (async () => {
    const ids = pool
      ? (await pool.query<{ id: string }>(`select id from sintonia.conversas where empresa_id = $1 and ia_liberada is not null`, [cfg.SINTONIA_EMPRESA_ID])).rows.map((r) => r.id)
      : (await repo.listarConversas({ empresaId: cfg.SINTONIA_EMPRESA_ID })).filter((c) => c.iaLiberada).map((c) => c.id);
    for (const id of ids) {
      await sintonia
        .comConversa(id, async (c) => {
          if (await sintonia.encerrarSerenaSoAqui(c, 'serena_ligada', m.tipo === 'ligou' ? m.por : undefined)) await repo.salvarConversa(c);
        })
        .catch((e) => log('Falha ao encerrar a Serena só nesta conversa', String(e)));
    }
  })().catch((e) => log('Falha ao encerrar as conversas com a Serena só aqui', String(e)));
  if (!iaLigada) return;
  // dono 01/12: os follow-ups que venceram durante a pausa não saem todos juntos ao ligar de novo.
  const descartados = await followup.descartarAcumuladasNaPausa(agora).catch((e) => (log('Falha ao descartar follow-ups da pausa', String(e)), 0));
  if (descartados) log(`Serena ligada de novo: ${descartados} follow-up(s) que esperavam a pausa não vão sair`);
  // Ao voltar: só as conversas no modo IA com a cliente esperando há menos de 30 min (por trás, sem segurar a tela).
  void (async () => {
    const lista = pool
      ? await repo.listarConversas({
          ids: (await pool.query<{ id: string }>(`select id from sintonia.conversas where empresa_id = $1 and modo = 'ia' and ultima_mensagem_cliente > $2`, [cfg.SINTONIA_EMPRESA_ID, new Date(agora.getTime() - RETOMAR_ATE_MS)])).rows.map((r) => r.id),
        })
      : await repo.listarConversas({ empresaId: cfg.SINTONIA_EMPRESA_ID });
    const retomar = conversasParaRetomar(lista, agora);
    if (retomar.length) log(`Serena ligada de novo: respondendo ${retomar.length} conversa(s) recentes`);
    for (const c of retomar) {
      if (filaIa) filaIa.pedir(c.id);
      else await sintonia.reavaliar(c.id).catch((e) => log('Falha ao retomar a conversa', String(e)));
    }
  })().catch((e) => log('Falha ao retomar as conversas depois da pausa', String(e)));
});

// Estúdio de agentes de IA (/api/agentes-ia) e "Peça para a IA" (/api/ia/comando).
// O construtor de bot usa agentesIa.executarAgente(agenteIaId, conversa, objetivo).
agentesIa.registrar(app, { tagsDaIa: () => tagsDaIa.nomes(), disputa /* disputa */ });

/* chip-final (dono 30/11, modelo 5): "•• 4471" = final do chip que recebeu, na lista e na conversa. Só o fim do número.
   Todos os números em vigor: QR Code (Evolution: o número guardado ou o da instância) e API oficial (o número de exibição
   na Meta). Guardado 5 min para não consultar a Evolution e a Meta a cada abertura. */
let finaisCache: { em: number; finais: Record<string, { fim: string; nome: string }> } | null = null;
async function numeroDoCanal(n: NumeroConectado): Promise<string | null> {
  if (n.canal.tipo === 'meta') {
    const conta = conexoes.contaMeta(n.unidade);
    if (!conta?.token) return null;
    const r = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(n.canalId)}?fields=display_phone_number`, { headers: { authorization: `Bearer ${conta.token}` }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return String(((await r.json()) as { display_phone_number?: string }).display_phone_number ?? '') || null;
  }
  if (n.canal.tipo !== 'evolution') return null;
  const guardado = await trocaNumero.numeroDe(n.canalId).catch(() => null);
  if (guardado) return guardado;
  const url = conexoes.get('evolutionUrl'); const chave = conexoes.get('evolutionApiKey');
  if (!url || !chave) return null;
  return (await new EvolutionAdmin(url, chave).info(n.canalId).catch(() => null))?.numero ?? null;
}
/* dono 01/12: a etiqueta escolhida em Conexões (4 números) vence a automática, na hora (sem esperar o cache). */
function comEtiquetas(finais: Record<string, { fim: string; nome: string }>) {
  const r = { ...finais };
  for (const n of conexoes.numeros()) if (n.etiqueta && r[n.canalId]) r[n.canalId] = { ...r[n.canalId]!, fim: n.etiqueta };
  return r;
}
app.get('/api/canais/finais', async () => {
  if (finaisCache && Date.now() - finaisCache.em < 5 * 60_000) return { finais: comEtiquetas(finaisCache.finais) };
  const finais: Record<string, { fim: string; nome: string }> = {};
  const salvos = conexoes.numeros();
  const lidos: Array<{ n: NumeroConectado; dig: string }> = [];
  for (const n of numeros) {
    const num = await numeroDoCanal(n).catch(() => null);
    const dig = String(num ?? '').replace(/\D/g, '');
    if (dig.length >= 4) lidos.push({ n, dig });
  }
  /* dono 01/12: mostra o FINAL (…7816). Só quando dois chips terminam igual (…4595) esses dois mostram os 4 do MEIO
     (71 99975-4595 → 9975), para dar para diferenciar. */
  /* dono 01/12: com dois chips terminando igual (9975-4595 oficial e 9946-4595 "Primeira experiência"), o do QR Code
     (não oficial) fica com o final (4595) e o oficial mostra o meio (9975). Se os dois forem do mesmo tipo, o primeiro
     da lista fica com o final. */
  const donoDoFim = new Map<string, string>();
  for (const { n, dig } of [...lidos].sort((a, b) => Number(a.n.canal.tipo === 'meta') - Number(b.n.canal.tipo === 'meta'))) {
    if (!donoDoFim.has(dig.slice(-4))) donoDoFim.set(dig.slice(-4), n.canalId);
  }
  for (const { n, dig } of lidos) {
    const fim = dig.slice(-4);
    const local = dig.length >= 10 ? dig.slice(-9) : '';
    const rotulo = donoDoFim.get(fim) !== n.canalId && local.length === 9 ? local.slice(1, 5) : fim;
    const i = salvos.findIndex((x) => x.canalId === n.canalId);
    const nome = (i >= 0 ? salvos[i]!.nome?.trim() || `WhatsApp ${i + 1}` : n.canal.tipo === 'meta' ? `Oficial ${unidadeDe(n.unidade).nomeApp}` : n.canalId);
    finais[n.canalId] = { fim: rotulo, nome };
  }
  // Diagnóstico (sem número nem nome): quais chips ficaram sem final, para saber por que um não aparece.
  const semNumero = numeros.filter((n) => !finais[n.canalId]).map((n) => `${n.canal.tipo}:${n.canalId}`);
  if (semNumero.length) log('Finais dos chips: sem número', { com: Object.keys(finais).length, sem: semNumero });
  finaisCache = { em: Date.now(), finais };
  return { finais: comEtiquetas(finais) };
});
// Rotas dos funis e das automações (depois de criarServidor: valem o login e o tratamento de erros de lá).
registrarFunis(app, { repo, funis, automacoes, origens: (ids) => rastreio.selos(ids), selosTodos: () => rastreio.selos(), perdas, posVenda, negocios, notaLead /* nota-lead */ });
registrarNegocios(app, { negocios, repo }); /* varios-negocios */
registrarNotaLead(app, { nota: notaLead, repo }); /* nota-lead */
registrarPosVenda(app, { posVenda, repo }); /* pos-venda */
registrarPerdas(app, { perdas }); /* perdas-saude */
registrarRegrasFunil(app, { regras: regrasFunil, funis }); /* funil-atendimento */
/* reorganizar-funil: a IA lê as conversas e põe cada uma na etapa certa, em silêncio (Pipeline › ⋯ › Reorganizar com a IA). */
const fonteReorganizar = pool ? new FonteReorganizarPostgres(pool, repo) : new FonteReorganizarMemoria(repo, async () => [], (id) => (armazemDemo as ArmazemDemoMemoria).ehConversaDemo(id));
const reorganizar = new Reorganizar({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  repo,
  funis,
  fonte: fonteReorganizar,
  armazem: armazemReorganizar,
  ia: new IaReorganizar(claude, () => 'claude-sonnet-5-5'),
  iaLigada: () => iaLigada,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  unidades: () => unidadesDa(cfg.SINTONIA_EMPRESA_ID).filter((u) => u.agendaAberta).map((u) => ({ id: u.id, nome: u.nomeApp })),
  motivosPerda: async () => (await perdas.motivos()).map((m) => ({ id: m.id, nome: m.nome })),
  // Perdido: a cadência de follow-up dela para (como quando a equipe marca perda).
  aoPerder: async (c) => followup.aoEvento({ tipo: 'etapa_mudou', conversaId: c.id, unidade: c.unidade, em: new Date(), dados: { para: 'perdida', motivo: 'reorganizacao_ia' } }),
  log,
});
registrarReorganizar(app, { reorganizar });
// Em produção, uma vez só (marcada no banco), em segundo plano, um minuto depois de subir.
// dono 01/12 ("veja mensagem por mensagem e mova os leads para as etapas certas, sem mandar mensagem"): mais uma rodada, uma vez só.
if (producao && pool)
  setTimeout(
    () =>
      void reorganizar
        .rodarUmaVez()
        .then(() => reorganizar.rodarUmaVez('dono:2026-12-01', 'Bruno (pedido)'))
        // dono 01/12 (noite): "leia todas as conversas, conversa por conversa, com as datas de quem agendou".
        .then(() => reorganizar.rodarUmaVez('dono:2026-12-01-datas', 'Bruno (pedido)'))
        .catch((e) => log('Reorganização do funil: falhou', String((e as Error)?.message ?? e).slice(0, 200))),
    60_000,
  ).unref();
/* dono 01/12 ("reorganizar automático todo dia: sim"): uma rodada por dia, às 6h da Bahia (antes de abrir), em silêncio.
   Uma vez só por dia (chave no banco), mesmo com reinício. Mesmas regras: quem a equipe moveu à mão nas últimas 12 h fica. */
if (producao && pool) {
  const reorganizarDoDia = () => {
    const agora = new Date();
    const horaBahia = (agora.getUTCHours() + 21) % 24;
    if (horaBahia < 6) return;
    const dia = new Date(agora.getTime() - 3 * 3600_000).toISOString().slice(0, 10);
    if (dia <= '2026-12-01') return; // hoje já rodou a pedido do dono: o primeiro dia automático é amanhã
    void reorganizar.rodarUmaVez(`diaria:${dia}`, 'Sistema (todo dia às 6h)').catch((e) => log('Reorganização do dia: falhou', String((e as Error)?.message ?? e).slice(0, 200)));
  };
  setInterval(reorganizarDoDia, 10 * 60_000).unref();
}
/* importar-trinks: Clientes › Do Trinks. Lê a base toda de clientes do Trinks e preenche a ficha do contato, em silêncio
   (sem conversa, sem mensagem, sem automação). Em produção a primeira roda sozinha uma vez; "Manter sincronizado" puxa de madrugada. */
const unidadesTrinks = () =>
  agendas
    .configs()
    .filter((c) => c.escolha === 'trinks' && c.conectada && c.local)
    .map((c) => ({ unidade: c.unidade, nome: c.nome, estabelecimento: c.local! }));
const importadorTrinks = new ImportadorTrinks({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemImportacaoTrinksPostgres(pool) : new ArmazemImportacaoTrinksMemoria(armazemContatos as ContatosMemoria),
  trinks,
  unidades: unidadesTrinks,
  automatica: producao,
  pausaMs: cfg.TRINKS_IMPORTACAO_PAUSA_MS, // trinks-limite
  aoLerAgenda: (u, itens) => {
    presencaAgenda.aoLerAgenda(u, itens, 'trinks'); // trinks-presenca
    metaMes?.observar(u, itens); // meta-trinks: só acrescenta (página solta, sem período inteiro)
  },
  log,
});
// meta-trinks: aviso (webhook) do Trinks: POST /webhooks/trinks/<token> (endereço em Conexões › Agenda).
registrarAvisoTrinks(app, { token: () => conexoes.get('trinksWebhookToken'), meta: () => metaMes, log });
registrarImportarTrinks(app, { importador: importadorTrinks, unidades: unidadesTrinks, empresaId: cfg.SINTONIA_EMPRESA_ID });
if (producao && pool) {
  const verificarTrinks = () => void importadorTrinks.verificar().catch((e) => log('Importação do Trinks: falhou', String((e as Error)?.message ?? e).slice(0, 200)));
  setTimeout(verificarTrinks, 90_000).unref();
  setInterval(verificarTrinks, 15 * 60_000).unref();
}
/* ia-completa: "O que a IA faz" (Automações › Agente de IA): ferramentas por agente e o que falta para funcionar. */
registrarEstadoIa(app, {
  chaves: () => ({ anthropic: Boolean(conexoes.get('anthropicApiKey')), openai: Boolean(conexoes.get('openaiApiKey')) }),
  pausadaAte: () => sintonia.iaPausadaAte(),
  agendas,
  whatsapp: () => idsUnidades().map((u) => ({ unidade: u, conectado: numeros.some((n) => n.unidade === u && ehReal(n)) })),
  configIa: () => empresa.configIa(),
  controle: () => agentesIa.armazem.controle(cfg.SINTONIA_EMPRESA_ID),
  agentes: () => agentesIa.armazem.listar(cfg.SINTONIA_EMPRESA_ID),
  transcricao: transcricaoLigada,
  crm: true,
  limiteConversaDia: guardaCusto.limitePorConversaDia,
});
registrarBots(app, { repo, bots });
// Relatórios, Leads (importar/exportar/duplicatas) e Agenda.
const extras = montarExtras({
  repo,
  pool,
  contatos: armazemContatos,
  armazemTags,
  tags,
  funis,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  // Conversa importada: pelo número real da unidade (se houver), senão pelo de teste.
  canalDa: (unidade) => (numeroParaUnidade(numeros.filter((x) => !ehCanalSocial(x.canalId) && !chipForaDoAr(x.canalId)), unidade, ehReal) ?? numeros.find((n) => n.unidade === unidade))?.canalId /* unidade-cliente */,
  comConversa: (id, fn) => sintonia.comConversa(id, fn),
  /* clientes-tags: origem de cada conversa no exportar (filtro e coluna) */
  origens: (ids) => rastreio.selos(ids),
  /* produtos-lead: coluna "Produtos" do exportar */
  produtos: (ids) => produtosLead.resumoDe(cfg.SINTONIA_EMPRESA_ID, ids),
});
// A Agenda mostra também o que a recepção marca direto no sistema do salão (cache de 1 minuto por unidade e período).
/* serena-regras (item 9): espelho da agenda do Trinks por unidade (próximos 14 dias), atualizado em segundo plano aos
   poucos (no máximo ~4 leituras por minuto) e logo depois de cada agendamento/cancelamento. A aba Agenda e a IA leem
   dele; quem grava sempre confere no Trinks. SINTONIA_ESPELHO=0 desliga. */
const espelho =
  process.env.SINTONIA_ESPELHO === '0'
    ? null
    : new EspelhoAgenda({
        empresaId: cfg.SINTONIA_EMPRESA_ID,
        fonte: agendas,
        armazem: pool ? new ArmazemEspelhoPostgres(pool) : new ArmazemEspelhoMemoria(),
        log,
        // trinks-limite: mais devagar (a cota do Trinks é de 5.000 chamadas por mês); tudo por variável de ambiente.
        ttlPertoMs: cfg.ESPELHO_TTL_PERTO_MIN * 60_000,
        ttlLongeMs: cfg.ESPELHO_TTL_LONGE_MIN * 60_000,
        porRodada: cfg.ESPELHO_POR_RODADA,
        aoLerMarcados: (u, itens, tipo, janela) => {
          presencaAgenda.aoLerAgenda(u, itens, tipo, janela); // trinks-presenca
          metaMes?.observar(u, itens, janela); // meta-trinks: sem chamada a mais
        },
      });
if (espelho) {
  await espelho.carregar().catch((e) => log('Falha ao ler o espelho da agenda', String(e)));
  definirEspelho(espelho);
  espelho.iniciar(cfg.ESPELHO_INTERVALO_MIN * 60_000);
}
// trinks-limite: sem espelho em dia, a aba Agenda lê o sistema direto: no máximo 1 vez a cada AGENDA_EXTERNA_TTL_MIN por unidade.
const agendaExterna = new AgendaExterna({ roteador: agendas, log, espelho: () => espelho, ttlMs: cfg.AGENDA_EXTERNA_TTL_MIN * 60_000 });
registrarExtras(app, { repo, empresaId: cfg.SINTONIA_EMPRESA_ID, relatorios: extras.relatorios, leads: extras.leads, contas, agendaExterna });
// Comercial: metas individuais, comissão, ranking, serviços mais agendados e o Painel na TV (/tv/:token).
/* empresa-conta: o Comercial (e Desempenho, Análises, Plano, Criativos) lê os preços de Empresa › Produtos e serviços */
registrarProdutosLead(app, { repo, servico: produtosLead, empresaId: cfg.SINTONIA_EMPRESA_ID });
funis.ligarFiltros({
  // dono 01/12: data do horário marcado no cartão do Agendado/Confirmação.
  horarios: (ids) => horariosDasConversas(fonteReorganizar, cfg.SINTONIA_EMPRESA_ID, ids, new Date()),
  conversasComProdutos: (f) => produtosLead.conversasComFiltro(cfg.SINTONIA_EMPRESA_ID, f),
  telefonesDasEmpresas: (chaves) => extras.leads.telefonesDasEmpresas(chaves),
});
const armazemComercialBase = pool ? new ArmazemComercialPostgres(pool) : new ArmazemComercialMemoria();
const armazemComercial = precosDoCadastro(armazemComercialBase, armazemCadastro);
/* rastreio-agendado: valor do agendamento pela tabela de preços, quando o agendamento não traz valor */
precoServicoCapi = async (servico) => {
  const precos = (await armazemComercial.ler(cfg.SINTONIA_EMPRESA_ID)).cfg.precos;
  const v = valorDe({ valor: null, servico }, precos);
  return v > 0 ? v : undefined;
};
const cadastroEmpresa = registrarCadastro(app, {
  armazem: armazemCadastro,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  empresa,
  // Empresa sem unidades no cadastro: a Império recebe as que o app já mostrava (com o nome para clientes e o
  // horário de shopping de antes); qualquer outra empresa começa com uma "Unidade principal" e cadastra as dela.
  unidadesPadrao: (empresaId) =>
    empresaId === EMPRESA_IMPERIO
      ? UNIDADES_IMPERIO.map((u) => ({ id: u.id, nome: u.nome, nomeCliente: u.nomeCliente, horario: u.horario && Object.keys(u.horario).length ? horarioDeFaixas(u.horario) : null, ativa: u.ativa, ...HORARIOS_PADRAO_IMPERIO[u.id] }))
      : process.env.SINTONIA_DEMONSTRACAO === '1' // demonstração das lojas: as duas unidades dos dados fictícios
        ? Object.entries(materialDo('estetica').unidades).map(([id, nome]) => ({ id, nome, horario: null }))
        : [{ id: UNIDADE_INICIAL.id, nome: UNIDADE_INICIAL.nome, horario: null }],
  // Não deixa apagar unidade com conversas, pessoas ou números ligados (só desativar).
  emUso: async (empresaId, id) => {
    if (numeros.some((n) => n.unidade === id && !ehCanalTeste(n.canalId)) || conexoes.numeros().some((n) => n.unidade === id)) return true;
    if (pool) {
      const { rows } = await pool.query<{ usada: boolean }>(
        `select exists(select 1 from sintonia.conversas where empresa_id = $1 and unidade = $2)
             or exists(select 1 from sintonia.usuarios where empresa_id = $1 and $2 = any(unidades)) as usada`,
        [empresaId, id],
      );
      return Boolean(rows[0]?.usada);
    }
    return (await repo.listarConversas({ incluirArquivadas: true })).some((c) => c.empresaId === empresaId && c.unidade === id) || (await contas.listarUsuarios(empresaId)).some((u) => u.unidades.includes(id));
  },
  // Unidade nova (ou desativada): canais de teste, agenda e números refeitos na hora.
  aoMudarUnidades: () => {
    aplicarConexoes();
    funis.conferirAgendados().catch((e) => log('Falha ao conferir as etapas "Agendado" por unidade', String(e))); /* funil-atendimento */
    conexoes.garantirTokensDasUnidades().catch((e) => log('Falha ao gerar o Verify Token da unidade nova', String(e)));
  },
  // A tabela antiga, sem a mistura com os produtos (é ela que é copiada).
  precosComercial: async (id) => (await armazemComercialBase.ler(id)).cfg.precos,
});
// Cache das unidades e da identidade da empresa (src/unidades.ts, src/empresa/identidade.ts) a partir do cadastro,
// antes de atender qualquer mensagem; depois as conexões são refeitas com as unidades certas.
try {
  await cadastroEmpresa.carregar(cfg.SINTONIA_EMPRESA_ID);
  await conexoes.garantirTokensDasUnidades();
  aplicarConexoes();
  /* funil-atendimento: com as unidades do cadastro, as etapas "Agendado <unidade>" e os leads agendados no lugar certo */
  if (await funis.conferirAgendados()) await funis.sincronizarSistema();
} catch (e) {
  log('Falha ao carregar as unidades do cadastro (seguem as conhecidas)', String(e));
}
/* unidade-cliente: uma vez só, as conversas que já existiam vão para a unidade do agendamento mais recente (sem
   agendamento: "Sem unidade"). Marcada em sintonia.rotinas_unicas; o log mostra só as contagens. SINTONIA_RECLASSIFICAR=0 pula. */
if (pool && process.env.SINTONIA_RECLASSIFICAR !== '0') {
  await reclassificarUnidadesPostgres(pool, cfg.SINTONIA_EMPRESA_ID, { log: (m) => log(m) }).catch((e) => log('Falha ao reclassificar a unidade das conversas (tenta de novo ao reiniciar)', String(e)));
}
registrarConta(app, {
  contas,
  perfis: perfisUsuario,
  trocarEmail: pool ? trocarEmailPostgres(pool) : contas instanceof ContasMemoria ? trocarEmailMemoria(contas) : undefined,
});
registrarComercial(app, {
  armazem: armazemComercial,
  fonte: pool ? new FonteComercialPostgres(pool) : new FonteComercialMemoria(repo),
  contas,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agora: () => new Date(),
  // Unidades ativas do cadastro, lidas na hora (unidade nova entra nas metas e na TV sem reiniciar).
  get unidades() {
    return idsUnidades();
  },
  metaMesAntiga: async () => (await empresa.meta()).agendamentosMes ?? null,
  nomeEmpresa: async () => (await empresa.dados()).nome,
  vendasReais: (ini, fim, us) => vendasReaisDoPeriodo(ini, fim, us),
  agendamentosDoPeriodo: async (ini, fim, us) => (await contarAgendamentosDoMes(ini, fim, us, { todasSituacoes: true })).total,
});
// Desempenho do atendimento (visão do dono): tempos, expediente, o que ficou para trás e a fila de agora.
registrarDesempenho(app, {
  fonte: pool ? new FonteDesempenhoPostgres(pool) : new FonteDesempenhoMemoria(repo),
  armazem: armazemComercial,
  contas,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  get unidades() {
    return idsUnidades();
  },
  agora: () => new Date(),
});
/* ia-aprende: estuda as conversas da equipe (segundo plano, retoma depois de reiniciar) e vira memória da IA que atende. */
const aprender = new Aprender({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: pool ? new ArmazemAprenderPostgres(pool) : new ArmazemAprenderMemoria(),
  fonte: pool ? new FonteConversasPostgres(pool, repo) : new FonteConversasRepo(repo, async (e) => (await contas.listarUsuarios(e)).map((u) => u.nome)),
  base,
  ia: new IaAprender(claude, () => cfg.SINTONIA_MODELO),
  iaLigada: () => iaLigada,
  modelo: () => cfg.SINTONIA_MODELO,
  log,
});
base.usarAprendido(() => aprender.memoria());
/* dono 28/11: "apaguei para todos, responda correto de novo". Resposta da IA apagada para todos (e nada da loja
   depois dela) = a cliente ficou sem resposta: a IA responde de novo. Confere ao subir e a cada 1 min (últimas 12 h). */
async function responderApagadas(): Promise<void> {
  if (!pool) return;
  const { rows } = await pool.query<{ id: string }>(
    `select c.id from sintonia.conversas c
      where c.modo <> 'humano' and c.ultima_mensagem_cliente > now() - interval '12 hours'
        and c.ultima_mensagem_ia >= c.ultima_mensagem_cliente
        and exists (select 1 from sintonia.mensagens m join sintonia.mensagem_extras x on x.mensagem_id = m.id
                     where m.conversa_id = c.id and m.autor = 'ia' and m.em >= c.ultima_mensagem_cliente and x.apagada = 'todos')
        and not exists (select 1 from sintonia.mensagens m left join sintonia.mensagem_extras x on x.mensagem_id = m.id
                     where m.conversa_id = c.id and m.autor in ('ia', 'equipe') and m.em >= c.ultima_mensagem_cliente
                       and coalesce(x.apagada, '') <> 'todos')
      limit 20`,
  );
  for (const r of rows) {
    await pool.query(
      `update sintonia.conversas c set ultima_mensagem_ia = (select max(m.em) from sintonia.mensagens m left join sintonia.mensagem_extras x on x.mensagem_id = m.id
         where m.conversa_id = c.id and m.autor = 'ia' and coalesce(x.apagada, '') <> 'todos') where c.id = $1`,
      [r.id],
    );
    log('Resposta da IA apagada para todos: a IA responde de novo', r.id);
    if (filaIa) filaIa.pedir(r.id);
    else void sintonia.pensar(r.id).catch((e) => log('Falha ao responder de novo', String(e)));
  }
}
setTimeout(() => void responderApagadas().catch((e) => log('Falha ao conferir respostas apagadas', String(e))), 15_000).unref();
setInterval(() => void responderApagadas().catch((e) => log('Falha ao conferir respostas apagadas', String(e))), 60_000).unref();
/* dono 28/11: a memória da Assia (agente do Estúdio de IA) vira proposta de treinamento para a Serena, uma vez só.
   Vai pelo mesmo caminho dos documentos do dono: a gestão aprova em Treinamento da IA › Aprender com a equipe. */
setTimeout(() => {
  void (async () => {
    if (!iaLigada) return;
    const NOME = 'Memória da Assia.txt';
    if ((await aprender.estado()).documentos.some((d) => d.documentoNome === NOME)) return;
    const assia = (await agentesIa.armazem.listar(cfg.SINTONIA_EMPRESA_ID)).find((a) => /assia/i.test(a.nome));
    if (!assia) return;
    const [conh, aprov] = await Promise.all([agentesIa.armazem.conhecimentos(assia.id), agentesIa.armazem.aprendizados(assia.id, 'aprovado')]);
    const c = assia.config;
    const partes = [
      `Memória do agente de IA "${assia.nome}" (Estúdio de agentes), para aproveitar no atendimento.`,
      c.persona.quemE && `Quem é: ${c.persona.quemE}`,
      c.persona.comoFala && `Como fala: ${c.persona.comoFala}`,
      c.regras.sempre.length && `Sempre:\n${c.regras.sempre.map((x) => `- ${x}`).join('\n')}`,
      c.regras.nunca.length && `Nunca:\n${c.regras.nunca.map((x) => `- ${x}`).join('\n')}`,
      c.padroes.length && `Respostas padrão:\n${c.padroes.map((x) => `- ${x.situacao}: ${x.resposta}`).join('\n')}`,
      c.exemplos.length && `Exemplos:\n${c.exemplos.map((x) => `- Cliente: ${x.cliente}\n  Resposta: ${x.resposta}`).join('\n')}`,
      conh.length && `Conhecimento:\n${conh.map((x) => `### ${x.titulo}\n${x.conteudo}`).join('\n\n')}`,
      aprov.length && `Aprendizados aprovados:\n${aprov.map((x) => `- ${x.texto}`).join('\n')}`,
    ].filter(Boolean);
    if (partes.length < 2) return;
    await aprender.enviarDocumento({ nome: NOME, texto: partes.join('\n\n') }, 'Sistema (memória da Assia)');
    log('Memória da Assia enviada para o Treinamento da IA (propostas para aprovar).');
  })().catch((e) => log('Falha ao trazer a memória da Assia', String(e)));
}, 90_000).unref();
registrarAprender(app, { aprender: (e) => (e === aprender.empresaId ? aprender : undefined), empresaId: cfg.SINTONIA_EMPRESA_ID });
const rodadaAprender = umaPorVez('aprender com a equipe', () => aprender.tick(), log);
// Primeira volta logo depois de subir (retoma o que parou; na primeira vez estuda sozinha se houver conversas da equipe).
setTimeout(() => void rodadaAprender(), 20_000).unref();
setInterval(() => void rodadaAprender(), 10 * 60_000).unref();
/* calculadora: Inteligência › Quanto economiza (números reais da IA × custo de uma pessoa; não vende nada). */
registrarEconomiaIa(app, {
  fonte: pool ? new FonteDesempenhoPostgres(pool) : new FonteDesempenhoMemoria(repo),
  planos,
  armazemComercial,
  contas,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agora: () => new Date(),
});
// Análises (menu Análises): vendas e receita, horários de pico, tempo parado no funil e clientes que voltaram.
registrarAnalises(app, {
  fonte: pool ? new FonteAnalisesPostgres(pool) : new FonteAnalisesMemoria(repo),
  comercial: pool ? new FonteComercialPostgres(pool) : new FonteComercialMemoria(repo),
  armazemComercial,
  origens: new OrigensConversa({ repo, contatos: armazemContatos, leads: extras.armazem, selos: (ids) => rastreio.selos(ids) }),
  contas,
  /* produtos-lead: receita por produto/serviço vinculado */
  produtosVinculados: (empresaId, ids) => produtosLead.porProduto(empresaId, ids),
  perdas, // perdas-saude
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agora: () => new Date(),
});
/* clientes-menu: Clientes › Matriz RFV, Sem voltar e Aniversariantes */
registrarRfv(app, {
  fonte: pool ? new FonteRfvPostgres(pool) : new FonteRfvMemoria(repo),
  armazemComercial,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agora: () => new Date(),
});
/* relatorio-dia: Análises › Dia a dia (leads novos × agendaram, por dia e por grupo de leads) e relatórios
   automáticos pelo WhatsApp (a Serena como gerente de vendas). Tudo começa desligado. */
const armazemRelatorioDia = pool ? new ArmazemEnvioRelatorioPostgres(pool) : new ArmazemEnvioRelatorioMemoria();
const relatorioDia = new RelatorioDia({
  fonte: pool ? new FonteRelatorioDiaPostgres(pool) : new FonteRelatorioDiaMemoria(repo),
  armazem: armazemRelatorioDia,
  armazemComercial,
  comercial: pool ? new FonteComercialPostgres(pool) : new FonteComercialMemoria(repo),
  origens: (empresaId, ids) => new OrigensConversa({ repo, contatos: armazemContatos, leads: extras.armazem, selos: (x) => rastreio.selos(x) }).de(empresaId, ids),
  agendaEntre: (inicio, fim, escopo) => agendamentosEntre(repo, inicio, fim, escopo),
  enviar: async (d, texto, unidadeEnvio) => {
    if (d.tipo === 'grupo') {
      const g = await armazemGrupos.buscar(d.destino);
      if (!g) throw new Error('Grupo não encontrado');
      await grupos.enviarTexto(g, texto, { nome: 'Serena (relatório)' });
      return;
    }
    const n = (unidadeEnvio && numeros.find((x) => x.unidade === unidadeEnvio && ehReal(x))) || numeros.find(ehReal);
    if (!n) throw new Error('Nenhum WhatsApp conectado para enviar');
    await sintonia.enviarAvulso(n, d.destino, texto);
  },
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  log,
});
/* relatorio-equipe: quem recebe os relatórios (vem do ambiente na publicação) e o envio de agora; espera o WhatsApp conectar */
// Roda ao subir e a cada 10 min: quem põe o WhatsApp em Minha conta › Perfil depois passa a receber sozinho.
const rodarSementeRelatorio = (silencioso: boolean) => {
  void semearRelatorio({ armazem: armazemRelatorioDia, servico: relatorioDia, empresaId: cfg.SINTONIA_EMPRESA_ID, bruto: process.env.SINTONIA_RELATORIO_INICIAL, log, silencioso,
    pessoa: async (email) => { const u = await contas.buscarPorEmail(email); return u ? { id: u.id, nome: u.nome, telefone: (await perfisUsuario.ler(u.id)).telefone ?? '' } : undefined; } }).catch((e) => log('Relatórios automáticos: falha ao aplicar a configuração inicial', String(e)));
};
setTimeout(() => rodarSementeRelatorio(false), 20_000).unref();
setInterval(() => rodarSementeRelatorio(true), 10 * 60_000).unref();
registrarRelatorioDia(app, {
  servico: relatorioDia,
  armazem: armazemRelatorioDia,
  contas,
  telefoneDe: async (id) => (await perfisUsuario.ler(id)).telefone,
  grupos: async (empresaId) => (await armazemGrupos.listar(empresaId)).map((g) => ({ id: g.id, nome: g.nome ?? 'Grupo sem nome', unidade: g.unidade })),
  canais: () => [...new Set(numeros.filter(ehReal).map((n) => n.unidade))],
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  agora: () => new Date(),
});
/* perdas-saude: painel de saúde da gestão (Análises › Saúde do sistema) */
const painelSaude = new PainelSaude({
  fonte: pool ? new FonteSaudePostgres(pool) : new FonteSaudeMemoria(repo),
  filaEntrada: () => fila.situacao(),
  ...(reservaEntrada ? { reservaEmDisco: () => reservaEntrada!.pendentesNaReserva() } : {}),
  ...(filaIa ? { filaIa: () => filaIa.situacao() } : {}),
  iaPausadaAte: () => sintonia.iaPausadaAte(),
  iaLigada: () => iaLigada,
  whatsapp: () => whatsappSaude.resumo(),
  ...(pool ? { pool: () => ({ total: pool!.totalCount, livres: pool!.idleCount, esperando: pool!.waitingCount }) } : {}),
});
registrarSaude(app, { painel: painelSaude });
/* sem-pagamento: nada se compra pelo app (App Store). Plano, créditos, pedidos, comparativo de custo e o Asaas
   ficam desligados (as rotas respondem 410; as tabelas continuam no banco). A medição de uso da IA e o porteiro
   (acima) continuam valendo por dentro. Cadastro pela própria pessoa: recusado (contas só pela administração).
   Contato público (WhatsApp de vendas): SINTONIA_WHATSAPP_VENDAS. Para religar a cobrança no futuro, volte a chamar
   registrarAsaas e registrarPlanos (src/planos/asaas.ts e src/planos/rotas.ts) no lugar de registrarPublico. */
registrarPublico(app, { contato: contatoDoAmbiente() });
// Links rastreados (/l/:codigo), origem na ficha, selos e API de Conversões.
registrarGrupos(app, { grupos, armazem: armazemGrupos, empresaId: cfg.SINTONIA_EMPRESA_ID });
registrarComentarios(app, { comentarios, empresaId: cfg.SINTONIA_EMPRESA_ID }); /* comentarios */
/* origens-canais: número da loja, @ do Instagram, página do Facebook e conta de anúncios embaixo de cada canal no filtro */
const armazemNumerosCanais = pool ? new ArmazemNumerosPostgres(pool) : undefined;
const canaisOrigem = new CanaisOrigem({
  conexoes,
  numeros: () => numeros.map((n) => ({ canalId: n.canalId, tipo: n.canal.tipo, unidade: n.unidade, nome: conexoes.numeros().find((x) => x.canalId === n.canalId)?.nome })),
  numeroGuardado: async (canalId) => (await armazemNumerosCanais?.ler(canalId))?.numero,
});
registrarRastreio(app, {
  repo, rastreio, capi, conexoes, empresaId: cfg.SINTONIA_EMPRESA_ID, canais: canaisOrigem, origemPadrao /* origem-temperatura */,
  // marketing: Central de criativos (leads, agendamentos e vendas por anúncio; gasto vem da conta de anúncios nas Conexões).
  criativos: pool ? new FonteCriativosPostgres(pool) : new FonteCriativosMemoria(repo, armazemRastreio, { valor: (id) => funis.valor({ id } as never) }),
  precos: async () => (await armazemComercial.ler(cfg.SINTONIA_EMPRESA_ID)).cfg.precos,
});

// Transmissões: campanhas, público, modelos da Meta e a fila de envio com ritmo por número.
if (pool) {
  transmissoes = new Transmissoes({
    pool,
    empresaId: cfg.SINTONIA_EMPRESA_ID,
    repo,
    sintonia: () => sintonia,
    numeros: () => numeros,
    tags,
    contatos: armazemContatos,
    leads: extras.leads,
    contaMeta: (u) => conexoes.contaMeta(u),
    modoInicial: modoNovo /* serena-chave */,
    enviosParados: () => conexoes.get('enviosParados') === '1', // parar-envios
    log,
  });
  registrarTransmissoes(app, {
    transmissoes,
    pararEnvios: (parar, por) => conexoes.salvar({ enviosParados: parar ? '1' : '' }, por), // parar-envios
    simularResposta: async ({ unidade, telefone, nome, texto }) => {
      await sintonia.receber({ canalId: canalTesteDa(unidade), telefone, nome, texto, deMim: false, idExterno: `teste-${randomUUID()}`, em: new Date() });
    },
  });
}

// E-mail marketing: gestão (/api/email) e rastreio público (/e/...). A fila anda a cada 10 s; o IMAP é lido a cada 2 min.
let emailTick: ReturnType<typeof setInterval> | undefined;
let emailImap: ReturnType<typeof setInterval> | undefined;
if (email) {
  /* robustez: cada relógio só começa uma rodada quando a anterior terminou (src/util/relogio.ts). */
  const filaEmail = umaPorVez('e-mails', () => email.tick(), log);
  const andar = () => void filaEmail();
  registrarEmail(app, { email, avisar: andar });
  emailTick = setInterval(andar, 10_000);
  const caixas = umaPorVez('caixas de e-mail', () => email.lerCaixas(), log);
  emailImap = setInterval(() => void caixas(), 120_000);
}

/* serena-faz: a Serena da tela também faz (mensagem, agenda, funil), sempre com cartão e "Confirmar". */
const servicosSerena: ServicosSerenaFaz = {
  agenda: agendas,
  crm: crmIa,
  ...(transmissoes ? { descadastrado: (tel: string) => transmissoes!.descadastrado(tel), transmitir: transmitirPelaSerena(transmissoes) } : {}),
  mover: async (c, funilId, etapaId, perda, por) => {
    const limpar = await perdas.antesDeMover(c, funilId, etapaId, perda ?? undefined);
    try {
      return await funis.mover(c.id, funilId, etapaId, por);
    } finally {
      limpar();
    }
  },
};
registrarSerenaFaz(app, { repo, empresaId: cfg.SINTONIA_EMPRESA_ID, sintonia, servicos: servicosSerena, auditoria, envio: new EnvioAosPoucos({ log }), log });

// Tela de conversa: respostas rápidas, botão "IA", transcrição de áudio e nova conversa por número.
acoesMensagem.registrar(app); /* menu-mensagem */
registrarConversa(app, {
  repo,
  sintonia,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  respostas: armazemRespostas,
  transcricoes,
  transcritor,
  transcricaoLigada,
  ia: { claude, modelo: cfg.SINTONIA_MODELO, base: () => base.texto(), ligada: () => iaLigada },
  // Envia pelo número real da unidade; o de teste só vale enquanto nenhum número real estiver conectado.
  canalDa: canalDaUnidade,
  modoInicial: modoNovo /* serena-chave */,
  controleIa: () => agentesIa.servico.controle(),
  // Serena cria coisas no CRM (sempre com prévia e "Salvar"): scripts, fluxos, links de agendamento e etiquetas.
  serenaAcoes: (empresaId) => ({
    ...(pool ? fontesDoBanco(pool, empresaId) : {}),
    funis: async () => funisComEtapas(await funis.listar(), await tags.listar()),
    tags: () => tags.listar(),
    conferirAutomacao: (d) => automacoes.conferir(d),
  }),
  serenaFaz: servicosSerena /* serena-faz */,
  regrasIa: async () => regrasDosAgentes(await agentesIa.armazem.listar(cfg.SINTONIA_EMPRESA_ID)) /* serena-faz */,
});

/* respostas-fluxos: fluxos de mensagens (Respostas rápidas › Fluxos). O servidor envia os passos sozinho, com espera e "digitando…". */
const armazemFluxos = pool ? new FluxosPostgres(pool) : new FluxosMemoria();
const motorFluxos = new MotorFluxos({
  armazem: armazemFluxos,
  log,
  enviador: {
    conversa: (id) => repo.buscarConversa(id),
    texto: (id, texto, atendente) => sintonia.equipeEnviou(id, texto, atendente),
    midia: async (id, m, atendente) => {
      await sintonia.equipeEnviouMidia(id, m, atendente);
    },
    presenca: (id, tipo, seg) => sintonia.mostrarPresenca(id, tipo, seg),
  },
});
registrarFluxos(app, { repo, empresaId: cfg.SINTONIA_EMPRESA_ID, armazem: armazemFluxos, motor: motorFluxos, conferirVez: (id, quem) => sintonia.conferirVez(id, quem) });

/* msg-agendada: "Agendar envio" na conversa. O relógio envia na hora pelo mesmo caminho da equipe (com o nome de quem agendou). */
const armazemAgendadas = pool ? new AgendadasPostgres(pool) : new AgendadasMemoria();
const motorAgendadas = new MotorAgendadas({
  armazem: armazemAgendadas,
  log,
  enviador: {
    conversa: (id) => repo.buscarConversa(id),
    texto: (id, texto, atendente) => sintonia.equipeEnviou(id, texto, atendente),
    midia: async (id, m, atendente) => {
      await sintonia.equipeEnviouMidia(id, m, atendente);
    },
  },
  avisar: async (m, c) => {
    if (!m.criadoPorId) return;
    const para = c?.nome || 'a cliente';
    await notificador.avisarPessoa(m.criadoPorId, { titulo: `Mensagem agendada não enviada (${para})`, texto: m.erro || 'Não deu para enviar.', conversaId: m.conversaId, chave: `agendada-falhou-${m.id}-${m.tentativas}` });
  },
});
registrarAgendadas(app, { repo, empresaId: cfg.SINTONIA_EMPRESA_ID, armazem: armazemAgendadas, motor: motorAgendadas, conferirVez: (id, quem) => sintonia.conferirVez(id, quem) });

/* pix-sinal: Pix do sinal na conversa (modelo 1 "Pelo clipe"). Configuração em Empresa › Pix do sinal. */
const leitorPix = leitorClaude(claude, { modelo: cfg.SINTONIA_MODELO });
const pix = new ServicoPix({
  armazem: pool ? new ArmazemPixPostgres(pool) : new ArmazemPixMemoria(),
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  repo,
  enviadorEquipe: (quem) => ({
    texto: (id, texto, mensagemId) => sintonia.equipeEnviou(id, texto, quem.nome, undefined, { id: mensagemId }),
    imagem: async (id, png, legenda) => (await sintonia.equipeEnviouMidia(id, { tipo: 'imagem', conteudo: png, mimetype: 'image/png', nomeArquivo: 'pix-qrcode.png', legenda }, quem.nome)).mensagemId,
  }),
  tipoCanal: (c) => {
    try {
      return sintonia.canalDa(c);
    } catch {
      return undefined;
    }
  },
  nomeUnidade: (u) => nomeUnidadePix(u, cfg.SINTONIA_EMPRESA_ID),
  valorNegocio: (c) => funis.valor(c),
  moverEtapa: (c, alvo, por) => moverEtapaPix(funis, c, alvo, por), /* "Agendado da unidade da conversa" ou etapa fixa */
  leitor: (a) => comContexto({ conversaId: 'pix-comprovante', origem: 'pix' }, () => leitorPix(a)),
  baixarMidia: (id) => midias.garantir(id), /* midia-sob-demanda: comprovante em foto que esperava o "Baixar" */
  iaLigada: () => iaLigada,
  avisar: async (cob, conversa, titulo, texto) => {
    if (cob.criadaPorId) await notificador.avisarPessoa(cob.criadaPorId, { titulo, texto, conversaId: cob.conversaId, chave: `pix-${cob.id}-${cob.comprovante?.mensagemId ?? ''}` });
    else await notificador.avisarEquipe({ titulo, texto, chave: `pix-${cob.id}-${cob.comprovante?.mensagemId ?? ''}`, para: (u) => !conversa || podeVerComentario(u, conversa) });
  },
  log,
});
registrarPix(app, { pix, empresaId: cfg.SINTONIA_EMPRESA_ID, repo, unidades: () => unidadesDa(cfg.SINTONIA_EMPRESA_ID).map((u) => ({ id: u.id, nome: u.nomeApp })), conferirVez: (id, quem) => sintonia.conferirVez(id, quem) });
// pix-sinal: a cada 20 s, vence o que passou do prazo e lê os comprovantes que chegaram.
const rodadaPix = umaPorVez('pix do sinal', () => pix.tick(), log);
setInterval(() => void rodadaPix(), 20_000).unref();

// Dados de demonstração: só administração e direção (src/demo/rotas.ts).
const demo = new Demo({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  armazem: armazemDemo,
  contas,
  tags,
  armazemTags,
  funis,
  contatos: armazemContatos,
  respostas: armazemRespostas,
  automacoes,
  notificacoes: armazemNotificacoes,
  chamadas: armazemChamadas,
  empresa,
  segmento: process.env.DEMO_SEGMENTO === 'estetica' ? 'estetica' : undefined,
  log,
});
registrarDemo(app, demo);
registrarDenunciaIa(app, { empresaId: cfg.SINTONIA_EMPRESA_ID, auditoria }); /* aplicativos: denunciar resposta da IA */
/* aplicativos: servidor da empresa de demonstração das lojas (serviço "demo" da receita; nunca a Sintonia de verdade).
   Enche com clientes fictícias uma vez e deixa a conta de teste criar a senha dela em /demonstracao (30 dias). */
if (process.env.SINTONIA_DEMONSTRACAO === '1' && cfg.SINTONIA_EMPRESA_ID !== 'imperio') {
  void (async () => {
    const pessoas = (await contas.listarUsuarios(cfg.SINTONIA_EMPRESA_ID)).filter((u) => u.ativo);
    const quem = pessoas.find((u) => u.papel === 'direcao') ?? pessoas[0];
    if (!quem) return log('Demonstração das lojas: falta a conta de teste (SINTONIA_EQUIPE_INICIAL).');
    const faltaSenha = (await Promise.all(pessoas.map((u) => contas.buscarPorEmail(u.email)))).some((c) => c?.semSenha);
    if (faltaSenha) await armazemPrimeiroAcessoPara(contas).gravar(cfg.SINTONIA_EMPRESA_ID, { ligadoAte: new Date(Date.now() + 30 * 24 * 60 * 60_000), ligadoEm: new Date(), ligadoPor: 'Sistema' });
    if (!(await demo.estado()).existe) await demo.popular(quem);
    log('Demonstração das lojas pronta.');
  })().catch((e) => log('Falha ao preparar a demonstração das lojas', String(e)));
}
registrarFollowup(app, { followup, repo });
registrarApiOficial(app, { api: apiOficial }); /* api-oficial */
registrarNps(app, { nps, repo, automacoes });
registrarRadar(app, { radar, repo, iaLigada: () => iaLigada });
registrarRodizio(app, { rodizio }); // automacao-vendas
registrarConversaUnica(app, { conversaUnica, repo }); /* conversa-unica: Mais › Conversa única, Responder por, Juntar e Separar */
/* historico-conversa: linhas "Movida para…", ligações e troca de responsável no meio da conversa (Configurações › Atendimento) */
registrarHistoricoConversa(app, {
  historico: new HistoricoConversa({
    fonte: pool ? new FonteHistoricoPostgres(pool) : new FonteHistoricoMemoria({ repo, chamadas: armazemChamadas, perdas: armazemPerdas }),
    empresaId: cfg.SINTONIA_EMPRESA_ID,
    etapas: () => armazemTags.listar(cfg.SINTONIA_EMPRESA_ID),
    funis: () => funis.listar(),
    log,
  }),
  repo,
  empresaId: cfg.SINTONIA_EMPRESA_ID,
});
/* disputa: config, placar, conversas esperando puxar e "Entrar mesmo assim" */
registrarDisputa(app, {
  disputa,
  repo,
  semResposta: {
    ler: async () => (await empresa.configIa()).assumirSemResposta,
    salvar: async (v, por) => (await empresa.alterarConfigIa({ assumirSemResposta: v }, por)).assumirSemResposta,
  },
  equipe: async (u) => (await contas.listarUsuarios(u.empresaId)).filter((p) => p.ativo && (p.papel === 'atendente' || p.papel === 'recepcionista') && (veTudoAcesso(u) || p.unidades.some((x) => u.unidades.includes(x)))).map((p) => ({ id: p.id, nome: p.nome })),
});
/* contato-nome: conversas só com o número ganham o nome do perfil do WhatsApp (ao subir, a cada 6 h e no "Sincronizar WhatsApp"). */
const nomesWhatsapp = new NomesWhatsapp({
  empresaId: cfg.SINTONIA_EMPRESA_ID,
  admin: () => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave) : undefined;
  },
  canais: () => canaisEvolution(conexoes.numeros()).map((c) => c.canalId),
  semNome: (empresaId, limite) => repo.conversasSemNome(empresaId, limite),
  aplicar: (id, nome) => sintonia.nomeDoWhatsapp(id, nome),
  log,
});
// Resgatar mensagens: busca de novo na Evolution o que não apareceu (uma conversa ou todas), sem IA nem avisos.
registrarResgate(app, {
  repo,
  admin: () => {
    const url = conexoes.get('evolutionUrl');
    const chave = conexoes.get('evolutionApiKey');
    return url && chave ? new EvolutionAdmin(url, chave) : undefined;
  },
  canais: () => canaisEvolution(conexoes.numeros()).map((c) => c.canalId),
  importar: (m) => sintonia.importarHistorico(m),
  depois: () => nomesWhatsapp.rodar(), // contato-nome
  ...(puxarHistorico ? { puxarTudo: (canal: string) => puxarHistorico.puxar(canal) } : {}),
  log,
});
/* integracoes: tela Integrações (/api/integracoes), API v1, MCP, /desenvolvedores e /openapi.json */
integracoes.registrar(app);
/* equipe: conversas de equipe (src/equipe) — direta, grupos e o "Geral"; aviso pelo push que já existe. */
registrarChatEquipe(app, {
  chat: new ChatEquipe({ armazem: pool ? new ArmazemEquipePostgres(pool) : new ArmazemEquipeMemoria(), contas, repo, presencas, avisar: avisoPorPush(notificador), log }),
  auditoria,
});

// Relógio: reavaliações, lembretes e follow-ups a cada 30 s; relatório às 20h.
let relatorioEnviadoEm = '';
/* robustez: a rodada de 30 s nunca começa por cima da anterior (src/util/relogio.ts). */
const rodadaRelogio = umaPorVez('30 s', async () => {
  await sintonia.tick().catch((e) => log('Falha no relógio', String(e)));
  await chaveSerena.carregar(); // serena-chave: outro processo pode ter mexido; a pausa vencida volta sozinha
  if (!chaveSerena.pausada()) await agentesIa.controle.tick().catch((e) => log('Falha no relógio dos agentes de IA', String(e))); // volta para a IA (pausada: não muda o modo de ninguém)
  await automacoes.tick().catch((e) => log('Falha no relógio das automações', String(e))); // "esperar", fora do horário, parada na etapa
  await regrasFunil.tick().catch((e) => log('Falha no relógio das regras do funil', String(e))); // funil-atendimento: Sem resposta, Finalizado, lead parado
  await bots.tick().catch((e) => log('Falha no relógio dos bots', String(e))); // esperas, tempo limite das respostas, agente de IA
  await notificador.tick().catch((e) => log('Falha no relógio das notificações', String(e))); // lembretes que venceram, cliente esperando
  midias.avisar(); // novas tentativas de download que já venceram
  await capi.tick().catch((e) => log('Falha no relógio da CAPI', String(e))); // eventos da API de Conversões
  await rastreio.tick().catch((e) => log('Falha ao buscar nomes de anúncios', String(e)));
  await followup.tick().catch((e) => log('Falha no relógio do follow-up', String(e))); // cadências e confirmações de agenda
  await nps.tick().catch((e) => log('Falha no relógio da pesquisa de satisfação', String(e))); // pesquisas sem resposta no prazo
  await radar.tick().catch((e) => log('Falha no relógio do radar', String(e))); // prazos vencidos e respostas da IA pedidas pelo radar
  await notaLead.tick().catch((e) => log('Falha no relógio da nota do lead', String(e))); // nota-lead: avalia as que esperaram 2 min
  await avisosReuniao?.tick().catch((e) => log('Falha no relógio do agendamento online', String(e))); // atendimento-extra: lembrete antes da reunião
  if (!MENSAGENS_AUTOMATICAS_PAUSADAS) await relatorioDia.tick().catch((e) => log('Falha no relógio dos relatórios automáticos', String(e))); // relatorio-dia: uma vez só (chave única no banco)
  const agora = new Date();
  const p = partesBahia(agora);
  const real = numeros.find(ehReal);
  if (!MENSAGENS_AUTOMATICAS_PAUSADAS && p.hora === 20 && relatorioEnviadoEm !== dataISO(agora) && real) {
    relatorioEnviadoEm = dataISO(agora);
    // As conversas de demonstração não entram no relatório que sai pelo WhatsApp.
    const texto = await sintonia.relatorioDoDia(agora, undefined, await demo.conversasDemo().catch(() => undefined));
    for (const destino of destinosRelatorio()) {
      await sintonia.enviarAvulso(real, destino, texto).catch((e) => log('Falha no relatório', String(e)));
    }
  }
}, log);
const relogio = setInterval(() => void rodadaRelogio(), 30_000);

/* tipo-cliente: perfil das clientes em segundo plano, 10 conversas por minuto (sem perfil ou com mais de 7 dias). */
const rodadaTipoCliente = umaPorVez('tipo de cliente', () => perfisCliente.rodada(), log);
const relogioTipoCliente = setInterval(() => void rodadaTipoCliente(), 60_000);
relogioTipoCliente.unref();

// integracoes: fila dos webhooks de saída, a cada 5 s.
const rodadaWebhooks = umaPorVez('webhooks de saída', () => integracoes.tick(), log);
const relogioWebhooks = setInterval(() => void rodadaWebhooks(), 5_000);

// Fila das transmissões: a cada 2 s (o ritmo de cada número decide quantas saem).
const rodadaTransmissoes = umaPorVez('transmissões', async () => transmissoes?.tick(), log);
const relogioTransmissoes = setInterval(() => void rodadaTransmissoes(), 2_000);

// msg-agendada: mensagens agendadas, a cada 15 s (sai no máximo 15 s depois da hora marcada).
const rodadaAgendadas = umaPorVez('mensagens agendadas', () => motorAgendadas.tick(), log);
const relogioAgendadas = setInterval(() => void rodadaAgendadas(), 15_000);

// respostas-fluxos: passos dos fluxos de mensagens (esperas de segundos), a cada 1 s.
const rodadaFluxos = umaPorVez('fluxos de mensagens', async () => {
  await motorFluxos.tick();
  await motorFluxos.limpar(cfg.SINTONIA_EMPRESA_ID);
}, log);
const relogioFluxos = setInterval(() => void rodadaFluxos(), 1_000);

/* robustez: a reserva em disco (mensagens que chegaram com o banco fora) volta para a fila assim que o banco responde. */
const rodadaReserva = umaPorVez('reserva em disco', async () => {
  if (await reservaEntrada?.descarregar()) trabalhador.avisar();
});
const relogioReserva = setInterval(() => void rodadaReserva(), 5_000);
void rodadaReserva();

trabalhador.iniciar();
nomesWhatsapp.iniciar(); // contato-nome: primeira rodada uns segundos depois de subir, sem segurar a subida
void historicoMeta.continuar().catch((e) => log('Histórico da Meta: não deu para continuar ao subir', String(e))); // meta-historico
importadorHistorico?.avisar(); // robustez: histórico que ficou pela metade antes de reiniciar continua agora
await app.listen({ port: cfg.PORT, host: '0.0.0.0' });

// Desligamento limpo: para de aceitar, termina o que está em andamento, fecha o banco.
// Se cair de vez, nada se perde: as mensagens reservadas voltam para a fila quando a reserva vence.
for (const sinal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(sinal, async () => {
    log(`Recebido ${sinal}: encerrando`);
    clearInterval(relogio);
    clearInterval(relogioTipoCliente);
    clearInterval(relogioTransmissoes);
    clearInterval(relogioFluxos);
    clearInterval(relogioAgendadas);
    clearInterval(relogioWebhooks);
    clearInterval(relogioReserva);
    whatsappSaude.parar();
    nomesWhatsapp.parar();
    if (emailTick) clearInterval(emailTick);
    if (emailImap) clearInterval(emailImap);
    await app.close().catch(() => {});
    await trabalhador.parar();
    await importadorHistorico?.encerrar().catch(() => {});
    await historicoMeta.encerrar().catch(() => {}); // meta-historico
    // A IA em andamento tem até 15 s para terminar; o que ficar na fila volta pela tarefa "reavaliar" do banco.
    await Promise.race([filaIa?.encerrar(), new Promise((r) => setTimeout(r, 15_000))]);
    await Promise.race([Promise.all([rodadaRelogio.ocioso(), rodadaFluxos.ocioso(), rodadaAgendadas.ocioso(), rodadaTransmissoes.ocioso(), rodadaWebhooks.ocioso(), rodadaReserva.ocioso()]).catch(() => {}), new Promise((r) => setTimeout(r, 10_000))]);
    await notificador.ocioso().catch(() => {});
    await integracoes.webhooks.ocioso().catch(() => {});
    await whatsappSaude.ocioso().catch(() => {});
    await pool?.end().catch(() => {});
    await poolTravas?.end().catch(() => {});
    process.exit(0);
  });
}
log(`Sintonia no ar na porta ${cfg.PORT} com ${numeros.length} número(s) conectado(s).`);
