import { defineConfig } from 'vitest/config';

// referencia-antiga/ é só leitura (especificação do projeto anterior): nunca roda junto.
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], exclude: ['referencia-antiga/**', 'node_modules/**'] },
});
