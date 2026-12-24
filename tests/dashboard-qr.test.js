const assert = require('node:assert/strict');
const test = require('node:test');

const { qrToMatrix } = require('../src/dashboard/qr');

test('QR renderer returns a square matrix with dark and light modules', () => {
  const matrix = qrToMatrix('synthetic-whatsapp-link-code');

  assert.ok(matrix.length >= 21);
  assert.ok(matrix.every((row) => row.length === matrix.length));
  assert.ok(matrix.some((row) => row.includes(true)));
  assert.ok(matrix.some((row) => row.includes(false)));
});
