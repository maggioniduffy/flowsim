import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import ts from "typescript";
import { defineConfig } from "vite";

const outDir = "dist-lib";
const require = createRequire(import.meta.url);

function writeEsmDeclarationPaths() {
  for (const entry of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".d.ts")) continue;
    const path = join(entry.parentPath, entry.name);
    const original = readFileSync(path, "utf8");
    const source = ts.createSourceFile(path, original, ts.ScriptTarget.ESNext);
    const insertions: number[] = [];
    const visit = (node: ts.Node) => {
      const specifier = ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
        ? node.moduleSpecifier
        : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
          ? node.argument.literal : undefined;
      if (specifier && ts.isStringLiteral(specifier) &&
          /^\.\.?\//.test(specifier.text) && existsSync(resolve(dirname(path), specifier.text + ".d.ts"))) {
        insertions.push(specifier.getEnd() - 1);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    // TypeScript preserves extensionless source imports. NodeNext requires .js in ESM declarations.
    let declaration = original;
    for (const position of insertions.reverse()) {
      declaration = declaration.slice(0, position) + ".js" + declaration.slice(position);
    }
    if (declaration !== original) writeFileSync(path, declaration);
  }
}

export default defineConfig({
  build: {
    outDir,
    copyPublicDir: false,
    lib: { entry: "src/index.ts", formats: ["es"], fileName: () => "index.js" },
    rollupOptions: { external: [/^geotiff(?:\/|$)/] },
  },
  plugins: [{
    name: "flowsim-declarations",
    writeBundle() {
      execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", "tsconfig.lib.json"], {
        stdio: "inherit",
      });
      writeEsmDeclarationPaths();
    },
  }],
});
