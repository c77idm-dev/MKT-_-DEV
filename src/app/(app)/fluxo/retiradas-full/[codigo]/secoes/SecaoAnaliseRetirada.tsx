import { FormularioDecisaoRetirada } from '@/components/analise/FormularioDecisaoRetirada';
import { GaleriaAnalise, Miniatura } from '@/components/analise/GaleriaAnalise';
import { Selo } from '@/components/Selo';
import { MotivoDoItemRetirada } from '@/components/retiradas/MotivoDoItemRetirada';
import { CARTAO } from '@/components/estilos';
import { obterDb } from '@/db';
import { formatarDataHora } from '@/lib/formatar';
import { detalheDaAnaliseRetirada, type DetalheAnaliseRetirada, type ItemAnaliseRetirada } from '@/modules/analise/consultas-retiradas';
import { ROTULO_RESUMO_DECISAO, type ResumoDecisao } from '@/modules/analise/dominio';
import { pode } from '@/modules/auth/permissoes';
import { usuarioAtual } from '@/modules/auth/servidor';
import { ROTULO_DESTINO, ROTULO_MOTIVO } from '@/modules/devolucoes/dominio';
import type { TomSelo } from '@/modules/devolucoes/selos';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { ROTULO_SITUACAO_PROCESSAMENTO } from '@/modules/midia/dominio';
import { FLUXO_RETIRADA_E35 } from '@/modules/retiradas/dominio';
import { motivosDosItensDaRetirada, type MotivoDoItem } from '@/modules/retiradas/motivo-do-pedido';
import { confirmarDecisaoRetiradaAcao, decidirRetiradaAcao, pedirCorrecaoRetiradaAcao } from '../../../analise/acoes-retirada';

/**
 * (extra, E35) A análise do Gestor da retirada do fluxo 2, no detalhe da retirada e no painel de `/fluxo/analise?codigo=RF-…`
 * (plano §5 e §9.2): a foto da etiqueta, as 12 fotos e (extra, 11/12) o Vídeo de Prova de cada item, (extra, 14/12) o "Motivo do cliente" do item com o pedido da etiqueta amarela, "Sem defeito", a decisão por item ("Todos para o Estoque
 * Bom/Problema", "Ajustar por item", observação), "Pedir correção" e "Manter a decisão". Botões só para `analisar_devolucoes`;
 * o Fiscal vê sem botões. Só aparece depois do primeiro envio ao Gestor.
 */
export type PropsSecaoAnaliseRetirada = { retiradaId: string; codigo: string };

const TOM_DA_DECISAO: Record<ResumoDecisao, TomSelo> = { BOM: 'bom', PROBLEMA: 'erro', MISTA: 'atencao' };

/** (extra, 11/12) O Vídeo de Prova do item: o player quando pronto; senão, a situação (ou "Sem vídeo"). */
function VideoDoItem({ i }: { i: ItemAnaliseRetirada }) {
  const v = i.video;
  return (
    <div className="flex flex-col gap-1.5" data-testid={`video-analise-${i.id}`}>
      <h4 className="text-[13px] font-semibold">{v.rotulo}</h4>
      {v.url ? (
        <video controls preload="metadata" src={v.url} aria-label={`${v.rotulo} do ${i.rotulo}`} className="aspect-video w-full rounded-lg bg-black sm:max-w-md" />
      ) : (
        <p className="rounded-lg border border-dashed border-borda-forte bg-fundo px-3 py-2 text-[13px] text-texto-2">
          {v.situacao ? ROTULO_SITUACAO_PROCESSAMENTO[v.situacao] : 'Sem vídeo'}
        </p>
      )}
    </div>
  );
}

function Item({ i, motivo }: { i: ItemAnaliseRetirada; motivo?: MotivoDoItem }) {
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-borda p-2.5" data-testid={`item-analise-${i.id}`}>
      <div className="flex flex-col gap-0.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold [overflow-wrap:anywhere]">{i.rotulo}</h3>
          {i.destino ? (
            <Selo texto={`${ROTULO_DESTINO[i.destino]}${i.motivo ? ` · ${ROTULO_MOTIVO[i.motivo]}` : ''}`} tom={i.destino === 'BOM' ? 'bom' : 'erro'} />
          ) : null}
        </div>
        <span className="[overflow-wrap:anywhere]">
          {i.descricao}
          {i.semCadastro ? ' (sem cadastro)' : ''}
        </span>
        <span className="text-xs text-texto-2 [overflow-wrap:anywhere]">
          EAN <span className="font-mono">{i.eanLido ?? '—'}</span> · Quantidade <span className="font-semibold">{i.quantidade}</span>
        </span>
        {i.semDefeito && (
          <span className="w-fit">
            <Selo texto="Sem defeito" tom="neutro" />
          </span>
        )}
        {i.observacao && <span className="text-[13px] [overflow-wrap:anywhere]">Obs. do Operador: {i.observacao}</span>}
        {/* (extra, 14/12) O pedido da etiqueta amarela que o Operador informou. */}
        {motivo && (
          <span className="text-[13px] [overflow-wrap:anywhere]">
            Pedido da etiqueta amarela: <span className="font-mono font-semibold">{motivo.pedido}</span>
          </span>
        )}
      </div>
      {/* (extra, 14/12) O que o cliente reclamou (a reclamação do pedido), como na conferência. */}
      {motivo && <MotivoDoItemRetirada motivo={motivo} idItem={`analise-${i.id}`} />}
      <GaleriaAnalise fotos={i.fotos} guardado={null} rotulo={`Fotos do ${i.rotulo}`} exigidas={i.fotosExigidas} />
      <VideoDoItem i={i} />
    </li>
  );
}

export async function SecaoAnaliseRetirada({ retiradaId }: PropsSecaoAnaliseRetirada) {
  const usuario = await usuarioAtual();
  if (!usuario) return null;
  let d: DetalheAnaliseRetirada;
  let motivos: Record<string, MotivoDoItem>;
  try {
    d = await detalheDaAnaliseRetirada(obterDb(), usuario, retiradaId);
    motivos = d.fluxoVersao === FLUXO_RETIRADA_E35 ? await motivosDosItensDaRetirada(obterDb(), usuario, retiradaId) : {};
  } catch (erro) {
    if (erro instanceof ErroEmpresa) return null;
    throw erro;
  }
  // Só o fluxo novo tem análise; e só depois do primeiro envio.
  if (d.fluxoVersao !== FLUXO_RETIRADA_E35 || (!d.enviadaAnaliseEm && !d.analisadaEm)) return null;
  const emAnalise = d.situacao === 'AGUARDANDO_ANALISE';
  const decidivel = emAnalise || d.situacao === 'AGUARDANDO_GUARDAR';
  const podeDecidir = decidivel && pode(usuario.perfil, 'analisar_devolucoes');
  const editada = d.situacao === 'AGUARDANDO_GUARDAR' && d.editadaAposDecisaoEm !== null;
  const unidades = d.itens.reduce((n, i) => n + i.quantidade, 0);

  return (
    <section aria-labelledby={`titulo-analise-${d.id}`} className={`${CARTAO} flex min-w-0 flex-col gap-4`} data-testid="secao-analise-retirada">
      <div className="flex flex-col gap-1">
        <h2 id={`titulo-analise-${d.id}`} className="text-base font-bold">
          Análise do Gestor (extra)
        </h2>
        <p className="text-[13px] text-texto-2 [overflow-wrap:anywhere]">
          Retirada do Full · etiqueta <span className="font-mono">{d.codigoEtiqueta}</span>
          {` · recebida${d.recebidaPorNome ? ` por ${d.recebidaPorNome}` : ''} em ${formatarDataHora(d.recebidaEm)}`}
          {d.enviadaAnaliseEm ? ` · enviada${d.enviadaPorNome ? ` por ${d.enviadaPorNome}` : ''} em ${formatarDataHora(d.enviadaAnaliseEm)}` : ''}
          {` · ${d.itens.length} ${d.itens.length === 1 ? 'item' : 'itens'}, ${unidades} un.`}
        </p>
      </div>

      {d.analisadaEm && d.decisao && (
        <div className="flex flex-col gap-1 rounded-lg bg-fundo p-3" data-testid="decisao-atual">
          <span className="text-[13px] text-texto-2">{d.situacao === 'AGUARDANDO_GUARDAR' ? 'Decisão (aguardando o Operador guardar)' : 'Decisão'}</span>
          <span className="flex flex-wrap items-center gap-2">
            <Selo texto={d.decisao === 'MISTA' ? ROTULO_RESUMO_DECISAO.MISTA : ROTULO_DESTINO[d.decisao]} tom={TOM_DA_DECISAO[d.decisao]} />
            {editada && <Selo texto="Fotos refeitas pelo Operador" tom="atencao" />}
          </span>
          <span className="text-[13px] text-texto-2 [overflow-wrap:anywhere]">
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
      {d.correcaoPedidaMotivo && d.situacao === 'ABERTA' && (
        <p className="rounded-lg bg-atencao-suave px-3 py-2 text-sm font-medium text-atencao [overflow-wrap:anywhere]">
          Correção pedida ao Operador: {d.correcaoPedidaMotivo}
        </p>
      )}

      <div className="flex flex-col gap-1.5">
        <h3 className="text-[13px] font-semibold">Etiqueta da retirada</h3>
        <div className="w-1/2 sm:w-1/3">
          <Miniatura foto={d.etiqueta} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-[13px] font-semibold">Itens e fotos</h3>
        <ol className="flex flex-col gap-3">
          {d.itens.map((i) => (
            <Item key={i.id} i={i} motivo={motivos[i.id]} />
          ))}
        </ol>
      </div>

      {d.guardado && (
        <div className="flex flex-col gap-1.5">
          <h3 className="text-[13px] font-semibold">Guardado no estoque</h3>
          <div className="w-1/2 sm:w-1/3">
            <Miniatura foto={d.guardado} />
          </div>
        </div>
      )}

      {podeDecidir && (
        <FormularioDecisaoRetirada
          // (revisão da integração) Trocar de RF na fila (?codigo=) não remonta a página: a chave zera a observação e o aviso.
          key={d.id}
          retiradaId={d.id}
          dadosVersao={d.dadosVersao}
          emAnalise={emAnalise}
          editada={editada}
          observacao={d.analiseObservacao}
          itens={d.itens.map((i) => ({
            id: i.id,
            rotulo: i.rotulo,
            descricao: i.descricao,
            quantidade: i.quantidade,
            destino: i.destino,
            motivo: i.motivo,
            fotos: i.fotos.map((f) => ({ tipo: f.tipo, rotulo: f.rotulo })),
          }))}
          acoes={{ decidir: decidirRetiradaAcao, confirmar: confirmarDecisaoRetiradaAcao, pedirCorrecao: pedirCorrecaoRetiradaAcao }}
        />
      )}
      {decidivel && !podeDecidir && pode(usuario.perfil, 'acompanhar') && <p className="text-xs text-texto-2">Só o Gestor decide o estoque.</p>}
    </section>
  );
}
