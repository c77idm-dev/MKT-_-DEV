'use client';

import { useActionState } from 'react';
import { ListaErros } from '@/components/ListaErros';
import { ALERTA_OK, BOTAO_PRIMARIO, BOTAO_SECUNDARIO, CAMPO, ROTULO } from '@/components/estilos';
import { TAMANHO_CODIGO_SACOLA } from '@/modules/empresas-cadastro/dominio';
import type { EstadoEmpresa } from './acoes';

type Acao = (anterior: EstadoEmpresa, dados: FormData) => Promise<EstadoEmpresa>;
type Conta = { conta: string; nome: string };

const INICIAL: EstadoEmpresa = { erros: [], ok: null, versao: 0 };

function Campos({
  prefixo,
  nome,
  cnpj,
  conta,
  contas,
  codigoSacola,
}: {
  prefixo: string;
  nome: string;
  cnpj: string;
  conta: string;
  contas: Conta[];
  codigoSacola: string;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefixo}-nome`} className={ROTULO}>
          Nome
        </label>
        <input id={`${prefixo}-nome`} name="nome" required minLength={2} maxLength={60} defaultValue={nome} className={CAMPO} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefixo}-cnpj`} className={ROTULO}>
          CNPJ (opcional)
        </label>
        <input id={`${prefixo}-cnpj`} name="cnpj" inputMode="numeric" maxLength={18} defaultValue={cnpj} className={CAMPO} />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefixo}-conta`} className={ROTULO}>
          Conta do Mercado Livre
        </label>
        <select id={`${prefixo}-conta`} name="contaBitbrain" defaultValue={conta} className={CAMPO}>
          <option value="">Sem conta do ML</option>
          {contas.map((c) => (
            <option key={c.conta} value={c.conta}>
              {c.nome}
            </option>
          ))}
        </select>
      </div>
      {/* (extra, 11/12) O código que o armazém do Full escreve à mão na sacola: o Operador escolhe a empresa da retirada por ele. */}
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${prefixo}-sacola`} className={ROTULO}>
          Código da sacola do Full (opcional)
        </label>
        <input
          id={`${prefixo}-sacola`}
          name="codigoSacola"
          maxLength={TAMANHO_CODIGO_SACOLA}
          defaultValue={codigoSacola}
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby={`${prefixo}-sacola-dica`}
          className={`${CAMPO} font-mono uppercase`}
        />
        <p id={`${prefixo}-sacola-dica`} className="text-xs text-texto-2">
          O que vem escrito à mão na sacola (ex.: IDMS). Letras e números.
        </p>
      </div>
    </div>
  );
}

function Resultado({ estado, id }: { estado: EstadoEmpresa; id: string }) {
  return (
    <>
      <div role="status" className="empty:hidden">
        {estado.ok && <p className={ALERTA_OK}>{estado.ok}</p>}
      </div>
      <ListaErros erros={estado.erros} id={id} />
    </>
  );
}

/** (extra, E34) "Nova empresa": recomeça vazio depois de criar (a chave muda com a versão). */
export function FormularioNovaEmpresa({ acao, contas }: { acao: Acao; contas: Conta[] }) {
  const [estado, enviar, enviando] = useActionState(acao, INICIAL);
  return (
    <form key={estado.versao} action={enviar} className="flex flex-col gap-3">
      <Campos prefixo="nova-empresa" nome="" cnpj="" conta="" contas={contas} codigoSacola="" />
      <Resultado estado={estado} id="erros-nova-empresa" />
      <button type="submit" disabled={enviando} className={`${BOTAO_PRIMARIO} sm:self-start`}>
        {enviando ? 'Criando…' : 'Criar empresa'}
      </button>
    </form>
  );
}

/** (extra, E34) Editar uma empresa (nome, CNPJ, conta do ML e, extra 11/12, o código da sacola do Full) e desativar ou reativar. */
export function FormularioEmpresa({
  empresa,
  contas,
  salvar,
  alternarAtiva,
}: {
  empresa: { id: string; nome: string; cnpj: string | null; contaBitbrain: string | null; codigoSacola: string | null; ativa: boolean };
  contas: Conta[];
  salvar: Acao;
  alternarAtiva: Acao;
}) {
  const [estado, enviar, enviando] = useActionState(salvar, INICIAL);
  const [estadoAtiva, enviarAtiva, mudando] = useActionState(alternarAtiva, INICIAL);
  return (
    <div className="flex flex-col gap-3">
      <form action={enviar} className="flex flex-col gap-3">
        <Campos
          prefixo={`empresa-${empresa.id}`}
          nome={empresa.nome}
          cnpj={empresa.cnpj ?? ''}
          conta={empresa.contaBitbrain ?? ''}
          contas={contas}
          codigoSacola={empresa.codigoSacola ?? ''}
        />
        <Resultado estado={estado} id={`erros-empresa-${empresa.id}`} />
        <button type="submit" disabled={enviando} aria-label={`Salvar ${empresa.nome}`} className={`${BOTAO_SECUNDARIO} sm:self-start`}>
          {enviando ? 'Salvando…' : 'Salvar'}
        </button>
      </form>
      <form action={enviarAtiva} className="flex flex-col gap-2">
        <Resultado estado={estadoAtiva} id={`erros-ativa-${empresa.id}`} />
        <button type="submit" disabled={mudando} className={`${BOTAO_SECUNDARIO} sm:self-start`}>
          {empresa.ativa ? `Desativar ${empresa.nome}` : `Reativar ${empresa.nome}`}
        </button>
      </form>
    </div>
  );
}
