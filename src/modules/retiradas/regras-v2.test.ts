import { describe, expect, it } from 'vitest';
import { FOTOS_DO_PACOTE_V2, type TipoEvidencia } from '@/modules/midia/dominio';
import {
  contagemFotosDoItem,
  destinosFinaisRetirada,
  fotosExigidasDoItem,
  pendenciasDoEnvioRetirada,
  validarDecisaoRetirada,
  videoExigidoNaRetirada,
  type EntradaDecisaoRetirada,
} from './regras-v2';

const todas = (): { tipo: TipoEvidencia }[] => FOTOS_DO_PACOTE_V2.map((tipo) => ({ tipo }));
const sem = (...tipos: TipoEvidencia[]) => todas().filter((f) => !tipos.includes(f.tipo));
const item = (id: string, rotulo: string, fotos: { tipo: TipoEvidencia }[], semDefeito = false) => ({ id, rotulo, semDefeito, fotos });
/** Os casos só de fotos: o vídeo fica opcional (configuração "só problema", sem problema do lado do Operador). */
const semVideo = { videoObrigatorio: 'SO_PROBLEMA' } as const;
const comVideo = (fotos: { tipo: TipoEvidencia }[]) => [...fotos, { tipo: 'VIDEO_PROVA' as const }];

describe('(extra, E35) fotos exigidas de cada item', () => {
  it('as 12; "Sem defeito" dispensa só o Defeito', () => {
    expect(fotosExigidasDoItem({ semDefeito: false })).toEqual([...FOTOS_DO_PACOTE_V2]);
    expect(fotosExigidasDoItem({ semDefeito: true })).toEqual(FOTOS_DO_PACOTE_V2.filter((t) => t !== 'PROD_DEFEITO'));
  });

  it('"n de 12": cada tipo das 12 conta uma vez; etiqueta da retirada, GUARDADO e CHAT não contam', () => {
    expect(contagemFotosDoItem([])).toBe(0);
    expect(contagemFotosDoItem(todas())).toBe(12);
    expect(contagemFotosDoItem([{ tipo: 'PROD_FRENTE' }, { tipo: 'PROD_FRENTE' }, { tipo: 'GUARDADO' }, { tipo: 'FOTO_1_ETIQUETA' }, { tipo: 'CHAT' }])).toBe(1);
  });
});

describe('(extra, E35) pendências do "Enviar para o Gestor analisar"', () => {
  it('tudo completo: nada pendente', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1 (SKU 123)', todas())], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual([]);
  });

  it('sem a foto da etiqueta da retirada', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: false, itens: [item('a', 'Item 1', todas())], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual([
      'Etiqueta da retirada',
    ]);
  });

  it('item com 11: diz qual item e quantas faltam; falta do Defeito lembra o "Sem defeito"', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1 (SKU 123)', sem('PROD_TOPO'))], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual([
      'Item 1 (SKU 123): falta 1 foto',
    ]);
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1', sem('PROD_DEFEITO'))], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual([
      'Item 1: falta 1 foto (a do Defeito pode ser dispensada com "Sem defeito")',
    ]);
  });

  it('"Sem defeito" dispensa o Defeito daquele item', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1', sem('PROD_DEFEITO'), true)], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual([]);
  });

  it('dois itens: o rótulo de cada falta, na ordem dos itens', () => {
    const r = pendenciasDoEnvioRetirada({
      fotoEtiqueta: false,
      itens: [item('a', 'Item 1 (SKU 123)', sem('PROD_TOPO', 'ETIQ_2', 'CODIGO_BARRAS')), item('b', 'Item 2 (sem cadastro)', [])],
      chegadasEtiquetaAmarela: 0,
      ...semVideo,
    });
    expect(r).toEqual(['Etiqueta da retirada', 'Item 1 (SKU 123): faltam 3 fotos', 'Item 2 (sem cadastro): faltam 12 fotos (a do Defeito pode ser dispensada com "Sem defeito")']);
  });

  it('sem item: pede o produto; sem item e com chegadas da etiqueta amarela: nenhuma pendência de foto de item (D19)', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [], chegadasEtiquetaAmarela: 0, ...semVideo })).toEqual(['Bipe pelo menos 1 produto']);
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [], chegadasEtiquetaAmarela: 1, ...semVideo })).toEqual([]);
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: false, itens: [], chegadasEtiquetaAmarela: 2, ...semVideo })).toEqual(['Etiqueta da retirada']);
  });
});

describe('(extra, 11/12) Vídeo de Prova por item da retirada', () => {
  it('"Sempre": exigido; "Só problema": opcional (o Operador da retirada não marca ausente nem problema)', () => {
    expect(videoExigidoNaRetirada('SEMPRE')).toBe(true);
    expect(videoExigidoNaRetirada('SO_PROBLEMA')).toBe(false);
  });

  it('"Sempre": cada item sem o vídeo entra na lista do que falta, depois das fotos dele', () => {
    const r = pendenciasDoEnvioRetirada({
      fotoEtiqueta: true,
      itens: [item('a', 'Item 1 (SKU 123)', comVideo(todas())), item('b', 'Item 2 (SKU 456)', sem('PROD_TOPO')), item('c', 'Item 3', todas())],
      chegadasEtiquetaAmarela: 0,
      videoObrigatorio: 'SEMPRE',
    });
    expect(r).toEqual(['Item 2 (SKU 456): falta 1 foto', 'Item 2 (SKU 456): falta o Vídeo de Prova', 'Item 3: falta o Vídeo de Prova']);
  });

  it('"Sempre" com o vídeo de todos os itens: nada pendente; o vídeo não conta nas 12', () => {
    expect(
      pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1', comVideo(todas()))], chegadasEtiquetaAmarela: 0, videoObrigatorio: 'SEMPRE' }),
    ).toEqual([]);
    expect(contagemFotosDoItem(comVideo(sem('PROD_TOPO')))).toBe(11);
    expect(
      pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1', comVideo(sem('PROD_TOPO')))], chegadasEtiquetaAmarela: 0, videoObrigatorio: 'SEMPRE' }),
    ).toEqual(['Item 1: falta 1 foto']);
  });

  it('"Só problema": sem vídeo não falta nada', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [item('a', 'Item 1', todas())], chegadasEtiquetaAmarela: 0, videoObrigatorio: 'SO_PROBLEMA' })).toEqual([]);
  });

  it('só chegadas da etiqueta amarela (sem item): nenhum vídeo pedido, mesmo com "Sempre"', () => {
    expect(pendenciasDoEnvioRetirada({ fotoEtiqueta: true, itens: [], chegadasEtiquetaAmarela: 1, videoObrigatorio: 'SEMPRE' })).toEqual([]);
  });
});

describe('(extra, E35) decisão do Gestor por item', () => {
  const itens = [{ id: 'a' }, { id: 'b' }];
  const entrada = (e: Partial<EntradaDecisaoRetirada>): EntradaDecisaoRetirada => ({
    retiradaId: 'r',
    dadosVersao: 1,
    geral: null,
    porItem: [],
    observacao: null,
    ...e,
  });

  it('geral: todos Bom; todos Problema com motivo', () => {
    const bom = entrada({ geral: { destino: 'BOM', motivo: null } });
    expect(validarDecisaoRetirada(bom, itens).erros).toEqual([]);
    expect([...destinosFinaisRetirada(bom, itens)]).toEqual([
      ['a', { destino: 'BOM', motivo: null }],
      ['b', { destino: 'BOM', motivo: null }],
    ]);
    const problema = entrada({ geral: { destino: 'PROBLEMA', motivo: 'AVARIADO' } });
    expect(validarDecisaoRetirada(problema, itens).erros).toEqual([]);
    expect(destinosFinaisRetirada(problema, itens).get('b')).toEqual({ destino: 'PROBLEMA', motivo: 'AVARIADO' });
  });

  it('o ajuste por item vence o geral', () => {
    const e = entrada({ geral: { destino: 'BOM', motivo: null }, porItem: [{ itemId: 'b', destino: 'PROBLEMA', motivo: 'USADO' }] });
    expect(validarDecisaoRetirada(e, itens).erros).toEqual([]);
    const finais = destinosFinaisRetirada(e, itens);
    expect(finais.get('a')).toEqual({ destino: 'BOM', motivo: null });
    expect(finais.get('b')).toEqual({ destino: 'PROBLEMA', motivo: 'USADO' });
  });

  it('só por item, todos decididos, vale; faltando um, recusa', () => {
    const ok = entrada({ porItem: [{ itemId: 'a', destino: 'BOM', motivo: null }, { itemId: 'b', destino: 'BOM', motivo: null }] });
    expect(validarDecisaoRetirada(ok, itens).erros).toEqual([]);
    expect(validarDecisaoRetirada(entrada({ porItem: [{ itemId: 'a', destino: 'BOM', motivo: null }] }), itens).erros).toEqual([
      'Decida o estoque de todos os itens.',
    ]);
  });

  it('Problema sem motivo e com motivo AUSENTE são recusados; Bom com motivo também', () => {
    expect(validarDecisaoRetirada(entrada({ geral: { destino: 'PROBLEMA', motivo: null } }), itens).erros).toEqual(['Escolha o motivo do Estoque Problema.']);
    expect(validarDecisaoRetirada(entrada({ geral: { destino: 'PROBLEMA', motivo: 'AUSENTE' } }), itens).erros).toEqual([
      'Escolha o motivo do Estoque Problema.',
    ]);
    expect(validarDecisaoRetirada(entrada({ geral: { destino: 'BOM', motivo: 'USADO' } }), itens).erros).toEqual(['Estoque Bom não leva motivo.']);
  });

  it('item de fora, item repetido e destino inválido', () => {
    const fora = entrada({ geral: { destino: 'BOM', motivo: null }, porItem: [{ itemId: 'zzz', destino: 'BOM', motivo: null }] });
    expect(validarDecisaoRetirada(fora, itens).erros).toEqual(['Item não encontrado nesta retirada.']);
    const repetido = entrada({
      geral: { destino: 'BOM', motivo: null },
      porItem: [
        { itemId: 'a', destino: 'BOM', motivo: null },
        { itemId: 'a', destino: 'PROBLEMA', motivo: 'USADO' },
      ],
    });
    expect(validarDecisaoRetirada(repetido, itens).erros).toEqual(['Item repetido na decisão.']);
    const invalido = entrada({ geral: { destino: 'OUTRO' as never, motivo: null } });
    expect(validarDecisaoRetirada(invalido, itens).erros).toEqual(['Escolha Estoque Bom ou Estoque Problema.']);
  });

  it('observação: 500 vale, 501 não', () => {
    const geral = { destino: 'BOM' as const, motivo: null };
    expect(validarDecisaoRetirada(entrada({ geral, observacao: 'x'.repeat(500) }), itens).erros).toEqual([]);
    expect(validarDecisaoRetirada(entrada({ geral, observacao: 'x'.repeat(501) }), itens).erros).toEqual(['A observação tem no máximo 500 caracteres.']);
  });

  it('retirada sem item não tem o que decidir', () => {
    expect(validarDecisaoRetirada(entrada({ geral: { destino: 'BOM', motivo: null } }), []).erros).toEqual(['Esta retirada não tem itens para decidir.']);
  });
});
