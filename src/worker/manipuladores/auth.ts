import { fetchParaUrlDoBitbrain } from '@/conectores/marketplace/bitbrain/falso';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { conferirContasNoBitbrain } from '@/modules/auth/conferencia-bitbrain';
import { lerEnv } from '@/lib/env';
import type { Manipuladores } from '../tipos';

/** (extra) auth.conferir-bitbrain: de hora em hora. Sem a entrada pelo Bitbrain ligada, não consulta ninguém. */
export const manipuladoresAuth: Manipuladores = {
  'auth.conferir-bitbrain': async (_dados, ctx) => {
    const c = configEntradaBitbrain();
    let r = { conferidos: 0, encerrados: 0, semResposta: 0 };
    if (entradaBitbrainLigada(c) && c.consultaUrl && c.consultaToken) {
      // Mesma regra do fetchDoBitbrain (D3), numa função só.
      const fetchFn = fetchParaUrlDoBitbrain(c.consultaUrl, lerEnv().PERMITIR_FALSOS === '1');
      r = await conferirContasNoBitbrain(ctx.db, { url: c.consultaUrl, token: c.consultaToken, fetchFn, agora: ctx.agora });
    }
    console.log(JSON.stringify({ origem: 'worker', tarefa: 'auth.conferir-bitbrain', ...r }));
  },
};
