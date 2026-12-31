// Execute npm CLI entry points directly instead of .cmd shims on Windows.
// No shell interpolation; callers retain argument boundaries and isolation.
import { spawn as rawSpawn, spawnSync as rawSpawnSync } from "node:child_process";

function invocation(command, args) {
  const target = command === "pnpm" && process.env.NGPLUS_PNPM_JS ? process.env.NGPLUS_PNPM_JS : command;
  return /\.(?:mjs|cjs|js)$/i.test(target)
    ? [process.execPath, [target, ...args]]
    : [target, args];
}
export function spawn(command, args, options) {
  const [bin, argv] = invocation(command, args);
  return rawSpawn(bin, argv, options);
}
export function spawnSync(command, args, options) {
  const [bin, argv] = invocation(command, args);
  return rawSpawnSync(bin, argv, options);
}
