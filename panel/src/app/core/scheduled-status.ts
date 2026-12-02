import type { Tone } from './events';
import type { ScheduledSend } from './types';

export const SCHEDULED_STATUS: Record<ScheduledSend['status'], { label: string; tone: Tone }> = {
  pending: { label: 'Pendiente', tone: 'info' },
  sending: { label: 'Enviando', tone: 'warning' },
  sent: { label: 'Enviado', tone: 'good' },
  failed: { label: 'Falló', tone: 'critical' },
  canceled: { label: 'Cancelado', tone: 'neutral' },
};
