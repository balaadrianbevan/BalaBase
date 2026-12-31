/*
 * BALABASE TIGRIS REMOTE RECOVERY WORKSPACE MANAGER
 * Version: 1.0.0
 * Creates server-owned isolated restore workspaces.
 * FOR THE GLORY OF YAHUAH
 */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";

function isInside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(".." + sep) && !rel.startsWith(sep);
}

export class TigrisRemoteRecoveryWorkspaceManager {
  constructor(options = {}) {
    if (typeof options.rootDirectory !== "string" || options.rootDirectory.trim() === "") {
      throw new TypeError("A configured restore workspace root is required.");
    }
    const configuredRoot = resolve(options.rootDirectory.trim());
    mkdirSync(configuredRoot, { recursive: true, mode: 0o700 });
    const rootInfo = lstatSync(configuredRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
      throw new Error("Restore workspace root must be a real directory.");
    }
    const realRoot = realpathSync(configuredRoot);
    if (realRoot !== configuredRoot) {
      throw new Error("Restore workspace root must not resolve through a symbolic link.");
    }
    chmodSync(realRoot, 0o700);
    this.rootDirectory = realRoot;
  }

  create() {
    const directoryPath = mkdtempSync(join(this.rootDirectory, "restore-"));
    chmodSync(directoryPath, 0o700);
    const realDirectory = realpathSync(directoryPath);
    if (!isInside(this.rootDirectory, realDirectory) || basename(realDirectory) !== basename(directoryPath)) {
      rmSync(directoryPath, { recursive: true, force: true });
      throw new Error("Generated restore workspace escaped its configured root.");
    }
    const info = lstatSync(realDirectory);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      rmSync(directoryPath, { recursive: true, force: true });
      throw new Error("Generated restore workspace is not a real directory.");
    }
    return Object.freeze({
      id: basename(realDirectory),
      directoryPath: realDirectory,
      databaseDestinationPath: join(realDirectory, "metadata.sqlite"),
      fileDestinationPath: join(realDirectory, "files")
    });
  }

  cleanup(workspaceId) {
    if (typeof workspaceId !== "string" || !/^restore-[A-Za-z0-9_-]{6}$/.test(workspaceId)) {
      throw new TypeError("A generated restore workspace ID is required.");
    }
    const directoryPath = resolve(this.rootDirectory, workspaceId);
    if (!isInside(this.rootDirectory, directoryPath) || basename(directoryPath) !== workspaceId) {
      throw new Error("Restore workspace is outside its configured root.");
    }
    if (!existsSync(directoryPath)) return false;
    const info = lstatSync(directoryPath);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error("Refusing to clean a non-directory restore workspace.");
    }
    if (realpathSync(directoryPath) !== directoryPath) {
      throw new Error("Refusing to clean a redirected restore workspace.");
    }
    rmSync(directoryPath, { recursive: true, force: true });
    return true;
  }
}
