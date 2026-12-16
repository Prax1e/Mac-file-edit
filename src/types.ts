export type FileCategory = 'image' | 'video' | 'audio' | 'data';

export interface DesktopFileItem {
  id: string;
  name: string;
  ext: string;
  category: FileCategory;
  sizeBytes: number;
  x: number;
  y: number;
  previewUrl?: string;
  file?: File;
  loader?: () => Promise<File>;
}

export interface RadialSubOption {
  id: string;
  label: string;
  actionType: 'convert' | 'compress';
  payload?: string;
}

export interface RadialSector {
  id: 'convert' | 'compress' | 'edit' | 'duplicate';
  label: string;
  directAction?: 'edit' | 'duplicate';
  subOptions?: RadialSubOption[];
}

export interface ConversionJob {
  id: string;
  sourceName: string;
  targetName: string;
  sourceExt: string;
  targetExt: string;
  sourceSize: number;
  targetSize: number;
  status: 'converting' | 'completed' | 'error';
  progress: number;
  outputUrl?: string;
  errorMessage?: string;
  createdAt: number;
}
