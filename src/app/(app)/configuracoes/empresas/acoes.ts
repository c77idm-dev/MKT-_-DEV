'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { textoDoForm } from '@/lib/formulario';
import { exigirPermissao } from '@/modules/auth/servidor';
import { ErroCadastroEmpresa } from '@/modules/empresas-cadastro/dominio';
import { alterarEmpresa, criarEmpresa, definirEmpresaAtiva } from '@/modules/empresas-cadastro/gestao';

/** `versao` muda a cada empresa criada: o formulário recomeça vazio. */
export type EstadoEmpresa = { erros: string[]; ok: string | null; versao: number };

function dadosDoForm(dados: FormData) {
  return {
    nome: textoDoForm(dados, 'nome'),
    cnpj: textoDoForm(dados, 'cnpj'),
    contaBitbrain: textoDoForm(dados, 'contaBitbrain'),
    // (extra, 11/12) O código escrito na sacola do Full (vazio tira).
    codigoSacola: textoDoForm(dados, 'codigoSacola'),
  };
}

async function executar(anterior: EstadoEmpresa, fazer: () => Promise<string>, novaVersao = false): Promise<EstadoEmpresa> {
  try {
    const ok = await fazer();
    revalidatePath('/configuracoes/empresas');
    revalidatePath('/', 'layout');
    return { erros: [], ok, versao: anterior.versao + (novaVersao ? 1 : 0) };
  } catch (erro) {
    if (erro instanceof ErroCadastroEmpresa) return { ...anterior, erros: [erro.message], ok: null };
    throw erro;
  }
}

/** (extra, E34) Configurações › Empresas: só `gerir_empresas` (Gestor), conferido antes de ler o formulário. */
export async function criarEmpresaAcao(anterior: EstadoEmpresa, dados: FormData): Promise<EstadoEmpresa> {
  const gestor = await exigirPermissao('gerir_empresas');
  const entrada = dadosDoForm(dados);
  return executar(
    anterior,
    async () => {
      await criarEmpresa(obterDb(), entrada, gestor);
      return `Empresa ${entrada.nome.trim()} criada.`;
    },
    true,
  );
}

export async function alterarEmpresaAcao(id: string, anterior: EstadoEmpresa, dados: FormData): Promise<EstadoEmpresa> {
  const gestor = await exigirPermissao('gerir_empresas');
  const entrada = dadosDoForm(dados);
  return executar(anterior, async () => ((await alterarEmpresa(obterDb(), id, entrada, gestor)).mudou ? 'Empresa salva.' : 'Nada mudou.'));
}

/** Usada com `.bind(null, id, ativa)`. */
export async function definirEmpresaAtivaAcao(id: string, ativa: boolean, anterior: EstadoEmpresa): Promise<EstadoEmpresa> {
  const gestor = await exigirPermissao('gerir_empresas');
  return executar(anterior, async () => {
    await definirEmpresaAtiva(obterDb(), id, ativa === true, gestor);
    return ativa === true ? 'Empresa reativada.' : 'Empresa desativada.';
  });
}
