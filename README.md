# College Scorecard · Painel acadêmico

Dashboard web em portugu?s para explorar, em modo somente leitura, um banco PostgreSQL. A aplica??o usa Node.js, Express, pg, HTML/CSS/JavaScript, Chart.js e Leaflet com OpenStreetMap. N?o usa React.

## Requisitos

- Node.js 20 ou superior e npm.
- Banco PostgreSQL acess?vel pelas vari?veis de ambiente configuradas.
- Credenciais locais em `.env`.

## Configuração e execução

1. Para uma instalação nova, copie `.env.example` para `.env`.
2. Configure as vari?veis de conex?o do PostgreSQL local no arquivo .env, criado a partir de .env.example. O arquivo .env ? ignorado pelo Git.
3. Instale as dependências: `npm install`.
4. Inicie o painel: `npm start` (ou `npm run dev` durante o desenvolvimento).
5. Abra `http://localhost:3000`.

Configura??es dispon?veis: PORT, PGHOST, PGPORT, PGDATABASE, PGUSER, PGPASSWORD, PGSSLMODE, NEON_DATABASE_URL e DATABASE_URL. Para Neon, configure NEON_DATABASE_URL; ela tem prioridade sobre as vari?veis PG* locais. N?o versione senhas nem URLs de conex?o.

### Neon

O driver atual `pg` funciona com o PostgreSQL padrão do Neon. Configure `NEON_DATABASE_URL` com a connection string fornecida em **Connect** no Neon Console. A aplicação usa a URL sem gravá-la em logs ou respostas HTTP; na ausência dela, continua usando a conexão local `PG*`. Para deploy, defina `NEON_DATABASE_URL` como variável secreta no ambiente da plataforma escolhida.

## Páginas e API

- **Visão geral:** totais, séries por ano, distribuição por tipo, estados e ranking de agências.
- **Instituições:** busca, filtros, ordenação, paginação e modal com dados relacionados.
- **Taxa de admissão:** média geral e comparações por estado e classificação Carnegie, com filtros de estado e ano de avaliação.
- **Acreditação:** ranking em gráfico e tabela; seleção de agência mostra instituições relacionadas.
- **Mapa:** mapa dos EUA com agrupamento de marcadores e filtro por estado/tipo. Cada consulta limita os resultados a 1.500 pontos.

Rotas JSON: `/api/health`, `/api/filters`, `/api/overview`, `/api/institutions`, `/api/institutions/:id`, `/api/admissions`, `/api/accreditation`, `/api/accreditation/:code/institutions` e `/api/map`.

Todas as rotas de dados usam transações PostgreSQL `READ ONLY`, consultas SQL `SELECT` e parâmetros para os valores recebidos. Ordenação usa uma lista interna permitida; a entrada do navegador nunca define identificadores SQL. Nenhuma senha é enviada ao navegador. As bibliotecas visuais e o mapa base são servidos por CDN, portanto o navegador precisa de acesso à internet para carregar esses recursos.

## Verificações

`npm test` executa testes de integração somente leitura contra o PostgreSQL configurado em `.env`. `node --check server.js` e `node --check public/app.js` verificam sintaxe.
