import { describe, expect, it } from 'vitest';
import { detalheDaLinhaDoTempoRetirada, detalheDoEventoRetirada, ROTULOS_SO_DA_RETIRADA } from './historico';

const nome = (id: string) => (id === 'i1' ? 'Fone' : null);

describe('detalheDoEventoRetirada (E30)', () => {
  it('a decisão do Operador: o item e o destino, com o motivo no Problema', () => {
    expect(detalheDoEventoRetirada('retirada_full_destino_decidido', { itemId: 'i1', antes: { destino: null, motivo: null }, depois: { destino: 'BOM', motivo: null } }, nome)).toBe('Fone: Estoque Bom');
    expect(detalheDoEventoRetirada('retirada_full_destino_decidido', { itemId: 'i1', antes: { destino: 'BOM', motivo: null }, depois: { destino: 'PROBLEMA', motivo: 'AVARIADO' } }, nome)).toBe(
      'Fone: de Estoque Bom para Estoque Problema (Avariado)',
    );
  });
  it('a troca do Gestor mostra o antes e o depois; item removido fica sem o nome', () => {
    expect(detalheDoEventoRetirada('retirada_destino_trocado', { itemId: 'x', antes: { destino: 'PROBLEMA', motivo: 'USADO' }, depois: { destino: 'BOM', motivo: null } }, nome)).toBe(
      'de Estoque Problema (Usado) para Estoque Bom',
    );
  });
  it('(extra, E30) dividir e juntar dizem as quantidades', () => {
    expect(detalheDoEventoRetirada('retirada_full_item_dividido', { itemId: 'i1', novaLinha: { quantidade: 1, destino: 'PROBLEMA', motivo: 'AVARIADO' } }, nome)).toBe(
      'Fone: dividido: 1 unidade para Estoque Problema (Avariado)',
    );
    expect(detalheDoEventoRetirada('retirada_full_itens_juntados', { itemId: 'i1', depois: { quantidade: 5 } }, nome)).toBe('Fone: linhas juntadas (5 unidades)');
  });
  it('(extra, 14/12) o pedido da etiqueta amarela do item: informado, trocado e tirado', () => {
    const P1 = '2000008003035430';
    const P2 = '2000019276477104';
    expect(detalheDoEventoRetirada('retirada_full_pedido_ml_alterado', { itemId: 'i1', antes: null, depois: P1 }, nome)).toBe(`Fone: pedido ${P1}`);
    expect(detalheDoEventoRetirada('retirada_full_pedido_ml_alterado', { itemId: 'i1', antes: P1, depois: P2 }, nome)).toBe(`Fone: pedido trocado de ${P1} para ${P2}`);
    expect(detalheDoEventoRetirada('retirada_full_pedido_ml_alterado', { itemId: 'x', antes: P1, depois: null }, nome)).toBe(`pedido tirado (era ${P1})`);
  });
  it('outros eventos não têm detalhe', () => {
    expect(detalheDoEventoRetirada('retirada_full_concluida', null, nome)).toBeNull();
  });
});

describe('detalheDaLinhaDoTempoRetirada (E35)', () => {
  const ev = (acao: string, dados: Record<string, unknown> | null, de: string | null = null, para: string | null = null) => ({ acao, de, para, dados });

  it('envio e decisão do Gestor: itens, fotos, decisão por item (mista), observação e a mudança de situação', () => {
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_enviada_para_analise', { itens: 2, unidades: 3, fotos: 25 }, 'ABERTA', 'AGUARDANDO_ANALISE'), nome)).toBe(
      '2 itens · 25 fotos · Aberta → Aguardando análise do Gestor',
    );
    // (extra, 11/12) Com o Vídeo de Prova por item.
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_enviada_para_analise', { itens: 2, fotos: 25, videos: 2 }, 'ABERTA', 'AGUARDANDO_ANALISE'), nome)).toBe(
      '2 itens · 25 fotos · 2 vídeos · Aberta → Aguardando análise do Gestor',
    );
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_enviada_para_analise', { itens: 1, fotos: 13, videos: 1 }, null, null), nome)).toBe('1 item · 13 fotos · 1 vídeo');
    expect(
      detalheDaLinhaDoTempoRetirada(
        ev(
          'retirada_full_analise_decidida',
          {
            porItem: [
              { itemId: 'i1', destino: 'BOM', motivo: null },
              { itemId: 'i2', destino: 'PROBLEMA', motivo: 'AVARIADO' },
            ],
            observacao: 'Caixa rasgada',
          },
          'AGUARDANDO_ANALISE',
          'AGUARDANDO_GUARDAR',
        ),
        nome,
      ),
    ).toBe('Mista: 1 Bom, 1 Problema · Aguardando análise do Gestor → Aguardando guardar · Obs.: "Caixa rasgada"');
    expect(
      detalheDaLinhaDoTempoRetirada(ev('retirada_full_analise_decisao_alterada', { depois: { itens: [{ destino: 'PROBLEMA', motivo: 'USADO' }], observacao: null } }), nome),
    ).toBe('Agora: Estoque Problema (Usado)');
  });

  it('correção pedida e fotos refeitas dizem a foto e o item', () => {
    expect(
      detalheDaLinhaDoTempoRetirada(
        ev(
          'retirada_full_correcao_pedida',
          {
            motivo: 'Desfocada',
            fotosRecusadas: [
              { itemId: null, tipo: 'FOTO_1_ETIQUETA' },
              { itemId: 'i1', tipo: 'ETIQ_2' },
            ],
          },
          'AGUARDANDO_ANALISE',
          'ABERTA',
        ),
        nome,
      ),
    ).toBe('Refazer: Etiqueta da retirada, Etiq. 2 (Fone) · Aguardando análise do Gestor → Aberta · Motivo: Desfocada');
    expect(
      detalheDaLinhaDoTempoRetirada(ev('retirada_full_editada_pelo_operador', { campos: ['foto:PROD_FRENTE:item i1', 'foto:FOTO_1_ETIQUETA'], aposDecisao: true }), nome),
    ).toBe('Refez: Frente (Fone), Etiqueta da retirada · (depois da decisão)');
    expect(detalheDaLinhaDoTempoRetirada(ev('evidencia_refeita', { tipo: 'ETIQ_1', itemId: 'i1' }), nome)).toBe('"Etiq. 1 (Fone)"');
  });

  it('o "Guardei" resume as unidades por estoque; o evento do item continua com o nome do item', () => {
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_guardada', { unidadesBom: 3, unidadesProblema: 1 }, 'AGUARDANDO_GUARDAR', 'CONFERIDA'), nome)).toBe(
      '3 no Estoque Bom, 1 no Estoque Problema · Aguardando guardar → Conferida',
    );
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_item_dividido', { itemId: 'i1', novaLinha: { quantidade: 1, destino: null } }), nome)).toBe(
      'Fone: separado: 1 unidade numa linha nova',
    );
    // A troca do Gestor guarda os rótulos do destino em de/para: não repete a mudança de situação.
    expect(
      detalheDaLinhaDoTempoRetirada(
        ev('retirada_destino_trocado', { itemId: 'i1', antes: { destino: 'BOM', motivo: null }, depois: { destino: 'PROBLEMA', motivo: 'USADO' } }, 'Estoque Bom', 'Estoque Problema'),
        nome,
      ),
    ).toBe('Fone: de Estoque Bom para Estoque Problema (Usado)');
    expect(detalheDaLinhaDoTempoRetirada(ev('retirada_full_criada', null), nome)).toBeNull();
  });
});

// (extra) Bipar pelo EAN ou pelo SKU: os eventos de bipar da retirada mostram "lido pelo SKU".
describe('detalheDoEventoRetirada: leitura pelo SKU (extra)', () => {
  const nome = (id: string) => (id === 'i1' ? 'Fone' : null);
  it('item incluído e quantidade somada pelo SKU dizem "lido pelo SKU"; pelo EAN ou sem o campo, nada', () => {
    expect(detalheDoEventoRetirada('retirada_full_item_incluido', { itemId: 'i1', codigoUsado: 'SKU', codigo: 'FONE-01' }, nome)).toBe('Fone (lido pelo SKU)');
    expect(detalheDoEventoRetirada('retirada_full_quantidade_alterada', { itemId: 'i1', codigoUsado: 'SKU' }, nome)).toBe('Fone (lido pelo SKU)');
    expect(detalheDoEventoRetirada('retirada_full_item_incluido', { itemId: 'zzz', codigoUsado: 'SKU' }, nome)).toBe('(lido pelo SKU)');
    expect(detalheDoEventoRetirada('retirada_full_item_incluido', { itemId: 'i1', codigoUsado: 'EAN' }, nome)).toBeNull();
    expect(detalheDoEventoRetirada('retirada_full_quantidade_alterada', { itemId: 'i1' }, nome)).toBeNull();
  });
});

describe('(extra, 11/12) "Mudar de empresa" no histórico da retirada', () => {
  const dados = { antes: { empresaId: 'a', nome: 'IDMSHOP' }, depois: { empresaId: 'b', nome: 'GENERAL' }, motivo: 'Códigos da sacola trocados', situacao: 'AGUARDANDO_GUARDAR' };
  it('diz de qual empresa para qual, com o motivo depois do travessão (sem repetir "Motivo:")', () => {
    expect(detalheDoEventoRetirada('empresa_alterada', dados, nome)).toBe('Empresa mudada de IDMSHOP para GENERAL — Códigos da sacola trocados');
    expect(detalheDaLinhaDoTempoRetirada({ acao: 'empresa_alterada', de: null, para: null, dados }, nome)).toBe(
      'Empresa mudada de IDMSHOP para GENERAL — Códigos da sacola trocados',
    );
  });
  it('sem empresa antes, "A classificar"; sem motivo, só a mudança', () => {
    expect(detalheDoEventoRetirada('empresa_alterada', { antes: { empresaId: null, nome: null }, depois: { nome: 'GENERAL' } }, nome)).toBe(
      'Empresa mudada de A classificar para GENERAL',
    );
  });
  it('o rótulo próprio da retirada (o geral fala de devolução)', () => {
    expect(ROTULOS_SO_DA_RETIRADA.empresa_alterada).toBe('Empresa da retirada alterada (Gestor)');
  });
});
