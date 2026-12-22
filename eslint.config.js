// ESLint flat config. Rule bans enforce CLAUDE.md rules 3 and 4.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';

const randomBans = [
  {
    selector: "MemberExpression[object.name='Math'][property.name='random']",
    message: 'Math.random is banned: use packages/core/src/rng.ts (CLAUDE.md rule 4).',
  },
  {
    selector: "MemberExpression[object.name='Math'][property.value='random']",
    message: 'Math.random is banned: use packages/core/src/rng.ts (CLAUDE.md rule 4).',
  },
  {
    selector: "MemberExpression[object.property.name='Math'][property.name='random']",
    message: 'Math.random is banned: use packages/core/src/rng.ts (CLAUDE.md rule 4).',
  },
  {
    selector: "VariableDeclarator[init.name='Math'] > ObjectPattern Property[key.name='random']",
    message: 'Math.random is banned: use packages/core/src/rng.ts (CLAUDE.md rule 4).',
  },
  {
    selector: "MemberExpression[property.name='randomInt']",
    message: 'crypto.randomInt is banned for game results: use rng.ts (CLAUDE.md rule 4).',
  },
];

const coreBans = [
  ...randomBans,
  {
    selector: "MemberExpression[object.name='Date'][property.name='now']",
    message: 'core must not read the clock: pass time in (CLAUDE.md rule 3).',
  },
  {
    selector: "NewExpression[callee.name='Date'][arguments.length=0]",
    message: 'core must not read the clock: pass time in (CLAUDE.md rule 3).',
  },
  {
    selector: "VariableDeclarator[init.name='Date']",
    message: 'core must not alias Date (clock access) (CLAUDE.md rule 3).',
  },
  {
    selector: "MemberExpression[object.name='performance'][property.name='now']",
    message: 'core must not read the clock (CLAUDE.md rule 3).',
  },
  {
    selector:
      'CallExpression[callee.name=/^(setTimeout|setInterval|setImmediate|queueMicrotask)$/]',
    message: 'core must not use timers (CLAUDE.md rule 3).',
  },
];

const coreImportBans = {
  patterns: [
    {
      regex:
        '^(node:)?(fs|fs/promises|net|http|https|http2|dgram|tls|child_process|worker_threads|os|cluster)$',
      message: 'core is a pure library: no I/O modules (CLAUDE.md rule 3).',
    },
    {
      regex: '^(pg|ioredis|redis|fastify|@fastify/.*|@prisma/.*|prisma)$',
      message: 'core is a pure library: no database, cache or server imports (CLAUDE.md rule 3).',
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      'client/**',
      '**/dist/**',
      'coverage/**',
      'apps/server/src/db/generated/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    files: ['**/*.ts', '**/*.js'],
    rules: { 'no-restricted-syntax': ['error', ...randomBans] },
  },
  {
    files: ['packages/core/**/*.ts'],
    rules: {
      'no-restricted-syntax': ['error', ...coreBans],
      'no-restricted-imports': ['error', coreImportBans],
    },
  },
  {
    // Core tests may time themselves (performance budget tests); randomness and I/O
    // imports stay banned.
    files: ['packages/core/test/**/*.ts'],
    rules: { 'no-restricted-syntax': ['error', ...randomBans] },
  },
);
