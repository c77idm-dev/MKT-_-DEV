/** (extra, fase 2) Usuário ativo que nunca entrou pelo Bitbrain: com "só pelo Bitbrain" ligado ele não conseguiria entrar. Com a entrada desligada, ninguém. */
export function ativoSemEntradaBitbrain(entradaLigada: boolean, u: { ativo: boolean; entraPeloBitbrain: boolean }): boolean {
  return entradaLigada && u.ativo && !u.entraPeloBitbrain;
}

/** O aviso do topo da tela de Usuários; null sem ninguém nessa situação. */
export function avisoSemEntradaBitbrain(n: number): string | null {
  if (n <= 0) return null;
  const quem = n === 1 ? '1 usuário ativo ainda não entrou' : `${n} usuários ativos ainda não entraram`;
  const eles = n === 1 ? 'ele não consegue' : 'eles não conseguem';
  return `${quem} pelo Bitbrain. Com a chave "só pelo Bitbrain" ligada, ${eles} entrar.`;
}
