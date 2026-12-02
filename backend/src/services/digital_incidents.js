// Public projection only. Raw XML, encrypted envelopes, PIN and account balances stay private.
export function publicProviderId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{1,500}$/.test(value) && !/^0+$/.test(value) ? value : null;
}

export function publicProviderMessage(value) {
  if (typeof value !== 'string') return null;
  // Some provider errors echo request data. Preserve the original in sealed evidence only.
  if (/bearer|password|secret|signed|api.?key|\btoken\b|\bpin\b|<[^>]+>|[A-Za-z0-9+/]{40,}={0,2}/i.test(value)) return '[Mensaje reservado para conciliación segura]';
  return value.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 500);
}

export function deliveryStatus(order) {
  if (order.state === 'SUCCEEDED') return 'CONFIRMED';
  if (order.state === 'REFUND_REVIEW') return 'NOT_APPLIED';
  if (order.state === 'UNKNOWN') return 'UNCERTAIN';
  if (order.state === 'MANUAL_REVIEW') return 'REQUIRES_REVIEW';
  if (['PAID', 'PROCESSING'].includes(order.state)) return 'PENDING';
  return 'NOT_REQUESTED';
}

export const incidentSql = "p.status='COMPLETED' AND p.capture_id IS NOT NULL AND o.state<>'SUCCEEDED'";
