// src/scripts/captura-manual.js
// Executa uma captura manual direto pelo terminal
// Uso: node src/scripts/captura-manual.js [--usuario SAJ] [--areas 2,3,4] [--simular]

require('dotenv').config();
const { testarConexao } = require('../db/pool');
const { executarImportacao } = require('../api/importacao-service');
const logger = require('../utils/logger');
const { parseAreas, validateUsuario } = require('../utils/security');

const args = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};

const usuario   = validateUsuario(getArg('--usuario', process.env.USUARIO_INCLUSAO || 'SAJ'));
const areasStr  = getArg('--areas',   process.env.AREAS_PADRAO || '2,3,4,5,6,7');
const simular   = args.includes('--simular');
const areas     = parseAreas(areasStr);

async function main() {
  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  SAJ Assuntos CNJ — Captura Manual');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Usuário  : ${usuario}`);
  console.log(`  Áreas    : ${areas.join(', ')}`);
  console.log(`  Modo     : ${simular ? 'SIMULAÇÃO (sem inserir)' : 'PRODUÇÃO'}`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  await testarConexao();

  const resultado = await executarImportacao({
    cdusuinclusao: usuario,
    areas,
    somenteMostrar: simular,
    tipoExecucao: 'MANUAL'
  });

  console.log('\n━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('  RESULTADO');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`  Status      : ${resultado.status}`);
  console.log(`  Capturados  : ${resultado.qt_capturados}`);
  console.log(`  Inseridos   : ${resultado.qt_novos}`);
  console.log(`  Ignorados   : ${resultado.qt_ignorados}`);
  console.log(`  Erros       : ${resultado.qt_erros}`);
  console.log(`  Estratégia  : ${resultado.estrategia}`);
  console.log(`  Duração     : ${resultado.duracao_s}s`);
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━\n');

  process.exit(0);
}

main().catch(err => {
  logger.error(err.message);
  console.error('\n[ERRO FATAL]', err.message);
  process.exit(1);
});
