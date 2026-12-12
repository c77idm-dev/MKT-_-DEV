/**
 * (extra, 11/12) A empresa da Retirada do Full nova, decidida antes de abrir (pedido do Nathan: a RF-000013 nasceu na
 * IDMSHOP, mas era da GENERAL; o Operador leu "IDMS" escrito na sacola e achou que era a IDMSHOP). Funções puras: a tela e
 * o servidor usam as mesmas regras.
 *
 * Dois jeitos de saber a empresa:
 * - a etiqueta amarela do ML num produto da sacola: o "ID do pedido" (16 dígitos, começa com 2000). O pedido só abre (200) na
 *   conta do ML dona dele; nas outras o ML recusa (403). O número do QR code é o do triage (13 dígitos, começa com 1000) e
 *   não serve;
 * - o código escrito à mão na sacola pelo armazém (`empresas.codigo_sacola`, preenchido pelo Gestor).
 */

/** O número da etiqueta da sacola não serve: `/shipments/{n}` dá 404 nas contas (produção, 11/12). Só o ID do pedido. */
const PEDIDO_DA_ETIQUETA_AMARELA = /^2000\d{12}$/;

export type LeituraEtiquetaAmarela = { tipo: 'vazio' } | { tipo: 'pedido'; pedido: string } | { tipo: 'nao_e_pedido' };

/** Sem espaços e sem o "#" da etiqueta ("ID do pedido #2000019276477104"). */
export function reconhecerPedidoDaEtiqueta(bruto: string): LeituraEtiquetaAmarela {
  const texto = bruto.replace(/[\s#]+/g, '');
  if (!texto) return { tipo: 'vazio' };
  return PEDIDO_DA_ETIQUETA_AMARELA.test(texto) ? { tipo: 'pedido', pedido: texto } : { tipo: 'nao_e_pedido' };
}

export const MENSAGEM_NAO_E_PEDIDO = 'Esse é o número do triage (o do QR). Digite o ID do pedido, o número que começa com 2000.';
export const MENSAGEM_PEDIDO_VAZIO = 'Digite o ID do pedido da etiqueta amarela (o número que começa com 2000).';

/** A empresa como a tela mostra: o nome e o código da sacola (null = sem código). */
export type EmpresaDaRetiradaNova = { id: string; nome: string; codigoSacola: string | null };

/** O que a conta de uma empresa respondeu ao pedido. `sem_conta`: a empresa não tem conta do ML (ou não há conector). */
export type RespostaDaConta = 'achado' | 'fora_da_conta' | 'indisponivel' | 'sem_conta';

export type EmpresaPeloPedido =
  | { tipo: 'nao_e_pedido' }
  | { tipo: 'achada'; pedido: string; empresa: EmpresaDaRetiradaNova }
  /** Mais de uma conta abriu o pedido (não acontece no ML de verdade: o pedido é de um vendedor só). */
  | { tipo: 'varias'; pedido: string; empresas: EmpresaDaRetiradaNova[] }
  /** Todas as contas responderam e nenhuma é dona. */
  | { tipo: 'nenhuma'; pedido: string }
  /** Nenhuma dona entre as que responderam, mas alguma não respondeu (fora do ar, 429, prazo): nada a afirmar. */
  | { tipo: 'indisponivel'; pedido: string; empresas: string[] }
  /** Nenhuma empresa que a pessoa acessa tem conta do ML. */
  | { tipo: 'sem_contas'; pedido: string };

/**
 * A empresa pelas respostas das contas: a única que abriu o pedido. Uma resposta 200 vale mesmo que outra conta não tenha
 * respondido (o pedido é de um vendedor só). Sem dona: "nenhuma" só quando todas responderam.
 */
export function escolherEmpresaPelasRespostas(pedido: string, respostas: { empresa: EmpresaDaRetiradaNova; resposta: RespostaDaConta }[]): EmpresaPeloPedido {
  const donas = respostas.filter((r) => r.resposta === 'achado').map((r) => r.empresa);
  if (donas.length === 1) return { tipo: 'achada', pedido, empresa: donas[0] };
  if (donas.length > 1) return { tipo: 'varias', pedido, empresas: donas };
  const semResposta = respostas.filter((r) => r.resposta === 'indisponivel').map((r) => r.empresa.nome);
  if (semResposta.length > 0) return { tipo: 'indisponivel', pedido, empresas: semResposta };
  if (respostas.every((r) => r.resposta === 'sem_conta')) return { tipo: 'sem_contas', pedido };
  return { tipo: 'nenhuma', pedido };
}

/** "A", "A e B", "A, B e C". */
export function listaComE(itens: readonly string[]): string {
  return itens.length > 1 ? `${itens.slice(0, -1).join(', ')} e ${itens[itens.length - 1]}` : (itens[0] ?? '');
}

/** O texto da tela quando a busca não decidiu a empresa (a tela oferece então o código da sacola). */
export function mensagemSemEmpresa(r: Exclude<EmpresaPeloPedido, { tipo: 'achada' }>): string {
  switch (r.tipo) {
    case 'nao_e_pedido':
      return MENSAGEM_NAO_E_PEDIDO;
    case 'nenhuma':
      return `Este pedido não é de nenhuma empresa que você acessa (pedido ${r.pedido}). Confira o número; se estiver certo, escolha pelo código da sacola ou avise o Gestor.`;
    case 'indisponivel':
      return `Não deu para consultar o Mercado Livre agora (${listaComE(r.empresas)}). Tente de novo em 1 minuto ou escolha pelo código da sacola.`;
    case 'sem_contas':
      return 'Nenhuma empresa que você acessa tem conta do Mercado Livre ligada. Escolha pelo código da sacola.';
    case 'varias':
      return `O pedido ${r.pedido} abriu em mais de uma empresa (${listaComE(r.empresas.map((e) => e.nome))}). Escolha pelo código da sacola.`;
  }
}

/** "GENERAL · sacola IDMS" (sem código: só o nome). */
export function nomeComSacola(nome: string, codigoSacola: string | null | undefined): string {
  return codigoSacola ? `${nome} · sacola ${codigoSacola}` : nome;
}

/**
 * (extra, 11/12) Dentro da retirada: o pedido da etiqueta amarela é de outra empresa que a pessoa acessa. A retirada foi
 * aberta na empresa errada; só o Gestor muda a empresa dela.
 */
export function mensagemPedidoDeOutraEmpresa(pedido: string, dona: string, daRetirada: string): string {
  return `O pedido ${pedido} é da empresa ${dona}, não da ${daRetirada}. Peça ao Gestor para mudar a empresa desta retirada (Corrigir › Mudar de empresa).`;
}
