'use client';

import { useActionState } from 'react';
import { entrarEmergencia, type EstadoEmergencia } from './acoes';

const ESTADO_INICIAL: EstadoEmergencia = { erro: null };

/** (extra, fase 2) O formulário da entrada de emergência: e-mail, senha e "Entrar" (sem lembrar de mim nem emblema do Bitbrain). */
export function FormularioEmergencia() {
  const [estado, acao, pendente] = useActionState(entrarEmergencia, ESTADO_INICIAL);
  return (
    <form action={acao} className="flex flex-1 flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="email" className="text-[13px] font-semibold text-texto-2">
          E-mail
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          autoCapitalize="none"
          enterKeyHint="next"
          required
          className="h-11 w-full rounded-lg border border-borda-campo bg-superficie px-3 text-[15px]"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="senha" className="text-[13px] font-semibold text-texto-2">
          Senha
        </label>
        <input
          id="senha"
          name="senha"
          type="password"
          autoComplete="current-password"
          enterKeyHint="go"
          required
          className="h-11 w-full rounded-lg border border-borda-campo bg-superficie px-3 text-[15px]"
        />
      </div>
      {estado.erro && (
        <p role="alert" className="rounded-lg bg-erro-suave px-3 py-2 text-sm font-medium text-erro">
          {estado.erro}
        </p>
      )}
      <div aria-hidden className="flex-1 md:hidden" />
      <button
        type="submit"
        disabled={pendente}
        className="h-12 w-full rounded-full bg-acao text-[15px] font-semibold text-sobre-acao hover:bg-acao-forte disabled:opacity-60"
      >
        {pendente ? 'Entrando…' : 'Entrar'}
      </button>
    </form>
  );
}
