// src/api/importacao-service.js
require('dotenv').config();
const { capturarAssuntosCNJ } = require('../scraper/cnj-scraper');
const { inserirAssuntoCompleto, buscarAssuntosExistentes } = require('../db/assuntos-repo');
const logger = require('../utils/logger');
const { parseAreas, validateUsuario } = require('../utils/security');

let execucaoAtiva = null;
let listaPreview  = [];   // guardada em memória para o frontend consultar

function getExecucaoAtiva() { return execucaoAtiva; }
function getListaPreview()  { return listaPreview;  }

async function executarImportacao(opcoes = {}) {
  if (execucaoAtiva && execucaoAtiva.status === 'em_andamento') {
    throw new Error('Já existe uma importação em andamento.');
  }

  const {
    cdusuinclusao    = process.env.USUARIO_INCLUSAO || 'SAJ',
    areas            = process.env.AREAS_PADRAO || '2,3,4,5,6,7',
    tipoExecucao     = 'MANUAL',
    cdassuntointegra = null,
    somenteMostrar   = false
  } = opcoes;

  const usuarioValidado = validateUsuario(cdusuinclusao);
  const areasValidadas = parseAreas(areas);

  const dtInicio = new Date();
  listaPreview   = [];
  execucaoAtiva  = {
    status: 'em_andamento', dt_inicio: dtInicio, tp_execucao: tipoExecucao,
    qt_capturados: 0, qt_novos: 0, qt_ignorados: 0, qt_erros: 0,
    estrategia: null, progresso: 0, detalhes: []
  };

  try {
    // 1. Capturar do CNJ
    const { assuntos, estrategia, duracao } = await capturarAssuntosCNJ();
    execucaoAtiva.estrategia    = estrategia;
    execucaoAtiva.qt_capturados = assuntos.length;
    logger.info(`Captura: ${assuntos.length} assuntos via "${estrategia}" em ${duracao}s`);

    // 2. Identificar novos vs existentes (sempre, em ambos os modos)
    const cds       = assuntos.map(a => a.cdassunto).filter(Boolean);
    const jaExistem = await buscarAssuntosExistentes(cds);

    // Montar lista de preview com status para o frontend
    listaPreview = assuntos.map(a => ({
      cdassunto:          a.cdassunto,
      nuassuntoformatado: a.nuassuntoformatado || String(a.cdassunto),
      deassunto:          a.deassunto,
      deassuntoconsulta:  a.deassuntoconsulta || '',
      cdassuntopai:       a.cdassuntopai || null,
      nunivel:            a.nunivel || 1,
      status:             jaExistem.has(a.cdassunto) ? 'existe' : 'novo'
    }));

    const novos = listaPreview.filter(a => a.status === 'novo');
    const assuntosPorCodigo = new Map(assuntos.map(a => [a.cdassunto, a]));
    const previewPorCodigo = new Map(listaPreview.map(a => [a.cdassunto, a]));
    execucaoAtiva.qt_ignorados = listaPreview.length - novos.length;

    logger.info(`${novos.length} novos, ${execucaoAtiva.qt_ignorados} já existem`);

    // Modo simulação: para aqui e devolve o preview
    if (somenteMostrar) {
      execucaoAtiva.qt_novos  = novos.length;
      execucaoAtiva.progresso = 100;
      execucaoAtiva.status    = 'simulado';
      execucaoAtiva.duracao_s = ((Date.now() - dtInicio) / 1000).toFixed(1);
      logger.info(`[SIMULADO] ${novos.length} novos encontrados.`);
      return { ...execucaoAtiva };
    }

    // 3. Inserir apenas os novos
    for (let i = 0; i < novos.length; i++) {
      execucaoAtiva.progresso = Math.round((i / novos.length) * 100);
      const item = assuntosPorCodigo.get(novos[i].cdassunto);
      const previewItem = previewPorCodigo.get(novos[i].cdassunto);
      try {
        const res = await inserirAssuntoCompleto(item, {
          cdusuinclusao: usuarioValidado,
          dtusuinclusao: dtInicio,
          areas: areasValidadas,
          cdassuntointegra
        });
        if (res.ignorado) {
          execucaoAtiva.qt_ignorados++;
          previewItem.status = 'ignorado';
        } else {
          execucaoAtiva.qt_novos++;
          previewItem.status = 'inserido';
          execucaoAtiva.detalhes.push({ cdassunto: item.cdassunto, deassunto: item.deassunto, status: 'inserido' });
        }
      } catch (err) {
        execucaoAtiva.qt_erros++;
        previewItem.status = 'erro';
        execucaoAtiva.detalhes.push({ cdassunto: item.cdassunto, status: 'erro', motivo: err.message });
        logger.error(`Erro ao inserir ${item.cdassunto}: ${err.message}`);
      }
      if ((i + 1) % 50 === 0) logger.info(`Progresso: ${i + 1}/${novos.length}`);
    }

    const durTotal = ((Date.now() - dtInicio) / 1000).toFixed(1);
    execucaoAtiva  = { ...execucaoAtiva, status: 'concluido', progresso: 100, dt_fim: new Date(), duracao_s: durTotal };
    logger.info(`[CONCLUÍDO] Inseridos: ${execucaoAtiva.qt_novos}, Ignorados: ${execucaoAtiva.qt_ignorados}, Erros: ${execucaoAtiva.qt_erros} em ${durTotal}s`);
    return { ...execucaoAtiva };

  } catch (err) {
    execucaoAtiva = { ...execucaoAtiva, status: 'erro', dt_fim: new Date(), ds_erro: err.message };
    logger.error(`[ERRO importação] ${err.message}`);
    throw err;
  }
}

module.exports = { executarImportacao, getExecucaoAtiva, getListaPreview };
