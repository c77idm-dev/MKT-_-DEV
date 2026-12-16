'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { exigirAcessoDevolucaoPorCodigo, exigirAcessoEmpresa, exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { CAMINHO_SEM_EMPRESA, empresaParaCriar, empresasEAtiva } from '@/modules/empresas/escopo-servidor';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { redirect } from 'next/navigation';
import { formatarDataHora } from '@/lib/formatar';
import { exigirPermissao } from '@/modules/auth/servidor';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { codigoInterno, type CodigoInterno } from '@/modules/devolucoes/codigo-interno';
import { ehCanal, ROTULO_CANAL, rotuloStatus, type Canal } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { normalizarRastreio } from '@/modules/devolucoes/rastreio';
import {
  criarNaoIdentificada,
  criarSemNumero,
  darChegadaPeloPedido,
  devolucaoPeloCodigo,
  receberPorRastreio,
  type NaoIdentificadaCriada,
  type ProdutosDoPacote,
  type ResultadoRecebimento,
} from '@/modules/devolucoes/recebimento';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { descricaoDoCodigo, produtosDoFormulario, validarProdutosInformados } from '@/modules/devolucoes/produtos-informados';
import { fichasDasDevolucoes, type FichaVenda } from '@/modules/mercado-livre/ficha-venda';
import { obterRetirada } from '@/modules/retiradas/consultas';
import { ROTULO_SITUACAO_RETIRADA } from '@/modules/retiradas/dominio';
import { comAvisoDoPedido, desconhecidoDaMesmaEtiqueta, mesmaLeituraDaCamera, mesmoPedidoDaCamera } from './guarda';
import { mensagemChegada, notaAchada } from './mensagens';

/**
 * `nota` (extra, E25): por qual número da etiqueta do ML a devolução foi achada, quando não foi pelo rastreio.
 * `escolher` (extra, E27): achadas pelo número do pedido do ML, nada registrado; a tela mostra a ficha da venda (uma) ou a
 * lista (mais de uma), e a pessoa toca em "Dar chegada" na que chegou. `lidaEm` muda a cada leitura (a tela remonta a
 * ficha e a trava do toque duplo recomeça). `aindaEsperam` (extra, E27): no cartão verde (e, 24/11, no amarelo "Este
 * pacote já chegou") que ficou diante de outro código do mesmo pedido lido pela câmera, as devoluções desse pedido que
 * ainda esperam o pacote (ver comAvisoDoPedido). `jaChegou` (24/11): o aviso é o "Este pacote já chegou" (e não o "Fale
 * com o Gestor"), o único amarelo que fica diante do número do pedido lido pela câmera.
 */
export type EstadoRecebimento =
  | { tipo: 'inicial' }
  | {
      tipo: 'sucesso';
      titulo: string;
      mensagem: string;
      codigos: string[];
      nota?: string;
      /** `comUnidades` (extra, E32): o Operador informou os produtos; a conferência não espera o Gestor. */
      naoIdentificada?: { id: string; codigo: string; comUnidades?: true };
      aindaEsperam?: string[];
    }
  | { tipo: 'aviso'; titulo: string; mensagem: string; codigos: string[]; nota?: string; jaChegou?: true; aindaEsperam?: string[] }
  | { tipo: 'escolher'; codigoLido: string; lidaEm: number; fichas: FichaVenda[]; nota: string }
  | { tipo: 'nao_encontrada'; rastreio: string }
  /**
   * (extra, revisão da E29) O código do sistema (DEV-… ou RF-…) digitado no campo: diz onde a devolução (ou a retirada)
   * está, sem registrar nada e sem a pergunta "De onde veio este pacote?". `conferir`: a devolução que espera a
   * conferência (ou está em conferência com quem leu); `retirada`: o link da Retirada do Full.
   */
  | { tipo: 'codigo_interno'; titulo: string; mensagem: string; nota: string; codigos: string[]; conferir?: string; retirada?: { codigo: string; rotulo: string } }
  /** (extra, E34, contrato §3.4) O pacote é de outra empresa que a pessoa acessa: "Trocar para X". Nada foi registrado. */
  | { tipo: 'outra_empresa'; titulo: string; mensagem: string; codigo: string; empresa: { id: string; nome: string } }
  /** (extra, E34, R2) O pacote espera a chegada e não tem empresa (dados antigos): "De qual empresa?". Nada foi registrado. */
  | { tipo: 'escolher_empresa'; rastreio: string; codigos: string[] }
  | { tipo: 'erro'; mensagem: string };

const MENSAGEM_MUDOU = 'A situação desta devolução mudou agora. Leia o pacote de novo.';
/** O mesmo limite do rastreio (`rastreioOuErro`). */
const LIMITE_RASTREIO = 60;
const NOTA_CODIGO_INTERNO = 'Código do sistema, não da etiqueta: a chegada se registra pelo rastreio ou pelo número do pedido (extra).';

/** (extra, revisão da E29) Onde está a devolução (DEV-…) ou a retirada (RF-…) do código do sistema. Nada é registrado. */
async function estadoDoCodigoInterno(db: ReturnType<typeof obterDb>, interno: CodigoInterno, usuario: UsuarioSessao): Promise<EstadoRecebimento> {
  const base = { tipo: 'codigo_interno' as const, nota: NOTA_CODIGO_INTERNO };
  if (interno.tipo === 'RF') {
    const r = await obterRetirada(db, interno.codigo);
    // (extra, E34) A retirada de outra empresa sem acesso é como se não existisse.
    if (!r || !(await temAcesso(() => exigirAcessoRetirada(db, usuario, r.id)))) return { tipo: 'erro', mensagem: `Retirada ${interno.codigo} não encontrada.` };
    if (r.situacao === 'ABERTA') {
      return { ...base, titulo: `Esta é a retirada ${r.codigo}`, mensagem: 'A Retirada do Full está aberta: continue a conferência dela.', codigos: [], retirada: { codigo: r.codigo, rotulo: 'Continuar' } };
    }
    return {
      ...base,
      titulo: `Retirada ${r.codigo}`,
      mensagem: `Esta Retirada do Full está ${ROTULO_SITUACAO_RETIRADA[r.situacao].toLowerCase()}.`,
      codigos: [],
      retirada: { codigo: r.codigo, rotulo: 'Ver a retirada' },
    };
  }
  const d = await devolucaoPeloCodigo(db, interno.codigo);
  if (!d || !(await temAcesso(() => exigirAcessoDevolucaoPorCodigo(db, usuario, interno.codigo)))) {
    return { tipo: 'erro', mensagem: `Devolução ${interno.codigo} não encontrada.` };
  }
  const status = rotuloStatus(d.status);
  switch (d.status) {
    case 'PENDENTE_CHEGADA':
    case 'NO_CD_MARKETPLACE':
      return { ...base, titulo: 'Ainda espera o pacote', mensagem: `${d.codigo} ainda espera o pacote. Leia a etiqueta do pacote (rastreio ou número do pedido).`, codigos: [d.codigo] };
    case 'CANCELADA':
    case 'EXTRAVIADA':
      return { ...base, titulo: 'Fale com o Gestor', mensagem: `${d.codigo} está ${status.toLowerCase()}. Separe o pacote e avise o Gestor.`, codigos: [d.codigo] };
    case 'AGUARDANDO_CONFERENCIA':
      if (d.naoIdentificada && d.unidades === 0) {
        return { ...base, titulo: `Esta é a devolução ${d.codigo}`, mensagem: 'Pacote não identificado: o Gestor liga ao pedido antes da conferência.', codigos: [d.codigo] };
      }
      return { ...base, titulo: `Esta é a devolução ${d.codigo}`, mensagem: 'Já chegou e espera a conferência.', codigos: [d.codigo], conferir: d.codigo };
    case 'EM_CONFERENCIA':
      return d.conferenteId === usuario.id
        ? { ...base, titulo: `Esta é a devolução ${d.codigo}`, mensagem: 'Está em conferência com você.', codigos: [d.codigo], conferir: d.codigo }
        : { ...base, titulo: `Esta é a devolução ${d.codigo}`, mensagem: 'Está em conferência com outra pessoa.', codigos: [d.codigo] };
    default:
      return { ...base, titulo: `Devolução ${d.codigo}`, mensagem: `Status: ${status}.`, codigos: [d.codigo] };
  }
}

/** (extra, E34) O acesso à empresa do registro: sem ele, a tela responde "não encontrada". */
async function temAcesso(conferir: () => Promise<unknown>): Promise<boolean> {
  try {
    await conferir();
    return true;
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return false;
    throw erro;
  }
}

/**
 * (extra, E34) A empresa ativa da tela: o campo oculto `empresaId` do formulário (renderizado pela página; o cookie nunca é
 * autoridade para escrever), conferido contra as permitidas. Sem o campo, a ativa da pessoa.
 */
async function empresaDaTela(usuario: UsuarioSessao, dados: FormData): Promise<string> {
  const doForm = String(dados.get('empresaId') ?? '').trim();
  if (doForm) return (await exigirAcessoEmpresa(obterDb(), usuario, doForm)).id;
  const { ativa } = await empresasEAtiva(usuario);
  if (!ativa) redirect(CAMINHO_SEM_EMPRESA);
  return ativa.id;
}

/** Só põe a nota no estado quando há uma (o estado da leitura pelo rastreio fica como sempre foi). */
function comNota(nota: string | undefined): { nota?: string } {
  return nota ? { nota } : {};
}

/**
 * Pela câmera, o "já chegou" de outro código da mesma etiqueta: o cartão verde fica (E25). (extra, E27) Achada pelo
 * número do pedido, o "já chegou" ou o "Fale com o Gestor" fala da mais recente do pedido, que pode ser outra: se o
 * cartão (o verde ou, 24/11, o amarelo "Este pacote já chegou") é de uma devolução desse pedido, ele fica; nenhuma
 * devolução do pedido espera mais o pacote, e o aviso das que esperavam sai. Pelo rastreio ou pelo envio, o "já chegou"
 * da devolução do cartão (o verde ou, 24/11, o amarelo "já chegou") também deixa o cartão como está, com o aviso; o
 * "Fale com o Gestor" aparece como na E25.
 */
function mesmaEtiqueta(
  r: { tipo: 'ja_recebida' | 'bloqueada'; codigo: string; codigosDoPedido?: string[] },
  anterior: EstadoRecebimento,
  daCamera: boolean,
): EstadoRecebimento | null {
  if (r.codigosDoPedido) return mesmaLeituraDaCamera(anterior, daCamera, r.codigosDoPedido) ? comAvisoDoPedido(anterior, []) : null;
  return r.tipo === 'ja_recebida' && mesmaLeituraDaCamera(anterior, daCamera, [r.codigo]) ? anterior : null;
}

/** O cartão de cada resposta do Recebimento (menos a escolha pelo pedido, que monta a ficha). */
function estadoDaResposta(r: Exclude<ResultadoRecebimento, { tipo: 'escolher' }>, anterior: EstadoRecebimento, daCamera: boolean): EstadoRecebimento {
  switch (r.tipo) {
    case 'recebidas':
      revalidatePath('/fluxo');
      revalidatePath('/bancada'); // (E29) a fila da Bancada
      return {
        tipo: 'sucesso',
        titulo: 'Chegada registrada',
        mensagem: mensagemChegada(r.codigos, r.doArmazemML ?? [], formatarDataHora(r.em)),
        codigos: r.codigos,
        ...comNota(notaAchada(r.achadaPor, r.codigos.length)),
      };
    case 'ja_recebida':
      return (
        mesmaEtiqueta(r, anterior, daCamera) ?? {
          tipo: 'aviso',
          titulo: 'Este pacote já chegou',
          mensagem: `${r.codigo} já tinha chegado${r.recebidaEm ? ` em ${formatarDataHora(r.recebidaEm)}` : ''}. Status: ${rotuloStatus(r.status)}.`,
          codigos: [r.codigo],
          ...comNota(notaAchada(r.achadaPor, 1)),
          jaChegou: true,
        }
      );
    case 'bloqueada':
      return (
        mesmaEtiqueta(r, anterior, daCamera) ?? {
          tipo: 'aviso',
          titulo: 'Fale com o Gestor',
          mensagem: `${r.codigo} está ${rotuloStatus(r.status).toLowerCase()}. Separe o pacote e avise o Gestor.`,
          codigos: [r.codigo],
          ...comNota(notaAchada(r.achadaPor, 1)),
        }
      );
    case 'nao_encontrada':
      return { tipo: 'nao_encontrada', rastreio: r.rastreio };
    case 'outra_empresa':
      return {
        tipo: 'outra_empresa',
        titulo: `Este pacote é da empresa ${r.empresa.nome}`,
        mensagem: `${r.codigo} é da empresa ${r.empresa.nome}. Troque para ela para registrar a chegada. Nada foi registrado.`,
        codigo: r.codigo,
        empresa: r.empresa,
      };
    case 'escolher_empresa':
      return { tipo: 'escolher_empresa', rastreio: r.rastreio, codigos: r.codigos };
  }
}

/**
 * `origem=camera` (extra, E25): a leitura veio da câmera, que manda pelo botão escondido do formulário.
 * `intencao=dar_chegada` (extra, E27): o toque em "Dar chegada" na ficha, com a devolução escolhida e o pedido lido.
 * `proximo=1` (extra, revisão da E29): a leitura veio depois do "Próximo pacote" (desliga `desconhecidoDaMesmaEtiqueta`).
 * `intencao=criar_sem_numero` (extra, E40): o pacote sem nenhum número, com a chave do envio (`idEnvio`) no lugar do rastreio.
 */
export async function registrarChegadaAcao(anterior: EstadoRecebimento, dados: FormData): Promise<EstadoRecebimento> {
  const usuario = await exigirPermissao('operar_devolucoes');
  const rastreio = String(dados.get('rastreio') ?? '');
  const daCamera = dados.get('origem') === 'camera';
  const proximo = dados.get('proximo') === '1';
  const intencao = dados.get('intencao');
  const db = obterDb();
  try {
    if (intencao === 'criar_sem_numero') {
      // (extra, E40, Suporte nº 132) O pacote sem nenhum número: o mesmo caminho da não identificada, sem rastreio; o toque
      // duplo e o reenvio são barrados pela chave do envio que a tela criou (`idEnvio`).
      const pacote = pacoteDoFormulario(dados);
      if (!pacote) return { tipo: 'erro', mensagem: 'Marketplace desconhecido. Escolha de novo.' };
      const criada = await criarSemNumero(db, String(dados.get('idEnvio') ?? ''), usuario, await empresaParaCriar(usuario, dados), new Date(), pacote.canal, pacote.produtos);
      revalidatePath('/fluxo');
      revalidatePath('/bancada'); // (E29) a fila da Bancada
      return estadoDoSemNumero(criada, pacote.canal);
    }
    if (intencao === 'criar_nao_identificada') {
      const pacote = pacoteDoFormulario(dados);
      if (!pacote) return { tipo: 'erro', mensagem: 'Marketplace desconhecido. Escolha de novo.' };
      const { canal, produtos } = pacote;
      const criada = await criarNaoIdentificada(db, rastreio, usuario, await empresaParaCriar(usuario, dados), new Date(), canal, produtos);
      revalidatePath('/fluxo');
      revalidatePath('/bancada'); // (E29) a fila da Bancada
      const marketplace = canal ? ` (marketplace: ${ROTULO_CANAL[canal]})` : '';
      if (criada.unidades > 0) {
        const aviso = criada.pedidoJaTem ? ` O pedido informado já tem a devolução ${criada.pedidoJaTem}: o Gestor confere (extra).` : '';
        return {
          tipo: 'sucesso',
          titulo: 'Chegada registrada',
          mensagem: `${criada.codigo} foi para "Pedidos Chegados - Aguardando Conferência" com ${criada.unidades} ${criada.unidades === 1 ? 'unidade' : 'unidades'}${marketplace}, pelos produtos que você informou (extra). Tire a Foto 1 e a Foto 2 abaixo e confira: não precisa esperar o Gestor.${aviso}`,
          codigos: [criada.codigo],
          naoIdentificada: { id: criada.id, codigo: criada.codigo, comUnidades: true },
        };
      }
      return {
        tipo: 'sucesso',
        titulo: 'Pacote não identificado registrado',
        mensagem: `${criada.codigo} foi para "Pedidos Chegados - Aguardando Conferência", marcada como não identificada${marketplace}. Tire a Foto 1 e a Foto 2 abaixo; o Gestor liga ao pedido depois.`,
        codigos: [criada.codigo],
        naoIdentificada: { id: criada.id, codigo: criada.codigo },
      };
    }
    if (intencao === 'dar_chegada') {
      const devolucaoId = String(dados.get('devolucaoId') ?? '');
      const codigoLido = String(dados.get('codigoLido') ?? '');
      const r = await darChegadaPeloPedido(db, { devolucaoId, codigoLido, empresaId: await empresaDaTela(usuario, dados) }, usuario);
      if (r.tipo === 'escolher') return { tipo: 'erro', mensagem: MENSAGEM_MUDOU }; // não acontece: a chegada não procura
      return estadoDaResposta(r, anterior, false);
    }
    // (extra, revisão da E29) O código do sistema (DEV-… ou RF-…) não é um pacote desconhecido.
    const interno = codigoInterno(rastreio);
    if (interno) return await estadoDoCodigoInterno(db, interno, usuario);
    // (extra, revisão da E29) Pela câmera, com o cartão que fica na tela, o código desconhecido (ou longo demais) é a
    // mesma etiqueta: o cartão fica (guarda.ts).
    const mesmaEtiquetaDesconhecida = desconhecidoDaMesmaEtiqueta(anterior, daCamera, proximo);
    if (mesmaEtiquetaDesconhecida && normalizarRastreio(rastreio).length > LIMITE_RASTREIO) return anterior;
    // (extra, E34) A empresa da tela; `empresaBalde`: a resposta do "De qual empresa?" para o pacote sem empresa.
    const ativaId = await empresaDaTela(usuario, dados);
    const paraBaldeTexto = String(dados.get('empresaBalde') ?? '').trim();
    const paraBalde = paraBaldeTexto ? (await exigirAcessoEmpresa(db, usuario, paraBaldeTexto, { escrita: true })).id : null;
    const r = await receberPorRastreio(db, rastreio, usuario, new Date(), { ativaId, paraBalde });
    if (r.tipo === 'nao_encontrada' && mesmaEtiquetaDesconhecida) return anterior;
    if (r.tipo !== 'escolher') return estadoDaResposta(r, anterior, daCamera);
    // (E27) A câmera continua lendo a mesma etiqueta: outro código do mesmo pedido não troca a ficha aberta, o cartão
    // verde de uma chegada desse pedido nem (24/11) o amarelo "Este pacote já chegou" de uma devolução dele; o cartão
    // ganha o aviso das devoluções que ainda esperam o pacote.
    if (mesmoPedidoDaCamera(anterior, daCamera, r.codigosDoPedido)) return comAvisoDoPedido(anterior, r.codigos);
    const fichas = await fichasDasDevolucoes(db, r.ids);
    if (fichas.length === 0) return { tipo: 'erro', mensagem: MENSAGEM_MUDOU };
    return { tipo: 'escolher', codigoLido: r.codigoLido, lidaEm: Date.now(), fichas, nota: notaAchada(r.achadaPor, fichas.length) ?? '' };
  } catch (erro) {
    if (erro instanceof ErroDevolucao) return { tipo: 'erro', mensagem: erro.message };
    throw erro;
  }
}

/**
 * (extra, E31 e E32) O marketplace e os produtos do pacote, do formulário "Quais produtos vieram?". `canal` ausente ou
 * "Não sei" = vazio, como antes; valor inválido devolve null (a tela pede para escolher de novo). "Sem produtos" registra
 * como na E31. A validação dos produtos lança `ErroDevolucao`, como antes.
 */
function pacoteDoFormulario(dados: FormData): { canal: Canal | null; produtos: ProdutosDoPacote | undefined } | null {
  const canalTexto = String(dados.get('canal') ?? '');
  if (canalTexto && !ehCanal(canalTexto)) return null;
  const canal = canalTexto && ehCanal(canalTexto) ? canalTexto : null;
  const semProdutos = dados.get('semProdutos') === '1';
  const informados = semProdutos ? [] : produtosDoFormulario(dados);
  const produtos = informados.length > 0 ? { itens: validarProdutosInformados(informados), pedido: String(dados.get('pedido') ?? '') } : undefined;
  return { canal, produtos };
}

/**
 * (extra, E40) O cartão verde do pacote sem nenhum número. O código DEV é o único número do pacote: a nota pede para
 * escrevê-lo nele. Com os produtos informados, a conferência segue sem o Gestor (E32); sem eles, o Gestor liga antes (E31).
 * O mesmo envio repetido (toque duplo, rede lenta) mostra o mesmo cartão, sem criar outra devolução.
 */
function estadoDoSemNumero(criada: NaoIdentificadaCriada, canal: Canal | null): EstadoRecebimento {
  const marketplace = canal ? ` (marketplace: ${ROTULO_CANAL[canal]})` : '';
  const repetido = criada.jaRegistrada ? ' O registro já tinha sido feito: nada foi criado de novo.' : '';
  const nota = `Escreva ${criada.codigo} no pacote: é o único número dele (extra).${repetido}`;
  if (criada.unidades > 0) {
    const aviso = criada.pedidoJaTem ? ` O pedido informado já tem a devolução ${criada.pedidoJaTem}: o Gestor confere (extra).` : '';
    return {
      tipo: 'sucesso',
      titulo: 'Chegada registrada',
      mensagem: `${criada.codigo} (pacote sem nenhum número) foi para "Pedidos Chegados - Aguardando Conferência" com ${criada.unidades} ${criada.unidades === 1 ? 'unidade' : 'unidades'}${marketplace}, pelos produtos que você informou (extra). Tire a Foto 1 e a Foto 2 abaixo e confira: não precisa esperar o Gestor. O Gestor liga à venda e à empresa certas depois.${aviso}`,
      codigos: [criada.codigo],
      nota,
      naoIdentificada: { id: criada.id, codigo: criada.codigo, comUnidades: true },
    };
  }
  return {
    tipo: 'sucesso',
    titulo: 'Pacote sem número registrado',
    mensagem: `${criada.codigo} foi para "Pedidos Chegados - Aguardando Conferência", marcada como não identificada${marketplace}. Tire a Foto 1 e a Foto 2 abaixo; o Gestor liga à venda e à empresa certas depois.`,
    codigos: [criada.codigo],
    nota,
    naoIdentificada: { id: criada.id, codigo: criada.codigo },
  };
}

/** (extra, E32) A descrição do produto do EAN lido, para a lista "Quais produtos vieram?" ("sem cadastro" quando não acha). */
export async function descricaoDoEanAcao(
  ean: string,
  escolhidoId?: string,
): Promise<{ descricao: string | null; sku: string | null; codigoUsado?: 'SKU'; candidatos?: ProdutoCandidato[]; escolhaInvalida?: true; desconhecido?: true }> {
  await exigirPermissao('operar_devolucoes');
  // (extra) O campo aceita o EAN ou o SKU: pelo EAN a resposta é a de sempre; pelo SKU diz o produto; dois produtos, a lista.
  const r = await descricaoDoCodigo(obterDb(), String(ean).slice(0, 100), typeof escolhidoId === 'string' ? escolhidoId : undefined);
  if (r.tipo === 'varios') return { descricao: null, sku: null, candidatos: r.candidatos };
  if (r.tipo === 'escolha_invalida') return { descricao: null, sku: null, escolhaInvalida: true };
  if (r.tipo === 'desconhecido') return { descricao: null, sku: null, desconhecido: true };
  if (r.tipo === 'achou') return { descricao: r.descricao, sku: r.sku, ...(r.codigoUsado === 'SKU' ? { codigoUsado: 'SKU' as const } : {}) };
  return { descricao: null, sku: null };
}
