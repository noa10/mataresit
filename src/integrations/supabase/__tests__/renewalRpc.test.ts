import { resolve } from 'node:path';
import ts from 'typescript';
import { expect, it } from 'vitest';

it('keeps both Supabase type snapshots and the Edge payload aligned with the renewal RPC', () => {
  const fixture = resolve('src/integrations/supabase/__tests__/renewalRpc.contract.ts');
  // Vitest transpiles TypeScript, so explicitly type-check the isolated contract.
  const program = ts.createProgram([fixture], {
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    target: ts.ScriptTarget.ES2022,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  });

  const diagnostics = ts.getPreEmitDiagnostics(program);
  expect(ts.formatDiagnostics(diagnostics, {
    getCurrentDirectory: ts.sys.getCurrentDirectory,
    getCanonicalFileName: (name) => name,
    getNewLine: () => ts.sys.newLine,
  })).toBe('');
});
