import type { Connection } from './types';

/** One line about a connection's settings, for its row in the list and its page. */
export function connectionSummary(c: Pick<Connection, 'provider' | 'settings'>): string {
  const s = c.settings;
  switch (c.provider) {
    case 'smtp':
      return `${s['username'] ? `${s['username']} · ` : ''}${s['host']}:${s['port']} (${s['security'] ?? 'starttls'})`;
    case 'ses':
      return `${s['region']} · ${s['accessKeyId']}${s['configurationSetName'] ? ` · ${s['configurationSetName']}` : ' · sin configuration set (sin eventos)'}`;
    case 'mailgun':
      return `${s['domain']} · región ${s['region'] ?? 'us'}`;
    case 'twilio':
      return [s['accountSid'], s['messagingServiceSid'] ? `Messaging Service ${s['messagingServiceSid']}` : s['from'], s['whatsappFrom'] && `WhatsApp ${s['whatsappFrom']}`]
        .filter(Boolean)
        .join(' · ');
    default:
      return Object.entries(s).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'Credenciales guardadas';
  }
}
