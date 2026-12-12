// Jen místní R2 (:9900) z local/r2.mjs — bez Postgresu. Pro test Rustu/Medusy nad testovací DB,
// kde PDF (faktury, pozvánky, listy pro dílnu) potřebují úložiště. Soubory v local/.data/r2.
//   node backend/tools/local-r2.mjs
import { createR2Server } from "../../local/r2.mjs"
import { HOST, PORTS, R2, R2_DATA_DIR } from "../../local/config.mjs"

const server = createR2Server({
  dataDir: R2_DATA_DIR,
  credentials: { accessKeyId: R2.accessKeyId, secretAccessKey: R2.secretAccessKey },
  buckets: [R2.shopBucket, R2.studioBucket, R2.privateBucket],
  privateBuckets: [R2.privateBucket],
  log: (m) => console.log(`r2  ${m}`),
  control: () => false,
})
server.listen(PORTS.r2, HOST, () => console.log(`místní R2 na http://${HOST}:${PORTS.r2} (${[R2.shopBucket, R2.studioBucket, R2.privateBucket].join(", ")})`))
