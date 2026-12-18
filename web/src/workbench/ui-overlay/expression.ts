const BLOCKED_IDENTIFIERS = new Set(["__proto__", "constructor", "prototype"]);

type TokenType =
  | "number"
  | "string"
  | "boolean"
  | "null"
  | "undefined"
  | "ident"
  | "op"
  | "punct";

interface Token {
  type: TokenType;
  value: string | number | boolean | null | undefined;
  raw: string;
}

type AstNode =
  | { kind: "literal"; value: unknown }
  | { kind: "ident"; name: string }
  | { kind: "member"; object: AstNode; property: string }
  | { kind: "unary"; op: "!" | "-" | "+"; arg: AstNode }
  | {
      kind: "binary";
      op: "*" | "/" | "%" | "+" | "-" | "<" | "<=" | ">" | ">=" | "===" | "!==" | "==" | "!=";
      left: AstNode;
      right: AstNode;
    }
  | { kind: "logical"; op: "&&" | "||"; left: AstNode; right: AstNode }
  | { kind: "ternary"; cond: AstNode; whenTrue: AstNode; whenFalse: AstNode };

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const len = input.length;

  while (i < len) {
    const ch = input[i];

    if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r") {
      i += 1;
      continue;
    }

    // String literals
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let str = "";
      let closed = false;
      i += 1;
      while (i < len) {
        const cur = input[i];
        if (cur === quote) {
          closed = true;
          i += 1;
          break;
        }
        if (cur === "\\") {
          i += 1;
          if (i >= len) {
            throw new Error("Unterminated escape sequence in expression");
          }
          const esc = input[i];
          switch (esc) {
            case "n":
              str += "\n";
              break;
            case "r":
              str += "\r";
              break;
            case "t":
              str += "\t";
              break;
            case "0":
              str += "\0";
              break;
            case "\\":
              str += "\\";
              break;
            case "'":
              str += "'";
              break;
            case '"':
              str += '"';
              break;
            default:
              str += esc;
              break;
          }
          i += 1;
          continue;
        }
        str += cur;
        i += 1;
      }
      if (!closed) {
        throw new Error("Unterminated string literal in expression");
      }
      tokens.push({ type: "string", value: str, raw: quote + str + quote });
      continue;
    }

    // Number literals (e.g. 42, 3.14, .5)
    if (isDigit(ch) || (ch === "." && i + 1 < len && isDigit(input[i + 1]))) {
      const start = i;
      let hasDot = false;
      if (ch === ".") {
        hasDot = true;
        i += 1;
      }
      while (i < len && isDigit(input[i])) i += 1;
      if (i < len && input[i] === "." && !hasDot) {
        hasDot = true;
        i += 1;
        while (i < len && isDigit(input[i])) i += 1;
      }
      if (i < len && (input[i] === "e" || input[i] === "E")) {
        const expStart = i;
        i += 1;
        if (i < len && (input[i] === "+" || input[i] === "-")) i += 1;
        if (i < len && isDigit(input[i])) {
          while (i < len && isDigit(input[i])) i += 1;
        } else {
          i = expStart;
        }
      }
      const raw = input.slice(start, i);
      const num = Number(raw);
      if (Number.isNaN(num)) {
        throw new Error(`Invalid number literal: ${raw}`);
      }
      tokens.push({ type: "number", value: num, raw });
      continue;
    }

    // Identifiers and keywords
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < len && isIdentPart(input[i])) i += 1;
      const word = input.slice(start, i);
      if (word === "true") {
        tokens.push({ type: "boolean", value: true, raw: word });
      } else if (word === "false") {
        tokens.push({ type: "boolean", value: false, raw: word });
      } else if (word === "null") {
        tokens.push({ type: "null", value: null, raw: word });
      } else if (word === "undefined") {
        tokens.push({ type: "undefined", value: undefined, raw: word });
      } else {
        tokens.push({ type: "ident", value: word, raw: word });
      }
      continue;
    }

    // 3-char operators
    const three = input.slice(i, i + 3);
    if (three === "===" || three === "!==") {
      tokens.push({ type: "op", value: three, raw: three });
      i += 3;
      continue;
    }

    // 2-char operators
    const two = input.slice(i, i + 2);
    if (two === "==" || two === "!=" || two === "<=" || two === ">=" || two === "&&" || two === "||") {
      tokens.push({ type: "op", value: two, raw: two });
      i += 2;
      continue;
    }

    // 1-char operators
    if ("+-*/%!<>".includes(ch)) {
      tokens.push({ type: "op", value: ch, raw: ch });
      i += 1;
      continue;
    }

    // Punctuation
    if ("?:().".includes(ch)) {
      tokens.push({ type: "punct", value: ch, raw: ch });
      i += 1;
      continue;
    }

    throw new Error(`Unexpected character '${ch}' in expression`);
  }

  return tokens;
}

class Parser {
  private pos = 0;

  constructor(private readonly tokens: Token[]) {}

  parse(): AstNode {
    if (this.tokens.length === 0) {
      throw new Error("Empty expression");
    }
    const node = this.parseConditional();
    if (this.pos < this.tokens.length) {
      throw new Error(`Unexpected token '${this.tokens[this.pos].raw}'`);
    }
    return node;
  }

  private peek(): Token | undefined {
    return this.tokens[this.pos];
  }

  private consume(): Token {
    return this.tokens[this.pos++];
  }

  private matchOp(op: string): boolean {
    const tok = this.peek();
    if (tok && tok.type === "op" && tok.value === op) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  private matchPunct(p: string): boolean {
    const tok = this.peek();
    if (tok && tok.type === "punct" && tok.value === p) {
      this.pos += 1;
      return true;
    }
    return false;
  }

  private expectPunct(p: string): void {
    if (!this.matchPunct(p)) {
      const tok = this.peek();
      throw new Error(`Expected '${p}' but found '${tok ? tok.raw : "EOF"}'`);
    }
  }

  private parseConditional(): AstNode {
    const cond = this.parseLogicalOr();
    if (this.matchPunct("?")) {
      const whenTrue = this.parseConditional();
      this.expectPunct(":");
      const whenFalse = this.parseConditional();
      return { kind: "ternary", cond, whenTrue, whenFalse };
    }
    return cond;
  }

  private parseLogicalOr(): AstNode {
    let left = this.parseLogicalAnd();
    while (this.matchOp("||")) {
      const right = this.parseLogicalAnd();
      left = { kind: "logical", op: "||", left, right };
    }
    return left;
  }

  private parseLogicalAnd(): AstNode {
    let left = this.parseEquality();
    while (this.matchOp("&&")) {
      const right = this.parseEquality();
      left = { kind: "logical", op: "&&", left, right };
    }
    return left;
  }

  private parseEquality(): AstNode {
    let left = this.parseRelational();
    while (true) {
      if (this.matchOp("===")) {
        left = { kind: "binary", op: "===", left, right: this.parseRelational() };
      } else if (this.matchOp("!==")) {
        left = { kind: "binary", op: "!==", left, right: this.parseRelational() };
      } else if (this.matchOp("==")) {
        left = { kind: "binary", op: "==", left, right: this.parseRelational() };
      } else if (this.matchOp("!=")) {
        left = { kind: "binary", op: "!=", left, right: this.parseRelational() };
      } else {
        break;
      }
    }
    return left;
  }

  private parseRelational(): AstNode {
    let left = this.parseAdditive();
    while (true) {
      if (this.matchOp("<")) {
        left = { kind: "binary", op: "<", left, right: this.parseAdditive() };
      } else if (this.matchOp("<=")) {
        left = { kind: "binary", op: "<=", left, right: this.parseAdditive() };
      } else if (this.matchOp(">")) {
        left = { kind: "binary", op: ">", left, right: this.parseAdditive() };
      } else if (this.matchOp(">=")) {
        left = { kind: "binary", op: ">=", left, right: this.parseAdditive() };
      } else {
        break;
      }
    }
    return left;
  }

  private parseAdditive(): AstNode {
    let left = this.parseMultiplicative();
    while (true) {
      if (this.matchOp("+")) {
        left = { kind: "binary", op: "+", left, right: this.parseMultiplicative() };
      } else if (this.matchOp("-")) {
        left = { kind: "binary", op: "-", left, right: this.parseMultiplicative() };
      } else {
        break;
      }
    }
    return left;
  }

  private parseMultiplicative(): AstNode {
    let left = this.parseUnary();
    while (true) {
      if (this.matchOp("*")) {
        left = { kind: "binary", op: "*", left, right: this.parseUnary() };
      } else if (this.matchOp("/")) {
        left = { kind: "binary", op: "/", left, right: this.parseUnary() };
      } else if (this.matchOp("%")) {
        left = { kind: "binary", op: "%", left, right: this.parseUnary() };
      } else {
        break;
      }
    }
    return left;
  }

  private parseUnary(): AstNode {
    if (this.matchOp("!")) {
      return { kind: "unary", op: "!", arg: this.parseUnary() };
    }
    if (this.matchOp("-")) {
      return { kind: "unary", op: "-", arg: this.parseUnary() };
    }
    if (this.matchOp("+")) {
      return { kind: "unary", op: "+", arg: this.parseUnary() };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): AstNode {
    let expr = this.parsePrimary();
    while (true) {
      if (this.matchPunct(".")) {
        const propTok = this.peek();
        if (!propTok || propTok.type !== "ident") {
          throw new Error(`Expected property name after '.' but found '${propTok ? propTok.raw : "EOF"}'`);
        }
        this.consume();
        const propName = String(propTok.value);
        if (BLOCKED_IDENTIFIERS.has(propName)) {
          throw new Error(`Access to '${propName}' is blocked`);
        }
        expr = { kind: "member", object: expr, property: propName };
      } else if (this.peek()?.type === "punct" && this.peek()?.value === "(") {
        throw new Error("Function calls are not allowed in overlay expressions");
      } else {
        break;
      }
    }
    return expr;
  }

  private parsePrimary(): AstNode {
    const tok = this.peek();
    if (!tok) {
      throw new Error("Unexpected end of expression");
    }

    if (
      tok.type === "number" ||
      tok.type === "string" ||
      tok.type === "boolean" ||
      tok.type === "null" ||
      tok.type === "undefined"
    ) {
      this.consume();
      return { kind: "literal", value: tok.value };
    }

    if (tok.type === "ident") {
      this.consume();
      const name = String(tok.value);
      if (BLOCKED_IDENTIFIERS.has(name)) {
        throw new Error(`Identifier '${name}' is blocked`);
      }
      return { kind: "ident", name };
    }

    if (this.matchPunct("(")) {
      const inner = this.parseConditional();
      this.expectPunct(")");
      return inner;
    }

    throw new Error(`Unexpected token '${tok.raw}'`);
  }
}

function evalAst(node: AstNode, scope: Record<string, unknown>): unknown {
  switch (node.kind) {
    case "literal":
      return node.value;

    case "ident": {
      if (BLOCKED_IDENTIFIERS.has(node.name)) {
        throw new Error(`Identifier '${node.name}' is blocked`);
      }
      return Object.prototype.hasOwnProperty.call(scope, node.name) ? scope[node.name] : undefined;
    }

    case "member": {
      if (BLOCKED_IDENTIFIERS.has(node.property)) {
        throw new Error(`Access to '${node.property}' is blocked`);
      }
      const target = evalAst(node.object, scope);
      if (target === null || target === undefined) {
        return undefined;
      }
      if ((typeof target === "string" || Array.isArray(target)) && node.property === "length") {
        return target.length;
      }
      if (typeof target === "object" && Object.prototype.hasOwnProperty.call(target, node.property)) {
        return (target as Record<string, unknown>)[node.property];
      }
      return undefined;
    }

    case "unary": {
      const val = evalAst(node.arg, scope);
      switch (node.op) {
        case "!":
          return !val;
        case "-":
          return -Number(val);
        case "+":
          return +Number(val);
      }
    }

    case "binary": {
      const left = evalAst(node.left, scope);
      const right = evalAst(node.right, scope);
      switch (node.op) {
        case "*":
          return Number(left) * Number(right);
        case "/":
          return Number(left) / Number(right);
        case "%":
          return Number(left) % Number(right);
        case "+":
          if (typeof left === "string" || typeof right === "string") {
            return `${left ?? ""}${right ?? ""}`;
          }
          return Number(left) + Number(right);
        case "-":
          return Number(left) - Number(right);
        case "<":
          return (left as number) < (right as number);
        case "<=":
          return (left as number) <= (right as number);
        case ">":
          return (left as number) > (right as number);
        case ">=":
          return (left as number) >= (right as number);
        case "===":
          return left === right;
        case "!==":
          return left !== right;
        case "==":
          // eslint-disable-next-line eqeqeq
          return left == right;
        case "!=":
          // eslint-disable-next-line eqeqeq
          return left != right;
      }
    }

    case "logical": {
      const left = evalAst(node.left, scope);
      if (node.op === "&&") {
        return left ? evalAst(node.right, scope) : left;
      }
      return left ? left : evalAst(node.right, scope);
    }

    case "ternary": {
      const cond = evalAst(node.cond, scope);
      return cond ? evalAst(node.whenTrue, scope) : evalAst(node.whenFalse, scope);
    }
  }
}

export interface EvaluateExpressionOptions {
  strict?: boolean;
}

/**
 * Safely parse and evaluate a declarative overlay expression without eval or new Function.
 */
export function evaluateExpression(
  expr: string,
  scope: Record<string, unknown> = {},
  options: EvaluateExpressionOptions = {},
): unknown {
  const strict = Boolean(options.strict);
  try {
    if (typeof expr !== "string") {
      throw new TypeError("Expression must be a string");
    }
    const tokens = tokenize(expr);
    const ast = new Parser(tokens).parse();
    return evalAst(ast, scope);
  } catch (err) {
    if (strict) {
      throw err instanceof Error ? err : new Error(String(err));
    }
    return undefined;
  }
}

/**
 * Evaluate an expression and coerce the result to a boolean.
 */
export function evalBoolean(expr: string, scope: Record<string, unknown> = {}): boolean {
  return Boolean(evaluateExpression(expr, scope, { strict: false }));
}
