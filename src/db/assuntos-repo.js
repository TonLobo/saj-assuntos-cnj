// src/db/assuntos-repo.js
require('dotenv').config();
const { pool } = require('./pool');
const logger = require('../utils/logger');
const { getDbSchema, parseAreas, validateUsuario } = require('../utils/security');

const SCHEMA = getDbSchema();

// ─── Validação de inteiro PostgreSQL antes de qualquer INSERT ────────────────
const INT4_MAX = 2147483647;
function validarInt(val, campo) {
  if (val === null || val === undefined) return null;
  const n = typeof val === 'number' ? val : parseInt(String(val), 10);
  if (isNaN(n) || n > INT4_MAX || n < 0) {
    throw new Error(`Valor inválido para campo "${campo}": "${val}"`);
  }
  return n;
}



async function assuntoExiste(cdassunto, nuassuntoformatado, deassunto) {
  const { rows } = await pool.query(
    `SELECT cdassunto, nuassuntoformatado, deassunto
     FROM ${SCHEMA}.espjassunto
     WHERE cdassunto = $1
        OR nuassuntoformatado = $2
        OR LOWER(deassunto) = LOWER($3)
     LIMIT 1`,
    [cdassunto, nuassuntoformatado, deassunto]
  );
  return rows.length > 0 ? rows[0] : null;
}

async function assuntoIntegraExiste(cdassunto, nuassuntoformatado, client = pool) {
  const { rows } = await client.query(
    `SELECT cdassunto FROM ${SCHEMA}.espjassuntointegra
     WHERE cdassunto = $1 OR nuassuntoformatado = $2 LIMIT 1`,
    [cdassunto, nuassuntoformatado]
  );
  return rows.length > 0;
}

async function vincAssIntegraExiste(cdassunto, cdassuntointegra, client = pool) {
  const { rows } = await client.query(
    `SELECT 1 FROM ${SCHEMA}.espjvincassintegra
     WHERE cdassunto = $1 AND cdassuntointegra = $2 LIMIT 1`,
    [cdassunto, cdassuntointegra]
  );
  return rows.length > 0;
}

async function vincAreaExiste(cdassunto, cdarea, client = pool) {
  const { rows } = await client.query(
    `SELECT 1 FROM ${SCHEMA}.espjvincassarea
     WHERE cdassunto = $1 AND cdarea = $2 LIMIT 1`,
    [cdassunto, cdarea]
  );
  return rows.length > 0;
}

// ─── Batch: quais cdassunto já existem ───────────────────────────────────────

async function buscarAssuntosExistentes(cdassuntos) {
  if (!cdassuntos || cdassuntos.length === 0) return new Set();

  // Filtra apenas inteiros válidos antes de enviar ao banco
  const ints = cdassuntos.filter(function(n) {
    return Number.isInteger(n) && n > 0 && n <= 2147483647;
  });
  if (ints.length === 0) return new Set();

  const { rows } = await pool.query(
    `SELECT cdassunto FROM ${SCHEMA}.espjassunto WHERE cdassunto = ANY($1::int[])`,
    [ints]
  );
  return new Set(rows.map(function(r) { return r.cdassunto; }));
}

// ─── Inserts ──────────────────────────────────────────────────────────────────

async function inserirEspjAssunto(client, d) {
  await client.query(`
    INSERT INTO ${SCHEMA}.espjassunto (
      deassunto, cdassuntopai, cdassunto, flforauso, nuassuntoformatado, nunivel,
      deassuntoconsulta, nuassuntoordem, flselecionavel, dtusuinclusao, cdusuinclusao,
      tpinflocalfato, tpinfdatafato, flpermitecad, flpermitedistsec, flbuscalitisp,
      flisentoirrf, cddirf, cddirfpj, cdassuntounif, cdassuntounifpai, deassuntocomp,
      nuordenacao, deartigo, dedisplegal, deglossario, flpermiteinscda, cdriscoprocesso,
      flobrigarisco, flsugerevalorped, tpsugestaovalorped, vlsugestaopedido
    ) VALUES (
      $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,
      $17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32
    )`,
    [
      d.deassunto,
      d.cdassuntopai          || null,
      d.cdassunto,
      d.flforauso             || 'N',
      d.nuassuntoformatado,
      d.nunivel               || 4,
      d.deassuntoconsulta     || null,
      d.nuassuntoordem        || String(d.cdassunto).padStart(11, '0'),
      d.flselecionavel        || 'S',
      d.dtusuinclusao         || new Date(),
      (d.cdusuinclusao        || 'SAJ').padEnd(15, ' '),
      d.tpinflocalfato        || 'N',
      d.tpinfdatafato         || 'N',
      d.flpermitecad          || 'N',
      d.flpermitedistsec      || 'S',
      d.flbuscalitisp         || 'N',
      d.flisentoirrf          || 'N',
      null, null,
      d.cdassuntounif         || d.cdassunto,
      d.cdassuntounifpai      || d.cdassuntopai || null,
      d.deassuntocomp         || null,
      d.nuordenacao           || null,
      d.deartigo              || null,
      d.dedisplegal           || null,
      d.deglossario           || null,
      d.flpermiteinscda       || 'N',
      null,
      'N',
      d.flsugerevalorped      || 'N',
      d.tpsugestaovalorped    || 0,
      d.vlsugestaopedido      || 0.00
    ]
  );
}

async function inserirEspjAssuntoIntegra(client, d) {
  await client.query(`
    INSERT INTO ${SCHEMA}.espjassuntointegra (
      cdassunto, cdassuntopai, nuassuntoformatado, nuassuntoordem,
      deassunto, deassuntoconsulta, deassuntocomp, flforauso,
      flselecionavel, cdusuinclusao, dtusuinclusao, cdtpassuntointegra,
      nunivel, flprimeirograu, flsegundograu, flturmarecursal
    ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)`,
    [
      d.cdassunto,
      d.cdassuntopai          || null,
      d.nuassuntoformatado,
      d.nuassuntoordem        || String(d.cdassunto).padStart(11, '0'),
      d.deassunto,
      d.deassuntoconsulta     || null,
      d.deassuntocomp         || null,
      d.flforauso             || 'N',
      d.flselecionavel        || 'S',
      d.cdusuinclusao         || null,
      d.dtusuinclusao         || null,
      d.cdtpassuntointegra    || 1,
      d.nunivel               || 4,
      d.flprimeirograu        || 'S',
      d.flsegundograu         || 'S',
      d.flturmarecursal       || 'S'
    ]
  );
}

async function inserirVincAssIntegra(client, cdassunto, cdassuntointegra) {
  await client.query(
    `INSERT INTO ${SCHEMA}.espjvincassintegra (cdassunto, cdassuntointegra) VALUES ($1,$2)`,
    [cdassunto, cdassuntointegra]
  );
}

async function inserirVincArea(client, cdassunto, cdarea, cdusuinclusao, dtusuinclusao) {
  await client.query(
    `INSERT INTO ${SCHEMA}.espjvincassarea (cdassunto, cdarea, cdusuinclusao, dtusuinclusao, flsugerida)
     VALUES ($1,$2,$3,$4,'N')`,
    [cdassunto, cdarea, (cdusuinclusao || 'SAJ').padEnd(15, ' '), dtusuinclusao || new Date()]
  );
}

// ─── Operação principal com transação ────────────────────────────────────────

async function inserirAssuntoCompleto(assunto, opcoes = {}) {
  const {
    cdusuinclusao    = process.env.USUARIO_INCLUSAO || 'SAJ',
    dtusuinclusao    = new Date(),
      areas            = (process.env.AREAS_PADRAO || '2,3,4,5,6,7').split(',').map(Number),
    cdassuntointegra = null,
    cdtpassuntointegra = 1,
    flprimeirograu   = 'S',
    flsegundograu    = 'S',
    flturmarecursal  = 'S'
  } = opcoes;
  const usuarioValidado = validateUsuario(cdusuinclusao);
  const areasValidadas = parseAreas(areas);

  const resultado = {
    cdassunto: assunto.cdassunto,
    deassunto: assunto.deassunto,
    espjassunto: null,
    espjassuntointegra: null,
    vincassintegra: [],
    vincassarea: [],
    ignorado: false,
    motivo: null
  };

  // Validação de inteiros antes de qualquer query
  try {
    assunto.cdassunto    = validarInt(assunto.cdassunto,    'cdassunto');
    assunto.cdassuntopai = assunto.cdassuntopai != null ? validarInt(assunto.cdassuntopai, 'cdassuntopai') : null;
    assunto.nunivel      = assunto.nunivel      != null ? validarInt(assunto.nunivel,      'nunivel')      : 4;
  } catch (err) {
    resultado.ignorado = true;
    resultado.motivo   = `Dados inválidos: ${err.message}`;
    logger.warn(`[INVÁLIDO] ${JSON.stringify(assunto)}: ${err.message}`);
    return resultado;
  }

  // Validação prévia fora da transação
  const existente = await assuntoExiste(
    assunto.cdassunto,
    assunto.nuassuntoformatado || String(assunto.cdassunto),
    assunto.deassunto
  );
  if (existente) {
    resultado.ignorado = true;
    resultado.motivo = `Já existe: cdassunto=${existente.cdassunto}`;
    logger.warn(`[IGNORADO] ${assunto.cdassunto} — ${resultado.motivo}`);
    return resultado;
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const dados = { ...assunto, cdusuinclusao: usuarioValidado, dtusuinclusao };

    // 1. espjassunto
    await inserirEspjAssunto(client, dados);
    resultado.espjassunto = 'inserido';
    logger.info(`[+] espjassunto: ${assunto.cdassunto} — ${assunto.deassunto}`);

    // 2. espjassuntointegra
    const jaIntegra = await assuntoIntegraExiste(
      assunto.cdassunto,
      assunto.nuassuntoformatado || String(assunto.cdassunto),
      client
    );
    if (!jaIntegra) {
      await inserirEspjAssuntoIntegra(client, { ...dados, cdtpassuntointegra, flprimeirograu, flsegundograu, flturmarecursal });
      resultado.espjassuntointegra = 'inserido';
      logger.info(`[+] espjassuntointegra: ${assunto.cdassunto}`);
    } else {
      resultado.espjassuntointegra = 'já existia';
    }

    // 3. espjvincassintegra
    if (cdassuntointegra) {
      const jaVinc = await vincAssIntegraExiste(assunto.cdassunto, cdassuntointegra, client);
      if (!jaVinc) {
        await inserirVincAssIntegra(client, assunto.cdassunto, cdassuntointegra);
        resultado.vincassintegra.push({ cdassuntointegra, status: 'inserido' });
      }
    }

    // 4. espjvincassarea
    for (const cdarea of areasValidadas) {
      const jaArea = await vincAreaExiste(assunto.cdassunto, cdarea, client);
      if (!jaArea) {
        await inserirVincArea(client, assunto.cdassunto, cdarea, usuarioValidado, dtusuinclusao);
        resultado.vincassarea.push({ cdarea, status: 'inserido' });
      }
    }

    await client.query('COMMIT');
    logger.info(`[OK] Assunto ${assunto.cdassunto} inserido.`);
    return resultado;

  } catch (err) {
    await client.query('ROLLBACK');
    resultado.ignorado = true;
    resultado.motivo = `Erro: ${err.message}`;
    logger.error(`[ERRO] Rollback ${assunto.cdassunto}: ${err.message}`);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  assuntoExiste,
  buscarAssuntosExistentes,
  inserirAssuntoCompleto
};
