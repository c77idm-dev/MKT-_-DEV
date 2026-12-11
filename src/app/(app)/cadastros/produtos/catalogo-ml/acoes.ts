'use server';

import { revalidatePath } from 'next/cache';
import { obterDb } from '@/db';
import { exigirPermissao } from '@/modules/auth/servidor';
import { obterFila } from '@/modules/fila/fila';
import { pedirImportacaoCatalogo } from '@/modules/mercado-livre/catalogo';
import type { EstadoImportacao } from './tipos';

/** "Importar catálogo do ML" (extra): só o Gestor; uma tarefa por conta marcada, e a que já está na fila ou rodando não duplica. */
export async function importarCatalogoAcao(_anterior: EstadoImportacao): Promise<EstadoImportacao> {
  const usuario = await exigirPermissao('administrar');
  const r = await pedirImportacaoCatalogo(obterDb(), obterFila(), usuario, new Date());
  revalidatePath('/cadastros/produtos/catalogo-ml');
  if (r.semContas) return { erros: [], ok: 'Nenhuma conta marcada. Marque em Configurações › Mercado Livre.' };
  if (r.pedidas === 0) return { erros: [], ok: 'Já tem importação em andamento.' };
  return { erros: [], ok: r.pedidas === 1 ? 'Importação pedida para 1 conta.' : `Importação pedida para ${r.pedidas} contas.` };
}
