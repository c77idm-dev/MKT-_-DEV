import type { Metadata } from 'next';
import { AvisoEntrada } from '../AvisoEntrada';

export const metadata: Metadata = { title: 'Não foi possível entrar · Gestão de Devoluções', referrer: 'no-referrer' };
// Lê as variáveis de ambiente (o endereço do Bitbrain) a cada pedido, não no build.
export const dynamic = 'force-dynamic';

/** (extra) A entrada pelo Bitbrain falhou (passe inválido, repetido ou vencido, entrada desligada ou limite). Sem login. */
export default function PaginaEntradaFalhou() {
  return <AvisoEntrada titulo="Não foi possível entrar" texto="Volte ao Bitbrain e toque em Devoluções de novo." />;
}
