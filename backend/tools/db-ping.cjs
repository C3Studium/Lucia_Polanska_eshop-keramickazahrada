// node db-ping.cjs <DATABASE_URL> <absolutní cesta k modulu pg> — 0 = DB odpovídá, 1 = ne.
const { Client } = require(process.argv[3])
const c = new Client({ connectionString: process.argv[2], connectionTimeoutMillis: 8000, query_timeout: 8000 })
c.on("error", () => {})
const timer = setTimeout(() => process.exit(1), 12000)
c.connect().then(() => c.query("select 1")).then(() => { clearTimeout(timer); c.end(); process.exit(0) }, () => process.exit(1))
