import { describe, expect, it } from 'vitest';
import { STATUS_DEVOLUCAO, type StatusDevolucao } from './dominio';
import { correcoesPermitidas, motivoSemTroca, type DadosCorrecao, type UnidadeCorrecao } from './correcoes-permitidas';

function unidade(mudancas: Partial<UnidadeCorrecao> = {}): UnidadeCorrecao {
  return {
    id: 'u1',
    unidade: 1,
    sku: 'SKU-1',
    status: 'AGUARDANDO_NF',
    destino: 'BOM',
    motivo: null,
    observacao: null,
    produtoRecebidoSku: null,
    loteCodigo: null,
    loteStatus: null,
    ...mudancas,
  };
}

function dados(mudancas: Partial<DadosCorrecao> = {}): DadosCorrecao {
  return {
    status: 'AGUARDANDO_NF',
    naoIdentificada: false,
    origem: 'MANUAL',
    devolucaoExternaId: null,
    rastreio: 'BR123',
    canal: 'SHOPEE',
    observacoes: null,
    notaAtiva: null,
    contestacao: null,
    unidades: [unidade()],
    ...mudancas,
  };
}

function emCada(status: readonly StatusDevolucao[], campo: keyof ReturnType<typeof correcoesPermitidas>, extra: Partial<DadosCorrecao> = {}) {
  return STATUS_DEVOLUCAO.filter((s) => correcoesPermitidas(dados({ status: s, ...extra }))[campo]).sort();
}

describe('correcoesPermitidas (E29: cada correção só quando o status deixa)', () => {
  it('trocar o estoque: só em Aguardando NF e Concluída', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'trocarEstoque')).toEqual(['AGUARDANDO_NF', 'CONCLUIDA']);
  });

  it('reabrir a conferência: Aguardando NF e (E34) Aguardando análise e Aguardando guardar, sem NF ativa e sem unidade em lote', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'reabrir')).toEqual(['AGUARDANDO_ANALISE', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF']);
    expect(correcoesPermitidas(dados({ notaAtiva: 'AUTORIZADA' })).reabrir).toBe(false);
    expect(correcoesPermitidas(dados({ notaAtiva: 'PROCESSANDO' })).reabrir).toBe(false);
    expect(correcoesPermitidas(dados({ unidades: [unidade({ loteCodigo: 'LOT-000001', loteStatus: 'ABERTO', status: 'EM_LOTE' })] })).reabrir).toBe(false);
  });

  it('desfazer a chegada: Aguardando conferência, Em conferência, (E34) os dois status da análise e Aguardando NF, menos a não identificada', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'desfazer')).toEqual(['AGUARDANDO_ANALISE', 'AGUARDANDO_CONFERENCIA', 'AGUARDANDO_GUARDAR', 'AGUARDANDO_NF', 'EM_CONFERENCIA']);
    expect(emCada(STATUS_DEVOLUCAO, 'desfazer', { naoIdentificada: true })).toEqual([]);
    expect(correcoesPermitidas(dados({ notaAtiva: 'AUTORIZADA' })).desfazer).toBe(false);
    expect(correcoesPermitidas(dados({ unidades: [unidade({ loteCodigo: 'LOT-000001', loteStatus: 'ABERTO', status: 'EM_LOTE' })] })).desfazer).toBe(false);
  });

  it('cancelar ou extraviar: só com a conferência por terminar; em Aguardando NF some e a dica manda reabrir a conferência', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'encerrar')).toEqual(['AGUARDANDO_ANALISE', 'AGUARDANDO_CONFERENCIA', 'AGUARDANDO_GUARDAR', 'EM_CONFERENCIA', 'PENDENTE_CHEGADA']);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_NF' })).dicaEncerrar).toBe('Para cancelar uma devolução já conferida, reabra a conferência primeiro.');
    expect(correcoesPermitidas(dados({ status: 'EM_CONFERENCIA' })).dicaEncerrar).toBeNull();
  });

  it('(E34) mudar a empresa: em qualquer status, menos com unidade em lote', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'mudarEmpresa')).toEqual([...STATUS_DEVOLUCAO].sort());
    expect(correcoesPermitidas(dados({ unidades: [unidade({ loteCodigo: 'LOT-000001', loteStatus: 'ABERTO', status: 'EM_LOTE' })] })).mudarEmpresa).toBe(false);
  });

  it('(E34) o marketplace também se corrige em Aguardando análise e Aguardando guardar (a resposta ao ML só sai no "Guardei")', () => {
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_ANALISE' })).editarCanal).toBe(true);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_GUARDAR' })).editarCanal).toBe(true);
  });

  it('apagar: em qualquer status, sem NF ativa e sem unidade em lote', () => {
    expect(emCada(STATUS_DEVOLUCAO, 'apagar')).toEqual([...STATUS_DEVOLUCAO].sort());
    expect(emCada(STATUS_DEVOLUCAO, 'apagar', { notaAtiva: 'AUTORIZADA' })).toEqual([]);
    expect(correcoesPermitidas(dados({ status: 'CONCLUIDA', unidades: [unidade({ status: 'ENVIADO', loteCodigo: 'LOT-1', loteStatus: 'ENVIADO' })] })).apagar).toBe(false);
  });

  it('o rastreio só se edita quando não veio do ML (origem diferente de API e sem devolução externa)', () => {
    expect(correcoesPermitidas(dados()).editarRastreio).toBe(true);
    expect(correcoesPermitidas(dados({ origem: 'PLANILHA' })).editarRastreio).toBe(true);
    expect(correcoesPermitidas(dados({ origem: 'API' })).editarRastreio).toBe(false);
    expect(correcoesPermitidas(dados({ devolucaoExternaId: '123' })).editarRastreio).toBe(false);
  });

  it('(E31) o marketplace segue a mesma regra do rastreio: não se edita o que veio do ML', () => {
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_CONFERENCIA' })).editarCanal).toBe(true);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_CONFERENCIA', canal: null, naoIdentificada: true })).editarCanal).toBe(true);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_CONFERENCIA', origem: 'API' })).editarCanal).toBe(false);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_CONFERENCIA', devolucaoExternaId: '123' })).editarCanal).toBe(false);
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_NF' })).editarCanal).toBe(false);
  });

  it('explica o que segura reabrir, desfazer e apagar', () => {
    expect(correcoesPermitidas(dados()).bloqueio).toBeNull();
    expect(correcoesPermitidas(dados({ notaAtiva: 'AUTORIZADA' })).bloqueio).toBe(
      'A NF de devolução está autorizada: reabrir, desfazer a chegada, cancelar e apagar ficam travados. O Fiscal cancela a NF antes.',
    );
    expect(correcoesPermitidas(dados({ notaAtiva: 'PROCESSANDO' })).bloqueio).toBe(
      'A NF de devolução está em processamento: espere o resultado antes de reabrir, desfazer a chegada, cancelar ou apagar.',
    );
    expect(
      correcoesPermitidas(dados({ status: 'CONCLUIDA', unidades: [unidade({ status: 'ENVIADO', loteCodigo: 'LOT-000009', loteStatus: 'ENVIADO' })] })).bloqueio,
    ).toBe('A unidade 1 está no lote LOT-000009 (Enviado): apagar, reabrir a conferência e desfazer a chegada ficam travados enquanto ela estiver num lote.');
  });

  it('(E29) a contestação já enviada ao ML (ou com falha) segura desfazer; o envio pedido segura também reabrir', () => {
    expect(correcoesPermitidas(dados({ contestacao: 'ESPERA_GESTOR' }))).toMatchObject({ desfazer: true, reabrir: true, bloqueio: null });
    const enviada = correcoesPermitidas(dados({ contestacao: 'ENVIADA' }));
    expect(enviada).toMatchObject({ desfazer: false, reabrir: true, apagar: true });
    expect(enviada.bloqueio).toBe(
      'A contestação desta devolução já foi enviada ao Mercado Livre: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. Para corrigir a conferência, reabra-a.',
    );
    expect(correcoesPermitidas(dados({ status: 'AGUARDANDO_CONFERENCIA', contestacao: 'FALHOU' })).bloqueio).toBe(
      'A contestação desta devolução falhou no envio e continua em Contestações: a chegada não se desfaz, porque as fotos e o vídeo são a prova dela. Para corrigir, continue a conferência reaberta.',
    );
    const pedida = correcoesPermitidas(dados({ contestacao: 'ENVIO_PEDIDO' }));
    expect(pedida).toMatchObject({ desfazer: false, reabrir: false });
    expect(pedida.bloqueio).toBe('O envio da contestação ao Mercado Livre foi pedido: espere o resultado antes de reabrir a conferência ou desfazer a chegada.');
    // Na concluída nada disso aparece (não há reabrir nem desfazer).
    expect(correcoesPermitidas(dados({ status: 'CONCLUIDA', contestacao: 'ENVIADA' })).bloqueio).toBeNull();
  });
});

describe('motivoSemTroca (a unidade que não troca de estoque e o porquê)', () => {
  it('(revisão da E29) a ausente: o caminho depende do estado da devolução', () => {
    const ausente = unidade({ status: 'AUSENTE', destino: null, motivo: 'AUSENTE' });
    expect(motivoSemTroca(ausente, dados({ status: 'AGUARDANDO_NF' }))).toBe('Ausente. Para mudar, reabra a conferência.');
    expect(motivoSemTroca(ausente, dados({ status: 'CONCLUIDA', notaAtiva: 'AUTORIZADA' }))).toBe(
      'Ausente. Para mudar, o Fiscal cancela a NF de devolução e depois o Gestor reabre a conferência.',
    );
    expect(motivoSemTroca(ausente, dados({ status: 'CONCLUIDA', notaAtiva: null }))).toBe(
      'Ausente. A devolução foi concluída sem NF porque todas as unidades estavam ausentes: não dá para reabrir a conferência.',
    );
  });

  it('(revisão da E29) decide pelo status da devolução: em Aguardando NF, a presa num lote não troca; na concluída, a ainda não alocada também não', () => {
    expect(motivoSemTroca(unidade({ status: 'EM_LOTE', destino: 'PROBLEMA', motivo: 'USADO', loteCodigo: 'LOT-000004', loteStatus: 'ABERTO' }), dados())).toBe(
      'Está no lote LOT-000004 (Aberto): não dá para trocar o estoque enquanto ela estiver num lote.',
    );
    expect(motivoSemTroca(unidade({ status: 'AGUARDANDO_NF', destino: 'PROBLEMA', motivo: 'USADO' }), dados({ status: 'CONCLUIDA' }))).toBe(
      'Esta unidade ainda não saiu de Aguardando NF depois da NF autorizada: espere a alocação das unidades pendentes e tente de novo.',
    );
  });

  it('troca a unidade com a conferência feita: Aguardando NF, disponível, sem fornecedor ou no lote Aberto', () => {
    expect(motivoSemTroca(unidade({ status: 'AGUARDANDO_NF' }), dados({ status: 'AGUARDANDO_NF' }))).toBeNull();
    expect(motivoSemTroca(unidade({ status: 'DISPONIVEL_VENDA' }), dados({ status: 'CONCLUIDA' }))).toBeNull();
    expect(motivoSemTroca(unidade({ status: 'SEM_FORNECEDOR', destino: 'PROBLEMA', motivo: 'USADO' }), dados({ status: 'CONCLUIDA' }))).toBeNull();
    expect(motivoSemTroca(unidade({ status: 'EM_LOTE', destino: 'PROBLEMA', motivo: 'USADO', loteCodigo: 'LOT-1', loteStatus: 'ABERTO' }), dados({ status: 'CONCLUIDA' }))).toBeNull();
  });

  it('não troca a ausente, a pendente, a enviada, a resolvida e a que está num lote que não está mais Aberto', () => {
    expect(motivoSemTroca(unidade({ status: 'AUSENTE', destino: null, motivo: 'AUSENTE' }), dados({ status: 'AGUARDANDO_NF' }))).toBe('Ausente. Para mudar, reabra a conferência.');
    expect(motivoSemTroca(unidade({ status: 'PENDENTE', destino: null }), dados({ status: 'CONCLUIDA' }))).toBe('A conferência desta unidade ainda não terminou.');
    expect(motivoSemTroca(unidade({ status: 'ENVIADO', loteCodigo: 'LOT-000002', loteStatus: 'ENVIADO' }), dados({ status: 'CONCLUIDA' }))).toBe(
      'Já foi enviada ao fornecedor: o estoque dela não muda mais.',
    );
    expect(motivoSemTroca(unidade({ status: 'RESOLVIDO', loteCodigo: 'LOT-000002', loteStatus: 'FINALIZADO' }), dados({ status: 'CONCLUIDA' }))).toBe(
      'Já foi resolvida com o fornecedor: o estoque dela não muda mais.',
    );
    expect(motivoSemTroca(unidade({ status: 'EM_LOTE', loteCodigo: 'LOT-000003', loteStatus: 'FECHADO' }), dados({ status: 'CONCLUIDA' }))).toBe(
      'Está no lote LOT-000003 (Fechado): só dá para trocar enquanto o lote está Aberto.',
    );
  });
});
