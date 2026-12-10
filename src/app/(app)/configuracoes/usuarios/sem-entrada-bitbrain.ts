/** (extra, fase 2) Usuário ativo que nunca entrou pelo Bitbrain: a primeira entrada pelo Bitbrain o liga pelo e-mail. Com a entrada desligada, ninguém. */
export function ativoSemEntradaBitbrain(entradaLigada: boolean, u: { ativo: boolean; entraPeloBitbrain: boolean }): boolean {
  return entradaLigada && u.ativo && !u.entraPeloBitbrain;
}

/** O aviso do topo da tela de Usuários; null sem ninguém nessa situação. A primeira entrada liga pelo e-mail, então o que importa é a conta existir no Bitbrain. */
export function avisoSemEntradaBitbrain(n: number): string | null {
  if (n <= 0) return null;
  const quem = n === 1 ? '1 usuário ativo ainda não entrou' : `${n} usuários ativos ainda não entraram`;
  return `${quem} pelo Bitbrain. Confirme que cada um tem conta no Bitbrain com o mesmo e-mail daqui.`;
}
