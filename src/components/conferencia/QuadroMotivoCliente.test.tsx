// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { QuadroMotivoCliente, SEM_MOTIVO } from './QuadroMotivoCliente';

afterEach(cleanup);

const quadro = () => screen.getByRole('region', { name: 'Motivo do cliente' });

describe('QuadroMotivoCliente (extra, 11/12)', () => {
  it('sem nada: "O cliente não informou o motivo."', () => {
    render(<QuadroMotivoCliente motivo={{ motivoReclamacao: null, motivoAnotado: null, mensagens: [], chatPosVenda: [] }} />);
    expect(quadro().textContent).toContain(SEM_MOTIVO);
    expect(within(quadro()).queryByText(/O que o cliente disse/)).toBeNull();
    expect(within(quadro()).queryByText(/Chat do pós-venda/)).toBeNull();
  });

  it('o motivo do ML, o anotado e as mensagens curtas já abertas, com quem escreveu e a data curta', () => {
    render(
      <QuadroMotivoCliente
        motivo={{
          motivoReclamacao: 'O produto tem defeito',
          motivoAnotado: 'Tela trincada',
          mensagens: [{ texto: 'Não liga.', enviadaEm: '2026-11-17T13:05:00.000Z', papel: 'comprador' }],
          chatPosVenda: [],
        }}
      />,
    );
    expect(quadro().textContent).toContain('O produto tem defeito');
    expect(quadro().textContent).toContain('Anotado na devolução: Tela trincada');
    expect(quadro().textContent).not.toContain(SEM_MOTIVO);
    const detalhes = quadro().querySelector('details');
    expect(detalhes?.open).toBe(true);
    expect(quadro().textContent).toContain('O que o cliente disse (1 mensagem)');
    expect(within(quadro()).getByRole('list', { name: 'Mensagens do cliente na reclamação do ML' }).textContent).toContain('Cliente17/11Não liga.');
  });

  it('mensagens longas: recolhidas', () => {
    const mensagens = [1, 2, 3].map((i) => ({ texto: `Mensagem ${i}`, enviadaEm: null }));
    render(<QuadroMotivoCliente motivo={{ motivoReclamacao: 'Defeito', motivoAnotado: null, mensagens, chatPosVenda: [] }} />);
    expect(quadro().querySelector('details')?.open).toBe(false);
    expect(quadro().textContent).toContain('O que o cliente disse (3 mensagens)');
  });

  it('(extra, 14/12) caso real: só a mediação do ML escreveu; o texto dela aparece, com "Mediação do ML"', () => {
    const queixa = 'Olá! O comprador informou que a máquina do kit não funciona. Vamos analisar o caso.';
    render(
      <QuadroMotivoCliente
        motivo={{ motivoReclamacao: 'Chegou bem', motivoAnotado: null, mensagens: [{ texto: queixa, enviadaEm: '2026-12-01T12:00:00.000Z', papel: 'mediador' }], chatPosVenda: [] }}
      />,
    );
    expect(quadro().textContent).toContain('O que o cliente e a mediação do ML disseram (1 mensagem)');
    const lista = within(quadro()).getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
    expect(within(lista).getByText('Mediação do ML')).toBeTruthy();
    expect(lista.textContent).toContain(queixa);
  });

  it('(extra, 15/12) o negrito da mediação (**assim**) aparece em negrito, sem os asteriscos', () => {
    const texto = 'Olá! **O comprador informou** que a máquina **não funciona**. Sobrou ** um.';
    render(
      <QuadroMotivoCliente
        motivo={{ motivoReclamacao: null, motivoAnotado: null, mensagens: [{ texto, enviadaEm: null, papel: 'mediador' }], chatPosVenda: [] }}
      />,
    );
    const lista = within(quadro()).getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
    expect(lista.textContent).not.toContain('*');
    expect(lista.textContent).toContain('Olá! O comprador informou que a máquina não funciona. Sobrou  um.');
    expect([...lista.querySelectorAll('strong')].map((s) => s.textContent)).toEqual(['O comprador informou', 'não funciona']);
  });

  it('(extra, 15/12) texto com < e > continua texto (sem HTML)', () => {
    render(
      <QuadroMotivoCliente
        motivo={{ motivoReclamacao: null, motivoAnotado: null, mensagens: [{ texto: '**<b>oi</b>**', enviadaEm: null, papel: 'mediador' }], chatPosVenda: [] }}
      />,
    );
    const lista = within(quadro()).getByRole('list', { name: 'Mensagens do cliente e da mediação na reclamação do ML' });
    expect(lista.querySelector('b')).toBeNull();
    expect(lista.querySelector('strong')?.textContent).toBe('<b>oi</b>');
  });

  it('(extra, 14/12) o chat do pós-venda em grupo separado, só com o cliente', () => {
    render(
      <QuadroMotivoCliente
        motivo={{ motivoReclamacao: null, motivoAnotado: null, mensagens: [], chatPosVenda: [{ texto: 'A máquina não liga.', enviadaEm: null, papel: 'comprador' }] }}
      />,
    );
    expect(quadro().textContent).not.toContain(SEM_MOTIVO);
    expect(quadro().textContent).toContain('Chat do pós-venda (1 mensagem)');
    const lista = within(quadro()).getByRole('list', { name: 'Mensagens do cliente no chat do pós-venda' });
    expect(lista.textContent).toBe('ClienteA máquina não liga.');
  });

  it('(extra, 14/12) com as mensagens da reclamação, o chat vem recolhido', () => {
    render(
      <QuadroMotivoCliente
        motivo={{
          motivoReclamacao: 'Defeito',
          motivoAnotado: null,
          mensagens: [{ texto: 'Não liga.', enviadaEm: null, papel: 'comprador' }],
          chatPosVenda: [{ texto: 'A máquina não liga.', enviadaEm: null, papel: 'comprador' }],
        }}
      />,
    );
    const [reclamacao, chat] = Array.from(quadro().querySelectorAll('details'));
    expect(reclamacao.open).toBe(true);
    expect(chat.open).toBe(false);
  });
});
