/** (extra) Opções do cookie da sessão: as mesmas para o login com senha e para a entrada pelo Bitbrain. */
export function opcoesCookieSessao(expiraEm: Date) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    expires: expiraEm,
  };
}
