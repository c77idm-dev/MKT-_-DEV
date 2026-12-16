import type { ReactNode } from 'react';
import { iniciais } from '@/lib/iniciais';
import { ROTULO_PERFIL } from '@/modules/auth/perfis';
import { abasVisiveis } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import type { AlertaPainel } from '@/modules/acabamento/alertas';
import type { Empresa } from '@/modules/empresas/tipos';
import { BotaoAlertas } from './acabamento/BotaoAlertas';
import { NavAbas } from './NavAbas';
import { PilulaEmpresa } from './planilha/PilulaEmpresa';
import { BotaoSuporte } from './suporte/BotaoSuporte';

type Props = {
  usuario: UsuarioSessao;
  acaoSair: () => Promise<void>;
  children: ReactNode;
  /** (extra, E34) Empresas permitidas e a ativa, vindas do layout (`empresasEAtiva`). Sem ativa (Operador sem empresa), não há pílula. */
  empresas?: Empresa[];
  ativa?: Empresa | null;
  /** Server Action que troca a empresa ativa (`trocarEmpresaPorIdAcao`); sem ela a pílula só mostra o nome. */
  trocarEmpresa?: (empresaId: string) => void | Promise<void>;
  /** (extra) Origem do Bitbrain, passada pelo layout só com a entrada ligada; sem ela não há link. */
  urlBitbrain?: string | null;
  /** (extra) Alertas do perfil, carregados no servidor pelo layout; `undefined` (perfil que não vê alertas) = sem botão "Alertas". */
  alertas?: AlertaPainel[];
  /** (extra, E39) Chave `SUPORTE_BITBRAIN` ligada: mostra o botão "Suporte" (todos os perfis). O AppShell não lê ambiente. */
  suporte?: boolean;
};

/** Casca da área logada. No celular a navegação vai para a barra fixa embaixo e o conteúdo ganha respiro (espaco-barra). */
export function AppShell({ usuario, acaoSair, children, empresas, ativa, trocarEmpresa, urlBitbrain, alertas, suporte }: Props) {
  const abas = abasVisiveis(usuario.perfil).map(({ rotulo, href }) => ({ rotulo, href }));
  return (
    <div className="min-h-screen bg-fundo">
      <header className="relative flex items-center gap-x-3 gap-y-3 md:gap-x-6 border-b border-borda bg-superficie px-4 py-2.5 sm:px-8 md:flex-wrap md:py-3">
        <div className="flex shrink-0 items-center gap-2.5">
          <span aria-hidden="true" className="flex size-[34px] shrink-0 items-center justify-center rounded-full bg-acao">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#13201d" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 12a9 9 0 0115.5-6.2" />
              <path d="M19 3v4h-4" />
              <path d="M21 12a9 9 0 01-15.5 6.2" />
              <path d="M5 21v-4h4" />
            </svg>
          </span>
          {/* No celular só o ícone: a palavra ocupa ~120 px e empurrava a pílula da empresa para cima do "Sair". */}
          <span className="shrink-0 whitespace-nowrap text-lg font-bold max-sm:sr-only">Devoluções</span>
          <span className="hidden text-sm font-medium text-texto-2 md:inline">/ Gestão</span>
        </div>
        <div className="max-md:contents md:flex-1 md:basis-[420px]">
          <NavAbas abas={abas} />
        </div>
        <div className="ml-auto flex min-w-0 items-center gap-2 sm:gap-3 md:ml-0">
          {suporte ? <BotaoSuporte /> : null}
          {alertas ? <BotaoAlertas alertas={alertas} /> : null}
          {ativa ? (
            <PilulaEmpresa
              empresas={(empresas ?? [ativa]).map(({ id, nome }) => ({ id, nome }))}
              ativa={{ id: ativa.id, nome: ativa.nome }}
              onTrocar={trocarEmpresa}
            />
          ) : null}
          <span aria-hidden="true" className="hidden size-9 shrink-0 items-center justify-center rounded-full bg-borda text-[13px] font-semibold sm:flex">
            {iniciais(usuario.nome)}
          </span>
          <div className="hidden flex-col leading-tight sm:flex">
            <span className="text-sm font-semibold">{usuario.nome}</span>
            <span className="text-xs text-texto-2">{ROTULO_PERFIL[usuario.perfil]}</span>
          </div>
          {/* (extra) Só de `sm` para cima: no celular (360 px) a pílula da empresa e o "Sair" já ocupam o cabeçalho. */}
          {urlBitbrain ? (
            <a
              href={urlBitbrain}
              className="hidden min-h-11 sm:inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 text-sm font-semibold text-texto-2 md:hover:bg-fundo"
            >
              Bitbrain
            </a>
          ) : null}
          <form action={acaoSair} className="shrink-0">
            <button type="submit" className="min-h-11 whitespace-nowrap rounded-full border border-borda-campo px-4 text-sm font-semibold md:hover:bg-fundo">
              Sair
            </button>
          </form>
        </div>
      </header>
      <main className="espaco-barra px-4 pt-5 sm:px-8">{children}</main>
    </div>
  );
}
