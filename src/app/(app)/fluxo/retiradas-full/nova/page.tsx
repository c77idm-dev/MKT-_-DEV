import type { Metadata } from 'next';
import Link from 'next/link';
import { ALERTA_ATENCAO, LINK_VOLTAR } from '@/components/estilos';
import { obterDb } from '@/db';
import { exigirPermissao } from '@/modules/auth/servidor';
import { empresasParaAbrirRetirada } from '@/modules/retiradas/empresa-pelo-pedido';
import { FormularioNovaRetirada } from './FormularioNovaRetirada';
import { AVISO_RETIRADA } from '../aviso';

export const metadata: Metadata = { title: 'Retirada do Full · Gestão de Devoluções' };

export default async function PaginaNovaRetirada() {
  const usuario = await exigirPermissao('operar_devolucoes');
  // (extra, 11/12) As empresas em que a pessoa abre a retirada, com o código da sacola: a tela pergunta qual é a da sacola.
  const empresas = await empresasParaAbrirRetirada(obterDb(), usuario);
  return (
    // (extra, 08/12) Um pouco mais larga no computador (lg).
    <div className="mx-auto flex w-full max-w-md flex-col gap-3 lg:max-w-2xl">
      <Link href="/bancada" className={LINK_VOLTAR}>
        ← Bancada
      </Link>
      <div>
        <h1 className="text-xl font-bold">Retirada do Full</h1>
        <p className="text-sm text-texto-2">Leia ou digite o código da etiqueta do pacote. Depois, diga de qual empresa é a sacola (extra).</p>
      </div>
      <p className={ALERTA_ATENCAO}>{AVISO_RETIRADA}</p>
      <FormularioNovaRetirada empresas={empresas} />
    </div>
  );
}
