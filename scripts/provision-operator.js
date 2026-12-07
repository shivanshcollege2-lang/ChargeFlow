const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { openDatabase } = require('../src/database');

const email = (process.env.OPERATOR_EMAIL || '').trim().toLowerCase();
const name = (process.env.OPERATOR_NAME || '').trim();
const password = process.env.OPERATOR_PASSWORD || '';
if (process.env.OPERATOR_PROVISIONING !== 'I_UNDERSTAND') {
  console.error('Set OPERATOR_PROVISIONING=I_UNDERSTAND to explicitly enable operator provisioning.');
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || name.length < 2 || name.length > 80
  || !/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).{12,72}$/.test(password)
  || Buffer.byteLength(password, 'utf8') > 72) {
  console.error('Provide OPERATOR_NAME, OPERATOR_EMAIL and a strong 12-72 character OPERATOR_PASSWORD.');
  process.exit(1);
}

const db = openDatabase();
try {
  const result = db.prepare(`
    INSERT INTO users(id, name, email, password_hash, role, created_at)
    VALUES (?, ?, ?, ?, 'operator', ?)
  `).run(crypto.randomUUID(), name, email, bcrypt.hashSync(password, 12), new Date().toISOString());
  if (Number(result.changes) !== 1) throw new Error('Operator account was not created.');
  console.log('Operator account provisioned.');
} catch (error) {
  if (error.code === 'ERR_SQLITE_CONSTRAINT_UNIQUE') {
    console.error('That email address already has an account; no role changes were made.');
  } else {
    console.error('Operator account provisioning failed.');
    console.error(error.message);
  }
  process.exitCode = 1;
} finally {
  db.close();
}
