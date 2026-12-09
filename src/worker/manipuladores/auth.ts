import { fetchBitbrainFalso } from '@/conectores/marketplace/bitbrain/falso';
import { configEntradaBitbrain, entradaBitbrainLigada } from '@/modules/auth/config-bitbrain';
import { conferirContasNoBitbrain } from '@/modules/auth/conferencia-bitbrain';
import { lerEnv, URL_BITBRAIN_FALSO } from '@/lib/env';
import type { Manipuladores } from '../tipos';

/** (extra) auth.conferir-bitbrain: de hora em hora. Sem a entrada pelo Bitbrain ligada, não consulta ninguém. */
export const manipuladoresAuth: Manipuladores = {
  'auth.conferir-bitbrain': async (_dados, ctx) => {
    const c = configEntradaBitbrain();
    let r = { conferidos: 0, encerrados: 0, semResposta: 0 };
    if (entradaBitbrainLigada(c) && c.consultaUrl && c.consultaToken) {
      // Mesma regra do fetchDoBitbrain (D3): o falso só com a URL de testes E PERMITIR_FALSOS=1.
      const falso = c.consultaUrl === URL_BITBRAIN_FALSO && lerEnv().PERMITIR_FALSOS === '1';
      r = await conferirContasNoBitbrain(ctx.db, { url: c.consultaUrl, token: c.consultaToken, fetchFn: falso ? fetchBitbrainFalso : fetch, agora: ctx.agora });
    }
    console.log(JSON.stringify({ origem: 'worker', tarefa: 'auth.conferir-bitbrain', ...r }));
  },
};
