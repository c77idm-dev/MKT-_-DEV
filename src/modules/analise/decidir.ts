import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import type { Db, DbOuTx } from '@/db/client';
import { devolucoes, evidencias, itensDevolucao } from '@/db/schema';
import { ehUuid } from '@/lib/uuid';
import { devolucaoVisivel } from '@/modules/apagadas/filtro';
import { pode } from '@/modules/auth/permissoes';
import type { UsuarioSessao } from '@/modules/auth/usuarios';
import { FLUXO_E34, type DestinoItem, type MotivoItem, type StatusDevolucao } from '@/modules/devolucoes/dominio';
import { ErroDevolucao } from '@/modules/devolucoes/erros';
import { travandoComEsperaCurta } from '@/modules/devolucoes/espera-da-linha';
import { exigirTransicao } from '@/modules/devolucoes/transicoes';
import { exigirAcessoDevolucao } from '@/modules/empresas/acesso';
import { ErroEmpresa } from '@/modules/empresas/tipos';
import { registrarEvento } from '@/modules/historico/eventos';
import { armazenamentoDoProvedor } from '@/modules/midia/armazenamento';
import { ehFotoDoPacoteV2, FOTOS_DO_PACOTE_V2, ROTULO_EVIDENCIA, type FotoDoPacoteV2 } from '@/modules/midia/dominio';
import { apagarTemporario } from '@/modules/midia/temporarios';
import {
  destinosFinais,
  fotosExigidasNaAnalise,
  LIMITE_MOTIVO_CORRECAO,
  MENSAGEM_DADOS_MUDARAM,
  MINIMO_MOTIVO_CORRECAO,
  validarDecisao,
  type EntradaDecisao,
} from './dominio';

export { validarDecisao, type EntradaDecisao } from './dominio';

/**
 * (extra, E34) Ações do Gestor na análise (contrato §8.3, R4, R9-1). Toda ação:
 * - exige `analisar_devolucoes` e o acesso à empresa da devolução (fora dele: "não encontrada");
 * - trava a devolução com espera curta (`travandoComEsperaCurta`: o job do ML pode estar com a linha) e revalida tudo dentro;
 * - nunca chama o ML (a resposta sai no "Guardei" do Operador).
 */

function exigirAnalista(usuario: UsuarioSessao): void {
  if (!pode(usuario.perfil, 'analisar_devolucoes')) throw new ErroDevolucao('Só o Gestor decide a análise.');
}

async function exigirAcesso(db: DbOuTx, usuario: UsuarioSessao, devolucaoId: string): Promise<void> {
  if (!ehUuid(devolucaoId)) throw new ErroDevolucao('Devolução não encontrada.');
  try {
    await exigirAcessoDevolucao(db, usuario, devolucaoId);
  } catch (erro) {
    if (erro instanceof ErroEmpresa) throw new ErroDevolucao(erro.message);
    throw erro;
  }
}

async function travar(tx: DbOuTx, devolucaoId: string) {
  const [d] = await travandoComEsperaCurta(tx, () =>
    tx
      .select({
        id: devolucoes.id,
        status: devolucoes.status,
        fluxoVersao: devolucoes.fluxoVersao,
        dadosVersao: devolucoes.dadosVersao,
        decisaoVersao: devolucoes.decisaoVersao,
        analiseObservacao: devolucoes.analiseObservacao,
        editadaAposDecisaoEm: devolucoes.editadaAposDecisaoEm,
      })
      .from(devolucoes)
      .where(and(eq(devolucoes.id, devolucaoId), devolucaoVisivel))
      .for('update'),
  );
  if (!d) throw new ErroDevolucao('Devolução não encontrada.');
  if (d.fluxoVersao !== FLUXO_E34) throw new ErroDevolucao('Esta devolução é do fluxo antigo: o Operador decide o estoque na conferência.');
  return d;
}

/** As unidades travadas, com o "Ausente" do Operador (na v2: motivo AUSENTE com destino nulo, R9-5). */
async function unidadesTravadas(tx: DbOuTx, devolucaoId: string) {
  const linhas = await tx
    .select({ id: itensDevolucao.id, unidade: itensDevolucao.unidade, destino: itensDevolucao.destino, motivo: itensDevolucao.motivo })
    .from(itensDevolucao)
    .where(eq(itensDevolucao.devolucaoId, devolucaoId))
    .orderBy(asc(itensDevolucao.unidade))
    .for('update');
  return linhas.map((l) => ({ ...l, ausente: l.motivo === 'AUSENTE' && l.destino === null }));
}

/**
 * R4: o Gestor só decide com as fotos do pacote prontas (as exigidas e as que existirem). Devolve o SHA-256 final de cada
 * foto vista, para o evento: a decisão fica ligada às imagens exatas.
 */
async function fotosVistas(tx: DbOuTx, devolucaoId: string, todasAusentes: boolean): Promise<Partial<Record<FotoDoPacoteV2, string>>> {
  const fotos = await tx
    .select({ tipo: evidencias.tipo, situacao: evidencias.situacaoProcessamento, sha256Final: evidencias.sha256Final })
    .from(evidencias)
    .where(
      and(
        eq(evidencias.devolucaoId, devolucaoId),
        isNull(evidencias.itemId),
        inArray(evidencias.tipo, [...FOTOS_DO_PACOTE_V2]),
        ne(evidencias.situacaoProcessamento, 'APAGADA'),
      ),
    );
  const hashes: Partial<Record<FotoDoPacoteV2, string>> = {};
  const faltam: string[] = [];
  for (const f of fotos) {
    if (!ehFotoDoPacoteV2(f.tipo)) continue;
    if (f.situacao !== 'PRONTA' || !f.sha256Final) faltam.push(ROTULO_EVIDENCIA[f.tipo]);
    else hashes[f.tipo] = f.sha256Final;
  }
  for (const tipo of fotosExigidasNaAnalise({ todasAusentes })) {
    if (!fotos.some((f) => f.tipo === tipo)) faltam.push(ROTULO_EVIDENCIA[tipo]);
  }
  if (faltam.length > 0) {
    throw new ErroDevolucao(`Ainda há fotos que não estão prontas (${faltam.join(', ')}). Aguarde o processamento ou peça a correção ao Operador.`);
  }
  return hashes;
}

type Retrato = { unidades: { unidade: number; destino: DestinoItem | null; motivo: MotivoItem | null }[]; observacao: string | null };

function limparObservacao(texto: string | null): string | null {
  const t = texto?.trim() ?? '';
  return t === '' ? null : t;
}

/**
 * Decide (Aguardando análise → Aguardando guardar) ou muda a decisão (em Aguardando guardar, até o Operador guardar).
 * `dadosVersao` é a versão que o Gestor viu: se o Operador editou depois, recusa. Zera o "editada depois da decisão".
 */
export async function decidirAnalise(
  db: Db,
  e: EntradaDecisao,
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<{ decisaoVersao: number; alterada: boolean }> {
  exigirAnalista(usuario);
  await exigirAcesso(db, usuario, e.devolucaoId);
  const entrada: EntradaDecisao = { ...e, observacao: limparObservacao(e.observacao) };
  return db.transaction(async (tx) => {
    const d = await travar(tx, entrada.devolucaoId);
    const de: StatusDevolucao = d.status;
    if (de !== 'AGUARDANDO_ANALISE' && de !== 'AGUARDANDO_GUARDAR') {
      throw new ErroDevolucao(de === 'AGUARDANDO_NF' ? 'O Operador já guardou esta devolução. Para mudar o estoque, use Corrigir.' : 'Esta devolução não está aguardando a análise.');
    }
    if (entrada.dadosVersao !== d.dadosVersao) throw new ErroDevolucao(MENSAGEM_DADOS_MUDARAM);
    const unidades = await unidadesTravadas(tx, d.id);
    const { erros } = validarDecisao(entrada, unidades);
    if (erros.length > 0) throw new ErroDevolucao(erros.join(' '));
    const todasAusentes = unidades.every((u) => u.ausente);
    const fotos = await fotosVistas(tx, d.id, todasAusentes);

    const antes: Retrato = { unidades: unidades.map((u) => ({ unidade: u.unidade, destino: u.destino, motivo: u.motivo })), observacao: d.analiseObservacao };
    const finais = destinosFinais(entrada, unidades);
    for (const u of unidades) {
      const f = finais.get(u.id);
      if (!f) continue;
      // Filho sempre pelo par (id, devolução): R4.
      await tx
        .update(itensDevolucao)
        .set({ destino: f.destino, motivo: f.motivo })
        .where(and(eq(itensDevolucao.id, u.id), eq(itensDevolucao.devolucaoId, d.id)));
    }
    const alterada = de === 'AGUARDANDO_GUARDAR';
    if (!alterada) exigirTransicao({ de, para: 'AGUARDANDO_GUARDAR', ator: usuario.perfil });
    const decisaoVersao = d.decisaoVersao + 1;
    await tx
      .update(devolucoes)
      .set({
        status: 'AGUARDANDO_GUARDAR',
        decisaoVersao,
        analisadaEm: agora,
        analisadaPor: usuario.id,
        analiseObservacao: entrada.observacao,
        editadaAposDecisaoEm: null,
        atualizadaEm: agora,
      })
      .where(eq(devolucoes.id, d.id));
    const depois: Retrato = {
      unidades: unidades.map((u) => ({ unidade: u.unidade, destino: finais.get(u.id)?.destino ?? null, motivo: finais.get(u.id)?.motivo ?? u.motivo })),
      observacao: entrada.observacao,
    };
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: d.id,
      acao: alterada ? 'analise_decisao_alterada' : 'analise_decidida',
      ...(alterada ? {} : { de, para: 'AGUARDANDO_GUARDAR' }),
      usuarioId: usuario.id,
      em: agora,
      dados: alterada
        ? { antes, depois, observacao: entrada.observacao, dadosVersao: d.dadosVersao, decisaoVersao, fotos }
        : { geral: entrada.geral, porUnidade: depois.unidades, observacao: entrada.observacao, dadosVersao: d.dadosVersao, decisaoVersao, fotos },
    });
    return { decisaoVersao, alterada };
  });
}

/**
 * "Manter a decisão" no Revisar: o Operador editou depois da decisão e o Gestor aceita a edição, o que libera o "Guardei"
 * (zera `editada_apos_decisao_em`). Sobre a versão que o Gestor viu.
 */
export async function confirmarDecisaoAposEdicao(
  db: Db,
  p: { devolucaoId: string; dadosVersao: number },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirAnalista(usuario);
  await exigirAcesso(db, usuario, p.devolucaoId);
  await db.transaction(async (tx) => {
    const d = await travar(tx, p.devolucaoId);
    if (d.status !== 'AGUARDANDO_GUARDAR') throw new ErroDevolucao('Esta devolução não está aguardando guardar.');
    // Toque repetido (ou outra aba): já confirmada, nada a fazer.
    if (!d.editadaAposDecisaoEm) return;
    if (p.dadosVersao !== d.dadosVersao) throw new ErroDevolucao(MENSAGEM_DADOS_MUDARAM);
    const unidades = await unidadesTravadas(tx, d.id);
    const fotos = await fotosVistas(tx, d.id, unidades.every((u) => u.ausente));
    await tx.update(devolucoes).set({ editadaAposDecisaoEm: null, atualizadaEm: agora }).where(eq(devolucoes.id, d.id));
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: d.id,
      acao: 'analise_decisao_confirmada',
      usuarioId: usuario.id,
      em: agora,
      dados: { dadosVersao: d.dadosVersao, decisaoVersao: d.decisaoVersao, fotos },
    });
  });
}

/**
 * R9-1: o Gestor devolve ao Operador (Aguardando análise → Em conferência) com o motivo e as fotos recusadas. Cada foto
 * recusada sai (linha, arquivo e o evento `evidencia_removida` com os hashes) para o espaço reabrir; a trava fica livre
 * (qualquer Operador da empresa retoma). O motivo fica na devolução até o próximo envio.
 */
export async function pedirCorrecao(
  db: Db,
  p: { devolucaoId: string; motivo: string; fotosRecusadas: string[] },
  usuario: UsuarioSessao,
  agora: Date = new Date(),
): Promise<void> {
  exigirAnalista(usuario);
  const motivo = p.motivo.trim();
  if (motivo.length < MINIMO_MOTIVO_CORRECAO || motivo.length > LIMITE_MOTIVO_CORRECAO) {
    throw new ErroDevolucao(`Escreva o que o Operador precisa corrigir (de ${MINIMO_MOTIVO_CORRECAO} a ${LIMITE_MOTIVO_CORRECAO} caracteres).`);
  }
  const recusadas = [...new Set(p.fotosRecusadas)];
  if (!recusadas.every(ehFotoDoPacoteV2)) throw new ErroDevolucao('Foto recusada inválida.');
  await exigirAcesso(db, usuario, p.devolucaoId);
  const apagar = await db.transaction(async (tx) => {
    const d = await travar(tx, p.devolucaoId);
    if (d.status !== 'AGUARDANDO_ANALISE') throw new ErroDevolucao('Só dá para pedir correção de uma devolução aguardando a análise.');
    exigirTransicao({ de: 'AGUARDANDO_ANALISE', para: 'EM_CONFERENCIA', ator: usuario.perfil });
    const removidas =
      recusadas.length === 0
        ? []
        : await tx
            .delete(evidencias)
            .where(and(eq(evidencias.devolucaoId, d.id), isNull(evidencias.itemId), inArray(evidencias.tipo, recusadas as FotoDoPacoteV2[])))
            .returning();
    for (const r of removidas) {
      await registrarEvento(tx, {
        entidade: 'devolucao',
        entidadeId: d.id,
        acao: 'evidencia_removida',
        usuarioId: usuario.id,
        em: agora,
        dados: { evidenciaId: r.id, tipo: r.tipo, itemId: null, sha256_original: r.sha256Original, sha256_final: r.sha256Final, correcaoPedida: true },
      });
    }
    const dadosVersao = d.dadosVersao + (removidas.length > 0 ? 1 : 0);
    await tx
      .update(devolucoes)
      .set({
        status: 'EM_CONFERENCIA',
        conferenteId: null,
        correcaoPedidaMotivo: motivo,
        correcaoPedidaEm: agora,
        dadosVersao,
        atualizadaEm: agora,
      })
      .where(eq(devolucoes.id, d.id));
    await registrarEvento(tx, {
      entidade: 'devolucao',
      entidadeId: d.id,
      acao: 'correcao_pedida',
      de: 'AGUARDANDO_ANALISE',
      para: 'EM_CONFERENCIA',
      usuarioId: usuario.id,
      em: agora,
      dados: { motivo, fotosRecusadas: recusadas, dadosVersao },
    });
    return removidas;
  });
  // Os arquivos só saem depois do commit (como a remoção da foto da avaria).
  for (const r of apagar) {
    if (r.caminho && r.provedor) await armazenamentoDoProvedor(r.provedor).apagar(r.caminho).catch(() => undefined);
    if (r.caminhoTemporario) await apagarTemporario(r.caminhoTemporario);
  }
}
