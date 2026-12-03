import { ehUuid } from '@/lib/uuid';
import { normalizarCnpj } from '@/modules/catalogo/documentos';

/**
 * (extra, E34, Frente E) Cadastro de empresas em Configurações › Empresas (`gerir_empresas`). Funções puras: a tela e os
 * serviços validam igual. O banco confere de novo (CHECK de 2 a 60 caracteres, nome único sem diferenciar maiúsculas,
 * uma conta do ML por empresa).
 */
export type DadosEmpresa = { nome: string; cnpj: string | null; contaBitbrain: string | null };

export function validarDadosEmpresa(e: { nome: string; cnpj?: string | null; contaBitbrain?: string | null }): {
  dados: DadosEmpresa | null;
  erros: string[];
} {
  const erros: string[] = [];
  const nome = e.nome.trim().replace(/\s+/g, ' ');
  if (nome.length < 2 || nome.length > 60) erros.push('Nome: de 2 a 60 caracteres.');
  const cnpjBruto = (e.cnpj ?? '').trim();
  // A mesma validação do cadastro de fornecedores (numérico ou alfanumérico).
  const cnpj = cnpjBruto ? normalizarCnpj(cnpjBruto) : null;
  if (cnpjBruto && !cnpj) erros.push('CNPJ inválido.');
  const conta = (e.contaBitbrain ?? '').trim() || null;
  if (erros.length > 0) return { dados: null, erros };
  return { dados: { nome, cnpj, contaBitbrain: conta }, erros: [] };
}

/** As empresas marcadas para um usuário: só uuids, sem repetir. Um id que não é uuid recusa tudo ("não encontrada"). */
export function validarVinculos(ids: readonly string[]): { ids: string[]; erro: string | null } {
  if (ids.some((id) => !ehUuid(id))) return { ids: [], erro: 'Empresa não encontrada.' };
  return { ids: [...new Set(ids)], erro: null };
}

export class ErroCadastroEmpresa extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = 'ErroCadastroEmpresa';
  }
}
