/** Expression language AST and shared types. */

export type ExprType = 'number' | 'text' | 'boolean' | 'date' | 'datetime' | 'money' | 'null' | 'any';

export type BinaryOp = '+' | '-' | '*' | '/' | '%' | '&' | '=' | '!=' | '<' | '<=' | '>' | '>=' | '&&' | '||';

export type ExprNode =
  | { k: 'num'; v: number; pos: number }
  | { k: 'str'; v: string; pos: number }
  | { k: 'bool'; v: boolean; pos: number }
  | { k: 'null'; pos: number }
  | { k: 'field'; path: string[]; pos: number }
  | { k: 'call'; name: string; args: ExprNode[]; pos: number }
  | { k: 'unary'; op: '!' | '-'; arg: ExprNode; pos: number }
  | { k: 'binary'; op: BinaryOp; l: ExprNode; r: ExprNode; pos: number };

export class ExprError extends Error {
  constructor(
    message: string,
    public readonly pos: number = 0,
  ) {
    super(message);
    this.name = 'ExprError';
  }
}

/** Resolves a field path (e.g. ['account','name']) to its type; undefined = unknown field. */
export type FieldTypeResolver = (path: string[]) => ExprType | undefined;

export type FxConverter = (amount: number, from: string, to: string, on: Date) => number | null;

export type EvalContext = {
  /** Current record value for a path. */
  get: (path: string[]) => unknown;
  /** Previous value (PRIOR). Absent on create. */
  prior?: (path: string[]) => unknown;
  now?: Date;
  fx?: FxConverter;
  /** Static types (from typecheck), used to format dates vs datetimes. */
  typeOf?: (node: ExprNode) => ExprType | undefined;
};
