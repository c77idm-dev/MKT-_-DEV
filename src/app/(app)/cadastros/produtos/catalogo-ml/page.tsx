import type { Metadata } from 'next';
import Link from 'next/link';
import { AtualizarEnquantoProcessa } from '@/components/fiscal/AtualizarEnquantoProcessa';
import { CARTAO, LINK_VOLTAR, VAZIO } from '@/components/estilos';
import { obterDb } from '@/db';
import { exigirPermissao } from '@/modules/auth/servidor';
import { listarEanRepetido } from '@/modules/catalogo/anuncios-empresa';
import { listarImportacoesCatalogo } from '@/modules/mercado-livre/catalogo';
import { textoDaSituacao, textoDoResultado, textoDosLigados, textoSemEanRepetido } from '@/modules/mercado-livre/catalogo-texto';
import { BotaoImportar } from './BotaoImportar';
import { importarCatalogoAcao } from './acoes';

export const metadata: Metadata = { title: 'Catálogo do Mercado Livre · Gestão de Devoluções' };
/** Lê o banco a cada visita (o andamento muda sozinho). */
export const dynamic = 'force-dynamic';

const LINHAS_DOS_CODIGOS = 50;

export default async function PaginaCatalogoML() {
  const usuario = await exigirPermissao('administrar');
  const db = obterDb();
  const contas = await listarImportacoesCatalogo(db, new Date());
  const repetidos = await listarEanRepetido(db, usuario, { limite: LINHAS_DOS_CODIGOS });
  const andando = contas.some((c) => (c.situacao === 'NA_FILA' || c.situacao === 'RODANDO') && !c.parada);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <Link href="/cadastros/produtos" className={LINK_VOLTAR}>
        ← Produtos
      </Link>
      <h1 className="text-xl font-bold">Catálogo do Mercado Livre</h1>
      <p className="text-sm text-texto-2">
        Cadastra os produtos dos anúncios ativos e pausados das contas marcadas, com título, EAN e foto, e liga cada anúncio à empresa da conta. Não muda o que já foi preenchido.
      </p>
      <BotaoImportar acao={importarCatalogoAcao} />
      {andando && <AtualizarEnquantoProcessa texto="Importando. Esta página se atualiza sozinha." />}
      {contas.length === 0 ? (
        <p className={VAZIO}>
          Nenhuma conta marcada. Marque em <Link href="/configuracoes/mercado-livre" className="font-semibold text-destaque underline">Configurações › Mercado Livre</Link>.
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {contas.map((c) => (
            <li key={c.conta}>
              <article aria-labelledby={`catalogo-${c.conta}`} className={`${CARTAO} flex flex-col gap-1`}>
                <h2 id={`catalogo-${c.conta}`} className="text-[15px] font-bold [overflow-wrap:anywhere]">
                  {c.nome}
                </h2>
                <p className="text-sm">{textoDaSituacao(c)}</p>
                {c.situacao === 'CONCLUIDA' && !c.parada && (
                  <>
                    <p className="text-sm text-texto-2">{textoDoResultado(c)}</p>
                    <p className="text-sm text-texto-2">{textoDosLigados(c.vinculos)}</p>
                    {c.semEanRepetido > 0 && <p className="text-sm text-texto-2">{textoSemEanRepetido(c.semEanRepetido)}</p>}
                    {c.mensagem && <p className="text-xs text-texto-2">{c.mensagem}</p>}
                  </>
                )}
              </article>
            </li>
          ))}
        </ul>
      )}
      {repetidos.mesmoProdutoComV > 0 && (
        <p className="text-sm text-texto-2">
          {repetidos.mesmoProdutoComV === 1 ? '1 par é o mesmo SKU' : `${repetidos.mesmoProdutoComV} pares são o mesmo SKU`} com e sem &quot;V&quot; no fim (por exemplo 101308 e 101308V): a conferência
          trata os dois como um produto só.
        </p>
      )}
      {repetidos.total > 0 && (
        <details className={`${CARTAO} flex flex-col gap-2`}>
          <summary className="flex min-h-11 cursor-pointer items-center text-[15px] font-semibold text-destaque">Ver os códigos repetidos</summary>
          <p className="text-sm text-texto-2">
            O primeiro produto lido fica com o EAN; os outros, com o mesmo código no anúncio, entram sem EAN. {repetidos.total === 1 ? '1 caso.' : `${repetidos.total} casos.`}
          </p>
          <ul className="flex flex-col gap-2">
            {repetidos.linhas.map((l) => (
              <li key={`${l.empresaId}-${l.sku}-${l.skuDono}-${l.ean}`} className="rounded-lg border border-borda p-2 text-sm">
                <span className="block font-mono text-xs">EAN {l.ean} · {l.empresa}</span>
                <span className="block [overflow-wrap:anywhere]">
                  <span className="font-mono font-semibold">{l.sku}</span> {l.titulo}
                </span>
                <span className="block text-texto-2 [overflow-wrap:anywhere]">
                  fica com o EAN: <span className="font-mono font-semibold">{l.skuDono}</span> {l.tituloDono}
                </span>
              </li>
            ))}
          </ul>
          {repetidos.total > repetidos.linhas.length && <p className="text-sm text-texto-2">e mais {repetidos.total - repetidos.linhas.length}</p>}
        </details>
      )}
    </div>
  );
}
