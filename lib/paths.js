// 相对路径归一化小工具（零依赖，可单测）：让检查点与存档里的相对路径统一用 `/`。
// Windows 上 path.relative 返回 `a\b.txt`，直接当 JSON 键会与跨平台数据 / POSIX 数据对不上；
// 这里统一成 `a/b.txt`，读取旧检查点时也会把遗留的 `\` 归一化。
export function normalizeRelPath(rel) {
  if (typeof rel !== "string" || rel === "") return rel;
  return rel.replace(/\\/g, "/");
}

/** 安全相对路径：归一化后逐段校验，拒绝空段、`.`、`..`、盘符、NUL 与绝对路径。 */
export function isSafeRelPath(rel) {
  if (typeof rel !== "string" || rel === "" || rel.includes("\0")) return false;
  const normalized = normalizeRelPath(rel);
  if (normalized.startsWith("/")) return false;
  return normalized.split("/").every((part) => part !== "" && part !== "." && part !== ".." && !/^[A-Za-z]:/.test(part));
}

/** 把检查点 files 映射的键归一化为 `/`（旧 Windows 检查点兼容）；非对象原样返回。 */
export function normalizeFileMap(files) {
  if (files === null || typeof files !== "object" || Array.isArray(files)) return files;
  const out = {};
  for (const [rel, value] of Object.entries(files)) {
    const key = normalizeRelPath(rel);
    if (!isSafeRelPath(key)) continue;
    out[key] = value;
  }
  return out;
}

/** 把相对路径拆成安全段；不合法返回 null。 */
export function relPathParts(rel) {
  if (!isSafeRelPath(rel)) return null;
  return normalizeRelPath(rel).split("/");
}
