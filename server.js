require('dotenv').config();
const express = require('express');
const path = require('node:path');
const { Pool } = require('pg');
const { createPoolConfig } = require('./db-config');

const app = express();
const pool = new Pool(createPoolConfig());

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const validNumber = (value, min, max) => value !== undefined && /^\d+$/.test(String(value)) && Number(value) >= min && Number(value) <= max;
const boundedInt = (value, fallback, min, max) => validNumber(value, min, max) ? Number(value) : fallback;
const selectedYear = (value) => validNumber(value, 1996, 2025) ? Number(value) : null;
const selectedState = (value) => typeof value === 'string' && /^[A-Za-z]{2}$/.test(value) ? value.toUpperCase() : null;
const selectedType = (value) => ['1', '2', '3'].includes(String(value)) ? String(value) : null;
const badQuery = (res, name, detail) => res.status(400).json({ erro: `Parâmetro ${name} inválido. ${detail}` });

// All application transactions are explicitly read-only; the dashboard never mutates source data.
async function readQuery(text, values = []) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    const result = await client.query(text, values);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

app.get('/api/health', asyncRoute(async (_req, res) => {
  await readQuery('SELECT 1');
  res.json({ status: 'ok', banco: process.env.NEON_DATABASE_URL || process.env.DATABASE_URL ? 'Neon/PostgreSQL' : process.env.PGDATABASE });
}));

app.get('/api/filters', asyncRoute(async (_req, res) => {
  const [states, years, types, dates] = await Promise.all([
    readQuery('SELECT sigla_do_estado AS sigla, regiao FROM public.estado ORDER BY sigla_do_estado'),
    readQuery('SELECT id_ano AS id, ano FROM public.ano_corte ORDER BY ano DESC'),
    readQuery('SELECT DISTINCT tipo_instituicao AS tipo FROM public.instituicao WHERE tipo_instituicao IS NOT NULL ORDER BY tipo_instituicao'),
    readQuery('SELECT min(data_avaliacao) AS minimo, max(data_avaliacao) AS maximo FROM public.possui_desempenho')
  ]);
  res.json({ estados: states.rows, anos: years.rows, tipos: types.rows.map(row => row.tipo), avaliacoes: dates.rows[0] });
}));

app.get('/api/overview', asyncRoute(async (_req, res) => {
  const [totals, years, states, types, agencies] = await Promise.all([
    readQuery(`SELECT (SELECT count(*) FROM public.instituicao) AS instituicoes,
      (SELECT count(*) FROM public.estado) AS estados,
      (SELECT count(*) FROM public.agencia_acreditadora) AS agencias,
      (SELECT count(*) FROM public.possui_desempenho) AS avaliacoes,
      (SELECT count(*) FROM public.acreditada_por) AS vinculos,
      (SELECT count(*) FROM public.instituicao WHERE latitude IS NOT NULL AND longitude IS NOT NULL) AS com_coordenadas`),
    readQuery(`SELECT a.ano, count(i.id_instituicao)::int AS total FROM public.ano_corte a
      LEFT JOIN public.instituicao i ON i.id_ano=a.id_ano GROUP BY a.id_ano,a.ano ORDER BY a.ano`),
    readQuery(`SELECT COALESCE(e.sigla_do_estado,'Sem estado') AS estado, count(i.id_instituicao)::int AS total
      FROM public.instituicao i LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado
      GROUP BY e.sigla_do_estado ORDER BY total DESC LIMIT 15`),
    readQuery(`SELECT COALESCE(tipo_instituicao,'Sem tipo') AS tipo, count(*)::int AS total
      FROM public.instituicao GROUP BY tipo_instituicao ORDER BY total DESC`),
    readQuery(`SELECT a.codigo_da_agencia AS codigo, a.nome_da_agencia AS nome, count(DISTINCT v.id_instituicao)::int AS instituicoes
      FROM public.agencia_acreditadora a LEFT JOIN public.acreditada_por v ON v.codigo_da_agencia=a.codigo_da_agencia
      GROUP BY a.codigo_da_agencia,a.nome_da_agencia ORDER BY instituicoes DESC,nome LIMIT 10`)
  ]);
  res.json({ totais: totals.rows[0], porAno: years.rows, porEstado: states.rows, porTipo: types.rows, agencias: agencies.rows });
}));

app.get('/api/institutions', asyncRoute(async (req, res) => {
  if (req.query.page !== undefined && !validNumber(req.query.page, 1, 1000000)) return badQuery(res, 'page', 'Use um inteiro entre 1 e 1000000.');
  if (req.query.limit !== undefined && !validNumber(req.query.limit, 1, 100)) return badQuery(res, 'limit', 'Use um inteiro entre 1 e 100.');
  if (req.query.state !== undefined && !selectedState(req.query.state)) return badQuery(res, 'state', 'Use uma sigla de estado com duas letras.');
  if (req.query.type !== undefined && !selectedType(req.query.type)) return badQuery(res, 'type', 'Use um dos códigos de tipo cadastrados: 1, 2 ou 3.');
  if (req.query.year !== undefined && !selectedYear(req.query.year)) return badQuery(res, 'year', 'Use um ano entre 1996 e 2025.');
  if (req.query.sort !== undefined && !['nome','estado','tipo','ano'].includes(req.query.sort)) return badQuery(res, 'sort', 'Use nome, estado, tipo ou ano.');
  if (req.query.direction !== undefined && !['asc','desc'].includes(String(req.query.direction).toLowerCase())) return badQuery(res, 'direction', 'Use asc ou desc.');
  const page = boundedInt(req.query.page, 1, 1, 1000000);
  const limit = boundedInt(req.query.limit, 20, 1, 100);
  const offset = (page - 1) * limit;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 120) : '';
  const state = selectedState(req.query.state);
  const type = selectedType(req.query.type);
  const year = selectedYear(req.query.year);
  const sortMap = { nome: 'i.nome', estado: 'e.sigla_do_estado', tipo: 'i.tipo_instituicao', ano: 'ac.ano' };
  const sort = sortMap[req.query.sort] || 'i.nome';
  const direction = String(req.query.direction).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
  const values = [`%${search}%`, state, type, year, limit, offset];
  const from = `FROM public.instituicao i
    LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado
    JOIN public.ano_corte ac ON ac.id_ano=i.id_ano`;
  const where = `WHERE ($1='' OR i.nome ILIKE $1) AND ($2::char IS NULL OR i.sigla_do_estado=$2)
      AND ($3::varchar IS NULL OR i.tipo_instituicao=$3) AND ($4::int IS NULL OR ac.ano=$4)`;
  const [items, count] = await Promise.all([
    readQuery(`SELECT i.id_instituicao AS id, i.nome, e.sigla_do_estado AS estado, e.regiao,
      i.tipo_instituicao AS tipo, ac.ano, i.endereco, i.latitude, i.longitude,
      latest.nota_desempenho AS taxa_admissao, latest.classificacao_basica, latest.descricao AS carnegie
      ${from}
      LEFT JOIN LATERAL (SELECT p.nota_desempenho,p.classificacao_basica,c.descricao
        FROM public.possui_desempenho p LEFT JOIN public.classificacao_carnegie c ON c.classificacao_basica=p.classificacao_basica
        WHERE p.id_instituicao=i.id_instituicao ORDER BY p.data_avaliacao DESC LIMIT 1) latest ON true
      ${where}
      ORDER BY ${sort} ${direction} NULLS LAST, i.id_instituicao LIMIT $5 OFFSET $6`, values),
    readQuery(`SELECT count(*)::int AS total ${from} ${where}`, values.slice(0, 4))
  ]);
  res.json({ dados: items.rows, total: count.rows[0].total, pagina: page, limite: limit, paginas: Math.ceil(count.rows[0].total / limit) });
}));

app.get('/api/institutions/:id', asyncRoute(async (req, res) => {
  if (!validNumber(req.params.id, 1, 2147483647)) return res.status(400).json({ erro: 'Identificador inválido.' });
  const result = await readQuery(`SELECT i.id_instituicao AS id,i.nome,i.endereco,i.latitude,i.longitude,
      i.tipo_instituicao AS tipo,e.sigla_do_estado AS estado,e.regiao,ac.ano,
      latest.data_avaliacao,latest.nota_desempenho AS taxa_admissao,latest.classificacao_basica,latest.descricao AS carnegie,
      COALESCE(ag.agencias,'[]'::json) AS agencias
    FROM public.instituicao i LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado
    JOIN public.ano_corte ac ON ac.id_ano=i.id_ano
    LEFT JOIN LATERAL (SELECT p.data_avaliacao,p.nota_desempenho,p.classificacao_basica,c.descricao
      FROM public.possui_desempenho p LEFT JOIN public.classificacao_carnegie c ON c.classificacao_basica=p.classificacao_basica
      WHERE p.id_instituicao=i.id_instituicao ORDER BY p.data_avaliacao DESC LIMIT 1) latest ON true
    LEFT JOIN LATERAL (SELECT json_agg(json_build_object('codigo',a.codigo_da_agencia,'nome',a.nome_da_agencia) ORDER BY a.nome_da_agencia) AS agencias
      FROM public.acreditada_por v JOIN public.agencia_acreditadora a ON a.codigo_da_agencia=v.codigo_da_agencia
      WHERE v.id_instituicao=i.id_instituicao) ag ON true WHERE i.id_instituicao=$1`, [Number(req.params.id)]);
  if (!result.rowCount) return res.status(404).json({ erro: 'Instituição não encontrada.' });
  res.json(result.rows[0]);
}));

app.get('/api/admissions', asyncRoute(async (req, res) => {
  if (req.query.de !== undefined && !selectedYear(req.query.de)) return badQuery(res, 'de', 'Use um ano entre 1996 e 2025.');
  if (req.query.ate !== undefined && !selectedYear(req.query.ate)) return badQuery(res, 'ate', 'Use um ano entre 1996 e 2025.');
  if (req.query.state !== undefined && !selectedState(req.query.state)) return badQuery(res, 'state', 'Use uma sigla de estado com duas letras.');
  const fromYear = selectedYear(req.query.de);
  const toYear = selectedYear(req.query.ate);
  if (fromYear && toYear && fromYear > toYear) return badQuery(res, 'período', 'O ano inicial deve ser menor ou igual ao ano final.');
  const state = selectedState(req.query.state);
  const clauses = [];
  const values = [];
  if (fromYear) { values.push(fromYear); clauses.push(`extract(year from p.data_avaliacao)>=$${values.length}`); }
  if (toYear) { values.push(toYear); clauses.push(`extract(year from p.data_avaliacao)<=$${values.length}`); }
  if (state) { values.push(state); clauses.push(`i.sigla_do_estado=$${values.length}`); }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const [summary, states, carnegie] = await Promise.all([
    readQuery(`SELECT avg(p.nota_desempenho)::float AS media,count(p.nota_desempenho)::int AS total
      FROM public.possui_desempenho p JOIN public.instituicao i ON i.id_instituicao=p.id_instituicao ${where}`, values),
    readQuery(`SELECT COALESCE(e.sigla_do_estado,'Sem estado') AS estado,avg(p.nota_desempenho)::float AS media,count(*)::int AS avaliacoes
      FROM public.possui_desempenho p JOIN public.instituicao i ON i.id_instituicao=p.id_instituicao
      LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado ${where}
      GROUP BY e.sigla_do_estado ORDER BY media ASC NULLS LAST`, values),
    readQuery(`SELECT p.classificacao_basica AS codigo,COALESCE(c.descricao,'Classificação '||p.classificacao_basica) AS descricao,
      avg(p.nota_desempenho)::float AS media,count(*)::int AS avaliacoes
      FROM public.possui_desempenho p JOIN public.instituicao i ON i.id_instituicao=p.id_instituicao
      LEFT JOIN public.classificacao_carnegie c ON c.classificacao_basica=p.classificacao_basica ${where}
      GROUP BY p.classificacao_basica,c.descricao ORDER BY media ASC NULLS LAST`, values)
  ]);
  res.json({ resumo: summary.rows[0], porEstado: states.rows, porCarnegie: carnegie.rows });
}));

app.get('/api/accreditation', asyncRoute(async (_req, res) => {
  const result = await readQuery(`SELECT a.codigo_da_agencia AS codigo,a.nome_da_agencia AS nome,
    count(DISTINCT v.id_instituicao)::int AS instituicoes
    FROM public.agencia_acreditadora a LEFT JOIN public.acreditada_por v ON v.codigo_da_agencia=a.codigo_da_agencia
    GROUP BY a.codigo_da_agencia,a.nome_da_agencia ORDER BY instituicoes DESC,nome`);
  res.json(result.rows);
}));

app.get('/api/accreditation/:code/institutions', asyncRoute(async (req, res) => {
  if (req.query.page !== undefined && !validNumber(req.query.page, 1, 1000000)) return badQuery(res, 'page', 'Use um inteiro entre 1 e 1000000.');
  if (req.query.limit !== undefined && !validNumber(req.query.limit, 1, 100)) return badQuery(res, 'limit', 'Use um inteiro entre 1 e 100.');
  const code = String(req.params.code).slice(0, 40);
  const page = boundedInt(req.query.page, 1, 1, 1000000);
  const limit = boundedInt(req.query.limit, 20, 1, 100);
  const [agency, schools] = await Promise.all([
    readQuery('SELECT codigo_da_agencia AS codigo,nome_da_agencia AS nome FROM public.agencia_acreditadora WHERE codigo_da_agencia=$1', [code]),
    readQuery(`SELECT i.id_instituicao AS id,i.nome,e.sigla_do_estado AS estado,ac.ano FROM public.acreditada_por v
      JOIN public.instituicao i ON i.id_instituicao=v.id_instituicao
      LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado JOIN public.ano_corte ac ON ac.id_ano=i.id_ano
      WHERE v.codigo_da_agencia=$1 ORDER BY i.nome LIMIT $2 OFFSET $3`, [code, limit, (page - 1) * limit])
  ]);
  if (!agency.rowCount) return res.status(404).json({ erro: 'Agência não encontrada.' });
  res.json({ agencia: agency.rows[0], instituicoes: schools.rows });
}));

app.get('/api/map', asyncRoute(async (req, res) => {
  if (req.query.state !== undefined && !selectedState(req.query.state)) return badQuery(res, 'state', 'Use uma sigla de estado com duas letras.');
  if (req.query.type !== undefined && !selectedType(req.query.type)) return badQuery(res, 'type', 'Use um dos códigos de tipo cadastrados: 1, 2 ou 3.');
  if (req.query.limit !== undefined && !validNumber(req.query.limit, 1, 1500)) return badQuery(res, 'limit', 'Use um inteiro entre 1 e 1500.');
  const state = selectedState(req.query.state);
  const type = selectedType(req.query.type);
  const values = [state, type, boundedInt(req.query.limit, 1200, 1, 1500)];
  const result = await readQuery(`SELECT i.id_instituicao AS id,i.nome,e.sigla_do_estado AS estado,i.tipo_instituicao AS tipo,
    i.endereco,i.latitude::float,i.longitude::float,ac.ano,latest.nota_desempenho AS taxa_admissao
    FROM public.instituicao i LEFT JOIN public.estado e ON e.sigla_do_estado=i.sigla_do_estado
    JOIN public.ano_corte ac ON ac.id_ano=i.id_ano
    LEFT JOIN LATERAL (SELECT p.nota_desempenho FROM public.possui_desempenho p WHERE p.id_instituicao=i.id_instituicao
      ORDER BY p.data_avaliacao DESC LIMIT 1) latest ON true
    WHERE i.latitude IS NOT NULL AND i.longitude IS NOT NULL AND ($1::char IS NULL OR i.sigla_do_estado=$1)
      AND ($2::varchar IS NULL OR i.tipo_instituicao=$2)
    ORDER BY i.id_instituicao LIMIT $3`, values);
  res.json({ dados: result.rows, total: result.rowCount, limite: values[2] });
}));

app.use('/api', (_req, res) => res.status(404).json({ erro: 'Rota não encontrada.' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use((error, _req, res, _next) => {
  console.error('Erro na requisição:', error.message);
  res.status(500).json({ erro: 'Não foi possível concluir a consulta. Verifique a conexão e tente novamente.' });
});

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, () => console.log(`Dashboard disponível em http://localhost:${port}`));
async function shutdown() { server.close(); await pool.end(); }
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
