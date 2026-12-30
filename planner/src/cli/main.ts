#!/usr/bin/env node
/**
 * Executable Node.js CLI entrypoint for `@studyforge/planner`.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { getStringFlag, parseCliArgs } from "./args.js";
import { runCliCommand } from "./commands.js";

function main(): void {
  const args = parseCliArgs(process.argv.slice(2));
  const result = runCliCommand(args, {
    readFile: (filePath: string) => readFileSync(filePath, "utf8"),
  });

  const outPath = getStringFlag(args.flags, "out");
  if (result.stdout) {
    if (outPath && result.exitCode === 0) {
      writeFileSync(outPath, result.stdout, "utf8");
    } else {
      process.stdout.write(result.stdout);
    }
  }
  if (result.stderr) {
    process.stderr.write(result.stderr);
  }
  process.exitCode = result.exitCode;
}

main();
