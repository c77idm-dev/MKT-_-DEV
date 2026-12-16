import { fetchParaUrlDoBitbrain } from '@/conectores/marketplace/bitbrain/falso';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { conferirContasNoBitbrain, limparPassesUsados } from '@/modules/auth/conferencia-bitbrain';
import { limparSessoesVencidas } from '@/modules/auth/sessoes';
import { lerEnv } from '@/lib/env';
import type { Manipuladores } from '../tipos';

/** (extra) auth.conferir-bitbrain: de hora em hora. Sem a entrada pelo Bitbrain ligada, não faz nada; sem URL/token de consulta, só limpa os passes usados. */
export const manipuladoresAuth: Manipuladores = {
  'auth.conferir-bitbrain': async (_dados, ctx) => {
    const c = configEntradaBitbrain();
    let r = { conferidos: 0, encerrados: 0, semResposta: 0 };
    if (entradaBitbrainLigada(c)) {
      if (c.consultaUrl && c.consultaToken) {
        // Mesma regra do fetchDoBitbrain (D3), numa função só.
        const fetchFn = fetchParaUrlDoBitbrain(c.consultaUrl, lerEnv().PERMITIR_FALSOS === '1');
        r = await conferirContasNoBitbrain(ctx.db, { url: c.consultaUrl, token: c.consultaToken, fetchFn, agora: ctx.agora });
      }
      // Com a entrada ligada, a limpeza dos passes usados não depende de URL/token de consulta.
      await limparPassesUsados(ctx.db, ctx.agora);
    }
    // (segurança, B6) Sessões vencidas somem toda hora, com ou sem entrada pelo Bitbrain (vale para o login por senha também).
    const sessoesVencidas = await limparSessoesVencidas(ctx.db, ctx.agora);
    console.log(JSON.stringify({ origem: 'worker', tarefa: 'auth.conferir-bitbrain', ...r, sessoesVencidas }));
  },
};
