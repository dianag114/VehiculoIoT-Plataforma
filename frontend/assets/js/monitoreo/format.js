const dateWithZone = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'long', timeZone: 'America/Mexico_City',
});
const dateWithoutZone = new Intl.DateTimeFormat('es-MX', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC',
});

export function readableCommand(value) {
  if (!value) return '—';
  const text = String(value).replaceAll('_', ' ').toLocaleLowerCase('es-MX');
  return text.charAt(0).toLocaleUpperCase('es-MX') + text.slice(1);
}

export function readableDate(value) {
  if (typeof value !== 'string' || !value) return '—';
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(value);
  const parsed = new Date(zoned ? value : value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(parsed.getTime())) return value;
  return zoned ? dateWithZone.format(parsed) : dateWithoutZone.format(parsed) + ' · zona no informada';
}

export function readableOrigin(value) {
  if (value === 'WORKBENCH') return 'MySQL Workbench';
  if (value === 'ESP8266_ACK') return 'Dispositivo · ESP8266';
  return value ?? '—';
}
