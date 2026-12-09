import type { Metadata } from 'next';
import { AvisoEntrada } from '../AvisoEntrada';

export const metadata: Metadata = { title: 'Sem acesso às Devoluções · Gestão de Devoluções', referrer: 'no-referrer' };
export const dynamic = 'force-dynamic';

/** (extra) O passe é bom, mas a pessoa não tem cadastro ativo nas Devoluções (ou o e-mail já é de outra conta do Bitbrain). Sem login. */
export default function PaginaEntradaSemAcesso() {
  return (
    <AvisoEntrada
      titulo="Sem acesso às Devoluções"
      texto="Sua conta do Bitbrain ainda não tem acesso às Devoluções. Peça a um Gestor para cadastrar o seu e-mail."
    />
  );
}
