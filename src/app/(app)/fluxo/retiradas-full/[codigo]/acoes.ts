'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { RespostaAcao } from '@/components/conferencia/tipos';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { pode } from '@/modules/auth/permissoes';
import { exigirPermissao } from '@/modules/auth/servidor';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { destinoDepoisDaRetiradaV2 } from '@/modules/bancada/dominio';
import { exigirAcessoRetirada } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { rotuloStatus } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { fichasDasDevolucoes, type FichaVenda } from '@/modules/mercado-livre/ficha-venda';
import { listarItensRetirada, type ItemRetiradaVista } from '@/modules/retiradas/consultas';
import { apagarRetirada, reabrirRetirada, trocarDestinoItemRetirada } from '@/modules/retiradas/correcoes';
import { ehCodigoRetirada } from '@/modules/retiradas/dominio';
import { MENSAGEM_PEDIDO_VAZIO, mensagemPedidoDeOutraEmpresa } from '@/modules/retiradas/empresa-da-sacola';
import { mudarEmpresaDaRetirada } from '@/modules/retiradas/mudar-empresa';
import { corrigirPedidoDoItem } from '@/modules/retiradas/pedido-gestor';
import { enviarRetiradaParaAnalise, ErroPendenciasRetirada } from '@/modules/retiradas/enviar-analise';
import { ErroRetirada } from '@/modules/retiradas/erros';
import { guardarRetirada } from '@/modules/retiradas/guardar';
import { contaDaRetirada, lerReclamacaoDoItemNaHora, motivosDosItensDaRetirada, type MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';
import { obterFila } from '@/modules/fila/fila';
import { adiantarBuscaDosPedidos } from '@/modules/mercado-livre/pedidos-reclamacoes';
import { mensagemDoErro } from '@/lib/log';
import {
  alterarQuantidade,
  biparProduto,
  concluirRetirada,
  criarPeloPedidoMLEDarChegada,
  decidirDestinoItem,
  dividirItem,
  itensSemDefeito,
  juntarItem,
  darChegadaPelaEtiquetaAmarela,
  informarPedidoDoItem,
  marcarSemDefeito,
  procurarPelaEtiquetaAmarela,
  processoDaRetirada,
  removerItem,
  separarItem,
  type ResultadoEtiquetaAmarelaML,
} from '@/modules/retiradas/retiradas';
import { textoDoForm } from '@/lib/formulario';
import type { ProdutoCandidato } from '@/modules/catalogo/codigo-lido';
import { mensagemChegada } from '../../recebimento/mensagens';

/** `semDefeito` (extra, E35): os itens marcados "Sem defeito" (fluxo novo; no antigo, sempre vazio). */
export type ResultadoAcaoRetirada =
  | {
      ok: true;
      itens: ItemRetiradaVista[];
      semDefeito?: string[];
      pedirDescricao?: string;
      /** (extra) Bipar pelo SKU: o SKU casa com mais de um produto; a tela mostra a lista e nada foi registrado. */
      escolher?: { codigo: string; candidatos: ProdutoCandidato[] };
      /** (extra) O item que a leitura somou ou criou (o aviso "Somado: …" não depende do EAN guardado: o SKU não é um EAN). */
      somadoItemId?: string;
      /** (extra, 14/12) O "Motivo do cliente" de cada item com o pedido da etiqueta amarela (pelo id do item). */
      motivos?: Record<string, MotivoDoItem>;
    }
  | { ok: false; mensagem: string };

/**
 * (extra, E27) Etiqueta amarela: a devolução do ML que vem no meio da retirada. `escolher`: a ficha da venda (ou a lista)
 * para "Dar chegada nesta devolução" (`lidaEm` remonta a ficha a cada busca, para a trava do toque duplo); `chegada`: a
 * chegada registrada (a devolução vai para a etapa 2, fora dos itens da retirada).
 */
export type ResultadoEtiquetaAmarela =
  | { tipo: 'escolher'; codigoLido: string; lidaEm: number; fichas: FichaVenda[] }
  /**
   * (extra, 08/12) O pedido não está no sistema e foi lido no ML pela conta da empresa da retirada: o cartão "Pedido N no
   * Mercado Livre", com "Criar a devolução e dar chegada" (`lidaEm` remonta o cartão, para a trava do toque duplo). Só o
   * que a tela mostra: a data já no horário de Brasília e cada linha (título, SKU e quantidade).
   */
  | {
      tipo: 'pedido_no_ml';
      codigoLido: string;
      lidaEm: number;
      pedido: string;
      vendidaEm: string | null;
      itens: { titulo: string | null; sku: string | null; quantidade: number | null }[];
    }
  /** `criada` (extra, 08/12): a devolução nasceu agora, pelo pedido do ML, junto com a chegada. */
  | { tipo: 'chegada'; codigos: string[]; mensagem: string; criada?: boolean }
  | { tipo: 'aviso'; titulo: string; mensagem: string; codigos: string[] }
  /**
   * (extra, 11/12) O pedido é de outra empresa que a pessoa acessa: a retirada foi aberta na empresa errada. `podeMudar`: quem
   * vê o atalho para o "Mudar de empresa" do Corrigir (o Gestor).
   */
  | { tipo: 'outra_empresa_ml'; mensagem: string; dona: string; podeMudar: boolean }
  | { tipo: 'erro'; mensagem: string };

const MENSAGEM_MUDOU = 'A situação desta devolução mudou agora. Procure o pedido de novo.';

async function respostaDaEtiqueta(
  db: ReturnType<typeof obterDb>,
  r: ResultadoEtiquetaAmarelaML,
  usuario: UsuarioSessao,
  criada = false,
): Promise<ResultadoEtiquetaAmarela> {
  switch (r.tipo) {
    case 'escolher': {
      const fichas = await fichasDasDevolucoes(db, r.ids);
      if (fichas.length === 0) return { tipo: 'erro', mensagem: MENSAGEM_MUDOU };
      return { tipo: 'escolher', codigoLido: r.codigoLido, lidaEm: Date.now(), fichas };
    }
    case 'recebidas':
      revalidatePath('/fluxo');
      return {
        tipo: 'chegada',
        codigos: r.codigos,
        mensagem: mensagemChegada(r.codigos, r.doArmazemML ?? [], formatarDataHora(r.em)),
        ...(criada ? { criada: true } : {}),
      };
    case 'ja_recebida':
      return {
        tipo: 'aviso',
        titulo: 'Este pacote já chegou',
        mensagem: `${r.codigo} já tinha chegado${r.recebidaEm ? ` em ${formatarDataHora(r.recebidaEm)}` : ''}. Status: ${rotuloStatus(r.status)}.`,
        codigos: [r.codigo],
      };
    case 'bloqueada':
      return {
        tipo: 'aviso',
        titulo: 'Fale com o Gestor',
        mensagem: `${r.codigo} está ${rotuloStatus(r.status).toLowerCase()}. Separe o pacote e avise o Gestor.`,
        codigos: [r.codigo],
      };
    case 'nao_encontrada':
      return { tipo: 'erro', mensagem: `Nenhuma devolução do ML com o pedido ${r.rastreio}. Confira o número na etiqueta amarela.` };
    // (extra, E34) A devolução é de outra empresa que a pessoa acessa: nada é registrado nesta retirada.
    case 'outra_empresa':
      return {
        tipo: 'aviso',
        titulo: `Este pacote é da empresa ${r.empresa.nome}`,
        mensagem: `${r.codigo} é de outra empresa: registre a chegada pelo Receber pacote, com a empresa ${r.empresa.nome}.`,
        codigos: [r.codigo],
      };
    case 'escolher_empresa':
      return { tipo: 'erro', mensagem: MENSAGEM_MUDOU };
    // (extra, 08/12) O pedido lido no ML pela conta da empresa da retirada.
    case 'pedido_no_ml':
      return {
        tipo: 'pedido_no_ml',
        codigoLido: r.codigoLido,
        lidaEm: Date.now(),
        pedido: r.venda.pedidoId,
        vendidaEm: r.venda.vendidaEm ? formatarDataHora(r.venda.vendidaEm) : null,
        itens: r.venda.itens.map((i) => ({ titulo: i.titulo, sku: i.sku, quantidade: i.quantidade })),
      };
    case 'pedido_fora_da_conta':
      return {
        tipo: 'erro',
        mensagem: `O pedido ${r.pedido} não é da conta ${r.empresa} no Mercado Livre. Confira o número na etiqueta amarela e a empresa da retirada.`,
      };
    case 'pedido_de_outra_empresa':
      return {
        tipo: 'outra_empresa_ml',
        mensagem: mensagemPedidoDeOutraEmpresa(r.pedido, r.dona.nome, r.empresa),
        dona: r.dona.nome,
        podeMudar: pode(usuario.perfil, 'administrar'),
      };
    case 'ml_indisponivel':
      return { tipo: 'erro', mensagem: 'O Mercado Livre não respondeu agora. Tente de novo em 1 minuto.' };
  }
}

/**
 * (extra, E34) Toda ação sobre a retirada confere o acesso à empresa dela (fora do acesso: "Retirada não encontrada.",
 * sem vazar a existência).
 */
async function exigirRetiradaDaPessoa(retiradaId: string, usuario: UsuarioSessao): Promise<void> {
  try {
    await exigirAcessoRetirada(obterDb(), usuario, String(retiradaId));
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroRetirada('Retirada não encontrada.');
    throw erro;
  }
}

async function naEtiqueta(
  usuario: UsuarioSessao,
  fazer: (db: ReturnType<typeof obterDb>) => Promise<ResultadoEtiquetaAmarelaML>,
  criada = false,
): Promise<ResultadoEtiquetaAmarela> {
  const db = obterDb();
  try {
    return await respostaDaEtiqueta(db, await fazer(db), usuario, criada);
  } catch (erro) {
    if (erro instanceof ErroRetirada || erro instanceof ErroDevolucao) return { tipo: 'erro', mensagem: erro.message };
    throw erro;
  }
}

/** (extra, E27) "Etiqueta amarela": procura o número do pedido impresso na etiqueta. Nada é registrado. */
export async function procurarEtiquetaAmarelaAcao(retiradaId: string, numero: string): Promise<ResultadoEtiquetaAmarela> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return naEtiqueta(usuario, async (db) => {
    await exigirRetiradaDaPessoa(retiradaId, usuario);
    return procurarPelaEtiquetaAmarela(db, String(retiradaId), String(numero ?? ''), usuario);
  });
}

/** (extra, E27) "Dar chegada nesta devolução": a chegada da devolução tocada, pela retirada. */
export async function darChegadaEtiquetaAmarelaAcao(retiradaId: string, devolucaoId: string, codigoLido: string): Promise<ResultadoEtiquetaAmarela> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return naEtiqueta(usuario, async (db) => {
    await exigirRetiradaDaPessoa(retiradaId, usuario);
    return darChegadaPelaEtiquetaAmarela(db, String(retiradaId), { devolucaoId: String(devolucaoId), codigoLido: String(codigoLido ?? '') }, usuario);
  });
}

/**
 * (extra, 08/12) "Criar a devolução e dar chegada": a tela manda só a retirada e o número do pedido; o serviço relê o pedido
 * no ML. A chegada que volta daqui é sempre de uma devolução criada agora (a busca de sempre nunca registra a chegada).
 */
export async function criarPeloPedidoMLEtiquetaAmarelaAcao(retiradaId: string, numero: string): Promise<ResultadoEtiquetaAmarela> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return naEtiqueta(usuario, async (db) => {
    await exigirRetiradaDaPessoa(retiradaId, usuario);
    return criarPeloPedidoMLEDarChegada(db, String(retiradaId), String(numero ?? ''), usuario);
  }, true);
}

/** Toda ação da tela devolve a lista de itens atualizada (a tela não precisa recarregar a página). */
async function executar(
  retiradaId: string,
  usuario: UsuarioSessao,
  fazer: (db: ReturnType<typeof obterDb>) => Promise<string | void>,
): Promise<ResultadoAcaoRetirada> {
  const db = obterDb();
  try {
    await exigirRetiradaDaPessoa(retiradaId, usuario);
    const pedirDescricao = await fazer(db);
    const [itens, semDefeito] = await Promise.all([listarItensRetirada(db, String(retiradaId)), itensSemDefeito(db, String(retiradaId))]);
    // (extra, 14/12) Só quando algum item tem o pedido da etiqueta amarela (a tela só mostra o motivo do pedido atual do item).
    const motivos = itens.some((i) => i.pedidoMl) ? { motivos: await motivosDosItensDaRetirada(db, usuario, String(retiradaId)) } : {};
    return pedirDescricao ? { ok: true, itens, semDefeito, ...motivos, pedirDescricao } : { ok: true, itens, semDefeito, ...motivos };
  } catch (erro) {
    if (erro instanceof ErroRetirada) return { ok: false, mensagem: erro.message };
    throw erro;
  }
}

/** (extra) O campo aceita o EAN ou o SKU; `escolhidoId` é o produto tocado na lista (o servidor confere de novo). */
export async function biparAcao(retiradaId: string, ean: string, descricao: string | null, escolhidoId?: string): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  let escolher: { codigo: string; candidatos: ProdutoCandidato[] } | undefined;
  let somadoItemId: string | undefined;
  const resposta = await executar(retiradaId, usuario, async (db) => {
    const r = await biparProduto(
      db,
      String(retiradaId),
      String(ean ?? ''),
      descricao === null ? null : String(descricao),
      usuario,
      typeof escolhidoId === 'string' ? escolhidoId : undefined,
    );
    if (r.tipo === 'escolher') escolher = { codigo: r.codigo, candidatos: r.candidatos };
    if (r.tipo === 'somado') somadoItemId = r.itemId;
    return r.tipo === 'pedir_descricao' ? r.ean : undefined;
  });
  if (!resposta.ok) return resposta;
  return { ...resposta, ...(escolher ? { escolher } : {}), ...(somadoItemId ? { somadoItemId } : {}) };
}

export async function quantidadeAcao(retiradaId: string, itemId: string, delta: 1 | -1): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, (db) => alterarQuantidade(db, String(retiradaId), String(itemId), Number(delta) === 1 ? 1 : -1, usuario));
}

export async function removerAcao(retiradaId: string, itemId: string): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, (db) => removerItem(db, String(retiradaId), String(itemId), usuario));
}

/** (extra, E30) O Operador decide o destino do item (Estoque Bom ou Estoque Problema). As regras ficam no serviço. */
export async function destinoAcao(
  retiradaId: string,
  itemId: string,
  escolha: { destino: string; motivo: string | null; observacao: string },
): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, (db) =>
    decidirDestinoItem(
      db,
      String(retiradaId),
      String(itemId),
      { destino: escolha?.destino, motivo: escolha?.motivo ?? null, observacao: typeof escolha?.observacao === 'string' ? escolha.observacao : '' },
      usuario,
    ),
  );
}

/** (extra, E30) Dividir o item: quantas unidades vão para o Estoque Problema, com o motivo e a observação. */
export async function dividirAcao(
  retiradaId: string,
  itemId: string,
  p: { quantidade: number; motivo: string | null; observacao: string },
): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, async (db) => {
    await dividirItem(db, String(retiradaId), String(itemId), { quantidade: p?.quantidade, motivo: p?.motivo ?? null, observacao: typeof p?.observacao === 'string' ? p.observacao : '' }, usuario);
  });
}

/** (extra, E30) Desfaz a divisão: junta a linha na outra do mesmo produto. */
export async function juntarAcao(retiradaId: string, itemId: string): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, (db) => juntarItem(db, String(retiradaId), String(itemId), usuario));
}

export async function concluirAcao(retiradaId: string): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  const r = await executar(retiradaId, usuario, (db) => concluirRetirada(db, String(retiradaId), usuario));
  if (r.ok) revalidatePath('/fluxo/retiradas-full', 'layout');
  return r;
}

// --- Fluxo novo da retirada (extra, E35, Frente A): separar, "Sem defeito", enviar ao Gestor e "Guardei". ---

/** (extra, E35, §3.3) "Separar unidades": a linha nova nasce sem destino e sem fotos (o Gestor decide cada linha). */
export async function separarAcao(retiradaId: string, itemId: string, quantidade: number): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, async (db) => {
    await separarItem(db, String(retiradaId), String(itemId), { quantidade: Number(quantidade) }, usuario);
  });
}

/** (extra, E35, §3.1) "Sem defeito" do item: dispensa a foto do Defeito daquele item. */
export async function semDefeitoAcao(retiradaId: string, itemId: string, semDefeito: boolean): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  return executar(retiradaId, usuario, (db) =>
    marcarSemDefeito(db, { retiradaId: String(retiradaId), itemId: String(itemId), semDefeito: semDefeito === true }, usuario),
  );
}

/**
 * (extra, 14/12) "Pedido da etiqueta amarela" do item (vazio tira o pedido). A reclamação do pedido volta em `motivos`. Sem
 * reclamação achada e com a busca das antigas ainda andando na conta da empresa, a busca dessa conta é adiantada (a tela não
 * espera: diz que a busca ainda está terminando). (extra, 14/12) Achada e ainda sem as mensagens com a mediação ou sem o chat do
 * pós-venda: lidas na hora, com até ~8 s de espera.
 */
export async function pedidoDoItemAcao(retiradaId: string, itemId: string, pedido: string): Promise<ResultadoAcaoRetirada> {
  const usuario = await exigirPermissao('operar_devolucoes');
  const r = await executar(retiradaId, usuario, async (db) => {
    await informarPedidoDoItem(db, { retiradaId: String(retiradaId), itemId: String(itemId), pedido: typeof pedido === 'string' ? pedido : null }, usuario);
    // (extra, 14/12) A reclamação do pedido ainda sem as mensagens novas ou sem o chat: lê na hora (até ~8 s, nunca falha).
    if (typeof pedido === 'string' && pedido.trim()) await lerReclamacaoDoItemNaHora(db, usuario, String(retiradaId), String(itemId));
  });
  if (r.ok) await adiantarSeAindaBuscando(String(retiradaId), r.motivos?.[String(itemId)], usuario);
  return r;
}

/**
 * (extra, 14/12) O pedido informado não achou a reclamação e a busca das antigas ainda não terminou na conta da empresa:
 * adianta a vez da busca. A tela não espera; uma falha só vai ao log (a varredura pede de novo em até 15 min).
 */
async function adiantarSeAindaBuscando(retiradaId: string, doItem: MotivoDoItem | undefined, usuario: UsuarioSessao): Promise<void> {
  if (doItem?.tipo !== 'nao_achado' || !doItem.buscando) return;
  try {
    const db = obterDb();
    await adiantarBuscaDosPedidos(db, obterFila(), await contaDaRetirada(db, usuario, retiradaId), new Date());
  } catch (erro) {
    console.error(JSON.stringify({ nivel: 'erro', origem: 'retirada', contexto: 'adiantar a busca dos pedidos', mensagem: mensagemDoErro(erro) }));
  }
}

async function empresaDaRetirada(retiradaId: string, usuario: UsuarioSessao): Promise<string | null> {
  return (await processoDaRetirada(obterDb(), usuario, String(retiradaId)))?.empresaId ?? null;
}

function respostaDoErro(erro: unknown): { ok: false; erros: string[] } {
  if (erro instanceof ErroPendenciasRetirada) return { ok: false, erros: erro.pendencias.map((p) => `Falta: ${p}.`) };
  if (erro instanceof ErroRetirada) return { ok: false, erros: [erro.message] };
  throw erro;
}

/** (extra, E35, §2) "Enviar para o Gestor analisar": o Operador volta à Bancada com o aviso. */
export async function enviarParaAnaliseAcao(retiradaId: string, codigo: string): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehCodigoRetirada(String(codigo))) return { ok: false, erros: ['Retirada não encontrada.'] };
  try {
    await enviarRetiradaParaAnalise(obterDb(), String(retiradaId), usuario);
  } catch (erro) {
    return respostaDoErro(erro);
  }
  revalidatePath('/fluxo', 'layout');
  revalidatePath('/bancada');
  return { ok: true, destino: destinoDepoisDaRetiradaV2(usuario.perfil, codigo, 'enviada', await empresaDaRetirada(retiradaId, usuario)) };
}

/** (extra, E35, §6) "Guardei no estoque" com as versões que a tela mostrou. */
export async function guardarAcao(
  retiradaId: string,
  codigo: string,
  versoes: { dadosVersao: number; decisaoVersao: number },
): Promise<RespostaAcao<{ destino: string }>> {
  const usuario = await exigirPermissao('operar_devolucoes');
  if (!ehCodigoRetirada(String(codigo))) return { ok: false, erros: ['Retirada não encontrada.'] };
  try {
    await guardarRetirada(
      obterDb(),
      { retiradaId: String(retiradaId), dadosVersao: Number(versoes?.dadosVersao), decisaoVersao: Number(versoes?.decisaoVersao) },
      usuario,
    );
  } catch (erro) {
    return respostaDoErro(erro);
  }
  revalidatePath('/fluxo', 'layout');
  revalidatePath('/bancada');
  return { ok: true, destino: destinoDepoisDaRetiradaV2(usuario.perfil, codigo, 'guardada', await empresaDaRetirada(retiradaId, usuario)) };
}

// --- Corrigir (Gestor) (extra, emenda E29, itens 7 e 8). As regras ficam em retiradas/correcoes.ts. ---

export type EstadoCorrigirRetirada = { erros: string[] };
const RETIRADA_NAO_ENCONTRADA: EstadoCorrigirRetirada = { erros: ['Retirada não encontrada.'] };

async function corrigirRetirada(fazer: () => Promise<void>): Promise<EstadoCorrigirRetirada | null> {
  try {
    await fazer();
    return null;
  } catch (erro) {
    if (erro instanceof ErroRetirada) return { erros: [erro.message] };
    throw erro;
  }
}

/** Item 7: Conferida → Aberta, para corrigir os itens e as quantidades. */
export async function reabrirRetiradaAcao(retiradaId: string, codigo: string): Promise<EstadoCorrigirRetirada> {
  const usuario = await exigirPermissao('administrar');
  if (!ehCodigoRetirada(codigo)) return RETIRADA_NAO_ENCONTRADA;
  const recusa = await corrigirRetirada(() => reabrirRetirada(obterDb(), String(retiradaId), usuario));
  if (recusa) return recusa;
  // A lista, a retirada e a planilha Volta ao armazém mudam.
  revalidatePath('/fluxo', 'layout');
  redirect(`/fluxo/retiradas-full/${codigo}?ok=reaberta`);
}

/** (extra, E30) O Gestor troca o destino de um item da retirada Conferida. A retirada chega ligada (bind). */
export async function trocarDestinoRetiradaAcao(retiradaId: string, codigo: string, _anterior: EstadoCorrigirRetirada, dados: FormData): Promise<EstadoCorrigirRetirada> {
  const usuario = await exigirPermissao('administrar');
  if (!ehCodigoRetirada(codigo)) return RETIRADA_NAO_ENCONTRADA;
  const recusa = await corrigirRetirada(() =>
    trocarDestinoItemRetirada(
      obterDb(),
      String(retiradaId),
      textoDoForm(dados, 'item'),
      { destino: textoDoForm(dados, 'destino'), motivo: textoDoForm(dados, 'motivo') || null, observacao: textoDoForm(dados, 'observacao') },
      usuario,
    ),
  );
  if (recusa) return recusa;
  // A planilha Volta ao armazém e a lista de Estoque Problema das retiradas mudam.
  revalidatePath('/fluxo', 'layout');
  redirect(`/fluxo/retiradas-full/${codigo}?ok=destino_trocado`);
}

/**
 * (extra, 11/12) "Mudar de empresa" (Gestor): a empresa destino (`empresaId`) e o motivo. A lista das retiradas, a planilha
 * Volta ao armazém e as contagens mudam de empresa: revalida o Fluxo inteiro e volta à retirada com a confirmação.
 */
export async function mudarEmpresaRetiradaAcao(retiradaId: string, codigo: string, _anterior: EstadoCorrigirRetirada, dados: FormData): Promise<EstadoCorrigirRetirada> {
  const usuario = await exigirPermissao('administrar');
  if (!ehCodigoRetirada(codigo)) return RETIRADA_NAO_ENCONTRADA;
  const empresaId = textoDoForm(dados, 'empresaId');
  if (!empresaId) return { erros: ['Escolha a empresa.'] };
  const recusa = await corrigirRetirada(async () => {
    await mudarEmpresaDaRetirada(obterDb(), { retiradaId: String(retiradaId), empresaId, motivo: textoDoForm(dados, 'motivo') }, usuario);
  });
  if (recusa) return recusa;
  revalidatePath('/fluxo', 'layout');
  revalidatePath('/bancada');
  redirect(`/fluxo/retiradas-full/${codigo}?ok=empresa_alterada`);
}

/**
 * (extra, 14/12) O Gestor informa, troca ou tira o pedido da etiqueta amarela de um item em qualquer situação da retirada
 * (Corrigir). `pedido` vazio tira. Sem reclamação achada e a busca das antigas ainda andando, adianta a busca, como na tela do
 * Operador. Volta à retirada com a confirmação.
 */
export async function pedidoDoItemGestorAcao(retiradaId: string, codigo: string, _anterior: EstadoCorrigirRetirada, dados: FormData): Promise<EstadoCorrigirRetirada> {
  const usuario = await exigirPermissao('administrar');
  if (!ehCodigoRetirada(codigo)) return RETIRADA_NAO_ENCONTRADA;
  const itemId = textoDoForm(dados, 'item');
  const tirar = textoDoForm(dados, 'tirar') === '1';
  const pedido = tirar ? '' : textoDoForm(dados, 'pedido');
  if (!tirar && !pedido.trim()) return { erros: [MENSAGEM_PEDIDO_VAZIO] };
  const recusa = await corrigirRetirada(async () => {
    await corrigirPedidoDoItem(obterDb(), { retiradaId: String(retiradaId), itemId, pedido }, usuario);
  });
  if (recusa) return recusa;
  if (!tirar) {
    await lerReclamacaoDoItemNaHora(obterDb(), usuario, String(retiradaId), itemId);
    const motivos = await motivosDosItensDaRetirada(obterDb(), usuario, String(retiradaId));
    await adiantarSeAindaBuscando(String(retiradaId), motivos[itemId], usuario);
  }
  revalidatePath('/fluxo', 'layout');
  redirect(`/fluxo/retiradas-full/${codigo}?ok=${tirar ? 'pedido_tirado' : 'pedido_salvo'}`);
}

/** Item 8: apagar esconde (90 dias em Apagadas). A retirada some: a tela vai para a lista, com o aviso. */
export async function apagarRetiradaAcao(retiradaId: string, codigo: string): Promise<EstadoCorrigirRetirada> {
  const usuario = await exigirPermissao('administrar');
  if (!ehCodigoRetirada(codigo)) return RETIRADA_NAO_ENCONTRADA;
  const recusa = await corrigirRetirada(() => apagarRetirada(obterDb(), String(retiradaId), usuario));
  if (recusa) return recusa;
  revalidatePath('/fluxo', 'layout');
  redirect(`/fluxo/retiradas-full?apagada=${codigo}`);
}
