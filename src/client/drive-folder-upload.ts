export const MAX_TOP_LEVEL_FOLDERS = 10;
export const MAX_TOTAL_FILES = 500;
const MAX_BATCH_SIZE = 16 * 1024 * 1024;
const MAX_BATCH_FILES = 10;

export type DroppedEntry = { relativePath: string; file?: File };

export function buildFolderUploadPlan(entries: DroppedEntry[]): { directories: string[]; filesByDirectory: Map<string, File[]> } {
  const directorySet = new Set<string>();
  const filesByDirectory = new Map<string, File[]>();
  for (const entry of entries) {
    const segments = entry.relativePath.split("/").filter(Boolean);
    if (segments.length === 0) continue;
    const directorySegments = entry.file ? segments.slice(0, -1) : segments;
    let currentPath = "";
    for (const segment of directorySegments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      directorySet.add(currentPath);
    }
    if (entry.file) {
      const directoryPath = directorySegments.join("/");
      const list = filesByDirectory.get(directoryPath) ?? [];
      list.push(entry.file);
      filesByDirectory.set(directoryPath, list);
    }
  }
  const directories = [...directorySet].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
  return { directories, filesByDirectory };
}

export function chunkFilesBySize(files: File[], maxTotalSize = MAX_BATCH_SIZE, maxCount = MAX_BATCH_FILES): File[][] {
  const chunks: File[][] = [];
  let current: File[] = [];
  let currentSize = 0;
  for (const file of files) {
    if (current.length > 0 && (currentSize + file.size > maxTotalSize || current.length >= maxCount)) {
      chunks.push(current);
      current = [];
      currentSize = 0;
    }
    current.push(file);
    currentSize += file.size;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

export type FolderUploadResult = { foldersCreated: number; filesUploaded: number; errors: string[] };

export async function uploadFolderEntries(
  entries: DroppedEntry[],
  rootParentId: string,
  contactId: string,
  api: (path: string, init?: RequestInit) => Promise<unknown>,
  onProgress: (message: string) => void,
): Promise<FolderUploadResult> {
  const { directories, filesByDirectory } = buildFolderUploadPlan(entries);
  const folderIds = new Map<string, string>();
  const errors: string[] = [];
  let foldersCreated = 0;

  for (const directory of directories) {
    const segments = directory.split("/");
    const name = segments[segments.length - 1];
    const parentPath = segments.slice(0, -1).join("/");
    const resolvedParentId = parentPath ? folderIds.get(parentPath) : rootParentId;
    if (!resolvedParentId) { errors.push(`Não foi possível criar "${directory}" — pasta pai não encontrada.`); continue; }
    onProgress(`Criando pasta ${foldersCreated + 1} de ${directories.length}: ${name}`);
    try {
      const result = await api("/api/drive/folders", { method: "POST", body: JSON.stringify({ name, parentId: resolvedParentId }) }) as { file: { id: string } };
      folderIds.set(directory, result.file.id);
      foldersCreated += 1;
    } catch (reason) { errors.push(`Falha ao criar a pasta "${directory}": ${reason instanceof Error ? reason.message : "erro desconhecido"}`); }
  }

  let filesUploaded = 0;
  const totalFiles = [...filesByDirectory.values()].reduce((sum, list) => sum + list.length, 0);
  for (const [directory, fileList] of filesByDirectory) {
    const resolvedParentId = directory ? folderIds.get(directory) : rootParentId;
    if (!resolvedParentId) { errors.push(`Não foi possível enviar arquivos de "${directory || "raiz"}" — pasta não encontrada.`); continue; }
    for (const chunk of chunkFilesBySize(fileList)) {
      onProgress(`Enviando arquivos... ${filesUploaded + 1} de ${totalFiles}`);
      const form = new FormData();
      chunk.forEach((file) => form.append("files", file));
      const params = new URLSearchParams({ parentId: resolvedParentId });
      if (contactId) params.set("contactId", contactId);
      try {
        await api(`/api/drive/files?${params}`, { method: "POST", body: form });
        filesUploaded += chunk.length;
      } catch (reason) { errors.push(`Falha ao enviar ${chunk.length} arquivo(s) de "${directory || "raiz"}": ${reason instanceof Error ? reason.message : "erro desconhecido"}`); }
    }
  }

  return { foldersCreated, filesUploaded, errors };
}
