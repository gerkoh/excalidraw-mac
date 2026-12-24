// Turns a function of x, as people type it ("2x^2 + sin(x)", "|x - 1|", "y = e^x"), into a
// JavaScript function. A small parser of its own rather than eval: these strings can come from
// an assistant, and only the names below can ever be called.

const FUNCTIONS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  exp: Math.exp,
  ln: Math.log,
  log: Math.log10, // log is base 10 and ln natural, as on calculators and Desmos
  log2: Math.log2,
  sqrt: Math.sqrt,
  cbrt: Math.cbrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  round: Math.round,
  sign: Math.sign,
  min: Math.min,
  max: Math.max,
};
const CONSTANTS = { pi: Math.PI, e: Math.E, tau: 2 * Math.PI };

const tokenize = (source) => {
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i += 1;
    } else if (/[0-9.]/.test(ch)) {
      const match = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(source.slice(i));
      tokens.push({ type: "number", value: Number(match[0]), at: i });
      i += match[0].length;
    } else if (/[a-zA-Z]/.test(ch)) {
      const name = /^[a-zA-Z][a-zA-Z0-9]*/.exec(source.slice(i))[0];
      // "2pix" or "xsin(x)" glue names together; split them into known names where possible
      tokens.push(...splitName(name.toLowerCase(), i));
      i += name.length;
    } else if (source.startsWith("**", i)) {
      tokens.push({ type: "^", at: i });
      i += 2;
    } else if ("+-*/^(),|".includes(ch)) {
      tokens.push({ type: ch, at: i });
      i += 1;
    } else {
      throw new Error(`"${ch}" can't be used in a function (at character ${i + 1}).`);
    }
  }
  return tokens;
};

// "pix" -> pi, x; "xsin" -> x, sin. A name that is known as a whole is kept whole.
const splitName = (name, at) => {
  if (name === "x" || name in FUNCTIONS || name in CONSTANTS)
    return [{ type: "name", value: name, at }];
  const known = ["x", ...Object.keys(FUNCTIONS), ...Object.keys(CONSTANTS)].sort(
    (a, b) => b.length - a.length,
  );
  const parts = [];
  let rest = name;
  let offset = at;
  while (rest) {
    const prefix = known.find((candidate) => rest.startsWith(candidate));
    if (!prefix) {
      throw new Error(
        `"${name}" isn't something a function can use. Use x, numbers, pi, e and ` +
          `${Object.keys(FUNCTIONS).join(", ")}.`,
      );
    }
    parts.push({ type: "name", value: prefix, at: offset });
    rest = rest.slice(prefix.length);
    offset += prefix.length;
  }
  return parts;
};

const parse = (tokens) => {
  let position = 0;
  const peek = () => tokens[position];
  const next = () => tokens[position++];
  const expect = (type) => {
    const token = next();
    if (token?.type !== type) {
      throw new Error(
        token
          ? `Expected "${type}" at character ${token.at + 1}.`
          : `Expected "${type}" at the end.`,
      );
    }
  };

  // implicit multiplication starts with something that could begin a factor: 2x, 2(x), x sin(x)
  const startsFactor = (token) =>
    token && (token.type === "number" || token.type === "name" || token.type === "(");

  const expression = () => {
    let node = term();
    while (peek()?.type === "+" || peek()?.type === "-") {
      const op = next().type;
      const left = node;
      const right = term();
      node = op === "+" ? (x) => left(x) + right(x) : (x) => left(x) - right(x);
    }
    return node;
  };

  const term = () => {
    let node = unary();
    for (;;) {
      const token = peek();
      if (token?.type === "*" || token?.type === "/") {
        next();
        const left = node;
        const right = unary();
        node = token.type === "*" ? (x) => left(x) * right(x) : (x) => left(x) / right(x);
      } else if (startsFactor(token)) {
        const left = node;
        const right = power();
        node = (x) => left(x) * right(x);
      } else {
        return node;
      }
    }
  };

  const unary = () => {
    if (peek()?.type === "-") {
      next();
      const inner = unary();
      return (x) => -inner(x);
    }
    if (peek()?.type === "+") {
      next();
      return unary();
    }
    return power();
  };

  // right-associative, and binds tighter than a leading minus: -x^2 = -(x^2), 2^3^2 = 2^9
  const power = () => {
    const base = primary();
    if (peek()?.type !== "^") return base;
    next();
    const exponent = unary();
    return (x) => base(x) ** exponent(x);
  };

  const primary = () => {
    const token = next();
    if (!token) throw new Error("The function stops too early: something is missing at the end.");
    if (token.type === "number") return () => token.value;
    if (token.type === "(") {
      const inner = expression();
      expect(")");
      return inner;
    }
    if (token.type === "|") {
      const inner = expression();
      expect("|");
      return (x) => Math.abs(inner(x));
    }
    if (token.type === "name") {
      if (token.value === "x") return (x) => x;
      if (token.value in CONSTANTS) {
        const value = CONSTANTS[token.value];
        return () => value;
      }
      const fn = FUNCTIONS[token.value];
      if (peek()?.type !== "(")
        throw new Error(`${token.value} needs brackets: ${token.value}(x).`);
      next();
      const args = [expression()];
      while (peek()?.type === ",") {
        next();
        args.push(expression());
      }
      expect(")");
      return (x) => fn(...args.map((arg) => arg(x)));
    }
    throw new Error(`"${token.type}" is out of place at character ${token.at + 1}.`);
  };

  const result = expression();
  if (position < tokens.length) {
    const token = tokens[position];
    throw new Error(`"${token.value ?? token.type}" is out of place at character ${token.at + 1}.`);
  }
  return result;
};

// "y = …" and "f(x) = …" are allowed in front, as people often write them.
export const compileExpression = (source) => {
  if (typeof source !== "string" || source.trim() === "") throw new Error("The function is empty.");
  const body = source.replace(/^\s*(y|f\s*\(\s*x\s*\))\s*=/i, "");
  const fn = parse(tokenize(body));
  return (x) => {
    const value = fn(x);
    return typeof value === "number" ? value : NaN;
  };
};
