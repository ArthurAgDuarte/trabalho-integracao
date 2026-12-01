import { formatarMensagem, type EventoNotificacao, type Notificador } from './notificador.js';

export interface OpcoesTelegram {
  /** Padrão: TELEGRAM_BOT_TOKEN do ambiente. */
  token?: string | undefined;
  /** Padrão: TELEGRAM_CHAT_ID do ambiente. */
  chatId?: string | undefined;
  timeoutMs?: number;
}

/**
 * @deprecated O envio já está implementado e o TelegramNotificador não lança mais este erro.
 * A classe continua exportada só para não quebrar quem ainda a importa (ex.: src/notificadores/index.ts).
 */
export class NaoImplementadoError extends Error {
  override name = 'NaoImplementadoError';
}

/** Limite do texto de erro do Telegram que vai para o log e para eventos_alerta.erro_notificacao. */
const MAX_DESCRICAO = 200;

/**
 * Envia o alerta para um chat do Telegram. Ativado com NOTIFICADOR=telegram.
 *
 * - POST https://api.telegram.org/bot<TOKEN>/sendMessage com { chat_id, text }.
 * - Só entrega ao TELEGRAM_CHAT_ID configurado (acesso restrito ao destino).
 * - Em falha, a promise REJEITA (o processador grava o erro no banco e loga).
 * - O token nunca aparece em mensagens de erro, em logs nem ao inspecionar o objeto.
 */
export class TelegramNotificador implements Notificador {
  readonly chatId: string;
  readonly timeoutMs: number;
  // Privado de verdade (#): o token não aparece se alguém logar ou inspecionar o objeto.
  readonly #token: string;

  constructor(opcoes: OpcoesTelegram = {}) {
    this.#token = opcoes.token ?? process.env.TELEGRAM_BOT_TOKEN ?? '';
    this.chatId = opcoes.chatId ?? process.env.TELEGRAM_CHAT_ID ?? '';
    this.timeoutMs = opcoes.timeoutMs ?? 10_000;
    // Falha no startup, e não na primeira notificação.
    if (this.#token.trim() === '' || this.chatId.trim() === '') {
      throw new Error('NOTIFICADOR=telegram exige TELEGRAM_BOT_TOKEN e TELEGRAM_CHAT_ID');
    }
  }

  async notificar(evento: EventoNotificacao): Promise<void> {
    const texto = formatarMensagem(evento);

    let resposta: Response;
    try {
      resposta = await fetch(`https://api.telegram.org/bot${this.#token}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ chat_id: this.chatId, text: texto }),
        // Obrigatório: sem timeout, uma rede travada segura a fila de notificações.
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (erro) {
      // NÃO repasse a mensagem nem a causa do erro original: elas podem conter a URL, e a URL
      // contém o TOKEN. Só o nome do erro (ex.: TimeoutError, TypeError) é seguro.
      const nome = erro instanceof Error ? erro.name : 'erro desconhecido';
      throw new Error(`Falha ao enviar ao Telegram: ${nome}`);
    }

    const corpo = (await resposta.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!resposta.ok || corpo.ok !== true) {
      const descricao = (corpo.description ?? 'sem descrição').slice(0, MAX_DESCRICAO);
      throw new Error(`Telegram recusou (HTTP ${resposta.status}): ${descricao}`);
    }
  }
}