import type { Metadata } from 'next';
import Link from 'next/link';
import { ALERTA_ATENCAO, CARTAO, LINK_VOLTAR } from '@/components/estilos';
import { obterDb } from '@/db';
import { lerEnv } from '@/lib/env';
import { exigirPermissao } from '@/modules/auth/servidor';
import { espacoMidiaDaEmpresa, formatarBytes } from '@/modules/acabamento/espaco-midia';
import { lerConfiguracao } from '@/modules/configuracoes/ler';
import { empresasDoUsuario } from '@/modules/empresas/acesso';
import { escopoDe } from '@/modules/empresas/escopo';
import { salvarConfiguracaoMidiaAcao } from './acoes';
import { FormularioConferenciaMidias } from './FormularioConferenciaMidias';

export const metadata: Metadata = { title: 'Conferência e mídias · Gestão de Devoluções' };

/** Spec §6.8: obrigatoriedade do vídeo, prazo de guarda das mídias e armazenamento (este vem do .env, contrato D2). */
export default async function PaginaConferenciaMidias() {
  const gestor = await exigirPermissao('administrar');
  const db = obterDb();
  const config = await lerConfiguracao(db);
  // (extra, E34; R11-c) Quanto as mídias ocupam hoje, por empresa, para o Gestor decidir o prazo de guarda.
  const empresas = await empresasDoUsuario(db, gestor);
  const espacos = await Promise.all(empresas.map(async (e) => ({ empresa: e, espaco: await espacoMidiaDaEmpresa(db, escopoDe(e, gestor)) })));
  // (extra, E35; D20) As fotos das Retiradas do Full somam no total, mas a média é só das devoluções (sem inflar).
  const total = espacos.reduce(
    (s, x) => ({
      bytes: s.bytes + x.espaco.bytes,
      devolucoes: s.devolucoes + x.espaco.devolucoes,
      retiradas: s.retiradas + x.espaco.retiradas,
      bytesRetiradas: s.bytesRetiradas + x.espaco.bytesRetiradas,
    }),
    { bytes: 0, devolucoes: 0, retiradas: 0, bytesRetiradas: 0 },
  );
  const bytesDevolucoes = total.bytes - total.bytesRetiradas;
  const env = lerEnv();
  const noDisco = env.ARMAZENAMENTO === 'disco';
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
      <Link href="/configuracoes" className={`${LINK_VOLTAR} self-start`}>
        ← Configurações
      </Link>
      <h1 className="text-xl font-bold">Conferência e mídias</h1>
      <FormularioConferenciaMidias
        acao={salvarConfiguracaoMidiaAcao}
        videoObrigatorio={config.videoObrigatorio}
        mesesRetencaoMidia={config.mesesRetencaoMidia}
      />
      <section aria-labelledby="titulo-espaco" className={`${CARTAO} flex flex-col gap-2`} data-testid="espaco-midias">
        <h2 id="titulo-espaco" className="text-base font-bold">
          Espaço das fotos e vídeos (extra)
        </h2>
        <p className="text-sm text-texto-2">
          Estimativa do que está guardado hoje. Com o prazo de {config.mesesRetencaoMidia}{' '}
          {config.mesesRetencaoMidia === 1 ? 'mês' : 'meses'}, a rotina diária apaga as mídias das devoluções e das Retiradas do Full (fluxo novo) concluídas há
          mais tempo (as fotos do chat seguem o mesmo prazo; as retiradas: extra).
        </p>
        <p className="text-[15px]">
          Total: <strong>{formatarBytes(total.bytes)}</strong> em {total.devolucoes} {total.devolucoes === 1 ? 'devolução' : 'devoluções'}
          {total.retiradas > 0 ? ` e ${total.retiradas} ${total.retiradas === 1 ? 'Retirada do Full' : 'Retiradas do Full'}` : ''}
          {total.devolucoes > 0 ? ` · média de ${formatarBytes(Math.round(bytesDevolucoes / total.devolucoes))} por devolução` : ''}.
        </p>
        {total.retiradas > 0 && (
          <p className="text-sm text-texto-2">
            Retiradas do Full: {formatarBytes(total.bytesRetiradas)} ({total.retiradas === 1 ? '1 retirada' : `${total.retiradas} retiradas`}).
          </p>
        )}
        {espacos.length > 1 && (
          <ul className="flex flex-col gap-1 text-sm">
            {espacos.map(({ empresa, espaco }) => (
              <li key={empresa.id}>
                {empresa.nome}: {formatarBytes(espaco.bytes)} ({espaco.devolucoes} {espaco.devolucoes === 1 ? 'devolução' : 'devoluções'}
                {espaco.retiradas > 0 ? `, ${espaco.retiradas} ${espaco.retiradas === 1 ? 'retirada' : 'retiradas'}` : ''})
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="titulo-armazenamento" className={`${CARTAO} flex flex-col gap-2`}>
        <h2 id="titulo-armazenamento" className="text-base font-bold">
          Armazenamento
        </h2>
        <p className="text-[15px]">{noDisco ? 'Disco do servidor' : 'S3 (Backblaze B2 ou Cloudflare R2)'}</p>
        <p className="text-xs text-texto-2">Definido no arquivo de configuração do servidor (ARMAZENAMENTO), junto com as credenciais.</p>
        {noDisco && env.NODE_ENV === 'production' && (
          <p className={ALERTA_ATENCAO}>As mídias estão no disco do servidor: use só para teste. Ligue o B2 antes do uso diário.</p>
        )}
      </section>
    </div>
  );
}
