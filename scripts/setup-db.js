// scripts/setup-db.js
// Apenas valida conexão e acesso às tabelas existentes do SAJ

require('dotenv').config();
const { pool, testarConexao } = require('../src/db/pool');
const { getDbSchema } = require('../src/utils/security');

const SCHEMA  = getDbSchema();
const DB_USER = process.env.DB_USER   || 'postgres';

const TABELAS = [
  'espjassunto',
  'espjassuntointegra',
  'espjvincassintegra',
  'espjvincassarea'
];

async function setup() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  SAJ Assuntos CNJ — Verificação de acesso');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  try {
    await testarConexao();
    console.log(`  Usuário : ${DB_USER}`);
    console.log(`  Schema  : ${SCHEMA}\n`);
  } catch (err) {
    console.error(`  ✗ Falha na conexão: ${err.message}`);
    console.error('  Verifique DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD no .env\n');
    process.exit(1);
  }

  let erros = 0;
  for (const tabela of TABELAS) {
    try {
      const { rows } = await pool.query(
        `SELECT COUNT(*) FROM ${SCHEMA}.${tabela}`
      );
      const total = parseInt(rows[0].count).toLocaleString('pt-BR');
      console.log(`  ✓ ${SCHEMA}.${tabela} — ${total} registros`);
    } catch (err) {
      console.log(`  ✗ ${SCHEMA}.${tabela} — ${err.message}`);
      erros++;
    }
  }

  console.log('');
  if (erros === 0) {
    console.log('  ✓ Tudo OK. Execute: npm start\n');
  } else {
    console.log(`  ✗ ${erros} tabela(s) inacessível(is).`);
    console.log(`  Peça ao DBA para conceder ao usuário "${DB_USER}":`);
    console.log(`  GRANT USAGE ON SCHEMA ${SCHEMA} TO ${DB_USER};`);
    console.log(`  GRANT SELECT, INSERT ON TABLE ${SCHEMA}.espjassunto TO ${DB_USER};`);
    console.log(`  GRANT SELECT, INSERT ON TABLE ${SCHEMA}.espjassuntointegra TO ${DB_USER};`);
    console.log(`  GRANT SELECT, INSERT ON TABLE ${SCHEMA}.espjvincassintegra TO ${DB_USER};`);
    console.log(`  GRANT SELECT, INSERT ON TABLE ${SCHEMA}.espjvincassarea TO ${DB_USER};\n`);
    process.exit(1);
  }

  await pool.end();
}

setup();
