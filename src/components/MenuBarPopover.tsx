import React, { useRef } from 'react';
import { Download, FileUp, Trash2, X } from 'lucide-react';
import { ConversionJob } from '../types';
import { formatBytes } from '../utils/converter';

interface MenuBarPopoverProps {
  open: boolean;
  onClose: () => void;
  jobs: ConversionJob[];
  onAddFiles: (files: FileList) => void;
  onDownloadJob: (job: ConversionJob) => void;
  onClearJobs: () => void;
}

export const MenuBarPopover: React.FC<MenuBarPopoverProps> = ({
  open,
  onClose,
  jobs,
  onAddFiles,
  onDownloadJob,
  onClearJobs,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  if (!open) return null;

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="fixed top-9 right-3 z-50 w-[330px] max-w-[calc(100vw-1.5rem)] bg-slate-900/88 backdrop-blur-2xl border border-white/20 rounded-2xl shadow-2xl text-white overflow-hidden"
      role="dialog"
      aria-label="Orbit Menu Bar"
    >
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
        <span className="text-xs font-semibold tracking-tight text-white">Orbit</span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-md text-white/60 hover:text-white hover:bg-white/10 cursor-pointer"
          aria-label="Close Menu Bar"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="p-3.5 flex flex-col gap-3">
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files && e.target.files.length > 0) {
              onAddFiles(e.target.files);
              e.target.value = '';
            }
          }}
        />
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          className="w-full py-2.5 px-3 rounded-xl border border-dashed border-white/25 bg-white/5 hover:bg-white/10 flex items-center justify-center gap-2 text-xs font-medium text-white/90 transition-colors cursor-pointer"
        >
          <FileUp className="w-4 h-4 text-blue-400" />
          Add Files
        </button>

        <div className="flex items-center justify-between px-0.5">
          <span className="text-[11px] font-medium text-white/60">Recent Exports</span>
          {jobs.length > 0 && (
            <button
              type="button"
              onClick={onClearJobs}
              className="inline-flex items-center gap-1 text-[11px] text-white/50 hover:text-white cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              Clear
            </button>
          )}
        </div>

        {jobs.length === 0 ? (
          <div className="py-5 text-center rounded-xl bg-white/5 border border-white/10">
            <p className="text-xs text-white/70">No exports yet</p>
            <p className="text-[11px] text-white/45 mt-0.5">
              Drag any file &amp; hold ⌥ Option
            </p>
          </div>
        ) : (
          <div className="max-h-[240px] overflow-y-auto divide-y divide-white/10 rounded-xl border border-white/10 bg-white/5">
            {jobs.map((job) => (
              <div key={job.id} className="px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-medium text-white truncate">{job.targetName}</p>
                  <p className="text-[11px] font-mono text-white/55 tabular-nums">
                    {job.sourceExt.toUpperCase()} → {job.targetExt.toUpperCase()} ·{' '}
                    {job.status === 'completed'
                      ? formatBytes(job.targetSize)
                      : job.status === 'converting'
                        ? `${job.progress}%`
                        : 'Failed'}
                  </p>
                </div>

                {job.status === 'completed' && (
                  <button
                    type="button"
                    onClick={() => onDownloadJob(job)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#1a6ef5] hover:bg-blue-500 text-[11px] font-semibold text-white shrink-0 cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Save
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
