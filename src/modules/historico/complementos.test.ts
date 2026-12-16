import { describe, expect, it } from 'vitest';
import { complementoDoEvento } from './complementos';

describe('complementoDoEvento (extra, emenda E25)', () => {
  it('a chegada do pacote que voltou do armazém do ML ganha o aviso ao lado do rótulo', () => {
    expect(complementoDoEvento('recebida', { rastreio: 'BR1', voltouDoArmazemML: true })).toBe('(voltou do armazém do ML)');
    expect(complementoDoEvento('recebida', { codigoLido: '000018992531744', achadaPor: 'PEDIDO_ML', voltouDoArmazemML: true })).toBe(
      '(voltou do armazém do ML)',
    );
  });

  it('a chegada comum e os outros eventos ficam sem complemento', () => {
    expect(complementoDoEvento('recebida', { rastreio: 'BR1' })).toBeNull();
    expect(complementoDoEvento('recebida', null)).toBeNull();
    expect(complementoDoEvento('recebida', { voltouDoArmazemML: 'sim' })).toBeNull();
    expect(complementoDoEvento('ml_no_cd', { voltouDoArmazemML: true })).toBeNull();
  });
});

describe('complementoDoEvento: chegada pela Retirada do Full (extra, emenda E27)', () => {
  it('a chegada dada pela etiqueta amarela na Retirada do Full diz qual retirada', () => {
    expect(complementoDoEvento('recebida', { codigoLido: '2000018992531744', achadaPor: 'PEDIDO_ML', retiradaFull: 'RF-000012' })).toBe(
      '(pela Retirada do Full RF-000012)',
    );
  });

  it('junto com a volta do armazém do ML, os dois avisos', () => {
    expect(complementoDoEvento('recebida', { achadaPor: 'PEDIDO_ML', voltouDoArmazemML: true, retiradaFull: 'RF-000012' })).toBe(
      '(voltou do armazém do ML) (pela Retirada do Full RF-000012)',
    );
  });

  it('código que não é de retirada, ou outro evento, fica de fora', () => {
    expect(complementoDoEvento('recebida', { retiradaFull: 'qualquer coisa' })).toBeNull();
    expect(complementoDoEvento('recebida', { retiradaFull: 12 })).toBeNull();
    expect(complementoDoEvento('conferencia_iniciada', { retiradaFull: 'RF-000012' })).toBeNull();
  });
});

describe('complementoDoEvento: devolução criada pelo pedido do ML na etiqueta amarela (extra, 08/12)', () => {
  it('diz o pedido, a retirada e a situação do pedido no ML', () => {
    expect(complementoDoEvento('criada', { origem: 'MANUAL', unidades: 1, pedidoML: { pedido: '2000018490532372', retiradaFull: 'RF-000012', situacao: 'paid' } })).toBe(
      '(pelo pedido 2000018490532372 do Mercado Livre, na etiqueta amarela da Retirada do Full RF-000012; venda: Paga)',
    );
    expect(complementoDoEvento('criada', { pedidoML: { pedido: '2000018490532372', retiradaFull: 'RF-000012', situacao: null } })).toBe(
      '(pelo pedido 2000018490532372 do Mercado Livre, na etiqueta amarela da Retirada do Full RF-000012)',
    );
  });

  it('a criada de sempre, ou dados fora do formato, ficam sem complemento', () => {
    expect(complementoDoEvento('criada', { origem: 'MANUAL', unidades: 1 })).toBeNull();
    expect(complementoDoEvento('criada', { pedidoML: { pedido: 12, retiradaFull: 'RF-000012' } })).toBeNull();
    expect(complementoDoEvento('criada', { pedidoML: { pedido: '2000018490532372', retiradaFull: 'x' } })).toBeNull();
  });
});

describe('complementoDoEvento: leitura pelo SKU (extra)', () => {
  it('"Unidade conferida" lida pelo SKU diz "lido pelo SKU"; pelo EAN, ou evento antigo sem o campo, não diz nada', () => {
    expect(complementoDoEvento('item_conferido', { unidade: 1, codigoUsado: 'SKU', codigoLido: 'FONE-01' })).toBe('(lido pelo SKU)');
    expect(complementoDoEvento('item_conferido', { unidade: 1, codigoUsado: 'EAN', codigoLido: '7891000000014' })).toBeNull();
    expect(complementoDoEvento('item_conferido', { unidade: 1 })).toBeNull();
    expect(complementoDoEvento('item_conferido', null)).toBeNull();
  });

  it('produtos informados do pacote desconhecido: conta os lidos pelo SKU', () => {
    const acao = 'recebimento_sem_cadastro_produtos_informados';
    expect(complementoDoEvento(acao, { produtos: [{ ean: 'A', quantidade: 1, sku: 'A', codigoUsado: 'SKU' }, { ean: '789', quantidade: 2, sku: 'B', codigoUsado: 'EAN' }] })).toBe(
      '(1 produto lido pelo SKU)',
    );
    expect(complementoDoEvento(acao, { produtos: [{ codigoUsado: 'SKU' }, { codigoUsado: 'SKU' }] })).toBe('(2 produtos lidos pelo SKU)');
    expect(complementoDoEvento(acao, { produtos: [{ ean: '789', quantidade: 2, sku: 'B' }] })).toBeNull();
    expect(complementoDoEvento(acao, { unidades: 1 })).toBeNull();
  });
});

describe('complementoDoEvento: pacote sem nenhum número (extra, E40, Suporte nº 132)', () => {
  it('o pacote registrado sem nenhum número diz isso, com ou sem produtos informados', () => {
    expect(complementoDoEvento('criada_nao_identificada', { semNumero: true, idEnvio: 'x' })).toBe('(pacote sem nenhum número)');
    expect(complementoDoEvento('recebimento_sem_cadastro_produtos_informados', { semNumero: true, produtos: [{ ean: '789', quantidade: 1 }] })).toBe(
      '(pacote sem nenhum número)',
    );
  });

  it('junto com os produtos lidos pelo SKU, os dois avisos', () => {
    expect(complementoDoEvento('recebimento_sem_cadastro_produtos_informados', { semNumero: true, produtos: [{ codigoUsado: 'SKU' }] })).toBe(
      '(pacote sem nenhum número) (1 produto lido pelo SKU)',
    );
  });

  it('o pacote desconhecido de sempre (com rastreio) fica como estava', () => {
    expect(complementoDoEvento('criada_nao_identificada', { rastreio: 'BR1' })).toBeNull();
    expect(complementoDoEvento('criada_nao_identificada', null)).toBeNull();
    expect(complementoDoEvento('criada_nao_identificada', { semNumero: 'sim' })).toBeNull();
  });
});
