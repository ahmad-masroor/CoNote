export const MAX_ZIP_BYTES = 10 * 1024 * 1024;

export type ZipImportReport = {
  pages: { id: string; title: string; path: string }[];
  attachments: number;
  skipped: { path: string; reason: string }[];
};
