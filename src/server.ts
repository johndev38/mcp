import { createInterface } from 'node:readline';
import { promises as fs } from 'node:fs';
import path from 'node:path';

const SERVER_NAME = 'mcp-code-validator';
const SERVER_VERSION = '2.0.0';

type Json = Record<string, unknown>;

type Rule = {
  id?: string;
  type?: string;
  detect_marker?: string;
  required_prefix?: string;
  pattern?: string;
  message?: string;
  applies_if?: string;
  value?: number;
  allowed?: string[];
  forbidden?: string[];
  keyword?: string;
};

type RuleSet = {
  rule_set_name: string;
  description?: string;
  rules: Rule[];
};

type Violation = {
  file: string;
  line: number;
  rule_id: string;
  message: string;
  excerpt: string;
};

class RuleValidationError extends Error {}

class RuleEngine {
  constructor(private readonly rules: RuleSet) {
    this.validateSchema();
  }

  private validateSchema(): void {
    if (!this.rules.rule_set_name) {
      throw new RuleValidationError("Le fichier de règles doit contenir 'rule_set_name'.");
    }
    if (!Array.isArray(this.rules.rules)) {
      throw new RuleValidationError("Le fichier de règles doit contenir une liste 'rules'.");
    }
  }

  async validateFile(filePath: string): Promise<Violation[]> {
    // Contexte vierge par fichier pour éviter la pollution inter-fichiers
    const context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] } = {
      seen_comment_lines: 0,
      seen_operator_lines: 0,
      violations: []
    };

    const content = await fs.readFile(filePath, 'utf8');
    const lines = content.split(/\r?\n/);

    lines.forEach((line: string, i: number) => {
      this.applyRulesOnLine(filePath, i + 1, line, context);
    });

    return context.violations;
  }

  private applyRulesOnLine(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] }
  ): void {
    for (const rule of this.rules.rules) {
      const ruleId = rule.id ?? 'unknown_rule';
      const ruleType = rule.type;

      switch (ruleType) {
        case 'comment_prefix':
          this.checkCommentPrefix(filePath, lineNumber, line, context, ruleId, rule);
          break;
        case 'forbidden_pattern':
          this.checkForbiddenPattern(filePath, lineNumber, line, context, ruleId, rule);
          break;
        case 'required_pattern':
          this.checkRequiredPattern(filePath, lineNumber, line, context, ruleId, rule);
          break;
        case 'max_line_length':
          this.checkMaxLineLength(filePath, lineNumber, line, context, ruleId, rule);
          break;
        case 'operator_policy':
          this.checkOperatorPolicy(filePath, lineNumber, line, context, ruleId, rule);
          break;
        case 'forbidden_keyword':
          this.checkForbiddenKeyword(filePath, lineNumber, line, context, ruleId, rule);
          break;
        default:
          context.violations.push({
            file: filePath,
            line: lineNumber,
            rule_id: ruleId,
            message: `Type de règle inconnu: ${ruleType ?? 'undefined'}`,
            excerpt: line
          });
      }
    }
  }

  private checkCommentPrefix(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    const commentMarker = rule.detect_marker ?? '<';
    const requiredPrefix = rule.required_prefix ?? '<###';
    if (line.trim().startsWith(commentMarker)) {
      context.seen_comment_lines += 1;
      if (!line.trim().startsWith(requiredPrefix)) {
        context.violations.push({
          file: filePath,
          line: lineNumber,
          rule_id: ruleId,
          message: rule.message ?? `Le commentaire doit commencer par '${requiredPrefix}'.`,
          excerpt: line
        });
      }
    }
  }

  private checkForbiddenPattern(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    if (!rule.pattern) return;
    const regex = new RegExp(rule.pattern);
    if (regex.test(line)) {
      context.violations.push({
        file: filePath,
        line: lineNumber,
        rule_id: ruleId,
        message: rule.message ?? `Pattern interdit détecté: ${rule.pattern}`,
        excerpt: line
      });
    }
  }

  private checkRequiredPattern(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    if (!rule.pattern) return;
    if (rule.applies_if && !(new RegExp(rule.applies_if).test(line))) return;
    if (!(new RegExp(rule.pattern).test(line))) {
      context.violations.push({
        file: filePath,
        line: lineNumber,
        rule_id: ruleId,
        message: rule.message ?? `Pattern obligatoire manquant: ${rule.pattern}`,
        excerpt: line
      });
    }
  }

  private checkMaxLineLength(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    const maxLen = rule.value ?? 120;
    if (line.length > maxLen) {
      context.violations.push({
        file: filePath,
        line: lineNumber,
        rule_id: ruleId,
        message: rule.message ?? `Ligne trop longue (${line.length} > ${maxLen}).`,
        excerpt: line
      });
    }
  }

  private checkOperatorPolicy(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    const allowed = rule.allowed ?? ['<', '>', '==', '!=', '+', '-'];
    const forbidden = rule.forbidden ?? ['<=', '>=', '==='];
    context.seen_operator_lines += 1;

    for (const op of forbidden) {
      if (line.includes(op)) {
        context.violations.push({
          file: filePath,
          line: lineNumber,
          rule_id: ruleId,
          message: `Opérateur interdit détecté: '${op}'.`,
          excerpt: line
        });
      }
    }

    const comparators = line.match(/(<=|>=|==|!=|<|>)/g) ?? [];
    comparators.forEach((cmp) => {
      if (!allowed.includes(cmp)) {
        context.violations.push({
          file: filePath,
          line: lineNumber,
          rule_id: ruleId,
          message: `Opérateur non autorisé: '${cmp}'.`,
          excerpt: line
        });
      }
    });
  }

  private checkForbiddenKeyword(
    filePath: string,
    lineNumber: number,
    line: string,
    context: { seen_comment_lines: number; seen_operator_lines: number; violations: Violation[] },
    ruleId: string,
    rule: Rule
  ): void {
    if (!rule.keyword) return;
    const regex = new RegExp(`\\b${rule.keyword.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\b`);
    if (regex.test(line)) {
      context.violations.push({
        file: filePath,
        line: lineNumber,
        rule_id: ruleId,
        message: rule.message ?? `Mot-clé interdit: ${rule.keyword}`,
        excerpt: line
      });
    }
  }
}

export class MCPServer {
  async handleRequest(req: Json): Promise<Json> {
    const method = String(req.method ?? '');
    const reqId = req.id ?? null;
    const params = (req.params as Json | undefined) ?? {};

    if (method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
          capabilities: { tools: {} }
        }
      };
    }

    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          tools: [
            {
              name: 'validate_codebase',
              description: 'Valide un ensemble de fichiers de code contre un fichier de règles JSON.',
              inputSchema: {
                type: 'object',
                properties: {
                  code_dir: { type: 'string' },
                  rules_file: { type: 'string' },
                  report_file: { type: 'string' },
                  extensions: {
                    type: 'array',
                    items: { type: 'string' },
                    default: ['.txt', '.code', '.py', '.js', '.ts']
                  }
                },
                required: ['code_dir', 'rules_file', 'report_file']
              }
            }
          ]
        }
      };
    }

    if (method === 'tools/call') {
      const name = String(params.name ?? '');
      if (name !== 'validate_codebase') {
        return {
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32602, message: `Unknown tool: ${name}` }
        };
      }

      const args = (params.arguments as Json | undefined) ?? {};
      const result = await this.toolValidateCodebase(args);
      return {
        jsonrpc: '2.0',
        id: reqId,
        result: {
          content: [{ type: 'text', text: JSON.stringify(result, null, 2) }]
        }
      };
    }

    if (method === 'shutdown') {
      return { jsonrpc: '2.0', id: reqId, result: {} };
    }

    return {
      jsonrpc: '2.0',
      id: reqId,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  }

  async toolValidateCodebase(argumentsInput: Json): Promise<Json> {
    const codeDir = String(argumentsInput.code_dir);
    const rulesFile = String(argumentsInput.rules_file);
    const reportFile = String(argumentsInput.report_file);
    const extensions = Array.isArray(argumentsInput.extensions)
      ? argumentsInput.extensions.map((v) => String(v))
      : ['.txt', '.code', '.py', '.js', '.ts'];

    const rulesRaw = await fs.readFile(rulesFile, 'utf8');
    const rules = JSON.parse(rulesRaw) as RuleSet;
    const engine = new RuleEngine(rules);

    const files = await this.iterFiles(codeDir, extensions);
    const allViolations: Violation[] = [];

    for (const file of files) {
      const violations = await engine.validateFile(file);
      allViolations.push(...violations);
    }

    const report = {
      generated_at: new Date().toISOString(),
      rule_set: rules.rule_set_name,
      summary: {
        total_files: files.length,
        invalid_files: new Set(allViolations.map((v) => v.file)).size,
        total_violations: allViolations.length
      },
      violations: allViolations
    };

    await fs.mkdir(path.dirname(reportFile), { recursive: true });
    await fs.writeFile(reportFile, JSON.stringify(report, null, 2), 'utf8');

    return {
      ok: true,
      analyzed_files: files.length,
      violations: allViolations.length,
      report_file: reportFile
    };
  }

  private async iterFiles(root: string, extensions: string[]): Promise<string[]> {
    const out: string[] = [];

    const walk = async (current: string): Promise<void> => {
      const entries = await fs.readdir(current, { withFileTypes: true });
      for (const entry of entries) {
        const abs = path.join(current, entry.name);
        if (entry.isDirectory()) {
          await walk(abs);
        } else if (entry.isFile() && extensions.includes(path.extname(entry.name))) {
          out.push(abs);
        }
      }
    };

    await walk(root);
    out.sort();
    return out;
  }

  async serve(): Promise<void> {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    for await (const lineRaw of rl) {
      const line = lineRaw.trim();
      if (!line) continue;

      let response: Json;
      try {
        const req = JSON.parse(line) as Json;
        response = await this.handleRequest(req);
      } catch (error) {
        response = {
          jsonrpc: '2.0',
          id: null,
          error: { code: -32000, message: error instanceof Error ? error.message : String(error) }
        };
      }
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = new MCPServer();
  server.serve().catch((error) => {
    process.stderr.write(`${String(error)}\n`);
    process.exitCode = 1;
  });
}
