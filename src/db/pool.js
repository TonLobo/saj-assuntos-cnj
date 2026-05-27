// src/db/pool.js
require('dotenv').config();
const { Pool } = require('pg');
const logger = require('../utils/logger');

const pool = new Pool({
  host:     process.env.DB_HOST     || 'localhost',
  port:     parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME     || 'saj',
  user:     process.env.DB_USER     || 'postgres',
  password: process.env.DB_PASSWORD || '',
  min:      parseInt(process.env.DB_POOL_MIN || '2'),
  max:      parseInt(process.env.DB_POOL_MAX || '10'),
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

pool.on('connect', () => logger.debug('Nova conexão PostgreSQL estabelecida'));
pool.on('error', (err) => logger.error(`Erro inesperado no pool PostgreSQL: ${err.message}`));

async function testarConexao() {
  const client = await pool.connect();
  try {
    const res = await client.query('SELECT NOW() as agora, version() as versao');
    logger.info(`Banco conectado — PostgreSQL ${res.rows[0].versao.split(' ')[1]} — ${res.rows[0].agora}`);
    return true;
  } finally {
    client.release();
  }
}

module.exports = { pool, testarConexao };
