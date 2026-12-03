import type { Empresa } from '@/modules/empresas/tipos';

/**
 * ESQUELETO (E34, Frente 0). Dono: Frente D (pílula de empresa no canto superior direito do cabeçalho, alvos de 44 px,
 * menu das empresas permitidas, `trocarEmpresaAcao`). Com uma só empresa, só o nome. Hoje não desenha nada.
 */
export type PropsSeletorEmpresa = { empresas: Empresa[]; ativa: Empresa | null };

/* eslint-disable-next-line @typescript-eslint/no-unused-vars */
export function SeletorEmpresa(_props: PropsSeletorEmpresa) {
  return null;
}
