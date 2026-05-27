// src/server.js
// Servidor principal — Express + CORS + Helmet + Rate Limit + Scheduler

require('dotenv').config();
const express    = require('express');
const cors       = require('cors');
const helmet     = require('helmet');
const rateLimit  = require('express-rate-limit');
const { testarConexao } = require('./db/pool');
const routes     = require('./api/routes');
const { iniciarScheduler, statusScheduler } = require('./scheduler/agendador');
const logger     = require('./utils/logger');
const { isProduction, validateProxyTarget } = require('./utils/security');

const app  = express();
const PORT = parseInt(process.env.API_PORT || '3001');
const HOST = process.env.API_HOST || '0.0.0.0';

// ─── Origens CORS permitidas ──────────────────────────────────────────────────
const origensPermitidas = (process.env.CORS_ORIGINS || 'http://localhost:3000')
  .split(',')
  .map(s => s.trim());

if (isProduction() && origensPermitidas.includes('*')) {
  throw new Error('CORS_ORIGINS nao pode usar "*" em producao.');
}

// ─── Middlewares ──────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "base-uri": ["'self'"],
      "frame-ancestors": ["'none'"],
      "form-action": ["'self'"],
      "script-src": ["'self'", "'unsafe-inline'"],
      "style-src": ["'self'", "'unsafe-inline'"],
      "img-src": ["'self'", "data:"],
      "connect-src": ["'self'"]
    }
  },
  crossOriginEmbedderPolicy: false
}));

app.use(cors({
  origin: (origin, callback) => {
    // Permite requests sem origin (Postman, curl, Node-to-Node)
    if (!origin) return callback(null, true);
    if (origensPermitidas.includes(origin) || origensPermitidas.includes('*')) {
      return callback(null, true);
    }
    logger.warn(`CORS bloqueado: ${origin}`);
    callback(new Error(`Origem não permitida pelo CORS: ${origin}`));
  },
  methods: ['GET', 'POST', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key']
}));

// Rate limiting — proteção contra uso excessivo
const limiter = rateLimit({
  windowMs: 60 * 1000,        // 1 minuto
  max: 60,                     // 60 req/min por IP
  standardHeaders: true,
  legacyHeaders: false,
  message: { erro: 'Muitas requisições. Aguarde 1 minuto.' }
});
app.use('/api', limiter);
app.use('/proxy/cnj', limiter);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// Log de todas as requisições
app.use((req, res, next) => {
  logger.debug(`${req.method} ${req.path} — ${req.ip}`);
  next();
});

// ─── Proxy reverso simples para o CNJ (evita CORS no frontend) ───────────────
// GET /proxy/cnj?url=<url_encodada>
app.get('/proxy/cnj', async (req, res) => {
  const axios = require('axios');
  if (!req.query.url) return res.status(400).json({ erro: 'Parametro url obrigatorio' });

  try {
    const targetUrl = validateProxyTarget(req.query.url);
    const response = await axios.get(targetUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Referer': 'https://www.cnj.jus.br/'
      },
      timeout: 30000,
      responseType: 'arraybuffer',
      maxRedirects: 0,
      validateStatus: status => status >= 200 && status < 300
    });

    res.set('Content-Type', response.headers['content-type'] || 'text/plain');
    res.send(response.data);
  } catch (err) {
    logger.error(`Proxy CNJ erro: ${err.message}`);
    const status = err.message && err.message.includes('autorizado')
      ? 403
      : err.message && (err.message.includes('URL invalida') || err.message.includes('Protocolo'))
        ? 400
        : 502;
    res.status(status).json({ erro: 'Proxy falhou ao acessar o recurso solicitado.' });
  }
});

// ─── Frontend estático ────────────────────────────────────────────────────────
const path = require('path');
app.use(express.static(path.join(__dirname, 'public')));

// ─── Rotas da API ─────────────────────────────────────────────────────────────
app.use('/api', routes);

// Rota raiz → abre o dashboard
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ─── Rota do scheduler (status + controle) ────────────────────────────────────
app.get('/api/scheduler', (req, res) => res.json(statusScheduler()));

// ─── Handler de erros global ──────────────────────────────────────────────────
app.use((err, req, res, _next) => {
  logger.error(`Erro nao tratado: ${err.message}`);
  const body = { erro: 'Erro interno do servidor' };
  if (!isProduction()) body.detalhe = err.message;
  res.status(500).json(body);
});

// ─── Inicialização ────────────────────────────────────────────────────────────
async function iniciar() {
  logger.info('SAJ Assuntos CNJ — Backend v1.0.0');
  logger.info('Verificando conexão com banco de dados...');

  try {
    await testarConexao();
  } catch (err) {
    logger.error(`Falha ao conectar no banco: ${err.message}`);
    logger.error('Verifique as variáveis DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD no .env');
    process.exit(1);
  }

  app.listen(PORT, HOST, () => {
    logger.info(`Servidor rodando em http://${HOST}:${PORT}`);
    logger.info(`CORS permitido para: ${origensPermitidas.join(', ')}`);
    iniciarScheduler();
  });
}

// Graceful shutdown
process.on('SIGTERM', () => { logger.info('SIGTERM recebido. Encerrando...'); process.exit(0); });
process.on('SIGINT',  () => { logger.info('SIGINT recebido. Encerrando...');  process.exit(0); });

iniciar();

module.exports = app;
