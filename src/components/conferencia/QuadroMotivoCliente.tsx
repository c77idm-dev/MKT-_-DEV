import type { MensagemCompradorML } from '@/conectores/marketplace/mercadolivre/tipos';
import { formatarDiaMes } from '@/lib/formatar';
import type { MotivoDoCliente } from '@/modules/mercado-livre/motivo-cliente';

/** Até este tamanho (e 2 mensagens) "O que o cliente disse" já vem aberto; acima, recolhido, para não empurrar os botões. */
const LIMITE_ABERTO_CARACTERES = 300;
const LIMITE_ABERTO_MENSAGENS = 2;

export const SEM_MOTIVO = 'O cliente não informou o motivo.';

function dataCurta(iso: string | null): string | null {
  if (!iso) return null;
  const data = new Date(iso);
  return Number.isNaN(data.getTime()) ? null : formatarDiaMes(data);
}

/**
 * (extra, 11/12) "O que o cliente disse": as mensagens do comprador na reclamação do ML, em ordem, com a data curta. Só o
 * texto (sem nome, telefone, endereço nem anexos). Recolhível; aberto quando é curto. Sem mensagens, nada.
 */
export function MensagensDoCliente({ mensagens, abrir, resumo }: { mensagens: MensagemCompradorML[]; abrir?: boolean; resumo?: string }) {
  if (mensagens.length === 0) return null;
  const curtas = mensagens.length <= LIMITE_ABERTO_MENSAGENS && mensagens.reduce((n, m) => n + m.texto.length, 0) <= LIMITE_ABERTO_CARACTERES;
  return (
    <details open={abrir ?? curtas} className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-texto">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {resumo ?? `O que o cliente disse (${mensagens.length} ${mensagens.length === 1 ? 'mensagem' : 'mensagens'})`}
      </summary>
      <ol className="flex max-h-64 flex-col gap-2 overflow-y-auto pb-1" aria-label="Mensagens do cliente na reclamação do ML">
        {mensagens.map((m, i) => {
          const data = dataCurta(m.enviadaEm);
          return (
            <li key={i} className="rounded-lg bg-superficie px-3 py-2">
              {data && <span className="mr-2 font-mono text-xs text-texto-2">{data}</span>}
              <span className="whitespace-pre-line break-words">{m.texto}</span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/**
 * (extra, 11/12) Quadro "Motivo do cliente" no topo da conferência (fluxo antigo e novo): o defeito que o cliente relatou,
 * para o Operador testar o que ele reclamou. O motivo da reclamação do ML em destaque; o "Motivo do cliente" anotado na
 * devolução só quando diz outra coisa; embaixo, recolhível, o que o cliente escreveu. Compacto, para caber no celular.
 */
export function QuadroMotivoCliente({
  motivo,
  className = '',
  idTitulo = 'titulo-motivo-cliente',
  nivel = 2,
}: {
  motivo: MotivoDoCliente;
  className?: string;
  /** (extra, 14/12) Na Retirada do Full há um quadro por item: cada um com o seu id. */
  idTitulo?: string;
  /** (extra, 14/12) Dentro do cartão do item o título é h4. */
  nivel?: 2 | 4;
}) {
  const { motivoReclamacao, motivoAnotado, mensagens } = motivo;
  const vazio = !motivoReclamacao && !motivoAnotado && mensagens.length === 0;
  const Titulo = nivel === 4 ? 'h4' : 'h2';
  return (
    <section
      aria-labelledby={idTitulo}
      className={`flex flex-col gap-1 rounded-xl border-2 border-atencao bg-atencao-suave px-3 py-2 text-sm text-texto ${className}`}
    >
      <Titulo id={idTitulo} className="text-[13px] font-bold uppercase tracking-wide text-atencao">
        Motivo do cliente
      </Titulo>
      {vazio && <p className="text-texto-2">{SEM_MOTIVO}</p>}
      {motivoReclamacao && <p className="break-words text-base font-bold">{motivoReclamacao}</p>}
      {motivoAnotado && (
        <p className={`break-words ${motivoReclamacao ? '' : 'text-base font-bold'}`}>
          {motivoReclamacao && <span className="font-semibold">Anotado na devolução: </span>}
          {motivoAnotado}
        </p>
      )}
      <MensagensDoCliente mensagens={mensagens} />
    </section>
  );
}
