const test = require('node:test');
const assert = require('node:assert/strict');
const { discoveryErrorMessage } = require('../src/postgres-errors.cjs');
const en = require('../src/locales/en.json');
const failure = code => Object.assign(new Error('Internal detail'), {code});

test('PostgreSQL discovery explains nested connection failures before IPC loses their codes', () => {
  const error = new AggregateError([failure('ECONNREFUSED'), failure('ECONNREFUSED')]);
  assert.match(discoveryErrorMessage(error), /server is running.*host and port/);
  assert.equal(discoveryErrorMessage(new Error('wrapper', {cause:error})), discoveryErrorMessage(error));
  assert.match(discoveryErrorMessage(failure('ENOTFOUND')), /Could not reach/);
  assert.match(discoveryErrorMessage(failure('ETIMEDOUT')), /too long/);
  assert.match(discoveryErrorMessage(new Error('Connection terminated due to connection timeout')), /too long/);
});

test('PostgreSQL discovery distinguishes login, permissions and missing maintenance database', () => {
  for (const code of ['28P01', '28000']) assert.match(discoveryErrorMessage(failure(code)), /Could not sign in/);
  assert.match(discoveryErrorMessage(new Error('SASL: SCRAM-SERVER-FIRST-MESSAGE: client password must be a non-empty string')), /Could not sign in/);
  assert.match(discoveryErrorMessage(failure('42501')), /account cannot discover/);
  assert.match(discoveryErrorMessage(failure('3D000')), /postgres database is unavailable/);
});

test('Unknown discovery failures are readable without exposing raw errors or credentials', () => {
  const error = new AggregateError([], 'postgres://user:secret@host/private');
  error.cause = error;
  const message = discoveryErrorMessage(error);
  assert.match(message, /^Could not discover databases/);
  assert.doesNotMatch(message, /secret|AggregateError|private/);
  for (const value of [error, null, ...['28P01','42501','3D000','ETIMEDOUT','ECONNREFUSED'].map(failure)]) {
    const key = discoveryErrorMessage(value);
    assert.equal(en[key], key);
  }
});
