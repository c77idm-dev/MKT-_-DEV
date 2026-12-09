import { Dado } from './Dado';

/** Os quatro dados que o Gestor copia para o app no ML Developers (nos modos api/falso e bitbrain). */
export function DadosAppML({ redirectUri, urlNotificacoes }: { redirectUri: string; urlNotificacoes: string | null }) {
  return (
    <dl className="grid gap-3">
      <Dado rotulo="URL de retorno (redirect URI)" mono>
        {redirectUri || '—'}
      </Dado>
      <Dado rotulo="URL de notificações" mono>
        {urlNotificacoes ?? '—'}
      </Dado>
      <Dado rotulo="Tópico">post_purchase (claims e claims_actions)</Dado>
      <Dado rotulo="Permissões">Vendas e envios; Comunicação pré e pós-venda; Faturamento (leitura e escrita)</Dado>
    </dl>
  );
}
