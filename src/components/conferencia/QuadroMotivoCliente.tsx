import type { ReactNode } from 'react';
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

/** (extra, 14/12) Quem escreveu: o comprador ou a mediação do ML. A mensagem gravada antes do papel é do comprador. */
export const ROTULO_PAPEL = { comprador: 'Cliente', mediador: 'Mediação do ML' } as const;

/**
 * (extra, 15/12) A mediação do ML marca o negrito com `**assim**`. A tela mostra o trecho em negrito, sem os asteriscos;
 * um `**` sem par é tirado. Só na tela: o texto gravado não muda. O React escapa o texto, então nada vira HTML.
 */
export function textoComNegrito(texto: string): ReactNode[] {
  return texto.split(/\*\*([\s\S]+?)\*\*/).map((parte, i) => {
    const limpa = parte.replaceAll('**', '');
    return i % 2 === 1 ? <strong key={i}>{limpa}</strong> : limpa;
  });
}

function quantas(n: number): string {
  return `${n} ${n === 1 ? 'mensagem' : 'mensagens'}`;
}

/** O título padrão do grupo das mensagens da reclamação: com a mediação do ML, diz isso. */
export function resumoDaReclamacao(mensagens: MensagemCompradorML[]): string {
  const comMediacao = mensagens.some((m) => m.papel === 'mediador');
  return `${comMediacao ? 'O que o cliente e a mediação do ML disseram' : 'O que o cliente disse'} (${quantas(mensagens.length)})`;
}

/**
 * (extra, 11/12) "O que o cliente disse": as mensagens da reclamação do ML, em ordem, com a data curta e (extra, 14/12) quem
 * escreveu: "Cliente" ou "Mediação do ML" (a primeira da mediação repete a queixa do cliente). Só o texto (sem nome,
 * telefone, endereço nem anexos). Recolhível; aberto quando é curto. Sem mensagens, nada. O mesmo grupo mostra o chat do
 * pós-venda (outro `resumo` e outro `rotuloLista`).
 */
export function MensagensDoCliente({
  mensagens,
  abrir,
  resumo,
  rotuloLista,
}: {
  mensagens: MensagemCompradorML[];
  abrir?: boolean;
  resumo?: string;
  rotuloLista?: string;
}) {
  if (mensagens.length === 0) return null;
  const curtas = mensagens.length <= LIMITE_ABERTO_MENSAGENS && mensagens.reduce((n, m) => n + m.texto.length, 0) <= LIMITE_ABERTO_CARACTERES;
  const comMediacao = mensagens.some((m) => m.papel === 'mediador');
  return (
    <details open={abrir ?? curtas} className="group">
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold text-texto">
        <span aria-hidden="true" className="inline-block transition-transform group-open:rotate-90">
          ›
        </span>
        {resumo ?? resumoDaReclamacao(mensagens)}
      </summary>
      <ol
        className="flex max-h-64 flex-col gap-2 overflow-y-auto pb-1"
        aria-label={rotuloLista ?? (comMediacao ? 'Mensagens do cliente e da mediação na reclamação do ML' : 'Mensagens do cliente na reclamação do ML')}
      >
        {mensagens.map((m, i) => {
          const data = dataCurta(m.enviadaEm);
          const mediacao = m.papel === 'mediador';
          return (
            <li key={i} className={`rounded-lg px-3 py-2 ${mediacao ? 'bg-info-suave' : 'bg-superficie'}`}>
              <span className={`mr-2 text-xs font-bold ${mediacao ? 'text-info' : 'text-texto'}`}>{mediacao ? ROTULO_PAPEL.mediador : ROTULO_PAPEL.comprador}</span>
              {data && <span className="mr-2 font-mono text-xs text-texto-2">{data}</span>}
              <span className="block whitespace-pre-line break-words">{textoComNegrito(m.texto)}</span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

/** (extra, 14/12) O chat do pós-venda do pedido (só o que o cliente escreveu), no mesmo quadro, em grupo separado. */
export function ChatPosVendaDoCliente({ mensagens, abrir }: { mensagens: MensagemCompradorML[]; abrir?: boolean }) {
  return (
    <MensagensDoCliente
      mensagens={mensagens}
      abrir={abrir}
      resumo={`Chat do pós-venda (${quantas(mensagens.length)})`}
      rotuloLista="Mensagens do cliente no chat do pós-venda"
    />
  );
}

/**
 * (extra, 11/12) Quadro "Motivo do cliente" no topo da conferência (fluxo antigo e novo): o defeito que o cliente relatou,
 * para o Operador testar o que ele reclamou. O motivo da reclamação do ML em destaque; o "Motivo do cliente" anotado na
 * devolução só quando diz outra coisa; embaixo, recolhível, o que o cliente (e a mediação do ML) escreveu na reclamação e, em
 * grupo separado (extra, 14/12), o que ele escreveu no chat do pós-venda. Compacto, para caber no celular.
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
  const chatPosVenda = motivo.chatPosVenda ?? [];
  const vazio = !motivoReclamacao && !motivoAnotado && mensagens.length === 0 && chatPosVenda.length === 0;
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
      {/* Com as mensagens da reclamação, o chat vem recolhido: o quadro não empurra a conferência para fora da primeira tela. */}
      <ChatPosVendaDoCliente mensagens={chatPosVenda} abrir={mensagens.length > 0 ? false : undefined} />
    </section>
  );
}
