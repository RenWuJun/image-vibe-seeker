// Classify before IPC serialization, which drops AggregateError.errors and SQLSTATE.
function discoveryErrorMessage(error) {
  const errors = [], seen = new Set();
  function visit(value) {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value); errors.push(value);
    if (Array.isArray(value.errors)) value.errors.forEach(visit);
    visit(value.cause);
  }
  visit(error);
  const has = (...codes) => errors.some(item => codes.includes(item.code));
  const matches = pattern => errors.some(item => pattern.test(String(item.message || '')));
  if (has('28P01', '28000') || matches(/SASL:.*client password must be a (?:non-empty )?string/i))
    return 'Could not sign in to PostgreSQL. Check the username, password, and server login rules.';
  if (has('42501'))
    return 'This account cannot discover databases. Ask the server administrator to allow access to the postgres database and its database list.';
  if (has('3D000'))
    return 'The postgres database is unavailable. Database discovery needs this database to list libraries.';
  if (has('ETIMEDOUT', '57014') || matches(/timeout expired|timeout exceeded|timed out|due to connection timeout/i))
    return 'PostgreSQL took too long to respond. Check the server and network, then try again.';
  if (has('ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'ECONNRESET', 'EPIPE'))
    return 'Could not reach PostgreSQL. Check that the server is running and the host and port are correct.';
  return 'Could not discover databases. Check the PostgreSQL connection settings and try again.';
}
function authenticationRequired(error, seen = new Set()) {
  if (!error || typeof error !== 'object' || seen.has(error)) return false;
  seen.add(error);
  return ['28P01', '28000'].includes(error.code) ||
    /SASL:.*client password must be a (?:non-empty )?string/i.test(String(error.message || '')) ||
    (Array.isArray(error.errors) && error.errors.some(item => authenticationRequired(item, seen))) ||
    authenticationRequired(error.cause, seen);
}
module.exports = { discoveryErrorMessage, authenticationRequired };
