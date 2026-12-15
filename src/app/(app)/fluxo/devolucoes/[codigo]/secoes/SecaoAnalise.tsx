import { FormularioDecisao } from '@/components/analise/FormularioDecisao';
import { GaleriaAnalise } from '@/components/analise/GaleriaAnalise';
import { BotaoDossie } from '@/components/dossie/BotaoDossie';
import { Selo } from '@/components/Selo';
import { CARTAO } from '@/components/estilos';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { rotuloDoCodigoLido, tipoDaLeitura } from '@/modules/catalogo/leitura-codigo';
import { detalheDaAnalise, type DetalheAnalise } from '@/modules/analise/consultas';
import type { ResumoDecisao } from '@/modules/analise/dominio';
import { pode } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { ROTULO_CANAL, ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { podeGerarDossie } from '@/modules/dossie/dominio';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { confirmarDecisaoAcao, decidirAcao, pedirCorrecaoAcao } from '../../../analise/acoes';

/** (extra, E34) A análise do Gestor no detalhe e na fila `/fluxo/analise`: as 12 fotos, o que o Operador informou e a decisão. */
export type PropsSecaoAnalise = {
  devolucaoId: string;
  codigo: string;
  /** (extra) Botão do dossiê: só no painel de `/fluxo/analise`. No detalhe da devolução quem mostra é a SecaoConferencia (um só). */
  comDossie?: boolean;
};

const TOM_DA_DECISAO: Record<ResumoDecisao, TomSelo> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao' };

function Dados({ d }: { d: DetalheAnalise }) {
  return (
    <ol className="flex flex-col gap-2">
      {d.unidades.map((u) => (
        <li key={u.id} className="flex flex-col gap-0.5 rounded-lg border border-borda p-2.5 text-sm">
          <span className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold">
              Unidade {u.unidade} · <span className="break-all font-mono text-[13px]">{u.sku}</span>
            </span>
            {u.ausente ? (
              <Selo texto="Ausente" tom="neutro" />
            ) : u.destino ? (
              <Selo texto={`${ROTULO_DESTINO[u.destino]}${u.motivo ? ` · ${ROTULO_MOTIVO[u.motivo]}` : ''}`} tom={u.destino === 'BOM' ? 'bom' : 'erro'} />
            ) : null}
          </span>
          <span className="[overflow-wrap:anywhere]">{u.descricao ?? 'SKU fora do cadastro de produtos'}</span>
          <span className="text-xs text-texto-2 [overflow-wrap:anywhere]">
            {rotuloDoCodigoLido(tipoDaLeitura({ eanLido: u.eanLido, codigoLidoTipo: u.codigoLidoTipo }))} <span className="font-mono">{u.eanLido ?? '—'}</span>
            {u.eanEsperado ? (
              <>
                {' '}
                (esperado <span className="font-mono">{u.eanEsperado}</span>)
              </>
            ) : null}
            {' · '}S/N <span className="font-mono">{u.serial ?? '—'}</span>
            {u.loteFabricacao ? ` · Lote ${u.loteFabricacao}` : ''}
            {u.validade ? ` · Validade ${u.validade}` : ''}
          </span>
          {u.observacao && <span className="text-[13px]">Obs. do Operador: {u.observacao}</span>}
        </li>
      ))}
    </ol>
  );
}

export async function SecaoAnalise({ devolucaoId, codigo, comDossie = false }: PropsSecaoAnalise) {
  const usuario = await usuarioAtual();
  if (!usuario) return null;
  let d: DetalheAnalise;
  try {
    d = await detalheDaAnalise(obterDb(), usuario, devolucaoId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  // Só o fluxo novo tem análise; e só depois do primeiro envio.
  if (d.fluxoVersao !== 2 || (!d.enviadaAnaliseEm && !d.analisadaEm)) return null;
  const emAnalise = d.status === 'AGUARDANDO_ANALISE';
  const decidivel = emAnalise || d.status === 'AGUARDANDO_GUARDAR';
  const podeDecidir = decidivel && pode(usuario.perfil, 'analisar_devolucoes');
  const editada = d.status === 'AGUARDANDO_GUARDAR' && d.editadaAposDecisaoEm !== null;

  return (
    <section aria-labelledby={`titulo-analise-${d.id}`} className={`${CARTAO} flex flex-col gap-4`} data-testid="secao-analise">
      <div className="flex flex-col gap-1">
        <h2 id={`titulo-analise-${d.id}`} className="text-base font-bold">
          Análise do Gestor (extra)
        </h2>
        <p className="text-[13px] text-texto-2">
          {d.canal ? ROTULO_CANAL[d.canal] : 'Canal a identificar'}
          {d.recebidaEm ? ` · recebido${d.recebidaPorNome ? ` por ${d.recebidaPorNome}` : ''} em ${formatarDataHora(d.recebidaEm)}` : ''}
          {d.enviadaAnaliseEm ? ` · enviado${d.enviadaPorNome ? ` por ${d.enviadaPorNome}` : ''} em ${formatarDataHora(d.enviadaAnaliseEm)}` : ''}
          {` · ${d.unidades.length} un.`}
        </p>
      </div>

      {d.analisadaEm && d.decisao && (
        <div className="flex flex-col gap-1 rounded-lg bg-fundo p-3" data-testid="decisao-atual">
          <span className="text-[13px] text-texto-2">{d.status === 'AGUARDANDO_GUARDAR' ? 'Decisão (aguardando o Operador guardar)' : 'Decisão'}</span>
          <span className="flex flex-wrap items-center gap-2">
            <Selo texto={d.decisao === 'MISTA' ? 'Mista' : ROTULO_DESTINO[d.decisao]} tom={TOM_DA_DECISAO[d.decisao]} />
            {editada && <Selo texto="Editada pelo Operador" tom="atencao" />}
          </span>
          <span className="text-[13px] text-texto-2">
            Decidido{d.analisadaPorNome ? ` por ${d.analisadaPorNome}` : ''} em {formatarDataHora(d.analisadaEm)}
            {d.analiseObservacao ? `. Obs.: "${d.analiseObservacao}"` : ''}
          </span>
          {d.guardadaEm && (
            <span className="text-[13px] text-texto-2">
              Guardado{d.guardadaPorNome ? ` por ${d.guardadaPorNome}` : ''} em {formatarDataHora(d.guardadaEm)}
            </span>
          )}
        </div>
      )}
      {d.correcaoPedidaMotivo && d.status === 'EM_CONFERENCIA' && (
        <p className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao">Correção pedida ao Operador: {d.correcaoPedidaMotivo}</p>
      )}

      {/* (extra) Dossiê de provas em PDF para o Gestor, a partir do envio (a conferência só fecha no "Guardei"). */}
      {/* conferidaEm: null porque DetalheAnalise não traz o campo; aqui vale só a regra do envio (fluxo v2). */}
      {comDossie && podeGerarDossie({ status: d.status, conferidaEm: null, enviadaAnaliseEm: d.enviadaAnaliseEm }) && <BotaoDossie codigo={codigo} />}

      <GaleriaAnalise fotos={d.fotos} guardado={d.guardado} />
      <div className="flex flex-col gap-2">
        <h3 className="text-[13px] font-semibold">O que o Operador informou</h3>
        <Dados d={d} />
      </div>

      {podeDecidir && (
        <FormularioDecisao
          devolucaoId={d.id}
          dadosVersao={d.dadosVersao}
          emAnalise={emAnalise}
          editada={editada}
          observacao={d.analiseObservacao}
          unidades={d.unidades}
          fotos={d.fotos.map((f) => ({ tipo: f.tipo, rotulo: f.rotulo }))}
          acoes={{ decidir: decidirAcao, confirmar: confirmarDecisaoAcao, pedirCorrecao: pedirCorrecaoAcao }}
        />
      )}
      {decidivel && !podeDecidir && pode(usuario.perfil, 'acompanhar') && <p className="text-xs text-texto-2">Só o Gestor decide o estoque.</p>}
    </section>
  );
}

