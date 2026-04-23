import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MCPServer } from '../src/server.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '../..');

async function main(): Promise<void> {
  const server = new MCPServer();
  const result = await server.toolValidateCodebase({
    code_dir: path.join(root, 'examples/codebase'),
    rules_file: path.join(root, 'examples/rules.json'),
    report_file: path.join(root, 'reports/report.json'),
    extensions: ['.code', '.py']
  });

  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

main().catch((error) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
