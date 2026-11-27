import { paginaInicial } from '@/modules/auth/permissoes';
import type { Perfil } from '@/modules/auth/perfis';

const CODIGO_DEVOLUCAO = /^DEV-\d+$/;

/**
 * (E29, extra) Para onde a tela vai depois de concluir a conferência: o Operador volta à Bancada (a tela inicial dele),
 * com o aviso "DEV-… conferida.", e segue para o próximo pacote; quem acompanha (Gestor) continua indo ao detalhe.
 */
export function destinoDepoisDaConferencia(perfil: Perfil, codigo: string): string {
  return paginaInicial(perfil) === '/bancada' ? `/bancada?conferida=${encodeURIComponent(codigo)}` : `/fluxo/devolucoes/${codigo}`;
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
