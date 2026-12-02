import { lookOf, type Tone } from './events';
import type { WebhookDelivery } from './types';

export const TRIGGERS: Record<WebhookDelivery['trigger'], string> = { auto: 'Automático', redeliver: 'Reenvío', test: 'Prueba' };

/** What an event is called, and its colour, in the delivery log and on a delivery's page. */
export function deliveryLook(d: Pick<WebhookDelivery, 'eventType'>): { label: string; tone: Tone } {
  return d.eventType === 'inbound' ? { label: 'Recibido', tone: 'info' } : lookOf({ type: d.eventType });
}

/** What the endpoint answered, in a few words. */
export function deliveryAnswer(d: Pick<WebhookDelivery, 'statusCode' | 'error'>): string {
  return d.statusCode ? `HTTP ${d.statusCode}` : (d.error ?? 'Sin respuesta');
}

export function deliveryTone(d: Pick<WebhookDelivery, 'ok' | 'willRetry'>): Tone {
  if (d.ok) return 'good';
  return d.willRetry ? 'warning' : 'critical';
}

/** The host of a URL, or the text itself when it is not one. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
