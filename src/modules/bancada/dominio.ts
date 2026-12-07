import { paginaInicial, pode } from '@/modules/auth/permissoes';
import type { Perfil } from '@/modules/auth/perfis';
import type { DadosSelo } from '@/modules/devolucoes/selos';
import { SELO_URGENTE } from '@/modules/mercado-livre/dominio';

const CODIGO_DEVOLUCAO = /^DEV-\d+$/;

/**
 * (E29, extra) Para onde a tela vai depois de concluir a conferência: o Operador volta à Bancada (a tela inicial dele),
 * com o aviso "DEV-… conferida.", e segue para o próximo pacote; quem acompanha (Gestor) continua indo ao detalhe.
 */
export function destinoDepoisDaConferencia(perfil: Perfil, codigo: string): string {
  return paginaInicial(perfil) === '/bancada' ? `/bancada?conferida=${encodeURIComponent(codigo)}` : `/fluxo/devolucoes/${codigo}`;
}

/** (revisão da E29) "Desistir" da conferência: o Operador volta à Bancada (como depois de concluir); quem acompanha, ao detalhe. */
export function destinoDepoisDeDesistir(perfil: Perfil, codigo: string): string {
  return paginaInicial(perfil) === '/bancada' ? '/bancada' : `/fluxo/devolucoes/${codigo}`;
}

/**
 * (revisão da E29) O "voltar" das telas que o Operador abre (o detalhe e o Conferir pacote): quem não acompanha o quadro
 * volta à Bancada, e não a uma etapa que ele não abre (ela o levaria à Bancada com o nome errado).
 */
export function voltarPara(perfil: Perfil, padrao: { href: string; rotulo: string }): { href: string; rotulo: string } {
  return pode(perfil, 'acompanhar') ? padrao : { href: '/bancada', rotulo: 'Bancada' };
}

/**
 * (revisão da E29) Decisão do usuário de 27/11: o Operador vê na fila da Bancada só o selo "Urgente", sem a data nem o
 * prazo do ML (o selo do Gestor é "Urgente · até dd/mm"), e o "Não identificada", que explica a falta do "Conferir". O
 * prazo do ML, o Full e a reputação ficam no painel do Gestor.
 */
export function selosDaBancada(selos: DadosSelo[]): DadosSelo[] {
  const lista: DadosSelo[] = [];
  for (const s of selos) {
    if (s.texto.startsWith(SELO_URGENTE)) lista.push({ ...s, texto: SELO_URGENTE });
    else if (s.texto === 'Não identificada') lista.push(s);
  }
  return lista;
}

/**
 * (extra, E34) Depois de "Enviar para o Gestor analisar" e do "Guardei": o Operador volta à Bancada (da empresa da devolução)
 * com o aviso; quem acompanha vai ao detalhe.
 */
export function destinoDepoisDoFluxoNovo(perfil: Perfil, codigo: string, aviso: 'enviada' | 'guardada', empresaId: string | null): string {
  if (paginaInicial(perfil) !== '/bancada') return `/fluxo/devolucoes/${codigo}`;
  const empresa = empresaId ? `&empresa=${encodeURIComponent(empresaId)}` : '';
  return `/bancada?${aviso}=${encodeURIComponent(codigo)}${empresa}`;
}

/** (extra, E34) Os avisos curtos do fluxo novo. */
export function mensagemEnviada(codigo: string): string {
  return `${codigo} enviada para o Gestor analisar.`;
}
export function mensagemGuardada(codigo: string): string {
  return `${codigo} guardada no estoque.`;
}

/** O aviso curto da Bancada depois da conferência. */
export function mensagemConferida(codigo: string): string {
  return `${codigo} conferida.`;
}

/** O código que veio na URL (`?conferida=`), só se for um código de devolução: o texto da tela não vem da URL. */
export function codigoConferido(valor: string): string | null {
  const codigo = valor.trim().toUpperCase();
  return CODIGO_DEVOLUCAO.test(codigo) ? codigo : null;
}

const CODIGO_DO_AVISO = /^(DEV|RF)-\d+$/;

/**
 * (extra, E35) O código dos avisos "enviada" e "guardada" (`?enviada=`, `?guardada=`): devolução (DEV-…) ou retirada do Full
 * (RF-…). Só o código vem da URL; o texto é do sistema.
 */
export function codigoDoAviso(valor: string): string | null {
  const codigo = valor.trim().toUpperCase();
  return CODIGO_DO_AVISO.test(codigo) ? codigo : null;
}

/**
 * (extra, E35) Depois de "Enviar para o Gestor analisar" e do "Guardei" da retirada do Full: o Operador volta à Bancada (da
 * empresa da retirada) com o aviso; quem acompanha vai ao detalhe da retirada.
 */
export function destinoDepoisDaRetiradaV2(perfil: Perfil, codigo: string, aviso: 'enviada' | 'guardada', empresaId: string | null): string {
  if (paginaInicial(perfil) !== '/bancada') return `/fluxo/retiradas-full/${codigo}`;
  const empresa = empresaId ? `&empresa=${encodeURIComponent(empresaId)}` : '';
  return `/bancada?${aviso}=${encodeURIComponent(codigo)}${empresa}`;
}
