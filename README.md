# SAJ Assuntos CNJ - Backend

Backend para capturar assuntos do CNJ e inserir registros novos nas tabelas existentes do SAJ Procuradorias.

## Principais cuidados de segurança

- O proxy `/proxy/cnj` aceita apenas hosts explicitamente permitidos.
- Rotas `/api/diagnostico/*` ficam bloqueadas em produção, salvo configuração expressa.
- Endpoints de escrita podem exigir `X-API-Key` quando `API_KEY` estiver configurada.
- `DB_SCHEMA` é validado antes de ser usado em SQL.
- Detalhes de erros internos não são expostos em produção.

## Tabelas utilizadas

| Tabela | Operação |
|---|---|
| `espjassunto` | SELECT + INSERT |
| `espjassuntointegra` | SELECT + INSERT |
| `espjvincassintegra` | SELECT + INSERT |
| `espjvincassarea` | SELECT + INSERT |

Nenhuma tabela é criada. O sistema apenas insere registros novos.

## Requisitos

- Node.js `>=20.18.1`
- PostgreSQL acessível pelo usuário configurado

## Instalação

```bash
npm install
cp .env.example .env
npm run verificar
npm start
```

## Uso direto

```bash
npm run capturar -- --simular
npm run capturar -- --usuario SAJ
npm run capturar -- --usuario SAJ --areas 2,3,4,5
```

## Variáveis de ambiente

| Variável | Descrição | Padrão |
|---|---|---|
| `NODE_ENV` | Ambiente da aplicação | `development` |
| `API_HOST` | Host HTTP | `0.0.0.0` |
| `API_PORT` | Porta HTTP | `3001` |
| `API_KEY` | Chave opcional para endpoints de escrita | vazio |
| `CORS_ORIGINS` | Origens CORS separadas por vírgula | `http://localhost:3000` |
| `DB_HOST` | Host PostgreSQL | `localhost` |
| `DB_PORT` | Porta PostgreSQL | `5432` |
| `DB_NAME` | Banco | `saj` |
| `DB_USER` | Usuário | `postgres` |
| `DB_PASSWORD` | Senha | vazio |
| `DB_SCHEMA` | Schema validado por identificador SQL seguro | `saj` |
| `DB_POOL_MIN` | Mínimo de conexões | `2` |
| `DB_POOL_MAX` | Máximo de conexões | `10` |
| `USUARIO_INCLUSAO` | `cdusuinclusao` padrão | `SAJ` |
| `AREAS_PADRAO` | Áreas vinculadas | `2,3,4,5,6,7` |
| `CRON_EXPRESSAO` | Frequência automática | `0 2 * * 1` |
| `CRON_TIMEZONE` | Fuso do cron | `America/Sao_Paulo` |
| `SCHEDULER_ATIVO` | Liga o agendamento | `true` |
| `CNJ_PROXY_ALLOWED_HOSTS` | Hosts permitidos no proxy | `cnj.jus.br,www.cnj.jus.br,pje.jus.br,pdpj.jus.br` |
| `ENABLE_DIAGNOSTICS` | Libera `/api/diagnostico/*` em produção | `false` |
| `DIAGNOSTIC_API_KEY` | Chave para diagnóstico em produção | vazio |
| `LOG_LEVEL` | Nível de log | `info` |
| `LOG_DIR` | Diretório dos logs | `./logs` |

## API REST

| Método | Rota | Descrição |
|---|---|---|
| GET | `/api/health` | Status do serviço e banco |
| POST | `/api/importacao/iniciar` | Inicia captura/importação |
| GET | `/api/importacao/status` | Progresso |
| GET | `/api/importacao/preview` | Lista capturada com status |
| GET | `/api/assunto/:cd/verificar` | Verifica se existe |
| POST | `/api/assunto` | Insere assunto único |
| GET | `/api/stats` | Contagens das tabelas |
| GET | `/api/scheduler` | Status do agendamento |

## Qualidade

```bash
npm run check
npm test
```

`npm run check` valida a sintaxe dos arquivos JavaScript do projeto. `npm test` roda os testes nativos do Node.js.
