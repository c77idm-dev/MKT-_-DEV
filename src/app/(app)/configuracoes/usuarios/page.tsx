import type { Metadata } from 'next';
import Link from 'next/link';
import { CARTAO, LINK_VOLTAR } from '@/components/estilos';
import { formatarDataHora } from '@/lib/formatar';
import { obterDb } from '@/db';
import { empresasDosUsuarios, listarUsuarios } from '@/modules/auth/gestao';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import { EmpresasDoUsuario } from './EmpresasDoUsuario';
import { ROTULO_PERFIL } from '@/modules/auth/perfis';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { exigirPermissao } from '@/modules/auth/servidor';
import { AcoesUsuario } from './AcoesUsuario';
import { FormularioNovoUsuario } from './FormularioNovoUsuario';
import { ativoSemEntradaBitbrain, avisoSemEntradaBitbrain } from './sem-entrada-bitbrain';

export const metadata: Metadata = { title: 'Usuários · Gestão de Devoluções' };

export default async function PaginaUsuarios() {
  const gestor = await exigirPermissao('administrar');
  const db = obterDb();
  // (extra) Com a entrada pelo Bitbrain desligada, a tela não mostra nada dela.
  const bitbrainLigado = entradaBitbrainLigada(configEntradaBitbrain());
  // (extra, E34) As empresas que um Operador pode receber: ativas e fora do balde "A classificar".
  const [lista, vinculos, todas] = await Promise.all([listarUsuarios(db), empresasDosUsuarios(db), empresasDoUsuario(db, gestor)]);
  const empresas = todas.filter((e) => e.ativa && !e.aClassificar).map((e) => ({ id: e.id, nome: e.nome }));
  // (extra, fase 2) Quem ainda não entrou pelo Bitbrain não entraria com "só pelo Bitbrain" ligado.
  const semEntrada = lista.filter((u) => ativoSemEntradaBitbrain(bitbrainLigado, u)).length;
  const avisoSemEntrada = avisoSemEntradaBitbrain(semEntrada);
  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Link href="/configuracoes" className={LINK_VOLTAR}>
          ← Configurações
        </Link>
        <h1 className="text-xl font-bold">Usuários</h1>
      </div>
      {avisoSemEntrada && (
        <p role="note" className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao">
          {avisoSemEntrada}
        </p>
      )}
      <section aria-labelledby="titulo-novo" className={`${CARTAO} flex flex-col gap-3`}>
        <h2 id="titulo-novo" className="text-base font-bold">
          Novo usuário
        </h2>
        <FormularioNovoUsuario />
      </section>
      <section aria-labelledby="titulo-lista" className="flex flex-col gap-2">
        <h2 id="titulo-lista" className="text-base font-bold">
          Usuários cadastrados
        </h2>
        <ul className="grid gap-3 md:grid-cols-2">
          {lista.map((u) => (
            <li key={u.id} className={`${CARTAO} flex flex-col gap-3`}>
              <div className="flex flex-col gap-0.5">
                <p className="font-semibold [overflow-wrap:anywhere]">
                  {u.nome}
                  {u.id === gestor.id ? ' (você)' : ''}
                </p>
                <p className="break-all text-sm text-texto-2">{u.email}</p>
                <p className="text-sm text-texto-2">
                  {ROTULO_PERFIL[u.perfil]} · {u.ativo ? 'Ativo' : 'Desativado'}
                </p>
                {bitbrainLigado && u.entraPeloBitbrain && (
                  <p className="text-sm text-texto-2">
                    Entra pelo Bitbrain
                    {u.ultimaEntradaBitbrainEm ? ` · última vez em ${formatarDataHora(u.ultimaEntradaBitbrainEm)}` : ''} (extra)
                  </p>
                )}
                {ativoSemEntradaBitbrain(bitbrainLigado, u) && (
                  <p className="w-fit rounded-full bg-atencao-suave px-2 py-0.5 text-xs font-semibold text-atencao">Ainda não entrou pelo Bitbrain</p>
                )}
              </div>
              {u.id !== gestor.id && (
                <AcoesUsuario
                  usuario={{ id: u.id, nome: u.nome, perfil: u.perfil, ativo: u.ativo, entraPeloBitbrain: bitbrainLigado && u.entraPeloBitbrain }}
                />
              )}
              {u.perfil === 'OPERADOR' && empresas.length > 0 && (
                <EmpresasDoUsuario usuario={{ id: u.id, nome: u.nome }} empresas={empresas} marcadas={vinculos.get(u.id) ?? []} />
              )}
              {u.perfil !== 'OPERADOR' && <p className="text-xs text-texto-2">Acessa todas as empresas. (extra)</p>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
