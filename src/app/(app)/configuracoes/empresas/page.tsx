import type { Metadata } from 'next';
import Link from 'next/link';
import { Selo } from '@/components/Selo';
import { CARTAO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { obterDb } from '@/db';
import { exigirPermissao } from '@/modules/auth/servidor';
import { contasSemEmpresa, listarEmpresasCadastro } from '@/modules/empresas-cadastro/gestao';
import { alterarEmpresaAcao, criarEmpresaAcao, definirEmpresaAtivaAcao } from './acoes';
import { FormularioEmpresa, FormularioNovaEmpresa } from './FormulariosEmpresa';

export const metadata: Metadata = { title: 'Empresas · Gestão de Devoluções' };

/**
 * (extra, E34; contrato §8.5) Configurações › Empresas, só do Gestor (`gerir_empresas`). Cada conta do Mercado Livre é uma
 * empresa (nasce sozinha na sincronização); aqui o Gestor cria as que não têm conta, renomeia, liga ou desliga a conta e
 * desativa. A empresa nunca é apagada. "A classificar" (dados antigos sem conta) só aparece quando tem registro.
 */
export default async function PaginaEmpresas() {
  const gestor = await exigirPermissao('gerir_empresas');
  const db = obterDb();
  const [lista, livres] = await Promise.all([listarEmpresasCadastro(db, gestor), contasSemEmpresa(db)]);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link href="/configuracoes" className={LINK_VOLTAR}>
          ← Configurações
        </Link>
        <h1 className="text-xl font-bold">Empresas (extra)</h1>
        <p className="text-sm text-texto-2">
          Cada conta do Mercado Livre é uma empresa. Os Operadores trabalham nas empresas liberadas em Usuários; o Gestor e o Fiscal veem todas.
          Lotes e NF ainda reúnem todas as empresas. O código da sacola do Full é o que o armazém escreve à mão na sacola (ex.: IDMS): o
          Operador escolhe a empresa da retirada por ele (extra).
        </p>
      </div>
      <section aria-labelledby="titulo-nova-empresa" className={`${CARTAO} flex flex-col gap-3`}>
        <h2 id="titulo-nova-empresa" className="text-base font-bold">
          Nova empresa
        </h2>
        <FormularioNovaEmpresa acao={criarEmpresaAcao} contas={livres} />
      </section>
      <section aria-labelledby="titulo-empresas" className="flex flex-col gap-2">
        <h2 id="titulo-empresas" className="text-base font-bold">
          Empresas cadastradas
        </h2>
        {lista.length === 0 ? (
          <p className={VAZIO}>Nenhuma empresa ainda.</p>
        ) : (
          <ul className="flex flex-col gap-3">
            {lista.map((e) => (
              <li key={e.id} className={`${CARTAO} flex flex-col gap-3`} data-testid={`empresa-${e.nome}`}>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-bold [overflow-wrap:anywhere]">{e.nome}</h3>
                  {!e.ativa && <Selo texto="Inativa" tom="neutro" />}
                  {e.aClassificar && <Selo texto="Dados antigos sem conta" tom="atencao" />}
                </div>
                <p className="text-sm text-texto-2">
                  {e.contaNome ? `Conta do ML: ${e.contaNome}` : 'Sem conta do ML'} · {e.codigoSacola ? `Sacola ${e.codigoSacola}` : 'Sem código da sacola'} ·{' '}
                  {e.operadores} {e.operadores === 1 ? 'Operador vinculado' : 'Operadores vinculados'}
                </p>
                {e.aClassificar ? (
                  <p className="text-sm text-texto-2">
                    Registros antigos sem conta do Mercado Livre. Abra cada um e use &quot;Mudar de empresa&quot; no Corrigir (Gestor).
                  </p>
                ) : (
                  <FormularioEmpresa
                    empresa={e}
                    contas={[...(e.contaBitbrain ? [{ conta: e.contaBitbrain, nome: e.contaNome ?? e.contaBitbrain }] : []), ...livres]}
                    salvar={alterarEmpresaAcao.bind(null, e.id)}
                    alternarAtiva={definirEmpresaAtivaAcao.bind(null, e.id, !e.ativa)}
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
