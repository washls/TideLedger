// Read-only installation probe. No personal data, URLs, item names or filesystem paths in output.
import { scanLogs } from '../src/sync'
const { checked, empty, unreadable, candidates } = scanLogs('')
console.log(
  JSON.stringify({
    checked,
    empty,
    unreadable,
    accounts: candidates.length,
    current: candidates.filter((x) => !x.old).length,
  }),
)
