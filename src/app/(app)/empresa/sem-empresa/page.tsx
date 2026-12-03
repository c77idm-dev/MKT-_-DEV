import { exigirUsuario } from '@/modules/auth/servidor';
import { MENSAGEM_OPERADOR_SEM_EMPRESA } from '@/modules/empresas/tipos';

/** Operador sem nenhuma empresa liberada: nada mais abre até o Gestor vincular uma (contrato §3.1). */
export default async function SemEmpresaPage() {
  await exigirUsuario();
  return (
    <main className="mx-auto max-w-md p-6 text-center">
      <h1 className="text-lg font-semibold text-texto">Nenhuma empresa liberada</h1>
      <p className="mt-2 text-sm text-texto-2">{MENSAGEM_OPERADOR_SEM_EMPRESA}</p>
    </main>
  );
}
