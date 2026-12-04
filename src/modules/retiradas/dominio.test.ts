import { describe, expect, it } from 'vitest';
import {
  decidirLeitura,
  ehCodigoRetirada,
  normalizarEan,
  novaQuantidade,
  pendenciasParaConcluir,
  MOTIVOS_PROBLEMA_RETIRADA,
  validarDecisaoItem,
  validarDivisao,
  ROTULO_SITUACAO_RETIRADA,
  validarDescricao,
  FLUXO_DAS_RETIRADAS,
  FLUXO_RETIRADA_ANTIGO,
  FLUXO_RETIRADA_E35,
  lerFluxoDasRetiradas,
  SITUACOES_RETIRADA,
} from './dominio';

const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';

describe('retirada do Full: regras puras', () => {
  it('o EAN de um produto que já está num item soma nele', () => {
    const itens = [{ id: 'a', produtoId: P1, eanLido: '789' }];
    expect(decidirLeitura(itens, '789', P1)).toEqual({ tipo: 'somar', itemId: 'a' });
  });

  it('um produto do cadastro que ainda não está na retirada vira item novo', () => {
    expect(decidirLeitura([{ id: 'a', produtoId: P1, eanLido: '789' }], '790', P2)).toEqual({ tipo: 'novo_produto', produtoId: P2 });
  });

  it('EAN sem cadastro já incluído soma sem pedir a descrição de novo', () => {
    const itens = [{ id: 'b', produtoId: null, eanLido: '555' }];
    expect(decidirLeitura(itens, '555', null)).toEqual({ tipo: 'somar', itemId: 'b' });
  });

  it('EAN sem cadastro novo pede a descrição', () => {
    expect(decidirLeitura([{ id: 'a', produtoId: P1, eanLido: '555' }], '555', null)).toEqual({ tipo: 'pedir_descricao' });
  });

  it('a quantidade fica entre 1 e 9999', () => {
    expect(novaQuantidade(1, -1)).toBe(1);
    expect(novaQuantidade(2, -1)).toBe(1);
    expect(novaQuantidade(2, 1)).toBe(3);
    expect(novaQuantidade(9999, 1)).toBe(9999);
  });

  it('descrição curta: tira espaços e exige de 1 a 120 caracteres', () => {
    expect(validarDescricao('  ')).toBeNull();
    expect(validarDescricao('  Cabo USB  ')).toBe('Cabo USB');
    expect(validarDescricao('x'.repeat(121))).toBeNull();
  });

  it('concluir exige a foto da etiqueta e pelo menos 1 item', () => {
    expect(pendenciasParaConcluir({ fotoEtiqueta: false, itens: 0 })).toEqual(['Tire a foto da etiqueta.', 'Bipe pelo menos 1 produto.']);
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 0 })).toEqual(['Bipe pelo menos 1 produto.']);
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 2 })).toEqual([]);
  });

  it('(extra, E27; decisão do usuário de 24/11) só com chegadas pela etiqueta amarela, sem item bipado, também conclui', () => {
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 0, chegadasEtiquetaAmarela: 1 })).toEqual([]);
    expect(pendenciasParaConcluir({ fotoEtiqueta: false, itens: 0, chegadasEtiquetaAmarela: 2 })).toEqual(['Tire a foto da etiqueta.']);
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 0, chegadasEtiquetaAmarela: 0 })).toEqual(['Bipe pelo menos 1 produto.']);
  });

  it('código RF e EAN normalizado', () => {
    expect(ehCodigoRetirada('RF-000001')).toBe(true);
    expect(ehCodigoRetirada('RF-1234567')).toBe(true);
    expect(ehCodigoRetirada('DEV-000001')).toBe(false);
    expect(ehCodigoRetirada('RF-12')).toBe(false);
    expect(normalizarEan(' 789 100 0000014 ')).toBe('7891000000014');
    expect(normalizarEan('abc')).toBe('ABC');
    expect(ROTULO_SITUACAO_RETIRADA).toEqual({
      ABERTA: 'Aberta',
      CONFERIDA: 'Conferida',
      AGUARDANDO_ANALISE: 'Aguardando análise do Gestor',
      AGUARDANDO_GUARDAR: 'Aguardando guardar',
    });
  });

  it('(extra, E30) concluir exige o destino de todos os itens', () => {
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 2, semDestino: 1 })).toEqual([
      'Escolha o destino do item que falta: Estoque Bom ou Estoque Problema.',
    ]);
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 3, semDestino: 2 })[0]).toMatch(/dos 2 itens/);
    expect(pendenciasParaConcluir({ fotoEtiqueta: true, itens: 2, semDestino: 0 })).toEqual([]);
  });

  it('(extra, E30) validarDecisaoItem: Bom sem motivo; Problema exige motivo (sem Ausente); observação até 500', () => {
    expect(validarDecisaoItem({ destino: 'BOM', motivo: 'AVARIADO', observacao: '  ok ' })).toEqual({ destino: 'BOM', motivo: null, observacao: 'ok' });
    expect(validarDecisaoItem({ destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: '' })).toEqual({ destino: 'PROBLEMA', motivo: 'AVARIADO', observacao: null });
    expect(validarDecisaoItem({ destino: 'PROBLEMA' })).toEqual({ erro: 'Escolha o motivo do Estoque Problema.' });
    expect(validarDecisaoItem({ destino: 'PROBLEMA', motivo: 'AUSENTE' })).toEqual({ erro: 'Escolha o motivo do Estoque Problema.' });
    expect(validarDecisaoItem({ destino: 'X' })).toEqual({ erro: 'Escolha Estoque Bom ou Estoque Problema.' });
    expect(validarDecisaoItem({ destino: 'BOM', observacao: 'x'.repeat(501) })).toEqual({ erro: 'A observação pode ter até 500 caracteres.' });
    expect(MOTIVOS_PROBLEMA_RETIRADA).not.toContain('AUSENTE');
  });

  it('(extra, E30) validarDivisao: de 1 até quantidade − 1', () => {
    expect(validarDivisao(5, 1)).toBe(1);
    expect(validarDivisao(5, '4')).toBe(4);
    for (const ruim of [0, 5, 6, -1, 1.5, 'x', null]) expect(validarDivisao(5, ruim)).toEqual({ erro: 'Diga quantas unidades vão para o Estoque Problema: de 1 até 4.' });
    expect(validarDivisao(1, 1)).toEqual({ erro: 'Só dá para dividir um item com 2 ou mais unidades.' });
  });

  it('(extra, E30) o EAN bipado soma na linha que não é Problema; só Problema: na primeira', () => {
    const l = (id: string, destino: 'BOM' | 'PROBLEMA' | null) => ({ id, produtoId: P1, eanLido: '1', destino });
    expect(decidirLeitura([l('a', 'PROBLEMA'), l('b', 'BOM')], '1', P1)).toEqual({ tipo: 'somar', itemId: 'b' });
    expect(decidirLeitura([l('a', 'BOM'), l('b', 'PROBLEMA')], '1', P1)).toEqual({ tipo: 'somar', itemId: 'a' });
    expect(decidirLeitura([l('a', 'PROBLEMA'), l('b', 'PROBLEMA')], '1', P1)).toEqual({ tipo: 'somar', itemId: 'a' });
  });
});

describe('(extra, E35) situações e chave do fluxo da retirada', () => {
  it('as duas situações novas entram no fim (ordem física do enum)', () => {
    expect(SITUACOES_RETIRADA).toEqual(['ABERTA', 'CONFERIDA', 'AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR']);
  });

  it('lerFluxoDasRetiradas: só o texto "2" liga; ausente, vazio ou outro valor = fluxo antigo', () => {
    expect(FLUXO_RETIRADA_ANTIGO).toBe(1);
    expect(FLUXO_RETIRADA_E35).toBe(2);
    expect(lerFluxoDasRetiradas('2')).toBe(2);
    expect(lerFluxoDasRetiradas(' 2 ')).toBe(2);
    expect(lerFluxoDasRetiradas(undefined)).toBe(1);
    expect(lerFluxoDasRetiradas('')).toBe(1);
    expect(lerFluxoDasRetiradas('1')).toBe(1);
    expect(lerFluxoDasRetiradas('x')).toBe(1);
    expect(lerFluxoDasRetiradas('22')).toBe(1);
  });

  it('FLUXO_DAS_RETIRADAS vem do ambiente do processo', () => {
    expect(FLUXO_DAS_RETIRADAS).toBe(lerFluxoDasRetiradas(process.env.FLUXO_DAS_RETIRADAS));
  });
});
