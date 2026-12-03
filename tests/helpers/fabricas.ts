import { eq, sql } from 'drizzle-orm';
import type { DbOuTx } from '@/db/client';
import { devolucoes, empresas, itensDevolucao, usuariosEmpresas } from '@/db/schema';
import type { Perfil } from '@/modules/auth/perfis';
import { criarUsuario, type UsuarioSessao } from '@/modules/auth/usuarios';
import { salvarFornecedor, type DadosFornecedor } from '@/modules/catalogo/fornecedores';
import { salvarProduto, type DadosProduto } from '@/modules/catalogo/produtos';
import { criarDevolucao, type DadosNovaDevolucao, type DevolucaoCriada } from '@/modules/devolucoes/criar';
import type { StatusDevolucao } from '@/modules/devolucoes/dominio';

/** Fábricas de dados para os testes de integração e ponta a ponta (não existem dados de demonstração). */
let contador = 0;
function proximo(): number {
  contador += 1;
  return contador;
}

export async function criarUsuarioTeste(db: DbOuTx, perfil: Perfil = 'OPERADOR'): Promise<UsuarioSessao> {
  const n = proximo();
  return criarUsuario(db, {
    nome: `Usuário Teste ${n}`,
    email: `usuario${n}-${Date.now()}@teste.local`,
    senha: 'senha-de-teste-123',
    perfil,
  });
}

export async function criarFornecedorTeste(db: DbOuTx, dados: Partial<DadosFornecedor> = {}): Promise<string> {
  return salvarFornecedor(db, {
    razaoSocial: 'Fornecedor Teste Ltda',
    cnpj: '11222333000181',
    ie: null,
    logradouro: null,
    numero: null,
    complemento: null,
    bairro: null,
    cidade: null,
    uf: null,
    cep: null,
    contatoSac: null,
    emailSac: null,
    ...dados,
  });
}

export async function criarProdutoTeste(db: DbOuTx, dados: Partial<DadosProduto> = {}): Promise<string> {
  return salvarProduto(db, {
    sku: `SKU-TESTE-${proximo()}`,
    ean: null,
    descricao: 'Produto de teste',
    cnpjFornecedor: null,
    ncm: null,
    custo: null,
    unidade: 'UN',
    ...dados,
  });
}

/** (E34) Empresa de teste: cria (ou acha pelo nome, sem diferenciar maiúsculas) e devolve o id. Segura para chamadas em paralelo. */
export async function criarEmpresaTeste(
  db: DbOuTx,
  p: { nome?: string; contaBitbrain?: string | null; ativa?: boolean; aClassificar?: boolean } = {},
): Promise<string> {
  const nome = p.nome ?? 'Empresa Teste';
  await db
    .insert(empresas)
    .values({ nome, contaBitbrain: p.contaBitbrain ?? null, ativa: p.ativa ?? true, aClassificar: p.aClassificar ?? false })
    .onConflictDoNothing();
  const [e] = await db.select({ id: empresas.id }).from(empresas).where(sql`lower(${empresas.nome}) = lower(${nome})`);
  return e.id;
}

/** A empresa que os testes antigos usam quando não ligam para a empresa. */
export function empresaPadraoTeste(db: DbOuTx): Promise<string> {
  return criarEmpresaTeste(db);
}

/** Vincula o Operador à empresa (idempotente). */
export async function vincularUsuarioEmpresa(db: DbOuTx, usuarioId: string, empresaId: string): Promise<void> {
  await db.insert(usuariosEmpresas).values({ usuarioId, empresaId }).onConflictDoNothing();
}

/** Usuário do perfil, já vinculado à empresa (o Operador precisa do vínculo; Gestor e Fiscal veem todas). */
export async function criarUsuarioDaEmpresa(db: DbOuTx, perfil: Perfil, empresaId: string): Promise<UsuarioSessao> {
  const usuario = await criarUsuarioTeste(db, perfil);
  if (perfil === 'OPERADOR') await vincularUsuarioEmpresa(db, usuario.id, empresaId);
  return usuario;
}

export async function criarDevolucaoTeste(
  db: DbOuTx,
  usuario: UsuarioSessao,
  dados: Partial<DadosNovaDevolucao> = {},
  empresaId?: string,
): Promise<DevolucaoCriada> {
  const n = proximo();
  const marca = Date.now().toString(36).toUpperCase();
  const criada = await criarDevolucao(
    db,
    {
      canal: 'SHOPEE',
      pedido: `PED-TESTE-${n}-${marca}`,
      reclamacaoId: null,
      rastreio: `TST${n}X${marca}`,
      transportadora: 'Correios',
      motivoCliente: null,
      postadaEm: null,
      itens: [{ sku: 'SKU-TESTE', quantidade: 1 }],
      ...dados,
    },
    { origem: 'MANUAL', usuario, empresaId: empresaId ?? (await empresaPadraoTeste(db)) },
  );
  // (E34) As fábricas existentes produzem o fluxo ANTIGO (1): os testes e2e e de integração da conferência atual continuam valendo.
  await db.update(devolucoes).set({ fluxoVersao: 1 }).where(eq(devolucoes.id, criada.id));
  return criada;
}

export type EstadoV2 = Extract<
  StatusDevolucao,
  'PENDENTE_CHEGADA' | 'AGUARDANDO_CONFERENCIA' | 'EM_CONFERENCIA' | 'AGUARDANDO_ANALISE' | 'AGUARDANDO_GUARDAR' | 'AGUARDANDO_NF'
>;

/**
 * (E34) Devolução do fluxo NOVO (2) já em qualquer estado, gravada direto no banco (sem passar pelas frentes que ainda não
 * existem): os dados do estado (quem enviou, quem decidiu, versões, destino das unidades) ficam coerentes com os CHECKs.
 * `operador` e `gestor` são quem recebeu/enviou/guardou e quem decidiu; sem eles, ficam nulos (os CHECKs só exigem as datas).
 */
export async function criarDevolucaoV2(
  db: DbOuTx,
  p: {
    status: EstadoV2;
    empresaId?: string;
    criador: UsuarioSessao;
    operador?: UsuarioSessao;
    gestor?: UsuarioSessao;
    dados?: Partial<DadosNovaDevolucao>;
    destino?: 'BOM' | 'PROBLEMA';
  },
): Promise<DevolucaoCriada & { itemIds: string[] }> {
  const empresaId = p.empresaId ?? (await empresaPadraoTeste(db));
  const n = proximo();
  const marca = Date.now().toString(36).toUpperCase();
  const criada = await criarDevolucao(
    db,
    {
      canal: 'SHOPEE',
      pedido: `PED-V2-${n}-${marca}`,
      reclamacaoId: null,
      rastreio: `V2${n}X${marca}`,
      transportadora: 'Correios',
      motivoCliente: null,
      postadaEm: null,
      itens: [{ sku: 'SKU-TESTE', quantidade: 1 }],
      ...p.dados,
    },
    { origem: 'MANUAL', usuario: p.criador, empresaId },
  );
  const agora = new Date();
  const op = p.operador?.id ?? null;
  const ge = p.gestor?.id ?? null;
  const ordem: EstadoV2[] = ['PENDENTE_CHEGADA', 'AGUARDANDO_CONFERENCIA', 'EM_CONFERENCIA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF'];
  const alcancou = (e: EstadoV2) => ordem.indexOf(p.status) >= ordem.indexOf(e);
  const destino = p.destino ?? 'BOM';
  await db
    .update(devolucoes)
    .set({
      status: p.status,
      // A devolução v2 é sempre do fluxo 2, qualquer que seja o interruptor FLUXO_DAS_NOVAS (o CHECK recusa os status novos no fluxo 1).
      fluxoVersao: 2,
      ...(alcancou('AGUARDANDO_CONFERENCIA') ? { recebidaEm: agora, recebidaPor: op } : {}),
      ...(alcancou('EM_CONFERENCIA') ? { conferenteId: op, conferenciaIniciadaEm: agora } : {}),
      ...(alcancou('AGUARDANDO_ANALISE') ? { enviadaAnaliseEm: agora, enviadaAnalisePor: op, dadosVersao: 1 } : {}),
      ...(alcancou('AGUARDANDO_GUARDAR') ? { analisadaEm: agora, analisadaPor: ge, decisaoVersao: 1 } : {}),
      ...(alcancou('AGUARDANDO_NF') ? { guardadaEm: agora, guardadaPor: op, conferidaEm: agora } : {}),
    })
    .where(eq(devolucoes.id, criada.id));
  const itens = await db.select({ id: itensDevolucao.id }).from(itensDevolucao).where(eq(itensDevolucao.devolucaoId, criada.id));
  if (alcancou('AGUARDANDO_GUARDAR')) {
    await db
      .update(itensDevolucao)
      .set({
        destino,
        motivo: destino === 'PROBLEMA' ? 'AVARIADO' : null,
        ...(alcancou('AGUARDANDO_NF') ? { status: 'AGUARDANDO_NF' as const } : {}),
      })
      .where(eq(itensDevolucao.devolucaoId, criada.id));
  }
  return { ...criada, itemIds: itens.map((i) => i.id) };
}
