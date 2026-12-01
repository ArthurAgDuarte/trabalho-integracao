import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EventoNotificacao } from '../src/notificadores/notificador.js';
import { TelegramNotificador } from '../src/notificadores/telegram-notificador.js';

const TOKEN = '123456789:AAH-token-secreto';
const CHAT_ID = '987654321';

const evento: EventoNotificacao = {
  id: 1,
  dispositivo: 'esp32-cozinha',
  comodo: 'cozinha',
  tipo: 'INICIO_VAZAMENTO',
  leitura: 742,
  criadoEm: new Date('2026-09-13T14:22:07Z'),
};

function resposta(corpo: unknown, status = 200): Response {
  return new Response(typeof corpo === 'string' ? corpo : JSON.stringify(corpo), { status });
}

function ultimaChamada(mock: ReturnType<typeof vi.fn>): { url: string; init: RequestInit } {
  const chamada = mock.mock.calls.at(-1);
  if (!chamada) throw new Error('fetch não foi chamado');
  return { url: String(chamada[0]), init: chamada[1] as RequestInit };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TelegramNotificador.notificar', () => {
  it('faz POST em sendMessage com chat_id e o texto da mensagem', async () => {
    const fetchFalso = vi.fn(async () => resposta({ ok: true, result: {} }));
    vi.stubGlobal('fetch', fetchFalso);

    await new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento);

    const { url, init } = ultimaChamada(fetchFalso);
    expect(url).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(init.method).toBe('POST');
    const corpo = JSON.parse(String(init.body)) as { chat_id: string; text: string };
    expect(corpo.chat_id).toBe(CHAT_ID);
    expect(corpo.text).toContain('VAZAMENTO DE GÁS detectado em cozinha');
    expect(corpo.text).toContain('Leitura: 742');
  });

  it('usa timeout (AbortSignal) na requisição', async () => {
    const fetchFalso = vi.fn(async () => resposta({ ok: true }));
    vi.stubGlobal('fetch', fetchFalso);

    await new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento);

    expect(ultimaChamada(fetchFalso).init.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejeita quando o Telegram recusa, com o motivo e sem o token', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => resposta({ ok: false, description: 'Bad Request: chat not found' }, 400)),
    );

    const promessa = new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento);

    await expect(promessa).rejects.toThrow('Telegram recusou (HTTP 400): Bad Request: chat not found');
    await expect(promessa).rejects.not.toThrow(TOKEN);
  });

  it('rejeita quando a resposta não é JSON', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta('<html>erro</html>', 502)));

    await expect(new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento)).rejects.toThrow(
      'Telegram recusou (HTTP 502): sem descrição',
    );
  });

  it('rejeita se HTTP 200 vier sem ok: true', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => resposta({ ok: false })));

    await expect(new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento)).rejects.toThrow(
      'Telegram recusou (HTTP 200)',
    );
  });

  it('não vaza o token quando o fetch falha com a URL na mensagem', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError(`fetch failed: https://api.telegram.org/bot${TOKEN}/sendMessage`);
      }),
    );

    let erro: Error | undefined;
    try {
      await new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento);
    } catch (e) {
      erro = e as Error;
    }

    expect(erro?.message).toBe('Falha ao enviar ao Telegram: TypeError');
    expect(erro?.message).not.toContain(TOKEN);
    expect(String(erro?.cause ?? '')).not.toContain(TOKEN);
  });

  it('rejeita com o nome do erro quando estoura o timeout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }),
    );

    await expect(new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID }).notificar(evento)).rejects.toThrow(
      'Falha ao enviar ao Telegram: TimeoutError',
    );
  });
});

describe('TelegramNotificador (configuração e segredo)', () => {
  it('não sobe sem token ou sem chat_id', () => {
    expect(() => new TelegramNotificador({ token: '', chatId: CHAT_ID })).toThrow('TELEGRAM_BOT_TOKEN');
    expect(() => new TelegramNotificador({ token: TOKEN, chatId: ' ' })).toThrow('TELEGRAM_CHAT_ID');
  });

  it('não expõe o token ao serializar ou inspecionar o objeto', () => {
    const notificador = new TelegramNotificador({ token: TOKEN, chatId: CHAT_ID });

    expect(JSON.stringify(notificador)).not.toContain(TOKEN);
    expect(Object.values(notificador)).not.toContain(TOKEN);
  });
});