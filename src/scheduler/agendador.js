// src/scheduler/agendador.js
// Gerencia o agendamento automático da captura via cron

require('dotenv').config();
const { CronJob } = require('cron');
const { executarImportacao } = require('../api/importacao-service');
const logger = require('../utils/logger');
const { parseAreas, validateUsuario } = require('../utils/security');

const CRON_EXPRESSAO = process.env.CRON_EXPRESSAO  || '0 2 * * 1';  // Toda segunda, 02:00
const TIMEZONE       = process.env.CRON_TIMEZONE   || 'America/Sao_Paulo';
const ATIVO          = process.env.SCHEDULER_ATIVO  !== 'false';

let jobAtivo = null;

function calcularProximaExecucao(expressao) {
  try {
    const job = new CronJob(expressao, () => {}, null, false, TIMEZONE);
    return job.nextDate().toJSDate();
  } catch {
    return null;
  }
}

function iniciarScheduler() {
  if (!ATIVO) {
    logger.info('Scheduler desativado (SCHEDULER_ATIVO=false).');
    return null;
  }

  try {
    jobAtivo = new CronJob(
      CRON_EXPRESSAO,
      async () => {
        const proxima = calcularProximaExecucao(CRON_EXPRESSAO);
        logger.info(`=== EXECUÇÃO AUTOMÁTICA INICIADA === Próxima: ${proxima?.toLocaleString('pt-BR') || 'N/A'}`);
        try {
          await executarImportacao({
            cdusuinclusao: validateUsuario(process.env.USUARIO_INCLUSAO || 'SAJ'),
            areas: parseAreas(process.env.AREAS_PADRAO || '2,3,4,5,6,7'),
            tipoExecucao: 'AUTOMATICO'
          });
        } catch (err) {
          logger.error(`Execução automática falhou: ${err.message}`);
        }
      },
      null,   // onComplete
      true,   // start imediatamente
      TIMEZONE
    );

    const proxima = jobAtivo.nextDate().toJSDate();
    logger.info(`Scheduler ativo. Cron: "${CRON_EXPRESSAO}" | Fuso: ${TIMEZONE}`);
    logger.info(`Próxima execução automática: ${proxima.toLocaleString('pt-BR')}`);

    return jobAtivo;
  } catch (err) {
    logger.error(`Erro ao iniciar scheduler: ${err.message}`);
    return null;
  }
}

function pararScheduler() {
  if (jobAtivo) {
    jobAtivo.stop();
    logger.info('Scheduler parado.');
    jobAtivo = null;
  }
}

function statusScheduler() {
  if (!jobAtivo) return { ativo: false, mensagem: 'Scheduler não iniciado' };
  return {
    ativo:          true,
    cron:           CRON_EXPRESSAO,
    timezone:       TIMEZONE,
    proxima_execucao: jobAtivo.nextDate().toJSDate()
  };
}

module.exports = { iniciarScheduler, pararScheduler, statusScheduler };
