// src/scraper/cnj-scraper.js
// Captura TODA a árvore de assuntos do CNJ via sajax (montarArvoreUtils)
require('dotenv').config();
const axios   = require('axios');
const cheerio = require('cheerio');
const xml2js  = require('xml2js');
const logger  = require('../utils/logger');

const BASE_URL    = process.env.CNJ_SGT_URL || 'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php';
const SAJAX_URL   = BASE_URL + '?chk_forauso=S&submit=Pesquisar';
const TIMEOUT     = parseInt(process.env.CNJ_REQUEST_TIMEOUT  || '30000');
const DELAY_MS    = parseInt(process.env.CNJ_REQUEST_DELAY_MS || '800');
const MAX_RETRIES = parseInt(process.env.CNJ_MAX_RETRIES      || '3');

const HEADERS_BASE = {
  'User-Agent':      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Accept':          'text/html,application/xhtml+xml,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9',
  'Referer':         'https://www.cnj.jus.br/sgt/consulta_publica_assuntos.php'
};

const HEADERS_SAJAX = Object.assign({}, HEADERS_BASE, {
  'Content-Type':    'application/x-www-form-urlencoded',
  'X-Requested-With':'XMLHttpRequest'
});

// ─── Inteiro seguro ───────────────────────────────────────────────────────────
const INT4_MAX = 2147483647;
function toIntSafe(val) {
  if (val === null || val === undefined || val === '') return null;
  var str = String(val).trim();
  if (/[eE.]/.test(str)) return null;
  var limpo = str.replace(/[^\d]/g, '');
  if (!limpo) return null;
  var num = parseInt(limpo, 10);
  if (isNaN(num) || num > INT4_MAX || num < 0) return null;
  return num;
}

// ─── Correção de encoding Latin-1 → UTF-8 ────────────────────────────────────
function fixEncoding(buf) {
  // Tenta UTF-8 primeiro
  var utf8 = buf.toString('utf8');
  // Se tem sequências típicas de Latin1 mal interpretadas, converte
  if (utf8.includes('Ã') || utf8.includes('â€')) {
    var latin = buf.toString('latin1');
    // Reinterpreta: bytes latin1 como UTF-8
    try {
      var reconv = Buffer.from(latin, 'latin1').toString('utf8');
      if (/[ãàáâäçéèêëíõóôúü]/i.test(reconv)) return reconv;
    } catch(e) {}
    return latin;
  }
  return utf8;
}

function sanitizar(txt) {
  if (!txt) return '';
  txt = txt.trim().replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ');
  // Tenta corrigir double-encoding
  if (/[\u0080-\u00ff]/.test(txt)) {
    try {
      var reconv = Buffer.from(txt, 'latin1').toString('utf8');
      if (/[ãàáâäçéèêëíõóôúü]/i.test(reconv)) return reconv.trim();
    } catch(e) {}
  }
  return txt;
}

function sleep(ms) {
  return new Promise(function(res) { setTimeout(res, ms); });
}

// ─── HTTP com retry ───────────────────────────────────────────────────────────
async function get(url, tentativa) {
  if (!tentativa) tentativa = 1;
  try {
    var r = await axios.get(url, { headers: HEADERS_BASE, timeout: TIMEOUT, responseType: 'arraybuffer', validateStatus: function(){ return true; } });
    r.text = fixEncoding(Buffer.from(r.data));
    return r;
  } catch(err) {
    if (tentativa < MAX_RETRIES) { await sleep(DELAY_MS * tentativa); return get(url, tentativa + 1); }
    throw err;
  }
}

async function post(payload, tentativa) {
  if (!tentativa) tentativa = 1;
  try {
    var r = await axios.post(SAJAX_URL, payload, { headers: HEADERS_SAJAX, timeout: TIMEOUT, responseType: 'arraybuffer', validateStatus: function(){ return true; } });
    r.text = fixEncoding(Buffer.from(r.data));
    return r;
  } catch(err) {
    if (tentativa < MAX_RETRIES) { await sleep(DELAY_MS * tentativa); return post(payload, tentativa + 1); }
    throw err;
  }
}

// ─── Extrai pares (código, nome) de uma página HTML do SGT ───────────────────
// Usa o padrão real: <td class='sequencialItem'>COD</td><td onclick="selecionarElemento('COD')">NOME</td>
function extrairParesDaPagina(html, mapa) {
  var $ = cheerio.load(html);
  $('td.sequencialItem').each(function(i, td) {
    var cod = sanitizar($(td).text());
    var cd  = toIntSafe(cod);
    if (!cd) return;
    if (mapa[cd]) return; // já existe

    // TD seguinte tem o nome
    var tdNome = $(td).next('td');
    var nome = tdNome.length ? sanitizar(tdNome.text()) : '';
    if (!nome || nome.length < 2) return;

    // Extrai pai do onclick do TR pai
    var pai = null;
    var trId = $(td).closest('table').attr('id') || '';
    var mPai = trId.match(/arvorePublicaId(\d+)/);
    // O pai está no summary='arvorePublicaFilhoDo{pai}' da table
    var summary = $(td).closest('table').attr('summary') || '';
    // ex: summary='arvorePublicaFilhoDo' — o pai está na margem/estrutura HTML
    // melhor: extraímos o nível pelo marginLeft do style
    var style = $(td).closest('table').attr('style') || '';
    var mMarg = style.match(/margin-left:\s*(\d+)px/);
    var margem = mMarg ? parseInt(mMarg[1]) : 0;
    var nivel  = Math.round(margem / 19) + 1;

    mapa[cd] = { cdassunto: cd, deassunto: nome, nunivel: nivel, cdassuntopai: null };
  });
}

// ─── Chama sajax montarArvoreUtils para buscar filhos de um nó ───────────────
// Retorna HTML dos filhos ou null se não houver
async function buscarFilhos(cdPai, margem) {
  if (margem === undefined) margem = 0;
  var payload = 'rs=montarArvoreUtils'
    + '&rst='
    + '&rsrnd=' + Date.now()
    + '&rsargs[]=arvorePublica'
    + '&rsargs[]=' + cdPai
    + '&rsargs[]=' + margem
    + '&rsargs[]=A';

  var r = await post(payload);
  var txt = r.text || '';

  // Resposta: "+:var res = 'HTML';" ou "-:erro"
  var idx = txt.indexOf('+:');
  if (idx === -1) return null;

  // Pega tudo após o "+:\n" (pula o prefixo de status)
  // Pode ter um \n após "+:" ou direto a declaração var
  var conteudoApos = txt.substring(idx + 2).trimLeft();
  var htmlFilhos = extrairHTMLDaRespostaSajax(conteudoApos);
  return htmlFilhos || null;
}

// Extrai o HTML da resposta sajax decodificando a string JS corretamente.
// O CNJ retorna: var res = 'HTML COM \' ESCAPADAS E \" ESCAPADAS';
// Não podemos usar regex simples pois a string contém \' internos.
function extrairHTMLDaRespostaSajax(txt) {
  txt = txt.trim();

  // Encontra o início: var xxx = ' ou var xxx = "
  var mInicio = txt.match(/^var\s+\w+\s*=\s*(['"])/);
  if (!mInicio) {
    // Fallback: se é HTML direto
    if (txt.includes('<td') || txt.includes('<table')) return txt;
    return null;
  }

  var quote = mInicio[1]; // ' ou "
  var inicio = txt.indexOf(quote) + 1;
  var resultado = '';
  var i = inicio;

  // Percorre caracter a caracter, respeitando escapes
  while (i < txt.length) {
    var c = txt[i];
    if (c === '\\') {
      // Sequência de escape
      var next = txt[i + 1];
      if (next === quote)      { resultado += quote; i += 2; }
      else if (next === '\\')  { resultado += '\\';  i += 2; }
      else if (next === 'n')   { resultado += '\n';  i += 2; }
      else if (next === 't')   { resultado += '\t';  i += 2; }
      else if (next === 'r')   { resultado += '\r';  i += 2; }
      else if (next === '"')   { resultado += '"';   i += 2; }
      else if (next === "'")   { resultado += "'";   i += 2; }
      else                     { resultado += c;     i++; }
    } else if (c === quote) {
      // Fim da string
      break;
    } else {
      resultado += c;
      i++;
    }
  }

  return resultado.length > 0 ? resultado : null;
}

// ─── Estratégia principal: navega a árvore recursivamente via sajax ──────────
async function capturarArvoreCompleta() {
  logger.info('Iniciando captura da árvore completa via sajax...');
  var mapa = {}; // cdassunto → objeto

  // 1. Busca página raiz para obter os 22 nós raiz
  logger.info('Buscando nós raiz...');
  var r0 = await get(SAJAX_URL);
  extrairParesDaPagina(r0.text, mapa);
  var raizes = Object.keys(mapa).map(function(k) { return parseInt(k); });
  logger.info('Nós raiz encontrados: ' + raizes.length + ' — ' + raizes.join(', '));

  // 2. Para cada raiz, expande recursivamente
  var fila = raizes.map(function(cd) { return { cd: cd, margem: 0, nivel: 1 }; });
  var processados = 0;
  var semFilhos   = 0;

  while (fila.length > 0) {
    var item = fila.shift();
    await sleep(DELAY_MS);

    try {
      var htmlFilhos = await buscarFilhos(item.cd, item.margem);
      if (!htmlFilhos) {
        semFilhos++;
        continue;
      }

      // Extrai os filhos do HTML retornado
      var mapaAntes = Object.keys(mapa).length;
      extrairParesDaPagina(htmlFilhos, mapa);
      var mapaDepois = Object.keys(mapa).length;
      var novosFilhos = mapaDepois - mapaAntes;

      if (novosFilhos > 0) {
        // Determina a margem dos filhos (nível atual + 1 → margem atual + 19)
        var margemFilho = (item.nivel) * 19;
        // Adiciona filhos novos à fila
        var $ = cheerio.load(htmlFilhos);
        $('td.sequencialItem').each(function(i, td) {
          var cd = toIntSafe(sanitizar($(td).text()));
          if (cd && !fila.find(function(f){ return f.cd === cd; })) {
            fila.push({ cd: cd, margem: margemFilho, nivel: item.nivel + 1 });
          }
        });
        logger.debug('  ' + item.cd + ' → ' + novosFilhos + ' filhos | fila: ' + fila.length);
      }

      processados++;
      if (processados % 100 === 0) {
        logger.info('Progresso: ' + processados + ' nós processados | ' + Object.keys(mapa).length + ' assuntos | fila: ' + fila.length);
      }
    } catch(err) {
      logger.warn('Erro ao buscar filhos de ' + item.cd + ': ' + err.message);
    }
  }

  // 3. Converte mapa para array e completa campos
  var assuntos = Object.values(mapa).map(function(a) {
    return {
      cdassunto:          a.cdassunto,
      cdassuntopai:       a.cdassuntopai,
      nuassuntoformatado: String(a.cdassunto),
      nunivel:            a.nunivel || 1,
      deassunto:          a.deassunto,
      deassuntoconsulta:  a.deassunto,
      flforauso:          'N',
      flselecionavel:     'S'
    };
  });

  logger.info('Árvore capturada: ' + assuntos.length + ' assuntos | ' + semFilhos + ' folhas (sem filhos)');
  return assuntos;
}

// ─── Estratégia 2: XML oficial ────────────────────────────────────────────────
async function capturarViaXML() {
  var XML_BASE = process.env.CNJ_XML_BASE_URL || 'https://www.cnj.jus.br/sgt/versoes_tabelas';
  logger.info('Tentando XML oficial...');
  var urls = [
    XML_BASE + '/assuntos_processuais.xml',
    XML_BASE + '/assuntos.xml',
    'https://www.cnj.jus.br/sgt/versoes_tabelas/assuntos_processuais.xml'
  ];
  for (var i = 0; i < urls.length; i++) {
    try {
      var r = await get(urls[i]);
      if (r.text && r.text.includes('<assunto')) {
        var assuntos = await parsearXML(r.text);
        if (assuntos.length > 0) { logger.info('XML ok: ' + assuntos.length); return assuntos; }
      }
    } catch(e) { logger.warn('XML falhou: ' + urls[i] + ' — ' + e.message); }
  }
  throw new Error('XML indisponível.');
}

async function parsearXML(xmlStr) {
  var parser  = new xml2js.Parser({ explicitArray: false, ignoreAttrs: false });
  var resultado = await parser.parseStringPromise(xmlStr);
  var raiz  = resultado.tabela || resultado.assuntos || resultado.root;
  var lista = (raiz && (raiz.assunto || raiz.item)) || [];
  var items = Array.isArray(lista) ? lista : [lista];
  var assuntos = [];
  for (var i = 0; i < items.length; i++) {
    try {
      var item  = items[i];
      var attrs = (item && item.$) || {};
      var codRaw = attrs.codigo || item.codigo || item.cdassunto;
      var nome   = sanitizar(attrs.nome || item.nome || item.deassunto || item.descricao || '');
      var paiRaw = attrs.codigoPai || item.codigopai || item.cdassuntopai;
      var nivRaw = attrs.nivel || item.nivel || item.nunivel;
      var ativo  = attrs.ativo || item.ativo || item.flforauso;
      if (!codRaw || !nome) continue;
      if (ativo === 'N' || ativo === 'false') continue;
      var cd  = toIntSafe(String(codRaw));
      var pai = toIntSafe(String(paiRaw || ''));
      if (!cd) continue;
      assuntos.push({ cdassunto: cd, cdassuntopai: pai, nuassuntoformatado: String(cd),
        nunivel: toIntSafe(String(nivRaw || '1')) || 1, deassunto: nome,
        deassuntoconsulta: nome, flforauso: 'N', flselecionavel: 'S' });
    } catch(e) { logger.warn('XML item ignorado: ' + e.message); }
  }
  return assuntos;
}

// ─── Orquestrador ─────────────────────────────────────────────────────────────
async function capturarAssuntosCNJ() {
  var inicio = Date.now();
  logger.info('=== Iniciando captura CNJ — árvore completa ===');

  var estrategias = [
    { nome: 'XML oficial',         fn: capturarViaXML         },
    { nome: 'Árvore sajax (HTTP)', fn: capturarArvoreCompleta }
  ];

  for (var i = 0; i < estrategias.length; i++) {
    try {
      logger.info('Tentando: ' + estrategias[i].nome);
      var assuntos = await estrategias[i].fn();
      if (assuntos && assuntos.length > 0) {
        var duracao = ((Date.now() - inicio) / 1000).toFixed(1);
        logger.info('"' + estrategias[i].nome + '" ok — ' + assuntos.length + ' assuntos em ' + duracao + 's.');
        for (var k = 0; k < Math.min(3, assuntos.length); k++) {
          logger.info('  [amostra] cd=' + assuntos[k].cdassunto + ' niv=' + assuntos[k].nunivel + ' "' + assuntos[k].deassunto + '"');
        }
        return { assuntos: assuntos, estrategia: estrategias[i].nome, duracao: duracao };
      }
    } catch(err) {
      logger.warn('"' + estrategias[i].nome + '" falhou: ' + err.message);
    }
  }
  throw new Error('Todas as estratégias falharam.');
}

module.exports = { capturarAssuntosCNJ };
