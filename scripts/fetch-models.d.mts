export interface ManifestFile {
  path: string;
  size: number;
  sha256?: string;
  gitBlob?: string;
}

export interface ManifestModel {
  id: string;
  revision: string;
  files: ManifestFile[];
}

export const MANIFEST: Record<string, ManifestModel>;
export function verifyFile(file: string, entry: ManifestFile): string | null;
