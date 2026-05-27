const test = require('node:test');
const assert = require('node:assert/strict');

const {
  parseAreas,
  validateIdentifier,
  validateProxyTarget,
  validateUsuario
} = require('../src/utils/security');

test('validateProxyTarget accepts only exact allowed hosts', () => {
  assert.equal(
    validateProxyTarget('https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'),
    'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'
  );

  assert.throws(
    () => validateProxyTarget('https://evil.example/path?next=www.cnj.jus.br'),
    /Dominio nao autorizado/
  );
});

test('validateProxyTarget rejects unsupported protocols and strips credentials/hash', () => {
  assert.throws(() => validateProxyTarget('file:///etc/passwd'), /Protocolo nao permitido/);

  assert.equal(
    validateProxyTarget('https://user:pass@cnj.jus.br/sgt/#secret'),
    'https://cnj.jus.br/sgt/'
  );
});

test('validateIdentifier protects SQL identifiers', () => {
  assert.equal(validateIdentifier('saj_2026', 'DB_SCHEMA'), 'saj_2026');
  assert.throws(() => validateIdentifier('saj;drop table x', 'DB_SCHEMA'), /DB_SCHEMA invalido/);
});

test('validateUsuario and parseAreas normalize API input', () => {
  assert.equal(validateUsuario('saj_01'), 'SAJ_01');
  assert.deepEqual(parseAreas(['2', 2, 3, 'abc', -1]), [2, 3]);
  assert.throws(() => validateUsuario('usuario com espaco'), /cdusuinclusao/);
  assert.throws(() => parseAreas(['abc']), /area valida/);
});
