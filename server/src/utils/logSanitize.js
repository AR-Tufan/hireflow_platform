/**
 * Bounded, message-free error descriptor for non-fatal console logging.
 * Raw error messages can contain connection strings, query values or CV content,
 * so operational logs record only the error class and stable code.
 */
export function safeErrorDetail(err) {
  if (!err || typeof err !== 'object') return 'Error';
  const name = typeof err.name === 'string' && err.name ? err.name.slice(0, 60) : 'Error';
  const code = typeof err.code === 'string' || typeof err.code === 'number'
    ? String(err.code).slice(0, 60)
    : '';
  return code ? `${name}[${code}]` : name;
}
