const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const { createPoolConfig } = require('../db-config');

let server;
let baseUrl;

test('configuração Neon é isolada e preserva o fallback PostgreSQL local', () => {
  const localConfig = createPoolConfig({
    PGHOST: 'localhost', PGPORT: '5432', PGDATABASE: 'scorecard-local',
    PGUSER: 'dashboard_user', PGPASSWORD: 'local-secret', PGSSLMODE: 'disable'
  });
  assert.equal(localConfig.host, 'localhost');
  assert.equal(localConfig.database, 'scorecard-local');
  assert.equal(localConfig.password, 'local-secret');
  assert.equal(localConfig.ssl, false);

  const neonConfig = createPoolConfig({
    NEON_DATABASE_URL: 'postgresql://neon.example/scorecard?sslmode=require',
    PGHOST: 'localhost', PGDATABASE: 'scorecard-local', PGPASSWORD: 'local-secret'
  });
  assert.equal(neonConfig.connectionString, 'postgresql://neon.example/scorecard?sslmode=require');
  assert.equal(neonConfig.host, undefined);
  assert.equal(neonConfig.max, 8);
});

async function freePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => listener.listen(0, '127.0.0.1', resolve).once('error', reject));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  return port;
}

async function waitForServer() {
  const deadline = Date.now() + 15000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
      lastError = new Error(`Health check retornou HTTP ${response.status}`);
    } catch (error) { lastError = error; }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw lastError || new Error('Servidor não iniciou no prazo.');
}

before(async () => {
  const port = await freePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
    windowsHide: true
  });
  await waitForServer();
});

after(() => { if (server && server.exitCode == null) server.kill(); });

test('health confirma conexão PostgreSQL', async () => {
  const response = await fetch(`${baseUrl}/api/health`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.status, 'ok');
});

test('página e assets estáticos são servidos pelo Express', async () => {
  const [home, script, style] = await Promise.all([
    fetch(baseUrl),
    fetch(`${baseUrl}/app.js`),
    fetch(`${baseUrl}/styles.css`)
  ]);
  assert.equal(home.status, 200);
  assert.match(await home.text(), /Painel acadêmico/);
  assert.equal(script.status, 200);
  assert.match(await script.text(), /loadOverview/);
  assert.equal(style.status, 200);
});

test('filtros refletem estados, anos e tipos cadastrados', async () => {
  const response = await fetch(`${baseUrl}/api/filters`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.estados.length, 59);
  assert.equal(body.anos.length, 30);
  assert.deepEqual(body.tipos.sort(), ['1', '2', '3']);
});

test('visão geral lê contagens e distribuições reais', async () => {
  const response = await fetch(`${baseUrl}/api/overview`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(Number(body.totais.instituicoes), 12533);
  assert.equal(Number(body.totais.avaliacoes), 45196);
  assert.equal(body.porAno.length, 30);
});

test('instituições aplica paginação, filtros e ordenação permitida', async () => {
  const response = await fetch(`${baseUrl}/api/institutions?page=1&limit=5&sort=ano&direction=desc&state=CA`);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.dados.length, 5);
  assert.ok(body.total > 0);
  assert.ok(body.dados.every(row => row.estado === 'CA'));
  assert.equal(body.limite, 5);
});

test('detalhes, admissões, acreditação e mapa respondem sem alterar dados', async () => {
  const listResponse = await fetch(`${baseUrl}/api/institutions?page=1&limit=1`);
  const institutionId = (await listResponse.json()).dados[0].id;
  const [institutionResponse, admissionsResponse, agenciesResponse, mapResponse] = await Promise.all([
    fetch(`${baseUrl}/api/institutions/${institutionId}`),
    fetch(`${baseUrl}/api/admissions?de=2001&ate=2024&state=CA`),
    fetch(`${baseUrl}/api/accreditation`),
    fetch(`${baseUrl}/api/map?limit=10`)
  ]);
  assert.equal(institutionResponse.status, 200);
  assert.ok((await institutionResponse.json()).nome);
  const admissions = await admissionsResponse.json();
  assert.equal(admissionsResponse.status, 200);
  assert.ok(admissions.resumo.total > 0);
  assert.equal(agenciesResponse.status, 200);
  assert.equal((await agenciesResponse.json()).length, 40);
  const map = await mapResponse.json();
  assert.equal(mapResponse.status, 200);
  assert.ok(map.dados.length <= 10);
  assert.ok(map.dados.every(row => row.latitude != null && row.longitude != null));
});

test('identificador inválido é rejeitado e rota desconhecida retorna 404', async () => {
  const [badId, badFilter, missing] = await Promise.all([
    fetch(`${baseUrl}/api/institutions/not-an-id`),
    fetch(`${baseUrl}/api/institutions?limit=10000`),
    fetch(`${baseUrl}/api/not-a-route`)
  ]);
  assert.equal(badId.status, 400);
  assert.equal(badFilter.status, 400);
  assert.equal(missing.status, 404);
});
