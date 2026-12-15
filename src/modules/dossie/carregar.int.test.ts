import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { devolucoes, evidencias } from '@/db/schema';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { criarDbTeste, limparTabelas } from '../../../tests/helpers/db';
import { criarDevolucaoV2, criarEmpresaTeste, criarUsuarioDaEmpresa, criarUsuarioTeste } from '../../../tests/helpers/fabricas';
import { criarDevolucaoChegada } from '../../../tests/helpers/fabricas-conferencia';
import { devolucaoComProvasTeste, EAN_DOSSIE, evidenciaComArquivo, jpegTeste } from '../../../tests/helpers/fabricas-dossie-banco';
import { devolucaoV2Teste } from '@/modules/analise/apoio-testes';
import { carregarDossie } from './carregar';

const { db, sql } = criarDbTeste();
const AGORA = new Date('2026-11-19T18:30:00Z');
const GERACAO = { em: AGORA };
/** O Gestor vê todas as empresas (E34): os testes antigos não ligam para a empresa. */
let gestor: UsuarioSessao;

beforeEach(async () => {
  await limparTabelas(sql);
  gestor = await criarUsuarioTeste(db, 'GESTOR');
});
afterAll(async () => {
  await sql.end();
});

describe('carregarDossie (extra)', () => {
  it('código desconhecido: null', async () => {
    expect(await carregarDossie(db, 'DEV-999999', gestor, GERACAO)).toBeNull();
  });

  it('junta o detalhe, a conferência, o ML e as evidências, num carregamento só (sem hashes, histórico nem nomes: E28)', async () => {
    const p = await devolucaoComProvasTeste(db);
    const d = await carregarDossie(db, p.codigo.toLowerCase(), gestor, GERACAO);
    expect(d).not.toBeNull();
    expect(d).toMatchObject({
      id: p.id,
      codigo: p.codigo,
      canal: 'MERCADO_LIVRE',
      empresa: 'Loja Exemplo Ltda',
      pedidos: [p.pedido],
      reclamacaoId: p.reclamacaoId,
      devolucaoExternaId: null,
      contaML: 'Loja Dossiê',
      motivoReclamacaoML: { id: 'PDD9949', texto: 'Chegou com defeito' },
      rastreio: p.rastreio,
      transportadora: 'Correios',
      motivoCliente: 'Produto não funciona',
      fluxoVersao: 1,
      geradoEm: AGORA,
    });
    expect(d!.recebidaEm).toBeInstanceOf(Date);
    expect(d!.conferenciaIniciadaEm).toBeInstanceOf(Date);
    expect(d!.conferidaEm).toBeInstanceOf(Date);
    expect(d!.unidades).toEqual([
      expect.objectContaining({
        id: p.itens[0],
        unidade: 1,
        sku: p.sku,
        status: 'AGUARDANDO_NF',
        descricao: 'Fone Bluetooth Ação',
        eanEsperado: EAN_DOSSIE,
        eanLido: EAN_DOSSIE,
        divergente: false,
        serial: 'SN-ABC-1',
        loteFabricacao: 'L2026',
        validade: '12/2027',
        destino: 'PROBLEMA',
        motivo: 'AVARIADO',
        observacao: 'Caixa amassada e tela trincada.',
      }),
      expect.objectContaining({ id: p.itens[1], unidade: 2, status: 'AUSENTE', destino: null, motivo: 'AUSENTE' }),
    ]);
    // A foto do anúncio do ML saiu do dossiê (E28).
    for (const u of d!.unidades) expect(u).not.toHaveProperty('fotoUrl');
    expect(d!.evidencias).toHaveLength(6);
    const f3 = d!.evidencias.find((e) => e.id === p.evidencias.f3.id)!;
    expect(f3).toEqual({
      id: p.evidencias.f3.id,
      tipo: 'FOTO_3_PRODUTO',
      itemId: p.itens[0],
      situacao: 'PRONTA',
      tipoConteudo: 'image/jpeg',
      caminho: p.evidencias.f3.caminho,
      provedor: 'disco',
      enviadoEm: expect.any(Date),
    });
    // Nenhum nome de pessoa nos dados do PDF (E28): o operador recebeu, conferiu e enviou as fotos.
    expect(JSON.stringify(d)).not.toContain(p.operador.nome);
  });

  it('nenhum dado pessoal do comprador: só os campos previstos', async () => {
    const p = await devolucaoComProvasTeste(db);
    const d = await carregarDossie(db, p.codigo, gestor, GERACAO);
    expect(Object.keys(d!).sort()).toEqual(
      [
        'id', 'codigo', 'canal', 'empresa', 'pedidos', 'reclamacaoId', 'devolucaoExternaId', 'contaML', 'motivoReclamacaoML',
        'rastreio', 'transportadora', 'motivoCliente', 'recebidaEm', 'conferenciaIniciadaEm', 'conferidaEm', 'status', 'enviadaAnaliseEm', 'fluxoVersao', 'unidades',
        'evidencias', 'geradoEm',
      ].sort(),
    );
  });

  it('em conferência: conferidaEm vazio (a rota responde 409)', async () => {
    const p = await devolucaoComProvasTeste(db, { concluir: false });
    const d = await carregarDossie(db, p.codigo, gestor, GERACAO);
    expect(d!.conferidaEm).toBeNull();
    expect(d!.conferenciaIniciadaEm).toBeInstanceOf(Date);
  });

  it('fora do ML: sem reclamação, conta nem motivo do ML; sem razão social, empresa vazia', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    const c = await criarDevolucaoChegada(db, operador);
    const d = await carregarDossie(db, c.codigo, gestor, GERACAO);
    expect(d).toMatchObject({ canal: 'SHOPEE', reclamacaoId: null, contaML: null, motivoReclamacaoML: null, empresa: null, conferidaEm: null, evidencias: [] });
    expect(d!.unidades).toHaveLength(1);
  });
});

describe('carregarDossie: devolução nova (extra, E34)', () => {
  /** Devolução do fluxo 2 já guardada (conferência terminada), na empresa dada, com o Operador dela. */
  async function devolucaoV2(empresaId: string) {
    const operador = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresaId);
    const d = await criarDevolucaoV2(db, { status: 'AGUARDANDO_NF', empresaId, criador: operador, operador, gestor });
    // A fábrica nasce pelo interruptor FLUXO_DAS_NOVAS (1, até a integração): em Aguardando NF o CHECK do fluxo 2 não barra.
    await db.update(devolucoes).set({ fluxoVersao: 2 }).where(eq(devolucoes.id, d.id));
    const foto = (tipo: Parameters<typeof evidenciaComArquivo>[1]['tipo'], itemId: string | null = null) =>
      evidenciaComArquivo(db, { devolucaoId: d.id, tipo, itemId, conteudo: Buffer.from(`jpeg-${tipo}`), usuarioId: operador.id });
    return { d, operador, foto };
  }

  it('fluxoVersao 2; as fotos do pacote, a do guardado e a da avaria entram; a do chat e a apagada (substituída) não', async () => {
    const empresaId = await criarEmpresaTeste(db, { nome: 'Empresa Dossiê V2' });
    const { d, foto } = await devolucaoV2(empresaId);
    const frente = await foto('PROD_FRENTE');
    const etiqueta = await foto('ETIQ_1');
    const guardado = await foto('GUARDADO');
    const avaria = await foto('EXTRA', d.itemIds[0]);
    const chat = await foto('CHAT');
    const apagada = await foto('PROD_VERSO');
    await db.update(evidencias).set({ situacaoProcessamento: 'APAGADA', caminho: null }).where(eq(evidencias.id, apagada.id));

    const dados = await carregarDossie(db, d.codigo, gestor, GERACAO);
    expect(dados).not.toBeNull();
    expect(dados!.fluxoVersao).toBe(2);
    expect(dados!.evidencias.map((e) => e.id).sort()).toEqual([frente.id, etiqueta.id, guardado.id, avaria.id].sort());
    expect(dados!.evidencias.map((e) => e.id)).not.toContain(chat.id);
    expect(dados!.evidencias.map((e) => e.tipo)).not.toContain('CHAT');
    expect(dados!.evidencias.find((e) => e.id === frente.id)).toMatchObject({ tipo: 'PROD_FRENTE', itemId: null, situacao: 'PRONTA' });
  });

  it('fluxo antigo: a apagada pelo prazo de guarda continua (o PDF põe o aviso no lugar); a do chat não', async () => {
    const p = await devolucaoComProvasTeste(db);
    await db.update(evidencias).set({ situacaoProcessamento: 'APAGADA', caminho: null }).where(eq(evidencias.id, p.evidencias.f1.id));
    const chat = await evidenciaComArquivo(db, { devolucaoId: p.id, tipo: 'CHAT', conteudo: await jpegTeste({ r: 1, g: 2, b: 3 }, 64, 64), usuarioId: p.operador.id });
    const dados = await carregarDossie(db, p.codigo, gestor, GERACAO);
    expect(dados!.evidencias.find((e) => e.id === p.evidencias.f1.id)).toMatchObject({ situacao: 'APAGADA' });
    expect(dados!.evidencias.map((e) => e.id)).not.toContain(chat.id);
    expect(dados!.evidencias).toHaveLength(6);
  });

  it('acesso pela empresa: o Operador de outra empresa recebe null ("não encontrada"); o da empresa e o Gestor recebem o dossiê', async () => {
    const empresaA = await criarEmpresaTeste(db, { nome: 'Empresa A Dossiê' });
    const empresaB = await criarEmpresaTeste(db, { nome: 'Empresa B Dossiê' });
    const { d, operador } = await devolucaoV2(empresaA);
    const deFora = await criarUsuarioDaEmpresa(db, 'OPERADOR', empresaB);
    expect(await carregarDossie(db, d.codigo, deFora, GERACAO)).toBeNull();
    expect(await carregarDossie(db, d.codigo, operador, GERACAO)).toMatchObject({ id: d.id, codigo: d.codigo });
    expect(await carregarDossie(db, d.codigo, gestor, GERACAO)).toMatchObject({ id: d.id });
  });
});

describe('carregarDossie (extra): devolução enviada para análise', () => {
  it('traz o status e o envio (conferidaEm ainda vazio: só vem no "Guardei")', async () => {
    const operador = await criarUsuarioTeste(db, 'OPERADOR');
    const empresaId = await criarEmpresaTeste(db);
    const dev = await devolucaoV2Teste(db, { status: 'AGUARDANDO_ANALISE', empresaId, criador: operador, operador, gestor });
    const d = await carregarDossie(db, dev.codigo, gestor, GERACAO);
    expect(d).toMatchObject({ status: 'AGUARDANDO_ANALISE', conferidaEm: null });
    expect(d!.enviadaAnaliseEm).toBeInstanceOf(Date);
  });
});
