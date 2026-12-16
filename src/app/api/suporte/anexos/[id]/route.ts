import { baixarAnexo } from '@/modules/suporte/cliente';
import { idAnexoValido, naoEncontrado, prepararSuporte, resposta, respostaDoErro } from '@/modules/suporte/http';

export const dynamic = 'force-dynamic';

/** Fotos abrem na página; os arquivos que a equipe manda pelo kanban só baixam (nunca abrem dentro da página). */
const FOTOS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
const ARQUIVOS: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsm',
  'application/vnd.ms-excel': 'xls',
  'text/csv': 'csv',
};

/** (extra, E39) Repassa o anexo de um pedido da pessoa, só dos tipos da lista fechada. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await prepararSuporte(request);
  if (!ctx.ok) return ctx.resposta;
  const id = idAnexoValido((await params).id);
  if (id === null) return naoEncontrado();
  let r: Response;
  try {
    r = await baixarAnexo(ctx.opcoes, ctx.bitbrainId, id);
  } catch (e) {
    return respostaDoErro(e);
  }
  const tipo = (r.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  const extensao = FOTOS[tipo] ?? ARQUIVOS[tipo];
  if (!extensao) {
    await r.body?.cancel();
    return resposta(415, { erro: 'Anexo disponível só no Bitbrain.' });
  }
  const disposicao = FOTOS[tipo] ? 'inline' : 'attachment';
  return new Response(r.body, {
    status: 200,
    headers: {
      'content-type': tipo,
      'content-disposition': `${disposicao}; filename="anexo-${id}.${extensao}"`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
