const DEFAULT_ALLOWED_PROXY_HOSTS = ['cnj.jus.br', 'www.cnj.jus.br', 'pje.jus.br', 'pdpj.jus.br'];

function parseBoolean(value, defaultValue = false) {
  if (value === undefined || value === null || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'sim', 'on'].includes(String(value).trim().toLowerCase());
}

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function validateIdentifier(value, fieldName = 'identificador') {
  const candidate = String(value || '').trim();
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(candidate)) {
    throw new Error(`${fieldName} invalido: use apenas letras, numeros e underscore, iniciando por letra ou underscore.`);
  }
  return candidate;
}

function getDbSchema() {
  return validateIdentifier(process.env.DB_SCHEMA || 'saj', 'DB_SCHEMA');
}

function getAllowedProxyHosts() {
  const configured = (process.env.CNJ_PROXY_ALLOWED_HOSTS || '')
    .split(',')
    .map(host => host.trim().toLowerCase())
    .filter(Boolean);
  return configured.length > 0 ? configured : DEFAULT_ALLOWED_PROXY_HOSTS;
}

function validateProxyTarget(rawUrl, allowedHosts = getAllowedProxyHosts()) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('URL invalida.');
  }

  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('Protocolo nao permitido.');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!allowedHosts.includes(hostname)) {
    throw new Error('Dominio nao autorizado no proxy.');
  }

  parsed.username = '';
  parsed.password = '';
  parsed.hash = '';
  return parsed.toString();
}

function validateUsuario(value) {
  const usuario = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9._-]{1,15}$/.test(usuario)) {
    throw new Error('cdusuinclusao deve conter 1 a 15 caracteres: letras, numeros, ponto, underscore ou hifen.');
  }
  return usuario;
}

function parseAreas(value, defaultAreas = [2, 3, 4, 5, 6, 7]) {
  const rawAreas = Array.isArray(value)
    ? value
    : String(value || defaultAreas.join(',')).split(',');

  const areas = rawAreas
    .map(area => Number(area))
    .filter(area => Number.isInteger(area) && area > 0 && area <= 9999);

  if (areas.length === 0) {
    throw new Error('Informe ao menos uma area valida.');
  }

  return [...new Set(areas)];
}

function publicError(err, status = 400) {
  return {
    status,
    body: { erro: err && err.message ? err.message : 'Requisicao invalida.' }
  };
}

function shouldExposeDiagnostics() {
  if (!isProduction()) return true;
  return parseBoolean(process.env.ENABLE_DIAGNOSTICS, false);
}

function requireDiagnosticAccess(req, res, next) {
  if (!shouldExposeDiagnostics()) {
    return res.status(404).json({ erro: 'Recurso nao encontrado.' });
  }

  const expectedKey = process.env.DIAGNOSTIC_API_KEY;
  if (isProduction() && !expectedKey) {
    return res.status(403).json({ erro: 'Diagnosticos exigem DIAGNOSTIC_API_KEY em producao.' });
  }

  if (expectedKey && req.get('X-API-Key') !== expectedKey) {
    return res.status(401).json({ erro: 'Chave de API invalida.' });
  }

  return next();
}

function requireApiKeyIfConfigured(req, res, next) {
  const expectedKey = process.env.API_KEY;
  if (!expectedKey) return next();

  if (req.get('X-API-Key') !== expectedKey) {
    return res.status(401).json({ erro: 'Chave de API invalida.' });
  }

  return next();
}

module.exports = {
  DEFAULT_ALLOWED_PROXY_HOSTS,
  getAllowedProxyHosts,
  getDbSchema,
  isProduction,
  parseAreas,
  parseBoolean,
  publicError,
  requireApiKeyIfConfigured,
  requireDiagnosticAccess,
  shouldExposeDiagnostics,
  validateIdentifier,
  validateProxyTarget,
  validateUsuario
};
