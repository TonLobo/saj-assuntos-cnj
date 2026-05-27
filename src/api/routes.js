// src/api/routes.js
const express = require('express');
const router  = express.Router();
const { executarImportacao, getExecucaoAtiva, getListaPreview } = require('./importacao-service');
const { assuntoExiste, buscarAssuntosExistentes } = require('../db/assuntos-repo');
const { pool } = require('../db/pool');
const logger = require('../utils/logger');
const {
  getDbSchema,
  isProduction,
  parseAreas,
  requireApiKeyIfConfigured,
  requireDiagnosticAccess,
  validateUsuario
} = require('../utils/security');

const SCHEMA = getDbSchema();

function errorBody(err, fallback = 'Erro interno do servidor') {
  const body = { erro: fallback };
  if (!isProduction() && err && err.message) body.detalhe = err.message;
  return body;
}

// ─── Health check ─────────────────────────────────────────────────────────────
router.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', banco: 'conectado', ts: new Date() });
  } catch (err) {
    res.status(503).json({ status: 'erro', banco: 'desconectado', ...errorBody(err, 'Banco desconectado') });
  }
});

// ─── Diagnóstico: amostra bruta do CNJ (útil para depurar colunas) ────────────
// GET /api/diagnostico/cnj — retorna primeiras linhas da tabela capturada
router.use('/diagnostico', requireDiagnosticAccess);

router.get('/diagnostico/cnj', async (req, res) => {
  try {
    const axios   = require('axios');
    const cheerio = require('cheerio');
    const HEADERS = {
      'User-Agent':      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
      'Accept':          'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'Referer':         'https://www.cnj.jus.br/'
    };
    const url = 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar';
    const r   = await axios.get(url, { headers: HEADERS, timeout: 30000 });
    const $   = cheerio.load(r.data);

    // Retorna estrutura de todas as tabelas encontradas
    const tabelas = [];
    $('table').each(function(i, t) {
      const ths  = $(t).find('th').map(function(j,h){ return $(h).text().trim(); }).get();
      const rows = [];
      $(t).find('tr').slice(1, 6).each(function(j, tr) {  // primeiras 5 linhas
        const cols = $(tr).find('td').map(function(k,td){ return $(td).text().trim().substring(0, 60); }).get();
        if (cols.length > 0) rows.push(cols);
      });
      tabelas.push({ indice: i, cabecalhos: ths, primeiras_linhas: rows });
    });

    res.json({ status: 'ok', url_cnj: url, tabelas });
  } catch (err) {
    res.status(500).json({ erro: err.message, status_http: err.response ? err.response.status : null });
  }
});

// ─── Iniciar importação manual ────────────────────────────────────────────────
// POST /api/importacao/iniciar
// Body: { cdusuinclusao, areas, somenteMostrar }
router.post('/importacao/iniciar', requireApiKeyIfConfigured, async (req, res) => {
  try {
    const {
      cdusuinclusao  = process.env.USUARIO_INCLUSAO || 'SAJ',
      areas          = [2, 3, 4, 5, 6, 7],
      somenteMostrar = false,
      cdassuntointegra = null
    } = req.body || {};

    const usuarioValidado = validateUsuario(cdusuinclusao);
    const areasValidadas = parseAreas(areas);
    const execucaoAtual = getExecucaoAtiva();
    if (execucaoAtual && execucaoAtual.status === 'em_andamento') {
      return res.status(409).json({ erro: 'Ja existe uma importacao em andamento.' });
    }

    logger.info(`API: Importacao solicitada por ${usuarioValidado}`);

    // Responde imediatamente e processa em background
    res.json({
      mensagem: 'Importação iniciada em background. Consulte /api/importacao/status para acompanhar.',
      tp_execucao: 'MANUAL',
      usuario: usuarioValidado
    });

    // Executa assíncrono
    executarImportacao({
      cdusuinclusao: usuarioValidado,
      areas: areasValidadas,
      somenteMostrar,
      cdassuntointegra,
      tipoExecucao: 'MANUAL'
    }).catch(err => logger.error(`Importação background erro: ${err.message}`));

  } catch (err) {
    logger.error(`POST /importacao/iniciar: ${err.message}`);
    res.status(400).json({ erro: err.message });
  }
});

// ─── Status da execução atual ─────────────────────────────────────────────────
router.get('/importacao/status', (req, res) => {
  const execucao = getExecucaoAtiva();
  if (!execucao) {
    return res.json({ status: 'ocioso', mensagem: 'Nenhuma importação em andamento.' });
  }
  res.json(execucao);
});

// ─── Lista completa do preview (novos + existentes) ───────────────────────────
router.get('/importacao/preview', (req, res) => {
  const lista = getListaPreview();
  res.json({ total: lista.length, itens: lista });
});



// ─── Teste sajax: busca filhos de um nó via montarArvoreUtils ─────────────────
// GET /api/diagnostico/sajax-filhos?cd=899&margem=0
router.get('/diagnostico/sajax-filhos', async (req, res) => {
  try {
    const axios   = require('axios');
    const cheerio = require('cheerio');
    const cd      = req.query.cd     || '899';
    const margem  = req.query.margem || '0';
    const SAJAX_URL = 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar';
    const HEADERS = {
      'User-Agent':       'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Content-Type':     'application/x-www-form-urlencoded',
      'X-Requested-With': 'XMLHttpRequest',
      'Referer':          'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'
    };

    const payload = `rs=montarArvoreUtils&rst=&rsrnd=${Date.now()}&rsargs[]=arvorePublica&rsargs[]=${cd}&rsargs[]=${margem}&rsargs[]=A`;
    const r = await axios.post(SAJAX_URL, payload, { headers: HEADERS, timeout: 20000, responseType: 'arraybuffer', validateStatus: () => true });
    const txt = Buffer.from(r.data).toString('latin1');

    // Extrai HTML dos filhos
    const idxPlus  = txt.indexOf('+:');
    const idxMinus = txt.indexOf('-:');
    let htmlFilhos = null;
    let erro = null;

    if (idxPlus >= 0) {
      const conteudo = txt.substring(idxPlus + 2).replace(/^\s*/, '');
      // Parser caracter a caracter para extrair string JS com escapes
      const mInicio = conteudo.match(/^var\s+\w+\s*=\s*(['"])/);
      if (mInicio) {
        const quote = mInicio[1];
        const inicio = conteudo.indexOf(quote) + 1;
        let resultado = '';
        let i = inicio;
        while (i < conteudo.length) {
          const c = conteudo[i];
          if (c === '\\') {
            const next = conteudo[i+1];
            if (next === quote)     { resultado += quote; i += 2; }
            else if (next === '\\') { resultado += '\\';  i += 2; }
            else if (next === 'n')  { resultado += '\n';  i += 2; }
            else if (next === 't')  { resultado += '\t';  i += 2; }
            else if (next === 'r')  { resultado += '\r';  i += 2; }
            else if (next === '"')  { resultado += '"';   i += 2; }
            else if (next === "'")  { resultado += "'";   i += 2; }
            else                    { resultado += c;     i++; }
          } else if (c === quote) {
            break;
          } else {
            resultado += c; i++;
          }
        }
        htmlFilhos = resultado.length > 0 ? resultado : null;
      } else {
        htmlFilhos = conteudo;
      }
    } else if (idxMinus >= 0) {
      erro = txt.substring(idxMinus + 2, idxMinus + 200);
    }

    // Extrai pares código/nome do HTML
    const pares = [];
    if (htmlFilhos) {
      const $ = cheerio.load(htmlFilhos);
      $('td.sequencialItem').each(function(i, td) {
        const codTxt = $(td).text().trim();
        const nome   = $(td).next('td').text().trim().substring(0, 80);
        pares.push({ codigo: codTxt, nome: nome });
      });
    }

    res.json({
      cd_pai: cd, margem, status_http: r.status,
      resposta_raw: txt.substring(0, 500),
      tem_filhos: idxPlus >= 0,
      erro_sajax: erro,
      pares_extraidos: pares,
      total_filhos: pares.length
    });
  } catch(err) {
    res.status(500).json({ erro: err.message });
  }
});

// ─── Diagnóstico: estrutura de links do CNJ ───────────────────────────────────
router.get('/diagnostico/cnj-links', async (req, res) => {
  try {
    const axios   = require('axios');
    const cheerio = require('cheerio');
    const HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'Referer': 'https://www.cnj.jus.br/'
    };

    // Busca a página raiz
    const r = await axios.get(
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar',
      { headers: HEADERS, timeout: 30000, responseType: 'arraybuffer' }
    );
    const html = Buffer.from(r.data).toString('latin1');
    const $ = cheerio.load(html);

    // Coleta todos os links href da página
    const links = [];
    $('a[href]').each(function(i, a) {
      const href = $(a).attr('href') || '';
      const txt  = $(a).text().trim().substring(0, 60);
      if (href && (href.includes('assunto') || href.includes('sgt') || href.includes('cod'))) {
        links.push({ texto: txt, href: href });
      }
    });

    // Coleta também os onclick e data-* que possam ter navegação
    const onclicks = [];
    $('[onclick]').each(function(i, el) {
      const oc = $(el).attr('onclick') || '';
      const txt = $(el).text().trim().substring(0, 40);
      if (oc) onclicks.push({ texto: txt, onclick: oc.substring(0, 150) });
    });

    // HTML bruto das primeiras 500 chars de cada linha com número
    const amostras = [];
    $('td').each(function(i, td) {
      const txt = $(td).text().trim();
      if (/^\d{2,6}$/.test(txt)) {
        const htmlTd = $.html(td).substring(0, 300);
        amostras.push({ codigo: txt, html: htmlTd });
        if (amostras.length >= 5) return false;
      }
    });

    res.json({ total_links: links.length, links: links.slice(0, 30), onclicks: onclicks.slice(0, 20), amostras_td_codigo: amostras });
  } catch (err) {
    res.status(500).json(errorBody(err));
  }
});

// ─── Diagnóstico: testa busca de filhos de um assunto ────────────────────────
// GET /api/diagnostico/cnj-filhos?pai=899
router.get('/diagnostico/cnj-filhos', async (req, res) => {
  try {
    const axios   = require('axios');
    const cheerio = require('cheerio');
    const pai = req.query.pai || '899';
    const HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'Referer': 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'
    };

    const candidatos = [
      { method: 'GET', url: `https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?cod_assunto_pai=${pai}&chk_forauso=S&submit=Pesquisar` },
      { method: 'GET', url: `https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar&cod_assunto_pai=${pai}` },
      { method: 'GET', url: `https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?cod_assunto_pai=${pai}&chk_forauso=S` },
      { method: 'POST', url: 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php', body: `cod_assunto_pai=${pai}&chk_forauso=S&submit=Pesquisar` },
    ];

    const resultados = [];
    for (let i = 0; i < candidatos.length; i++) {
      const c = candidatos[i];
      try {
        let r;
        if (c.method === 'GET') {
          r = await axios.get(c.url, { headers: HEADERS, timeout: 15000, responseType: 'arraybuffer', validateStatus: () => true });
        } else {
          r = await axios.post(c.url, c.body, { headers: Object.assign({}, HEADERS, { 'Content-Type': 'application/x-www-form-urlencoded' }), timeout: 15000, responseType: 'arraybuffer', validateStatus: () => true });
        }
        const html = Buffer.from(r.data).toString('latin1');
        const $ = cheerio.load(html);
        const seqs    = $('.sequencialItem').map((i,el) => $(el).text().trim()).get();
        const expands = $('[onclick*="expandir"]').map((i,el) => $(el).attr('onclick')).get();
        const selecs  = $('[onclick*="selecionar"]').map((i,el) => `${$(el).attr('onclick')}|||${$(el).text().trim().substring(0,40)}`).get();
        const idxSeq  = html.indexOf('sequencialItem');
        resultados.push({
          method: c.method, url: c.url, body: c.body || '',
          status: r.status, bytes: html.length,
          sequencialItems: seqs.slice(0, 15),
          expandirOnclicks: expands.slice(0, 10),
          selecionarOnclicks: selecs.slice(0, 10),
          amostraHtml: idxSeq >= 0 ? html.substring(Math.max(0, idxSeq-20), idxSeq+600) : html.substring(500, 1000)
        });
      } catch(e) {
        resultados.push({ method: c.method, url: c.url, erro: e.message });
      }
    }
    res.json({ pai_testado: pai, resultados });
  } catch (err) {
    res.status(500).json(errorBody(err));
  }
});

// ─── Diagnóstico: lê arvore.js completo e extrai endpoint de filhos ──────────
router.get('/diagnostico/cnj-arvore-js', async (req, res) => {
  try {
    const axios = require('axios');
    const HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Referer': 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php',
      'Accept': '*/*'
    };

    // arvore.js completo
    const r1 = await axios.get('https://www.cnj.jus.br/sgt/utils/arvore/arvore.js', { headers: HEADERS, timeout: 15000, responseType: 'arraybuffer', validateStatus: () => true });
    const arvoreJS = Buffer.from(r1.data).toString('utf8');

    // itemUtils.js completo
    const r2 = await axios.get('https://www.cnj.jus.br/sgt/itens/itemUtils.js', { headers: HEADERS, timeout: 15000, responseType: 'arraybuffer', validateStatus: () => true });
    const itemJS = Buffer.from(r2.data).toString('utf8');

    // consulta_publica_assuntos.php — extrai scripts inline completos
    const cheerio = require('cheerio');
    const r3 = await axios.get('https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar', { headers: HEADERS, timeout: 20000, responseType: 'arraybuffer', validateStatus: () => true });
    const html = Buffer.from(r3.data).toString('latin1');
    const $ = cheerio.load(html);
    const scriptsInline = [];
    $('script:not([src])').each(function(i, s) { scriptsInline.push($(s).html() || ''); });

    res.json({
      arvore_js: { status: r1.status, conteudo: arvoreJS },
      item_utils_js: { status: r2.status, conteudo: itemJS },
      scripts_inline_pagina: scriptsInline
    });
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

router.get('/diagnostico/cnj-js', async (req, res) => {
  try {
    const axios = require('axios');
    const HEADERS = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Referer': 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php',
      'Accept': '*/*'
    };

    const resultado = {};

    // Busca os JS que podem revelar o endpoint
    const jsUrls = [
      'https://www.cnj.jus.br/sgt/utils/arvore/arvore.js',
      'https://www.cnj.jus.br/sgt/itens/itemUtils.js',
      'https://www.cnj.jus.br/sgt/js/geral.js'
    ];
    resultado.scripts = {};
    for (var i = 0; i < jsUrls.length; i++) {
      try {
        const r = await axios.get(jsUrls[i], { headers: HEADERS, timeout: 10000, responseType: 'arraybuffer', validateStatus: function(){ return true; } });
        resultado.scripts[jsUrls[i]] = { status: r.status, conteudo: Buffer.from(r.data).toString('utf8').substring(0, 2000) };
      } catch(e) {
        resultado.scripts[jsUrls[i]] = { erro: e.message };
      }
    }

    // Testa POST sajax com diferentes payloads (padrão: rs=funcao&rst=&rsargs[]=cod)
    const postEndpoints = [
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php',
      'https://www.cnj.jus.br/sgt/itens/itemUtils.php',
      'https://www.cnj.jus.br/sgt/utils/arvore/arvore.php',
    ];
    const sajaxPayloads = [
      'rs=buscarFilhos&rst=&rsargs[]=899&rsargs[]=A',
      'rs=getFilhos&rst=&rsargs[]=899',
      'rs=expandir&rst=&rsargs[]=899&rsargs[]=S',
      'rs=buscarAssuntosFilhos&rst=&rsargs[]=899',
      'cod_assunto_pai=899&chk_forauso=S&submit=Pesquisar',
    ];

    resultado.testes_post = [];
    for (var i = 0; i < postEndpoints.length; i++) {
      for (var j = 0; j < sajaxPayloads.length; j++) {
        try {
          const r = await axios.post(postEndpoints[i], sajaxPayloads[j], {
            headers: Object.assign({}, HEADERS, { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }),
            timeout: 8000, responseType: 'arraybuffer', validateStatus: function(){ return true; }
          });
          const body = Buffer.from(r.data).toString('latin1');
          resultado.testes_post.push({
            url: postEndpoints[i], payload: sajaxPayloads[j],
            status: r.status, body: body.substring(0, 300)
          });
        } catch(e) {
          resultado.testes_post.push({ url: postEndpoints[i], payload: sajaxPayloads[j], erro: e.message });
        }
      }
    }

    res.json(resultado);
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});
router.get('/diagnostico/cnj-ajax', async (req, res) => {
  try {
    const axios   = require('axios');
    const HEADERS_BASE = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml,*/*;q=0.8',
      'Accept-Language': 'pt-BR,pt;q=0.9',
      'Referer': 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'
    };

    // Busca scripts da página para encontrar endpoint AJAX
    const cheerio = require('cheerio');
    const r0 = await axios.get(
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar',
      { headers: HEADERS_BASE, timeout: 30000, responseType: 'arraybuffer' }
    );
    const html = Buffer.from(r0.data).toString('latin1');
    const $ = cheerio.load(html);

    const scripts_src = [];
    $('script[src]').each(function(i, s) { scripts_src.push($(s).attr('src')); });

    const scripts_inline = [];
    $('script:not([src])').each(function(i, s) {
      const txt = $(s).html() || '';
      if (txt.includes('arvore') || txt.includes('ajax') || txt.includes('expandir') ||
          txt.includes('filhos') || txt.includes('.php') || txt.includes('url')) {
        scripts_inline.push(txt.substring(0, 1000));
      }
    });

    // Testa candidatos de endpoint AJAX com cod 899 (DIREITO CIVIL)
    const candidatos = [
      'https://www.cnj.jus.br/sgt/sgt_tabela.php?cod_tabela_pai=899&tipo=A',
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?cod_assunto_pai=899&chk_forauso=S',
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&cod_assunto=899',
      'https://www.cnj.jus.br/sgt/ajax_assuntos.php?cod=899',
      'https://www.cnj.jus.br/sgt/arvore_assuntos.php?cod=899&tipo=A',
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?chk_forauso=S&submit=Pesquisar&cod_pai=899',
      'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php?cod_pai=899&tipo=A&chk_forauso=S',
    ];

    const testes = [];
    for (var i = 0; i < candidatos.length; i++) {
      try {
        const tr = await axios.get(candidatos[i], {
          headers: Object.assign({}, HEADERS_BASE, { 'X-Requested-With': 'XMLHttpRequest' }),
          timeout: 8000, responseType: 'arraybuffer', validateStatus: function() { return true; }
        });
        const body = Buffer.from(tr.data).toString('latin1').substring(0, 400);
        testes.push({ url: candidatos[i], status: tr.status, primeiros_chars: body });
      } catch(e) {
        testes.push({ url: candidatos[i], status: 'ERRO', erro: e.message });
      }
    }

    res.json({ scripts_src, scripts_inline, testes_ajax: testes });
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

router.get('/assunto/:cdassunto/verificar', async (req, res) => {
  try {
    const cd = parseInt(req.params.cdassunto);
    if (isNaN(cd)) return res.status(400).json({ erro: 'cdassunto inválido' });
    const existente = await assuntoExiste(cd, String(cd), '');
    res.json({ cdassunto: cd, existe: !!existente, dados: existente });
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

// ─── Estatísticas do banco ────────────────────────────────────────────────────
router.get('/stats', async (req, res) => {
  try {
    const queries = await Promise.all([
      pool.query(`SELECT COUNT(*) FROM ${SCHEMA}.espjassunto WHERE flforauso = 'N'`),
      pool.query(`SELECT COUNT(*) FROM ${SCHEMA}.espjassunto`),
      pool.query(`SELECT COUNT(*) FROM ${SCHEMA}.espjassuntointegra`),
      pool.query(`SELECT COUNT(*) FROM ${SCHEMA}.espjvincassarea`),
      pool.query(`SELECT MAX(dtusuinclusao) AS ultima FROM ${SCHEMA}.espjassunto`)
    ]);

    res.json({
      espjassunto: {
        total:  parseInt(queries[1].rows[0].count),
        ativos: parseInt(queries[0].rows[0].count)
      },
      espjassuntointegra: {
        total: parseInt(queries[2].rows[0].count)
      },
      espjvincassarea: {
        total: parseInt(queries[3].rows[0].count)
      },
      ultima_inclusao: queries[4].rows[0].ultima
    });
  } catch (err) {
    res.status(500).json({ erro: err.message });
  }
});

// ─── Inserção manual de assunto único ────────────────────────────────────────
// POST /api/assunto  — para uso do frontend (inserção pontual)
router.post('/assunto', requireApiKeyIfConfigured, async (req, res) => {
  try {
    const {
      assunto,
      cdusuinclusao,
      areas,
      cdassuntointegra,
      cdtpassuntointegra,
      flprimeirograu,
      flsegundograu,
      flturmarecursal
    } = req.body;

    if (!assunto?.cdassunto || !assunto?.deassunto) {
      return res.status(400).json({ erro: 'cdassunto e deassunto são obrigatórios' });
    }

    const { inserirAssuntoCompleto } = require('../db/assuntos-repo');
    const resultado = await inserirAssuntoCompleto(assunto, {
      cdusuinclusao: validateUsuario(cdusuinclusao || process.env.USUARIO_INCLUSAO || 'SAJ'),
      dtusuinclusao: new Date(),
      areas: parseAreas(areas || [2, 3, 4, 5, 6, 7]),
      cdassuntointegra,
      cdtpassuntointegra,
      flprimeirograu,
      flsegundograu,
      flturmarecursal
    });

    if (resultado.ignorado) {
      return res.status(409).json({ mensagem: 'Assunto ignorado', motivo: resultado.motivo, resultado });
    }

    res.status(201).json({ mensagem: 'Assunto inserido com sucesso', resultado });

  } catch (err) {
    logger.error(`POST /assunto: ${err.message}`);
    const status = /obrigat.rio|deve conter|area valida/i.test(err.message) ? 400 : 500;
    res.status(status).json(status === 400 ? { erro: err.message } : errorBody(err));
  }
});

module.exports = router;
